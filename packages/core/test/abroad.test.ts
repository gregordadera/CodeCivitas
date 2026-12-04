import { describe, expect, it } from "vitest";
import {
  ABROAD,
  ABROAD_STATE_TEXT,
  ABROAD_TEXT,
  abroadBounds,
  abroadInput,
  buildCity,
  checkCity,
  countryOf,
  decodeCity,
  ELSEWHERE,
  encodeCity,
  gateReason,
  hasAbroad,
  isContainer,
  summarizeAbroad,
  type CityPackage,
  type Model,
  type Project,
} from "@codecivitas/core";
import { packageSize, spread } from "../src/layout/abroad.js";
import { readJson } from "./helpers.js";
import { abroadProblems } from "./abroad-check.js";
import { createRandom, makeModel, nodeIndex, type ProjectSpec, type TypeSpec } from "./model-builder.js";

const shop = readJson<Model>("schema/examples/shop.model.json");
const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));
const typesOf = (projects: ProjectSpec[], per = 3): TypeSpec[] => projects.flatMap((p) => Array.from({ length: per }, (_, i) => ({ project: p.name, ns: p.name, name: `T${i}`, members: 4 + i * 5 })));

/** A model with a few cities in two folders, for references to be added to. */
function base(per = 3): Model {
  const projects: ProjectSpec[] = [
    { name: "App.Web", folder: "apps" },
    { name: "App.Worker", folder: "apps" },
    { name: "Lib.Core", folder: "libs" },
    { name: "Lib.Data", folder: "libs" },
    { name: "Tools" },
  ];
  return makeModel(projects, typesOf(projects, per), [
    ["App.Web|App.Web.T0", "Lib.Core|Lib.Core.T0"],
    ["App.Worker|App.Worker.T0", "Lib.Data|Lib.Data.T0"],
    ["Lib.Data|Lib.Data.T0", "Lib.Core|Lib.Core.T1"],
  ]);
}

const withRefs = (model: Model, refs: Record<string, Pick<Project, "packages" | "outsideProjects" | "unresolved">>): Model => ({
  ...model,
  projects: model.projects.map((p) => ({ ...p, ...(refs[p.name] ?? {}) })),
  analyses: { ...model.analyses, references: { version: 1, source: "rule", by: "projectFiles" } },
});

const expectClean = (city: CityPackage) => {
  expect(checkCity(city)).toEqual([]);
  expect(abroadProblems(city).problems).toEqual([]);
};

describe("abroadInput: the references of all projects, gathered", () => {
  it("is null without references, so the city stays as it was", () => {
    expect(abroadInput(shop)).toBeNull();
    expect(abroadInput(base())).toBeNull();
    const { city } = buildCity(shop);
    expect(hasAbroad(city)).toBe(false);
    expect(city.abroad).toBeUndefined();
    expect(summarizeAbroad(city)).toBeNull();
  });

  it("treats packages and paths the same without regard to case, and names them as most projects write them", () => {
    const model = withRefs(base(), {
      "App.Web": { packages: [{ name: "Serilog", version: "3.1.1" }], outsideProjects: [{ name: "Shared", path: "..\\Shared\\Shared.csproj", found: true }] },
      "App.Worker": { packages: [{ name: "serilog", version: "2.0.0" }], outsideProjects: [{ name: "shared", path: "../shared/Shared.csproj", found: true }] },
      "Lib.Core": { packages: [{ name: "Serilog", version: "3.1.1", conditional: true }] },
    });
    const input = abroadInput(model)!;
    expect(input.packages).toEqual([{ key: "serilog", name: "Serilog", users: ["p:App.Web", "p:App.Worker", "p:Lib.Core"], versions: ["2.0.0", "3.1.1"], conditional: false }]);
    expect(input.outside).toHaveLength(1);
    expect(input.outside[0]).toMatchObject({ key: "../shared/shared.csproj", found: true, users: ["p:App.Web", "p:App.Worker"] });
    expect(input.origin).toBe("rule");
    expect(input.by).toBe("projectFiles");
  });

  it("closes the crossing of an outside project that an unresolved reference names, instead of a second one", () => {
    const model = withRefs(base(), {
      "App.Web": {
        outsideProjects: [{ name: "Auth", path: "../Auth/Auth.csproj" }],
        unresolved: [
          { kind: "project", name: "Auth", path: "../Auth/Auth.csproj", reason: "loadFailed", message: "The SDK is not installed." },
          { kind: "assembly", name: "Legacy", path: "lib/Legacy.dll", reason: "fileMissing" },
        ],
      },
      "Lib.Core": { unresolved: [{ kind: "assembly", name: "Legacy", path: "LIB/legacy.dll", reason: "fileMissing" }] },
    });
    const input = abroadInput(model)!;
    expect(input.outside).toEqual([{ key: "../auth/auth.csproj", name: "Auth", path: "../Auth/Auth.csproj", found: false, users: ["p:App.Web"], conditional: false, reason: "loadFailed", message: "The SDK is not installed." }]);
    expect(input.unresolved).toEqual([{ key: "assembly|lib/legacy.dll", kind: "assembly", name: "Legacy", path: "LIB/legacy.dll", reason: "fileMissing", users: ["p:App.Web", "p:Lib.Core"], conditional: false }]);
    const { city } = buildCity(model);
    expectClean(city);
    const gates = city.abroad!.gates;
    expect(gates.map((g) => [g.kind, g.name, g.closed, gateReason(g)])).toEqual([
      ["project", "Auth", true, "failed to load: The SDK is not installed."],
      ["unresolved", "Legacy", true, "file missing"],
    ]);
  });

  it("finds the neighbour country of a project file: the first folder beyond the solution", () => {
    expect(countryOf("../Shared/src/A/A.csproj")).toEqual({ key: "../shared", label: "Shared" });
    expect(countryOf("..\\..\\vendor\\Pdf\\Pdf.csproj")).toEqual({ key: "../../vendor", label: "vendor" });
    expect(countryOf("tools/Gen/Gen.csproj")).toEqual({ key: "tools", label: "tools" });
    expect(countryOf("../Single.csproj")).toEqual({ key: "", label: ELSEWHERE });
    expect(countryOf("Other.csproj")).toEqual({ key: "", label: ELSEWHERE });
  });
});

describe("the harbour", () => {
  const harbourWith = (count: number, per = 3) => {
    const model = base(per);
    const packages = Array.from({ length: count }, (_, i) => ({ name: `Package.${String(i).padStart(3, "0")}`, version: "1.0.0" }));
    // Spread over the projects so the lots differ in size.
    return withRefs(model, Object.fromEntries(model.projects.map((p, k) => [p.name, { packages: packages.filter((_, i) => i % (k + 1) === 0) }])));
  };

  it("has no harbour without packages, and the rest of the city is unchanged", () => {
    const plain = base();
    const model = withRefs(plain, { "App.Web": { outsideProjects: [{ name: "X", path: "../X/X.csproj", found: true }] } });
    const { city } = buildCity(model);
    expectClean(city);
    expect(city.abroad!.harbour).toBeNull();
    expect(city.abroad!.packages).toEqual([]);
    // Abroad changes nothing else in the package.
    const { abroad: _, ...rest } = city;
    expect(bytes(rest as CityPackage)).toBe(bytes(buildCity(plain).city));
  });

  for (const count of [1, 5, 300]) {
    it(`holds ${count} package${count === 1 ? "" : "s"}: inside the width of the land, against the coast, apart`, () => {
      const { city } = buildCity(harbourWith(count));
      expectClean(city);
      const a = city.abroad!;
      expect(a.packages).toHaveLength(count);
      const h = a.harbour!;
      expect(h.w).toBeGreaterThanOrEqual(ABROAD.harbourMinWidth);
      expect(h.d).toBeGreaterThanOrEqual(ABROAD.harbourMinDepth);
      expect(h.w).toBeLessThanOrEqual(city.lot[2]!);
      // Lying along the coast: wider than deep once there are enough packages for it.
      if (count >= 5) expect(h.w).toBeGreaterThanOrEqual(h.d);
      // Most types first.
      for (let k = 1; k < a.packages.length; k++) expect(a.packages[k]!.w).toBeLessThanOrEqual(a.packages[k - 1]!.w);
    });
  }

  it("sizes a lot by the types in the projects that use it, between a container and the largest warehouse", () => {
    expect(packageSize(0)).toBe(4);
    expect(packageSize(9)).toBe(4);
    expect(packageSize(10)).toBe(6);
    expect(packageSize(159)).toBe(8);
    expect(packageSize(160)).toBe(11);
    expect(packageSize(1_000_000)).toBe(20);
    const model = withRefs(base(60), { "App.Web": { packages: [{ name: "Big" }] }, "Tools": { packages: [{ name: "Small" }] } });
    for (const p of model.projects) p.packages = [...(p.packages ?? []), { name: "Everywhere" }];
    const { city } = buildCity(model);
    const lots = Object.fromEntries(city.abroad!.packages.map((p) => [p.name, p]));
    expect(lots.Everywhere!.types).toBe(300);
    expect(lots.Everywhere!.w).toBe(11);
    expect(lots.Big!.w).toBe(8);
    expect(isContainer(lots.Everywhere!)).toBe(false);
    expect(lots.Everywhere!.users).toHaveLength(5);
  });

  it("travels in the binary form and checks out after decoding", () => {
    const { city } = buildCity(harbourWith(12));
    const decoded = decodeCity(JSON.parse(bytes(city)));
    expect(decoded.abroad).toEqual(city.abroad);
    expectClean(decoded);
  });
});

describe("neighbour countries and border crossings", () => {
  const model = withRefs(base(), {
    "App.Web": {
      outsideProjects: [
        { name: "Shared.A", path: "../Shared/A/Shared.A.csproj", found: true },
        { name: "Auth", path: "../Auth/Auth.csproj", found: false },
      ],
    },
    "App.Worker": { outsideProjects: [{ name: "Shared.B", path: "../Shared/B/Shared.B.csproj" }] },
    "Lib.Data": { unresolved: [{ kind: "assembly", name: "Legacy", path: "lib/Legacy.dll", reason: "fileMissing" }] },
  });
  const { city } = buildCity(model);
  const a = city.abroad!;

  it("puts each folder beyond the solution in a country of its own, behind the mountains", () => {
    expectClean(city);
    expect(a.countries.map((c) => [c.label, c.gates.length]).sort()).toEqual([
      ["Auth", 1],
      ["Shared", 2],
    ]);
    for (const c of a.countries) expect(["north", "west"]).toContain(c.side);
  });

  it("gives every outside project a crossing with its state, closed when its file is missing", () => {
    const byName = Object.fromEntries(a.gates.map((g) => [g.name, g]));
    expect(byName["Shared.A"]).toMatchObject({ kind: "project", state: "found", closed: false });
    expect(byName["Shared.B"]).toMatchObject({ kind: "project", state: "notChecked", closed: false });
    expect(byName.Auth).toMatchObject({ kind: "project", state: "missing", closed: true, reason: "fileMissing" });
    expect(byName.Legacy).toMatchObject({ kind: "unresolved", closed: true, refKind: "assembly", reason: "fileMissing" });
    expect(byName.Legacy!.country).toBeUndefined();
    expect(byName.Legacy!.plot).toBeUndefined();
  });

  it("leads a road from every city that refers to it up to its pass", () => {
    const at = nodeIndex(city);
    const roads = a.roads.map((r) => `${city.strings[city.idRef[r.from]!]} -> ${a.gates[r.gate]!.name}`).sort();
    expect(roads).toEqual(["p:App.Web -> Auth", "p:App.Web -> Shared.A", "p:App.Worker -> Shared.B", "p:Lib.Data -> Legacy"]);
    expect(a.gates.find((g) => g.name === "Legacy")!.users).toEqual([at.get("p:Lib.Data")]);
    expect(a.unrouted).toBe(0);
  });

  it("counts it all in a summary, and frames it with the land", () => {
    const s = summarizeAbroad(city)!;
    expect(s.projects).toEqual({ found: 1, missing: 1, notChecked: 1 });
    expect(s.unresolved).toBe(1);
    expect(s.closed).toBe(2);
    expect(s.roads).toBe(4);
    const b = abroadBounds(city);
    expect(b.maxX).toBe(city.lot[0]! + city.lot[2]!);
    expect(Math.min(b.minX, b.minZ)).toBeLessThan(0);
  });

  it("is checked: the checks catch a country in the east, a road through a third city and a pass in the corner", () => {
    const broken = structuredClone(city.abroad!);
    const land = { x: city.lot[0]!, z: city.lot[1]!, w: city.lot[2]!, d: city.lot[3]! };
    broken.countries[0]!.x = land.x + land.w + 10;
    broken.gates[0]!.pass = { ...broken.gates[0]!.pass, x: land.x, z: land.z };
    const road = broken.roads[0]!;
    // Straight across the whole land: through every city on the way.
    road.path = [road.path[0]!, [road.path[0]![0], land.z + land.d / 2], [land.x + land.w / 2, land.z + land.d / 2]];
    const problems = abroadProblems({ ...city, abroad: broken }).problems.join("\n");
    expect(problems).toMatch(/east of the land/);
    expect(problems).toMatch(/pass not in the mountains/);
    expect(problems).toMatch(/does not end at the inner end of its pass/);
    expect(checkCity({ ...city, abroad: broken }).join("\n")).toMatch(/country 0 not beside the land/);
  });

  it("has words for the legend", () => {
    for (const t of Object.values(ABROAD_TEXT)) expect(t.legend.length).toBeGreaterThan(10);
    expect(ABROAD_STATE_TEXT.notChecked).toBe("not checked");
    expect(gateReason({ reason: "somethingNew" })).toBe("somethingNew");
  });

  it("is deterministic: the same whatever the row order and the case of the names", () => {
    const shuffled: Model = {
      ...model,
      projects: [...model.projects].reverse().map((p) => ({ ...p, outsideProjects: p.outsideProjects?.map((o) => ({ ...o, path: o.path.replaceAll("/", "\\") })) })),
      types: [...model.types].reverse(),
      edges: [...model.edges].reverse(),
    };
    expect(bytes(buildCity(shuffled).city)).toBe(bytes(city));
    expect(bytes(buildCity(model).city)).toBe(bytes(city));
  });
});

describe("a small land with many neighbours", () => {
  it("keeps every country apart, merges into 'elsewhere' when both sides are full, and never goes east", () => {
    const model = base(1);
    const outside = Array.from({ length: 60 }, (_, i) => ({ name: `Repo${i}.Lib`, path: `../Repo${String(i).padStart(2, "0")}/Repo${i}.Lib.csproj`, found: i % 7 !== 0 }));
    const refs = Object.fromEntries(model.projects.map((p, k) => [p.name, { outsideProjects: outside.filter((_, i) => i % model.projects.length === k) }]));
    const { city } = buildCity(withRefs(model, refs));
    expectClean(city);
    const a = city.abroad!;
    expect(a.countries.some((c) => c.label === ELSEWHERE)).toBe(true);
    expect(a.gates.length + a.omittedGates).toBe(60);
    const plots = a.countries.reduce((n, c) => n + c.gates.length, 0);
    expect(plots).toBe(a.gates.length);
  });

  it("stays valid over random models and random references", { timeout: 60_000 }, () => {
    const random = createRandom(11);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
    for (let round = 0; round < 60; round++) {
      const count = 2 + Math.floor(random() * 14);
      const projects: ProjectSpec[] = Array.from({ length: count }, (_, i) => ({ name: `P${i}`, folder: random() < 0.7 ? pick(["a", "b", "c", "a/x", "b/y"]) : null, analyzed: random() > 0.05 }));
      const types = typesOf(projects, 1 + Math.floor(random() * 6));
      const t0 = (i: number) => `P${i}|P${i}.T0`;
      const edges: [string, string][] = [];
      for (let k = 0; k < count * 2; k++) {
        const from = Math.floor(random() * count);
        const to = Math.floor(random() * count);
        if (from !== to && projects[from]!.analyzed !== false && projects[to]!.analyzed !== false) edges.push([t0(from), t0(to)]);
      }
      const model = makeModel(projects, types.filter((t) => projects.find((p) => p.name === t.project)!.analyzed !== false), edges);
      const refs: Record<string, Pick<Project, "packages" | "outsideProjects" | "unresolved">> = {};
      for (const p of projects) {
        const r: Pick<Project, "packages" | "outsideProjects" | "unresolved"> = {};
        if (random() < 0.7) r.packages = Array.from({ length: Math.floor(random() * 30) }, () => ({ name: `Pkg${Math.floor(random() * 50)}` }));
        if (random() < 0.4) r.outsideProjects = Array.from({ length: 1 + Math.floor(random() * 4) }, () => {
          const n = Math.floor(random() * 12);
          return { name: `O${n}`, path: `../${pick(["R1", "R2", "R3", "R4"])}/O${n}/O${n}.csproj`, ...(random() < 0.8 ? { found: random() < 0.8 } : {}) };
        });
        if (random() < 0.2) r.unresolved = [{ kind: pick(["assembly", "package", "project"]), name: `U${Math.floor(random() * 5)}`, reason: pick(["fileMissing", "notFound", "loadFailed", "other"]) }];
        refs[p.name] = r;
      }
      const { city } = buildCity(withRefs(model, refs));
      const check = abroadProblems(city);
      expect(checkCity(city), `round ${round}`).toEqual([]);
      expect(check.problems, `round ${round}`).toEqual([]);
      expect(city.abroad!.unrouted, `round ${round}`).toBe(0);
    }
  });
});

describe("spread: places along a side", () => {
  it("keeps each as near its wish as the others allow, inside the range", () => {
    expect(spread([10, 10, 10], [4, 4, 4], 0, 100, 2)).toEqual([10, 16, 22]);
    expect(spread([95, 96], [4, 4], 0, 100, 2)).toEqual([90, 96]);
    expect(spread([-5], [4], 0, 100, 2)).toEqual([0]);
    expect(spread([0, 0], [60, 60], 0, 100, 2)).toBeNull();
    expect(spread([], [], 0, 0, 2)).toEqual([]);
  });
});
