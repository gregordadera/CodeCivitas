/**
 * Ways of the plan after a side grew: a way whose group grew north keeps its place beside the
 * children that kept theirs (`PlannedCrossing.shift`), a way whose side grew over its end or moved its edge off it is
 * mended at its ends (`repairWay`), and the neighbour countries abroad stay where the plan has them (`CityPlan.countries`).
 */

import { describe, expect, it } from "vitest";
import {
  buildCity,
  cityCrossings,
  encodeCity,
  followPlan,
  type CityPackage,
  type CityPlan,
  type Model,
  type ModelType,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { abroadProblems } from "./abroad-check.js";
import { landscapeProblems } from "./landscape-check.js";

const id = (city: CityPackage, i: number) => city.strings[city.idRef[i]!]!;
const lotOf = (city: CityPackage, i: number) => [...city.lot.subarray(i * 4, i * 4 + 4)].join(",");
const waysOf = (city: CityPackage): Map<string, string> => {
  const m = new Map<string, string>();
  for (const c of cityCrossings(city)) m.set(`${id(city, c.from)} ${id(city, c.to)} ${c.kind}`, c.path.map((p) => p.join(",")).join(" "));
  return m;
};

/** The model with a class as large as its largest one added beside `beside` (as in the hard cases of growth). */
function withBig(model: Model, beside: string, name: string): Model {
  const next = structuredClone(model);
  const outers = new Set(next.types.map((t) => t.outer).filter((o) => o !== null));
  const plain = next.types.filter((t) => t.outer === null && !outers.has(t.id) && !t.name.includes("<"));
  const biggest = plain.reduce((a, b) => (b.metrics.members > a.metrics.members ? b : a));
  const t = next.types.find((x) => x.id === beside)!;
  const added: ModelType = { ...structuredClone(t), id: t.id.replace(/\|.*$/, `|${t.ns}.${name}`), name, qualifiedName: `${t.ns}.${name}`, kind: "class", metrics: { ...biggest.metrics } };
  next.types.push(added);
  return next;
}

describe("ways and countries of the plan after a side grew", () => {
  const model = generateModel({ types: 600, seed: 6, members: true });
  const base = buildCity(model);

  it("keeps the ways of a group that grew north beside its children, which kept their place", () => {
    // Since metric ccl-6 seed 4 (seed 7 beside Search.Web.Handlers2.Services.SessionValidator now grows south): src grows
    // 32 m north towards the tests, its children keep their place; the ways from the three test cities end on its
    // northern edge and are mended there (55 of 213), all others stay point for point.
    const large = generateModel({ types: 2000, seed: 4, members: true });
    const first = buildCity(large);
    const next = buildCity(withBig(large, "t:Sample.Inventory.Web|Sample.Inventory.Web.Program", "Big4Program"), { plan: first.plan });
    expect(next.report.extended).toContain("~r:src");
    expect(next.report.waysLaid).toBe(0);
    expect(landscapeProblems(next.city)).toEqual([]);
    const before = waysOf(first.city);
    let same = 0;
    for (const [key, path] of waysOf(next.city)) if (before.get(key) === path) same++;
    expect(same).toBeGreaterThanOrEqual(before.size - next.report.waysRepaired);
  });

  it("moves a district that needs a strip straight south, down its own column", () => {
    const large = generateModel({ types: 2000, seed: 8, members: true });
    const first = buildCity(large);
    const next = buildCity(withBig(large, "t:Sample.Analytics.Core|Sample.Analytics.Core.Services.OrderRepository", "Edge6OrderRepository"), { plan: first.plan });
    expect(landscapeProblems(next.city)).toEqual([]);
    const at = new Map<string, number>();
    for (let i = 0; i < first.city.nodeCount; i++) at.set(id(first.city, i), i);
    const district = "~n:p:Sample.Analytics.Core|Sample.Analytics.Core.Services";
    let moved = 0;
    for (let i = 0; i < next.city.nodeCount; i++) {
      if (id(next.city, i) !== district && id(next.city, next.city.parent[i]!) !== district) continue;
      const j = at.get(id(next.city, i));
      if (j === undefined) continue;
      const [dx, dz] = [next.city.lot[i * 4]! - first.city.lot[j * 4]!, next.city.lot[i * 4 + 1]! - first.city.lot[j * 4 + 1]!];
      if (dx === 0 && dz === 0) continue;
      moved++;
      // Before, it went to the western border of its parent: 127 m west and 133 m south, 184 m.
      expect(dx).toBe(0);
      expect(dz).toBeGreaterThan(0);
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("mends the ways whose side grew over their end, and keeps all others point for point", () => {
    const changed = withBig(model, "t:Sample.Customers.Core|Sample.Customers.Core.PriceValidator", "Big0PriceValidator");
    const next = buildCity(changed, { plan: base.plan });
    expect(landscapeProblems(next.city)).toEqual([]);
    expect(abroadProblems(next.city).problems).toEqual([]);
    expect(next.report.waysLaid).toBe(0);
    expect(next.report.waysRepaired).toBeGreaterThan(0);
    // Every way between two cities that kept their lots, where nothing new stands, lies where it lay.
    const before = waysOf(base.city);
    const after = waysOf(next.city);
    const lots = new Map<string, string>();
    for (let i = 0; i < base.city.nodeCount; i++) lots.set(id(base.city, i), lotOf(base.city, i));
    let same = 0;
    let both = 0;
    for (const c of cityCrossings(next.city)) {
      const key = `${id(next.city, c.from)} ${id(next.city, c.to)} ${c.kind}`;
      if (!before.has(key)) continue;
      both++;
      if (before.get(key) === after.get(key)) same++;
    }
    expect(both).toBeGreaterThan(50);
    // Mended ways change one or two points; all others stay point for point.
    expect(same).toBeGreaterThanOrEqual(both - next.report.waysRepaired);
    // Its own plan keeps every way as it is now.
    const again = buildCity(changed, { plan: next.plan });
    expect(again.report).toMatchObject({ waysRepaired: 0, waysLaid: 0 });
    expect(JSON.stringify(encodeCity(again.city))).toBe(JSON.stringify(encodeCity(next.city)));
  });

  it("writes the neighbour countries into the plan and keeps them there, whatever their cities do", () => {
    const abroad = base.city.abroad!;
    expect(abroad.countries.length).toBeGreaterThan(0);
    const plan = base.plan;
    expect(plan.countries).toBeDefined();
    // Per country: side, start, number of crossings, their indices in the order of the plots.
    let k = 0;
    for (const c of abroad.countries) {
      expect(plan.countries!.slice(k, k + 3 + c.gates.length)).toEqual([c.side === "north" ? 0 : 1, c.side === "north" ? c.x : c.z, c.gates.length, ...c.gates]);
      k += 3 + c.gates.length;
    }
    expect(k).toBe(plan.countries!.length);
    // A country the plan has elsewhere on its side stays there (as if its cities had moved since).
    const at = abroad.countries.findIndex((c) => c.side === "north");
    const country = abroad.countries[at]!;
    let offset = 0;
    for (let i = 0; i < at; i++) offset += 3 + abroad.countries[i]!.gates.length;
    const moved: CityPlan = { ...plan, countries: plan.countries!.slice() };
    // Further east by 40 m, where that is free (the next country on the north side, or the end of the land).
    const next = abroad.countries.filter((c) => c.side === "north" && c.x > country.x).reduce((m, c) => Math.min(m, c.x), base.city.lot[2]!);
    const shift = Math.min(40, next - (country.x + country.w) - 16);
    expect(shift).toBeGreaterThan(0);
    moved.countries![offset + 1]! += shift;
    const city = buildCity(model, { plan: moved }).city;
    expect(city.abroad!.countries[at]).toMatchObject({ label: country.label, side: "north", x: country.x + shift, z: country.z });
    expect(abroadProblems(city).problems).toEqual([]);
    // Without countries in the plan, as before: by their cities.
    const { countries: _c, ...old } = plan;
    expect(buildCity(model, { plan: old }).city.abroad!.countries).toEqual(abroad.countries);
    // followPlan carries them.
    expect(followPlan(plan, { afterOf: (t) => t }).countries).toEqual(plan.countries);
  });
});
