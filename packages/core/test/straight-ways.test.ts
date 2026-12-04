import { describe, expect, it } from "vitest";
import { buildCity, checkCity, cityCrossings } from "@codecivitas/core";
import { straighten } from "../src/layout/landscape.js";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { crossingWater, landscapeProblems } from "./landscape-check.js";

/**
 * Ways that cut the corner of the river of a third region: the grid search, weighted towards the goal, settled
 * for a stretch along a shore that dipped into the river of a region between the two sides, with a jog of a few metres
 * to the dry line beside it (30 m of bridge in foreign water in preset L, 63 m in presets M of seeds 1 to 10). Such ways
 * are searched again without the weight, and `straighten` moves single stretches onto the parallel line beside them.
 */

// A leaves westwards, the way runs south beside the river of a third region (its lot and belt `W`) and enters B from
// the east. The way as the grid search left it: along x 203, whose deck dips 3 m into W, a jog of 8 m at z 153 inside
// the belt, then along x 211, which is dry.
const a = { x0: 400, z0: 0, x1: 500, z1: 100 };
const b = { x0: 0, z0: 400, x1: 100, z1: 500 };
const W = { x0: 0, z0: 150, x1: 206, z1: 350 };
const lot = { x0: 10, z0: 160, x1: 196, z1: 340 };
const bounds = { x0: 0, z0: 0, x1: 600, z1: 600 };
const jogged = [400, 50, 203, 50, 203, 153, 211, 153, 211, 450, 100, 450];

describe("straighten", () => {
  it("takes out a jog into the river of a third region: one line, two corners fewer, dry", () => {
    expect(straighten(jogged, a, b, [lot], bounds, 4, [450, 50], [50, 450], [], [W], null)).toEqual([400, 50, 211, 50, 211, 450, 100, 450]);
  });

  it("does not move a way onto an earlier crossing of the same two sides; it moves the jog out of the river instead", () => {
    // An earlier bridge of the same two sides on the line x 211 north of the river.
    const busy = [{ x0: 209, z0: 60, x1: 213, z1: 140 }];
    expect(straighten(jogged, a, b, [lot], bounds, 4, [450, 50], [50, 450], busy, [W], null)).toEqual([400, 50, 203, 50, 203, 146, 211, 146, 211, 450, 100, 450]);
  });

  it("keeps a way that is as good as it gets, and one whose better line is blocked", () => {
    const straight = [400, 50, 211, 50, 211, 450, 100, 450];
    expect(straighten(straight, a, b, [lot], bounds, 4, [450, 50], [50, 450], [], [W], null)).toEqual(straight);
    // A box right of the dry line north of the river: x 211 there and the jog just north of the river are too close
    // to it, the way stays as it was.
    const box = { x0: 214, z0: 0, x1: 300, z1: 146 };
    expect(straighten(jogged, a, b, [lot, box], bounds, 4, [450, 50], [50, 450], [], [W], null)).toEqual(jogged);
  });

  it("keeps the first and the last stretch on the edge of their side and heading out of it", () => {
    // Moving the first stretch (z 50) onto the line of the third (z 153) would leave the edge of a (z 0 to 100).
    const way = straighten([400, 50, 300, 50, 300, 153, 250, 153, 250, 450, 100, 450], a, b, [lot], bounds, 4, [450, 50], [50, 450], [], [W], null);
    expect(way.slice(0, 2)).toEqual([400, 50]);
    expect(way.slice(-2)).toEqual([100, 450]);
    expect(way[2]!).toBeLessThan(400);
  });
});

describe("the ways of the sample cities stay out of the rivers of third regions", () => {
  // Seed 2 needs the search without the weight (a corner of a river that only a way with one more corner avoids),
  // seed 5 both the search and the straightening.
  for (const seed of [2, 5]) {
    it(`preset M, seed ${seed}`, { timeout: 120_000 }, () => {
      const model = generateModel({ ...PRESETS.M, seed });
      const built = buildCity(model);
      const { city } = built;
      expect(checkCity(city)).toEqual([]);
      expect(landscapeProblems(city)).toEqual([]);
      const water = crossingWater(city);
      const crossings = cityCrossings(city);
      const id = (i: number) => city.strings[city.idRef[i]!]!;
      for (const [k, w] of water.entries()) expect(w.foreign, crossings[k]!.sides.map(id).join(" -> ")).toBe(0);
      expect(city.crossingsComplete).toBe(true);
      // The plan lays the same ways again.
      expect(Array.from(buildCity(model, { plan: built.plan }).city.crossingPath!)).toEqual(Array.from(city.crossingPath!));
    });
  }
});
