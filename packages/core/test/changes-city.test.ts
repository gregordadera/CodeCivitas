import { describe, expect, it } from "vitest";
import {
  changedTypeLines,
  CITY_CHANGES_MAX,
  cityChanges,
  cityChangesSummary,
  cityChangesTotal,
  compareModels,
  contentChanged,
  goneTypeLine,
  chronicleOf,
  memberChangeOf,
  printOf,
  signatureHash,
  type LotBox,
  type Member,
  type Model,
} from "@codecivitas/core";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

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

function shop(opts: { types?: TypeSpec[]; edges?: EdgeSpec[]; members?: Record<string, string[]> | null } = {}): Model {
  const m = makeModel(SHOP, opts.types ?? base, opts.edges ?? baseEdges);
  return opts.members === null ? m : withMembers(m, opts.members ?? baseMembers);
}

function renameRefs<T extends EdgeSpec[] | Record<string, string[]>>(spec: T, from: string, to: string): T {
  if (Array.isArray(spec)) return spec.map(([a, b, ...rest]) => [a === from ? to : a, b === from ? to : b, ...rest]) as T;
  return Object.fromEntries(Object.entries(spec).map(([k, v]) => [k === from ? to : k, v])) as T;
}

const SINCE = "2026-11-26T10:00:00.000Z";
const lots = new Map<string, LotBox>([[tid("Shop.Core|Shop.Legacy.TaxCalculator"), [10.04, 20, 8, 8]]]);
function changesOf(before: Model, after: Model, max?: number) {
  return cityChanges(compareModels(before, after), before, after, { since: SINCE, lotOf: (id) => lots.get(id), ...(max !== undefined ? { max } : {}) });
}
const entry = (c: ReturnType<typeof changesOf>, ref: string) => c.types.find((t) => t.id === tid(ref));

describe("changes per building", () => {
  it("lists nothing for the same model", () => {
    const c = changesOf(shop(), shop());
    expect(c.types).toEqual([]);
    expect(c.gone).toEqual([]);
    expect(cityChangesTotal(c.counts)).toBe(0);
    expect(cityChangesSummary(c.counts)).toBe("");
    expect(c.since).toBe(SINCE);
  });

  it("a rename in place is renamed, not new plus removed, and keeps its relations", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const after = shop({ types: base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)), edges: renameRefs(baseEdges, from, to), members: renameRefs(baseMembers, from, to) });
    const c = changesOf(shop(), after);
    expect(c.types).toHaveLength(1);
    const e = entry(c, to)!;
    expect(e).toMatchObject({ kind: "renamed", from: "Shop.Billing.InvoiceMapper" });
    expect(e.weak).toBeUndefined();
    expect(e.fromPlace).toBeUndefined();
    expect(c.counts).toMatchObject({ renamed: 1, added: 0, removed: 0, relations: 0 });
    expect(changedTypeLines(e).map((l) => l.text)).toEqual(["Renamed from Shop.Billing.InvoiceMapper.", "It kept its lot.", "Also changed: files."]);
    expect(changedTypeLines(e).some((l) => l.estimate)).toBe(false);
  });

  it("a weak match is an estimate and says so", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const after = shop({ types: base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)), edges: renameRefs(baseEdges, from, to), members: null });
    const c = changesOf(shop({ members: null }), after);
    const e = entry(c, to)!;
    expect(e).toMatchObject({ kind: "renamed", weak: true, fromId: tid(from) });
    expect(e.evidence).toContain("relations");
    expect(c.counts.weak).toBe(1);
    const lines = changedTypeLines(e);
    expect(lines[0]).toEqual({ text: "Probably renamed from Shop.Billing.InvoiceMapper.", estimate: true });
    expect(lines.find((l) => l.text.startsWith("An estimate on weak evidence"))?.estimate).toBe(true);
  });

  it("a move to another district is moved, with its old place and lot", () => {
    const from = "Shop.Core|Shop.Legacy.TaxCalculator";
    const to = "Shop.Core|Shop.Tax.TaxCalculator";
    const types = base.map((t) => (t.name === "TaxCalculator" ? { ...t, ns: "Shop.Tax" } : t));
    const c = changesOf(shop(), shop({ types, edges: renameRefs(baseEdges, from, to), members: renameRefs(baseMembers, from, to) }));
    const e = entry(c, to)!;
    expect(e).toMatchObject({ kind: "moved", fromPlace: "Shop.Legacy in Shop.Core", lot: [10, 20, 8, 8] });
    expect(e.from).toBeUndefined();
    expect(changedTypeLines(e).map((l) => l.text)).toEqual(["Moved here from Shop.Legacy in Shop.Core.", "It got a lot in this district; its old lot is free now."]);
  });

  it("a namespace renamed with all its types is renamed: the district followed, the building kept its lot", () => {
    const from = "Shop.Core|Shop.Legacy.TaxCalculator";
    const to = "Shop.Core|Shop.Old.TaxCalculator";
    const types = base.map((t) => (t.name === "TaxCalculator" ? { ...t, ns: "Shop.Old" } : t));
    const c = changesOf(shop(), shop({ types, edges: renameRefs(baseEdges, from, to), members: renameRefs(baseMembers, from, to) }));
    expect(entry(c, to)).toMatchObject({ kind: "renamed", fromPlace: "Shop.Legacy in Shop.Core" });
    expect(entry(c, to)!.lot).toBeUndefined();
    expect(entry(c, to)!.from).toBeUndefined();
    expect(changedTypeLines(entry(c, to)!)[0]!.text).toBe("Its namespace or project was renamed: before in Shop.Legacy in Shop.Core.");
  });

  it("a new type under the old name of a renamed one is new and names the renamed one", () => {
    const from = "Shop.Core|Shop.Billing.InvoiceMapper";
    const to = "Shop.Core|Shop.Billing.InvoiceTranslator";
    const types = [...base.map((t) => (t.name === "InvoiceMapper" ? { ...t, name: "InvoiceTranslator" } : t)), { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceMapper", loc: 30 }];
    const members = { ...renameRefs(baseMembers, from, to), [from]: ["ToPdf(Shop.Billing.Invoice)", "PageSize", "Margins", "Fonts"] };
    const c = changesOf(shop(), shop({ types, edges: renameRefs(baseEdges, from, to), members }));
    expect(entry(c, from)).toEqual({ id: tid(from), kind: "added", took: "Shop.Billing.InvoiceTranslator" });
    expect(entry(c, to)!.kind).toBe("renamed");
    expect(changedTypeLines(entry(c, from)!)[1]!.text).toBe("Its ID belonged to a type that was renamed: now Shop.Billing.InvoiceTranslator.");
  });

  it("a removed type is gone with its place and lot; the types at the other end of its relations changed relations", () => {
    const gone = "Shop.Core|Shop.Legacy.TaxCalculator";
    const c = changesOf(shop(), shop({ types: base.filter((t) => t.name !== "TaxCalculator"), edges: baseEdges.filter(([a, b]) => a !== gone && b !== gone) }));
    expect(c.gone).toEqual([{ id: tid(gone), qualifiedName: "Shop.Legacy.TaxCalculator", kind: "class", place: "Shop.Legacy in Shop.Core", lines: 120, lot: [10, 20, 8, 8] }]);
    expect(entry(c, "Shop.Core|Shop.Billing.Invoice")).toEqual({ id: tid("Shop.Core|Shop.Billing.Invoice"), kind: "relations", usedBy: [0, 1] });
    expect(entry(c, "Shop.Core|Shop.Billing.InvoiceService")).toEqual({ id: tid("Shop.Core|Shop.Billing.InvoiceService"), kind: "relations", uses: [0, 1] });
    expect(c.counts).toMatchObject({ removed: 1, relations: 2 });
    expect(cityChangesSummary(c.counts)).toBe("2 with other relations only, 1 removed");
    expect(goneTypeLine(c.gone[0]!)).toBe("Shop.Legacy.TaxCalculator was removed. It stood in Shop.Legacy in Shop.Core.");
    expect(changedTypeLines(entry(c, "Shop.Core|Shop.Billing.Invoice")!).map((l) => l.text)).toEqual(["The type is unchanged; its relations to other types changed.", "Used by: 1 fewer."]);
  });

  it("an old type with two equally good successors is gone with candidates; the twins are new", () => {
    const from = "Shop.Core|Shop.Legacy.TaxCalculator";
    const twinA = "Shop.Core|Shop.Tax.TaxCalculator";
    const twinB = "Shop.Core|Shop.Pricing.TaxCalculator";
    const types = [...base.filter((t) => t.name !== "TaxCalculator"), { project: "Shop.Core", ns: "Shop.Tax", name: "TaxCalculator", loc: 120 }, { project: "Shop.Core", ns: "Shop.Pricing", name: "TaxCalculator", loc: 120 }];
    const edges = [...renameRefs(baseEdges, from, twinA), ...baseEdges.filter(([a, b]) => a === from || b === from).map(([a, b, ...r]) => [a === from ? twinB : a, b === from ? twinB : b, ...r] as EdgeSpec)];
    const members = { ...renameRefs(baseMembers, from, twinA), [twinB]: baseMembers[from]! };
    const c = changesOf(shop(), shop({ types, edges, members }));
    expect(c.gone).toHaveLength(1);
    expect(c.gone[0]!.candidates?.sort()).toEqual([tid(twinA), tid(twinB)].sort());
    expect(entry(c, twinA)!.kind).toBe("added");
    expect(entry(c, twinB)!.kind).toBe("added");
    expect(c.counts).toMatchObject({ ambiguous: 1, added: 2 });
    expect(goneTypeLine(c.gone[0]!)).toContain("without a sure successor: 2 new types could be it");
  });

  it("changed members and lines make a changed type with a scaffold", () => {
    const members = { ...baseMembers, "Shop.Core|Shop.Tax.TaxRules": ["RateFor(string)", "Rules", "Zones", "Validate()"] };
    const types = base.map((t) => (t.name === "TaxRules" ? { ...t, loc: 130 } : t));
    const c = changesOf(shop(), shop({ types, members }));
    const e = entry(c, "Shop.Core|Shop.Tax.TaxRules")!;
    expect(e).toMatchObject({ kind: "changed", members: [2, 0], lines: [90, 130] });
    expect(contentChanged(e)).toBe(true);
    expect(changedTypeLines(e).map((l) => l.text)).toEqual(["Changed since the last analysis.", "2 members added.", "Lines: 90 → 130."]);
  });

  it("names the members that came, went and changed, by their signature, so the floors can show them", () => {
    const members = { ...baseMembers, "Shop.Core|Shop.Billing.InvoiceService": ["Issue(Shop.Billing.Invoice)", "Export(System.IO.Stream)", "Refund(int)"] };
    const types = base.map((t) => (t.name === "InvoiceService" ? { ...t, loc: 230 } : t));
    const after = shop({ types, members });
    // Issue grew by ten lines; Export became internal.
    for (const m of after.members!) {
      if (m.id.endsWith(".Issue(Shop.Billing.Invoice)")) m.loc = 11;
      if (m.id.endsWith(".Export(System.IO.Stream)")) m.access = "internal";
    }
    const c = changesOf(shop(), after);
    expect(c.members).toBe(true);
    const id = "Shop.Core|Shop.Billing.InvoiceService";
    const e = entry(c, id)!;
    expect(e.memberChanges).toEqual({ added: ["Refund(int)"], removed: ["Cancel(int)"], changed: ["Export(System.IO.Stream)", "Issue(Shop.Billing.Invoice)"] });
    const of = memberChangeOf(e, true, tid(id));
    expect(of(`m:${id}.Refund(int)`, "Refund")).toBe("added");
    expect(of(`m:${id}.Issue(Shop.Billing.Invoice)`, "Issue")).toBe("changed");
    // A type that did not change, a new type, and members not compared.
    expect(memberChangeOf(undefined, true, tid(id))("x", "x")).toBe("same");
    expect(memberChangeOf({ id: "t:x", kind: "added" }, true, "t:x")("x", "x")).toBe("added");
    expect(memberChangeOf({ id: "t:x", kind: "changed", lines: [1, 2] }, false, "t:x")("x", "x")).toBe("unknown");
    expect(memberChangeOf({ id: "t:x", kind: "changed", lines: [1, 2] }, true, "t:x")("x", "x")).toBe("same");
    // Without members on one side nothing is listed, and the changes say so.
    const plain = changesOf(shop({ members: null }), after);
    expect(plain.members).toBeUndefined();
    expect(plain.types.some((t) => t.memberChanges)).toBe(false);
    // The changes since the last visit compare prints: members by hash, found again by hashing the signature.
    const visit = chronicleOf(printOf(shop()), printOf(after), { since: SINCE }).city;
    const v = visit.types.find((t) => t.id === tid(id))!;
    expect(visit.members).toBe(true);
    expect(v.memberChanges).toMatchObject({ added: [signatureHash("Refund(int)")], removed: [signatureHash("Cancel(int)")], hashed: true });
    expect(v.memberChanges!.changed).toBeUndefined();
    expect(memberChangeOf(v, true, tid(id))(`m:${id}.Refund(int)`, "Refund")).toBe("added");
    expect(memberChangeOf(v, true, tid(id))(`m:${id}.Issue(Shop.Billing.Invoice)`, "Issue")).toBe("same");
  });

  it("keeps the strongest kinds and the gone ones when there are too many", () => {
    const gone = "Shop.Core|Shop.Legacy.TaxCalculator";
    const types = [...base.filter((t) => t.name !== "TaxCalculator"), { project: "Shop.Core", ns: "Shop.Tax", name: "VatTable", loc: 10 }];
    const c = changesOf(shop(), shop({ types, edges: baseEdges.filter(([a, b]) => a !== gone && b !== gone), members: { ...baseMembers, "Shop.Core|Shop.Tax.VatTable": ["Rate"] } }), 2);
    expect(c.gone).toHaveLength(1);
    expect(c.types.map((t) => t.kind)).toEqual(["added"]);
    expect(c.omitted).toBe(2);
    // The counts are those of all of them.
    expect(c.counts).toMatchObject({ added: 1, relations: 2, removed: 1 });
    // At most 10,000 entries travel to a view by default (20,000 were up to 4.4 MB at L).
    expect(CITY_CHANGES_MAX).toBe(10_000);
  });
});
