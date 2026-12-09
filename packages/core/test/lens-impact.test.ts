import { describe, expect, it } from "vitest";
import {
  buildCity,
  cityGraph,
  decodeCity,
  encodeCity,
  IMPACT_SELECTED,
  ImpactBit,
  impactEmphasis,
  impactLegend,
  impactOf,
  impactRows,
  impactStagesText,
  impactSummaryText,
  NodeKind,
  type CityPackage,
  type Model,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { makeModel, nodeIndex, tid } from "./model-builder.js";

const at = (city: CityPackage, ref: string) => nodeIndex(city).get(tid(ref))!;
const labels = (city: CityPackage, nodes: number[]) => nodes.map((i) => city.strings[city.labelRef[i]!]!).sort();

/** A ← B ← C ← D (B uses A ...), a diamond E, F → A, G → E, F; a test T → B; U → A only by reflection. */
function chain(): Model {
  return makeModel(
    [{ name: "Core" }, { name: "Web" }, { name: "Core.Tests", isTest: true }],
    [
      { project: "Core", ns: "Core", name: "A" },
      { project: "Core", ns: "Core", name: "B" },
      { project: "Core", ns: "Core.Deep", name: "C" },
      { project: "Web", ns: "Web", name: "D" },
      { project: "Core", ns: "Core", name: "E" },
      { project: "Core", ns: "Core", name: "F" },
      { project: "Web", ns: "Web", name: "G" },
      { project: "Core", ns: "Core", name: "U" },
      { project: "Web", ns: "Web", name: "Lone" },
      { project: "Core.Tests", ns: "Core.Tests", name: "T" },
    ],
    [
      ["Core|Core.B", "Core|Core.A", "use", 3],
      ["Core|Core.Deep.C", "Core|Core.B", "call", 2],
      ["Web|Web.D", "Core|Core.Deep.C", "inherit", 1],
      ["Core|Core.E", "Core|Core.A", "use", 1],
      ["Core|Core.F", "Core|Core.A", "use", 1],
      ["Web|Web.G", "Core|Core.E", "use", 1],
      ["Web|Web.G", "Core|Core.F", "use", 1],
      ["Core|Core.U", "Core|Core.A", "use", 1, true],
      ["Core.Tests|Core.Tests.T", "Core|Core.B", "call", 4],
    ],
  );
}

describe("lens Impact: dependents in stages", () => {
  it("counts a chain by distance, a diamond once, tests and uncertain ones apart", () => {
    const { city } = buildCity(chain());
    const r = impactOf(city, [tid("Core|Core.A")]);
    expect(r.available).toBe(true);
    expect(r.selection).toEqual([at(city, "Core|Core.A")]);
    expect(r.stage[at(city, "Core|Core.A")]).toBe(IMPACT_SELECTED);
    expect(r.distance[at(city, "Core|Core.B")]).toBe(1);
    expect(r.distance[at(city, "Core|Core.Deep.C")]).toBe(2);
    expect(r.distance[at(city, "Web|Web.D")]).toBe(3);
    expect(r.stage[at(city, "Web|Web.D")]).toBe(3);
    // The diamond: G depends on A through E and through F, once, at distance 2.
    expect(r.distance[at(city, "Web|Web.G")]).toBe(2);
    expect(r.stage[at(city, "Web|Web.Lone")]).toBe(0);
    // B, E, F, U direct; C, G at 2; D at 3. T is a test at distance 2.
    expect(r.total.stages).toEqual([0, 4, 2, 1]);
    expect(r.total.types).toBe(7);
    expect(r.total.tests).toBe(1);
    expect(r.bits[at(city, "Core.Tests|Core.Tests.T")]! & ImpactBit.Test).toBeTruthy();
    // U depends on A only by reflection: counted, marked, counted apart.
    expect(r.bits[at(city, "Core|Core.U")]! & ImpactBit.Uncertain).toBeTruthy();
    expect(r.bits[at(city, "Core|Core.B")]! & ImpactBit.Uncertain).toBeFalsy();
    expect(r.total.uncertain).toBe(1);
    expect(r.maxDistance).toBe(3);
    expect(impactSummaryText(r)).toBe("7 types in 2 cities, 1 type in test projects");
    expect(impactStagesText(r)).toBe("4 direct, 2 at distance 2, 1 at distance 3 or more (up to 3)");
    // Per city and district, most first.
    expect(r.cities.map((c) => [city.strings[city.labelRef[c.node]!], c.types, c.tests])).toEqual([
      ["Core", 5, 0],
      ["Web", 2, 0],
      ["Core.Tests", 0, 1],
    ]);
    expect(r.districts.find((d) => city.strings[city.labelRef[d.node]!] === "Deep")?.stages).toEqual([0, 0, 1, 0]);
    // The direct dependents that are used themselves carry the reach on.
    expect(labels(city, r.carriers.map((c) => c.node))).toEqual(["B", "E", "F"]);
    expect(r.carriers[0]!.fanIn).toBe(2);
  });

  it("follows only the kinds asked for, and a district or city as a whole", () => {
    const { city } = buildCity(chain());
    const calls = impactOf(city, [tid("Core|Core.B")], { kinds: ["call"] });
    expect(calls.kinds).toEqual(["call"]);
    expect(labels(city, impactRows(city, calls).map((x) => x.node))).toEqual(["C", "T"]);
    // inherit from C, but C reaches B only by a call: following inherit alone from B finds nothing.
    expect(impactOf(city, [tid("Core|Core.B")], { kinds: ["inherit"] }).total.types).toBe(0);
    // The city Core: everything inside it is the selection, only Web and the test depend on it.
    const core = impactOf(city, ["p:Core"]);
    expect(core.groups).toHaveLength(1);
    expect(core.selection.length).toBe(6);
    expect(labels(city, impactRows(city, core).map((x) => x.node))).toEqual(["D", "G", "T"]);
    expect(core.unknown).toEqual([]);
    expect(impactOf(city, ["nothing-here", tid("Web|Web.Lone")]).unknown).toEqual(["nothing-here"]);
    expect(impactSummaryText(impactOf(city, [tid("Web|Web.Lone")]))).toBe("no other type depends on the selection");
    expect(impactSummaryText(impactOf(city, []))).toBe("nothing selected");
  });

  it("gives legend, list and dusk; a package without relations says so", () => {
    const { city } = buildCity(chain());
    const r = impactOf(city, [tid("Core|Core.A")]);
    expect(impactLegend(r).map((x) => [x.label, x.count])).toEqual([
      ["selection", 1],
      ["direct", 4],
      ["distance 2", 2],
      ["distance 3 or more", 1],
      ["in test projects", 1],
      ["only through uncertain relations", 1],
    ]);
    const rows = impactRows(city, r);
    expect(rows[0]!.distance).toBe(1);
    expect(rows.at(-1)!.distance).toBe(3);
    expect(r.emphasis[at(city, "Core|Core.A")]).toBe(1);
    expect(r.emphasis[at(city, "Core|Core.B")]).toBeCloseTo(0.9);
    expect(r.emphasis[at(city, "Web|Web.D")]).toBeCloseTo(impactEmphasis(3, r.wide));
    expect(r.emphasis[at(city, "Web|Web.Lone")]).toBe(0);
    // Decoded elsewhere (as a view gets it), the package carries its relations and says the same.
    const decoded = decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
    expect(impactSummaryText(impactOf(decoded, [tid("Core|Core.A")]))).toBe(impactSummaryText(r));
    // A package without them (an older layout) has no graph, and the lens says so.
    const { relations: _relations, ...older } = city;
    const bare = decodeCity(JSON.parse(JSON.stringify(encodeCity(older))));
    expect(cityGraph(bare)).toBeNull();
    const none = impactOf(bare, [tid("Core|Core.A")]);
    expect(none.available).toBe(false);
    expect(impactSummaryText(none)).toBe("relations not known in this package");
  });

  it("keeps a widely used type readable: stages 1 and 2 apart, the rest as one number that recedes", () => {
    // A star: 40 types use Hub, each of them is used by 5 more. 240 types, the hub reaches all.
    const types = [{ project: "App", ns: "App", name: "Hub" }];
    const edges: [string, string][] = [];
    for (let i = 0; i < 40; i++) {
      types.push({ project: "App", ns: "App", name: `Mid${i}` });
      edges.push([`App|App.Mid${i}`, "App|App.Hub"]);
      for (let j = 0; j < 5; j++) {
        types.push({ project: "App", ns: "App", name: `Leaf${i}x${j}` });
        edges.push([`App|App.Leaf${i}x${j}`, `App|App.Mid${i}`]);
      }
    }
    types.push({ project: "App", ns: "App", name: "Far" }, { project: "App", ns: "App", name: "Alone" });
    edges.push(["App|App.Far", "App|App.Leaf0x0"]);
    const { city } = buildCity(makeModel([{ name: "App" }], types, edges));
    const r = impactOf(city, [tid("App|App.Hub")]);
    expect(r.wide).toBe(true);
    expect(r.total.stages).toEqual([0, 40, 200, 1]);
    expect(impactStagesText(r)).toBe("40 direct, 200 at distance 2 and 1 more at distance 3 or more, 100 % of the 242 types outside tests");
    expect(r.emphasis[at(city, "App|App.Far")]).toBeCloseTo(0.2);
    const narrow = impactOf(city, [tid("App|App.Mid3")]);
    expect(narrow.wide).toBe(false);
    expect(narrow.total.stages).toEqual([0, 5, 0, 0]);
  });

  it("is fast on a large city for a widely used type", () => {
    const model = generateModel({ types: 20_000, seed: 7 });
    const { city } = buildCity(model);
    let top = -1;
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && (top < 0 || city.fanIn![i]! > city.fanIn![top]!)) top = i;
    const id = city.strings[city.idRef[top]!]!;
    impactOf(city, [id]);
    const t0 = performance.now();
    const r = impactOf(city, [id]);
    const ms = performance.now() - t0;
    expect(r.total.stages[1]).toBeGreaterThan(100);
    expect(r.total.types).toBe(r.total.stages[1]! + r.total.stages[2]! + r.total.stages[3]!);
    expect(ms).toBeLessThan(200);
  });
});
