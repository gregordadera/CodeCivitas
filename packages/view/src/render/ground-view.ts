/**
 * The ground a view shows: where the edges of the screen meet the ground plane (y = 0). The mini map draws it as
 * the field of view. Pure logic on the inverse view-projection matrix, so it holds for the perspective view, the
 * map from above and everything in between.
 *
 * Looking down, the outline is the quadrilateral under the four corners of the screen. Looking towards the
 * horizon, the upper part of the screen sees no ground, or ground that is very far away: the outline then ends at
 * `reach` metres from the camera, along an arc.
 */

import { unprojectRay, type Mat4 } from "./math.js";

export interface GroundView {
  /** Outline of the ground in view as x, z pairs, in the order of the screen edge: bottom, right, top, left. */
  outline: number[];
  /** Ground point in the centre of the screen. */
  centre: [number, number];
}

/** Samples per screen edge. More than the corners, because the far limit is a curve on screen. */
const EDGE_STEPS = 6;
const BISECTIONS = 18;
/** Largest angle between two points on the far arc. */
const ARC_STEP = Math.PI / 16;

interface Sample {
  /** Screen position in normalised device coordinates. */
  sx: number;
  sy: number;
  inside: boolean;
  /** Ground point; valid if `inside`. */
  x: number;
  z: number;
  /** Where the ray starts, on the ground. */
  ox: number;
  oz: number;
}

/**
 * Outline of the visible ground as flat x, z pairs. Empty if the view sees no ground at all.
 * `reach` limits how far from the camera (measured on the ground) the outline goes.
 */
export function groundOutline(inverseViewProjection: Mat4, reach: number): number[] {
  const sample = (sx: number, sy: number): Sample => {
    const ray = unprojectRay(inverseViewProjection, sx, sy);
    const s: Sample = { sx, sy, inside: false, x: 0, z: 0, ox: ray.ox, oz: ray.oz };
    if (ray.dy < -1e-9) {
      const t = -ray.oy / ray.dy;
      const along = Math.hypot(ray.dx, ray.dz) * t;
      if (t > 0 && along <= reach) {
        s.inside = true;
        s.x = ray.ox + ray.dx * t;
        s.z = ray.oz + ray.dz * t;
      }
    }
    return s;
  };
  /** Last point that still sees ground within reach on the way from `a` (inside) to `b` (outside). */
  const edgeOfGround = (a: Sample, b: Sample): Sample => {
    let inner = a;
    let outer = b;
    for (let i = 0; i < BISECTIONS; i++) {
      const mid = sample((inner.sx + outer.sx) / 2, (inner.sy + outer.sy) / 2);
      if (mid.inside) inner = mid;
      else outer = mid;
    }
    return inner;
  };

  // Once around the edge of the screen, starting bottom left.
  const border: Sample[] = [];
  const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let c = 0; c < 4; c++) {
    const [ax, ay] = corners[c]!;
    const [bx, by] = corners[(c + 1) % 4]!;
    for (let k = 0; k < EDGE_STEPS; k++) border.push(sample(ax + ((bx - ax) * k) / EDGE_STEPS, ay + ((by - ay) * k) / EDGE_STEPS));
  }

  const out: number[] = [];
  /** Where the outline left the ground in view, until it comes back: the arc at `reach` in between. */
  let left: Sample | null = null;
  let first: Sample | null = null;
  const arc = (from: Sample, to: Sample): void => {
    const ox = (from.ox + to.ox) / 2;
    const oz = (from.oz + to.oz) / 2;
    const a0 = Math.atan2(from.z - oz, from.x - ox);
    let delta = Math.atan2(to.z - oz, to.x - ox) - a0;
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;
    const r0 = Math.hypot(from.x - ox, from.z - oz);
    const r1 = Math.hypot(to.x - ox, to.z - oz);
    const steps = Math.ceil(Math.abs(delta) / ARC_STEP);
    for (let k = 1; k < steps; k++) {
      const f = k / steps;
      const r = r0 + (r1 - r0) * f;
      out.push(ox + Math.cos(a0 + delta * f) * r, oz + Math.sin(a0 + delta * f) * r);
    }
  };
  const n = border.length;
  for (let i = 0; i < n; i++) {
    const a = border[i]!;
    const b = border[(i + 1) % n]!;
    // Only corners and the ends of the visible ground are corners of the outline; the samples in between lie on
    // straight lines.
    if (a.inside && i % EDGE_STEPS === 0) out.push(a.x, a.z);
    if (a.inside === b.inside) continue;
    const edge = a.inside ? edgeOfGround(a, b) : edgeOfGround(b, a);
    if (a.inside) {
      out.push(edge.x, edge.z);
      left = edge;
    } else {
      if (left) arc(left, edge);
      else first = edge;
      out.push(edge.x, edge.z);
      left = null;
    }
  }
  // The outline began outside: the arc that closes it runs from the last exit to the first entry.
  if (left && first) arc(left, first);
  return out.length >= 6 ? out : [];
}

/** True if the point lies inside the outline (x, z pairs). */
export function insideOutline(outline: ArrayLike<number>, x: number, z: number): boolean {
  let inside = false;
  const n = outline.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = outline[i * 2]!;
    const zi = outline[i * 2 + 1]!;
    const xj = outline[j * 2]!;
    const zj = outline[j * 2 + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
