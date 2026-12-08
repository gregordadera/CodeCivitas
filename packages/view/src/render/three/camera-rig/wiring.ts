/**
 * The one object that implements `RigHost` (`host.ts`): every member handed on to the part of the camera that owns it,
 * read when it is used. The rig fills `RigParts` as it makes its parts, so a part may be made after the host it is given.
 */

import type { RigHost } from "./host.js";
import type { RigPlace } from "./place.js";
import type { RigProjection } from "./projection.js";
import type { RigTilt } from "./tilt.js";
import type { RigFlights } from "./flights.js";
import type { RigSteer } from "./steer.js";
import type { RigInput } from "./input.js";
import type { RigFrame } from "./frame.js";
import type { RigLifetime } from "./lifetime.js";

/** The parts of the camera. */
export interface RigParts {
  place: RigPlace;
  projection: RigProjection;
  tilt: RigTilt;
  flights: RigFlights;
  steer: RigSteer;
  input: RigInput;
  frame: RigFrame;
  lifetime: RigLifetime;
}

/** What the parts read of the rig itself: `enabled`. */
export type RigSwitch = Pick<RigHost, "enabled">;

/** The host of the parts: every member handed on to its owner, read when it is used (`host.ts`). */
export function makeHost(r: RigSwitch, p: RigParts): RigHost {
  return {
    // the rig itself
    get enabled() { return r.enabled; },
    // place.ts
    heading: (...a) => p.place.heading(...a),
    pose: (...a) => p.place.pose(...a),
    // projection.ts
    applyLens: (...a) => p.projection.applyLens(...a),
    project: (...a) => p.projection.project(...a),
    // tilt.ts
    lookFromEye: (...a) => p.tilt.lookFromEye(...a),
    get onControl() { return p.tilt.onControl; },
    readTilt: (...a) => p.tilt.readTilt(...a),
    tiltLimit: (...a) => p.tilt.tiltLimit(...a),
    // flights.ts
    arrive: (...a) => p.flights.arrive(...a),
    handOver: (...a) => p.flights.handOver(...a),
    interrupt: (...a) => p.flights.interrupt(...a),
    track: (...a) => p.flights.track(...a),
    writeRoute: (...a) => p.flights.writeRoute(...a),
    // steer.ts
    applyDrive: (...a) => p.steer.applyDrive(...a),
    endOrbit: (...a) => p.steer.endOrbit(...a),
    // input.ts
    get onControlStart() { return p.input.onControlStart; },
    get onPointerDown() { return p.input.onPointerDown; },
    get onPointerMove() { return p.input.onPointerMove; },
    get onPointerUp() { return p.input.onPointerUp; },
    get onWheel() { return p.input.onWheel; },
    setRightMouse: (...a) => p.input.setRightMouse(...a),
  };
}
