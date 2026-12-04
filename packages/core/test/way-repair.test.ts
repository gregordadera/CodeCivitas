import { describe, expect, it } from "vitest";
import { repairWay, REPAIR_REACH, wayHolds, type Rect } from "../src/layout/landscape.js";

const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, z0, x1, z1 });
const bounds = rect(-200, -200, 400, 400);
const hw = 3;
// From the east edge of a (x = 10) to the north edge of b (z = 40).
const a = rect(0, 0, 10, 20);
const b = rect(20, 40, 40, 60);
const way = [10, 10, 30, 10, 30, 40];

describe("repairWay: a kept way mended at its ends", () => {
  it("leaves a way that still ends on both edges alone", () => {
    expect(wayHolds(way, a, b, [], bounds, hw, [], 0)).toBe(true);
    expect(repairWay(way, a, b, hw)).toBeNull();
  });

  it("starts where the way leaves a side that grew over it", () => {
    const grown = rect(0, 0, 16, 20);
    expect(wayHolds(way, grown, b, [], bounds, hw, [], 0)).toBe(false);
    const mended = repairWay(way, grown, b, hw)!;
    expect(mended).toEqual([16, 10, 30, 10, 30, 40]);
    expect(wayHolds(mended, grown, b, [], bounds, hw, [], 0)).toBe(true);
  });

  it("cuts the way where a side grew past its first corner", () => {
    // a grew east beyond x = 30 and south to z = 25: the way leaves it going south at x = 30.
    const grown = rect(0, 0, 35, 25);
    const mended = repairWay(way, grown, b, hw)!;
    expect(mended).toEqual([30, 25, 30, 40]);
    expect(wayHolds(mended, grown, b, [], bounds, hw, [], 0)).toBe(true);
  });

  it("leads a straight stretch out of a side whose edge moved off the way", () => {
    const shrunk = rect(0, 0, 6, 20);
    const mended = repairWay(way, shrunk, b, hw)!;
    // The new stretch runs on in the line of the first one: no new corner.
    expect(mended).toEqual([6, 10, 30, 10, 30, 40]);
    expect(wayHolds(mended, shrunk, b, [], bounds, hw, [], 0)).toBe(true);
    // A side that moved north of the way: a stretch along z from its south edge, a new corner.
    const north = rect(0, -30, 20, 0);
    const up = repairWay(way, north, b, hw)!;
    expect(up).toEqual([10, 0, 10, 10, 30, 10, 30, 40]);
    expect(wayHolds(up, north, b, [], bounds, hw, [], 0)).toBe(true);
  });

  it("does not reach further than REPAIR_REACH, nor to a side beside the way", () => {
    expect(repairWay(way, rect(-80, 0, 10 - REPAIR_REACH - 1, 20), b, hw)).toBeNull();
    // Neither in line with the start along x nor along z.
    expect(repairWay(way, rect(-50, 30, -20, 60), b, hw)).toBeNull();
  });

  it("mends the far end the same way", () => {
    const grown = rect(20, 32, 40, 60);
    expect(repairWay(way, a, grown, hw)).toEqual([10, 10, 30, 10, 30, 32]);
    const moved = rect(20, 45, 40, 60);
    expect(repairWay(way, a, moved, hw)).toEqual([10, 10, 30, 10, 30, 45]);
    // Both ends at once.
    expect(repairWay(way, rect(0, 0, 14, 20), moved, hw)).toEqual([14, 10, 30, 10, 30, 45]);
  });

  it("gives up when a side swallowed the whole way", () => {
    expect(repairWay(way, rect(0, 0, 50, 50), b, hw)).toBeNull();
  });

  it("keeps a mended way only where it still holds: an obstacle on it lays it anew", () => {
    const grown = rect(0, 0, 16, 20);
    const mended = repairWay(way, grown, b, hw)!;
    expect(wayHolds(mended, grown, b, [rect(25, 0, 35, 20)], bounds, hw, [], 0)).toBe(false);
  });
});
