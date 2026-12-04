/**
 * Map camera: `camera-controls` for state, damping and transitions, plus the map logic of the PoC.
 *
 * - The orbit point is always the ground point in the centre of the screen. Panning moves it in the ground
 *   plane, rotating and tilting turn around it, and every programmatic pose targets a ground point.
 * - The wheel zooms towards whatever is under the pointer (building, block or ground). The view direction
 *   stays, so the point under the pointer stays put.
 * - Manual movement passes through buildings. A collision grid keeps framed destinations outside them.
 * - A flight follows a path of its own (`flight-path.ts`): one line from the view the camera has to the one it is
 *   sent to, soft at both ends, over the roofs, and as long as its way; the view of every frame is written, nothing
 *   is damped. It begins with the speed the camera had (`rates`), so a slow turn or a flight cut short by the next
 *   passes into it without a halt. Any user input interrupts it where it is. What the user moves by hand (wheel,
 *   drag, keys) stays damped by camera-controls.
 * - `orbit` turns the camera slowly around the orbit point (building land, first flight), starting softly; a flight
 *   or any user input ends it.
 * - `drive` moves it from the keyboard (`drive.ts`): over the ground in the view direction, turning and tilting
 *   around the orbit point.
 * - Close to the ground the view turns flatter by itself (`tilt.ts`): the wheel and a pinch give the view the tilt
 *   that belongs to its new distance, on top of the tilt the user or a flight chose. Tilting by hand, a flight and
 *   everything else that sets a view are read back as that choice, so nothing moves by itself: the automatic has
 *   no animation of its own and draws no frame.
 * - `setMap` turns the same camera into the map from above (`map-view.ts`): straight down, north up, the
 *   projection blended from perspective to orthographic. Panning, zooming and driving stay; turning and tilting
 *   are off. camera-controls keeps the orbit as if nothing had happened; `applyLens` writes the projection.
 */

import CameraControls from "camera-controls";
import {
  Box3,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Sphere,
  Spherical,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import { pushOut, roofAt, type CollisionGrid } from "../collision.js";
import { Drive, groundOffset, type DriveInput } from "../drive.js";
import { eyeOf, flightEase, planFlight, type Flight, type OrbitRates, type OrbitView } from "../flight-path.js";
import type { CameraPose } from "../framing.js";
import {
  enterMap,
  leaveMap,
  lensEstimate,
  lensProjection,
  MAP_LENS_SECONDS,
  MAP_MIN_DISTANCE,
  MapLens,
  mapGroundPoint,
  mapZoom,
  type MapReturn,
  type Orbit,
} from "../map-view.js";
import { clamp, invert, lookAt, multiply, perspective, unprojectRay, type Ray, type Vec3 } from "../math.js";
import {
  chosenTilt,
  DEFAULT_TILT,
  GROUND_MAX_TILT,
  groundReach,
  maxTilt,
  MIN_TILT,
  orbitFrom,
  tiltAt,
  viewTangents,
  zoomStep,
} from "../tilt.js";
import type { OrbitEnd } from "../types.js";

CameraControls.install({ THREE: { Vector2, Vector3, Vector4, Quaternion, Matrix4, Spherical, Box3, Sphere, Raycaster } });

export type InterruptReason = "user" | "superseded" | "disposed";

/** Rejection value of `CityRenderer.frame` when the flight did not arrive. */
export class FlightInterrupted extends Error {
  constructor(readonly reason: InterruptReason) {
    super(`camera flight interrupted (${reason})`);
    this.name = "FlightInterrupted";
  }
}

export interface RigHooks {
  /** A frame is needed. */
  invalidate(): void;
  /** Distance along the ray to the first surface of the city, or null if it hits nothing. */
  surfaceDistance(ray: Ray): number | null;
}

const FLIGHT_SMOOTH_TIME = 0.2; // settles in about 0.8 s
const WHEEL_SMOOTH_TIME = 0.13;
const DRAG_SMOOTH_TIME = 0.1;
const MIN_GAP = 4; // closest approach of the wheel zoom to a surface
const ARRIVAL_SHARE = 0.003; // a flight has arrived when this share of the viewing distance is left
const PAN_THRESHOLD = 3; // pixels a press may move and still be a click
const PAN_REACH = 12; // panning ignores ground points further away than this many camera distances
/** Vertical field of view of the city camera in degrees; the map shows the same ground without perspective. */
export const CAMERA_FOV = 45;
/** The turn to the map and back settles together with the change of the projection. */
const MAP_SMOOTH_TIME = MAP_LENS_SECONDS / 4;
/** The map camera stays this far above the tallest roof, so nothing is cut off however close the map zooms. */
const ROOF_CLEARANCE = 30;
/** A flight passes this far above a roof in its way. */
const FLIGHT_ROOF_ROOM = 6;
/** The slow turn takes this long to reach its speed: it begins where a flight came to rest. */
const ORBIT_EASE_SECONDS = 1.6;
/**
 * The most of the camera's own movement a flight takes over, per second: the ground point by this many viewing
 * distances, the distance by this factor in its logarithm, the angles in radians. More than that was no movement
 * somebody could follow (a view set at once), and going on with it would throw the flight off its way.
 */
const RATE_LIMITS = { target: 3, zoom: 3, angle: 2 } as const;

export class CameraRig {
  readonly camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.5, 5000);
  readonly controls: CameraControls;
  /** False while a benchmark drives the camera. */
  enabled = true;

  private grid: CollisionGrid | null = null;
  private flight: { resolve: () => void; reject: (reason: FlightInterrupted) => void } | null = null;
  /** The path of the flight under way and the share of its time that has passed; null for none, and while the damping of camera-controls finishes one. */
  private route: { flight: Flight; t: number; map: boolean } | null = null;
  private readonly routeView: OrbitView = { target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 };
  private readonly routeEye: Vec3 = [0, 0, 0];
  /** The view of the last frame and what it changed by per second since the one before: a flight that begins goes on from it. */
  private readonly seenView: OrbitView = { target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 };
  private readonly rates: OrbitRates = { target: [0, 0, 0], zoom: 0, polar: 0, azimuth: 0 };
  /** False until a frame has seen the view, and after it was set at once: the next frame then measures no speed. */
  private tracked = false;
  private orbiting: { speed: number; age: number; resolve: (end: OrbitEnd) => void } | null = null;
  /** Pointer input moves nothing (`hold`): the user drags something of the city instead of the view. */
  private held = false;
  private pan: { id: number; x: number; y: number; anchor: [number, number] | null } | null = null;
  private mouseLook: { id: number; x: number; y: number } | null = null;
  private readonly keys = new Drive();
  private readonly p = new Vector3();
  private readonly t = new Vector3();
  private readonly spherical = new Spherical();
  /** Map from above: on or off, the projection on its way there, and the view to return to. */
  private mapOn = false;
  private mapBack: MapReturn | null = null;
  private readonly lens = new MapLens();
  private lensApplied = false;
  private readonly lensMatrix = new Float64Array(16);
  /** Height of the tallest building. */
  private top = 0;
  /**
   * The tilt the user or a flight chose, as it is far from the ground (`tilt.ts`); close to the ground the view
   * is flatter than this. `seenReach` is the distance to the orbit point it was last read at, `seenRadius` the
   * radius of the orbit then: a radius that changed without the rig doing it is a pinch.
   */
  private chosen = DEFAULT_TILT;
  private seenReach = Infinity;
  private seenRadius = Infinity;
  /** The chosen tilt of the view the map from above replaced. */
  private mapChosen = DEFAULT_TILT;
  private autoTilt = true;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: RigHooks,
  ) {
    const c = new CameraControls(this.camera, canvas);
    const A = CameraControls.ACTION;
    c.mouseButtons.left = A.NONE; // own panning, see onPointerMove
    c.mouseButtons.right = A.ROTATE;
    c.mouseButtons.middle = A.ROTATE;
    c.mouseButtons.wheel = A.NONE; // own zoom, see onWheel
    c.touches.one = A.TOUCH_SCREEN_PAN; // moves over the ground instead of lifting the camera
    c.touches.two = A.TOUCH_DOLLY_ROTATE;
    c.touches.three = A.NONE;
    c.dollyToCursor = true;
    c.azimuthRotateSpeed = c.polarRotateSpeed = 0.65;
    c.minPolarAngle = MIN_TILT;
    c.maxPolarAngle = maxTilt(Infinity);
    c.minDistance = MIN_GAP;
    c.smoothTime = FLIGHT_SMOOTH_TIME;
    c.draggingSmoothTime = DRAG_SMOOTH_TIME;
    c.addEventListener("controlstart", this.onControlStart);
    c.addEventListener("control", this.onControl);
    c.addEventListener("transitionstart", hooks.invalidate);
    c.addEventListener("wake", hooks.invalidate);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    this.controls = c;
  }

  /**
   * Limits of the map for a city: orbit point inside the land, distance up to a full overview. `also` is ground
   * outside the land the orbit point may reach as well (the airport, the harbour and the neighbour countries); the
   * overview stays that of the land.
   */
  setWorld(minX: number, minZ: number, maxX: number, maxZ: number, grid: CollisionGrid | null, top = 0, also: ReadonlyArray<{ minX: number; minZ: number; maxX: number; maxZ: number } | null | undefined> = []): void {
    const extent = Math.max(100, maxX - minX, maxZ - minZ);
    const pad = extent * 0.1;
    const box = new Box3(new Vector3(minX - pad, 0, minZ - pad), new Vector3(maxX + pad, 0, maxZ + pad));
    for (const more of also) if (more) box.union(new Box3(new Vector3(more.minX, 0, more.minZ), new Vector3(more.maxX, 0, more.maxZ)));
    this.controls.setBoundary(box);
    this.controls.maxDistance = extent * 3;
    this.grid = grid;
    this.top = top;
  }

  /** Compass direction the camera is heading to (the same as the current one unless it is turning or flying). */
  get azimuth(): number {
    if (this.route && !this.route.map) return this.route.flight.to.azimuth;
    return this.controls.getSpherical(this.spherical, true).theta;
  }

  /** True while a flight (`fly` with a transition) is under way. */
  get flying(): boolean {
    return this.flight !== null;
  }

  /** True while the map from above is on. */
  get map(): boolean {
    return this.mapOn;
  }

  /** 0 = city in perspective … 1 = map; in between while the projection changes. */
  get flatness(): number {
    return this.lens.flatness;
  }

  get minDistance(): number {
    return this.controls.minDistance;
  }

  get maxDistance(): number {
    return this.controls.maxDistance;
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.project();
  }

  setNavigation(fov: number, autoTilt: boolean): void {
    this.camera.fov = clamp(fov, 30, 75);
    this.autoTilt = autoTilt;
    if (!this.mapOn) this.setRightMouse();
    this.readTilt();
    this.project();
  }

  /** Clip planes. The projection is written here, because the map has its own. */
  setClip(near: number, far: number): void {
    this.camera.near = near;
    this.camera.far = far;
    this.project();
  }

  /**
   * Switches between the city and the map from above. The ground point in the centre stays where it is; on the
   * way back the view gets the tilt and compass direction it had before. Returns false if nothing changed.
   */
  setMap(on: boolean, animate: boolean): boolean {
    if (on === this.mapOn) {
      // The same view again, but as a cut: end a change of the projection that is still running.
      if (!animate && this.lens.set(on, false)) {
        this.controls.stop();
        this.applyLens();
        this.hooks.invalidate();
      }
      return false;
    }
    this.endOrbit("superseded");
    this.handOver();
    const c = this.controls;
    const A = CameraControls.ACTION;
    c.smoothTime = MAP_SMOOTH_TIME;
    if (on) {
      const { orbit, back } = enterMap(this.heading(), { minDistance: MIN_GAP, maxDistance: c.maxDistance });
      this.mapOn = true;
      this.mapBack = back;
      this.mapChosen = this.chosen;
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
      const heading = this.heading();
      const distance = clamp(heading.distance, MIN_GAP, c.maxDistance);
      const back = this.mapBack ? { polar: this.autoTilt ? tiltAt(this.mapChosen, distance) : this.mapBack.polar, azimuth: this.mapBack.azimuth } : null;
      const limits = { minDistance: MIN_GAP, maxDistance: c.maxDistance, minPolar: MIN_TILT, maxPolar: this.tiltLimit(distance) };
      const orbit = leaveMap(heading, back, limits, (eye, target) => this.sees(eye, target));
      this.mapOn = false;
      this.setRightMouse();
      c.mouseButtons.middle = A.ROTATE;
      c.touches.two = A.TOUCH_DOLLY_ROTATE;
      c.minPolarAngle = MIN_TILT;
      c.maxPolarAngle = this.tiltLimit(distance);
      c.minDistance = MIN_GAP;
      void c.rotateTo(orbit.azimuth, orbit.polar, animate);
      // The eye is still above the map, so the choice is read from the orbit the view is heading to.
      this.chosen = chosenTilt(orbit.polar, distance);
      this.seenReach = distance;
      this.seenRadius = heading.distance;
    }
    this.lens.set(on, animate);
    if (!animate) {
      this.applyLens();
      this.tracked = false;
    }
    this.hooks.invalidate();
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
    const hit = this.hooks.surfaceDistance({ ox: eye[0], oy: eye[1], oz: eye[2], dx: dx / length, dy: dy / length, dz: dz / length });
    if (hit === null || hit >= length) return true;
    const left = length - hit;
    return (Math.hypot(dx, dz) / length) * left <= Math.max(8, length * 0.12);
  }

  /**
   * Takes the view the camera is heading to as the user's choice of tilt, and sets how flat the view may get at
   * its distance. Called for everything that sets a view except the automatic itself.
   */
  private readTilt(): void {
    if (this.mapOn) return;
    const c = this.controls;
    const s = c.getSpherical(this.spherical, true);
    const reach = this.reachOf(s.phi, s.radius);
    this.chosen = chosenTilt(s.phi, reach);
    this.seenReach = reach;
    this.seenRadius = s.radius;
    // A view that was set flatter than the limit (a restored view) keeps its tilt until the user tilts.
    c.maxPolarAngle = Math.max(this.tiltLimit(reach), Math.min(s.phi, GROUND_MAX_TILT));
  }

  /** The view the camera has in this frame, as an orbit. */
  private viewNow(out: OrbitView): OrbitView {
    const c = this.controls;
    c.getTarget(this.t, false);
    const s = c.getSpherical(this.spherical, false);
    out.target[0] = this.t.x;
    out.target[1] = this.t.y;
    out.target[2] = this.t.z;
    out.distance = s.radius;
    out.polar = s.phi;
    out.azimuth = s.theta;
    return out;
  }

  /**
   * Notes what the view changed by in this frame, per second, for a flight that begins in the next. Nothing where
   * the camera stood, and nothing after the view was set at once.
   */
  private track(deltaSeconds: number, moved: boolean): void {
    const r = this.rates;
    const before = this.seenView;
    const [bx, by, bz, bd, bp, ba] = [before.target[0], before.target[1], before.target[2], before.distance, before.polar, before.azimuth];
    const now = this.viewNow(before);
    if (!this.tracked || !moved || !(deltaSeconds > 0) || !(bd > 0) || !(now.distance > 0)) {
      r.target[0] = r.target[1] = r.target[2] = r.zoom = r.polar = r.azimuth = 0;
      this.tracked = true;
      return;
    }
    const most = RATE_LIMITS.target * now.distance;
    let turned = (now.azimuth - ba) % (2 * Math.PI);
    if (turned > Math.PI) turned -= 2 * Math.PI;
    if (turned < -Math.PI) turned += 2 * Math.PI;
    r.target[0] = clamp((now.target[0] - bx) / deltaSeconds, -most, most);
    r.target[1] = clamp((now.target[1] - by) / deltaSeconds, -most, most);
    r.target[2] = clamp((now.target[2] - bz) / deltaSeconds, -most, most);
    r.zoom = clamp(Math.log(now.distance / bd) / deltaSeconds, -RATE_LIMITS.zoom, RATE_LIMITS.zoom);
    r.polar = clamp((now.polar - bp) / deltaSeconds, -RATE_LIMITS.angle, RATE_LIMITS.angle);
    r.azimuth = clamp(turned / deltaSeconds, -RATE_LIMITS.angle, RATE_LIMITS.angle);
  }

  /** Writes a view of a flight's path as the view of this frame. */
  private writeRoute(view: OrbitView, map: boolean): void {
    const c = this.controls;
    if (map) {
      void c.moveTo(view.target[0], 0, view.target[2], false);
      void c.dollyTo(clamp(view.distance, MAP_MIN_DISTANCE, c.maxDistance), false);
      return;
    }
    const eye = eyeOf(view, this.routeEye);
    void c.setLookAt(eye[0], eye[1], eye[2], view.target[0], view.target[1], view.target[2], false);
  }

  /**
   * Lets the damping of camera-controls finish a flight along a path, for a change that the path cannot follow (the
   * turn to the map and back): the flight is still under way and arrives as a damped one does.
   */
  private handOver(): void {
    const route = this.route;
    if (!route) return;
    this.route = null;
    const to = route.flight.to;
    this.controls.smoothTime = FLIGHT_SMOOTH_TIME;
    if (route.map) {
      void this.controls.moveTo(to.target[0], 0, to.target[2], true);
      void this.controls.dollyTo(clamp(to.distance, MAP_MIN_DISTANCE, this.controls.maxDistance), true);
      return;
    }
    const eye = eyeOf(to, this.routeEye);
    void this.controls.setLookAt(eye[0], eye[1], eye[2], to.target[0], to.target[1], to.target[2], true);
    this.readTilt();
  }

  private tiltLimit(reach: number): number {
    return this.autoTilt ? maxTilt(reach) : GROUND_MAX_TILT;
  }

  /** Distance from the eye the camera is heading to, to the ground point in the centre of its view. */
  private reachOf(tilt: number, radius: number): number {
    const height = this.controls.getPosition(this.p, true).y;
    return height > 0 && tilt < GROUND_MAX_TILT + 0.05 ? groundReach(height, tilt) : radius;
  }

  /** The tilt the user or a flight chose, as it is far from the ground; close to the ground the view is flatter. */
  get chosenTilt(): number {
    return this.chosen;
  }

  /** The orbit the camera is heading to. */
  private heading(): Orbit {
    this.controls.getTarget(this.t, true);
    const s = this.controls.getSpherical(this.spherical, true);
    return { target: [this.t.x, this.t.y, this.t.z], distance: s.radius, polar: s.phi, azimuth: s.theta };
  }

  /**
   * Eye for estimates of sizes on screen (level of detail, labels). Writes it to `out` and returns the factor for
   * `pixelsPerMetre`: with the flat projection of the map everything is as large as seen from far away through a
   * long lens. In the city this is the camera itself and 1.
   */
  sizeEye(out: Vec3): number {
    this.controls.getPosition(this.p, false);
    this.controls.getTarget(this.t, false);
    return lensEstimate([this.p.x, this.p.y, this.p.z], [this.t.x, this.t.y, this.t.z], this.lens.perspective, out);
  }

  /** Ground point in the centre of the screen. */
  centre(): [number, number] {
    this.controls.getTarget(this.t, false);
    return [this.t.x, this.t.z];
  }

  /** Moves the view so that a ground point is in the centre of the screen; distance and direction stay (mini map). */
  lookAtGround(x: number, z: number, transition: boolean): void {
    if (!this.enabled) return;
    this.interrupt("user");
    this.keys.stop();
    this.controls.smoothTime = FLIGHT_SMOOTH_TIME;
    void this.controls.moveTo(x, 0, z, transition);
    this.hooks.invalidate();
  }

  /** Writes the projection: plain perspective in the city, the blend towards orthographic for the map. */
  private project(): void {
    if (this.lensApplied || this.lens.flatness > 0) this.applyLens();
    else this.camera.updateProjectionMatrix();
  }

  /**
   * Position and projection of the camera for the current flatness. camera-controls places the camera on the
   * orbit; for the map it is lifted above the roofs along the view axis, which does not change the image.
   */
  private applyLens(): void {
    const { camera, controls, lens } = this;
    controls.getPosition(this.p, false);
    if (lens.flatness <= 0) {
      if (!this.lensApplied) return;
      this.lensApplied = false;
      camera.position.copy(this.p);
      camera.updateProjectionMatrix();
      return;
    }
    this.lensApplied = true;
    controls.getTarget(this.t, false);
    const q = lens.perspective;
    const focus = Math.max(1e-3, this.p.distanceTo(this.t));
    const eye = focus + (1 - q) * Math.max(0, this.top + ROOF_CLEARANCE - this.p.y);
    camera.position.copy(this.t).addScaledVector(this.p.sub(this.t), eye / focus);
    lensProjection(camera.fov, camera.aspect, camera.near, camera.far, q, focus, eye, this.lensMatrix);
    camera.projectionMatrix.fromArray(this.lensMatrix);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  /** Advances flights, damping and transitions. True if the camera moved. */
  update(deltaSeconds: number): boolean {
    const orbiting = this.orbiting;
    if (orbiting && this.enabled) {
      // The turn comes in softly, so it begins where a flight came to rest without a jerk.
      orbiting.age += deltaSeconds;
      void this.controls.rotate(orbiting.speed * flightEase(orbiting.age / ORBIT_EASE_SECONDS) * deltaSeconds, 0, false);
    }
    const driving = this.enabled && this.applyDrive(deltaSeconds);
    const flattening = this.lens.step(deltaSeconds);
    const route = this.route;
    let arrived = false;
    if (route) {
      route.t = Math.min(1, route.t + deltaSeconds / route.flight.seconds);
      this.writeRoute(route.flight.at(route.t, this.routeView), route.map);
      arrived = route.t >= 1;
    }
    const moved = this.controls.update(deltaSeconds) || driving || flattening || route !== null;
    this.track(deltaSeconds, moved);
    if (arrived && this.route === route) {
      // Where the flight arrives, its tilt is the choice the automatic starts from.
      this.route = null;
      this.readTilt();
      this.arrive();
    } else if (this.flight && !this.route) {
      // Arrived once the remaining way is a fraction of a percent of the viewing distance.
      const tolerance = Math.max(0.02, this.controls.distance * ARRIVAL_SHARE);
      const eyeOff = this.controls.getPosition(this.p, false).distanceTo(this.controls.getPosition(this.t, true));
      const targetOff = this.controls.getTarget(this.p, false).distanceTo(this.controls.getTarget(this.t, true));
      if (!moved || (eyeOff < tolerance && targetOff < tolerance)) this.arrive();
    }
    if (this.lensApplied || this.lens.flatness > 0) this.applyLens();
    return moved;
  }

  /**
   * Moves to the pose; flies if `transition`, along a path from the view the camera has now (`flight-path.ts`).
   * Rejects with `FlightInterrupted` if the flight is cut short. Without `seconds` the flight is as long as its way;
   * with it, it takes that time, and a long way up to `maxSeconds` if given.
   */
  fly(pose: CameraPose, transition: boolean, seconds?: number, keepView = false, maxSeconds?: number): Promise<void> {
    // The speed the camera has, before whatever moves it is ended: the flight goes on from it.
    const rates: OrbitRates | null = transition && this.tracked ? { target: [...this.rates.target], zoom: this.rates.zoom, polar: this.rates.polar, azimuth: this.rates.azimuth } : null;
    this.interrupt("superseded");
    this.keys.stop();
    const c = this.controls;
    const eye: Vec3 = [pose.position[0], pose.position[1], pose.position[2]];
    const [tx, ty, tz] = pose.target;
    c.smoothTime = FLIGHT_SMOOTH_TIME;
    const span = 2 * Math.tan((this.camera.fov * Math.PI) / 360);
    if (this.mapOn) {
      // On the map a pose is a place and a scale; the view stays straight down and north up.
      const distance = clamp(pose.distance, MAP_MIN_DISTANCE, c.maxDistance);
      if (!transition) {
        void c.moveTo(tx, 0, tz, false);
        void c.dollyTo(distance, false);
        this.tracked = false;
        this.hooks.invalidate();
        return Promise.resolve();
      }
      const from = this.viewNow({ target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 });
      const to: OrbitView = { target: [tx, from.target[1], tz], distance, polar: from.polar, azimuth: from.azimuth };
      if (rates) rates.polar = rates.azimuth = rates.target[1] = 0;
      return this.begin(planFlight(from, to, { span, maxDistance: c.maxDistance, rates, seconds, maxSeconds }), true);
    }
    if (this.grid && !keepView) pushOut(this.grid, eye);
    // A flight keeps the tilt of its pose; where it arrives, that tilt is the choice the automatic starts from.
    c.maxPolarAngle = GROUND_MAX_TILT;
    if (!transition) {
      void c.setLookAt(eye[0], eye[1], eye[2], tx, ty, tz, false);
      this.readTilt();
      this.tracked = false;
      this.hooks.invalidate();
      return Promise.resolve();
    }
    const from = this.viewNow({ target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 });
    const [ox, oy, oz] = [eye[0] - tx, eye[1] - ty, eye[2] - tz];
    // The pose as it is asked for: a view from the street may be closer to its point than the wheel would go.
    const distance = Math.max(1e-6, Math.hypot(ox, oy, oz));
    const to: OrbitView = { target: [tx, ty, tz], distance, polar: Math.acos(clamp(oy / distance, -1, 1)), azimuth: Math.hypot(ox, oz) > 1e-9 ? Math.atan2(ox, oz) : from.azimuth };
    const grid = this.grid;
    const flight = planFlight(from, to, {
      span,
      maxDistance: c.maxDistance,
      level: keepView,
      rates,
      seconds,
      maxSeconds,
      clearance: grid ? (x, z) => {
        const roof = roofAt(grid, x, z);
        return roof > 0 ? roof + FLIGHT_ROOF_ROOM : 0;
      } : null,
    });
    // The tilt the flight arrives with is the choice from now on; how flat the view may get is set when it arrives.
    const height = distance * Math.cos(to.polar) + ty;
    this.chosen = chosenTilt(to.polar, height > 0 && to.polar < GROUND_MAX_TILT + 0.05 ? groundReach(height, to.polar) : distance);
    return this.begin(flight, false);
  }

  /** Starts a flight along a path; its first view is that of the next frame. */
  private begin(flight: Flight, map: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.flight = { resolve, reject };
      this.route = { flight, t: 0, map };
      this.hooks.invalidate();
    });
  }

  /** Translates the visible camera and its aim together, as when moving at street level. */
  flyKeepingView(x: number, z: number, transition: boolean, seconds?: number): Promise<void> {
    const [eye, target] = this.pose();
    const dx = x - target[0];
    const dz = z - target[2];
    const { radius, phi, theta } = this.controls.getSpherical(this.spherical, false);
    return this.fly({
      target: [x, target[1], z],
      position: [eye[0] + dx, eye[1], eye[2] + dz],
      distance: radius,
      polar: phi,
      azimuth: theta,
    }, transition, seconds, true);
  }

  private arrive(): void {
    const flight = this.flight;
    if (!flight) return;
    this.flight = null;
    flight.resolve();
  }

  /**
   * Sets the pose directly (benchmark flight, restoring a view). The target need not be on the ground. On the map
   * only the place and the distance count.
   */
  jump(eye: Vec3, target: Vec3): void {
    this.tracked = false;
    // A flight along a path ends here: the camera stays where it is put, and the flight arrives with it.
    this.route = null;
    if (this.mapOn) {
      const distance = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
      void this.controls.moveTo(target[0], 0, target[2], false);
      void this.controls.dollyTo(clamp(distance, MAP_MIN_DISTANCE, this.controls.maxDistance), false);
      return;
    }
    this.controls.maxPolarAngle = GROUND_MAX_TILT;
    void this.controls.setLookAt(eye[0], eye[1], eye[2], target[0], target[1], target[2], false);
    this.readTilt();
    this.tracked = false;
  }

  /** Current pose: [eye, target]. */
  pose(): [Vec3, Vec3] {
    this.controls.getPosition(this.p, false);
    this.controls.getTarget(this.t, false);
    return [
      [this.p.x, this.p.y, this.p.z],
      [this.t.x, this.t.y, this.t.z],
    ];
  }

  /**
   * Keys held for driving, or null once released (the camera glides out). Returns true if a frame is needed.
   */
  drive(input: DriveInput | null): boolean {
    if (!this.enabled) return false;
    if (input) this.interrupt("user");
    this.keys.set(input);
    return this.keys.active;
  }

  /** One frame of driving: move over the ground and turn around the orbit point or the eye. */
  private applyDrive(deltaSeconds: number): boolean {
    if (!this.keys.active) return false;
    const [tangent] = viewTangents(this.camera.fov, 1);
    const { controls } = this;
    // The aim can be far ahead even at street level. Keep street movement at street scale.
    const radius = this.mapOn ? controls.distance : Math.min(controls.distance, Math.max(4, controls.getPosition(this.p, false).y * 3));
    const step = this.keys.step(deltaSeconds, radius * tangent / Math.tan(CAMERA_FOV * Math.PI / 360));
    if (!step) return false;
    if ((step.turn !== 0 || step.tilt !== 0) && !this.mapOn) {
      if (this.autoTilt) {
        void controls.rotate(-step.turn, step.tilt, false);
        if (step.tilt !== 0) this.readTilt();
      } else this.lookFromEye(-step.turn, step.tilt, false);
    }
    if (step.forward !== 0 || step.right !== 0) {
      const [dx, dz] = groundOffset(step, controls.azimuthAngle);
      controls.getTarget(this.t, true);
      void controls.moveTo(this.t.x + dx, this.t.y, this.t.z + dz, false);
    }
    return true;
  }

  /**
   * Turns the camera around the orbit point, one full turn in `secondsPerTurn`, until a flight, a user input or
   * `orbit(null)` ends it. Resolves with what ended it.
   */
  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    this.endOrbit("stopped");
    if (secondsPerTurn === null || !Number.isFinite(secondsPerTurn) || secondsPerTurn === 0) return Promise.resolve("stopped");
    if (this.mapOn) return Promise.resolve("stopped"); // a map does not turn
    return new Promise<OrbitEnd>((resolve) => {
      this.orbiting = { speed: (2 * Math.PI) / secondsPerTurn, age: 0, resolve };
      this.hooks.invalidate();
    });
  }

  private endOrbit(end: OrbitEnd): void {
    const orbiting = this.orbiting;
    if (!orbiting) return;
    this.orbiting = null;
    orbiting.resolve(end);
  }

  /**
   * While held, mouse, pen and fingers do not move the camera (`CityRenderer.holdCamera`): a pan or a turn under
   * way ends where it is, and none begins. Keys, the wheel and flights go on as before.
   */
  hold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    if (!on) {
      this.controls.enabled = this.enabled;
      return;
    }
    const pan = this.pan;
    if (pan?.anchor && this.canvas.hasPointerCapture(pan.id)) this.canvas.releasePointerCapture(pan.id);
    this.pan = null;
    this.releaseMouseLook();
    // camera-controls ends its own drag (a turn, a finger that pans) and takes no new one. Switched off it hands
    // the gestures of a finger back to the browser; they stay with the canvas.
    this.controls.enabled = false;
    this.canvas.style.touchAction = "none";
  }

  get holding(): boolean {
    return this.held;
  }

  interrupt(reason: InterruptReason): void {
    this.endOrbit(reason === "disposed" ? "stopped" : reason);
    const flight = this.flight;
    if (!flight) return;
    this.flight = null;
    const route = this.route;
    this.route = null;
    if (reason !== "superseded") this.controls.stop();
    // A flight along a path ends where it is: that view, and its tilt, are what the camera has now.
    if (route && !route.map) this.readTilt();
    flight.reject(new FlightInterrupted(reason));
  }

  dispose(): void {
    this.interrupt("disposed");
    this.keys.stop();
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.controls.dispose();
  }

  /** Ray through a pointer position, for the pose the camera is heading to. */
  private pointerRay(clientX: number, clientY: number): Ray {
    const { controls, camera } = this;
    controls.getPosition(this.p, true);
    controls.getTarget(this.t, true);
    const eye: Vec3 = [this.p.x, this.p.y, this.p.z];
    const rect = this.canvas.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
    const viewProjection = multiply(perspective(camera.fov, camera.aspect, camera.near, camera.far), lookAt(eye, [this.t.x, this.t.y, this.t.z]));
    const ray = unprojectRay(invert(viewProjection), ndcX, ndcY);
    ray.ox = eye[0];
    ray.oy = eye[1];
    ray.oz = eye[2];
    return ray;
  }

  /** Ground point under the pointer on the map, for the place and scale the map is heading to. */
  private mapPoint(clientX: number, clientY: number): [number, number] {
    const { controls, camera } = this;
    controls.getTarget(this.t, true);
    const distance = controls.getSpherical(this.spherical, true).radius;
    const rect = this.canvas.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
    return mapGroundPoint([this.t.x, 0, this.t.z], distance, camera.fov, camera.aspect, ndcX, ndcY);
  }

  /** Where a pointer ray meets the ground, or null towards the horizon. */
  private groundPoint(clientX: number, clientY: number): [number, number] | null {
    if (this.mapOn) return this.mapPoint(clientX, clientY);
    const ray = this.pointerRay(clientX, clientY);
    if (ray.dy > -1e-3) return null;
    const reach = -ray.oy / ray.dy;
    if (reach > this.controls.distance * PAN_REACH) return null;
    return [ray.ox + ray.dx * reach, ray.oz + ray.dz * reach];
  }

  // Panning with the primary button: the ground point that was grabbed stays under the pointer.
  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.interrupt("user");
    if (e.button === 2 && e.pointerType === "mouse" && !this.autoTilt && !this.mapOn && !this.held) {
      this.canvas.setPointerCapture(e.pointerId);
      this.mouseLook = { id: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0 || e.pointerType === "touch" || this.held) return;
    this.pan ={ id: e.pointerId, x: e.clientX, y: e.clientY, anchor: null };
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const look = this.mouseLook;
    if (look?.id === e.pointerId && this.enabled && !this.mapOn && !this.autoTilt) {
      const speed = (this.camera.fov * Math.PI) / (180 * Math.max(1, this.canvas.clientHeight));
      this.lookFromEye((look.x - e.clientX) * speed, (look.y - e.clientY) * speed, true);
      look.x = e.clientX;
      look.y = e.clientY;
      this.hooks.invalidate();
      return;
    }
    const pan = this.pan;
    if (!pan || e.pointerId !== pan.id || !this.enabled) return;
    if (!pan.anchor) {
      if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) < PAN_THRESHOLD) return; // still a click
      pan.anchor = this.groundPoint(pan.x, pan.y);
      if (!pan.anchor) return;
      this.canvas.setPointerCapture(e.pointerId);
    }
    const now = this.groundPoint(e.clientX, e.clientY);
    if (!now) return;
    this.controls.getTarget(this.t, true);
    void this.controls.moveTo(this.t.x + pan.anchor[0] - now[0], this.t.y, this.t.z + pan.anchor[1] - now[1], false);
    this.hooks.invalidate();
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (this.mouseLook?.id === e.pointerId) this.releaseMouseLook();
    if (this.pan?.id !== e.pointerId) return;
    if (this.pan.anchor && this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    this.pan = null;
  };

  private setRightMouse(): void {
    this.releaseMouseLook();
    this.controls.mouseButtons.right = this.autoTilt ? CameraControls.ACTION.ROTATE : CameraControls.ACTION.NONE;
  }

  private releaseMouseLook(): void {
    const look = this.mouseLook;
    if (look && this.canvas.hasPointerCapture(look.id)) this.canvas.releasePointerCapture(look.id);
    this.mouseLook = null;
  }

  /** In manual mode the eye stays put while the aim changes. */
  private lookFromEye(yaw: number, pitch: number, smooth: boolean): void {
    const controls = this.controls;
    const { theta, phi } = controls.getSpherical(this.spherical, true);
    const { x, y, z } = controls.getPosition(this.p, true);
    const tilt = clamp(phi + pitch, MIN_TILT, GROUND_MAX_TILT);
    const { target } = orbitFrom([x, y, z], tilt, theta + yaw);
    if (smooth) controls.smoothTime = DRAG_SMOOTH_TIME;
    void controls.setLookAt(x, y, z, ...target, smooth);
    this.readTilt();
  }

  private readonly onControlStart = (): void => {
    this.interrupt("user");
    this.hooks.invalidate();
  };

  /**
   * camera-controls moved the view for the user: a drag that turns and tilts, or two fingers that pinch, turn and
   * tilt. A tilt is the user's choice. A pinch changes the distance, and the view takes the tilt that belongs to
   * the new one.
   */
  private readonly onControl = (): void => {
    this.hooks.invalidate();
    if (this.mapOn || !this.enabled) return;
    if (!this.autoTilt) return this.readTilt();
    const c = this.controls;
    const s = c.getSpherical(this.spherical, true);
    if (Math.abs(s.radius - this.seenRadius) <= 1e-4 * s.radius) return this.readTilt();
    // What the fingers tilted counts at the distance they started from.
    this.chosen = chosenTilt(s.phi, this.seenReach);
    const reach = this.reachOf(s.phi, s.radius);
    const wanted = tiltAt(this.chosen, reach);
    c.maxPolarAngle = Math.max(wanted, maxTilt(reach));
    if (Math.abs(wanted - s.phi) > 1e-5) void c.rotatePolarTo(wanted, true);
    this.seenReach = reach;
    this.seenRadius = s.radius;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.enabled) return;
    this.interrupt("user");
    const { controls } = this;
    const delta = clamp(e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1), -400, 400);
    let scale = Math.exp(delta * 0.001 * (e.shiftKey ? 2 : 1)); // < 1 zooms in

    if (this.mapOn) {
      // The map changes its scale around the ground point under the pointer.
      const ground = this.mapPoint(e.clientX, e.clientY);
      const distance = controls.getSpherical(this.spherical, true).radius;
      const next = mapZoom([this.t.x, 0, this.t.z], distance, ground, scale, { maxDistance: controls.maxDistance });
      if (next.distance === distance) return;
      controls.smoothTime = WHEEL_SMOOTH_TIME;
      void controls.moveTo(next.target[0], 0, next.target[2], true);
      void controls.dollyTo(next.distance, true);
      this.hooks.invalidate();
      return;
    }

    // Work from the pose the camera is heading to, so quick wheel steps add up.
    const ray = this.pointerRay(e.clientX, e.clientY);
    const eye: Vec3 = [this.p.x, this.p.y, this.p.z];
    const heading = controls.getSpherical(this.spherical, true);
    const azimuth = heading.theta;

    let distance = this.hooks.surfaceDistance(ray);
    if (distance === null) distance = ray.dy < -1e-4 ? -eye[1] / ray.dy : Math.max(20, eye[1] * 3);
    distance = Math.min(distance, controls.maxDistance);

    if (scale < 1) scale = distance > MIN_GAP ? Math.max(scale, MIN_GAP / distance) : 1;
    if (scale === 1) return; // as close as the zoom goes
    // The eye moves along the pointer ray, and the view takes the tilt of its new distance: flatter towards the
    // ground, steeper away from it (`tilt.ts`). What is under the pointer stays there.
    const rect = this.canvas.getBoundingClientRect();
    const pose = zoomStep({
      eye,
      tilt: heading.phi,
      azimuth,
      chosen: this.chosen,
      fixedTilt: !this.autoTilt,
      ndcX: ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      ndcY: 1 - ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2,
      tangents: viewTangents(this.camera.fov, this.camera.aspect),
      reach: distance,
      scale,
    });
    if (pose.distance > controls.maxDistance && scale > 1) return; // already at the widest overview
    controls.smoothTime = WHEEL_SMOOTH_TIME;
    controls.maxPolarAngle = Math.max(pose.tilt, this.tiltLimit(pose.distance));
    void controls.setLookAt(pose.eye[0], pose.eye[1], pose.eye[2], pose.target[0], 0, pose.target[2], true);
    // Keep the user's choice for the next zoom step.
    this.seenReach = pose.distance;
    this.seenRadius = pose.distance;
    this.hooks.invalidate();
  };
}
