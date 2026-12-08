import { describe, expect, it } from "vitest";
import {
  buildCity,
  decodeCity,
  DISPATCH_COST,
  encodeCity,
  factsOf,
  pathBetween,
  pathFromGates,
  pathModeOf,
  pathOf,
  pathOnward,
  pathSummaryText,
  pathTour,
  sideProjectWord,
  readTour,
  stationNumbers,
  STEP_COST,
  stepText,
  UNCERTAIN_COST,
  wayReasonText,
  wayText,
  type CityPackage,
  type EdgeKind,
  type Model,
  type Origin,
  type PathWay,
} from "../src/index.js";
import { generateModel } from "../../sample/src/generator.js";
import { makeModel, nodeIndex, tid, type EdgeSpec } from "./model-builder.js";

const id = (ref: string) => tid(ref);
const at = (city: CityPackage, ref: string) => nodeIndex(city).get(tid(ref))!;
const label = (city: CityPackage, v: number) => city.strings[city.labelRef[v]!]!;
const names = (city: CityPackage, w: PathWay | null | undefined) => (w ? w.stations.map((s) => label(city, s.node)) : null);
const kinds = (w: PathWay) => w.stations.slice(1).map((s) => s.step!.kind);

/** Types T.<name> in one project "App" (and tests in "App.Tests"), with the edges given as [from, to, kind, count, uncertain]. */
function graph(typeNames: string[], edges: [string, string, EdgeKind?, number?, boolean?][], tests: string[] = []): Model {
  return makeModel(
    [{ name: "App" }, { name: "App.Tests", isTest: true }],
    [...typeNames.map((name) => ({ project: "App", ns: "App", name })), ...tests.map((name) => ({ project: "App.Tests", ns: "App.Tests", name }))],
    edges.map(([a, b, kind, count, uncertain]): EdgeSpec => [ref(a, tests), ref(b, tests), kind ?? "call", count ?? 1, uncertain ?? false]),
  );
}
const ref = (name: string, tests: string[] = []) => (tests.includes(name) ? `App.Tests|App.Tests.${name}` : `App|App.${name}`);
const city = (m: Model) => buildCity(m).city;
const between = (c: CityPackage, a: string, b: string, kindsOpt?: EdgeKind[]) => pathBetween(c, id(ref(a)), id(ref(b)), kindsOpt ? { kinds: kindsOpt as never } : {});

describe("lens Path: from A to B", () => {
  it("follows a chain station by station, with city, district and step", () => {
    const c = city(graph(["A", "B", "C", "D"], [["A", "B", "call", 3], ["B", "C", "use", 2], ["C", "D", "inject"]]));
    const r = between(c, "A", "D");
    expect(r.ways).toHaveLength(1);
    const w = r.ways[0]!;
    expect(names(c, w)).toEqual(["A", "B", "C", "D"]);
    expect(w.hops).toBe(3);
    expect(kinds(w)).toEqual(["call", "use", "inject"]);
    expect(w.stations[0]!.step).toBeNull();
    expect(w.stations[1]!.step).toMatchObject({ kind: "call", kinds: ["call"], uncertain: false, locations: 3 });
    expect(label(c, w.stations[2]!.city)).toBe("App");
    expect(w.stations[2]!.holder).toBeGreaterThanOrEqual(0);
    expect(r.equal).toBe(1);
    expect(w.score).toBe(STEP_COST.call + STEP_COST.use + STEP_COST.inject);
    expect(pathSummaryText(c, r)).toBe("3 steps from A to D");
    expect(wayText(w, (v) => label(c, v))).toBe("A → calls B → uses C → gets injected D");
    expect(stepText(w.stations[2]!.step!)).toBe("uses (2 locations)");
    expect(wayReasonText(factsOf(c, w), w.hops)).toBe("1 call, 1 injection, 1 use");
    expect([...stationNumbers(c.nodeCount, w)].filter((x) => x > 0)).toHaveLength(4);
    expect(stationNumbers(c.nodeCount, w)[at(c, "App|App.C")]).toBe(3);
  });

  it("names the best of two equally short ways first: calls before uses, certain before uncertain", () => {
    // A diamond: A → B → D by uses, A → C → D by calls; and A → E → D by uncertain calls.
    const c = city(graph(["A", "B", "C", "D", "E"], [["A", "B", "use"], ["B", "D", "use"], ["A", "C", "call"], ["C", "D", "call"], ["A", "E", "call", 1, true], ["E", "D", "call", 1, true]]));
    const r = between(c, "A", "D");
    expect(r.equal).toBe(3);
    expect(r.ways.map((w) => names(c, w)!.join(""))).toEqual(["ACD", "ABD", "AED"]);
    expect(r.ways.map((w) => w.score)).toEqual([0, 2 * STEP_COST.use, 2 * UNCERTAIN_COST]);
    expect(wayReasonText(factsOf(c, r.ways[0]!), 2)).toBe("only calls");
    expect(wayReasonText(factsOf(c, r.ways[2]!), 2)).toBe("only calls; 2 uncertain steps");
    expect(pathSummaryText(c, r)).toBe("2 steps from A to D, 3 equally short");
    // With the kinds of the focus: uses only.
    const uses = between(c, "A", "D", ["use"]);
    expect(uses.ways.map((w) => names(c, w)!.join(""))).toEqual(["ABD"]);
    expect(uses.kinds).toEqual(["use"]);
  });

  it("takes the fewest steps even when the only short one is uncertain", () => {
    const c = city(graph(["A", "B", "X", "Y"], [["A", "B", "call", 1, true], ["A", "X", "call"], ["X", "Y", "call"], ["Y", "B", "call"]]));
    const r = between(c, "A", "B");
    expect(names(c, r.ways[0])).toEqual(["A", "B"]);
    expect(r.ways[0]!.stations[1]!.step).toMatchObject({ kind: "call", uncertain: true });
    expect(stepText(r.ways[0]!.stations[1]!.step!)).toBe("calls (1 location), uncertain");
    // A relation with a certain and an uncertain kind goes by the certain one.
    const d = city(graph(["A", "B"], [["A", "B", "call", 1, true], ["A", "B", "use"]]));
    expect(between(d, "A", "B").ways[0]!.stations[1]!.step).toMatchObject({ kind: "use", kinds: ["call", "use"], uncertain: false });
  });

  it("says when there is no way, and tries the way back", () => {
    const c = city(graph(["A", "B", "C"], [["A", "B"]]));
    const none = between(c, "A", "C");
    expect(none.ways).toEqual([]);
    expect(none.back).toBeNull();
    expect(pathSummaryText(c, none)).toBe("no way between A and C in either direction");
    const back = between(c, "B", "A");
    expect(back.ways).toEqual([]);
    expect(names(c, back.back)).toEqual(["A", "B"]);
    expect(pathSummaryText(c, back)).toBe("no way from B to A; from A to B in 1 step");
    expect(between(c, "A", "A").same).toBe(true);
  });

  it("passes every type once: a shorter walk that comes back to a type is no way, the way after it is found", () => {
    // S implements IHandler; IHandler and Context use each other; T implements IHandler. The walk S → IHandler →
    // Context → IHandler → T (4 steps) passes IHandler twice; the way is the chain of 5 calls.
    const loop: [string, string, EdgeKind][] = [["S", "IHandler", "inherit"], ["IHandler", "Context", "use"], ["Context", "IHandler", "use"], ["T", "IHandler", "inherit"]];
    const chain: [string, string][] = [["S", "Q1"], ["Q1", "Q2"], ["Q2", "Q3"], ["Q3", "Q4"], ["Q4", "T"]];
    const c = city(graph(["S", "IHandler", "Context", "T", "Q1", "Q2", "Q3", "Q4"], [...loop, ...chain]));
    const r = between(c, "S", "T");
    expect(names(c, r.ways[0])).toEqual(["S", "Q1", "Q2", "Q3", "Q4", "T"]);
    expect(r.ways).toHaveLength(1);
    expect(r.equal).toBe(1);
    expect(r.limited).toBe(false);
    expect(pathSummaryText(c, r)).toBe("5 steps from S to T");
    // A chain as long as the walk: the walk is not counted.
    const four = city(graph(["S", "IHandler", "Context", "T", "Q1", "Q2", "Q3"], [...loop, ["S", "Q1"], ["Q1", "Q2"], ["Q2", "Q3"], ["Q3", "T"]]));
    expect(between(four, "S", "T").equal).toBe(1);
    // Without the chain only the walk is left: no way (a step up is never followed by a dispatch).
    const bare = city(graph(["S", "IHandler", "Context", "T"], loop));
    expect(between(bare, "S", "T").ways).toEqual([]);
    expect(between(bare, "S", "T").limited).toBe(false);
    // From Context the same steps are a way.
    expect(names(bare, between(bare, "Context", "T").ways[0])).toEqual(["Context", "IHandler", "T"]);
  });

  it("splits once per interface in a cycle, not twice: many of them between the two stay cheap and exact", () => {
    // S and T implement I1..I9, each Ij in a cycle with Cj: nine walks of 4 steps that pass Ij twice, cheaper than the
    // way. Two ways of 4 steps pass every type once: the chain of uses (12) and the uncertain one through Z (29).
    const traps = (q: number, chain: number, z = true) => {
      const types = ["S", "T", ...Array.from({ length: chain - 1 }, (_, i) => `Q${i + 1}`), "Z1", "Z2", "Z3"];
      const edges: [string, string, EdgeKind?, number?, boolean?][] = [];
      const q1 = ["S", ...Array.from({ length: chain - 1 }, (_, i) => `Q${i + 1}`), "T"];
      for (let i = 1; i < q1.length; i++) edges.push([q1[i - 1]!, q1[i]!, "use"]);
      for (let j = 1; j <= q; j++) {
        types.push(`I${j}`, `C${j}`);
        edges.push(["S", `I${j}`, "inherit"], ["T", `I${j}`, "inherit"], [`I${j}`, `C${j}`, "use"], [`C${j}`, `I${j}`, "use"]);
      }
      if (z) edges.push(["S", "Z1", "use", 1, true], ["Z1", "Z2", "use", 1, true], ["Z2", "Z3", "use", 1, true], ["Z3", "T", "inherit"]);
      return city(graph(types, edges));
    };
    const c = traps(9, 4);
    const r = between(c, "S", "T");
    expect(r.ways.map((w) => [names(c, w)!.join(">"), w.score])).toEqual([["S>Q1>Q2>Q3>T", 12], ["S>Z1>Z2>Z3>T", 29]]);
    expect(r.equal).toBe(2);
    expect(r.limited).toBe(false);
    // The chain one step longer than the walks, and no other way: found, not "no way".
    const d = traps(9, 5, false);
    expect(names(d, between(d, "S", "T").ways[0])).toEqual(["S", "Q1", "Q2", "Q3", "Q4", "T"]);
    expect(between(d, "S", "T").limited).toBe(false);
  });

  it("says when the variants run out before any way passed every type once", () => {
    // Stages in series: S(i) implements I(i), I(i) and C(i) call each other, S(i+1) implements I(i); beside it the
    // uses S(i) → D(i) → C(i) → E(i) → S(i+1). Every stage holds walks that pass I(i) twice, so each needs a split of
    // its own: the search goes deep first and needs one variant more per stage. At 65 stages the variants
    // (`PATH_VARIANTS`, 64) run out before the first way.
    const stages = (n: number) => {
      const types = Array.from({ length: n + 1 }, (_, i) => `S${i}`);
      const edges: [string, string, EdgeKind][] = [];
      for (let i = 0; i < n; i++) {
        types.push(`I${i}`, `C${i}`, `D${i}`, `E${i}`);
        edges.push([`S${i}`, `I${i}`, "inherit"], [`I${i}`, `C${i}`, "call"], [`C${i}`, `I${i}`, "call"], [`S${i + 1}`, `I${i}`, "inherit"]);
        edges.push([`S${i}`, `D${i}`, "use"], [`D${i}`, `C${i}`, "call"], [`C${i}`, `E${i}`, "use"], [`E${i}`, `S${i + 1}`, "use"]);
      }
      return city(graph(types, edges));
    };
    const found = between(stages(64), "S0", "S64");
    expect(found.ways[0]!.hops).toBe(256);
    expect(found.limited).toBe(true);
    const c = stages(65);
    const none = between(c, "S0", "S65");
    expect(none.ways).toEqual([]);
    expect(none.limited).toBe(true);
    expect(pathSummaryText(c, none)).toBe("no way from S0 to S65 found within the search limit");
  });

  it("counts different sequences of types, not the ways to take a step", () => {
    // A uses B and inherits from it: one way to C, not two.
    const c = city(graph(["A", "B", "C"], [["A", "B", "use"], ["A", "B", "inherit"], ["B", "C", "call"]]));
    const r = between(c, "A", "C");
    expect(r.equal).toBe(1);
    expect(pathSummaryText(c, r)).toBe("2 steps from A to C");
    // A second way through X: two, both listed.
    const d = city(graph(["A", "B", "X", "C"], [["A", "B", "use"], ["A", "B", "inherit"], ["B", "C", "call"], ["A", "X"], ["X", "C"]]));
    const rd = between(d, "A", "C");
    expect(rd.equal).toBe(2);
    expect(rd.ways.map((w) => names(d, w))).toEqual([["A", "X", "C"], ["A", "B", "C"]]);
  });

  it("follows a call through an interface to its implementations, never from one implementation to another", () => {
    // A calls IFoo; Foo and Bar implement it; Foo calls Z.
    const c = city(graph(["A", "IFoo", "Foo", "Bar", "Z"], [["A", "IFoo", "call"], ["Foo", "IFoo", "inherit"], ["Bar", "IFoo", "inherit"], ["Foo", "Z", "call"]]));
    const r = between(c, "A", "Z");
    expect(names(c, r.ways[0])).toEqual(["A", "IFoo", "Foo", "Z"]);
    expect(kinds(r.ways[0]!)).toEqual(["call", "dispatch", "call"]);
    expect(r.ways[0]!.stations[2]!.step).toMatchObject({ kind: "dispatch", implementations: 2, locations: 0 });
    expect(stepText(r.ways[0]!.stations[2]!.step!)).toBe("is implemented by (one of 2)");
    expect(r.ways[0]!.score).toBe(DISPATCH_COST + 1);
    // Bar inherits from IFoo; IFoo is implemented by Foo: no way from Bar to Foo or Z.
    expect(between(c, "Bar", "Z").ways).toEqual([]);
    expect(between(c, "Bar", "Foo").ways).toEqual([]);
    // Up to the base is a step of its own.
    expect(kinds(between(c, "Foo", "IFoo").ways[0]!)).toEqual(["inherit"]);
    // A selected group stands for its types: the city App reaches Z.
    const app = pathBetween(c, "p:App", id(ref("Z")));
    expect(app.same).toBe(true);
  });

  it("goes round a hub when the way round is at most one step longer, and names it", () => {
    // H: used by 31 types, uses 11. A → H → B is short; A → X → Y → B goes round it.
    const fill = Array.from({ length: 30 }, (_, i) => `F${i}`);
    const out = Array.from({ length: 10 }, (_, i) => `G${i}`);
    const edges: [string, string, EdgeKind?][] = [["A", "H"], ["H", "B"], ["A", "X"], ["X", "Y"], ["Y", "B"], ...fill.map((f): [string, string] => [f, "H"]), ...out.map((g): [string, string] => ["H", g])];
    const c = city(graph(["A", "B", "H", "X", "Y", ...fill, ...out], edges));
    const r = between(c, "A", "B");
    expect(names(c, r.ways[0])).toEqual(["A", "X", "Y", "B"]);
    expect(r.ways[0]!.around).toBe(at(c, "App|App.H"));
    expect(names(c, r.ways[1])).toEqual(["A", "H", "B"]);
    expect(wayReasonText(factsOf(c, r.ways[1]!), 2)).toBe("only calls; through 1 hub");
    expect(pathSummaryText(c, r)).toBe("3 steps from A to B round the hub H (2 steps through it)");
    // Two steps longer round it: the shortest stays first.
    const far = city(graph(["A", "B", "H", "X", "Y", "W", ...fill, ...out], [["A", "H"], ["H", "B"], ["A", "X"], ["X", "Y"], ["Y", "W"], ["W", "B"], ...fill.map((f): [string, string] => [f, "H"]), ...out.map((g): [string, string] => ["H", g])]));
    const rf = between(far, "A", "B");
    expect(names(far, rf.ways[0])).toEqual(["A", "H", "B"]);
    expect(rf.ways[0]!.around).toBeUndefined();
  });

  it("asks for a second symbol, and says when the package has no relations", () => {
    const c = city(graph(["A", "B"], [["A", "B"]]));
    const one = pathBetween(c, id(ref("A")), null);
    expect(pathSummaryText(c, one)).toMatch(/^select a second symbol/);
    // A decoded package carries the relations as columns and finds the same way.
    const decoded = decodeCity(encodeCity(c));
    const viaColumns = pathBetween(decoded, id(ref("A")), id(ref("B")));
    expect(viaColumns.available).toBe(true);
    expect(names(decoded, viaColumns.ways[0])).toEqual(["A", "B"]);
    // Without the columns (an older package, building land) the lens says so.
    const bare = decodeCity(encodeCity({ ...c, relations: undefined }));
    const r = pathBetween(bare, id(ref("A")), id(ref("B")));
    expect(r.available).toBe(false);
    expect(pathSummaryText(bare, r)).toBe("relations not known in this package");
    expect(pathBetween(c, "t:nothing", id(ref("B"))).unknown).toEqual(["t:nothing"]);
  });
});

describe("lens Path: from the gates", () => {
  function shop(): Model {
    const m = graph(
      ["Program", "OrdersController", "AdminController", "OrderService", "IRepo", "Repo", "Lonely", "Helper"],
      [
        ["Program", "OrdersController", "use"],
        ["OrdersController", "OrderService", "call"],
        ["AdminController", "OrderService", "use"],
        ["OrderService", "IRepo", "call"],
        ["Repo", "IRepo", "inherit"],
        ["OrdersTest", "Helper", "call"],
      ],
      ["OrdersTest"],
    );
    const role = (name: string, value: string, source: Origin) => (m.types.find((t) => t.id === tid(ref(name)))!.role = { value, source });
    role("Program", "EntryPoint", "fact");
    return m;
  }

  it("gives the way from the nearest gate, the next gates, and leaves out ways through a nearer gate", () => {
    const c = city(shop());
    const r = pathFromGates(c, id(ref("Repo")));
    expect(r.gates.map((g) => label(c, g.node))).toEqual(["OrdersController", "AdminController"]);
    expect(names(c, r.gates[0]!.way)).toEqual(["OrdersController", "OrderService", "IRepo", "Repo"]);
    expect(kinds(r.gates[0]!.way)).toEqual(["call", "call", "dispatch"]);
    expect(r.gates[0]!.kind).toBe("request");
    // Program reaches it too, but only through OrdersController: counted, not listed.
    expect(r.reached.gates).toBe(3);
    expect(r.gateCount).toBe(3);
    expect(pathSummaryText(c, r)).toBe("3 steps from the request gate OrdersController; 3 of 3 gates reach it");
  });

  it("says when the selection is a gate, when only tests reach it, when nothing does, and for a test", () => {
    const c = city(shop());
    const self = pathFromGates(c, id(ref("Program")));
    expect(self.self?.kind).toBe("entry");
    expect(pathSummaryText(c, self)).toBe("it is itself an entry point");
    const tests = pathFromGates(c, id(ref("Helper")));
    expect(tests.gates).toEqual([]);
    expect(names(c, tests.tests[0]!.way)).toEqual(["OrdersTest", "Helper"]);
    expect(pathSummaryText(c, tests)).toBe("no gate reaches it, only tests: 1 step from OrdersTest");
    expect(pathSummaryText(c, pathFromGates(c, id(ref("Lonely"))))).toBe("no gate, root or test reaches it over type relations");
    const test = pathFromGates(c, id(ref("OrdersTest", ["OrdersTest"])));
    expect(test.test).toBe(true);
    expect(pathSummaryText(c, test)).toMatch(/^it is a test/);
  });

  it("finds the way from a gate whose shortest walk comes back to a type", () => {
    // ItemsController → IStep → Context → IStep → Target passes IStep twice; the way is the chain of 5 calls.
    const c = city(graph(
      ["ItemsController", "IStep", "Context", "Target", "P1", "P2", "P3", "P4"],
      [["ItemsController", "IStep", "inherit"], ["IStep", "Context", "use"], ["Context", "IStep", "use"], ["Target", "IStep", "inherit"], ["ItemsController", "P1"], ["P1", "P2"], ["P2", "P3"], ["P3", "P4"], ["P4", "Target"]],
    ));
    const r = pathFromGates(c, id(ref("Target")));
    expect(r.gates.map((g) => names(c, g.way))).toEqual([["ItemsController", "P1", "P2", "P3", "P4", "Target"]]);
    expect(pathSummaryText(c, r)).toBe("5 steps from the request gate ItemsController; 1 of 1 gate reaches it");
  });

  it("counts only gates with a way, and finds a nearer gate behind gates whose walks come back to a type", () => {
    // Ten controllers derive from AppBase, which knows AppContext and the other way round: a walk from each controller
    // goes up to AppBase, round to AppContext, back and down to Page0Controller, which alone calls OnlyService.
    const pages = Array.from({ length: 10 }, (_, i) => `Page${i}Controller`);
    const c = city(graph(["AppBase", "AppContext", "OnlyService", ...pages], [["AppBase", "AppContext"], ["AppContext", "AppBase"], ...pages.map((p): [string, string, EdgeKind] => [p, "AppBase", "inherit"]), ["Page0Controller", "OnlyService"]]));
    const r = pathFromGates(c, id(ref("OnlyService")));
    expect(r.gates.map((g) => label(c, g.node))).toEqual(["Page0Controller"]);
    expect(r.reached.gates).toBe(1);
    expect(pathSummaryText(c, r)).toBe("1 step from the request gate Page0Controller; 1 of 10 gates reaches it");
    // Five far controllers reach Target in 4 steps only over walks through IStep twice (their ways are 12 steps); the
    // near one has a way of 6 steps and comes first.
    const far = Array.from({ length: 5 }, (_, i) => `Far${i}Controller`);
    const chain = (from: string, name: string, n: number): [string, string][] => Array.from({ length: n }, (_, i) => [i === 0 ? from : `${name}${i}`, i === n - 1 ? "Target" : `${name}${i + 1}`]);
    const types = ["IStep", "Context", "Target", "NearController", ...far, ...Array.from({ length: 5 }, (_, i) => `N${i + 1}`), ...far.flatMap((f) => Array.from({ length: 11 }, (_, i) => `${f}X${i + 1}`))];
    const edges: [string, string, EdgeKind?][] = [["IStep", "Context", "use"], ["Context", "IStep", "use"], ["Target", "IStep", "inherit"], ...chain("NearController", "N", 6)];
    for (const f of far) edges.push([f, "IStep", "inherit"], ...chain(f, `${f}X`, 12));
    const g = city(graph(types, edges));
    const rg = pathFromGates(g, id(ref("Target")));
    expect(rg.gates.map((x) => [label(g, x.node), x.way.hops])).toEqual([["NearController", 6], ["Far0Controller", 12], ["Far1Controller", 12]]);
    expect(rg.reached.gates).toBe(6);
  });

  it("names another root of the analysis when no gate reaches it", () => {
    const m = shop();
    m.analyses = { usage: { version: 1, roots: { entryPoint: 1, declared: 1 }, notJudged: [] } };
    m.types.find((t) => t.id === tid(ref("Program")))!.usage = { state: "root", root: "entryPoint" };
    m.types.find((t) => t.id === tid(ref("Lonely")))!.usage = { state: "root", root: "declared" };
    m.edges.push({ from: tid(ref("Lonely")), to: tid(ref("Helper")), kind: "call", count: 1 });
    const c = city(m);
    const r = pathFromGates(c, id(ref("Helper")));
    expect(r.gates).toEqual([]);
    expect(r.roots[0]!.kind).toBe("declared");
    expect(pathSummaryText(c, r)).toBe("no gate reaches it; 1 step from the declared root Lonely");
    // With the analysis the controllers are no gates (it did not call them roots): Program is the gate now.
    expect(pathFromGates(c, id(ref("Repo"))).gates.map((g) => label(c, g.node))).toEqual(["Program"]);
  });
});

describe("lens Path: gates of side projects", () => {
  /** A probe calls the target directly; the UI reaches it in two steps, a tool in two as well. */
  function solution(probeSteps: 1 | 2): Model {
    const m = makeModel(
      [{ name: "Shop.Core" }, { name: "Shop.UI" }, { name: "Shop.Probes.Local" }, { name: "Shop.Tools" }],
      [
        { project: "Shop.Core", ns: "Shop.Core", name: "Target" },
        { project: "Shop.Core", ns: "Shop.Core", name: "Service" },
        { project: "Shop.UI", ns: "Shop.UI", name: "App" },
        { project: "Shop.Probes.Local", ns: "Shop.Probes.Local", name: "Program" },
        { project: "Shop.Probes.Local", ns: "Shop.Probes.Local", name: "Step" },
      ],
      [
        ["Shop.UI|Shop.UI.App", "Shop.Core|Shop.Core.Service", "call", 1, false],
        ["Shop.Core|Shop.Core.Service", "Shop.Core|Shop.Core.Target", "call", 1, false],
        ...(probeSteps === 1
          ? ([["Shop.Probes.Local|Shop.Probes.Local.Program", "Shop.Core|Shop.Core.Target", "call", 1, false]] as EdgeSpec[])
          : ([
              ["Shop.Probes.Local|Shop.Probes.Local.Program", "Shop.Probes.Local|Shop.Probes.Local.Step", "call", 1, false],
              ["Shop.Probes.Local|Shop.Probes.Local.Step", "Shop.Core|Shop.Core.Target", "call", 1, false],
            ] as EdgeSpec[])),
      ],
    );
    for (const name of ["Shop.UI|Shop.UI.App", "Shop.Probes.Local|Shop.Probes.Local.Program"]) m.types.find((t) => t.id === tid(name))!.role = { value: "EntryPoint", source: "fact" };
    return m;
  }

  it("prefers a gate of the application at the same distance", () => {
    const c = city(solution(2));
    const r = pathFromGates(c, tid("Shop.Core|Shop.Core.Target"));
    expect(r.gates.map((g) => label(c, g.node))).toEqual(["App", "Program"]);
    expect(r.main).toBeUndefined();
    expect(pathSummaryText(c, r)).toBe("2 steps from the entry point App; 2 of 2 gates reach it");
  });

  it("names the probe as such when it is nearest, and how the application gets there", () => {
    const c = city(solution(1));
    const r = pathFromGates(c, tid("Shop.Core|Shop.Core.Target"));
    expect(r.gates.map((g) => label(c, g.node))).toEqual(["Program", "App"]);
    expect(label(c, r.main!.node)).toBe("App");
    expect(pathSummaryText(c, r)).toBe("1 step from the entry point Program of the probe project Shop.Probes.Local (from the application: 2 steps from the entry point App); 2 of 2 gates reach it");
  });

  it("knows side projects by a part of their name", () => {
    expect(["Shop.Probes.Local", "Acme.Tools", "Benchmarks", "My-Samples", "x.Demo"].map(sideProjectWord)).toEqual(["probe", "tool", "benchmark", "sample", "demo"]);
    expect(["Shop.UI", "Shop.Toolkit", "Shop.Services", "Shop.Core"].map(sideProjectWord)).toEqual([null, null, null, null]);
  });
});

describe("lens Path: onward", () => {
  it("counts what a type leads to in stages, lists the direct ones by strength and the strongest chain", () => {
    const c = city(
      graph(
        ["A", "B", "C", "D", "E", "U"],
        [["A", "B", "use", 9], ["A", "C", "call", 1], ["C", "D", "call", 2], ["C", "E", "use", 5], ["D", "E", "call"], ["A", "U", "call", 1, true]],
        ["T"],
      ),
    );
    const r = pathOnward(c, id(ref("A")));
    expect(r.stages).toEqual([0, 3, 2, 0]);
    expect(r.types).toBe(5);
    expect(r.uncertain).toBe(1);
    expect(r.distance[at(c, "App|App.E")]).toBe(2);
    expect(r.direct.map((s) => label(c, s.node))).toEqual(["C", "B", "U"]);
    expect(names(c, r.chain)).toEqual(["A", "C", "D", "E"]);
    expect(pathSummaryText(c, r)).toBe("leads to 5 types (3 direct, 2 at distance 2)");
    expect(r.emphasis[at(c, "App|App.A")]).toBe(1);
    expect(r.emphasis[at(c, "App|App.D")]).toBeCloseTo(0.65);
    expect(r.wide).toBe(false);
  });

  it("lets distance 3 recede when the reach is wide", () => {
    const { city: c } = buildCity(generateModel({ types: 600, seed: 7 }));
    const some = c.strings[c.idRef[c.nodeCount - 1]!]!;
    const r = pathOnward(c, some);
    if (r.wide) {
      expect(pathSummaryText(c, r)).toMatch(/more at distance 3 or more, \d+ % of the \d+ types outside tests/);
      for (let v = 0; v < c.nodeCount; v++) if (r.distance[v]! >= 3) expect(r.emphasis[v]).toBeCloseTo(0.2);
    }
    expect(r.chain.stations.length).toBeGreaterThan(0);
  });
});

describe("lens Path: the question of a scene", () => {
  it("follows the selection unless the scene says which", () => {
    expect(pathModeOf(undefined, 0)).toBe("gates");
    expect(pathModeOf(undefined, 1)).toBe("gate");
    expect(pathModeOf(undefined, 2)).toBe("between");
    expect(pathModeOf("onward", 1)).toBe("onward");
    expect(pathModeOf("onward", 0)).toBe("gates");
    const c = city(graph(["A", "B"], [["A", "B"]]));
    expect(pathOf(c, [], null).mode).toBe("gates");
    expect(pathOf(c, [id(ref("A"))], null).mode).toBe("gate");
    expect(pathOf(c, [id(ref("A")), id(ref("B"))], null).mode).toBe("between");
    expect(pathOf(c, [id(ref("A"))], "onward").mode).toBe("onward");
  });

  it("makes a tour of a way that the tour reader takes as it is", () => {
    const c = city(graph(["A", "IFoo", "Foo", "Z"], [["A", "IFoo", "call", 2], ["Foo", "IFoo", "inherit"], ["Foo", "Z", "call"]]));
    const w = between(c, "A", "Z").ways[0]!;
    const tour = pathTour(c, w);
    expect(tour.origin).toBe("generated");
    expect(tour.title).toBe("From A to Z");
    expect(tour.stations).toHaveLength(4);
    expect(tour.stations[1]!.text).toBe("Station 2 of 4: `A` calls `IFoo` at 2 places in `App`.");
    expect(tour.stations[2]!.text).toBe("Station 3 of 4: `IFoo` is implemented by `Foo` in `App`.");
    expect(tour.stations[3]!.text).toMatch(/An approximation over type relations/);
    expect(tour.stations[2]!.scene).toMatchObject({ lens: "path", path: "between", select: [id(ref("A")), id(ref("Z"))], camera: { frame: [id(ref("Foo"))] } });
    const read = readTour(JSON.parse(JSON.stringify(tour)));
    expect(read.problems).toEqual([]);
    expect(read.tour).toEqual(tour);
  });

  it("keeps the goal of a way longer than a tour holds, and says which stations are left out", () => {
    const types = Array.from({ length: 36 }, (_, i) => `N${i}`);
    const c = city(graph(types, types.slice(1).map((t, i): [string, string] => [types[i]!, t])));
    const w = between(c, "N0", "N35").ways[0]!;
    expect(w.hops).toBe(35);
    const tour = pathTour(c, w);
    expect(tour.stations).toHaveLength(30);
    expect(tour.stations[28]!.title).toBe("29. N28");
    expect(tour.stations[29]!.title).toBe("36. N35");
    expect(tour.stations[0]!.text).toBe("The way starts at `N0` in `App`. 35 steps lead to `N35`. A tour holds 30 stations: this one shows the first 29 and the last, stations 30 to 35 are left out.");
    expect(tour.stations[29]!.text).toMatch(/^Station 36 of 36 \(stations 30 to 35 are left out\): `N34` calls `N35` at 1 place in `App`\.\n\nAn approximation/);
    expect(readTour(JSON.parse(JSON.stringify(tour))).problems).toEqual([]);
    // A short way stays whole.
    expect(pathTour(c, between(c, "N0", "N3").ways[0]!).stations.map((s) => s.title)).toEqual(["1. N0", "2. N1", "3. N2", "4. N3"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Against a second calculation: every simple walk on small random graphs.

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("lens Path against brute force", () => {
  it("finds the fewest steps and the best score of every simple walk on 60 random graphs", () => {
    const KINDS: EdgeKind[] = ["call", "use", "inherit", "inject", "event"];
    let checked = 0;
    for (let g = 0; g < 60; g++) {
      const next = rng(g + 1);
      const n = 5 + Math.floor(next() * 4);
      const types = Array.from({ length: n }, (_, i) => `T${i}`);
      const edges: [string, string, EdgeKind, number, boolean][] = [];
      for (let e = 0; e < n * 2; e++) {
        const a = Math.floor(next() * n);
        const b = Math.floor(next() * n);
        if (a === b) continue;
        edges.push([types[a]!, types[b]!, KINDS[Math.floor(next() * KINDS.length)]!, 1, next() < 0.2]);
      }
      const c = city(graph(types, edges));
      // Steps of the brute force, from the edges themselves: [to, how (0 plain, 1 up, 2 down), cost].
      const implementers = new Map<string, Set<string>>();
      for (const [a, b, k] of edges) if (k === "inherit") (implementers.get(b) ?? implementers.set(b, new Set()).get(b)!).add(a);
      const stepsFrom = (v: string): [string, number, number][] => {
        const best = new Map<string, number[]>();
        const put = (to: string, how: number, cost: number) => {
          const arr = best.get(to) ?? [Infinity, Infinity, Infinity];
          arr[how] = Math.min(arr[how]!, cost);
          best.set(to, arr);
        };
        const certainPlain = new Map<string, number>();
        const uncertainPlain = new Map<string, number>();
        for (const [a, b, k, , u] of edges) {
          if (a === v && k !== "inherit") (u ? uncertainPlain : certainPlain).set(b, Math.min((u ? uncertainPlain : certainPlain).get(b) ?? Infinity, STEP_COST[k as keyof typeof STEP_COST]));
        }
        for (const [to, cost] of certainPlain) put(to, 0, cost);
        for (const [to, cost] of uncertainPlain) if (!certainPlain.has(to)) put(to, 0, cost + UNCERTAIN_COST);
        const ups = edges.filter(([a, , k]) => a === v && k === "inherit");
        for (const to of new Set(ups.map((e) => e[1]))) put(to, 1, STEP_COST.inherit + (ups.some((e) => e[1] === to && !e[4]) ? 0 : UNCERTAIN_COST));
        const downs = edges.filter(([, b, k]) => b === v && k === "inherit");
        const impl = implementers.get(v)?.size ?? 0;
        for (const to of new Set(downs.map((e) => e[0]))) put(to, 2, DISPATCH_COST + Math.min(4, Math.floor(Math.log2(Math.max(1, impl)))) + (downs.some((e) => e[0] === to && !e[4]) ? 0 : UNCERTAIN_COST));
        const out: [string, number, number][] = [];
        for (const [to, arr] of best) arr.forEach((cost, how) => Number.isFinite(cost) && out.push([to, how, cost]));
        return out;
      };
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          if (a === b) continue;
          // Every simple walk from a to b: fewest steps, then the lowest score.
          let bestHops = Infinity;
          let bestScore = Infinity;
          const walk = (v: string, seen: Set<string>, hops: number, score: number, lastUp: boolean) => {
            if (hops > bestHops) return;
            if (v === types[b]) {
              if (hops < bestHops || (hops === bestHops && score < bestScore)) {
                bestHops = hops;
                bestScore = score;
              }
              return;
            }
            for (const [to, how, cost] of stepsFrom(v)) {
              if (seen.has(to) || (lastUp && how === 2)) continue;
              seen.add(to);
              walk(to, seen, hops + 1, score + cost, how === 1);
              seen.delete(to);
            }
          };
          walk(types[a]!, new Set([types[a]!]), 0, 0, false);
          const r = between(c, types[a]!, types[b]!);
          if (!Number.isFinite(bestHops)) {
            expect(r.ways, `${types[a]} → ${types[b]} in graph ${g}`).toEqual([]);
            continue;
          }
          expect(r.ways.length, `${types[a]} → ${types[b]} in graph ${g}`).toBeGreaterThan(0);
          expect(r.ways[0]!.hops).toBe(bestHops);
          expect(r.ways[0]!.score).toBe(bestScore);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it("lists the best ways that pass every type once and counts them, on 200 graphs full of interfaces and cycles", () => {
    // Many inheritances, and in each graph two or three interfaces in a cycle with another type that several types
    // implement: walks that come back to a type are common here (a review found them at scale).
    let checked = 0;
    let split = 0;
    for (let g = 0; g < 200; g++) {
      const next = rng(1000 + g);
      const n = 7 + Math.floor(next() * 5);
      const types = Array.from({ length: n }, (_, i) => `T${i}`);
      const edges: [string, string, EdgeKind, number, boolean][] = [];
      const pick = () => types[Math.floor(next() * n)]!;
      for (let m = 0; m < 2 + Math.floor(next() * 2); m++) {
        const [i, x] = [pick(), pick()];
        if (i === x) continue;
        edges.push([i, x, next() < 0.5 ? "use" : "call", 1, false], [x, i, next() < 0.5 ? "use" : "call", 1, false]);
        for (let s = 0; s < 3; s++) if (pick() !== i) edges.push([pick(), i, "inherit", 1, false]);
      }
      for (let e = 0; e < Math.floor(n * 1.5); e++) {
        const a = Math.floor(next() * n);
        const b = Math.floor(next() * n);
        if (a === b) continue;
        const kind: EdgeKind = next() < 0.3 ? "inherit" : next() < 0.5 ? "use" : "call";
        edges.push([types[a]!, types[b]!, kind, 1, next() < 0.1]);
      }
      for (let e = edges.length - 1; e >= 0; e--) if (edges[e]![0] === edges[e]![1]) edges.splice(e, 1);
      const c = city(graph(types, edges));
      // Steps per pair of types: [to, how (0 plain, 1 up, 2 down), cost], the cheapest per way to take it.
      const steps = new Map<string, [string, number, number][]>();
      for (const v of types) {
        const best = new Map<string, number[]>();
        const put = (to: string, how: number, cost: number) => {
          const arr = best.get(to) ?? [Infinity, Infinity, Infinity];
          arr[how] = Math.min(arr[how]!, cost);
          best.set(to, arr);
        };
        const impl = new Set(edges.filter(([, b, k]) => b === v && k === "inherit").map((e) => e[0])).size;
        for (const [a, b, k, , u] of edges) {
          if (a === v && k !== "inherit") put(b, 0, STEP_COST[k as keyof typeof STEP_COST] + (u ? UNCERTAIN_COST : 0));
          if (a === v && k === "inherit") put(b, 1, STEP_COST.inherit + (u ? UNCERTAIN_COST : 0));
          if (b === v && k === "inherit") put(a, 2, DISPATCH_COST + Math.min(4, Math.floor(Math.log2(Math.max(1, impl)))) + (u ? UNCERTAIN_COST : 0));
        }
        // A certain relation of a kind wins over an uncertain one of any kind (as the lens takes a step by its certain relations).
        const certain = new Map<string, number[]>();
        for (const [a, b, k, , u] of edges) {
          if (u) continue;
          const arr = certain.get(a === v ? b : b === v ? a : "") ?? [Infinity, Infinity, Infinity];
          if (a === v && k !== "inherit") arr[0] = Math.min(arr[0]!, STEP_COST[k as keyof typeof STEP_COST]);
          else if (a === v) arr[1] = STEP_COST.inherit;
          else if (b === v && k === "inherit") arr[2] = DISPATCH_COST + Math.min(4, Math.floor(Math.log2(Math.max(1, impl))));
          else continue;
          certain.set(a === v ? b : a, arr);
        }
        const out: [string, number, number][] = [];
        for (const [to, arr] of best) arr.forEach((cost, how) => Number.isFinite(cost) && out.push([to, how, Number.isFinite(certain.get(to)?.[how] ?? Infinity) ? certain.get(to)![how]! : cost]));
        steps.set(v, out);
      }
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          if (a === b) continue;
          // Every simple walk: per sequence of types its best score, then the shortest.
          const ways = new Map<string, { hops: number; score: number }>();
          const walk = (v: string, path: string[], score: number, lastUp: boolean) => {
            if (v === types[b]) {
              const key = path.join(">");
              const known = ways.get(key);
              if (!known || score < known.score) ways.set(key, { hops: path.length - 1, score });
              return;
            }
            for (const [to, how, cost] of steps.get(v)!) {
              if (path.includes(to) || (lastUp && how === 2)) continue;
              walk(to, [...path, to], score + cost, how === 1);
            }
          };
          walk(types[a]!, [types[a]!], 0, false);
          const r = between(c, types[a]!, types[b]!);
          const what = `${types[a]} → ${types[b]} in graph ${g}`;
          expect(r.limited, what).toBe(false);
          if (ways.size === 0) {
            expect(r.ways, what).toEqual([]);
            continue;
          }
          const hops = Math.min(...[...ways.values()].map((w) => w.hops));
          const shortest = [...ways.entries()].filter(([, w]) => w.hops === hops);
          const scores = shortest.map(([, w]) => w.score).sort((x, y) => x - y);
          expect(r.equal, what).toBe(shortest.length);
          expect(r.ways.length, what).toBe(Math.min(3, shortest.length));
          expect(r.ways.map((w) => w.score), what).toEqual(scores.slice(0, 3));
          for (const w of r.ways) {
            const key = names(c, w)!.join(">");
            expect(w.hops, what).toBe(hops);
            expect(ways.get(key)?.score, `${what}: ${key}`).toBe(w.score);
          }
          // A walk over the states (type, came up) shorter than the way: the search had to split.
          const layer = new Map<string, number>([[`${types[a]}:0`, 0]]);
          const queue = [`${types[a]}:0`];
          for (let h = 0; h < queue.length; h++) {
            const [v, up] = queue[h]!.split(":");
            for (const [to, how] of steps.get(v!)!) {
              if (up === "1" && how === 2) continue;
              const st = `${to}:${how === 1 ? 1 : 0}`;
              if (!layer.has(st)) layer.set(st, layer.get(queue[h]!)! + 1), queue.push(st);
            }
          }
          if (Math.min(layer.get(`${types[b]}:0`) ?? Infinity, layer.get(`${types[b]}:1`) ?? Infinity) < hops) split++;
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
    expect(split).toBeGreaterThan(20);
  });
});
