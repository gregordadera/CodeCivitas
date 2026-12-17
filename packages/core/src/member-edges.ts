/**
 * The compact form of the relations between members (`memberEdgesCompact`, AICB 0.5.530.230): the relations as rows of
 * numbers instead of objects with member IDs, which are long. AICB itself: 3.1 MB instead of 61 MB. Readers turn it
 * into `memberEdges` once, when the file is read (`withMemberEdges`); everything else knows `memberEdges` only.
 *
 * The indices are positions in `members` as the file lists them, so the expansion must run before anything sorts or
 * filters the members. The compact form carries what a member edge carries: from, to, kind, count and generatedCount.
 */

import type { Edge, Member, Model } from "./model.js";

/** `Model.memberEdgesCompact`. */
export interface MemberEdgesCompact {
  /** The distinct kinds of the rows, sorted; open (`call`, `use`, `event` today), a reader keeps one it does not know. */
  kinds: string[];
  /** `[fromIndex, toIndex, kindIndex, count, generatedCount?]`; from and to are positions in `members`. */
  rows: number[][];
}

/** More rows than this are not read (Roslyn's compilers have 704,967). */
export const MEMBER_EDGE_ROWS_MAX = 10_000_000;
/** More kinds than this are not read, nor a kind longer than `MEMBER_EDGE_KIND_CHARS_MAX`. */
export const MEMBER_EDGE_KINDS_MAX = 1_000;
export const MEMBER_EDGE_KIND_CHARS_MAX = 100;
/** Rows read between two pauses of `withMemberEdgesSteps` (a few milliseconds). */
export const MEMBER_EDGE_STEP_ROWS = 20_000;

export interface ExpandedMemberEdges {
  /** The valid rows as edges, in their order; null when the form as a whole cannot be read. */
  edges: Edge[] | null;
  /** Rows that are not valid and are left out. */
  dropped: number;
  /** Why the form as a whole cannot be read (`edges` null). */
  problem?: string;
}

function isCount(v: unknown, min: number): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min;
}

/**
 * The member edges of the compact form against the members of the same file. Never throws: a row of another length, with
 * an index outside its list, a count below 1 or naming a member without an ID is left out and counted.
 */
export function expandMemberEdges(compact: unknown, members: readonly Member[] | undefined, rowsMax: number = MEMBER_EDGE_ROWS_MAX): ExpandedMemberEdges {
  return runToEnd(expandSteps(compact, members, rowsMax));
}

function runToEnd<T>(steps: Generator<void, T, undefined>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** `expandMemberEdges` in steps of `MEMBER_EDGE_STEP_ROWS` rows. */
function* expandSteps(compact: unknown, members: readonly Member[] | undefined, rowsMax: number): Generator<void, ExpandedMemberEdges, undefined> {
  const none = (problem: string): ExpandedMemberEdges => ({ edges: null, dropped: 0, problem });
  const c = (typeof compact === "object" && compact !== null ? compact : {}) as { kinds?: unknown; rows?: unknown };
  if (!Array.isArray(c.kinds) || !Array.isArray(c.rows)) return none("it has no lists of kinds and rows");
  if (!Array.isArray(members)) return none("the file has no members");
  if (c.kinds.length > MEMBER_EDGE_KINDS_MAX) return none(`it names more than ${MEMBER_EDGE_KINDS_MAX} kinds`);
  const rows = c.rows as unknown[];
  if (rows.length > rowsMax) return none(`it has more than ${rowsMax} rows`);
  const kinds = (c.kinds as unknown[]).map((k) => (typeof k === "string" && k !== "" && k.length <= MEMBER_EDGE_KIND_CHARS_MAX ? k : null));
  // One string per member, shared by every edge that names it.
  const ids = members.map((m) => (typeof m?.id === "string" && m.id !== "" ? m.id : null));
  const edges: Edge[] = [];
  let dropped = 0;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && i % MEMBER_EDGE_STEP_ROWS === 0) yield;
    const row = rows[i];
    if (!Array.isArray(row) || (row.length !== 4 && row.length !== 5)) {
      dropped++;
      continue;
    }
    const [f, t, k, count, generated] = row as unknown[];
    const from = isCount(f, 0) ? ids[f] : undefined;
    const to = isCount(t, 0) ? ids[t] : undefined;
    const kind = isCount(k, 0) ? kinds[k] : undefined;
    if (typeof from !== "string" || typeof to !== "string" || typeof kind !== "string" || !isCount(count, 1) || (row.length === 5 && !isCount(generated, 0))) {
      dropped++;
      continue;
    }
    const edge: Edge = { from, to, kind, count };
    if (isCount(generated, 1)) edge.generatedCount = generated;
    edges.push(edge);
  }
  return { edges, dropped };
}

/**
 * The model as its readers know it: `memberEdges` in the long form, without `memberEdgesCompact`. A model without the
 * compact form is returned as it is. A file with both keeps its `memberEdges` (they rest on no positions). Rows that
 * are not valid are left out and named in `warnings`; when no row of a filled list is valid, or the form cannot be
 * read, the model has no `memberEdges` ("not known", not "no relations").
 */
export function withMemberEdges(model: Model): Model {
  return runToEnd(withMemberEdgesSteps(model));
}

/**
 * `withMemberEdges` in steps, for a thread that must stay responsive (the server's main thread: 539,265 relations of
 * RavenDB take about 50 ms in one block).
 */
export function* withMemberEdgesSteps(model: Model): Generator<void, Model, undefined> {
  if (typeof model !== "object" || model === null || model.memberEdgesCompact === undefined) return model;
  const { memberEdgesCompact, ...out } = model;
  if (out.memberEdges !== undefined) return out;
  const { edges, dropped, problem } = yield* expandSteps(memberEdgesCompact, out.members, MEMBER_EDGE_ROWS_MAX);
  const warn = (text: string) => {
    out.warnings = [...(Array.isArray(out.warnings) ? out.warnings : []), text];
  };
  if (edges === null) warn(`The relations between members (memberEdgesCompact) were not read: ${problem}.`);
  else {
    if (edges.length > 0 || dropped === 0) out.memberEdges = edges;
    if (dropped > 0) warn(`${dropped} of ${edges.length + dropped} relations between members in memberEdgesCompact ${dropped === 1 ? "was" : "were"} not valid and ${dropped === 1 ? "is" : "are"} left out.`);
  }
  return out;
}

/** Why a row of the compact form is not read, in the order the reasons are looked for; a row counts under its first. */
export const COMPACT_ROW_FAULTS = ["shape", "number", "member", "kind", "count", "generatedCount"] as const;
export type CompactRowFault = (typeof COMPACT_ROW_FAULTS)[number];

/** What each {@link CompactRowFault} means, as a message says it. */
export const COMPACT_ROW_FAULT_TEXT: Record<CompactRowFault, string> = {
  shape: "no list of 4 or 5 entries",
  number: "an entry that is no whole number of at least 0",
  member: "fromIndex or toIndex outside members, or at a member without an ID",
  kind: "kindIndex outside kinds, or at a kind that is no text of 1 to 100 characters",
  count: "a count below 1",
  generatedCount: "a generatedCount that is no whole number of at least 0",
};

/** Some rows of one sort: how many, and the positions of the first few (`COMPACT_FIRST_ROWS`). */
export interface CompactRows {
  count: number;
  first: number[];
}

/** How many positions a {@link CompactRows} names. */
export const COMPACT_FIRST_ROWS = 5;

/** What `inspectMemberEdgesCompact` found. */
export interface CompactInspection {
  /** Why the form as a whole cannot be read; then nothing else is filled. */
  problem?: string;
  /** Rows in all, and those a reader takes. */
  rows: number;
  valid: number;
  /** The rows a reader leaves out, by their first reason. */
  faults: Partial<Record<CompactRowFault, CompactRows>>;
  /** Valid rows with the fromIndex, toIndex and kindIndex of a valid row before them (relations are one row per triple). */
  duplicates: CompactRows;
  /** Valid rows whose generatedCount is above their count. */
  generatedOverCount: CompactRows;
  /** Entries of `kinds` that stand there more than once, and the positions of those that are no text of 1 to 100 characters. */
  duplicateKinds: string[];
  badKinds: number[];
  /** `kinds` is not in ordinal order (it should be: the same relations then always give the same file). */
  unsortedKinds: boolean;
}

/** A valid row as `inspectMemberEdgesCompact` hands it on: its position, the positions it names, its numbers. */
export type CompactRowVisitor = (row: number, from: number, to: number, kind: number, count: number, generatedCount: number) => void;

/**
 * Looks at the compact form as `expandMemberEdges` reads it, without making an edge of any row: which rows a reader
 * leaves out and why, which relations stand there twice, where generatedCount exceeds count. For a check of a file
 * with some million rows: it holds three numbers per row beside the file, no objects. `each` sees every valid row.
 */
export function inspectMemberEdgesCompact(compact: unknown, members: readonly Member[] | undefined, each?: CompactRowVisitor, rowsMax: number = MEMBER_EDGE_ROWS_MAX): CompactInspection {
  const out: CompactInspection = { rows: 0, valid: 0, faults: {}, duplicates: { count: 0, first: [] }, generatedOverCount: { count: 0, first: [] }, duplicateKinds: [], badKinds: [], unsortedKinds: false };
  const none = (problem: string): CompactInspection => ({ ...out, problem });
  const c = (typeof compact === "object" && compact !== null ? compact : {}) as { kinds?: unknown; rows?: unknown };
  if (!Array.isArray(c.kinds) || !Array.isArray(c.rows)) return none("it has no lists of kinds and rows");
  if (!Array.isArray(members)) return none("the file has no members");
  if (c.kinds.length > MEMBER_EDGE_KINDS_MAX) return none(`it names more than ${MEMBER_EDGE_KINDS_MAX} kinds`);
  const rows = c.rows as unknown[];
  if (rows.length > rowsMax) return none(`it has more than ${rowsMax} rows`);
  out.rows = rows.length;

  const kinds = c.kinds as unknown[];
  const kindOk = kinds.map((k) => typeof k === "string" && k !== "" && k.length <= MEMBER_EDGE_KIND_CHARS_MAX);
  const seenKinds = new Set<unknown>();
  kinds.forEach((k, i) => {
    if (!kindOk[i]) out.badKinds.push(i);
    else if (seenKinds.has(k)) out.duplicateKinds.push(k as string);
    seenKinds.add(k);
    if (i > 0 && kindOk[i] && kindOk[i - 1] && (kinds[i - 1] as string) > (k as string)) out.unsortedKinds = true;
  });
  out.duplicateKinds = [...new Set(out.duplicateKinds)];

  const memberCount = members.length;
  const kindCount = Math.max(1, kinds.length);
  const hasId = new Uint8Array(memberCount);
  for (let i = 0; i < memberCount; i++) if (typeof members[i]?.id === "string" && members[i]!.id !== "") hasId[i] = 1;

  const note = (rows: CompactRows, row: number) => {
    if (rows.count++ < COMPACT_FIRST_ROWS) rows.first.push(row);
  };
  const fault = (reason: CompactRowFault, row: number) => note((out.faults[reason] ??= { count: 0, first: [] }), row);

  // Per valid row its fromIndex and one number for (toIndex, kindIndex); -1 marks a row that is left out. The key
  // stays exact: positions in a list of a file and at most 1,000 kinds are far below 2^53.
  const n = rows.length;
  const from = new Int32Array(n).fill(-1);
  const key = new Float64Array(n);
  const perFrom = new Uint32Array(memberCount + 1);
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || (row.length !== 4 && row.length !== 5)) {
      fault("shape", i);
      continue;
    }
    const f = row[0] as unknown;
    const t = row[1] as unknown;
    const k = row[2] as unknown;
    const count = row[3] as unknown;
    const generated = row.length === 5 ? (row[4] as unknown) : 0;
    if (!isCount(f, 0) || !isCount(t, 0) || !isCount(k, 0) || typeof count !== "number" || !Number.isSafeInteger(count)) fault("number", i);
    else if (f >= memberCount || t >= memberCount || hasId[f] === 0 || hasId[t] === 0) fault("member", i);
    else if (k >= kinds.length || !kindOk[k]) fault("kind", i);
    else if (count < 1) fault("count", i);
    else if (!isCount(generated, 0)) fault("generatedCount", i);
    else {
      out.valid++;
      from[i] = f;
      key[i] = t * kindCount + k;
      perFrom[f + 1]!++;
      if (generated > count) note(out.generatedOverCount, i);
      each?.(i, f, t, k, count, generated);
    }
  }

  // Duplicates: the valid rows in the order of their fromIndex (a counting sort), then each group by its key. Two rows
  // with the same three positions stand side by side; nothing is held per relation but its place.
  for (let f = 0; f < memberCount; f++) perFrom[f + 1]! += perFrom[f]!;
  const order = new Uint32Array(out.valid);
  const next = perFrom.slice(0, memberCount);
  for (let i = 0; i < n; i++) if (from[i]! >= 0) order[next[from[i]!]!++] = i;
  const duplicateRows: number[] = [];
  for (let f = 0; f < memberCount; f++) {
    const start = perFrom[f]!;
    const end = perFrom[f + 1]!;
    if (end - start < 2) continue;
    const group = order.subarray(start, end).sort((a, b) => key[a]! - key[b]! || a - b);
    for (let j = 1; j < group.length; j++) {
      if (key[group[j]!] !== key[group[j - 1]!]) continue;
      out.duplicates.count++;
      // The first few by their place in the file, not by the member they start at.
      if (duplicateRows.length < 1000) duplicateRows.push(group[j]!);
    }
  }
  out.duplicates.first = duplicateRows.sort((a, b) => a - b).slice(0, COMPACT_FIRST_ROWS);
  return out;
}
