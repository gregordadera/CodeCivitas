/**
 * Turns a semantic camera request ("frame these nodes, at this distance") into a camera pose.
 *
 * The camera is a map camera: it orbits a point on the ground (y = 0), which is always the centre of the
 * screen. A pose is that ground point plus distance, tilt (polar angle) and compass direction (azimuth).
 * The compass direction is kept from the current view, so a flight never spins the map. The framed box
 * is centred on screen at half its height, so tall buildings do not stick out at the top.
 */

import { NodeKind, type CameraDistance } from "@codecivitas/core";
import { roofTop } from "./building-shape.js";
import type { CityIndex } from "./city-index.js";
import {
  clamp,
  lookAt,
  multiply,
  orbitPosition,
  perspective,
  project,
  type GroundBox,
  type Mat4,
  type Ray,
  type Vec3,
} from "./math.js";
import { pickRay } from "./pick.js";

export interface FrameView {
  /** Vertical field of view in degrees. */
  fovY: number;
  /** Viewport width / height. */
  aspect: number;
  /** Current compass direction of the camera in radians (0 = north is up). */
  azimuth: number;
  minDistance?: number;
  maxDistance?: number;
  /**
   * The part of the screen the window leaves free (the selection card, the buttons of the mini map lie over the
   * rest), in normalised device coordinates. Without it the whole screen is free. See `freeArea`.
   */
  free?: FreeArea;
}

/** A rectangle of the screen in normalised device coordinates: x from left -1 to right 1, y from bottom -1 to top 1. */
export interface FreeArea {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** What a panel of the window covers of the canvas, in CSS pixels from its top left. */
export interface CoverRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * The edge the panel belongs to: the free area ends before it. Without it the edge that costs the least free
   * room. The selection card names the right edge: its height changes with what it shows, its place does not.
   */
  side?: "left" | "right" | "top" | "bottom";
}

/** Distances of the free area from the edges of the canvas, in CSS pixels. */
export interface FrameInsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Share of width and height of the canvas that framing keeps for itself, however much the panels cover. */
export const FREE_MIN_SHARE = 0.5;
/** Room between a panel and what is framed beside it, CSS pixels. */
const COVER_GAP = 8;

/**
 * The insets that keep framed nodes clear of the panels over the canvas. Each panel takes the edge it
 * names, else the edge whose strip costs the least free area; a panel that does not touch the canvas is ignored.
 * When the panels would leave less than `FREE_MIN_SHARE` of the width or height, the insets of that direction
 * shrink in proportion: in a narrow window the city is framed under the card rather than squeezed beside it.
 */
export function frameInsets(width: number, height: number, covers: readonly CoverRect[]): FrameInsets {
  const inset: FrameInsets = { left: 0, top: 0, right: 0, bottom: 0 };
  if (!(width > 0 && height > 0)) return inset;
  for (const c of covers) {
    const x0 = Math.max(0, c.x);
    const y0 = Math.max(0, c.y);
    const x1 = Math.min(width, c.x + c.width);
    const y1 = Math.min(height, c.y + c.height);
    if (!(x1 > x0 && y1 > y0)) continue;
    const want: FrameInsets = { left: x1 + COVER_GAP, right: width - x0 + COVER_GAP, top: y1 + COVER_GAP, bottom: height - y0 + COVER_GAP };
    let side = c.side;
    if (!side) {
      // The free area each choice would leave; the largest wins.
      const room = (s: keyof FrameInsets) => {
        const next = { ...inset, [s]: Math.max(inset[s], want[s]) };
        return Math.max(0, width - next.left - next.right) * Math.max(0, height - next.top - next.bottom);
      };
      side = (["right", "left", "bottom", "top"] as const).reduce((best, s) => (room(s) > room(best) ? s : best));
    }
    inset[side] = Math.max(inset[side], want[side]);
  }
  const fit = (a: "left" | "top", b: "right" | "bottom", size: number) => {
    const most = size * (1 - FREE_MIN_SHARE);
    const sum = inset[a] + inset[b];
    if (sum <= most) return;
    inset[a] *= most / sum;
    inset[b] *= most / sum;
  };
  fit("left", "right", width);
  fit("top", "bottom", height);
  return inset;
}

/** The free area of a canvas in normalised device coordinates; undefined when nothing is covered. */
export function freeArea(insets: FrameInsets, width: number, height: number): FreeArea | undefined {
  if (!(width > 0 && height > 0)) return undefined;
  if (insets.left <= 0 && insets.right <= 0 && insets.top <= 0 && insets.bottom <= 0) return undefined;
  return { x0: -1 + (2 * insets.left) / width, x1: 1 - (2 * insets.right) / width, y0: -1 + (2 * insets.bottom) / height, y1: 1 - (2 * insets.top) / height };
}

export interface CameraPose {
  /** Ground point in the centre of the screen. */
  target: Vec3;
  position: Vec3;
  distance: number;
  polar: number;
  azimuth: number;
}

/** Tilt per distance level: the closer, the flatter the view. Radians from the vertical. */
const POLAR: Record<CameraDistance, number> = { land: 0.7, city: 0.8, district: 0.9, building: 1.0, close: 1.15 };
/** Steepest tilt used to look over neighbours that block the view. */
const MIN_POLAR = 0.25;
/** Steeper tilts, only for a building still hidden at `MIN_POLAR` (`framePose`); the last one is nearly straight down. */
export const STEEP_POLARS = [0.18, 0.12, 0.07, 0.03] as const;
/**
 * Share of the half screen the framed box may reach, per level. `building` leaves room for the
 * neighbourhood; the other levels fill the screen up to a small margin.
 */
export const SCREEN_SHARE: Record<CameraDistance, number> = { land: 0.92, city: 0.88, district: 0.85, building: 0.55, close: 0.85 };
/** Lower bound for the framed footprint in metres, so a tiny kiosk does not end up filling the screen. */
export const MIN_SIZE: Record<CameraDistance, number> = { land: 60, city: 60, district: 40, building: 24, close: 10 };
/**
 * A building among tall neighbours: the framed footprint is at least this share of the tallest building in its
 * district, so the camera stands back far enough to show the neighbourhood instead of a wall of facades.
 */
const NEIGHBOURHOOD_SHARE = 0.8;

const LEVEL_KIND: Record<CameraDistance, number> = {
  land: NodeKind.Land,
  city: NodeKind.City,
  district: NodeKind.District,
  building: NodeKind.Building,
  close: NodeKind.Building,
};

/**
 * The node that stands for `node` at the given level: its innermost ancestor of that kind
 * (for `district` the innermost district, for `city` the city, for `land` the land).
 * Nodes that are already at or above the level stay as they are.
 */
export function ancestorAtLevel(index: CityIndex, node: number, distance: CameraDistance): number {
  const { kind, parent } = index.city;
  const level = LEVEL_KIND[distance];
  let i = node;
  while (i > 0 && kind[i]! > level) i = parent[i]!;
  return i;
}

/**
 * Bounding box of the nodes: lots plus the tallest building in their subtrees. A building counts with what stands
 * on its roof (`roofTop`): the spire of a capped building may be as tall as the building. Empty list = the land.
 */
export function boxOfNodes(index: CityIndex, nodes: readonly number[]): GroundBox {
  const { lot, nodeCount, kind } = index.city;
  const box: GroundBox = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity, height: 0 };
  const list = nodes.length > 0 ? nodes : [0];
  for (const i of list) {
    if (!(i >= 0 && i < nodeCount)) continue;
    const o = i * 4;
    box.minX = Math.min(box.minX, lot[o]!);
    box.minZ = Math.min(box.minZ, lot[o + 1]!);
    box.maxX = Math.max(box.maxX, lot[o]! + lot[o + 2]!);
    box.maxZ = Math.max(box.maxZ, lot[o + 1]! + lot[o + 3]!);
    box.height = Math.max(box.height, kind[i] === NodeKind.Building ? roofTop(index.city, i) : index.subtreeHeight[i]!);
  }
  if (box.minX > box.maxX) return boxOfNodes(index, [0]);
  return box;
}

/** Default level when the request names none: derived from the largest kind among the nodes. */
export function defaultDistance(index: CityIndex, nodes: readonly number[]): CameraDistance {
  let k: number = NodeKind.Building;
  if (nodes.length === 0) return "land";
  for (const i of nodes) k = Math.min(k, index.city.kind[i] ?? NodeKind.Building);
  if (k <= NodeKind.Region) return "land";
  if (k === NodeKind.City) return "city";
  if (k === NodeKind.District) return "district";
  return "building";
}

/**
 * Pose that shows all `nodes`. With `distance` the view widens to the enclosing district, city or land
 * of the nodes (`building` and `close` frame the nodes themselves).
 */
export function framePose(index: CityIndex, nodes: readonly number[], distance: CameraDistance | undefined, view: FrameView): CameraPose {
  const level = distance ?? defaultDistance(index, nodes);
  const framed = nodes.length === 0 || level === "land" ? [0] : nodes.map((i) => ancestorAtLevel(index, i, level));
  const box = boxOfNodes(index, framed);
  const minSize = level === "building" ? Math.max(MIN_SIZE.building, neighbourhoodHeight(index, framed) * NEIGHBOURHOOD_SHARE) : undefined;
  const pose = poseForBox(box, level, view, undefined, minSize);
  if (level !== "building" && level !== "close" && level !== "district") return pose;

  // Close to buildings a taller neighbour may stand in the line of sight, in front of a district a tall building
  // of the next one. Tilt the camera towards the vertical, step by step, until the framed nodes are the first
  // thing the central ray meets.
  const aim: Vec3 = [(box.minX + box.maxX) / 2, box.height * 0.6, (box.minZ + box.maxZ) / 2];
  const { subtreeEnd } = index.city;
  const sees = (eye: Vec3): boolean => {
    const dx = aim[0] - eye[0];
    const dy = aim[1] - eye[1];
    const dz = aim[2] - eye[2];
    const length = Math.hypot(dx, dy, dz) || 1;
    const hit = pickRay(index, { ox: eye[0], oy: eye[1], oz: eye[2], dx: dx / length, dy: dy / length, dz: dz / length });
    if (!hit || hit.t >= length - 0.5 || hit.surface !== "building") return true;
    return framed.some((n) => hit.node >= n && hit.node < subtreeEnd[n]!);
  };
  let best = pose;
  for (let polar = pose.polar; !sees(best.position) && polar > MIN_POLAR; ) {
    polar = Math.max(MIN_POLAR, polar - 0.15);
    best = poseForBox(box, level, view, polar, minSize);
  }
  // A low building right beside a tower (a flat generated type in a row of tall ones) is still hidden at the steepest
  // usual tilt: look down further, nearly straight, rather than fly to a roof that cannot be seen. The compass
  // direction stays, as in every flight.
  for (const polar of STEEP_POLARS) {
    if (sees(best.position)) break;
    best = poseForBox(box, level, view, polar, minSize);
  }
  return best;
}

/** Tilts tried for an opened building, flattest first: its floors are on the facades. Radians from the vertical. */
export const FLOORS_TILTS = [1.2, 1.0, 0.8] as const;
/** Turns of the compass direction tried when neighbours hide the building, smallest first. */
export const FLOORS_TURNS = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI] as const;
/** Share of the half screen an opened building may reach: about half the height of the view. */
export const FLOORS_SCREEN_SHARE = 0.52;
/** Heights (shares of the building) whose view is checked. */
const FLOORS_SAMPLES = [0.12, 0.38, 0.64, 0.9] as const;

/**
 * Pose for an opened building: the building alone, seen from the side, large enough to read its floors and
 * small enough to keep its neighbours and the arcs that start at a floor in the picture.
 *
 * Other flights keep the compass direction and tilt steeper to look over neighbours. Here that would not help:
 * the floors are on the facades, and from above only the roof is left. So this pose looks for a side from which
 * the facade is free: the current direction first, then turned in steps of 45°, each at three tilts. It takes the
 * view that shows most of the height; among equals the smallest turn, then the flattest tilt.
 */
export function floorsPose(index: CityIndex, node: number, view: FrameView): CameraPose {
  const box = boxOfNodes(index, [node]);
  // A low building is framed with ground around it, so a kiosk does not fill the screen.
  const minSize = Math.max(12, box.height * 0.7);
  const cx = (box.minX + box.maxX) / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  /** How many of the sample heights are seen from an eye: the building itself is the first thing in the way. */
  const seen = (eye: Vec3): number => {
    let count = 0;
    for (const share of FLOORS_SAMPLES) {
      const dx = cx - eye[0];
      const dy = box.height * share - eye[1];
      const dz = cz - eye[2];
      const length = Math.hypot(dx, dy, dz) || 1;
      const hit = pickRay(index, { ox: eye[0], oy: eye[1], oz: eye[2], dx: dx / length, dy: dy / length, dz: dz / length });
      if (!hit || hit.surface !== "building" || hit.node === node || hit.t >= length - 0.5) count++;
    }
    return count;
  };
  let best: CameraPose | null = null;
  let bestSeen = -1;
  for (const turn of FLOORS_TURNS) {
    for (const tilt of FLOORS_TILTS) {
      const pose = poseForBox(box, "close", { ...view, azimuth: view.azimuth + turn }, tilt, minSize, FLOORS_SCREEN_SHARE);
      const count = seen(pose.position);
      if (count > bestSeen) {
        best = pose;
        bestSeen = count;
      }
      if (bestSeen === FLOORS_SAMPLES.length) return best!;
    }
  }
  return best!;
}

/** Tallest building in the districts of the framed buildings. */
function neighbourhoodHeight(index: CityIndex, framed: readonly number[]): number {
  let h = 0;
  for (const n of framed) h = Math.max(h, index.subtreeHeight[ancestorAtLevel(index, n, "district")]!);
  return h;
}

/**
 * Pose from which the whole box is visible: the smallest distance at which all eight corners of the box
 * project inside the part of the screen that the level allows.
 */
export function poseForBox(box: GroundBox, level: CameraDistance, view: FrameView, polar: number = POLAR[level], minSize: number = MIN_SIZE[level], limit: number = SCREEN_SHARE[level]): CameraPose {
  if (view.free) return poseInFree(box, view, view.free, polar, minSize, limit);
  const cx = (box.minX + box.maxX) / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  const halfW = Math.max(box.maxX - box.minX, minSize) / 2;
  const halfD = Math.max(box.maxZ - box.minZ, minSize) / 2;
  // The orbit point stays on the ground, but the middle of the box should be in the middle of the screen:
  // aim at the ground point behind the box that lies on the line of sight through its centre.
  const behind = (box.height / 2) * Math.tan(polar);
  const target: Vec3 = [cx - Math.sin(view.azimuth) * behind, 0, cz - Math.cos(view.azimuth) * behind];
  const projection = perspective(view.fovY, view.aspect, 0.1, 1e7);
  const p = new Float64Array(4);
  const m = new Float64Array(16);
  const fits = (distance: number): boolean => {
    multiply(projection, lookAt(orbitPosition(target, distance, polar, view.azimuth), target), m);
    for (let corner = 0; corner < 8; corner++) {
      project(m, cx + (corner & 1 ? halfW : -halfW), corner & 2 ? box.height : 0, cz + (corner & 4 ? halfD : -halfD), p);
      if (p[3]! <= 0 || Math.abs(p[0]!) > limit || Math.abs(p[1]!) > limit) return false;
    }
    return true;
  };
  // Upper bound from the bounding sphere (the camera looks at the ground below its centre), then bisect.
  const halfV = (view.fovY * Math.PI) / 360;
  const halfH = Math.atan(Math.tan(halfV) * view.aspect);
  let hi = (Math.hypot(halfW, halfD, box.height / 2) + box.height / 2 + behind) / Math.sin(Math.min(halfV, halfH)) / limit;
  for (let i = 0; i < 8 && !fits(hi); i++) hi *= 2;
  let lo = 0;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  const distance = clamp(hi, view.minDistance ?? 2, view.maxDistance ?? Infinity);
  return { target, position: orbitPosition(target, distance, polar, view.azimuth), distance, polar, azimuth: view.azimuth };
}

/**
 * `poseForBox` for a free area that is not the whole screen: the middle of the box goes to the middle of the free
 * area, and the corners stay inside the free area, with the share of the level. The orbit point stays the middle of
 * the screen and on the ground, so the user turns and zooms around it as always; it simply lies beside the box.
 *
 * The camera keeps tilt and compass direction. It stands on the ray through the middle of the free area, which
 * passes the middle of the box; how far back is found by bisection, as in `poseForBox`.
 */
function poseInFree(box: GroundBox, view: FrameView, free: FreeArea, polar: number, minSize: number, limit: number): CameraPose {
  const cx = (box.minX + box.maxX) / 2;
  const cy = box.height / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  const halfW = Math.max(box.maxX - box.minX, minSize) / 2;
  const halfD = Math.max(box.maxZ - box.minZ, minSize) / 2;
  const fx = (free.x0 + free.x1) / 2;
  const fy = (free.y0 + free.y1) / 2;
  const hx = Math.max(1e-3, (free.x1 - free.x0) / 2) * limit;
  const hy = Math.max(1e-3, (free.y1 - free.y0) / 2) * limit;
  // The camera axes for this tilt and direction: back (from the orbit point to the eye), right, up.
  const back = orbitPosition([0, 0, 0], 1, polar, view.azimuth);
  const right: Vec3 = [Math.cos(view.azimuth), 0, -Math.sin(view.azimuth)];
  const up: Vec3 = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  const tanV = Math.tan((view.fovY * Math.PI) / 360);
  const tanH = tanV * view.aspect;
  // The ray from the eye through the middle of the free area.
  const ray: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) ray[k] = right[k]! * fx * tanH + up[k]! * fy * tanV - back[k]!;
  const length = Math.hypot(ray[0], ray[1], ray[2]);
  for (let k = 0; k < 3; k++) ray[k] = ray[k]! / length;
  /** The pose whose eye sees the middle of the box `d` metres ahead, through the middle of the free area. */
  const poseAt = (d: number): CameraPose => {
    const eye: Vec3 = [cx - ray[0] * d, cy - ray[1] * d, cz - ray[2] * d];
    // Along the axis of the view down to the ground: that is the orbit point.
    const distance = Math.max(1e-6, eye[1] / back[1]);
    const target: Vec3 = [eye[0] - back[0] * distance, 0, eye[2] - back[2] * distance];
    return { target, position: orbitPosition(target, distance, polar, view.azimuth), distance, polar, azimuth: view.azimuth };
  };
  const projection = perspective(view.fovY, view.aspect, 0.1, 1e7);
  const p = new Float64Array(4);
  const m = new Float64Array(16);
  const fits = (d: number): boolean => {
    const pose = poseAt(d);
    if (pose.position[1] <= 0) return false;
    multiply(projection, lookAt(pose.position, pose.target), m);
    for (let corner = 0; corner < 8; corner++) {
      project(m, cx + (corner & 1 ? halfW : -halfW), corner & 2 ? box.height : 0, cz + (corner & 4 ? halfD : -halfD), p);
      if (p[3]! <= 0 || Math.abs(p[0]! - fx) > hx || Math.abs(p[1]! - fy) > hy) return false;
    }
    return true;
  };
  const halfV = Math.atan(tanV * hy);
  const halfH = Math.atan(tanH * hx);
  let hi = (Math.hypot(halfW, halfD, cy) * 2) / Math.sin(Math.max(1e-3, Math.min(halfV, halfH)));
  for (let i = 0; i < 12 && !fits(hi); i++) hi *= 2;
  let lo = 0;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  const pose = poseAt(hi);
  const distance = clamp(pose.distance, view.minDistance ?? 2, view.maxDistance ?? Infinity);
  if (distance === pose.distance) return pose;
  return { ...pose, position: orbitPosition(pose.target, distance, polar, view.azimuth), distance };
}

// --- keeping the selection framed when the free area changes (code panel, panel) -------------------------------

/** A rectangle of the screen in normalised device coordinates, like `FreeArea`. */
export type ScreenRect = FreeArea;

/**
 * Share of a selection's box that must lie inside the free area for it to count as framed. Below it, after a change
 * of the free area, the window glides it back into view (`needsReframe`); above it nothing moves.
 */
export const FRAMED_SHARE = 0.9;

/**
 * The rectangle on screen around the eight corners of a box under a view-projection matrix (column-major), in
 * normalised device coordinates; null if a corner lies behind the eye.
 */
export function screenRectOfBox(box: GroundBox, viewProjection: Mat4): ScreenRect | null {
  const p = new Float64Array(4);
  const rect: ScreenRect = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let corner = 0; corner < 8; corner++) {
    project(viewProjection, corner & 1 ? box.maxX : box.minX, corner & 2 ? box.height : 0, corner & 4 ? box.maxZ : box.minZ, p);
    if (!(p[3]! > 0)) return null;
    rect.x0 = Math.min(rect.x0, p[0]!);
    rect.x1 = Math.max(rect.x1, p[0]!);
    rect.y0 = Math.min(rect.y0, p[1]!);
    rect.y1 = Math.max(rect.y1, p[1]!);
  }
  return rect;
}

/** The whole screen as a free area. */
const WHOLE_SCREEN: FreeArea = { x0: -1, x1: 1, y0: -1, y1: 1 };

/** Share of the area of `rect` that lies inside the free area (the whole screen without one); 0 for no rectangle. */
export function shareInFree(rect: ScreenRect | null, free: FreeArea | undefined): number {
  if (!rect) return 0;
  const f = free ?? WHOLE_SCREEN;
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  if (!(w > 0 && h > 0)) return rect.x0 >= f.x0 && rect.x1 <= f.x1 && rect.y0 >= f.y0 && rect.y1 <= f.y1 ? 1 : 0;
  const inside = Math.max(0, Math.min(rect.x1, f.x1) - Math.max(rect.x0, f.x0)) * Math.max(0, Math.min(rect.y1, f.y1) - Math.max(rect.y0, f.y0));
  return Math.min(1, inside / (w * h));
}

/**
 * True if a change of the free area (the code panel or a panel opened or closed) should bring the selection back
 * into view: it was framed before (`FRAMED_SHARE`) and is covered now. A selection the user had moved aside before
 * stays where it is, and so does one that is still free.
 */
export function needsReframe(before: number, after: number): boolean {
  return before >= FRAMED_SHARE && after < FRAMED_SHARE;
}

/** True if a rectangle on screen fits into the free area by its size, with a small margin: a pan can then show it whole. */
export function fitsFree(rect: ScreenRect, free: FreeArea | undefined, margin = 0.96): boolean {
  const f = free ?? WHOLE_SCREEN;
  return rect.x1 - rect.x0 <= (f.x1 - f.x0) * margin && rect.y1 - rect.y0 <= (f.y1 - f.y0) * margin;
}

/**
 * How far the orbit point moves so that `centre` comes to lie in the middle of the free area, keeping distance, tilt
 * and compass direction: the ray through the middle of the free area (`ray`, from the eye) meets the plane at the
 * height of `centre` in a point; the view moves by the way from there to `centre`. Null if the ray runs parallel to
 * the plane or away from it.
 */
export function panToFree(ray: Ray, centre: Vec3): [number, number] | null {
  if (!(Math.abs(ray.dy) > 1e-9)) return null;
  const t = (centre[1] - ray.oy) / ray.dy;
  if (!(t > 0) || !Number.isFinite(t)) return null;
  return [centre[0] - (ray.ox + ray.dx * t), centre[2] - (ray.oz + ray.dz * t)];
}
