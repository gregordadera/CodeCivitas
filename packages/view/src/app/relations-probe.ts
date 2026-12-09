/**
 * Measures the relations lens in a running view: click to focus with arcs, lens change, idle frames.
 * For the browser console and for automated browser checks:
 *
 *   await __codecivitas.measureRelations()
 *
 * Times end with the first frame that shows the result: a frame counts as drawn only when the renderer's frame counter
 * moved on (`nextFrame`). A wait that ran out is a timeout, never a time: it is named as such and left out of every
 * median. Browsers throttle frames of hidden tabs and of windows that are covered, so the numbers only count if `hidden`
 * is false and the window was in view. `readyMs` does not depend on frames: it ends when the arcs are handed to the
 * renderer.
 *
 * `ClickProbe` measures a real click (a pointer event the browser delivers, e.g. one a release benchmark sends over the
 * DevTools protocol) on one fixed class: from the timestamp of the pointer event to the first frame drawn after the
 * class is selected and its relations are with the renderer. `aim` puts the camera at the class and says where to
 * click; `arm` starts listening; the driver clicks; `result` waits for the frame. A click whose selection, relations or
 * frame does not come in time gives a timeout that names the step it waited for, so the driver measures the next one.
 */

import { NodeKind } from "@codecivitas/core";
import type { CityRenderer } from "../render/types.js";
import type { ViewApp } from "./view-app.js";

export interface RelationsTimings {
  /** True if the page was hidden at the start or the end: frame times are not meaningful then. */
  hidden: boolean;
  buildings: number;
  /**
   * Per sample: click until the arcs are with the renderer, and until the frame that shows them; null with `timeout`
   * when the arcs (`relations`) or the frame (`frame`) did not come in time.
   */
  focus: { arcs: number; readyMs: number | null; shownMs: number | null; timeout?: "relations" | "frame" }[];
  /** Medians and maximum of the samples that came in time; null when none did. */
  focusReadyMedianMs: number | null;
  focusShownMedianMs: number | null;
  focusShownMaxMs: number | null;
  /** Samples of `focus` that timed out. */
  focusTimeouts: number;
  /** Lens change until the first frame of the new daylight, both directions; only changes a frame showed. */
  lensMs: number[];
  lensMedianMs: number | null;
  /** Lens changes no frame showed in time. */
  lensTimeouts: number;
  /** Frames drawn during `idleMs` after everything settled. Should be 0. */
  idleFrames: number;
  idleMs: number;
}

interface FrameCounter {
  frameCount: number;
}

const median = (values: number[]): number | null => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)]!;
};
const round = (ms: number) => Math.round(ms * 10) / 10;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The wait for a frame: `drawn` when the frame counter moved on, `at` then the time it was seen to; else a timeout. */
export type FrameWait = { drawn: true; at: number } | { drawn: false; at: null };

const requestFrame = (f: () => void): void => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(f);
  else setTimeout(f, 16);
};

/**
 * Waits for the first frame drawn after the call: the renderer's frame counter moves on. After `timeoutMs` without one
 * it resolves as a timeout, without a time (a hidden page may run no animation frame at all: a timer ends the wait).
 */
export function nextFrame(renderer: FrameCounter, timeoutMs = 3000): Promise<FrameWait> {
  const before = renderer.frameCount;
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      done = true;
      resolve({ drawn: false, at: null });
    }, timeoutMs);
    const check = () => {
      if (done) return;
      if (renderer.frameCount === before) return requestFrame(check);
      done = true;
      clearTimeout(timer);
      resolve({ drawn: true, at: performance.now() });
    };
    requestFrame(check);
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
    if (ready === 0) {
      // The arcs did not come in time: a timeout, not a time.
      focus.push({ arcs: app.relationsInfo.shown, readyMs: null, shownMs: null, timeout: "relations" });
      await sleep(120);
      continue;
    }
    const shown = await nextFrame(renderer);
    focus.push(shown.drawn ? { arcs: app.relationsInfo.shown, readyMs: round(ready - t0), shownMs: round(shown.at - t0) } : { arcs: app.relationsInfo.shown, readyMs: round(ready - t0), shownMs: null, timeout: "frame" });
    await sleep(120);
  }

  const lensMs: number[] = [];
  let lensTimeouts = 0;
  for (let k = 0; k < 4; k++) {
    await sleep(500); // let the transition of the previous change end
    const t0 = performance.now();
    app.setLens(k % 2 === 0 ? "overview" : "relations");
    const shown = await nextFrame(renderer);
    if (shown.drawn) lensMs.push(round(shown.at - t0));
    else lensTimeouts++;
  }

  // Transition and light pulse end by themselves; after that nothing may be drawn.
  await sleep(3500);
  const idleMs = options.idleMs ?? 2000;
  const frames = renderer.frameCount;
  await sleep(idleMs);
  const idleFrames = renderer.frameCount - frames;

  app.setLens(before.lens);
  const shownMs = focus.flatMap((f) => (f.shownMs === null ? [] : [f.shownMs]));
  const selected = before.select.length === 1 ? app.indexOf(before.select[0]!) : undefined;
  app.select(selected ?? null);

  return {
    hidden: hiddenAtStart || document.hidden,
    buildings: buildings.length,
    focus,
    focusReadyMedianMs: median(focus.flatMap((f) => (f.readyMs === null ? [] : [f.readyMs]))),
    focusShownMedianMs: median(shownMs),
    focusShownMaxMs: shownMs.length > 0 ? Math.max(...shownMs) : null,
    focusTimeouts: focus.filter((f) => f.timeout).length,
    lensMs,
    lensMedianMs: median(lensMs),
    lensTimeouts,
    idleFrames,
    idleMs,
  };
}

/**
 * One measured click. `shown`: from the pointer event to the selection, and to the first frame drawn after it with its
 * arcs. `timeout`: the step that did not come in time (`press`: no pointer event, `selected`: the class was not
 * selected, `relations`: its relations did not reach the renderer, `frame`: no frame was drawn after them); it has no
 * `shownMs` and counts in no median.
 */
export type ClickTiming =
  | {
      status: "shown";
      /** Pointer event to the class selected in the scene. */
      selectedMs: number;
      /** Pointer event to the first frame drawn after the relations of the class reached the renderer. */
      shownMs: number;
      /** Arcs the lens Relations shows for it. */
      arcs: number;
    }
  | { status: "timeout"; stage: "press" | "selected" | "relations" | "frame"; selectedMs: number | null; shownMs: null; arcs: number; waitedMs: number };

/** What the probe needs of the renderer that draws now. */
type ProbeRenderer = FrameCounter & Pick<CityRenderer, "frame" | "screenPoint" | "pick">;

/** Waits for a real click on a class and measures it; see the head of the file. */
export class ClickProbe {
  private pending: Promise<ClickTiming> | null = null;
  /** Ends the listening of the click armed last (its listener, subscription and timer); null when none listens. */
  private cancel: (() => void) | null = null;

  constructor(
    private readonly app: ViewApp,
    private readonly renderer: () => ProbeRenderer,
  ) {}

  /**
   * The lens Relations without a selection, the camera cut to the class; then the point in client pixels where a click
   * picks it, or null when no point near its roof does.
   */
  async aim(id: string): Promise<{ x: number; y: number } | null> {
    const node = this.app.indexOf(id);
    if (node === undefined) throw new Error(`clickProbe: ${id} is not in the city`);
    this.app.setLens("relations");
    this.app.select(null);
    const r = this.renderer();
    await r.frame({ nodes: [node], transition: "cut", distance: "building" }).catch(() => undefined);
    await sleep(800);
    const top = r.screenPoint(node);
    if (!top) return null;
    // The top middle of the roof, then a little lower: the first point that picks the class.
    for (let dy = 2; dy <= 60; dy += 2) {
      const at = { x: Math.round(top.x), y: Math.round(top.y + dy) };
      if (r.pick(at.x, at.y) === node) return at;
    }
    return null;
  }

  /**
   * Listens for the next pointer press and for the class to be shown selected with its relations: `timeoutMs` for the
   * press, the selection and the relations, then `frameTimeoutMs` for the frame. Resolves a timeout instead of failing,
   * so one click that does not come through does not end the run.
   */
  arm(id: string, timeoutMs = 10_000, frameTimeoutMs = 3000): void {
    // Armed again before its result was read: the earlier click stops listening, so it cannot take this press.
    this.cancel?.();
    const app = this.app;
    const renderer = this.renderer();
    this.pending = new Promise<ClickTiming>((resolve) => {
      const armedAt = performance.now();
      let pressedAt: number | null = null;
      let selectedAt: number | null = null;
      const onPress = (e: PointerEvent) => {
        // The event's own time, on the clock of `performance.now()`: the moment of the click, not of the handler.
        pressedAt = e.timeStamp;
      };
      addEventListener("pointerdown", onPress, { capture: true, once: true });
      const since = () => (pressedAt === null ? null : round(performance.now() - pressedAt));
      const timer = setTimeout(() => {
        stop();
        removeEventListener("pointerdown", onPress, { capture: true });
        const stage = pressedAt === null ? "press" : selectedAt === null ? "selected" : "relations";
        resolve({ status: "timeout", stage, selectedMs: selectedAt === null || pressedAt === null ? null : round(selectedAt - pressedAt), shownMs: null, arcs: 0, waitedMs: since() ?? round(performance.now() - armedAt) });
      }, timeoutMs);
      const check = () => {
        if (pressedAt === null || app.scene.select.length !== 1 || app.scene.select[0] !== id) return;
        selectedAt ??= performance.now();
        const info = app.relationsInfo;
        if (info.mode !== "focus" || info.pending) return;
        stop();
        clearTimeout(timer);
        const pressed = pressedAt;
        const selectedMs = round(selectedAt - pressed);
        const arcs = info.shown;
        void nextFrame(renderer, frameTimeoutMs).then((shown) =>
          resolve(shown.drawn ? { status: "shown", selectedMs, shownMs: round(shown.at - pressed), arcs } : { status: "timeout", stage: "frame", selectedMs, shownMs: null, arcs, waitedMs: round(performance.now() - pressed) }),
        );
      };
      const stop = app.subscribe(check);
      this.cancel = () => {
        stop();
        clearTimeout(timer);
        removeEventListener("pointerdown", onPress, { capture: true });
        resolve({ status: "timeout", stage: pressedAt === null ? "press" : selectedAt === null ? "selected" : "relations", selectedMs: null, shownMs: null, arcs: 0, waitedMs: round(performance.now() - armedAt) });
      };
    });
  }

  /** The timing of the armed click. */
  result(): Promise<ClickTiming> {
    if (!this.pending) return Promise.reject(new Error("clickProbe: not armed"));
    const p = this.pending;
    this.pending = null;
    return p;
  }
}
