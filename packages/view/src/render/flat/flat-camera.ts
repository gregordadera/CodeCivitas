/**
 * The camera of the 2D map (the view without a graphics card): a point of the ground in the middle of the screen
 * and a scale in pixels per metre, north up. Moving, zooming at the pointer, framing nodes and flights between two
 * views are plain numbers here, without DOM and without three.js, so they are tested in Node;
 * `flat-renderer/motion.ts` feeds pointer, wheel and keys into it.
 *
 * Screen coordinates are CSS pixels from the top left of the canvas: x grows east as world x does, y grows south as
 * world z does. The map has no height: what the 3D city shows as height the 2D map shows as brightness.
 */

import type { CameraDistance } from "@codecivitas/core";
import { MIN_SIZE, SCREEN_SHARE, type FrameInsets } from "../framing.js";
import type { GroundBox } from "../math.js";

export interface FlatPose {
  /** Ground point in the middle of the screen, world metres. */
  x: number;
  z: number;
  /** CSS pixels per metre. */
  scale: number;
}

/** Ground the camera may look at (the land and the land abroad), world metres. */
export interface FlatBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** Closest view: a building of 10 m fills 600 pixels. */
export const FLAT_MAX_SCALE = 60;
/** The whole land may shrink to this share of the screen, no further. */
const FLAT_MIN_SHARE = 0.25;
/** A building framed on its own takes this share of the screen, so its neighbours stay in view (as on the 3D map). */
const BUILDING_SHARE = 0.3;
/** How far the middle of the screen may leave the ground, as a share of the visible half width. */
const EDGE_SLACK = 0.45;

export function poseEquals(a: FlatPose, b: FlatPose): boolean {
  return a.x === b.x && a.z === b.z && a.scale === b.scale;
}

export class FlatCamera {
  pose: FlatPose = { x: 0, z: 0, scale: 1 };
  /** Viewport in CSS pixels. */
  width = 1;
  height = 1;
  private bounds: FlatBounds = { minX: -50, minZ: -50, maxX: 50, maxZ: 50 };

  /** Sets the viewport; the ground point in the middle stays where it is. */
  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pose = this.clamp(this.pose);
  }

  /** Sets the ground the camera may look at. */
  setBounds(bounds: FlatBounds): void {
    const w = Math.max(1, bounds.maxX - bounds.minX);
    const d = Math.max(1, bounds.maxZ - bounds.minZ);
    this.bounds = { minX: bounds.minX, minZ: bounds.minZ, maxX: bounds.minX + w, maxZ: bounds.minZ + d };
    this.pose = this.clamp(this.pose);
  }

  get minScale(): number {
    const b = this.bounds;
    return Math.min((this.width * FLAT_MIN_SHARE) / (b.maxX - b.minX), (this.height * FLAT_MIN_SHARE) / (b.maxZ - b.minZ), FLAT_MAX_SCALE);
  }

  get maxScale(): number {
    return FLAT_MAX_SCALE;
  }

  /** Screen point of a world point. */
  toScreen(x: number, z: number, pose: FlatPose = this.pose): [number, number] {
    return [this.width / 2 + (x - pose.x) * pose.scale, this.height / 2 + (z - pose.z) * pose.scale];
  }

  /** World point under a screen point. */
  toWorld(px: number, py: number, pose: FlatPose = this.pose): [number, number] {
    return [pose.x + (px - this.width / 2) / pose.scale, pose.z + (py - this.height / 2) / pose.scale];
  }

  /** What the screen shows of the ground, world metres. */
  visible(pose: FlatPose = this.pose): FlatBounds {
    const hw = this.width / 2 / pose.scale;
    const hd = this.height / 2 / pose.scale;
    return { minX: pose.x - hw, minZ: pose.z - hd, maxX: pose.x + hw, maxZ: pose.z + hd };
  }

  /** Keeps the scale within its limits and the middle of the screen near the ground. */
  clamp(pose: FlatPose): FlatPose {
    const scale = Math.min(this.maxScale, Math.max(this.minScale, Number.isFinite(pose.scale) && pose.scale > 0 ? pose.scale : 1));
    const b = this.bounds;
    const slackX = (this.width / 2 / scale) * EDGE_SLACK;
    const slackZ = (this.height / 2 / scale) * EDGE_SLACK;
    const x = Number.isFinite(pose.x) ? Math.min(b.maxX + slackX, Math.max(b.minX - slackX, pose.x)) : (b.minX + b.maxX) / 2;
    const z = Number.isFinite(pose.z) ? Math.min(b.maxZ + slackZ, Math.max(b.minZ - slackZ, pose.z)) : (b.minZ + b.maxZ) / 2;
    return { x, z, scale };
  }

  /** The pose after moving the map by a number of pixels (the ground follows the pointer). */
  panned(dx: number, dy: number, pose: FlatPose = this.pose): FlatPose {
    return this.clamp({ x: pose.x - dx / pose.scale, z: pose.z - dy / pose.scale, scale: pose.scale });
  }

  /** The pose after zooming by `factor` (> 1 closer) around a screen point: the ground under it stays under it. */
  zoomedAt(factor: number, px: number, py: number, pose: FlatPose = this.pose): FlatPose {
    const [wx, wz] = this.toWorld(px, py, pose);
    const scale = Math.min(this.maxScale, Math.max(this.minScale, pose.scale * (Number.isFinite(factor) && factor > 0 ? factor : 1)));
    const k = pose.scale / scale;
    return this.clamp({ x: wx + (pose.x - wx) * k, z: wz + (pose.z - wz) * k, scale });
  }

  /**
   * The pose that shows a box with the margin of its level, as the map from above frames it: `building` leaves room
   * for the neighbourhood, a footprint smaller than `MIN_SIZE` of the level counts as that size.
   */
  framing(box: Pick<GroundBox, "minX" | "minZ" | "maxX" | "maxZ">, level: CameraDistance, insets?: FrameInsets): FlatPose {
    const share = level === "building" ? BUILDING_SHARE : SCREEN_SHARE[level];
    const w = Math.max(box.maxX - box.minX, MIN_SIZE[level]);
    const d = Math.max(box.maxZ - box.minZ, MIN_SIZE[level]);
    // The free part of the screen (`frameInsets`): panels over the canvas are not room for the box.
    const i = insets ?? { left: 0, top: 0, right: 0, bottom: 0 };
    const freeW = Math.max(1, this.width - i.left - i.right);
    const freeH = Math.max(1, this.height - i.top - i.bottom);
    const scale = Math.min((freeW * share) / w, (freeH * share) / d);
    // The middle of the box goes to the middle of the free part.
    return this.clamp({ x: (box.minX + box.maxX) / 2 - (i.left - i.right) / 2 / scale, z: (box.minZ + box.maxZ) / 2 - (i.top - i.bottom) / 2 / scale, scale });
  }

  /** Ground point in the middle and outline of the ground in view, in the order of the screen edge: bottom, right, top, left. */
  outline(pose: FlatPose = this.pose): number[] {
    const v = this.visible(pose);
    return [v.minX, v.maxZ, v.maxX, v.maxZ, v.maxX, v.minZ, v.minX, v.minZ];
  }

  /**
   * A view-projection matrix (column-major, as `math.ts` reads them) that maps the ground to the screen as this camera
   * does, seen straight down: the label placement of the 3D city works on it unchanged. Height is ignored. `eye` is a
   * point far above the middle of the screen, `pixelsPerMetre` what `LabelView` asks for with that eye, so that a size
   * on the ground divided by the distance to the eye is its size on the screen.
   */
  labelView(pose: FlatPose = this.pose): { viewProjection: Float64Array; eye: [number, number, number]; pixelsPerMetre: number } {
    const sx = (2 * pose.scale) / this.width;
    const sz = (2 * pose.scale) / this.height;
    const m = new Float64Array(16);
    m[0] = sx;
    m[12] = -pose.x * sx;
    m[9] = -sz;
    m[13] = pose.z * sz;
    m[10] = 0;
    m[14] = 0;
    m[15] = 1;
    return { viewProjection: m, eye: [pose.x, EYE_HEIGHT, pose.z], pixelsPerMetre: pose.scale * EYE_HEIGHT };
  }
}

/**
 * Height of the eye `labelView` names. Far enough that the distance from it to any point in view is its height
 * within a part in a million, so sizes on screen are the same everywhere, as on a map.
 */
const EYE_HEIGHT = 1e9;

// --- flights --------------------------------------------------------------------------------------------------

/** Curvature of a flight: how far it zooms out to travel (van Wijk and Nuij, "Smooth and efficient zooming and panning"). */
const RHO = Math.SQRT2;

/**
 * A flight from one view to another that zooms out as far as the way is long and in again, so the eye can follow
 * (van Wijk and Nuij 2003). `at(t)` for t from 0 to 1 is the pose on the way, eased at both ends; `length` is the
 * length of the way in the units of the paper, which a duration can be measured by.
 */
export interface FlatFlight {
  at(t: number): FlatPose;
  length: number;
}

export function flatFlight(from: FlatPose, to: FlatPose, viewportWidth: number): FlatFlight {
  const w0 = viewportWidth / from.scale;
  const w1 = viewportWidth / to.scale;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const d2 = dx * dx + dz * dz;
  const d = Math.sqrt(d2);
  const ease = (t: number) => {
    const u = Math.min(1, Math.max(0, t));
    return u * u * (3 - 2 * u);
  };
  const end = (t: number, pose: FlatPose) => (t >= 1 ? { ...to } : pose);
  if (d < 1e-6 * Math.max(w0, w1)) {
    // Only zooming: the width changes along a straight line in its logarithm.
    const k = Math.log(w1 / w0);
    const length = Math.abs(k) / RHO;
    return {
      length,
      at: (t) => {
        const s = ease(t);
        const w = w0 * Math.exp(k * s);
        return end(t, { x: from.x + dx * s, z: from.z + dz * s, scale: viewportWidth / w });
      },
    };
  }
  const rho2 = RHO * RHO;
  const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * d2) / (2 * w0 * rho2 * d);
  const b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * d2) / (2 * w1 * rho2 * d);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const length = (r1 - r0) / RHO;
  return {
    length,
    at: (t) => {
      const s = ease(t) * length;
      const coshR0 = Math.cosh(r0);
      const u = (w0 / (rho2 * d)) * (coshR0 * Math.tanh(RHO * s + r0) - Math.sinh(r0));
      const w = (w0 * coshR0) / Math.cosh(RHO * s + r0);
      return end(t, { x: from.x + dx * u, z: from.z + dz * u, scale: viewportWidth / w });
    },
  };
}

/** Length of an ordinary way: a flight that names its time takes it for this, and longer for a longer way. */
const ORDINARY_LENGTH = 3;

/**
 * Duration of a flight in milliseconds: longer for a longer way, between a quick hop and a calm journey. A flight
 * that names its time takes it, and with `longest` a long way up to that.
 */
export function flightMs(flight: FlatFlight, requested?: number, longest?: number): number {
  if (requested !== undefined && Number.isFinite(requested) && requested > 0) {
    if (longest === undefined || !(longest > requested)) return requested;
    return Math.round(Math.min(longest, Math.max(requested, (requested * flight.length) / ORDINARY_LENGTH)));
  }
  return Math.round(Math.min(1400, Math.max(320, 260 + flight.length * 260)));
}

/**
 * A picture of the ground and the buildings, painted at a pose with a margin around the screen, that a large city
 * shows shifted and scaled while the map moves. Before it is worn (`snapshotWorn`) the next one is painted behind it,
 * a few milliseconds per frame, for the pose the camera is going to (`coveringAim`); at rest the picture is painted
 * at the pose. Words and frames stay sharp: they are drawn over it in every frame; very many arcs are a picture of
 * the same kind (`flat-arc-layer.ts`).
 */
export interface FlatSnapshot {
  /** Pose the picture was painted at. */
  pose: FlatPose;
  /** Screen the picture belongs to, CSS pixels, without the margin. */
  width: number;
  height: number;
  /** Margin on every side, CSS pixels. */
  marginX: number;
  marginY: number;
}

/**
 * The transform (a, e, f: x' = a·x + e, y' = a·y + f, CSS pixels) that lays the picture on the screen at `pose`.
 * Picture pixel 0 lies a margin left of and above the screen it was painted for.
 */
export function snapshotTransform(snap: FlatSnapshot, pose: FlatPose, width: number, height: number): { a: number; e: number; f: number } {
  const a = pose.scale / snap.pose.scale;
  const e = width / 2 - pose.x * pose.scale - a * (snap.width / 2 + snap.marginX - snap.pose.x * snap.pose.scale);
  const f = height / 2 - pose.z * pose.scale - a * (snap.height / 2 + snap.marginY - snap.pose.z * snap.pose.scale);
  return { a, e, f };
}

/**
 * The picture is worn outside these scales, or when the screen has come closer to its edge than this share of the
 * margin: time to paint the next one behind it, so that one is finished before this one fails.
 */
export const SNAPSHOT_WORN_MIN = 0.75;
export const SNAPSHOT_WORN_MAX = 1.4;
export const SNAPSHOT_WORN_MARGIN = 1 / 3;

/** Whether the picture covers the whole screen at `pose`, at whatever scale. */
export function snapshotSpans(snap: FlatSnapshot, pose: FlatPose, width: number, height: number): boolean {
  if (snap.width !== width || snap.height !== height) return false;
  const { a, e, f } = snapshotTransform(snap, pose, width, height);
  if (!(a > 0)) return false;
  const eps = 0.5;
  return e <= eps && f <= eps && e + (snap.width + 2 * snap.marginX) * a >= width - eps && f + (snap.height + 2 * snap.marginY) * a >= height - eps;
}

/** Whether the next picture is due: this one is scaled noticeably, or the screen nears its edge. */
export function snapshotWorn(snap: FlatSnapshot, pose: FlatPose, width: number, height: number): boolean {
  if (snap.width !== width || snap.height !== height) return true;
  const { a, e, f } = snapshotTransform(snap, pose, width, height);
  if (!(a >= SNAPSHOT_WORN_MIN && a <= SNAPSHOT_WORN_MAX)) return true;
  const keepX = snap.marginX * a * SNAPSHOT_WORN_MARGIN;
  const keepY = snap.marginY * a * SNAPSHOT_WORN_MARGIN;
  const eps = 0.5;
  return !(e <= -keepX + eps && f <= -keepY + eps && e + (snap.width + 2 * snap.marginX) * a >= width + keepX - eps && f + (snap.height + 2 * snap.marginY) * a >= height + keepY - eps);
}

/**
 * The pose to paint the next picture at: `aim` (where the camera is going), or as far on the way from `pose` to it
 * as a picture with these margins still covers the screen at `pose`. Zooming out, the picture of the pose ahead
 * covers more than the screen shows now; zooming in it covers less, and a picture that leaves the rim of the screen
 * empty is worse than one a little behind.
 */
export function coveringAim(pose: FlatPose, aim: FlatPose, width: number, height: number, marginX: number, marginY: number): FlatPose {
  const ok = [pose.x, pose.z, pose.scale, aim.x, aim.z, aim.scale].every(Number.isFinite) && pose.scale > 0 && aim.scale > 0;
  if (!ok || poseEquals(pose, aim)) return pose;
  const at = (t: number): FlatPose => ({ x: pose.x + (aim.x - pose.x) * t, z: pose.z + (aim.z - pose.z) * t, scale: pose.scale * Math.pow(aim.scale / pose.scale, t) });
  const spans = (p: FlatPose) => snapshotSpans({ pose: p, width, height, marginX, marginY }, pose, width, height);
  if (spans(aim)) return aim;
  let low = 0;
  let high = 1;
  for (let k = 0; k < 10; k++) {
    const mid = (low + high) / 2;
    if (spans(at(mid))) low = mid;
    else high = mid;
  }
  return low > 0 ? at(low) : pose;
}

/** Margin of the picture around the screen, as a share of its width and height on every side. */
export const SNAPSHOT_MARGIN = 0.25;
/** At most this many pixels in the picture; a large screen at a high pixel ratio gets a smaller margin. */
export const SNAPSHOT_PIXELS_MAX = 16_000_000;

/** Margins (CSS pixels) and size (pixels) of the picture of ground and buildings for a screen. */
export function snapshotSize(width: number, height: number, ratio: number): { marginX: number; marginY: number; pixelWidth: number; pixelHeight: number } {
  let share = SNAPSHOT_MARGIN;
  const pixels = (m: number) => width * (1 + 2 * m) * height * (1 + 2 * m) * ratio * ratio;
  while (share > 0 && pixels(share) > SNAPSHOT_PIXELS_MAX) share = Math.max(0, share - 0.05);
  const marginX = Math.round(width * share);
  const marginY = Math.round(height * share);
  return { marginX, marginY, pixelWidth: Math.round((width + 2 * marginX) * ratio), pixelHeight: Math.round((height + 2 * marginY) * ratio) };
}
