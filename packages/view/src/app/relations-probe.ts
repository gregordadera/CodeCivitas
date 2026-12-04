/**
 * Measures the relations lens in a running view: click to focus with arcs, lens change, idle frames.
 * For the browser console and for automated browser checks:
 *
 *   await __codecivitas.measureRelations()
 *
 * Times end with the first frame that shows the result. Browsers throttle frames of hidden tabs and of
 * windows that are covered, so the numbers only count if `hidden` is false and the window was in view.
 * `readyMs` does not depend on frames: it ends when the arcs are handed to the renderer.
 */

import { NodeKind } from "@codecivitas/core";
import type { ViewApp } from "./view-app.js";

export interface RelationsTimings {
  /** True if the page was hidden at the start or the end: frame times are not meaningful then. */
  hidden: boolean;
  buildings: number;
  /** Per sample: click until the arcs are with the renderer, and until the frame that shows them. */
  focus: { arcs: number; readyMs: number; shownMs: number }[];
  focusReadyMedianMs: number;
  focusShownMedianMs: number;
  focusShownMaxMs: number;
  /** Lens change until the first frame of the new daylight, both directions. */
  lensMs: number[];
  lensMedianMs: number;
  /** Frames drawn during `idleMs` after everything settled. Should be 0. */
  idleFrames: number;
  idleMs: number;
}

interface FrameCounter {
  frameCount: number;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)]!;
};
const round = (ms: number) => Math.round(ms * 10) / 10;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Resolves with the time of the first frame drawn after the call, or after `timeoutMs`. */
function nextFrame(renderer: FrameCounter, timeoutMs = 3000): Promise<number> {
  const before = renderer.frameCount;
  const start = performance.now();
  return new Promise((resolve) => {
    const check = () => {
      const now = performance.now();
      if (renderer.frameCount !== before || now - start > timeoutMs) resolve(now);
      else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

export async function measureRelations(app: ViewApp, renderer: FrameCounter, options: { samples?: number; idleMs?: number } = {}): Promise<RelationsTimings> {
  const city = app.cityPackage;
  if (!city || city.stage !== "full") throw new Error("measureRelations: no city with buildings is loaded");
  const hiddenAtStart = document.hidden;
  const buildings: number[] = [];
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) buildings.push(i);
  const samples = Math.min(options.samples ?? 12, buildings.length);
  const before = app.scene;

  app.setLens("relations");
  app.select(null);
  await sleep(600);

  const focus: RelationsTimings["focus"] = [];
  for (let k = 0; k < samples; k++) {
    const target = buildings[Math.floor(((k + 0.5) / samples) * buildings.length)]!;
    const t0 = performance.now();
    let ready = 0;
    const done = new Promise<void>((resolve) => {
      const stop = app.subscribe(() => {
        if (app.relationsInfo.mode !== "focus" || app.relationsInfo.pending) return;
        ready = performance.now();
        stop();
        resolve();
      });
      setTimeout(() => {
        stop();
        resolve();
      }, 3000);
    });
    app.select(target);
    await done;
    if (ready === 0) ready = performance.now();
    const shown = await nextFrame(renderer);
    focus.push({ arcs: app.relationsInfo.shown, readyMs: round(ready - t0), shownMs: round(shown - t0) });
    await sleep(120);
  }

  const lensMs: number[] = [];
  for (let k = 0; k < 4; k++) {
    await sleep(500); // let the transition of the previous change end
    const t0 = performance.now();
    app.setLens(k % 2 === 0 ? "overview" : "relations");
    lensMs.push(round((await nextFrame(renderer)) - t0));
  }

  // Transition and light pulse end by themselves; after that nothing may be drawn.
  await sleep(3500);
  const idleMs = options.idleMs ?? 2000;
  const frames = renderer.frameCount;
  await sleep(idleMs);
  const idleFrames = renderer.frameCount - frames;

  app.setLens(before.lens);
  const selected = before.select.length === 1 ? app.indexOf(before.select[0]!) : undefined;
  app.select(selected ?? null);

  return {
    hidden: hiddenAtStart || document.hidden,
    buildings: buildings.length,
    focus,
    focusReadyMedianMs: median(focus.map((f) => f.readyMs)),
    focusShownMedianMs: median(focus.map((f) => f.shownMs)),
    focusShownMaxMs: Math.max(0, ...focus.map((f) => f.shownMs)),
    lensMs,
    lensMedianMs: median(lensMs),
    idleFrames,
    idleMs,
  };
}
