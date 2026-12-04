/**
 * Open ground with a meaning: where it is and what it stands for. Pure data, no GPU.
 *
 * - **Park:** free building land. The layout keeps a reserve in every district and in every city, so that a new
 *   type or namespace finds a place without anything moving. That reserve is shown as green: a park in a district,
 *   a meadow between the districts of a city. When something is built there, the green gives way. A district of many
 *   tall buildings keeps a square in its middle (`CityPackage.plazas`); it is always one of the district's parks, with
 *   the land around it up to the buildings. Every park has a kind (`park-kinds.ts`, `Greens.style`) that says a
 *   little about its district; the square of tall buildings is a fountain square.
 * - **Brownfield:** the lot of a type that was removed, kept free until something new takes it. Gravel.
 * - **Plaza:** the square around a landmark (Lynch's "node"), so the most central types can be found from above.
 * - **Car park:** one end of a meadow of a city that other projects depend on, with one parked car for each of them
 *   (`car-parks.ts`). The meadow gets shorter by it; what is left of that end beside the car park stays a meadow.
 *   A city whose only such land is the meadow of its market gets the car park on the end the market leaves free: that
 *   meadow stays whole (it is the market's, `special-meadows.ts`) and the car park lies on top of it.
 *
 * The layout says where the buildings are, not where the reserve is; it is simply what is left. This module finds
 * the largest free rectangles in every district and city on a coarse raster. Like everything in the picture it
 * follows from the package alone, so the same city always gets the same parks.
 */

import { Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import {
  CAR_PARK_HOSTS,
  carParkCounts,
  chooseCarPark,
  keepBeside,
  type CarParkMeadow,
  type CarParkSite,
} from "./car-parks.js";
import { assignParkStyles } from "./park-kinds.js";
import { placeCap, specialMeadowPlaces, specialMeadows, standOnMeadow } from "./special-meadows.js";

export const DecorKind = { Park: 0, Meadow: 1, Plaza: 2, Brownfield: 3, CarPark: 4 } as const;
export type DecorKind = (typeof DecorKind)[keyof typeof DecorKind];

export interface Greens {
  count: number;
  /** 4 floats per rectangle: min x, min z, width, depth. Later rectangles lie on top of earlier ones. */
  rect: Float32Array;
  /** `DecorKind` per rectangle. */
  kind: Uint8Array;
  /** Node whose state a rectangle follows: the district or city it lies in, the landmark of a plaza. */
  owner: Uint32Array;
  /**
   * `ParkStyle` per rectangle (`park-kinds.ts`): the kind of a park of a district, `CityPark` also for a meadow that
   * is the city park; 0 for the other meadows, plazas and brownfields.
   */
  style: Uint8Array;
  /** The car parks (`car-parks.ts`), each with the index of its rectangle. Absent in a green made by hand. */
  carParks?: readonly (CarParkSite & { rect: number })[];
}

export interface GreensOptions {
  /** Parks per district and meadows per city, at most. Defaults 3 and 4. */
  perDistrict?: number;
  perCity?: number;
  /** False leaves the car parks out (the green as it was before them). */
  carParks?: boolean;
  /** The other draft of the car parks: the aisles open to the end of the meadow (`cutCarPark`). */
  carParksEndwise?: boolean;
}

/** Free strip kept around buildings (a pavement) and along the border of a district. */
const DISTRICT_MARGIN = 1;
/** Shortest side of a park. Narrower gaps are streets and yards. */
const DISTRICT_MIN_SIDE = 4;
/** Cities are searched on a coarser raster; the ring road along their border stays free. */
const CITY_CELL = 2;
const CITY_MARGIN = 2;
const CITY_RING = 4;
const CITY_MIN_SIDE = 8;
/** Margin of the plaza around a landmark. */
export const PLAZA_MARGIN = 2.2;
/** A raster never has more cells per side than this; larger areas use larger cells. Keeps the search fast at L. */
const MAX_CELLS = 112;

interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/**
 * Largest rectangle of free cells (`blocked[z * nx + x] === 0`) whose sides are both at least `minSide` cells, or
 * null. Classic histogram sweep: every maximal rectangle shows up as a bar that is popped from the stack.
 */
export function largestFreeRectangle(blocked: Uint8Array, nx: number, nz: number, minSide: number): Rect | null {
  const heights = new Int32Array(nx + 1);
  const stack = new Int32Array(nx + 1);
  let best: Rect | null = null;
  let bestArea = 0;
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) heights[x] = blocked[z * nx + x] ? 0 : heights[x]! + 1;
    heights[nx] = 0;
    let top = -1;
    for (let x = 0; x <= nx; x++) {
      while (top >= 0 && heights[stack[top]!]! >= heights[x]!) {
        const h = heights[stack[top--]!]!;
        const left = top >= 0 ? stack[top]! + 1 : 0;
        const w = x - left;
        if (h >= minSide && w >= minSide && h * w > bestArea) {
          bestArea = h * w;
          best = { x: left, z: z - h + 1, w, d: h };
        }
      }
      stack[++top] = x;
    }
  }
  return best;
}

/**
 * A free rectangle grown from the cells [x0, x1) × [z0, z1) (all free, else null): one row or column at a time on each
 * side in turn, as long as the whole new row or column is free. Never smaller than the start.
 */
export function growFree(blocked: Uint8Array, nx: number, nz: number, x0: number, z0: number, x1: number, z1: number): Rect | null {
  let ax = x0;
  let az = z0;
  let bx = x1;
  let bz = z1;
  if (bx <= ax || bz <= az) return null;
  const freeRun = (fx: number, fz: number, ex: number, ez: number): boolean => {
    if (fx < 0 || fz < 0 || ex > nx || ez > nz) return false;
    for (let z = fz; z < ez; z++) for (let x = fx; x < ex; x++) if (blocked[z * nx + x]) return false;
    return true;
  };
  if (!freeRun(ax, az, bx, bz)) return null;
  for (let grew = true; grew; ) {
    grew = false;
    if (freeRun(ax - 1, az, ax, bz)) (ax--, (grew = true));
    if (freeRun(bx, az, bx + 1, bz)) (bx++, (grew = true));
    if (freeRun(ax, az - 1, bx, az)) (az--, (grew = true));
    if (freeRun(ax, bz, bx, bz + 1)) (bz++, (grew = true));
  }
  return { x: ax, z: az, w: bx - ax, d: bz - az };
}

/** The parks, meadows, brownfields and plazas of a city package. */
export function buildGreens(city: CityPackage, options: GreensOptions = {}): Greens {
  const { kind, lot, subtreeEnd, flags, nodeCount } = city;
  const rects: number[] = [];
  const kinds: number[] = [];
  const owners: number[] = [];
  /** 1 for a park that is the square of a district of tall buildings. */
  const fromSquare: number[] = [];
  const brown = city.stage === "full" ? (city.brownfields ?? new Float32Array(0)) : new Float32Array(0);
  const squares = city.stage === "full" ? (city.plazas ?? new Float32Array(0)) : new Float32Array(0);

  if (city.stage === "full") {
    for (let g = 1; g < nodeCount; g++) {
      const k = kind[g];
      if (k !== NodeKind.District && k !== NodeKind.City) continue;
      if (flags[g]! & Flag.NotAnalyzed) continue;
      const isCity = k === NodeKind.City;
      const x0 = lot[g * 4]!;
      const z0 = lot[g * 4 + 1]!;
      const w = lot[g * 4 + 2]!;
      const d = lot[g * 4 + 3]!;
      const minSide = isCity ? CITY_MIN_SIDE : DISTRICT_MIN_SIDE;
      if (w < minSide || d < minSide) continue;
      const cell = Math.max(isCity ? CITY_CELL : 1, Math.ceil(Math.max(w, d) / MAX_CELLS));
      const nx = Math.floor(w / cell);
      const nz = Math.floor(d / cell);
      const need = Math.ceil(minSide / cell);
      if (nx < need || nz < need) continue;
      const blocked = new Uint8Array(nx * nz);
      const block = (bx: number, bz: number, bw: number, bd: number, margin: number) => {
        const ax = Math.max(0, Math.floor((bx - margin - x0) / cell + 1e-6));
        const az = Math.max(0, Math.floor((bz - margin - z0) / cell + 1e-6));
        const ex = Math.min(nx, Math.ceil((bx + bw + margin - x0) / cell - 1e-6));
        const ez = Math.min(nz, Math.ceil((bz + bd + margin - z0) / cell - 1e-6));
        for (let z = az; z < ez; z++) blocked.fill(1, z * nx + ax, z * nx + Math.max(ax, ex));
      };
      // The rim: a pavement around a district, the ring road inside a city.
      const rim = isCity ? CITY_RING : DISTRICT_MARGIN;
      block(x0, z0, w, rim - 1e-3, 0);
      block(x0, z0 + d - rim + 1e-3, w, rim, 0);
      block(x0, z0, rim - 1e-3, d, 0);
      block(x0 + w - rim + 1e-3, z0, rim, d, 0);
      const margin = isCity ? CITY_MARGIN : DISTRICT_MARGIN;
      let occupied = false;
      for (let c = g + 1; c < subtreeEnd[g]!; c = subtreeEnd[c]!) {
        occupied = true;
        block(lot[c * 4]!, lot[c * 4 + 1]!, lot[c * 4 + 2]!, lot[c * 4 + 3]!, margin);
      }
      // An empty district or city is building land as a whole and already reads as such.
      if (!occupied) continue;
      for (let b = 0; b + 3 < brown.length; b += 4) {
        if (brown[b]! + brown[b + 2]! < x0 || brown[b]! > x0 + w || brown[b + 1]! + brown[b + 3]! < z0 || brown[b + 1]! > z0 + d) continue;
        block(brown[b]!, brown[b + 1]!, brown[b + 2]!, brown[b + 3]!, DISTRICT_MARGIN);
      }
      let most = isCity ? (options.perCity ?? 4) : (options.perDistrict ?? 3);
      // The plaza of a district of tall buildings (`CityPackage.plazas`) comes first: the free land around it up to the
      // buildings, grown from the square as far as the raster is free in each direction, whatever its size among the rest.
      for (let p = 0; !isCity && p + 3 < squares.length && most > 0; p += 4) {
        const sx = squares[p]!;
        const sz = squares[p + 1]!;
        if (sx < x0 || sz < z0 || sx + squares[p + 2]! > x0 + w || sz + squares[p + 3]! > z0 + d) continue;
        const ax = Math.max(0, Math.ceil((sx - x0) / cell - 1e-6));
        const az = Math.max(0, Math.ceil((sz - z0) / cell - 1e-6));
        const ex = Math.min(nx, Math.floor((sx + squares[p + 2]! - x0) / cell + 1e-6));
        const ez = Math.min(nz, Math.floor((sz + squares[p + 3]! - z0) / cell + 1e-6));
        const r = growFree(blocked, nx, nz, ax, az, ex, ez);
        if (!r) continue;
        for (let z = r.z; z < r.z + r.d; z++) blocked.fill(1, z * nx + r.x, z * nx + r.x + r.w);
        rects.push(x0 + r.x * cell, z0 + r.z * cell, r.w * cell, r.d * cell);
        kinds.push(DecorKind.Park);
        owners.push(g);
        fromSquare.push(1);
        most--;
      }
      for (let n = 0; n < most; n++) {
        const r = largestFreeRectangle(blocked, nx, nz, need);
        if (!r) break;
        for (let z = r.z; z < r.z + r.d; z++) blocked.fill(1, z * nx + r.x, z * nx + r.x + r.w);
        rects.push(x0 + r.x * cell, z0 + r.z * cell, r.w * cell, r.d * cell);
        kinds.push(isCity ? DecorKind.Meadow : DecorKind.Park);
        owners.push(g);
        fromSquare.push(0);
      }
    }
  }

  // Car parks: one end of the largest free meadow of a city that other projects depend on. The meadow of a special
  // place is that place, so it is not cut. Only where a city has no free meadow that holds a car park, and the
  // meadow of its market leaves an end free, the car park lies on that end: the meadow stays whole under it, so the
  // market keeps its place and its size. The rectangles come after all parks and meadows, so those keep their order
  // (the trees of a green are seeded by it).
  const carParks: (CarParkSite & { rect: number })[] = [];
  const wanted = options.carParks === false ? new Map<number, number>() : carParkCounts(city);
  if (wanted.size > 0) {
    const n = kinds.length;
    const meadows = Uint8Array.from(kinds, (k) => (k === DecorKind.Meadow ? 1 : 0));
    const places = specialMeadowPlaces(city, { count: n, rect: rects, owner: owners, meadow: meadows });
    const cap = places.size > 0 ? placeCap(city) : 0;
    const meadowAt = (r: number): CarParkMeadow => ({ x: rects[r * 4]!, z: rects[r * 4 + 1]!, w: rects[r * 4 + 2]!, d: rects[r * 4 + 3]! });
    const endwise = options.carParksEndwise === true;
    for (const node of [...wanted.keys()].sort((a, b) => a - b)) {
      const cityLot = [lot[node * 4]!, lot[node * 4 + 1]!, lot[node * 4 + 2]!, lot[node * 4 + 3]!] as const;
      let best = -1;
      let area = 0;
      let host = -1;
      for (let r = 0; r < n; r++) {
        if (!meadows[r] || owners[r] !== node) continue;
        const place = places.get(r);
        if (place) {
          if (CAR_PARK_HOSTS.includes(place.kind)) host = r;
          continue;
        }
        const a = rects[r * 4 + 2]! * rects[r * 4 + 3]!;
        if (a > area) {
          area = a;
          best = r;
        }
      }
      // Beside the market: only the end of its meadow that it leaves free, and a strip of green between the two.
      let shared: { meadow: CarParkMeadow; keep: number } | null = null;
      if (host >= 0) {
        const meadow = meadowAt(host);
        const kind = places.get(host)!.kind;
        const stand = kind === "lighthouse" ? null : standOnMeadow(kind, meadow.x, meadow.z, meadow.w, meadow.d, cap);
        shared = { meadow, keep: stand ? keepBeside(meadow, stand) : 0 };
      }
      const cut = chooseCarPark(node, wanted.get(node)!, cityLot, best < 0 ? null : meadowAt(best), shared, endwise);
      if (!cut) continue;
      if (!cut.beside) rects.splice(best * 4, 4, cut.meadow.x, cut.meadow.z, cut.meadow.w, cut.meadow.d);
      carParks.push({ ...cut.site, rect: kinds.length, ...(cut.beside ? { host } : {}) });
      rects.push(cut.site.x0, cut.site.z0, cut.site.x1 - cut.site.x0, cut.site.z1 - cut.site.z0);
      kinds.push(DecorKind.CarPark);
      owners.push(node);
      fromSquare.push(0);
      if (cut.verge && !cut.beside) {
        rects.push(cut.verge.x, cut.verge.z, cut.verge.w, cut.verge.d);
        kinds.push(DecorKind.Meadow);
        owners.push(node);
        fromSquare.push(0);
      }
    }
  }

  for (let b = 0; b + 3 < brown.length; b += 4) {
    rects.push(brown[b]!, brown[b + 1]!, brown[b + 2]!, brown[b + 3]!);
    kinds.push(DecorKind.Brownfield);
    owners.push(Math.max(0, groupAt(city, brown[b]! + brown[b + 2]! / 2, brown[b + 1]! + brown[b + 3]! / 2)));
  }

  // Plazas last: they lie on top of everything, and never reach beyond the district of their landmark.
  for (let i = 1; i < nodeCount; i++) {
    if (kind[i] !== NodeKind.Building || !(flags[i]! & Flag.Landmark)) continue;
    const p = Math.max(0, city.parent[i]!);
    const px = lot[p * 4]!;
    const pz = lot[p * 4 + 1]!;
    const ax = Math.max(px, lot[i * 4]! - PLAZA_MARGIN);
    const az = Math.max(pz, lot[i * 4 + 1]! - PLAZA_MARGIN);
    const ex = Math.min(px + lot[p * 4 + 2]!, lot[i * 4]! + lot[i * 4 + 2]! + PLAZA_MARGIN);
    const ez = Math.min(pz + lot[p * 4 + 3]!, lot[i * 4 + 1]! + lot[i * 4 + 3]! + PLAZA_MARGIN);
    if (ex <= ax || ez <= az) continue;
    rects.push(ax, az, ex - ax, ez - az);
    kinds.push(DecorKind.Plaza);
    owners.push(i);
  }

  const rect = new Float32Array(rects);
  const kindOf = new Uint8Array(kinds);
  const owner = new Uint32Array(owners);
  const count = kinds.length;
  const meadow = kindOf.map((k) => (k === DecorKind.Meadow ? 1 : 0));
  const style = assignParkStyles(city, {
    count,
    rect,
    owner,
    park: kindOf.map((k) => (k === DecorKind.Park ? 1 : 0)),
    meadow,
    square: Uint8Array.from({ length: count }, (_, r) => fromSquare[r] ?? 0),
    // A meadow that carries a special place is that place and no park (special-meadows.ts).
    reserved: specialMeadows(city, { count, rect, owner, meadow }),
  });
  return { count, rect, kind: kindOf, owner, style, carParks };
}

/** Innermost district, city or region whose lot contains the ground point; -1 outside the land. */
function groupAt(city: CityPackage, x: number, z: number): number {
  const { lot, kind, subtreeEnd } = city;
  const inside = (i: number) => x >= lot[i * 4]! && z >= lot[i * 4 + 1]! && x <= lot[i * 4]! + lot[i * 4 + 2]! && z <= lot[i * 4 + 1]! + lot[i * 4 + 3]!;
  if (city.nodeCount === 0 || !inside(0)) return -1;
  let node = 0;
  for (;;) {
    let next = -1;
    for (let c = node + 1; c < subtreeEnd[node]!; c = subtreeEnd[c]!) {
      if (kind[c] !== NodeKind.Building && inside(c)) {
        next = c;
        break;
      }
    }
    if (next < 0) return node;
    node = next;
  }
}

const cache = new WeakMap<CityPackage, Greens>();

/** `buildGreens`, computed once per package: the renderer and the mini map show the same parks. */
export function greensOf(city: CityPackage): Greens {
  let greens = cache.get(city);
  if (!greens) cache.set(city, (greens = buildGreens(city)));
  return greens;
}
