import { describe, expect, it } from "vitest";
import {
  BoxIndex,
  boxOf,
  inBox,
  insideIntervals,
  subtractIntervals,
  unionIntervals,
  type Box,
} from "../src/render/land-rects.js";

describe("boxes on the ground", () => {
  it("a box from a lot contains its border", () => {
    const b = boxOf(10, 20, 30, 40);
    expect(b).toEqual({ x0: 10, z0: 20, x1: 40, z1: 60 });
    expect(inBox(b, 10, 20)).toBe(true);
    expect(inBox(b, 40, 60)).toBe(true);
    expect(inBox(b, 40.01, 60)).toBe(false);
  });

  it("the index finds the boxes at a point, also where coordinates are negative", () => {
    const boxes: (Box & { name: string })[] = [
      { ...boxOf(0, 0, 100, 10), name: "a" },
      { ...boxOf(50, 0, 10, 300), name: "b" },
      { ...boxOf(-400, -90, 30, 30), name: "west" },
    ];
    const index = new BoxIndex(boxes, 64);
    expect(index.at(55, 5).map((b) => b.name)).toEqual(["a", "b"]);
    expect(index.at(55, 250).map((b) => b.name)).toEqual(["b"]);
    expect(index.at(-380, -70).map((b) => b.name)).toEqual(["west"]);
    expect(index.at(200, 200)).toEqual([]);
    expect(index.has(-380, -70)).toBe(true);
    expect(index.has(-300, -70)).toBe(false);
    // A query by a rectangle names every box once, however many cells it covers.
    expect(index.query({ x0: -500, z0: -100, x1: 500, z1: 500 }).map((b) => b.name).sort()).toEqual(["a", "b", "west"]);
    expect(index.query({ x0: 70, z0: 20, x1: 90, z1: 40 })).toEqual([]);
    expect(index.items).toHaveLength(3);
  });
});

describe("intervals along a line", () => {
  it("merges what overlaps or touches", () => {
    expect(unionIntervals([[5, 8], [0, 2], [2, 4], [7, 12]])).toEqual([[0, 4], [5, 12]]);
    expect(unionIntervals([])).toEqual([]);
  });

  it("leaves what the holes do not cover", () => {
    expect(subtractIntervals(0, 20, [[5, 8], [12, 30]])).toEqual([[0, 5], [8, 12]]);
    expect(subtractIntervals(0, 10, [])).toEqual([[0, 10]]);
    expect(subtractIntervals(0, 10, [[-5, 20]])).toEqual([]);
  });

  it("says where a line lies inside boxes, by the distance from its start, in both directions", () => {
    const water = [boxOf(10, 0, 4, 100), boxOf(30, 0, 6, 100)];
    expect(insideIntervals(0, 50, 40, 50, water)).toEqual([[10, 14], [30, 36]]);
    // The same line walked back: distances count from the other end.
    expect(insideIntervals(40, 50, 0, 50, water)).toEqual([[4, 10], [26, 30]]);
    // Along z, and past the boxes.
    expect(insideIntervals(12, -20, 12, 20, water)).toEqual([[20, 40]]);
    expect(insideIntervals(0, 150, 40, 150, water)).toEqual([]);
  });
});
