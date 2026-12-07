/**
 * What the parts of the 2D map (`../flat-renderer.ts`) call of each other, and the counters of the renderer they read
 * and set. Every part names the members it needs as a `Pick` of `FlatHost`; `wiring.ts` makes the one object that
 * implements them, each member handed on to the part that owns it. So the parts import none of each other.
 */

import type { PointerTarget } from "../../pointer-mark.js";
import type { FlatArc } from "../flat-arcs.js";
import type { FlatCamera, FlatPose } from "../flat-camera.js";
import type { WorldPass } from "./common.js";

/** The members of the renderer and its parts that another part calls, reads or sets. */
export interface FlatHost {
  // --- `FlatCityRenderer` itself (`../flat-renderer.ts`): its public counters ---
  buildMs: number;
  frameCount: number;
  lastFrameMs: number;

  // --- `loop.ts` ---
  canAnimate(): boolean;
  invalidate(): void;
  startFade(): void;

  // --- `city.ts` ---
  applyPreview(): void;
  reach(): { minX: number; minZ: number; maxX: number; maxZ: number };

  // --- `world.ts` ---
  dropGround(): void;
  paintWorld(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean): void;
  paintWorldOn(p: WorldPass, budgetMs: number): void;
  patternsFor(ctx: CanvasRenderingContext2D, ratio: number): { hatch: CanvasPattern | null; dots: CanvasPattern | null };
  worldPass(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, visible: Uint8Array): WorldPass;

  // --- `pictures.ts` ---
  paintFrame(ctx: CanvasRenderingContext2D): void;

  // --- `arcs.ts` ---
  arcsBusy(): boolean;
  dropArcLayer(): void;
  paintArcs(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, moving: boolean): void;
  setCurves(curves: FlatArc[]): void;

  // --- `overlay.ts` ---
  paintOver(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, moving: boolean): void;

  // --- `labels.ts` ---
  paintLabels(ctx: CanvasRenderingContext2D, camera: FlatCamera, capture: boolean): void;

  // --- `motion.ts` ---
  advance(now: number, dt: number): boolean;
  poseAhead(ms: number): FlatPose;
  resetCamera(): void;

  // --- `marks.ts` ---
  readonly mayPing: boolean;
  readonly mayPulse: boolean;
  pointerTarget(): PointerTarget | null;
  watchAirport(): void;
}
