/**
 * The lenses on shapes that real solutions have and the small examples did not: a layer that spans projects at
 * different depths, two names of one layer, a namespace that mixes derived layers, test classes that outgrow
 * production code, a program in top-level statements, markup that names converters as well as views, and a rename
 * whose places are mostly on nested types. Each test builds the shape by hand.
 */

import { describe, expect, it } from "vitest";
import {
  ArchitectureBit,
  architectureOf,
  buildCity,
  cityChanges,
  cityChangesSummary,
  compareModels,
  comparisonSummary,
  complexityGroups,
  complexityRanking,
  constructionLinesText,
  Flag,
  gatesOf,
  gatesSummaryText,
  hotCounts,
  hottestGroups,
  impactOf,
  impactStagesText,
  NodeKind,
  pathFromGates,
  pathSummaryText,
  previewProposal,
  proposalStepSentence,
  proposalSummary,
  rateComplexity,
  shareText,
  START_KINDS,
  topLevelText,
  typeChangesText,
  undirectedCanon,
  LAYER_CANON,
  type CityPackage,
  type Model,
  type Proposal,
  type RenamePreview,
} from "../src/index.js";
import { makeModel, nodeIndex, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";
import { spread, topLevel, withBigTests } from "./solution-shapes.js";

const at = (city: CityPackage, ref: string) => nodeIndex(city).get(ref.includes("|") ? tid(ref) : ref)!;

describe("lens Layers and Architecture on layers that span projects", () => {
  it("gives a test no layer, also where the model names one, and leaves it out of the order", () => {
    const { city } = buildCity(spread());
    const values = city.layerInfo!.layers.map((e) => e.value);
    expect(values).not.toContain("Application");
    expect(city.layerInfo!.tests).toBeGreaterThan(0);
    // Domain by the mean rank of its projects below Presentation.
    expect(values.indexOf("Presentation")).toBeLessThan(values.indexOf("Domain"));
  });

  it("counts a relation along a project reference as no breach, and one inside a project as one", () => {
    const { city } = buildCity(spread());
    const r = architectureOf(city)!;
    const layers = city.layerInfo!.layers;
    const pairs = r.layers.map((b) => `${layers[b.from]!.value} → ${layers[b.to]!.value}`);
    expect(pairs).toEqual(["Domain → Presentation"]);
    expect(r.layers[0]!.examples.map((e) => [e.from, e.to])).toEqual([[at(city, "Front|Front.Model.Entity"), at(city, "Front|Front.Page")]]);
    expect(r.layerTotals.relations).toBe(1);
    expect(r.layerSkipped.alongReference).toBe(1);
  });

  it("gives two names of one layer no direction, and calls derived layers in one namespace not sure", () => {
    const { city } = buildCity(spread());
    const r = architectureOf(city)!;
    expect(r.layerSkipped.sameLayer).toBe(1);
    expect(r.layerUnsure.relations).toBe(1);
    expect(r.layerUnsure.types).toBe(1);
    expect(r.layerUnsure.examples).toEqual([{ from: at(city, "Front|Front.Shared.Helper"), to: at(city, "Front|Front.Shared.Form"), weight: 3 }]);
    // Neither is a mark on the buildings.
    for (const ref of ["Front|Front.Shared.Helper", "Front|Front.Shared.Form", "Front|Front.Ui.Widget"]) expect(r.bits[at(city, ref)]! & (ArchitectureBit.AgainstFrom | ArchitectureBit.AgainstTo), ref).toBe(0);
  });

  it("gives Infrastructure no direction to Application or Domain, and none of the others", () => {
    const canon = (v: string) => LAYER_CANON.findIndex((c) => c.value === v);
    expect(undirectedCanon(canon("Infrastructure"), canon("Application"))).toBe(true);
    expect(undirectedCanon(canon("Domain"), canon("Infrastructure"))).toBe(true);
    expect(undirectedCanon(canon("Presentation"), canon("Infrastructure"))).toBe(false);
    expect(undirectedCanon(canon("Application"), canon("Domain"))).toBe(false);
    // Two types of one project that use each other: no breach and no inverted order between them.
    const m = makeModel([{ name: "App" }], [{ project: "App", ns: "App", name: "UseCase" }, { project: "App", ns: "App", name: "Store" }], [["App|App.UseCase", "App|App.Store", "use", 1], ["App|App.Store", "App|App.UseCase", "use", 1]]);
    m.types[0]!.layer = { value: "Application", source: "fact" };
    m.types[1]!.layer = { value: "Infrastructure", source: "fact" };
    const r = architectureOf(buildCity(m).city)!;
    expect(r.layerTotals.relations).toBe(0);
    expect(r.inversions).toEqual([]);
  });
});

describe("lens Complexity: test classes rated alike, production code ranked", () => {
  it("counts the tests per tier and leaves them out of the rankings on request", () => {
    const { city } = buildCity(withBigTests());
    const r = rateComplexity(city, "complexity", "fixed")!;
    const { all, tests } = hotCounts(r);
    expect(tests).toBe(2);
    expect(all).toBeGreaterThan(tests);
    expect(r.testCounts.reduce((a, b) => a + b, 0)).toBe(2);
    const label = (v: number) => city.strings[city.labelRef[v]!]!;
    expect(complexityRanking(city, r, 2).map((e) => label(e.node))).toEqual(["LedgerTests", "RatesTests"]);
    const production = complexityRanking(city, r, 3, { tests: false });
    expect(production.map((e) => label(e.node))).toEqual(["Ledger", "Invoice", "Rates"]);
    expect(production.every((e) => !(city.flags[e.node]! & Flag.Test))).toBe(true);
    // Districts: the test district would lead; without tests the production districts do.
    const g = complexityGroups(city, r);
    const districts = hottestGroups(city, g, NodeKind.District, 3, { tests: false });
    expect(districts.map((d) => label(d.node))).toEqual(["Billing", "Tax"]);
  });

  it("breaks a tie by name, so look and show name the same type", () => {
    const { city } = buildCity(withBigTests());
    const r = rateComplexity(city, "complexity", "fixed")!;
    const label = (v: number) => city.strings[city.labelRef[v]!]!;
    // Invoice and Rates both have 30.
    const ranking = complexityRanking(city, r, Infinity, { tests: false }).filter((e) => e.value === 30);
    expect(ranking.map((e) => label(e.node))).toEqual(["Invoice", "Rates"]);
    expect(label(complexityRanking(city, r, 1, { tests: false })[0]!.node)).toBe("Ledger");
  });
});

describe("lens Path and the gates: top-level statements and markup", () => {
  it("says the analysis counts an entry point without a type, and which type it most likely starts", () => {
    const { city } = buildCity(topLevel());
    expect(city.usageInfo!.unplaced).toEqual({ entryPoint: 1 });
    const g = gatesOf(city)!;
    expect(g.topLevel).toEqual({ files: 1, entered: [at(city, "App|App.CompositionRoot")] });
    expect(topLevelText(g.topLevel!)).toBe("the analysis of use counts 1 entry point without a type (top-level statements)");
    expect(gatesSummaryText(g)).toMatch(/; the analysis of use counts 1 entry point without a type \(top-level statements\)$/);
  });

  it("tells a view (code behind a markup file) from a type markup only names", () => {
    const { city } = buildCity(topLevel());
    const g = gatesOf(city)!;
    const kindOf = (ref: string) => g.starts.find((s) => s.node === at(city, ref))?.kind;
    expect(START_KINDS).toContain("markup");
    expect(kindOf("App|App.Views.MainWindow")).toBe("page");
    expect(kindOf("App|App.Views.BoolToVisibility")).toBe("markup");
    expect(g.total.gates).toBe(1);
    expect(g.total.roots).toBe(1);
    expect(gatesSummaryText(g)).toMatch(/^1 gate in 1 city \(1 view\); 1 other root \(1 type named in markup\)/);
  });

  it("finds the way from the type the top-level statements start", () => {
    const { city } = buildCity(topLevel());
    const r = pathFromGates(city, tid("App|App.Color"));
    expect(r.gates).toEqual([]);
    expect(r.entered.map((e) => e.node)).toEqual([at(city, "App|App.CompositionRoot")]);
    expect(r.entered[0]!.way.hops).toBe(2);
    expect(pathSummaryText(city, r)).toBe("no gate a type carries reaches it; 2 steps from CompositionRoot, which the top-level statements most likely start");
    // The type they start itself needs no gate.
    const self = pathFromGates(city, tid("App|App.CompositionRoot"));
    expect(self.enteredSelf).toBe(true);
    expect(self.entered).toEqual([]);
    expect(pathSummaryText(city, self)).toBe("no gate a type carries reaches it, and it needs none: the top-level statements most likely start it");
    expect(pathFromGates(city, tid("App|App.Color")).enteredSelf).toBe(false);
  });
});

describe("lens Impact: a share says what it counts against", () => {
  it("names the types outside tests the share is of", () => {
    expect(shareText(0.53, 2743)).toBe("53 % of the 2,743 types outside tests");
    expect(shareText(1, 1)).toBe("100 % of the 1 type outside tests");
    // Wide reach: a hub everything depends on.
    const types: TypeSpec[] = [{ project: "App", ns: "App", name: "Hub" }];
    const edges: EdgeSpec[] = [];
    for (let i = 0; i < 40; i++) {
      types.push({ project: "App", ns: "App", name: `U${i}` });
      edges.push([`App|App.U${i}`, "App|App.Hub", "use", 1]);
    }
    const { city } = buildCity(makeModel([{ name: "App" }], types, edges));
    const r = impactOf(city, [tid("App|App.Hub")]);
    if (r.wide) expect(impactStagesText(r)).toMatch(/, 100 % of the 40 types outside tests$/);
    expect(r.solution).toBe(40);
  });
});

describe("the comparison counts as the lens Changes does", () => {
  it("leads with the counts of the lens when given them", () => {
    const before = makeModel([{ name: "App" }], [{ project: "App", ns: "App", name: "A" }, { project: "App", ns: "App", name: "B", loc: 40 }, { project: "App", ns: "App", name: "C" }], [["App|App.A", "App|App.C", "use", 1]]);
    const after = makeModel([{ name: "App" }], [{ project: "App", ns: "App", name: "A" }, { project: "App", ns: "App", name: "B", loc: 90 }, { project: "App", ns: "App", name: "C" }, { project: "App", ns: "App", name: "D" }], [["App|App.A", "App|App.C", "use", 1], ["App|App.C", "App|App.A", "use", 1]]);
    const c = compareModels(before, after);
    const changes = cityChanges(c, before, after, { since: "2026-11-01T00:00:00.000Z" });
    const k = changes.counts;
    const plain = comparisonSummary(c);
    const counted = comparisonSummary(c, { city: k });
    // Without the counts the summary is as before.
    expect(comparisonSummary(c, {})).toEqual(plain);
    const relations = k.relations;
    const words = cityChangesSummary({ ...k, relations: 0 });
    const total = k.added + k.moved + k.renamed + k.changed + k.removed + k.ambiguous - k.weak * 0;
    expect(total).toBeGreaterThan(0);
    expect(counted[0]).toMatch(new RegExp(`^\\d+ changes?: ${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${relations > 0 ? `; besides, ${relations} types? with other relations only` : ""}\\.$`));
    expect(counted.slice(1)).toEqual(plain.slice(1));
  });

  it("says what changed in a type in words, not field names", () => {
    expect(typeChangesText({ membersAdded: ["A()", "B()"], membersRemoved: ["C()"], loc: { before: 40, after: 52 }, access: { before: "internal", after: "public" }, files: { added: ["x.cs"], removed: [] } } as never)).toBe(
      "2 members added, 1 removed; lines 40 → 52; access and files",
    );
    expect(typeChangesText({ membersRemoved: ["C()"] })).toBe("1 member removed");
    expect(typeChangesText({ members: { before: 3, after: 5 }, usage: { before: "used", after: "unused" } })).toBe("members 3 → 5; state of use");
    expect(typeChangesText({})).toBe("no change");
  });
});

describe("a proposal on a type with nested types", () => {
  const model = () =>
    makeModel(
      [{ name: "App" }],
      [
        { project: "App", ns: "App", name: "Service" },
        { project: "App", ns: "App", name: "Query", outer: "Service" },
        { project: "App", ns: "App", name: "Result", outer: "Service" },
        { project: "App", ns: "App", name: "Caller" },
        { project: "App", ns: "App", name: "Other" },
      ],
      [
        ["App|App.Caller", "App|App.Service", "call", 2],
        ["App|App.Caller", "App|App.Query", "use", 5],
        ["App|App.Other", "App|App.Query", "use", 4],
        ["App|App.Other", "App|App.Result", "use", 1],
      ],
    );
  const proposal = (steps: Proposal["steps"]): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Test", origin: "user", steps });

  it("keeps the places on the type apart from those on its nested types", () => {
    const preview = previewProposal(model(), proposal([{ op: "rename", target: "App.Service", name: "Services" }]));
    const p = preview.steps[0] as RenamePreview;
    expect([p.places, p.ownPlaces, p.nestedPlaces, p.nestedTypes, p.referrerTotal]).toEqual([12, 2, 10, 2, 2]);
    expect(proposalStepSentence(p)).toBe("Renaming Service to Services: 2 places refer to it and 10 to its 2 nested types, in 2 types; those that write the name change.");
    expect(preview.totals.renameNestedPlaces).toBe(10);
    expect(proposalSummary(preview)).toMatch(/2 places refer to a renamed type \(10 more to its nested types\)/);
  });

  it("says how many of the moved types are nested", () => {
    const preview = previewProposal(model(), proposal([{ op: "move", target: "App.Service", to: "App.Core" }]));
    expect(preview.totals.movedTypes).toBe(3);
    expect(preview.totals.movedNested).toBe(2);
    expect(proposalSummary(preview)).toMatch(/3 types \(2 nested\) moved/);
  });
});

describe("the changed lines of a type under construction", () => {
  it("names ranges and insertions, the insertion with its count", () => {
    expect(constructionLinesText([{ file: 0, change: "modified", lines: [[12, 14]], inserted: [[42, 9]] }])).toBe("lines 12–14, 9 lines inserted after line 42");
    expect(constructionLinesText([{ file: 0, change: "modified", lines: [[30, 30]] }])).toBe("line 30");
    expect(constructionLinesText([{ file: 0, change: "modified", inserted: [[7, 1]] }])).toBe("1 line inserted after line 7");
    expect(constructionLinesText([{ file: 0, change: "modified", lines: [[1, 2], [5, 5], [9, 9], [20, 22]] }])).toBe("lines 1–2, 5, 9, …");
    expect(constructionLinesText([{ file: 0, change: "added" }])).toBe("");
  });
});
