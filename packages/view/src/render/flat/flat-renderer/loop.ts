/**
 * The frames of the 2D map: asked for only when something changed or moves, drawn on the canvas laid over the one that
 * keeps the input and sized with it, with the picture as it was fading out when the time of day or the landscape
 * changes. Also whether the map may move by itself now (`canAnimate`).
 */

import { reducedMotion } from "../../motion-pref.js";
import { poseEquals } from "../flat-camera.js";
import type { FlatHost } from "./host.js";
import type { MapState } from "./state.js";

/** A change of the time of day fades over this long, as in the city. */
const FADE_MS = 260;

/** A pulse of the agent's trail draws a frame this often (only while `PULSE_FROM_MS` allows it, `marks.ts`). */
const PULSE_FRAME_MS = 50;

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type FlatLoopHost = Pick<
  FlatHost,
  | "advance"
  | "frameCount"
  | "lastFrameMs"
  | "mayPulse"
  | "paintFrame"
>;

/** Frames: when one is drawn, and what it does around the painting. */
export class FlatLoop {
  private placed = { left: -1, top: -1, width: -1, height: -1 };
  private lastTick = 0;
  private fade: { picture: HTMLCanvasElement; start: number } | null = null;
  private raf = 0;
  private dirty = false;

  constructor(
    private readonly map: MapState,
    private readonly host: FlatLoopHost,
  ) {}

  /** Keeps the picture as it stands, to fade out over what is drawn next. Not before the first frame. */
  startFade(): void {
    if (this.host.frameCount === 0 || !this.map.canvas) return;
    const copy = this.map.canvas.ownerDocument.createElement("canvas");
    copy.width = this.map.canvas.width;
    copy.height = this.map.canvas.height;
    copy.getContext("2d")?.drawImage(this.map.canvas, 0, 0);
    this.fade = { picture: copy, start: performance.now() };
  }

  invalidate(): void {
    this.dirty = true;
    if (this.raf || this.map.state !== "ok") return;
    this.raf = requestAnimationFrame(this.tick);
  }

  cancelFrame(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly tick = (now: number): void => {
    this.raf = 0;
    if (this.map.state !== "ok") return;
    const dt = this.lastTick > 0 ? Math.min(0.1, (now - this.lastTick) / 1000) : 1 / 60;
    this.lastTick = now;
    const before = this.map.camera.pose;
    let moving = this.host.advance(now, dt);
    if (!poseEquals(before, this.map.camera.pose)) for (const h of this.map.handlers) h();
    if (this.map.growTiles || this.map.growNodes) moving = true;
    if (this.fade) {
      if (now - this.fade.start >= FADE_MS) this.fade = null;
      else moving = true;
    }
    if (this.dirty || moving) {
      this.dirty = false;
      this.draw();
    }
    if (moving) this.invalidate();
    else this.lastTick = 0;
  };

  private draw(): void {
    const { ctx, canvas, input } = this.map;
    if (!ctx || !canvas || !input) return;
    const t0 = performance.now();
    this.place();
    this.host.paintFrame(ctx);
    if (this.fade) {
      const a = 1 - Math.min(1, (performance.now() - this.fade.start) / FADE_MS);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = a * a * (3 - 2 * a);
      ctx.drawImage(this.fade.picture, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }
    this.host.frameCount++;
    this.map.frameTimes.push(performance.now());
    this.host.lastFrameMs = performance.now() - t0;
    if (this.map.pulseTimer === null && this.host.mayPulse) {
      this.map.pulseTimer = setTimeout(() => {
        this.map.pulseTimer = null;
        this.invalidate();
      }, PULSE_FRAME_MS);
    }
  }

  /** Lays the drawing canvas over the canvas that keeps the input. */
  private place(): void {
    const { input, canvas } = this.map;
    if (!input || !canvas) return;
    const p = { left: input.offsetLeft, top: input.offsetTop, width: input.offsetWidth, height: input.offsetHeight };
    const q = this.placed;
    if (p.left === q.left && p.top === q.top && p.width === q.width && p.height === q.height) return;
    this.placed = p;
    canvas.style.left = `${p.left}px`;
    canvas.style.top = `${p.top}px`;
    canvas.style.width = `${p.width}px`;
    canvas.style.height = `${p.height}px`;
  }

  resize(): void {
    const { input, canvas } = this.map;
    if (!input || !canvas) return;
    const width = Math.max(1, input.clientWidth);
    const height = Math.max(1, input.clientHeight);
    this.map.ratio = Math.min(2, (input.ownerDocument.defaultView?.devicePixelRatio ?? 1) || 1);
    canvas.width = Math.round(width * this.map.ratio);
    canvas.height = Math.round(height * this.map.ratio);
    const before = this.map.camera.pose;
    this.map.camera.resize(width, height);
    if (!poseEquals(before, this.map.camera.pose)) for (const h of this.map.handlers) h();
    this.place();
    this.invalidate();
  }

  canAnimate(): boolean {
    return this.map.state === "ok" && !document.hidden && !reducedMotion();
  }

  readonly onVisibility = (): void => {
    if (!document.hidden) this.invalidate();
  };
}
