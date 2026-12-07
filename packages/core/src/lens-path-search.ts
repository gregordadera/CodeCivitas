/**
 * The lens Path (`lens-path.ts`): the searches over the merged graph, and a way read from a search.
 */

import { How, stepCosts, stepOf, type PathGraph } from "./lens-path-graph.js";
import type { PathStation, PathStep, PathWay } from "./lens-path-types.js";

// ---------------------------------------------------------------------------------------------------------------
// Breadth-first by layers over states.
//
// A state is a node and one bit (`2 * node + bit`). In a forward search the bit says that the step into the node went
// up to a base type: no dispatch step may follow. In a backward search it says that the step out of the node goes
// down (dispatch): the step into it may not go up. The state without the bit allows more, so a node gets the bit only
// where that is cheaper, and never in a later layer than without it.

/**
 * The two ways to go on from state bit `f` over the entry with costs `c[at..at+3]`: into state bit 0 (cheapest
 * allowed way that does not set the bit) and into bit 1 (the way that sets it, only if cheaper, or whenever it is
 * possible with `force1`: the state without the bit is forbidden). Written to `T`.
 */
export const T = new Int8Array(4);
export function transitions(c: Int8Array, at: number, out: boolean, f: number, force1 = false): void {
  const plain = c[at]!;
  const up = c[at + 1]!;
  const down = c[at + 2]!;
  let h0 = -1;
  let c0 = -1;
  let h1 = -1;
  let c1 = -1;
  if (plain >= 0) {
    h0 = How.Plain;
    c0 = plain;
  }
  if (out) {
    // Forward: up sets the bit; down is allowed from bit 0 only.
    if (down >= 0 && f === 0 && (c0 < 0 || down < c0)) {
      h0 = How.Down;
      c0 = down;
    }
    if (up >= 0 && (c0 < 0 || up < c0)) {
      h1 = How.Up;
      c1 = up;
    }
  } else {
    // Backward: down sets the bit; up is allowed from bit 0 only.
    if (up >= 0 && f === 0 && (c0 < 0 || up < c0)) {
      h0 = How.Up;
      c0 = up;
    }
    if (down >= 0 && (c0 < 0 || down < c0)) {
      h1 = How.Down;
      c1 = down;
    }
  }
  if (force1 && h1 < 0) {
    const sets = out ? up : down;
    if (sets >= 0) {
      h1 = out ? How.Up : How.Down;
      c1 = sets;
    }
  }
  T[0] = h0;
  T[1] = c0;
  T[2] = h1;
  T[3] = c1;
}

interface SearchOptions {
  out: boolean;
  mask: number;
  /** Labels kept per state, 1 or more (distances alone: `reach`). */
  k: number;
  /** Nodes the search does not go beyond (a test is a start, never a station in the middle of a gate's way). */
  noExpand?: Uint8Array;
  /** Nodes that may not be stations in the middle. */
  blocked?: Uint8Array;
  /** Only these nodes may be reached (besides the seeds): the nodes on some shortest way. */
  allowed?: Uint8Array;
  /** Stops at the first layer that holds a node of it (its labels are complete then). */
  stopAt?: Uint8Array;
  /** Follows certain relations only. */
  certainOnly?: boolean;
  /** States (`2 * node + bit`) that may not be entered: the variants of the search for a way without repeats. */
  forbidden?: Uint8Array;
}

export interface Search {
  /** Per state: layer plus one; 0 = not reached. */
  layer: Int32Array;
  /** Labels per state (`k` each): score, the state and label before, the entry of the step and how it was taken. */
  score: Int32Array;
  pred: Int32Array;
  predLabel: Uint8Array;
  entry: Int32Array;
  how: Uint8Array;
  labels: Uint8Array;
  k: number;
  out: boolean;
  /** The last layer searched. */
  depth: number;
}

interface ScoredBuffers {
  layer: Int32Array;
  score: Int32Array;
  pred: Int32Array;
  predLabel: Uint8Array;
  entry: Int32Array;
  how: Uint8Array;
  labels: Uint8Array;
}

/**
 * Buffers of the searches, one set per number of labels and two for distances, kept per graph. A search's result is
 * read before the next search of the same kind starts (the callers take the ways out first), so they can be
 * reused; JavaScript runs one question at a time.
 */
const scored = new WeakMap<PathGraph, Map<number, ScoredBuffers>>();
const reached = new WeakMap<PathGraph, { layer: Int32Array; queue: Int32Array }[]>();

function scoredBuffers(pg: PathGraph, k: number): ScoredBuffers {
  let byK = scored.get(pg);
  if (!byK) scored.set(pg, (byK = new Map()));
  let b = byK.get(k);
  if (!b) {
    const states = pg.n * 2;
    b = {
      layer: new Int32Array(states),
      score: new Int32Array(states * k),
      pred: new Int32Array(states * k),
      predLabel: new Uint8Array(states * k),
      entry: new Int32Array(states * k),
      how: new Uint8Array(states * k),
      labels: new Uint8Array(states),
    };
    byK.set(k, b);
  }
  return b;
}

function reachBuffers(pg: PathGraph, slot: number): { layer: Int32Array; queue: Int32Array } {
  let list = reached.get(pg);
  if (!list) reached.set(pg, (list = []));
  let b = list[slot];
  if (!b) list[slot] = b = { layer: new Int32Array(pg.n * 2), queue: new Int32Array(pg.n * 2) };
  return b;
}

export function search(pg: PathGraph, seeds: readonly number[], o: SearchOptions): Search {
  const k = o.k;
  const kk = Math.max(1, k);
  // Buffers kept with the graph (a question at L would otherwise allocate about 13 MB); only what is read before it is
  // written is cleared: the layers and the label counts.
  const buf = scoredBuffers(pg, kk);
  const { layer: layerOf, score, pred, predLabel, entry, how, labels } = buf;
  layerOf.fill(0);
  labels.fill(0);
  const start = o.out ? pg.outStart : pg.inStart;
  const next = o.out ? pg.outTo : pg.inFrom;
  const costs = stepCosts(pg, o.mask, o.certainOnly === true);
  const c = o.out ? costs.out : costs.in;
  const seed = new Uint8Array(pg.n);
  let frontier: number[] = [];
  for (const v of seeds) {
    if (seed[v]) continue;
    seed[v] = 1;
    const st = 2 * v;
    layerOf[st] = 1;
    if (k > 0) {
      labels[st] = 1;
      score[st * k] = 0;
      predLabel[st * k] = 0;
      how[st * k] = 0;
      pred[st * k] = -1;
      entry[st * k] = -1;
    }
    frontier.push(st);
  }
  let depth = 0;
  const blocked = o.blocked;
  const noExpand = o.noExpand;
  const allowed = o.allowed;
  const forbidden = o.forbidden;
  while (frontier.length > 0) {
    if (o.stopAt && frontier.some((st) => o.stopAt![st >> 1])) break;
    const layer: number[] = [];
    const L = depth + 2;
    for (const st of frontier) {
      const v = st >> 1;
      const f = st & 1;
      if (!seed[v] && ((blocked && blocked[v]) || (noExpand && noExpand[v]))) continue;
      const middle = seed[v] ? 0 : pg.stationCost[v]!;
      for (let e = start[v]!, end = start[v + 1]!; e < end; e++) {
        const u = next[e]!;
        if (allowed && !allowed[u]) continue;
        const no0 = forbidden !== undefined && forbidden[2 * u] === 1;
        transitions(c, 3 * e, o.out, f, no0);
        if (T[0]! >= 0 && !no0) relax(2 * u, st, e, T[0]!, T[1]! + middle);
        if (T[2]! >= 0 && !(forbidden && forbidden[2 * u + 1])) relax(2 * u + 1, st, e, T[2]!, T[3]! + middle);
      }
    }
    frontier = layer;
    depth++;

    function relax(to: number, from: number, e: number, h: number, cost: number): void {
      const d = layerOf[to]!;
      if (d !== 0 && d !== L) return;
      if (to & 1) {
        // The state with the bit allows less: not where the node was reached without it before (or, with distances
        // only, at all). The state without the bit is reached even after the one with it: it allows more.
        const other = layerOf[to ^ 1]!;
        if (other !== 0 && (other < L || k === 0)) return;
      }
      if (d === 0) {
        layerOf[to] = L;
        layer.push(to);
      }
      if (k === 0) return;
      for (let j = 0; j < labels[from]!; j++) insert(to, score[from * k + j]! + cost, from, j, e, h);
    }
  }
  return { layer: layerOf, score, pred, predLabel, entry, how, labels, k: kk, out: o.out, depth };

  /** The walks of label `ja` at state `a` and label `jb` at state `b` (same layer) pass the same nodes. */
  function sameNodes(a: number, ja: number, b: number, jb: number): boolean {
    while (a >= 0 && b >= 0) {
      if (a >> 1 !== b >> 1) return false;
      if (a === b && ja === jb) return true;
      const ia = a * k + ja;
      const ib = b * k + jb;
      a = pred[ia]!;
      ja = predLabel[ia]!;
      b = pred[ib]!;
      jb = predLabel[ib]!;
    }
    return a < 0 && b < 0;
  }

  function insert(to: number, s: number, from: number, j: number, e: number, h: number): void {
    const base = to * k;
    let m = labels[to]!;
    if (m === k && s >= score[base + k - 1]!) return;
    // The same nodes by another state before (a step taken as a use and as an inheritance): only the cheaper one is
    // kept, as every way on from here is the same way for both.
    for (let i = 0; i < m; i++) {
      if (!sameNodes(pred[base + i]!, predLabel[base + i]!, from, j)) continue;
      if (score[base + i]! <= s) return;
      for (let q = i; q < m - 1; q++) {
        score[base + q] = score[base + q + 1]!;
        pred[base + q] = pred[base + q + 1]!;
        predLabel[base + q] = predLabel[base + q + 1]!;
        entry[base + q] = entry[base + q + 1]!;
        how[base + q] = how[base + q + 1]!;
      }
      m--;
      break;
    }
    if (m < k) m++;
    let p = m - 1;
    while (p > 0 && score[base + p - 1]! > s) {
      score[base + p] = score[base + p - 1]!;
      pred[base + p] = pred[base + p - 1]!;
      predLabel[base + p] = predLabel[base + p - 1]!;
      entry[base + p] = entry[base + p - 1]!;
      how[base + p] = how[base + p - 1]!;
      p--;
    }
    score[base + p] = s;
    pred[base + p] = from;
    predLabel[base + p] = j;
    entry[base + p] = e;
    how[base + p] = h;
    labels[to] = m;
  }
}

interface ReachOptions {
  out: boolean;
  mask: number;
  certainOnly?: boolean;
  noExpand?: Uint8Array;
  blocked?: Uint8Array;
  /** Stops at the first layer that holds a node of it. */
  stopAt?: Uint8Array;
  /** Searches no deeper than this many steps. */
  maxDepth?: number;
  /** Which of the two kept buffers (two distance searches are read together). */
  slot: 0 | 1;
  /** States that may not be entered (`SearchOptions.forbidden`). */
  forbidden?: Uint8Array;
}

/**
 * Distances only, the same states and steps as `search` with a lean loop: the reach of `onward`, the count of the
 * gates that reach a type, and the two probes that narrow the search for a way to the nodes on a shortest one.
 */
export function reach(pg: PathGraph, seeds: readonly number[], o: ReachOptions): Search {
  const { layer: layerOf, queue } = reachBuffers(pg, o.slot);
  layerOf.fill(0);
  const seed = new Uint8Array(pg.n);
  const start = o.out ? pg.outStart : pg.inStart;
  const next = o.out ? pg.outTo : pg.inFrom;
  const c = (o.out ? stepCosts(pg, o.mask, o.certainOnly === true).out : stepCosts(pg, o.mask, o.certainOnly === true).in);
  const { blocked, noExpand, stopAt, forbidden } = o;
  const maxDepth = o.maxDepth ?? Infinity;
  let tail = 0;
  for (const v of seeds) {
    if (seed[v]) continue;
    seed[v] = 1;
    layerOf[2 * v] = 1;
    queue[tail++] = 2 * v;
  }
  // Forward the step up sets the bit and forbids a dispatch after it; backward the dispatch sets it and forbids up.
  const setsBit = o.out ? How.Up : How.Down;
  const bitForbids = o.out ? How.Down : How.Up;
  let head = 0;
  let depth = 0;
  while (head < tail) {
    const layerEnd = tail;
    if (stopAt) {
      let hit = false;
      for (let i = head; i < layerEnd && !hit; i++) if (stopAt[queue[i]! >> 1]) hit = true;
      if (hit) break;
    }
    if (depth >= maxDepth) break;
    const L = depth + 2;
    for (; head < layerEnd; head++) {
      const st = queue[head]!;
      const v = st >> 1;
      const f = st & 1;
      if (!seed[v] && ((blocked && blocked[v]) || (noExpand && noExpand[v]))) continue;
      for (let e = start[v]!, end = start[v + 1]!; e < end; e++) {
        const u = next[e]!;
        const at = 3 * e;
        // Into the state without the bit: plain, or the way that the bit would forbid when we are without it.
        const free = c[at]! >= 0 || (c[at + bitForbids]! >= 0 && f === 0);
        const no0 = forbidden !== undefined && forbidden[2 * u] === 1;
        if (free && !no0) {
          const s0 = 2 * u;
          if (layerOf[s0] === 0) {
            layerOf[s0] = L;
            queue[tail++] = s0;
          }
        } else if (c[at + setsBit]! >= 0 && !(forbidden && forbidden[2 * u + 1])) {
          const s1 = 2 * u + 1;
          if (layerOf[s1] === 0 && layerOf[s1 - 1] === 0) {
            layerOf[s1] = L;
            queue[tail++] = s1;
          }
        }
      }
    }
    depth++;
  }
  const none = new Int32Array(0);
  return { layer: layerOf, score: none, pred: none, predLabel: new Uint8Array(0), entry: none, how: new Uint8Array(0), labels: new Uint8Array(0), k: 1, out: o.out, depth };
}

/** The layer at which a node was reached in either state, -1 if not. */
export function nodeDist(s: Search, v: number): number {
  const a = s.layer[2 * v]!;
  const b = s.layer[2 * v + 1]!;
  if (a === 0 && b === 0) return -1;
  return (a === 0 ? b : b === 0 ? a : Math.min(a, b)) - 1;
}

/** The labels of a node at its layer, both states, best first. */
export function nodeLabels(s: Search, v: number): { st: number; j: number; score: number }[] {
  const d = nodeDist(s, v);
  const out: { st: number; j: number; score: number }[] = [];
  if (d < 0) return out;
  for (const st of [2 * v, 2 * v + 1]) {
    if (s.layer[st] !== d + 1) continue;
    for (let j = 0; j < s.labels[st]!; j++) out.push({ st, j, score: s.score[st * s.k + j]! });
  }
  return out.sort((a, b) => a.score - b.score || a.st - b.st || a.j - b.j);
}

/** The way of label `j` at state `st`: from the seed to its node (forward), or from its node to the seed (backward). */
export function wayOf(pg: PathGraph, s: Search, st: number, j: number, mask: number): PathWay {
  const nodes: number[] = [];
  const entries: number[] = [];
  const hows: number[] = [];
  let x = st;
  let l = j;
  while (x >= 0) {
    nodes.push(x >> 1);
    const i = x * s.k + l;
    entries.push(s.entry[i]!);
    hows.push(s.how[i]!);
    l = s.predLabel[i]!;
    x = s.pred[i]!;
  }
  const g = pg.graph;
  const station = (node: number, step: PathStep | null): PathStation => ({ node, step, city: g.cityOf[node]!, holder: g.holderOf[node]! });
  const stations: PathStation[] = [];
  if (s.out) {
    // Forward: the nodes run from the end back to the seed; entries[i] is the step into nodes[i].
    nodes.reverse();
    entries.reverse();
    hows.reverse();
    for (let i = 0; i < nodes.length; i++) {
      const e = entries[i]!;
      stations.push(station(nodes[i]!, e < 0 ? null : stepOf(pg, pg.outBits[e]!, mask, pg.outLoc[e]!, nodes[i - 1]!, hows[i]!)));
    }
  } else {
    // Backward: the nodes run in way order, from the start to the seed. entries[t] is the entry (in the incoming CSR of
    // nodes[t + 1]) of the relation nodes[t] → nodes[t + 1]: the step into nodes[t + 1].
    for (let t = 0; t < nodes.length; t++) {
      const e = t > 0 ? entries[t - 1]! : -1;
      stations.push(station(nodes[t]!, e < 0 ? null : stepOf(pg, pg.inBits[e]!, mask, pg.inLoc[e]!, nodes[t - 1]!, hows[t - 1]!)));
    }
  }
  return { stations, hops: stations.length - 1, score: s.score[st * s.k + j]! };
}

export const sameWay = (a: PathWay, b: PathWay) => a.stations.length === b.stations.length && a.stations.every((s, i) => s.node === b.stations[i]!.node);
