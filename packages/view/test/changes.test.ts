import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  CHANGE_KINDS,
  cityChanges,
  compareModels,
  comparisonIndex,
  followPlan,
  NodeKind,
  type CityPackage,
  type LotBox,
  type Model,
} from "@codecivitas/core";
import { visitBasis } from "../src/app/chronicle.js";
import { localTime } from "../src/ui/changes-line.js";
import {
  CHANGE_COLORS,
  changesBasisChoice,
  changesCard,
  changesChips,
  changesLegend,
  changesNotes,
  changesOn,
  changesRows,
  changesSwitches,
  DEFAULT_CHANGES_FILTER,
  oldLotOf,
  paintChanges,
  type GroundRow,
} from "../src/app/changes.js";
import { NodeState } from "../src/render/types.js";

const before = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const SINCE = "2026-11-26T10:00:00.000Z";

/** The shop again: InvoiceState renamed to InvoiceStatus, Line removed, a new class, more lines for InvoiceService. */
function nextAnalysis(): Model {
  const after = structuredClone(before);
  const state = after.types.find((t) => t.name === "InvoiceState")!;
  const oldId = state.id;
  const newId = oldId.replace("InvoiceState", "InvoiceStatus");
  Object.assign(state, { id: newId, name: "InvoiceStatus", qualifiedName: state.qualifiedName.replace("InvoiceState", "InvoiceStatus") });
  for (const e of after.edges) {
    if (e.from === oldId) e.from = newId;
    if (e.to === oldId) e.to = newId;
  }
  for (const m of after.members ?? []) if (m.type === oldId) Object.assign(m, { type: newId, id: m.id.replace("InvoiceState", "InvoiceStatus") });
  const line = after.types.find((t) => t.name === "Line")!.id;
  after.types = after.types.filter((t) => t.id !== line);
  after.edges = after.edges.filter((e) => e.from !== line && e.to !== line);
  if (after.members) after.members = after.members.filter((m) => m.type !== line);
  const service = after.types.find((t) => t.name === "InvoiceService")!;
  service.metrics = { ...service.metrics, loc: service.metrics.loc + 40 };
  // Program starts to use the invoice: only its relations change.
  const program = after.types.find((t) => t.name === "Program")!.id;
  const invoice = after.types.find((t) => t.name === "Invoice")!.id;
  after.edges.push({ from: program, to: invoice, kind: "use", count: 1 });
  after.types.push({ ...service, id: service.id.replace("InvoiceService", "CreditNote"), name: "CreditNote", qualifiedName: service.qualifiedName.replace("InvoiceService", "CreditNote"), files: [{ path: "src/CreditNote.cs", start: 1, end: 30 }], metrics: { ...service.metrics, loc: 30 }, role: undefined as never });
  return after;
}

const first = buildCity(before);
const after = nextAnalysis();
// The rename comes as a hint (an order that renamed it): a sure match. Weak ones are tested below.
const hint = { before: before.types.find((t) => t.name === "InvoiceState")!.id, after: after.types.find((t) => t.name === "InvoiceStatus")!.id };
const comparison = compareModels(before, after, { hints: [hint] });
const second = buildCity(after, { plan: followPlan(first.plan, comparisonIndex(comparison)) });
const oldNode = new Map<string, number>();
for (let i = 0; i < first.city.nodeCount; i++) oldNode.set(first.city.strings[first.city.idRef[i]!]!, i);
const lotOf = (id: string): LotBox | undefined => {
  const i = oldNode.get(id);
  return i === undefined ? undefined : [first.city.lot[i * 4]!, first.city.lot[i * 4 + 1]!, first.city.lot[i * 4 + 2]!, first.city.lot[i * 4 + 3]!];
};
const changes = cityChanges(comparison, before, after, { since: SINCE, lotOf });
const city: CityPackage = second.city;
const node = (name: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.labelRef[i]!] === name) return i;
  throw new Error(name);
};

describe("lens Changes in the view", () => {
  it("leaves the city as it is when there is nothing to compare, and says so", () => {
    const p = paintChanges(city, null);
    expect(p.daylight).toBe("day");
    expect(p.states).toBeNull();
    expect(p.colors).toBeNull();
    expect(changesLegend(null, false)[0]!.text).toContain("nothing to compare yet");
    expect(changesLegend(null, true)[0]!.text).toContain("comparing");
    expect(changesChips(null, false)[0]!.text).toBe("nothing to compare yet");
    expect(changesRows(city, null)).toBeNull();
    expect(changesCard(city, node("Invoice"), null)).toBeNull();
    expect(changesNotes(city, null, false)[0]).toContain("Nothing to compare yet");
  });

  it("colours the renamed building as renamed (not new), the new one as new, the changed one with a scaffold, and dims the rest", () => {
    const p = paintChanges(city, changes, { relations: true });
    expect(p.daylight).toBe("dusk");
    const status = node("InvoiceStatus");
    expect(p.palette![p.colors![status]!]).toBe(CHANGE_COLORS.renamed);
    expect(p.states![status]! & NodeState.Highlighted).toBeTruthy();
    expect(p.palette![p.colors![node("CreditNote")]!]).toBe(CHANGE_COLORS.added);
    const service = node("InvoiceService");
    expect(p.palette![p.colors![service]!]).toBe(CHANGE_COLORS.changed);
    expect(p.states![service]! & NodeState.Scaffold).toBeTruthy();
    expect(p.states![node("RouteTable")]).toBe(NodeState.Dimmed);
    expect(p.palette![p.colors![node("Program")]!]).toBe(CHANGE_COLORS.relations);
    expect(p.states![node("Program")]! & NodeState.Scaffold).toBe(0);
    expect(p.states![0]).toBe(0);
    expect(changes.counts.added).toBe(1);
    expect(changes.counts.renamed).toBe(1);
  });

  it("finds the brownfield of the removed type and lists it with a way to look at it", () => {
    const on = changesOn(city, changes)!;
    expect(on.gone).toHaveLength(1);
    expect(on.gone[0]!.entry.qualifiedName).toBe("Shop.Billing.InvoiceService.Line");
    expect(on.gone[0]!.ground).not.toBeNull();
    const rows = changesRows(city, changes)!;
    const gone = rows.rows.find((r) => r.cells.change === "removed") as GroundRow;
    expect(gone.index).toBeNull();
    expect(gone.ground).toMatchObject({ text: expect.stringContaining("Shop.Billing.InvoiceService.Line was removed") });
    expect(rows.rows.find((r) => r.cells.name === "InvoiceStatus")).toMatchObject({ cells: { change: "renamed", before: "Shop.Billing.InvoiceState", basis: "fact" } });
    expect(rows.title).toMatch(/^Since the analysis of .*: 1 new, 1 renamed/);
  });

  it("says in the card what changed, and that an unchanged building is unchanged", () => {
    expect(changesCard(city, node("InvoiceStatus"), changes)![0]!.text).toBe("Renamed from Shop.Billing.InvoiceState.");
    expect(changesCard(city, node("RouteTable"), changes)![0]!.text).toMatch(/^Unchanged since the analysis of /);
    expect(changesCard(city, 0, changes)).toBeNull();
    expect(oldLotOf(city, node("InvoiceStatus"), changes)).toBeNull();
  });

  it("finds the brownfield a moved building left, for the card", () => {
    const moved = structuredClone(before);
    const t = moved.types.find((x) => x.name === "IInvoiceStore")!;
    const oldId = t.id;
    Object.assign(t, { id: oldId.replace("Shop.Billing.", "Shop.Tax."), ns: "Shop.Tax", qualifiedName: t.qualifiedName.replace("Shop.Billing.", "Shop.Tax.") });
    for (const e of moved.edges) {
      if (e.from === oldId) e.from = t.id;
      if (e.to === oldId) e.to = t.id;
    }
    for (const m of moved.members ?? []) if (m.type === oldId) Object.assign(m, { type: t.id, id: m.id.replace("Shop.Billing.IInvoiceStore", "Shop.Tax.IInvoiceStore") });
    const c = compareModels(before, moved, { hints: [{ before: oldId, after: t.id }] });
    const next = buildCity(moved, { plan: followPlan(first.plan, comparisonIndex(c)) }).city;
    const ch = cityChanges(c, before, moved, { since: SINCE, lotOf });
    const i = (() => {
      for (let k = 0; k < next.nodeCount; k++) if (next.strings[next.idRef[k]!] === t.id) return k;
      throw new Error("moved type");
    })();
    expect(ch.types.find((x) => x.id === t.id)).toMatchObject({ kind: "moved", fromPlace: "Shop.Billing in Shop.Core" });
    const at = oldLotOf(next, i, ch)!;
    expect(at).not.toBeNull();
    const old = lotOf(oldId)!;
    expect(at.x).toBeGreaterThanOrEqual(old[0]);
    expect(at.x).toBeLessThanOrEqual(old[0] + old[2]);
    expect(changesCard(next, i, ch)![1]!.text).toBe("It got a lot in this district; its old lot is free now.");
  });

  it("names every colour in the legend with its number, and the gone ones", () => {
    const texts = changesLegend(changes, false).map((i) => i.text);
    expect(texts).toContain("new (1)");
    expect(texts).toContain("renamed, kept its lot (1)");
    expect(texts.some((t) => t.startsWith("1 type gone"))).toBe(true);
    expect(texts.some((t) => t.startsWith("dimmed: unchanged"))).toBe(true);
    // Every kind with its colour, also those that did not happen.
    const boxes = changesLegend(changes, false, { relations: true }).filter((i) => i.swatch === "box");
    // The kinds that happened first, in their order, then those that did not (a short line shows them).
    const shown = (k: (typeof CHANGE_KINDS)[number]) => changes.counts[k] - (k === "moved" || k === "renamed" ? changes.types.filter((e) => e.kind === k && e.weak).length : 0) > 0;
    const order = [...CHANGE_KINDS.filter(shown), ...CHANGE_KINDS.filter((k) => !shown(k))];
    expect(boxes.map((i) => i.color)).toEqual(order.map((k) => CHANGE_COLORS[k]));
    const none = order.findIndex((k) => !shown(k));
    expect(none).toBeGreaterThan(0);
    for (let k = none; k < boxes.length; k++) expect(boxes[k]!.text).toMatch(/\(0\)$/);
    for (let k = 0; k < none; k++) expect(boxes[k]!.text).not.toMatch(/\(0\)$/);
    // The line under the city has a word per kind, so all five fit beside each other at 1280 px; the
    // sentence is its tooltip and stands in the full legend.
    const word: Record<string, string> = { added: "new", moved: "moved", renamed: "renamed", changed: "changed", relations: "relations only" };
    expect(boxes.map((i) => i.line!.replace(/ \(\d+\)$/, ""))).toEqual(order.map((k) => word[k]));
    for (const b of boxes) expect(b.line!.length).toBeLessThanOrEqual(20);
  });

  it("hides relation-only changes at first, counts them in the legend, and brings them back with the switch or the chip", () => {
    // The switch "Relations only" starts off.
    expect(DEFAULT_CHANGES_FILTER.relations).toBe(false);
    expect(changesSwitches()[0]).toMatchObject({ label: "Relations only", on: false, next: { relations: true } });
    const filter = DEFAULT_CHANGES_FILTER;
    const relationOnly = [...changesOn(city, changes)!.byNode].find(([, e]) => e.kind === "relations");
    expect(relationOnly).toBeDefined();
    expect(paintChanges(city, changes).states![relationOnly![0]]).toBe(NodeState.Dimmed);
    expect(changesRows(city, changes)!.rows.some((r) => r.cells.change === "relations only")).toBe(false);
    expect(changesChips(changes, false).some((c) => c.without?.relations === true)).toBe(true);
    // Hidden, still counted: the legend names their number like the line of the window.
    const hidden = changesLegend(changes, false, filter);
    expect(hidden.find((i) => i.text.startsWith("only its relations changed"))).toEqual({
      swatch: "none",
      text: `only its relations changed (${changes.counts.relations}): hidden, see the switch Relations only`,
      line: `relations only (${changes.counts.relations}) hidden`,
    });
    expect(hidden.some((i) => i.text.startsWith("dimmed: unchanged or only other relations"))).toBe(true);
    const shownAll = { relations: true };
    expect(paintChanges(city, changes, shownAll).states![relationOnly![0]]! & NodeState.Highlighted).toBeTruthy();
    expect(changesRows(city, changes, shownAll)!.rows.some((r) => r.cells.change === "relations only")).toBe(true);
    expect(changesLegend(changes, false, shownAll).find((i) => i.text.startsWith("only its relations changed"))).toMatchObject({ swatch: "box", color: CHANGE_COLORS.relations });
    expect(changesChips(changes, false, shownAll).some((c) => c.without)).toBe(false);
  });

  it("hatches a weak match and keeps it apart in the card", () => {
    const weak = structuredClone(changes);
    const status = weak.types.find((t) => t.kind === "renamed")!;
    status.weak = true;
    status.evidence = ["name", "folder"];
    weak.counts.weak = 1;
    const p = paintChanges(city, weak);
    const i = node("InvoiceStatus");
    expect(p.palette![p.colors![i]!]).toBe(CHANGE_COLORS.weak);
    expect(p.states![i]! & NodeState.Hatched).toBeTruthy();
    const card = changesCard(city, i, weak)!;
    expect(card[0]).toEqual({ text: "Probably renamed from Shop.Billing.InvoiceState.", estimate: true });
    expect(changesRows(city, weak)!.rows.find((r) => r.index === i)!.cells.basis).toBe("estimate");
    expect(changesLegend(weak, false).find((x) => x.swatch === "hatch")?.text).toContain("an estimate (1)");
  });
});

describe("lens Changes since the last visit", () => {
  // The chronicle keeps no lots: the same changes without them.
  const sinceVisit = cityChanges(comparison, before, after, { since: SINCE });
  const visit = { ...DEFAULT_CHANGES_FILTER, visit: true };
  const when = localTime(SINCE);
  const ready = visitBasis({ visit: "v", since: SINCE, visits: [], report: undefined, pending: true });

  it("says since your last visit instead of since the analysis, and frames no brownfield", () => {
    const legend = changesLegend(sinceVisit, false, visit).map((i) => i.text);
    expect(legend).toContain(`dimmed: unchanged or only other relations since your last visit (${when})`);
    expect(legend.some((t) => t.includes("double frame"))).toBe(false);
    expect(legend.some((t) => t.endsWith("gone: not drawn; see the list"))).toBe(true);
    expect(changesRows(city, sinceVisit, visit)!.title).toMatch(new RegExp(`^Since your last visit \\(${when}\\): `));
    expect(changesCard(city, node("RouteTable"), sinceVisit, true)![0]!.text).toBe(`Unchanged since your last visit (${when}).`);
    expect(changesChips(sinceVisit, false, visit)[0]!.title).toMatch(/^Since your last visit/);
    expect(changesNotes(city, sinceVisit, false, visit)[0]).toMatch(/^Since your last visit/);
    // The paint is the same as for the last analysis: only the words and the frames differ.
    expect(paintChanges(city, sinceVisit, visit).states).toEqual(paintChanges(city, changes).states);
  });

  it("waits while the report comes and says why without one; the choice offers the visit only when it can", () => {
    expect(changesLegend(null, true, visit)[0]!.text).toBe("comparing with your last visit …");
    expect(changesChips(null, true, visit)[0]!.text).toBe("comparing with your last visit …");
    const first = visitBasis({ visit: "v", visits: [], missing: "first" });
    expect(changesLegend(null, false, visit, first)[0]!.text).toBe(first.reason);
    expect(changesNotes(city, null, false, visit, first)[0]).toBe(first.reason.endsWith(".") ? first.reason : `${first.reason}.`);
    const off = changesBasisChoice(DEFAULT_CHANGES_FILTER, first);
    expect(off.options.map((o) => [o.text, o.on, o.disabled ?? false])).toEqual([["last analysis", true, false], ["your last visit", false, true]]);
    expect(off.options[1]!.title).toBe(first.reason);
    const on = changesBasisChoice(DEFAULT_CHANGES_FILTER, ready);
    expect(on.options[1]!.disabled).toBeUndefined();
    expect(on.options[1]!.next).toEqual({ relations: false, visit: true });
  });
});
