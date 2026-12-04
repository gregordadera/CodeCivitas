// The window's side of AICB 0.5.530.215 and of layers per district: the lenses Effects and Wiring, the view Findings
// of the lens Health, the sight Routes of the lens Security, and the layer field of districts and cities. The
// boundaries are the point: not analysed is hatched and never pure, an unknown access is never open, a relation without
// implementation is "not known" and never "unbound", a rule of the file is never dropped silently.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCity, NodeKind, type CodeFacts, type LayerRulesAnswer, type Model } from "@codecivitas/core";
import { codeFactsOf } from "../../server/src/code-facts.js";
import { setLocale } from "../src/i18n/i18n.js";
import {
  effectChoices,
  effectFilterOf,
  effectsCard,
  effectsChips,
  effectsLegend,
  effectsList,
  effectsMissing,
  paintEffects,
  STAGE_COLORS,
} from "../src/app/effects-lens.js";
import {
  paintWiring,
  WAY_COLORS,
  wiringCard,
  wiringLegend,
  wiringList,
  wiringMissing,
  wiringSightOf,
} from "../src/app/wiring-lens.js";
import { findingsLegend, findingsMissing, paintFindings } from "../src/app/findings-lens.js";
import { paintRoutes, routesLegend, routesList, routesMissing, securitySightOf } from "../src/app/security-lens.js";
import { healthChoices, healthViewOf } from "../src/app/health-lens.js";
import { factLensAvailable } from "../src/app/fact-lens.js";
import { CodeFactsSource, type CodeFactsNote } from "../src/app/code-facts.js";
import {
  layerBlockedText,
  layerDraftsLine,
  layerEditor,
  layerPicks,
  layerPlanLines,
  layerSaveText,
} from "../src/app/layer-edit.js";
import { sameView, viewOf } from "../src/ui/history.js";
import { NodeState } from "../src/render/types.js";
import type { FactInput } from "../src/app/fact-lens.js";

const example = () => JSON.parse(readFileSync(new URL("../../../schema/examples/wiring.model.json", import.meta.url), "utf8")) as Model;

function inputOf(model: Model, facts: CodeFacts | null = codeFactsOf(model)): FactInput & { city: NonNullable<FactInput["city"]>; byId: Map<string, number> } {
  const city = buildCity(model).city;
  const byId = new Map<string, number>();
  for (let i = 0; i < city.kind.length; i++) byId.set(city.strings[city.idRef[i]!]!, i);
  return { city, facts, state: facts ? "ready" : "none", indexOf: (id) => byId.get(id), byId };
}

const LEDGER = "t:Shop.Web|Shop.Web.Billing.Ledger";
const INVOICE = "t:Shop.Web|Shop.Web.Billing.Invoice";
const PAYMENT = "t:Shop.Web|Shop.Web.Billing.Payment";
const ICLOCK = "t:Shop.Web|Shop.Web.Billing.IClock";
const CONTROLLER = "t:Shop.Web|Shop.Web.OrdersController";

describe("lens Effects", () => {
  it("fills direct, outlines through calls, keeps pure clear and not analysed hatched", () => {
    setLocale("en");
    const input = inputOf(example());
    expect(effectsMissing(input)).toBeNull();
    const paint = paintEffects(input, "effects");
    const at = (id: string) => input.byId.get(id)!;
    expect(paint.palette![paint.colors![at(PAYMENT)]!]).toBe(STAGE_COLORS.pure);
    expect(paint.states[at(ICLOCK)]! & NodeState.Hatched).toBeTruthy();
    expect(paint.states[at(PAYMENT)]! & NodeState.Hatched).toBeFalsy();
    // Only through calls: dotted (the renderer's outline), never filled like direct.
    expect(paint.states[at(INVOICE)]! & NodeState.Dotted).toBeTruthy();
    expect(paint.states[at(LEDGER)]! & NodeState.Dotted).toBeFalsy();
    const legend = effectsLegend(input, "effects").map((l) => l.text);
    expect(legend).toContain("street lamps (logging) 1");
    expect(legend).toContain("not analysed (says nothing) 2");
    expect(legend).toContain("pure: touches nothing outside 1");
    expect(effectsChips(input, "effects").find((c) => c.text.startsWith("not analysed"))!.title).toMatch(/never clear/);
  });

  it("filters by a token, lists the sources and names the stages on the card", () => {
    setLocale("en");
    const input = inputOf(example());
    expect(effectFilterOf("logging")).toBe("logging");
    expect(effectFilterOf("unclassified")).toBe("unknown");
    expect(effectFilterOf("layer")).toBe("all");
    expect(effectChoices(input, "database").find((c) => c.on)!.metric).toBe("database");
    const list = effectsList(input, "effects")!;
    expect(list.rows.map((r) => r.cells.building)).toContain("Ledger");
    expect(effectsCard(input, input.byId.get(INVOICE)!, null, (id) => id)).toEqual(["Only through calls: database.", "Members: 2 analysed (1 pure), 1 not analysed."]);
    expect(effectsCard(input, input.byId.get(ICLOCK)!, null, (id) => id)![0]).toMatch(/not analysed/);
    setLocale("de");
    expect(effectsLegend(input, "logging").map((l) => l.text).join(" ")).toMatch(/Straßenlaternen \(Logging\)/);
    setLocale("en");
  });

  it("says so without the analysis", () => {
    setLocale("en");
    const model = example();
    const plain = { ...model, analyses: {} } as Model;
    const input = inputOf(plain, { ...codeFactsOf(model), effects: null });
    expect(effectsMissing(input)).toMatch(/\S/);
    expect(factLensAvailable("effects", { ...codeFactsOf(model), effects: null }, null)).toBe(false);
  });
});

describe("lens Wiring", () => {
  it("shows who builds it, the registrations with tests apart, and never says unbound", () => {
    setLocale("en");
    const input = inputOf(example());
    expect(wiringMissing(input)).toBeNull();
    expect(wiringSightOf("container")).toBe("container");
    expect(wiringSightOf(undefined)).toBe("made");
    expect(wiringLegend(input, "made").map((l) => l.text)).toEqual(["created by code (new) 2", "injected (made by the container) 2", "never made, though referenced 2"]);
    const container = wiringLegend(input, "container");
    expect(container.find((l) => l.swatch === "dashed")!.text).toMatch(/partly known/);
    expect(JSON.stringify(container)).not.toMatch(/unbound/i);
    const list = wiringList(input, (id) => id.replace(/^t:[^|]*\|/, ""))!;
    expect(list.title).toBe("5 registrations of the container");
    expect(list.rows[0]!.cells).toMatchObject({ service: "Shop.Web.Billing.ILedger", lifetime: "scoped" });
    expect(wiringCard(input, input.byId.get(ICLOCK)!, "made", null, (id) => id)).toEqual([
      "Created by none, provided by none, injected into 1, referenced by 1.",
      "Registered as a service: singleton (Shop.Web/Program.cs:13), singleton (Shop.Web/Program.cs:14).",
    ]);
  });

  it("draws the inject relations in the sight Container: bound solid, partly known dashed", () => {
    const input = inputOf(example());
    const arcs = paintWiring(input, "container").arcs ?? [];
    expect(arcs.length).toBeGreaterThan(0);
    for (const a of arcs) expect([WAY_COLORS.bound, WAY_COLORS.partial, WAY_COLORS.notKnown]).toContain(a.color);
    expect(arcs.some((a) => a.arc.uncertain)).toBe(true);
  });
});

describe("view Findings of the lens Health", () => {
  it("marks open, greys tolerated and is offered as a view", () => {
    setLocale("en");
    const input = inputOf(example());
    expect(findingsMissing(input)).toBeNull();
    expect(findingsLegend(input).map((l) => l.text)).toEqual(["open, warning 1", "only tolerated (suppressed, dismissed) 1"]);
    expect(paintFindings(input).labels).toEqual([{ node: input.byId.get(CONTROLLER)!, text: "1 open", color: "#f2a23a" }]);
    expect(healthChoices(input, "findings").find((c) => c.view === "findings")!.on).toBe(true);
    expect(healthViewOf(input.facts, "findings")).toBe("findings");
  });
});

describe("sight Routes of the lens Security", () => {
  it("puts signs on buildings, gathers lambda routes at the gate and never calls unknown open", () => {
    setLocale("en");
    const input = inputOf(example());
    expect(routesMissing(input)).toBeNull();
    expect(securitySightOf("routes")).toBe("routes");
    expect(securitySightOf(undefined)).toBe("entrances");
    const labels = paintRoutes(input).labels!;
    expect(labels.find((l) => l.node === input.byId.get(CONTROLLER))!.text).toMatch(/^GET \/orders\/status/);
    // The routes of lambdas (no building) stand at the city gate, with a place of their own.
    expect(labels.find((l) => l.at)!.text).toMatch(/^GET \/health/);
    expect(routesLegend(input).map((l) => l.text)).toContain("unknown, not open 2");
    const list = routesList(input, (id) => id)!;
    expect(list.rows.find((r) => String(r.cells.route).startsWith("* /ping"))!.shown!.access).toBe("unknown, not open");
    expect(list.rows.find((r) => r.cells.route === "GET /health")!.cells.stated).toBe("on the route");
  });
});

describe("history and bookmarks keep the view of the lens Health", () => {
  it("is part of the view in the lens Health only", () => {
    const base = { select: [], lens: "health" as const, focus: null, camera: { frame: [] }, open: null, marks: [] } as unknown as Parameters<typeof viewOf>[0];
    const a = viewOf({ ...base, healthView: "findings" } as typeof base);
    const b = viewOf({ ...base, healthView: "compiler" } as typeof base);
    expect(a.healthView).toBe("findings");
    expect(sameView(a, b)).toBe(false);
    expect(sameView({ ...a, lens: "overview" }, { ...b, lens: "overview" })).toBe(true);
  });
});

describe("layers of districts and cities", () => {
  const answer = (over: Partial<LayerRulesAnswer> = {}): LayerRulesAnswer => ({
    written: false,
    json: "[]",
    rules: [],
    generated: [{ pattern: "Shop.Web.Billing", matchType: "StartsWith", layer: "Domain" }],
    kept: [
      { rule: { pattern: "Infra", layer: "Infrastructure" }, index: 0, status: "active" },
      { rule: { pattern: "Shop.Web", matchType: "StartsWith", layer: "Presentation" }, index: 2, status: "shadowed" },
      { rule: { pattern: "Legacy", matchType: "Exact", layer: "Domain" }, index: 3, status: "idle" },
    ],
    replaced: [{ rule: { pattern: "Shop.Web.Billing", matchType: "StartsWith", layer: "Application" }, index: 1 }],
    removed: [],
    spills: [{ project: "p:Shop.Tools", namespace: "Shop.Web.Billing", types: 2, layer: "Domain" }],
    conflicts: [],
    refused: [{ node: "~n:p:Shop.Web|", reason: "global" }],
    unreachable: 0,
    unranked: [],
    changed: 5,
    lines: [],
    message: "",
    file: "C:\\src\\Shop.aicb.json",
    ...over,
  });

  it("offers a field per district and city, none for a city of tests", () => {
    setLocale("en");
    const input = inputOf(example());
    const web = layerEditor(input.city, input.byId.get("p:Shop.Web")!, new Map())!;
    expect(web).toMatchObject({ value: "", disabled: false, placeholder: "now: Presentation" });
    expect(layerEditor(input.city, input.byId.get("p:Shop.Tests")!, new Map())).toMatchObject({ disabled: true });
    expect(layerEditor(input.city, input.byId.get(LEDGER)!, new Map())).toBeNull();
    const drafts = new Map([["~n:p:Shop.Web|Shop.Web.Billing", "Domain"], ["p:Shop.Web", " "]]);
    expect(layerEditor(input.city, input.byId.get("~n:p:Shop.Web|Shop.Web.Billing")!, drafts)!.value).toBe("Domain");
    expect(layerPicks(drafts)).toEqual([{ node: "~n:p:Shop.Web|Shop.Web.Billing", layer: "Domain" }, { node: "p:Shop.Web", layer: "" }]);
    expect(layerDraftsLine(drafts, false)).toBe("2 layers not saved yet. 1 empty field removes the rules of its place.");
  });

  it("says what happens to every rule of the file before anything is written", () => {
    setLocale("en");
    const lines = layerPlanLines(answer(), (id) => (id === "p:Shop.Tools" ? "Shop.Tools" : "the global namespace"));
    expect(lines.map((l) => l.text)).toEqual([
      "Written into Shop.aicb.json, beside the solution.",
      "1 rule new, 3 rules of the file kept; 5 types change their layer.",
      "New rules (the first that matches decides):",
      "StartsWith Shop.Web.Billing → Domain",
      "Rules of the file:",
      "Contains Infra → Infrastructure: stays, still decides types",
      "StartsWith Shop.Web.Billing → Application: replaced by a new rule with the same pattern",
      "StartsWith Shop.Web → Presentation: stays, now covered by the new rules",
      "Exact Legacy → Domain: stays, matches no namespace here",
      "Shop.Web.Billing also holds 2 types of Shop.Tools: they get Domain too (a rule names a namespace, never a project).",
      "Not taken: the global namespace (the global namespace)",
    ]);
    expect(lines.filter((l) => l.kind === "warn")).toHaveLength(2);
    setLocale("de");
    expect(layerPlanLines(answer(), (id) => id)[1]!.text).toBe("1 Regel neu, 3 Regeln der Datei bleiben; 5 Typen wechseln die Schicht.");
    setLocale("en");
  });

  it("is honest when it cannot write, and names the file and the call after a write", () => {
    setLocale("en");
    expect(layerBlockedText(answer({ blocked: "tooOld", message: "AICB 0.5.530.215 has no layerRulesJson." }))).toBe(
      "The connected AICB writes no layer rules (that needs AICB 0.5.530.216 or later). It says: AICB 0.5.530.215 has no layerRulesJson.",
    );
    expect(layerPlanLines(answer({ blocked: "foreign" }), (id) => id)).toEqual([{ text: expect.stringMatching(/^Shop\.aicb\.json holds layer rules the provider would refuse/), kind: "warn" }]);
    expect(layerSaveText(answer({ written: true, count: 4 }))).toBe("Layer rules saved: 4 rules. Shop.aicb.json belongs to the solution: put it under version control with the code. The solution is analysed again; the layers come with it.");
    expect(layerSaveText(answer({ call: 'apply_solution_config {"sessionId":"…"}' }))).toBe("Your agent writes the layer rules: the card holds the call, and the agent's next look names it.");
    expect(layerSaveText(answer({ generated: [], replaced: [] }))).toBe("Nothing to write: the drafts change no rule.");
  });

  it("asks the server for the preview and the write and hands the answer on", () => {
    const sent: unknown[] = [];
    const notes: (CodeFactsNote | undefined)[] = [];
    let n = 0;
    const src = new CodeFactsSource((m) => sent.push(m), (p) => `${p}${++n}`, (note) => notes.push(note), () => () => {});
    src.previewLayers([{ node: "p:Shop.Web", layer: "Presentation" }]);
    expect(sent.at(-1)).toEqual({ type: "layerRules.preview", requestId: "l1", picks: [{ node: "p:Shop.Web", layer: "Presentation" }] });
    expect(src.layersPreviewing).toBe(true);
    src.receive({ type: "layerRules", requestId: "l1", answer: answer() });
    expect(src.layerPreview?.changed).toBe(5);
    expect(src.writeLayers([{ node: "p:Shop.Web", layer: "Presentation" }])).toBe(true);
    expect(src.writeLayers([{ node: "p:Shop.Web", layer: "Presentation" }])).toBe(false);
    src.receive({ type: "layerRules", requestId: "l2", answer: answer({ blocked: "tooOld", message: "too old" }) });
    expect(notes.at(-1)).toMatchObject({ kind: "layersWritten" });
    // A write that could not happen keeps its reason beside the drafts.
    expect(src.layerPreview?.blocked).toBe("tooOld");
    expect(src.writeLayers([{ node: "p:Shop.Web", layer: "X" }])).toBe(true);
    src.receive({ type: "error", requestId: "l3", code: "no-model", message: "No model is shown." });
    expect(notes.at(-1)).toEqual({ kind: "layersFailed", message: "No model is shown." });
  });
});
