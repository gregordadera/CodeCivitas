/**
 * The pointer on the canvas of the 3D city: the primary button moves the ground point that was grabbed, the wheel zooms
 * towards what is under the pointer, the right button looks around where the setting leaves the tilt to the user, and
 * `hold` keeps all of them from moving the camera.
 */

import CameraControls from "camera-controls";
import { mapGroundPoint, mapZoom } from "../../map-view.js";
import { clamp, invert, lookAt, multiply, perspective, unprojectRay, type Ray, type Vec3 } from "../../math.js";
import { viewTangents, zoomStep } from "../../tilt.js";
import { MIN_GAP } from "./common.js";
import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

const WHEEL_SMOOTH_TIME = 0.13;

const PAN_THRESHOLD = 3; // pixels a press may move and still be a click
const PAN_REACH = 12; // panning ignores ground points further away than this many camera distances

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigInputHost = Pick<
  RigHost,
  | "enabled"
  | "interrupt"
  | "lookFromEye"
  | "tiltLimit"
>;

/** Mouse, pen, fingers and the wheel. */
export class RigInput {
  /** Pointer input moves nothing (`hold`): the user drags something of the city instead of the view. */
  private held = false;
  private pan: { id: number; x: number; y: number; anchor: [number, number] | null } | null = null;
  private mouseLook: { id: number; x: number; y: number } | null = null;

  constructor(
    private readonly st: RigState,
    private readonly host: RigInputHost,
  ) {}

  hold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    if (!on) {
      this.st.controls.enabled = this.host.enabled;
      return;
    }
    const pan = this.pan;
    if (pan?.anchor && this.st.canvas.hasPointerCapture(pan.id)) this.st.canvas.releasePointerCapture(pan.id);
    this.pan = null;
    this.releaseMouseLook();
    // camera-controls ends its own drag (a turn, a finger that pans) and takes no new one. Switched off it hands
    // the gestures of a finger back to the browser; they stay with the canvas.
    this.st.controls.enabled = false;
    this.st.canvas.style.touchAction = "none";
  }

  get holding(): boolean {
    return this.held;
  }

  /** Ray through a pointer position, for the pose the camera is heading to. */
  private pointerRay(clientX: number, clientY: number): Ray {
    const { controls, camera } = this.st;
    controls.getPosition(this.st.p, true);
    controls.getTarget(this.st.t, true);
    const eye: Vec3 = [this.st.p.x, this.st.p.y, this.st.p.z];
    const rect = this.st.canvas.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
    const viewProjection = multiply(perspective(camera.fov, camera.aspect, camera.near, camera.far), lookAt(eye, [this.st.t.x, this.st.t.y, this.st.t.z]));
    const ray = unprojectRay(invert(viewProjection), ndcX, ndcY);
    ray.ox = eye[0];
    ray.oy = eye[1];
    ray.oz = eye[2];
    return ray;
  }

  /** Ground point under the pointer on the map, for the place and scale the map is heading to. */
  private mapPoint(clientX: number, clientY: number): [number, number] {
    const { controls, camera } = this.st;
    controls.getTarget(this.st.t, true);
    const distance = controls.getSpherical(this.st.spherical, true).radius;
    const rect = this.st.canvas.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
    return mapGroundPoint([this.st.t.x, 0, this.st.t.z], distance, camera.fov, camera.aspect, ndcX, ndcY);
  }

  /** Where a pointer ray meets the ground, or null towards the horizon. */
  private groundPoint(clientX: number, clientY: number): [number, number] | null {
    if (this.st.mapOn) return this.mapPoint(clientX, clientY);
    const ray = this.pointerRay(clientX, clientY);
    if (ray.dy > -1e-3) return null;
    const reach = -ray.oy / ray.dy;
    if (reach > this.st.controls.distance * PAN_REACH) return null;
    return [ray.ox + ray.dx * reach, ray.oz + ray.dz * reach];
  }

  // Panning with the primary button: the ground point that was grabbed stays under the pointer.
  readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.host.enabled) return;
    this.host.interrupt("user");
    if (e.button === 2 && e.pointerType === "mouse" && !this.st.autoTilt && !this.st.mapOn && !this.held) {
      this.st.canvas.setPointerCapture(e.pointerId);
      this.mouseLook = { id: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0 || e.pointerType === "touch" || this.held) return;
    this.pan ={ id: e.pointerId, x: e.clientX, y: e.clientY, anchor: null };
  };

  readonly onPointerMove = (e: PointerEvent): void => {
    const look = this.mouseLook;
    if (look?.id === e.pointerId && this.host.enabled && !this.st.mapOn && !this.st.autoTilt) {
      const speed = (this.st.camera.fov * Math.PI) / (180 * Math.max(1, this.st.canvas.clientHeight));
      this.host.lookFromEye((look.x - e.clientX) * speed, (look.y - e.clientY) * speed, true);
      look.x = e.clientX;
      look.y = e.clientY;
      this.st.hooks.invalidate();
      return;
    }
    const pan = this.pan;
    if (!pan || e.pointerId !== pan.id || !this.host.enabled) return;
    if (!pan.anchor) {
      if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) < PAN_THRESHOLD) return; // still a click
      pan.anchor = this.groundPoint(pan.x, pan.y);
      if (!pan.anchor) return;
      this.st.canvas.setPointerCapture(e.pointerId);
    }
    const now = this.groundPoint(e.clientX, e.clientY);
    if (!now) return;
    this.st.controls.getTarget(this.st.t, true);
    void this.st.controls.moveTo(this.st.t.x + pan.anchor[0] - now[0], this.st.t.y, this.st.t.z + pan.anchor[1] - now[1], false);
    this.st.hooks.invalidate();
  };

  readonly onPointerUp = (e: PointerEvent): void => {
    if (this.mouseLook?.id === e.pointerId) this.releaseMouseLook();
    if (this.pan?.id !== e.pointerId) return;
    if (this.pan.anchor && this.st.canvas.hasPointerCapture(e.pointerId)) this.st.canvas.releasePointerCapture(e.pointerId);
    this.pan = null;
  };

  setRightMouse(): void {
    this.releaseMouseLook();
    this.st.controls.mouseButtons.right = this.st.autoTilt ? CameraControls.ACTION.ROTATE : CameraControls.ACTION.NONE;
  }

  private releaseMouseLook(): void {
    const look = this.mouseLook;
    if (look && this.st.canvas.hasPointerCapture(look.id)) this.st.canvas.releasePointerCapture(look.id);
    this.mouseLook = null;
  }

  readonly onControlStart = (): void => {
    this.host.interrupt("user");
    this.st.hooks.invalidate();
  };

  readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.host.enabled) return;
    this.host.interrupt("user");
    const { controls } = this.st;
    const delta = clamp(e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1), -400, 400);
    let scale = Math.exp(delta * 0.001 * (e.shiftKey ? 2 : 1)); // < 1 zooms in

    if (this.st.mapOn) {
      // The map changes its scale around the ground point under the pointer.
      const ground = this.mapPoint(e.clientX, e.clientY);
      const distance = controls.getSpherical(this.st.spherical, true).radius;
      const next = mapZoom([this.st.t.x, 0, this.st.t.z], distance, ground, scale, { maxDistance: controls.maxDistance });
      if (next.distance === distance) return;
      controls.smoothTime = WHEEL_SMOOTH_TIME;
      void controls.moveTo(next.target[0], 0, next.target[2], true);
      void controls.dollyTo(next.distance, true);
      this.st.hooks.invalidate();
      return;
    }

    // Work from the pose the camera is heading to, so quick wheel steps add up.
    const ray = this.pointerRay(e.clientX, e.clientY);
    const eye: Vec3 = [this.st.p.x, this.st.p.y, this.st.p.z];
    const heading = controls.getSpherical(this.st.spherical, true);
    const azimuth = heading.theta;

    let distance = this.st.hooks.surfaceDistance(ray);
    if (distance === null) distance = ray.dy < -1e-4 ? -eye[1] / ray.dy : Math.max(20, eye[1] * 3);
    distance = Math.min(distance, controls.maxDistance);

    if (scale < 1) scale = distance > MIN_GAP ? Math.max(scale, MIN_GAP / distance) : 1;
    if (scale === 1) return; // as close as the zoom goes
    // The eye moves along the pointer ray, and the view takes the tilt of its new distance: flatter towards the
    // ground, steeper away from it (`tilt.ts`). What is under the pointer stays there.
    const rect = this.st.canvas.getBoundingClientRect();
    const pose = zoomStep({
      eye,
      tilt: heading.phi,
      azimuth,
      chosen: this.st.chosen,
      fixedTilt: !this.st.autoTilt,
      ndcX: ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      ndcY: 1 - ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2,
      tangents: viewTangents(this.st.camera.fov, this.st.camera.aspect),
      reach: distance,
      scale,
    });
    if (pose.distance > controls.maxDistance && scale > 1) return; // already at the widest overview
    controls.smoothTime = WHEEL_SMOOTH_TIME;
    controls.maxPolarAngle = Math.max(pose.tilt, this.host.tiltLimit(pose.distance));
    void controls.setLookAt(pose.eye[0], pose.eye[1], pose.eye[2], pose.target[0], 0, pose.target[2], true);
    // Keep the user's choice for the next zoom step.
    this.st.seenReach = pose.distance;
    this.st.seenRadius = pose.distance;
    this.st.hooks.invalidate();
  };
}
