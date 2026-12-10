/**
 * The search on a grid of lines (`gridRoute`, `landscape.ts`): the cheapest way with any number of corners, where the
 * shapes with up to two corners (`route`) fail or run along the water.
 */

import { BUSY_METRE_COST, busyLength, CORNER_COST, inside, intersects, segmentRect, wetCost, type Rect, type Tracks } from "./landscape-common.js";

/**
 * Weight of the distance to the goal in the grid search; above 1 it trades the cheapest way for speed. At 2 it missed
 * dry ways with three corners round a region (up to 224 m along a river in random models); 1.5 finds them at about the
 * same time, since fewer cities then need a second layout for a rim. At 1.5 it can still settle for a way through the
 * corner of the river of a third region beside a dry one; `layCrossings` searches those few again at 1 (`route`'s
 * `greed`), and `straighten` takes out the jogs the weight leaves. Since the land packs its cities closer the ways had
 * 29 % more corners. At 1.2, with the corners still to come in the estimate (`gridRoute`), `straighten`
 * also in groups without water and `shortcut`, they have 11 % fewer and are 0.5 % shorter, for about 1.5 times the steps
 * of the search (at 1.1: 16 % fewer, but 12 % more layout time where the cities of a large solution
 * stand without folders).
 */
export const GRID_GREED = 1.2;

/**
 * The arrays per state of `gridRoute` (cost of the move out of a point in a direction, cost so far, where a state came
 * from), kept from one search to the next instead of allocated and filled for each: a search sees only the entries
 * stamped with its own number. A layout runs tens of searches over up to some ten thousand states, of which a search
 * reaches a few thousand. Grown as needed; one search at a time (`gridRoute` does not nest). Arrays for more than
 * `GRID_SCRATCH_KEPT` states are let go once the work that searched is done (the layout runs at a stretch, and its
 * searches share them): a large solution's grids would otherwise hold some hundred MB for as long as the process runs.
 * Letting them go after each search made such a layout a third slower.
 */
const scratch = { size: 0, stamp: 0, move: new Float64Array(0), moveStamp: new Uint32Array(0), cost: new Float64Array(0), costStamp: new Uint32Array(0), from: new Int32Array(0) };
let releasing = false;

/** States whose arrays are kept from one layout to the next (about 28 MB). */
export const GRID_SCRATCH_KEPT = 1 << 20;

// Available in browsers and Node; declared here because core uses no DOM or Node typings.
declare const queueMicrotask: (task: () => void) => void;

/** The number of states the kept arrays hold (tests). */
export const gridScratchSize = (): number => scratch.size;

/** Lets the arrays go when they are larger than kept; a later search makes them anew. */
function releaseGridScratch(): void {
  releasing = false;
  if (scratch.size <= GRID_SCRATCH_KEPT) return;
  scratch.size = 0;
  scratch.stamp = 0;
  scratch.move = new Float64Array(0);
  scratch.moveStamp = new Uint32Array(0);
  scratch.cost = new Float64Array(0);
  scratch.costStamp = new Uint32Array(0);
  scratch.from = new Int32Array(0);
}

function gridScratch(states: number): typeof scratch {
  if (states > scratch.size) {
    const size = Math.max(states, 2 * scratch.size);
    if (size > GRID_SCRATCH_KEPT && !releasing) {
      // After the work at hand: its later searches still use them.
      releasing = true;
      queueMicrotask(releaseGridScratch);
    }
    scratch.size = size;
    scratch.move = new Float64Array(size);
    scratch.moveStamp = new Uint32Array(size);
    scratch.cost = new Float64Array(size);
    scratch.costStamp = new Uint32Array(size);
    scratch.from = new Int32Array(size);
    scratch.stamp = 0;
  }
  if (scratch.stamp === 0xffffffff) {
    scratch.moveStamp.fill(0);
    scratch.costStamp.fill(0);
    scratch.stamp = 0;
  }
  scratch.stamp++;
  return scratch;
}

/**
 * The cheapest way (length, plus `CORNER_COST` per corner, plus half the distance of both ends from their anchors) on a
 * grid of centre lines: the lines that keep exactly clear of a box on either side, the border lines of the bounds and
 * the edges of `a` and `b`, and the given lines in front of them. A* over (point, direction), guided by the distance to
 * `b`. Used when the shapes with up to two corners all fail, which happens where boxes stand like a maze, or run along
 * the water.
 */
export function gridRoute(
  a: Rect,
  b: Rect,
  obstacles: readonly Rect[],
  bounds: Rect,
  hw: number,
  clear: number,
  anchorA: [number, number],
  anchorB: [number, number],
  moreX: number[],
  moreZ: number[],
  wet: readonly Rect[] = [],
  tracks: Tracks | null = null,
  busy: readonly Rect[] = [],
  greed = GRID_GREED,
): number[] | null {
  const lines = (lo: number, hi: number, values: number[]): number[] => [...new Set(values.filter((v) => v >= lo && v <= hi))].sort((u, v) => u - v);
  const gx: number[] = [bounds.x0 + hw, bounds.x1 - hw, a.x0, a.x1, b.x0, b.x1, ...moreX];
  const gz: number[] = [bounds.z0 + hw, bounds.z1 - hw, a.z0, a.z1, b.z0, b.z1, ...moreZ];
  for (const o of [...obstacles, a, b]) {
    gx.push(o.x0 - clear - hw, o.x1 + clear + hw);
    gz.push(o.z0 - clear - hw, o.z1 + clear + hw);
  }
  // Lines along the borders of wet areas, so a way can keep to the dry side of one. Not closer to `a` or `b` than a
  // way keeps clear of them: a way could step onto such a line but never leave it.
  const close = (v: number, lo: number, hi: number) => (v > lo - clear - hw && v < lo) || (v > hi && v < hi + clear + hw);
  for (const w of wet) {
    for (const v of [w.x0 - hw, w.x1 + hw]) if (!close(v, a.x0, a.x1) && !close(v, b.x0, b.x1)) gx.push(v);
    for (const v of [w.z0 - hw, w.z1 + hw]) if (!close(v, a.z0, a.z1) && !close(v, b.z0, b.z1)) gz.push(v);
  }
  const X = lines(bounds.x0, bounds.x1, gx);
  const Z = lines(bounds.z0, bounds.z1, gz);
  const nx = X.length;
  const nz = Z.length;
  const DX = [1, -1, 0, 0];
  const DZ = [0, 0, 1, -1];
  /** Direction away from a box when standing on its border at grid point (i, j), or -1. */
  const outward = (r: Rect, i: number, j: number): number => {
    const x = X[i]!;
    const z = Z[j]!;
    const alongX = x - hw >= r.x0 && x + hw <= r.x1;
    const alongZ = z - hw >= r.z0 && z + hw <= r.z1;
    if (alongX && z === r.z1) return 2;
    if (alongX && z === r.z0) return 3;
    if (alongZ && x === r.x1) return 0;
    if (alongZ && x === r.x0) return 1;
    return -1;
  };
  // Per grid line, found when a move along it is first weighed (the search reaches a part of the lines): the boxes near
// it, which a move along it can only touch; the stretches of earlier crossings of the same two
  // sides near it (`busyLength` counts within 1 m); the wet areas a move along it runs inside; the tracks on it.
  const nearX: (Rect[] | undefined)[] = new Array(nx);
  const nearZ: (Rect[] | undefined)[] = new Array(nz);
  const busyX: (Rect[] | undefined)[] = new Array(nx);
  const busyZ: (Rect[] | undefined)[] = new Array(nz);
  const wetX: (Rect[] | undefined)[] = new Array(nx);
  const wetZ: (Rect[] | undefined)[] = new Array(nz);
  const lineX = (i: number): void => {
    const x = X[i]!;
    nearX[i] = obstacles.filter((o) => x - hw < o.x1 + clear && o.x0 < x + hw + clear);
    busyX[i] = busy.filter((o) => x - hw < o.x1 + 1 && o.x0 < x + hw + 1);
    wetX[i] = wet.filter((w) => x + hw > w.x0 && x - hw < w.x1);
  };
  const lineZ = (j: number): void => {
    const z = Z[j]!;
    nearZ[j] = obstacles.filter((o) => z - hw < o.z1 + clear && o.z0 < z + hw + clear);
    busyZ[j] = busy.filter((o) => z - hw < o.z1 + 1 && o.z0 < z + hw + 1);
    wetZ[j] = wet.filter((w) => z + hw > w.z0 && z - hw < w.z1);
  };
  const trackOn = tracks && wet.length > 0 ? tracks : null;
  /**
   * A move that heads away from `a`, starting at or beyond its edge on that axis, never comes nearer to it than where it
   * starts, and the corner there belongs to the move before; a move that heads for `b`, ending short of its edge, ends
   * where the next move starts. Such a move only must not overlap the side, without its part behind its start (away
   * from `a`) or beyond its end (towards `b`). Otherwise a line within the clearance of a side (the line just clear of
   * another box) would let a way step onto it but never off it.
   */
  const free = (r: Rect, near: readonly Rect[], ignoreA: boolean, ignoreB: boolean, d: number, i: number, j: number, ni: number, nj: number): boolean => {
    if (!inside(r, bounds)) return false;
    if (!ignoreA) {
      const away = d === 0 ? X[i]! >= a.x1 : d === 1 ? X[i]! <= a.x0 : d === 2 ? Z[j]! >= a.z1 : Z[j]! <= a.z0;
      if (away) {
        // The deck without its part behind the start must not overlap a.
        const x0 = d === 0 ? X[i]! : r.x0;
        const x1 = d === 1 ? X[i]! : r.x1;
        const z0 = d === 2 ? Z[j]! : r.z0;
        const z1 = d === 3 ? Z[j]! : r.z1;
        if (x0 < a.x1 && a.x0 < x1 && z0 < a.z1 && a.z0 < z1) return false;
      } else if (intersects(r, a, clear)) return false;
    }
    if (!ignoreB) {
      const toward = d === 0 ? X[ni]! <= b.x0 : d === 1 ? X[ni]! >= b.x1 : d === 2 ? Z[nj]! <= b.z0 : Z[nj]! >= b.z1;
      if (toward) {
        // The deck without its part beyond the end must not overlap b.
        const x0 = d === 1 ? X[ni]! : r.x0;
        const x1 = d === 0 ? X[ni]! : r.x1;
        const z0 = d === 3 ? Z[nj]! : r.z0;
        const z1 = d === 2 ? Z[nj]! : r.z1;
        if (x0 < b.x1 && b.x0 < x1 && z0 < b.z1 && b.z0 < z1) return false;
      } else if (intersects(r, b, clear)) return false;
    }
    for (const o of near) if (intersects(r, o, clear)) return false;
    return true;
  };
  // A move from a grid point in a direction, the same from every state at that point: computed once, -1 if blocked,
  // otherwise its length and the cost of its water. The arrays per state are kept between searches (`gridScratch`);
  // a state holds a value of this search only where its stamp is this search's.
  const states = nx * nz * 4;
  const { move: moveCost, moveStamp, cost, costStamp, from, stamp } = gridScratch(states);
  const moveOf = (i: number, j: number, d: number, ni: number, nj: number, leavesA: boolean, reachesB: boolean): number => {
    const e = ((i * nz + j) << 2) | d;
    let m = moveCost[e]!;
    if (moveStamp[e] !== stamp) {
      moveStamp[e] = stamp;
      if (d < 2 ? nearZ[j] === undefined : nearX[i] === undefined) {
        if (d < 2) lineZ(j);
        else lineX(i);
      }
      const r = segmentRect(X[i]!, Z[j]!, X[ni]!, Z[nj]!, hw);
      if (!free(r, d < 2 ? nearZ[j]! : nearX[i]!, leavesA, reachesB, d, i, j, ni, nj)) m = -1;
      else {
        const length = Math.abs(X[ni]! - X[i]!) + Math.abs(Z[nj]! - Z[j]!);
        m = length + BUSY_METRE_COST * busyLength(X[i]!, Z[j]!, X[ni]!, Z[nj]!, hw, d < 2 ? busyZ[j]! : busyX[i]!);
        if (wet.length > 0) m += d < 2 ? wetCost(X[i]!, Z[j]!, X[ni]!, Z[nj]!, wetZ[j]!, trackOn?.alongX.get(Z[j]!), hw) : wetCost(X[i]!, Z[j]!, X[ni]!, Z[nj]!, wetX[i]!, trackOn?.alongZ.get(X[i]!), hw);
      }
      moveCost[e] = m;
    }
    return m;
  };
  /**
   * Distance to b, weighted: the search heads for b and settles for a way close to the cheapest instead of proving it
   * is the cheapest (weighted A*). On a dense grid that is the difference between a few hundred and tens of thousands
   * of steps. With the corners a way heading in direction d still has to take at least: one where it has to cover both
   * axes and heads along one of them, two where it heads along neither way it needs, one where it needs one axis and
   * does not head along it (turning back counts as one corner), so the search does not spread over ways with more.
   */
  const toB = (i: number, j: number, d: number): number => {
    const x = X[i]!;
    const z = Z[j]!;
    const dist = Math.max(b.x0 - x, 0, x - b.x1) + Math.max(b.z0 - z, 0, z - b.z1);
    const east = x < b.x0;
    const west = x > b.x1;
    const south = z < b.z0;
    const north = z > b.z1;
    const ahead = (d === 0 && east) || (d === 1 && west) || (d === 2 && south) || (d === 3 && north);
    const needX = east || west;
    const needZ = south || north;
    const turns = needX && needZ ? (ahead ? 1 : 2) : needX || needZ ? (ahead ? 0 : 1) : 0;
    return greed * (dist + CORNER_COST * turns);
  };
  /** The cost so far of a state, Infinity while this search has not reached it; `from` holds where it came from. */
  const costOf = (s: number) => (costStamp[s] === stamp ? cost[s]! : Infinity);
  // A small binary heap of (priority, state, cost so far); state -1 - s marks the arrival at b from state s. Among equal
  // priorities the state that got further comes first, so the search does not spread over ties.
  const before = (k1: number, c1: number, s1: number, k2: number, c2: number, s2: number) => k1 < k2 || (k1 === k2 && (c1 > c2 || (c1 === c2 && s1 < s2)));
  const heapKey: number[] = [];
  const heapState: number[] = [];
  const heapCost: number[] = [];
  const push = (key: number, s: number, c: number): void => {
    let i = heapKey.length;
    heapKey.push(key);
    heapState.push(s);
    heapCost.push(c);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!before(key, c, s, heapKey[up]!, heapCost[up]!, heapState[up]!)) break;
      heapKey[i] = heapKey[up]!;
      heapState[i] = heapState[up]!;
      heapCost[i] = heapCost[up]!;
      i = up;
    }
    heapKey[i] = key;
    heapState[i] = s;
    heapCost[i] = c;
  };
  /** Takes the first entry off the heap; its state is returned, its cost so far left in `popped`. */
  let popped = 0;
  const pop = (): number => {
    const top = heapState[0]!;
    popped = heapCost[0]!;
    const key = heapKey.pop()!;
    const s = heapState.pop()!;
    const c = heapCost.pop()!;
    if (heapKey.length > 0) {
      let i = 0;
      const n = heapKey.length;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && before(heapKey[child + 1]!, heapCost[child + 1]!, heapState[child + 1]!, heapKey[child]!, heapCost[child]!, heapState[child]!)) child++;
        if (!before(heapKey[child]!, heapCost[child]!, heapState[child]!, key, c, s)) break;
        heapKey[i] = heapKey[child]!;
        heapState[i] = heapState[child]!;
        heapCost[i] = heapCost[child]!;
        i = child;
      }
      heapKey[i] = key;
      heapState[i] = s;
      heapCost[i] = c;
    }
    return top;
  };
  // Start on the border of a: the grid points on its four edges.
  const xi = (v: number) => X.indexOf(v);
  const zi = (v: number) => Z.indexOf(v);
  const starts: [number, number][] = [];
  for (const j of [zi(a.z0), zi(a.z1)]) if (j >= 0) for (let i = 0; i < nx; i++) starts.push([i, j]);
  for (const i of [xi(a.x0), xi(a.x1)]) if (i >= 0) for (let j = 0; j < nz; j++) starts.push([i, j]);
  for (const [i, j] of starts) {
    const dir = outward(a, i, j);
    if (dir < 0) continue;
    const s = ((i * nz + j) << 2) | dir;
    const c = 0.5 * (Math.abs(X[i]! - anchorA[0]) + Math.abs(Z[j]! - anchorA[1]));
    if (c < costOf(s)) {
      cost[s] = c;
      costStamp[s] = stamp;
      from[s] = -1;
      push(c + toB(i, j, dir), s, c);
    }
  }
  while (heapKey.length > 0) {
    const s = pop();
    const c = popped;
    if (s < 0) {
      // Arrived at b: walk back and keep only the corners.
      const cells: number[] = [];
      for (let t = -1 - s; t >= 0; t = from[t]!) cells.push(t >> 2);
      cells.reverse();
      const points: number[] = [];
      for (let k = 0; k < cells.length; k++) {
        const i = Math.floor(cells[k]! / nz);
        const j = cells[k]! % nz;
        const n = points.length;
        if (n >= 4 && (points[n - 4] === points[n - 2] ? points[n - 2] === X[i] : points[n - 1] === Z[j])) {
          points[n - 2] = X[i]!;
          points[n - 1] = Z[j]!;
        } else points.push(X[i]!, Z[j]!);
      }
      return points;
    }
    if (c > costOf(s)) continue;
    const cell = s >> 2;
    const dir = s & 3;
    const i = Math.floor(cell / nz);
    const j = cell % nz;
    const away = outward(a, i, j);
    for (let d = 0; d < 4; d++) {
      const ni = i + DX[d]!;
      const nj = j + DZ[d]!;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
      const reachesB = outward(b, ni, nj) === (d ^ 1);
      const move = moveOf(i, j, d, ni, nj, away === d, reachesB);
      if (move < 0) continue;
      const next = c + move + (d === dir ? 0 : CORNER_COST);
      const t = ((ni * nz + nj) << 2) | d;
      if (next >= costOf(t)) continue;
      cost[t] = next;
      costStamp[t] = stamp;
      from[t] = s;
      if (reachesB) {
        const total = next + 0.5 * (Math.abs(X[ni]! - anchorB[0]) + Math.abs(Z[nj]! - anchorB[1]));
        push(total, -1 - t, total);
      } else push(next + toB(ni, nj, d), t, next);
    }
  }
  return null;
}
