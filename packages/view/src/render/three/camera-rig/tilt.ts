/**
 * How the view of the 3D city tilts (`tilt.ts`): close to the ground it turns flatter by itself, on top of the tilt the
 * user or a flight chose. Everything that sets a view is read back as that choice; a pinch takes the tilt of its new
 * distance. Where the setting leaves the tilt to the user, the aim turns around the eye instead.
 */

import { clamp } from "../../math.js";
import { chosenTilt, GROUND_MAX_TILT, groundReach, maxTilt, MIN_TILT, orbitFrom, tiltAt } from "../../tilt.js";
import { DRAG_SMOOTH_TIME } from "./common.js";
import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigTiltHost = Pick<
  RigHost,
  | "enabled"
  | "project"
  | "setRightMouse"
>;

/** How the view tilts. */
export class RigTilt {
  constructor(
    private readonly st: RigState,
    private readonly host: RigTiltHost,
  ) {}

  setNavigation(fov: number, autoTilt: boolean): void {
    this.st.camera.fov = clamp(fov, 30, 75);
    this.st.autoTilt = autoTilt;
    if (!this.st.mapOn) this.host.setRightMouse();
    this.readTilt();
    this.host.project();
  }

  /**
   * Takes the view the camera is heading to as the user's choice of tilt, and sets how flat the view may get at
   * its distance. Called for everything that sets a view except the automatic itself.
   */
  readTilt(): void {
    if (this.st.mapOn) return;
    const c = this.st.controls;
    const s = c.getSpherical(this.st.spherical, true);
    const reach = this.reachOf(s.phi, s.radius);
    this.st.chosen = chosenTilt(s.phi, reach);
    this.st.seenReach = reach;
    this.st.seenRadius = s.radius;
    // A view that was set flatter than the limit (a restored view) keeps its tilt until the user tilts.
    c.maxPolarAngle = Math.max(this.tiltLimit(reach), Math.min(s.phi, GROUND_MAX_TILT));
  }

  tiltLimit(reach: number): number {
    return this.st.autoTilt ? maxTilt(reach) : GROUND_MAX_TILT;
  }

  /** Distance from the eye the camera is heading to, to the ground point in the centre of its view. */
  private reachOf(tilt: number, radius: number): number {
    const height = this.st.controls.getPosition(this.st.p, true).y;
    return height > 0 && tilt < GROUND_MAX_TILT + 0.05 ? groundReach(height, tilt) : radius;
  }

  get chosenTilt(): number {
    return this.st.chosen;
  }

  /** In manual mode the eye stays put while the aim changes. */
  lookFromEye(yaw: number, pitch: number, smooth: boolean): void {
    const controls = this.st.controls;
    const { theta, phi } = controls.getSpherical(this.st.spherical, true);
    const { x, y, z } = controls.getPosition(this.st.p, true);
    const tilt = clamp(phi + pitch, MIN_TILT, GROUND_MAX_TILT);
    const { target } = orbitFrom([x, y, z], tilt, theta + yaw);
    if (smooth) controls.smoothTime = DRAG_SMOOTH_TIME;
    void controls.setLookAt(x, y, z, ...target, smooth);
    this.readTilt();
  }

  /**
   * camera-controls moved the view for the user: a drag that turns and tilts, or two fingers that pinch, turn and
   * tilt. A tilt is the user's choice. A pinch changes the distance, and the view takes the tilt that belongs to
   * the new one.
   */
  readonly onControl = (): void => {
    this.st.hooks.invalidate();
    if (this.st.mapOn || !this.host.enabled) return;
    if (!this.st.autoTilt) return this.readTilt();
    const c = this.st.controls;
    const s = c.getSpherical(this.st.spherical, true);
    if (Math.abs(s.radius - this.st.seenRadius) <= 1e-4 * s.radius) return this.readTilt();
    // What the fingers tilted counts at the distance they started from.
    this.st.chosen = chosenTilt(s.phi, this.st.seenReach);
    const reach = this.reachOf(s.phi, s.radius);
    const wanted = tiltAt(this.st.chosen, reach);
    c.maxPolarAngle = Math.max(wanted, maxTilt(reach));
    if (Math.abs(wanted - s.phi) > 1e-5) void c.rotatePolarTo(wanted, true);
    this.st.seenReach = reach;
    this.st.seenRadius = s.radius;
  };
}
