/**
 * Which meadows carry a special place, and how the place stands on its meadow. Pure logic on the city package
 * and the rectangles of its green; it knows nothing of the green beyond them, so `greens.ts` can ask it while it is
 * still making the green.
 *
 * A special place stands on the largest meadow of its city, in its middle. That meadow is the place: it is never the
 * city park and has no kind of park, so no pond, path, bench or tree stands in a pitch or under a tent. The city park
 * of such a city is its next largest green. One thing may share the meadow: the car park of a market city takes the
 * end the market leaves free (`car-parks.ts`), where the city has no other meadow for it. The meadow stays whole and
 * the market where it is; the car park lies on top of its end.
 */

import {
  Flag,
  NodeKind,
  specialPlaces,
  type CityPackage,
  type SpecialKind,
  type SpecialPlace,
} from "@codecivitas/core";
import { MODEL_SIZES } from "./special-models.js";

/** The rectangles of the green as far as the special places need them. */
export interface MeadowInput {
  count: number;
  /** Four numbers per rectangle: x, z, width, depth. */
  rect: ArrayLike<number>;
  /** The node a rectangle belongs to; for a meadow its city. */
  owner: ArrayLike<number>;
  /** 1 for a meadow of a city. */
  meadow: ArrayLike<number>;
}

/** The largest meadow of a city as an index into the rectangles, or -1. Among equals the first. */
export function largestMeadowOf(input: MeadowInput, node: number): number {
  let best = -1;
  let area = 0;
  for (let k = 0; k < input.count; k++) {
    if (!input.meadow[k] || input.owner[k] !== node) continue;
    const a = input.rect[k * 4 + 2]! * input.rect[k * 4 + 3]!;
    if (a > area) {
      area = a;
      best = k;
    }
  }
  return best;
}

/** Per rectangle that carries one the special place of the package that stands on it; empty without special places. */
export function specialMeadowPlaces(city: CityPackage, input: MeadowInput): Map<number, SpecialPlace> {
  const out = new Map<number, SpecialPlace>();
  for (const place of specialPlaces(city)) {
    if (place.node < 0) continue;
    const k = largestMeadowOf(input, place.node);
    if (k >= 0) out.set(k, place);
  }
  return out;
}

/** Per rectangle 1 where a special place of the package stands; all 0 for a package without special places. */
export function specialMeadows(city: CityPackage, input: MeadowInput): Uint8Array {
  const out = new Uint8Array(input.count);
  for (const k of specialMeadowPlaces(city, input).keys()) out[k] = 1;
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// How a place stands on its meadow.

/** Free strip between a place and the edge of its meadow. */
export const MEADOW_INSET = 1.2;
/** The full form is drawn down to this share of its size; below it the smallest form takes over. */
export const MIN_FULL = 0.72;
/** The smallest form is never drawn smaller than this share of its size. */
export const MIN_SMALL = 0.3;
/**
 * No place is held lower than this, in metres: one storey. A land whose tallest landmark is lower (small types only)
 * would shrink its places to dots; there they stand a storey high.
 */
export const CAP_FLOOR = 3;

/** Height of the tallest landmark of the land; without landmarks the tallest building. */
export function landmarkHeight(city: CityPackage): number {
  let landmark = 0;
  let any = 0;
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const h = city.height[i]!;
    if (h > any) any = h;
    if (city.flags[i]! & Flag.Landmark && h > landmark) landmark = h;
  }
  return landmark > 0 ? landmark : any;
}

/** The height no special place of the land stands above: its tallest landmark, a storey at least. */
export function placeCap(city: CityPackage): number {
  return Math.max(CAP_FLOOR, landmarkHeight(city));
}

/** How a place stands on a meadow. */
export interface MeadowStand {
  /** Its middle on the ground, and the direction of its long side: 0 along x, 1 along z. */
  cx: number;
  cz: number;
  axis: 0 | 1;
  /** Only the smallest form (the tent, the pitch, the hall). */
  small: boolean;
  scale: number;
  /** What it covers on the ground, and how high it stands. */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  height: number;
}

/**
 * A place of `kind` on the meadow (x, z, w, d): in its middle, its long side along the long side of the meadow, the
 * full form at its own size or smaller down to `MIN_FULL`, else the smallest form; never higher than `cap`. Null
 * where even the smallest form finds no room.
 */
export function standOnMeadow(kind: Exclude<SpecialKind, "lighthouse">, x: number, z: number, w: number, d: number, cap: number): MeadowStand | null {
  const size = MODEL_SIZES[kind];
  const axis: 0 | 1 = w >= d ? 0 : 1;
  const along = Math.max(w, d) - 2 * MEADOW_INSET;
  const across = Math.min(w, d) - 2 * MEADOW_INSET;
  if (along <= 0 || across <= 0) return null;
  let scale = Math.min(1, along / size.full[0], across / size.full[1]);
  const small = scale < MIN_FULL;
  if (small) scale = Math.min(1, along / size.small[0], across / size.small[1]);
  let height = small ? size.smallHeight : size.height;
  // Never higher than a landmark.
  if (height * scale > cap) scale = cap / height;
  if (small && scale < MIN_SMALL) return null;
  const [lu, lv] = small ? size.small : size.full;
  const hu = (lu * scale) / 2;
  const hv = (lv * scale) / 2;
  const cx = x + w / 2;
  const cz = z + d / 2;
  height *= scale;
  return { cx, cz, axis, small, scale, x0: cx - (axis === 0 ? hu : hv), z0: cz - (axis === 0 ? hv : hu), x1: cx + (axis === 0 ? hu : hv), z1: cz + (axis === 0 ? hv : hu), height };
}
