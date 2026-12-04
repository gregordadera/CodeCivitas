/**
 * Map from above: the same city seen straight down, north up, without perspective. Pure logic, no DOM
 * and no three.js; the camera rig applies it.
 *
 * The map is not a second camera. It is the map camera of the city with two things changed:
 *
 * - the orbit looks straight down with north up (polar angle 0, azimuth a multiple of a full turn), and
 * - the projection is orthographic, so footprints stay footprints at the edge of the screen and no facade shows.
 *
 * Between the two views the projection is blended (`lensProjection`): the same image as a camera that moves back
 * while its field of view narrows, so the ground in the centre of the screen keeps its size and only the lean of
 * the buildings fades. At the end the eye is infinitely far away, which is the orthographic projection.
 *
 * The scale of the map is the distance of the orbit: it shows the ground that the perspective camera would show
 * at that distance. Zooming, framing and the limits of the camera therefore work the same in both views.
 */

import type { CameraDistance } from "@codecivitas/core";
import type { CityIndex } from "./city-index.js";
import {
  ancestorAtLevel,
  boxOfNodes,
  defaultDistance,
  MIN_SIZE,
  SCREEN_SHARE,
  type CameraPose,
  type FrameView,
} from "./framing.js";
import { clamp, orbitPosition, type GroundBox, type Vec3 } from "./math.js";

/** Closest zoom of the map as orbit distance in metres (about 20 m of ground from top to bottom). */
export const MAP_MIN_DISTANCE = 24;
/** Tilt after leaving the map if the view before was (almost) straight down, so the city reads as 3D again. */
export const MAP_RETURN_POLAR = 0.5;
/** Time of the change between the two projections in seconds. */
export const MAP_LENS_SECONDS = 0.55;
/** Size estimates treat the eye of the map as this many times further away than the orbit (instead of infinitely). */
const ESTIMATE_MAX = 64;
/** Steepest tilt the way back uses to look over buildings that stand in the way, and the step towards it. */
const CLEAR_POLAR = 0.25;
const CLEAR_STEP = 0.15;
/** A building framed on the map takes this share of the half screen: a plan shows a building with its block. */
const MAP_BUILDING_SHARE = 0.3;

/**
 * Projection between perspective (`perspective` = 1) and orthographic (0), column-major like `perspective()`.
 *
 * The image is that of a camera on the view axis at `focus / perspective` from the orbit point whose field of
 * view shows the same ground there. `focus` is the distance from the orbit point that sets the scale, `eye`
 * the distance of the real camera from it (they differ when the camera is lifted above the roofs; the image does
 * not depend on it, only the clip planes do). With `perspective` = 1 and `eye` = `focus` this is `perspective()`.
 */
export function lensProjection(
  fovYDeg: number,
  aspect: number,
  near: number,
  far: number,
  perspective: number,
  focus: number,
  eye: number = focus,
  out: Float64Array = new Float64Array(16),
): Float64Array {
  const q = clamp(perspective, 0, 1);
  const f = 1 / Math.tan((fovYDeg * Math.PI) / 360);
  // w = -q·z + c: the depth as seen from the eye that has moved back.
  const c = focus - q * eye;
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = -(q * (near + far) + 2 * c) / (far - near);
  out[11] = -q;
  out[14] = (-2 * q * near * far - c * (far + near)) / (far - near);
  out[15] = c;
  return out;
}

/** Share of perspective for a flatness of 0 (city) to 1 (map): the lean of the buildings fades evenly. */
export function perspectiveShare(flatness: number): number {
  const t = clamp(flatness, 0, 1);
  return 1 - t * t * (3 - 2 * t);
}

/**
 * Eye for estimates of sizes on screen (level of detail, labels): with a flattened projection everything is as
 * large as if the eye stood further back with a longer lens. Returns the factor for `pixelsPerMetre` and writes
 * the eye to `out`.
 */
export function lensEstimate(eye: Vec3, target: Vec3, perspective: number, out: Vec3): number {
  const k = Math.min(ESTIMATE_MAX, 1 / Math.max(1e-6, perspective));
  out[0] = target[0] + (eye[0] - target[0]) * k;
  out[1] = target[1] + (eye[1] - target[1]) * k;
  out[2] = target[2] + (eye[2] - target[2]) * k;
  return k;
}

/** The flatness of the projection over time: 0 = city, 1 = map. */
export class MapLens {
  private value = 0;
  private goal = 0;

  /** 0 = city in perspective … 1 = map. */
  get flatness(): number {
    return this.value;
  }

  get perspective(): number {
    return perspectiveShare(this.value);
  }

  get moving(): boolean {
    return this.value !== this.goal;
  }

  /** Heads for the map or the city; `animate: false` is a cut. Returns true if anything changed. */
  set(map: boolean, animate: boolean): boolean {
    const goal = map ? 1 : 0;
    if (goal === this.goal && (animate || this.value === goal)) return false;
    this.goal = goal;
    if (!animate) this.value = goal;
    return true;
  }

  /** Advances by `dt` seconds. True while the projection still changes. */
  step(dt: number, seconds: number = MAP_LENS_SECONDS): boolean {
    if (this.value === this.goal) return false;
    const d = seconds > 0 ? Math.max(0, dt) / seconds : 1;
    this.value = this.goal > this.value ? Math.min(this.goal, this.value + d) : Math.max(this.goal, this.value - d);
    return true;
  }
}

/** Orbit of the map camera: ground point in the centre of the screen, distance, tilt and compass direction. */
export interface Orbit {
  target: Vec3;
  distance: number;
  /** Radians from the vertical, 0 looks straight down. */
  polar: number;
  /** Radians, 0 = north is up. */
  azimuth: number;
}

/** What the map remembers of the view it replaced, to return to it. */
export interface MapReturn {
  polar: number;
  azimuth: number;
}

export interface MapLimits {
  minDistance?: number;
  maxDistance?: number;
}

/** The azimuth with north up that is nearest to `azimuth`, so the turn to the map is never more than half a turn. */
export function northAzimuth(azimuth: number): number {
  return Math.round(azimuth / (2 * Math.PI)) * 2 * Math.PI;
}

/**
 * From the city to the map: the ground point in the centre stays where it is and keeps its size, the view turns
 * north and tilts straight down. `back` is what `leaveMap` needs to return.
 */
export function enterMap(orbit: Orbit, limits: MapLimits = {}): { orbit: Orbit; back: MapReturn } {
  const distance = clamp(orbit.distance, Math.max(MAP_MIN_DISTANCE, limits.minDistance ?? 0), limits.maxDistance ?? Infinity);
  return {
    orbit: { target: [orbit.target[0], 0, orbit.target[2]], distance, polar: 0, azimuth: northAzimuth(orbit.azimuth) },
    back: { polar: orbit.polar, azimuth: orbit.azimuth },
  };
}

/**
 * From the map back to the city: over the place the map showed last, at the same scale, with the tilt and the
 * compass direction of the view before the map.
 *
 * The map can be zoomed in further than a camera between tall buildings can follow. `sees(eye, target)` says
 * whether the place is visible from an eye position; if it is not, the view tilts steeper, step by step, until it
 * looks over what stands in the way.
 */
export function leaveMap(
  orbit: Orbit,
  back: MapReturn | null,
  limits: MapLimits & { minPolar?: number; maxPolar?: number } = {},
  sees?: (eye: Vec3, target: Vec3) => boolean,
): Orbit {
  const remembered = back?.polar ?? MAP_RETURN_POLAR;
  let polar = clamp(remembered < 0.3 ? MAP_RETURN_POLAR : remembered, limits.minPolar ?? 0, limits.maxPolar ?? Math.PI / 2);
  // The compass direction of before, by the shorter way round from north.
  const from = northAzimuth(orbit.azimuth);
  const want = back?.azimuth ?? from;
  const azimuth = from + (want - northAzimuth(want));
  const target: Vec3 = [orbit.target[0], 0, orbit.target[2]];
  const distance = clamp(orbit.distance, limits.minDistance ?? 0, limits.maxDistance ?? Infinity);
  if (sees) {
    while (polar > CLEAR_POLAR && !sees(orbitPosition(target, distance, polar, azimuth), target)) polar = Math.max(CLEAR_POLAR, polar - CLEAR_STEP);
  }
  return { target, distance, polar, azimuth };
}

/** Half the ground the map shows at an orbit distance: [east-west, north-south] in metres. */
export function mapHalfExtent(distance: number, fovYDeg: number, aspect: number): [number, number] {
  const halfZ = distance * Math.tan((fovYDeg * Math.PI) / 360);
  return [halfZ * aspect, halfZ];
}

/** Ground point under a point of the screen (normalised device coordinates) on the map. */
export function mapGroundPoint(target: Vec3, distance: number, fovYDeg: number, aspect: number, ndcX: number, ndcY: number): [number, number] {
  const [halfX, halfZ] = mapHalfExtent(distance, fovYDeg, aspect);
  // North is up: screen right is east (+x), screen up is north (-z).
  return [target[0] + ndcX * halfX, target[2] - ndcY * halfZ];
}

/**
 * Zoom of the map by `scale` (< 1 zooms in) that keeps the ground point `ground` under the pointer. Returns the
 * new centre and distance; at a limit of the distance the centre moves only as far as the zoom really went.
 */
export function mapZoom(
  target: Vec3,
  distance: number,
  ground: readonly [number, number],
  scale: number,
  limits: MapLimits = {},
): { target: Vec3; distance: number } {
  const next = clamp(distance * scale, Math.max(MAP_MIN_DISTANCE, limits.minDistance ?? 0), limits.maxDistance ?? Infinity);
  const k = distance > 0 ? next / distance : 1;
  return { target: [ground[0] + (target[0] - ground[0]) * k, 0, ground[1] + (target[2] - ground[1]) * k], distance: next };
}

/** Orbit distance at which the map shows the whole box, with the margin of the level. */
export function mapPoseForBox(box: GroundBox, level: CameraDistance, view: FrameView): CameraPose {
  const limit = level === "building" ? MAP_BUILDING_SHARE : SCREEN_SHARE[level];
  const halfW = Math.max(box.maxX - box.minX, MIN_SIZE[level]) / 2;
  const halfD = Math.max(box.maxZ - box.minZ, MIN_SIZE[level]) / 2;
  const tan = Math.tan((view.fovY * Math.PI) / 360);
  // The free area of the screen (panels over the canvas): the box fits into it, its middle into its middle.
  const free = view.free ?? { x0: -1, x1: 1, y0: -1, y1: 1 };
  const shareX = Math.max(1e-3, (free.x1 - free.x0) / 2);
  const shareY = Math.max(1e-3, (free.y1 - free.y0) / 2);
  const fit = Math.max(halfD / shareY, halfW / shareX / Math.max(1e-6, view.aspect)) / (limit * tan);
  const distance = clamp(fit, Math.max(MAP_MIN_DISTANCE, view.minDistance ?? 0), view.maxDistance ?? Infinity);
  const halfZ = distance * tan;
  const halfX = halfZ * view.aspect;
  // North up: the screen x runs with the world x, the screen y against the world z.
  const target: Vec3 = [(box.minX + box.maxX) / 2 - ((free.x0 + free.x1) / 2) * halfX, 0, (box.minZ + box.maxZ) / 2 + ((free.y0 + free.y1) / 2) * halfZ];
  return { target, position: [target[0], distance, target[2]], distance, polar: 0, azimuth: northAzimuth(view.azimuth) };
}

/** "Frame these nodes" on the map: like `framePose`, seen from above. */
export function mapFramePose(index: CityIndex, nodes: readonly number[], distance: CameraDistance | undefined, view: FrameView): CameraPose {
  const level = distance ?? defaultDistance(index, nodes);
  const framed = nodes.length === 0 || level === "land" ? [0] : nodes.map((i) => ancestorAtLevel(index, i, level));
  return mapPoseForBox(boxOfNodes(index, framed), level, view);
}
