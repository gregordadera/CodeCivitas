/**
 * The frame loop of the 3D city: a frame is drawn only when something changed or moves. One frame steps the camera,
 * the aircraft, the previews and the building sites, chooses between the whole city and its kept picture at rest,
 * draws, and measures what the frame cost.
 */

import { Vector2 } from "three";
import { lifeStands } from "../../life-motion.js";
import { reducedMotion } from "../../motion-pref.js";
import { WORK_FRAME_MS } from "../construction.js";
import { restPixelsFit } from "../../rest-frame.js";
import { RestCache, type RestCount } from "../rest-cache.js";
import { pointerPing } from "../../pointer-mark.js";
import { PULSE_FRAME_MS, PULSE_SLOW_MS, PULSE_SLOW_FRAMES } from "./common.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeLoopHost = Pick<
  RendererHost,
  | "applyGrowth"
  | "applyLevel"
  | "frameCount"
  | "mayPing"
  | "mayPulse"
  | "noteCost"
  | "recordBenchmark"
  | "stepBenchmark"
  | "stepGrowth"
  | "updateAirport"
  | "updatePlanGlide"
  | "updateView"
>;

/** The frame loop. */
export class ThreeLoop {
  /** When the last frame for walking workers was drawn. */
  private lastWorkFrame = 0;
  private pulseFrame = 0;

  private raf = 0;
  private readonly bufferSize = new Vector2();
  private wasMoving = false;
  private wasFading = false;
  private lastTick = 0;

  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeLoopHost,
  ) {}

  /**
   * People walk and cars drive only where motion is wanted: not with reduced motion, not on the map from
   * above, not at dusk (they are gone then), not at the lowest graphics level and not during a benchmark. Whether
   * any of them is large enough on screen to be seen moving, the life layer says itself.
   */
  private lifeMotion(): boolean {
    return !this.st.bench && !this.st.daylight.asking && !this.lifeStill();
  }

  /**
   * Nothing moves for as long as the view stays as it is (`lifeStands`): reduced motion, the map from above, the
   * lowest graphics level. The cars then stand far apart instead of in their groups, so only the queue of a real jam
   * reads as a queue.
   */
  private lifeStill(): boolean {
    return lifeStands({ level: this.st.level, map: this.st.mapOn || (this.st.rig?.map ?? false), reducedMotion: reducedMotion() });
  }

  /** Without frames there is no flight: the view is there at once when hidden, when the context is gone or motion is unwanted. */
  canAnimate(): boolean {
    return this.st.state === "ok" && !this.st.bench && !document.hidden && !reducedMotion();
  }

  /** Requests one frame. Nothing is drawn while nothing changes. */
  invalidate(): void {
    this.st.dirty = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.raf === 0 && this.st.state === "ok") this.raf = requestAnimationFrame(this.tick);
  }

  cancelFrame(): void {
    if (this.raf !== 0) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly tick = (now: number): void => {
    this.raf = 0;
    const { gl, rig } = this.st;
    if (this.st.state !== "ok" || !gl || !rig) return;
    const started = performance.now();
    // Real time between the frames of a running movement, also when the browser throttles them.
    // The first frame after a pause counts as one ordinary frame.
    const elapsed = now - this.lastTick;
    const dt = !this.wasMoving || elapsed <= 0 ? 1 / 60 : Math.min(0.5, elapsed / 1000);
    this.lastTick = now;
    this.st.pace = this.wasMoving && elapsed > 0 ? elapsed : undefined;
    // The automatic of the graphics levels measures while the camera moves, and a benchmark compares with it.
    const meter = (this.st.governor && rig.enabled) || this.st.bench ? this.st.meter : null;
    if (meter) {
      for (const cost of meter.collect(this.st.costs)) this.host.noteCost(cost, now);
      this.st.costs.length = 0;
    }

    if (this.st.bench) this.host.stepBenchmark(now);
    const growing = this.st.growClock.running;
    if (growing) {
      this.host.stepGrowth();
      this.st.dirty = true;
    }
    const moved = rig.update(dt);
    this.st.shared["uFlat"]!.value = rig.flatness;
    const settled = this.wasMoving && !moved; // first still frame after a movement
    this.wasMoving = moved;
    if (moved) this.st.viewDirty = true;
    // The camera came to rest: the moment for a change of the graphics level that the automatic found due, so
    // the picture does not jump in the middle of a movement. The frame of this moment is drawn anyway.
    if (settled && this.st.governor && !this.st.bench) {
      const next = this.st.governor.rest(now);
      if (next !== null) this.host.applyLevel(next);
    }
    // A change of the time of day, the light pulse on the arcs: both end by themselves after a moment.
    const fading = this.st.daylight.update(now, gl);
    // The opened building coming apart or closing ends by itself as well.
    const cutting = this.st.cutLayer?.update(now) ?? false;
    // People walk and cars drive while they are seen, at the calm rate of the workers; from far away, from above
    // and at dusk the clock of the figures stands and the frames stop.
    // Standing for good or not moves the cars to other places: a full frame, never the kept picture of before.
    if (this.st.life?.setStill(this.lifeStill())) this.st.dirty = true;
    const living = (this.st.life?.update(now, this.lifeMotion()) ?? false) && this.st.onScreen;
    // An aircraft of an agent on its way, or a light that comes on: real movement, and it ends by itself too.
    const flying = this.host.updateAirport(now);
    // People and cars leave at dusk and come back by day: while the light changes, what shows is chosen anew.
    if (fading || this.wasFading) this.st.viewDirty = true;
    this.wasFading = fading;
    // A ghost on its way to the place that settled ends by itself too.
    const gliding = this.host.updatePlanGlide(now);
    // Sites going up or coming down end by themselves; workers walk where they are seen, at a calm rate of frames.
    // They stand where motion is unwanted, at the lowest level, and during a benchmark.
    this.st.siteMotion = this.st.siteLayer?.update(now, !this.st.bench && this.st.level > 1 && !reducedMotion()) ?? { moving: false, working: false };
    const working = (this.st.siteMotion.working && this.st.onScreen) || living;
    const trailPulsing = this.host.mayPulse;
    const pinging = this.host.mayPing;
    const pulsing = trailPulsing || pinging;
    const animating = (this.st.arcLayer?.update(now) ?? false) || fading || cutting || flying || gliding || this.st.siteMotion.moving;
    if (!moved && !this.st.dirty && !this.st.viewDirty && !settled && !animating) {
      if (!working && !pulsing) return;
      if (working ? now - this.lastWorkFrame < WORK_FRAME_MS : now - this.pulseFrame < PULSE_FRAME_MS) {
        this.schedule();
        return;
      }
    }
    // Nothing but the clock of the figures changed since the last frame: it may come from the kept picture.
    const atRest = !moved && !this.st.dirty && !this.st.viewDirty && !settled && !animating && !growing && !this.st.bench;
    if (!this.st.onScreen && !this.st.bench) {
      // Off screen: keep the camera state current, skip the GPU work until the canvas is visible again.
      this.st.dirty = true;
      if (moved || growing) this.schedule();
      return;
    }

    const cameraChanged = this.st.viewDirty;
    if (this.st.viewDirty || this.st.labelsStale) this.host.updateView(now, !moved);
    // What sits on or at a building that rises goes up with it, in the frame that draws the building that high.
    if (growing) this.host.applyGrowth();
    const metered = meter !== null && (moved || this.st.bench !== null);
    if (metered) meter.begin();
    this.st.trailLayer?.setPulse(trailPulsing ? now : null);
    this.st.pointerLayer?.setPing(pinging ? pointerPing(now) : null);
    const drawStarted = pulsing ? performance.now() : 0;
    this.st.special?.beforeRender();
    this.st.street?.beforeRender();
    const buffer = gl.getDrawingBufferSize(this.bufferSize);
    const step = this.st.restFrames.next(atRest, restPixelsFit(buffer.x, buffer.y));
    let rest: RestCount | null = null;
    if (step === "full") gl.render(this.st.scene, rig.camera);
    else rest = (this.st.restCache ??= new RestCache(this.st.restShared)).render(gl, this.st.scene, rig.camera, step === "keep", [this.st.trailLayer?.group, this.st.pointerLayer?.group]);
    if (pulsing) {
      this.pulseFrame = now;
      // A city that is slow to draw keeps its footprints still: the pulse may never cost the frame rate.
      this.st.slowPulseFrames = performance.now() - drawStarted > PULSE_SLOW_MS ? this.st.slowPulseFrames + 1 : 0;
      // One more frame without the wave, so the footprint does not stand half way through it.
      if (this.st.slowPulseFrames >= PULSE_SLOW_FRAMES) queueMicrotask(() => this.invalidate());
    }
    if (metered) meter.drawn();
    this.host.frameCount++;
    this.st.drawCalls = rest?.calls ?? gl.info.render.calls;
    this.st.triangles = rest?.triangles ?? gl.info.render.triangles;
    this.st.frameTimes.push(performance.now());
    if (this.st.frameTimes.length > 240) this.st.frameTimes.shift();
    this.st.dirty = false;

    if (this.st.bench) this.host.recordBenchmark(now);
    if (cameraChanged) for (const handler of this.st.handlers) handler();
    if (metered) {
      const cost = meter.end(performance.now() - started, true, gl.info.render.calls);
      if (cost !== null) this.host.noteCost(cost, now);
    }
    if (working) this.lastWorkFrame = now;
    if (moved || this.st.bench || this.st.labelsStale || animating || growing || working || pulsing) this.schedule();
  };
}
