/**
 * The projection of the camera of the 3D city and the map from above (`map-view.ts`): the same camera straight down
 * and north up, its projection blended from perspective to orthographic, and the way back to the view of before.
 */

import CameraControls from "camera-controls";
import {
  enterMap,
  leaveMap,
  lensEstimate,
  lensProjection,
  MAP_LENS_SECONDS,
  MAP_MIN_DISTANCE,
  type MapReturn,
} from "../../map-view.js";
import { clamp, type Vec3 } from "../../math.js";
import { chosenTilt, DEFAULT_TILT, MIN_TILT, tiltAt } from "../../tilt.js";
import { MIN_GAP } from "./common.js";
import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

/** The turn to the map and back settles together with the change of the projection. */
const MAP_SMOOTH_TIME = MAP_LENS_SECONDS / 4;
/** The map camera stays this far above the tallest roof, so nothing is cut off however close the map zooms. */
const ROOF_CLEARANCE = 30;

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigProjectionHost = Pick<
  RigHost,
  | "endOrbit"
  | "handOver"
  | "heading"
  | "setRightMouse"
  | "tiltLimit"
>;

/** The map from above and the projection of the camera. */
export class RigProjection {
  private mapBack: MapReturn | null = null;
  private readonly lensMatrix = new Float64Array(16);
  /** The chosen tilt of the view the map from above replaced. */
  private mapChosen = DEFAULT_TILT;

  constructor(
    private readonly st: RigState,
    private readonly host: RigProjectionHost,
  ) {}

  get map(): boolean {
    return this.st.mapOn;
  }

  get flatness(): number {
    return this.st.lens.flatness;
  }

  resize(width: number, height: number): void {
    this.st.camera.aspect = width / Math.max(1, height);
    this.project();
  }

  setClip(near: number, far: number): void {
    this.st.camera.near = near;
    this.st.camera.far = far;
    this.project();
  }

  setMap(on: boolean, animate: boolean): boolean {
    if (on === this.st.mapOn) {
      // The same view again, but as a cut: end a change of the projection that is still running.
      if (!animate && this.st.lens.set(on, false)) {
        this.st.controls.stop();
        this.applyLens();
        this.st.hooks.invalidate();
      }
      return false;
    }
    this.host.endOrbit("superseded");
    this.host.handOver();
    const c = this.st.controls;
    const A = CameraControls.ACTION;
    c.smoothTime = MAP_SMOOTH_TIME;
    if (on) {
      const { orbit, back } = enterMap(this.host.heading(), { minDistance: MIN_GAP, maxDistance: c.maxDistance });
      this.st.mapOn = true;
      this.mapBack = back;
      this.mapChosen = this.st.chosen;
      c.mouseButtons.right = A.NONE;
      c.mouseButtons.middle = A.NONE;
      c.touches.two = A.TOUCH_DOLLY;
      c.minPolarAngle = 0;
      c.minDistance = MAP_MIN_DISTANCE;
      void c.rotateTo(orbit.azimuth, 0, animate);
      void c.dollyTo(orbit.distance, animate);
    } else {
      // Back with the tilt that belongs to the scale the map was left at: the choice of before, flatter if the
      // map was zoomed in close to the ground.
      const heading = this.host.heading();
      const distance = clamp(heading.distance, MIN_GAP, c.maxDistance);
      const back = this.mapBack ? { polar: this.st.autoTilt ? tiltAt(this.mapChosen, distance) : this.mapBack.polar, azimuth: this.mapBack.azimuth } : null;
      const limits = { minDistance: MIN_GAP, maxDistance: c.maxDistance, minPolar: MIN_TILT, maxPolar: this.host.tiltLimit(distance) };
      const orbit = leaveMap(heading, back, limits, (eye, target) => this.sees(eye, target));
      this.st.mapOn = false;
      this.host.setRightMouse();
      c.mouseButtons.middle = A.ROTATE;
      c.touches.two = A.TOUCH_DOLLY_ROTATE;
      c.minPolarAngle = MIN_TILT;
      c.maxPolarAngle = this.host.tiltLimit(distance);
      c.minDistance = MIN_GAP;
      void c.rotateTo(orbit.azimuth, orbit.polar, animate);
      // The eye is still above the map, so the choice is read from the orbit the view is heading to.
      this.st.chosen = chosenTilt(orbit.polar, distance);
      this.st.seenReach = distance;
      this.st.seenRadius = heading.distance;
    }
    this.st.lens.set(on, animate);
    if (!animate) {
      this.applyLens();
      this.st.tracked = false;
    }
    this.st.hooks.invalidate();
    return true;
  }

  /**
   * True if nothing stands between an eye position and the ground point it looks at. What the ray meets close to
   * that point is the place itself (the building one looks at), not an obstacle.
   */
  private sees(eye: Vec3, target: Vec3): boolean {
    const dx = target[0] - eye[0];
    const dy = target[1] - eye[1];
    const dz = target[2] - eye[2];
    const length = Math.hypot(dx, dy, dz) || 1;
    const hit = this.st.hooks.surfaceDistance({ ox: eye[0], oy: eye[1], oz: eye[2], dx: dx / length, dy: dy / length, dz: dz / length });
    if (hit === null || hit >= length) return true;
    const left = length - hit;
    return (Math.hypot(dx, dz) / length) * left <= Math.max(8, length * 0.12);
  }

  sizeEye(out: Vec3): number {
    this.st.controls.getPosition(this.st.p, false);
    this.st.controls.getTarget(this.st.t, false);
    return lensEstimate([this.st.p.x, this.st.p.y, this.st.p.z], [this.st.t.x, this.st.t.y, this.st.t.z], this.st.lens.perspective, out);
  }

  /** Writes the projection: plain perspective in the city, the blend towards orthographic for the map. */
  project(): void {
    if (this.st.lensApplied || this.st.lens.flatness > 0) this.applyLens();
    else this.st.camera.updateProjectionMatrix();
  }

  /**
   * Position and projection of the camera for the current flatness. camera-controls places the camera on the
   * orbit; for the map it is lifted above the roofs along the view axis, which does not change the image.
   */
  applyLens(): void {
    const { camera, controls, lens } = this.st;
    controls.getPosition(this.st.p, false);
    if (lens.flatness <= 0) {
      if (!this.st.lensApplied) return;
      this.st.lensApplied = false;
      camera.position.copy(this.st.p);
      camera.updateProjectionMatrix();
      return;
    }
    this.st.lensApplied = true;
    controls.getTarget(this.st.t, false);
    const q = lens.perspective;
    const focus = Math.max(1e-3, this.st.p.distanceTo(this.st.t));
    const eye = focus + (1 - q) * Math.max(0, this.st.top + ROOF_CLEARANCE - this.st.p.y);
    camera.position.copy(this.st.t).addScaledVector(this.st.p.sub(this.st.t), eye / focus);
    lensProjection(camera.fov, camera.aspect, camera.near, camera.far, q, focus, eye, this.lensMatrix);
    camera.projectionMatrix.fromArray(this.lensMatrix);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
}
