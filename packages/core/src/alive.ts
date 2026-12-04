/**
 * "Why is it alive?": the counter-question of the lens Unused. For a type the analysis calls used, the
 * shortest way from the nearest root (a city gate) to it, as a row of types.
 *
 * The analysis itself runs on members and knows more than the model carries. This file answers from what the model
 * has: the verdicts and the relations between types. The way it finds is therefore *a* way along type relations, the
 * shortest one, not a record of how the analyser got there; and for some used types the type relations show no way
 * at all (top-level statements have no node, markup is not in the model). Then the answer is null and the caller
 * says so instead of guessing.
 *
 * How it searches, breadth first, each stage continuing from what the stages before reached:
 * 1. From the roots along "refers to": a root lives, and so does what it refers to. Roots are types the analysis
 *    marks as root, and used types with a member it marks as root. Candidates are never entered.
 * 2. The same, and also from a base type or interface to what inherits from or implements it: a call through an
 *    interface keeps every implementation alive. Such a step is marked `inherits`.
 * 3. From the types of test projects to what only tests reach (`testsOnly`); the root is then `test`.
 *
 * Pure; the model is not changed.
 */

import type { KnownRootKind, Model } from "./model.js";
import type { UsageReading } from "./usage.js";

export interface AliveStep {
  /** Type ID. */
  id: string;
  /** True when the step before is its base type or interface: it lives because that one is used. */
  inherits?: boolean;
}

export interface AlivePath {
  /** Kind of the root the way starts at; null for a kind the reader does not know. */
  root: KnownRootKind | null;
  /** From the root to the type, both included. A single step when the type is a root itself. */
  steps: AliveStep[];
}

/**
 * Prepares the search once per model and answers per type. Null for types without a way: candidates, types that
 * were not judged, unknown IDs, and used types the type relations do not reach.
 */
export function whyAlive(model: Model, reading: UsageReading): (typeId: string) => AlivePath | null {
  if (!reading.judged) return () => null;
  const refers = new Map<string, string[]>();
  const inherited = new Map<string, string[]>();
  const link = (map: Map<string, string[]>, from: string, to: string) => {
    const list = map.get(from);
    if (!list) map.set(from, [to]);
    else if (list[list.length - 1] !== to) list.push(to);
  };
  for (const e of model.edges) {
    if (e.from === e.to) continue;
    link(refers, e.from, e.to);
    if (e.kind === "inherit") link(inherited, e.to, e.from);
  }

  const testProjects = new Set(model.projects.filter((p) => p.isTest || p.outputKind === "test").map((p) => p.id));
  const inTests = new Set<string>();
  for (const t of model.types) if (testProjects.has(t.project)) inTests.add(t.id);
  const stateOf = (id: string) => reading.types.get(id)?.verdict.state;

  const rootOf = new Map<string, KnownRootKind | null>();
  const before = new Map<string, { from: string; inherits: boolean } | null>();
  const queue: string[] = [];
  const start = (id: string, root: KnownRootKind | null) => {
    if (before.has(id)) return;
    before.set(id, null);
    rootOf.set(id, root);
    queue.push(id);
  };
  /** Breadth first from `first` on in the queue; `enter` decides which types may be reached. */
  const spread = (enter: (id: string) => boolean, withInherited: boolean, first = 0) => {
    for (let i = first; i < queue.length; i++) {
      const id = queue[i]!;
      const visit = (next: string, inherits: boolean) => {
        if (before.has(next) || !enter(next)) return;
        before.set(next, { from: id, inherits });
        rootOf.set(next, rootOf.get(id) ?? null);
        queue.push(next);
      };
      for (const next of refers.get(id) ?? []) visit(next, false);
      if (withInherited) for (const next of inherited.get(id) ?? []) visit(next, true);
    }
  };

  // Roots: the type itself, or a used type through one of its members.
  const memberRoot = new Map<string, KnownRootKind | null>();
  for (const m of model.members ?? []) {
    const v = reading.members.get(m.id)?.verdict;
    if (v?.state === "root" && !memberRoot.has(m.type)) memberRoot.set(m.type, v.root);
  }
  for (const t of model.types) {
    if (inTests.has(t.id)) continue;
    const v = reading.types.get(t.id)?.verdict;
    if (v?.state === "root") start(t.id, v.root);
    else if (v?.state === "used" && memberRoot.has(t.id)) start(t.id, memberRoot.get(t.id)!);
  }
  const alive = (id: string) => !inTests.has(id) && (stateOf(id) === "used" || stateOf(id) === "root" || stateOf(id) === "notJudged");
  spread(alive, false);
  spread(alive, true);

  // Tests: what only they reach. Only the types of the tests are spread from.
  const tests = queue.length;
  for (const t of model.types) if (inTests.has(t.id)) start(t.id, "test");
  spread((id) => stateOf(id) === "testsOnly", false, tests);

  return (typeId) => {
    const state = stateOf(typeId);
    if (!before.has(typeId) || state === undefined || state === "unused" || state === "notJudged") return null;
    const steps: AliveStep[] = [];
    for (let id: string | undefined = typeId; id !== undefined; ) {
      const b: { from: string; inherits: boolean } | null = before.get(id) ?? null;
      steps.unshift(b?.inherits ? { id, inherits: true } : { id });
      id = b?.from;
    }
    return { root: rootOf.get(typeId) ?? null, steps };
  };
}
