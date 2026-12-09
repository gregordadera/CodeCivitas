import { describe, expect, it } from "vitest";
import {
  compareModels,
  comparisonIndex,
  comparisonSummary,
  deriveModel,
  memberSignature,
  normalizeModel,
  simpleTypeName,
  projectRanks,
  type Member,
  type Model,
  type ModelComparison,
  type PackageUse,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { MUTATIONS, mutate, shuffled, type Truth } from "./compare-mutations.js";
import { readJson } from "./helpers.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

/** Adds members with the recommended IDs: per type reference ("Project|Ns.Name") a list of signatures. */
function withMembers(model: Model, spec: Record<string, string[]>): Model {
  const out = structuredClone(model);
  out.members = [];
  for (const [ref, sigs] of Object.entries(spec)) {
    const id = tid(ref);
    const [project, key] = ref.split("|") as [string, string];
    for (const sig of sigs) {
      const m: Member = { id: `m:${project}|${key}.${sig}`, type: id, name: sig.replace(/\(.*$/, ""), kind: sig.includes("(") ? "method" : "property", access: "public", file: 0, start: 1, end: 1, loc: 1 };
      out.members.push(m);
    }
  }
  return out;
}

const SHOP = ["Shop.Core", "Shop.Web"].map((name) => ({ name }));
const base: TypeSpec[] = [
  { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceMapper", loc: 80 },
  { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceService", loc: 200 },
  { project: "Shop.Core", ns: "Shop.Billing", name: "Invoice", loc: 60 },
  { project: "Shop.Core", ns: "Shop.Tax", name: "TaxRules", loc: 90 },
  { project: "Shop.Core", ns: "Shop.Legacy", name: "TaxCalculator", loc: 120 },
  { project: "Shop.Web", ns: "Shop.Web", name: "InvoiceController", loc: 70 },
];
const baseEdges: EdgeSpec[] = [
  ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Billing.InvoiceMapper", "call", 3],
  ["Shop.Core|Shop.Billing.InvoiceMapper", "Shop.Core|Shop.Billing.Invoice", "use", 2],
  ["Shop.Core|Shop.Legacy.TaxCalculator", "Shop.Core|Shop.Billing.Invoice", "use", 1],
  ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Legacy.TaxCalculator", "call", 1],
  ["Shop.Web|Shop.Web.InvoiceController", "Shop.Core|Shop.Billing.InvoiceService", "call", 4],
];
const baseMembers: Record<string, string[]> = {
  "Shop.Core|Shop.Billing.InvoiceMapper": ["Map(Shop.Billing.Invoice)", "MapLines(int)", "Options", ".ctor()"],
  "Shop.Core|Shop.Billing.InvoiceService": ["Issue(Shop.Billing.Invoice)", "Export(System.IO.Stream)", "Cancel(int)"],
  "Shop.Core|Shop.Billing.Invoice": ["Number", "Total", "Lines"],
  "Shop.Core|Shop.Tax.TaxRules": ["RateFor(string)", "Rules"],
  "Shop.Core|Shop.Legacy.TaxCalculator": ["Compute(Shop.Billing.Invoice)", "Round(decimal)", "Rates", "Clear()"],
  "Shop.Web|Shop.Web.InvoiceController": ["Get(int)", "Post(Shop.Billing.Invoice)"],
};

/** The shop, then a changed copy: `types` and `edges` replace the base lists when given. */
function shop(opts: { types?: TypeSpec[]; edges?: EdgeSpec[]; members?: Record<string, string[]> | null } = {}): Model {
  const m = makeModel(SHOP, opts.types ?? base, opts.edges ?? baseEdges);
  return opts.members === null ? m : withMembers(m, opts.members ?? baseMembers);
}

/** Renames a type reference in edge specs and member specs. */
function renameRefs<T extends EdgeSpec[] | Record<string, string[]>>(spec: T, from: string, to: string): T {
  if (Array.isArray(spec)) return spec.map(([a, b, ...rest]) => [a === from ? to : a, b === from ? to : b, ...rest]) as T;
  return Object.fromEntries(Object.entries(spec).map(([k, v]) => [k === from ? to : k, v])) as T;
}

const pairOf = (c: ModelComparison, before: string) => c.types.matched.find((p) => p.before === before);

describe("names", () => {
  it("plain names drop namespace, outer types and type parameters", () => {
    expect(simpleTypeName("Repository<T>")).toBe("Repository");
    expect(simpleTypeName("Outer.Inner<A, Dictionary<K, V>>")).toBe("Inner");
    expect(simpleTypeName("Cache`1")).toBe("Cache");
  });
  it("member signatures survive a rename of the type", () => {
    expect(memberSignature("m:P|Shop.A.Foo.Bar(int)", "t:P|Shop.A.Foo", "Bar")).toBe("Bar(int)");
    expect(memberSignature("m:P|Shop.A.Foo2.Bar(int)", "t:P|Shop.A.Foo", "Bar")).toBe("Bar");
    expect(memberSignature("opaque-17", "opaque-3", "Bar")).toBe("Bar");
  });
});

describe("compareModels: matching types", () => {
  it("finds nothing in a model compared with itself", () => {
    const m = shop();
    const c = compareModels(m, m);
    expect(c.counts.types).toMatchObject({ before: 6, after: 6, matched: 6, unchanged: 6, changed: 0, removed: 0, added: 0, ambiguous: 0 });
    expect(c.types.matched).toEqual([]);
    expect(c.relations.types).toEqual({ added: [], removed: [] });
    expect(c.cycles).toEqual({ projects: [], districts: [] });
    expect(comparisonSummary(c)).toEqual(["No type changed (6 types)."]);
  });

  it("recognises a rename in place, keeps its relations and calls it certain enough", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const after = shop({
      types: base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)),
      edges: renameRefs(baseEdges, from, to),
      members: renameRefs(baseMembers, from, to),
    });
    const c = compareModels(shop(), after);
    const p = pairOf(c, tid(from))!;
    expect(p.after).toBe(tid(to));
    expect(p.renamed).toBe(true);
    expect(p.moved).toBeUndefined();
    expect(p.match.by).toBe("evidence");
    expect(p.match.confidence).toBe("high");
    expect(p.match.evidence).toEqual(expect.arrayContaining(["members", "relations", "namespace", "project"]));
    expect(p.changes.name).toEqual({ before: "InvoiceMapper", after: "InvoiceTranslator" });
    expect(p.changes.files).toEqual({ added: ["Shop.Core/InvoiceTranslator.cs"], removed: ["Shop.Core/InvoiceMapper.cs"] });
    // The relations come along: nothing new, nothing gone.
    expect(c.relations.types).toEqual({ added: [], removed: [] });
    expect(c.counts.types).toMatchObject({ renamed: 1, removed: 0, added: 0 });
    const index = comparisonIndex(c);
    expect(index.afterOf(tid(from))).toBe(tid(to));
    expect(index.beforeOf(tid(to))).toBe(tid(from));
    expect(index.afterOf(tid("Shop.Core|Shop.Billing.Invoice"))).toBe(tid("Shop.Core|Shop.Billing.Invoice"));
  });

  it("recognises a rename when member IDs still carry the old type key", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const before = shop();
    const after = shop({
      types: base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)),
      edges: renameRefs(baseEdges, from, to),
    });
    for (const member of after.members!) if (member.type === tid(from)) member.type = tid(to);
    after.types.find((t) => t.id === tid(to))!.files = before.types.find((t) => t.id === tid(from))!.files;

    const comparison = compareModels(before, after);
    const pair = pairOf(comparison, tid(from));
    expect(pair).toMatchObject({ after: tid(to), renamed: true, match: { evidence: expect.arrayContaining(["members"]) } });
    expect(pair?.changes.membersAdded).toBeUndefined();
    expect(pair?.changes.membersRemoved).toBeUndefined();
    expect(comparisonIndex(comparison).afterOf(tid(from))).toBe(tid(to));
  });

  it("recognises a rename without members by its relations, with low confidence", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const after = shop({ types: base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)), edges: renameRefs(baseEdges, from, to), members: null });
    const c = compareModels(shop({ members: null }), after);
    const p = pairOf(c, tid(from))!;
    expect(p.after).toBe(tid(to));
    expect(p.match.evidence).toContain("relations");
    expect(p.match.confidence).toBe("low");
  });

  it("a rename and a new type with the old name: the old ID goes to the stranger, the old type to its new name", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const types = [...base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)), { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceMapper", loc: 30 }];
    const members = { ...renameRefs(baseMembers, from, to), [from]: ["ToPdf(Shop.Billing.Invoice)", "PageSize", "Margins", "Fonts"] };
    const c = compareModels(shop(), shop({ types, edges: renameRefs(baseEdges, from, to), members }));
    const p = pairOf(c, tid(from))!;
    expect(p.after).toBe(tid(to));
    expect(p.match.by).toBe("evidence");
    expect(c.types.added).toEqual([expect.objectContaining({ id: tid(from), reusesId: true })]);
    const index = comparisonIndex(c);
    expect(index.afterOf(tid(from))).toBe(tid(to));
    expect(index.beforeOf(tid(from))).toBeUndefined();
    expect(comparisonSummary(c).join(" ")).toContain("1 new type took the name of a renamed one: InvoiceMapper.");
  });

  it("without members the same ID wins (known limit; a hint settles it)", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const types = [...base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)), { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceMapper", loc: 30 }];
    const before = shop({ members: null });
    const after = shop({ types, edges: renameRefs(baseEdges, from, to), members: null });
    expect(comparisonIndex(compareModels(before, after)).afterOf(tid(from))).toBe(tid(from));
    const hinted = compareModels(before, after, { hints: [{ before: tid(from), after: tid(to) }, { before: "t:nope", after: tid(to) }] });
    expect(comparisonIndex(hinted).afterOf(tid(from))).toBe(tid(to));
    expect(pairOf(hinted, tid(from))!.match).toEqual({ by: "hint", confidence: "certain", evidence: [] });
    expect(hinted.hints).toEqual({ used: 1, ignored: 1 });
  });

  it("recognises a move to another namespace and reports the new relations between districts", () => {
    const from = "Shop.Core|Shop.Legacy.TaxCalculator";
    const to = "Shop.Core|Shop.Tax.TaxCalculator";
    const types = base.map((t) => (t.name === "TaxCalculator" ? { ...t, ns: "Shop.Tax" } : t));
    const c = compareModels(shop(), shop({ types, edges: renameRefs(baseEdges, from, to), members: renameRefs(baseMembers, from, to) }));
    const p = pairOf(c, tid(from))!;
    expect(p).toMatchObject({ after: tid(to), renamed: false, moved: "namespace", changes: { namespace: { before: "Shop.Legacy", after: "Shop.Tax" } } });
    expect(p.match.confidence).toBe("high");
    expect(c.relations.types).toEqual({ added: [], removed: [] });
    const d = (ns: string) => `~n:p:Shop.Core|${ns}`;
    expect(c.relations.districts.added).toEqual([
      { from: d("Shop.Billing"), to: d("Shop.Tax"), edges: 1, locations: 1 },
      { from: d("Shop.Tax"), to: d("Shop.Billing"), edges: 1, locations: 1 },
    ]);
    expect(c.relations.districts.removed.map((r) => `${r.from} → ${r.to}`)).toEqual([`${d("Shop.Billing")} → ${d("Shop.Legacy")}`, `${d("Shop.Legacy")} → ${d("Shop.Billing")}`]);
    // Billing and Tax now depend on each other: a new cycle between districts.
    expect(c.cycles.districts).toEqual([
      { members: [d("Shop.Billing"), d("Shop.Legacy")], state: "gone", added: [] },
      { members: [d("Shop.Billing"), d("Shop.Tax")], state: "new", added: [{ from: d("Shop.Billing"), to: d("Shop.Tax") }, { from: d("Shop.Tax"), to: d("Shop.Billing") }] },
    ]);
    const text = comparisonSummary(c);
    expect(text[0]).toBe("1 type changed (1 moved: 1 to Shop.Tax).");
    expect(text).toContain("1 new cycle between districts: Shop.Billing and Shop.Tax.");
    expect(text).toContain("1 cycle between districts resolved: Shop.Billing and Shop.Legacy.");
  });

  it("recognises a rename and a move at once, with the file renamed too", () => {
    const from = "Shop.Core|Shop.Legacy.TaxCalculator";
    const to = "Shop.Core|Shop.Tax.TaxEngine";
    const types = base.map((t) => (t.name === "TaxCalculator" ? { ...t, ns: "Shop.Tax", name: "TaxEngine" } : t));
    const c = compareModels(shop(), shop({ types, edges: renameRefs(baseEdges, from, to), members: renameRefs(baseMembers, from, to) }));
    expect(pairOf(c, tid(from))).toMatchObject({ after: tid(to), renamed: true, moved: "namespace" });
  });

  it("recognises a move to another project by the same full name", () => {
    const from = "Shop.Core|Shop.Billing.Invoice";
    const to = "Shop.Web|Shop.Billing.Invoice";
    const types = base.map((t) => (t.name === "Invoice" ? { ...t, project: "Shop.Web" } : t));
    const c = compareModels(shop(), shop({ types, edges: renameRefs(baseEdges, from, to), members: renameRefs(baseMembers, from, to) }));
    const p = pairOf(c, tid(from))!;
    expect(p).toMatchObject({ after: tid(to), moved: "project", changes: { project: { before: "p:Shop.Core", after: "p:Shop.Web" } } });
    expect(p.match.evidence).toContain("fullName");
    // Core now uses Web: against the layer direction, and a new cycle between the two projects.
    expect(c.layering).toEqual([expect.objectContaining({ from: "p:Shop.Core", to: "p:Shop.Web", judgedBy: "before" })]);
    expect(c.cycles.projects).toEqual([{ members: ["p:Shop.Core", "p:Shop.Web"], state: "new", added: [{ from: "p:Shop.Core", to: "p:Shop.Web" }] }]);
    const text = comparisonSummary(c);
    expect(text).toContain("1 new cycle between projects: Shop.Core and Shop.Web.");
    expect(text).toContain("1 new dependency runs against the layer direction: Shop.Core → Shop.Web.");
  });

  it("never decides between two equally good candidates", () => {
    const from = "Shop.Core|Shop.Legacy.TaxCalculator";
    const twinA = "Shop.Core|Shop.Tax.TaxCalculator";
    const twinB = "Shop.Core|Shop.Pricing.TaxCalculator";
    const types = [...base.filter((t) => t.name !== "TaxCalculator"), { project: "Shop.Core", ns: "Shop.Tax", name: "TaxCalculator", loc: 120 }, { project: "Shop.Core", ns: "Shop.Pricing", name: "TaxCalculator", loc: 120 }];
    const edges = [...renameRefs(baseEdges, from, twinA), ...baseEdges.filter(([a, b]) => a === from || b === from).map(([a, b, ...r]) => [a === from ? twinB : a, b === from ? twinB : b, ...r] as EdgeSpec)];
    const members = { ...renameRefs(baseMembers, from, twinA), [twinB]: baseMembers[from]! };
    const c = compareModels(shop(), shop({ types, edges, members }));
    expect(pairOf(c, tid(from))).toBeUndefined();
    expect(c.types.ambiguous).toEqual([{ before: expect.objectContaining({ id: tid(from) }), candidates: [expect.objectContaining({ id: tid(twinB) }), expect.objectContaining({ id: tid(twinA) })] }]);
    expect(c.types.added.map((t) => t.id).sort()).toEqual([tid(twinB), tid(twinA)].sort());
    expect(comparisonIndex(c).afterOf(tid(from))).toBeUndefined();
    expect(comparisonSummary(c).join(" ")).toContain("1 old type has several equally good successors and nothing is carried over: TaxCalculator.");
  });

  it("a removed type and a stranger of the same name elsewhere are no move", () => {
    const from = "Shop.Core|Shop.Legacy.TaxCalculator";
    const stranger = "Shop.Core|Shop.Pricing.TaxCalculator";
    const types = [...base.filter((t) => t.name !== "TaxCalculator"), { project: "Shop.Core", ns: "Shop.Pricing", name: "TaxCalculator", loc: 110 }];
    const edges: EdgeSpec[] = [...baseEdges.filter(([a, b]) => a !== from && b !== from), [stranger, "Shop.Core|Shop.Tax.TaxRules", "use", 1]];
    const strangerMembers = { ...Object.fromEntries(Object.entries(baseMembers).filter(([k]) => k !== from)), [stranger]: ["Quote(int)", "Currency", "Reset()"] };
    const ownFile = (m: Model) => {
      m.types.find((t) => t.id === tid(stranger))!.files[0]!.path = "Shop.Core/Pricing/TaxCalculator.cs";
      return m;
    };
    // With members: they differ, so no match.
    let c = compareModels(shop(), ownFile(shop({ types, edges, members: strangerMembers })));
    expect(c.types.removed.map((t) => t.id)).toEqual([tid(from)]);
    expect(c.types.added.map((t) => t.id)).toEqual([tid(stranger)]);
    // Even in the same file the members tell them apart.
    c = compareModels(shop(), shop({ types, edges, members: strangerMembers }));
    expect(c.types.removed.map((t) => t.id)).toEqual([tid(from)]);
    // Without members: a simple name and a similar size are no evidence.
    c = compareModels(shop({ members: null }), ownFile(shop({ types, edges, members: null })));
    expect(c.types.removed.map((t) => t.id)).toEqual([tid(from)]);
    expect(c.types.added.map((t) => t.id)).toEqual([tid(stranger)]);
    expect(comparisonSummary(c)[0]).toBe("1 type removed and 1 new.");
  });

  it("follows a renamed project: its types are no moves, the project is matched by its types", () => {
    const rename = (ref: string) => ref.replace(/^Shop\.Core\|/, "Shop.Kernel|");
    const types = base.map((t) => (t.project === "Shop.Core" ? { ...t, project: "Shop.Kernel" } : t));
    const edges = baseEdges.map(([a, b, ...r]) => [rename(a), rename(b), ...r] as EdgeSpec);
    const members = Object.fromEntries(Object.entries(baseMembers).map(([k, v]) => [rename(k), v]));
    const after = withMembers(makeModel([{ name: "Shop.Kernel" }, { name: "Shop.Web" }], types, edges), members);
    const c = compareModels(shop(), after);
    expect(c.projects.matched).toEqual([{ before: "p:Shop.Core", after: "p:Shop.Kernel", name: "Shop.Kernel", by: "types", changes: { name: { before: "Shop.Core", after: "Shop.Kernel" }, path: { before: "Shop.Core/Shop.Core.csproj", after: "Shop.Kernel/Shop.Kernel.csproj" } } }]);
    expect(c.counts.types).toMatchObject({ matched: 6, moved: 0, removed: 0, added: 0 });
    expect(c.relations.projects).toEqual({ added: [], removed: [] });
    expect(comparisonSummary(c)).toContain("Projects: 1 renamed (Shop.Core → Shop.Kernel).");
  });
});

describe("compareModels: details", () => {
  it("lists member, access and line changes of a type that kept its ID", () => {
    const before = readJson<Model>("schema/examples/shop.model.json");
    const after = structuredClone(before);
    const t = after.types.find((x) => x.id === "t:Shop.Core|Shop.Billing.InvoiceService")!;
    t.metrics = { ...t.metrics, loc: t.metrics.loc + 10 };
    t.access = "internal";
    after.members = after.members!.filter((m) => !m.id.endsWith("Export(System.IO.Stream)"));
    after.members.push({ ...after.members[0]!, id: "m:Shop.Core|Shop.Billing.InvoiceService.Void(int)", name: "Void" });
    after.members[0]!.access = "private";
    const c = compareModels(before, after);
    const p = pairOf(c, t.id)!;
    expect(p.match.by).toBe("id");
    expect(p.changes).toMatchObject({
      access: { before: "public", after: "internal" },
      loc: { before: t.metrics.loc - 10, after: t.metrics.loc },
      membersAdded: ["Void(int)"],
      membersRemoved: ["Export(System.IO.Stream)"],
      memberAccess: [{ member: "Issue(Shop.Billing.Invoice)", before: "public", after: "private" }],
    });
  });

  it("compares packages and references only when both models have them", () => {
    const before = readJson<Model>("schema/examples/references.model.json");
    const after = structuredClone(before);
    const p = after.projects.find((x) => (x.packages?.length ?? 0) > 0)!;
    const [first, ...rest] = p.packages!;
    p.packages = [{ ...first!, version: "99.0.0" }, ...rest, { name: "Brand.New", version: "1.0.0" }];
    const c = compareModels(before, after);
    expect(c.projects.referencesCompared).toBe(true);
    const pair = c.projects.matched.find((x) => x.after === p.id)!;
    expect(pair.changes.packages!.added).toEqual([{ name: "Brand.New", version: "1.0.0" }]);
    expect(pair.changes.packages!.changed).toEqual([{ name: first!.name, declared: { ...(first!.version ? { before: first!.version } : {}), after: "99.0.0" }, ...(first!.resolved ? { resolvedUnchanged: first!.resolved } : {}) }]);
    expect(comparisonSummary(c).join(" ")).toContain(`Brand.New added in ${p.name}`);
    const bare = structuredClone(after);
    delete bare.analyses!.references;
    expect(compareModels(before, bare).projects).toMatchObject({ referencesCompared: false, matched: [] });
  });

  describe("the version of a package: as written and restored, apart", () => {
    /** The references example with Example.Lib in its first project with packages (Shop.Core), as given. */
    const withLib = (lib: Omit<PackageUse, "name"> | null, more: PackageUse[] = []): Model => {
      const m = readJson<Model>("schema/examples/references.model.json");
      const p = m.projects.find((x) => x.name === "Shop.Core")!;
      p.packages = [...p.packages!, ...(lib ? [{ name: "Example.Lib", ...lib }] : []), ...more];
      return m;
    };
    const changed = (b: Model, a: Model) => compareModels(b, a).projects.matched.find((x) => x.name === "Shop.Core")?.changes.packages;
    const sentence = (b: Model, a: Model) => comparisonSummary(compareModels(b, a), { names: 5 }).find((l) => l.startsWith("Packages:"));

    it("names a restore that moved inside an unchanged range", () => {
      const b = withLib({ version: "[1.0,2.0)", resolved: "1.2.0" });
      const a = withLib({ version: "[1.0,2.0)", resolved: "1.3.0" });
      expect(changed(b, a)!.changed).toEqual([{ name: "Example.Lib", resolved: { before: "1.2.0", after: "1.3.0" }, declaredUnchanged: "[1.0,2.0)" }]);
      expect(sentence(b, a)).toBe("Packages: Example.Lib in Shop.Core: restored version 1.2.0 → 1.3.0 (declared range [1.0,2.0) unchanged).");
    });

    it("names a change of the version as written, with the restore that stayed", () => {
      const b = withLib({ version: "[1.0,2.0)", resolved: "1.3.0" });
      const a = withLib({ version: "[1.0,3.0)", resolved: "1.3.0" });
      expect(changed(b, a)!.changed).toEqual([{ name: "Example.Lib", declared: { before: "[1.0,2.0)", after: "[1.0,3.0)" }, resolvedUnchanged: "1.3.0" }]);
      expect(sentence(b, a)).toBe("Packages: Example.Lib in Shop.Core: declared range [1.0,2.0) → [1.0,3.0) (restored version 1.3.0 unchanged).");
      // A version for a range, and a property: "declared" alone, "declared version".
      expect(sentence(withLib({ version: "1.2.0" }), withLib({ version: "[1.2.0,2.0)" }))).toBe("Packages: Example.Lib in Shop.Core: declared 1.2.0 → [1.2.0,2.0).");
      expect(sentence(withLib({ version: "$(LibVersion)" }), withLib({}))).toBe("Packages: Example.Lib in Shop.Core: declared version $(LibVersion) → (none).");
    });

    it("names both when both changed", () => {
      const b = withLib({ version: "[1.0,2.0)", resolved: "1.3.0" });
      const a = withLib({ version: "[2.0,3.0)", resolved: "2.1.0" });
      expect(changed(b, a)!.changed).toEqual([{ name: "Example.Lib", declared: { before: "[1.0,2.0)", after: "[2.0,3.0)" }, resolved: { before: "1.3.0", after: "2.1.0" } }]);
      expect(sentence(b, a)).toBe("Packages: Example.Lib in Shop.Core: declared range [1.0,2.0) → [2.0,3.0) and restored version 1.3.0 → 2.1.0.");
    });

    it("reads no upgrade or downgrade from a model that does not know the restored version", () => {
      const restored = withLib({ version: "[1.0,2.0)", resolved: "1.3.0" });
      const read = withLib({ version: "[1.0,2.0)" });
      expect(changed(read, restored)).toBeUndefined();
      expect(changed(restored, read)).toBeUndefined();
      expect(changed(withLib({}), withLib({ resolved: "1.3.0" }))).toBeUndefined();
      // The version as written changed: said, without a restore.
      const c = changed(withLib({ version: "[1.0,2.0)" }), withLib({ version: "[1.0,3.0)", resolved: "1.3.0" }))!.changed;
      expect(c).toEqual([{ name: "Example.Lib", declared: { before: "[1.0,2.0)", after: "[1.0,3.0)" } }]);
    });

    it("still names packages added and removed, beside a changed one", () => {
      const b = withLib({ version: "[1.0,2.0)", resolved: "1.2.0" }, [{ name: "Old.Lib", version: "1.0.0", resolved: "1.0.0" }]);
      const a = withLib({ version: "[1.0,2.0)", resolved: "1.3.0" }, [{ name: "New.Lib", version: "[2.0,)", resolved: "2.4.0" }]);
      const p = changed(b, a)!;
      expect(p.added).toEqual([{ name: "New.Lib", version: "[2.0,)", resolved: "2.4.0" }]);
      expect(p.removed).toEqual([{ name: "Old.Lib", version: "1.0.0", resolved: "1.0.0" }]);
      expect(sentence(b, a)).toBe("Packages: New.Lib added in Shop.Core, Old.Lib removed from Shop.Core and Example.Lib in Shop.Core: restored version 1.2.0 → 1.3.0 (declared range [1.0,2.0) unchanged).");
      expect(sentence(b, b)).toBeUndefined();
    });
  });

  it("reports types that became unused", () => {
    const before = generateModel({ types: 300, seed: 5 });
    const after = structuredClone(before);
    const t = after.types.find((x) => !x.usage && !x.generated && after.projects.find((p) => p.id === x.project)!.outputKind !== "test" && !after.projects.find((p) => p.id === x.project)!.isTest && !after.analyses!.usage!.notJudged?.includes(x.project))!;
    t.usage = { state: "unused", confidence: "likely", reasons: ["noReferences"], depth: 0 };
    const c = compareModels(before, after);
    expect(c.usageCompared).toBe(true);
    expect(pairOf(c, t.id)!.changes.usage).toEqual({ before: "used", after: "unused" });
    expect(comparisonSummary(c)).toContain("Use: 1 type became unused.");
  });

  it("ranks projects exactly as deriveModel does", () => {
    for (const seed of [1, 2, 3]) {
      const m = generateModel({ types: 1500, seed, members: false });
      expect([...projectRanks(m)]).toEqual([...deriveModel(normalizeModel(m)).projectRank]);
    }
  });
});

/** Errors of a comparison against the known truth of the mutation. */
function check(c: ModelComparison, truth: Truth) {
  const index = comparisonIndex(c);
  const errors: string[] = [];
  let right = 0;
  let visible = 0;
  for (const [o, n] of truth.pairs) {
    if (truth.hidden.has(o)) continue;
    visible++;
    const f = index.afterOf(o);
    if (f === n) right++;
    else if (f !== undefined) errors.push(`wrong: ${o} → ${f}, truly ${n}`);
  }
  for (const o of truth.removed) {
    const f = index.afterOf(o);
    if (f !== undefined && !truth.hidden.has(o)) errors.push(`false match: removed ${o} → ${f}`);
  }
  const hiddenNow = new Set([...truth.hidden].map((o) => truth.pairs.get(o)));
  for (const a of truth.added) {
    const f = index.beforeOf(a);
    // A stranger that took the ID of a hidden rename is matched by that ID: the known limit.
    if (f !== undefined && !truth.hidden.has(f) && !hiddenNow.has(a)) errors.push(`stranger ${a} matched to ${f}`);
  }
  return { errors, recall: visible === 0 ? 1 : right / visible };
}

describe("compareModels: random mutations against the truth", () => {
  for (const members of [true, false]) {
    for (const seed of [1, 2, 3, 4]) {
      it(`${members ? "with" : "without"} members, seed ${seed}`, () => {
        const model = generateModel({ types: 800, seed, members });
        const { model: after, truth, applied } = mutate(model, seed * 31, 60);
        expect(new Set(applied.map((a) => a.kind)).size).toBeGreaterThanOrEqual(MUTATIONS.length - 1);
        const c = compareModels(model, after);
        const { errors, recall } = check(c, truth);
        expect(errors).toEqual([]);
        expect(recall).toBeGreaterThanOrEqual(members ? 0.99 : 0.97);
      });
    }
  }

  it("only the hard cases: renamed and moved at once, renamed with a stranger in its place", () => {
    const model = generateModel({ types: 1200, seed: 9 });
    const { model: after, truth } = mutate(model, 77, 120, ["renameAndMove", "renameReuse", "removeAndNameElsewhere", "moveProject"]);
    const { errors, recall } = check(compareModels(model, after), truth);
    expect(errors).toEqual([]);
    expect(recall).toBeGreaterThanOrEqual(0.98);
  });

  it("does not depend on the row order of either model", () => {
    const model = generateModel({ types: 600, seed: 4 });
    const { model: after } = mutate(model, 5, 50);
    const reference = JSON.stringify(compareModels(model, after));
    for (const seed of [1, 2]) expect(JSON.stringify(compareModels(shuffled(model, seed), shuffled(after, seed + 10)))).toBe(reference);
  });
});
