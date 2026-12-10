/**
 * The data of the lens Tests per building (AICB 0.5.530.211): which tests reach
 * a type or a member (`testedBy`), with the cap of the list in view ("10 of 37 tests").
 *
 * The provider reads it from the member relations (at most one method between the test and the target, no dispatch
 * through an interface or base member); no test was run, and reaching is not covering. A node without `testedBy` is
 * reached by no test the walk follows, or the model does not say (`analyses.testedBy` absent: null).
 *
 * The part is large (about a fifth of the model on a large solution), so the provider asks for it only on request.
 */

import { readTestedBy, readTestedByTypes, testedByTotal, testedByTypesTotal } from "./model-facts.js";
import type { Model, TestedBy, TestedByType } from "./model.js";

export interface NodeTests {
  /** Strongest reason first, as the provider ranked them; at most the cap. */
  tests: TestedBy[];
  /** All tests that reach it. */
  total: number;
  /** More tests reach it than are listed. */
  capped: boolean;
  /**
   * The test classes among all its tests, with how many of their methods reach it (testedBy version 2); absent in an
   * older model. Complete unless `typesTotal` is there.
   */
  types?: TestedByType[];
  /** How many test classes reach it in all, where `types` is capped. */
  typesTotal?: number;
}

export interface TestedByLens {
  /** Most tests listed per node; null when the model does not say. */
  cap: number | null;
  /** Per type ID reached by a test. */
  byType: Record<string, NodeTests>;
  /** Per member ID reached by a test. */
  byMember: Record<string, NodeTests>;
  /** Test methods that reach something, as the provider counted them; null when it did not say. */
  tests: number | null;
}

/** The tests of one node, or null when none is listed. */
export function testsOf(node: { testedBy?: unknown; testedByTotal?: unknown; testedByTypes?: unknown; testedByTypesTotal?: unknown }): NodeTests | null {
  const tests = readTestedBy(node.testedBy);
  if (tests.length === 0) return null;
  const total = testedByTotal(node);
  const out: NodeTests = { tests, total, capped: total > tests.length };
  const types = readTestedByTypes(node.testedByTypes);
  if (types !== null && types.length > 0) {
    out.types = types;
    const typesTotal = testedByTypesTotal(node);
    if (typesTotal !== null) out.typesTotal = typesTotal;
  }
  return out;
}

/** The lens Tests per building; null without `analyses.testedBy`. */
export function testedByLens(model: Pick<Model, "types" | "members" | "analyses">): TestedByLens | null {
  const a = model.analyses?.testedBy;
  if (!a || typeof a !== "object") return null;
  const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
  const byType: Record<string, NodeTests> = {};
  const byMember: Record<string, NodeTests> = {};
  for (const t of model.types) {
    const n = testsOf(t);
    if (n) byType[t.id] = n;
  }
  for (const m of model.members ?? []) {
    const n = testsOf(m);
    if (n) byMember[m.id] = n;
  }
  const cap = count(a.cap);
  return { cap: cap !== null && cap > 0 ? cap : null, byType, byMember, tests: count(a.tests) };
}

/** "1 test", "4 tests", "10 of 37 tests": the count a card or a label shows. */
export function testsCountText(n: Pick<NodeTests, "tests" | "total">): string {
  const shown = n.tests.length;
  if (n.total > shown) return `${shown} of ${n.total} tests`;
  return `${n.total} ${n.total === 1 ? "test" : "tests"}`;
}
