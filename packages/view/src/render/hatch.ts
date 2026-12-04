/**
 * Hatching: diagonal stripes over the colour of a building (`NodeState.Hatched`) or of a floor of the opened
 * building (`CutSlab.hatched`). It says "this state carries a doubt", so that colour is never the only sign.
 * Any lens may set it. This module is the pattern without GPU and without DOM; `three/hatch-shaders.ts`
 * writes the same pattern as GLSL from the numbers below, and the mini map draws its own small version of it.
 *
 * The pattern:
 * - **Anchored in the world.** A stripe is a place in metres, not on the screen: nothing swims while the camera
 *   moves or a building opens. Buildings, far-view blocks and floors share one function, so angle and spacing are
 *   the same everywhere.
 * - **One direction.** Stripes run from the upper left to the lower right, as in the legend (`.swatch.hatch`): on
 *   every wall seen from outside, and on roofs seen on the map from above (north up).
 * - **Never finer than a few pixels.** From close by two stripes are `HATCH.period` apart. Further away every
 *   second stripe thins out and the others widen until the spacing has doubled, and so on (`hatchLevel`). The
 *   share of a face that is stripe stays the same at every step, so nothing flickers and nothing changes its
 *   brightness. Where a face is too small for a stripe and a gap, the pattern becomes that share as an even tint.
 */

import { NodeState } from "./types.js";

export const HATCH = {
  /**
   * Distance between two stripes in metres from close by, measured along a wall or up a wall. A floor of one
   * storey (about 3 m) shows two of them.
   */
  period: 1.4,
  /** Share of the pattern that is stripe. */
  duty: 0.36,
  /**
   * Once two stripes would be closer than this many pixels, every second one starts to thin out. The stripes that
   * stay are never closer than this, the ones that go never closer than half of it.
   */
  minPixels: 7,
  /** Part of a step of the spacing during which the pattern rests before every second stripe starts to thin out. */
  hold: 0.3,
  /**
   * The pattern becomes an even tint where the spacing (across the stripes) reaches this share of the size of the
   * face: it starts at the first value and is complete at the second.
   */
  fade: [0.6, 1.2],
  /** A face counts as a roof, with stripes laid out as on the map, from this much of the normal pointing up or down. */
  roof: 0.5,
  /** Stripes are darker than a light colour (factor) and lighter than a dark one (mixed towards white). */
  dark: 0.46,
  light: 0.42,
  /** Brightness (0..1) of the colour from which the stripes are darker. */
  luma: 0.3,
} as const;

/**
 * Place across the stripes in metres: the pattern is a function of this one number. `(x, y, z)` is a point of the
 * world, `(nx, ny, nz)` the normal of the face it lies on. Along a stripe the value stays the same.
 */
export function hatchCoordinate(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  // Roofs, also sloped ones: as seen from above, where x runs to the right and z down.
  if (Math.abs(ny) > HATCH.roof) return x - z;
  // Walls: u runs to the right as seen from outside.
  const u = Math.abs(nx) > Math.abs(nz) ? -Math.sign(nx) * z : Math.sign(nz) * x;
  return u + y;
}

/**
 * How coarse the pattern is where the coordinate changes by `perPixel` per pixel: 0 = spacing `HATCH.period`,
 * 1 = twice that, and so on, in between while every second stripe thins out.
 */
export function hatchLevel(perPixel: number): number {
  return Math.max(0, Math.log2((Math.max(perPixel, 1e-6) * HATCH.minPixels) / HATCH.period));
}

/** Share of a pixel of width `a` at distance `d` from the middle of a stripe of width `w` that the stripe covers. */
function overlap(d: number, w: number, a: number): number {
  return Math.min(1, Math.max(0, (Math.min(d + 0.5 * a, 0.5 * w) - Math.max(d - 0.5 * a, -0.5 * w)) / a));
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/**
 * Share of a pixel that is stripe, 0..1. `at` is `hatchCoordinate`, `perPixel` its change per pixel, `extent` the
 * size of the face in metres (for a building the mean side of its footprint).
 */
export function hatchCoverage(at: number, perPixel: number, extent: number): number {
  const step = Math.max(perPixel, 1e-6);
  const level = hatchLevel(step);
  const k = Math.floor(level);
  // 0: every stripe as wide as the others. 1: every second one is gone, the others are twice as wide.
  const b = smoothstep(HATCH.hold, 1, level - k);
  const coarse = HATCH.period * 2 ** (k + 1);
  const t = at / coarse;
  const a = step / coarse;
  const stay = overlap(Math.abs(fract(t + 0.5) - 0.5), 0.5 * HATCH.duty * (1 + b), a);
  const go = overlap(Math.abs(fract(t) - 0.5), 0.5 * HATCH.duty * (1 - b), a);
  // Too small for a stripe and a gap: the same share, evenly.
  const spacing = HATCH.period * 2 ** level * Math.SQRT1_2;
  const even = smoothstep(HATCH.fade[0], HATCH.fade[1], spacing / Math.max(extent, 1e-3));
  return stay + go + (HATCH.duty - stay - go) * even;
}

/**
 * Dots (`NodeState.Dotted`): the crossings of two sets of stripes, one of the hatching and one at right angles to
 * it, each `DOTS.duty` wide. Same anchoring, same coarsening with the distance and the same even tint on small faces
 * as the hatching, so the two patterns behave alike and differ only in form: stripes, or a lattice of dots.
 */
export const DOTS = {
  /** Width of each of the two stripe sets: a dot is this share of the period on both sides. */
  duty: 0.42,
} as const;

/** The coordinate at right angles to `hatchCoordinate` (the second set of stripes of the dots). */
export function dotCoordinate(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  if (Math.abs(ny) > HATCH.roof) return x + z;
  const u = Math.abs(nx) > Math.abs(nz) ? -Math.sign(nx) * z : Math.sign(nz) * x;
  return u - y;
}

/** Coverage of one set of stripes of width `duty`: `hatchCoverage` with another width. */
function stripeCoverage(at: number, perPixel: number, extent: number, duty: number): number {
  const step = Math.max(perPixel, 1e-6);
  const level = hatchLevel(step);
  const k = Math.floor(level);
  const b = smoothstep(HATCH.hold, 1, level - k);
  const coarse = HATCH.period * 2 ** (k + 1);
  const t = at / coarse;
  const a = step / coarse;
  const stay = overlap(Math.abs(fract(t + 0.5) - 0.5), 0.5 * duty * (1 + b), a);
  const go = overlap(Math.abs(fract(t) - 0.5), 0.5 * duty * (1 - b), a);
  const spacing = HATCH.period * 2 ** level * Math.SQRT1_2;
  const even = smoothstep(HATCH.fade[0], HATCH.fade[1], spacing / Math.max(extent, 1e-3));
  return stay + go + (duty - stay - go) * even;
}

/** Share of a pixel that is dot, 0..1: the product of the two stripe sets. */
export function dotCoverage(at: number, perPixel: number, at2: number, perPixel2: number, extent: number): number {
  return stripeCoverage(at, perPixel, extent, DOTS.duty) * stripeCoverage(at2, perPixel2, extent, DOTS.duty);
}

/**
 * The state of a far-view block, from the states of its buildings (`BuildingLayer.setStates`). One object is
 * reused: `reset`, `add` per building, then `summary`.
 *
 * - hidden or dimmed: only if all its buildings are (a hidden building does not count for "all dimmed");
 * - highlighted: if any is;
 * - hatched: if every building of the block that stands out (highlighted or hatched, and not hidden) is hatched.
 *   A block that holds a highlighted building without hatching is not hatched: the plain colour is the stronger
 *   statement, and a block must not look as if everything in it were in doubt.
 * - dotted: by the same rule for the dots, if no building of the block is hatched (the stripes are the stronger
 *   doubt and win).
 */
export class BlockStates {
  private all = 0xff;
  private any = 0;
  private hatched = false;
  private dotted = false;
  private plain = false;

  reset(): void {
    this.all = 0xff;
    this.any = 0;
    this.hatched = false;
    this.dotted = false;
    this.plain = false;
  }

  add(state: number): void {
    this.all &= state & NodeState.Hidden ? state | NodeState.Dimmed : state;
    this.any |= state;
    if (state & NodeState.Hidden) return;
    if (state & NodeState.Hatched) this.hatched = true;
    else if (state & NodeState.Dotted) this.dotted = true;
    else if (state & NodeState.Highlighted) this.plain = true;
  }

  /** All bits any building of the block carries. */
  get union(): number {
    return this.any;
  }

  summary(): number {
    const doubt = this.plain ? 0 : this.hatched ? NodeState.Hatched : this.dotted ? NodeState.Dotted : 0;
    return (this.all & (NodeState.Hidden | NodeState.Dimmed)) | (this.any & NodeState.Highlighted) | doubt;
  }
}

/**
 * How much a building stands out for the colour of its far-view block: 2 highlighted without a pattern, 1
 * highlighted with hatching or dots, 0 otherwise, -1 hidden. See `blockWeight`.
 */
export function standOut(state: number): number {
  if (state & NodeState.Hidden) return -1;
  if (!(state & NodeState.Highlighted)) return 0;
  return state & (NodeState.Hatched | NodeState.Dotted) ? 1 : 2;
}

/** Weight of the buildings that stand out most in the mean colour of a far-view block (`blockWeight`). */
export const STAND_OUT_WEIGHT = 3;

/**
 * Weight of a building in the mean colour of its far-view block (besides its footprint): those of the highest rank
 * `rank` of the block (`standOut`) count `STAND_OUT_WEIGHT` times, the others once, hidden ones not. So a block far
 * away glows more the more of it glows: one complex type among six simple ones tints it, a block of complex types
 * shines in their colour, and a plain colour weighs more than a doubt, as in `BlockStates`.
 */
export function blockWeight(state: number, rank: number): number {
  const own = standOut(state);
  if (own < 0) return 0;
  return rank > 0 && own === rank ? STAND_OUT_WEIGHT : 1;
}

/**
 * Tiles with a highlighted building show individual buildings (a target of the relations lens must be seen as
 * itself), but only while few tiles have one: a lens that lights buildings all over the city (Complexity: every type
 * elevated or above) would otherwise draw the whole city near and lose the frame rate. Beyond this many tiles the
 * far blocks carry the glow (`standOut`); a selected or opened building still forces its tile.
 */
export function litTilesNear(litTiles: number, tileCount: number): boolean {
  return litTiles <= Math.max(16, Math.ceil(tileCount * 0.25));
}

/** One stripe of the mini map: a line from (x0, y0) to (x1, y1) in panel pixels. */
export type HatchSegment = [x0: number, y0: number, x1: number, y1: number];

/**
 * The hatching of a rectangle on the mini map: diagonal lines from the upper left to the lower right, cut to the
 * rectangle and spread evenly over it, about `spacing` pixels apart (across the lines) and never fewer than two.
 * The lines belong to the rectangle, not to the panel: a small area gets its two or three lines whatever the scale.
 */
export function hatchSegments(x: number, y: number, width: number, height: number, spacing = 4): HatchSegment[] {
  if (!(width > 0) || !(height > 0) || !(spacing > 0)) return [];
  // A line is x - y = c; over the rectangle c covers a range of width + height.
  const range = width + height;
  const count = Math.max(2, Math.round(range / (spacing * Math.SQRT2)));
  const first = x - (y + height);
  const out: HatchSegment[] = [];
  for (let i = 0; i < count; i++) {
    const c = first + ((i + 0.5) * range) / count;
    // In at the top edge or the left edge, out at the bottom edge or the right edge.
    const start: [number, number] = c + y >= x ? [c + y, y] : [x, x - c];
    const end: [number, number] = c + y + height <= x + width ? [c + y + height, y + height] : [x + width, x + width - c];
    out.push([start[0], start[1], end[0], end[1]]);
  }
  return out;
}
