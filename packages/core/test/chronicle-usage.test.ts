import { describe, expect, it } from "vitest";
import {
  checkPrint,
  chronicleLines,
  chronicleOf,
  chronicleSummary,
  printOf,
  readUsage,
  usageChanges,
  useChange,
  useCodeOf,
  useCodesOf,
  type Member,
  type Model,
  type ModelPrint,
  type Usage,
  type UseSides,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { shuffled } from "./compare-mutations.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

// The city chronicle says which types and members are no longer used and which are used now, and
// where types that went left brownfields. Never a change of use where either side has no state of use.

const SHOP = ["Shop.Core", "Shop.Web"].map((name) => ({ name }));
const base: TypeSpec[] = [
  { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceMapper", loc: 80 },
  { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceService", loc: 200 },
  { project: "Shop.Core", ns: "Shop.Billing", name: "Invoice", loc: 60 },
  { project: "Shop.Core", ns: "Shop.Tax", name: "TaxRules", loc: 90 },
  { project: "Shop.Core", ns: "Shop.Tax", name: "TaxTable", loc: 50 },
  { project: "Shop.Web", ns: "Shop.Web", name: "InvoiceController", loc: 70 },
];
const baseEdges: EdgeSpec[] = [
  ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Billing.InvoiceMapper", "call", 3],
  ["Shop.Core|Shop.Billing.InvoiceMapper", "Shop.Core|Shop.Billing.Invoice", "use", 2],
  ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Tax.TaxRules", "call", 1],
  ["Shop.Web|Shop.Web.InvoiceController", "Shop.Core|Shop.Billing.InvoiceService", "call", 4],
];
const baseMembers: Record<string, string[]> = {
  "Shop.Core|Shop.Billing.InvoiceMapper": ["Map(Shop.Billing.Invoice)", "MapLines(int)", "Options"],
  "Shop.Core|Shop.Billing.InvoiceService": ["Issue(Shop.Billing.Invoice)", "Export(System.IO.Stream)", "Cancel(int)"],
  "Shop.Core|Shop.Billing.Invoice": ["Number", "Total", "Lines"],
  "Shop.Core|Shop.Tax.TaxRules": ["RateFor(string)", "Rules"],
  "Shop.Core|Shop.Tax.TaxTable": ["Load()", "Rows"],
  "Shop.Web|Shop.Web.InvoiceController": ["Get(int)", "Post(Shop.Billing.Invoice)"],
};

const unused: Usage = { state: "unused", confidence: "likely", reasons: ["noReferences"], depth: 0 };
const testsOnly: Usage = { state: "testsOnly", confidence: "likely", reasons: ["testsOnly"] };
const root: Usage = { state: "root", root: "entryPoint" };

/**
 * A shop with members and, unless `judged` is false, an analysis of use. `use` sets the state of types ("Project|Ns.Name")
 * and members ("Project|Ns.Name.Sig").
 */
function shop(opts: { types?: TypeSpec[]; edges?: EdgeSpec[]; members?: Record<string, string[]>; use?: Record<string, Usage>; judged?: boolean } = {}): Model {
  const model = makeModel(SHOP, opts.types ?? base, opts.edges ?? baseEdges);
  model.members = [];
  for (const [ref, sigs] of Object.entries(opts.members ?? baseMembers)) {
    const [project, key] = ref.split("|") as [string, string];
    for (const sig of sigs) {
      const m: Member = { id: `m:${project}|${key}.${sig}`, type: tid(ref), name: sig.replace(/\(.*$/, ""), kind: "method", access: "public", file: 0, start: 1, end: 1, loc: 1 };
      model.members.push(m);
    }
  }
  if (opts.judged !== false) {
    model.analyses = { usage: { version: 4, roots: { entryPoint: 1 } } };
    for (const [ref, usage] of Object.entries(opts.use ?? {})) {
      const t = model.types.find((x) => x.id === tid(ref));
      if (t) t.usage = usage;
      else {
        const [project, key] = ref.split("|") as [string, string];
        const m = model.members.find((x) => x.id === `m:${project}|${key}`);
        if (!m) throw new Error(`no type or member ${ref}`);
        m.usage = usage;
      }
    }
  }
  return model;
}

const viaJson = (p: ModelPrint): ModelPrint => checkPrint(JSON.parse(JSON.stringify(p)))!;
const since = "2026-12-01T17:40:00.000Z";
const chronicle = (a: Model, b: Model) => chronicleOf(viaJson(printOf(a)), viaJson(printOf(b)), { since });

describe("the state of use in the print", () => {
  it("reads every type and member as readUsage does (not judged, tests, generated, candidates, members living with their type)", () => {
    for (const seed of [1, 2, 3]) {
      const m = generateModel({ types: 900, seed, members: true });
      // Cases the generator may not have: a project not judged, a generated type, members that live with their type,
      // a state this reader does not know, members of a candidate type with states of their own.
      m.analyses!.usage!.notJudged = [m.projects[1]!.id];
      m.types[5]!.generated = true;
      m.types[7]!.usage = { state: "mystery" as "unused" };
      const members = m.members!;
      members[3]!.enumMember = true;
      members[3]!.usage = unused;
      members[11]!.implicit = true;
      members[19]!.primary = true;
      const candidate = m.types.find((t) => t.usage?.state === "unused")!;
      for (const x of members.filter((x) => x.type === candidate.id)) x.usage = root;
      const reading = readUsage(m);
      const codes = useCodesOf(m)!;
      const differ = [
        ...m.types.filter((t) => codes.type(t.id) !== useCodeOf(reading.types.get(t.id)!.verdict)).map((t) => t.id),
        ...members.filter((x) => codes.member(x.id) !== useCodeOf(reading.members.get(x.id)!.verdict)).map((x) => x.id),
      ];
      expect(differ, `seed ${seed}`).toEqual([]);
      // The cases are there: members used, unused (also those of the candidate type) and not judged.
      const states = new Set(members.map((x) => codes.member(x.id)));
      expect(states.has("x") && states.has("n") && states.has("u")).toBe(true);
    }
  });

  it("keeps one code per type and member hash, and nothing for a model without an analysis of use", () => {
    const p = printOf(shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused, "Shop.Core|Shop.Billing.InvoiceMapper.MapLines(int)": testsOnly } }));
    expect(p.use).toHaveLength(p.types.length);
    const row = (name: string) => p.use![p.types.findIndex((t) => t[1] === name)]!;
    // Used with all its members: "", the usual case.
    expect(row("Invoice")).toBe("");
    // A candidate type: its members share its state.
    expect(row("TaxTable")).toBe("xxx");
    expect(row("InvoiceMapper")).toMatch(/^uu?t?u?$/);
    expect(row("InvoiceMapper")).toHaveLength(4);
    expect(row("InvoiceMapper").split("t")).toHaveLength(2);
    expect(printOf(shop({ judged: false })).use).toBeUndefined();
    // Without members: one code per type.
    const bare = shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused } });
    delete bare.members;
    expect(printOf(bare).use![printOf(bare).types.findIndex((t) => t[1] === "TaxTable")]).toBe("x");
  });

  it("checks the codes of a print from outside; a print without them (older) stays good", () => {
    const good = JSON.parse(JSON.stringify(printOf(shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused } })))) as ModelPrint;
    expect(checkPrint(good)).not.toBeNull();
    const broken = (f: (p: ModelPrint) => void) => {
      const p = structuredClone(good);
      f(p);
      return checkPrint(p);
    };
    expect(broken((p) => delete p.use)).not.toBeNull();
    expect(broken((p) => p.use!.pop())).toBeNull();
    expect(broken((p) => (p.use![0] = "q"))).toBeNull();
    expect(broken((p) => (p.use![0] = "uu"))).toBeNull();
    expect(broken((p) => ((p as unknown as { use: unknown }).use = "x"))).toBeNull();
    expect(broken((p) => ((p.use as unknown[])[0] = 3))).toBeNull();
  });
});

describe("changes of use in the chronicle", () => {
  it("names a member no longer used, one used by tests only now and one used now, by its type", () => {
    const before = shop({ use: { "Shop.Core|Shop.Billing.InvoiceService.Cancel(int)": unused } });
    const after = shop({ use: { "Shop.Core|Shop.Billing.InvoiceMapper.MapLines(int)": unused, "Shop.Core|Shop.Billing.InvoiceMapper.Options": testsOnly } });
    const r = chronicle(before, after);
    expect(r.usage).toEqual({
      types: { unused: 0, testsOnly: 0, used: 0 },
      members: { unused: 1, testsOnly: 1, used: 1 },
      list: [
        { id: tid("Shop.Core|Shop.Billing.InvoiceMapper"), qualifiedName: "Shop.Billing.InvoiceMapper", members: [2, 0] },
        { id: tid("Shop.Core|Shop.Billing.InvoiceService"), qualifiedName: "Shop.Billing.InvoiceService", members: [0, 1] },
      ],
      count: 2,
    });
    expect(chronicleSummary(r)).toBe("no type changed in itself; 2 members no longer used, 1 member now used");
    const lines = chronicleLines(r);
    expect(lines).toContain("State of use: no longer used (2 members, 1 only in tests), now used (1 member).");
    expect(lines).toContain("Use changed:");
    expect(lines).toContain("- Shop.Billing.InvoiceMapper = t:Shop.Core|Shop.Billing.InvoiceMapper (2 members no longer used)");
    expect(lines).toContain("- Shop.Billing.InvoiceService = t:Shop.Core|Shop.Billing.InvoiceService (1 member now used)");
  });

  it("says a type that crossed the line once, without its members", () => {
    const r = chronicle(shop({ use: { "Shop.Core|Shop.Tax.TaxRules": testsOnly } }), shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused } }));
    expect(r.usage!.types).toEqual({ unused: 1, testsOnly: 0, used: 1 });
    expect(r.usage!.members).toEqual({ unused: 0, testsOnly: 0, used: 0 });
    expect(r.usage!.list.map((x) => [x.qualifiedName, x.type])).toEqual([
      ["Shop.Tax.TaxRules", "used"],
      ["Shop.Tax.TaxTable", "unused"],
    ]);
    expect(chronicleSummary(r)).toBe("no type changed in itself; 1 type no longer used, 1 type now used");
    expect(chronicleLines(r)).toContain("- Shop.Tax.TaxTable = t:Shop.Core|Shop.Tax.TaxTable (no longer used)");
    expect(chronicleLines(r)).toContain("State of use: no longer used (1 type), now used (1 type).");
    // Without type lines (`types: 0`), the counts alone.
    expect(chronicleLines(r, { types: 0 }).filter((l) => l.startsWith("- ") || l === "Use changed:")).toEqual([]);
  });

  it("counts no change between used and a root, between two kinds of candidate, or of the confidence", () => {
    expect(useChange("u", "r")).toBeNull();
    expect(useChange("r", "u")).toBeNull();
    expect(useChange("x", "t")).toBeNull();
    expect(useChange("t", "x")).toBeNull();
    expect(useChange("n", "x")).toBeNull();
    expect(useChange("u", "n")).toBeNull();
    const possible: Usage = { ...unused, confidence: "possible", doubts: ["nameInText"] };
    const r = chronicle(
      shop({ use: { "Shop.Web|Shop.Web.InvoiceController": root, "Shop.Core|Shop.Tax.TaxTable": unused, "Shop.Core|Shop.Billing.Invoice.Total": unused } }),
      shop({ use: { "Shop.Core|Shop.Tax.TaxTable": testsOnly, "Shop.Core|Shop.Billing.Invoice.Total": possible } }),
    );
    expect(r.usage).toEqual({ types: { unused: 0, testsOnly: 0, used: 0 }, members: { unused: 0, testsOnly: 0, used: 0 }, list: [], count: 0 });
    expect(chronicleSummary(r)).toBe("nothing changed");
  });

  it("never claims a change of use when either side has no analysis of use, or is a print of an older version", () => {
    const judged = shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused, "Shop.Core|Shop.Billing.InvoiceMapper.Options": unused } });
    const none = shop({ judged: false });
    for (const [a, b] of [
      [none, judged],
      [judged, none],
    ] as const) {
      const r = chronicle(a, b);
      expect(r.usage).toBeUndefined();
      expect(chronicleSummary(r)).toBe("nothing changed");
      expect(chronicleLines(r).join("\n")).not.toMatch(/used/);
    }
    // The print of the last visit was made before the state of use was kept: it has none.
    const older = viaJson(printOf(shop()));
    delete older.use;
    const r = chronicleOf(older, viaJson(printOf(judged)), { since });
    expect(r.usage).toBeUndefined();
    expect(chronicleSummary(r)).toBe("nothing changed");
  });

  it("says nothing of types and members not judged on either side", () => {
    // Shop.Core is not judged at the last visit (code outside could use it), and judged now.
    const before = shop({ use: { "Shop.Web|Shop.Web.InvoiceController.Get(int)": unused } });
    before.analyses!.usage!.notJudged = ["p:Shop.Core"];
    const after = shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused, "Shop.Core|Shop.Billing.InvoiceMapper.Options": unused } });
    const r = chronicle(before, after);
    expect(r.usage!.types).toEqual({ unused: 0, testsOnly: 0, used: 0 });
    // Shop.Web was judged both times: its member counts.
    expect(r.usage!.members).toEqual({ unused: 0, testsOnly: 0, used: 1 });
    expect(r.usage!.list.map((x) => x.qualifiedName)).toEqual(["Shop.Web.InvoiceController"]);
    // A test project and generated code are never judged.
    const gen = shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused } });
    gen.types.find((t) => t.name === "TaxTable")!.generated = true;
    expect(chronicle(shop(), gen).usage!.types.unused).toBe(0);
    const tests = shop({ use: { "Shop.Web|Shop.Web.InvoiceController": unused } });
    tests.projects.find((p) => p.name === "Shop.Web")!.outputKind = "test";
    expect(chronicle(shop(), tests).usage!.types.unused).toBe(0);
  });

  it("follows a renamed type, compares no members when a side has none, and claims nothing on weak evidence", () => {
    const renamed = base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceWriter" } : t));
    const members = { ...baseMembers, "Shop.Core|Shop.Billing.InvoiceWriter": baseMembers["Shop.Core|Shop.Billing.InvoiceMapper"]! };
    delete members["Shop.Core|Shop.Billing.InvoiceMapper"];
    const edges = baseEdges.map(([a, b, k, n]) => [a.replace("InvoiceMapper", "InvoiceWriter"), b.replace("InvoiceMapper", "InvoiceWriter"), k, n] as EdgeSpec);
    const after = shop({ types: renamed, edges, members, use: { "Shop.Core|Shop.Billing.InvoiceWriter.Options": unused } });
    after.types.find((t) => t.name === "InvoiceWriter")!.files = [{ path: "Shop.Core/InvoiceMapper.cs", start: 1, end: 81 }];
    const r = chronicle(shop(), after);
    expect(r.counts.renamed).toBe(1);
    expect(r.usage!.list).toEqual([{ id: tid("Shop.Core|Shop.Billing.InvoiceWriter"), qualifiedName: "Shop.Billing.InvoiceWriter", members: [1, 0] }]);

    const noMembers = shop({ use: { "Shop.Core|Shop.Tax.TaxTable": unused } });
    delete noMembers.members;
    const one = chronicle(shop({ use: { "Shop.Core|Shop.Billing.Invoice.Total": unused } }), noMembers);
    expect(one.usage!.members).toBeUndefined();
    expect(one.usage!.types.unused).toBe(1);

    // A type matched on weak evidence only (an estimate): whatever its state, nothing is said of it.
    const sides = (weak: boolean): UseSides => ({
      before: ["", "u"],
      after: ["x", "x"],
      sigsBefore: () => "",
      sigsAfter: () => "",
      members: true,
      hashChars: 4,
      afterTypes: [
        { id: "t:A|A.One", qualifiedName: "A.One" },
        { id: "t:A|A.Two", qualifiedName: "A.Two" },
      ],
      beforeRow: (id) => (id === "t:A|A.Uno" ? 0 : id === "t:A|A.Two" ? 1 : undefined),
      beforeOf: (id) => (id === "t:A|A.One" ? "t:A|A.Uno" : id),
      weak: (id) => weak && id === "t:A|A.One",
    });
    expect(usageChanges(sides(false))!.types.unused).toBe(2);
    expect(usageChanges(sides(true))!.list).toEqual([{ id: "t:A|A.Two", qualifiedName: "A.Two", type: "unused" }]);
  });

  it("says nothing changed for the same model in another row order, the state of use included", () => {
    const m = generateModel({ types: 600, seed: 5, members: true });
    const r = chronicleOf(printOf(m), printOf(shuffled(m, 3)), { since });
    expect(r.usage!.count).toBe(0);
    expect(chronicleSummary(r)).toBe("nothing changed");
  });
});

describe("brownfields in the chronicle", () => {
  it("counts the lots of types removed from a district that stays, and of types moved away, by district", () => {
    const after = base
      .filter((t) => t.name !== "Invoice")
      .map((t) => (t.name === "TaxTable" ? { ...t, ns: "Shop.Billing" } : t))
      .concat([{ project: "Shop.Core", ns: "Shop.Billing", name: "CreditNote", loc: 30 }]);
    const members = { ...baseMembers, "Shop.Core|Shop.Billing.TaxTable": baseMembers["Shop.Core|Shop.Tax.TaxTable"]!, "Shop.Core|Shop.Billing.CreditNote": ["Number"] };
    delete members["Shop.Core|Shop.Billing.Invoice"];
    delete members["Shop.Core|Shop.Tax.TaxTable"];
    const next = shop({ types: after, edges: baseEdges.filter(([a, b]) => !a.endsWith(".Invoice") && !b.endsWith(".Invoice")), members });
    // The moved type keeps its file, as a move in the IDE does when only the namespace changes.
    next.types.find((t) => t.name === "TaxTable")!.files = [{ path: "Shop.Core/TaxTable.cs", start: 1, end: 51 }];
    const r = chronicle(shop(), next);
    expect(r.counts).toMatchObject({ removed: 1, moved: 1, added: 1 });
    expect(r.brownfields).toEqual({
      left: 2,
      moved: 1,
      districts: [
        { id: "~n:p:Shop.Core|Shop.Billing", name: "Shop.Billing in Shop.Core", types: 1 },
        { id: "~n:p:Shop.Core|Shop.Tax", name: "Shop.Tax in Shop.Core", types: 1 },
      ],
      count: 2,
    });
    expect(chronicleLines(r)).toContain("Brownfields (2 lots left free, 1 of them by a type moved away): Shop.Billing in Shop.Core (1), Shop.Tax in Shop.Core (1).");
    // The sentence says what went; the brownfields are a detail.
    expect(chronicleSummary(r)).not.toMatch(/brownfield/i);
  });

  it("makes no brownfield where a whole district or city went: it gives way", () => {
    const r = chronicle(
      shop(),
      shop({ types: base.filter((t) => t.ns !== "Shop.Tax"), edges: baseEdges.filter(([, b]) => !b.includes("Shop.Tax")) }),
    );
    expect(r.counts.removed).toBe(2);
    expect(r.districts.count.removed).toBe(1);
    expect(r.brownfields).toBeUndefined();
    expect(chronicleLines(r).join("\n")).not.toMatch(/Brownfields/);
  });

  it("makes no brownfield for what keeps its lot: a renamed type or namespace, a new ID, the same model laid out again", () => {
    // A renamed namespace: the district follows with its types.
    const ns = base.map((t) => (t.ns === "Shop.Billing" ? { ...t, ns: "Shop.Invoicing" } : t));
    const nsEdges = baseEdges.map(([a, b, k, n]) => [a.replace("Shop.Billing.", "Shop.Invoicing."), b.replace("Shop.Billing.", "Shop.Invoicing."), k, n] as EdgeSpec);
    const nsMembers = Object.fromEntries(Object.entries(baseMembers).map(([k, v]) => [k.replace("Shop.Billing.", "Shop.Invoicing."), v]));
    const regrouped = chronicle(shop(), shop({ types: ns, edges: nsEdges, members: nsMembers }));
    expect(regrouped.counts.regrouped).toBe(3);
    expect(regrouped.brownfields).toBeUndefined();
    // A renamed type.
    const renamed = base.map((t) => (t.name === "TaxTable" ? { ...t, name: "RateTable" } : t));
    const rnMembers = { ...baseMembers, "Shop.Core|Shop.Tax.RateTable": baseMembers["Shop.Core|Shop.Tax.TaxTable"]! };
    delete rnMembers["Shop.Core|Shop.Tax.TaxTable"];
    const after = shop({ types: renamed, members: rnMembers });
    after.types.find((t) => t.name === "RateTable")!.files = [{ path: "Shop.Core/TaxTable.cs", start: 1, end: 51 }];
    const r = chronicle(shop(), after);
    expect(r.counts.renamed).toBe(1);
    expect(r.brownfields).toBeUndefined();
    // The same analysis again: a layout made anew (a resurvey, a lot moved in the build mode) changes no model, so the
    // chronicle, which compares models, finds no brownfield in it, also with the rows in another order.
    const m = generateModel({ types: 600, seed: 9 });
    expect(chronicleOf(printOf(m), printOf(shuffled(m, 4)), { since }).brownfields).toBeUndefined();
  });

  it("names the districts with the most brownfields first, at most five, and counts all", () => {
    const m = generateModel({ types: 800, seed: 12, members: false });
    const after = structuredClone(m);
    // Every fourth type goes.
    const gone = new Set(after.types.filter((_, i) => i % 4 === 0).map((t) => t.id));
    after.types = after.types.filter((t) => !gone.has(t.id));
    after.edges = after.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    const r = chronicleOf(printOf(m), printOf(after), { since });
    const b = r.brownfields!;
    expect(b.left).toBeGreaterThan(0);
    expect(b.left).toBeLessThanOrEqual(r.counts.removed);
    expect(b.districts.length).toBe(Math.min(5, b.count));
    const sizes = b.districts.map((d) => d.types!);
    expect(sizes).toEqual([...sizes].sort((x, y) => y - x));
    // Every lot left free lies in a district of the new model.
    const districts = new Set(after.types.map((t) => `~n:${t.project}|${t.ns}`));
    for (const d of b.districts) expect(districts.has(d.id)).toBe(true);
  });
});
