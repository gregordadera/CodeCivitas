import { describe, expect, it } from "vitest";
import {
  ceilTwoDigits,
  dependencyRank,
  deriveModel,
  LANDMARK_MIN,
  NodeKind,
  normalizeModel,
  sizeClassOf,
  SIZE_CLASS_MIN_MEMBERS,
  type Derived,
  type Model,
} from "@codecivitas/core";
import { readJson } from "./helpers.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

const derive = (model: Model): Derived => deriveModel(normalizeModel(model));

function children(d: Derived, id: string): string[] {
  const g = d.hierarchy.groupOf.get(id)!;
  return d.hierarchy.children[g]!.map((c) => `${d.hierarchy.label[c]} = ${d.hierarchy.id[c]}`);
}

function typeNames(d: Derived, id: string): string[] {
  const g = d.hierarchy.groupOf.get(id)!;
  return d.hierarchy.types[g]!.map((t) => d.model.strings[d.model.types.name[t]!]!);
}

describe("hierarchy", () => {
  it("merges namespace chains with a single child and dissolves a lone root into the city", () => {
    const d = derive(
      makeModel([{ name: "P" }], [
        { project: "P", ns: "Company.Product.Core.Billing", name: "Invoice" },
        { project: "P", ns: "Company.Product.Core.Catalog.Items.Deep", name: "Item" },
      ]),
    );
    // Company → Product → Core has no types and one child each: it dissolves into the city.
    expect(children(d, "p:P")).toEqual(["Billing = ~n:p:P|Company.Product.Core.Billing", "Catalog.Items.Deep = ~n:p:P|Company.Product.Core.Catalog.Items.Deep"]);
    const city = d.hierarchy.groupOf.get("p:P")!;
    expect(d.hierarchy.groupOf.get("~n:p:P|Company")).toBe(city);
    expect(d.hierarchy.groupOf.get("~n:p:P|Company.Product.Core")).toBe(city);
    // Catalog and Catalog.Items were merged into the district of Catalog.Items.Deep.
    expect(d.hierarchy.groupOf.get("~n:p:P|Company.Product.Core.Catalog")).toBe(d.hierarchy.groupOf.get("~n:p:P|Company.Product.Core.Catalog.Items.Deep"));
  });

  it("keeps a namespace that has types of its own, with its children inside", () => {
    const d = derive(
      makeModel([{ name: "P" }], [
        { project: "P", ns: "App", name: "Program" },
        { project: "P", ns: "App.Models", name: "Order" },
        { project: "P", ns: "", name: "Loose" },
      ]),
    );
    expect(children(d, "p:P")).toEqual(["(global) = ~n:p:P|", "App = ~n:p:P|App"]);
    expect(children(d, "~n:p:P|App")).toEqual(["Models = ~n:p:P|App.Models"]);
    expect(typeNames(d, "~n:p:P|App")).toEqual(["Program"]);
  });

  it("orders districts and buildings alphabetically, nested types right after their outer type", () => {
    const d = derive(
      makeModel([{ name: "P" }], [
        { project: "P", ns: "N.b", name: "T" },
        { project: "P", ns: "N.A", name: "zeta" },
        { project: "P", ns: "N.A", name: "Alpha" },
        { project: "P", ns: "N.A", name: "Inner", outer: "beta" },
        { project: "P", ns: "N.A", name: "beta" },
        { project: "P", ns: "N.C", name: "T" },
      ]),
    );
    expect(children(d, "p:P").map((c) => c.split(" = ")[0])).toEqual(["A", "b", "C"]);
    expect(typeNames(d, "~n:p:P|N.A")).toEqual(["Alpha", "beta", "Inner", "zeta"]);
    const h = d.hierarchy;
    const a = h.groupOf.get("~n:p:P|N.A")!;
    expect([...h.typeOrder.subarray(h.typeStart[a]!, h.typeEnd[a]!)]).toEqual(h.types[a]);
    expect(h.typeEnd[0]).toBe(d.model.types.count);
  });

  it("mirrors solution folders as regions and merges folders that only hold a folder", () => {
    const d = derive(
      makeModel(
        [
          { name: "A", folder: "src/libs/core" },
          { name: "B", folder: "src/libs/core" },
          { name: "C", folder: "tools" },
          { name: "D", folder: "tools/build" },
          { name: "E" },
        ],
        [],
      ),
    );
    expect(children(d, "~root")).toEqual(["E = p:E", "src/libs/core = ~r:src/libs/core", "tools = ~r:tools"]);
    expect(children(d, "~r:tools")).toEqual(["build = ~r:tools/build", "C = p:C"]);
    expect(d.hierarchy.groupOf.get("~r:src")).toBe(d.hierarchy.groupOf.get("~r:src/libs/core"));
    expect(d.hierarchy.kind[d.hierarchy.groupOf.get("~r:tools")!]).toBe(NodeKind.Region);
  });

  it("does not depend on the row order of the model", () => {
    const model = readJson<Model>("schema/examples/shop.model.json");
    const reversed: Model = { ...model, projects: [...model.projects].reverse(), types: [...model.types].reverse(), edges: [...model.edges].reverse() };
    const a = derive(model);
    const b = derive(reversed);
    expect(b.hierarchy.id).toEqual(a.hierarchy.id);
    const ids = (d: Derived) => [...d.hierarchy.typeOrder].map((t) => d.model.strings[d.model.types.id[t]!]!);
    expect(ids(b)).toEqual(ids(a));
    const scores = (d: Derived) => [...d.hierarchy.typeOrder].map((t) => d.centrality[t]!);
    expect(scores(b)).toEqual(scores(a));
  });
});

describe("dependency rank", () => {
  const chain = (edges: EdgeSpec[], extra: TypeSpec[] = []) =>
    derive(
      makeModel(
        [{ name: "Web" }, { name: "App" }, { name: "Core" }, { name: "Tests", isTest: true }],
        [
          { project: "Web", ns: "Web", name: "W" },
          { project: "App", ns: "App", name: "A" },
          { project: "Core", ns: "Core", name: "C" },
          { project: "Tests", ns: "Tests", name: "T" },
          ...extra,
        ],
        edges,
      ),
    );
  const rankOf = (d: Derived, name: string) => d.projectRank[d.model.projectIndex.get(`p:${name}`)!]!;

  it("is the longest path to a project without dependencies", () => {
    const d = chain([
      ["Web|Web.W", "App|App.A", "call", 3],
      ["App|App.A", "Core|Core.C", "call", 3],
      ["Web|Web.W", "Core|Core.C", "use", 1],
      ["Tests|Tests.T", "App|App.A", "call", 9],
    ]);
    expect([rankOf(d, "Core"), rankOf(d, "App"), rankOf(d, "Web"), rankOf(d, "Tests")]).toEqual([0, 1, 2, 2]);
    expect(d.maxRank).toBe(2);
    expect(d.projectEdges.every((e) => e.flow === "down")).toBe(true);
    expect([...d.projectCycle]).toEqual([-1, -1, -1, -1]);
  });

  it("merges a genuine cycle into one rank", () => {
    const d = chain([
      ["Web|Web.W", "App|App.A", "call", 5],
      ["App|App.A", "Core|Core.C", "call", 10],
      ["Core|Core.C", "App|App.A", "call", 8],
    ]);
    expect(rankOf(d, "App")).toBe(rankOf(d, "Core"));
    expect(rankOf(d, "Web")).toBe(rankOf(d, "App") + 1);
    const cycle = d.projectCycle[d.model.projectIndex.get("p:App")!];
    expect(cycle).toBeGreaterThanOrEqual(0);
    expect(d.projectCycle[d.model.projectIndex.get("p:Core")!]).toBe(cycle);
    expect(d.projectEdges.filter((e) => e.flow === "cycle").length).toBe(2);
  });

  it("treats a weak edge against a clear direction as counter-flow instead of merging", () => {
    const d = chain([
      ["Web|Web.W", "App|App.A", "call", 60],
      ["App|App.A", "Core|Core.C", "call", 80],
      ["Core|Core.C", "Web|Web.W", "use", 2, true], // e.g. reflection back up
    ]);
    expect([rankOf(d, "Core"), rankOf(d, "App"), rankOf(d, "Web")]).toEqual([0, 1, 2]);
    const against = d.projectEdges.filter((e) => e.flow === "against");
    expect(against.length).toBe(1);
    expect(d.model.strings[d.model.projects.name[against[0]!.from]!]).toBe("Core");
  });

  it("does not depend on how the nodes are numbered", () => {
    const edges = [
      { from: 0, to: 1, weight: 5 },
      { from: 1, to: 2, weight: 5 },
      { from: 2, to: 3, weight: 5 },
      { from: 3, to: 0, weight: 5 },
    ];
    const a = dependencyRank(4, edges, [0, 1, 2, 3]);
    expect(new Set(a.rank).size).toBe(1); // a ring of equal weights is a genuine cycle
    expect(a.flow).toEqual(["cycle", "cycle", "cycle", "cycle"]);
  });
});

describe("centrality and landmarks", () => {
  it("ranks what everything rests on highest and leaves tests out", () => {
    const types: TypeSpec[] = [{ project: "Core", ns: "Core", name: "Hub" }];
    const edges: EdgeSpec[] = [];
    for (let i = 0; i < 12; i++) {
      types.push({ project: "Core", ns: "Core", name: `User${i}` });
      edges.push([`Core|Core.User${i}`, "Core|Core.Hub", "call", 2]);
      if (i > 0) edges.push([`Core|Core.User${i}`, `Core|Core.User${i - 1}`, "use", 1]);
    }
    types.push({ project: "Tests", ns: "Tests", name: "HubTests" }, { project: "Tests", ns: "Tests", name: "Helper" });
    for (let i = 0; i < 30; i++) types.push({ project: "Tests", ns: "Tests", name: `Case${i}` });
    for (let i = 0; i < 30; i++) edges.push([`Tests|Tests.Case${i}`, "Tests|Tests.Helper", "call", 5]);
    const d = derive(makeModel([{ name: "Core" }, { name: "Tests", isTest: true }], types, edges));
    const id = (t: number) => d.model.strings[d.model.types.id[t]!]!;
    expect(id(d.landmarks[0]!)).toBe(tid("Core|Core.Hub"));
    expect(d.landmarks.length).toBe(LANDMARK_MIN);
    expect([...d.landmarks].every((t) => !id(t).startsWith("t:Tests|"))).toBe(true);
    expect(d.centrality[d.model.typeIndex.get(tid("Tests|Tests.Helper"))!]).toBe(0);
    const sum = d.centrality.reduce((s, v) => s + v, 0);
    expect(sum).toBeCloseTo(1, 9);
  });

  it("picks no landmark that nothing depends on", () => {
    const d = derive(makeModel([{ name: "P" }], [{ project: "P", ns: "N", name: "A" }, { project: "P", ns: "N", name: "B" }], [["P|N.A", "P|N.B"]]));
    expect([...d.landmarks].map((t) => d.model.strings[d.model.types.name[t]!])).toEqual(["B"]);
  });
});

describe("sizes", () => {
  it("has six size classes on a square-root scale", () => {
    expect(SIZE_CLASS_MIN_MEMBERS.length).toBe(6);
    expect([0, 2, 3, 10, 11, 23, 24, 40, 41, 63, 64, 5000].map(sizeClassOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });

  it("caps heights at the 98th percentile, rounded up to two digits", () => {
    expect([347, 1234, 9, 100, 101].map(ceilTwoDigits)).toEqual([350, 1300, 9, 100, 110]);
    const types: TypeSpec[] = [];
    for (let i = 1; i <= 100; i++) types.push({ project: "P", ns: "N", name: `T${i}`, loc: i * 10 });
    types.push({ project: "P", ns: "N", name: "Generated", loc: 99999, generated: true });
    const d = derive(makeModel([{ name: "P" }], types));
    expect(d.locCap).toBe(980); // generated code does not count
  });
});

describe("aggregated edges", () => {
  it("sums type edges per district, city and project pair", () => {
    const d = derive(readJson<Model>("schema/examples/shop.model.json"));
    const h = d.hierarchy;
    const web = h.groupOf.get("p:Shop.Web")!;
    const core = h.groupOf.get("p:Shop.Core")!;
    const between = [];
    for (let e = 0; e < d.cityEdges.count; e++) if (d.cityEdges.from[e] === web && d.cityEdges.to[e] === core) between.push([d.cityEdges.locations[e], d.cityEdges.edges[e]]);
    expect(between).toEqual([[7, 1], [4, 1], [1, 1]]); // call, use, inject
    const pair = d.projectEdges.find((e) => e.from === h.project[web] && e.to === h.project[core])!;
    expect([pair.locations, pair.edges, pair.flow]).toEqual([12, 3, "down"]);
    const billing = h.groupOf.get("~n:p:Shop.Core|Shop.Billing")!;
    const tax = h.groupOf.get("~n:p:Shop.Core|Shop.Tax")!;
    let found = false;
    for (let e = 0; e < d.districtEdges.count; e++) {
      expect(d.districtEdges.from[e]).not.toBe(d.districtEdges.to[e]);
      if (d.districtEdges.from[e] === billing && d.districtEdges.to[e] === tax) found = d.districtEdges.locations[e] === 3;
    }
    expect(found).toBe(true);
    expect(d.projectRank[h.project[web]!]).toBe(1);
    expect(d.projectRank[h.project[core]!]).toBe(0);
  });
});
