import { describe, expect, it } from "vitest";
import { Flag } from "@codecivitas/core";
import {
  arcAnchor,
  arcApex,
  arcControlPoints,
  arcEnd,
  arcStem,
  assignLanes,
  buildArcMesh,
  bundleHubs,
  commonAncestor,
  GROUND_END,
  laneSpacing,
  ROOF_GAP,
  roofBelow,
  roofGrid,
  sampleArc,
  type ArcStroke,
} from "../src/render/arc-geometry.js";
import { ARC_END_MIN_PX, ARC_TAPER } from "../src/render/arc-style.js";
import { arcStrokes } from "../src/render/three/arcs.js";
import { roofTop } from "../src/render/building-shape.js";
import { buildCityIndex } from "../src/render/city-index.js";
import { gridCity } from "./helpers.js";

// Land with two cities side by side, two districts per city, 3 × 3 buildings per district (see helpers.ts).
const grid = gridCity();
const index = buildCityIndex(grid.city);
const [cityA, cityB] = grid.cities as [number, number];
const [dA0, dA1, dB0, dB1] = grid.districts as [number, number, number, number];
const a = grid.buildings[0]!; // district A0
const b = grid.buildings[1]!; // district A1
const c = grid.buildings[3]!; // district B1, the far end of the land
const lot = grid.city.lot;
const centre = (node: number): [number, number] => [lot[node * 4]! + lot[node * 4 + 2]! / 2, lot[node * 4 + 1]! + lot[node * 4 + 3]! / 2];

const stroke = (from: number, to: number, more: Partial<ArcStroke> = {}): ArcStroke => ({ from, to, width: 6, dashed: false, color: [10, 20, 30], opacity: 1, ...more });
const points = (flat: ArrayLike<number>): [number, number, number][] => Array.from({ length: flat.length / 3 }, (_, i) => [flat[i * 3]!, flat[i * 3 + 1]!, flat[i * 3 + 2]!]);
const sample = (from: number, to: number, lane = 0, bundling?: number, segments = 32, city = index) => {
  const out = new Float64Array((segments + 1) * 3);
  sampleArc(arcControlPoints(city, from, to, lane, bundling), segments, out);
  return points(out);
};
const ground = (p: [number, number, number], q: [number, number, number]) => Math.hypot(p[0] - q[0], p[2] - q[2]);

describe("arc ends: an arc touches what it belongs to", () => {
  it("attaches at the top of a building, over its middle", () => {
    const [x, y, z] = arcEnd(index, a[0]!, 500, 500);
    expect([x, z]).toEqual(centre(a[0]!));
    expect(y).toBeCloseTo(grid.city.height[a[0]!]! + ROOF_GAP, 6);
    // Whatever the other end is: a building has one point where its arcs meet.
    expect(arcEnd(index, a[0]!, -500, 3)).toEqual([x, y, z]);
  });

  it("attaches above what stands on the roof: lantern and spire", () => {
    const crowned = gridCity();
    const tower = crowned.buildings[0]![8]!; // 45 m
    crowned.city.flags[tower] = Flag.Spire | Flag.Landmark;
    const crownedIndex = buildCityIndex(crowned.city);
    const top = roofTop(crowned.city, tower);
    expect(top).toBeGreaterThan(45 + 9); // the spire alone is 9.9 m
    expect(arcEnd(crownedIndex, tower, 0, 0)[1]).toBeCloseTo(top + ROOF_GAP, 6);
    // The whole arc stays outside the spire: no sample lies below its tip over the building.
    const p = sample(tower, crowned.buildings[1]![0]!, 0, undefined, 48, crownedIndex);
    expect(p[0]![1]).toBeCloseTo(top + ROOF_GAP, 4);
    for (const q of p) if (ground(q, p[0]!) < 1) expect(q[1]).toBeGreaterThanOrEqual(top);
  });

  it("stands on the ground at the border of a district or city, on the side that faces the other end", () => {
    // City A lies west of city B: the end of A is the middle of its east border.
    const east = arcEnd(index, cityA, ...centre(cityB));
    expect(east[0]).toBeCloseTo(lot[cityA * 4]! + lot[cityA * 4 + 2]!, 6);
    expect(east[1]).toBe(GROUND_END);
    expect(east[2]).toBeCloseTo(centre(cityA)[1], 6);
    const west = arcEnd(index, cityB, ...centre(cityA));
    expect(west[0]).toBeCloseTo(lot[cityB * 4]!, 6);
    // A district seen from the south-east of it ends on its border as well, never above its middle.
    const end = arcEnd(index, dA0, ...centre(c[8]!));
    const d = { x: lot[dA0 * 4]!, z: lot[dA0 * 4 + 1]!, w: lot[dA0 * 4 + 2]!, d: lot[dA0 * 4 + 3]! };
    const edge = Math.min(end[0] - d.x, d.x + d.w - end[0], end[2] - d.z, d.z + d.d - end[2]);
    expect(Math.abs(edge)).toBeLessThan(1e-6);
    expect(end[1]).toBe(GROUND_END);
  });

  it("keeps the place for a label above the node", () => {
    const [x, y, z] = arcAnchor(index, a[0]!);
    expect([x, z]).toEqual(centre(a[0]!));
    expect(y - grid.city.height[a[0]!]!).toBeLessThan(1);
    expect(arcAnchor(index, dA0)[1]).toBeGreaterThan(45); // the tallest building of the district is 45 m
    expect(arcAnchor(index, cityA)[1]).toBeGreaterThan(45);
  });
});

describe("bundle path", () => {
  it("finds the common ancestor", () => {
    expect(commonAncestor(index, a[0]!, a[5]!)).toBe(dA0);
    expect(commonAncestor(index, a[0]!, b[0]!)).toBe(cityA);
    expect(commonAncestor(index, a[0]!, c[0]!)).toBe(0);
    expect(commonAncestor(index, dA0, a[0]!)).toBe(dA0);
  });

  it("uses no hub inside one district", () => {
    expect(bundleHubs(index, a[0]!, a[8]!)).toEqual([]);
  });

  it("runs over the two districts inside one city", () => {
    expect(bundleHubs(index, a[0]!, b[0]!)).toEqual([dA0, dA1]);
  });

  it("runs over district and city on both sides between two cities", () => {
    expect(bundleHubs(index, a[0]!, c[0]!)).toEqual([dA0, cityA, cityB, dB1]);
    expect(bundleHubs(index, c[0]!, a[0]!)).toEqual([dB1, cityB, cityA, dA0]);
  });

  it("starts at the right level when an end is a district or a city", () => {
    expect(bundleHubs(index, dA0, c[0]!)).toEqual([cityA, cityB, dB1]);
    expect(bundleHubs(index, cityA, cityB)).toEqual([]);
    expect(bundleHubs(index, cityA, a[0]!)).toEqual([dA0]);
    expect(dB0).toBeGreaterThan(0);
  });

  it("pulls arcs with a common hub together", () => {
    // Two arcs from neighbouring buildings of A0 to two buildings of B1: bundled they share the middle.
    const gap = (bundling: number) => {
      const p = sample(a[0]!, c[2]!, 0, bundling);
      const q = sample(a[6]!, c[8]!, 0, bundling);
      return ground(p[16]!, q[16]!);
    };
    expect(gap(0.82)).toBeLessThan(gap(0) * 0.5);
  });

  it("keeps short relations short when the hubs would be a long detour", () => {
    // Neighbours across the border of two districts: the hubs lie behind them.
    const from = a[2]!; // east edge of A0
    const to = b[0]!; // west edge of A1
    const direct = ground(arcAnchor(index, from), arcAnchor(index, to));
    const p = sample(from, to);
    let length = 0;
    for (let i = 1; i < p.length; i++) length += ground(p[i - 1]!, p[i]!);
    expect(length).toBeLessThan(direct * 1.6);
  });
});

describe("arc shape", () => {
  it("starts and ends exactly at its ends", () => {
    const p = sample(a[0]!, c[0]!);
    const start = arcEnd(index, a[0]!, ...centre(c[0]!));
    const end = arcEnd(index, c[0]!, ...centre(a[0]!));
    for (let k = 0; k < 3; k++) {
      expect(p[0]![k]).toBeCloseTo(start[k]!, 4);
      expect(p[32]![k]).toBeCloseTo(end[k]!, 4);
    }
    const q = sample(cityA, cityB);
    expect(q[0]![1]).toBeCloseTo(GROUND_END, 4);
    expect(q[32]![1]).toBeCloseTo(GROUND_END, 4);
  });

  it("first rises straight up: the stem belongs to the building", () => {
    const control = points(arcControlPoints(index, a[0]!, c[0]!));
    const span = ground(control[0]!, control[control.length - 1]!);
    expect(arcStem(span)).toBeGreaterThanOrEqual(1.5);
    expect(arcStem(span)).toBeLessThanOrEqual(6);
    expect(arcStem(4)).toBeLessThan(arcApex(4)); // a short arc keeps a short stem
    // Second and second-last control point: straight above the ends, by the stem.
    expect(ground(control[1]!, control[0]!)).toBe(0);
    expect(control[1]![1] - control[0]![1]).toBeCloseTo(arcStem(span), 6);
    const n = control.length;
    expect(ground(control[n - 2]!, control[n - 1]!)).toBe(0);
    expect(control[n - 2]![1] - control[n - 1]![1]).toBeCloseTo(arcStem(span), 6);
    // The curve itself: over the first metre of height it moves sideways by a fraction of that.
    const p = sample(a[0]!, c[0]!, 0, undefined, 96);
    const up = p.find((q) => q[1] - p[0]![1] >= 1)!;
    expect(ground(up, p[0]!)).toBeLessThan(0.35);
    const down = [...p].reverse().find((q) => q[1] - p[96]![1] >= 1)!;
    expect(ground(down, p[96]!)).toBeLessThan(0.35);
  });

  it("rises above both ends and higher the further it reaches", () => {
    const top = (p: [number, number, number][]) => Math.max(...p.map((q) => q[1]));
    const near = sample(a[0]!, a[1]!);
    const far = sample(a[0]!, c[0]!);
    expect(top(near)).toBeGreaterThan(Math.max(near[0]![1], near[32]![1]) + 2);
    expect(top(far)).toBeGreaterThan(top(near) + 10);
    expect(arcApex(400)).toBeGreaterThan(arcApex(100));
    // Flat for long reaches: four times the distance gives much less than four times the height.
    expect(arcApex(400)).toBeLessThan(arcApex(100) * 3);
  });

  it("knows the roofs below a route", () => {
    const roofs = roofGrid(index);
    expect(roofGrid(index)).toBe(roofs); // built once per city
    expect(roofBelow(roofs, ...centre(a[8]!))).toBe(45);
    expect(roofBelow(roofs, ...centre(a[0]!))).toBeGreaterThanOrEqual(5);
    expect(roofBelow(roofs, lot[cityA * 4]! + 45, lot[cityA * 4 + 1]! + 80)).toBe(0); // open ground south of the districts
    expect(roofBelow(roofs, -50, -50)).toBe(0);
  });

  it("stays low next to a tower it does not cross", () => {
    // Two low neighbours (5 m and 10 m) in a district whose tallest building is 45 m: the arc between them
    // has no business up there.
    const p = sample(a[0]!, a[1]!, 0, undefined, 48);
    expect(Math.max(...p.map((q) => q[1]))).toBeLessThan(30);
    // The same from a low building to another city: 15 m from its roof the arc has risen by less than the
    // tower is tall. (Before, it was pulled above the tallest roof of the district at once.)
    const far = sample(a[0]!, c[0]!, 0, undefined, 96);
    const start = far[0]!;
    for (const q of far) if (ground(q, start) < 15 && q[2] <= start[2] + 15) expect(q[1] - start[1]).toBeLessThan(40);
  });

  it("clears a roof that lies below it", () => {
    // From the 5 m corner building to the 45 m one diagonally across: the 25 m building stands in between.
    const middle = a[4]!;
    const [mx, mz] = centre(middle);
    const p = sample(a[0]!, a[8]!, 0, undefined, 96);
    const over = p.filter((q) => Math.abs(q[0] - mx) <= 3 && Math.abs(q[2] - mz) <= 3);
    expect(over.length).toBeGreaterThan(0);
    for (const q of over) expect(q[1]).toBeGreaterThan(grid.city.height[middle]! + 1);
  });

  it("is smooth: no sample jumps", () => {
    const p = sample(a[0]!, c[0]!);
    const steps = p.slice(1).map((q, i) => Math.hypot(q[0] - p[i]![0], q[1] - p[i]![1], q[2] - p[i]![2]));
    expect(steps.every((s) => Number.isFinite(s))).toBe(true);
    expect(Math.max(...steps)).toBeLessThan(steps.reduce((x, y) => x + y, 0) * 0.12);
  });

  it("gives arcs between the same nodes lanes side by side", () => {
    const lanes = assignLanes([{ from: 5, to: 9, lane: 0 }, { from: 5, to: 9, lane: 2 }, { from: 9, to: 5, lane: 0 }, { from: 5, to: 7, lane: 0 }], 100);
    expect([...lanes]).toEqual([-1, 0, 1, 0]);
    const left = sample(a[0]!, c[0]!, -1);
    const right = sample(a[0]!, c[0]!, 1);
    expect(ground(left[16]!, right[16]!)).toBeCloseTo(2 * laneSpacing(ground(arcAnchor(index, a[0]!), arcAnchor(index, c[0]!))), 0);
    // At a building the lanes meet, at the border of a district or city they stay apart.
    expect(ground(left[0]!, right[0]!)).toBeLessThan(1e-6);
    const cityLeft = sample(cityA, cityB, -1);
    const cityRight = sample(cityA, cityB, 1);
    expect(ground(cityLeft[0]!, cityRight[0]!)).toBeGreaterThan(1);
  });

  it("does not let the two directions between two nodes cover each other", () => {
    const there = sample(a[0]!, c[0]!, -0.5);
    const back = sample(c[0]!, a[0]!, 0.5);
    expect(ground(there[16]!, back[16]!)).toBeGreaterThan(0.5);
  });
});

describe("arc mesh", () => {
  const mesh = buildArcMesh(index, [stroke(a[0]!, c[0]!), stroke(a[1]!, b[0]!, { dashed: true, width: 3, opacity: 0.5, color: [200, 100, 50] }), stroke(a[0]!, a[0]!), stroke(-1, 4), stroke(2, 10_000)], { segments: 8 });
  const arcVertices = 2 * 9 * 2;

  it("has two vertices per sample, a plug per end and one draw range for everything", () => {
    expect(mesh.arcCount).toBe(2); // arcs without two different, existing ends are left out
    expect(mesh.plugCount).toBe(4);
    expect(mesh.vertexCount).toBe(arcVertices + 4 * 4);
    expect(mesh.position.length).toBe(mesh.vertexCount * 3);
    expect(mesh.index.length).toBe(2 * 8 * 6 + 4 * 6);
    expect(Math.max(...mesh.index)).toBe(mesh.vertexCount - 1);
  });

  it("tapers from the source to the target", () => {
    const width = (vertex: number) => mesh.params[vertex * 4 + 3]!;
    expect(width(0)).toBeCloseTo(6, 5);
    expect(width(16)).toBeCloseTo(6 * ARC_TAPER, 5);
    for (let k = 1; k <= 8; k++) expect(width(k * 2)).toBeLessThan(width(k * 2 - 2));
    // A thin arc never gets thinner than the minimum.
    expect(width(18 + 16)).toBeCloseTo(ARC_END_MIN_PX, 5);
  });

  it("carries side, position along the arc, colour and dashes per vertex", () => {
    expect([mesh.params[0], mesh.params[4]]).toEqual([-1, 1]);
    expect(mesh.params[1]).toBe(0);
    expect(mesh.params[16 * 4 + 1]).toBeCloseTo(1, 6);
    expect(mesh.params[16 * 4 + 2]).toBeCloseTo(mesh.style[1]!, 3); // metres at the end = length of the arc
    expect([...mesh.color.subarray(0, 4)]).toEqual([10, 20, 30, 255]);
    expect([...mesh.color.subarray(18 * 4, 18 * 4 + 4)]).toEqual([200, 100, 50, 128]);
    expect(mesh.style[0]).toBe(0);
    expect(mesh.style[18 * 2]).toBe(1);
  });

  it("marks a dotted arc with pattern 2, dotted before dashed (dispatch of the lens Path)", () => {
    const dotted = buildArcMesh(index, [stroke(a[0]!, c[0]!, { dotted: true }), stroke(a[1]!, b[0]!, { dotted: true, dashed: true }), stroke(a[0]!, c[0]!, { dashed: true })], { segments: 8 });
    expect(dotted.style[0]).toBe(2);
    expect(dotted.style[18 * 2]).toBe(2);
    expect(dotted.style[2 * 18 * 2]).toBe(1);
    expect(arcStrokes([{ from: 1, to: 2, arc: { from: "a", to: "b", kind: "inherit", count: 1, edges: 1, uncertain: false, distance: 1 }, pattern: "dotted" }])[0]!.dotted).toBe(true);
    expect(arcStrokes([{ from: 1, to: 2, arc: { from: "a", to: "b", kind: "call", count: 1, edges: 1, uncertain: true, distance: 1 } }])[0]).toMatchObject({ dashed: true });
    expect(arcStrokes([{ from: 1, to: 2, arc: { from: "a", to: "b", kind: "call", count: 1, edges: 1, uncertain: true, distance: 1 } }])[0]!.dotted).toBeUndefined();
  });

  it("keeps the width of an even arc from end to end (\"changed together\" has no direction)", () => {
    const even = buildArcMesh(index, [stroke(a[0]!, c[0]!, { even: true })], { segments: 8 });
    for (let k = 0; k <= 8; k++) expect(even.params[k * 2 * 4 + 3]).toBeCloseTo(6, 5);
    // Its plugs are as wide at both ends.
    expect(even.params[18 * 4 + 3]).toBeCloseTo(even.params[22 * 4 + 3]!, 5);
  });

  it("gives every vertex a unit direction of travel", () => {
    for (let v = 0; v < mesh.vertexCount; v++) {
      expect(Math.hypot(mesh.tangent[v * 3]!, mesh.tangent[v * 3 + 1]!, mesh.tangent[v * 3 + 2]!)).toBeCloseTo(1, 5);
    }
    // Leaving a roof the arc goes up.
    expect(mesh.tangent[1]).toBeGreaterThan(0.3);
  });

  it("marks every end at a roof or on the ground with an upright plug, wider than the arc", () => {
    const plug = (n: number) => Array.from({ length: 4 }, (_, k) => arcVertices + n * 4 + k);
    const y = (v: number) => mesh.position[v * 3 + 1]!;
    // First arc: plug 0 at the source, plug 1 at the target.
    const source = plug(0);
    const target = plug(1);
    const start = [mesh.position[0]!, mesh.position[1]!, mesh.position[2]!];
    for (const v of source) {
      expect(mesh.position[v * 3]).toBeCloseTo(start[0]!, 5);
      expect(mesh.position[v * 3 + 2]).toBeCloseTo(start[2]!, 5);
      expect([mesh.tangent[v * 3], mesh.tangent[v * 3 + 1], mesh.tangent[v * 3 + 2]]).toEqual([0, 1, 0]);
      expect(mesh.params[v * 4 + 1]).toBe(0);
      expect(mesh.params[v * 4 + 3]).toBeGreaterThan(6); // wider than the arc at its source
      expect(mesh.style[v * 2]).toBe(0);
    }
    // It reaches from just below the end to a little above it: it sits on the roof.
    expect(y(source[0]!)).toBeLessThan(start[1]!);
    expect(y(source[0]!)).toBeGreaterThan(start[1]! - 0.5);
    expect(y(source[2]!)).toBeGreaterThan(start[1]! + 0.5);
    expect(y(source[2]!)).toBeLessThan(start[1]! + 1.5);
    for (const v of target) {
      expect(mesh.params[v * 4 + 1]).toBe(1);
      expect(mesh.params[v * 4 + 3]).toBeGreaterThan(6 * ARC_TAPER); // the thin end is seen to arrive
    }
    expect([...mesh.color.subarray(source[0]! * 4, source[0]! * 4 + 4)]).toEqual([10, 20, 30, 255]);
  });

  it("puts no plug where an arc leaves a floor", () => {
    const floors = buildArcMesh(index, [stroke(a[8]!, c[0]!, { fromHeight: 20 }), stroke(a[0]!, a[8]!, { toHeight: 30 }), stroke(a[8]!, b[8]!, { fromHeight: 10, toHeight: 10 })], { segments: 8 });
    expect(floors.plugCount).toBe(2);
    expect(floors.vertexCount).toBe(3 * 9 * 2 + 2 * 4);
  });

  it("builds 500 arcs in a few milliseconds", () => {
    const many: ArcStroke[] = Array.from({ length: 500 }, (_, i) => stroke(a[i % 9]!, grid.buildings[1 + (i % 3)]![(i * 7) % 9]!));
    // Best of three: the first run pays for compiling, and other test files run at the same time.
    let ms = Infinity;
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      const big = buildArcMesh(index, many);
      ms = Math.min(ms, performance.now() - t0);
      expect(big.arcCount).toBe(500);
    }
    expect(ms).toBeLessThan(100);
  });
});
