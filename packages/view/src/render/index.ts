/**
 * Renderer entry point. Everything that imports three.js lives under `three/`; the modules next to this
 * file are pure logic (tiling, level of detail, picking, framing, label placement) and run without a GPU.
 */

import { ThreeCityRenderer, type ThreeCityRendererOptions } from "./three/renderer.js";
import type { CityRenderer } from "./types.js";

export function createCityRenderer(options?: ThreeCityRendererOptions): CityRenderer {
  return new ThreeCityRenderer(options);
}

export {
  ThreeCityRenderer,
  type ThreeCityRendererOptions,
  type BenchmarkResult,
  type BenchmarkPhase,
} from "./three/renderer.js";
export { FlightInterrupted, type InterruptReason } from "./three/camera-rig.js";
