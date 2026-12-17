/**
 * One side of a comparison (`Side`, `readSide`): a model read into rows, merged edges and sorted member signatures,
 * as every step of the comparison reads it. With the helpers on names the comparison and its readers share
 * (`simpleTypeName`, `memberSignature`) and a small helper on lists. It knows nothing of matching.
 */

import {
  ACCESS_LEVELS,
  EDGE_KINDS,
  normalizeEdgeKind,
  type Access,
  type Member,
  type Model,
  type Project,
  type TypeNode,
} from "./model.js";
import { isPathName } from "./path-ids.js";
import { compareStrings } from "./text.js";

// --- helpers on names ----------------------------------------------------------------------------

/** The name of a type without namespace, outer types and type parameters: "Repository<T>" → "Repository". */
export function simpleTypeName(name: string): string {
  let depth = 0;
  let plain = "";
  for (const c of name) {
    if (c === "<") depth++;
    else if (c === ">") depth = Math.max(0, depth - 1);
    else if (depth === 0) plain += c;
  }
  const cut = plain.replace(/`\d+$/, "");
  return cut.slice(cut.lastIndexOf(".") + 1);
}

/**
 * The signature of a member relative to its type: for the recommended IDs (`m:<P>|<TypeKey>.<rest>` of type
 * `t:<P>|<TypeKey>`) the rest, e.g. "Issue(Shop.Billing.Invoice)", which a rename of the type keeps. Otherwise the
 * member name.
 */
export function memberSignature(memberId: string, typeId: string, name: string): string {
  return memberIdSuffix(memberId, typeId) ?? name;
}

function memberIdSuffix(memberId: string, typeId: string): string | undefined {
  if (typeId.startsWith("t:") && memberId.startsWith("m:")) {
    const key = typeId.slice(2);
    if (memberId.startsWith(key, 2) && memberId.charAt(2 + key.length) === ".") return memberId.slice(3 + key.length);
  }
  return undefined;
}

const KIND_GROUP: Readonly<Record<string, string>> = { record: "class", recordStruct: "struct" };
export const kindGroup = (kind: string): string => KIND_GROUP[kind] ?? kind;

export function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

// --- one side ------------------------------------------------------------------------------------

export interface Side {
  model: Model;
  projects: Project[];
  projectRow: Map<string, number>;
  types: TypeNode[];
  typeRow: Map<string, number>;
  typeProject: Int32Array;
  plain: string[];
  /** Sorted unique member signatures per type, and the access of each; null without `members`. */
  sigs: string[][] | null;
  sigAccess: Access[][] | null;
  /** Number of types per file path. */
  fileCount: Map<string, number>;
  edgeCount: number;
  edgeFrom: Uint32Array;
  edgeTo: Uint32Array;
  edgeKind: Uint8Array;
  edgeLocations: Uint32Array;
  /** Related types of type i, as row * 2 + (0 outgoing, 1 incoming), sorted: nb[nbStart[i] .. nbStart[i + 1]). */
  nbStart: Uint32Array;
  nb: Uint32Array;
  /** Projects whose types are not judged (`analyses.usage.notJudged`). */
  notJudged: Set<string>;
  /** Projects whose references are not known (`analyses.references.notRead`). */
  notRead: Set<string>;
}

export function readSide(model: Model, otherMembers?: readonly Member[]): Side {
  const projects: Project[] = [];
  const projectRow = new Map<string, number>();
  for (const p of model.projects) {
    if (projectRow.has(p.id)) continue;
    projectRow.set(p.id, projects.length);
    projects.push(p);
  }
  const types: TypeNode[] = [];
  const typeRow = new Map<string, number>();
  for (const t of model.types) {
    if (typeRow.has(t.id) || !projectRow.has(t.project)) continue;
    typeRow.set(t.id, types.length);
    types.push(t);
  }
  const tc = types.length;
  const typeProject = Int32Array.from(types, (t) => projectRow.get(t.project)!);
  // A type in path form has its simple name already: a dot in it belongs to a file name ("order.service" is not
  // "service", which "user.service" would share).
  const plain = types.map((t) => (isPathName(t.qualifiedName) ? t.name : simpleTypeName(t.name)));
  const fileCount = new Map<string, number>();
  for (const t of types) {
    const paths = new Set((t.files ?? []).map((f) => f.path));
    for (const p of paths) fileCount.set(p, (fileCount.get(p) ?? 0) + 1);
  }

  let sigs: string[][] | null = null;
  let sigAccess: Access[][] | null = null;
  if (model.members) {
    const lists: [string, Access][][] = Array.from({ length: tc }, () => []);
    let otherById: Map<string, Member> | undefined;
    for (const m of model.members) {
      const r = typeRow.get(m.type);
      if (r === undefined) continue;
      let signature = memberIdSuffix(m.id, m.type);
      // A snapshot can have the new owner while the member ID still names the old one. The exact ID
      // in the other snapshot supplies its owner key, preserving overloads as evidence for the rename.
      if (signature === undefined && otherMembers && m.id.startsWith("m:") && m.type.startsWith("t:")) {
        otherById ??= new Map(otherMembers.map((member) => [member.id, member]));
        const other = otherById.get(m.id);
        if (other?.name === m.name) signature = memberIdSuffix(m.id, other.type);
      }
      lists[r]!.push([signature ?? m.name, m.access]);
    }
    const rank = (a: Access) => ACCESS_LEVELS.indexOf(a);
    sigs = [];
    sigAccess = [];
    for (const list of lists) {
      // Equal signatures (only without the recommended IDs) keep the most visible access, whatever the row order.
      list.sort((x, y) => compareStrings(x[0], y[0]) || rank(x[1]) - rank(y[1]));
      const s: string[] = [];
      const a: Access[] = [];
      for (const [sig, access] of list) {
        if (s.length > 0 && s[s.length - 1] === sig) continue;
        s.push(sig);
        a.push(access);
      }
      sigs.push(s);
      sigAccess.push(a);
    }
  }

  // Edges merged per (from, to, kind), self-edges and dangling ones left out, as `normalizeModel` does.
  // Bucketed by `from`, then each bucket sorted by (to, kind) with the row packed into the low digits.
  const raw = model.edges.length;
  const rawFrom = new Uint32Array(raw);
  const rawSub = new Float64Array(raw);
  const rawLocations = new Uint32Array(raw);
  const bucket = new Uint32Array(tc + 1);
  let n = 0;
  for (const e of model.edges) {
    const a = typeRow.get(e.from);
    const b = typeRow.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    rawFrom[n] = a;
    rawSub[n] = b * 8 + EDGE_KINDS.indexOf(normalizeEdgeKind(e.kind));
    rawLocations[n] = Math.max(1, Math.floor(Number(e.count)) || 1);
    bucket[a + 1]!++;
    n++;
  }
  for (let t = 0; t < tc; t++) bucket[t + 1]! += bucket[t]!;
  const packed = new Float64Array(n);
  const fill = bucket.slice(0, tc);
  for (let i = 0; i < n; i++) packed[fill[rawFrom[i]!]!++] = rawSub[i]! * n + i;
  for (let t = 0; t < tc; t++) packed.subarray(bucket[t]!, bucket[t + 1]!).sort();
  const edgeFrom = new Uint32Array(n);
  const edgeTo = new Uint32Array(n);
  const edgeKind = new Uint8Array(n);
  const edgeLocations = new Uint32Array(n);
  let ec = 0;
  for (let t = 0; t < tc; t++) {
    let last = -1;
    for (let k = bucket[t]!, end = bucket[t + 1]!; k < end; k++) {
      const sub = Math.floor(packed[k]! / n);
      const row = packed[k]! - sub * n;
      if (sub === last) {
        edgeLocations[ec - 1]! += rawLocations[row]!;
        continue;
      }
      last = sub;
      edgeFrom[ec] = t;
      edgeTo[ec] = Math.floor(sub / 8);
      edgeKind[ec] = sub % 8;
      edgeLocations[ec] = rawLocations[row]!;
      ec++;
    }
  }
  const nbStart = new Uint32Array(tc + 1);
  for (let i = 0; i < ec; i++) {
    nbStart[edgeFrom[i]! + 1]!++;
    nbStart[edgeTo[i]! + 1]!++;
  }
  for (let t = 0; t < tc; t++) nbStart[t + 1]! += nbStart[t]!;
  const nb = new Uint32Array(2 * ec);
  const cursor = nbStart.slice(0, tc);
  for (let i = 0; i < ec; i++) {
    nb[cursor[edgeFrom[i]!]!++] = edgeTo[i]! * 2;
    nb[cursor[edgeTo[i]!]!++] = edgeFrom[i]! * 2 + 1;
  }
  for (let t = 0; t < tc; t++) nb.subarray(nbStart[t]!, nbStart[t + 1]!).sort();

  return {
    model,
    projects,
    projectRow,
    types,
    typeRow,
    typeProject,
    plain,
    sigs,
    sigAccess,
    fileCount,
    edgeCount: ec,
    edgeFrom,
    edgeTo,
    edgeKind,
    edgeLocations,
    nbStart,
    nb,
    notJudged: new Set(model.analyses?.usage?.notJudged ?? []),
    notRead: new Set(model.analyses?.references?.notRead ?? []),
  };
}

export function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
