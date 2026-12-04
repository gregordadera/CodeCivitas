/**
 * The data of the refactor list (AICB 0.5.530.212): the complex methods no test
 * aims at, most complex first, each resolved to its building (the type) and its floor (the member).
 *
 * The order is the provider's: by cyclomatic complexity, no score. `testState` says how tests reach the method:
 * `none` (no test reaches it through a recorded call), `indirect` (it runs under a test that does not aim at it,
 * `depth` calls behind), `unknown` (the walk cannot tell, `why`). A method reached only through an interface or a
 * virtual call reads as `none` (a test double may stand in there).
 */

import { readRefactorPriority } from "./model-facts.js";
import type { Model, RefactorItem } from "./model.js";

export interface RefactorEntry extends RefactorItem {
  /** Place in the provider's list, from 1. */
  rank: number;
  /** The type (building) of the member; null when the member is not in the model. */
  type: string | null;
  /** The member's name, for a label. */
  name: string | null;
}

export interface RefactorList {
  /** Most complex first, as the provider ranked them (at most 50). */
  entries: RefactorEntry[];
  /** Methods the rule lists in all (the list shows the first 50). */
  candidates: number | null;
  /** Per type ID the ranks of its entries: the buildings a view marks, with the floors in `entries`. */
  byType: Record<string, number[]>;
}

/** The refactor list; null without `analyses.refactorPriority`. */
export function refactorList(model: Pick<Model, "members" | "analyses">): RefactorList | null {
  const items = readRefactorPriority(model);
  if (!items) return null;
  const members = new Map((model.members ?? []).map((m) => [m.id, m]));
  const byType: Record<string, number[]> = {};
  const entries = items.map((item, i): RefactorEntry => {
    const m = members.get(item.member);
    const entry: RefactorEntry = { ...item, rank: i + 1, type: m?.type ?? null, name: m?.name ?? null };
    if (m) (byType[m.type] ??= []).push(i + 1);
    return entry;
  });
  const c = model.analyses?.refactorPriority?.candidates;
  return { entries, candidates: typeof c === "number" && Number.isInteger(c) && c >= 0 ? c : null, byType };
}
