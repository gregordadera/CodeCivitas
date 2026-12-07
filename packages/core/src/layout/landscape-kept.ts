/**
 * The ways of the plan (`CityPlan.ways`, `landscape.ts`): the widths a way may keep, whether it still holds on the lots
 * as they are (`wayHolds`), and a way mended at its ends where a side grew over it or its edge moved off it
 * (`repairWay`).
 */

import { inside, intersects, segmentRect, wetMetres, type Rect } from "./landscape-common.js";
import { LAYOUT } from "./params.js";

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
