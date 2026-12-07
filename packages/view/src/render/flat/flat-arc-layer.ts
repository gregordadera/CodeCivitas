/**
 * The arcs of the 2D map as a picture of their own: a scene of the agent may bring two thousand arcs, and
 * stroking them costs 50 to 80 ms without a graphics card, whatever way the strokes are put (one path for many is
 * slower still; only a line of one pixel is quick). So the map strokes its arcs in every frame only while that is
 * quick. Beyond, they are painted into a picture with a margin around the screen. The moving map shifts and scales
 * that picture, as it does with the picture of ground and buildings (`FlatSnapshot`), and paints the next one behind
 * it, a few milliseconds in every frame, for the pose the camera is on its way to; when it is finished the two change
 * places. The last picture is painted at the pose the camera comes to rest at, so what stands is sharp and has its
 * true widths.
 *
 * While the scale changes (the wheel, a flight) a picture is out of date as soon as it is finished, so it has to be
 * quick: a small margin, and among very many arcs a draft, every arc one stroke one pixel wide. That is the stroke
 * the canvas draws four times as fast as any other, and what most arcs of a tangle are anyway; colours, dashes and
 * courses stay. The widths come back with the picture painted at rest.
 *
 * Pure numbers, no DOM; `flat-renderer/arcs.ts` keeps the two canvases and strokes into them.
 */

import { snapshotSpans, snapshotTransform, type FlatPose, type FlatSnapshot } from "./flat-camera.js";
import { sliceChunk } from "./flat-slice.js";

/** Arcs that take longer than this to stroke (milliseconds, with the pixels set) are shown as a picture. */
export const ARC_LAYER_FROM_MS = 8;
/** Back to stroking them in every frame below this cost, so the map does not flip between the two at the threshold. */
export const ARC_LAYER_UNTIL_MS = 4;
/** Margin of the picture around the screen, as a share of its width and height on every side. */
export const ARC_LAYER_MARGIN = 0.25;
/** The same while the scale changes: the picture is soon replaced, and a zoom needs little room at the sides. */
export const ARC_LAYER_ZOOM_MARGIN = 0.08;
/** At most this many pixels in one picture (there are two); a large screen gets a smaller margin, then fewer pixels. */
export const ARC_LAYER_PIXELS_MAX = 16_000_000;
/** A picture is aimed at where the camera will be this many times its painting time ahead: the middle of its showing. */
export const ARC_LAYER_LEAD = 1.5;
/** How long painting a picture takes before one was painted, milliseconds from its first stroke to its last. */
export const ARC_LAYER_PAINT_MS = 100;
/** What a curve costs before one was measured, milliseconds: the lenses' arcs start stroked, a tangle as a picture. */
export const ARC_CURVE_MS = 0.05;
/** Time for painting the next picture in a frame of a moving map, milliseconds, and the least when the ground is slow. */
export const ARC_SLICE_MS = 5;
export const ARC_SLICE_MIN_MS = 2;
/** The same at rest: nothing moves, but the window stays quick to answer. */
export const ARC_SLICE_REST_MS = 10;
/** What ground, buildings and arcs together may take of a frame of a moving map, milliseconds, and of one at rest. */
const FRAME_MS = 7.5;
const FRAME_REST_MS = 14;
/** Fewest and most curves stroked before the next look at the clock. */
export const ARC_CHUNK_MIN = 4;
export const ARC_CHUNK_MAX = 4096;

/** Whether the arcs are shown as a picture, from what stroking them costs and whether they are now. */
export function arcLayerWanted(on: boolean, ms: number): boolean {
  if (!Number.isFinite(ms)) return on;
  return on ? ms >= ARC_LAYER_UNTIL_MS : ms > ARC_LAYER_FROM_MS;
}

export interface ArcLayerSize {
  /** Margin on every side, CSS pixels: a whole number of pixels of the picture, so it lies pixel on pixel. */
  marginX: number;
  marginY: number;
  /** Pixels of the picture per CSS pixel: that of the screen, less on a very large one. */
  ratio: number;
  /** Size of the canvas, pixels. */
  pixelWidth: number;
  pixelHeight: number;
}

/** Size of a picture of the arcs for a screen: with its margin (a share), within `ARC_LAYER_PIXELS_MAX`. */
export function arcLayerSize(width: number, height: number, ratio: number, margin = ARC_LAYER_MARGIN, pixelsMax = ARC_LAYER_PIXELS_MAX): ArcLayerSize {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  let r = ratio > 0 && Number.isFinite(ratio) ? ratio : 1;
  const pixels = (m: number) => w * (1 + 2 * m) * h * (1 + 2 * m) * r * r;
  let share = margin >= 0 && Number.isFinite(margin) ? margin : ARC_LAYER_MARGIN;
  while (share > 0 && pixels(share) > pixelsMax) share = Math.max(0, Math.round((share - 0.05) * 100) / 100);
  // A screen that alone has more pixels than that gets a coarser picture; it is shown only while the map moves.
  if (pixels(share) > pixelsMax) r = Math.sqrt(pixelsMax / (w * h));
  const pixelsX = Math.round(w * share * r);
  const pixelsY = Math.round(h * share * r);
  return { marginX: pixelsX / r, marginY: pixelsY / r, ratio: r, pixelWidth: Math.max(1, Math.round(w * r)) + 2 * pixelsX, pixelHeight: Math.max(1, Math.round(h * r)) + 2 * pixelsY };
}

export interface ArcLayerState {
  /** Where the picture lies on the screen (`snapshotTransform`). */
  a: number;
  e: number;
  f: number;
  /** It has the scale of the camera: shifting it shows what stroking would. */
  sharp: boolean;
  /** It covers the whole screen. */
  covers: boolean;
  /**
   * It needs no successor for where it lies: sharp, and the screen lies within the inner half of its margin, so the
   * map can move on for a while before the picture ends.
   */
  fresh: boolean;
}

/** How a picture of the arcs serves the screen at `pose`. */
export function arcLayerState(layer: FlatSnapshot, pose: FlatPose, width: number, height: number): ArcLayerState {
  const { a, e, f } = snapshotTransform(layer, pose, width, height);
  const sharp = Math.abs(a - 1) < 1e-6;
  const eps = 0.5;
  const covers = snapshotSpans(layer, pose, width, height);
  // At its own pose the picture lies a margin left of and above the screen.
  const fresh = sharp && covers && Math.abs(e + layer.marginX) <= layer.marginX / 2 + eps && Math.abs(f + layer.marginY) <= layer.marginY / 2 + eps;
  return { a, e, f, sharp, covers, fresh };
}

/**
 * Milliseconds a frame gives to painting the next picture. A moving map keeps its frames short: what ground and
 * buildings cost in this frame (`worldMs`: painting them, or painting on at their picture) comes first. At rest more,
 * in steps short enough that a pointer is answered between them.
 */
export function arcSliceMs(moving: boolean, worldMs: number): number {
  const world = Number.isFinite(worldMs) && worldMs > 0 ? worldMs : 0;
  if (!moving) return Math.min(ARC_SLICE_REST_MS, Math.max(ARC_SLICE_MIN_MS, FRAME_REST_MS - world));
  return Math.min(ARC_SLICE_MS, Math.max(ARC_SLICE_MIN_MS, FRAME_MS - world));
}

/** How many curves to stroke before the next look at the clock (`sliceChunk`); 0: the frame ends here. */
export function arcChunk(curveMs: number, leftMs: number, first: boolean): number {
  return sliceChunk(curveMs, leftMs, first, ARC_CHUNK_MIN, ARC_CHUNK_MAX, ARC_CURVE_MS);
}

/** What a fine arc and one drawn in full cost before one was measured, milliseconds (`arcSlicePart`). */
export const ARC_FINE_MS = 0.01;
export const ARC_LEAD_MS = 0.2;

/**
 * The next part of a picture of very many arcs: the curves come in two kinds, first the fine ones (`fine` of them,
 * one thin stroke each), then those drawn in full, which cost twenty times as much. So a part ends where the kinds
 * change (`limit`), and a curve costs what its own kind cost so far in this picture (`curveMs`; `fineMs` and `leadMs`
 * are the times spent on each), or the guess for its kind before one of them was stroked.
 */
export function arcSlicePart(next: number, fine: number, total: number, fineMs: number, leadMs: number, guessFineMs: number, guessLeadMs: number): { limit: number; curveMs: number } {
  if (next < fine) return { limit: Math.min(fine, total), curveMs: next > 0 && fineMs > 0 ? fineMs / next : guessFineMs };
  const done = next - Math.max(0, fine);
  return { limit: total, curveMs: done > 0 && leadMs > 0 ? leadMs / done : guessLeadMs };
}

/** Width of every stroke of a draft, CSS pixels: one pixel of the picture. */
export function draftWidth(ratio: number): number {
  return ratio > 0 && Number.isFinite(ratio) ? 1 / ratio : 1;
}

/**
 * Width of a fine arc among very many (`FlatArc.fine`), CSS pixels: one pixel of the screen where that is not much
 * thinner than the 1.1 px of the rule. A line of one pixel is the one stroke the canvas draws fast (four times as
 * fast as any wider one), and it is the sharpest thin line there is. 0: leave the width as it is.
 */
export function thinRunWidth(ratio: number): number {
  return ratio > 0 && ratio <= 1.5 ? 1 / ratio : 0;
}
