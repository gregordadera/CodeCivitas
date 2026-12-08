/**
 * The areas on the borders (`landscape.ts`): the belt of forest or water around every child of the land and of a
 * region, mountains and coast of the land (`landscapeAreasOf`); the water belts and the bounds of a group as the ways
 * see them; the sides of an inner border that need a wider shore (`rimsWanted`).
 */

import { NodeKind, type CityPackage } from "../city.js";
import { AREA_STRIDE, CROSSING_STRIDE, Landscape } from "../landscape.js";
import { rectOf, type Rect } from "./landscape-common.js";
import { LAYOUT } from "./params.js";

/** The belt of landscape around one node. */
export interface Belt {
  node: number;
  kind: Landscape;
  /** Width of the belt beyond the lot of the node. */
  width: number;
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

/**
 * The water belt of each region as one box, its lot and the belt around it, and the width of the belt. A way never
 * enters the lot of a side beyond its edge, nor that of a third child, so within its group the box counts only the
 * water; and its border lines are those just clear of the water, where the grid search wants a line.
 */
export function waterBelts(city: CityPackage): Map<number, { box: Rect; width: number }> {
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
export function boundsOf(city: CityPackage, group: number): Rect {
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

/**
 * The sides of the inner border of a group, as bits (`rimsWanted`, `CityPlan.rims`). `North` is written in the plan
 * like the others and read wherever a pad is measured, but no layout seen so far sets it: a way along the north strip
 * of a river was always far from the border of its group. It stays, as a kept plan may hold it and a later layout may
 * set it.
 */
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
