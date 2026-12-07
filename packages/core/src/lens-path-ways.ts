/**
 * The lens Path (`lens-path.ts`): the shortest ways that pass every type once, their count, and the way round a hub.
 */

import { How, marksOf, stepCosts, type PathGraph } from "./lens-path-graph.js";
import { nodeDist, nodeLabels, reach, sameWay, search, T, transitions, wayOf, type Search } from "./lens-path-search.js";
import { COUNT_STEPS, DETOUR_MAX, PATH_VARIANTS, PATH_WAYS, type PathWay } from "./lens-path-types.js";

interface Between {
  ways: PathWay[];
  equal: number;
  /** The variants ran out (`PATH_VARIANTS`) before the shortest way that passes every type once was certain. */
  limited: boolean;
}

/**
 * One variant of the search: is there a walk at all with the forbidden states, and how long? Distances only, cheap.
 * Then backward from the target as deep as that, and the search with labels only over the nodes whose two distances
 * add up to no more than the length: the nodes on a shortest walk (a few hundred instead of the whole solution). The
 * backward distances ignore the forbidden states: they can only be shorter, so no node of a shortest walk is left out.
 */
function walksTo(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked: Uint8Array | undefined, forbidden: Uint8Array | undefined): Search | null {
  const opt = { ...(blocked ? { blocked } : {}), ...(forbidden ? { forbidden } : {}) };
  const probe = reach(pg, seeds, { out: true, mask, stopAt: target, slot: 0, ...opt });
  const D = probe.depth;
  let reached = false;
  for (let u = 0; u < pg.n && !reached; u++) if (target[u] && D > 0 && nodeDist(probe, u) === D) reached = true;
  if (!reached) return null;
  const targets: number[] = [];
  for (let u = 0; u < pg.n; u++) if (target[u]) targets.push(u);
  const back = reach(pg, targets, { out: false, mask, maxDepth: D, slot: 1, ...(blocked ? { blocked } : {}) });
  const allowed = new Uint8Array(pg.n);
  for (let v = 0; v < pg.n; v++) {
    const f = nodeDist(probe, v);
    const b = nodeDist(back, v);
    if (f >= 0 && b >= 0 && f + b <= D) allowed[v] = 1;
  }
  return search(pg, seeds, { out: true, mask, k: PATH_WAYS, stopAt: target, allowed, ...opt });
}

/**
 * The steps of a shortest walk on from state `st` (layer `L` of the forward search `s`), each node sequence once:
 * into the state without the bit wherever the step allows it (it allows more), into the one with it only where the
 * step can only go up. Calls `visit` with the next state.
 */
function walkSteps(pg: PathGraph, s: Search, c: Int8Array, st: number, isSeed: Uint8Array, blocked: Uint8Array | undefined, forbidden: Uint8Array | undefined, visit: (to: number) => void): void {
  const v = st >> 1;
  const f = st & 1;
  if (!isSeed[v] && blocked && blocked[v]) return;
  const L = s.layer[st]!;
  for (let e = pg.outStart[v]!, end = pg.outStart[v + 1]!; e < end; e++) {
    const u = pg.outTo[e]!;
    const no0 = forbidden !== undefined && forbidden[2 * u] === 1;
    transitions(c, 3 * e, true, f, no0);
    if (T[0]! >= 0 && !no0) {
      if (s.layer[2 * u] === L + 1) visit(2 * u);
    } else if (c[3 * e + How.Up]! >= 0 && !(forbidden && forbidden[2 * u + 1]) && s.layer[2 * u + 1] === L + 1) visit(2 * u + 1);
  }
}

/**
 * The equally short ways of a variant: the walks of the shortest length counted backward (each node sequence once),
 * then those that pass every type once listed into `seen` while `budget` lasts. Returns the walks (saturating at
 * 1e15) and whether the list is complete.
 */
function countWays(pg: PathGraph, s: Search, seeds: readonly number[], target: Uint8Array, mask: number, blocked: Uint8Array | undefined, forbidden: Uint8Array | undefined, seen: Set<string>, budget: { steps: number }): { walks: number; complete: boolean } {
  const D = s.depth;
  const c = stepCosts(pg, mask, false).out;
  const isSeed = marksOf(pg.n, seeds);
  const byLayer: number[][] = Array.from({ length: D + 2 }, () => []);
  for (let st = 0; st < 2 * pg.n; st++) {
    const l = s.layer[st]!;
    if (l > 0 && l <= D + 1) byLayer[l]!.push(st);
  }
  const count = new Map<number, number>();
  for (const st of byLayer[D + 1]!) if (target[st >> 1]) count.set(st, 1);
  for (let L = D; L >= 1; L--) {
    for (const st of byLayer[L]!) {
      let sum = 0;
      walkSteps(pg, s, c, st, isSeed, blocked, forbidden, (to) => (sum += count.get(to) ?? 0));
      if (sum > 0) count.set(st, Math.min(1e15, sum));
    }
  }
  let walks = 0;
  for (const st of byLayer[1]!) walks = Math.min(1e15, walks + (count.get(st) ?? 0));
  if (walks > budget.steps) {
    budget.steps = 0;
    return { walks, complete: false };
  }
  let complete = true;
  const onWay = new Uint8Array(pg.n);
  const nodes: number[] = [];
  const walk = (st: number): void => {
    if (--budget.steps < 0) {
      complete = false;
      return;
    }
    if (s.layer[st] === D + 1) {
      seen.add(nodes.join(","));
      return;
    }
    const next: number[] = [];
    walkSteps(pg, s, c, st, isSeed, blocked, forbidden, (to) => {
      if ((count.get(to) ?? 0) > 0 && !onWay[to >> 1]) next.push(to);
    });
    for (const to of next) {
      if (!complete) return;
      onWay[to >> 1] = 1;
      nodes.push(to >> 1);
      walk(to);
      nodes.pop();
      onWay[to >> 1] = 0;
    }
  };
  for (const st of byLayer[1]!) {
    if (!complete) break;
    if ((count.get(st) ?? 0) === 0) continue;
    onWay[st >> 1] = 1;
    nodes.push(st >> 1);
    walk(st);
    nodes.pop();
    onWay[st >> 1] = 0;
  }
  return { walks, complete };
}

/**
 * The states reached forward from `starts` over every step a walk may take with the forbidden states (both states of
 * a node where both are possible: a reach, no layers). For the test whether a variant can use a node at all.
 */
function stateReach(pg: PathGraph, starts: readonly number[], mask: number, isSeed: Uint8Array, blocked: Uint8Array | undefined, forbidden: Uint8Array): Uint8Array {
  const c = stepCosts(pg, mask, false).out;
  const seen = new Uint8Array(2 * pg.n);
  const queue: number[] = [];
  for (const st of starts) if (!forbidden[st] && !seen[st]) (seen[st] = 1), queue.push(st);
  for (let h = 0; h < queue.length; h++) {
    const st = queue[h]!;
    const v = st >> 1;
    if (!isSeed[v] && blocked && blocked[v]) continue;
    for (let e = pg.outStart[v]!, end = pg.outStart[v + 1]!; e < end; e++) {
      const u = pg.outTo[e]!;
      const at = 3 * e;
      const s0 = 2 * u;
      if ((c[at]! >= 0 || (c[at + How.Down]! >= 0 && (st & 1) === 0)) && !forbidden[s0] && !seen[s0]) (seen[s0] = 1), queue.push(s0);
      if (c[at + How.Up]! >= 0 && !forbidden[s0 + 1] && !seen[s0 + 1]) (seen[s0 + 1] = 1), queue.push(s0 + 1);
    }
  }
  return seen;
}

/**
 * Whether a walk from the seeds to the target can pass state `st` in the variant `forbidden` (walks, so more than
 * ways): if not, no way of the variant passes its node, and the variant holds no way that its sibling of the split
 * does not hold.
 */
function canPass(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked: Uint8Array | undefined, forbidden: Uint8Array, st: number): boolean {
  const isSeed = marksOf(pg.n, seeds);
  if (!stateReach(pg, seeds.map((v) => 2 * v), mask, isSeed, blocked, forbidden)[st]) return false;
  if (!isSeed[st >> 1] && blocked && blocked[st >> 1]) return false;
  const on = stateReach(pg, [st], mask, isSeed, blocked, forbidden);
  for (let u = 0; u < pg.n; u++) if (target[u] && (on[2 * u] || on[2 * u + 1])) return true;
  return false;
}

/** The first node a way passes twice, -1 if none. */
export function repeatedNode(w: PathWay): number {
  const seen = new Set<number>();
  for (const s of w.stations) {
    if (seen.has(s.node)) return s.node;
    seen.add(s.node);
  }
  return -1;
}

/**
 * The shortest ways from the seeds to the target that pass every type once, the best `PATH_WAYS` by score. The
 * search over states may find a shorter walk that passes a type twice: up from `S` to its interface `I` (the state
 * with the bit), round a cycle back to `I` (without it) and down to an implementation. Cutting the loop is no way, as
 * a step up is never followed by a dispatch. Then the search splits into two variants that cannot hold that walk but
 * hold every way that passes `I` once: `I` only reached without the bit, and `I` only reached with it. Each variant is
 * a search as before, the shortest first, until no variant can be shorter than the ways found (branch and bound;
 * `PATH_VARIANTS` at most, `limited` when they run out). Without such walks it is one search, as before.
 */
export function simpleWays(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked?: Uint8Array, o: { variants?: number; count?: boolean } = {}): Between {
  const most = o.variants ?? PATH_VARIANTS;
  const open: { forbidden: Uint8Array | undefined; bound: number }[] = [{ forbidden: undefined, bound: 0 }];
  let best = Infinity;
  let found: PathWay[] = [];
  let variants = 0;
  let limited = false;
  // The count of equally short ways per length, as a variant may hold a way of its length only below its labels.
  const counts = new Map<number, { seen: Set<string>; exact: boolean; walks: number }>();
  const budget = { steps: COUNT_STEPS };
  while (open.length > 0) {
    let at = 0;
    // The lowest bound first, of equal bounds the last split (depth first: a way is found after a few splits, not after
    // all variants of one depth).
    for (let i = 1; i < open.length; i++) if (open[i]!.bound <= open[at]!.bound) at = i;
    if (open[at]!.bound > best) break;
    if (variants === most) {
      // A variant left could hold a shorter way, or a better one of the same length.
      limited = true;
      break;
    }
    const { forbidden } = open.splice(at, 1)[0]!;
    variants++;
    const s = walksTo(pg, seeds, target, mask, blocked, forbidden);
    if (!s || s.depth > best) continue;
    const labels: { st: number; j: number; score: number }[] = [];
    for (let u = 0; u < pg.n; u++) if (target[u] && nodeDist(s, u) === s.depth) labels.push(...nodeLabels(s, u));
    labels.sort((x, y) => x.score - y.score || x.st - y.st || x.j - y.j);
    let twice = -1;
    const mine: PathWay[] = [];
    for (const l of labels) {
      const w = wayOf(pg, s, l.st, l.j, mask);
      const again = repeatedNode(w);
      if (again >= 0) {
        // The labels below this one may hide better ways that pass every type once: split, unless enough came first.
        if (twice < 0 && mine.length < PATH_WAYS) twice = again;
        continue;
      }
      if (!mine.some((x) => sameWay(x, w))) mine.push(w);
    }
    if (mine.length > 0 && s.depth < best) {
      best = s.depth;
      found = [];
    }
    for (const w of mine) {
      const same = found.findIndex((x) => sameWay(x, w));
      if (same < 0) found.push(w);
      else if (w.score < found[same]!.score) found[same] = w;
    }
    if (o.count !== false) {
      let count = counts.get(s.depth);
      if (!count) counts.set(s.depth, (count = { seen: new Set(), exact: true, walks: 0 }));
      const counted = countWays(pg, s, seeds, target, mask, blocked, forbidden, count.seen, budget);
      count.exact &&= counted.complete;
      count.walks = Math.max(count.walks, counted.walks);
    }
    if (twice >= 0) {
      // Two variants: the node only without the bit (the state with it forbidden), and only with it. Ways that do not
      // pass the node are in both; where one variant cannot pass the node at all (a walk into it cannot go on to the
      // target), it holds nothing the other does not, and only the other is searched. So a node that leads only round
      // its cycle (an interface used by a context it uses) costs one variant, not a doubling.
      const kids = [1, 0].map((bit) => {
        const f = forbidden ? forbidden.slice() : new Uint8Array(2 * pg.n);
        f[2 * twice + bit] = 1;
        return { f, other: 2 * twice + (1 - bit) };
      });
      const useless = kids.map((k) => !canPass(pg, seeds, target, mask, blocked, k.f, k.other));
      kids.forEach((k, i) => {
        if (useless[i] && !useless[1 - i]!) return;
        if (useless[i] && i === 1) return;
        open.push({ forbidden: k.f, bound: s.depth });
      });
    }
  }
  found.sort((x, y) => x.score - y.score);
  const count = counts.get(best);
  const equal = !count || found.length === 0 ? 0 : count.exact ? count.seen.size : Math.max(count.seen.size, count.walks);
  return { ways: found.slice(0, PATH_WAYS), equal, limited };
}

export function waysBetween(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked?: Uint8Array): Between {
  const found = simpleWays(pg, seeds, target, mask, blocked);
  if (blocked || found.ways.length === 0) return found;
  // The trap: the best way runs through a hub. Search round the hubs; a way at most DETOUR_MAX longer comes first.
  let ways = found.ways;
  const hubs = ways[0]!.stations.slice(1, -1).map((st) => st.node).filter((v) => pg.hub[v]);
  if (hubs.length > 0) {
    const around = simpleWays(pg, seeds, target, mask, pg.hub).ways[0];
    if (around && around.hops <= ways[0]!.hops + DETOUR_MAX) {
      around.around = hubs[0]!;
      ways = [around, ...ways.filter((w) => !sameWay(w, around))].slice(0, PATH_WAYS);
    }
  }
  return { ...found, ways };
}
