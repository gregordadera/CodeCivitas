/**
 * The flights of the camera of the 3D city (`flight-path.ts`): one line from the view the camera has to the one it is
 * sent to, begun with the speed the camera had, written frame by frame, ended by whatever interrupts it; and a pose
 * set directly.
 */

import { pushOut, roofAt } from "../../collision.js";
import { eyeOf, planFlight, type Flight, type OrbitRates, type OrbitView } from "../../flight-path.js";
import type { CameraPose } from "../../framing.js";
import { MAP_MIN_DISTANCE } from "../../map-view.js";
import { clamp, type Vec3 } from "../../math.js";
import { chosenTilt, GROUND_MAX_TILT, groundReach } from "../../tilt.js";
import { type InterruptReason, FlightInterrupted, FLIGHT_SMOOTH_TIME } from "./common.js";
import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

/** A flight passes this far above a roof in its way. */
const FLIGHT_ROOF_ROOM = 6;

/**
 * The most of the camera's own movement a flight takes over, per second: the ground point by this many viewing
 * distances, the distance by this factor in its logarithm, the angles in radians. More than that was no movement
 * somebody could follow (a view set at once), and going on with it would throw the flight off its way.
 */
const RATE_LIMITS = { target: 3, zoom: 3, angle: 2 } as const;

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigFlightsHost = Pick<
  RigHost,
  | "endOrbit"
  | "pose"
  | "readTilt"
>;

/** Flights along a path. */
export class RigFlights {
  private readonly routeEye: Vec3 = [0, 0, 0];
  /** The view of the last frame and what it changed by per second since the one before: a flight that begins goes on from it. */
  private readonly seenView: OrbitView = { target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 };
  private readonly rates: OrbitRates = { target: [0, 0, 0], zoom: 0, polar: 0, azimuth: 0 };

  constructor(
    private readonly st: RigState,
    private readonly host: RigFlightsHost,
  ) {}

  get flying(): boolean {
    return this.st.flight !== null;
  }

  /** The view the camera has in this frame, as an orbit. */
  private viewNow(out: OrbitView): OrbitView {
    const c = this.st.controls;
    c.getTarget(this.st.t, false);
    const s = c.getSpherical(this.st.spherical, false);
    out.target[0] = this.st.t.x;
    out.target[1] = this.st.t.y;
    out.target[2] = this.st.t.z;
    out.distance = s.radius;
    out.polar = s.phi;
    out.azimuth = s.theta;
    return out;
  }

  /**
   * Notes what the view changed by in this frame, per second, for a flight that begins in the next. Nothing where
   * the camera stood, and nothing after the view was set at once.
   */
  track(deltaSeconds: number, moved: boolean): void {
    const r = this.rates;
    const before = this.seenView;
    const [bx, by, bz, bd, bp, ba] = [before.target[0], before.target[1], before.target[2], before.distance, before.polar, before.azimuth];
    const now = this.viewNow(before);
    if (!this.st.tracked || !moved || !(deltaSeconds > 0) || !(bd > 0) || !(now.distance > 0)) {
      r.target[0] = r.target[1] = r.target[2] = r.zoom = r.polar = r.azimuth = 0;
      this.st.tracked = true;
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
  writeRoute(view: OrbitView, map: boolean): void {
    const c = this.st.controls;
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
  handOver(): void {
    const route = this.st.route;
    if (!route) return;
    this.st.route = null;
    const to = route.flight.to;
    this.st.controls.smoothTime = FLIGHT_SMOOTH_TIME;
    if (route.map) {
      void this.st.controls.moveTo(to.target[0], 0, to.target[2], true);
      void this.st.controls.dollyTo(clamp(to.distance, MAP_MIN_DISTANCE, this.st.controls.maxDistance), true);
      return;
    }
    const eye = eyeOf(to, this.routeEye);
    void this.st.controls.setLookAt(eye[0], eye[1], eye[2], to.target[0], to.target[1], to.target[2], true);
    this.host.readTilt();
  }

  fly(pose: CameraPose, transition: boolean, seconds?: number, keepView = false, maxSeconds?: number): Promise<void> {
    // The speed the camera has, before whatever moves it is ended: the flight goes on from it.
    const rates: OrbitRates | null = transition && this.st.tracked ? { target: [...this.rates.target], zoom: this.rates.zoom, polar: this.rates.polar, azimuth: this.rates.azimuth } : null;
    this.interrupt("superseded");
    this.st.keys.stop();
    const c = this.st.controls;
    const eye: Vec3 = [pose.position[0], pose.position[1], pose.position[2]];
    const [tx, ty, tz] = pose.target;
    c.smoothTime = FLIGHT_SMOOTH_TIME;
    const span = 2 * Math.tan((this.st.camera.fov * Math.PI) / 360);
    if (this.st.mapOn) {
      // On the map a pose is a place and a scale; the view stays straight down and north up.
      const distance = clamp(pose.distance, MAP_MIN_DISTANCE, c.maxDistance);
      if (!transition) {
        void c.moveTo(tx, 0, tz, false);
        void c.dollyTo(distance, false);
        this.st.tracked = false;
        this.st.hooks.invalidate();
        return Promise.resolve();
      }
      const from = this.viewNow({ target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 });
      const to: OrbitView = { target: [tx, from.target[1], tz], distance, polar: from.polar, azimuth: from.azimuth };
      if (rates) rates.polar = rates.azimuth = rates.target[1] = 0;
      return this.begin(planFlight(from, to, { span, maxDistance: c.maxDistance, rates, seconds, maxSeconds }), true);
    }
    if (this.st.grid && !keepView) pushOut(this.st.grid, eye);
    // A flight keeps the tilt of its pose; where it arrives, that tilt is the choice the automatic starts from.
    c.maxPolarAngle = GROUND_MAX_TILT;
    if (!transition) {
      void c.setLookAt(eye[0], eye[1], eye[2], tx, ty, tz, false);
      this.host.readTilt();
      this.st.tracked = false;
      this.st.hooks.invalidate();
      return Promise.resolve();
    }
    const from = this.viewNow({ target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 });
    const [ox, oy, oz] = [eye[0] - tx, eye[1] - ty, eye[2] - tz];
    // The pose as it is asked for: a view from the street may be closer to its point than the wheel would go.
    const distance = Math.max(1e-6, Math.hypot(ox, oy, oz));
    const to: OrbitView = { target: [tx, ty, tz], distance, polar: Math.acos(clamp(oy / distance, -1, 1)), azimuth: Math.hypot(ox, oz) > 1e-9 ? Math.atan2(ox, oz) : from.azimuth };
    const grid = this.st.grid;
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
    this.st.chosen = chosenTilt(to.polar, height > 0 && to.polar < GROUND_MAX_TILT + 0.05 ? groundReach(height, to.polar) : distance);
    return this.begin(flight, false);
  }

  /** Starts a flight along a path; its first view is that of the next frame. */
  private begin(flight: Flight, map: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.st.flight = { resolve, reject };
      this.st.route = { flight, t: 0, map };
      this.st.hooks.invalidate();
    });
  }

  flyKeepingView(x: number, z: number, transition: boolean, seconds?: number): Promise<void> {
    const [eye, target] = this.host.pose();
    const dx = x - target[0];
    const dz = z - target[2];
    const { radius, phi, theta } = this.st.controls.getSpherical(this.st.spherical, false);
    return this.fly({
      target: [x, target[1], z],
      position: [eye[0] + dx, eye[1], eye[2] + dz],
      distance: radius,
      polar: phi,
      azimuth: theta,
    }, transition, seconds, true);
  }

  arrive(): void {
    const flight = this.st.flight;
    if (!flight) return;
    this.st.flight = null;
    flight.resolve();
  }

  jump(eye: Vec3, target: Vec3): void {
    this.st.tracked = false;
    // A flight along a path ends here: the camera stays where it is put, and the flight arrives with it.
    this.st.route = null;
    if (this.st.mapOn) {
      const distance = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
      void this.st.controls.moveTo(target[0], 0, target[2], false);
      void this.st.controls.dollyTo(clamp(distance, MAP_MIN_DISTANCE, this.st.controls.maxDistance), false);
      return;
    }
    this.st.controls.maxPolarAngle = GROUND_MAX_TILT;
    void this.st.controls.setLookAt(eye[0], eye[1], eye[2], target[0], target[1], target[2], false);
    this.host.readTilt();
    this.st.tracked = false;
  }

  interrupt(reason: InterruptReason): void {
    this.host.endOrbit(reason === "disposed" ? "stopped" : reason);
    const flight = this.st.flight;
    if (!flight) return;
    this.st.flight = null;
    const route = this.st.route;
    this.st.route = null;
    if (reason !== "superseded") this.st.controls.stop();
    // A flight along a path ends where it is: that view, and its tilt, are what the camera has now.
    if (route && !route.map) this.host.readTilt();
    flight.reject(new FlightInterrupted(reason));
  }
}
