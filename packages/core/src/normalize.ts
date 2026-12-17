/**
 * Step 1 of the pipeline: the model file as flat, typed columns with one shared string table.
 *
 *   model file → normalizeModel → deriveModel → layoutCity → city package
 *
 * The normalized model is what the server keeps in memory. It is forgiving where `checkModel` is strict:
 * rows with dangling references are skipped and counted in `skipped` instead of failing the whole city.
 *
 * - Row order of projects and types follows the model file. Nothing downstream depends on that order.
 * - Edges are sorted by (from, to, kind), self-edges are dropped, duplicates are merged. Relations only a documentation
 *   cref makes (`docCrefOnly`) are no relations and are left out (counted in `docRefs`). Because they are
 *   sorted by `from`, `outStart` makes them a ready-made adjacency list (CSR).
 * - Files and members are grouped by type (`fileStart`, `memberStart`).
 * - Extra numeric metrics a provider may add are not carried over; read them from the model if needed.
 */

import { ACCESS_LEVELS, EDGE_KINDS, MEMBER_KINDS, ORIGINS, TYPE_KINDS, normalizeEdgeKind } from "./model.js";
import type { Model, ModelSource } from "./model.js";
import { foldHosts } from "./fold.js";

/** Bits of `types.flags` and `members.flags`. */
export const TypeFlag = {
  Abstract: 1 << 0,
  Sealed: 1 << 1,
  Static: 1 << 2,
  Partial: 1 << 3,
  Generated: 1 << 4,
  Readonly: 1 << 5,
  Ref: 1 << 6,
} as const;

/** Bits of `projects.flags`. */
export const ProjectFlag = { Test: 1 << 0, Analyzed: 1 << 1 } as const;

const MODIFIER_FLAGS: Readonly<Record<string, number>> = {
  abstract: TypeFlag.Abstract,
  sealed: TypeFlag.Sealed,
  static: TypeFlag.Static,
  partial: TypeFlag.Partial,
  readonly: TypeFlag.Readonly,
  ref: TypeFlag.Ref,
};

/** All `Uint32Array` columns that name something are indices into `NormalizedModel.strings`. */
export interface ProjectColumns {
  count: number;
  id: Uint32Array;
  name: Uint32Array;
  path: Uint32Array;
  /** String index of the solution folder, -1 at the solution root. */
  folder: Int32Array;
  flags: Uint8Array;
}

export interface TypeColumns {
  count: number;
  id: Uint32Array;
  name: Uint32Array;
  qualifiedName: Uint32Array;
  ns: Uint32Array;
  /** Project row. */
  project: Uint32Array;
  /** Type row of the containing type, -1 for top-level types. Never cyclic. */
  outer: Int32Array;
  /** Index into `TYPE_KINDS`. */
  kind: Uint8Array;
  /** String index of `nativeKind` ("type alias", "module", ...), -1 if absent. */
  nativeKind: Int32Array;
  /** Index into `ACCESS_LEVELS`. */
  access: Uint8Array;
  flags: Uint8Array;
  /** String index of the role or layer value, -1 if absent. The `*Source` columns index `ORIGINS`. */
  role: Int32Array;
  roleSource: Uint8Array;
  layer: Int32Array;
  layerSource: Uint8Array;
  loc: Uint32Array;
  members: Uint32Array;
  methods: Uint32Array;
  complexity: Uint32Array;
  /** Files of type i are rows [fileStart[i], fileStart[i + 1]) of `files`. */
  fileStart: Uint32Array;
  /** Members of type i are rows [memberStart[i], memberStart[i + 1]) of `members`. All zero without members. */
  memberStart: Uint32Array;
  /**
   * The type row a pure data type folds into when the city folds them (`fold.ts`, `konzept/19`), -1 for every other
   * type. All -1 in a model without modules (every C# model).
   */
  foldHost: Int32Array;
}

export interface FileColumns {
  count: number;
  path: Uint32Array;
  start: Uint32Array;
  end: Uint32Array;
}

export interface MemberColumns {
  count: number;
  id: Uint32Array;
  name: Uint32Array;
  /** Type row. */
  type: Uint32Array;
  /** Index into `MEMBER_KINDS`. */
  kind: Uint8Array;
  access: Uint8Array;
  flags: Uint8Array;
  /** Index into the files of the declaring type, -1 if unknown. */
  file: Int32Array;
  start: Uint32Array;
  end: Uint32Array;
  loc: Uint32Array;
  complexity: Uint32Array;
}

export interface EdgeColumns {
  count: number;
  /** Type rows. */
  from: Uint32Array;
  to: Uint32Array;
  /** Index into `EDGE_KINDS`; unknown kinds have become `use`. */
  kind: Uint8Array;
  /** Number of underlying code locations (`Edge.count`). */
  locations: Uint32Array;
  uncertain: Uint8Array;
  /** Outgoing edges of type i are rows [outStart[i], outStart[i + 1]). */
  outStart: Uint32Array;
}

export interface NormalizedModel {
  source: ModelSource;
  strings: string[];
  projects: ProjectColumns;
  types: TypeColumns;
  files: FileColumns;
  /** `null` when the model came without members. */
  members: MemberColumns | null;
  edges: EdgeColumns;
  /** Model ID → row. */
  projectIndex: Map<string, number>;
  typeIndex: Map<string, number>;
  /** Rows left out because of duplicate IDs or dangling references. Self-edges are counted under `edges`. */
  skipped: { projects: number; types: number; members: number; edges: number };
  /** Type relations left out because only a documentation cref makes them (`Edge.docCrefOnly`). */
  docRefs: number;
}

function indexOr(list: readonly string[], value: string, fallback: number): number {
  const i = list.indexOf(value);
  return i < 0 ? fallback : i;
}

function uint(value: number | undefined): number {
  return value !== undefined && value > 0 && Number.isFinite(value) ? Math.min(0xffffffff, Math.round(value)) : 0;
}

function modifierFlags(modifiers: readonly string[] | undefined): number {
  let flags = 0;
  if (modifiers) for (const m of modifiers) flags |= MODIFIER_FLAGS[m] ?? 0;
  return flags;
}

export function normalizeModel(model: Model): NormalizedModel {
  const table = new Map<string, number>();
  const strings: string[] = [];
  const intern = (text: string): number => {
    let i = table.get(text);
    if (i === undefined) {
      i = strings.length;
      strings.push(text);
      table.set(text, i);
    }
    return i;
  };
  const skipped = { projects: 0, types: 0, members: 0, edges: 0 };
  const docRefs = { count: 0 };

  // --- projects ---------------------------------------------------------------------------------
  const projectIndex = new Map<string, number>();
  const projectRows = model.projects.filter((p) => {
    if (projectIndex.has(p.id)) {
      skipped.projects++;
      return false;
    }
    projectIndex.set(p.id, projectIndex.size);
    return true;
  });
  const pc = projectRows.length;
  const projects: ProjectColumns = {
    count: pc,
    id: new Uint32Array(pc),
    name: new Uint32Array(pc),
    path: new Uint32Array(pc),
    folder: new Int32Array(pc),
    flags: new Uint8Array(pc),
  };
  projectRows.forEach((p, i) => {
    projects.id[i] = intern(p.id);
    projects.name[i] = intern(p.name);
    projects.path[i] = intern(p.path);
    projects.folder[i] = p.folder === null || p.folder === undefined || p.folder === "" ? -1 : intern(p.folder);
    projects.flags[i] = (p.isTest ? ProjectFlag.Test : 0) | (p.analyzed ? ProjectFlag.Analyzed : 0);
  });

  // --- types ------------------------------------------------------------------------------------
  const typeIndex = new Map<string, number>();
  const typeRows = model.types.filter((t) => {
    if (typeIndex.has(t.id) || !projectIndex.has(t.project)) {
      skipped.types++;
      return false;
    }
    typeIndex.set(t.id, typeIndex.size);
    return true;
  });
  const tc = typeRows.length;
  const types: TypeColumns = {
    count: tc,
    id: new Uint32Array(tc),
    name: new Uint32Array(tc),
    qualifiedName: new Uint32Array(tc),
    ns: new Uint32Array(tc),
    project: new Uint32Array(tc),
    outer: new Int32Array(tc),
    kind: new Uint8Array(tc),
    nativeKind: new Int32Array(tc),
    access: new Uint8Array(tc),
    flags: new Uint8Array(tc),
    role: new Int32Array(tc),
    roleSource: new Uint8Array(tc),
    layer: new Int32Array(tc),
    layerSource: new Uint8Array(tc),
    loc: new Uint32Array(tc),
    members: new Uint32Array(tc),
    methods: new Uint32Array(tc),
    complexity: new Uint32Array(tc),
    fileStart: new Uint32Array(tc + 1),
    memberStart: new Uint32Array(tc + 1),
    foldHost: new Int32Array(0),
  };

  let fileCount = 0;
  for (const t of typeRows) fileCount += t.files.length;
  const files: FileColumns = {
    count: fileCount,
    path: new Uint32Array(fileCount),
    start: new Uint32Array(fileCount),
    end: new Uint32Array(fileCount),
  };

  const classKind = TYPE_KINDS.indexOf("class");
  const internalAccess = ACCESS_LEVELS.indexOf("internal");
  const inferred = ORIGINS.indexOf("inferred");
  let f = 0;
  typeRows.forEach((t, i) => {
    const project = projectIndex.get(t.project)!;
    types.id[i] = intern(t.id);
    types.name[i] = intern(t.name);
    types.qualifiedName[i] = intern(t.qualifiedName);
    types.ns[i] = intern(t.ns ?? "");
    types.project[i] = project;
    const outer = t.outer === null || t.outer === undefined ? undefined : typeIndex.get(t.outer);
    types.outer[i] = outer === undefined || outer === i ? -1 : outer;
    types.kind[i] = indexOr(TYPE_KINDS, t.kind, classKind);
    types.nativeKind[i] = t.nativeKind ? intern(t.nativeKind) : -1;
    types.access[i] = indexOr(ACCESS_LEVELS, t.access, internalAccess);
    // The module of a file is no static helper for its building form (`staticForForm`).
    types.flags[i] = (modifierFlags(t.modifiers) & (t.nativeKind === "module" ? ~TypeFlag.Static : ~0)) | (t.generated ? TypeFlag.Generated : 0);
    types.role[i] = t.role ? intern(t.role.value) : -1;
    types.roleSource[i] = t.role ? indexOr(ORIGINS, t.role.source, inferred) : 0;
    types.layer[i] = t.layer ? intern(t.layer.value) : -1;
    types.layerSource[i] = t.layer ? indexOr(ORIGINS, t.layer.source, inferred) : 0;
    types.loc[i] = uint(t.metrics?.loc);
    types.members[i] = uint(t.metrics?.members);
    types.methods[i] = uint(t.metrics?.methods);
    types.complexity[i] = uint(t.metrics?.complexity);
    types.fileStart[i] = f;
    for (const span of t.files) {
      files.path[f] = intern(span.path);
      files.start[f] = uint(span.start);
      files.end[f] = uint(span.end);
      f++;
    }
  });
  types.fileStart[tc] = f;

  // Outer types must be in the same project and must not form cycles; otherwise the type counts as top-level.
  for (let i = 0; i < tc; i++) {
    const o = types.outer[i]!;
    if (o >= 0 && typeRows[o]!.project !== typeRows[i]!.project) types.outer[i] = -1;
  }
  const state = new Uint8Array(tc); // 0 = unseen, 1 = on the current chain, 2 = done
  for (let i = 0; i < tc; i++) {
    let cur = i;
    while (cur >= 0 && state[cur] === 0) {
      state[cur] = 1;
      const o = types.outer[cur]!;
      if (o >= 0 && state[o] === 1) {
        types.outer[cur] = -1;
        break;
      }
      cur = o;
    }
    cur = i;
    while (cur >= 0 && state[cur] === 1) {
      state[cur] = 2;
      cur = types.outer[cur]!;
    }
  }

  // --- members (grouped by type, model order within a type) ------------------------------------------
  let members: MemberColumns | null = null;
  if (model.members) {
    const start = types.memberStart;
    let mc = 0;
    for (const m of model.members) {
      const t = typeIndex.get(m.type);
      if (t === undefined) skipped.members++;
      else {
        start[t + 1]!++;
        mc++;
      }
    }
    for (let i = 0; i < tc; i++) start[i + 1]! += start[i]!;
    const cursor = start.slice(0, tc);
    members = {
      count: mc,
      id: new Uint32Array(mc),
      name: new Uint32Array(mc),
      type: new Uint32Array(mc),
      kind: new Uint8Array(mc),
      access: new Uint8Array(mc),
      flags: new Uint8Array(mc),
      file: new Int32Array(mc),
      start: new Uint32Array(mc),
      end: new Uint32Array(mc),
      loc: new Uint32Array(mc),
      complexity: new Uint32Array(mc),
    };
    const methodKind = MEMBER_KINDS.indexOf("method");
    const privateAccess = ACCESS_LEVELS.indexOf("private");
    for (const m of model.members) {
      const t = typeIndex.get(m.type);
      if (t === undefined) continue;
      const row = cursor[t]!++;
      members.id[row] = intern(m.id);
      members.name[row] = intern(m.name);
      members.type[row] = t;
      members.kind[row] = indexOr(MEMBER_KINDS, m.kind, methodKind);
      members.access[row] = indexOr(ACCESS_LEVELS, m.access, privateAccess);
      members.flags[row] = modifierFlags(m.modifiers);
      const fileSpan = types.fileStart[t + 1]! - types.fileStart[t]!;
      members.file[row] = m.file === null || m.file === undefined || m.file < 0 || m.file >= fileSpan ? -1 : m.file;
      members.start[row] = uint(m.start);
      members.end[row] = uint(m.end);
      members.loc[row] = uint(m.loc);
      members.complexity[row] = uint(m.complexity);
    }
  }
  types.foldHost = foldHosts(typeRows, types, files, members);

  return {
    source: model.source,
    strings,
    projects,
    types,
    files,
    members,
    edges: normalizeEdges(model, typeIndex, tc, skipped, docRefs),
    projectIndex,
    typeIndex,
    skipped,
    docRefs: docRefs.count,
  };
}

/** Outgoing edges of a type up to this many are sorted by insertion (`normalizeEdges`), more by a comparison sort. */
const INSERTION_SORT_MAX = 32;

function normalizeEdges(model: Model, typeIndex: Map<string, number>, typeCount: number, skipped: { edges: number }, docRefs: { count: number }): EdgeColumns {
  const raw = model.edges.length;
  const from = new Uint32Array(raw);
  const to = new Uint32Array(raw);
  const kind = new Uint8Array(raw);
  const locations = new Uint32Array(raw);
  const uncertain = new Uint8Array(raw);
  // The index of each kind once, not once per edge.
  const kinds = new Map<string, number>();
  let n = 0;
  for (const e of model.edges) {
    if (e.docCrefOnly === true) {
      docRefs.count++;
      continue;
    }
    const a = typeIndex.get(e.from);
    const b = typeIndex.get(e.to);
    if (a === undefined || b === undefined || a === b) {
      skipped.edges++;
      continue;
    }
    from[n] = a;
    to[n] = b;
    let k = kinds.get(e.kind);
    if (k === undefined) kinds.set(e.kind, (k = EDGE_KINDS.indexOf(normalizeEdgeKind(e.kind))));
    kind[n] = k;
    locations[n] = Math.max(1, uint(e.count));
    uncertain[n] = e.uncertain ? 1 : 0;
    n++;
  }

  // Counting sort by `from`, then each bucket by (to, kind): a small one by insertion, a large one (a hub type with
  // thousands of outgoing edges, where insertion would take quadratic time) by a comparison sort. Both are stable:
  // a bucket holds its edges in the order of the model, and edges of the same (to, kind) keep it.
  const start = new Uint32Array(typeCount + 1);
  for (let i = 0; i < n; i++) start[from[i]! + 1]!++;
  for (let i = 0; i < typeCount; i++) start[i + 1]! += start[i]!;
  const order = new Uint32Array(n);
  const cursor = start.slice(0, typeCount);
  for (let i = 0; i < n; i++) order[cursor[from[i]!]!++] = i;
  const key = (i: number) => to[i]! * 8 + kind[i]!;
  for (let t = 0; t < typeCount; t++) {
    const lo = start[t]!;
    const hi = start[t + 1]!;
    if (hi - lo > INSERTION_SORT_MAX) {
      // Edges of the same key in the order of the model: the bucket holds them by ascending edge index.
      order.subarray(lo, hi).sort((a, b) => key(a) - key(b) || a - b);
      continue;
    }
    for (let i = lo + 1; i < hi; i++) {
      const item = order[i]!;
      const k = key(item);
      let j = i - 1;
      while (j >= lo && key(order[j]!) > k) {
        order[j + 1] = order[j]!;
        j--;
      }
      order[j + 1] = item;
    }
  }

  // Emit, merging duplicates of (from, to, kind). A merged edge is uncertain only if all its parts are.
  const out: EdgeColumns = {
    count: 0,
    from: new Uint32Array(n),
    to: new Uint32Array(n),
    kind: new Uint8Array(n),
    locations: new Uint32Array(n),
    uncertain: new Uint8Array(n),
    outStart: new Uint32Array(typeCount + 1),
  };
  let m = 0;
  for (let i = 0; i < n; i++) {
    const e = order[i]!;
    if (m > 0 && out.from[m - 1] === from[e] && out.to[m - 1] === to[e] && out.kind[m - 1] === kind[e]) {
      out.locations[m - 1]! += locations[e]!;
      out.uncertain[m - 1]! &= uncertain[e]!;
      continue;
    }
    out.from[m] = from[e]!;
    out.to[m] = to[e]!;
    out.kind[m] = kind[e]!;
    out.locations[m] = locations[e]!;
    out.uncertain[m] = uncertain[e]!;
    m++;
  }
  if (m < n) {
    out.from = out.from.slice(0, m);
    out.to = out.to.slice(0, m);
    out.kind = out.kind.slice(0, m);
    out.locations = out.locations.slice(0, m);
    out.uncertain = out.uncertain.slice(0, m);
  }
  out.count = m;
  for (let i = 0; i < m; i++) out.outStart[out.from[i]! + 1]!++;
  for (let i = 0; i < typeCount; i++) out.outStart[i + 1]! += out.outStart[i]!;
  return out;
}
