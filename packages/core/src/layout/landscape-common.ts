/**
 * Geometry and costs every way of the landscape shares (`landscape.ts`): the rectangle of a lot, the deck of a
 * stretch, the tracks of the ways laid so far in a group, and how a way is weighed: its length and corners, its metres
 * in the water, its metres on earlier crossings of the same two sides.
 */

import type { CityPackage } from "../city.js";

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export function rectOf(city: CityPackage, i: number): Rect {
  const o = i * 4;
  const x = city.lot[o]!;
  const z = city.lot[o + 1]!;
  return { x0: x, z0: z, x1: x + city.lot[o + 2]!, z1: z + city.lot[o + 3]! };
}

export const CORNER_COST = 25;
export const BUSY_COST = 150;
/** The same in the grid search, per metre of a move that lies on an earlier crossing of the same two sides. */
export const BUSY_METRE_COST = 1;

/** Rectangle covered by a segment of width 2·hw, reaching hw beyond both ends so corners are covered. */
export function segmentRect(ax: number, az: number, bx: number, bz: number, hw: number): Rect {
  return { x0: Math.min(ax, bx) - hw, z0: Math.min(az, bz) - hw, x1: Math.max(ax, bx) + hw, z1: Math.max(az, bz) + hw };
}

export function intersects(a: Rect, b: Rect, gap: number): boolean {
  return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
}

export function inside(a: Rect, bounds: Rect): boolean {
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
export function wetCost(ax: number, az: number, bx: number, bz: number, wet: readonly Rect[], onLine: readonly number[] | undefined, hw: number): number {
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
 * Extra cost per metre of a way over `wet` areas (`route`): a way over water costs four times as much as one over
 * land, so it crosses a river straight and takes a way over land up to four times as long instead of running along it.
 */
export const WET_COST = 3;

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
export function busyMetres(p: readonly number[], hw: number, busy: readonly Rect[]): number {
  let cost = 0;
  for (let s = 0; s + 3 < p.length; s += 2) cost += BUSY_METRE_COST * busyLength(p[s]!, p[s + 1]!, p[s + 2]!, p[s + 3]!, hw, busy);
  return cost;
}

/**
 * Metres of an axis-parallel segment whose deck comes within 1 m of the stretches in `busy`: only the part beside them,
 * not the whole segment, so a road on the shore that passes where an earlier bridge lands pays for those few metres.
 */
export function busyLength(ax: number, az: number, bx: number, bz: number, hw: number, busy: readonly Rect[]): number {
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
export function wetLength(ax: number, az: number, bx: number, bz: number, wet: readonly Rect[], hw: number): number {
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
