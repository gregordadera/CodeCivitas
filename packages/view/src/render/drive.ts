/**
 * Driving the camera with the keyboard: `W A S D` or the arrow keys move over the ground, `Q`/`E` turn,
 * `PageUp`/`PageDown` tilt, Shift is faster. No DOM and no three.js here, so it is tested in Node; the camera rig
 * applies the steps.
 *
 * Keys are read by their position (`KeyboardEvent.code`), so `W A S D` lie under the same fingers on QWERTZ and
 * AZERTY. The speed follows the distance to the orbit point: fast over the whole land, slow between buildings.
 */

/** What the held keys ask for, each -1..1. */
export interface DriveInput {
  /** +1 forward, -1 back. */
  forward: number;
  /** +1 right, -1 left. */
  right: number;
  /** +1 turns the view to the right, -1 to the left. */
  turn: number;
  /** +1 tilts the view up, towards the horizon, -1 down, towards the ground. Missing: no tilting. */
  tilt?: number;
  fast: boolean;
}

/**
 * One step for the rig: metres in the ground plane along the view and to its right, radians to turn, and radians
 * to tilt (positive: flatter).
 */
export interface DriveStep {
  forward: number;
  right: number;
  turn: number;
  tilt: number;
}

type Axis = "forward" | "right" | "turn" | "tilt";

const KEYS: Readonly<Record<string, readonly [axis: Axis, sign: 1 | -1]>> = {
  KeyW: ["forward", 1],
  ArrowUp: ["forward", 1],
  KeyS: ["forward", -1],
  ArrowDown: ["forward", -1],
  KeyD: ["right", 1],
  ArrowRight: ["right", 1],
  KeyA: ["right", -1],
  ArrowLeft: ["right", -1],
  KeyE: ["turn", 1],
  KeyQ: ["turn", -1],
  PageUp: ["tilt", 1],
  PageDown: ["tilt", -1],
};

/** True for a key that turns or tilts the view: the map from above, which keeps north up and looks straight down, ignores it. */
export function isViewKey(code: string): boolean {
  const axis = KEYS[code]?.[0];
  return axis === "turn" || axis === "tilt";
}

/** True for a key that drives the camera (by `KeyboardEvent.code`). */
export function isDriveKey(code: string): boolean {
  return code in KEYS;
}

/** Input of the held keys; null if none drives. Opposite keys cancel out. */
export function driveInput(held: Iterable<string>, fast: boolean): DriveInput | null {
  const input: Required<DriveInput> = { forward: 0, right: 0, turn: 0, tilt: 0, fast };
  const seen = new Set<string>();
  let any = false;
  for (const code of held) {
    const key = KEYS[code];
    // ArrowUp and KeyW together are not twice as fast.
    if (!key || seen.has(key.join())) continue;
    seen.add(key.join());
    input[key[0]] += key[1];
    any = true;
  }
  return any ? input : null;
}

/** Share of the viewing distance used as cruising speed. */
export const DRIVE_SPEED = 0.35;
/** Factor with Shift. */
export const DRIVE_FAST = 2;
/** Radians per second for `Q`/`E`. */
export const DRIVE_TURN = 0.75;
/** Radians per second for `PageUp`/`PageDown` (from the overview tilt to the flattest view in about a second). */
export const DRIVE_TILT = 0.7;
/** Slowest cruising speed in metres per second, independent of the tight ground-view scale. */
export const DRIVE_CRUISE_MIN = 8;
/** Share of the viewing distance used while setting off precisely. */
const START_SPEED = 0.12;
/** Slowest setting-off speed, so a tap still moves right above the ground. */
const START_SPEED_MIN = 0.45;
/** A held key starts opening the throttle after this many seconds. */
const THROTTLE_DELAY = 0.16;
/** Seconds from the end of the precise start to full cruising speed. */
const THROTTLE_TIME = 0.84;
/** Time constants in seconds. */
const ACCELERATION = 0.12;
const REVERSING = 0.075;
const BRAKING = 0.055;

/**
 * Smooth motion from the held keys: the velocity follows the input with a short ease, so a tap moves a little and
 * releasing a key glides out instead of stopping dead.
 */
export class Drive {
  private velocity = { forward: 0, right: 0, turn: 0, tilt: 0 };
  private input: DriveInput | null = null;
  private heldSeconds = 0;

  set(input: DriveInput | null): void {
    const previous = this.input;
    if (!input || !previous || previous.forward * input.forward + previous.right * input.right <= 0) {
      this.heldSeconds = 0;
    }
    this.input = input;
  }

  /** True while the camera still moves (keys held or gliding out). */
  get active(): boolean {
    const v = this.velocity;
    return this.input !== null || Math.abs(v.forward) + Math.abs(v.right) > 0.02 || Math.abs(v.turn) + Math.abs(v.tilt) > 1e-4;
  }

  /** Stops at once (flight, benchmark, lost focus). */
  stop(): void {
    this.input = null;
    this.heldSeconds = 0;
    this.velocity = { forward: 0, right: 0, turn: 0, tilt: 0 };
  }

  /**
   * Advances by `dt` seconds at `distance` metres from the orbit point. Returns the step, or null when the camera
   * stands. Diagonal moves are not faster than straight ones.
   */
  step(dt: number, distance: number): DriveStep | null {
    if (!this.active || dt <= 0) return null;
    const input = this.input;
    let forward = input?.forward ?? 0;
    let right = input?.right ?? 0;
    const length = Math.hypot(forward, right);
    if (length > 1) {
      forward /= length;
      right /= length;
    }
    const moving = length > 0;
    this.heldSeconds = moving ? this.heldSeconds + dt : 0;
    const startSpeed = Math.max(START_SPEED_MIN, distance * START_SPEED);
    const cruiseSpeed = Math.max(DRIVE_CRUISE_MIN, distance * DRIVE_SPEED);
    // Sample the changing throttle in the middle of the frame. This avoids a systematic advantage for low frame
    // rates while keeping the exponential velocity integration exact for the sampled target.
    const throttleTime = Math.min(1, Math.max(0, (this.heldSeconds - dt / 2 - THROTTLE_DELAY) / THROTTLE_TIME));
    const throttle = throttleTime * throttleTime * (3 - 2 * throttleTime);
    const speed = startSpeed + (cruiseSpeed - startSpeed) * throttle;
    const turnSpeed = DRIVE_TURN * (input?.fast ? 2 : 1);
    const v = this.velocity;
    const fast = input?.fast ? DRIVE_FAST : 1;
    const targetForward = forward * speed * fast;
    const targetRight = right * speed * fast;
    const opposing = v.forward * targetForward + v.right * targetRight < 0;
    const translationK = 1 - Math.exp(-dt / (!moving ? BRAKING : opposing ? REVERSING : ACCELERATION));
    const viewK = 1 - Math.exp(-dt / (input ? ACCELERATION : BRAKING));
    v.forward += (targetForward - v.forward) * translationK;
    v.right += (targetRight - v.right) * translationK;
    v.turn += ((input?.turn ?? 0) * turnSpeed - v.turn) * viewK;
    v.tilt += ((input?.tilt ?? 0) * DRIVE_TILT * (input?.fast ? 2 : 1) - v.tilt) * viewK;
    if (!input && !this.active) {
      this.stop();
      return null;
    }
    return { forward: v.forward * dt, right: v.right * dt, turn: v.turn * dt, tilt: v.tilt * dt };
  }
}

/**
 * Ground offset of a step for a camera at `azimuth` (camera-controls: the eye sits at
 * target + (sin a, ·, cos a) · r, so the view points along (-sin a, -cos a)).
 */
export function groundOffset(step: Pick<DriveStep, "forward" | "right">, azimuth: number): [dx: number, dz: number] {
  const s = Math.sin(azimuth);
  const c = Math.cos(azimuth);
  // forward = (-s, -c), right = (c, -s)
  return [-s * step.forward + c * step.right, -c * step.forward - s * step.right];
}
