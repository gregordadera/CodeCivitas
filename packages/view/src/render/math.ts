/**
 * Small, dependency-free vector and matrix helpers for the renderer's pure logic (tiling, level of detail,
 * picking, framing). They run without a GPU and without three.js, so the logic can be tested in Node.
 *
 * Conventions match three.js: matrices are column-major arrays of 16 numbers, clip space is OpenGL style
 * (z from -1 to 1), the camera looks along its negative z axis, y is up.
 */

export type Vec3 = [number, number, number];
export type Mat4 = ArrayLike<number>;

export interface Ray {
  ox: number;
  oy: number;
  oz: number;
  /** Normalised direction. */
  dx: number;
  dy: number;
  dz: number;
}

/** Axis-aligned box on the ground: footprint in x/z, from y = 0 up to `height`. */
export interface GroundBox {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  height: number;
}

export function perspective(fovYDeg: number, aspect: number, near: number, far: number): Float64Array {
  const f = 1 / Math.tan((fovYDeg * Math.PI) / 360);
  const m = new Float64Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

/** View matrix (world → camera) for a camera at `eye` looking at `target`, y up. */
export function lookAt(eye: Vec3, target: Vec3): Float64Array {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  const zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl;
  zy /= zl;
  zz /= zl;
  // x = up × z, with a fallback when looking straight down or up.
  let xx = zz;
  let xy = 0;
  let xz = -zx;
  let xl = Math.hypot(xx, xz);
  if (xl < 1e-9) {
    xx = 1;
    xz = 0;
    xl = 1;
  }
  xx /= xl;
  xz /= xl;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const m = new Float64Array(16);
  m[0] = xx;
  m[1] = yx;
  m[2] = zx;
  m[4] = xy;
  m[5] = yy;
  m[6] = zy;
  m[8] = xz;
  m[9] = yz;
  m[10] = zz;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

export function multiply(a: Mat4, b: Mat4, out: Float64Array = new Float64Array(16)): Float64Array {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4]!;
    const b1 = b[c * 4 + 1]!;
    const b2 = b[c * 4 + 2]!;
    const b3 = b[c * 4 + 3]!;
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r]! * b0 + a[4 + r]! * b1 + a[8 + r]! * b2 + a[12 + r]! * b3;
    }
  }
  return out;
}

export function invert(m: Mat4, out: Float64Array = new Float64Array(16)): Float64Array {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!, a03 = m[3]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!, a13 = m[7]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!, a23 = m[11]!;
  const a30 = m[12]!, a31 = m[13]!, a32 = m[14]!, a33 = m[15]!;
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  const d = det === 0 ? 0 : 1 / det;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * d;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * d;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * d;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * d;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * d;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * d;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * d;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * d;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * d;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * d;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * d;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * d;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * d;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * d;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * d;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * d;
  return out;
}

/** Projects a world point. Returns normalised device coordinates and the clip w (w <= 0: behind the camera). */
export function project(m: Mat4, x: number, y: number, z: number, out: Float64Array = new Float64Array(4)): Float64Array {
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  const iw = w === 0 ? 0 : 1 / w;
  out[0] = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * iw;
  out[1] = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * iw;
  out[2] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * iw;
  out[3] = w;
  return out;
}

/** Ray through a point of the screen (normalised device coordinates), from the inverse view-projection matrix. */
export function unprojectRay(inverseViewProjection: Mat4, ndcX: number, ndcY: number): Ray {
  const m = inverseViewProjection;
  const at = (z: number): Vec3 => {
    const w = m[3]! * ndcX + m[7]! * ndcY + m[11]! * z + m[15]!;
    const iw = w === 0 ? 0 : 1 / w;
    return [
      (m[0]! * ndcX + m[4]! * ndcY + m[8]! * z + m[12]!) * iw,
      (m[1]! * ndcX + m[5]! * ndcY + m[9]! * z + m[13]!) * iw,
      (m[2]! * ndcX + m[6]! * ndcY + m[10]! * z + m[14]!) * iw,
    ];
  };
  const a = at(-1);
  const b = at(1);
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  let dz = b[2] - a[2];
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l;
  dy /= l;
  dz /= l;
  return { ox: a[0], oy: a[1], oz: a[2], dx, dy, dz };
}

/** Six normalised frustum planes (a, b, c, d each; inside is a·x + b·y + c·z + d >= 0) from a view-projection matrix. */
export function frustumPlanes(viewProjection: Mat4, out: Float64Array = new Float64Array(24)): Float64Array {
  const m = viewProjection;
  const set = (i: number, a: number, b: number, c: number, d: number) => {
    const l = Math.hypot(a, b, c) || 1;
    out[i * 4] = a / l;
    out[i * 4 + 1] = b / l;
    out[i * 4 + 2] = c / l;
    out[i * 4 + 3] = d / l;
  };
  set(0, m[3]! - m[0]!, m[7]! - m[4]!, m[11]! - m[8]!, m[15]! - m[12]!); // right
  set(1, m[3]! + m[0]!, m[7]! + m[4]!, m[11]! + m[8]!, m[15]! + m[12]!); // left
  set(2, m[3]! + m[1]!, m[7]! + m[5]!, m[11]! + m[9]!, m[15]! + m[13]!); // bottom
  set(3, m[3]! - m[1]!, m[7]! - m[5]!, m[11]! - m[9]!, m[15]! - m[13]!); // top
  set(4, m[3]! - m[2]!, m[7]! - m[6]!, m[11]! - m[10]!, m[15]! - m[14]!); // far
  set(5, m[3]! + m[2]!, m[7]! + m[6]!, m[11]! + m[10]!, m[15]! + m[14]!); // near
  return out;
}

/** True if the box (ground footprint, y from 0 to `height`) is at least partly inside the frustum. */
export function boxInFrustum(planes: ArrayLike<number>, minX: number, minZ: number, maxX: number, maxZ: number, height: number): boolean {
  for (let i = 0; i < 24; i += 4) {
    const a = planes[i]!;
    const b = planes[i + 1]!;
    const c = planes[i + 2]!;
    // The corner furthest along the plane normal decides.
    const d = a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? height : 0) + c * (c >= 0 ? maxZ : minZ) + planes[i + 3]!;
    if (d < 0) return false;
  }
  return true;
}

/** Distance along the ray to the box, 0 if the origin is inside, -1 if the ray misses. */
export function rayBox(r: Ray, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): number {
  let t0 = 0;
  let t1 = Infinity;
  if (Math.abs(r.dx) < 1e-12) {
    if (r.ox < minX || r.ox > maxX) return -1;
  } else {
    const a = (minX - r.ox) / r.dx;
    const b = (maxX - r.ox) / r.dx;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return -1;
  }
  if (Math.abs(r.dy) < 1e-12) {
    if (r.oy < minY || r.oy > maxY) return -1;
  } else {
    const a = (minY - r.oy) / r.dy;
    const b = (maxY - r.oy) / r.dy;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return -1;
  }
  if (Math.abs(r.dz) < 1e-12) {
    if (r.oz < minZ || r.oz > maxZ) return -1;
  } else {
    const a = (minZ - r.oz) / r.dz;
    const b = (maxZ - r.oz) / r.dz;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return -1;
  }
  return t0;
}

/** Distance from a point to a box standing on the ground (0 if inside). */
export function distanceToBox(x: number, y: number, z: number, minX: number, minZ: number, maxX: number, maxZ: number, height: number): number {
  const dx = Math.max(minX - x, 0, x - maxX);
  const dy = Math.max(-y, 0, y - height);
  const dz = Math.max(minZ - z, 0, z - maxZ);
  return Math.hypot(dx, dy, dz);
}

/**
 * Camera position on a sphere around `target`. Angles as in three.js `Spherical` and camera-controls:
 * `polar` 0 looks straight down, π/2 is at the horizon; `azimuth` 0 puts the camera south of the target
 * (positive z), so north is up on the screen.
 */
export function orbitPosition(target: Vec3, distance: number, polar: number, azimuth: number): Vec3 {
  const s = Math.sin(polar) * distance;
  return [target[0] + s * Math.sin(azimuth), target[1] + Math.cos(polar) * distance, target[2] + s * Math.cos(azimuth)];
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
