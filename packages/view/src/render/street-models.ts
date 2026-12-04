/**
 * Models of what stands along the streets: a street lamp, a bench, a bin, a bicycle stand, the sign of a car
 * park, a bush, a clipped hedge and a flower box. Small low-poly meshes as plain triangle lists, like the park furniture (`park-models.ts`),
 * so one draw call per cell draws any mix of them (`three/street-furniture.ts`). Pure data, no GPU.
 *
 * Every vertex is four numbers: x, y, z in metres (y up, the piece looks towards +z) and its part: 0 the colour of the
 * instance, from 1 on the materials of `STREET_PART_ORDER`. Triangles are drawn from both sides.
 *
 * There are two sets, because they differ in size and number: the **posts** (lamp, bench, bin, stand) are few and seen
 * from further away, the **plants** (bush, hedge, flower box) are many and small. Each set is one texture and one draw
 * call per near cell, and an instance draws as many vertices as the largest model of its set.
 */

import { Mesh } from "./park-models.js";

/** The posts: what stands at the edge of a pavement. The numbers are the model byte of an instance. */
export const StreetPost = { Lamp: 0, Bench: 1, Bin: 2, Rack: 3, Sign: 4 } as const;
export type StreetPost = (typeof StreetPost)[keyof typeof StreetPost];
export const STREET_POST_COUNT = 5;

/** The plants: what grows at the foot and at the windows of a building. */
export const StreetPlant = { Bush: 0, Hedge: 1, FlowerBox: 2 } as const;
export type StreetPlant = (typeof StreetPlant)[keyof typeof StreetPlant];
export const STREET_PLANT_COUNT = 3;

/** Materials of the parts, in the order of their numbers from 1 on; part 0 is the colour of the instance. */
export const STREET_PART_ORDER = ["metal", "lamp", "dark", "box", "leaf", "sign"] as const;
export const STREET_PARTS: Readonly<Record<(typeof STREET_PART_ORDER)[number], string>> = {
  /** Lamp posts, the frame of a bench, a bicycle stand: darker than the paving they stand on. */
  metal: "#59616b",
  /** The glass of a lamp by day; at night it takes the colour of its light. */
  lamp: "#ece9df",
  dark: "#3d4248",
  /** The trough of a flower box. */
  box: "#9a6a4b",
  /** The green in a flower box. */
  leaf: "#5c8a4f",
  /** The letter on the sign of a car park. */
  sign: "#f1efe8",
};
/** Number of the part that glows at night (`lamp`). */
export const LAMP_PART = 2;

const P = { own: 0, metal: 1, lamp: 2, dark: 3, box: 4, leaf: 5, sign: 6 } as const;

/** Measures the placement needs (`street-furniture.ts`), in metres. */
export const STREET_MODEL = {
  /** Height of the light of a lamp above the ground. */
  lampHeight: 3.55,
  /** Half extents of a piece on the ground: along its width (x) and its depth (z). */
  half: {
    lamp: [0.2, 0.2],
    bench: [0.85, 0.3],
    bin: [0.25, 0.25],
    rack: [0.6, 0.4],
    bush: [0.5, 0.5],
    hedge: [0.65, 0.3],
  },
  /** A flower box of size 1: its width, its height with the trough alone, and how far it stands out from the wall. */
  box: { width: 1, trough: 0.2, depth: 0.24 },
} as const;

/**
 * A street lamp, as in an old town: a slender post on a foot, a lantern of glass with a small roof. It is the kind of
 * lamp that stands at the heads of the bridges (a post with its light on top), only finer, as it stands among houses.
 */
function lamp(m: Mesh): void {
  m.prism(4, 0, 0, 0, 0.5, 0.15, 0.1, P.metal, false);
  m.prism(4, 0, 0, 0.5, 3.2, 0.065, 0.055, P.metal, false);
  m.prism(4, 0, 0, 3.2, 3.3, 0.16, 0.16, P.metal);
  m.prism(4, 0, 0, 3.3, 3.8, 0.13, 0.2, P.lamp, false);
  m.cone(4, 0, 0, 3.8, 4.05, 0.27, P.metal);
}

/** A bench: seat and back in the colour of the instance, on a dark frame. Looks towards +z. */
function bench(m: Mesh): void {
  m.box(-0.8, 0.42, -0.22, 0.8, 0.47, 0.18, P.own);
  m.box(-0.8, 0.5, -0.27, 0.8, 0.85, -0.22, P.own);
  m.box(-0.72, 0, -0.22, -0.64, 0.42, 0.15, P.dark);
  m.box(0.64, 0, -0.22, 0.72, 0.42, 0.15, P.dark);
}

/** A bin on a short post: a drum in the colour of the instance with a dark opening. */
function bin(m: Mesh): void {
  m.prism(3, 0, 0, 0, 0.3, 0.05, 0.05, P.metal, false);
  m.prism(6, 0, 0, 0.3, 0.95, 0.2, 0.24, P.own, true, P.dark);
}

/** A bicycle stand: two hoops of tube, set across the pavement. */
function rack(m: Mesh): void {
  for (const x of [-0.35, 0.35]) {
    m.bar([x, 0, -0.3], [x, 0.8, -0.3], 0.07, P.metal, true);
    m.bar([x, 0, 0.3], [x, 0.8, 0.3], 0.07, P.metal, true);
    m.bar([x, 0.8, -0.335], [x, 0.8, 0.335], 0.07, P.metal, true);
  }
}

/**
 * The sign of a car park (`car-parks.ts`): a plate in the colour of the instance on a post, with a P on both faces.
 * Looks towards +z.
 */
function sign(m: Mesh): void {
  m.prism(4, 0, 0, 0, 1.95, 0.06, 0.05, P.metal, false);
  m.box(-0.55, 1.9, -0.04, 0.55, 3.0, 0.04, P.own);
  for (const dir of [1, -1]) {
    const z = dir * 0.05;
    const bar = (x0: number, y0: number, x1: number, y1: number): void => m.quad([dir * x0, y0, z], [dir * x1, y0, z], [dir * x1, y1, z], [dir * x0, y1, z], P.sign);
    bar(-0.27, 2.08, -0.13, 2.82); // the stem
    bar(-0.13, 2.68, 0.27, 2.82); // the bowl: top, right, bottom
    bar(0.13, 2.4, 0.27, 2.68);
    bar(-0.13, 2.4, 0.13, 2.52);
  }
}

/** A bush: a low rounded dome of five sides. */
function bush(m: Mesh): void {
  m.prism(5, 0, 0, 0, 0.42, 0.36, 0.5, P.own, false);
  m.prism(5, 0, 0, 0.42, 0.72, 0.5, 0.3, P.own, false);
  m.cone(5, 0, 0, 0.72, 0.86, 0.3, P.own);
}

/** A clipped hedge: a block, a little narrower at its top. Its long side lies along x. */
function hedge(m: Mesh): void {
  const at = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
  const [bx, bz, tx, tz, h] = [0.65, 0.28, 0.6, 0.22, 0.62];
  m.quad(at(-bx, 0, bz), at(bx, 0, bz), at(tx, h, tz), at(-tx, h, tz), P.own);
  m.quad(at(-bx, 0, -bz), at(bx, 0, -bz), at(tx, h, -tz), at(-tx, h, -tz), P.own);
  m.quad(at(-bx, 0, -bz), at(-bx, 0, bz), at(-tx, h, tz), at(-tx, h, -tz), P.own);
  m.quad(at(bx, 0, -bz), at(bx, 0, bz), at(tx, h, tz), at(tx, h, -tz), P.own);
  m.quad(at(-tx, h, -tz), at(tx, h, -tz), at(tx, h, tz), at(-tx, h, tz), P.own);
}

/**
 * A flower box at a window: the trough hangs on the wall (the wall is the plane z = 0, the box stands out towards +z),
 * green in it, and four small heads of flowers in the colour of the instance.
 */
function flowerBox(m: Mesh): void {
  const { width, trough, depth } = STREET_MODEL.box;
  const hw = width / 2;
  const at = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
  // Three sides of the trough (its back is the wall) and the green as a low ridge along it.
  m.quad(at(-hw, 0, depth), at(hw, 0, depth), at(hw, trough, depth), at(-hw, trough, depth), P.box);
  m.quad(at(-hw, 0, 0), at(-hw, 0, depth), at(-hw, trough, depth), at(-hw, trough, 0), P.box);
  m.quad(at(hw, 0, 0), at(hw, 0, depth), at(hw, trough, depth), at(hw, trough, 0), P.box);
  const ridge = trough + 0.13;
  const mid = depth * 0.5;
  m.quad(at(-hw, trough, depth), at(hw, trough, depth), at(hw * 0.94, ridge, mid), at(-hw * 0.94, ridge, mid), P.leaf);
  m.quad(at(-hw, trough, 0), at(hw, trough, 0), at(hw * 0.94, ridge, mid), at(-hw * 0.94, ridge, mid), P.leaf);
  for (const x of [-0.36, -0.12, 0.12, 0.36]) {
    // A head of flowers: a low mound that leans out over the edge of the trough; side by side they are a band.
    const base = trough + 0.07;
    const top: [number, number, number] = [x * width, trough + 0.155, depth * 0.72];
    const a = at(x * width - 0.105, base, depth * 1.02);
    const b = at(x * width + 0.105, base, depth * 1.02);
    const c = at(x * width, base + 0.03, depth * 0.36);
    m.tri(a, b, top, P.own);
    m.tri(b, c, top, P.own);
    m.tri(c, a, top, P.own);
  }
}

export interface StreetModels {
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

function build(builders: readonly ((m: Mesh) => void)[]): StreetModels {
  const data: number[] = [];
  const start = new Int32Array(builders.length);
  const count = new Int32Array(builders.length);
  const height = new Float32Array(builders.length);
  builders.forEach((builder, f) => {
    const m = new Mesh();
    builder(m);
    start[f] = data.length / 4;
    count[f] = m.data.length / 4;
    let top = 0;
    for (let k = 1; k < m.data.length; k += 4) top = Math.max(top, m.data[k]!);
    height[f] = top;
    for (const x of m.data) data.push(x);
  });
  return { data: new Float32Array(data), start, count, maxVertices: Math.max(...count), height };
}

/** The models of the posts, in the order of `StreetPost`. */
export function streetPostModels(): StreetModels {
  return build([lamp, bench, bin, rack, sign]);
}

/** The models of the plants, in the order of `StreetPlant`. */
export function streetPlantModels(): StreetModels {
  return build([bush, hedge, flowerBox]);
}
