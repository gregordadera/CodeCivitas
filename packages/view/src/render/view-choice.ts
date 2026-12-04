/**
 * Which view a window shows: the 3D city where the graphics card can draw it, the 2D map where it cannot.
 * Plain logic, no DOM, tested in Node; `switch-renderer.ts` applies it.
 *
 * - **Setting** (`ViewSetting`): `auto` (3D, and the map where 3D cannot run well), `3d`, `2d`. Kept in a cookie by
 *   the window, `?view=` for one window only.
 * - **Why the map** (`FlatReason`): WebGL could not start (`no-webgl`), the graphics context was lost and did not come
 *   back (`context-lost`), the graphics card draws in software (`software`, in `auto` only), or the person chose it.
 * - **A lost context** (`ContextWatch`): the browser takes the context away (a driver reset, a remote desktop that
 *   reconnects, too many windows) and usually gives it back within a second or two. The 3D city rebuilds itself then.
 *   Only if it does not come back in time, or is lost again and again, the window turns to the map.
 */

import type { Map2dReason } from "@codecivitas/core";

export type ViewSetting = "auto" | "3d" | "2d";
export const VIEW_SETTINGS: readonly ViewSetting[] = ["auto", "3d", "2d"];

/** Why the map shows (`ViewState.map2d` tells the server the same). */
export type FlatReason = Map2dReason;

export function parseViewSetting(value: string | null | undefined): ViewSetting | null {
  const v = (value ?? "").trim().toLowerCase();
  return (VIEW_SETTINGS as readonly string[]).includes(v) ? (v as ViewSetting) : null;
}

/**
 * True for the name of a renderer that draws in software: SwiftShader (Chrome's own), llvmpipe and softpipe (Mesa), the
 * Basic Render Driver of Windows (WARP). A city of a hundred thousand types takes seconds per frame there.
 */
export function isSoftwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software rasterizer|basic render driver|microsoft basic|\bwarp\b/i.test(name);
}

/** The view to start with: the map at once where it is chosen, else the 3D city (which may still give way). */
export function startsFlat(setting: ViewSetting): boolean {
  return setting === "2d";
}

/** After the 3D city started: whether it gives way to the map because the graphics card draws in software. */
export function givesWayToSoftware(setting: ViewSetting, rendererName: string): boolean {
  return setting === "auto" && isSoftwareRenderer(rendererName);
}

/** How long a lost context may stay away before the window turns to the map. */
export const CONTEXT_WAIT_MS = 4000;
/** Lost this many times within `CONTEXT_WINDOW_MS`, the context counts as unreliable: the map. */
export const CONTEXT_LOSSES_MAX = 3;
export const CONTEXT_WINDOW_MS = 60_000;

/**
 * Watches the losses of the graphics context. `lost` and `restored` report what the canvas said; `due` tells when to
 * look again (the time at which the window turns to the map unless the context came back), `failed` whether it is
 * time to. Losses the window caused itself (a view that does not lead releases its context) are not reported.
 */
export class ContextWatch {
  private losses: number[] = [];
  private lostAt: number | null = null;

  lost(now: number): void {
    this.losses = this.losses.filter((t) => now - t < CONTEXT_WINDOW_MS);
    this.losses.push(now);
    this.lostAt = now;
  }

  restored(): void {
    this.lostAt = null;
  }

  /** True while the context is away. */
  get away(): boolean {
    return this.lostAt !== null;
  }

  /** When to decide, or null while the context is there. */
  due(): number | null {
    return this.lostAt === null ? null : this.lostAt + CONTEXT_WAIT_MS;
  }

  /** True if the window should turn to the map now: away too long, or lost too often. */
  failed(now: number): boolean {
    if (this.losses.filter((t) => now - t < CONTEXT_WINDOW_MS).length >= CONTEXT_LOSSES_MAX) return true;
    return this.lostAt !== null && now - this.lostAt >= CONTEXT_WAIT_MS;
  }
}

/**
 * Whether the browser makes a WebGL 2 context, tried on a canvas of its own that is given back at once. Where it does
 * not (no GPU, WebGL switched off), the map starts without the 3D city trying first.
 */
export function webgl2Available(doc: { createElement(tag: "canvas"): HTMLCanvasElement }): boolean {
  try {
    const canvas = doc.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const gl = canvas.getContext("webgl2");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}
