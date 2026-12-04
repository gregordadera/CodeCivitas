import { describe, expect, it } from "vitest";
import { Flag, Roof } from "@codecivitas/core";
import { arcAnchor, arcControlPoints, arcEnd, buildArcMesh, ROOF_GAP } from "../src/render/arc-geometry.js";
import { buildCityIndex } from "../src/render/city-index.js";
import {
  bodyHeight,
  bodyHeightOf,
  CUTAWAY_STAGGER,
  facadePoint,
  pickSlab,
  slabMiddle,
  slabOpenness,
  slabSeam,
  type CutSlab,
} from "../src/render/cutaway.js";
import { floorsPose, FLOORS_TILTS } from "../src/render/framing.js";
import { pickRay } from "../src/render/pick.js";
import { gridCity } from "./helpers.js";

const { city, buildings } = gridCity();
const index = buildCityIndex(city);
/** Building in the middle of the first district: lot 14..20 × 29..35 from the grid, 25 m tall. */
const node = buildings[0]![4]!;
const lot = Array.from(city.lot.slice(node * 4, node * 4 + 4)) as [number, number, number, number];
const [x0, z0, w, d] = lot;
const cx = x0 + w / 2;
const cz = z0 + d / 2;
const height = city.height[node]!;

const slabs: CutSlab[] = [
  { bottom: 20, top: 25, color: "#111111" },
  { bottom: 5, top: 20, color: "#222222" },
  { bottom: 0, top: 5, color: "#333333" },
];

describe("cutaway geometry", () => {
  it("leaves room for the roof: the slabs fill the body", () => {
    expect(bodyHeight(Roof.Flat, 0, 10, 10, 30)).toBe(30);
    expect(bodyHeight(Roof.Truss, 0, 10, 10, 30)).toBe(27);
    expect(bodyHeight(Roof.Gable, 0, 10, 20, 30)).toBeCloseTo(26.5, 10);
    expect(bodyHeight(Roof.Kiosk, 0, 10, 10, 4)).toBe(2);
    expect(bodyHeight(Roof.Other, 0, 10, 10, 30)).toBe(27);
    // A building that was not analysed has no roof.
    expect(bodyHeight(Roof.Gable, Flag.NotAnalyzed, 10, 20, 30)).toBe(30);
    expect(bodyHeightOf(city, node)).toBe(height);
    expect(bodyHeightOf(city, 0)).toBe(0);
  });

  it("keeps the seam small against the thinnest slab and against the building", () => {
    expect(slabSeam(1, 60)).toBeCloseTo(0.2, 10);
    expect(slabSeam(10, 60)).toBeCloseTo(0.54, 10);
    expect(slabSeam(0, 60)).toBe(0);
  });

  it("opens from the top down", () => {
    expect(slabOpenness(0, 0)).toBe(0);
    expect(slabOpenness(1, 0)).toBe(1);
    expect(slabOpenness(1, 1)).toBe(1);
    // Half way the top slab is further than the lowest one, which has only just started.
    const top = slabOpenness(0.5, 0);
    const lowest = slabOpenness(0.5, 1);
    expect(top).toBeGreaterThan(lowest);
    expect(slabOpenness(CUTAWAY_STAGGER / (1 + CUTAWAY_STAGGER), 1)).toBe(0);
  });

  it("finds the slab a ray meets first", () => {
    // From the south, level: the middle slab.
    const level = { ox: cx, oy: 12, oz: z0 + d + 50, dx: 0, dy: 0, dz: -1 };
    expect(pickSlab(level, city.lot, node * 4, slabs)).toEqual({ slab: 1, t: 50 });
    // From above: the top slab, at its top face.
    const down = { ox: cx, oy: 100, oz: cz, dx: 0, dy: -1, dz: 0 };
    expect(pickSlab(down, city.lot, node * 4, slabs)).toEqual({ slab: 0, t: 75 });
    // Low from the south: the lowest slab. Next to the building: none.
    expect(pickSlab({ ...level, oy: 2 }, city.lot, node * 4, slabs)?.slab).toBe(2);
    expect(pickSlab({ ...level, ox: cx + w }, city.lot, node * 4, slabs)).toBeNull();
    // From the street in front of it the ray test of the city meets the building at the same distance.
    const near = { ...level, oz: z0 + d + 3 };
    expect(pickSlab(near, city.lot, node * 4, slabs)?.t).toBe(3);
    expect(pickRay(index, near)).toMatchObject({ node, t: 3 });
    // From further away a taller building of the next row stands in front: the renderer then gives it the pointer.
    expect(pickRay(index, level)?.node).not.toBe(node);
  });

  it("puts a point on the side of the building that faces a ground point", () => {
    expect(facadePoint(city.lot, node * 4, 7, cx, cz + 100)).toEqual([cx, 7, z0 + d]);
    expect(facadePoint(city.lot, node * 4, 7, cx - 100, cz)).toEqual([x0, 7, cz]);
    // Towards a corner: the corner. With a gap: further out along the same line.
    const corner = facadePoint(city.lot, node * 4, 3, cx + 50, cz + 50);
    expect(corner[0]).toBeCloseTo(x0 + w, 10);
    expect(corner[2]).toBeCloseTo(z0 + d, 10);
    const out = facadePoint(city.lot, node * 4, 3, cx + 100, cz, 0.5);
    expect(out).toEqual([x0 + w + 0.5, 3, cz]);
    // No direction (the point is the middle itself): the south side.
    expect(facadePoint(city.lot, node * 4, 3, cx, cz)).toEqual([cx, 3, z0 + d]);
    expect(slabMiddle(slabs[1]!)).toBe(12.5);
  });
});

describe("arcs that start at a floor", () => {
  const other = buildings[1]![4]!; // same row, further east
  it("attach to the side of the building at the height of the floor, facing the other end", () => {
    const points = arcControlPoints(index, node, other, 0, undefined, { from: 7 });
    expect(points[1]).toBe(7);
    expect(points[0]).toBeGreaterThan(x0 + w); // just outside the east facade
    expect(points[0]).toBeLessThan(x0 + w + 1);
    expect(points[2]).toBeCloseTo(cz, 6);
    // The far end is at the roof, as for an arc between two buildings.
    expect(points.slice(-3)).toEqual(arcAnchor(index, other));
    // The same for an arc that ends at a floor.
    const back = arcControlPoints(index, other, node, 0, undefined, { to: 7 });
    expect(back.slice(-3)[1]).toBe(7);
    expect(back.slice(0, 3)).toEqual(arcAnchor(index, other));
  });

  it("rise from the floor and stay roof arcs without a height", () => {
    const withHeight = arcControlPoints(index, node, other, 0, undefined, { from: 7 });
    expect(withHeight[4]).toBeGreaterThan(7);
    expect(arcControlPoints(index, node, other, 0, undefined, {})).toEqual(arcControlPoints(index, node, other));
    // A height above the roof is the roof edge; a district has no floors.
    expect(arcControlPoints(index, node, other, 0, undefined, { from: 999 })[1]).toBe(height);
    const district = city.parent[other]!;
    const facing = arcEnd(index, district, city.lot[node * 4]! + city.lot[node * 4 + 2]! / 2, city.lot[node * 4 + 1]! + city.lot[node * 4 + 3]! / 2);
    expect(arcControlPoints(index, district, node, 0, undefined, { from: 5 }).slice(0, 3)).toEqual(facing);
  });

  it("reach the mesh through the stroke", () => {
    const stroke = { from: node, to: other, width: 3, dashed: false, color: [1, 2, 3] as const, opacity: 1 };
    const roof = buildArcMesh(index, [stroke]);
    const floor = buildArcMesh(index, [{ ...stroke, fromHeight: 7 }]);
    expect(roof.position[1]).toBeCloseTo(height + ROOF_GAP, 5);
    expect(floor.position[1]).toBeCloseTo(7, 5);
    expect(floor.arcCount).toBe(1);
  });
});

describe("camera for an opened building", () => {
  const view = { fovY: 45, aspect: 16 / 9, azimuth: 0, minDistance: 2, maxDistance: 5000 };
  it("looks at the building from the side, flat when nothing stands in the way", () => {
    // The corner building of the last row faces open ground to the south.
    const free = buildings[0]![7]!;
    const pose = floorsPose(index, free, view);
    expect(pose.azimuth).toBe(0);
    expect(pose.polar).toBe(FLOORS_TILTS[0]);
    expect(pose.position[1]).toBeGreaterThan(0);
  });

  it("turns or tilts until the building itself is the first thing in the way", () => {
    // The lowest building of the district stands behind taller ones when seen from the south.
    const hidden = buildings[0]![0]!;
    const pose = floorsPose(index, hidden, view);
    const aim = [city.lot[hidden * 4]! + 3, city.height[hidden]! * 0.64, city.lot[hidden * 4 + 1]! + 3];
    const dx = aim[0]! - pose.position[0];
    const dy = aim[1]! - pose.position[1];
    const dz = aim[2]! - pose.position[2];
    const length = Math.hypot(dx, dy, dz);
    const hit = pickRay(index, { ox: pose.position[0], oy: pose.position[1], oz: pose.position[2], dx: dx / length, dy: dy / length, dz: dz / length });
    expect(hit?.node).toBe(hidden);
  });
});
