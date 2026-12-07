/**
 * The landscape between the cities as the view draws it: forest around every city, water around every
 * region, mountains on three sides of the land, the coast and the sea in the south. Pure logic on the city package
 * (`areas`, written by the layout), no DOM and no three.js; `three/landscape.ts` draws it.
 *
 * Three things come out of the areas:
 *
 * - **Surfaces** (`SurfaceList`): flat rectangles painted in their order over the plates of land and regions and
 *   under the plates of the cities. Every kind of ground, every way and everything flat abroad is one of them, so
 *   all of it is one draw call. The lowest graphics level shows nothing but these.
 * - **Trees** (`scatterForest`): low trees on a lattice that is fixed in the world and shifted a little per knot.
 *   The same forest stands in the same place every time, and a forest twice as wide has twice the rows.
 * - **Mountains** (`mountainMesh`): a chain of peaks and saddles along the three strips, open where a pass leads
 *   through.
 *
 * Banks without seams: a belt is four strips, and belts of neighbours touch. A line along the edge of every strip
 * would cut every river in pieces. So each strip is painted twice: first grown outwards in the colour of the bank,
 * then as it is in the colour of the water. What remains of the first is a bank exactly around the union of all
 * water, however the strips lie. The forest gets its scrub the same way.
 */

import {
  DEFAULT_SCENERY,
  Flag,
  hasAbroad,
  Landscape,
  landscapeAreas,
  NodeKind,
  type CityPackage,
  type LandscapeArea,
  type Scenery,
} from "@codecivitas/core";
import type { MeshBuild } from "./land-mesh.js";
import { boxOf, type Box, type Interval } from "./land-rects.js";
import { Collector, seeded, TreeVariant, type Scatter } from "./scatter.js";
import { SCENERY_LOOKS } from "./scenery.js";
import type { Rgb } from "./town-colors.js";

/** What a flat piece of the landscape is. The shader of the surfaces knows these numbers. */
export const Ground = {
  Scrub: 0,
  Forest: 1,
  Bank: 2,
  Water: 3,
  Rock: 4,
  Beach: 5,
  Sea: 6,
  Road: 7,
  Deck: 8,
  FerryLine: 9,
  Planks: 10,
  Quay: 11,
  Lot: 12,
  Country: 13,
  Plot: 14,
  Pass: 15,
  Meadow: 16,
} as const;
export type Ground = (typeof Ground)[keyof typeof Ground];

/** Bits of a surface (`meta`, third number). For ways they are `WayFlag`. */
export const SurfaceFlag = {
  /** Way: its dependency runs against the flow. */
  Against: 1,
  /** Way: inside a cycle. */
  Cycle: 2,
  /** Pass or way to a crossing that is closed. */
  Closed: 4,
  /** Lot of a package used in more than one version. */
  Drift: 8,
  /** Plot of a city in fog whose file is missing. */
  Missing: 16,
  /** Plot of a city in fog whose file was not checked. */
  NotChecked: 32,
  /** Way: narrow (a lane each way has no room), so no centre line. */
  Narrow: 64,
  /** Way in a band: its low side (smaller z along x, smaller x along z) lies inside the wide street, so no side line or kerb. */
  OpenLow: 128,
  /** Way in a band: its high side lies inside the wide street. */
  OpenHigh: 256,
} as const;

export interface SurfaceOptions {
  /** The world axis its length runs along: 0 = x (default), 1 = z. */
  axis?: 0 | 1;
  /** Its length is counted against that axis. */
  flip?: boolean;
  flags?: number;
  /** One number the kind may use (a pass: where its barrier stands, in metres from its start). */
  param?: number;
  /**
   * Four numbers the kind may use: the lot a belt surrounds (x, z, width, depth); the colour of a package lot; for a
   * part of a way, how far along the way it starts (so its markings run on without a jump).
   */
  extra?: readonly [number, number, number, number];
  /** Nodes whose state the surface follows: hidden if one of them is, dimmed if all of them are. -1 for none. */
  a?: number;
  b?: number;
}

export interface LandSurfaces {
  count: number;
  /** Four floats per surface: min x, min z, width, depth. */
  rect: Float32Array;
  /** Four floats per surface: kind, orientation (axis + 2 if flipped), flags, param. */
  meta: Float32Array;
  extra: Float32Array;
  ownerA: Int32Array;
  ownerB: Int32Array;
}

/** Collects surfaces in the order they are painted. */
export class SurfaceList {
  private readonly rect: number[] = [];
  private readonly meta: number[] = [];
  private readonly extra: number[] = [];
  private readonly ownerA: number[] = [];
  private readonly ownerB: number[] = [];

  get count(): number {
    return this.ownerA.length;
  }

  add(kind: Ground, box: Box, o: SurfaceOptions = {}): void {
    const w = box.x1 - box.x0;
    const d = box.z1 - box.z0;
    if (!(w > 0) || !(d > 0)) return;
    this.rect.push(box.x0, box.z0, w, d);
    this.meta.push(kind, (o.axis ?? 0) + (o.flip ? 2 : 0), o.flags ?? 0, o.param ?? 0);
    const e = o.extra ?? [0, 0, 0, 0];
    this.extra.push(e[0], e[1], e[2], e[3]);
    this.ownerA.push(o.a ?? -1);
    this.ownerB.push(o.b ?? -1);
  }

  finish(): LandSurfaces {
    return { count: this.count, rect: new Float32Array(this.rect), meta: new Float32Array(this.meta), extra: new Float32Array(this.extra), ownerA: new Int32Array(this.ownerA), ownerB: new Int32Array(this.ownerB) };
  }
}

/** How far the scrub reaches beyond a forest and the bank beyond the water, in metres. */
export const SCRUB_WIDTH = 1.6;
export const BANK_WIDTH = 1.3;

/**
 * A strip of a belt grown outwards: away from the lot it surrounds, and along the outer border of the belt. The
 * layout writes the strips north and south over the full width of the belt and those west and east in between.
 */
export function grownStrip(area: Pick<LandscapeArea, "x" | "z" | "w" | "d">, lot: Box, by: number): Box {
  const b = boxOf(area.x, area.z, area.w, area.d);
  if (b.z1 <= lot.z0) return { x0: b.x0 - by, z0: b.z0 - by, x1: b.x1 + by, z1: b.z1 };
  if (b.z0 >= lot.z1) return { x0: b.x0 - by, z0: b.z0, x1: b.x1 + by, z1: b.z1 + by };
  if (b.x1 <= lot.x0) return { x0: b.x0 - by, z0: b.z0, x1: b.x1, z1: b.z1 };
  return { x0: b.x0, z0: b.z0, x1: b.x1 + by, z1: b.z1 };
}

function lotBox(city: CityPackage, i: number): Box {
  return boxOf(city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!);
}

/**
 * The parts of `outer` that `inner` does not cover, as up to four boxes: the band above and below `inner` over the
 * whole width, and the pieces left and right of it in between. The rim of a belt painted this way is the same image
 * as the grown strip under the belt, at a fraction of the pixels (the belt no longer paints over its rim).
 */
export function frameParts(outer: Box, inner: Box): Box[] {
  const z0 = Math.max(outer.z0, Math.min(outer.z1, inner.z0));
  const z1 = Math.min(outer.z1, Math.max(outer.z0, inner.z1));
  const x0 = Math.max(outer.x0, Math.min(outer.x1, inner.x0));
  const x1 = Math.min(outer.x1, Math.max(outer.x0, inner.x1));
  const parts: Box[] = [
    { x0: outer.x0, z0: outer.z0, x1: outer.x1, z1: z0 },
    { x0: outer.x0, z0: z1, x1: outer.x1, z1: outer.z1 },
    { x0: outer.x0, z0, x1: x0, z1 },
    { x0: x1, z0, x1: outer.x1, z1 },
  ];
  return parts.filter((p) => p.x1 - p.x0 > 1e-6 && p.z1 - p.z0 > 1e-6);
}

/** How far the sea and the land beyond the land reach, as the plates of the land do. */
export function horizonReach(city: CityPackage): number {
  return 12 * Math.max(100, city.lot[2] ?? 0, city.lot[3] ?? 0);
}

/**
 * Adds the ground of the landscape: the sea, forests with their scrub, water with its banks, the ground of the
 * mountains, the beach. In this order, so what lies on a border wins over what lies inside.
 */
export function groundSurfaces(city: CityPackage, list: SurfaceList): void {
  const areas = landscapeAreas(city);
  if (areas.length === 0) return;
  const land = lotBox(city, 0);
  const reach = horizonReach(city);
  const coast = areas.find((a) => a.kind === Landscape.Coast);
  if (coast) {
    // The sea beyond the coast, to the horizon; the beach runs on to both sides of the land.
    const c = boxOf(coast.x, coast.z, coast.w, coast.d);
    list.add(Ground.Sea, { x0: land.x0 - reach, z0: c.z1, x1: land.x1 + reach, z1: c.z1 + reach }, { axis: 1 });
    list.add(Ground.Beach, { x0: land.x0 - reach, z0: c.z0, x1: c.x0, z1: c.z1 }, { axis: 1 });
    list.add(Ground.Beach, { x0: c.x1, z0: c.z0, x1: land.x1 + reach, z1: c.z1 }, { axis: 1 });
  }
  const belts = (kind: Landscape, edge: Ground, fill: Ground, by: number): void => {
    // The rim only where it shows: the frame between the grown strip and the strip, not the whole grown strip under it.
    for (const a of areas) if (a.kind === kind) for (const part of frameParts(grownStrip(a, lotBox(city, a.node), by), boxOf(a.x, a.z, a.w, a.d))) list.add(edge, part, { a: a.node });
    for (const a of areas) {
      if (a.kind !== kind) continue;
      const lot = lotBox(city, a.node);
      list.add(fill, boxOf(a.x, a.z, a.w, a.d), { a: a.node, extra: [lot.x0, lot.z0, lot.x1 - lot.x0, lot.z1 - lot.z0] });
    }
  };
  belts(Landscape.Forest, Ground.Scrub, Ground.Forest, SCRUB_WIDTH);
  belts(Landscape.Water, Ground.Bank, Ground.Water, BANK_WIDTH);
  for (const a of areas) if (a.kind === Landscape.Mountains) list.add(Ground.Rock, boxOf(a.x, a.z, a.w, a.d));
  if (coast) list.add(Ground.Beach, boxOf(coast.x, coast.z, coast.w, coast.d), { axis: 1 });
}

// ---------------------------------------------------------------------------------------------------------
// Forest

/** Distance between two knots of the lattice the trees stand on, in metres: a tree per about 27 m². */
export const FOREST_PITCH = 5.2;
/** With more forest than this many square metres the lattice widens, so the number of trees stays bounded. */
const FOREST_AREA_FULL = 2_400_000;
const FOREST_PITCH_MAX = 9;

/** Whole-number hash of a knot of the lattice: the seed of its tree. */
function knotSeed(gx: number, gz: number): number {
  let h = (Math.imul(gx, 374761393) + Math.imul(gz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The pitch of the lattice for a package: `FOREST_PITCH`, wider for a very large forest. */
export function forestPitch(city: CityPackage): number {
  let area = 0;
  for (const a of landscapeAreas(city)) if (a.kind === Landscape.Forest) area += a.w * a.d;
  return Math.min(FOREST_PITCH_MAX, FOREST_PITCH * Math.max(1, Math.sqrt(area / FOREST_AREA_FULL)));
}

/**
 * The trees of the forests. `blocked(x, z)` says where none may stand (on a way, in water, under the mountains).
 * Every tree follows the state of the city its forest surrounds. Trees are low (under four metres in every
 * scenery), so a forest reads as a forest and never hides the buildings behind it.
 *
 * The scenery decides what the trees are (`BeltTrees`): their colours, how many take the slimmer shape and how far
 * each stands from its knot (the rows of a grove). The knots are the same in every scenery, and each tree takes the
 * same draws from the seed of its knot in the same order: with the same jitter the same trees stand in the same
 * places, with a smaller one a few more or fewer fit along the edges of a belt and beside a way.
 */
export function scatterForest(city: CityPackage, blocked: (x: number, z: number) => boolean, cellSize = 240, scenery: Scenery = DEFAULT_SCENERY): Scatter {
  const out = new Collector();
  if (city.stage !== "full") return out.finish(city, cellSize);
  const pitch = forestPitch(city);
  const trees = SCENERY_LOOKS[scenery].trees;
  const seen = new Set<number>();
  for (const a of landscapeAreas(city)) {
    if (a.kind !== Landscape.Forest) continue;
    // A forest around a project that was not analysed stands like any other: the project is there.
    for (let gx = Math.floor(a.x / pitch); gx * pitch < a.x + a.w; gx++) {
      for (let gz = Math.floor(a.z / pitch); gz * pitch < a.z + a.d; gz++) {
        const rnd = seeded(knotSeed(gx, gz));
        const x = (gx + 0.5 + (rnd() - 0.5) * trees.jitter) * pitch;
        const z = (gz + 0.5 + (rnd() - 0.5) * trees.jitter) * pitch;
        if (x < a.x + 0.6 || x > a.x + a.w - 0.6 || z < a.z + 0.6 || z > a.z + a.d - 0.6) continue;
        const key = (gx + 32768) * 65536 + (gz + 32768);
        if (seen.has(key)) continue;
        seen.add(key);
        if (blocked(x, z)) continue;
        const variant = rnd() < trees.slimShare ? TreeVariant.Pointed : TreeVariant.Round;
        const crowns = variant === TreeVariant.Pointed ? (trees.slimCrowns ?? trees.crowns) : trees.crowns;
        const color = crowns[Math.floor(rnd() * crowns.length)]!;
        out.add(x, z, rnd() * Math.PI * 2, 0.52 + rnd() * 0.26, color, variant, a.node, rnd());
      }
    }
  }
  return out.finish(city, cellSize);
}

// ---------------------------------------------------------------------------------------------------------
// Mountains

/** Shape of the chain, as shares of the width of its strip. */
export const MOUNTAINS = {
  /** Distance between two stations along the chain. */
  step: 0.5,
  /** Height of the lowest saddle and of the highest peak. */
  low: 0.26,
  high: 0.86,
  /** A massif (a run of high peaks) is about this many stations long. */
  massif: 5,
  /** Over this length the chain falls to the ground towards a pass and towards its ends. */
  fall: 0.4,
} as const;

interface Strip {
  /** The chain runs along x (north) or along z (west, east). */
  alongX: boolean;
  /** Start and end along its axis, and the middle across. */
  from: number;
  to: number;
  mid: number;
  width: number;
  /** Where it falls to the ground at its ends. */
  taperFrom: boolean;
  taperTo: boolean;
  /** Passes as intervals along its axis. */
  gaps: Interval[];
  seed: number;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function chain(strip: Strip, mesh: MeshBuild, scenery: Scenery): void {
  const M = MOUNTAINS;
  const { flanks: rock, topFrom, topTo } = SCENERY_LOOKS[scenery];
  const { width: m } = strip;
  const step = m * M.step;
  const fall = m * M.fall;
  const n = Math.max(2, Math.round((strip.to - strip.from) / step));
  // Stations on a fixed lattice, moved a little, plus the edges of the passes; none inside a pass.
  const stations: { t: number; k: number; edge: boolean }[] = [];
  for (let k = 0; k <= n; k++) {
    const rnd = seeded(strip.seed + k * 7919);
    const jitter = k === 0 || k === n ? 0 : (rnd() - 0.5) * 0.5 * step;
    stations.push({ t: strip.from + ((strip.to - strip.from) * k) / n + jitter, k, edge: false });
  }
  // A station next to a pass would lean into it: its shoulders stand up to a fifth of a step to either side.
  const clear = step * 0.2 + 0.5;
  for (const [a, b] of strip.gaps) {
    for (let i = stations.length - 1; i >= 0; i--) if (stations[i]!.t > a - clear && stations[i]!.t < b + clear) stations.splice(i, 1);
    if (a > strip.from && a < strip.to) stations.push({ t: a, k: -1, edge: true });
    if (b > strip.from && b < strip.to) stations.push({ t: b, k: -1, edge: true });
  }
  stations.sort((u, v) => u.t - v.t);

  // Massifs: smooth noise along the chain, so high peaks stand together and low stretches lie between them.
  const knot = (i: number): number => seeded(strip.seed + i * 104729)();
  const massif = (k: number): number => {
    const u = k / M.massif;
    const i = Math.floor(u);
    const f = u - i;
    const e = f * f * (3 - 2 * f);
    return knot(i) + (knot(i + 1) - knot(i)) * e;
  };
  const envelope = (t: number): number => {
    let e = 1;
    for (const [a, b] of strip.gaps) e = Math.min(e, Math.max(0, t <= a ? (a - t) / fall : t >= b ? (t - b) / fall : 0));
    if (strip.taperFrom) e = Math.min(e, (t - strip.from) / fall);
    if (strip.taperTo) e = Math.min(e, (strip.to - t) / fall);
    e = Math.max(0, Math.min(1, e));
    return Math.pow(e, 0.6);
  };
  const inGap = (t: number): boolean => strip.gaps.some(([a, b]) => t > a && t < b);
  const point = (t: number, across: number, y: number): [number, number, number] => (strip.alongX ? [t, y, strip.mid + across] : [strip.mid + across, y, t]);

  let previous: number[] | null = null;
  let previousT = 0;
  stations.forEach((s, i) => {
    const rnd = seeded(strip.seed + (s.edge ? Math.round(s.t) * 31 : s.k * 7919) + 17);
    const e = s.edge ? 0 : envelope(s.t);
    // Two thirds from the massif it stands in, one third its own: a chain, not a saw.
    const share = Math.max(0, Math.min(1, 0.68 * massif(Math.max(0, s.k)) + 0.32 * rnd() + 0.08 * (s.k % 2 === 0 ? 1 : -1)));
    const h = m * (M.low + (M.high - M.low) * share) * e;
    const ridgeColor = mix(rock[1], rock[2], Math.max(0, Math.min(1, (h / m - topFrom) / (topTo - topFrom))));
    const shoulder = (side: number): [number, number, number] => point(s.t + (rnd() - 0.5) * step * 0.4, side * m * (0.2 + rnd() * 0.1), h * (0.36 + rnd() * 0.28));
    const row = [
      mesh.vertex(point(s.t, -m / 2 + rnd() * m * 0.05, 0), rock[0]),
      mesh.vertex(shoulder(-1), rock[1]),
      mesh.vertex(point(s.t, (rnd() - 0.5) * m * 0.22, h), ridgeColor),
      mesh.vertex(shoulder(1), rock[1]),
      mesh.vertex(point(s.t, m / 2 - rnd() * m * 0.05, 0), rock[0]),
    ];
    if (previous && !inGap((previousT + s.t) / 2)) {
      for (let c = 0; c < 4; c++) {
        const a0 = previous[c]!;
        const a1 = previous[c + 1]!;
        const b0 = row[c]!;
        const b1 = row[c + 1]!;
        // The diagonal changes from field to field, so the facets do not line up.
        if ((i + c) % 2 === 0) {
          mesh.triangle(a0, a1, b1);
          mesh.triangle(a0, b1, b0);
        } else {
          mesh.triangle(a0, a1, b0);
          mesh.triangle(a1, b1, b0);
        }
      }
    }
    previous = row;
    previousT = s.t;
  });
}

/** The gaps the passes of the border crossings leave in the mountains, as boxes. Empty without abroad. */
export function passBoxes(city: CityPackage): Box[] {
  if (!hasAbroad(city)) return [];
  return city.abroad.gates.map((g) => boxOf(g.pass.x, g.pass.z, g.pass.w, g.pass.d));
}

/**
 * Adds the mountains to the mesh: one chain per strip. The chain in the north runs over the full width and falls
 * to the ground at both corners of the land; those in the west and east come out of it and fall to the beach. The
 * scenery colours the flanks; the chain itself is the same in every scenery.
 */
export function mountainMesh(city: CityPackage, mesh: MeshBuild, scenery: Scenery = DEFAULT_SCENERY): void {
  const strips = landscapeAreas(city).filter((a) => a.kind === Landscape.Mountains);
  if (strips.length === 0) return;
  const land = lotBox(city, 0);
  const passes = passBoxes(city);
  const north = strips.find((a) => a.z <= land.z0 && a.w >= a.d);
  for (const a of strips) {
    const b = boxOf(a.x, a.z, a.w, a.d);
    const alongX = a === north;
    const width = alongX ? a.d : a.w;
    const gaps: Interval[] = [];
    for (const p of passes) {
      // A pass lies across its strip; only passes that cut through this one count.
      if (p.x0 >= b.x1 || p.x1 <= b.x0 || p.z0 >= b.z1 || p.z1 <= b.z0) continue;
      gaps.push(alongX ? [p.x0 - 1, p.x1 + 1] : [p.z0 - 1, p.z1 + 1]);
    }
    chain(
      {
        alongX,
        // West and east start on the middle line of the northern chain, so they come out of it.
        from: alongX ? b.x0 : north ? b.z0 - north.d / 2 : b.z0,
        to: alongX ? b.x1 : b.z1 + width * 0.2,
        mid: alongX ? (b.z0 + b.z1) / 2 : (b.x0 + b.x1) / 2,
        width,
        taperFrom: alongX || !north,
        taperTo: true,
        gaps,
        seed: alongX ? 101 : b.x0 <= land.x0 ? 202 : 303,
      },
      mesh,
      scenery,
    );
  }
}

/** True for a city whose project could not be analysed: fog lies over its lot. */
export function notAnalysedCities(city: CityPackage): number[] {
  const out: number[] = [];
  for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && city.flags[i]! & Flag.NotAnalyzed) out.push(i);
  return out;
}
