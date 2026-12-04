/**
 * Geometry of the landscape (`../landscape.ts`): the areas on the borders and the ways across them. Pure geometry on
 * the laid-out city package and whole metres; the layout decides the widths, this module only draws them.
 *
 * Areas:
 * - A belt around every child of the land and of every region, as wide as its margin plus half the gap of its parent:
 *   forest around a city, water around a region. Two cities at the closest distance the layout allows touch, so
 *   their belts form one forest; two regions keep a dry shore between their rivers (`LAYOUT.shore`). Four strips per
 *   belt: north and south over the full width, west and east in between.
 * - The pad of the land beyond the belts: mountains on three sides, coast in the south.
 *
 * Crossings: for every requested connection the two sides it crosses between (the children of the lowest group that
 * holds both cities) and a way from the edge of one to the edge of the other. The way is the cheapest of a few
 * shapes, tried in this order: straight, one corner, two corners. It keeps clear of every other child of that group,
 * stays inside the group (inside the mountains for the land) and prefers to start and end in front of the two cities
 * themselves. Ways between the same two sides spread out: a candidate that lies on an earlier crossing of them costs
 * more. In a group with water only the stretches over water count, exactly as long as they are, so their bridges keep
 * apart while they may share a road on the shore, also where it passes the end of an earlier bridge. The candidates
 * include the places right beside the bridges laid so far, so a later bridge lands next to an earlier one instead of
 * at the far end of its side or along a river.
 *
 * A bridge crosses the water, it does not run along it: every metre with its deck in the water of the group (the belts
 * of the two sides included) costs four times a metre over land, so a way crosses each river straight and goes round
 * over land, and a way beside a river keeps its deck out of it. The layout leaves land for that: a dry shore beyond the
 * river of every region in a region or in the land (`LAYOUT.shore`), between two neighbouring regions and along the
 * inner border of their parent, and a wider one on a side of that border where a way runs along a river
 * (`LAYOUT.rim`, `rimsWanted`). A way between two regions crosses the river of the one, runs along the shore and
 * crosses the river of the other. The shapes with two corners try the lines on the shore next to the water; where
 * water is involved the cheapest of the shapes competes
 * with a search on a grid of lines (`gridRoute`), which finds ways with more corners. Where a way still has to run
 * along a river, the ways that do so share one deck: a metre on the centre line of an earlier way in the same group
 * costs less than fresh water.
 *
 * Kept ways: a way of the plan stays point for point while it holds (`wayHolds`: it still starts
 * and ends on the edges of its two sides, nothing new stands on it, it gets no wetter). The kept ways are taken first
 * and count as laid before every new one, so a new way may share their tracks and keeps off their bridges; only the
 * ways that no longer hold, and the new ones, are found as above. Before a way is laid anew, it is
 * tried where the children of its group took it when the group grew north (`PlannedCrossing.shift`), and mended at its
 * ends where a side grew over it or its edge moved off it (`repairWay`); every point between stays.
 */

import { NodeKind, type CityPackage } from "../city.js";
import { AREA_STRIDE, Crossing, CROSSING_STRIDE, CrossingFlag, crossingWidth, Landscape } from "../landscape.js";
import { LAYOUT } from "./params.js";

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** The belt of landscape around one node. */
export interface Belt {
  node: number;
  kind: Landscape;
  /** Width of the belt beyond the lot of the node. */
  width: number;
}

function rectOf(city: CityPackage, i: number): Rect {
  const o = i * 4;
  const x = city.lot[o]!;
  const z = city.lot[o + 1]!;
  return { x0: x, z0: z, x1: x + city.lot[o + 2]!, z1: z + city.lot[o + 3]! };
}

/** The areas of the package: the belts in the given order, then mountains and coast of the land. */
export function landscapeAreasOf(city: CityPackage, belts: readonly Belt[]): Float32Array {
  const out: number[] = [];
  const push = (kind: Landscape, node: number, x: number, z: number, w: number, d: number): void => {
    if (w > 0 && d > 0) out.push(kind, node, x, z, w, d);
  };
  for (const { node, kind, width: r } of belts) {
    if (r <= 0) continue;
    const { x0, z0, x1, z1 } = rectOf(city, node);
    push(kind, node, x0 - r, z0 - r, x1 - x0 + 2 * r, r);
    push(kind, node, x0 - r, z1, x1 - x0 + 2 * r, r);
    push(kind, node, x0 - r, z0, r, z1 - z0);
    push(kind, node, x1, z0, r, z1 - z0);
  }
  if (city.nodeCount > 0) {
    const { x0, z0, x1, z1 } = rectOf(city, 0);
    const m = Math.min(LAYOUT.mountainWidth, Math.floor((x1 - x0) / 2), Math.floor((z1 - z0) / 2));
    push(Landscape.Mountains, 0, x0, z0, x1 - x0, m);
    push(Landscape.Mountains, 0, x0, z0 + m, m, z1 - z0 - 2 * m);
    push(Landscape.Mountains, 0, x1 - m, z0 + m, m, z1 - z0 - 2 * m);
    push(Landscape.Coast, 0, x0, z1 - m, x1 - x0, m);
  }
  return Float32Array.from(out);
}

// ---------------------------------------------------------------------------------------------
// Crossings

export interface CrossingRequest {
  /** Node of the dependent city. */
  from: number;
  /** Node of the city it depends on. */
  to: number;
  locations: number;
  flags: number;
  /** `Crossing.Footbridge` for a back door; otherwise the kind follows from the sides (road or bridge). */
  footbridge?: boolean;
  /** Lay it only if the two sides have no crossing yet (the guarantee that every two dependent sides have one). */
  ifUncovered?: boolean;
}

export interface Crossings {
  crossings: Uint32Array;
  path: Float32Array;
  /** Requests for which no way was found, not even a narrow one; they are left out. */
  unrouted: number;
  /** Pairs of sides (`a:b`, smaller node first) that got at least one road, bridge or ferry. */
  laid: Set<string>;
  /** Per crossing of `crossings`, in their order: the way as the plan keeps it (`CityPlan.ways`). */
  ways: PlannedWay[];
  /** Crossings that kept the way of the plan (`planned`), point for point. */
  kept: number;
  /** Crossings that kept the way of the plan mended at its ends (`repairWay`), every other point as it was. */
  repaired: number;
}

/**
 * A way as the city plan keeps it (`CityPlan.ways`), so the next layout lays it again only where it no longer holds
 * (`wayHolds`): a crossing between two sides, or a road abroad from a city to the inner end of its pass.
 */
export interface PlannedWay {
  /** Points of the centre line relative to the corner of the lot of the group it runs in (the land for a road abroad). */
  points: number[];
  /** The width it was laid with. */
  width: number;
  /** Laid narrower than its connection asks, since no way of that width was found. */
  narrowed: boolean;
  /** Metres of its deck in water other than the belts of its own two sides, when it was laid (`wetMetres`). */
  wet: number;
}

/** A way of the plan for a crossing request, with the ID of the group it ran in (the lowest group holding both cities). */
export interface PlannedCrossing extends PlannedWay {
  group: string;
  /**
   * How far the content of that group moved from its corner since the plan (x, z; a group grown north, a new rim): the
   * way is tried where the children of the group took it, then at the corner.
   */
  shift?: [number, number];
}

/**
 * How far beyond the two sides a way first looks; only if nothing is found there, or only a way along the water, it
 * looks at the whole group (the dry way may lie further out, at the foot of the mountains).
 */
const NEAR = 120;

const CORNER_COST = 25;
const BUSY_COST = 150;
/** The same in the grid search, per metre of a move that lies on an earlier crossing of the same two sides. */
const BUSY_METRE_COST = 1;
/** Free lines tried for the middle part of a way with two corners, besides the middle and both ends. */
const TWO_CORNER_LINES = 6;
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
const GRID_GREED = 1.2;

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

/** Rectangle covered by a segment of width 2·hw, reaching hw beyond both ends so corners are covered. */
function segmentRect(ax: number, az: number, bx: number, bz: number, hw: number): Rect {
  return { x0: Math.min(ax, bx) - hw, z0: Math.min(az, bz) - hw, x1: Math.max(ax, bx) + hw, z1: Math.max(az, bz) + hw };
}

function intersects(a: Rect, b: Rect, gap: number): boolean {
  return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
}

function inside(a: Rect, bounds: Rect): boolean {
  return a.x0 >= bounds.x0 && a.z0 >= bounds.z0 && a.x1 <= bounds.x1 && a.z1 <= bounds.z1;
}

/**
 * Centre lines of the ways laid so far in one group, merged per line: horizontal ones by their z, vertical ones by
 * their x, each as sorted, disjoint intervals `[lo, hi, lo, hi, …]`. A later way that has to run along the water runs
 * on them for less (`SHARED_WET_COST`), so ways that share a stretch of river share one deck instead of lying side by
 * side.
 */
export interface Tracks {
  alongX: Map<number, number[]>;
  alongZ: Map<number, number[]>;
}

export function emptyTracks(): Tracks {
  return { alongX: new Map(), alongZ: new Map() };
}

/** Adds the segments of a centre line to the tracks. */
export function addTracks(tracks: Tracks, points: readonly number[]): void {
  for (let s = 0; s + 3 < points.length; s += 2) {
    const [ax, az, bx, bz] = [points[s]!, points[s + 1]!, points[s + 2]!, points[s + 3]!];
    if (ax === bx && az === bz) continue;
    const horizontal = az === bz;
    const map = horizontal ? tracks.alongX : tracks.alongZ;
    const at = horizontal ? az : ax;
    let lo = horizontal ? Math.min(ax, bx) : Math.min(az, bz);
    let hi = horizontal ? Math.max(ax, bx) : Math.max(az, bz);
    const old = map.get(at) ?? [];
    const merged: number[] = [];
    let placed = false;
    for (let k = 0; k < old.length; k += 2) {
      const [u, v] = [old[k]!, old[k + 1]!];
      if (v < lo) merged.push(u, v);
      else if (u > hi) {
        if (!placed) merged.push(lo, hi), (placed = true);
        merged.push(u, v);
      } else {
        lo = Math.min(lo, u);
        hi = Math.max(hi, v);
      }
    }
    if (!placed) merged.push(lo, hi);
    map.set(at, merged);
  }
}

/**
 * Extra cost of an axis-parallel segment for the water it runs in: `WET_COST` per metre, `SHARED_WET_COST` per metre
 * on a track (`onLine`: the tracks on the line of the segment).
 */
function wetCost(ax: number, az: number, bx: number, bz: number, wet: readonly Rect[], onLine: readonly number[] | undefined, hw: number): number {
  const all = wetLength(ax, az, bx, bz, wet, hw);
  if (all === 0 || !onLine) return WET_COST * all;
  const horizontal = az === bz;
  const lo = horizontal ? Math.min(ax, bx) : Math.min(az, bz);
  const hi = horizontal ? Math.max(ax, bx) : Math.max(az, bz);
  let shared = 0;
  for (let k = 0; k < onLine.length; k += 2) {
    const u = Math.max(lo, onLine[k]!);
    const v = Math.min(hi, onLine[k + 1]!);
    if (v > u) shared += horizontal ? wetLength(u, az, v, az, wet, hw) : wetLength(ax, u, ax, v, wet, hw);
  }
  return WET_COST * (all - shared) + SHARED_WET_COST * shared;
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

/**
 * Extra cost per metre of a way over `wet` areas (`route`): a way over water costs four times as much as one over
 * land, so it crosses a river straight and takes a way over land up to four times as long instead of running along it.
 */
const WET_COST = 3;
/**
 * The same on a track of an earlier way: running along a river where another way already does costs less than fresh
 * water, but still three times as much as land, so a way keeps to the shore wherever there is one and joins the deck
 * of another only where there is none.
 */
const SHARED_WET_COST = 2;

/** Metres of a way of half width `hw` with its deck in the given areas (`wetLength`). */
export function wetMetres(p: readonly number[], wet: readonly Rect[], hw: number): number {
  let l = 0;
  for (let s = 0; s + 3 < p.length; s += 2) l += wetLength(p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!, wet, hw);
  return l;
}

/**
 * The cost of a way as `route` weighs it: its length, `CORNER_COST` per corner, half the distance of both ends from
 * their anchors, and its water (`wetCost`, on `tracks` for less). Also what the roads to the border compare (`abroad.ts`).
 */
export function pathCost(p: readonly number[], anchorA: readonly [number, number], anchorB: readonly [number, number], wet: readonly Rect[], tracks: Tracks | null, hw: number): number {
  let cost = CORNER_COST * (p.length / 2 - 2) + 0.5 * (Math.abs(p[0]! - anchorA[0]) + Math.abs(p[1]! - anchorA[1]) + Math.abs(p[p.length - 2]! - anchorB[0]) + Math.abs(p[p.length - 1]! - anchorB[1]));
  for (let s = 0; s + 3 < p.length; s += 2) {
    const [ax, az, bx, bz] = [p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!];
    cost += Math.abs(bx - ax) + Math.abs(bz - az);
    if (wet.length > 0) cost += wetCost(ax, az, bx, bz, wet, tracks ? (az === bz ? tracks.alongX.get(az) : tracks.alongZ.get(ax)) : undefined, hw);
  }
  return cost;
}

/** Per metre of a way that lies on an earlier crossing of the same two sides (`busyLength`), as the grid search counts it. */
function busyMetres(p: readonly number[], hw: number, busy: readonly Rect[]): number {
  let cost = 0;
  for (let s = 0; s + 3 < p.length; s += 2) cost += BUSY_METRE_COST * busyLength(p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!, hw, busy);
  return cost;
}

/**
 * Metres of an axis-parallel segment whose deck comes within 1 m of the stretches in `busy`: only the part beside them,
 * not the whole segment, so a road on the shore that passes where an earlier bridge lands pays for those few metres.
 */
function busyLength(ax: number, az: number, bx: number, bz: number, hw: number, busy: readonly Rect[]): number {
  if (busy.length === 0) return 0;
  const r = segmentRect(ax, az, bx, bz, hw);
  const horizontal = az === bz;
  const lo = horizontal ? Math.min(ax, bx) : Math.min(az, bz);
  const hi = horizontal ? Math.max(ax, bx) : Math.max(az, bz);
  const spans: number[] = [];
  for (const o of busy) {
    if (!intersects(r, o, 1)) continue;
    const u0 = Math.max(lo, (horizontal ? o.x0 : o.z0) - hw - 1);
    const u1 = Math.min(hi, (horizontal ? o.x1 : o.z1) + hw + 1);
    if (u1 > u0) spans.push(u0, u1);
  }
  if (spans.length === 2) return spans[1]! - spans[0]!;
  // The union of the spans.
  const order = Array.from({ length: spans.length / 2 }, (_, k) => k).sort((u, v) => spans[u * 2]! - spans[v * 2]!);
  let length = 0;
  let end = -Infinity;
  for (const k of order) {
    const u0 = Math.max(spans[k * 2]!, end);
    const u1 = spans[k * 2 + 1]!;
    if (u1 > u0) length += u1 - u0;
    end = Math.max(end, u1);
  }
  return length;
}

/**
 * Length of an axis-parallel segment whose deck (the centre line and `hw` to either side) lies in the given areas, a deck
 * that only touches one not counted. A way along a river beside it is dry only if its deck stays out of the water, so a
 * way on a shore keeps to the line just clear of the river.
 */
function wetLength(ax: number, az: number, bx: number, bz: number, wet: readonly Rect[], hw: number): number {
  let l = 0;
  const x0 = Math.min(ax, bx);
  const x1 = Math.max(ax, bx);
  const z0 = Math.min(az, bz);
  const z1 = Math.max(az, bz);
  for (const w of wet) {
    if (x0 === x1) {
      if (x0 + hw > w.x0 && x0 - hw < w.x1) l += Math.max(0, Math.min(z1, w.z1) - Math.max(z0, w.z0));
    } else if (z0 + hw > w.z0 && z0 - hw < w.z1) l += Math.max(0, Math.min(x1, w.x1) - Math.max(x0, w.x0));
  }
  return l;
}

/**
 * The arrays per state of `gridRoute` (cost of the move out of a point in a direction, cost so far, where a state came
 * from), kept from one search to the next instead of allocated and filled for each: a search sees only the entries
 * stamped with its own number. A layout runs tens of searches over up to some ten thousand states, of which a search
 * reaches a few thousand. Grown as needed; one search at a time (`gridRoute` does not nest).
 */
const scratch = { size: 0, stamp: 0, move: new Float64Array(0), moveStamp: new Uint32Array(0), cost: new Float64Array(0), costStamp: new Uint32Array(0), from: new Int32Array(0) };

function gridScratch(states: number): typeof scratch {
  if (states > scratch.size) {
    const size = Math.max(states, 2 * scratch.size);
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

/** Rounds of `straighten`; a way rarely needs more than two. */
const STRAIGHTEN_ROUNDS = 8;

/**
 * Moves single stretches of a way sideways onto a parallel line where that makes the way cheaper by the measure that
 * chose it (`pathCost` plus `busyMetres`): onto the line of the next stretch but one, which takes out a jog of a few
 * metres and its two corners, or onto the line just clear of the water a stretch runs in. The grid search weighs the
 * distance to the goal above its cost (`GRID_GREED`) and the shapes with two corners try only a few lines, so either
 * can settle for a way whose stretch along a shore dips into the corner of a river, where a line of the same length
 * beside it stays dry. A moved stretch drags the ends of its two neighbours along; the first and the last stretch keep
 * their direction and start and end on the edge of their side, every stretch that changed keeps clear of everything as
 * `route` asks, and the way lies no more on earlier crossings of the same two sides than before. Each round takes the
 * cheapest move, until none is cheaper.
 */
export function straighten(
  p: readonly number[],
  a: Rect,
  b: Rect,
  obstacles: readonly Rect[],
  bounds: Rect,
  hw: number,
  anchorA: readonly [number, number],
  anchorB: readonly [number, number],
  busy: readonly Rect[],
  wet: readonly Rect[],
  tracks: Tracks | null,
): number[] {
  const clear = LAYOUT.crossingClearance;
  let best = p.slice();
  let bestBusy = busyMetres(best, hw, busy);
  let bestCost = pathCost(best, anchorA, anchorB, wet, tracks, hw) + bestBusy;
  for (let round = 0; round < STRAIGHTEN_ROUNDS; round++) {
    const segments = best.length / 2 - 1;
    const known = new Set<string>();
    for (let s = 0; s < segments; s++) known.add(best.slice(s * 2, s * 2 + 4).join(","));
    let next: number[] | null = null;
    let nextCost = bestCost;
    let nextBusy = bestBusy;
    for (let s = 0; s < segments; s++) {
      const vertical = best[s * 2] === best[s * 2 + 2];
      const at = vertical ? best[s * 2]! : best[s * 2 + 1]!;
      const lines = new Set<number>();
      for (const t of [s - 2, s + 2]) if (t >= 0 && t < segments) lines.add(vertical ? best[t * 2]! : best[t * 2 + 1]!);
      const [ax, az, bx, bz] = [best[s * 2]!, best[s * 2 + 1]!, best[s * 2 + 2]!, best[s * 2 + 3]!];
      if (wetLength(ax, az, bx, bz, wet, hw) > 0) {
        for (const w of wet) if (wetLength(ax, az, bx, bz, [w], hw) > 0) for (const v of vertical ? [w.x0 - hw, w.x1 + hw] : [w.z0 - hw, w.z1 + hw]) lines.add(v);
      }
      lines.delete(at);
      for (const line of lines) {
        const q = shiftStretch(best, s, line, vertical, a, b, hw);
        if (!q || !keepsClear(q, known, a, b, obstacles, bounds, hw, clear)) continue;
        // Never further onto the earlier crossings of the same two sides: they spread out (`route`).
        const onBusy = busyMetres(q, hw, busy);
        if (onBusy > bestBusy) continue;
        const cost = pathCost(q, anchorA, anchorB, wet, tracks, hw) + onBusy;
        if (cost < nextCost) {
          next = q;
          nextCost = cost;
          nextBusy = onBusy;
        }
      }
    }
    if (!next) break;
    best = next;
    bestCost = nextCost;
    bestBusy = nextBusy;
  }
  return best;
}

/**
 * The way with stretch `s` moved onto `line` and the ends of its neighbours with it, stretches of no length taken out
 * and stretches in one line joined; `null` if the first or the last stretch would lose its length, turn round or leave
 * the edge of its side.
 */
function shiftStretch(p: readonly number[], s: number, line: number, vertical: boolean, a: Rect, b: Rect, hw: number): number[] | null {
  const segments = p.length / 2 - 1;
  const q = p.slice();
  const k = vertical ? 0 : 1;
  q[s * 2 + k] = line;
  q[s * 2 + 2 + k] = line;
  // The start slides along the edge of a, the end along that of b, within the room for the deck.
  if (s === 0 && !(vertical ? line >= a.x0 + hw && line <= a.x1 - hw : line >= a.z0 + hw && line <= a.z1 - hw)) return null;
  if (s === segments - 1 && !(vertical ? line >= b.x0 + hw && line <= b.x1 - hw : line >= b.z0 + hw && line <= b.z1 - hw)) return null;
  for (const t of [0, segments - 1]) {
    for (const k2 of [0, 1]) {
      const before = p[t * 2 + 2 + k2]! - p[t * 2 + k2]!;
      const after = q[t * 2 + 2 + k2]! - q[t * 2 + k2]!;
      if (Math.sign(before) !== Math.sign(after)) return null;
    }
  }
  // Out with points that repeat the one before, and with the middle of three in one line.
  const out: number[] = [];
  for (let i = 0; i < q.length; i += 2) {
    out.push(q[i]!, q[i + 1]!);
    for (;;) {
      const n = out.length;
      if (n >= 4 && out[n - 4] === out[n - 2] && out[n - 3] === out[n - 1]) out.splice(n - 2, 2);
      else if (n >= 6 && ((out[n - 6] === out[n - 4] && out[n - 4] === out[n - 2]) || (out[n - 5] === out[n - 3] && out[n - 3] === out[n - 1]))) out.splice(n - 4, 2);
      else break;
    }
  }
  if (out.length < 4) return null;
  // Joined, the first and the last stretch still head the way they did.
  const m = out.length;
  const e = p.length;
  for (const k2 of [0, 1]) {
    if (Math.sign(out[2 + k2]! - out[k2]!) !== Math.sign(p[2 + k2]! - p[k2]!)) return null;
    if (Math.sign(out[m - 2 + k2]! - out[m - 4 + k2]!) !== Math.sign(p[e - 2 + k2]! - p[e - 4 + k2]!)) return null;
  }
  return out;
}

/**
 * `true` if every stretch of `q` that is not one of the way before (`known`) keeps clear of everything as `route`
 * asks: inside the bounds, clear of every obstacle, after the first clear of a and before the last clear of b.
 */
function keepsClear(q: readonly number[], known: ReadonlySet<string>, a: Rect, b: Rect, obstacles: readonly Rect[], bounds: Rect, hw: number, clear: number): boolean {
  const segments = q.length / 2 - 1;
  for (let s = 0; s < segments; s++) {
    if (known.has(q.slice(s * 2, s * 2 + 4).join(","))) continue;
    const r = segmentRect(q[s * 2]!, q[s * 2 + 1]!, q[s * 2 + 2]!, q[s * 2 + 3]!, hw);
    if (!inside(r, bounds)) return false;
    if (s > 0 && intersects(r, a, clear)) return false;
    if (s < segments - 1 && intersects(r, b, clear)) return false;
    for (const o of obstacles) if (intersects(r, o, clear)) return false;
  }
  return true;
}

/** Points of a way without points that repeat the one before and without the middle of three in one line. */
function corneredOnly(q: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < q.length; i += 2) {
    out.push(q[i]!, q[i + 1]!);
    for (;;) {
      const n = out.length;
      if (n >= 4 && out[n - 4] === out[n - 2] && out[n - 3] === out[n - 1]) out.splice(n - 2, 2);
      else if (n >= 6 && ((out[n - 6] === out[n - 4] && out[n - 4] === out[n - 2]) || (out[n - 5] === out[n - 3] && out[n - 3] === out[n - 1]))) out.splice(n - 4, 2);
      else break;
    }
  }
  return out;
}

/** Length of a way along its centre line. */
function wayLength(p: readonly number[]): number {
  let l = 0;
  for (let s = 0; s + 3 < p.length; s += 2) l += Math.abs(p[s + 2]! - p[s]!) + Math.abs(p[s + 3]! - p[s + 1]!);
  return l;
}

/** Rounds of `shortcut`. */
const SHORTCUT_ROUNDS = 8;

/**
 * Takes out corners a way does not need: the part between two of its points is replaced by one corner (either of the two
 * L shapes between them), where the way becomes no longer, keeps clear of everything as `route` asks, lies no more on
 * the earlier crossings of the same two sides and costs less by the measure that chose it (`pathCost` plus
 * `busyMetres`). Both ends stay where they are, and the first and the last stretch keep their direction. A search on the
 * grid that weighs the distance to the goal (`GRID_GREED`) runs a stair of short stretches between cities that do not
 * stand in rows, where one corner does with the same length. Each round takes the cheapest
 * replacement, until none is cheaper.
 */
export function shortcut(
  p: readonly number[],
  a: Rect,
  b: Rect,
  obstacles: readonly Rect[],
  bounds: Rect,
  hw: number,
  anchorA: readonly [number, number],
  anchorB: readonly [number, number],
  busy: readonly Rect[],
  wet: readonly Rect[],
  tracks: Tracks | null,
): number[] {
  const clear = LAYOUT.crossingClearance;
  let best = p.slice();
  let bestLength = wayLength(best);
  let bestBusy = busyMetres(best, hw, busy);
  let bestCost = pathCost(best, anchorA, anchorB, wet, tracks, hw) + bestBusy;
  const e = p.length;
  const heads = (q: readonly number[]): boolean => {
    const m = q.length;
    if (m < 4) return false;
    for (const k of [0, 1]) {
      if (Math.sign(q[2 + k]! - q[k]!) !== Math.sign(p[2 + k]! - p[k]!)) return false;
      if (Math.sign(q[m - 2 + k]! - q[m - 4 + k]!) !== Math.sign(p[e - 2 + k]! - p[e - 4 + k]!)) return false;
    }
    return true;
  };
  for (let round = 0; round < SHORTCUT_ROUNDS; round++) {
    const n = best.length / 2;
    if (n < 4) break;
    // Candidates by their cost without the busy part (a lower bound), checked in that order.
    const candidates: { q: number[]; cost: number }[] = [];
    for (let i = 0; i < n - 2; i++) {
      for (let j = i + 2; j < n; j++) {
        const [xi, zi, xj, zj] = [best[i * 2]!, best[i * 2 + 1]!, best[j * 2]!, best[j * 2 + 1]!];
        for (const [cx, cz] of [
          [xj, zi],
          [xi, zj],
        ] as const) {
          const q = corneredOnly([...best.slice(0, i * 2 + 2), cx, cz, ...best.slice(j * 2)]);
          if (q.length >= best.length || !heads(q) || wayLength(q) > bestLength) continue;
          const cost = pathCost(q, anchorA, anchorB, wet, tracks, hw);
          if (cost < bestCost) candidates.push({ q, cost });
        }
      }
    }
    if (candidates.length === 0) break;
    candidates.sort((u, v) => u.cost - v.cost);
    const known = new Set<string>();
    for (let s = 0; s + 3 < best.length; s += 2) known.add(best.slice(s, s + 4).join(","));
    let next: number[] | null = null;
    for (const { q, cost } of candidates) {
      if (!keepsClear(q, known, a, b, obstacles, bounds, hw, clear)) continue;
      const onBusy = busyMetres(q, hw, busy);
      if (onBusy > bestBusy || cost + onBusy >= bestCost) continue;
      next = q;
      bestCost = cost + onBusy;
      bestBusy = onBusy;
      break;
    }
    if (!next) break;
    best = next;
    bestLength = wayLength(best);
  }
  return best;
}

/**
 * Lays out the crossings for the requests, in their order. Requests within one city, or whose cities are missing,
 * are skipped, and so are requests `ifUncovered` whose two sides already have a crossing. After all are placed, a bridge that is the only crossing between its two sides and weak becomes a
 * ferry.
 *
 * `planned`: per request, the way the plan keeps for it (`CityPlan.ways`), or nothing. A planned way that still holds
 * on the lots as they are (`wayHolds`) is kept point for point, however ways are found today; the others are laid
 * anew, after all kept ones, so they share the tracks of the kept ways and spread out from the crossings kept between
 * the same two sides. A request `ifUncovered` keeps or gets its way only at its turn, when its two sides still have
 * no crossing. Without `planned` the crossings are exactly those of a fresh layout.
 */
export function layCrossings(city: CityPackage, requests: readonly CrossingRequest[], planned: readonly (PlannedCrossing | null | undefined)[] = []): Crossings {
  const n = city.nodeCount;
  const depth = new Int32Array(n);
  for (let i = 1; i < n; i++) depth[i] = depth[city.parent[i]!]! + 1;
  const children = new Map<number, number[]>();
  const childrenOf = (p: number): number[] => {
    let list = children.get(p);
    if (!list) {
      list = [];
      for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) list.push(c);
      children.set(p, list);
    }
    return list;
  };
  const water = waterBelts(city);
  /** Segments of the crossings laid so far, per pair of sides: crossings of the same two sides spread out. */
  const busyIn = new Map<string, Rect[]>();
  /** Centre lines of the ways laid so far, per group: a later way runs along the water on them (`Tracks`). */
  const tracksIn = new Map<number, Tracks>();
  const centre = (i: number): [number, number] => {
    const r = rectOf(city, i);
    return [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
  };
  let unrouted = 0;
  let kept = 0;
  let repaired = 0;
  const laid = new Set<string>();
  /** First and last point of the crossing laid for a pair of sides, either direction, to put a footbridge next to it. */
  const firstOf = new Map<string, [number, number, number, number]>();
  /** Per request: the crossing record, its points and the way for the plan, once laid or kept. */
  const done: ({ record: number[]; points: number[]; way: PlannedWay } | undefined)[] = new Array(requests.length);

  /** What a request needs to be laid: its sides, the group they lie in and what lies there; null to skip it. */
  interface Setting {
    sa: number;
    sb: number;
    common: number;
    pairKey: string;
    footbridge: boolean;
    kind: Crossing;
    bounds: Rect;
    obstacles: Rect[];
    ra: Rect;
    rb: Rect;
    wet: Rect[];
    ownWet: (Rect | undefined)[];
    wetFloor: number;
  }
  const settingOf = (request: CrossingRequest): Setting | null => {
    let a = request.from;
    let b = request.to;
    if (a === b || a <= 0 || b <= 0 || a >= n || b >= n) return null;
    while (depth[a]! > depth[b]!) a = city.parent[a]!;
    while (depth[b]! > depth[a]!) b = city.parent[b]!;
    // The sides are the ancestors just below the common parent.
    let sa = request.from;
    let sb = request.to;
    while (a !== b) {
      a = city.parent[a]!;
      b = city.parent[b]!;
    }
    const common = a;
    if (common === request.from || common === request.to) return null;
    while (city.parent[sa] !== common) sa = city.parent[sa]!;
    while (city.parent[sb] !== common) sb = city.parent[sb]!;
    const pairKey = sa < sb ? `${sa}:${sb}` : `${sb}:${sa}`;
    const footbridge = request.footbridge === true;
    const kind = footbridge ? Crossing.Footbridge : city.kind[sa] === NodeKind.City && city.kind[sb] === NodeKind.City ? Crossing.Road : Crossing.Bridge;
    const bounds = boundsOf(city, common);
    const obstacles: Rect[] = [];
    for (const c of childrenOf(common)) if (c !== sa && c !== sb) obstacles.push(rectOf(city, c));
    // The water of the group, the belts of the two sides included: a way crosses it and does not run along it. What
    // it cannot avoid is the belt of each side once, straight across.
    const wet: Rect[] = [];
    const ownWet: (Rect | undefined)[] = [water.get(sa)?.box, water.get(sb)?.box];
    let wetFloor = 0;
    for (const c of childrenOf(common)) {
      const belt = water.get(c);
      if (!belt) continue;
      wet.push(belt.box);
      if (c === sa || c === sb) wetFloor += belt.width;
    }
    return { sa, sb, common, pairKey, footbridge, kind, bounds, obstacles, ra: rectOf(city, sa), rb: rectOf(city, sb), wet, ownWet, wetFloor };
  };
  const settings: (Setting | null | undefined)[] = new Array(requests.length);
  const setting = (k: number): Setting | null => {
    let s = settings[k];
    if (s === undefined) settings[k] = s = settingOf(requests[k]!);
    return s;
  };
  const busyOf = (s: Setting): Rect[] => {
    let busy = busyIn.get(s.pairKey);
    if (!busy) busyIn.set(s.pairKey, (busy = []));
    return busy;
  };
  const tracksOf = (s: Setting): Tracks => {
    let tracks = tracksIn.get(s.common);
    if (!tracks) tracksIn.set(s.common, (tracks = emptyTracks()));
    return tracks;
  };
  const foreign = (s: Setting): Rect[] => s.wet.filter((w) => w !== s.ownWet[0] && w !== s.ownWet[1]);

  /** The way of the plan for request k in world metres, with the width it keeps, where it still holds; else null. */
  const keptWay = (k: number, s: Setting): { points: number[]; width: number; repaired?: true } | null => {
    const p = planned[k];
    if (!p || p.group !== city.strings[city.idRef[s.common]!]) return null;
    const ox = city.lot[s.common * 4]!;
    const oz = city.lot[s.common * 4 + 1]!;
    const points = p.points.map((v, i) => v + (i % 2 === 0 ? ox : oz));
    // Where the content of the group moved from its corner, first where the children took it (`PlannedCrossing.shift`).
    const tries = p.shift ? [points.map((v, i) => v + p.shift![i % 2]!), points] : [points];
    const wanted = s.footbridge ? LAYOUT.footbridgeWidth : crossingWidth(requests[k]!.locations);
    const narrowest = s.footbridge ? LAYOUT.footbridgeWidth : LAYOUT.crossingWidth;
    const fet = foreign(s);
    const widths = plannedWidths(p, wanted, narrowest);
    for (const at of tries) for (const width of widths) if (wayHolds(at, s.ra, s.rb, s.obstacles, s.bounds, width / 2, fet, p.wet)) return { points: at, width };
    // A side grew over its end, or its edge moved off it: mended at the ends, the rest point for point (`repairWay`).
    for (const at of tries) {
      for (const width of widths) {
        const mended = repairWay(at, s.ra, s.rb, width / 2);
        if (mended && wayHolds(mended, s.ra, s.rb, s.obstacles, s.bounds, width / 2, fet, p.wet)) return { points: mended, width, repaired: true };
      }
    }
    return null;
  };

  /** Takes the way of request k: the record, the busy stretches of its two sides and the tracks of its group. */
  const take = (k: number, s: Setting, points: number[], width: number, narrowed: boolean): void => {
    const request = requests[k]!;
    const { pairKey, footbridge, wet } = s;
    const busy = busyOf(s);
    if (!footbridge) {
      laid.add(pairKey);
      addTracks(tracksOf(s), points);
    }
    for (let j = 0; j + 3 < points.length; j += 2) {
      const [ax, az, bx, bz] = [points[j]!, points[j + 1]!, points[j + 2]!, points[j + 3]!];
      if (wet.length === 0) {
        busy.push(segmentRect(ax, az, bx, bz, width / 2));
        continue;
      }
      // Where the group has water, only the stretches over it are taken: crossings of the same two sides keep their
      // bridges apart, but may share a road on the shore.
      for (const w of wet) {
        if (ax === bx ? !(ax > w.x0 && ax < w.x1) : !(az > w.z0 && az < w.z1)) continue;
        const lo = ax === bx ? Math.max(Math.min(az, bz), w.z0) : Math.max(Math.min(ax, bx), w.x0);
        const hi = ax === bx ? Math.min(Math.max(az, bz), w.z1) : Math.min(Math.max(ax, bx), w.x1);
        // The stretch itself, not reaching beyond its ends: a road on the shore next to where a bridge lands is free.
        const hw = width / 2;
        if (hi > lo) busy.push(ax === bx ? { x0: ax - hw, z0: lo, x1: ax + hw, z1: hi } : { x0: lo, z0: az - hw, x1: hi, z1: az + hw });
      }
    }
    if (!footbridge && !firstOf.has(pairKey)) {
      const last = points.length - 2;
      firstOf.set(pairKey, s.sa < s.sb ? [points[0]!, points[1]!, points[last]!, points[last + 1]!] : [points[last]!, points[last + 1]!, points[0]!, points[1]!]);
    }
    const ox = city.lot[s.common * 4]!;
    const oz = city.lot[s.common * 4 + 1]!;
    const way: PlannedWay = { points: points.map((v, i) => v - (i % 2 === 0 ? ox : oz)), width, narrowed, wet: wetMetres(points, foreign(s), width / 2) };
    done[k] = { record: [s.kind, request.flags, request.from, request.to, Math.min(0xffffffff, Math.max(0, Math.round(request.locations))), width, s.sa, s.sb], points, way };
  };

  // First the ways of the plan that still hold, so the ways laid anew find them.
  for (let k = 0; k < requests.length; k++) {
    if (!planned[k] || requests[k]!.ifUncovered) continue;
    const s = setting(k);
    if (!s) continue;
    const way = keptWay(k, s);
    if (!way) continue;
    take(k, s, way.points, way.width, way.width < (s.footbridge ? LAYOUT.footbridgeWidth : crossingWidth(requests[k]!.locations)));
    if (way.repaired) repaired++;
    else kept++;
  }

  for (let k = 0; k < requests.length; k++) {
    if (done[k]) continue;
    const request = requests[k]!;
    const s = setting(k);
    if (!s) continue;
    const { pairKey, footbridge, bounds, obstacles, ra, rb, wet, ownWet, wetFloor } = s;
    if (request.ifUncovered && laid.has(pairKey)) continue;
    if (request.ifUncovered && planned[k]) {
      const way = keptWay(k, s);
      if (way) {
        take(k, s, way.points, way.width, way.width < crossingWidth(request.locations));
        if (way.repaired) repaired++;
        else kept++;
        continue;
      }
    }
    let anchorA = centre(request.from);
    let anchorB = centre(request.to);
    const beside = footbridge ? firstOf.get(pairKey) : undefined;
    if (beside) {
      // Next to the bridge of the same two sides; `firstOf` stores the ends as seen from the smaller side.
      const [x0, z0, x1, z1] = beside;
      const forward = s.sa < s.sb;
      anchorA = forward ? [x0, z0] : [x1, z1];
      anchorB = forward ? [x1, z1] : [x0, z0];
    }
    const busy = busyOf(s);
    const tracks = tracksOf(s);
    // Full width first; where the way is too tight (a strip between a lot and the border of its group), narrower,
    // down to the narrowest road. Each width looks near the two sides first, then in the whole group.
    const near: Rect = {
      x0: Math.max(bounds.x0, Math.min(ra.x0, rb.x0) - NEAR),
      z0: Math.max(bounds.z0, Math.min(ra.z0, rb.z0) - NEAR),
      x1: Math.min(bounds.x1, Math.max(ra.x1, rb.x1) + NEAR),
      z1: Math.min(bounds.z1, Math.max(ra.z1, rb.z1) + NEAR),
    };
    const nearObstacles = obstacles.filter((o) => intersects(o, near, 0));
    const nearWet = wet.filter((w) => intersects(w, near, 0));
    const wanted = footbridge ? LAYOUT.footbridgeWidth : crossingWidth(request.locations);
    const narrowest = footbridge ? LAYOUT.footbridgeWidth : LAYOUT.crossingWidth;
    let points: number[] | null = null;
    let width = wanted;
    const restricted = nearObstacles.length < obstacles.length || near.x0 > bounds.x0 || near.z0 > bounds.z0 || near.x1 < bounds.x1 || near.z1 < bounds.z1;
    for (; width >= narrowest && !points; width -= 2) {
      points = route(ra, rb, nearObstacles, near, width, anchorA, anchorB, busy, nearWet, wetFloor, tracks);
      if (!points && restricted) points = route(ra, rb, obstacles, bounds, width, anchorA, anchorB, busy, wet, wetFloor, tracks);
      else if (points && restricted && wet.length > 0 && wetMetres(points, wet, width / 2) > wetFloor) {
        // Near the two sides the way found runs along water. The dry way may lie further out (at the foot of the
        // mountains, along the border of the group): the whole group competes, by the same measure.
        const wide = route(ra, rb, obstacles, bounds, width, anchorA, anchorB, busy, wet, wetFloor, tracks);
        const hw = width / 2;
        if (wide && pathCost(wide, anchorA, anchorB, wet, tracks, hw) + busyMetres(wide, hw, busy) < pathCost(points, anchorA, anchorB, wet, tracks, hw) + busyMetres(points, hw, busy)) points = wide;
      }
      if (points) break;
    }
    if (!points) {
      unrouted++;
      continue;
    }
    if (wet.length > 0) {
      const hw = width / 2;
      // A way that runs in the river of a third region (the corner of it, beside a shore): the grid search weighs the
      // distance to the goal above its cost (`GRID_GREED`) and may have settled for it while a dry way costs less. Then
      // the search without that weight, in the whole group and past the shapes with two corners, competes by the same
      // measure; it never lies more on the earlier crossings of the same two sides. Only a few ways in a city ask.
      if (wetMetres(points, wet.filter((w) => w !== ownWet[0] && w !== ownWet[1]), hw) > 0) {
        const exact = route(ra, rb, obstacles, bounds, width, anchorA, anchorB, busy, wet, 0, tracks, 1);
        const onBusy = busyMetres(points, hw, busy);
        const exactBusy = exact ? busyMetres(exact, hw, busy) : 0;
        if (exact && exactBusy <= onBusy && pathCost(exact, anchorA, anchorB, wet, tracks, hw) + exactBusy < pathCost(points, anchorA, anchorB, wet, tracks, hw) + onBusy) points = exact;
      }
      // A jog of a few metres or a stretch that dips into a river beside a dry line of the same length (`straighten`).
      points = straighten(points, ra, rb, obstacles, bounds, hw, anchorA, anchorB, busy, wet, tracks);
    } else points = straighten(points, ra, rb, obstacles, bounds, width / 2, anchorA, anchorB, busy, wet, tracks);
    // Corners the way does not need, where it becomes no longer (`shortcut`).
    points = shortcut(points, ra, rb, obstacles, bounds, width / 2, anchorA, anchorB, busy, wet, tracks);
    take(k, s, points, width, width < wanted);
  }

  const records: number[] = [];
  const path: number[] = [];
  const ways: PlannedWay[] = [];
  for (const d of done) {
    if (!d) continue;
    records.push(...d.record, path.length / 2, d.points.length / 2);
    path.push(...d.points);
    ways.push(d.way);
  }

  // A ferry: the only crossing over the water between two sides, and a weak one.
  const perPair = new Map<string, number>();
  for (let k = 0; k < records.length; k += CROSSING_STRIDE) {
    if (records[k] === Crossing.Footbridge) continue;
    const sa = records[k + 6]!;
    const sb = records[k + 7]!;
    const key = sa < sb ? `${sa}:${sb}` : `${sb}:${sa}`;
    perPair.set(key, (perPair.get(key) ?? 0) + 1);
  }
  for (let k = 0; k < records.length; k += CROSSING_STRIDE) {
    if (records[k] !== Crossing.Bridge || records[k + 4]! >= LAYOUT.ferryBelow) continue;
    const sa = records[k + 6]!;
    const sb = records[k + 7]!;
    if (perPair.get(sa < sb ? `${sa}:${sb}` : `${sb}:${sa}`) === 1) records[k] = Crossing.Ferry;
  }
  return { crossings: Uint32Array.from(records), path: Float32Array.from(path), unrouted, laid, ways, kept, repaired };
}

/**
 * The widths a way of the plan may keep, in this order: the width its connection asks for now (or less where it was
 * laid narrower since no way of that width was found, then never wider than it was), and the width it was laid with
 * when that is narrower than asked now.
 */
export function plannedWidths(way: PlannedWay, wanted: number, narrowest: number): number[] {
  if (way.narrowed) return way.width >= narrowest && way.width <= wanted ? [way.width] : [wanted];
  return way.width < wanted && way.width >= narrowest ? [wanted, way.width] : [wanted];
}

/**
 * Whether a way kept in the plan (`CityPlan.ways`) still holds on the lots as they are now, with a deck of half width
 * `hw`. It holds where `route` and the grid search could have laid it: axis-parallel stretches of some length; it
 * starts on the edge of `a` heading out of it and ends on the edge of `b` heading into it, its deck within that edge;
 * every stretch lies inside `bounds`, no deck overlaps an obstacle (a lot of another child, a mountain beside a pass),
 * and a stretch keeps `LAYOUT.crossingClearance` from `a` and `b` except where it heads away from `a` beyond its edge or
 * towards `b` short of its edge (as the grid search allows); and it lies no more in the water `wet` than `wetMax`
 * metres (`wetMetres`), so a new river on a road makes it be laid anew. A way that holds is kept point for point,
 * whichever rules found it: a change of how ways are found only changes the ways laid anew.
 */
export function wayHolds(p: readonly number[], a: Rect, b: Rect, obstacles: readonly Rect[], bounds: Rect, hw: number, wet: readonly Rect[], wetMax: number): boolean {
  const m = p.length;
  if (m < 4 || m % 2 !== 0) return false;
  const clear = LAYOUT.crossingClearance;
  for (let s = 0; s + 3 < m; s += 2) {
    const [ax, az, bx, bz] = [p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!];
    if (!Number.isFinite(ax) || !Number.isFinite(az) || !Number.isFinite(bx) || !Number.isFinite(bz)) return false;
    if ((ax !== bx) === (az !== bz)) return false;
  }
  // Out of a on the edge it starts on, into b on the edge it ends on, the deck within the edge.
  const [x0, z0, x1, z1] = [p[0]!, p[1]!, p[2]!, p[3]!];
  const out = x0 === x1 ? (z1 > z0 ? z0 === a.z1 : z0 === a.z0) && x0 - hw >= a.x0 && x0 + hw <= a.x1 : (x1 > x0 ? x0 === a.x1 : x0 === a.x0) && z0 - hw >= a.z0 && z0 + hw <= a.z1;
  if (!out) return false;
  const [px, pz, ex, ez] = [p[m - 4]!, p[m - 3]!, p[m - 2]!, p[m - 1]!];
  const into = px === ex ? (ez > pz ? ez === b.z0 : ez === b.z1) && ex - hw >= b.x0 && ex + hw <= b.x1 : (ex > px ? ex === b.x0 : ex === b.x1) && ez - hw >= b.z0 && ez + hw <= b.z1;
  if (!into) return false;
  for (let s = 0; s + 3 < m; s += 2) {
    const [ax, az, bx, bz] = [p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!];
    const r = segmentRect(ax, az, bx, bz, hw);
    if (!inside(r, bounds)) return false;
    for (const o of obstacles) if (intersects(r, o, 0)) return false;
    if (intersects(r, a, clear)) {
      const away = ax === bx ? (bz > az ? az >= a.z1 : az <= a.z0) : bx > ax ? ax >= a.x1 : ax <= a.x0;
      if (!away) return false;
    }
    if (intersects(r, b, clear)) {
      const toward = ax === bx ? (bz > az ? bz <= b.z0 : bz >= b.z1) : bx > ax ? bx <= b.x0 : bx >= b.x1;
      if (!toward) return false;
    }
  }
  return wetMetres(p, wet, hw) <= wetMax;
}

/** A side moved its edge at most this far for a kept way to reach it with a new first or last stretch (`repairWay`). */
export const REPAIR_REACH = 60;

/**
 * A way of the plan whose ends no longer lie on the edges of its two sides, mended at its ends only:
 * where a side grew over the way, the way starts (or ends) where it leaves (or enters) that side now; where the edge of
 * a side moved away from it by at most `REPAIR_REACH` metres, a straight stretch out of the side leads to the old end.
 * Every point between stays where it was. Null when neither end needs or allows mending; whether the mended way holds
 * is for `wayHolds` to say.
 */
export function repairWay(p: readonly number[], a: Rect, b: Rect, hw: number): number[] | null {
  if (p.length < 4 || p.length % 2 !== 0) return null;
  const start = mendStart(p, a, hw);
  const reversed = reversePoints(start ?? p);
  const end = mendStart(reversed, b, hw);
  if (!start && !end) return null;
  return end ? reversePoints(end) : start;
}

function reversePoints(p: readonly number[]): number[] {
  const out: number[] = [];
  for (let k = p.length - 2; k >= 0; k -= 2) out.push(p[k]!, p[k + 1]!);
  return out;
}

/** The first end of a way mended to the edge of side `a` (`repairWay`), or null when it needs or allows none. */
function mendStart(p: readonly number[], a: Rect, hw: number): number[] | null {
  const n = p.length / 2;
  const x = (k: number) => p[k * 2]!;
  const z = (k: number) => p[k * 2 + 1]!;
  const within = (k: number) => x(k) >= a.x0 && x(k) <= a.x1 && z(k) >= a.z0 && z(k) <= a.z1;
  // The last stretch that runs through the side, or ends in it (on its edge included).
  let last = -1;
  for (let s = n - 2; s >= 0 && last < 0; s--) {
    if (within(s + 1)) last = s;
    else {
      const r = { x0: Math.min(x(s), x(s + 1)), z0: Math.min(z(s), z(s + 1)), x1: Math.max(x(s), x(s + 1)), z1: Math.max(z(s), z(s + 1)) };
      // A line of no width through the open inside of the side.
      if (r.x0 < a.x1 && r.x1 > a.x0 && r.z0 < a.z1 && r.z1 > a.z0) last = s;
    }
  }
  let out: number[];
  if (last >= 0) {
    if (within(last + 1)) {
      // The way ends in the side: nothing of it is left to keep.
      if (last + 1 >= n - 1) return null;
      out = p.slice((last + 1) * 2);
    } else {
      // Where the stretch leaves the side, heading out of it.
      const [ax, az, bx, bz] = [x(last), z(last), x(last + 1), z(last + 1)];
      const exit = ax === bx ? [ax, bz > az ? a.z1 : a.z0] : [bx > ax ? a.x1 : a.x0, az];
      out = [exit[0]!, exit[1]!, ...p.slice((last + 1) * 2)];
    }
  } else {
    // The side lies off the first point: a straight stretch from its edge, if the edge is near enough.
    const [px, pz] = [x(0), z(0)];
    const reach = REPAIR_REACH;
    let foot: [number, number] | null = null;
    if (px - hw >= a.x0 && px + hw <= a.x1) {
      if (pz > a.z1 && pz - a.z1 <= reach) foot = [px, a.z1];
      else if (pz < a.z0 && a.z0 - pz <= reach) foot = [px, a.z0];
    }
    if (!foot && pz - hw >= a.z0 && pz + hw <= a.z1) {
      if (px > a.x1 && px - a.x1 <= reach) foot = [a.x1, pz];
      else if (px < a.x0 && a.x0 - px <= reach) foot = [a.x0, pz];
    }
    if (!foot) return null;
    out = [foot[0], foot[1], ...p];
  }
  return straightPoints(out);
}

/** The points without repeats and without points in the middle of a straight stretch. */
function straightPoints(p: readonly number[]): number[] {
  const out: number[] = [];
  for (let k = 0; k < p.length; k += 2) {
    const [px, pz] = [p[k]!, p[k + 1]!];
    const m = out.length;
    if (m >= 2 && out[m - 2] === px && out[m - 1] === pz) continue;
    if (m >= 4 && ((out[m - 4] === out[m - 2] && out[m - 2] === px) || (out[m - 3] === out[m - 1] && out[m - 1] === pz))) {
      out[m - 2] = px;
      out[m - 1] = pz;
      continue;
    }
    out.push(px, pz);
  }
  return out;
}

/**
 * The water belt of each region as one box, its lot and the belt around it, and the width of the belt. A way never
 * enters the lot of a side beyond its edge, nor that of a third child, so within its group the box counts only the
 * water; and its border lines are those just clear of the water, where the grid search wants a line.
 */
function waterBelts(city: CityPackage): Map<number, { box: Rect; width: number }> {
  const water = new Map<number, { box: Rect; width: number }>();
  const areas = city.areas ?? new Float32Array(0);
  for (let k = 0; k + AREA_STRIDE <= areas.length; k += AREA_STRIDE) {
    if (areas[k] !== Landscape.Water) continue;
    const node = areas[k + 1]!;
    const strip: Rect = { x0: areas[k + 2]!, z0: areas[k + 3]!, x1: areas[k + 2]! + areas[k + 4]!, z1: areas[k + 3]! + areas[k + 5]! };
    const belt = water.get(node);
    if (!belt) water.set(node, { box: strip, width: 0 });
    else belt.box = { x0: Math.min(belt.box.x0, strip.x0), z0: Math.min(belt.box.z0, strip.z0), x1: Math.max(belt.box.x1, strip.x1), z1: Math.max(belt.box.z1, strip.z1) };
  }
  for (const [node, belt] of water) belt.width = city.lot[node * 4 + 1]! - belt.box.z0;
  return water;
}

/** Where the ways of a group may run: its lot, for the land inside the mountains and the coast. */
function boundsOf(city: CityPackage, group: number): Rect {
  const bounds = rectOf(city, group);
  if (city.kind[group] === NodeKind.Land) {
    const m = LAYOUT.mountainWidth;
    bounds.x0 += m;
    bounds.z0 += m;
    bounds.x1 -= m;
    bounds.z1 -= m;
  }
  return bounds;
}

/** The sides of the inner border of a group, as bits (`rimsWanted`, `CityPlan.rims`). */
export const RimSide = { North: 1, East: 2, South: 4, West: 8 } as const;

/** A way runs along a river when its deck lies in the belt for longer than this; less is the turn of a corner. */
const RIM_ALONG = 20;

/**
 * The sides of the inner border of regions and of the land where a way needs a wider shore (`LAYOUT.rim`), by node:
 * bits of `RimSide`. A side counts when a region of the group lies at it with only the plain shore (`LAYOUT.shore`)
 * between its river and the border, and a crossing in that group runs between the two along the river for more than
 * `RIM_ALONG` metres with its deck in the water (wider than the shore, or squeezed against the river). Only the
 * crossings decide; a side without such a way needs nothing.
 */
export function rimsWanted(city: CityPackage): Map<number, number> {
  const out = new Map<number, number>();
  const crossings = city.crossings;
  const path = city.crossingPath;
  if (!crossings || !path || crossings.length === 0) return out;
  const water = waterBelts(city);
  const beltsOf = new Map<number, { box: Rect; width: number }[]>();
  const shore = LAYOUT.shore;
  for (let k = 0; k + CROSSING_STRIDE <= crossings.length; k += CROSSING_STRIDE) {
    const width = crossings[k + 5]!;
    const common = city.parent[crossings[k + 6]!]!;
    if (common < 0 || (city.kind[common] !== NodeKind.Land && city.kind[common] !== NodeKind.Region)) continue;
    let belts = beltsOf.get(common);
    if (!belts) {
      belts = [];
      for (let c = common + 1; c < city.subtreeEnd[common]!; c = city.subtreeEnd[c]!) {
        const belt = water.get(c);
        if (belt) belts.push(belt);
      }
      beltsOf.set(common, belts);
    }
    if (belts.length === 0) continue;
    const bounds = boundsOf(city, common);
    const hw = width / 2;
    let mask = out.get(common) ?? 0;
    const first = crossings[k + 8]!;
    const count = crossings[k + 9]!;
    for (let s = first; s + 1 < first + count; s++) {
      const [ax, az, bx, bz] = [path[s * 2]!, path[s * 2 + 1]!, path[s * 2 + 2]!, path[s * 2 + 3]!];
      const horizontal = az === bz;
      if (horizontal && ax === bx) continue;
      // Along the segment (u) and across it (v), in the frame of the segment.
      const at = horizontal ? az : ax;
      const lo = horizontal ? Math.min(ax, bx) : Math.min(az, bz);
      const hi = horizontal ? Math.max(ax, bx) : Math.max(az, bz);
      for (const { box, width: belt } of belts) {
        const [u0, u1, v0, v1] = horizontal ? [box.x0, box.x1, box.z0, box.z1] : [box.z0, box.z1, box.x0, box.x1];
        if (Math.min(hi, u1) - Math.max(lo, u0) <= RIM_ALONG) continue;
        const [b0, b1] = horizontal ? [bounds.z0, bounds.z1] : [bounds.x0, bounds.x1];
        // The near strip of the belt (north or west) and the far one (south or east), each at its own border.
        if (at + hw > v0 && at - hw < v0 + belt && v0 - b0 <= shore) mask |= horizontal ? RimSide.North : RimSide.West;
        if (at - hw < v1 && at + hw > v1 - belt && b1 - v1 <= shore) mask |= horizontal ? RimSide.South : RimSide.East;
      }
    }
    if (mask !== 0) out.set(common, mask);
  }
  return out;
}

/** Bits of a crossing from the flow of its dependency (`ProjectEdge.flow`). */
export function flowFlags(flow: "down" | "against" | "cycle" | undefined): number {
  return flow === "against" ? CrossingFlag.Against : flow === "cycle" ? CrossingFlag.Cycle : 0;
}

