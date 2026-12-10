/**
 * The lifetime of the 3D city on its canvas: mounting, the size of the canvas, suspending and resuming, a WebGL context
 * that is lost and restored, the window hidden and shown, the setting Motion, and disposing.
 */

import { Color, WebGLRenderer } from "three";
import { onMotionChange } from "../../motion-pref.js";
import { CameraRig } from "../camera-rig.js";
import { FrameMeter } from "../frame-meter.js";
import { GlyphAtlas } from "../glyph-atlas.js";
import { THEME } from "../theme.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

function readGpuName(gl: WebGLRenderer): string {
  try {
    const context = gl.getContext();
    const info = context.getExtension("WEBGL_debug_renderer_info");
    const name = info ? (context.getParameter(info.UNMASKED_RENDERER_WEBGL) as string) : (context.getParameter(context.RENDERER) as string);
    return name || "WebGL 2";
  } catch {
    return "WebGL 2";
  }
}

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeLifetimeHost = Pick<
  RendererHost,
  | "airportStill"
  | "cancelFrame"
  | "clearSiteTimer"
  | "disposeScene"
  | "endCrossFade"
  | "invalidate"
  | "pickHit"
  | "pixelRatio"
  | "rebuildScene"
  | "resetCamera"
>;

/** Lifetime of the canvas and its WebGL context. */
export class ThreeLifetime {
  private resizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private resuming = false;
  /** Ends listening to the setting Motion. */
  private motionOff: (() => void) | null = null;

  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeLifetimeHost,
  ) {}

  mount(canvas: HTMLCanvasElement): void {
    if (this.st.state !== "unmounted") throw new Error("renderer is already mounted");
    let gl: WebGLRenderer;
    try {
      gl = new WebGLRenderer({ canvas, antialias: this.st.antialias, powerPreference: "high-performance" });
    } catch (cause) {
      throw new Error("WebGL 2 is not available: no GPU context could be created for the city view", { cause });
    }
    this.st.canvas = canvas;
    this.st.gl = gl;
    this.st.state = "ok";
    gl.setClearColor(new Color(THEME.sky));
    this.st.gpuName = readGpuName(gl);
    this.st.meter = new FrameMeter(gl.getContext() as WebGL2RenderingContext, this.st.meterForce);
    this.st.atlas = new GlyphAtlas();
    this.st.rig = new CameraRig(canvas, {
      invalidate: () => this.host.invalidate(),
      surfaceDistance: (ray) => this.host.pickHit(ray, false)?.t ?? null,
    });

    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.intersectionObserver = new IntersectionObserver((entries) => {
      this.st.onScreen = entries[entries.length - 1]?.isIntersecting ?? true;
      if (this.st.onScreen) this.host.invalidate();
    });
    this.intersectionObserver.observe(canvas);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.motionOff = onMotionChange(this.onMotion);

    this.resize();
    if (this.st.mapOn) this.st.rig?.setMap(true, false);
    if (this.st.cameraHeld) this.st.rig?.hold(true);
    if (this.st.index) {
      this.host.rebuildScene();
      this.host.resetCamera();
    }
  }

  suspend(): void {
    if (this.st.state !== "ok" && this.st.state !== "lost") return;
    const wasLost = this.st.state === "lost";
    this.st.state = "suspended";
    this.host.cancelFrame();
    this.host.disposeScene();
    if (!wasLost) this.st.gl?.forceContextLoss();
  }

  resume(): void {
    if (this.st.state !== "suspended" || !this.st.gl) return;
    if (this.st.gl.getContext().isContextLost()) {
      this.resuming = true;
      this.st.gl.forceContextRestore(); // continues in onContextRestored
    } else {
      this.st.state = "ok";
      this.host.rebuildScene();
    }
  }

  dispose(): void {
    if (this.st.state === "disposed") return;
    // Suspended, the context was released already; lost, the browser took it.
    const alive = this.st.state === "ok";
    this.st.state = "disposed";
    this.host.cancelFrame();
    this.st.growClock.stop();
    this.host.clearSiteTimer();
    this.st.rig?.dispose();
    this.st.rig = null;
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.motionOff?.();
    this.motionOff = null;
    clearTimeout(this.st.airportWake);
    this.st.airportWakeAt = Infinity;
    this.host.endCrossFade();
    this.st.canvas?.removeEventListener("webglcontextlost", this.onContextLost);
    this.st.canvas?.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.host.disposeScene();
    this.st.restCache?.dispose();
    this.st.restCache = null;
    this.st.meter?.clear();
    this.st.meter = null;
    this.st.gl?.dispose();
    // `dispose` frees what three.js made, not the context: the browser would keep it and its drawing buffers for as
    // long as the canvas lives (the 2D map draws on a canvas of its own). Released like a suspended view's context.
    if (alive) this.st.gl?.forceContextLoss();
    this.st.gl = null;
    this.st.handlers.clear();
    this.st.detailHandlers.clear();
  }

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault(); // allows the browser to restore the context
    if (this.st.state === "ok") this.st.state = "lost";
    this.host.cancelFrame();
    // The kept picture is gone with the context.
    this.st.restFrames.reset();
    this.st.restCache?.release();
  };

  private readonly onContextRestored = (): void => {
    if (this.st.state === "disposed" || (this.st.state === "suspended" && !this.resuming)) return;
    this.resuming = false;
    this.st.state = "ok";
    // The queries of the lost context are gone with it.
    if (this.st.gl) this.st.meter = new FrameMeter(this.st.gl.getContext() as WebGL2RenderingContext, this.st.meterForce);
    this.host.rebuildScene();
  };

  private readonly onVisibility = (): void => {
    if (!document.hidden) this.host.invalidate();
  };

  /**
   * The setting Motion changed, or the system did while the setting follows it: what stands and what moves is
   * decided anew with the next frame. Turned off, aircraft on their way stand at their stands at once.
   */
  private readonly onMotion = (): void => {
    this.st.traffic?.setStill(this.host.airportStill, performance.now());
    this.st.viewDirty = true;
    this.host.invalidate();
  };

  resize(): void {
    const { canvas, gl, rig } = this.st;
    if (!canvas || !gl || !rig) return;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    gl.setPixelRatio(this.host.pixelRatio());
    gl.setSize(width, height, false);
    rig.resize(width, height);
    this.st.viewport.set(width, height);
    this.st.viewDirty = true;
    this.st.labelsStale = true;
    this.host.invalidate();
  }
}
