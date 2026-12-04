/**
 * Models of the park furniture (`park-layout.ts`, `Furniture`): small low-poly meshes as plain triangle lists, so all
 * of them fit into one texture and one draw call per cell draws any mix of them (`three/park-furniture.ts`). Pure
 * data, no GPU.
 *
 * Every vertex is four numbers: x, y, z in metres (y up, the piece looks towards +z) and its part: 0 the colour of
 * the instance, from 1 on the materials of `PART_ORDER` (1 metal, 2 wood, 3 stone, 4 white, 5 dark, 6 roof, 7 rose,
 * 8 poplar, 9 leaf, 10 basin). Triangles are drawn from both sides, so their winding does not matter.
 */

import { Furniture, FURNITURE_COUNT } from "./park-layout.js";

const P = { own: 0, metal: 1, wood: 2, stone: 3, white: 4, dark: 5, roof: 6, rose: 7, poplar: 8, leaf: 9, basin: 10 } as const;

type V3 = readonly [number, number, number];

/** Collects the triangles of one model. Also used for what stands along the streets (`street-models.ts`). */
export class Mesh {
  readonly data: number[] = [];

  tri(a: V3, b: V3, c: V3, part: number): void {
    this.data.push(a[0], a[1], a[2], part, b[0], b[1], b[2], part, c[0], c[1], c[2], part);
  }

  quad(a: V3, b: V3, c: V3, d: V3, part: number): void {
    this.tri(a, b, c, part);
    this.tri(a, c, d, part);
  }

  /** Box from (x0, y0, z0) to (x1, y1, z1): four sides and the top; the bottom stands on something. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, part: number): void {
    const c = (x: number, y: number, z: number): V3 => [x, y, z];
    this.quad(c(x0, y0, z0), c(x1, y0, z0), c(x1, y1, z0), c(x0, y1, z0), part);
    this.quad(c(x0, y0, z1), c(x1, y0, z1), c(x1, y1, z1), c(x0, y1, z1), part);
    this.quad(c(x0, y0, z0), c(x0, y0, z1), c(x0, y1, z1), c(x0, y1, z0), part);
    this.quad(c(x1, y0, z0), c(x1, y0, z1), c(x1, y1, z1), c(x1, y1, z0), part);
    this.quad(c(x0, y1, z0), c(x1, y1, z0), c(x1, y1, z1), c(x0, y1, z1), part);
  }

  /** A bar from a to b with a square section of side `w` (four sides, open ends) or a triangle (`thin`). */
  bar(a: V3, b: V3, w: number, part: number, thin = false): void {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const length = Math.hypot(d[0]!, d[1]!, d[2]!) || 1;
    const dir = [d[0]! / length, d[1]! / length, d[2]! / length] as const;
    // A side axis across the bar, and the third axis across both.
    const ref = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let s = [dir[1] * ref[2]! - dir[2] * ref[1]!, dir[2] * ref[0]! - dir[0] * ref[2]!, dir[0] * ref[1]! - dir[1] * ref[0]!];
    const sl = Math.hypot(s[0]!, s[1]!, s[2]!) || 1;
    s = s.map((x) => x / sl);
    const t = [dir[1] * s[2]! - dir[2] * s[1]!, dir[2] * s[0]! - dir[0] * s[2]!, dir[0] * s[1]! - dir[1] * s[0]!];
    const n = thin ? 3 : 4;
    const around = (p: V3, k: number): V3 => {
      const angle = (k / n) * Math.PI * 2 + (thin ? 0 : Math.PI / 4);
      const r = (w / 2) * (thin ? 1 : Math.SQRT2);
      const cs = Math.cos(angle) * r;
      const sn = Math.sin(angle) * r;
      return [p[0] + s[0]! * cs + t[0]! * sn, p[1] + s[1]! * cs + t[1]! * sn, p[2] + s[2]! * cs + t[2]! * sn];
    };
    for (let k = 0; k < n; k++) this.quad(around(a, k), around(a, k + 1), around(b, k + 1), around(b, k), part);
  }

  /** Upright prism or frustum round (cx, cz) with `n` sides from y0 (radius r0) to y1 (radius r1), with a top. */
  prism(n: number, cx: number, cz: number, y0: number, y1: number, r0: number, r1: number, part: number, top = true, topPart = part): void {
    const at = (k: number, y: number, r: number): V3 => {
      const a = (k / n) * Math.PI * 2;
      return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
    };
    for (let k = 0; k < n; k++) this.quad(at(k, y0, r0), at(k + 1, y0, r0), at(k + 1, y1, r1), at(k, y1, r1), part);
    if (top && r1 > 0) for (let k = 0; k < n; k++) this.tri([cx, y1, cz], at(k, y1, r1), at(k + 1, y1, r1), topPart);
  }

  /** Cone round (cx, cz) from y0 (radius r) to a point at y1. */
  cone(n: number, cx: number, cz: number, y0: number, y1: number, r: number, part: number): void {
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      this.tri([cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r], [cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r], [cx, y1, cz], part);
    }
  }

  /** Flat ring between two radii at height y. */
  annulus(n: number, y: number, r0: number, r1: number, part: number): void {
    const at = (k: number, r: number): V3 => [Math.cos((k / n) * Math.PI * 2) * r, y, Math.sin((k / n) * Math.PI * 2) * r];
    for (let k = 0; k < n; k++) this.quad(at(k, r0), at(k + 1, r0), at(k + 1, r1), at(k, r1), part);
  }
}

function swing(m: Mesh): void {
  for (const x of [-1.5, 1.5]) {
    m.bar([x, 0, -0.8], [x, 2.2, 0], 0.09, P.own);
    m.bar([x, 0, 0.8], [x, 2.2, 0], 0.09, P.own);
  }
  m.bar([-1.56, 2.22, 0], [1.56, 2.22, 0], 0.12, P.own);
  for (const x of [-0.75, 0.75]) {
    m.bar([x - 0.22, 2.2, 0], [x - 0.22, 0.45, 0], 0.03, P.metal, true);
    m.bar([x + 0.22, 2.2, 0], [x + 0.22, 0.45, 0], 0.03, P.metal, true);
    m.box(x - 0.25, 0.4, -0.12, x + 0.25, 0.46, 0.12, P.dark);
  }
}

function slide(m: Mesh): void {
  // Ladder at the back, platform, chute down to the front.
  for (const x of [-0.3, 0.3]) m.bar([x, 0, -1.6], [x, 1.55, -1.05], 0.06, P.metal);
  for (const k of [1, 2, 3]) {
    const f = k / 4;
    m.bar([-0.3, 1.55 * f, -1.6 + 0.55 * f], [0.3, 1.55 * f, -1.6 + 0.55 * f], 0.04, P.metal, true);
  }
  m.box(-0.36, 1.42, -1.1, 0.36, 1.5, -0.5, P.own);
  for (const x of [-0.3, 0.3]) m.bar([x, 0, -0.55], [x, 1.42, -0.55], 0.06, P.metal);
  const top = -0.5;
  const foot = 1.25;
  m.quad([-0.33, 1.45, top], [0.33, 1.45, top], [0.33, 0.28, foot], [-0.33, 0.28, foot], P.own);
  m.quad([-0.33, 0.28, foot], [0.33, 0.28, foot], [0.33, 0.24, 1.65], [-0.33, 0.24, 1.65], P.own);
  for (const x of [-0.35, 0.35]) m.quad([x, 1.45, top], [x, 1.68, top], [x, 0.5, foot], [x, 0.28, foot], P.own);
}

function climbingFrame(m: Mesh): void {
  const h = 1.6;
  const e = 0.9;
  for (const x of [-e, e]) for (const z of [-e, e]) m.bar([x, 0, z], [x, h, z], 0.07, P.own);
  for (const y of [0.8, h]) {
    const part = y === h ? P.own : P.metal;
    m.bar([-e, y, -e], [e, y, -e], 0.05, part, true);
    m.bar([-e, y, e], [e, y, e], 0.05, part, true);
    m.bar([-e, y, -e], [-e, y, e], 0.05, part, true);
    m.bar([e, y, -e], [e, y, e], 0.05, part, true);
  }
  m.bar([-e, h, 0], [e, h, 0], 0.05, P.metal, true);
  m.bar([0, h, -e], [0, h, e], 0.05, P.metal, true);
}

function seesaw(m: Mesh): void {
  m.box(-0.15, 0, -0.2, 0.15, 0.42, 0.2, P.metal);
  m.bar([-1.5, 0.22, 0], [1.5, 0.62, 0], 0.26, P.own);
  m.bar([-1.25, 0.25, 0], [-1.25, 0.6, 0], 0.05, P.metal, true);
  m.bar([1.25, 0.6, 0], [1.25, 0.95, 0], 0.05, P.metal, true);
}

function roundabout(m: Mesh): void {
  m.prism(10, 0, 0, 0.18, 0.3, 1.2, 1.2, P.own);
  m.prism(5, 0, 0, 0, 0.18, 0.3, 0.3, P.metal, false);
  m.prism(4, 0, 0, 0.3, 0.95, 0.06, 0.06, P.metal);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2;
    m.bar([Math.cos(a) * 0.95, 0.3, Math.sin(a) * 0.95], [Math.cos(a) * 0.5, 0.92, Math.sin(a) * 0.5], 0.04, P.metal, true);
  }
}

function climbingTower(m: Mesh): void {
  const e = 0.75;
  for (const x of [-e, e]) for (const z of [-e, e]) m.bar([x, 0, z], [x, 2.4, z], 0.1, P.wood);
  m.box(-0.8, 1.4, -0.8, 0.8, 1.5, 0.8, P.wood);
  // Walls on three sides above the floor, open at the front where the ladder comes up.
  m.quad([-e, 1.5, -e], [e, 1.5, -e], [e, 2.0, -e], [-e, 2.0, -e], P.own);
  m.quad([-e, 1.5, -e], [-e, 1.5, e], [-e, 2.0, e], [-e, 2.0, -e], P.own);
  m.quad([e, 1.5, -e], [e, 1.5, e], [e, 2.0, e], [e, 2.0, -e], P.own);
  m.cone(4, 0, 0, 2.4, 3.35, 1.12, P.roof);
  for (const x of [-0.3, 0.3]) m.bar([x, 0, 1.1], [x, 1.5, e], 0.06, P.wood);
  for (const k of [1, 2, 3]) {
    const f = k / 4;
    m.bar([-0.3, 1.5 * f, 1.1 - 0.35 * f], [0.3, 1.5 * f, 1.1 - 0.35 * f], 0.04, P.wood, true);
  }
}

function hoop(m: Mesh): void {
  m.box(-0.25, 0, -0.85, 0.25, 0.15, -0.35, P.dark);
  m.bar([0, 0, -0.6], [0, 3.0, -0.6], 0.12, P.metal);
  m.bar([0, 2.9, -0.6], [0, 2.9, -0.1], 0.08, P.metal);
  m.box(-0.6, 2.6, -0.12, 0.6, 3.4, -0.05, P.white);
  m.prism(6, 0, 0.18, 3.0, 3.05, 0.23, 0.23, P.roof, false);
}

function tableTennis(m: Mesh): void {
  m.box(-1.37, 0.7, -0.76, 1.37, 0.76, 0.76, P.own);
  m.box(-0.02, 0.76, -0.8, 0.02, 0.91, 0.8, P.white);
  m.box(-1.0, 0, -0.5, -0.9, 0.7, 0.5, P.dark);
  m.box(0.9, 0, -0.5, 1.0, 0.7, 0.5, P.dark);
}

function bench(m: Mesh): void {
  m.box(-0.8, 0.42, -0.22, 0.8, 0.47, 0.18, P.own);
  m.box(-0.8, 0.5, -0.27, 0.8, 0.85, -0.22, P.own);
  m.box(-0.72, 0, -0.22, -0.64, 0.42, 0.15, P.dark);
  m.box(0.64, 0, -0.22, 0.72, 0.42, 0.15, P.dark);
}

function fountain(m: Mesh): void {
  // A stone basin, dark inside (no water surface: water is the border of a region), and a column with a bowl.
  m.prism(8, 0, 0, 0, 0.45, 1.6, 1.6, P.stone, false);
  m.annulus(8, 0.45, 1.38, 1.6, P.stone);
  m.prism(8, 0, 0, 0.3, 0.45, 1.38, 1.38, P.stone, false);
  m.annulus(8, 0.3, 0.001, 1.38, P.basin);
  m.prism(5, 0, 0, 0.3, 1.2, 0.18, 0.14, P.stone, false);
  m.prism(6, 0, 0, 1.0, 1.25, 0.12, 0.6, P.stone, true, P.basin);
  m.prism(4, 0, 0, 1.25, 1.6, 0.07, 0.04, P.stone);
}

function hut(m: Mesh): void {
  m.box(-1.0, 0, -0.8, 1.0, 1.6, 0.8, P.own);
  const ridge = 2.2;
  m.quad([-1.1, 1.55, -0.95], [1.1, 1.55, -0.95], [1.1, ridge, 0], [-1.1, ridge, 0], P.roof);
  m.quad([-1.1, 1.55, 0.95], [1.1, 1.55, 0.95], [1.1, ridge, 0], [-1.1, ridge, 0], P.roof);
  m.tri([-1.0, 1.6, -0.8], [-1.0, 1.6, 0.8], [-1.0, ridge - 0.05, 0], P.own);
  m.tri([1.0, 1.6, -0.8], [1.0, 1.6, 0.8], [1.0, ridge - 0.05, 0], P.own);
  m.quad([-0.35, 0, 0.81], [0.35, 0, 0.81], [0.35, 1.3, 0.81], [-0.35, 1.3, 0.81], P.dark);
}

function goal(m: Mesh): void {
  for (const x of [-1.5, 1.5]) {
    m.bar([x, 0, 0], [x, 1.2, 0], 0.08, P.white);
    m.bar([x, 1.2, 0], [x, 0, -1.0], 0.04, P.white, true);
  }
  m.bar([-1.54, 1.2, 0], [1.54, 1.2, 0], 0.08, P.white);
  m.bar([-1.5, 0.02, -1.0], [1.5, 0.02, -1.0], 0.04, P.white, true);
}

function pavilion(m: Mesh): void {
  m.prism(8, 0, 0, 0, 0.2, 1.9, 1.9, P.stone);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    m.bar([Math.cos(a) * 1.65, 0.2, Math.sin(a) * 1.65], [Math.cos(a) * 1.65, 2.45, Math.sin(a) * 1.65], 0.12, P.white);
  }
  m.prism(8, 0, 0, 2.4, 2.55, 2.2, 2.2, P.white, false);
  m.cone(8, 0, 0, 2.55, 3.5, 2.2, P.roof);
}

function roseArch(m: Mesh): void {
  for (const x of [-0.7, 0.7]) {
    m.bar([x, 0, 0], [x, 1.8, 0], 0.06, P.metal);
    m.box(x - 0.13, 0.25, -0.13, x + 0.13, 1.75, 0.13, P.leaf);
  }
  m.bar([-0.7, 1.8, 0], [-0.35, 2.15, 0], 0.06, P.metal, true);
  m.bar([-0.35, 2.15, 0], [0.35, 2.15, 0], 0.06, P.metal, true);
  m.bar([0.35, 2.15, 0], [0.7, 1.8, 0], 0.06, P.metal, true);
  m.box(-0.55, 1.95, -0.14, -0.15, 2.3, 0.14, P.rose);
  m.box(0.15, 1.95, -0.14, 0.55, 2.3, 0.14, P.rose);
  m.box(-0.84, 1.0, -0.15, -0.56, 1.35, 0.15, P.rose);
  m.box(0.56, 0.6, -0.15, 0.84, 0.95, 0.15, P.rose);
}

function poplar(m: Mesh): void {
  m.prism(3, 0, 0, 0, 1.0, 0.16, 0.12, P.wood, false);
  m.prism(5, 0, 0, 0.7, 2.4, 0.2, 0.72, P.poplar, false);
  m.prism(5, 0, 0, 2.4, 4.0, 0.72, 0.6, P.poplar, false);
  m.cone(5, 0, 0, 4.0, 5.4, 0.6, P.poplar);
}

function planter(m: Mesh): void {
  m.box(-0.6, 0, -0.6, 0.6, 0.55, 0.6, P.stone);
}

const BUILDERS: Readonly<Record<Furniture, (m: Mesh) => void>> = {
  [Furniture.Swing]: swing,
  [Furniture.Slide]: slide,
  [Furniture.ClimbingFrame]: climbingFrame,
  [Furniture.Seesaw]: seesaw,
  [Furniture.Roundabout]: roundabout,
  [Furniture.ClimbingTower]: climbingTower,
  [Furniture.Hoop]: hoop,
  [Furniture.TableTennis]: tableTennis,
  [Furniture.Bench]: bench,
  [Furniture.Fountain]: fountain,
  [Furniture.Hut]: hut,
  [Furniture.Goal]: goal,
  [Furniture.Pavilion]: pavilion,
  [Furniture.RoseArch]: roseArch,
  [Furniture.Poplar]: poplar,
  [Furniture.Planter]: planter,
};

export interface FurnitureModels {
  /** Four numbers per vertex (x, y, z, part), the models one after the other, three vertices per triangle. */
  data: Float32Array;
  /** First vertex and number of vertices per model. */
  start: Int32Array;
  count: Int32Array;
  /** Most vertices of one model: how many vertices one instance draws. */
  maxVertices: number;
  /** Highest point of each model in metres. */
  height: Float32Array;
}

/** All models, built once. */
export function furnitureModels(): FurnitureModels {
  const data: number[] = [];
  const start = new Int32Array(FURNITURE_COUNT);
  const count = new Int32Array(FURNITURE_COUNT);
  const height = new Float32Array(FURNITURE_COUNT);
  for (let f = 0; f < FURNITURE_COUNT; f++) {
    const m = new Mesh();
    BUILDERS[f as Furniture](m);
    start[f] = data.length / 4;
    count[f] = m.data.length / 4;
    let top = 0;
    for (let k = 1; k < m.data.length; k += 4) top = Math.max(top, m.data[k]!);
    height[f] = top;
    for (const x of m.data) data.push(x);
  }
  return { data: new Float32Array(data), start, count, maxVertices: Math.max(...count), height };
}
