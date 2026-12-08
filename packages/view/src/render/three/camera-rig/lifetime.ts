/**
 * The lifetime of the camera of the 3D city on its canvas: what it listens to, and disposing.
 */

import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigLifetimeHost = Pick<
  RigHost,
  | "interrupt"
  | "onControl"
  | "onControlStart"
  | "onPointerDown"
  | "onPointerMove"
  | "onPointerUp"
  | "onWheel"
>;

/** Listening and letting go. */
export class RigLifetime {
  constructor(
    private readonly st: RigState,
    private readonly host: RigLifetimeHost,
  ) {}

  /** Listens to camera-controls and to the canvas, as long as the rig lives (`dispose`). */
  listen(): void {
    const { canvas, hooks, controls: c } = this.st;
    c.addEventListener("controlstart", this.host.onControlStart);
    c.addEventListener("control", this.host.onControl);
    c.addEventListener("transitionstart", hooks.invalidate);
    c.addEventListener("wake", hooks.invalidate);
    canvas.addEventListener("wheel", this.host.onWheel, { passive: false });
    canvas.addEventListener("pointerdown", this.host.onPointerDown);
    canvas.addEventListener("pointermove", this.host.onPointerMove);
    canvas.addEventListener("pointerup", this.host.onPointerUp);
    canvas.addEventListener("pointercancel", this.host.onPointerUp);
  }

  dispose(): void {
    this.host.interrupt("disposed");
    this.st.keys.stop();
    this.st.canvas.removeEventListener("wheel", this.host.onWheel);
    this.st.canvas.removeEventListener("pointerdown", this.host.onPointerDown);
    this.st.canvas.removeEventListener("pointermove", this.host.onPointerMove);
    this.st.canvas.removeEventListener("pointerup", this.host.onPointerUp);
    this.st.canvas.removeEventListener("pointercancel", this.host.onPointerUp);
    this.st.controls.dispose();
  }
}
