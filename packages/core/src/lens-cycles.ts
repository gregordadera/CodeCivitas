/**
 * The data of the lens Cycles (AICB 0.5.530.211): the dependency cycles between
 * types, per city, with the closed path a view draws and, for each building, the cycle it stands in.
 *
 * The cycles come from the provider (`analyses.cycles`, `source: "provider"`). A model without that analysis gets the
 * same lens from its type relations (`source: "computed"`): the strongly connected components (Tarjan) of two or more
 * types over every kind of relation but those only a documentation cref makes, tests and generated code included,
 * each type on its own (a nested type is not merged into its outer one). That is the provider's definition, so both
 * sources agree on the sets; the closed path may differ where a cycle has several shortest ones.
 *
 * This is not the cycle finding of the lens Architecture (`lens-architecture.ts`), which merges nested types into
 * their outermost type, leaves tests and generated code apart and ranks the relations that close a ring. This lens
 * shows the cycles as the analysis states them; `nested` marks a cycle of one type and its nested types only, which is
 * common and mostly harmless.
 *
 * Pure functions on the model; IDs are model IDs (a view finds the building of a type by its ID).
 */

import { countsAsRelation, readCycles, CYCLE_EDGES_LISTED } from "./model-facts.js";
import type { Model } from "./model.js";

export type CycleSource = "provider" | "computed";

export interface TypeCycle {
  /** Type IDs, in ordinal order. */
  types: string[];
  /** One shortest closed path through `types[0]`, in path order; its last type relates back to the first. */
  path: string[];
  /** Project IDs of its types, in ordinal order: the cities it touches. */
  projects: string[];
  /** Relations (from, to, kind) inside it; null when the provider did not say. */
  relations: number | null;
  /** Relations inside it, at most `CYCLE_EDGES_LISTED`. */
  edges: { from: string; to: string; kind: string }[];
  /** All its types are one type and the types nested in it. */
  nested: boolean;
}

export interface TypeCycles {
  source: CycleSource;
  /** Largest first. */
  cycles: TypeCycle[];
  typesInCycles: number;
  /** Types of the largest cycle (0 without cycles). */
  largest: number;
  /** Per type ID the index of the cycle it stands in (cycles are disjoint); a type in none is absent. */
  cycleOf: Record<string, number>;
  /** Per project ID the indices of the cycles that touch it, largest first. */
  byCity: Record<string, number[]>;
}

/** The type cycles of a model: the provider's, or computed from its relations when it has none. */
export function typeCycles(model: Pick<Model, "types" | "edges" | "analyses">): TypeCycles {
  const given = readCycles(model);
  const projectOf = new Map(model.types.map((t) => [t.id, t.project]));
  const outermost = outermostOf(model);
  const raw: { types: string[]; path: string[]; relations: number | null; edges: { from: string; to: string; kind: string }[] }[] = given
    ? given.map((c) => ({ types: c.nodes, path: c.cycle, relations: c.edgeCount ?? null, edges: c.edges ?? [] }))
    : computeTypeCycles(model);
  const cycles: TypeCycle[] = raw.map((c) => {
    const projects = [...new Set(c.types.map((id) => projectOf.get(id)).filter((p): p is string => p !== undefined))].sort(ordinal);
    const outer = new Set(c.types.map((id) => outermost(id)));
    return { types: c.types, path: c.path, projects, relations: c.relations, edges: c.edges, nested: outer.size === 1 };
  });
  const cycleOf: Record<string, number> = {};
  const byCity: Record<string, number[]> = {};
  let typesInCycles = 0;
  cycles.forEach((c, i) => {
    typesInCycles += c.types.length;
    for (const id of c.types) cycleOf[id] = i;
    for (const p of c.projects) (byCity[p] ??= []).push(i);
  });
  return { source: given ? "provider" : "computed", cycles, typesInCycles, largest: cycles[0]?.types.length ?? 0, cycleOf, byCity };
}

/** The cycle a type stands in, or null. */
export function cycleOfType(cycles: TypeCycles, typeId: string): TypeCycle | null {
  const i = cycles.cycleOf[typeId];
  return i === undefined ? null : cycles.cycles[i]!;
}

/** Ordinal comparison of two strings (UTF-16 code units), as the provider sorts IDs. */
export const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The type cycles of the relations alone: strongly connected components of at least two types (iterative Tarjan),
 * largest first, at equal size by their first type. Relations to IDs that are no type of the model and relations only
 * a documentation cref makes are left out; a type relating to itself is no cycle.
 */
export function computeTypeCycles(model: Pick<Model, "types" | "edges">): { types: string[]; path: string[]; relations: number; edges: { from: string; to: string; kind: string }[] }[] {
  const ids = model.types.map((t) => t.id);
  const index = new Map<string, number>();
  ids.forEach((id, i) => index.set(id, i));
  const n = ids.length;
  const succ: number[][] = Array.from({ length: n }, () => []);
  for (const e of model.edges) {
    if (!countsAsRelation(e)) continue;
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    succ[a]!.push(b);
  }
  // Successors deduplicated and in ordinal order of their IDs: the closed path is then the same on every run.
  for (const list of succ) {
    const unique = [...new Set(list)];
    unique.sort((x, y) => ordinal(ids[x]!, ids[y]!));
    list.length = 0;
    list.push(...unique);
  }
  const components = stronglyConnectedLists(succ).filter((c) => c.length >= 2);
  // The relations inside each cycle, in one pass over the relations.
  const componentOf = new Int32Array(n).fill(-1);
  components.forEach((c, k) => {
    for (const i of c) componentOf[i] = k;
  });
  const inside = components.map(() => new Map<string, { from: string; to: string; kind: string }>());
  for (const e of model.edges) {
    if (!countsAsRelation(e) || e.from === e.to) continue;
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined || b === undefined) continue;
    const k = componentOf[a]!;
    if (k < 0 || componentOf[b] !== k) continue;
    inside[k]!.set(`${e.from}\u0000${e.to}\u0000${e.kind}`, { from: e.from, to: e.to, kind: e.kind });
  }
  const out = components.map((members, k) => {
    const types = members.map((i) => ids[i]!).sort(ordinal);
    const sorted = [...inside[k]!.values()].sort((x, y) => ordinal(x.from, y.from) || ordinal(x.to, y.to) || ordinal(x.kind, y.kind));
    return { types, path: shortestCycle(index.get(types[0]!)!, succ, new Set(members)).map((i) => ids[i]!), relations: sorted.length, edges: sorted.slice(0, CYCLE_EDGES_LISTED) };
  });
  out.sort((x, y) => y.types.length - x.types.length || ordinal(x.types[0]!, y.types[0]!));
  return out;
}

/** Strongly connected components of a graph of successor lists (iterative Tarjan, no recursion depth limit). */
function stronglyConnectedLists(succ: readonly (readonly number[])[]): number[][] {
  const n = succ.length;
  const order = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const out: number[][] = [];
  const work: number[] = [];
  const next = new Int32Array(n);
  let counter = 0;
  for (let root = 0; root < n; root++) {
    if (order[root] !== -1) continue;
    work.push(root);
    while (work.length > 0) {
      const v = work[work.length - 1]!;
      if (order[v] === -1) {
        order[v] = low[v] = counter++;
        stack.push(v);
        onStack[v] = 1;
      }
      const list = succ[v]!;
      if (next[v]! < list.length) {
        const w = list[next[v]!++]!;
        if (order[w] === -1) work.push(w);
        else if (onStack[w]) low[v] = Math.min(low[v]!, order[w]!);
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1]!;
        low[parent] = Math.min(low[parent]!, low[v]!);
      }
      if (low[v] === order[v]) {
        const component: number[] = [];
        let w: number;
        do {
          w = stack.pop()!;
          onStack[w] = 0;
          component.push(w);
        } while (w !== v);
        out.push(component);
      }
    }
  }
  return out;
}

/** A shortest closed path from `start` back to it inside `inside` (breadth first), without repeating `start` at the end. */
function shortestCycle(start: number, succ: readonly (readonly number[])[], inside: ReadonlySet<number>): number[] {
  const from = new Map<number, number>([[start, -1]]);
  const queue = [start];
  for (let q = 0; q < queue.length; q++) {
    const v = queue[q]!;
    for (const w of succ[v]!) {
      if (!inside.has(w)) continue;
      if (w === start) {
        const path: number[] = [];
        for (let x = v; x !== -1; x = from.get(x)!) path.push(x);
        return path.reverse();
      }
      if (from.has(w)) continue;
      from.set(w, v);
      queue.push(w);
    }
  }
  return [];
}

/** The outermost type of a type (following `outer`), with a guard against a loop in foreign data. */
function outermostOf(model: Pick<Model, "types">): (id: string) => string {
  const outerOf = new Map(model.types.map((t) => [t.id, t.outer]));
  return (id) => {
    let current = id;
    for (let steps = 0; steps < 64; steps++) {
      const o = outerOf.get(current);
      if (typeof o !== "string" || !outerOf.has(o)) return current;
      current = o;
    }
    return current;
  };
}
