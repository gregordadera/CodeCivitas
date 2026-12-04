/**
 * The special places of a city as the view shows them: where each stands, how large, and what the pointer
 * meets. Pure logic on the city package, no DOM and no three.js; `three/special-places.ts` draws it.
 *
 * - **Which city gets which place** is decided by core (`specialPlaces`), so the window and `look` judge alike.
 * - **Where:** on free land that is there anyway. A place of a city lies on the largest meadow of that city
 *   (`greens.ts`), in its middle, its long side along the long side of the meadow. Nothing is moved for it and
 *   the layout does not grow. The lighthouse stands in the sea on the head of a short mole off the harbour, in line
 *   with the lot of the package it stands for.
 * - **How large:** the full form at its own size, smaller down to `MIN_FULL` of it where the meadow is smaller.
 *   Where even that does not fit, the smallest form (only the tent, only the pitch, only the hall), as small as it
 *   must be. A city without a meadow shows no place.
 * - **Never higher than a landmark:** a model that would stand above the tallest landmark of the land is made
 *   smaller until it does not. Only where the landmarks themselves are lower than a storey (`CAP_FLOOR`) a place
 *   stands that high, or it could not be told.
 * - **Trees** and park furniture of the meadow give way: `treeGreens` is the green of the city without the meadows
 *   that carry a place.
 *   Such a meadow is no park either (`special-meadows.ts`): the city park of its city is the next largest green.
 * - **Beside a market** the car park of its city may lie on the end of the meadow (`car-parks.ts`). The market
 *   stands as if it were not there; under the pointer the two keep apart (`pickSpecialBeside`).
 */

import { specialPlaces, type CityPackage, type SpecialPlace } from "@codecivitas/core";
import { DecorKind, greensOf, type Greens } from "./greens.js";
import { rayBox, type Ray } from "./math.js";
import { largestMeadowOf, placeCap, standOnMeadow } from "./special-meadows.js";
import { LIGHTHOUSE_LAMP, MODEL_SIZES, SpecialBuild, type SpecialMesh } from "./special-models.js";

// How a place stands on its meadow is decided in `special-meadows.ts`, which the green asks too.
export { CAP_FLOOR, landmarkHeight, MIN_FULL } from "./special-meadows.js";
/** The mole of the lighthouse: how far its head lies off the harbour, and how wide it is. */
export const MOLE = { length: 13, width: 4.2 } as const;
/**
 * The light of the lighthouse: length of a beam in metres, half its width and height at the far end, and its
 * direction as a unit vector (`along` the coast to either side, `seaward` away from the land).
 */
export const BEAM = { length: 78, spread: 7.5, rise: 2.6, along: Math.cos(Math.PI / 6), seaward: Math.sin(Math.PI / 6) } as const;

export interface SpecialSite {
  /** Index into `specialPlaces(city)`. */
  index: number;
  place: SpecialPlace;
  /** The city whose state the place follows; -1 for the lighthouse. */
  owner: number;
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

/** A beam of the lighthouse: from the lamp along the ground direction (dx, dz), `length` metres. */
export interface SpecialBeam {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
}

export interface SpecialScene {
  sites: SpecialSite[];
  flat: SpecialMesh;
  solid: SpecialMesh;
  beams: SpecialBeam[];
  /** What everything covers, for the frustum test; null without a site. */
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number; height: number } | null;
}

/** The largest meadow of a city as an index into the greens, or -1. Among equals the first. */
export function largestMeadow(greens: Greens, node: number): number {
  return largestMeadowOf({ count: greens.count, rect: greens.rect, owner: greens.owner, meadow: greens.kind.map((k) => (k === DecorKind.Meadow ? 1 : 0)) }, node);
}

/** Where the special places of a package stand. Places that find no room are left out. */
export function specialSites(city: CityPackage, greens: Greens = greensOf(city)): SpecialSite[] {
  const places = specialPlaces(city);
  if (places.length === 0) return [];
  const cap = placeCap(city);
  const out: SpecialSite[] = [];
  places.forEach((place, index) => {
    const size = MODEL_SIZES[place.kind];
    if (place.kind === "lighthouse") {
      const h = city.abroad?.harbour;
      const p = city.abroad?.packages[place.package ?? -1];
      if (!h || !p) return;
      const scale = Math.min(1, cap / size.height);
      // In line with the lot of its package, but never past the ends of the quay.
      const reach = Math.min(h.w / 2, 6);
      const cx = Math.max(h.x + reach, Math.min(h.x + h.w - reach, p.x + p.w / 2));
      const cz = h.z + h.d + MOLE.length * scale;
      const r = (size.full[0] / 2) * scale;
      out.push({ index, place, owner: -1, cx, cz, axis: 0, small: false, scale, x0: cx - r, z0: cz - r, x1: cx + r, z1: cz + r, height: size.height * scale });
      return;
    }
    const k = largestMeadow(greens, place.node);
    if (k < 0) return;
    const stand = standOnMeadow(place.kind, greens.rect[k * 4]!, greens.rect[k * 4 + 1]!, greens.rect[k * 4 + 2]!, greens.rect[k * 4 + 3]!, cap);
    if (stand) out.push({ index, place, owner: place.node, ...stand });
  });
  return out;
}

/** Everything of the special places of a package: sites, the two meshes, the beams of the lighthouse. */
export function buildSpecialScene(city: CityPackage, greens: Greens = greensOf(city)): SpecialScene {
  const sites = specialSites(city, greens);
  const build = new SpecialBuild();
  const beams: SpecialBeam[] = [];
  sites.forEach((s, site) => {
    build.add(s.place.kind, s.small, { cx: s.cx, cz: s.cz, axis: s.axis, scale: s.scale, site });
    if (s.place.kind === "lighthouse") {
      // Two beams out over the sea, away from the quay: calm, level, never across a building.
      const y = LIGHTHOUSE_LAMP * s.scale;
      for (const side of [-1, 1]) beams.push({ x: s.cx, y, z: s.cz, dx: side * BEAM.along, dz: BEAM.seaward, length: BEAM.length * s.scale });
    }
  });
  const { flat, solid } = build.finish();
  // The mole of the lighthouse is paint as well; it lies under the tower, so it is painted first: prepend.
  const withMole = moleMesh(city, sites, flat);
  let bounds: SpecialScene["bounds"] = null;
  for (const s of sites) {
    const reach = s.place.kind === "lighthouse" ? BEAM.length * s.scale : 0;
    const b = { minX: s.x0 - reach, minZ: Math.min(s.z0, s.cz - MOLE.length * s.scale), maxX: s.x1 + reach, maxZ: s.z1 + reach, height: s.height + (reach > 0 ? BEAM.rise : 0) };
    bounds = bounds ? { minX: Math.min(bounds.minX, b.minX), minZ: Math.min(bounds.minZ, b.minZ), maxX: Math.max(bounds.maxX, b.maxX), maxZ: Math.max(bounds.maxZ, b.maxZ), height: Math.max(bounds.height, b.height) } : b;
  }
  return { sites, flat: withMole, solid, beams, bounds };
}

/** Adds the mole from the quay to the head the lighthouse stands on, in front of the other paint. */
function moleMesh(city: CityPackage, sites: readonly SpecialSite[], flat: SpecialMesh): SpecialMesh {
  const k = sites.findIndex((s) => s.place.kind === "lighthouse");
  const h = city.abroad?.harbour;
  if (k < 0 || !h) return flat;
  const s = sites[k]!;
  const half = (MOLE.width * s.scale) / 2;
  const z0 = h.z + h.d - 0.5;
  const corners = [s.cx - half, z0, s.cx + half, z0, s.cx + half, s.cz, s.cx - half, s.cz];
  const n = flat.position.length / 3;
  const position = new Float32Array(flat.position.length + 12);
  const color = new Uint8Array(flat.color.length + 12);
  const look = new Uint8Array(flat.look.length + 8);
  position.set(flat.position);
  color.set(flat.color);
  look.set(flat.look);
  for (let c = 0; c < 4; c++) {
    position.set([corners[c * 2]!, 0, corners[c * 2 + 1]!], (n + c) * 3);
    color.set(MOLE_COLOR, (n + c) * 3);
    look.set([0, k], (n + c) * 2);
  }
  const index = new Uint32Array(flat.index.length + 6);
  index.set([n, n + 1, n + 2, n, n + 2, n + 3]);
  index.set(flat.index, 6);
  return { position, color, look, index, plain: flat.plain + 6 };
}

/** The quay of the models (`SPECIAL_COLORS.quay`), as bytes. */
const MOLE_COLOR = [0xb9, 0xbc, 0xbe] as const;

const scenes = new WeakMap<CityPackage, SpecialScene>();

/** `buildSpecialScene`, computed once per package: the renderer, the map and the mini map show the same places. */
export function specialSceneOf(city: CityPackage): SpecialScene {
  let scene = scenes.get(city);
  if (!scene) scenes.set(city, (scene = buildSpecialScene(city)));
  return scene;
}

/**
 * The green of a city for its trees and its park furniture: the meadows that carry a special place are empty (their
 * size is zero, so they keep their place in the list and every other meadow keeps its trees and its bench). The
 * ground of the meadow is painted as ever.
 */
export function treeGreens(city: CityPackage, greens: Greens = greensOf(city)): Greens {
  const taken = new Set<number>();
  for (const s of specialSceneOf(city).sites) {
    if (s.owner < 0) continue;
    const k = largestMeadow(greens, s.owner);
    if (k >= 0) taken.add(k);
  }
  if (taken.size === 0) return greens;
  const rect = new Float32Array(greens.rect);
  for (const k of taken) {
    // The middle of the meadow, without a size: no tree finds room.
    rect[k * 4] = rect[k * 4]! + rect[k * 4 + 2]! / 2;
    rect[k * 4 + 1] = rect[k * 4 + 1]! + rect[k * 4 + 3]! / 2;
    rect[k * 4 + 2] = 0;
    rect[k * 4 + 3] = 0;
  }
  return { ...greens, rect };
}

/**
 * The special place a ray meets first: what stands as a box of its height, else its ground. `t` is the distance
 * along the ray, so the caller can tell whether a building stands in front. Null over everything else.
 */
export function pickSpecial(sites: readonly SpecialSite[], ray: Ray): { site: number; t: number } | null {
  let found = -1;
  let nearest = Infinity;
  sites.forEach((s, k) => {
    let t = rayBox(ray, s.x0, 0, s.z0, s.x1, s.height, s.z1);
    if (!(t >= 0) && ray.dy < -1e-9 && ray.oy > 0) {
      const g = -ray.oy / ray.dy;
      const x = ray.ox + ray.dx * g;
      const z = ray.oz + ray.dz * g;
      if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) t = g;
    }
    if (t >= 0 && t < nearest) {
      nearest = t;
      found = k;
    }
  });
  return found < 0 ? null : { site: found, t: nearest };
}

/**
 * True if the ray meets something of place `site` that stands: a triangle of its solid mesh, from either side.
 */
export function rayMeetsSite(solid: SpecialMesh, site: number, ray: Ray): boolean {
  const { position, look, index } = solid;
  for (let i = 0; i + 2 < index.length; i += 3) {
    const a = index[i]!;
    if (look[a * 2 + 1] !== site) continue;
    const b = index[i + 1]!;
    const c = index[i + 2]!;
    const ax = position[a * 3]!;
    const ay = position[a * 3 + 1]!;
    const az = position[a * 3 + 2]!;
    const e1x = position[b * 3]! - ax;
    const e1y = position[b * 3 + 1]! - ay;
    const e1z = position[b * 3 + 2]! - az;
    const e2x = position[c * 3]! - ax;
    const e2y = position[c * 3 + 1]! - ay;
    const e2z = position[c * 3 + 2]! - az;
    // Möller and Trumbore.
    const px = ray.dy * e2z - ray.dz * e2y;
    const py = ray.dz * e2x - ray.dx * e2z;
    const pz = ray.dx * e2y - ray.dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const tx = ray.ox - ax;
    const ty = ray.oy - ay;
    const tz = ray.oz - az;
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (ray.dx * qx + ray.dy * qy + ray.dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    if ((e2x * qx + e2y * qy + e2z * qz) / det >= 0) return true;
  }
  return false;
}

/**
 * `pickSpecial` for a land with car parks. A place takes the pointer as a box of its height, which is right over its
 * own meadow: nothing else lies there. The market shares its meadow with the car park of its city (`car-parks.ts`);
 * a ray that ends on that car park (`carPark` is the city of the car park under the ray, or -1) has passed through
 * the box of the market on its way, and meets the market only where it meets what stands of it, not the air above
 * its stalls. So the two keep apart under the pointer from any side.
 */
export function pickSpecialBeside(scene: Pick<SpecialScene, "sites" | "solid">, ray: Ray, carPark: number): { site: number; t: number } | null {
  const hit = pickSpecial(scene.sites, ray);
  if (!hit || carPark < 0 || scene.sites[hit.site]!.owner !== carPark) return hit;
  return rayMeetsSite(scene.solid, hit.site, ray) ? hit : null;
}

/** The special place at a point on the ground, as an index into the sites, or -1. For the map from above. */
export function specialAt(sites: readonly SpecialSite[], x: number, z: number): number {
  return sites.findIndex((s) => x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1);
}
