/**
 * What moves the camera of the 3D city without a pointer: keys held for driving (`drive.ts`) and the slow turn around
 * the orbit point.
 */

import { groundOffset, type DriveInput } from "../../drive.js";
import { viewTangents } from "../../tilt.js";
import type { OrbitEnd } from "../../types.js";
import { CAMERA_FOV } from "./common.js";
import type { RigHost } from "./host.js";
import type { RigState } from "./state.js";

/** What this part reads and calls of the rig and its other parts (`host.ts`). */
export type RigSteerHost = Pick<
  RigHost,
  | "enabled"
  | "interrupt"
  | "lookFromEye"
  | "readTilt"
>;

/** Driving from the keyboard and the slow turn. */
export class RigSteer {
  constructor(
    private readonly st: RigState,
    private readonly host: RigSteerHost,
  ) {}

  drive(input: DriveInput | null): boolean {
    if (!this.host.enabled) return false;
    if (input) this.host.interrupt("user");
    this.st.keys.set(input);
    return this.st.keys.active;
  }

  /** One frame of driving: move over the ground and turn around the orbit point or the eye. */
  applyDrive(deltaSeconds: number): boolean {
    if (!this.st.keys.active) return false;
    const [tangent] = viewTangents(this.st.camera.fov, 1);
    const { controls } = this.st;
    // The aim can be far ahead even at street level. Keep street movement at street scale.
    const radius = this.st.mapOn ? controls.distance : Math.min(controls.distance, Math.max(4, controls.getPosition(this.st.p, false).y * 3));
    const step = this.st.keys.step(deltaSeconds, radius * tangent / Math.tan(CAMERA_FOV * Math.PI / 360));
    if (!step) return false;
    if ((step.turn !== 0 || step.tilt !== 0) && !this.st.mapOn) {
      if (this.st.autoTilt) {
        void controls.rotate(-step.turn, step.tilt, false);
        if (step.tilt !== 0) this.host.readTilt();
      } else this.host.lookFromEye(-step.turn, step.tilt, false);
    }
    if (step.forward !== 0 || step.right !== 0) {
      const [dx, dz] = groundOffset(step, controls.azimuthAngle);
      controls.getTarget(this.st.t, true);
      void controls.moveTo(this.st.t.x + dx, this.st.t.y, this.st.t.z + dz, false);
    }
    return true;
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    this.endOrbit("stopped");
    if (secondsPerTurn === null || !Number.isFinite(secondsPerTurn) || secondsPerTurn === 0) return Promise.resolve("stopped");
    if (this.st.mapOn) return Promise.resolve("stopped"); // a map does not turn
    return new Promise<OrbitEnd>((resolve) => {
      this.st.orbiting = { speed: (2 * Math.PI) / secondsPerTurn, age: 0, resolve };
      this.st.hooks.invalidate();
    });
  }

  endOrbit(end: OrbitEnd): void {
    const orbiting = this.st.orbiting;
    if (!orbiting) return;
    this.st.orbiting = null;
    orbiting.resolve(end);
  }
}
