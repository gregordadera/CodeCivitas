import { describe, expect, it } from "vitest";
import {
  previewProposal,
  proposalEffectLines,
  proposalSummary,
  type Member,
  type Model,
  type Proposal,
  type ProposalEffect,
  type ProposalPreview,
  type ProposalStep,
} from "../src/index.js";
import { makeModel, tid, type EdgeSpec, type ProjectSpec, type TypeSpec } from "./model-builder.js";

const proposal = (steps: ProposalStep[]): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Tidy", origin: "user", steps });

function preview(model: Model, ...steps: ProposalStep[]): ProposalPreview {
  const p = previewProposal(model, proposal(steps));
  expect(p.problems.filter((x) => x.severity === "error")).toEqual([]);
  return p;
}
const effectOf = (model: Model, ...steps: ProposalStep[]): ProposalEffect => preview(model, ...steps).effect!;

/** "dissolved district Ns.A+Ns.B": one word per change, members by the end of their label. */
const short = (label: string) => label.split(" in ")[0]!.replace(/^Shop\./, "");
const cycles = (e: ProposalEffect) =>
  e.cycles.map((c) => `${c.change} ${c.level} ${c.members.map((m) => short(m.label)).join("+")}${c.left ? ` -> ${c.left.join(",")}` : ""}${c.now ? ` -> ${c.now.map((m) => short(m.label)).join("+")}` : ""}`);

/** One project; each type in the namespace given, so a ring of types is a ring of namespaces too. */
function ring(types: [name: string, ns: string][], edges: [string, string][], projects: ProjectSpec[] = [{ name: "Shop" }]): Model {
  const at = new Map(types.map(([name, ns]) => [name, ns]));
  const ref = (name: string) => `Shop|Shop.${at.get(name)}.${name}`;
  return makeModel(
    projects,
    types.map(([name, ns]): TypeSpec => ({ project: "Shop", ns: `Shop.${ns}`, name })),
    edges.map(([a, b]): EdgeSpec => [ref(a), ref(b)]),
  );
}
const move = (target: string, to: string, project?: string): ProposalStep => ({ op: "move", target, to: `Shop.${to}`, ...(project ? { project } : {}) });

describe("before and after: what dissolves", () => {
  // Billing and Tax use each other through two different types.
  const two = () =>
    ring(
      [["Invoice", "Billing"], ["Ledger", "Billing"], ["Rate", "Tax"], ["Report", "Tax"]],
      [["Invoice", "Rate"], ["Report", "Ledger"]],
    );

  it("says a cycle between districts dissolves when a move takes away what made it", () => {
    const p = preview(two(), move("Shop.Tax.Report", "Billing"));
    expect(cycles(p.effect!)).toEqual(["dissolved district Billing+Tax"]);
    expect(p.effect!.cycleCounts).toMatchObject({ dissolved: 1, new: 0, grown: 0, smaller: 0 });
    expect(proposalSummary(p)).toBe("Tidy: 1 step; 1 type moved, no new cycles; estimated after all steps: 1 cycle dissolves.");
    expect(proposalEffectLines(p.effect!, p.steps)[0]).toBe("The cycle between the districts Billing and Tax in Shop dissolves.".replace("Billing and Tax", "Shop.Billing and Shop.Tax"));
  });

  it("does not call a cycle dissolved that only goes on under another namespace", () => {
    // All of Billing moves to Invoicing: the ring with Tax is the same, under a new name.
    const p = preview(two(), move("Shop.Billing.Invoice", "Invoicing"), move("Shop.Billing.Ledger", "Invoicing"));
    expect(p.effect!.cycleCounts).toMatchObject({ dissolved: 0, new: 0, grown: 0, smaller: 0, changed: 1 });
    expect(cycles(p.effect!)).toEqual(["changed district Billing+Tax -> Invoicing+Tax"]);
    expect(proposalSummary(p)).toBe("Tidy: 2 steps; 2 types moved, no new cycles.");
    const lines = proposalEffectLines(p.effect!, p.steps).join(" ");
    expect(lines).toContain("neither dissolved nor smaller");
    expect(lines).toContain("No cycle dissolves or gets smaller.");
  });

  it("counts nothing for what a later step takes back", () => {
    // The first step dissolves the cycle, the second makes it again through another relation.
    const third = ring(
      [["Invoice", "Billing"], ["Ledger", "Billing"], ["Rate", "Tax"], ["Report", "Tax"], ["Back", "Spare"]],
      [["Invoice", "Rate"], ["Report", "Ledger"], ["Back", "Ledger"]],
    );
    const again = preview(third, move("Shop.Tax.Report", "Billing"), move("Shop.Spare.Back", "Tax"));
    expect(again.effect!.cycles).toEqual([]);
    expect(proposalSummary(again)).toBe("Tidy: 2 steps; 2 types moved, no new cycles.");
    // The first step makes a cycle, the second takes it away again.
    const model = ring([["A", "One"], ["B", "One"], ["C", "Two"]], [["A", "B"], ["B", "C"]]);
    const made = preview(model, move("Shop.One.A", "Two"), move("Shop.Two.C", "One"));
    expect(made.totals.newCycles).toBeGreaterThan(0);
    expect(made.effect!.cycles).toEqual([]);
    expect(made.effect!.passing).toBe(true);
    expect(proposalSummary(made)).toBe("Tidy: 2 steps; 2 types moved, no new cycles.");
    expect(proposalEffectLines(made.effect!, made.steps)).toContain("Not everything a single step reports is still there after the last step; this comparison counts.");
  });

  it("says a cycle that falls apart into two splits, not that it dissolves", () => {
    // A <-> B and C <-> D, tied into one ring by B -> C and D -> A.
    const model = ring(
      [["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"], ["Tie", "B"]],
      [["A", "B"], ["B", "A"], ["C", "D"], ["D", "C"], ["Tie", "C"], ["D", "A"]],
    );
    const e = effectOf(model, move("Shop.B.Tie", "Spare"));
    expect(cycles(e)).toContain("split district A+B+C+D -> 2,2");
    expect(e.cycleCounts.dissolved).toBe(0);
  });

  it("says a cycle that loses a member gets smaller", () => {
    const model = ring([["A", "A"], ["B", "B"], ["C", "C"], ["Back", "C"]], [["A", "B"], ["B", "A"], ["B", "C"], ["Back", "A"]]);
    const e = effectOf(model, move("Shop.C.Back", "Spare"));
    expect(cycles(e)).toContain("smaller district A+B+C -> 2");
    expect(e.cycleCounts.dissolved).toBe(0);
  });

  it("does not call a cycle smaller that loses one member and takes in two others", () => {
    const model = ring(
      [["A", "A"], ["B", "B"], ["C", "C"], ["Back", "C"], ["D", "D"], ["Out", "B"], ["In", "E"]],
      [["A", "B"], ["B", "A"], ["B", "C"], ["Back", "A"], ["Out", "D"], ["D", "In"]],
    );
    // C leaves the ring; D and E join it (E -> A after the move of In's target).
    const withIn = { ...model, edges: [...model.edges, { from: tid("Shop|Shop.E.In"), to: tid("Shop|Shop.A.A"), kind: "use" as const, count: 1 }] };
    const e = effectOf(withIn, move("Shop.C.Back", "Spare"));
    // Before: A,B,C,D,E are one ring already (D -> E -> A); C leaves it.
    expect(e.cycleCounts.dissolved).toBe(0);
    expect(e.cycleCounts.grown).toBe(0);
    expect(cycles(e)).toContain("smaller district A+B+C+D+E -> 4");
    // The ring that only takes others in: nothing of it is resolved.
    const grows = ring([["A", "A"], ["B", "B"], ["D", "D"], ["Way", "B"]], [["A", "B"], ["B", "A"], ["Way", "D"], ["D", "A"]]);
    const split = { ...grows, edges: grows.edges.filter((x) => x.from !== tid("Shop|Shop.B.Way")) };
    const g = effectOf({ ...split, edges: [...split.edges, { from: tid("Shop|Shop.A.A"), to: tid("Shop|Shop.B.Way"), kind: "use", count: 1 }, { from: tid("Shop|Shop.B.Way"), to: tid("Shop|Shop.D.D"), kind: "use", count: 1 }] }, move("Shop.B.Way", "C"));
    expect(g.cycleCounts).toMatchObject({ dissolved: 0, smaller: 0, split: 0 });
  });

  it("does not call a cycle smaller that goes on with a stranger in it", () => {
    // A -> B -> C -> D -> A, and B -> Mid -> A. D goes and Mid moves to E: the ring is now A, B, E.
    const model = ring([["A", "A"], ["B", "B"], ["C", "C"], ["Mid", "C"], ["D", "D"], ["E", "E"]], [["A", "B"], ["B", "C"], ["C", "D"], ["D", "A"], ["B", "Mid"], ["Mid", "A"]]);
    const e = effectOf(model, { op: "remove", target: "Shop.D.D" }, move("Shop.C.Mid", "E"));
    expect(cycles(e).filter((c) => c.includes(" district "))).toEqual(["changed district A+B+C+D -> A+B+E"]);
  });

  it("does not call a cycle smaller that merges with another", () => {
    const model = ring(
      [["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"], ["E", "E"], ["F", "F"], ["G", "G"], ["Link", "C"], ["Back", "C"]],
      [["A", "B"], ["B", "C"], ["C", "D"], ["D", "E"], ["E", "A"], ["F", "G"], ["G", "F"], ["B", "Link"], ["Link", "F"], ["Back", "A"]],
    );
    const e = effectOf(model, { op: "remove", target: "Shop.E.E" }, move("Shop.C.Link", "B"), move("Shop.C.Back", "G"));
    // The ring of types loses E for good; the ring of districts takes in F and G and is not called smaller.
    expect(e.cycles.filter((c) => c.level === "district" && (c.change === "smaller" || c.change === "split" || c.change === "dissolved"))).toEqual([]);
  });

  it("counts all changes beyond the list", () => {
    const types: [string, string][] = [];
    const edges: [string, string][] = [];
    for (let i = 0; i < 60; i++) {
      types.push([`A${i}`, `N${i}`], [`B${i}`, `M${i}`], [`Hub${i}`, "Hub"]);
      edges.push([`A${i}`, `B${i}`], [`B${i}`, `A${i}`]);
    }
    const e = effectOf(ring(types, edges), ...Array.from({ length: 60 }, (_, i): ProposalStep => ({ op: "remove", target: `Shop.M${i}.B${i}` })).slice(0, 55));
    expect(e.cycleCounts.dissolved).toBeGreaterThan(50);
    expect(e.cycles.length).toBe(50);
  });
});

describe("before and after: projects", () => {
  // Core and Data depend on each other; one of the two relations from Data is by reflection.
  function projects(uncertainAlso: boolean): Model {
    const model = makeModel(
      [{ name: "Core" }, { name: "Data" }],
      [
        { project: "Core", ns: "Core", name: "Order" },
        { project: "Data", ns: "Data", name: "Store" },
        { project: "Data", ns: "Data", name: "Mapper" },
        { project: "Data", ns: "Data", name: "Loader" },
      ],
      [
        ["Core|Core.Order", "Data|Data.Store"],
        ["Data|Data.Mapper", "Core|Core.Order"],
        ...(uncertainAlso ? ([["Data|Data.Loader", "Core|Core.Order", "use", 1, true]] as EdgeSpec[]) : []),
      ],
    );
    return model;
  }

  it("says a cycle between projects dissolves when nothing at all closes it any more", () => {
    const e = effectOf(projects(false), { op: "move", target: "Data.Mapper", to: "Core", project: "Core" });
    expect(cycles(e)).toContain("dissolved project Core+Data");
  });

  it("claims nothing for a project cycle that uncertain references still close", () => {
    const e = effectOf(projects(true), { op: "move", target: "Data.Mapper", to: "Core", project: "Core" });
    expect(e.cycles.filter((c) => c.level === "project")).toEqual([]);
  });

  it("does not count a dependency as gone that only runs from another project then", () => {
    // Web uses Core heavily; Core.Report uses Web, against the layering. Report moves to another low project.
    const model = makeModel(
      [{ name: "Web" }, { name: "Core" }, { name: "Base" }],
      [
        { project: "Web", ns: "Web", name: "Page" },
        { project: "Core", ns: "Core", name: "First" },
        { project: "Core", ns: "Core", name: "Report" },
        { project: "Base", ns: "Base", name: "Money" },
      ],
      [
        ["Web|Web.Page", "Core|Core.First", "call", 100],
        ["Core|Core.Report", "Web|Web.Page", "use"],
        ["Web|Web.Page", "Base|Base.Money", "call", 5],
      ],
    );
    const p = preview(model, { op: "move", target: "Core.Report", to: "Base", project: "Base" });
    expect(p.effect!.flow.filter((f) => f.change === "removed")).toEqual([expect.objectContaining({ fromLabel: "Core", toLabel: "Web", movedTo: ["Base → Web"] })]);
    expect(proposalSummary(p)).not.toContain("against the layering goes");
    expect(proposalEffectLines(p.effect!, p.steps).join(" ")).toContain("not counted as gone");
  });

  it("names a dependency against the layering that goes or gets thinner", () => {
    // Web -> Core many times, Core -> Web twice: those two run against the layering.
    const types: TypeSpec[] = [{ project: "Web", ns: "Web", name: "Page" }, { project: "Core", ns: "Core", name: "First" }, { project: "Core", ns: "Core", name: "Second" }];
    const edges: EdgeSpec[] = [
      ["Web|Web.Page", "Core|Core.First", "call", 100],
      ["Core|Core.First", "Web|Web.Page", "use"],
      ["Core|Core.Second", "Web|Web.Page", "use"],
    ];
    const model = makeModel([{ name: "Web" }, { name: "Core" }], types, edges);
    const one = effectOf(model, { op: "remove", target: "Core.Second" });
    expect(one.flow).toEqual([expect.objectContaining({ change: "smaller", fromLabel: "Core", toLabel: "Web", before: 2, after: 1 })]);
    const both = effectOf(model, { op: "remove", target: "Core.Second" }, { op: "remove", target: "Core.First" });
    expect(both.flow).toEqual([expect.objectContaining({ change: "removed", before: 2, after: 0 })]);
    expect(cycles(both)).toContain("dissolved project Core+Web");
  });
});

describe("before and after: types and members", () => {
  const rings = () => ring([["A", "One"], ["B", "One"], ["C", "One"]], [["A", "B"], ["B", "C"], ["C", "A"], ["B", "A"]]);

  it("shrinks and dissolves type cycles by removals, and says what that assumes", () => {
    const smaller = preview(rings(), { op: "remove", target: "Shop.One.C" });
    expect(cycles(smaller.effect!)).toEqual(["smaller type One.A+One.B+One.C -> 2"]);
    expect(smaller.effect!.gaps).toEqual(["stillUsed"]);
    expect(proposalEffectLines(smaller.effect!, smaller.steps).join(" ")).toContain("no longer needs it (1 removal is still used)");
    const gone = preview(rings(), { op: "remove", target: "Shop.One.B" });
    // Without B, C -> A is all that is left.
    expect(cycles(gone.effect!)).toEqual(["dissolved type One.A+One.B+One.C"]);
    // What used the removed type is removed too: nothing is assumed then.
    const all = preview(rings(), { op: "remove", target: "Shop.One.B" }, { op: "remove", target: "Shop.One.A" }, { op: "remove", target: "Shop.One.C" });
    expect(all.effect!.gaps).toEqual([]);
  });

  it("keeps the type cycle of a type that only moves, also into a test project", () => {
    const model = ring([["A", "One"], ["B", "Two"]], [["A", "B"], ["B", "A"]], [{ name: "Shop" }, { name: "Shop.Tests", isTest: true }]);
    const e = effectOf(model, { op: "move", target: "Shop.Two.B", to: "Shop.Tests", project: "Shop.Tests" });
    expect(e.cycles.filter((c) => c.level === "type")).toEqual([]);
  });

  /** Service.Format calls Report.Render, which calls back into Service.Total: Service and Report are a cycle. */
  function members(places: number): Model {
    const model = makeModel(
      [{ name: "Shop" }],
      [{ project: "Shop", ns: "Shop.One", name: "Service" }, { project: "Shop", ns: "Shop.Two", name: "Report" }, { project: "Shop", ns: "Shop.Two", name: "Printer" }],
      [["Shop|Shop.One.Service", "Shop|Shop.Two.Report", "call", places], ["Shop|Shop.Two.Report", "Shop|Shop.One.Service", "call", 1]],
    );
    const member = (type: string, name: string): Member => ({ id: `${type}.${name}()`, type, name, kind: "method", access: "public", file: 0, start: 1, end: 9, loc: 9 });
    const s = tid("Shop|Shop.One.Service");
    const r = tid("Shop|Shop.Two.Report");
    const p = tid("Shop|Shop.Two.Printer");
    model.members = [member(s, "Format"), member(s, "Total"), member(r, "Render"), member(p, "Print")];
    model.memberEdges = [
      { from: `${s}.Format()`, to: `${r}.Render()`, kind: "call", count: 1 },
      { from: `${r}.Render()`, to: `${s}.Total()`, kind: "call", count: 1 },
    ];
    return model;
  }

  it("dissolves a type cycle when the moved member was all of one side", () => {
    const e = effectOf(members(1), { op: "move", target: "Shop.One.Service.Format", to: "Shop.Two.Printer" });
    expect(cycles(e)).toContain("dissolved type One.Service+Two.Report");
  });

  it("sees the same cycle when a relation goes with a member to another type", () => {
    const model = members(1);
    // Report and Service call each other only through Format (out) and Total (in); Format moves to Printer, and
    // Report keeps calling it there.
    model.memberEdges = [
      { from: model.members![0]!.id, to: model.members![2]!.id, kind: "call", count: 1 },
      { from: model.members![2]!.id, to: model.members![0]!.id, kind: "call", count: 1 },
    ];
    const e = effectOf(model, { op: "move", target: "Shop.One.Service.Format", to: "Shop.Two.Printer" });
    // The two districts no longer use each other at all, which is true; the ring of types is the same one.
    expect(e.cycles.filter((c) => c.level === "type").map((c) => c.change)).toEqual(["changed"]);
    expect(cycles(e)).toContain("changed type One.Service+Two.Report -> Two.Printer+Two.Report");
  });

  it("claims nothing for a ring that goes on through a generated type", () => {
    const model = members(1);
    model.types.find((t) => t.name === "Printer")!.generated = true;
    model.memberEdges = [
      { from: model.members![0]!.id, to: model.members![2]!.id, kind: "call", count: 1 },
      { from: model.members![2]!.id, to: model.members![0]!.id, kind: "call", count: 1 },
    ];
    const e = effectOf(model, { op: "move", target: "Shop.One.Service.Format", to: "Shop.Two.Printer" });
    expect(e.cycles.filter((c) => c.level === "type")).toEqual([]);
  });

  it("counts every kind of a relation that goes with a member, once", () => {
    // Web uses Core heavily; Core uses Web twice (a call and a use), all through one member.
    const model = makeModel(
      [{ name: "Web" }, { name: "Core" }],
      [{ project: "Web", ns: "Web", name: "Page" }, { project: "Core", ns: "Core", name: "First" }, { project: "Core", ns: "Core", name: "Second" }],
      [["Web|Web.Page", "Core|Core.First", "call", 100], ["Core|Core.First", "Web|Web.Page", "call", 2], ["Core|Core.First", "Web|Web.Page", "use", 1]],
    );
    for (const t of model.types) t.layer = { value: t.project === "p:Web" ? "Presentation" : "Domain", source: "explicit" };
    const member = (type: string, name: string): Member => ({ id: `${type}.${name}()`, type, name, kind: "method", access: "public", file: 0, start: 1, end: 3, loc: 3 });
    const page = tid("Web|Web.Page");
    const first = tid("Core|Core.First");
    model.members = [member(page, "Render"), member(first, "Go"), member(tid("Core|Core.Second"), "Stay")];
    model.memberEdges = [{ from: `${first}.Go()`, to: `${page}.Render()`, kind: "call", count: 2 }, { from: `${first}.Go()`, to: `${page}.Render()`, kind: "use", count: 1 }];
    const e = effectOf(model, { op: "move", target: "Core.First.Go", to: "Core.Second" });
    expect(e.flow).toEqual([]);
    expect(e.layers).toMatchObject({ gone: 0, came: 0 });
  });

  it("claims nothing when the relation has places the member does not explain", () => {
    // Three places from Service to Report, the member explains one: the relation stays.
    const e = effectOf(members(3), { op: "move", target: "Shop.One.Service.Format", to: "Shop.Two.Printer" });
    expect(e.cycleCounts).toMatchObject({ dissolved: 0, smaller: 0 });
  });

  it("says nothing about a member move without relations between members, or about a removed member", () => {
    const unknown = members(1);
    delete unknown.memberEdges;
    const moved = preview(unknown, { op: "move", target: "Shop.One.Service.Format", to: "Shop.Two.Printer" });
    expect(moved.effect!.gaps).toEqual(["memberRelations"]);
    expect(proposalEffectLines(moved.effect!, moved.steps)).toEqual(["What a moved member changes is not known: the model has no relations between members."]);
    const removed = preview(members(1), { op: "remove", target: "Shop.One.Service.Format" });
    expect(removed.effect!.cycles).toEqual([]);
    expect(proposalEffectLines(removed.effect!, removed.steps)).toEqual(["What dissolves with a removed member is not estimated: its relations stay in the comparison."]);
  });

  it("carries no comparison for a rename, a note or a split", () => {
    expect(preview(rings(), { op: "rename", target: "Shop.One.A", name: "Z" }).effect).toBeUndefined();
  });
});

describe("before and after: against the layers", () => {
  // One project, Presentation over Domain by the usual order, with the layers given by namespace rules or not.
  function layered(rules: boolean): Model {
    const model = makeModel(
      [{ name: "App" }],
      [
        { project: "App", ns: "App.Ui", name: "View" },
        { project: "App", ns: "App.Domain", name: "Order" },
        { project: "App", ns: "App.Domain", name: "Price" },
      ],
      [
        ["App|App.Ui.View", "App|App.Domain.Order", "use"],
        ["App|App.Domain.Price", "App|App.Ui.View", "use"],
      ],
    );
    for (const t of model.types) t.layer = { value: t.ns === "App.Ui" ? "Presentation" : "Domain", source: "rule" };
    if (rules) {
      // As the provider writes them: the position of the rule that gave each layer.
      for (const t of model.types) t.layerRule = t.ns === "App.Ui" ? 0 : 1;
      model.analyses = {
        layers: {
          version: 1,
          rules: [
            { pattern: "App.Ui", matchType: "StartsWith", layer: "Presentation" },
            { pattern: "App.Domain", matchType: "StartsWith", layer: "Domain" },
          ],
        },
      };
    }
    return model;
  }

  it("says a relation against the layers goes when a type moves into the higher layer", () => {
    const p = preview(layered(true), { op: "move", target: "App.Domain.Price", to: "App.Ui" });
    expect(p.effect!.layers).toMatchObject({ gone: 1, came: 0, unjudged: 0, pairs: [{ from: "Domain", to: "Presentation", gone: 1 }] });
    expect(proposalSummary(p)).toContain("1 relation against the layers goes");
    expect(proposalEffectLines(p.effect!, p.steps).join(" ")).toContain("Domain → Presentation: 1 goes (for example Price → View goes)");
  });

  it("says a relation comes when a type moves into the lower layer", () => {
    const e = effectOf(layered(true), { op: "move", target: "App.Ui.View", to: "App.Domain" });
    // Price and View end up in one namespace: nothing goes against there; View -> Order neither.
    expect(e.layers).toMatchObject({ came: 0 });
    const other = effectOf(layered(true), { op: "move", target: "App.Domain.Order", to: "App.Ui" });
    expect(other.layers).toMatchObject({ gone: 0, came: 0 });
  });

  it("does not call a breach gone when the layer after the move is not known", () => {
    // No rule matches App.Spare, and nothing names a layer for it.
    const p = preview(layered(true), { op: "move", target: "App.Domain.Price", to: "App.Spare" });
    expect(p.effect!.layers).toMatchObject({ gone: 0, unjudged: 1 });
    expect(proposalSummary(p)).toContain("1 relation against the layers cannot be judged afterwards");
    expect(proposalSummary(p)).not.toContain("goes");
  });

  it("does not call a breach gone because a type moves into a test project", () => {
    const model = layered(true);
    model.projects.push({ id: "p:App.Tests", name: "App.Tests", path: "App.Tests/App.Tests.csproj", folder: null, isTest: true, analyzed: true });
    const e = effectOf(model, { op: "move", target: "App.Domain.Price", to: "App.Tests", project: "App.Tests" });
    expect(e.layers).toMatchObject({ gone: 0, unjudged: 1, unknown: 0 });
  });

  it("says it does not know when a relation that follows the layers cannot be judged afterwards", () => {
    const p = preview(layered(true), { op: "move", target: "App.Domain.Order", to: "App.Spare" });
    expect(p.effect!.layers).toMatchObject({ gone: 0, came: 0, unjudged: 0, unknown: 1 });
    const lines = proposalEffectLines(p.effect!, p.steps).join(" ");
    expect(lines).toContain("cannot be judged against the layers afterwards");
    expect(lines).not.toContain("No type relation against the layers goes or comes.");
  });

  it("lets a tag travel with the type, and assumes the neighbours' layer only without rules, saying so", () => {
    const tagged = layered(true);
    tagged.types.find((t) => t.name === "Price")!.layer = { value: "Domain", source: "explicit" };
    expect(effectOf(tagged, { op: "move", target: "App.Domain.Price", to: "App.Spare" }).layers).toMatchObject({ gone: 0, came: 0, unjudged: 0 });
    const p = preview(layered(false), { op: "move", target: "App.Domain.Price", to: "App.Ui" });
    expect(p.effect!.layers).toMatchObject({ gone: 1, assumed: true });
    expect(p.assumptions.join(" ")).toContain("assumed to take the layer of its new neighbours");
  });

  it("judges with the layer direction given", () => {
    const model = makeModel(
      [{ name: "App" }],
      [{ project: "App", ns: "App.Domain", name: "Order" }, { project: "App", ns: "App.Infrastructure", name: "Store" }],
      [["App|App.Domain.Order", "App|App.Infrastructure.Store", "use"]],
    );
    const remove = proposal([{ op: "remove", target: "App.Infrastructure.Store" }]);
    expect(previewProposal(model, remove).effect!.layers).toMatchObject({ gone: 0, style: "auto" });
    expect(previewProposal(model, remove, { layerStyle: "clean" }).effect!.layers).toMatchObject({ gone: 1, style: "clean" });
  });
});

describe("before and after: member moves, counted from where every member ends", () => {
  /**
   * One project, every type in a namespace of its own. `calls` are member relations ("A.m>B.n", kind call unless
   * given); `fixed` are relations no member makes. The type relations are what the two add up to, as an export has them.
   */
  function world(calls: (string | [string, "use"])[], fixed: [string, string, "inherit" | "call"][] = [], extraTypes: string[] = []): Model {
    const parsed = calls.map((c) => {
      const [text, kind] = typeof c === "string" ? [c, "call" as const] : c;
      const [from, to] = text.split(">").map((x) => x.split(".") as [string, string]);
      return { from: from!, to: to!, kind };
    });
    const names = [...new Set([...parsed.flatMap((p) => [p.from[0], p.to[0]]), ...fixed.flatMap(([a, b]) => [a, b]), ...extraTypes])].sort();
    const ref = (n: string) => `Shop|Shop.${n}Space.${n}`;
    const count = new Map<string, number>();
    const bump = (a: string, b: string, kind: string) => a !== b && count.set(`${a} ${b} ${kind}`, (count.get(`${a} ${b} ${kind}`) ?? 0) + 1);
    for (const p of parsed) bump(p.from[0], p.to[0], p.kind);
    for (const [a, b, kind] of fixed) bump(a, b, kind);
    const model = makeModel(
      [{ name: "Shop" }],
      names.map((n): TypeSpec => ({ project: "Shop", ns: `Shop.${n}Space`, name: n })),
      [...count].map(([key, places]): EdgeSpec => {
        const [a, b, kind] = key.split(" ") as [string, string, "call"];
        return [ref(a), ref(b), kind, places];
      }),
    );
    const id = ([type, name]: [string, string]) => `${tid(ref(type))}.${name}()`;
    const members = new Map<string, Member>();
    for (const p of parsed) for (const m of [p.from, p.to]) members.set(id(m), { id: id(m), type: tid(ref(m[0])), name: m[1], kind: "method", access: "public", file: 0, start: 1, end: 3, loc: 3 });
    model.members = [...members.values()];
    model.memberEdges = parsed.map((p) => ({ from: id(p.from), to: id(p.to), kind: p.kind, count: 1 }));
    return model;
  }
  const take = (member: string, into: string): ProposalStep => {
    const [type, name] = member.split(".");
    return { op: "move", target: `Shop.${type}Space.${type}.${name}`, to: `Shop.${into}Space.${into}` };
  };
  const types = (e: ProposalEffect) => cycles({ ...e, cycles: e.cycles.filter((c) => c.level === "type") }).map((c) => c.replace(/(\w)Space\./g, ""));
  const layered = (model: Model, presentation: string) => {
    for (const t of model.types) t.layer = { value: t.name === presentation ? "Presentation" : "Domain", source: "explicit" };
    return model;
  };

  it("keeps what no member makes when a later member move takes the rest of a pair", () => {
    // A inherits B and B calls back. X.m goes into A, then B.y goes on to C: the inheritance stays.
    const model = world(["X.m>B.y", "B.k>A.own"], [["A", "B", "inherit"]], ["C"]);
    const e = effectOf(model, take("X.m", "A"), take("B.y", "C"));
    expect(e.cycleCounts.dissolved).toBe(0);
  });

  it("forgets the places an earlier partial move took", () => {
    // A.p and A.q call B.n. A.p goes to B, then B.n comes to A: only B (p) still calls A (n).
    const model = world(["A.p>B.n", "A.q>B.n"]);
    const e = effectOf(model, take("A.p", "B"), take("B.n", "A"));
    expect(e.cycleCounts.new).toBe(0);
  });

  it("sees one cycle that changes, not one gone and one new, over two member moves", () => {
    const model = world(["A.m>B.n", "B.n>A.m"], [], ["C"]);
    const e = effectOf(model, take("A.m", "B"), take("B.n", "C"));
    expect(types(e)).toEqual(["changed type A+B -> B+C"]);
    expect(e.cycleCounts).toMatchObject({ dissolved: 0, new: 0 });
  });

  it("follows a ring whose one side stays in part while the other merges", () => {
    const model = world(["T.m>A.x", "T.k>A.x", "A.y>T.m", "A.z>C.own"]);
    const e = effectOf(model, take("T.m", "C"));
    expect(e.cycleCounts).toMatchObject({ dissolved: 0, new: 0 });
    expect(types(e)).toEqual(["changed type A+T -> A+C"]);
  });

  it("does not judge a ring or a breach that goes into a generated type, also where that pair was related before", () => {
    const model = layered(world(["Price.show>View.draw", "View.draw>Price.show", "Probe.run>View.draw", "View.draw>Probe.run"]), "View");
    model.types.find((t) => t.name === "Probe")!.generated = true;
    const e = effectOf(model, take("Price.show", "Probe"));
    expect(e.cycleCounts.dissolved).toBe(0);
    expect(e.layers).toMatchObject({ gone: 0, unjudged: 1 });
  });

  it("counts each kind that arrives, also from calls inside one type", () => {
    // D.x goes to P: what D.k did inside D now runs from Domain up to Presentation, as a call and as a use.
    const model = layered(world(["D.k>D.x", ["D.k>D.x", "use"]], [], ["P"]), "P");
    expect(effectOf(model, take("D.x", "P")).layers).toMatchObject({ came: 2 });
    const other = layered(world(["D.m>P.x", "D.k>P.x"], [["E", "P", "inherit"]]), "P");
    expect(effectOf(other, take("D.m", "E")).layers).toMatchObject({ came: 1, gone: 0 });
  });
});
