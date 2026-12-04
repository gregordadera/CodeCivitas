import { describe, expect, it } from "vitest";
import { buildCity, checkCity, encodeCity, isContainer, summarizeAbroad, type CityPackage } from "@codecivitas/core";
import { abroadProblems } from "../../core/test/abroad-check.js";
import { generateModel, PRESETS } from "../src/generator.js";

const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

describe("abroad in the sample city", () => {
  for (const preset of ["tiny", "S", "M"] as const) {
    it(`preset ${preset}: harbour, neighbour countries and crossings keep every promise, and every road is laid`, { timeout: 120_000 }, () => {
      const { city } = buildCity(generateModel({ ...PRESETS[preset], members: false }));
      expect(checkCity(city)).toEqual([]);
      const check = abroadProblems(city);
      expect(check.problems).toEqual([]);
      const a = city.abroad!;
      expect(a.unrouted).toBe(0);
      expect(a.omittedRoads).toBe(0);
      expect(a.omittedGates).toBe(0);
      expect(a.roads.length).toBe(a.gates.reduce((n, g) => n + g.users.length, 0));
      // Roads keep off the water of other regions where they can; it is the exception, not the rule.
      expect(check.foreignWater / Math.max(1, check.length)).toBeLessThan(0.25);
    });
  }

  it("preset S shows every kind: warehouses and containers, two neighbour countries and a vendor folder, found, missing, not checked, unresolved", () => {
    const { city } = buildCity(generateModel(PRESETS.S));
    const s = summarizeAbroad(city)!;
    expect(s.packages).toBeGreaterThan(20);
    expect(s.warehouses).toBeGreaterThan(0);
    expect(s.containers).toBeGreaterThan(0);
    expect(s.drifting).toBe(1);
    expect(s.countries.map((c) => c.label).sort()).toEqual(["Platform.Auth", "Shared", "vendor"]);
    expect(s.projects).toEqual({ found: 2, missing: 1, notChecked: 1 });
    expect(s.unresolved).toBe(2);
    expect(s.closed).toBe(3);
    expect(city.abroad!.origin).toBe("fact");
    expect(city.abroad!.by).toBe("sample");
    // The package written in two spellings is one lot.
    expect(city.abroad!.packages.filter((p) => p.name.toLowerCase() === "newtonsoft.json")).toHaveLength(1);
    expect(city.abroad!.packages.some(isContainer)).toBe(true);
  });

  it("is the same byte for byte when built again, and with the plan of the first build", () => {
    const model = generateModel({ ...PRESETS.S, members: false });
    const first = buildCity(model);
    expect(bytes(buildCity(model).city)).toBe(bytes(first.city));
    expect(bytes(buildCity(model, { plan: first.plan }).city)).toBe(bytes(first.city));
  });

  it("changes nothing but the field abroad: the same city without references, lot for lot", () => {
    const withRefs = buildCity(generateModel({ ...PRESETS.S, members: false })).city;
    const without = buildCity(generateModel({ ...PRESETS.S, members: false, references: false })).city;
    expect(without.abroad).toBeUndefined();
    const { abroad: _, ...rest } = withRefs;
    expect(bytes(rest as CityPackage)).toBe(bytes(without));
  });
});
