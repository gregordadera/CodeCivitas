import { describe, expect, it } from "vitest";
import {
  buildCity,
  cityCrossings,
  Crossing,
  CrossingFlag,
  NodeKind,
  summarizeLandscape,
  type CityPlan,
  type Model,
  type TypeNode,
} from "@codecivitas/core";
import { landscapeProblems } from "../../core/test/landscape-check.js";
import { createRandom } from "../../core/test/model-builder.js";
import { generateModel, PRESETS } from "../src/generator.js";

/** Margins of the plan by node ID: indices shift when types come and go, IDs do not. */
const marginsById = (plan: CityPlan) => {
  const out: Record<string, number> = {};
  const m = plan.margins ?? [];
  for (let i = 0; i < m.length; i += 2) out[plan.ids[m[i]!]!] = m[i + 1]!;
  return out;
};

describe("landscape of the sample city", () => {
  for (const preset of ["S", "M", "L"] as const) {
    it(`preset ${preset}: every crossing crosses the border between its two sides and nothing else`, { timeout: 120_000 }, () => {
      const { city, report } = buildCity(generateModel({ ...PRESETS[preset], members: false }));
      expect(landscapeProblems(city)).toEqual([]);
      expect(report.unrouted).toBe(0);
      expect(city.crossingsComplete).toBe(true);
      // Every main connection has its crossing.
      const crossings = cityCrossings(city);
      const links = city.links!;
      const laid = new Set(crossings.filter((c) => c.kind !== Crossing.Footbridge).map((c) => `${c.from}>${c.to}`));
      for (let k = 0; k < links.length; k += 3) expect(laid.has(`${links[k]}>${links[k + 1]}`), `link ${k / 3}`).toBe(true);
      let cities = 0;
      for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City) cities++;
      expect(summarizeLandscape(city).forests).toBe(cities);
    });
  }

  it("preset S shows every kind: forest, water, roads, bridges, a ferry, a footbridge, against the flow", () => {
    // The tangled sample relates every pair of domains, so a minor crossing is among them.
    const { city } = buildCity(generateModel({ ...PRESETS.S, shape: "tangled" }));
    const s = summarizeLandscape(city);
    expect(s.forests).toBeGreaterThan(10);
    expect(s.waters).toBeGreaterThan(5);
    expect(s.mountains).toBe(true);
    expect(s.coast).toBe("south");
    expect(s.roads).toBeGreaterThan(0);
    expect(s.bridges).toBeGreaterThan(10);
    expect(s.ferries).toBeGreaterThan(0);
    expect(s.footbridges).toBeGreaterThan(0);
    expect(s.against).toBeGreaterThan(0);
    expect(s.unbridged.length).toBeGreaterThan(0);
    expect(cityCrossings(city).some((c) => c.flags & CrossingFlag.Minor)).toBe(true);
  });

  it("stays valid when the city is carried forward with its plan", { timeout: 120_000 }, () => {
    const model = generateModel({ ...PRESETS.S, members: false });
    const base = buildCity(model);
    const random = createRandom(31);
    let current = base;
    let types: TypeNode[] = model.types;
    for (let step = 0; step < 12; step++) {
      const place = types[Math.floor(random() * types.length)]!;
      const name = `Added${step}`;
      types = [...types, { ...place, id: place.id.replace(/\|.*$/, `|${place.ns}.${name}`), name, qualifiedName: `${place.ns}.${name}`, outer: null, metrics: { ...place.metrics, members: 30 } }];
      const next: Model = { ...model, types };
      current = buildCity(next, { plan: current.plan });
      expect(landscapeProblems(current.city), `step ${step}`).toEqual([]);
      expect(marginsById(current.plan)).toEqual(marginsById(base.plan));
    }
  });
});
