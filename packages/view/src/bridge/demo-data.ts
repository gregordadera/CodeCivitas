/**
 * The data files of the static online demo and the answers made from them. `scripts/demo-data.mjs` writes the files
 * at build time from what a real CodeCivitas server says about the sample city; `demo.ts` reads them in the browser.
 *
 * What a server computes per request and would be too large to write beforehand is computed here the way the server
 * does it (`server/src/store.ts`); `test/demo-build.test.ts` holds the answers against those of a server.
 *
 * No DOM, tested in Node.
 */

import {
  limitMemberRelations,
  nativeKindOf,
  normalizeEdgeKind,
  type Access,
  type EdgeKind,
  type MemberHit,
  type MemberKind,
  type MemberRelation,
  type MemberRelations,
  type Model,
  type ServerMessage,
  type SourceText,
  type TypeDetails,
} from "@codecivitas/core";

/** Raised when the files or their shapes change, so a page never reads files of another build half-way. */
export const DEMO_FORMAT = 1;

/** `data/session.json`: what a view gets when it connects, as the server sent it, and how the rest is split. */
export interface DemoSession {
  format: typeof DEMO_FORMAT;
  serverVersion: string;
  messages: ServerMessage[];
  /** How many files `data/types/<n>.json` there are. */
  chunks: number;
  /**
   * How many tours of the solution's own `data/curated-tours.json` holds (`NamedDemoTour[]`, an exported city). Absent:
   * none, and there is no such file.
   */
  curated?: number;
}

/** `data/types/<n>.json`: per type ID its card and the source text per file. */
export type DemoChunk = Record<string, DemoType>;

export interface DemoType {
  details: TypeDetails;
  /** The source per index of the type's files, as asked for the type itself (no member, no line). */
  sources: (SourceText | null)[];
}

/** `data/members.json`: rows instead of objects; types and members are named by their index. */
export interface DemoMembers {
  /** [type ID, simple name, qualified name] */
  types: [string, string, string][];
  /** [member ID, type index, name, kind, access, file index or null, start line, nativeKind if the model has one] */
  members: [string, number, string, MemberKind, Access, number | null, number, string?][];
  /** [from member index, to member index, kind, count, uncertain reason ("" = uncertain without one) or null] */
  edges: [number, number, EdgeKind, number, string | null][];
  known: boolean;
}

/** `data/graph.json`: the model without its members, enough for the relations between types (`arcs.request`). */
export type DemoGraph = Model;

/** The chunk of a type: the same rule writes and reads it (FNV-1a over the ID). */
export function chunkOf(id: string, chunks: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h % chunks;
}

export function demoMembers(model: Model): DemoMembers {
  const typeAt = new Map(model.types.map((t, i) => [t.id, i]));
  const all = model.members ?? [];
  const memberAt = new Map(all.map((m, i) => [m.id, i]));
  const edges: DemoMembers["edges"] = [];
  for (const e of model.memberEdges ?? []) {
    const from = memberAt.get(e.from);
    const to = memberAt.get(e.to);
    if (from === undefined || to === undefined) continue;
    const reason = !e.uncertain ? null : typeof e.uncertainReason === "string" && /^[a-z][a-zA-Z0-9]*$/.test(e.uncertainReason) ? e.uncertainReason : "";
    edges.push([from, to, e.kind, e.count, reason]);
  }
  return {
    types: model.types.map((t) => [t.id, t.name, t.qualifiedName]),
    members: all.map((m) => {
      const row: DemoMembers["members"][number] = [m.id, typeAt.get(m.type)!, m.name, m.kind, m.access, m.file, m.start];
      const native = nativeKindOf(m).nativeKind;
      if (native !== undefined) row.push(native);
      return row;
    }),
    edges,
    known: model.memberEdges !== undefined,
  };
}

/** The model without its members; `solution` names it in place of the path it was analysed at. */
export function demoGraph(model: Model, solution = "Sample.slnx"): DemoGraph {
  const { members: _members, memberEdges: _memberEdges, warnings: _warnings, ...rest } = model;
  // The folder the sample was written to at build time is no part of the demo.
  return { ...rest, source: { ...model.source, solution } };
}

/** The two indexes over `members.json` that the member search and the relations need. */
export class DemoMemberIndex {
  private readonly names: string[];
  private readonly at: Map<string, number>;
  private readonly typeIndex: Map<string, number>;
  private readonly in = new Map<number, DemoMembers["edges"]>();
  private readonly out = new Map<number, DemoMembers["edges"]>();

  constructor(private readonly data: DemoMembers) {
    this.names = data.members.map((m) => m[2].toLowerCase());
    this.at = new Map(data.members.map((m, i) => [m[0], i]));
    this.typeIndex = new Map(data.types.map((t, i) => [t[0], i]));
    for (const e of data.edges) {
      push(this.out, e[0], e);
      push(this.in, e[1], e);
    }
  }

  /** The type that declares a member, or null for an ID that is no member. */
  typeOfMember(id: string): string | null {
    const k = this.at.get(id);
    return k === undefined ? null : this.data.types[this.data.members[k]![1]]![0];
  }

  member(id: string): { file: number | null; start: number } | null {
    const k = this.at.get(id);
    return k === undefined ? null : { file: this.data.members[k]![5], start: this.data.members[k]![6] };
  }

  hasType(id: string): boolean {
    return this.typeIndex.has(id);
  }

  /** As `ModelStore.findMembers`. */
  find(query: string, limit = 20): MemberHit[] {
    const q = query.trim();
    const all = this.data.members;
    if (q === "" || all.length === 0) return [];
    const dot = q.lastIndexOf(".");
    const owner = dot > 0 ? q.slice(0, dot).toLowerCase() : "";
    const n = (dot > 0 ? q.slice(dot + 1) : q).toLowerCase();
    const fits = (typeAt: number) => {
      const t = this.data.types[typeAt]!;
      const qualified = t[2].toLowerCase();
      return qualified === owner || qualified.endsWith("." + owner) || t[1].toLowerCase().startsWith(owner);
    };
    const buckets: number[][] = [[], [], [], []];
    for (let k = 0; k < all.length; k++) {
      const name = this.names[k]!;
      let score: number;
      if (n === "" || name.startsWith(n)) score = name === n ? 0 : 1;
      else if (!name.includes(n)) continue;
      else score = wordStartMatch(all[k]![2], n) ? 2 : 3;
      if (owner && !fits(all[k]![1])) continue;
      buckets[score]!.push(k);
    }
    const out: MemberHit[] = [];
    for (const bucket of buckets) {
      if (out.length >= limit) break;
      bucket.sort((a, b) => Number(all[a]![4] !== "public") - Number(all[b]![4] !== "public") || all[a]![2].length - all[b]![2].length || a - b);
      for (const k of bucket) {
        if (out.length >= limit) return out;
        const [id, type, name, kind, access, file, line, nativeKind] = all[k]!;
        out.push({ id, type: this.data.types[type]![0], name, kind, ...(nativeKind !== undefined ? { nativeKind } : {}), access, file, line });
      }
    }
    return out;
  }

  /** As `ModelStore.memberRelations`; null for an ID that is no member. */
  relations(id: string, limit = 30): MemberRelations | null {
    const at = this.at.get(id);
    if (at === undefined) return null;
    const list = (edges: DemoMembers["edges"] | undefined, end: 0 | 1) => {
      const out: MemberRelation[] = [];
      for (const e of edges ?? []) {
        const [memberId, type, name, kind, access, file, line, nativeKind] = this.data.members[e[end]]!;
        const t = this.data.types[type]!;
        const r: MemberRelation = { id: memberId, type: t[0], owner: t[1], name, kind, ...(nativeKind !== undefined ? { nativeKind } : {}), access, file, line, edge: normalizeEdgeKind(e[2]), count: e[3] };
        if (e[4] !== null) {
          r.uncertain = true;
          if (e[4] !== "") r.uncertainReason = e[4];
        }
        out.push(r);
      }
      return out.sort((a, b) => b.count - a.count || a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
    };
    const callers = limitMemberRelations(list(this.in.get(at), 0), limit);
    const callees = limitMemberRelations(list(this.out.get(at), 1), limit);
    return {
      id,
      known: this.data.known,
      callers: callers.shown,
      callees: callees.shown,
      moreCallers: callers.more,
      moreCallees: callees.more,
      moreByGroup: { callers: callers.byGroup, callees: callees.byGroup },
    };
  }
}

/**
 * The source of a type or member from what was written per file of the type, with the highlight and the line in view
 * as `ModelStore.source` sets them. The generated sample keeps every member inside the span of its type, so the text
 * itself is the same for a member as for its type.
 */
export function demoSource(type: DemoType, member: { id: string; file: number | null; start: number; end: number } | null, options: { file?: number; line?: number }): SourceText | null {
  const fileIndex = options.file ?? (member && member.file !== null ? member.file : 0);
  const base = type.sources[fileIndex];
  if (!base) return null;
  const total = base.totalLines ?? base.startLine + base.text.split("\n").length - 1;
  const here = member && member.file === fileIndex ? member : undefined;
  const focus = Math.max(1, Math.min(total, options.line ?? here?.start ?? base.focus ?? base.startLine));
  const out: SourceText = { ...base, focus };
  if (here) out.highlight = { start: here.start, end: here.end };
  else if (options.line !== undefined) out.highlight = { start: focus, end: focus };
  if (member) out.member = member.id;
  return out;
}

function wordStartMatch(name: string, query: string): boolean {
  for (let k = 1; k < name.length; k++) {
    const c = name.charCodeAt(k);
    const before = name.charCodeAt(k - 1);
    const capital = c >= 65 && c <= 90;
    const boundary = (capital && !(before >= 65 && before <= 90)) || before === 95;
    if (boundary && name.slice(k, k + query.length).toLowerCase() === query) return true;
  }
  return false;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
