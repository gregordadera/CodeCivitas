/**
 * "Changed together" (`co-change.ts`): which pairs of buildings the history reports and which the code explains.
 * All names are invented.
 */
import { describe, expect, it } from "vitest";
import {
  buildCity,
  hostOf,
  partnersOf,
  togetherOf,
  togetherPeriod,
  TOGETHER_MAX_FILES,
  type CityTogether,
  type Model,
  type TogetherCommit,
} from "../src/index.js";
import { makeModel, nodeIndex, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

const PROJECTS = [{ name: "Shop" }, { name: "Shop.Web" }, { name: "Shop.Tests", isTest: true }];
const TYPES = ["Order", "Invoice", "Ledger", "Clock", "IStore", "Store", "Base", "Left", "Right", "Helper"].map((name): TypeSpec => ({ project: "Shop", ns: "Shop", name }));
const OTHERS: TypeSpec[] = [
  { project: "Shop.Web", ns: "Shop.Web", name: "OrderPage" },
  { project: "Shop.Tests", ns: "Shop.Tests", name: "OrderTests" },
];
const ref = (name: string) => (name === "OrderPage" ? `Shop.Web|Shop.Web.${name}` : name === "OrderTests" ? `Shop.Tests|Shop.Tests.${name}` : `Shop|Shop.${name}`);
const NAMES = [...TYPES, ...OTHERS].map((t) => t.name);

interface Setup {
  edges?: EdgeSpec[];
  /** Types per file, the owner first; default: one file per type. */
  files?: string[][];
  /** Changed type names per commit. */
  commits: { types: string[]; size?: number; times?: number }[];
  change?: (model: Model) => void;
}

function run(setup: Setup): { together: CityTogether; node: (name: string) => number; names: (pairs: CityTogether["pairs"]) => string[] } {
  // An edge of its own far from the pairs, so the model holds relations at all.
  const edges: EdgeSpec[] = [[ref("Helper"), ref("Clock")], ...(setup.edges ?? [])];
  const model = makeModel(PROJECTS, [...TYPES, ...OTHERS], edges);
  setup.change?.(model);
  const city = buildCity(model).city;
  const nodes = nodeIndex(city);
  const node = (name: string) => nodes.get(tid(ref(name)))!;
  const files = setup.files ?? NAMES.map((n) => [n]);
  const start = [0];
  const fileNode: number[] = [];
  const share: number[] = [];
  for (const types of files) {
    types.forEach((t, k) => {
      fileNode.push(node(t));
      share.push(types.length === 1 ? 1 : k === 0 ? 0.6 : 0.4 / (types.length - 1));
    });
    start.push(fileNode.length);
  }
  const fileOf = (name: string) => files.findIndex((f) => f.includes(name));
  const commits: TogetherCommit[] = setup.commits.flatMap((c) =>
    Array.from({ length: c.times ?? 1 }, () => ({ files: c.types.map(fileOf), size: c.size ?? c.types.length })),
  );
  const together = togetherOf({ model, city, buildingOf: (i) => nodes.get(model.types[i]!.id)!, files: { start: Int32Array.from(start), node: Int32Array.from(fileNode), share: Float64Array.from(share) }, commits });
  const label = (i: number) => city.strings[city.labelRef[i]!]!;
  return { together, node, names: (pairs) => pairs.map((p) => [label(p.a), label(p.b)].sort().join("+")) };
}

const often = (types: string[], times = 6) => ({ types, times });

describe("changed together", () => {
  it("reports a pair without a code relation, with the commits of both", () => {
    const { together, node } = run({ commits: [often(["Order", "Invoice"], 7), often(["Order"], 3), often(["Invoice"], 1)] });
    expect(together.counted).toBe(11);
    expect(partnersOf(together, node("Order"))).toEqual([{ node: node("Invoice"), shared: 7, own: 10, other: 8 }]);
    expect(partnersOf(together, node("Invoice"))).toEqual([{ node: node("Order"), shared: 7, own: 8, other: 10 }]);
    expect(partnersOf(together, node("Clock"))).toEqual([]);
  });

  it("needs five common commits and a degree of 30 %", () => {
    expect(run({ commits: [often(["Order", "Invoice"], 4)] }).together.pairs).toEqual([]);
    // 5 of 30 and 5: 2 * 5 / 35 = 29 %.
    expect(run({ commits: [often(["Order", "Invoice"], 5), often(["Order"], 25)] }).together.pairs).toEqual([]);
    expect(run({ commits: [often(["Order", "Invoice"], 5), often(["Order"], 23)] }).together.pairs).toHaveLength(1);
  });

  it("leaves out large commits", () => {
    const { together } = run({ commits: [{ types: ["Order", "Invoice"], size: TOGETHER_MAX_FILES + 1, times: 9 }, { types: ["Order", "Invoice"], size: TOGETHER_MAX_FILES, times: 5 }] });
    expect(together).toMatchObject({ counted: 5, large: 9 });
    expect(together.pairs[0]).toMatchObject({ shared: 5, ofA: 5, ofB: 5 });
  });

  it.each<[string, EdgeSpec[]]>([
    ["a reference", [[ref("Order"), ref("Invoice"), "use"]]],
    ["a call the other way round", [[ref("Invoice"), ref("Order"), "call"]]],
    ["an uncertain relation", [[ref("Order"), ref("Invoice"), "call", 1, true]]],
    ["the use of an interface the other implements", [[ref("Order"), ref("IStore"), "use"], [ref("Invoice"), ref("IStore"), "inherit"]]],
    ["the use of a base two levels up", [[ref("Order"), ref("Base"), "use"], [ref("Store"), ref("Base"), "inherit"], [ref("Invoice"), ref("Store"), "inherit"]]],
    ["a common base", [[ref("Order"), ref("Base"), "inherit"], [ref("Invoice"), ref("Base"), "inherit"]]],
  ])("takes %s as a link of the code", (_, edges) => {
    const { together } = run({ edges, commits: [often(["Order", "Invoice"])] });
    expect(together.pairs).toEqual([]);
    expect(together.linked).toBe(1);
  });

  it("takes a registration that binds the other to an injection as a link", () => {
    const { together } = run({
      edges: [[ref("Order"), ref("IStore"), "inject"]],
      commits: [often(["Order", "Store"])],
      change: (model) => {
        model.edges.find((e) => e.kind === "inject")!.implementations = [tid(ref("Store"))];
      },
    });
    expect(together).toMatchObject({ pairs: [], linked: 1 });
  });

  it("does not take a third type for a link, but names the most specific one", () => {
    const { together, node } = run({
      edges: [
        [ref("Order"), ref("Clock")],
        [ref("Invoice"), ref("Clock")],
        [ref("Order"), ref("Ledger")],
        [ref("Ledger"), ref("Invoice"), "call"],
        // A test that uses both ties nothing.
        [ref("OrderTests"), ref("Order")],
        [ref("OrderTests"), ref("Invoice")],
      ],
      commits: [often(["Order", "Invoice"])],
    });
    expect(together.linked).toBe(0);
    // Clock has a relation with Helper too, Ledger only with the two: Ledger is named.
    expect(partnersOf(together, node("Order"))[0]).toMatchObject({ node: node("Invoice"), via: node("Ledger"), viaCount: 2 });
  });

  it("does not compare tests or generated types", () => {
    const test = run({ commits: [often(["Order", "OrderTests"])] }).together;
    expect(test).toMatchObject({ pairs: [], tests: 1 });
    const generated = run({ commits: [often(["Order", "Invoice"])], change: (m) => (m.types.find((t) => t.name === "Invoice")!.generated = true) }).together;
    expect(generated).toMatchObject({ pairs: [], tests: 1 });
  });

  it("counts a file for one type, and a link of any type in it links the file", () => {
    const files = [["Order", "Helper"], ["Invoice"], ["Ledger"], ["Clock"]];
    const shared = run({ files, commits: [often(["Order", "Invoice"])] });
    expect(shared.names(shared.together.pairs)).toEqual(["Invoice+Order"]);
    expect(hostOf(shared.together, shared.node("Helper"))).toBe(shared.node("Order"));
    expect(hostOf(shared.together, shared.node("Order"))).toBeNull();
    // Helper, which only shares the file of Order, uses Invoice.
    const linked = run({ files, edges: [[ref("Helper"), ref("Invoice")]], commits: [often(["Order", "Invoice"])] });
    expect(linked.together).toMatchObject({ pairs: [], linked: 1 });
  });

  it("makes no pair of a partial type with itself and counts a commit once over its files", () => {
    const files = [["Order"], ["Order"], ["Invoice"]];
    const model = run({ files: [["Order"], ["Invoice"]], commits: [] });
    const node = model.node;
    const city = run({ files, commits: [] });
    expect(city.together.pairs).toEqual([]);
    // Two files of one type in each commit.
    const start = Int32Array.from([0, 1, 2, 3]);
    const built = makeModel(PROJECTS, [...TYPES, ...OTHERS], [[ref("Helper"), ref("Clock")]]);
    const packed = buildCity(built).city;
    const together = togetherOf({
      model: built,
      city: packed,
      buildingOf: (i) => nodeIndex(packed).get(built.types[i]!.id)!,
      files: { start, node: Int32Array.from([node("Order"), node("Order"), node("Invoice")]), share: Float64Array.from([1, 1, 1]) },
      commits: Array.from({ length: 6 }, () => ({ files: [0, 1, 2], size: 3 })),
    });
    expect(together.pairs).toEqual([{ a: Math.min(node("Order"), node("Invoice")), b: Math.max(node("Order"), node("Invoice")), shared: 6, ofA: 6, ofB: 6 }]);
  });

  it("claims nothing for a model without relations", () => {
    const { together } = run({ commits: [often(["Order", "Invoice"])], change: (m) => (m.edges = []) });
    expect(together).toMatchObject({ pairs: [], unknown: "no-relations" });
  });

  it("marks a pair whose relations are incomplete", () => {
    const unresolved = run({ commits: [often(["Order", "OrderPage"])], change: (m) => (m.projects[1]!.unresolved = [{ kind: "package", name: "Gone", reason: "notFound" }]) });
    expect(unresolved.together.pairs[0]).toMatchObject({ partial: true });
    const generated = run({ commits: [often(["Order", "OrderPage"])], change: (m) => (m.types.find((t) => t.name === "Order")!.generatedParts = ["Order.g.cs"]) });
    expect(generated.together.pairs[0]).toMatchObject({ partial: true });
    expect(run({ commits: [often(["Order", "OrderPage"])] }).together.pairs[0]!.partial).toBeUndefined();
  });

  it("lists the partners with the most common commits first", () => {
    const { together, node } = run({ commits: [often(["Order", "Invoice"], 5), often(["Order", "Ledger"], 8), often(["Order", "Invoice"], 1)] });
    expect(partnersOf(together, node("Order")).map((p) => [p.node, p.shared])).toEqual([
      [node("Ledger"), 8],
      [node("Invoice"), 6],
    ]);
  });

  it("says the days from the oldest commit read to the last one", () => {
    expect(togetherPeriod({ from: "2025-01-01T00:00:00.000Z", oldest: "2025-03-04T10:00:00.000Z", headAt: "2026-01-01T08:00:00.000Z" })).toEqual({ from: "2025-03-04", to: "2026-01-01" });
    expect(togetherPeriod({})).toBeNull();
  });
});
