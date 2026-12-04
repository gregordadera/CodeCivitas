/**
 * Painting in slices: a picture of the 2D map that costs more than a frame (ground and buildings of a large
 * city, two thousand arcs) is painted behind the one on screen, part by part, and the clock is read after every part
 * with the pixels set. The canvas only notes what is drawn and sets the pixels later; a read back of one pixel makes
 * it set them now, so the time is the true one.
 *
 * Pure numbers, no DOM.
 */

/**
 * Time for painting on at the picture of ground and buildings in a frame of a moving map, milliseconds; when a picture
 * of the arcs is painted in the same frames (thin lines enlarged look worse than buildings enlarged, so the arcs get
 * the larger share then); and the least.
 */
export const WORLD_SLICE_MS = 4;
export const WORLD_SLICE_SHARED_MS = 3;
export const WORLD_SLICE_MIN_MS = 1.5;
/** The same at rest: nothing moves, but the window stays quick to answer. */
export const WORLD_SLICE_REST_MS = 10;
/** What ground and buildings may take of a frame of a moving map when they are painted in it and a picture as well. */
const WORLD_FRAME_MS = 10;

/**
 * Milliseconds a frame gives to painting on at the picture of ground and buildings. `paintedMs`: what painting them
 * in this very frame took already (the picture is painted ahead while the map still paints them in every frame).
 * `shared`: a picture of the arcs is painted in the same frames.
 */
export function worldSliceMs(moving: boolean, paintedMs: number, shared: boolean): number {
  if (!moving) return WORLD_SLICE_REST_MS;
  const painted = Number.isFinite(paintedMs) && paintedMs > 0 ? paintedMs : 0;
  return Math.min(shared ? WORLD_SLICE_SHARED_MS : WORLD_SLICE_MS, Math.max(WORLD_SLICE_MIN_MS, WORLD_FRAME_MS - painted));
}
/** What a tile of buildings and a group of the ground cost before one was measured, milliseconds. */
export const WORLD_TILE_MS = 0.3;
export const WORLD_PATH_MS = 0.02;
/** A picture of ground and buildings is aimed at where the camera will be this many times its painting time ahead. */
export const WORLD_LEAD = 1;
/** How long painting it takes before one was painted, milliseconds from its first part to its last. */
export const WORLD_PAINT_MS = 200;

/**
 * How many units (curves, tiles) to paint before the next look at the clock: as many as fit into the time left at
 * what one cost so far, with a little room, between `min` and `max`. The first part of a frame is always painted, so
 * a picture gets finished even where one unit costs more than the frame; after it 0 says the frame ends here.
 * `guessMs`: what a unit costs when the clock says nothing (it has not moved yet; some browsers round it to a
 * millisecond).
 */
export function sliceChunk(unitMs: number, leftMs: number, first: boolean, min: number, max: number, guessMs: number): number {
  if (!(leftMs > 0)) return first ? min : 0;
  if (!(unitMs > 0) || !Number.isFinite(unitMs)) unitMs = guessMs;
  // The first part takes half of the time: what a unit costs changes with the pose and from one to the next.
  const n = Math.floor((leftMs * (first ? 0.5 : 0.85)) / unitMs);
  if (n < min) return first ? min : 0;
  return Math.min(max, n);
}
