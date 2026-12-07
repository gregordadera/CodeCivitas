/**
 * The relations between groups of a comparison: type relations summed per pair of districts or projects, the cycles
 * between them (strongly connected components) that are new, changed or gone, and the dependency rank of the projects
 * as `deriveModel` computes it. Plain numbers per side, apart from the matching.
 */

import { dependencyRank, type Flow } from "./graph.js";
import type { Model } from "./model.js";
import { push, readSide, type Side } from "./compare-side.js";
import type { CycleChange, GroupRelationChange, ListChange } from "./compare-types.js";
import { compareLabels, compareStrings } from "./text.js";

// --- relations, cycles, layering -------------------------------------------------------------------

interface GroupSum {
  edges: number;
  locations: number;
}

/** Type relations summed per pair of groups (`groupOf` per type row); relations inside one group are left out. */
export function sumGroups(side: Side, groupOf: Int32Array, groups: number): Map<number, GroupSum> {
  const out = new Map<number, GroupSum>();
  for (let e = 0; e < side.edgeCount; e++) {
    const f = groupOf[side.edgeFrom[e]!]!;
    const t = groupOf[side.edgeTo[e]!]!;
    if (f === t) continue;
    const key = f * groups + t;
    const s = out.get(key);
    if (s) {
      s.edges++;
      s.locations += side.edgeLocations[e]!;
    } else out.set(key, { edges: 1, locations: side.edgeLocations[e]! });
  }
  return out;
}

/** Strongly connected components (Tarjan, iterative) of a graph given as pair keys `from * n + to`. */
function components(n: number, pairs: Iterable<number>): Int32Array {
  const start = new Uint32Array(n + 1);
  const list: number[] = [];
  for (const k of pairs) {
    list.push(k);
    start[Math.floor(k / n) + 1]!++;
  }
  for (let v = 0; v < n; v++) start[v + 1]! += start[v]!;
  const adj = new Uint32Array(list.length);
  const cursor = start.slice(0, n);
  for (const k of list) adj[cursor[Math.floor(k / n)]!++] = k % n;

  const comp = new Int32Array(n).fill(-1);
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack = new Int32Array(n);
  const callNode = new Int32Array(n);
  const callEdge = new Uint32Array(n);
  let sp = 0;
  let counter = 0;
  let count = 0;
  for (let s = 0; s < n; s++) {
    if (index[s]! >= 0) continue;
    let depth = 0;
    callNode[depth] = s;
    callEdge[depth++] = start[s]!;
    index[s] = low[s] = counter++;
    stack[sp++] = s;
    onStack[s] = 1;
    while (depth > 0) {
      const v = callNode[depth - 1]!;
      const e = callEdge[depth - 1]!;
      if (e < start[v + 1]!) {
        callEdge[depth - 1] = e + 1;
        const w = adj[e]!;
        if (index[w]! < 0) {
          index[w] = low[w] = counter++;
          stack[sp++] = w;
          onStack[w] = 1;
          callNode[depth] = w;
          callEdge[depth++] = start[w]!;
        } else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
        continue;
      }
      if (low[v] === index[v]) {
        let w: number;
        do {
          w = stack[--sp]!;
          onStack[w] = 0;
          comp[w] = count;
        } while (w !== v);
        count++;
      }
      depth--;
      if (depth > 0) {
        const u = callNode[depth - 1]!;
        low[u] = Math.min(low[u]!, low[v]!);
      }
    }
  }
  return comp;
}

export function cycleChanges(n: number, keys: string[], before: Map<number, GroupSum>, after: Map<number, GroupSum>, present: { before: Uint8Array; after: Uint8Array }): CycleChange[] {
  const cb = components(n, before.keys());
  const ca = components(n, after.keys());
  const groupsOf = (comp: Int32Array, live: Uint8Array) => {
    const m = new Map<number, number[]>();
    for (let v = 0; v < n; v++) if (live[v]) push(m, comp[v]!, v);
    return [...m.values()].filter((g) => g.length >= 2);
  };
  const sizeOf = (comp: Int32Array) => {
    const s = new Map<number, number>();
    for (let v = 0; v < n; v++) s.set(comp[v]!, (s.get(comp[v]!) ?? 0) + 1);
    return s;
  };
  const sizeB = sizeOf(cb);
  const sizeA = sizeOf(ca);
  // New relations inside a component of the new model, per component, in one pass.
  const addedInside = new Map<number, { from: string; to: string }[]>();
  for (const k of after.keys()) {
    const f = Math.floor(k / n);
    const t = k % n;
    if (ca[f] === ca[t] && !before.has(k)) push(addedInside, ca[f]!, { from: keys[f]!, to: keys[t]! });
  }
  const out: CycleChange[] = [];
  for (const group of groupsOf(ca, present.after)) {
    const seen = new Map<number, number>();
    for (const v of group) if (present.before[v] && sizeB.get(cb[v]!)! >= 2) seen.set(cb[v]!, (seen.get(cb[v]!) ?? 0) + 1);
    if (seen.size === 1 && [...seen][0]![1] === group.length && sizeB.get(cb[group[0]!]!) === group.length) continue;
    const state = [...seen.values()].some((k) => k >= 2) ? "changed" : "new";
    const added = (addedInside.get(ca[group[0]!]!) ?? []).sort((x, y) => compareStrings(x.from, y.from) || compareStrings(x.to, y.to));
    out.push({ members: group.map((v) => keys[v]!).sort(compareStrings), state, added });
  }
  for (const group of groupsOf(cb, present.before)) {
    const seen = new Map<number, number>();
    for (const v of group) if (present.after[v] && sizeA.get(ca[v]!)! >= 2) seen.set(ca[v]!, (seen.get(ca[v]!) ?? 0) + 1);
    if ([...seen.values()].some((k) => k >= 2)) continue;
    out.push({ members: group.map((v) => keys[v]!).sort(compareStrings), state: "gone", added: [] });
  }
  return out.sort((x, y) => compareStrings(x.members.join("\n"), y.members.join("\n")) || compareStrings(x.state, y.state));
}

export function groupDiff(keys: string[], n: number, before: Map<number, GroupSum>, after: Map<number, GroupSum>): ListChange<GroupRelationChange> {
  const make = (k: number, s: GroupSum): GroupRelationChange => ({ from: keys[Math.floor(k / n)]!, to: keys[k % n]!, edges: s.edges, locations: s.locations });
  const order = (x: GroupRelationChange, y: GroupRelationChange) => compareStrings(x.from, y.from) || compareStrings(x.to, y.to);
  const added: GroupRelationChange[] = [];
  const removed: GroupRelationChange[] = [];
  for (const [k, s] of after) if (!before.has(k)) added.push(make(k, s));
  for (const [k, s] of before) if (!after.has(k)) removed.push(make(k, s));
  return { added: added.sort(order), removed: removed.sort(order) };
}

interface Ranked {
  rank: Int32Array;
  cycle: Int32Array;
  /** Flow per project pair key `from * projects + to`. */
  flow: Map<number, Flow>;
}

/** The dependency rank of the projects exactly as `deriveModel` computes it (same edges, weights and order). */
export function rankProjects(side: Side): Ranked {
  const pc = side.projects.length;
  const weights = new Map<number, number>();
  for (let e = 0; e < side.edgeCount; e++) {
    const f = side.typeProject[side.edgeFrom[e]!]!;
    const t = side.typeProject[side.edgeTo[e]!]!;
    if (f === t) continue;
    const key = f * pc + t;
    weights.set(key, (weights.get(key) ?? 0) + side.edgeLocations[e]!);
  }
  const keys = [...weights.keys()].sort((x, y) => x - y);
  const edges = keys.map((k) => ({ from: Math.floor(k / pc), to: k % pc, weight: weights.get(k)! }));
  const lower = side.projects.map((p) => p.name.toLowerCase());
  const order = side.projects
    .map((_, p) => p)
    .sort((a, b) => compareLabels(lower[a]!, side.projects[a]!.name, lower[b]!, side.projects[b]!.name) || compareStrings(side.projects[a]!.id, side.projects[b]!.id));
  const ranked = dependencyRank(pc, edges, order);
  const flow = new Map<number, Flow>();
  keys.forEach((k, i) => flow.set(k, ranked.flow[i]!));
  return { rank: ranked.rank, cycle: ranked.cycle, flow };
}

/** The dependency rank per project row, as `deriveModel` gives it in `projectRank`. Exposed for tests. */
export function projectRanks(model: Model): Int32Array {
  return rankProjects(readSide(model)).rank;
}
