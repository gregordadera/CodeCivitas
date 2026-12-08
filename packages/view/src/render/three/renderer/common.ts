/**
 * Types and constants that more than one file of the 3D renderer (`../renderer.ts`) needs, and the types it exports.
 */

import type { DetailLevel, DetailSetting } from "../../detail.js";
import type { Vec3 } from "../../math.js";
import type { MeterMode } from "../frame-meter.js";

export interface ThreeCityRendererOptions {
  /**
   * Level of detail threshold: a tile is drawn as blocks once its mean building is smaller than this many
   * CSS pixels. 0 disables the far level. Default: what the graphics level says (3 at level 3).
   */
  lodPixels?: number;
  /** Upper bound for the pixels drawn per CSS pixel, on top of what the graphics level allows (2 at level 3). */
  maxPixelRatio?: number;
  antialias?: boolean;
  /**
   * Graphics level 1 to 5, or `auto` (`render/detail.ts`). It holds from the first frame on. Default 3, the look
   * without levels.
   */
  detail?: DetailSetting;
  /** The level `auto` starts from, for example the one it found last time. Default 3. */
  autoLevel?: DetailLevel;
}

export interface BenchmarkPhase {
  frames: number;
  avgFps: number;
  /** Frame rate of the slowest 1 % of frames. */
  low1Fps: number;
  drawCalls: number;
  triangles: number;
  lod: string;
  /**
   * `display` only: what a frame cost by the measurement the automatic of the graphics levels uses (median, in
   * milliseconds), to compare it with `sync`.
   */
  measuredMs?: number;
}

export interface BenchmarkResult {
  /** `display`: frame rates as shown, limited by the display. `sync`: cost per frame, not limited. */
  mode: "display" | "sync";
  buildings: number;
  tiles: number;
  canvas: string;
  /** Time to index the package and build all GPU objects, in milliseconds. */
  buildMs: number;
  overview: BenchmarkPhase;
  near: BenchmarkPhase;
  /** True if the page was hidden at the start; browsers throttle frames then. */
  hidden: boolean;
  gpu: string;
  /** `display` only: how `measuredMs` was measured. */
  meter?: MeterMode;
}

export type ContextState = "unmounted" | "ok" | "lost" | "suspended" | "disposed";

export interface Benchmark {
  start: number;
  last: number;
  duration: number;
  times: [number[], number[]];
  /** Cost per frame by the frame meter, per phase. */
  costs: [number[], number[]];
  info: [BenchmarkPhase | null, BenchmarkPhase | null];
  restore: [Vec3, Vec3];
  hidden: boolean;
  resolve: (result: BenchmarkResult) => void;
}

/** Frames of a pulse of the agent's trail per 50 ms at most (20 a second). */
export const PULSE_FRAME_MS = 50;

/** A pulse stops after this many frames in a row whose drawing took more than this, and in a city this large. */
export const PULSE_SLOW_MS = 10;
export const PULSE_SLOW_FRAMES = 3;
export const PULSE_MAX_TRIANGLES = 2_500_000;
