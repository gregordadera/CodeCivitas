/**
 * Cutaway: one building, the opened one, is drawn as a stack of slabs instead of a solid body. Each slab
 * is a member or a few thin ones; which members, how thick and in which colour is decided by the lens logic in
 * `app/floors.ts`. This module is the geometry of it, without GPU: where a slab is, which slab a ray hits, where
 * an arc or the anchor line attaches to a slab, and how the opening is timed.
 *
 * The slabs fill the body of the building. The roof stays on top as a lid, so an interface is still told from a
 * class while it is open; the body under it is what the members are made of.
 */

import { NodeKind, type CityPackage } from "@codecivitas/core";
import { bodyHeight } from "./building-shape.js";
import type { SignMark } from "./labels-layout.js";
import { rayBox, type Ray, type Vec3 } from "./math.js";

export { bodyHeight };

/** One slab of the opened building. */
export interface CutSlab {
  /** Metres above the ground. Slabs do not overlap; `bottom < top`. */
  bottom: number;
  top: number;
  /** "#rrggbb" */
  color: string;
  /** Drawn subdued: not part of what is being read (another file of a partial type, place unknown). */
  muted?: boolean;
  /**
   * Drawn with diagonal hatching over its colour, the same pattern as `NodeState.Hatched` on a building
   * (`hatch.ts`): a member whose state carries a doubt (lens Unused: possible).
   */
  hatched?: boolean;
  /**
   * Under construction: lines of its members changed since the last commit. Drawn with the tubes of a scaffold
   * across its sides, the sign of a building under construction.
   */
  construction?: boolean;
  /**
   * The signs in the code of its members: "[Obsolete]", "TODO ×2", as code writes them, on a small
   * plate at the facade of the slab that faces the eye (`floorSignCandidates`), red where the obsolete one is an error.
   * Shows only on the opened building, so only near.
   */
  sign?: SignMark;
}

/** The opened building for the renderer (`CityRenderer.setCutaway`). */
export interface Cutaway {
  /** Node index of the building. */
  node: number;
  /** Top slab first. */
  slabs: readonly CutSlab[];
  /** Gap between two slabs in metres; every slab gives up half of it at both faces. */
  seam: number;
  /** Slab that carries the mark (the member being read), or null. */
  mark: number | null;
  /** Slab under the pointer, or null. */
  hover: number | null;
}

/** Colour of the frame around the slab that carries the mark. One place: the renderer and the legend read it here. */
export const CUTAWAY_MARK_COLOR = "#ff7a00";

/** Time the slabs take to come apart, and to close again. */
export const CUTAWAY_MS = 340;
/** Share of that time by which the lowest slab starts later than the top one: the building opens from the top. */
export const CUTAWAY_STAGGER = 0.45;

/** Body height of a node of a city package; 0 for nodes that are not buildings. */
export function bodyHeightOf(city: CityPackage, node: number): number {
  if (city.kind[node] !== NodeKind.Building) return 0;
  return bodyHeight(city.roof[node]!, city.flags[node]!, city.lot[node * 4 + 2]!, city.lot[node * 4 + 3]!, city.height[node]!);
}

/**
 * Seam between slabs for a stack: a fifth of the thinnest slab, at most 0.9 % of the height. Thin enough that the
 * thinnest slab keeps most of its thickness, wide enough to show at the distance an opened building is seen from.
 */
export function slabSeam(thinnest: number, height: number): number {
  return Math.max(0, Math.min(thinnest * 0.2, height * 0.009));
}

/** How far a slab has opened (0..1) at overall progress `open`; `order` is 0 for the top slab, 1 for the lowest. */
export function slabOpenness(open: number, order: number): number {
  const t = Math.min(1, Math.max(0, open * (1 + CUTAWAY_STAGGER) - CUTAWAY_STAGGER * order));
  return t * t * (3 - 2 * t);
}

/** Lot of a node as [minX, minZ, width, depth]. */
type Lot = ArrayLike<number>;

/**
 * Slab a ray meets first, with the distance along the ray; null if it misses the stack. The slots are tested,
 * not the slabs with their seams, so a click between two slabs still lands on one.
 */
export function pickSlab(ray: Ray, lot: Lot, offset: number, slabs: readonly CutSlab[]): { slab: number; t: number } | null {
  const x0 = lot[offset]!;
  const z0 = lot[offset + 1]!;
  const x1 = x0 + lot[offset + 2]!;
  const z1 = z0 + lot[offset + 3]!;
  let best: { slab: number; t: number } | null = null;
  for (let k = 0; k < slabs.length; k++) {
    const s = slabs[k]!;
    const t = rayBox(ray, x0, s.bottom, z0, x1, s.top, z1);
    if (t >= 0 && (best === null || t < best.t)) best = { slab: k, t };
  }
  return best;
}

/**
 * Point on the outside of a building at height `y`, on the side that faces the ground point (`tx`, `tz`): where a
 * line from the middle of the building towards that point leaves the footprint, `gap` metres further out. The
 * anchor line of the code panel ends there (facing the eye), and arcs of a member start there (facing their other
 * end). A point above the middle of the building gives the middle of the side facing south.
 */
export function facadePoint(lot: Lot, offset: number, y: number, tx: number, tz: number, gap = 0): Vec3 {
  const w = lot[offset + 2]!;
  const d = lot[offset + 3]!;
  const cx = lot[offset]! + w / 2;
  const cz = lot[offset + 1]! + d / 2;
  let dx = tx - cx;
  let dz = tz - cz;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) {
    dx = 0;
    dz = 1;
  } else {
    dx /= length;
    dz /= length;
  }
  // Distance from the middle to the edge of the rectangle in this direction.
  const reach = Math.min(Math.abs(dx) > 1e-9 ? w / 2 / Math.abs(dx) : Infinity, Math.abs(dz) > 1e-9 ? d / 2 / Math.abs(dz) : Infinity);
  return [cx + dx * (reach + gap), y, cz + dz * (reach + gap)];
}

/** Middle height of a slab, where the mark sits and arcs attach. */
export function slabMiddle(slab: CutSlab): number {
  return (slab.bottom + slab.top) / 2;
}
