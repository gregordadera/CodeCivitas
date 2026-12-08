/**
 * What the parts of the camera of the 3D city (`../camera-rig.ts`) call of each other, and the switch of the rig they
 * read. Every part names the members it needs as a `Pick` of `RigHost`; `wiring.ts` makes the one object that
 * implements them, each member handed on to the part that owns it. So the parts import none of each other.
 */

import type { OrbitView } from "../../flight-path.js";
import type { Orbit } from "../../map-view.js";
import type { Vec3 } from "../../math.js";
import type { OrbitEnd } from "../../types.js";
import type { InterruptReason } from "./common.js";

/** The members of the rig and its parts that another part calls or reads. */
export interface RigHost {
  // --- `CameraRig` itself (`../camera-rig.ts`): false while a benchmark drives the camera ---
  readonly enabled: boolean;

  // --- `place.ts` ---
  heading(): Orbit;
  pose(): [Vec3, Vec3];

  // --- `projection.ts` ---
  applyLens(): void;
  project(): void;

  // --- `tilt.ts` ---
  lookFromEye(yaw: number, pitch: number, smooth: boolean): void;
  readonly onControl: () => void;
  readTilt(): void;
  tiltLimit(reach: number): number;

  // --- `flights.ts` ---
  arrive(): void;
  handOver(): void;
  interrupt(reason: InterruptReason): void;
  track(deltaSeconds: number, moved: boolean): void;
  writeRoute(view: OrbitView, map: boolean): void;

  // --- `steer.ts` ---
  applyDrive(deltaSeconds: number): boolean;
  endOrbit(end: OrbitEnd): void;

  // --- `input.ts` ---
  readonly onControlStart: () => void;
  readonly onPointerDown: (e: PointerEvent) => void;
  readonly onPointerMove: (e: PointerEvent) => void;
  readonly onPointerUp: (e: PointerEvent) => void;
  readonly onWheel: (e: WheelEvent) => void;
  setRightMouse(): void;
}
