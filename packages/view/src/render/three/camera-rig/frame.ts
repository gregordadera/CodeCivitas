/**
 * One frame of the camera of the 3D city: the slow turn, driving, the projection, a flight along its path, the damping
 * of camera-controls, and whether a flight has arrived.
 */

import { flightEase, type OrbitView } from "../../flight-path.js";
import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

const ARRIVAL_SHARE = 0.003; // a flight has arrived when this share of the viewing distance is left

/** The slow turn takes this long to reach its speed: it begins where a flight came to rest. */
const ORBIT_EASE_SECONDS = 1.6;

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigFrameHost = Pick<
  RigHost,
  | "applyDrive"
  | "applyLens"
  | "arrive"
  | "enabled"
  | "readTilt"
  | "track"
  | "writeRoute"
>;

/** One frame of the camera. */
export class RigFrame {
  private readonly routeView: OrbitView = { target: [0, 0, 0], distance: 0, polar: 0, azimuth: 0 };

  constructor(
    private readonly st: RigState,
    private readonly host: RigFrameHost,
  ) {}

  update(deltaSeconds: number): boolean {
    const orbiting = this.st.orbiting;
    if (orbiting && this.host.enabled) {
      // The turn comes in softly, so it begins where a flight came to rest without a jerk.
      orbiting.age += deltaSeconds;
      void this.st.controls.rotate(orbiting.speed * flightEase(orbiting.age / ORBIT_EASE_SECONDS) * deltaSeconds, 0, false);
    }
    const driving = this.host.enabled && this.host.applyDrive(deltaSeconds);
    const flattening = this.st.lens.step(deltaSeconds);
    const route = this.st.route;
    let arrived = false;
    if (route) {
      route.t = Math.min(1, route.t + deltaSeconds / route.flight.seconds);
      this.host.writeRoute(route.flight.at(route.t, this.routeView), route.map);
      arrived = route.t >= 1;
    }
    const moved = this.st.controls.update(deltaSeconds) || driving || flattening || route !== null;
    this.host.track(deltaSeconds, moved);
    if (arrived && this.st.route === route) {
      // Where the flight arrives, its tilt is the choice the automatic starts from.
      this.st.route = null;
      this.host.readTilt();
      this.host.arrive();
    } else if (this.st.flight && !this.st.route) {
      // Arrived once the remaining way is a fraction of a percent of the viewing distance.
      const tolerance = Math.max(0.02, this.st.controls.distance * ARRIVAL_SHARE);
      const eyeOff = this.st.controls.getPosition(this.st.p, false).distanceTo(this.st.controls.getPosition(this.st.t, true));
      const targetOff = this.st.controls.getTarget(this.st.p, false).distanceTo(this.st.controls.getTarget(this.st.t, true));
      if (!moved || (eyeOff < tolerance && targetOff < tolerance)) this.host.arrive();
    }
    if (this.st.lensApplied || this.st.lens.flatness > 0) this.host.applyLens();
    return moved;
  }
}
