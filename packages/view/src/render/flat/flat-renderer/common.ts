/**
 * What several parts of the 2D map (`../flat-renderer.ts`) share: the stages of painting ground and buildings, the
 * caches of their paths, the time the map takes to rest, and small helpers for canvases and colours.
 */

import type { FlatCamera } from "../flat-camera.js";
import type { GroundPicture, TilePicture } from "../flat-scene.js";

/** The map rests when it has not moved for this long: then its pictures are painted sharp at the pose. */
export const SNAPSHOT_SETTLE_MS = 140;

export interface TileCache {
  picture: TilePicture;
  paths: { color: string; path: Path2D }[];
  hatch: Path2D | null;
  dots: Path2D | null;
  /** The lit buildings at their least size (`litRects`), for one scale in steps of two and that least size. */
  lit: { scale: number; minPx: number; paths: { color: string; path: Path2D }[] } | null;
}

export interface GroundCache {
  key: string;
  picture: GroundPicture;
  paths: { color: string; path: Path2D }[];
}

/** Where a painting of ground and buildings stands (`paintWorldOn`). */
export interface WorldPass {
  ctx: CanvasRenderingContext2D;
  camera: FlatCamera;
  ratio: number;
  capture: boolean;
  /** The tiles in view of the camera, set with the ground. */
  visible: Uint8Array;
  /** What comes next: `WORLD_LAND`, the ground from `path` on, the buildings from `tile` on, what stands on them, nothing. */
  stage: number;
  ground: GroundCache | null;
  path: number;
  tile: number;
  /** Tiles painted so far and what they took; what all of it took so far: milliseconds with the pixels set. */
  painted: number;
  tilesMs: number;
  ms: number;
}
export const WORLD_LAND = 0;
export const WORLD_GROUND = 1;
export const WORLD_TILES = 2;
export const WORLD_TOP = 3;
export const WORLD_DONE = 4;

/**
 * Whether a picture shown at `scale` pixels of the screen per pixel of its own is smoothed. Shrunk, yes: without, thin
 * lines break up. Enlarged, no: its pixels are repeated, which costs a quarter of the time without a graphics card
 * (1 instead of 4 ms for a screen), and the next picture is on its way.
 */
export function smoothScaled(scale: number): boolean {
  return scale < 1;
}

/** A canvas of no size gives its memory back at once. */
export function releaseCanvas(canvas: HTMLCanvasElement): null {
  canvas.width = 0;
  canvas.height = 0;
  return null;
}

export type State = "unmounted" | "ok" | "suspended" | "disposed";

export const css = (c: readonly number[], alpha = 1) => `rgba(${Math.round(c[0]!)},${Math.round(c[1]!)},${Math.round(c[2]!)},${alpha})`;
