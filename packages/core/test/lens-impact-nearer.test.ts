import { describe, expect, it } from "vitest";
import { buildCity, ImpactBit, impactNearerRows, impactOf, impactRows, type CityPackage, type ImpactResult } from "@codecivitas/core";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

/**
 * A is selected, B → A certain. Each of the `n` candidates is nearer only through an uncertain relation: at distance 1
 * (N → A uncertain, N → B certain: certain in 2) or, every third, at distance 2 (N → C uncertain with C → A certain,
 * N → D → B → A certain: certain in 3). Their names repeat across two namespaces ("Twin" in Core.One and Core.Two at
 * the same distance), and the order of the types is not the order of their names. S → A certain is no candidate.
 */
function nearerModel(n: number): CityPackage {
  const types: TypeSpec[] = ["A", "B", "C", "D", "S"].map((name) => ({ project: "Core", ns: "Core", name }));
  const edges: EdgeSpec[] = [
    ["Core|Core.B", "Core|Core.A", "use"],
    ["Core|Core.C", "Core|Core.A", "use"],
    ["Core|Core.D", "Core|Core.B", "use"],
    ["Core|Core.S", "Core|Core.A", "use"],
  ];
  for (let i = 0; i < n; i++) {
    const ns = i % 2 === 0 ? "Core.One" : "Core.Two";
    // Names fall as the index rises, and pairs share a name: Twin9, Twin9, Twin8, Twin8, ...
    const name = `Twin${Math.floor((n - i) / 2)}`;
    types.push({ project: "Core", ns, name });
    const ref = `Core|${ns}.${name}`;
    if (i % 3 === 2) edges.push([ref, "Core|Core.C", "use", 1, true], [ref, "Core|Core.D", "use"]);
    else edges.push([ref, "Core|Core.A", "use", 1, true], [ref, "Core|Core.B", "use"]);
  }
  return buildCity(makeModel([{ name: "Core" }], types, edges)).city;
}

/** The selection before 0.2.1: every dependent sorted, then filtered. */
const before = (city: CityPackage, r: ImpactResult, limit: number) => {
  const rows = impactRows(city, r).filter((x) => x.bits & ImpactBit.NearerUncertain);
  return { ids: rows.slice(0, limit).map((x) => city.strings[city.idRef[x.node]!]!), total: rows.length };
};
const after = (city: CityPackage, r: ImpactResult, limit: number) => {
  const { rows, total } = impactNearerRows(city, r, limit);
  return { ids: rows.map((x) => city.strings[city.idRef[x.node]!]!), total };
};

describe("lens Impact: the examples of a way only an uncertain relation makes nearer", () => {
  for (const n of [0, 2, 4, 8, 13]) {
    it(`chooses the same types as before, in the same order, with ${n} candidates (card 3, look 5)`, () => {
      const city = nearerModel(n);
      const r = impactOf(city, [tid("Core|Core.A")]);
      expect(r.total.nearerUncertain).toBe(n);
      for (const limit of [3, 5]) {
        const a = after(city, r, limit);
        expect(a).toEqual(before(city, r, limit));
        expect(a.total).toBe(n);
        expect(a.ids.length).toBe(Math.min(n, limit));
      }
    });
  }

  it("keeps the ties of equal names at equal distance in the order of the nodes", () => {
    const city = nearerModel(8);
    const r = impactOf(city, [tid("Core|Core.A")]);
    const { rows } = impactNearerRows(city, r, 8);
    const label = (v: number) => city.strings[city.labelRef[v]!]!;
    // Nearest first, then by name, then by node: two "Twin" of one name stand next to each other by node.
    for (let k = 1; k < rows.length; k++) {
      const a = rows[k - 1]!;
      const b = rows[k]!;
      expect(a.distance < b.distance || (a.distance === b.distance && (label(a.node) < label(b.node) || (label(a.node) === label(b.node) && a.node < b.node)))).toBe(true);
    }
    expect(rows.some((x, k) => k > 0 && label(x.node) === label(rows[k - 1]!.node) && x.distance === rows[k - 1]!.distance)).toBe(true);
    expect(rows.map((x) => x.distance)).toContain(2);
    expect(impactNearerRows(city, r, 0)).toEqual({ rows: [], total: 8 });
  });
});
