/**
 * Everything that stands in the landscape and abroad as one mesh of plain arrays: mountains, bridgeheads, signs,
 * boats, warehouses, cities in fog, border posts. No three.js here; `three/landscape.ts` puts the arrays into
 * buffers.
 *
 * Faces need no normals: the shader takes them from the surface on screen, as for the airport. Every vertex
 * carries its colour by day and four small values that say how it is shown (`Look`).
 */

import type { Vec3 } from "./math.js";
import type { Rgb } from "./town-colors.js";

/** How a part is shown, each 0 .. 1. */
export interface Look {
  /** A lamp: at night (and, dimmed, while a lens asks) it shows its colour unshaded. */
  glow?: number;
  /** In fog: its colour is mixed towards the haze, more the higher the value. */
  fog?: number;
  /** Stands outside the land and runs into the haze of the horizon with it. */
  haze?: number;
  /** Undetermined: only this share of its pixels is drawn, so it looks half there. */
  ghost?: number;
  /** A warning (against the flow, a closed crossing): it keeps some of its colour while a lens asks. */
  warn?: number;
}

export interface LandMesh {
  /** World space, metres. */
  position: Float32Array;
  /** Red, green, blue per vertex, bytes. */
  color: Uint8Array;
  /** Glow, fog, haze and (ghost in the low half, warn in the high bit) per vertex, bytes. */
  look: Uint8Array;
  index: Uint32Array;
}

const byte = (v: number | undefined): number => Math.max(0, Math.min(255, Math.round((v ?? 0) * 255)));

export class MeshBuild {
  private readonly position: number[] = [];
  private readonly color: number[] = [];
  private readonly look: number[] = [];
  private readonly index: number[] = [];

  get vertices(): number {
    return this.position.length / 3;
  }

  get triangles(): number {
    return this.index.length / 3;
  }

  vertex(p: Vec3, color: Rgb, look: Look = {}): number {
    this.position.push(p[0], p[1], p[2]);
    this.color.push(color[0], color[1], color[2]);
    // The last byte holds two things: the ghost share in the low seven bits, the warning in the top bit.
    this.look.push(byte(look.glow), byte(look.fog), byte(look.haze), Math.min(127, Math.round((look.ghost ?? 0) * 127)) + (look.warn ? 128 : 0));
    return this.position.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }

  /** A flat face from points given counter-clockwise as seen from outside; every face has its own vertices. */
  face(points: readonly Vec3[], color: Rgb, look: Look = {}): void {
    const v = points.map((p) => this.vertex(p, color, look));
    for (let k = 1; k + 1 < v.length; k++) this.index.push(v[0]!, v[k]!, v[k + 1]!);
  }

  /**
   * A solid with eight corners. Bit 0 of the corner number is its end along x, bit 1 along z, bit 2 is bottom or
   * top; an axis-aligned box is the simplest case. Without `bottom` the face on the ground is left out.
   */
  solid(corners: readonly Vec3[], color: Rgb, look: Look = {}, bottom = false): void {
    const v = corners.map((c) => this.vertex(c, color, look));
    const faces = [2, 3, 7, 2, 7, 6, 1, 0, 4, 1, 4, 5, 3, 1, 5, 3, 5, 7, 0, 2, 6, 0, 6, 4, 4, 6, 7, 4, 7, 5];
    if (bottom) faces.push(0, 1, 3, 0, 3, 2);
    for (const f of faces) this.index.push(v[f]!);
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: Rgb, look: Look = {}, bottom = false): void {
    const corners: Vec3[] = [];
    for (let i = 0; i < 8; i++) corners.push([i & 1 ? x1 : x0, i & 4 ? y1 : y0, i & 2 ? z1 : z0]);
    this.solid(corners, color, look, bottom || y0 > 0);
  }

  /** A box around a centre on the ground: half sizes along x and z. */
  post(x: number, z: number, hx: number, hz: number, y0: number, y1: number, color: Rgb, look: Look = {}): void {
    this.box(x - hx, y0, z - hz, x + hx, y1, z + hz, color, look);
  }

  /**
   * A box whose long side runs from (ax, az) to (bx, bz), `half` wide to each side, from y0 to y1. For walls,
   * barriers and hulls that follow a way; the way may run in any direction.
   */
  beam(ax: number, az: number, bx: number, bz: number, half: number, y0: number, y1: number, color: Rgb, look: Look = {}): void {
    const dx = bx - ax;
    const dz = bz - az;
    const l = Math.hypot(dx, dz);
    if (l < 1e-6) return this.post(ax, az, half, half, y0, y1, color, look);
    const nx = (-dz / l) * half;
    const nz = (dx / l) * half;
    // Corners in the order `solid` expects for a box that looks along +x: bit 0 the end, bit 1 the side.
    const corners: Vec3[] = [];
    for (let i = 0; i < 8; i++) {
      const end = i & 1 ? [bx, bz] : [ax, az];
      const side = i & 2 ? 1 : -1;
      corners.push([end[0]! + side * nx, i & 4 ? y1 : y0, end[1]! + side * nz]);
    }
    this.solid(corners, color, look, y0 > 0);
  }

  /**
   * A roof with a ridge over a box: the ridge runs along the longer side, `rise` above `y`. Two slopes and two
   * gable ends.
   */
  gable(x0: number, z0: number, x1: number, z1: number, y: number, rise: number, color: Rgb, look: Look = {}): void {
    const alongX = x1 - x0 >= z1 - z0;
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    const a: Vec3 = alongX ? [x0, y + rise, mz] : [mx, y + rise, z0];
    const b: Vec3 = alongX ? [x1, y + rise, mz] : [mx, y + rise, z1];
    if (alongX) {
      this.face([[x0, y, z1], [x1, y, z1], b, a], color, look);
      this.face([[x1, y, z0], [x0, y, z0], a, b], color, look);
      this.face([[x0, y, z0], [x0, y, z1], a], color, look);
      this.face([[x1, y, z1], [x1, y, z0], b], color, look);
    } else {
      this.face([[x1, y, z1], [x1, y, z0], a, b], color, look);
      this.face([[x0, y, z0], [x0, y, z1], b, a], color, look);
      this.face([[x1, y, z0], [x0, y, z0], a], color, look);
      this.face([[x0, y, z1], [x1, y, z1], b], color, look);
    }
  }

  finish(): LandMesh {
    return { position: new Float32Array(this.position), color: new Uint8Array(this.color), look: new Uint8Array(this.look), index: new Uint32Array(this.index) };
  }
}

/** Bounding box of a mesh on the ground and its height; all zero for an empty mesh. */
export function meshBounds(mesh: Pick<LandMesh, "position">): { minX: number; minZ: number; maxX: number; maxZ: number; height: number } {
  const p = mesh.position;
  if (p.length === 0) return { minX: 0, minZ: 0, maxX: 0, maxZ: 0, height: 0 };
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  let height = 0;
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i]!);
    maxX = Math.max(maxX, p[i]!);
    minZ = Math.min(minZ, p[i + 2]!);
    maxZ = Math.max(maxZ, p[i + 2]!);
    height = Math.max(height, p[i + 1]!);
  }
  return { minX, minZ, maxX, maxZ, height };
}
