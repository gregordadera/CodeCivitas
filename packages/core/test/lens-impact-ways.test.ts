import { describe, expect, it } from "vitest";
import {
  buildCity,
  IMPACT_LIMITS,
  ImpactBit,
  impactCertainWay,
  impactLegend,
  impactOf,
  impactSummaryText,
  impactTestTypes,
  impactTestsText,
  impactWayText,
  type CityPackage,
  type Model,
} from "../src/index.js";
import { makeModel, nodeIndex, tid } from "./model-builder.js";

const at = (city: CityPackage, ref: string) => nodeIndex(city).get(tid(ref))!;
const label = (city: CityPackage) => (node: number) => city.strings[city.labelRef[node]!]!;

/**
 * X → Y reads "X uses Y". A is selected.
 * - S → A certain: certainly direct.
 * - C → A uncertain, C → B and B → A certain: direct only uncertain, established in two steps over B.
 * - U → A uncertain only: reached only through an uncertain relation.
 * - Lone: unreachable.
 * - In the test project: OrderTests → B (a test class the provider maps to A), Fixture → A (a helper, not mapped).
 */
function ways(): Model {
  return makeModel(
    [{ name: "Core" }, { name: "Core.Tests", isTest: true }],
    [
      { project: "Core", ns: "Core", name: "A" },
      { project: "Core", ns: "Core", name: "B" },
      { project: "Core", ns: "Core", name: "C" },
      { project: "Core", ns: "Core", name: "S" },
      { project: "Core", ns: "Core", name: "U" },
      { project: "Core", ns: "Core", name: "Lone" },
      { project: "Core.Tests", ns: "Core.Tests", name: "OrderTests" },
      { project: "Core.Tests", ns: "Core.Tests", name: "Fixture" },
    ],
    [
      ["Core|Core.S", "Core|Core.A", "use", 1],
      ["Core|Core.C", "Core|Core.A", "use", 1, true],
      ["Core|Core.C", "Core|Core.B", "call", 1],
      ["Core|Core.B", "Core|Core.A", "use", 1],
      ["Core|Core.U", "Core|Core.A", "use", 1, true],
      ["Core.Tests|Core.Tests.OrderTests", "Core|Core.B", "call", 1],
      ["Core.Tests|Core.Tests.Fixture", "Core|Core.A", "use", 1],
    ],
  );
}

describe("lens Impact: the shortest way and the certain way", () => {
  const { city } = buildCity(ways());
  const r = impactOf(city, [tid("Core|Core.A")]);
  const name = label(city);

  it("certain and direct: no mark, no second distance", () => {
    const s = at(city, "Core|Core.S");
    expect(r.distance[s]).toBe(1);
    expect(r.certainDistance[s]).toBe(1);
    expect(r.bits[s]! & (ImpactBit.Uncertain | ImpactBit.NearerUncertain)).toBe(0);
    expect(impactWayText(r, s, name)).toBeNull();
  });

  it("reached only through uncertain relations: marked, no certain distance", () => {
    const u = at(city, "Core|Core.U");
    expect(r.distance[u]).toBe(1);
    expect(r.certainDistance[u]).toBe(0);
    expect(r.bits[u]! & ImpactBit.Uncertain).toBeTruthy();
    expect(r.bits[u]! & ImpactBit.NearerUncertain).toBe(0);
    expect(impactCertainWay(r, u)).toEqual([]);
    expect(impactWayText(r, u, name)).toBe("Only through relations the provider marks uncertain (reflection, dynamic calls, unresolved injection).");
  });

  it("uncertain and direct with a certain way around: both distances, and the way that was found", () => {
    const c = at(city, "Core|Core.C");
    expect(r.distance[c]).toBe(1);
    expect(r.certainDistance[c]).toBe(2);
    // Certainly affected: not counted with the uncertain ones, but marked as nearer only through an uncertain one.
    expect(r.bits[c]! & ImpactBit.Uncertain).toBe(0);
    expect(r.bits[c]! & ImpactBit.NearerUncertain).toBeTruthy();
    expect(impactCertainWay(r, c).map(name)).toEqual(["B"]);
    expect(impactWayText(r, c, name)).toBe("Direct use possible (through an uncertain relation). A dependency is established in 2 steps (via B).");
    // Without names no intermediate type is named.
    expect(impactWayText(r, c)).toBe("Direct use possible (through an uncertain relation). A dependency is established in 2 steps.");
    expect(r.total.nearerUncertain).toBe(1);
    expect(r.total.uncertain).toBe(1);
  });

  it("unreachable: no distance at all", () => {
    const lone = at(city, "Core|Core.Lone");
    expect(r.distance[lone]).toBe(0);
    expect(r.certainDistance[lone]).toBe(0);
    expect(r.stage[lone]).toBe(0);
    expect(impactWayText(r, lone, name)).toBeNull();
  });

  it("names a farther certain way by its steps", () => {
    // D uses C certainly: shortest 2 (over the uncertain C → A), certain 3 (D → C → B → A).
    const model = ways();
    model.types.push({ ...model.types.find((t) => t.name === "S")!, id: tid("Core|Core.D"), name: "D", qualifiedName: "Core.D", files: [{ path: "Core/D.cs", start: 1, end: 41 }] });
    model.edges.push({ from: tid("Core|Core.D"), to: tid("Core|Core.C"), kind: "use", count: 1 });
    const built = buildCity(model).city;
    const rr = impactOf(built, [tid("Core|Core.A")]);
    const d = at(built, "Core|Core.D");
    expect(rr.distance[d]).toBe(2);
    expect(rr.certainDistance[d]).toBe(3);
    expect(impactCertainWay(rr, d).map(label(built))).toEqual(["C", "B"]);
    expect(impactWayText(rr, d, label(built))).toBe("At distance 2 only through uncertain relations. A dependency is established in 3 steps (via C → B).");
  });
});

describe("lens Impact: types in test projects are not tests by themselves", () => {
  const { city } = buildCity(ways());
  const r = impactOf(city, [tid("Core|Core.A")]);

  it("counts them by their project and says so", () => {
    expect(r.total.tests).toBe(2);
    expect(impactSummaryText(r)).toBe("4 types in 1 city, 2 types in test projects");
    expect(impactLegend(r).find((x) => x.kind === "tests")!.label).toBe("in test projects");
    expect(IMPACT_LIMITS.some((x) => x.includes("counted by their project"))).toBe(true);
  });

  it("names the classes of mapped test methods apart from a helper in the test project", () => {
    const mapped = impactTestTypes(city, r, [tid("Core.Tests|Core.Tests.OrderTests")]);
    expect(mapped.mapped.map(label(city))).toEqual(["OrderTests"]);
    expect(mapped.other).toBe(1);
    expect(impactTestsText(r, mapped, label(city))).toBe(
      "2 types in test projects: OrderTests holds test methods the provider maps to the selection; 1 other is counted by its project only (a fixture, fake, helper or a test the provider does not map)",
    );
    // A test class outside the dependents is no type of the impact.
    expect(impactTestTypes(city, r, [tid("Core|Core.Lone")]).mapped).toEqual([]);
  });

  it("says what an older or reduced model cannot tell", () => {
    expect(impactTestsText(r, null)).toBe("2 types in test projects, counted by their project: which of them are tests, fixtures or helpers the model does not say");
    const none = impactTestTypes(city, r, []);
    expect(impactTestsText(r, none)).toBe("2 types in test projects, counted by their project: the provider maps no test method to the selection");
  });
});
