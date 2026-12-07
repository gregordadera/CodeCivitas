/**
 * The ways with up to two corners between two sides (`route`, `landscape.ts`), tier by tier; where they all fail, or
 * the best of them runs in more water than it has to, the search on a grid (`gridRoute`) competes. The candidates are
 * kept flat and taken cheapest first (`candidatesInOrder`).
 */

import { BUSY_COST, busyMetres, CORNER_COST, inside, intersects, pathCost, segmentRect, WET_COST, wetCost, type Rect, type Tracks } from "./landscape-common.js";
import { GRID_GREED, gridRoute } from "./landscape-grid.js";
import { LAYOUT } from "./params.js";

/** Free lines tried for the middle part of a way with two corners, besides the middle and both ends. */
const TWO_CORNER_LINES = 6;

/**
 * Whole numbers in [lo, hi]: the preferred value, steps of `step` around it, both ends and three points between,
 * in this order and without repeats. `taken`: sorted, disjoint open intervals `[lo, hi, lo, hi, …]` (`takenLines`) of
 * values an earlier crossing of the same two sides already holds; for each value inside one, the nearest free values
 * on either side follow, so a later bridge lands right next to an earlier one instead of jumping to the far end of the
 * side.
 */
function samples(lo: number, hi: number, prefer: number, step: number, many: boolean, taken: readonly number[] = []): number[] {
  if (lo > hi) return [];
  const out: number[] = [];
  const add = (v: number) => {
    const c = Math.min(hi, Math.max(lo, Math.round(v)));
    if (!out.includes(c)) out.push(c);
  };
  add(prefer);
  for (let j = 1; j <= (many ? 3 : 1); j++) {
    add(prefer - j * step);
    add(prefer + j * step);
  }
  add(lo);
  add(hi);
  if (many) for (let k = 1; k <= 3; k++) add(lo + ((hi - lo) * k) / 4);
  if (taken.length === 0) return out;
  /** Index of the interval that holds v (strictly inside), or -1. */
  const holder = (v: number): number => {
    let l = 0;
    let h = taken.length / 2 - 1;
    while (l <= h) {
      const m = (l + h) >> 1;
      if (v <= taken[m * 2]!) h = m - 1;
      else if (v >= taken[m * 2 + 1]!) l = m + 1;
      else return m * 2;
    }
    return -1;
  };
  const base = out.length;
  for (let n = 0; n < base; n++) {
    const k = holder(out[n]!);
    if (k < 0) continue;
    // The ends of a disjoint interval are free (the intervals are open), unless rounding puts them inside a neighbour.
    for (const x of [Math.floor(taken[k]!), Math.ceil(taken[k + 1]!)]) if (x >= lo && x <= hi && holder(x) < 0 && !out.includes(x)) out.push(x);
  }
  return out;
}

/**
 * The open intervals of centre lines that the stretches `busy` hold across their length, sorted and merged: on the x
 * axis those of upright stretches, on the z axis those of level ones (a square one on both). A way of half width `hw`
 * whose centre line lies inside one comes closer than `clear` to the stretch.
 */
function takenLines(busy: readonly Rect[], hw: number, clear: number, alongX: boolean): number[] {
  const spans: [number, number][] = [];
  for (const o of busy) {
    const across = alongX ? o.x1 - o.x0 : o.z1 - o.z0;
    const along = alongX ? o.z1 - o.z0 : o.x1 - o.x0;
    if (across <= along) spans.push(alongX ? [o.x0 - clear - hw, o.x1 + clear + hw] : [o.z0 - clear - hw, o.z1 + clear + hw]);
  }
  spans.sort((u, v) => u[0] - v[0] || u[1] - v[1]);
  const out: number[] = [];
  for (const [u, v] of spans) {
    const n = out.length;
    if (n > 0 && u < out[n - 1]!) out[n - 1] = Math.max(out[n - 1]!, v);
    else out.push(u, v);
  }
  return out;
}

/**
 * The ways from the edge of `a` to the edge of `b`, tier by tier: straight, one corner, two corners. A way is
 * returned as soon as one tier has a valid candidate; within a tier the cheapest wins, counting `busy`.
 *
 * `wet`: areas a way may cross but should not run along (water); every metre of the centre line inside one costs
 * `WET_COST` more, on `tracks` only `SHARED_WET_COST`. With wet areas all tiers compete, and a grid search looks for a
 * drier way unless the best of them stays within `wetFloor` metres of water (what the way cannot avoid: the belts
 * of the two sides, straight across). The crossings between cities pass all water of their group and the tracks of
 * the ways laid before; the roads to the border crossings abroad (`abroad.ts`) the water of the regions that do not
 * hold their city. `greed`: the weight of the distance to the goal in the grid search (`GRID_GREED`, 1 for the
 * cheapest way on the grid).
 */
export function route(
  a: Rect,
  b: Rect,
  obstacles: readonly Rect[],
  bounds: Rect,
  width: number,
  anchorA: [number, number],
  anchorB: [number, number],
  busy: readonly Rect[],
  wet: readonly Rect[] = [],
  wetFloor = 0,
  tracks: Tracks | null = null,
  greed = GRID_GREED,
): number[] | null {
  const hw = width / 2;
  const clear = LAYOUT.crossingClearance;
  const step = width + 2 * clear;
  /**
   * The water of a way. With `limit`: stops once `base` plus the water so far reaches it (every stretch adds a cost of
   * zero or more, so the whole would too), for a way that cannot win any more.
   */
  const wetOf = (p: number[], base = 0, limit = Infinity): number => {
    let cost = 0;
    for (let s = 0; s + 3 < p.length; s += 2) {
      const ax = p[s]!;
      const az = p[s + 1]!;
      const bx = p[s + 2]!;
      const bz = p[s + 3]!;
      cost += wetCost(ax, az, bx, bz, wet, tracks ? (az === bz ? tracks.alongX.get(az) : tracks.alongZ.get(ax)) : undefined, hw);
      if (base + cost >= limit) return cost;
    }
    return cost;
  };

  /** `true` if the way keeps clear of everything; the first segment may touch `a`, the last `b`. */
  const valid = (p: number[]): boolean => {
    const segments = p.length / 2 - 1;
    for (let s = 0; s < segments; s++) {
      const r = segmentRect(p[s * 2]!, p[s * 2 + 1]!, p[s * 2 + 2]!, p[s * 2 + 3]!, hw);
      if (!inside(r, bounds)) return false;
      if (s > 0 && intersects(r, a, clear)) return false;
      if (s < segments - 1 && intersects(r, b, clear)) return false;
      for (const o of obstacles) if (intersects(r, o, clear)) return false;
    }
    return true;
  };
  const busyCost = (p: number[]): number => {
    let cost = 0;
    for (let s = 0; s + 3 < p.length; s += 2) {
      const r = segmentRect(p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!, hw);
      for (const o of busy) if (intersects(r, o, 1)) cost += BUSY_COST;
    }
    return cost;
  };
  // The candidate ways, kept flat (`candidates`), their points made into an array only for the few `pick` looks at: a
  // route weighs up to some thousand, of which it mostly looks at a few dozen (before, one object and
  // array per candidate: the same ways, in the same order, by the same arithmetic). The cost of a candidate without the
  // water and the earlier crossings: its length, `CORNER_COST` per corner and half the distance of both ends from their
  // anchors.
  const c = candidates;
  c.n = 0;
  const way = (x0: number, z0: number, x1: number, z1: number, x2 = 0, z2 = 0, x3 = 0, z3 = 0, size = 2): void => {
    const k = c.n;
    if (k === c.cost.length) growCandidates(c);
    const p = c.points;
    const o = k * 8;
    p[o] = x0;
    p[o + 1] = z0;
    p[o + 2] = x1;
    p[o + 3] = z1;
    p[o + 4] = x2;
    p[o + 5] = z2;
    p[o + 6] = x3;
    p[o + 7] = z3;
    c.size[k] = size;
    let l = 0;
    for (let s = o; s + 3 < o + size * 2; s += 2) l += Math.abs(p[s + 2]! - p[s]!) + Math.abs(p[s + 3]! - p[s + 1]!);
    const e = o + size * 2;
    c.cost[k] = l + CORNER_COST * (size - 2) + 0.5 * (Math.abs(p[o]! - anchorA[0]) + Math.abs(p[o + 1]! - anchorA[1]) + Math.abs(p[e - 2]! - anchorB[0]) + Math.abs(p[e - 1]! - anchorB[1]));
    c.n = k + 1;
  };
  const way3 = (x0: number, z0: number, x1: number, z1: number, x2: number, z2: number): void => way(x0, z0, x1, z1, x2, z2, 0, 0, 3);
  const way4 = (x0: number, z0: number, x1: number, z1: number, x2: number, z2: number, x3: number, z3: number): void => way(x0, z0, x1, z1, x2, z2, x3, z3, 4);
  // In the order of the cost without water, a lower bound: the water is only counted for the ways that might still win.
  // The order is that of a stable sort (`candidatesInOrder`), taken one by one, since only the cheapest few are looked at. The
  // candidates `from` to `to`, in the order they were made.
  const pick = (from: number, to: number): number[] | null => {
    let best: number[] | null = null;
    let bestCost = Infinity;
    for (const next = candidatesInOrder(c.cost, c.heap, from, to); ; ) {
      const k = next();
      if (k < 0) break;
      const wc = c.cost[k]!;
      if (wc >= bestCost) break;
      const points = candidatePoints(c, k);
      const cost = wet.length > 0 ? wc + wetOf(points, wc, bestCost) : wc;
      if (cost >= bestCost || !valid(points)) continue;
      const total = cost + busyCost(points);
      if (total < bestCost) {
        best = points;
        bestCost = total;
      }
    }
    return best;
  };

  // The centre lines the stretches of earlier crossings of the same two sides hold.
  const takenX = busy.length > 0 ? takenLines(busy, hw, clear, true) : [];
  const takenZ = busy.length > 0 ? takenLines(busy, hw, clear, false) : [];
  // Ranges for the centre line along each edge, and which way is out of a box towards a coordinate.
  const xs = (r: Rect, prefer: number, many: boolean) => samples(r.x0 + hw, r.x1 - hw, prefer, step, many, takenX);
  const zs = (r: Rect, prefer: number, many: boolean) => samples(r.z0 + hw, r.z1 - hw, prefer, step, many, takenZ);

  // --- straight ---------------------------------------------------------------------------------------
  const ox0 = Math.max(a.x0, b.x0);
  const ox1 = Math.min(a.x1, b.x1);
  if (a.z1 <= b.z0 || b.z1 <= a.z0) {
    const za = a.z1 <= b.z0 ? a.z1 : a.z0;
    const zb = a.z1 <= b.z0 ? b.z0 : b.z1;
    for (const x of samples(ox0 + hw, ox1 - hw, (anchorA[0] + anchorB[0]) / 2, step, true, takenX)) way(x, za, x, zb);
  }
  const oz0 = Math.max(a.z0, b.z0);
  const oz1 = Math.min(a.z1, b.z1);
  if (a.x1 <= b.x0 || b.x1 <= a.x0) {
    const xa = a.x1 <= b.x0 ? a.x1 : a.x0;
    const xb = a.x1 <= b.x0 ? b.x0 : b.x1;
    for (const z of samples(oz0 + hw, oz1 - hw, (anchorA[1] + anchorB[1]) / 2, step, true, takenZ)) way(xa, z, xb, z);
  }
  const straightEnd = c.n;
  // With wet areas a later tier can be the better way (a corner around the water), so all tiers compete.
  const dry = wet.length === 0;
  const dryEnough = WET_COST * wetFloor;
  let found = dry ? pick(0, straightEnd) : null;
  if (found) return found;

  // The lines along the edges of both sides, the same for every shape below (found once).
  const xsA = xs(a, anchorA[0], false);
  const xsB = xs(b, anchorB[0], false);
  const zsA = zs(a, anchorA[1], false);
  const zsB = zs(b, anchorB[1], false);

  // --- one corner ---------------------------------------------------------------------------------------
  // Out of a to the north or south, then east or west into b.
  for (const exitSouth of [true, false]) {
    const za = exitSouth ? a.z1 : a.z0;
    for (const z of zsB) {
      if (exitSouth ? z - hw < a.z1 + clear : z + hw > a.z0 - clear) continue;
      for (const x of xsA) {
        if (x + hw + clear <= b.x0) way3(x, za, x, z, b.x0, z);
        else if (x - hw - clear >= b.x1) way3(x, za, x, z, b.x1, z);
      }
    }
  }
  // Out of a to the east or west, then north or south into b.
  for (const exitEast of [true, false]) {
    const xa = exitEast ? a.x1 : a.x0;
    for (const x of xsB) {
      if (exitEast ? x - hw < a.x1 + clear : x + hw > a.x0 - clear) continue;
      for (const z of zsA) {
        if (z + hw + clear <= b.z0) way3(xa, z, x, z, x, b.z0);
        else if (z - hw - clear >= b.z1) way3(xa, z, x, z, x, b.z1);
      }
    }
  }
  const oneEnd = c.n;
  found = dry ? pick(straightEnd, oneEnd) : null;
  if (found) return found;

  // --- two corners: out of a, along a free line, into b from the same or the opposite side ------------------
  // A region keeps its river: the line just clear of a lot would run in it, the line just clear of the river runs
  // on the shore. The same for all eight shapes, so found once.
  let hulls: Rect[] | null = null;
  const lines = (lo: number, hi: number, edges: (o: Rect) => [number, number], shores: (w: Rect) => [number, number]): number[] => {
    if (lo > hi) return [];
    const mid = Math.round((lo + hi) / 2);
    const out = [mid, lo, hi];
    const more: number[] = [];
    hulls ??= obstacles.map((o) => wet.find((w) => w.x0 <= o.x0 && w.z0 <= o.z0 && w.x1 >= o.x1 && w.z1 >= o.z1) ?? o);
    for (const h of hulls) for (const e of edges(h)) if (e > lo && e < hi && e !== mid && !more.includes(e)) more.push(e);
    more.sort((u, v) => Math.abs(u - mid) - Math.abs(v - mid) || u - v);
    out.push(...more.slice(0, TWO_CORNER_LINES));
    // The lines just beside the water nearest to both ends: where the way runs along a river, the shore next to it.
    let nearLo = Infinity;
    let nearHi = -Infinity;
    for (const w of wet) {
      for (const e of shores(w)) {
        if (e < lo || e > hi) continue;
        if (e < nearLo) nearLo = e;
        if (e > nearHi) nearHi = e;
      }
    }
    for (const e of [nearLo, nearHi]) if (Number.isFinite(e) && !out.includes(e)) out.push(e);
    return out;
  };
  for (const exitSouth of [true, false]) {
    for (const enterSouth of [true, false]) {
      const za = exitSouth ? a.z1 : a.z0;
      const zb = enterSouth ? b.z1 : b.z0;
      // The free line must lie beyond both edges.
      const lo = Math.max(exitSouth ? a.z1 + clear + hw : -Infinity, enterSouth ? b.z1 + clear + hw : -Infinity, bounds.z0 + hw);
      const hi = Math.min(exitSouth ? Infinity : a.z0 - clear - hw, enterSouth ? Infinity : b.z0 - clear - hw, bounds.z1 - hw);
      const free = lines(Math.ceil(lo), Math.floor(hi), (o) => [o.z0 - clear - hw, o.z1 + clear + hw], (w) => [w.z0 - hw, w.z1 + hw]);
      // Two corners that turn back are only useful if the middle part is longer than nothing.
      for (const zm of free) for (const x0 of xsA) for (const x1 of xsB) if (x0 !== x1) way4(x0, za, x0, zm, x1, zm, x1, zb);
    }
  }
  for (const exitEast of [true, false]) {
    for (const enterEast of [true, false]) {
      const xa = exitEast ? a.x1 : a.x0;
      const xb = enterEast ? b.x1 : b.x0;
      const lo = Math.max(exitEast ? a.x1 + clear + hw : -Infinity, enterEast ? b.x1 + clear + hw : -Infinity, bounds.x0 + hw);
      const hi = Math.min(exitEast ? Infinity : a.x0 - clear - hw, enterEast ? Infinity : b.x0 - clear - hw, bounds.x1 - hw);
      const free = lines(Math.ceil(lo), Math.floor(hi), (o) => [o.x0 - clear - hw, o.x1 + clear + hw], (w) => [w.x0 - hw, w.x1 + hw]);
      for (const xm of free) for (const z0 of zsA) for (const z1 of zsB) if (z0 !== z1) way4(xa, z0, xm, z0, xm, z1, xb, z1);
    }
  }
  found = dry ? pick(oneEnd, c.n) : pick(0, c.n);
  // A way that stays dry (or only crosses what it has to) is as good as it gets with up to two corners; only a wetter
  // one asks the grid for better.
  if (found && (dry || wetOf(found) <= dryEnough)) return found;

  // --- more corners: the cheapest way on a grid of the lines that run just clear of everything ----------------
  const grid = gridRoute(a, b, obstacles, bounds, hw, clear, anchorA, anchorB, xs(a, anchorA[0], true).concat(xs(b, anchorB[0], true)), zs(a, anchorA[1], true).concat(zs(b, anchorB[1], true)), wet, tracks, busy, greed);
  if (!found || !grid) return found ?? grid;
  // The grid weighs earlier crossings by the metre; the two compete by the same measure.
  return pathCost(grid, anchorA, anchorB, wet, tracks, hw) + busyMetres(grid, hw, busy) < pathCost(found, anchorA, anchorB, wet, tracks, hw) + busyMetres(found, hw, busy) ? grid : found;
}

/**
 * The candidate ways of `route`, flat: up to four points (eight numbers) each, how many it has, and its cost without the
 * water and the earlier crossings. Kept from one route to the next and grown as needed; one route at a time (`route` does not
 * nest).
 */
interface Candidates {
  n: number;
  points: Float64Array;
  size: Uint8Array;
  cost: Float64Array;
  heap: Int32Array;
}

const candidates: Candidates = { n: 0, points: new Float64Array(8 * 1024), size: new Uint8Array(1024), cost: new Float64Array(1024), heap: new Int32Array(1024) };

function growCandidates(c: Candidates): void {
  const size = c.cost.length * 2;
  const points = new Float64Array(8 * size);
  points.set(c.points);
  const counts = new Uint8Array(size);
  counts.set(c.size);
  const cost = new Float64Array(size);
  cost.set(c.cost);
  c.points = points;
  c.size = counts;
  c.cost = cost;
  c.heap = new Int32Array(size);
}

/** The points of candidate k as a new array. */
function candidatePoints(c: Candidates, k: number): number[] {
  const o = k * 8;
  const n = c.size[k]! * 2;
  const p = new Array<number>(n);
  for (let i = 0; i < n; i++) p[i] = c.points[o + i]!;
  return p;
}

/**
 * Indices `from` to `to` one at a time, cheapest first by `cost`, equal costs in the order of their index: the order of
 * a stable sort by cost, as `Array.prototype.sort` gives it, without sorting them all. `pick` mostly stops after the
 * first few dozen of up to some thousand. A binary heap on (cost, index) in `heap` (at least `to - from` long); -1 when
 * all are taken.
 */
export function candidatesInOrder(cost: Float64Array, heap: Int32Array, from: number, to: number): () => number {
  const n = to - from;
  for (let k = 0; k < n; k++) heap[k] = from + k;
  const less = (u: number, v: number): boolean => cost[u]! < cost[v]! || (cost[u] === cost[v] && u < v);
  const down = (at: number, size: number): void => {
    const x = heap[at]!;
    let i = at;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= size) break;
      if (c + 1 < size && less(heap[c + 1]!, heap[c]!)) c++;
      if (!less(heap[c]!, x)) break;
      heap[i] = heap[c]!;
      i = c;
    }
    heap[i] = x;
  };
  for (let i = (n >> 1) - 1; i >= 0; i--) down(i, n);
  let size = n;
  return () => {
    if (size === 0) return -1;
    const top = heap[0]!;
    size--;
    if (size > 0) {
      heap[0] = heap[size]!;
      down(0, size);
    }
    return top;
  };
}
