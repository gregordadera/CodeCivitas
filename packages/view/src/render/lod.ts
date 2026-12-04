/**
 * Level of detail per tile, chosen by size on screen (as in the PoC).
 *
 * A building with footprint edge g at distance d covers about g · k / d pixels, where
 * k = viewport height in pixels / (2 · tan(fov / 2)). A tile switches to blocks once its mean building
 * would be smaller than `lodPixels`. Tiles outside the view frustum are culled.
 */

import type { CityIndex } from "./city-index.js";
import { boxInFrustum, distanceToBox, type Vec3 } from "./math.js";

export const TileLod = { Culled: 0, Far: 1, Near: 2 } as const;
export type TileLod = (typeof TileLod)[keyof typeof TileLod];

export interface LodView {
  /** Six frustum planes, see `frustumPlanes`. */
  planes: ArrayLike<number>;
  eye: Vec3;
  /** Pixels covered by one metre at a distance of one metre. */
  pixelsPerMetre: number;
  /** Threshold in pixels; 0 or less disables the far level. */
  lodPixels: number;
}

export interface LodCounts {
  near: number;
  far: number;
  culled: number;
}

/** Share of the threshold used as dead band, so tiles at the boundary do not flicker. */
const HYSTERESIS = 0.12;

export function pixelsPerMetre(viewportHeightPx: number, fovYDeg: number): number {
  return viewportHeightPx / (2 * Math.tan((fovYDeg * Math.PI) / 360));
}

/**
 * Writes the level of every tile into `out` (length = tileCount).
 * `detail` remembers the last near/far decision per tile across calls and provides hysteresis;
 * `forceNear` marks tiles that must show individual buildings (for example because one is selected).
 * `size` receives how large the mean building of every tile is on screen, in pixels: what is drawn on and around
 * the buildings of a near tile (annexes, shadows) depends on it.
 */
export function selectLod(index: CityIndex, view: LodView, out: Uint8Array, detail?: Uint8Array, forceNear?: Uint8Array, size?: Float32Array): LodCounts {
  const counts: LodCounts = { near: 0, far: 0, culled: 0 };
  const box = index.tileBox;
  const [ex, ey, ez] = view.eye;
  for (let t = 0; t < index.tileCount; t++) {
    const o = t * 5;
    const minX = box[o]!;
    const minZ = box[o + 1]!;
    const maxX = box[o + 2]!;
    const maxZ = box[o + 3]!;
    const h = box[o + 4]!;
    let level: TileLod = TileLod.Near;
    const d = distanceToBox(ex, ey, ez, minX, minZ, maxX, maxZ, h);
    const px = d > 1e-6 ? (index.tileFootprint[t]! * view.pixelsPerMetre) / d : Infinity;
    if (size) size[t] = px;
    if (view.lodPixels > 0 && !(forceNear && forceNear[t])) {
      const was = detail ? detail[t]! : 0;
      const threshold = was === TileLod.Near ? view.lodPixels * (1 - HYSTERESIS) : was === TileLod.Far ? view.lodPixels * (1 + HYSTERESIS) : view.lodPixels;
      level = px >= threshold ? TileLod.Near : TileLod.Far;
    }
    if (detail) detail[t] = level;
    if (!boxInFrustum(view.planes, minX, minZ, maxX, maxZ, h)) {
      out[t] = TileLod.Culled;
      counts.culled++;
    } else {
      out[t] = level;
      if (level === TileLod.Near) counts.near++;
      else counts.far++;
    }
  }
  return counts;
}
