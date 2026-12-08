/**
 * The benchmark of the 3D city: a turn over the whole city and one close by, timed at the pace of the display or as
 * fast as the graphics card finishes.
 */

import { median } from "../../detail.js";
import type { Vec3 } from "../../math.js";
import type { BenchmarkPhase, BenchmarkResult } from "./common.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeBenchHost = Pick<
  RendererHost,
  | "buildMs"
  | "cancelFrame"
  | "invalidate"
  | "stats"
  | "updateView"
>;

/** The benchmark. */
export class ThreeBench {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeBenchHost,
  ) {}

  benchmark(options: { mode?: "display" | "sync"; seconds?: number; frames?: number } = {}): Promise<BenchmarkResult> {
    const { rig, index } = this.st;
    if (!rig || !index || this.st.state !== "ok") return Promise.reject(new Error("benchmark: the renderer is not ready"));
    if (this.st.bench || !rig.enabled) return Promise.reject(new Error("benchmark: already running"));
    rig.interrupt("superseded");
    rig.enabled = false;
    rig.controls.enabled = false;
    if (options.mode === "sync") return this.benchmarkSync(options.frames ?? 240);
    return new Promise((resolve) => {
      const now = performance.now();
      this.st.meter?.clear();
      this.st.bench = { start: now, last: now, duration: (options.seconds ?? 8) * 1000, times: [[], []], costs: [[], []], info: [null, null], restore: rig.pose(), hidden: document.hidden, resolve };
      this.host.invalidate();
    });
  }

  stepBenchmark(now: number): void {
    if (this.st.bench) this.benchmarkPose(Math.min(1, (now - this.st.bench.start) / this.st.bench.duration));
  }

  /** Camera of the benchmark flight at progress p (0..1): first half overview circle, second half low pass. */
  private benchmarkPose(p: number): void {
    const { rig, index } = this.st;
    if (!rig || !index) return;
    const [x0, z0, w, d] = [index.city.lot[0] ?? 0, index.city.lot[1] ?? 0, index.city.lot[2] ?? 1, index.city.lot[3] ?? 1];
    const cx = x0 + w / 2;
    const cz = z0 + d / 2;
    const extent = Math.max(w, d);
    const angle = (p % 0.5) * 4 * Math.PI;
    if (p < 0.5) {
      rig.jump([cx + Math.cos(angle) * extent * 0.7, extent * 0.45, cz + Math.sin(angle) * extent * 0.7], [cx, 0, cz]);
    } else {
      const r = Math.max(8, extent * 0.15);
      const y = index.city.bounds.maxHeight * 0.4 + 6;
      rig.jump([cx + Math.cos(angle) * r, y, cz + Math.sin(angle) * r], [cx + Math.cos(angle + 0.5) * r * 1.6, 3, cz + Math.sin(angle + 0.5) * r * 1.6]);
    }
  }

  recordBenchmark(now: number): void {
    const { bench, rig, index, canvas } = this.st;
    if (!bench || !rig || !index || !canvas) return;
    const p = (now - bench.start) / bench.duration;
    const phase = p < 0.5 ? 0 : 1;
    bench.times[phase].push(now - bench.last);
    bench.last = now;
    if (bench.times[phase].length === 5) {
      bench.info[phase] = { frames: 0, avgFps: 0, low1Fps: 0, drawCalls: this.st.drawCalls, triangles: this.st.triangles, lod: this.host.stats().lod };
    }
    if (p < 1) return;

    this.st.bench = null;
    const result = this.finishBenchmark("display", bench.times, bench.info, bench.restore, bench.hidden);
    if (this.st.meter) {
      result.meter = this.st.meter.mode;
      if (bench.costs[0].length > 0) result.overview.measuredMs = median(bench.costs[0]);
      if (bench.costs[1].length > 0) result.near.measuredMs = median(bench.costs[1]);
      this.st.meter.clear();
    }
    bench.resolve(result);
  }

  private async benchmarkSync(frames: number): Promise<BenchmarkResult> {
    const rig = this.st.rig!;
    const gl = this.st.gl!;
    const context = gl.getContext();
    const pixel = new Uint8Array(4);
    const restore = rig.pose();
    const hidden = document.hidden;
    const times: [number[], number[]] = [[], []];
    const info: [BenchmarkPhase | null, BenchmarkPhase | null] = [null, null];
    this.host.cancelFrame();
    for (let i = 0; i < frames && this.st.state === "ok"; i++) {
      const phase = i < frames / 2 ? 0 : 1;
      const t0 = performance.now();
      this.benchmarkPose(i / frames);
      rig.update(1 / 60);
      this.st.viewDirty = true;
      this.st.daylight.update(t0, gl); // sky and night colours, as every frame of the loop writes them
      this.host.updateView(t0, i % 6 === 0); // labels are chosen anew about every sixth frame, as at 60 FPS
      gl.render(this.st.scene, rig.camera);
      context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel); // wait for the GPU
      // What follows the camera in the window (mini map, anchor of the code panel) belongs to the cost of a frame.
      for (const handler of this.st.handlers) handler();
      times[phase].push(performance.now() - t0);
      this.st.drawCalls = gl.info.render.calls;
      this.st.triangles = gl.info.render.triangles;
      if (times[phase].length === 5) info[phase] = { frames: 0, avgFps: 0, low1Fps: 0, drawCalls: this.st.drawCalls, triangles: this.st.triangles, lod: this.host.stats().lod };
      if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 0)); // keep the page responsive
    }
    return this.finishBenchmark("sync", times, info, restore, hidden);
  }

  private finishBenchmark(
    mode: "display" | "sync",
    times: [number[], number[]],
    info: [BenchmarkPhase | null, BenchmarkPhase | null],
    restore: [Vec3, Vec3],
    hidden: boolean,
  ): BenchmarkResult {
    const summary = (phase: 0 | 1): BenchmarkPhase => {
      const sorted = times[phase].slice(1).sort((a, b) => a - b);
      const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
      const worst = sorted[Math.floor(sorted.length * 0.99)] ?? avg;
      const base = info[phase] ?? { frames: 0, avgFps: 0, low1Fps: 0, drawCalls: 0, triangles: 0, lod: "" };
      return { ...base, frames: sorted.length, avgFps: avg > 0 ? 1000 / avg : 0, low1Fps: worst > 0 ? 1000 / worst : 0 };
    };
    const { rig, index, canvas } = this.st;
    if (rig) {
      rig.enabled = true;
      rig.controls.enabled = true;
      rig.jump(...restore);
      // The map was switched while the benchmark held the camera.
      if (rig.map !== this.st.mapOn) rig.setMap(this.st.mapOn, false);
    }
    this.st.viewDirty = true;
    this.host.invalidate();
    return {
      mode,
      buildings: index?.buildingCount ?? 0,
      tiles: index?.tileCount ?? 0,
      canvas: canvas ? `${canvas.width}×${canvas.height}` : "",
      buildMs: this.host.buildMs,
      overview: summary(0),
      near: summary(1),
      hidden: hidden || document.hidden,
      gpu: this.st.gpuName,
    };
  }
}
