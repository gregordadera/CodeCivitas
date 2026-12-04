import { describe, expect, it } from "vitest";
import {
  attachProjectKinds,
  buildCity,
  checkCity,
  cityDependants,
  decodeCity,
  encodeCity,
  hasSpecialPlaces,
  NodeKind,
  ProjectKind,
  projectKindOf,
  SPECIAL,
  SPECIAL_KINDS,
  SPECIAL_TEXT,
  specialPlaces,
  specialReason,
  specialSign,
  specialSubject,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { makeModel, type EdgeSpec, type ProjectSpec, type TypeSpec } from "./model-builder.js";

const kind = (name: string, isTest = false, packages: string[] = []) => projectKindOf({ name, isTest, packages: packages.map((p) => ({ name: p })) });

/** A solution of small projects: every project has `types` types A0.. in its own namespace. */
function solution(projects: (ProjectSpec & { types?: number })[], depends: [from: string, to: string][] = []): Model {
  const types: TypeSpec[] = [];
  for (const p of projects) for (let k = 0; k < (p.types ?? 3); k++) types.push({ project: p.name, ns: p.name, name: `A${k}` });
  const edges: EdgeSpec[] = depends.map(([from, to]) => [`${from}|${from}.A0`, `${to}|${to}.A0`]);
  return makeModel(projects, types, edges, "Shop.sln");
}

const nodeOf = (city: CityPackage, name: string): number => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && city.strings[city.labelRef[i]!] === name) return i;
  throw new Error(`no city ${name}`);
};
const placesOf = (city: CityPackage) => specialPlaces(city).map((p) => `${p.kind}:${p.node < 0 ? specialSubject(city, p) : city.strings[city.labelRef[p.node]!]}`);

describe("projectKindOf", () => {
  it("knows a benchmark project by its package", () => {
    expect(kind("Shop.Speed", false, ["BenchmarkDotNet"])).toBe(ProjectKind.Benchmark);
    expect(kind("Shop.Speed", false, ["benchmarkdotnet.diagnostics.windows"])).toBe(ProjectKind.Benchmark);
    expect(kind("Shop.Load", false, ["NBomber"])).toBe(ProjectKind.Benchmark);
    expect(kind("Shop.Speed", false, ["BenchmarkDotNetish", "Newtonsoft.Json"])).toBe(ProjectKind.None);
  });

  it("knows a benchmark project by its name", () => {
    for (const name of ["Shop.Benchmarks", "Shop.Core.Benchmark", "Shop.Perf", "Shop.PerfTests", "Shop.PerformanceTests", "Shop.Performance.Tests", "Shop.LoadTests", "ShopBenchmarks"]) {
      expect(kind(name), name).toBe(ProjectKind.Benchmark);
    }
    // "Perf" only as a word of its own; performance alone is a subject, not a benchmark.
    for (const name of ["Shop.Performance", "Shop.Perforation", "Shop.Superformat", "Shop.Loader.Tests"]) expect(kind(name), name).toBe(ProjectKind.None);
  });

  it("knows an integration-test project by its name, only among test projects", () => {
    for (const name of ["Shop.IntegrationTests", "Shop.Integration.Tests", "Shop.E2E", "Shop.E2ETests", "Shop.e2e", "Shop.Web.E2e.Tests", "Shop.AcceptanceTests", "Shop.Functional.Tests", "Shop.FunctionalTests"]) {
      expect(kind(name, true), name).toBe(ProjectKind.IntegrationTest);
      expect(kind(name, false), name).toBe(ProjectKind.None);
    }
    for (const name of ["Shop.Tests", "Shop.Integration", "Shop.UnitTests", "Shop.Free2express.Tests"]) expect(kind(name, true), name).toBe(ProjectKind.None);
  });

  it("knows a sample project by a segment of its name other than the first", () => {
    for (const name of ["Shop.Samples", "Shop.Demo", "Shop.Web.Example", "Shop.Examples.Console", "Shop.Playground", "Shop.Sandbox", "Shop.Showcase", "Shop-Demo", "Shop.DEMO"]) {
      expect(kind(name), name).toBe(ProjectKind.Sample);
    }
    // The first segment is the name of the solution: every project of the sample solution starts with "Sample".
    for (const name of ["Sample.Billing.Core", "Sample", "Demo.Web", "Shop.Samplers", "Shop.DemoData", "Shop.Democracy"]) expect(kind(name), name).toBe(ProjectKind.None);
    // The tests of a sample are tests.
    expect(kind("Shop.Demo.Tests", true)).toBe(ProjectKind.None);
  });

  it("lets what a project measures or tests win over what it is called", () => {
    expect(kind("Shop.Samples.Benchmarks")).toBe(ProjectKind.Benchmark);
    expect(kind("Shop.Demo.IntegrationTests", true)).toBe(ProjectKind.IntegrationTest);
    expect(kind("Shop.IntegrationTests", true, ["NBomber"])).toBe(ProjectKind.Benchmark);
  });
});

describe("the column projectKind", () => {
  const model = solution([{ name: "Shop.Core" }, { name: "Shop.Benchmarks" }, { name: "Shop.Demo" }, { name: "Shop.IntegrationTests", isTest: true }, { name: "Shop.Old", analyzed: false, types: 0 }]);
  const { city } = buildCity(model);

  it("is written by buildCity for every city and nothing else", () => {
    expect(hasSpecialPlaces(city)).toBe(true);
    expect(city.projectKind!.length).toBe(city.nodeCount);
    expect(city.projectKind![nodeOf(city, "Shop.Core")]).toBe(ProjectKind.None);
    expect(city.projectKind![nodeOf(city, "Shop.Benchmarks")]).toBe(ProjectKind.Benchmark);
    expect(city.projectKind![nodeOf(city, "Shop.Demo")]).toBe(ProjectKind.Sample);
    expect(city.projectKind![nodeOf(city, "Shop.IntegrationTests")]).toBe(ProjectKind.IntegrationTest);
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] !== NodeKind.City) expect(city.projectKind![i]).toBe(0);
    expect(checkCity(city)).toEqual([]);
  });

  it("travels with the package and is checked like every column per node", () => {
    const back = decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
    expect([...back.projectKind!]).toEqual([...city.projectKind!]);
    expect(placesOf(back)).toEqual(placesOf(city));
    expect(checkCity({ ...city, projectKind: new Uint8Array(3) }).join()).toContain("projectKind");
  });

  it("a package without it has no special places: an older layout, building land", () => {
    const { projectKind: _, ...older } = city;
    expect(hasSpecialPlaces(older)).toBe(false);
    expect(specialPlaces(older)).toEqual([]);
    expect(specialPlaces(null)).toEqual([]);
    const site: CityPackage = { ...city, stage: "site" };
    attachProjectKinds(site, model);
    expect(specialPlaces(site)).toEqual([]);
  });

  it("a project that was not analysed gets no place", () => {
    const m = solution([{ name: "Shop.Core" }, { name: "Shop.Demo", analyzed: false, types: 0 }]);
    expect(specialPlaces(buildCity(m).city)).toEqual([]);
  });
});

describe("specialPlaces", () => {
  const base: (ProjectSpec & { types?: number })[] = [
    { name: "Shop.Core", types: 6 },
    { name: "Shop.Data" },
    { name: "Shop.Api" },
    { name: "Shop.Web" },
    { name: "Shop.Worker" },
    { name: "Shop.Benchmarks" },
    { name: "Shop.Demo" },
    { name: "Shop.IntegrationTests", isTest: true },
  ];
  const hub: [string, string][] = [
    ["Shop.Data", "Shop.Core"],
    ["Shop.Api", "Shop.Core"],
    ["Shop.Web", "Shop.Core"],
    ["Shop.Worker", "Shop.Core"],
    ["Shop.Api", "Shop.Data"],
    ["Shop.Web", "Shop.Data"],
  ];

  it("gives every kind its city, in a fixed order", () => {
    const { city } = buildCity(solution(base, hub));
    expect(placesOf(city)).toEqual(["market:Shop.Core", "sportsField:Shop.Benchmarks", "university:Shop.IntegrationTests", "circus:Shop.Demo"]);
    expect(specialPlaces(city)[0]!.count).toBe(4);
    expect(specialPlaces(city).map((p) => p.kind)).toEqual(SPECIAL_KINDS.filter((k) => k !== "lighthouse"));
  });

  it("is the same from the main connections alone", () => {
    const { city } = buildCity(solution(base, hub));
    const { relations: _, ...plain } = city;
    expect(cityDependants(plain).get(nodeOf(city, "Shop.Core"))).toBe(4);
    expect(placesOf(plain)).toEqual(placesOf(city));
  });

  it("shows no market without a project that is clearly ahead", () => {
    // Two dependants are too few.
    expect(placesOf(buildCity(solution(base.slice(0, 3), hub.slice(0, 2))).city)).toEqual([]);
    // Core and Data level: three each.
    const level: [string, string][] = [["Shop.Api", "Shop.Core"], ["Shop.Web", "Shop.Core"], ["Shop.Worker", "Shop.Core"], ["Shop.Api", "Shop.Data"], ["Shop.Web", "Shop.Data"], ["Shop.Worker", "Shop.Data"]];
    expect(placesOf(buildCity(solution(base.slice(0, 5), level)).city)).toEqual([]);
    expect(SPECIAL.marketDependants).toBe(3);
  });

  it("calls a project clearly ahead that has a fifth more dependants than the next, at least one more", () => {
    // `first` projects depend on Core, `second` of them on Data as well.
    const marketOf = (first: number, second: number) => {
      const users = Array.from({ length: first }, (_, k) => ({ name: `Shop.User${String(k).padStart(2, "0")}` }));
      const edges: [string, string][] = users.flatMap((u, k) => [[u.name, "Shop.Core"], ...(k < second ? [[u.name, "Shop.Data"]] : [])] as [string, string][]);
      return placesOf(buildCity(solution([{ name: "Shop.Core" }, { name: "Shop.Data" }, ...users], edges)).city);
    };
    expect(SPECIAL.marketLead).toBe(0.2);
    expect(marketOf(24, 20)).toEqual(["market:Shop.Core"]);
    expect(marketOf(23, 20)).toEqual([]);
    expect(marketOf(12, 10)).toEqual(["market:Shop.Core"]);
    expect(marketOf(11, 10)).toEqual([]);
    // Among few, one more is a fifth more.
    expect(marketOf(6, 5)).toEqual(["market:Shop.Core"]);
    expect(marketOf(4, 3)).toEqual(["market:Shop.Core"]);
    expect(marketOf(5, 5)).toEqual([]);
  });

  it("shows nothing where no meaning holds", () => {
    expect(specialPlaces(buildCity(solution([{ name: "Sample.Billing.Core" }, { name: "Sample.Billing.Api" }, { name: "Sample.Billing.Api.Tests", isTest: true }], [["Sample.Billing.Api", "Sample.Billing.Core"]])).city)).toEqual([]);
  });

  it("takes at most three circuses and one of every other kind, the largest first, then by ID", () => {
    const many = solution([
      { name: "Shop.Core" },
      { name: "Shop.Demo.A", types: 2 },
      { name: "Shop.Demo.B", types: 9 },
      { name: "Shop.Demo.C", types: 2 },
      { name: "Shop.Demo.D", types: 5 },
      { name: "Shop.Benchmarks", types: 2 },
      { name: "Shop.Core.Benchmarks", types: 4 },
      { name: "Shop.E2E", isTest: true, types: 2 },
      { name: "Shop.IntegrationTests", isTest: true, types: 2 },
    ]);
    expect(placesOf(buildCity(many).city)).toEqual(["sportsField:Shop.Core.Benchmarks", "university:Shop.E2E", "circus:Shop.Demo.B", "circus:Shop.Demo.D", "circus:Shop.Demo.A"]);
    expect(SPECIAL.circuses).toBe(3);
  });

  it("gives a city one place only: the market goes first, the next of the kind takes the other", () => {
    const m = solution(
      [{ name: "Shop.Demo", types: 8 }, { name: "Shop.Demo.Small", types: 2 }, { name: "Shop.Api" }, { name: "Shop.Web" }, { name: "Shop.Worker" }],
      [["Shop.Api", "Shop.Demo"], ["Shop.Web", "Shop.Demo"], ["Shop.Worker", "Shop.Demo"]],
    );
    expect(placesOf(buildCity(m).city)).toEqual(["market:Shop.Demo", "circus:Shop.Demo.Small"]);
  });

  it("is the same for the same model", () => {
    const a = specialPlaces(buildCity(solution(base, hub)).city);
    const b = specialPlaces(buildCity(solution(base, hub)).city);
    expect(a).toEqual(b);
  });
});

describe("lighthouse", () => {
  const withPackages = (uses: Record<string, string[]>): Model => {
    const m = solution([{ name: "Shop.Core" }, { name: "Shop.Api" }, { name: "Shop.Web" }]);
    for (const p of m.projects) if (uses[p.name]) p.packages = uses[p.name]!.map((name) => ({ name, version: "1.0.0" }));
    return m;
  };

  it("stands for the package most projects use", () => {
    const { city } = buildCity(withPackages({ "Shop.Core": ["Serilog", "Polly"], "Shop.Api": ["Serilog", "Swashbuckle"], "Shop.Web": ["serilog"] }));
    const places = specialPlaces(city);
    expect(places.map((p) => p.kind)).toEqual(["lighthouse"]);
    const light = places[0]!;
    expect(light.node).toBe(-1);
    expect(light.count).toBe(3);
    expect(city.abroad!.packages[light.package!]!.name).toBe("Serilog");
    expect(specialSubject(city, light)).toBe("Serilog");
    expect(specialSign(city, light)).toBe("lighthouse: 3 projects use Serilog, more than any other package");
  });

  it("needs a package that more than one project uses, and a harbour", () => {
    expect(specialPlaces(buildCity(withPackages({ "Shop.Core": ["Serilog"], "Shop.Api": ["Polly"] })).city)).toEqual([]);
    expect(specialPlaces(buildCity(withPackages({})).city)).toEqual([]);
    expect(SPECIAL.lighthouseUsers).toBe(2);
  });

  it("among equals takes the one with more types behind it, then the first by name", () => {
    const { city } = buildCity(withPackages({ "Shop.Core": ["Zeta", "Alpha"], "Shop.Api": ["Zeta", "Alpha"] }));
    expect(specialSubject(city, specialPlaces(city)[0]!)).toBe("Alpha");
  });
});

describe("words", () => {
  it("has a word, a line for the key and a look for every kind", () => {
    for (const k of SPECIAL_KINDS) {
      const t = SPECIAL_TEXT[k];
      expect(t.legend.startsWith(t.word)).toBe(true);
      expect(t.legend).toContain(": ");
      expect(t.look.length).toBeGreaterThan(10);
      expect(t.many).not.toBe("");
    }
  });

  it("says why a place is there", () => {
    const { city } = buildCity(
      solution(
        [{ name: "Shop.Core" }, { name: "Shop.Api" }, { name: "Shop.Web" }, { name: "Shop.Worker" }, { name: "Shop.Benchmarks" }, { name: "Shop.Demo" }, { name: "Shop.E2E", isTest: true }],
        [["Shop.Api", "Shop.Core"], ["Shop.Web", "Shop.Core"], ["Shop.Worker", "Shop.Core"]],
      ),
    );
    const signs = specialPlaces(city).map((p) => specialSign(city, p));
    expect(signs).toEqual([
      "market: 3 projects depend on Shop.Core, more than on any other",
      "sports field: Shop.Benchmarks is a benchmark or load-test project",
      "university: Shop.E2E is an integration-test project",
      "circus: Shop.Demo is a sample or demo project",
    ]);
    expect(specialReason(city, specialPlaces(city)[3]!)).toBe("Shop.Demo is a sample or demo project");
  });
});
