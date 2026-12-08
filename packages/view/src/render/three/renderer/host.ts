/**
 * What the parts of the 3D city (`../renderer.ts`) call of each other, and the counters of the renderer they read and
 * set. Every part names the members it needs as a `Pick` of `RendererHost`; `wiring.ts` makes the one object that
 * implements them, each member handed on to the part that owns it. So the parts import none of each other.
 */

import type { DetailLevel } from "../../detail.js";
import type { Ray } from "../../math.js";
import type { pickRay } from "../../pick.js";
import type { RendererStats } from "../../types.js";

/** The members of the renderer and its parts that another part calls, reads or sets. */
export interface RendererHost {
  // --- `ThreeCityRenderer` itself (`../renderer.ts`): its public counters ---
  buildMs: number;
  frameCount: number;

  // --- `lifetime.ts` ---
  resize(): void;

  // --- `loop.ts` ---
  canAnimate(): boolean;
  cancelFrame(): void;
  invalidate(): void;

  // --- `view.ts` ---
  clearOccluderOutline(): void;
  updateMatrices(): void;
  updateView(now: number, still: boolean): void;

  // --- `layers.ts` ---
  applyAgentTags(): void;
  applyArcLabels(): void;
  applyCutaway(animate: boolean): void;
  applyFacades(): void;
  applyGrowth(): void;
  applyPointer(): boolean;
  applyStates(force?: boolean): void;
  colorOfNode(node: number): string;
  disposeScene(): void;
  readonly openedNode: number;
  rebuildScene(): void;
  updateWorld(): void;

  // --- `city.ts` ---
  stepGrowth(): void;

  // --- `motion.ts` ---
  endCrossFade(): void;
  resetCamera(azimuth?: number): void;

  // --- `picks.ts` ---
  pickHit(ray: Ray, throughOutline?: boolean): ReturnType<typeof pickRay>;

  // --- `previews.ts` ---
  updatePlanGlide(now: number): boolean;

  // --- `marks.ts` ---
  readonly mayPing: boolean;
  readonly mayPulse: boolean;

  // --- `sites.ts` ---
  clearSiteTimer(): void;

  // --- `agents.ts` ---
  readonly airportStill: boolean;
  readonly plainAirport: boolean;
  updateAirport(now: number): boolean;

  // --- `detail.ts` ---
  applyDetail(): void;
  applyLevel(level: DetailLevel): boolean;
  readonly lodPixels: number;
  noteCost(cost: number, now: number): void;
  pixelRatio(): number;

  // --- `bench.ts` ---
  recordBenchmark(now: number): void;
  stepBenchmark(now: number): void;

  // --- `report.ts` ---
  stats(): RendererStats;
}
