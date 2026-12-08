/**
 * What the camera of the 3D city (`../camera-rig.ts`) and more than one of its parts use: why a flight ended, the hooks
 * into the renderer, and the constants they share.
 */

import type { Ray } from "../../math.js";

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

export const FLIGHT_SMOOTH_TIME = 0.2; // settles in about 0.8 s

export const DRAG_SMOOTH_TIME = 0.1;
export const MIN_GAP = 4; // closest approach of the wheel zoom to a surface

/** Vertical field of view of the city camera in degrees; the map shows the same ground without perspective. */
export const CAMERA_FOV = 45;
