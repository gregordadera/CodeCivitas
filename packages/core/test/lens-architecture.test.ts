import { describe, expect, it } from "vitest";
import {
  ArchitectureBit,
  architectureOf,
  architectureRows,
  architectureSummaryText,
  buildCity,
  cityCrossings,
  cityGraph,
  componentLists,
  CrossingFlag,
  csrOf,
  cutCycle,
  cycleBandText,
  cycleLevelText,
  decodeCity,
  encodeCity,
  stronglyConnected,
  type CityPackage,
  type Model,
  type Origin,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { makeModel, nodeIndex, tid } from "./model-builder.js";

const at = (city: CityPackage, ref: string) => nodeIndex(city).get(ref.includes("|") ? tid(ref) : ref)!;
const names = (city: CityPackage, nodes: readonly number[]) => nodes.map((i) => city.strings[city.labelRef[i]!]!).sort();

function rings(): Model {
  return makeModel(
    [{ name: "App" }, { name: "App.Tests", isTest: true }],
    [
      { project: "App", ns: "App", name: "A" },
      { project: "App", ns: "App", name: "B" },
      { project: "App", ns: "App", name: "C" },
      { project: "App", ns: "App", name: "D" },
      { project: "App", ns: "App", name: "X" },
      { project: "App", ns: "App", name: "Y" },
      { project: "App", ns: "App", name: "Outer" },
      { project: "App", ns: "App", name: "Inner", outer: "Outer" },
      { project: "App", ns: "App", name: "M" },
      { project: "App", ns: "App", name: "G", generated: true },
      { project: "App", ns: "App", name: "P" },
      { project: "App.Tests", ns: "App.Tests", name: "T" },
    ],
    [
      ["App|App.A", "App|App.B", "use", 20],
      ["App|App.B", "App|App.A", "use", 1],
      ["App|App.C", "App|App.D", "call", 3],
      ["App|App.D", "App|App.C", "call", 3],
      ["App|App.X", "App|App.Y", "use", 1],
      ["App|App.Y", "App|App.X", "inject", 1, true],
      ["App|App.Outer", "App|App.Outer.Inner", "use", 4],
      ["App|App.Outer.Inner", "App|App.Outer", "use", 4],
      ["App|App.M", "App|App.G", "use", 1],
      ["App|App.G", "App|App.M", "use", 1],
      ["App|App.P", "App.Tests|App.Tests.T", "use", 1],
      ["App.Tests|App.Tests.T", "App|App.P", "use", 1],
    ],
  );
}

describe("lens Architecture: cycles", () => {
  it("finds cycles of types with their size and the relation that closes them", () => {
    const { city } = buildCity(rings());
    const r = architectureOf(city)!;
    expect(r.available).toBe(true);
    const cycles = r.types.cycles;
    expect(cycles.map((c) => names(city, c.members))).toEqual([
      ["A", "B"],
      ["C", "D"],
      ["X", "Y"],
    ]);
    // A uses B in 20 places, B uses A in one: a ring with a direction, cut at B → A.
    expect(cycles[0]!.weight).toBe(21);
    expect(cycles[0]!.clear).toBe(true);
    expect(cycles[0]!.cuts).toEqual([{ from: at(city, "App|App.B"), to: at(city, "App|App.A"), weight: 1 }]);
    expect(cycles[0]!.closedByUncertain).toBe(false);
    // C and D use each other equally: a knot without a weak point.
    expect(cycles[1]!.clear).toBe(false);
    expect(cycles[1]!.cutCount).toBe(1);
    // Only a relation by reflection closes X and Y.
    expect(cycles[2]!.closedByUncertain).toBe(true);
    // An outer type and its nested type are one: no cycle.
    expect(r.bits[at(city, "App|App.Outer")]! & ArchitectureBit.InCycle).toBe(0);
    expect(r.bits[at(city, "App|App.A")]! & ArchitectureBit.InCycle).toBeTruthy();
    expect(r.types.cycleOf[at(city, "App|App.D")]).toBe(1);
    expect(r.types.bands).toEqual([3, 0, 0, 0, 0]);
    expect(cycleLevelText(r.types)).toBe("3 cycles among types (largest 2), 6 types in them");
  });

  it("lists cycles through generated code and tests apart", () => {
    const { city } = buildCity(rings());
    const r = architectureOf(city)!;
    expect(r.viaTests.map((c) => [names(city, c.members), c.tests, c.generated])).toEqual([
      [["G", "M"], 0, 1],
      [["P", "T"], 1, 0],
    ]);
    for (const ref of ["App|App.M", "App|App.G", "App|App.P", "App.Tests|App.Tests.T"]) expect(r.bits[at(city, ref)]! & ArchitectureBit.ViaTests).toBeTruthy();
    expect(r.bits[at(city, "App|App.M")]! & ArchitectureBit.InCycle).toBe(0);
    // P and T also tie the city App to its test project: a cycle of cities that names the test project.
    expect(r.cities.cycles.map((c) => [names(city, c.members), c.tests])).toEqual([[["App", "App.Tests"], 1]]);
    expect(architectureRows(r)).toHaveLength(6);
  });

  it("finds cycles of districts that no cycle of types explains", () => {
    const model = makeModel(
      [{ name: "App" }],
      [
        { project: "App", ns: "App.One", name: "O1" },
        { project: "App", ns: "App.One", name: "O4" },
        { project: "App", ns: "App.Two", name: "T2" },
        { project: "App", ns: "App.Two", name: "T3" },
      ],
      [
        ["App|App.One.O1", "App|App.Two.T2", "use", 5],
        ["App|App.Two.T3", "App|App.One.O4", "use", 1],
      ],
    );
    const { city } = buildCity(model);
    const r = architectureOf(city)!;
    expect(r.types.cycles).toEqual([]);
    expect(r.districts.cycles).toHaveLength(1);
    expect(names(city, r.districts.cycles[0]!.members)).toEqual(["One", "Two"]);
    expect(r.districts.cycles[0]!.cuts[0]!.weight).toBe(1);
    expect(r.bits[r.districts.cycles[0]!.members[0]!]! & ArchitectureBit.GroupCycle).toBeTruthy();
  });

  it("takes the cycles of cities from the dependency rank, as the crossings do", () => {
    const projects = [{ name: "App" }, { name: "Lib" }];
    const types = [
      { project: "App", ns: "App", name: "Page" },
      { project: "App", ns: "App", name: "Form" },
      { project: "Lib", ns: "Lib", name: "Util" },
      { project: "Lib", ns: "Lib", name: "Hook" },
    ];
    // App uses Lib in 20 places, Lib uses App in one: the rank cuts it, against the flow.
    const directed = buildCity(
      makeModel(projects, types, [
        ["App|App.Page", "Lib|Lib.Util", "use", 20],
        ["Lib|Lib.Hook", "App|App.Form", "use", 1],
      ]),
    ).city;
    const r = architectureOf(directed)!;
    expect(r.cities.cycles).toHaveLength(1);
    expect(r.cities.cycles[0]!.clear).toBe(true);
    expect(r.cityAgainst.map((x) => [x.from, x.to])).toEqual([[at(directed, "p:Lib"), at(directed, "p:App")]]);
    expect(r.cities.cycles[0]!.cuts.map((x) => [x.from, x.to])).toEqual([[at(directed, "p:Lib"), at(directed, "p:App")]]);
    expect(r.bits[at(directed, "p:Lib")]! & ArchitectureBit.CityAgainst).toBeTruthy();
    // The crossing between the two cities carries the same verdict.
    const crossing = cityCrossings(directed).find((c) => c.from === at(directed, "p:Lib"));
    if (crossing) expect(crossing.flags & CrossingFlag.Against).toBeTruthy();
    // Equal in both directions: a genuine cycle, merged by the rank, no direction.
    const genuine = buildCity(
      makeModel(projects, types, [
        ["App|App.Page", "Lib|Lib.Util", "use", 5],
        ["Lib|Lib.Hook", "App|App.Form", "use", 5],
      ]),
    ).city;
    const g = architectureOf(genuine)!;
    expect(g.cities.cycles[0]!.clear).toBe(false);
    expect(g.cityAgainst).toEqual([]);
    // The districts that hold the types close the same ring, but across cities: the level of cities names it.
    expect(g.districts.cycles).toEqual([]);
    expect(architectureSummaryText(g)).toBe("0 cycles of types, 0 of districts, 1 of cities; 0 between cities against the flow");
  });

  it("is null for building land and says when the package has no relations", () => {
    const { city } = buildCity(rings());
    const { relations: _relations, ...older } = city;
    const decoded = decodeCity(JSON.parse(JSON.stringify(encodeCity(older))));
    const r = architectureOf(decoded)!;
    expect(r.available).toBe(false);
    expect(architectureSummaryText(r)).toBe("relations not known in this package");
    expect(architectureOf(null)).toBeNull();
    expect(cycleBandText(0)).toBe("2");
    expect(cycleBandText(1)).toBe("3–5");
    expect(cycleBandText(4)).toBe("101 or more");
  });
});

function layered(origin: Origin | null): Model {
  const model = makeModel(
    [{ name: "Shop.Web" }, { name: "Shop.Domain" }, { name: "Shop.Tests", isTest: true }],
    [
      { project: "Shop.Web", ns: "Shop.Web", name: "Controller" },
      { project: "Shop.Web", ns: "Shop.Web", name: "View" },
      { project: "Shop.Domain", ns: "Shop.Domain", name: "Order" },
      { project: "Shop.Domain", ns: "Shop.Domain", name: "Price" },
      { project: "Shop.Tests", ns: "Shop.Tests", name: "OrderTests" },
    ],
    [
      ["Shop.Web|Shop.Web.Controller", "Shop.Domain|Shop.Domain.Order", "use", 10],
      ["Shop.Web|Shop.Web.View", "Shop.Domain|Shop.Domain.Price", "use", 10],
      ["Shop.Domain|Shop.Domain.Order", "Shop.Web|Shop.Web.View", "use", 1],
      ["Shop.Tests|Shop.Tests.OrderTests", "Shop.Web|Shop.Web.View", "use", 1],
    ],
  );
  if (origin) {
    for (const t of model.types) {
      if (t.project === "p:Shop.Web") t.layer = { value: "Presentation", source: origin };
      if (t.project === "p:Shop.Domain") t.layer = { value: "Domain", source: origin };
    }
  }
  return model;
}

describe("lens Architecture: against the layers", () => {
  it("finds a lower layer that depends on a higher one, with the origin of the layers", () => {
    for (const [origin, field] of [
      [null, "byNames"],
      ["fact", "certain"],
      ["inferred", "byProvider"],
    ] as const) {
      const { city } = buildCity(layered(origin));
      const r = architectureOf(city)!;
      expect(r.hasLayers).toBe(true);
      expect(r.layers).toHaveLength(1);
      const b = r.layers[0]!;
      const layers = city.layerInfo!.layers;
      expect([layers[b.from]!.value, layers[b.to]!.value]).toEqual(["Domain", "Presentation"]);
      expect([b.relations, b.locations, b.types]).toEqual([1, 1, 1]);
      expect(b[field]).toBe(1);
      expect(b.examples).toEqual([{ from: at(city, "Shop.Domain|Shop.Domain.Order"), to: at(city, "Shop.Web|Shop.Web.View"), weight: 1 }]);
      expect(r.bits[at(city, "Shop.Domain|Shop.Domain.Order")]! & ArchitectureBit.AgainstFrom).toBeTruthy();
      expect(r.bits[at(city, "Shop.Web|Shop.Web.View")]! & ArchitectureBit.AgainstTo).toBeTruthy();
      // Tests have no layer: their relation is no finding.
      expect(r.bits[at(city, "Shop.Tests|Shop.Tests.OrderTests")]).toBe(0);
      expect(r.inversions).toEqual([]);
      expect(r.byCity[0]!.node).toBe(at(city, "p:Shop.Domain"));
      expect(r.byCity[0]!.againstLayers).toBe(1);
      // The same relation runs against the flow between the cities.
      expect(r.cityAgainst.map((x) => x.from)).toEqual([at(city, "p:Shop.Domain")]);
    }
  });

  it("gives Domain and Infrastructure at the same rank no direction, and names an inverted order", () => {
    const mixed = makeModel(
      [{ name: "Mixed" }],
      [
        { project: "Mixed", ns: "Mixed.Domain", name: "Entity" },
        { project: "Mixed", ns: "Mixed.Infrastructure", name: "Store" },
        { project: "Mixed", ns: "Mixed.Web", name: "Page" },
      ],
      [
        ["Mixed|Mixed.Domain.Entity", "Mixed|Mixed.Infrastructure.Store", "use", 1],
        ["Mixed|Mixed.Infrastructure.Store", "Mixed|Mixed.Domain.Entity", "use", 1],
        ["Mixed|Mixed.Domain.Entity", "Mixed|Mixed.Web.Page", "use", 1],
      ],
    );
    const { city } = buildCity(mixed);
    const r = architectureOf(city)!;
    const layers = city.layerInfo!.layers;
    expect(r.layers.map((b) => `${layers[b.from]!.value} > ${layers[b.to]!.value}`)).toEqual(["Domain > Presentation"]);
    // Web depends on nothing, Domain leans on it: by dependencies Domain sits above Presentation.
    const inverted = makeModel(
      [{ name: "Core.Web" }, { name: "Core.Domain" }],
      [
        { project: "Core.Web", ns: "Core.Web", name: "Page" },
        { project: "Core.Domain", ns: "Core.Domain", name: "Rule" },
      ],
      [["Core.Domain|Core.Domain.Rule", "Core.Web|Core.Web.Page", "use", 9]],
    );
    const i = buildCity(inverted).city;
    const ri = architectureOf(i)!;
    const li = i.layerInfo!.layers;
    expect(ri.inversions.map((x) => [li[x.upper]!.value, li[x.lower]!.value])).toEqual([["Presentation", "Domain"]]);
    expect(ri.layers).toEqual([]);
  });

  it("reads the layers of the provider in its own spelling, as the legend does", () => {
    // Two types of one project (same rank) that use each other, with layers from the provider.
    const pair = (domain: string, infra: string) => {
      const m = makeModel([{ name: "App" }], [{ project: "App", ns: "App", name: "Order" }, { project: "App", ns: "App", name: "Repo" }], [["App|App.Order", "App|App.Repo", "use", 1], ["App|App.Repo", "App|App.Order", "use", 1]]);
      m.types[0]!.layer = { value: domain, source: "fact" };
      m.types[1]!.layer = { value: infra, source: "fact" };
      return architectureOf(buildCity(m).city)!;
    };
    // Domain and Infrastructure at the same rank have no direction, in every spelling and synonym the legend knows.
    for (const [d, i] of [["Domain", "Infrastructure"], ["Core", "Infrastructure"], ["Domain", "Data"], ["domain", "infrastructure"], ["Model", "Persistence"]]) {
      expect(pair(d!, i!).layerTotals.relations, `${d}/${i}`).toBe(0);
    }
    // An inverted order with the provider's words: the domain project leans on the UI project.
    for (const [ui, core] of [["Presentation", "Domain"], ["Web", "Core"], ["UI", "Domain"], ["web", "core"]]) {
      const m = makeModel([{ name: "Front" }, { name: "Back" }], [{ project: "Front", ns: "Front", name: "Page" }, { project: "Back", ns: "Back", name: "Entity" }], [["Back|Back.Entity", "Front|Front.Page", "use", 1]]);
      m.types[0]!.layer = { value: ui!, source: "fact" };
      m.types[1]!.layer = { value: core!, source: "fact" };
      const city = buildCity(m).city;
      const r = architectureOf(city)!;
      expect(r.inversions.map((x) => [city.layerInfo!.layers[x.upper]!.value, city.layerInfo!.layers[x.lower]!.value]), `${ui}/${core}`).toEqual([[ui, core]]);
    }
  });

  it("has nothing to be against with roles only", () => {
    const m = makeModel([{ name: "App" }], [{ project: "App", ns: "App", name: "Order" }, { project: "App", ns: "App", name: "Repo" }], [["App|App.Order", "App|App.Repo", "use", 1]]);
    m.types[0]!.role = { value: "Entity", source: "fact" };
    m.types[1]!.role = { value: "Repository", source: "fact" };
    const city = buildCity(m).city;
    expect(city.role).toBeTruthy();
    expect(city.layer).toBeFalsy();
    const r = architectureOf(city)!;
    expect(r.hasLayers).toBe(false);
    expect(r.layers).toEqual([]);
    expect(architectureSummaryText(r)).not.toMatch(/against the layers/);
  });
});

describe("cycles and cuts on plain graphs", () => {
  it("agrees with a second computation of the components on random graphs", () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (let round = 0; round < 40; round++) {
      const n = 5 + Math.floor(rnd() * 40);
      const m = Math.floor(rnd() * n * 2.5);
      const from: number[] = [];
      const to: number[] = [];
      const w: number[] = [];
      for (let e = 0; e < m; e++) {
        from.push(Math.floor(rnd() * n));
        to.push(Math.floor(rnd() * n));
        w.push(1 + Math.floor(rnd() * 9));
      }
      const g = csrOf(n, from, to, w);
      const { component, count } = stronglyConnected(g);
      // Reachability by brute force: u and v share a component iff each reaches the other.
      const reach = Array.from({ length: n }, (_, s) => {
        const seen = new Uint8Array(n);
        const stack = [s];
        seen[s] = 1;
        while (stack.length > 0) {
          const v = stack.pop()!;
          for (let e = g.start[v]!; e < g.start[v + 1]!; e++) if (!seen[g.to[e]!]) (seen[g.to[e]!] = 1), stack.push(g.to[e]!);
        }
        return seen;
      });
      for (let u = 0; u < n; u++) for (let v = 0; v < n; v++) expect(component[u] === component[v]).toBe(reach[u]![v] === 1 && reach[v]![u] === 1);
      // Removing the cut of every component leaves no cycle.
      const cutKeys = new Set<number>();
      for (const members of componentLists(component, count)) {
        const cut = cutCycle(g, members, component);
        expect(cut.cutCount).toBe(cut.cuts.length);
        expect(cut.cutCount).toBeGreaterThan(0);
        expect(cut.cutWeight).toBeLessThan(cut.weight);
        for (const e of cut.cuts) cutKeys.add(e.from * n + e.to);
      }
      const kf: number[] = [];
      const kt: number[] = [];
      for (let v = 0; v < n; v++) for (let e = g.start[v]!; e < g.start[v + 1]!; e++) if (!cutKeys.has(v * n + g.to[e]!)) kf.push(v), kt.push(g.to[e]!);
      const rest = stronglyConnected(csrOf(n, kf, kt, kf.map(() => 1)));
      expect(componentLists(rest.component, rest.count)).toEqual([]);
    }
  });

  it("works on a large city in the time of a look", () => {
    const { city } = buildCity(generateModel({ types: 20_000, seed: 7 }));
    expect(cityGraph(city)).not.toBeNull();
    const t0 = performance.now();
    const r = architectureOf(city)!;
    const ms = performance.now() - t0;
    expect(r.types.cycles.length).toBeGreaterThan(0);
    expect(architectureOf(city)).toBe(r);
    // The relations between cities against the flow are the crossings marked so, where a crossing exists.
    const against = new Set(r.cityAgainst.map((x) => `${x.from}>${x.to}`));
    for (const c of cityCrossings(city)) if (c.flags & CrossingFlag.Against) expect(against.has(`${c.from}>${c.to}`)).toBe(true);
    expect(ms).toBeLessThan(2000);
  });
});
