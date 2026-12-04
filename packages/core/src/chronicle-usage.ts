/**
 * The state of use in the city chronicle (`chronicle.ts`): which types and members production code used at the
 * last visit and does not use now, and which it uses now and did not then.
 *
 * The print keeps one character per type and per member signature hash (`ModelPrint.use`), read by the reader rules of
 * `readUsage`: a member inside a candidate type shares its verdict, an enum member or a constructor the compiler
 * supplies lives with its type, test projects, generated types and projects not judged are not judged.
 *
 * What counts as a change of use: the line between "production code uses it" (`used`, `root`) and
 * "a candidate" (`unused`, `testsOnly`), crossed in either direction. A type or member that was used and is a candidate
 * now is *no longer used* (by nothing, or by tests only); one that was a candidate and is used now is *now used*. Not a
 * change of use: `used` and `root` (both are used), `unused` and `testsOnly` (both are candidates, which the lens Unused
 * lists), `likely` and `possible`, and anything with a side that is not judged. New and gone types and members are new
 * and gone, not changes of use.
 *
 * What is never said: a change of use where either print has no state of use (an analysis without `analyses.usage`, a
 * provider that does not judge, a print of an older version), where either side is not judged, or where the type is
 * matched on weak evidence only (an estimate). Members follow their type: when a type crosses the line, its members are
 * not counted again; members are compared only when both prints have members.
 *
 * Pure logic, no DOM and no Node.
 */

import type { Model, Usage } from "./model.js";
import { livesWithItsType } from "./model-facts.js";
import { compareStrings } from "./text.js";
import type { Verdict } from "./usage.js";

/**
 * Codes of the state of use in `ModelPrint.use`: `n` not judged, `u` used, `r` a root, `x` unused, `t` used by tests
 * only.
 */
export type UseCode = "n" | "u" | "r" | "x" | "t";

/** One row of `ModelPrint.use` is "" when the type and all its members are used (`u`), the usual case. */
export const USE_ALL_USED = "";

const CODE_OF_STATE: Readonly<Record<Verdict["state"], UseCode>> = { notJudged: "n", used: "u", root: "r", unused: "x", testsOnly: "t" };

/** Which of two codes a merged signature hash keeps (two members of one type with the same hash): the more used one. */
const RANK: Readonly<Record<UseCode, number>> = { n: 0, x: 1, t: 2, u: 3, r: 4 };

/** The code of a verdict of `readUsage`. */
export const useCodeOf = (v: Verdict): UseCode => CODE_OF_STATE[v.state] ?? "n";

/** The code of a `usage` as written, for a node that is judged: `readVerdict` of `usage.ts`, without what a candidate carries. */
function codeOfUsage(usage: Usage | undefined): UseCode {
  if (!usage || typeof usage !== "object") return "u";
  if (usage.state === "root") return "r";
  if (usage.state === "unused") return "x";
  if (usage.state === "testsOnly") return "t";
  // A state this reader does not know: no judgement rather than a wrong one.
  return "n";
}

/** The codes of a model's types and members by ID; null when the model carries no analysis of use. */
export interface UseCodes {
  type(id: string): UseCode;
  member(id: string): UseCode;
}

/**
 * The state of use of every type and member, by the reader rules of `readUsage` (`usage.ts`; a test holds them equal),
 * without the notes and the holds it reads besides: the print needs the state alone, and `readUsage` costs about as much
 * as the rest of the print (M with members: 180 ms). Null when the model carries no analysis of use.
 */
export function useCodesOf(model: Model): UseCodes | null {
  const analysis = model.analyses?.usage;
  if (!analysis || typeof analysis !== "object") return null;
  const notJudged = new Set(Array.isArray(analysis.notJudged) ? analysis.notJudged : []);
  const judgedProject = new Set(model.projects.filter((p) => !notJudged.has(p.id) && p.outputKind !== "test" && !p.isTest).map((p) => p.id));
  const types = new Map<string, UseCode>();
  for (const t of model.types) if (!types.has(t.id)) types.set(t.id, judgedProject.has(t.project) && !t.generated ? codeOfUsage(t.usage) : "n");
  const members = new Map<string, UseCode>();
  for (const m of model.members ?? []) {
    // Members are judged only inside a used type: inside a candidate they share its verdict; an enum member, a
    // constructor the compiler supplies and a primary constructor live with their type.
    const owner = types.get(m.type) ?? "n";
    members.set(m.id, owner === "n" ? "n" : owner === "x" || owner === "t" ? owner : livesWithItsType(m) ? "u" : codeOfUsage(m.usage));
  }
  return { type: (id) => types.get(id) ?? "n", member: (id) => members.get(id) ?? "n" };
}

/** The code two members of the same signature hash share. */
export function mergeUse(a: UseCode, b: UseCode): UseCode {
  return RANK[a] >= RANK[b] ? a : b;
}

/** True for a row of `ModelPrint.use` that is well formed for a type with `members` signature hashes. */
export function isUseRow(row: unknown, members: number): row is string {
  return typeof row === "string" && (row.length === 0 || row.length === members + 1) && /^[nurxt]*$/.test(row);
}

// --- the comparison ---------------------------------------------------------------------------------------------------

/** How a type or a member crossed the line between used and a candidate. */
export type UseChange = "unused" | "testsOnly" | "used";

const isUsed = (c: string) => c === "u" || c === "r";
const isCandidate = (c: string) => c === "x" || c === "t";

/** The change of use from `before` to `after`, or null when it is none (see the module comment). */
export function useChange(before: string, after: string): UseChange | null {
  if (isUsed(before) && isCandidate(after)) return after === "x" ? "unused" : "testsOnly";
  if (isCandidate(before) && isUsed(after)) return "used";
  return null;
}

/** Counts of the changes of use: no longer used (by nothing, by tests only), now used. */
export interface ChronicleUseCounts {
  unused: number;
  testsOnly: number;
  used: number;
}

/** A type whose use changed, or in which members changed their use. */
export interface ChronicleUseType {
  /** ID in the new model. */
  id: string;
  qualifiedName: string;
  /** The type itself crossed the line (its members with it, not counted apart). */
  type?: UseChange;
  /** Its members, when the type did not cross: no longer used (by nothing or by tests only), now used. */
  members?: [lost: number, gained: number];
}

/**
 * The changes of use between the two prints. Present in a report only when both prints carry the state of use
 * (`ModelPrint.use`); then it is the whole truth about the pairs both judged, also when it is all zero.
 */
export interface ChronicleUsage {
  types: ChronicleUseCounts;
  /** Absent when either print had no members: no member was compared. */
  members?: ChronicleUseCounts;
  /** The types concerned, those that crossed the line first, then by the number of members (at most `CHRONICLE_USE_MAX`). */
  list: ChronicleUseType[];
  /** All types concerned (the list may be cut). */
  count: number;
}

/** Types the report names with a change of use. */
export const CHRONICLE_USE_MAX = 20;

/** What the comparison of the state of use needs of the two prints and the matching of their types. */
export interface UseSides {
  /** `ModelPrint.use` of each print (absent: not compared). */
  before: readonly string[] | undefined;
  after: readonly string[] | undefined;
  /** `ModelPrint.types[r][11]` (the packed member signature hashes) of each print, by row. */
  sigsBefore: (row: number) => string;
  sigsAfter: (row: number) => string;
  /** Both prints have members. */
  members: boolean;
  hashChars: number;
  /** The types of the new model, in print order: ID and qualified name. */
  afterTypes: readonly { id: string; qualifiedName: string }[];
  /** Row of a type of the old model by its ID. */
  beforeRow: (id: string) => number | undefined;
  /** The old ID of a type of the new model (undefined: new); `weak`: matched on weak evidence only. */
  beforeOf: (id: string) => string | undefined;
  weak: (id: string) => boolean;
}

/** The changes of use between two prints (see the module comment); undefined when either print has no state of use. */
export function usageChanges(s: UseSides): ChronicleUsage | undefined {
  if (!s.before || !s.after) return undefined;
  const types: ChronicleUseCounts = { unused: 0, testsOnly: 0, used: 0 };
  const members: ChronicleUseCounts = { unused: 0, testsOnly: 0, used: 0 };
  const list: ChronicleUseType[] = [];
  const h = s.hashChars;
  for (let ra = 0; ra < s.afterTypes.length; ra++) {
    const ua: string = s.after[ra] ?? USE_ALL_USED;
    const t = s.afterTypes[ra]!;
    const old = s.beforeOf(t.id);
    if (old === undefined || s.weak(t.id)) continue;
    const rb = s.beforeRow(old);
    if (rb === undefined) continue;
    const ub: string = s.before[rb] ?? USE_ALL_USED;
    // The usual case: everything used on both sides.
    if (ub === USE_ALL_USED && ua === USE_ALL_USED) continue;
    const tb = ub === USE_ALL_USED ? "u" : ub[0]!;
    const ta = ua === USE_ALL_USED ? "u" : ua[0]!;
    // Not judged on a side: nothing is said, neither of the type nor of its members.
    if (tb === "n" || ta === "n") continue;
    const change = useChange(tb, ta);
    if (change) {
      types[change]++;
      list.push({ id: t.id, qualifiedName: t.qualifiedName, type: change });
      continue;
    }
    // A candidate on both sides: its members share its verdict.
    if (!s.members || !isUsed(tb)) continue;
    const sb = s.sigsBefore(rb);
    const sa = s.sigsAfter(ra);
    let lost = 0;
    let gained = 0;
    let i = 0;
    let j = 0;
    while (i < sb.length && j < sa.length) {
      const x = sb.slice(i, i + h);
      const y = sa.slice(j, j + h);
      const cmp = compareStrings(x, y);
      if (cmp < 0) i += h;
      else if (cmp > 0) j += h;
      else {
        const mb: string = ub === USE_ALL_USED ? "u" : (ub[1 + i / h] ?? "n");
        const ma: string = ua === USE_ALL_USED ? "u" : (ua[1 + j / h] ?? "n");
        const m = mb === "n" || ma === "n" ? null : useChange(mb, ma);
        if (m) {
          members[m]++;
          if (m === "used") gained++;
          else lost++;
        }
        i += h;
        j += h;
      }
    }
    if (lost + gained > 0) list.push({ id: t.id, qualifiedName: t.qualifiedName, members: [lost, gained] });
  }
  const size = (x: ChronicleUseType) => (x.members ? x.members[0] + x.members[1] : 0);
  list.sort((x, y) => Number(y.type !== undefined) - Number(x.type !== undefined) || size(y) - size(x) || compareStrings(x.qualifiedName, y.qualifiedName));
  const out: ChronicleUsage = { types, list: list.slice(0, CHRONICLE_USE_MAX), count: list.length };
  if (s.members) out.members = members;
  return out;
}

/** Types and members no longer used and now used, in all. */
export function useTotals(u: ChronicleUsage): { lostTypes: number; lostMembers: number; gainedTypes: number; gainedMembers: number } {
  const m = u.members ?? { unused: 0, testsOnly: 0, used: 0 };
  return { lostTypes: u.types.unused + u.types.testsOnly, lostMembers: m.unused + m.testsOnly, gainedTypes: u.types.used, gainedMembers: m.used };
}
