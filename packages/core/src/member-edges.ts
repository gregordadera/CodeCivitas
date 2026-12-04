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
