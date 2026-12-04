import { describe, expect, it } from "vitest";
import {
  architectureOf,
  buildCity,
  checkCity,
  checkRelations,
  cityGraph,
  cityGraphFrom,
  cityGraphFromColumns,
  decodeCity,
  encodeCity,
  impactOf,
  impactSummaryText,
  NodeKind,
  type ArchitectureResult,
  type CityPackage,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { makeModel, tid } from "./model-builder.js";

const roundTrip = (city: CityPackage) => decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));

/** What the lens Architecture says, without the arrays that only carry the same per node. */
function architectureShape(r: ArchitectureResult) {
  const level = (l: ArchitectureResult["types"]) => ({ cycles: l.cycles, members: l.members, bands: l.bands, cycleOf: Array.from(l.cycleOf) });
  return {
    types: level(r.types),
    districts: level(r.districts),
    cities: level(r.cities),
    viaTests: r.viaTests,
    cityAgainst: r.cityAgainst,
    layers: r.layers,
    layerTotals: r.layerTotals,
    inversions: r.inversions,
    bits: Array.from(r.bits),
    emphasis: Array.from(r.emphasis),
    byCity: r.byCity,
  };
}

describe("type relations in the city package (lenses Impact and Architecture in a view)", () => {
  const model = generateModel({ types: 2000, seed: 11, projects: 14 });
  const built = buildCity(model);
  const city = built.city;
  const decoded = roundTrip(city);

  it("travel with the package and give the graph the server reads from the derived model", () => {
    expect(city.relations).toBeDefined();
    expect(checkCity(city)).toEqual([]);
    const server = cityGraphFrom(city, built.derived);
    const view = cityGraph(decoded)!;
    expect(view).not.toBeNull();
    expect(view.relations).toBe(server.relations);
    expect(server.relations).toBeGreaterThan(5000);
    for (const key of ["inStart", "inFrom", "inBits", "inLocations", "outermost", "cityOf", "holderOf", "cityRank", "cityCycle"] as const) {
      expect(Array.from(view[key]), key).toEqual(Array.from(server[key]));
    }
    expect(view.cities).toEqual(server.cities);
    expect(view.nodeOfId.size).toBe(server.nodeOfId.size);
    expect(checkCity(decoded)).toEqual([]);
  });

  it("let a view say what look says: the same impact and the same cycles and cuts", () => {
    const buildings: number[] = [];
    for (let i = 0; i < city.nodeCount && buildings.length < 400; i++) if (city.kind[i] === NodeKind.Building) buildings.push(i);
    for (const node of [buildings[3]!, buildings[150]!, buildings[399]!]) {
      const id = city.strings[city.idRef[node]!]!;
      const a = impactOf(city, [id]);
      const b = impactOf(decoded, [id]);
      expect(b.available).toBe(true);
      expect(impactSummaryText(b)).toBe(impactSummaryText(a));
      expect(Array.from(b.stage)).toEqual(Array.from(a.stage));
      expect(Array.from(b.bits)).toEqual(Array.from(a.bits));
      expect(b.carriers).toEqual(a.carriers);
    }
    const a = architectureOf(city)!;
    const b = architectureOf(decoded)!;
    expect(b.available).toBe(true);
    expect(a.types.cycles.length).toBeGreaterThan(0);
    expect(architectureShape(b)).toEqual(architectureShape(a));
  });

  it("keep every count of code locations, also above what fits beside the bits", () => {
    const m = makeModel(
      [{ name: "App" }, { name: "Lib" }],
      [
        { project: "App", ns: "App", name: "A" },
        { project: "App", ns: "App", name: "B" },
        { project: "Lib", ns: "Lib", name: "C" },
        { project: "App", ns: "App", name: "Outer" },
        { project: "App", ns: "App", name: "Inner", outer: "Outer" },
      ],
      [
        ["App|App.A", "App|App.B", "use", 14],
        ["App|App.B", "App|App.A", "call", 15],
        ["App|App.A", "Lib|Lib.C", "inherit", 70000],
        ["App|App.Inner", "Lib|Lib.C", "inject", 2, true],
      ],
    );
    const { city: small, derived } = buildCity(m);
    const again = roundTrip(small);
    const server = cityGraphFrom(small, derived);
    const view = cityGraph(again)!;
    expect(Array.from(view.inLocations).sort((x, y) => x - y)).toEqual([2, 14, 15, 70000]);
    expect(Array.from(view.inLocations)).toEqual(Array.from(server.inLocations));
    expect(Array.from(view.inBits)).toEqual(Array.from(server.inBits));
    expect(Array.from(view.outermost)).toEqual(Array.from(server.outermost));
    // Nested types count as their outer type: the pair travels.
    expect(small.relations!.outer.length).toBe(2);
    expect(impactSummaryText(impactOf(again, [tid("Lib|Lib.C")]))).toBe(impactSummaryText(impactOf(small, [tid("Lib|Lib.C")])));
  });

  it("are left out of building land, and a package without them has no graph", () => {
    const site = buildCity(makeModel([{ name: "App" }], [])).city;
    expect(cityGraph(roundTrip({ ...site, stage: "site" }))).toBeNull();
    const { relations: _relations, ...older } = city;
    const bare = roundTrip(older);
    expect(bare.relations).toBeUndefined();
    expect(cityGraph(bare)).toBeNull();
    // Only some of the columns: not a package this version wrote.
    const encoded = encodeCity(city);
    delete encoded.columns.relHeavy;
    expect(decodeCity(encoded).relations).toBeUndefined();
  });

  it("are refused when broken, so a view never reads out of range", () => {
    const r = decoded.relations!;
    const n = decoded.nodeCount;
    expect(checkRelations(r, n)).toEqual([]);
    const from = r.from.slice();
    from[0] = n + 4;
    expect(checkRelations({ ...r, from }, n)[0]).toMatch(/out of range/);
    expect(checkRelations({ ...r, start: r.start.subarray(0, n) }, n)[0]).toMatch(/start has length/);
    expect(checkRelations({ ...r, cities: r.cities.subarray(0, 3) }, n)[0]).toMatch(/five numbers/);
    const broken: CityPackage = { ...decoded, relations: { ...r, from } };
    expect(cityGraphFromColumns(broken)).toBeNull();
    expect(checkCity(broken).some((p) => p.startsWith("relations:"))).toBe(true);
  });

  it("use four bytes per source once three do not reach every node", () => {
    const fake = { ...city, nodeCount: 1 << 24 } as CityPackage;
    const big = (1 << 24) + 7;
    fake.relations = { ...city.relations!, from: Uint32Array.from([big, 3, big - 9]), bits: Uint8Array.from([0, 1, 2]), locations: Uint32Array.from([1, 2, 3]) };
    const encoded = encodeCity(fake);
    expect(Array.from(decodeCity(encoded).relations!.from)).toEqual([big, 3, big - 9]);
    const normal = encodeCity(city);
    // Three bytes per relation in base64: four characters per relation.
    expect(normal.columns.relFrom!.length).toBe(Math.ceil((city.relations!.from.length * 3) / 3) * 4);
  });

  it("builds the graph in a worker without the IDs", () => {
    const g = cityGraphFromColumns(decoded, { ids: false })!;
    expect(g.nodeOfId.size).toBe(0);
    expect(g.relations).toBe(decoded.relations!.from.length);
  });
});
