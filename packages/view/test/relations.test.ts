import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  EMPTY_SCENE,
  layoutSite,
  NodeKind,
  queryArcs,
  type Arc,
  type ArcQuery,
  type CityPackage,
  type Focus,
  type Model,
  type ResolvedScene,
} from "@codecivitas/core";
import {
  COLLAPSE_ABOVE,
  collapseLevel,
  FOCUS_LABEL_COLOR,
  mergePairs,
  paintRelations,
  RELATION_COLORS,
  relationLegend,
  RelationsLens,
  relationsMode,
  roleOfColor,
  SHOWN_ARCS_MAX,
  type RelationPaint,
  type RelationsContext,
} from "../src/app/relations.js";
import { ARC_DAY_INK, ARC_KIND_COLORS } from "../src/render/arc-style.js";
import { NodeState } from "../src/render/types.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const STATE = "t:Shop.Core|Shop.Billing.InvoiceState";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";
const TESTS = "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests";
const WEB = "p:Shop.Web";
const CORE = "p:Shop.Core";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const { city, derived } = buildCity(model);
const byId = new Map<string, number>();
for (let i = 0; i < city.nodeCount; i++) byId.set(city.strings[city.idRef[i]!]!, i);
const node = (id: string): number => {
  const i = byId.get(id);
  if (i === undefined) throw new Error(`no node ${id}`);
  return i;
};
const labelOf = (i: number) => city.strings[city.labelRef[i]!]!;

const scene = (patch: Partial<ResolvedScene>): ResolvedScene => ({ ...EMPTY_SCENE, lens: "relations", ...patch });
const context = (s: ResolvedScene, c: CityPackage | null = city): RelationsContext => ({ city: c, indexOf: (id) => byId.get(id), scene: s });
const focus = (patch: Partial<Focus> = {}): Focus => ({ direction: "both", depth: 1, rest: "dim", ...patch });

/** Arcs from the real query in core, painted for a focus. */
function painted(select: string[], f: Focus = focus(), collapse: ArcQuery["collapse"] = "building"): { paint: RelationPaint; arcs: Arc[] } {
  const s = scene({ select, focus: f });
  const answer = queryArcs(derived, { from: select, direction: f.direction, depth: f.depth, collapse, ...(f.kinds ? { kinds: f.kinds } : {}) });
  const paint = paintRelations(context(s), { mode: "focus", arcs: answer.arcs, groups: answer.groups, truncated: answer.truncated, pending: false });
  return { paint, arcs: answer.arcs };
}
const has = (paint: RelationPaint, id: string, bit: number) => (paint.states![node(id)]! & bit) !== 0;
const colorOf = (paint: RelationPaint, id: string) => paint.palette![paint.colors![node(id)]!];

describe("relations lens: mode", () => {
  it("draws the main connections in the overview, focus arcs with a selection, nothing without a model", () => {
    expect(relationsMode(context(scene({ lens: "overview" })))).toBe("overview");
    expect(relationsMode(context(scene({ lens: "overview", select: [SERVICE] })))).toBe("overview");
    expect(relationsMode(context(scene({})))).toBe("network");
    expect(relationsMode(context(scene({ select: ["gone"] })))).toBe("network");
    expect(relationsMode(context(scene({ select: [SERVICE] })))).toBe("focus");
    expect(relationsMode(context(scene({ lens: "complexity" })))).toBe("off");
    expect(relationsMode(context(scene({}), null))).toBe("off");
    const site = layoutSite({ source: model.source, projects: model.projects });
    expect(site.stage).toBe("site");
    expect(relationsMode(context(scene({}), site))).toBe("off");
  });

  it("starts collapsing at the level of the coarsest selected node", () => {
    expect(collapseLevel(city, [node(SERVICE)])).toBe("building");
    expect(collapseLevel(city, [node(SERVICE), city.parent[node(SERVICE)]!])).toBe("district");
    expect(collapseLevel(city, [node(SERVICE), node(WEB)])).toBe("city");
    expect(collapseLevel(city, [])).toBe("building");
  });
});

describe("relations lens: colours and states", () => {
  it("is dusk with the lens and day without", () => {
    expect(paintRelations(context(scene({})), { mode: "network", arcs: [], groups: [], truncated: false, pending: false }).daylight).toBe("dusk");
    expect(paintRelations(context(scene({ lens: "overview" })), { mode: "overview", arcs: [], groups: [], truncated: false, pending: false }).daylight).toBe("day");
  });

  it("colours what the focus depends on warm and what uses it cool", () => {
    const { paint } = painted([SERVICE]);
    for (const id of [RATES, STORE, INVOICE, STATE]) {
      expect(colorOf(paint, id), id).toBe(RELATION_COLORS.dependency);
      expect(roleOfColor(paint, city, node(id))).toEqual({ role: "dependency", far: false });
    }
    for (const id of [CONTROLLER, TESTS]) {
      expect(colorOf(paint, id), id).toBe(RELATION_COLORS.dependent);
      expect(roleOfColor(paint, city, node(id))).toEqual({ role: "dependent", far: false });
    }
    expect(paint.incoming).toBe(3); // controller: call and inject, tests: call
    expect(paint.outgoing).toBe(4);
  });

  it("maps to setColors: base colours for everything else, five more palette entries", () => {
    const { paint } = painted([SERVICE]);
    expect(paint.palette).toEqual([...city.palette, RELATION_COLORS.dependency, RELATION_COLORS.dependencyFar, RELATION_COLORS.dependent, RELATION_COLORS.dependentFar, RELATION_COLORS.mutual]);
    expect(paint.colors).toHaveLength(city.nodeCount);
    for (const id of [SERVICE, PROGRAM, WEB, CORE]) expect(paint.colors![node(id)]).toBe(city.color[node(id)]);
    expect(roleOfColor(paint, city, node(PROGRAM))).toBeNull();
  });

  it("maps to setStates: related highlighted, the rest dimmed, plates under related buildings left alone", () => {
    const { paint } = painted([SERVICE]);
    for (const id of [RATES, STORE, INVOICE, STATE, CONTROLLER, TESTS]) {
      expect(has(paint, id, NodeState.Highlighted), id).toBe(true);
      expect(has(paint, id, NodeState.Dimmed), id).toBe(false);
    }
    expect(paint.states![node(SERVICE)]).toBe(0); // the caller adds `Selected`
    expect(has(paint, PROGRAM, NodeState.Dimmed)).toBe(true);
    expect(has(paint, PROGRAM, NodeState.Highlighted)).toBe(false);
    // Every ancestor of a related building keeps its light: district, city, region, land.
    for (const id of [SERVICE, CONTROLLER, TESTS]) {
      for (let p = city.parent[node(id)]!; p >= 0; p = city.parent[p]!) expect(paint.states![p], `${id} ancestor ${labelOf(p)}`).toBe(0);
    }
    // A district without related buildings is dimmed.
    const generated = city.parent[node("t:Shop.Web|Shop.Web.Generated.RouteTable")]!;
    expect(city.kind[generated]).toBe(NodeKind.District);
    expect(paint.states![generated]).toBe(NodeState.Dimmed);
    expect(paint.states![0]).toBe(0);
  });

  it("isolates related buildings and their parent plates", () => {
    const { paint } = painted([SERVICE], focus({ rest: "isolate" }));
    expect(has(paint, PROGRAM, NodeState.Hidden)).toBe(true);
    expect(has(paint, CONTROLLER, NodeState.Hidden)).toBe(false);
    const generated = city.parent[node("t:Shop.Web|Shop.Web.Generated.RouteTable")]!;
    expect(paint.states![generated]).toBe(NodeState.Hidden);
    for (let i = city.parent[node(CONTROLLER)]!; i >= 0; i = city.parent[i]!) expect(paint.states![i]).toBe(0);
    let hidden = 0;
    let buildings = 0;
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      buildings++;
      if (paint.states![i]! & NodeState.Hidden) hidden++;
    }
    expect(hidden).toBe(buildings - 7); // the focus and its six neighbours stay
  });

  it("isolates the endpoint areas of the main connections without a selection", () => {
    const s = scene({ focus: focus({ rest: "isolate" }) });
    const arc: Arc = { from: WEB, to: CORE, count: 10, distance: 1, edges: 2, kind: "call", uncertain: false };
    const result = { mode: "network" as const, arcs: [arc], groups: [], truncated: false, pending: false };
    const paint = paintRelations(context(s), result);
    expect(paint.arcs).toHaveLength(1);
    expect(has(paint, PROGRAM, NodeState.Hidden)).toBe(false);
    expect(has(paint, TESTS, NodeState.Hidden)).toBe(true);
    expect(paintRelations(context(s), { ...result, arcs: [] }).states).toBeNull();
  });

  it("follows one direction only", () => {
    const out = painted([SERVICE], focus({ direction: "out" })).paint;
    expect(out.incoming).toBe(0);
    expect(out.outgoing).toBe(4);
    expect(has(out, CONTROLLER, NodeState.Dimmed)).toBe(true);
    const into = painted([SERVICE], focus({ direction: "in" })).paint;
    expect(into.outgoing).toBe(0);
    expect(colorOf(into, CONTROLLER)).toBe(RELATION_COLORS.dependent);
    expect(has(into, RATES, NodeState.Dimmed)).toBe(true);
  });

  it("keeps only the kinds asked for", () => {
    const { paint } = painted([SERVICE], focus({ kinds: ["inject"] }));
    expect(paint.arcs.map((a) => a.arc.kind)).toEqual(["inject", "inject"]);
    expect(has(paint, STORE, NodeState.Highlighted)).toBe(true);
    expect(has(paint, RATES, NodeState.Dimmed)).toBe(true);
  });

  it("marks the second hop with the far colour of its side", () => {
    const { paint } = painted([CONTROLLER], focus({ direction: "out", depth: 2 }));
    expect(colorOf(paint, SERVICE)).toBe(RELATION_COLORS.dependency);
    expect(colorOf(paint, RATES)).toBe(RELATION_COLORS.dependencyFar);
    expect(roleOfColor(paint, city, node(RATES))).toEqual({ role: "dependency", far: true });
    // Reached directly and over a second hop: the nearer role counts.
    expect(colorOf(paint, INVOICE)).toBe(RELATION_COLORS.dependency);
    const users = painted([STATE], focus({ direction: "in", depth: 2 })).paint;
    expect(colorOf(users, SERVICE)).toBe(RELATION_COLORS.dependent);
    expect(colorOf(users, CONTROLLER)).toBe(RELATION_COLORS.dependentFar);
  });

  it("shows a relation in both directions as mutual, unless one side clearly outweighs the other", () => {
    const arc = (from: string, to: string, count: number): Arc => ({ from, to, kind: "call", count, edges: 1, uncertain: false, distance: 1 });
    const paint = (there: number, back: number) =>
      paintRelations(context(scene({ select: [SERVICE] })), { mode: "focus", arcs: [arc(SERVICE, STORE, there), arc(STORE, SERVICE, back)], groups: [], truncated: false, pending: false });
    expect(colorOf(paint(3, 2), STORE)).toBe(RELATION_COLORS.mutual);
    expect(roleOfColor(paint(3, 2), city, node(STORE))).toEqual({ role: "mutual", far: false });
    expect(colorOf(paint(40, 2), STORE)).toBe(RELATION_COLORS.dependency);
    expect(colorOf(paint(2, 40), STORE)).toBe(RELATION_COLORS.dependent);
  });

  it("lights a selected district or city as a whole, in its own colours", () => {
    const { paint } = painted([WEB], focus(), "city");
    for (const id of [CONTROLLER, PROGRAM]) {
      expect(has(paint, id, NodeState.Highlighted), id).toBe(true);
      expect(paint.colors![node(id)]).toBe(city.color[node(id)]);
    }
    // The other city is one collapsed end: warm, because Web depends on it.
    expect(colorOf(paint, CORE)).toBe(RELATION_COLORS.dependency);
    expect(has(paint, CORE, NodeState.Highlighted)).toBe(true);
    expect(has(paint, SERVICE, NodeState.Highlighted)).toBe(false);
    expect(has(paint, SERVICE, NodeState.Dimmed)).toBe(false);
  });

  it("does not dim anything while the first answer is on its way", () => {
    const paint = paintRelations(context(scene({ select: [SERVICE] })), { mode: "focus", arcs: [], groups: [], truncated: false, pending: true });
    expect(paint.states).toBeNull();
    expect(paint.colors).toBeNull();
    expect(paint.daylight).toBe("dusk");
  });
});

describe("relations lens: arcs and labels", () => {
  it("keeps one arc per kind between two buildings", () => {
    const { paint } = painted([SERVICE]);
    const fromController = paint.arcs.filter((a) => a.from === node(CONTROLLER) && a.to === node(SERVICE)).map((a) => a.arc.kind);
    expect(fromController.sort()).toEqual(["call", "inject"]);
    expect(paint.arcs.every((a) => a.color === undefined)).toBe(true); // colour by kind
  });

  it("merges the kinds of a pair into one arc as soon as an end is a district or a city", () => {
    const { paint, arcs } = painted([SERVICE], focus(), "city");
    expect(arcs.filter((a) => a.from === WEB)).toHaveLength(2); // call and inject, as the server reports them
    const fromWeb = paint.arcs.filter((a) => a.from === node(WEB));
    expect(fromWeb).toHaveLength(1);
    const parts = arcs.filter((a) => a.from === WEB);
    expect(fromWeb[0]!.arc.count).toBe(parts.reduce((sum, a) => sum + a.count, 0));
    expect(fromWeb[0]!.arc.kind).toBe("call"); // the kind with the most code locations
    expect(paint.incoming).toBe(2); // Web and Core.Tests, one arc each
    expect(mergePairs(context(scene({})), arcs).map((a) => a.arc.distance)).toEqual([...paint.arcs.map((a) => a.arc.distance)].sort());
  });

  it("labels the focus, the collapsed ends with their count, and the related buildings", () => {
    const { paint } = painted([SERVICE], focus(), "city");
    const text = (id: string) => paint.labels.find((l) => l.node === node(id));
    expect(paint.labels[0]).toEqual({ node: node(SERVICE), text: "InvoiceService", color: FOCUS_LABEL_COLOR });
    expect(text("p:Shop.Core.Tests")).toEqual({ node: node("p:Shop.Core.Tests"), text: "1 caller in Shop.Core.Tests", color: RELATION_COLORS.dependent });
    // Called and injected: more than one kind, so the neutral word.
    expect(text(WEB)?.text).toBe("1 dependent in Shop.Web");
    const tax = city.parent[node(RATES)]!;
    expect(paint.labels.find((l) => l.node === tax)).toEqual({ node: tax, text: `1 callee in ${labelOf(tax)}`, color: RELATION_COLORS.dependency });
    // Buildings in the district of the focus stay buildings and carry their name.
    expect(text(STORE)).toEqual({ node: node(STORE), text: "IInvoiceStore", color: RELATION_COLORS.dependency });
    expect(text(PROGRAM)).toBeUndefined();
  });

  it("draws only the nearest and strongest arcs when there are too many, and says so", () => {
    const buildings: string[] = [];
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && i !== node(SERVICE)) buildings.push(city.strings[city.idRef[i]!]!);
    const kinds = ["call", "inherit", "use", "inject", "event"] as const;
    const arcs: Arc[] = [];
    for (let k = 0; arcs.length < SHOWN_ARCS_MAX + 25; k++) {
      arcs.push({ from: SERVICE, to: buildings[k % buildings.length]!, kind: kinds[Math.floor(k / buildings.length) % 5]!, count: 1 + (k % 7), edges: 1, uncertain: false, distance: 1 + (k % 2) });
    }
    const paint = paintRelations(context(scene({ select: [SERVICE] })), { mode: "focus", arcs, groups: [], truncated: false, pending: false });
    expect(paint.arcs).toHaveLength(SHOWN_ARCS_MAX);
    expect(paint.truncated).toBe(true);
    expect(paint.outgoing).toBe(paint.arcs.filter((a) => a.from === node(SERVICE)).length);
    // Nearest first: no arc that was left out is nearer than one that is drawn.
    expect(Math.max(...paint.arcs.map((a) => a.arc.distance))).toBeLessThanOrEqual(2);
    expect(paint.arcs.slice(0, 30).every((a) => a.arc.distance === 1)).toBe(true);
  });

  it("draws the main connections between cities as ink by day and by kind at dusk", () => {
    const overview = queryArcs(derived, { from: [CORE, WEB, "p:Shop.Core.Tests"], direction: "both", depth: 1, collapse: "city" }).arcs.map((a) => ({ ...a, distance: 0 }));
    const day = paintRelations(context(scene({ lens: "overview" })), { mode: "overview", arcs: overview, groups: [], truncated: false, pending: false });
    expect(day.states).toBeNull();
    expect(day.colors).toBeNull();
    expect(day.arcs.length).toBeGreaterThan(0);
    expect(day.arcs.every((a) => a.color === ARC_DAY_INK && a.width !== undefined && a.opacity !== undefined)).toBe(true);
    // One arc per pair and direction.
    expect(new Set(day.arcs.map((a) => `${a.from}>${a.to}`)).size).toBe(day.arcs.length);
    const dusk = paintRelations(context(scene({})), { mode: "network", arcs: overview, groups: [], truncated: false, pending: false });
    expect(dusk.arcs).toHaveLength(day.arcs.length);
    expect(dusk.arcs.every((a) => a.color === undefined)).toBe(true);
    expect(dusk.incoming + dusk.outgoing).toBe(0);
  });

  it("offers everything a legend needs", () => {
    const legend = relationLegend();
    expect(legend.arcs.map((a) => a.color)).toEqual(Object.values(ARC_KIND_COLORS));
    expect(legend.arcs).toHaveLength(5);
    expect(legend.nodes.map((n) => n.role)).toEqual(["dependency", "dependent", "mutual"]);
    expect(legend.marks.map((m) => m.mark)).toEqual(["width", "taper", "dashed"]);
  });
});

describe("relations lens: requests", () => {
  function lens() {
    const sent: { id: string; query: ArcQuery }[] = [];
    let n = 0;
    const l = new RelationsLens((id, query) => sent.push({ id, query }), () => `a${++n}`);
    return { lens: l, sent, last: () => sent[sent.length - 1]! };
  }
  const arcsTo = (count: number): Arc[] => Array.from({ length: count }, (_, i) => ({ from: SERVICE, to: `x${i}`, kind: "call", count: 1, edges: 1, uncertain: false, distance: 1 }));

  it("asks for the main connections without a focus, and only once", () => {
    const { lens: l, sent } = lens();
    const overview = context(scene({ lens: "overview" }));
    expect(l.request(overview)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.query).toEqual({ from: [], direction: "both", depth: 1, collapse: "city" });
    expect(l.pending).toBe(false); // nothing waits for the overview
    // A selection in the overview changes nothing about the question.
    expect(l.request(context(scene({ lens: "overview", select: [SERVICE] })))).toBe(false);
    expect(sent).toHaveLength(1);
    // The relations lens without a selection asks again, with the kinds of the focus settings.
    expect(l.request(context(scene({ focus: focus({ kinds: ["call"] }) })))).toBe(true);
    expect(sent[1]!.query).toEqual({ from: [], direction: "both", depth: 1, collapse: "city", kinds: ["call"] });
  });

  it("asks for the focus and waits for the answer", () => {
    const { lens: l, sent, last } = lens();
    const ctx = context(scene({ select: [SERVICE], focus: focus({ direction: "in", depth: 2 }) }));
    l.request(ctx);
    expect(last().query).toEqual({ from: [SERVICE], direction: "in", depth: 2, collapse: "building" });
    expect(l.pending).toBe(true);
    expect(l.receive(ctx, "stale", [], false)).toBe(false);
    expect(l.pending).toBe(true);
    const arcs = arcsTo(3);
    expect(l.receive(ctx, last().id, arcs, false)).toBe(true);
    expect(l.pending).toBe(false);
    expect(l.arcs).toBe(arcs);
    expect(l.request(ctx)).toBe(false); // same question, same city
    expect(sent).toHaveLength(1);
    // A new city package asks again.
    expect(l.request({ ...ctx, city: { ...city } })).toBe(true);
    expect(l.arcs).toEqual([]);
  });

  it("collapses the far ends one level further while there are too many arcs", () => {
    const { lens: l, sent, last } = lens();
    const ctx = context(scene({ select: [SERVICE] }));
    l.request(ctx);
    expect(l.receive(ctx, last().id, arcsTo(COLLAPSE_ABOVE + 1), false)).toBe(true);
    expect(last().query.collapse).toBe("district");
    expect(l.pending).toBe(true);
    expect(l.arcs).toEqual([]);
    l.receive(ctx, last().id, arcsTo(2), true); // cut by the server: also too many
    expect(last().query.collapse).toBe("city");
    const final = arcsTo(COLLAPSE_ABOVE + 40);
    l.receive(ctx, last().id, final, true);
    expect(sent).toHaveLength(3); // nothing coarser than a city
    expect(l.arcs).toBe(final);
    expect(l.truncated).toBe(true);
    expect(l.collapse).toBe("city");
    expect(l.pending).toBe(false);
  });

  it("opens a collapsed end on request and keeps showing the old arcs meanwhile", () => {
    const { lens: l, last } = lens();
    const ctx = context(scene({ select: [WEB] }));
    l.request(ctx);
    const first = queryArcs(derived, last().query);
    l.receive(ctx, last().id, first.arcs, false, first.groups);
    expect(l.isCollapsed(CORE)).toBe(true);
    expect(l.isCollapsed(SERVICE)).toBe(false);
    expect(l.expand(ctx, SERVICE)).toBe(false);
    expect(l.expand(ctx, CORE)).toBe(true);
    expect(last().query).toMatchObject({ from: [WEB], collapse: "city", expand: [CORE] });
    expect(l.pending).toBe(true);
    expect(l.arcs).toBe(first.arcs);
    const opened = queryArcs(derived, last().query);
    l.receive(ctx, last().id, opened.arcs, false, opened.groups);
    expect(l.arcs.some((a) => a.to === SERVICE)).toBe(true);
    expect(l.isCollapsed(CORE)).toBe(false);
    // An opened end is not collapsed again because of the number of arcs.
    expect(l.expand(ctx, CORE)).toBe(false);
  });

  it("gives up waiting when the server answers with an error", () => {
    const { lens: l, last } = lens();
    const ctx = context(scene({ select: [SERVICE] }));
    l.request(ctx);
    expect(l.fail("other")).toBe(false);
    expect(l.fail(last().id)).toBe(true);
    expect(l.pending).toBe(false);
    // The question stays open, so the next request asks again.
    expect(l.request(ctx)).toBe(true);
    expect(l.pending).toBe(true);
  });

  it("asks nothing while there is only building land", () => {
    const { lens: l, sent } = lens();
    const site = layoutSite({ source: model.source, projects: model.projects });
    expect(site.stage).toBe("site");
    expect(l.request(context(scene({ select: [SERVICE] }), site))).toBe(true);
    expect(sent).toHaveLength(0);
    expect(l.pending).toBe(false);
  });
});
