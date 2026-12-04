/**
 * Tilt of the map camera: how flat it looks, by hand and by itself. Pure logic, no DOM and no three.js;
 * the camera rig applies it.
 *
 * The camera orbits a point on the ground. Its tilt is the angle from the vertical: 0 looks straight down, a
 * quarter turn would look along the ground. Far away the view is the one the user or a flight chose. Close to the
 * ground it turns flatter by itself, towards the way one stands in a street and looks ahead; zooming out turns it
 * steeper again.
 *
 * - **An offset, not a fixed tilt.** What is remembered is the *chosen* tilt: the tilt the view would have far from
 *   the ground. Close to the ground the automatic adds to it (`tiltAt`). Whenever the user tilts, or a flight
 *   arrives, the chosen tilt is read back from what is on screen (`chosenTilt`), so nothing moves at that moment
 *   and the choice holds from then on, at every distance.
 * - **By distance, not by time.** The tilt is a function of the distance to the orbit point (and with it of the
 *   height of the eye, `eyeHeight`), so it changes only while the camera moves anyway. Nothing is animated.
 * - **Never past the horizon, never below eye level.** `maxTilt` is the flattest view at a distance: a little
 *   flatter close to the ground than far from it, and never so flat that the eye would sink below
 *   `MIN_EYE_HEIGHT`.
 *
 * Why the distance and not the height is the variable: at a given distance the height follows from the tilt, so a
 * rule by height would feed back into itself (flatter means lower means flatter), and for flat views that has no
 * stable answer. By distance every tilt has exactly one height, and the height falls whenever the distance does.
 */

import { clamp, type Vec3 } from "./math.js";

/** Steepest view: almost straight down. Radians from the vertical. */
export const MIN_TILT = 0.02;
/** Flattest view far from the ground: never look up from below the horizon. */
export const MAX_TILT = Math.PI * 0.46;
/** Flattest view close to the ground, where the horizon belongs into the picture: 85.5°. */
export const GROUND_MAX_TILT = Math.PI * 0.475;
/** From this distance to the orbit point on the view turns flatter. At the usual tilt the eye is then 60 m up. */
export const TILT_FAR = 80;
/** At this distance the automatic has added all it adds. At 78° the eye is then 3 m up: street level. */
export const TILT_NEAR = 14;
/** What the automatic adds at street level, in radians (38°): the overview tilt of 40° becomes 78°. */
export const GROUND_LIFT = 0.66;
/** The eye never sinks below this height above the ground, in metres. */
export const MIN_EYE_HEIGHT = 1.5;
/** Tilt of the overview, the view a new window starts with. */
export const DEFAULT_TILT = 0.7;
/**
 * Zooming keeps the point under the pointer in its place while the view tilts, by turning around that point. Far
 * points near the horizon would swing the eye by many metres for one degree, so the turn is around a point at
 * most this many eye heights away.
 */
const PIVOT_REACH = 3;

/** Share of the ground lift at a distance to the orbit point: 0 far away … 1 at street level, soft at both ends. */
export function groundShare(distance: number): number {
  if (!(distance < TILT_FAR)) return 0;
  if (distance <= TILT_NEAR) return 1;
  const t = Math.log(TILT_FAR / distance) / Math.log(TILT_FAR / TILT_NEAR);
  return t * t * (3 - 2 * t);
}

/** Flattest tilt at a distance to the orbit point. Always below a quarter turn. */
export function maxTilt(distance: number): number {
  const horizon = MAX_TILT + groundShare(distance) * (GROUND_MAX_TILT - MAX_TILT);
  const floor = distance > MIN_EYE_HEIGHT ? Math.acos(MIN_EYE_HEIGHT / distance) : 0;
  return Math.max(MIN_TILT, Math.min(horizon, floor));
}

/** The tilt at a distance to the orbit point for a chosen tilt: the choice plus what the ground adds. */
export function tiltAt(chosen: number, distance: number): number {
  return clamp(chosen + groundShare(distance) * GROUND_LIFT, MIN_TILT, maxTilt(distance));
}

/**
 * The chosen tilt behind a view: what `tiltAt` needs to give this tilt at this distance. It may lie outside the
 * range of real tilts (a steep look down at street level is "steeper than straight down" far away); it is kept
 * as it is, so the view comes back when the camera returns to that distance.
 */
export function chosenTilt(tilt: number, distance: number): number {
  return clamp(tilt, MIN_TILT, GROUND_MAX_TILT) - groundShare(distance) * GROUND_LIFT;
}

/** Height of the eye above the ground at a distance to the orbit point, for a chosen tilt. */
export function eyeHeight(chosen: number, distance: number): number {
  return distance * Math.cos(tiltAt(chosen, distance));
}

/**
 * The tilt at a height of the eye above the ground, for a chosen tilt: the inverse of `eyeHeight`. The height
 * falls with the distance, so there is one answer; at and below `MIN_EYE_HEIGHT` it is the flattest view the
 * automatic reaches there.
 */
export function tiltAtHeight(chosen: number, height: number): number {
  // At eye level many distances share the height; the farthest of them has the flattest view.
  const wanted = Math.max(height, MIN_EYE_HEIGHT) + 1e-9;
  let lo = MIN_EYE_HEIGHT;
  let hi = Math.max(TILT_FAR * 4, height * 100);
  if (eyeHeight(chosen, hi) <= wanted) return tiltAt(chosen, hi);
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (eyeHeight(chosen, mid) <= wanted) lo = mid;
    else hi = mid;
  }
  return tiltAt(chosen, lo);
}

/** Half the field of view as tangents: [to the side, up]. */
export function viewTangents(fovYDeg: number, aspect: number): [number, number] {
  const up = Math.tan((fovYDeg * Math.PI) / 360);
  return [up * aspect, up];
}

/**
 * Direction of the ray through a point of the screen (normalised device coordinates) for a camera with this tilt
 * and compass direction (camera-controls: the eye sits at target + (sin t · sin a, cos t, sin t · cos a) · r).
 */
export function screenRay(tilt: number, azimuth: number, ndcX: number, ndcY: number, tangents: readonly [number, number], out: Vec3 = [0, 0, 0]): Vec3 {
  const st = Math.sin(tilt);
  const ct = Math.cos(tilt);
  const sa = Math.sin(azimuth);
  const ca = Math.cos(azimuth);
  const x = ndcX * tangents[0];
  const y = ndcY * tangents[1];
  // forward = -(st·sa, ct, st·ca), right = (ca, 0, -sa), up = (-sa·ct, st, -ca·ct)
  const dx = -st * sa + x * ca - y * sa * ct;
  const dy = -ct + y * st;
  const dz = -st * ca - x * sa - y * ca * ct;
  const length = Math.hypot(dx, dy, dz) || 1;
  out[0] = dx / length;
  out[1] = dy / length;
  out[2] = dz / length;
  return out;
}

export interface ZoomRequest {
  /** Eye of the view the camera is heading to, with its tilt and compass direction. */
  eye: Vec3;
  tilt: number;
  azimuth: number;
  /** The chosen tilt (`chosenTilt`). */
  chosen: number;
  /** Keep the user's camera angle while zooming. */
  fixedTilt?: boolean;
  /** Pointer in normalised device coordinates, and the field of view (`viewTangents`). */
  ndcX: number;
  ndcY: number;
  tangents: readonly [number, number];
  /** Distance along the pointer ray to what is under the pointer. */
  reach: number;
  /** Factor for that distance: below 1 zooms in. */
  scale: number;
}

export interface ZoomResult {
  eye: Vec3;
  /** New orbit point: where the view direction meets the ground. */
  target: Vec3;
  tilt: number;
  /** Distance from the eye to the orbit point. */
  distance: number;
}

/**
 * One step of the wheel: the eye moves along the pointer ray, and the view takes the tilt that belongs to the new
 * height of the eye (`tiltAtHeight`), so the same place always shows the same tilt, whichever way the wheel came.
 * The tilt changes by turning around the point under the pointer, so that point stays where it is on screen (for
 * far points near the horizon: around a nearer point on the same ray, see `PIVOT_REACH`). The caller keeps the eye
 * out of buildings afterwards and calls `orbitFrom` for the final orbit point.
 */
export function zoomStep(request: ZoomRequest): ZoomResult {
  const { eye, tilt, azimuth, chosen, ndcX, ndcY, tangents, reach, scale } = request;
  const ray = screenRay(tilt, azimuth, ndcX, ndcY, tangents);
  const step = reach * (1 - scale);
  const moved: Vec3 = [eye[0] + ray[0] * step, Math.max(MIN_EYE_HEIGHT, eye[1] + ray[1] * step), eye[2] + ray[2] * step];
  if (request.fixedTilt) return orbitFrom(moved, tilt, azimuth);
  const next: Vec3 = [moved[0], moved[1], moved[2]];
  const pivot = Math.min(reach * scale, PIVOT_REACH * moved[1]);
  const turned: Vec3 = [0, 0, 0];
  let wanted = tilt;
  // Turning around the pivot changes the height of the eye a little, and the tilt belongs to the height: a few
  // rounds settle the two.
  for (let round = 0; round < 4; round++) {
    const before = wanted;
    wanted = tiltAtHeight(chosen, next[1]);
    if (Math.abs(wanted - tilt) <= 1e-6) wanted = tilt;
    screenRay(wanted, azimuth, ndcX, ndcY, tangents, turned);
    next[0] = moved[0] + (ray[0] - turned[0]) * pivot;
    next[1] = Math.max(MIN_EYE_HEIGHT, moved[1] + (ray[1] - turned[1]) * pivot);
    next[2] = moved[2] + (ray[2] - turned[2]) * pivot;
    if (Math.abs(wanted - before) <= 1e-6) break;
  }
  return orbitFrom(next, wanted, azimuth);
}

/** Distance from an eye at a height to the ground point in the centre of a view with this tilt. */
export function groundReach(height: number, tilt: number): number {
  return Math.max(0, height) / Math.max(1e-3, Math.cos(tilt));
}

/** The orbit of an eye that looks along a tilt and compass direction: its ground point and the distance to it. */
export function orbitFrom(eye: Vec3, tilt: number, azimuth: number): ZoomResult {
  const distance = groundReach(eye[1], tilt);
  const flat = distance * Math.sin(tilt);
  return { eye, target: [eye[0] - Math.sin(azimuth) * flat, 0, eye[2] - Math.cos(azimuth) * flat], tilt, distance };
}
