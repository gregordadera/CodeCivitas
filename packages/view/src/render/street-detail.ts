/**
 * Details of street and ground that only show from close by: pure rules, no DOM and no three.js. The ground
 * shaders (`three/ground-shaders.ts`), the marks on the street (`three/street-shaders.ts`) and the layer that draws
 * the things (`three/street-furniture.ts`) take their thresholds, measures and colours from here; keep them in step.
 *
 * Everything here is **decoration**: it means nothing and must not look as if it did.
 *
 * - **Ground** (painted by the shaders of the plates and of the green): paving on the pavements (the ground of a
 *   district) and on the squares, a kerb between pavement and carriageway (the edge of a district that lies at the
 *   street level of its city), zebra crossings over the ring road where a road to another city leaves it, tufts of
 *   grass and small flowers in the lawn.
 * - **Things** (`street-furniture.ts`): lamps, benches, bins, bicycle stands, bushes, flower boxes.
 * - **Graphics levels**: level 1 shows none of it, level 2 the ground alone, from level 3 on the things as well.
 * - **Under a lens** all of it steps back with the dusk and is gone when the city is dark, like the ornament of the
 *   buildings.
 * - Every pattern fades by its size on screen and again by its period, so nothing flickers from afar; from the overview
 *   the ground is, pixel for pixel, what it was without any of this.
 */

import type { CityPackage } from "@codecivitas/core";
import { Flag, NodeKind } from "@codecivitas/core";
import type { DetailLevel } from "./detail.js";

/** Paving, kerbs and zebra crossings show from about this many metres per pixel. */
export const PAVING_AT = 0.12;
/** Tufts of grass and flowers in the lawn show from about this many metres per pixel. */
export const GRASS_AT = 0.05;

/**
 * Measures of the ground patterns in metres; the shaders take them from here.
 *
 * - `slab`: a paving slab, long side and short side, laid in a running bond (every other course shifted by half).
 * - `sett`: the short side of a block of the herringbone on a square; a block is twice as long.
 * - `kerb`: width of the kerbstones, and their length along the street.
 * - `edging`: width of the row of setts round a district inside a district.
 * - `tuft`: the cell one blade of grass lies in; a few of these cells hold a flower.
 */
export const GROUND_PATTERN = {
  slab: [0.9, 0.45],
  sett: 0.32,
  kerb: [0.3, 1.0],
  edging: 0.3,
  tuft: 0.26,
  /** Share of the cells of the lawn that hold a flower (about one flower on three square metres), and its radius. */
  flowerShare: 0.025,
  flowerRadius: 0.06,
} as const;

/**
 * Small flowers in the lawn: light and muted, so a lawn never reads as a marked area. Display-space values 0 .. 1.
 */
export const FLOWER_TONES: readonly (readonly [number, number, number])[] = [
  [0.96, 0.95, 0.9], // daisy white
  [0.93, 0.84, 0.42], // buttercup
  [0.74, 0.66, 0.84], // pale violet
  [0.91, 0.68, 0.72], // clover pink
];

/** Colours of the ground details that are not colours of the theme: day and night. */
export const STREET_COLORS = {
  /** Kerbstones: light granite. */
  kerb: { day: "#dcdde0", night: "#4a505a" },
  /** The stripes of a zebra crossing (the marking of the roads of the landscape). */
  marking: { day: "#f1efe8", night: "#8f96a0" },
  /** What a street lamp throws on the ground at night. */
  pool: { day: "#f6d998", night: "#f6d998" },
} as const;

/** What a graphics level shows of the details of street and ground. */
export function streetDetailAt(level: DetailLevel): { ground: boolean; things: boolean } {
  return { ground: level > 1, things: level >= 3 };
}

// ---------------------------------------------------------------------------------------------------------
// Zebra crossings.

/** Width of the ring road of a city: the pad between its border and its districts (`LAYOUT.cityPad`). */
export const RING_WIDTH = 5;

export const CROSSING = {
  /** Length of a stripe (along the ring road) and the period of the stripes (across it): half paint, half road. */
  length: 2.6,
  period: 1,
  /** The stripes keep this far from the border of the city and from the kerb. */
  inset: 0.5,
  /** Distance from the edge of the road that leaves the city to the middle of the crossing beside it. */
  beside: 2.6,
  /** The middle of a crossing keeps this far from the corners of the city, where the cars turn. */
  corner: 9,
  /** … and two crossings this far from each other. */
  apart: 5,
  /** … and from an avenue tree (`AVENUE` below), by moving along the road. */
  tree: 2.1,
} as const;

/** Trees along the ring road, as `scatterTrees` places them: distance from the border and between two trees. */
const AVENUE = { inset: 1.3, step: 11 } as const;

/** A zebra crossing: a rectangle on the ring road. */
export interface StreetCrossing {
  x: number;
  z: number;
  w: number;
  d: number;
  /** True if the stripes repeat along z (the crossing leads north or south, over a ring road that runs east-west). */
  acrossZ: boolean;
  /** The city whose ring road it lies on. */
  city: number;
}

/** What `streetCrossings` needs of a way (`Way` of `ways.ts`). */
export interface WayEnds {
  width: number;
  from: number;
  to: number;
  path: readonly (readonly [number, number])[];
}

/** Places of the avenue trees along one side of a city of length `length` (`scatterTrees`). */
export function avenueTreesAlong(length: number): number[] {
  const inner = length - 2 * AVENUE.inset;
  if (inner < AVENUE.step) return [];
  const n = Math.max(1, Math.round(inner / AVENUE.step));
  return Array.from({ length: n + 1 }, (_, k) => AVENUE.inset + (inner * k) / n);
}

/**
 * The zebra crossings of a package: over the ring road of a city, on both sides of every road that leaves it for
 * another city (`ways`, as `cityWays` gives them). A crossing leads from the pavement of the city to the roadside, so
 * it lies where somebody would cross. It keeps clear of the corners, of the mouths of other roads, of the avenue trees
 * and of other crossings; where there is no room it is left out.
 */
export function streetCrossings(city: CityPackage, ways: readonly WayEnds[]): StreetCrossing[] {
  if (city.stage !== "full") return [];
  /** Per city and side (0 north, 1 east, 2 south, 3 west): where roads leave, as [middle, half width] along the side. */
  const mouths = new Map<number, [number, number][]>();
  const mouth = (node: number, end: readonly [number, number], before: readonly [number, number], width: number): void => {
    if (node < 0 || node >= city.nodeCount || city.kind[node] !== NodeKind.City || city.flags[node]! & Flag.NotAnalyzed) return;
    const x0 = city.lot[node * 4]!;
    const z0 = city.lot[node * 4 + 1]!;
    const w = city.lot[node * 4 + 2]!;
    const d = city.lot[node * 4 + 3]!;
    const alongX = before[1] !== end[1]; // the road runs north-south, so it meets a side that runs along x
    const eps = 0.75;
    let side = -1;
    if (alongX && Math.abs(end[1] - z0) < eps) side = 0;
    else if (alongX && Math.abs(end[1] - (z0 + d)) < eps) side = 2;
    else if (!alongX && Math.abs(end[0] - (x0 + w)) < eps) side = 1;
    else if (!alongX && Math.abs(end[0] - x0) < eps) side = 3;
    if (side < 0) return;
    const at = alongX ? end[0] - x0 : end[1] - z0;
    if (at < 0 || at > (alongX ? w : d)) return;
    const key = node * 4 + side;
    const list = mouths.get(key);
    if (list) list.push([at, width / 2]);
    else mouths.set(key, [[at, width / 2]]);
  };
  for (const way of ways) {
    const n = way.path.length;
    if (n < 2) continue;
    mouth(way.from, way.path[0]!, way.path[1]!, way.width);
    mouth(way.to, way.path[n - 1]!, way.path[n - 2]!, way.width);
  }

  const out: StreetCrossing[] = [];
  for (const key of [...mouths.keys()].sort((a, b) => a - b)) {
    const node = key >> 2;
    const side = key & 3;
    const x0 = city.lot[node * 4]!;
    const z0 = city.lot[node * 4 + 1]!;
    const w = city.lot[node * 4 + 2]!;
    const d = city.lot[node * 4 + 3]!;
    // Too small for a ring road: no road to cross.
    if (Math.min(w, d) < 4 * RING_WIDTH) continue;
    const alongX = side === 0 || side === 2;
    const length = alongX ? w : d;
    const list = mouths.get(key)!.slice().sort((a, b) => a[0] - b[0]);
    const trees = avenueTreesAlong(length);
    const placed: number[] = [];
    const free = (s: number): boolean =>
      s >= CROSSING.corner &&
      s <= length - CROSSING.corner &&
      list.every(([at, half]) => Math.abs(s - at) >= half + CROSSING.beside - 0.01) &&
      trees.every((t) => Math.abs(s - t) >= CROSSING.tree) &&
      placed.every((p) => Math.abs(s - p) >= CROSSING.apart);
    for (const [at, half] of list) {
      for (const dir of [-1, 1]) {
        // Beside the road, and from there away from it in small steps until the place is free.
        let found = NaN;
        for (let step = 0; step <= 12 && Number.isNaN(found); step++) {
          const s = at + dir * (half + CROSSING.beside + step * 0.5);
          if (free(s)) found = s;
        }
        if (Number.isNaN(found)) continue;
        placed.push(found);
        const across = RING_WIDTH - 2 * CROSSING.inset;
        const lo = found - CROSSING.length / 2;
        if (side === 0) out.push({ x: x0 + lo, z: z0 + CROSSING.inset, w: CROSSING.length, d: across, acrossZ: true, city: node });
        else if (side === 2) out.push({ x: x0 + lo, z: z0 + d - RING_WIDTH + CROSSING.inset, w: CROSSING.length, d: across, acrossZ: true, city: node });
        else if (side === 1) out.push({ x: x0 + w - RING_WIDTH + CROSSING.inset, z: z0 + lo, w: across, d: CROSSING.length, acrossZ: false, city: node });
        else out.push({ x: x0 + CROSSING.inset, z: z0 + lo, w: across, d: CROSSING.length, acrossZ: false, city: node });
      }
    }
  }
  return out;
}
