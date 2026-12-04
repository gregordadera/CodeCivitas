import { describe, expect, it } from "vitest";
import {
  checkPrint,
  chronicleLines,
  chronicleOf,
  chronicleSummary,
  chronicleTotal,
  compareModels,
  comparisonIndex,
  modelOfPrint,
  PRINT_HASH_CHARS,
  printOf,
  signatureHash,
  type Member,
  type Model,
  type ModelPrint,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { mutate, shuffled } from "./compare-mutations.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

function withMembers(model: Model, spec: Record<string, string[]>): Model {
  const out = structuredClone(model);
  out.members = [];
  for (const [ref, sigs] of Object.entries(spec)) {
    const id = tid(ref);
    const [project, key] = ref.split("|") as [string, string];
    for (const sig of sigs) {
      const m: Member = { id: `m:${project}|${key}.${sig}`, type: id, name: sig.replace(/\(.*$/, ""), kind: "method", access: "public", file: 0, start: 1, end: 1, loc: 1 };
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

function shop(opts: { types?: TypeSpec[]; edges?: EdgeSpec[]; members?: Record<string, string[]> } = {}): Model {
  return withMembers(makeModel(SHOP, opts.types ?? base, opts.edges ?? baseEdges), opts.members ?? baseMembers);
}

/** Through JSON, as the print travels to the file and back. */
const viaJson = (p: ModelPrint): ModelPrint => checkPrint(JSON.parse(JSON.stringify(p)))!;
const since = "2026-11-26T17:40:00.000Z";
const chronicle = (a: Model, b: Model) => chronicleOf(viaJson(printOf(a)), viaJson(printOf(b)), { since });

describe("printOf and modelOfPrint", () => {
  it("keeps IDs, names, places, sizes, files, nesting and relations, and leaves derived IDs out", () => {
    const m = generateModel({ types: 400, seed: 3 });
    const print = viaJson(printOf(m));
    // The recommended IDs and qualified names are derived, not stored.
    expect(print.types.filter((t) => t[0] !== "").length).toBe(0);
    expect(print.types.filter((t) => t[2] !== "").length).toBe(0);
    const ghost = modelOfPrint(print);
    expect(ghost.types.map((t) => [t.id, t.qualifiedName, t.ns, t.project, t.kind, t.access, t.outer, t.metrics.loc, t.metrics.members, t.files.map((f) => f.path)])).toEqual(
      m.types.map((t) => [t.id, t.qualifiedName, t.ns, t.project, t.kind, t.access, t.outer, t.metrics.loc, t.metrics.members, [...new Set(t.files.map((f) => f.path))]]),
    );
    const key = (e: { from: string; to: string; kind: string }) => `${e.from} ${e.to} ${e.kind}`;
    const original = new Set(m.edges.filter((e) => e.from !== e.to).map((e) => key({ ...e, kind: ["call", "inherit", "use", "inject", "event"].includes(e.kind) ? e.kind : "use" })));
    expect(new Set(ghost.edges.map(key))).toEqual(original);
    expect(ghost.projects.map((p) => [p.id, p.name, p.path, p.folder, p.isTest, p.analyzed])).toEqual(m.projects.map((p) => [p.id, p.name, p.path, p.folder, p.isTest, p.analyzed]));
  });

  it("stores IDs that are not of the recommended form, and types nested deeply", () => {
    const m = makeModel([{ name: "A" }], [
      { project: "A", ns: "N", name: "Outer" },
      { project: "A", ns: "N", name: "Inner", outer: "Outer" },
    ]);
    m.types[1]!.qualifiedName = "N.Outer.Inner";
    m.types[1]!.id = "t:A|N.Outer.Inner";
    m.types.push({ ...structuredClone(m.types[0]!), id: "custom-42", name: "Odd", qualifiedName: "N.Odd" });
    const ghost = modelOfPrint(viaJson(printOf(m)));
    expect(ghost.types.map((t) => [t.id, t.qualifiedName, t.outer])).toEqual([
      ["t:A|N.Outer", "N.Outer", null],
      ["t:A|N.Outer.Inner", "N.Outer.Inner", "t:A|N.Outer"],
      ["custom-42", "N.Odd", null],
    ]);
  });

  it("keeps member signatures as short hashes: a renamed type keeps them", () => {
    const m = shop();
    const print = printOf(m);
    const row = print.types.find((t) => t[1] === "InvoiceMapper")!;
    expect(row[11].length).toBe(4 * PRINT_HASH_CHARS);
    expect(row[11]).toContain(signatureHash("Map(Shop.Billing.Invoice)"));
    expect(signatureHash("Map(Shop.Billing.Invoice)")).toMatch(/^[A-Za-z0-9_-]{4}$/);
  });

  it("rejects a print that is broken or foreign", () => {
    const good = JSON.parse(JSON.stringify(printOf(shop()))) as ModelPrint;
    expect(checkPrint(good)).not.toBeNull();
    const broken = (f: (p: ModelPrint) => void) => {
      const p = structuredClone(good);
      f(p);
      return checkPrint(p);
    };
    expect(broken((p) => ((p as { schema: string }).schema = "codecivitas.print/9"))).toBeNull();
    expect(broken((p) => (p.types[0]![3] = 9999))).toBeNull();
    expect(broken((p) => (p.types[0]![4] = -1))).toBeNull();
    expect(broken((p) => (p.types[0]![10] = 0))).toBeNull();
    expect(broken((p) => (p.types[0]![11] = "abc"))).toBeNull();
    expect(broken((p) => (p.types[0]![11] = "ab/c"))).toBeNull();
    expect(broken((p) => (p.edges[0] = [p.types.length * 8 + 1]))).toBeNull();
    expect(broken((p) => (p.edges[0] = [3, 0]))).toBeNull();
    expect(broken((p) => p.edges.pop())).toBeNull();
    expect(broken((p) => (p.projects[1]![0] = p.projects[0]![0]))).toBeNull();
    expect(checkPrint(null)).toBeNull();
    expect(checkPrint("x")).toBeNull();
  });

  it("finds the same pairs as the comparison of the whole models (random mutations)", () => {
    for (const members of [true, false]) {
      for (const seed of [1, 2, 3]) {
        const model = generateModel({ types: 800, seed, members });
        const { model: after } = mutate(model, seed * 31, 60);
        const whole = compareModels(model, after);
        const printed = compareModels(modelOfPrint(viaJson(printOf(model))), modelOfPrint(viaJson(printOf(after))));
        const a = comparisonIndex(whole);
        const b = comparisonIndex(printed);
        const differ = model.types.filter((t) => a.afterOf(t.id) !== b.afterOf(t.id)).map((t) => `${t.id}: ${a.afterOf(t.id)} / ${b.afterOf(t.id)}`);
        expect(differ, `${members ? "with" : "without"} members, seed ${seed}`).toEqual([]);
        expect(printed.types.added.map((t) => t.id)).toEqual(whole.types.added.map((t) => t.id));
        expect(printed.types.removed.map((t) => t.id)).toEqual(whole.types.removed.map((t) => t.id));
        expect(printed.types.ambiguous.map((t) => t.before.id)).toEqual(whole.types.ambiguous.map((t) => t.before.id));
        expect(printed.types.matched.map((p) => [p.before, p.after, p.match.confidence])).toEqual(
          whole.types.matched.filter((p) => p.before !== p.after || Object.keys(p.changes).some((k) => k !== "memberAccess" && k !== "usage")).map((p) => [p.before, p.after, p.match.confidence]),
        );
        expect(printed.relations.types.added.length).toBe(whole.relations.types.added.length);
        expect(printed.relations.types.removed.length).toBe(whole.relations.types.removed.length);
      }
    }
  });
});

describe("chronicleOf", () => {
  it("says nothing changed for the same model, also in another row order", () => {
    const m = generateModel({ types: 600, seed: 5 });
    const r = chronicleOf(printOf(m), printOf(shuffled(m, 3)), { since });
    expect(chronicleTotal(r.counts)).toBe(0);
    expect(r.counts.relations).toBe(0);
    expect(r.city.types).toEqual([]);
    expect(chronicleSummary(r)).toBe("nothing changed");
  });

  it("counts what grew, shrank, came, went and was renamed, and where most of it was", () => {
    const after = shop({
      types: [
        { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceMapper", loc: 120 },
        { project: "Shop.Core", ns: "Shop.Billing", name: "BillingService", loc: 200 },
        { project: "Shop.Core", ns: "Shop.Billing", name: "Invoice", loc: 40 },
        { project: "Shop.Core", ns: "Shop.Billing", name: "CreditNote", loc: 30 },
        { project: "Shop.Core", ns: "Shop.Tax", name: "TaxRules", loc: 90 },
        { project: "Shop.Web", ns: "Shop.Web", name: "InvoiceController", loc: 70 },
      ],
      edges: [
        ["Shop.Core|Shop.Billing.BillingService", "Shop.Core|Shop.Billing.InvoiceMapper", "call", 3],
        ["Shop.Core|Shop.Billing.InvoiceMapper", "Shop.Core|Shop.Billing.Invoice", "use", 2],
        ["Shop.Web|Shop.Web.InvoiceController", "Shop.Core|Shop.Billing.BillingService", "call", 4],
      ],
      members: {
        ...baseMembers,
        "Shop.Core|Shop.Billing.BillingService": baseMembers["Shop.Core|Shop.Billing.InvoiceService"]!,
        "Shop.Core|Shop.Billing.InvoiceMapper": [...baseMembers["Shop.Core|Shop.Billing.InvoiceMapper"]!, "MapCredit(Shop.Billing.CreditNote)"],
        "Shop.Core|Shop.Billing.CreditNote": ["Number", "Total"],
      },
    });
    after.types.find((t) => t.name === "CreditNote")!.files = [{ path: "Shop.Core/CreditNote.cs", start: 1, end: 31 }];
    // The renamed type keeps its file, as a rename in the IDE does when only the class is renamed.
    after.types.find((t) => t.name === "BillingService")!.files = [{ path: "Shop.Core/InvoiceService.cs", start: 1, end: 201 }];
    const r = chronicle(shop(), after);
    expect(r.counts).toMatchObject({ added: 1, removed: 1, renamed: 1, moved: 0, changed: 2, grown: 1, shrunk: 1 });
    expect(r.hot[0]).toMatchObject({ name: "Shop.Billing in Shop.Core", types: 4 });
    expect(chronicleSummary(r)).toBe("2 types changed (1 grew, 1 shrank), 1 new, 1 removed, 1 renamed; most in Shop.Billing in Shop.Core; district Shop.Legacy in Shop.Core gone");
    expect(r.types.map((t) => [t.kind, t.qualifiedName])).toEqual([
      ["renamed", "Shop.Billing.BillingService"],
      ["added", "Shop.Billing.CreditNote"],
      ["removed", "Shop.Legacy.TaxCalculator"],
      ["changed", "Shop.Billing.InvoiceMapper"],
      ["changed", "Shop.Billing.Invoice"],
    ]);
    expect(r.types[0]!.from).toBe("Shop.Billing.InvoiceService");
    expect(r.types[3]).toMatchObject({ lines: [80, 120], members: [1, 0] });
    const lines = chronicleLines(r);
    expect(lines).toContain("Districts gone (1): Shop.Legacy in Shop.Core.");
    expect(lines).toContain("- Shop.Billing.InvoiceMapper = t:Shop.Core|Shop.Billing.InvoiceMapper (changed: lines 80 → 120, 1 member added)");
  });

  it("says a renamed namespace once instead of every type in it", () => {
    const renamed = base.map((t) => (t.ns === "Shop.Billing" ? { ...t, ns: "Shop.Invoicing" } : t));
    const edges = baseEdges.map(([a, b, k, n]) => [a.replace("Shop.Billing.", "Shop.Invoicing."), b.replace("Shop.Billing.", "Shop.Invoicing."), k, n] as EdgeSpec);
    const members = Object.fromEntries(Object.entries(baseMembers).map(([k, v]) => [k.replace("Shop.Billing.", "Shop.Invoicing."), v]));
    const r = chronicle(shop(), shop({ types: renamed, edges, members }));
    expect(r.counts).toMatchObject({ renamed: 0, moved: 0, regrouped: 3, changed: 0, added: 0, removed: 0 });
    const rename = { from: "Shop.Billing in Shop.Core", to: "Shop.Invoicing in Shop.Core", id: "~n:p:Shop.Core|Shop.Invoicing", types: 3, namespaces: ["Shop.Billing", "Shop.Invoicing"] };
    expect(r.districts.renamed).toEqual([rename]);
    expect(r.districts.roots).toEqual([{ ...rename, within: 0 }]);
    expect(chronicleSummary(r)).toBe("no type changed in itself; district Shop.Billing in Shop.Core is now Shop.Invoicing");
    expect(chronicleLines(r)).toContain("Districts renamed (1): Shop.Billing in Shop.Core → Shop.Invoicing in Shop.Core (3 types).");
  });

  it("folds the namespaces renamed within a renamed namespace into it: a short sentence, clear counts", () => {
    const ns = ["Shop.Billing", "Shop.Billing.Commands", "Shop.Billing.Commands.Handlers", "Shop.Billing.Queries.Internal"];
    const types: TypeSpec[] = [
      ...ns.flatMap((n, k) => [0, 1, 2].slice(0, 3 - (k % 2)).map((j) => ({ project: "Shop.Core", ns: n, name: `T${k}${j}`, loc: 40 + 10 * j }))),
      { project: "Shop.Core", ns: "Shop.Tax", name: "TaxRules", loc: 90 },
      { project: "Shop.Core", ns: "Shop.Tax", name: "TaxTable", loc: 50 },
      { project: "Shop.Web", ns: "Shop.Web", name: "InvoiceController", loc: 70 },
      { project: "Shop.Web", ns: "Shop.Web", name: "OldName", loc: 70 },
    ];
    const swap = (s: string) => s.replace(/^Shop\.Billing/, "Shop.Invoicing").replace(/^Shop\.Tax$/, "Shop.Taxes");
    const after = types.map((t) => ({ ...t, ns: swap(t.ns), name: t.name === "OldName" ? "NewName" : t.name }));
    // Members keep every type matched by more than its name.
    const sigs = (list: TypeSpec[]) => Object.fromEntries(list.map((t, k) => [`${t.project}|${t.ns}.${t.name}`, [`Run${k}(int)`, `Stop${k}()`]]));
    const before = shop({ types, edges: [], members: sigs(types) });
    const next = shop({ types: after, edges: [], members: sigs(after) });
    // The renamed type keeps its file, as a rename in the IDE does when only the class is renamed.
    next.types.find((t) => t.name === "NewName")!.files = structuredClone(before.types.find((t) => t.name === "OldName")!.files);
    const r = chronicle(before, next);
    expect(r.counts).toMatchObject({ renamed: 1, regrouped: types.length - 2, changed: 0, added: 0, removed: 0 });
    expect(r.districts.count).toEqual({ added: 0, removed: 0, renamed: 5, roots: 2 });
    expect(r.districts.roots!.map((x) => [x.namespaces, x.within, x.types])).toEqual([
      [["Shop.Billing", "Shop.Invoicing"], 3, 10],
      [["Shop.Tax", "Shop.Taxes"], 0, 2],
    ]);
    expect(chronicleSummary(r)).toBe("1 type renamed; 5 districts renamed: Shop.Billing → Shop.Invoicing and Shop.Tax → Shop.Taxes");
    expect(chronicleLines(r)).toContain(
      "Districts renamed (5): Shop.Billing in Shop.Core → Shop.Invoicing in Shop.Core (with 3 namespaces within it, 10 types); Shop.Tax in Shop.Core → Shop.Taxes in Shop.Core (2 types).",
    );
    // One namespace with those within it, and many: the sentence stays one short clause.
    const one = chronicle(shop({ types, edges: [], members: sigs(types) }), shop({ types: types.map((t) => ({ ...t, ns: t.ns.replace(/^Shop\.Billing/, "Shop.Invoicing") })), edges: [], members: sigs(types.map((t) => ({ ...t, ns: t.ns.replace(/^Shop\.Billing/, "Shop.Invoicing") }))) }));
    expect(chronicleSummary(one)).toBe("no type changed in itself; 4 districts renamed: Shop.Billing → Shop.Invoicing and the namespaces within it");
    const many = structuredClone(r);
    many.districts.roots = [...r.districts.roots!, { from: "A in Shop.Core", to: "B in Shop.Core", id: "~n:p:Shop.Core|B", types: 1, namespaces: ["A", "B"], within: 0 }];
    many.districts.count = { ...r.districts.count, renamed: 6, roots: 3 };
    expect(chronicleSummary(many)).toBe("1 type renamed; 6 districts renamed, e.g. Shop.Billing → Shop.Invoicing");
    // A report of an older version has no roots: every rename is its own.
    const older = structuredClone(r);
    delete older.districts.roots;
    delete older.districts.count.roots;
    expect(chronicleSummary(older)).toMatch(/^1 type renamed; 5 districts renamed, e\.g\. /);
  });

  it("says a project renamed as the IDE does it once, as a city", () => {
    const swap = (s: string) => s.replace(/^Shop\.Core/, "Shop.Kernel");
    const types = base.map((t) => (t.project === "Shop.Core" ? { ...t, project: "Shop.Kernel", ns: swap(t.ns) } : t));
    const edges = baseEdges.map(([a, b, k, n]) => [a.replace("Shop.Core|Shop.", "Shop.Kernel|Shop."), b.replace("Shop.Core|Shop.", "Shop.Kernel|Shop."), k, n] as EdgeSpec);
    const members = Object.fromEntries(Object.entries(baseMembers).map(([k, v]) => [k.replace("Shop.Core|", "Shop.Kernel|"), v]));
    const after = withMembers(makeModel([{ name: "Shop.Kernel" }, { name: "Shop.Web" }], types, edges), members);
    const r = chronicle(shop(), after);
    expect(r.cities.renamed).toEqual([{ from: "Shop.Core", to: "Shop.Kernel", id: "p:Shop.Kernel", types: 5 }]);
    expect(r.districts.renamed).toEqual([]);
    expect(r.counts.regrouped).toBe(5);
    expect(chronicleTotal(r.counts)).toBe(0);
    expect(chronicleSummary(r)).toBe("no type changed in itself; city Shop.Core is now Shop.Kernel");
  });

  it("calls new IDs from a new version of the analyser no change: not 6 removed and 6 new", () => {
    const before = shop();
    const after = structuredClone(before);
    after.source.providerVersion = "2.0";
    const ids = new Map(after.types.map((t) => [t.id, `T:${t.qualifiedName}@${t.project}`]));
    for (const t of after.types) t.id = ids.get(t.id)!;
    for (const e of after.edges) {
      e.from = ids.get(e.from)!;
      e.to = ids.get(e.to)!;
    }
    for (const m of after.members!) {
      m.type = ids.get(m.type)!;
      m.id = `M:${m.id.slice(2)}`;
    }
    const r = chronicle(before, after);
    expect(r.counts).toMatchObject({ added: 0, removed: 0, ambiguous: 0, reidentified: 6, renamed: 0, moved: 0 });
    expect(r.providerChanged).toBe(true);
    // Member IDs of another form give other signatures (`memberSignature`): those types count as changed, and the
    // sentence says where that may come from.
    expect(chronicleSummary(r)).toBe(
      `${r.counts.changed} types changed; most in Shop.Billing in Shop.Core; 6 types have a new ID with the same name (the analyser changed, test → test 2.0: some differences may come from it)`,
    );
  });

  it("calls new IDs with the same members no change at all", () => {
    const before = shop();
    const after = structuredClone(before);
    // Projects named anew, types under them: the IDs change, names, places and members stay.
    const ids = new Map(after.types.map((t) => [t.id, t.id.replace("t:Shop.", "t:Shop2.")]));
    for (const p of after.projects) p.id = p.id.replace("p:Shop.", "p:Shop2.");
    for (const t of after.types) {
      t.id = ids.get(t.id)!;
      t.project = t.project.replace("p:Shop.", "p:Shop2.");
    }
    for (const e of after.edges) {
      e.from = ids.get(e.from)!;
      e.to = ids.get(e.to)!;
    }
    for (const m of after.members!) {
      m.type = ids.get(m.type)!;
      m.id = m.id.replace("m:Shop.", "m:Shop2.");
    }
    const r = chronicle(before, after);
    expect(r.counts).toMatchObject({ added: 0, removed: 0, reidentified: 6, changed: 0 });
    expect(chronicleSummary(r)).toBe("nothing changed; 6 types have a new ID with the same name");
  });

  it("names new and gone cities, districts and dependencies against the layers", () => {
    const after = shop({
      types: [...base, { project: "Shop.Api", ns: "Shop.Api", name: "Endpoint", loc: 50 }, { project: "Shop.Core", ns: "Shop.Audit", name: "AuditLog", loc: 40 }],
      edges: [...baseEdges, ["Shop.Core|Shop.Billing.Invoice", "Shop.Web|Shop.Web.InvoiceController", "use", 1]],
    });
    after.projects.push({ id: "p:Shop.Api", name: "Shop.Api", path: "Shop.Api/Shop.Api.csproj", folder: null, isTest: false, analyzed: true });
    const r = chronicle(shop(), after);
    expect(r.cities.added.map((c) => c.name)).toEqual(["Shop.Api"]);
    expect(r.districts.added.map((d) => d.name)).toEqual(["Shop.Audit in Shop.Core"]);
    expect(r.architecture.layering + r.architecture.projectCycles).toBeGreaterThan(0);
    const s = chronicleSummary(r);
    expect(s).toMatch(/^2 new types; new city Shop\.Api, new district Shop\.Audit in Shop\.Core; /);
    expect(s).toMatch(/against the layers|cycle/);
  });

  it("cuts the list per building for the window, never the counts", () => {
    const model = generateModel({ types: 1500, seed: 8, members: false });
    const after = structuredClone(model);
    for (const t of after.types) t.metrics.loc += 1;
    const r = chronicleOf(printOf(model), printOf(after), { since, cityMax: 100 });
    expect(r.counts.changed).toBe(1500);
    expect(r.counts.grown).toBe(1500);
    expect(r.city.types.length + r.city.gone.length).toBe(100);
    expect(r.city.omitted).toBe(1400);
    expect(r.types.length).toBe(30);
    expect(chronicleSummary(r)).toMatch(/^1,500 types changed \(1,500 grew\)/);
  });
});
