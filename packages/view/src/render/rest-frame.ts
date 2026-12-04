/**
 * Frames of a city at rest: what is drawn anew while only the figures move. Pure logic, no three.js.
 *
 * People walk and cars drive while they are seen, about thirty times a second (`WORK_FRAME_MS`), and a fresh footprint
 * of the agent pulses. Nothing else changes in such a frame: the camera stands, no state changes, nothing fades. Drawing
 * the whole city for it thirty times a second kept a graphics card busy at rest. So the renderer keeps the picture of
 * everything that stands still, with its depth (`three/rest-cache.ts`), and a frame at rest is that picture plus what
 * moves, drawn into its depth: the same picture for a fraction of the work.
 *
 * - **What is kept, what is drawn anew** (`drawnAtRest`): the moving figures, and everything blended that may lie in
 *   front of them (arcs, labels, marks, the light of the lighthouse) or changes with the clock (the trail of the agent,
 *   the pointer). Blended paint on the ground (the soft shadows of the buildings) lies under every figure and is kept:
 *   a figure is opaque and covers it either way.
 * - **When** (`RestFrames`): only in a frame in which nothing but the clock of the figures changed, and only after a
 *   few such frames in a row, so that a pointer that moves over the city (every hover is a new picture) does not pay
 *   for a picture that is thrown away at once.
 * - **How large** (`restPixelsFit`): the kept picture needs memory on the graphics card, as much as the canvas again
 *   with its depth. Above a size that only very large windows at the highest graphics level reach it is left out, and
 *   every frame is drawn in full as before.
 */

/** What decides whether a drawn thing is part of the kept picture. */
export interface DrawnThing {
  /** It moves with the clock of the figures (people, cars, workers on a site). */
  moves: boolean;
  /** It belongs to a layer that changes with the clock although it does not move (the trail of the agent, the pointer). */
  live: boolean;
  /** It is blended over what was drawn before it. */
  transparent: boolean;
  /** It is tested against the depth of the city. */
  depthTest: boolean;
  /** Its place in the order of drawing (`Object3D.renderOrder`); below zero for paint on the ground. */
  renderOrder: number;
}

/**
 * True for what a frame at rest draws anew; false for what is part of the kept picture. A figure is drawn into the
 * depth of the kept picture; what is blended at or above the order of the figures, or drawn over everything without
 * a depth test, comes after it as in a full frame.
 */
export function drawnAtRest(thing: DrawnThing): boolean {
  if (thing.moves || thing.live) return true;
  if (thing.transparent) return thing.renderOrder >= 0;
  return !thing.depthTest && thing.renderOrder > 0;
}

/** So many frames at rest are drawn in full before the picture is kept. */
export const REST_WARMUP = 2;

/** The kept picture is left out above this many pixels of the drawing buffer (a little more than 2880 × 1620). */
export const REST_MAX_PIXELS = 5_000_000;

export function restPixelsFit(width: number, height: number): boolean {
  return width > 0 && height > 0 && width * height <= REST_MAX_PIXELS;
}

/** How a frame is drawn: in full; in full into the picture that is kept, then from it; or from the kept picture. */
export type RestStep = "full" | "keep" | "reuse";

/** Decides, frame by frame, whether the kept picture may be used. */
export class RestFrames {
  private still = 0;
  private kept = false;

  /**
   * The next frame. `atRest`: nothing but the clock of the figures changed since the last frame. `fits`: the kept
   * picture is possible at this size.
   */
  next(atRest: boolean, fits = true): RestStep {
    if (!atRest || !fits) {
      this.reset();
      return "full";
    }
    this.still++;
    if (this.still <= REST_WARMUP) return "full";
    if (!this.kept) {
      this.kept = true;
      return "keep";
    }
    return "reuse";
  }

  /** The picture changed, or the kept one is gone (a new size, a lost context). */
  reset(): void {
    this.still = 0;
    this.kept = false;
  }

  /** True while a kept picture is in use. */
  get keeping(): boolean {
    return this.kept;
  }
}
