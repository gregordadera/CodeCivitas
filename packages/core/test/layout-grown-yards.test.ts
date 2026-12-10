import { describe, expect, it } from "vitest";
import { buildCity, encodeCity, type CityPackage, type Model } from "@codecivitas/core";
import { createRandom, lotsById, makeModel, streetConflicts, type TypeSpec } from "./model-builder.js";

/**
 * A building field that grows keeps the yards of the buildings along its old edge. A yard is cut off where it reaches
 * beyond the field (`Occupancy.mark`); when the field then grew (`reconcileField`: a strip in the south, east or north
 * for a building too large for any free lot), the cells of the cut-off yard stayed free. A building placed after that
 * could stand closer to an old one than their street (`STREETS`), and laying the city out again with the plan it had
 * just produced moved a building: the layout with a plan was not settled.
 */

const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

/** One district of classes M0, M1, … with the given member counts (their size classes), plus `extra`. */
function district(members: number[], extra: TypeSpec[] = []): Model {
  const types: TypeSpec[] = members.map((m, i) => ({ project: "App", ns: "App.Core", name: `M${i}`, members: m }));
  return makeModel([{ name: "App" }], [...types, ...extra]);
}

/** IDs of the nodes whose lot differs between the two cities. */
function moved(before: CityPackage, after: CityPackage): string[] {
  const lots = lotsById(before);
  return [...lotsById(after)].filter(([id, lot]) => lots.get(id) !== lot).map(([id]) => id);
}

describe("a building field that grows keeps the yards along its old edge", () => {
  it("a large class grows the field south, the next one keeps its street, and the new plan gives the same city again", () => {
    const members = [15, 5, 15, 15, 70, 70, 15, 15, 50, 5, 15, 30];
    const base = buildCity(district(members));
    // A0 fits no free lot: the field grows a strip in the south. Z0 comes after it and takes a lot below M8, which
    // stood at the old southern edge with its yard cut off; before, Z0's yard reached onto M8's.
    const model = district(members, [
      { project: "App", ns: "App.Core", name: "A0", members: 50 },
      { project: "App", ns: "App.Core", name: "Z0", members: 70 },
    ]);
    const next = buildCity(model, { plan: base.plan });
    expect(next.report.relaid).toEqual([]);
    expect(streetConflicts(next.city)).toBe(0);
    const again = buildCity(model, { plan: next.plan });
    expect(moved(next.city, again.city)).toEqual([]);
    expect(bytes(again.city)).toBe(bytes(next.city));
  });

  it("over a few generations of large and small classes, each new plan gives the same city again (40 seeds)", () => {
    // Before, 5 of these 40 seeds moved a building when laid out again with their own plan.
    const SIZES = [1, 5, 15, 30, 50, 70];
    const unsettled: string[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const r = createRandom(seed);
      const pick = (from: number) => SIZES[from + Math.floor(r() * (SIZES.length - from))]!;
      const members = Array.from({ length: 2 + Math.floor(r() * 25) }, () => pick(0));
      const extra: TypeSpec[] = [];
      let current = buildCity(district(members));
      for (let gen = 0; gen < 4; gen++) {
        // A large class first (it may grow the field), then a few of any size after it in the alphabet.
        extra.push({ project: "App", ns: "App.Core", name: `A${gen}`, members: pick(3) });
        const count = 1 + Math.floor(r() * 3);
        for (let i = 0; i < count; i++) extra.push({ project: "App", ns: "App.Core", name: `Z${gen}x${i}`, members: pick(0) });
        const model = district(members, extra);
        const next = buildCity(model, { plan: current.plan });
        const again = buildCity(model, { plan: next.plan });
        const changed = moved(next.city, again.city);
        if (changed.length > 0 || streetConflicts(next.city) > 0) unsettled.push(`seed ${seed}, generation ${gen}: ${changed.join(", ")}`);
        current = next;
      }
    }
    expect(unsettled).toEqual([]);
  });
});
