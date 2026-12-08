/**
 * What the camera of the 3D city (`../camera-rig.ts`) and its parts share: the camera and its controls, the flight under
 * way, the map from above, the chosen tilt, and the vectors they compute with. A field that one part alone uses lives
 * in that part.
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
import type { CollisionGrid } from "../../collision.js";
import { Drive } from "../../drive.js";
import type { Flight } from "../../flight-path.js";
import { MapLens } from "../../map-view.js";
import { DEFAULT_TILT, maxTilt, MIN_TILT } from "../../tilt.js";
import type { OrbitEnd } from "../../types.js";
import {
  type FlightInterrupted,
  type RigHooks,
  FLIGHT_SMOOTH_TIME,
  DRAG_SMOOTH_TIME,
  MIN_GAP,
  CAMERA_FOV,
} from "./common.js";

CameraControls.install({ THREE: { Vector2, Vector3, Vector4, Quaternion, Matrix4, Spherical, Box3, Sphere, Raycaster } });

/** What the rig and its parts share. */
export class RigState {
  readonly camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.5, 5000);
  readonly controls: CameraControls;

  grid: CollisionGrid | null = null;
  flight: { resolve: () => void; reject: (reason: FlightInterrupted) => void } | null = null;
  /** The path of the flight under way and the share of its time that has passed; null for none, and while the damping of camera-controls finishes one. */
  route: { flight: Flight; t: number; map: boolean } | null = null;
  /** False until a frame has seen the view, and after it was set at once: the next frame then measures no speed. */
  tracked = false;
  orbiting: { speed: number; age: number; resolve: (end: OrbitEnd) => void } | null = null;
  readonly keys = new Drive();
  readonly p = new Vector3();
  readonly t = new Vector3();
  readonly spherical = new Spherical();
  /** Map from above: on or off, the projection on its way there, and the view to return to. */
  mapOn = false;
  readonly lens = new MapLens();
  lensApplied = false;
  /** Height of the tallest building. */
  top = 0;
  /**
   * The tilt the user or a flight chose, as it is far from the ground (`tilt.ts`); close to the ground the view
   * is flatter than this. `seenReach` is the distance to the orbit point it was last read at, `seenRadius` the
   * radius of the orbit then: a radius that changed without the rig doing it is a pinch.
   */
  chosen = DEFAULT_TILT;
  seenReach = Infinity;
  seenRadius = Infinity;
  autoTilt = true;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly hooks: RigHooks,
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
    this.controls = c;
  }
}
