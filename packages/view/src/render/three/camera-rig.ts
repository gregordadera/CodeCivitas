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

import type CameraControls from "camera-controls";
import type { PerspectiveCamera } from "three";
import type { CollisionGrid } from "../collision.js";
import type { DriveInput } from "../drive.js";
import type { CameraPose } from "../framing.js";
import type { Vec3 } from "../math.js";
import type { OrbitEnd } from "../types.js";
import type { InterruptReason, RigHooks } from "./camera-rig/common.js";
import { RigPlace } from "./camera-rig/place.js";
import { RigProjection } from "./camera-rig/projection.js";
import { RigTilt } from "./camera-rig/tilt.js";
import { RigFlights } from "./camera-rig/flights.js";
import { RigSteer } from "./camera-rig/steer.js";
import { RigInput } from "./camera-rig/input.js";
import { RigFrame } from "./camera-rig/frame.js";
import { RigLifetime } from "./camera-rig/lifetime.js";
import { RigState } from "./camera-rig/state.js";
import { makeHost, type RigParts } from "./camera-rig/wiring.js";

export { type InterruptReason, FlightInterrupted, type RigHooks, CAMERA_FOV } from "./camera-rig/common.js";

export class CameraRig {
  readonly camera: PerspectiveCamera;
  readonly controls: CameraControls;
  /** False while a benchmark drives the camera. */
  enabled = true;

  /** What the parts share (`camera-rig/state.ts`). */
  private readonly st: RigState;
  private readonly place: RigPlace;
  private readonly projection: RigProjection;
  private readonly tilt: RigTilt;
  private readonly flights: RigFlights;
  private readonly steer: RigSteer;
  private readonly input: RigInput;
  private readonly frame: RigFrame;
  private readonly lifetime: RigLifetime;

  constructor(canvas: HTMLCanvasElement, hooks: RigHooks) {
    const parts = {} as RigParts;
    const host = makeHost(this, parts);
    this.st = new RigState(canvas, hooks);
    this.camera = this.st.camera;
    this.controls = this.st.controls;
    this.place = parts.place = new RigPlace(this.st, host);
    this.projection = parts.projection = new RigProjection(this.st, host);
    this.tilt = parts.tilt = new RigTilt(this.st, host);
    this.flights = parts.flights = new RigFlights(this.st, host);
    this.steer = parts.steer = new RigSteer(this.st, host);
    this.input = parts.input = new RigInput(this.st, host);
    this.frame = parts.frame = new RigFrame(this.st, host);
    this.lifetime = parts.lifetime = new RigLifetime(this.st, host);
    this.lifetime.listen();
  }

  /**
   * Limits of the map for a city: orbit point inside the land, distance up to a full overview. `also` is ground
   * outside the land the orbit point may reach as well (the airport, the harbour and the neighbour countries); the
   * overview stays that of the land.
   */
  setWorld(minX: number, minZ: number, maxX: number, maxZ: number, grid: CollisionGrid | null, top = 0, also: ReadonlyArray<{ minX: number; minZ: number; maxX: number; maxZ: number } | null | undefined> = []): void {
    this.place.setWorld(minX, minZ, maxX, maxZ, grid, top, also);
  }

  /** Compass direction the camera is heading to (the same as the current one unless it is turning or flying). */
  get azimuth(): number {
    return this.place.azimuth;
  }

  /** True while a flight (`fly` with a transition) is under way. */
  get flying(): boolean {
    return this.flights.flying;
  }

  /** True while the map from above is on. */
  get map(): boolean {
    return this.projection.map;
  }

  /** 0 = city in perspective … 1 = map; in between while the projection changes. */
  get flatness(): number {
    return this.projection.flatness;
  }

  get minDistance(): number {
    return this.place.minDistance;
  }

  get maxDistance(): number {
    return this.place.maxDistance;
  }

  resize(width: number, height: number): void {
    this.projection.resize(width, height);
  }

  setNavigation(fov: number, autoTilt: boolean): void {
    this.tilt.setNavigation(fov, autoTilt);
  }

  /** Clip planes. The projection is written here, because the map has its own. */
  setClip(near: number, far: number): void {
    this.projection.setClip(near, far);
  }

  /**
   * Switches between the city and the map from above. The ground point in the centre stays where it is; on the
   * way back the view gets the tilt and compass direction it had before. Returns false if nothing changed.
   */
  setMap(on: boolean, animate: boolean): boolean {
    return this.projection.setMap(on, animate);
  }

  /** The tilt the user or a flight chose, as it is far from the ground; close to the ground the view is flatter. */
  get chosenTilt(): number {
    return this.tilt.chosenTilt;
  }

  /**
   * Eye for estimates of sizes on screen (level of detail, labels). Writes it to `out` and returns the factor for
   * `pixelsPerMetre`: with the flat projection of the map everything is as large as seen from far away through a
   * long lens. In the city this is the camera itself and 1.
   */
  sizeEye(out: Vec3): number {
    return this.projection.sizeEye(out);
  }

  /** Ground point in the centre of the screen. */
  centre(): [number, number] {
    return this.place.centre();
  }

  /** Moves the view so that a ground point is in the centre of the screen; distance and direction stay (mini map). */
  lookAtGround(x: number, z: number, transition: boolean): void {
    this.place.lookAtGround(x, z, transition);
  }

  /** Advances flights, damping and transitions. True if the camera moved. */
  update(deltaSeconds: number): boolean {
    return this.frame.update(deltaSeconds);
  }

  /**
   * Moves to the pose; flies if `transition`, along a path from the view the camera has now (`flight-path.ts`).
   * Rejects with `FlightInterrupted` if the flight is cut short. Without `seconds` the flight is as long as its way;
   * with it, it takes that time, and a long way up to `maxSeconds` if given.
   */
  fly(pose: CameraPose, transition: boolean, seconds?: number, keepView = false, maxSeconds?: number): Promise<void> {
    return this.flights.fly(pose, transition, seconds, keepView, maxSeconds);
  }

  /** Translates the visible camera and its aim together, as when moving at street level. */
  flyKeepingView(x: number, z: number, transition: boolean, seconds?: number): Promise<void> {
    return this.flights.flyKeepingView(x, z, transition, seconds);
  }

  /**
   * Sets the pose directly (benchmark flight, restoring a view). The target need not be on the ground. On the map
   * only the place and the distance count.
   */
  jump(eye: Vec3, target: Vec3): void {
    this.flights.jump(eye, target);
  }

  /** Current pose: [eye, target]. */
  pose(): [Vec3, Vec3] {
    return this.place.pose();
  }

  /**
   * Keys held for driving, or null once released (the camera glides out). Returns true if a frame is needed.
   */
  drive(input: DriveInput | null): boolean {
    return this.steer.drive(input);
  }

  /**
   * Turns the camera around the orbit point, one full turn in `secondsPerTurn`, until a flight, a user input or
   * `orbit(null)` ends it. Resolves with what ended it.
   */
  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    return this.steer.orbit(secondsPerTurn);
  }

  /**
   * While held, mouse, pen and fingers do not move the camera (`CityRenderer.holdCamera`): a pan or a turn under
   * way ends where it is, and none begins. Keys, the wheel and flights go on as before.
   */
  hold(on: boolean): void {
    this.input.hold(on);
  }

  get holding(): boolean {
    return this.input.holding;
  }

  interrupt(reason: InterruptReason): void {
    this.flights.interrupt(reason);
  }

  dispose(): void {
    this.lifetime.dispose();
  }
}
