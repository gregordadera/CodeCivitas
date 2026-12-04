/**
 * What a kind of park looks like: the ground of each style (sand, court, plots, gravel paths, paving, pond),
 * where its furniture stands and where its trees may grow. Pure geometry, no GPU.
 *
 * A park is laid out in its own frame: `u` along its long side, `v` along its short side, both from its middle, with
 * the half sizes `hl` ≥ `hs`. The ground shader (`three/park-shaders.ts`) paints the same shapes in the same order as
 * `parkSurfaceAt` does here; keep both in step. Furniture and trees ask `parkSurfaceAt` where they may stand, so
 * nothing stands on a path, in the pond or on a court.
 *
 * Furniture stands still. It is low, it means nothing beyond the kind of park, and it is fixed by the ID of
 * the district like the trees.
 */

import type { Rgb } from "./town-colors.js";
import { ParkStyle } from "./park-kinds.js";

// --- frame -------------------------------------------------------------------------------------------------------

export interface ParkFrame {
  /** Middle of the park in the world. */
  cx: number;
  cz: number;
  /** Half of the long side, half of the short side. */
  hl: number;
  hs: number;
  /** True if the long side runs along z: then u is world z and v is world x. */
  swap: boolean;
}

export function parkFrame(x: number, z: number, w: number, d: number): ParkFrame {
  const swap = d > w;
  return { cx: x + w / 2, cz: z + d / 2, hl: Math.max(w, d) / 2, hs: Math.min(w, d) / 2, swap };
}

/** A point of the park frame in the world: [x, z]. */
export function toWorld(f: ParkFrame, u: number, v: number): [number, number] {
  return f.swap ? [f.cx + v, f.cz + u] : [f.cx + u, f.cz + v];
}

/**
 * A heading of the park frame in the world. A heading looks along (sin h, cos h) in (u, v); the world looks along
 * (sin, cos) in (x, z). Swapping u and v mirrors, which the symmetric furniture does not show.
 */
export function worldHeading(f: ParkFrame, h: number): number {
  return f.swap ? Math.PI / 2 - h : h;
}

// --- the shapes of each style, shared by the ground and the furniture ------------------------------------------------

/** Half width of a path; width of the hedge along the border. */
export const PATH_HALF = 0.6;
export const HEDGE_WIDTH = 0.5;
/** Half width of a painted line (court, field). */
export const LINE_HALF = 0.09;

/** Half sizes of the sand of a playground. */
export function playSand(hl: number, hs: number): [number, number] {
  return [Math.min(hl - 2.2, 6.5), Math.min(hs - 2.2, 4.5)];
}

/** Half sizes of the court of a schoolyard. */
export function courtOf(hl: number, hs: number): [number, number] {
  return [Math.min(hl - 1.6, 9), Math.min(hs - 1.6, 5.5)];
}

/**
 * Half sizes of the part of a large park that its kind takes (allotments, formal garden); the rest is lawn with
 * trees. A kind on all of a park of 50 by 100 m would be a sea of plots or hedges.
 */
export function coreOf(style: number, hl: number, hs: number): [number, number] {
  const S = ParkStyle;
  if (style === S.AllotmentsA) return [Math.min(hl, 15), Math.min(hs, 7)];
  if (style === S.AllotmentsB) return [Math.min(hl, 15), Math.min(hs, 5)];
  if (style === S.GardenA) return [Math.min(hl, 11), Math.min(hs, 8)];
  if (style === S.GardenB) return [Math.min(hl, 10), Math.min(hs, 8)];
  return [hl, hs];
}

/** True if the core of a park is smaller than the park: it then has a hedge of its own. */
export function coreHedged(style: number, hl: number, hs: number): boolean {
  const [cl, cs] = coreOf(style, hl, hs);
  return cl < hl - 0.3 || cs < hs - 0.3;
}

/** Plots of allotments: count along the long side of the core and their width; the first starts at -cl + 0.5. */
export function plotsOf(style: number, cl: number): [number, number] {
  const length = 2 * cl - 1;
  const n = style === ParkStyle.AllotmentsA ? Math.min(6, Math.max(2, Math.floor(length / 5.5))) : Math.min(8, Math.max(2, Math.floor(length / 4)));
  return [n, length / n];
}

/** Radius of the gravel ring of a formal garden (style A). */
export function gardenRing(hs: number): number {
  return Math.min(hs - 1.8, 4.5);
}

/** Half sizes of one of the four rose beds, whose inner corner lies 1.1 m from the middle on both axes. */
export function roseBeds(hl: number, hs: number): [number, number] {
  return [Math.min((hl - 2.2) / 2, 4), Math.min((hs - 2.2) / 2, 2.5)];
}

/** Half sizes of the field of a kickabout; the goals stand on its short sides. */
export function fieldOf(hl: number, hs: number): [number, number] {
  return [Math.min(hl - 1.3, 14), Math.min(hs - 1.3, 9)];
}

/** Pond of the city park: its radius, and the radius of the path round it. */
export function pondOf(hl: number, hs: number): [number, number] {
  const r = Math.min(4, Math.max(2, Math.min(hs * 0.3, hl * 0.22)));
  return [r, r + 1.6];
}

/** Amplitude of the winding path of the city park. */
export function windAmplitude(hs: number): number {
  return hs * 0.35;
}

/** Middle of the pavilion of the city park. */
export function pavilionAt(hl: number, hs: number): [number, number] {
  const ring = pondOf(hl, hs)[1];
  return [ring + (hl - ring) * 0.5, -hs * 0.45];
}

/** The fountain of a fountain square B stands towards one end. */
export function fountainBAt(hl: number): number {
  return hl >= 4.5 ? -(hl - 2.2) : 0;
}

// --- signed distances, as in the shader ------------------------------------------------------------------------------

/** Length of (a, b); `Math.hypot` is far slower, and this runs for every tree of a large city. */
function len(a: number, b: number): number {
  return Math.sqrt(a * a + b * b);
}

function sdBox(u: number, v: number, bu: number, bv: number): number {
  const du = Math.abs(u) - bu;
  const dv = Math.abs(v) - bv;
  return len(Math.max(du, 0), Math.max(dv, 0)) + Math.min(Math.max(du, dv), 0);
}

function sdRound(u: number, v: number, bu: number, bv: number, r: number): number {
  return sdBox(u, v, bu - r, bv - r) - r;
}

/** Distance to the winding path of the city park (negative on it). */
export function windingPath(hl: number, hs: number, u: number, v: number): number {
  const ring = pondOf(hl, hs)[1];
  const au = Math.abs(u);
  if (au < ring || hl - ring < 1e-3) return 1e3;
  const span = hl - ring;
  const t = (au - ring) / span;
  const a = windAmplitude(hs);
  const f = a * Math.sin(Math.PI * t) * Math.sign(u);
  const slope = ((a * Math.PI) / span) * Math.cos(Math.PI * t);
  return Math.abs(v - f) / Math.sqrt(1 + slope * slope) - 0.5;
}

// --- ground ----------------------------------------------------------------------------------------------------------

/** What lies on the ground at a point of a park. */
export const Surface = {
  Grass: 0,
  Hedge: 1,
  Path: 2,
  Sand: 3,
  Court: 4,
  Soil: 5,
  Gravel: 6,
  Paving: 7,
  Water: 8,
  Bank: 9,
  Bed: 10,
  Rough: 11,
} as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

/** Styles with a hedge along the border. */
export function hasHedge(style: number): boolean {
  return !(style === ParkStyle.FountainA || style === ParkStyle.FountainB || style === ParkStyle.WorksA || style === ParkStyle.WorksB || style === ParkStyle.SingleTree);
}

/**
 * What a park of a style has at (u, v) of its frame; the shader paints the same in the same order (painted lines and
 * the rows of the beds are left out: they are too fine to stand on). Outside the park: Grass.
 */
export function parkSurfaceAt(style: number, hl: number, hs: number, u: number, v: number): Surface {
  const au = Math.abs(u);
  const av = Math.abs(v);
  let s: Surface = Surface.Grass;
  const S = ParkStyle;
  switch (style) {
    case S.PlaygroundA:
    case S.PlaygroundB:
    case S.PlaygroundC: {
      const [su, sv] = playSand(hl, hs);
      if (Math.max(av - PATH_HALF, su - 0.2 - au) < 0) s = Surface.Path;
      if (sdRound(u, v, su, sv, 0.8) < 0) s = Surface.Sand;
      break;
    }
    case S.SchoolyardA:
    case S.SchoolyardB: {
      const [cu, cv] = courtOf(hl, hs);
      if (sdBox(u, v, cu, cv) < 0) s = Surface.Court;
      break;
    }
    case S.AllotmentsA:
    case S.AllotmentsB: {
      const [cl, cs] = coreOf(style, hl, hs);
      const [, pw] = plotsOf(style, cl);
      const x = u + cl - 0.5;
      const a = x - Math.floor(x / pw) * pw;
      const inside = au < cl - 0.5 && av < cs - 0.5;
      const inPlots = inside && (style === S.AllotmentsA ? av > PATH_HALF : v > -cs + 1.7);
      if (coreHedged(style, hl, hs) && Math.abs(sdBox(u, v, cl - 0.25, cs - 0.25)) - 0.25 < 0) s = Surface.Hedge;
      if (inPlots && Math.min(a, pw - a) - 0.15 < 0 && x > 0.3 && x < 2 * cl - 1.3) s = Surface.Hedge;
      else if (style === S.AllotmentsA) {
        if (av - PATH_HALF < 0) s = Surface.Path;
        else if (inside && a > 0.3 && a < pw * 0.6 && av > PATH_HALF + 0.3 && av < cs - 0.8) s = Surface.Soil;
      } else {
        if (Math.abs(v + cs - 1.1) - 0.6 < 0) s = Surface.Path;
        else if (inside && a > 0.3 && a < pw - 0.3 && v > -cs + 3.8 && v < cs - 0.8) s = Surface.Soil;
      }
      break;
    }
    case S.GardenA: {
      const [cl, cs] = coreOf(style, hl, hs);
      if (coreHedged(style, hl, hs) && Math.abs(sdBox(u, v, cl - 0.25, cs - 0.25)) - 0.25 < 0) s = Surface.Hedge;
      const c0 = 0.95;
      const qu = (c0 + cl - 0.85) / 2;
      const qv = (c0 + cs - 0.85) / 2;
      const quad = sdBox(au - qu, av - qv, (cl - 0.85 - c0) / 2, (cs - 0.85 - c0) / 2);
      if (Math.abs(quad) - 0.2 < 0) s = Surface.Hedge;
      if (sdBox(au - qu, av - qv, 0.7, 0.7) < 0) s = Surface.Bed;
      if (Math.min(au, av) - PATH_HALF < 0) s = Surface.Path;
      if (Math.abs(len(u, v) - gardenRing(cs)) - 0.45 < 0) s = Surface.Path;
      if (len(u, v) - 2 < 0) s = Surface.Path;
      break;
    }
    case S.GardenB: {
      const [cl, cs] = coreOf(style, hl, hs);
      if (coreHedged(style, hl, hs) && Math.abs(sdBox(u, v, cl - 0.25, cs - 0.25)) - 0.25 < 0) s = Surface.Hedge;
      // The way in: from both ends of the park to the path round the garden.
      if (Math.max(av - PATH_HALF, cl - 1.6 - au) < 0) s = Surface.Path;
      if (Math.abs(sdBox(u, v, cl - 1.6, cs - 1.6)) - 0.5 < 0) s = Surface.Path;
      if (cs - 2.6 > 0.5 && Math.abs(sdBox(u, v, cl - 2.6, cs - 2.6)) - 0.22 < 0) s = Surface.Hedge;
      const gu = u - Math.round(u / 2.4) * 2.4;
      const gv = v - Math.round(v / 2.4) * 2.4;
      if (Math.max(sdBox(gu, gv, 0.45, 0.45), sdBox(u, v, cl - 3, cs - 3), 2.8 - len(u, v)) < 0) s = Surface.Hedge;
      if (len(u, v) - 2.2 < 0) s = Surface.Path;
      break;
    }
    case S.FountainA:
    case S.FountainB:
      s = Surface.Paving;
      break;
    case S.WorksA:
      s = Surface.Rough;
      if (Math.abs(v - (hs - 1)) - 0.6 < 0) s = Surface.Gravel;
      break;
    case S.WorksB:
      s = Surface.Rough;
      if (av - 0.6 < 0) s = Surface.Gravel;
      break;
    case S.CityPark: {
      const [pond, ring] = pondOf(hl, hs);
      const r = len(u, v);
      if (windingPath(hl, hs, u, v) < 0) s = Surface.Path;
      if (Math.abs(r - ring) - 0.5 < 0) s = Surface.Path;
      const [pu, pv] = pavilionAt(hl, hs);
      if (len(u - pu, v - pv) - 2.2 < 0) s = Surface.Paving;
      if (r - (pond + 0.35) < 0) s = Surface.Bank;
      if (r - pond < 0) s = Surface.Water;
      break;
    }
    case S.RoseGarden: {
      const [bu, bv] = roseBeds(hl, hs);
      if (sdBox(au - 1.1 - bu, av - 1.1 - bv, bu, bv) < 0) s = Surface.Bed;
      if (Math.min(au, av) - PATH_HALF < 0) s = Surface.Path;
      if (len(u, v) - 1.6 < 0) s = Surface.Path;
      break;
    }
    case S.SingleTree:
      s = Surface.Rough;
      break;
    case S.Plain:
      if (av - 0.7 < 0 || (hs > 6 && au - 0.7 < 0)) s = Surface.Path;
      break;
    default:
      break;
  }
  if (hasHedge(style) && Math.min(hl - au, hs - av) < HEDGE_WIDTH) s = Surface.Hedge;
  return s;
}

// --- furniture -------------------------------------------------------------------------------------------------------

/** The pieces of furniture; numbers index the models (`park-models.ts`). */
export const Furniture = {
  Swing: 0,
  Slide: 1,
  ClimbingFrame: 2,
  Seesaw: 3,
  Roundabout: 4,
  ClimbingTower: 5,
  Hoop: 6,
  TableTennis: 7,
  Bench: 8,
  Fountain: 9,
  Hut: 10,
  Goal: 11,
  Pavilion: 12,
  RoseArch: 13,
  Poplar: 14,
  Planter: 15,
} as const;
export type Furniture = (typeof Furniture)[keyof typeof Furniture];
export const FURNITURE_COUNT = 16;

/** Half extents of each piece in its own frame (x across, z along its heading), for tests and to keep trees away. */
export const FURNITURE_HALF: readonly (readonly [number, number])[] = [
  [1.6, 0.85], // swing
  [0.4, 1.7], // slide
  [0.95, 0.95], // climbing frame
  [1.55, 0.3], // seesaw
  [1.25, 1.25], // roundabout
  [0.85, 1.1], // climbing tower (with its ladder)
  [0.6, 0.65], // hoop
  [1.4, 0.8], // table tennis
  [0.8, 0.27], // bench
  [1.6, 1.6], // fountain
  [1.1, 0.95], // hut
  [1.55, 1.05], // goal
  [2.2, 2.2], // pavilion
  [0.85, 0.2], // rose arch
  [0.75, 0.75], // poplar
  [0.6, 0.6], // planter
];

/** Colours of what the furniture is built of (the parts of the models, `park-models.ts`). */
export const FURNITURE_PARTS: Readonly<Record<string, string>> = {
  metal: "#8a929b",
  wood: "#9a7350",
  stone: "#d2cdc3",
  white: "#f2f0ea",
  dark: "#3d4248",
  roof: "#b5553f",
  rose: "#d65a78",
  poplar: "#5f8f52",
  leaf: "#4d7743",
  basin: "#6f7880",
};
/** The parts in the order of the part numbers of the models: part 0 is the colour of the instance. */
export const PART_ORDER = ["metal", "wood", "stone", "white", "dark", "roof", "rose", "poplar", "leaf", "basin"] as const;

/** Bright colours of play equipment, the wood of huts and benches, the tops of tables. */
const TOY_COLORS: readonly Rgb[] = [
  [206, 78, 66],
  [60, 120, 180],
  [236, 186, 58],
  [88, 156, 96],
];
const WOOD_COLORS: readonly Rgb[] = [
  [150, 112, 78],
  [128, 96, 68],
  [168, 132, 92],
];
const HUT_COLORS: readonly Rgb[] = [
  [150, 112, 78],
  [110, 132, 104],
  [160, 96, 80],
  [118, 128, 150],
];
const TABLE_COLOR: Rgb = [52, 104, 150];
const WHITE: Rgb = [240, 238, 232];

/** Text whose hash seeds the furniture of the `nth` green of a district or city (colours, sizes of poplars). */
export function furnitureSeed(ownerId: string, nth: number): string {
  return `${ownerId}#furniture${nth}`;
}

export interface FurnitureSpot {
  model: Furniture;
  /** Place in the park frame, heading in the park frame. */
  u: number;
  v: number;
  heading: number;
  size: number;
  color: Rgb;
  /** Order in which a thinned-out cell draws them: the pieces that make the kind first. */
  rank: number;
}

/**
 * The furniture of a park. `rnd` is the generator of the park (fixed by the ID of its district), used only for
 * colours. Everything stands inside the park and off its paths.
 */
export function parkFurniture(style: number, hl: number, hs: number, rnd: () => number): FurnitureSpot[] {
  const out: FurnitureSpot[] = [];
  const pick = (list: readonly Rgb[]) => list[Math.floor(rnd() * list.length) % list.length]!;
  const add = (model: Furniture, u: number, v: number, heading: number, color: Rgb, rank: number, size = 1) => out.push({ model, u, v, heading, size, color, rank });
  const S = ParkStyle;
  const F = Furniture;
  const H = Math.PI / 2;
  const benchesBeside = (sv: number, rank: number) => {
    const wood = pick(WOOD_COLORS);
    add(F.Bench, 0, sv + 1.1, Math.PI, wood, rank);
    add(F.Bench, 0, -(sv + 1.1), 0, wood, rank + 0.1);
  };
  switch (style) {
    case S.PlaygroundA: {
      const [su, sv] = playSand(hl, hs);
      add(F.Swing, -su * 0.45, 0, 0, pick(TOY_COLORS), 0);
      add(F.Slide, su * 0.5, 0, H, pick(TOY_COLORS), 0.1);
      benchesBeside(sv, 0.5);
      break;
    }
    case S.PlaygroundB: {
      const [su, sv] = playSand(hl, hs);
      add(F.ClimbingFrame, -su + 1.1, 0, 0, pick(TOY_COLORS), 0);
      add(F.Seesaw, su - 1.6, 0, 0, pick(TOY_COLORS), 0.1);
      benchesBeside(sv, 0.5);
      break;
    }
    case S.PlaygroundC: {
      const [su, sv] = playSand(hl, hs);
      add(F.ClimbingTower, -su + 1.4, 0, H, pick(TOY_COLORS), 0);
      add(F.Roundabout, su - 1.5, 0, 0, pick(TOY_COLORS), 0.1);
      benchesBeside(sv, 0.5);
      break;
    }
    case S.SchoolyardA: {
      const [cu] = courtOf(hl, hs);
      add(F.Hoop, -(cu - 0.45), 0, H, WHITE, 0);
      add(F.Hoop, cu - 0.45, 0, -H, WHITE, 0.1);
      break;
    }
    case S.SchoolyardB: {
      const [cu, cv] = courtOf(hl, hs);
      add(F.Hoop, -(cu - 0.45), 0, H, WHITE, 0);
      add(F.TableTennis, cu * 0.45, cv * 0.5, 0, TABLE_COLOR, 0.1);
      add(F.TableTennis, cu * 0.45, -cv * 0.5, 0, TABLE_COLOR, 0.2);
      break;
    }
    case S.AllotmentsA: {
      const [cl, cs] = coreOf(style, hl, hs);
      const [n, pw] = plotsOf(style, cl);
      for (let k = 0; k < n; k++) {
        const u = -cl + 0.5 + k * pw + pw - 1.3;
        // Doors towards the path in the middle.
        add(F.Hut, u, cs - 1.5, Math.PI, pick(HUT_COLORS), 0.1 * k);
        add(F.Hut, u, -(cs - 1.5), 0, pick(HUT_COLORS), 0.1 * k + 0.05);
      }
      break;
    }
    case S.AllotmentsB: {
      const [cl, cs] = coreOf(style, hl, hs);
      const [n, pw] = plotsOf(style, cl);
      for (let k = 0; k < n; k++) add(F.Hut, -cl + 0.5 + k * pw + pw / 2, -cs + 2.7, Math.PI, pick(HUT_COLORS), 0.1 * k);
      break;
    }
    case S.GardenA:
    case S.GardenB:
      add(F.Fountain, 0, 0, 0, WHITE, 0);
      break;
    case S.FountainA: {
      add(F.Fountain, 0, 0, 0, WHITE, 0);
      const wood = pick(WOOD_COLORS);
      add(F.Bench, 3.2, 0, -H, wood, 0.4);
      add(F.Bench, -3.2, 0, H, wood, 0.45);
      if (hs >= 4.2) {
        add(F.Bench, 0, 3.2, Math.PI, wood, 0.5);
        add(F.Bench, 0, -3.2, 0, wood, 0.55);
      }
      // Planters at the corners and along the long sides, about every 5 m.
      const n = Math.max(1, Math.round((2 * hl - 2.6) / 5));
      for (let k = 0; k <= n; k++) {
        const u = -hl + 1.3 + ((2 * hl - 2.6) * k) / n;
        // Not behind the benches on the short axis.
        if (hs >= 4.2 && Math.abs(u) < 1.7) continue;
        add(F.Planter, u, hs - 1.3, 0, WHITE, 0.2 + 0.01 * k);
        add(F.Planter, u, -(hs - 1.3), 0, WHITE, 0.25 + 0.01 * k);
      }
      break;
    }
    case S.FountainB: {
      const fu = fountainBAt(hl);
      add(F.Fountain, fu, 0, 0, WHITE, 0);
      if (hs >= 3.5) {
        const from = fu + 3;
        const to = hl - 1;
        const wood = pick(WOOD_COLORS);
        let k = 0;
        for (let u = from; u <= to + 1e-6; u += 4, k++) {
          add(F.Planter, u, hs - 1, 0, WHITE, 0.2 + 0.01 * k);
          add(F.Planter, u, -(hs - 1), 0, WHITE, 0.25 + 0.01 * k);
          if (u + 2 <= to - 0.2) add(F.Bench, u + 2, hs - 1.1, Math.PI, wood, 0.5 + 0.01 * k);
        }
      }
      break;
    }
    case S.WorksA: {
      const n = Math.max(1, Math.round((2 * hl - 2) / 2.6));
      for (let k = 0; k <= n; k++) add(F.Poplar, -hl + 1 + ((2 * hl - 2) * k) / n, -(hs - 1), 0, WHITE, rnd() * 0.5, 0.9 + rnd() * 0.2);
      break;
    }
    case S.WorksB: {
      const n = Math.max(1, Math.round((2 * hs - 2) / 2.6));
      for (const side of [-1, 1]) for (let k = 0; k <= n; k++) add(F.Poplar, side * (hl - 1), -hs + 1 + ((2 * hs - 2) * k) / n, 0, WHITE, rnd() * 0.5, 0.9 + rnd() * 0.2);
      break;
    }
    case S.CityPark: {
      const [pu, pv] = pavilionAt(hl, hs);
      add(F.Pavilion, pu, pv, 0, WHITE, 0);
      const [, ring] = pondOf(hl, hs);
      const wood = pick(WOOD_COLORS);
      for (const a of [Math.PI * 0.75, -Math.PI * 0.25]) {
        const r = ring + 1.2;
        // Facing the pond: from the bench towards the middle.
        add(F.Bench, Math.cos(a) * r, Math.sin(a) * r, Math.atan2(-Math.cos(a), -Math.sin(a)), wood, 0.3);
      }
      break;
    }
    case S.RoseGarden: {
      // An arch over the long path just beyond the beds, where the park is long enough.
      const arch = Math.min(hl * 0.5, 1.9 + 2 * roseBeds(hl, hs)[0]);
      if (arch > 2 && arch < hl - 1) {
        add(F.RoseArch, arch, 0, H, WHITE, 0);
        add(F.RoseArch, -arch, 0, H, WHITE, 0.1);
      }
      const wood = pick(WOOD_COLORS);
      add(F.Bench, 0, 1.05, Math.PI, wood, 0.3);
      add(F.Bench, 0, -1.05, 0, wood, 0.35);
      break;
    }
    case S.Kickabout: {
      const [fu] = fieldOf(hl, hs);
      add(F.Goal, -fu, 0, H, WHITE, 0);
      add(F.Goal, fu, 0, -H, WHITE, 0.1);
      break;
    }
    case S.SingleTree: {
      const [first] = singleTrees(hl, hs);
      if (first && hl >= 2.6) add(F.Bench, first[0] + 1.8, 0, H, pick(WOOD_COLORS), 0);
      break;
    }
    default:
      break;
  }
  return out;
}

/** Length of a narrow meadow per large tree. */
export const SINGLE_TREE_EVERY = 14;

/**
 * The trees of a meadow with a single tree, each [u, v, size]: one large tree, and on a long narrow strip one more
 * per `SINGLE_TREE_EVERY` metres.
 */
export function singleTrees(hl: number, hs: number): [number, number, number][] {
  const size = Math.min(1.15, Math.max(0.6, hs * 0.45));
  const n = Math.max(1, Math.round((2 * hl) / SINGLE_TREE_EVERY));
  if (n === 1) return [[-hl * 0.25, 0, size]];
  return Array.from({ length: n }, (_, k): [number, number, number] => [-hl + ((k + 0.5) * 2 * hl) / n - 1, 0, size]);
}

/** Room a tree keeps from a piece of furniture, beyond the piece itself. */
const TREE_CLEAR = 0.9;

/** True if a tree may stand at (u, v): on grass, a hedge or rough meadow, and off every piece of furniture. */
export function treeMayStand(style: number, hl: number, hs: number, u: number, v: number, furniture: readonly FurnitureSpot[], clear = 1.4): boolean {
  if (Math.abs(u) > hl - 0.5 || Math.abs(v) > hs - 0.5) return false;
  // The ground under the crown: the middle and four points around it.
  for (let k = 0; k < 5; k++) {
    const pu = u + (k === 1 ? clear : k === 2 ? -clear : 0);
    const pv = v + (k === 3 ? clear : k === 4 ? -clear : 0);
    // Beyond the border is a street, not the park: only the ground inside counts.
    if (Math.abs(pu) >= hl || Math.abs(pv) >= hs) continue;
    const s = parkSurfaceAt(style, hl, hs, pu, pv);
    if (s !== Surface.Grass && s !== Surface.Hedge && s !== Surface.Rough) return false;
  }
  for (const f of furniture) {
    if (f.model === Furniture.Planter) continue;
    const [hx, hz] = FURNITURE_HALF[f.model]!;
    if (len(u - f.u, v - f.v) < len(hx, hz) * f.size + TREE_CLEAR) return false;
  }
  return true;
}

/** A tree of a park: place in the frame and size factor. */
export interface ParkTree {
  u: number;
  v: number;
  size: number;
}

/** Distance of the trees of a park from its border, and between two of them along it. */
const BORDER_INSET = 1.3;
const BORDER_STEP = 8.5;
/** One more loose tree on the lawn of a park per this many square metres. */
const AREA_PER_TREE = 220;

/** Styles with loose trees on the lawn beyond their kind. */
function looseTrees(style: number): boolean {
  return borderRow(style) || style === ParkStyle.AllotmentsA || style === ParkStyle.AllotmentsB;
}

/** Half sizes of the middle of a park that loose trees keep free: the part its kind takes. */
function keptFree(style: number, hl: number, hs: number): [number, number] {
  const S = ParkStyle;
  switch (style) {
    case S.PlaygroundA:
    case S.PlaygroundB:
    case S.PlaygroundC: {
      const [su, sv] = playSand(hl, hs);
      return [su, sv + 1.4];
    }
    case S.SchoolyardA:
    case S.SchoolyardB:
      return courtOf(hl, hs);
    case S.RoseGarden: {
      const [bu, bv] = roseBeds(hl, hs);
      return [1.1 + 2 * bu, 1.1 + 2 * bv];
    }
    case S.Kickabout:
      return fieldOf(hl, hs);
    case S.CityPark:
      return [-1, -1];
    default:
      return coreOf(style, hl, hs);
  }
}

/** Styles with a row of trees along the border. */
function borderRow(style: number): boolean {
  const S = ParkStyle;
  return (
    style === S.PlaygroundA ||
    style === S.PlaygroundB ||
    style === S.PlaygroundC ||
    style === S.SchoolyardA ||
    style === S.SchoolyardB ||
    style === S.GardenA ||
    style === S.GardenB ||
    style === S.CityPark ||
    style === S.RoseGarden ||
    style === S.Kickabout
  );
}

/**
 * The trees of a park of a style, in its frame. `rnd` is the generator of the park; sizes are the factor of the tree
 * model (`scatter.ts`), or 0 for "choose as usual".
 */
export function parkTrees(style: number, hl: number, hs: number, rnd: () => number, furniture: readonly FurnitureSpot[]): ParkTree[] {
  const out: ParkTree[] = [];
  const S = ParkStyle;
  const may = (u: number, v: number, clear?: number) => treeMayStand(style, hl, hs, u, v, furniture, clear);
  // A field or a court reaches close to the border: its row of trees stands beside it, not on it.
  const field = style === S.Kickabout || style === S.SchoolyardA || style === S.SchoolyardB ? keptFree(style, hl, hs) : null;
  const offField = (u: number, v: number) => !field || Math.abs(u) > field[0] + 0.6 || Math.abs(v) > field[1] + 0.6;
  if (borderRow(style)) borderTrees(hl, hs, rnd, out, (u, v) => offField(u, v) && may(u, v, 0.6), style === S.CityPark ? 1.3 : 1);
  if (looseTrees(style)) {
    // Loose trees on the lawn of a large park, off its kind (sand, court, plots, beds, field) and off its paths.
    const [fu, fv] = keptFree(style, hl, hs);
    const inner = Math.floor(((2 * hl - 8) * (2 * hs - 8)) / AREA_PER_TREE);
    for (let k = 0; k < inner; k++) {
      const u = (rnd() - 0.5) * (2 * hl - 8);
      const v = (rnd() - 0.5) * (2 * hs - 8);
      if (Math.abs(u) < fu + 1.5 && Math.abs(v) < fv + 1.5) continue;
      if (may(u, v)) out.push({ u, v, size: 0 });
    }
  }
  switch (style) {
    case S.AllotmentsA: {
      // A small fruit tree in each plot, between the beds and the hut, where the plot is deep enough.
      const [cl, cs] = coreOf(style, hl, hs);
      const [n, pw] = plotsOf(style, cl);
      if (cs - 2.3 > 2.2) for (let k = 0; k < n; k++) for (const side of [-1, 1]) out.push({ u: -cl + 0.5 + k * pw + pw * 0.75 - 1.3, v: side * (PATH_HALF + 1.2), size: 0.5 });
      break;
    }
    case S.FountainA:
    case S.FountainB:
      // Trees in planters.
      for (const f of furniture) if (f.model === Furniture.Planter) out.push({ u: f.u, v: f.v, size: 0.52 });
      break;
    case S.CityPark: {
      // Groups of trees: a few centres, a handful of trees round each, where the ground is free.
      const groups = 3 + Math.floor((hl * hs) / 250);
      // Trees of a group keep 1.6 m apart: a grid of 1.6 m cells holds those already placed.
      const placed = new Map<number, ParkTree[]>();
      const key = (cu: number, cv: number) => cu * 100003 + cv;
      const near = (u: number, v: number) => {
        const cu = Math.floor(u / 1.6);
        const cv = Math.floor(v / 1.6);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const t of placed.get(key(cu + a, cv + b)) ?? []) if (len(t.u - u, t.v - v) < 1.6) return true;
        return false;
      };
      for (let g = 0; g < groups; g++) {
        const gu = (rnd() - 0.5) * (2 * hl - 4);
        const gv = (rnd() - 0.5) * (2 * hs - 4);
        const n = 3 + Math.floor(rnd() * 4);
        for (let k = 0; k < n; k++) {
          const a = rnd() * Math.PI * 2;
          const r = 0.8 + rnd() * 2.6;
          const u = gu + Math.cos(a) * r;
          const v = gv + Math.sin(a) * r;
          if (near(u, v) || !may(u, v)) continue;
          const t = { u, v, size: 0 };
          out.push(t);
          const k2 = key(Math.floor(u / 1.6), Math.floor(v / 1.6));
          const list = placed.get(k2);
          if (list) list.push(t);
          else placed.set(k2, [t]);
        }
      }
      break;
    }
    case S.SingleTree:
      for (const [u, v, size] of singleTrees(hl, hs)) out.push({ u, v, size });
      break;
    default:
      break;
  }
  return out;
}

/** A row of trees along the border, starting in the corners; `keep` says which of them may stand. */
function borderTrees(hl: number, hs: number, rnd: () => number, out: ParkTree[], keep: (u: number, v: number) => boolean, spread = 1): void {
  const iw = 2 * hl - 2 * BORDER_INSET;
  const id = 2 * hs - 2 * BORDER_INSET;
  if (iw < 0 || id < 0) return;
  const alongU = Math.max(1, Math.round(iw / (BORDER_STEP * spread)));
  const alongV = Math.max(1, Math.round(id / (BORDER_STEP * spread)));
  const push = (u: number, v: number) => {
    if (keep(u, v)) out.push({ u, v, size: 0 });
  };
  for (let k = 0; k <= alongU; k++) {
    const u = -hl + BORDER_INSET + (iw * k) / alongU + (rnd() - 0.5) * 0.8;
    push(u, -hs + BORDER_INSET);
    if (id > 2) push(u, hs - BORDER_INSET);
  }
  for (let k = 1; k < alongV; k++) {
    const v = -hs + BORDER_INSET + (id * k) / alongV + (rnd() - 0.5) * 0.8;
    push(-hl + BORDER_INSET, v);
    if (iw > 2) push(hl - BORDER_INSET, v);
  }
}
