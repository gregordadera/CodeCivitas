import { describe, expect, it } from "vitest";
import { buildCity, decodeCity, encodeCity, specialId, specialPlaces, type Model } from "@codecivitas/core";
import { makeModel, type EdgeSpec, type ProjectSpec, type TypeSpec } from "../../core/test/model-builder.js";
import { specialLook } from "../src/special-look.js";

const projects: ProjectSpec[] = [
  { name: "Shop.Core" },
  { name: "Shop.Api" },
  { name: "Shop.Web" },
  { name: "Shop.Jobs" },
  { name: "Shop.Benchmarks" },
  { name: "Shop.Demo" },
  { name: "Shop.IntegrationTests", isTest: true },
  { name: "Shop.Tests", isTest: true },
];

/** Every project has three types; all but the core use the core. */
function model(packages: Record<string, string[]> = {}): Model {
  const types: TypeSpec[] = [];
  for (const p of projects) for (let k = 0; k < 3; k++) types.push({ project: p.name, ns: p.name, name: `A${k}` });
  const edges: EdgeSpec[] = projects.filter((p) => p.name !== "Shop.Core").map((p) => [`${p.name}|${p.name}.A0`, "Shop.Core|Shop.Core.A0"]);
  const m = makeModel(projects, types, edges, "Shop.sln");
  for (const p of m.projects) if (packages[p.name]) p.packages = packages[p.name]!.map((name) => ({ name, version: "1.0.0" }));
  return m;
}

describe("look about the special places", () => {
  it("names each place with its reason, in the order of the window", () => {
    expect(specialLook(buildCity(model()).city)).toEqual([
      "Special places on the map: market (7 projects depend on Shop.Core, more than on any other); sports field (Shop.Benchmarks is a benchmark or load-test project); university (Shop.IntegrationTests is an integration-test project); circus (Shop.Demo is a sample or demo project). They are not types: each says what its project is to the solution.",
    ]);
  });

  it("names the lighthouse at the harbour with its package", () => {
    const lines = specialLook(buildCity(model({ "Shop.Api": ["Serilog"], "Shop.Web": ["Serilog", "Polly"], "Shop.Jobs": ["Serilog"] })).city);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("; lighthouse at the harbour (3 projects use Serilog, more than any other package). They are not types: each says what its project is to the solution; the lighthouse stands for a package.");
  });

  it("names apart what the window does not draw, and trusts the rules where the window shows another city", () => {
    const { city } = buildCity(model({ "Shop.Api": ["Serilog"], "Shop.Web": ["Serilog"] }));
    const ids = specialPlaces(city).map((p) => specialId(city, p));
    expect(ids).toEqual(["market:p:Shop.Core", "sportsField:p:Shop.Benchmarks", "university:p:Shop.IntegrationTests", "circus:p:Shop.Demo", "lighthouse:Serilog"]);
    const all = specialLook(city);
    // The window draws every place: the line of the rules.
    expect(specialLook(city, ids)).toEqual(all);
    // No meadow for the circus and the sports field.
    expect(specialLook(city, ids.filter((id) => !/^(circus|sportsField):/.test(id)))).toEqual([
      "Special places on the map: market (7 projects depend on Shop.Core, more than on any other); university (Shop.IntegrationTests is an integration-test project); lighthouse at the harbour (2 projects use Serilog, more than any other package). They are not types: each says what its project is to the solution; the lighthouse stands for a package. Not on the map, their cities have no meadow large enough: sports field (Shop.Benchmarks is a benchmark or load-test project); circus (Shop.Demo is a sample or demo project).",
    ]);
    expect(specialLook(city, ids.filter((id) => !id.startsWith("circus:")))[0]).toMatch(/ Not on the map, its city has no meadow large enough: circus \(Shop\.Demo is a sample or demo project\)\.$/);
    // Only the lighthouse is left.
    expect(specialLook(city, ["lighthouse:Serilog"])[0]).toMatch(/^Special places on the map: lighthouse at the harbour \(2 projects use Serilog, more than any other package\)\. It is not a type: the lighthouse stands for a package\. Not on the map, their cities have no meadow large enough: market /);
    // The window draws none.
    expect(specialLook(city, [])[0]).toMatch(/^Special places: none on the map, their cities have no meadow large enough: market \(7 projects depend on Shop\.Core, more than on any other\); /);
    // A window that names a place the rules do not know still shows another state of the city: the rules speak.
    expect(specialLook(city, ["circus:p:Shop.Playground"])).toEqual(all);
  });

  it("names apart what the view takes out of sight with its city for now", () => {
    const { city } = buildCity(model({ "Shop.Api": ["Serilog"], "Shop.Web": ["Serilog"] }));
    const ids = specialPlaces(city).map((p) => specialId(city, p));
    // A focus dims the city of the market.
    expect(specialLook(city, ids, ["market:p:Shop.Core"])).toEqual([
      "Special places on the map: sports field (Shop.Benchmarks is a benchmark or load-test project); university (Shop.IntegrationTests is an integration-test project); circus (Shop.Demo is a sample or demo project); lighthouse at the harbour (2 projects use Serilog, more than any other package). They are not types: each says what its project is to the solution; the lighthouse stands for a package. Out of sight for now, the view hides or dims its city: market (7 projects depend on Shop.Core, more than on any other).",
    ]);
    // Every place out of sight but the lighthouse, and one with no meadow at all.
    const drawn = ids.filter((id) => !id.startsWith("circus:"));
    const away = drawn.filter((id) => !id.startsWith("lighthouse:"));
    expect(specialLook(city, drawn, away)[0]).toMatch(/^Special places on the map: lighthouse at the harbour \(2 projects use Serilog, more than any other package\)\. It is not a type: the lighthouse stands for a package\. Out of sight for now, the view hides or dims their cities: market .*\. Not on the map, its city has no meadow large enough: circus \(Shop\.Demo is a sample or demo project\)\.$/);
    // Nothing in sight at all.
    expect(specialLook(city, away, away)[0]).toMatch(/^Special places: none in sight for now, the view hides or dims their cities: market /);
    // A hidden name of a place the window does not draw, or a window of another state: no news of this city.
    expect(specialLook(city, drawn, ["circus:p:Shop.Demo"])).toEqual(specialLook(city, drawn));
    expect(specialLook(city, ["circus:p:Shop.Playground"], ["market:p:Shop.Core"])).toEqual(specialLook(city));
  });

  it("says the same after the transport encoding, and nothing where no meaning holds or the column is missing", () => {
    const { city } = buildCity(model());
    expect(specialLook(decodeCity(JSON.parse(JSON.stringify(encodeCity(city)))))).toEqual(specialLook(city));
    // An older package without the column: no special places, so no line.
    const { projectKind: _kinds, ...old } = city;
    expect(specialLook({ ...old })).toEqual([]);
    // Two projects, neither special, no project clearly ahead.
    const plain = makeModel([{ name: "Shop.Core" }, { name: "Shop.Api" }], [{ project: "Shop.Core", ns: "Shop.Core", name: "A" }, { project: "Shop.Api", ns: "Shop.Api", name: "B" }], [["Shop.Api|Shop.Api.B", "Shop.Core|Shop.Core.A"]], "Shop.sln");
    expect(specialLook(buildCity(plain).city)).toEqual([]);
    expect(specialLook(null)).toEqual([]);
  });
});
