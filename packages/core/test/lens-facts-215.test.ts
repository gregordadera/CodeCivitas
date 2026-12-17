// Readers and lens data for AICB 0.5.530.215: effects, lifecycle, injection, insights, routes,
// the new source fields, and the head of a model file for a second start.
import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkModel,
  effectsLens,
  effectsOf,
  effectsState,
  effectsText,
  exportIncludeFor,
  implementationText,
  injectionLens,
  insightsInOrder,
  insightsLens,
  insightsOf,
  insightStanding,
  lifecycleCountText,
  lifecycleLens,
  ModelHeadReader,
  modelEvidence,
  parseExportResult,
  readEffectTokens,
  readImplementations,
  readLifecycle,
  readModelHead,
  readRoute,
  registrationsOf,
  routesLens,
  routesOf,
  routeText,
  serviceKeyOf,
  EXPORT_INCLUDE,
  EXPORT_ON_REQUEST,
  EXPORT_PARTS,
  type Model,
} from "../src/index.js";
import { readJson } from "./helpers.js";

const example = () => readJson<Model>("schema/examples/wiring.model.json");
const t = (name: string) => `t:Shop.Web|Shop.Web.${name}`;
const m = (name: string) => `m:Shop.Web|Shop.Web.${name}`;

/** The model without anything the parts of 0.5.530.215 add. */
function without215(model: Model): Model {
  const copy = structuredClone(model);
  for (const k of ["effects", "lifecycle", "injection", "insights", "routes"] as const) delete copy.analyses![k];
  for (const ty of copy.types) for (const k of ["effects", "effectsPropagated", "lifecycle", "insights", "insightsTotal"] as const) delete ty[k];
  for (const x of copy.members ?? []) for (const k of ["effects", "effectsPropagated", "insights", "insightsTotal"] as const) delete x[k];
  for (const e of copy.edges) for (const k of ["implementations", "implementationsTotal", "implementationsPartial"] as const) delete e[k];
  delete copy.source.parts;
  delete copy.source.buildInputs;
  delete copy.source.refactorLimit;
  return copy;
}

describe("the example with the parts of AICB 0.5.530.215", () => {
  it("passes checkModel", () => {
    expect(checkModel(example())).toEqual([]);
  });

  it("asks for effects, lifecycle, injection and routes, insights only on request", () => {
    expect(EXPORT_PARTS).toEqual(expect.arrayContaining(["effects", "lifecycle", "injection", "insights", "routes"]));
    expect(EXPORT_INCLUDE).toEqual(expect.arrayContaining(["effects", "lifecycle", "injection", "routes"]));
    expect(EXPORT_INCLUDE).not.toContain("insights");
    expect(EXPORT_ON_REQUEST).toContain("insights");
    expect(exportIncludeFor({ insights: true }).slice(-1)).toEqual(["insights"]);
    expect(exportIncludeFor({ testedBy: true, diagnostics: true, insights: true }).slice(-3)).toEqual(["testedBy", "diagnostics", "insights"]);
  });

  it("lays out the same city with and without the new parts", () => {
    const city = (model: Model) => JSON.stringify(buildCity(model).city);
    expect(city(example())).toBe(city(without215(example())));
  });

  it("is counted by modelEvidence, and a model without the parts says null for each", () => {
    const e = modelEvidence(example());
    expect(e.effects).toEqual({ members: { analysed: 9, pure: 3 }, types: { analysed: 5, pure: 1 }, unknownTokens: ["telemetry"] });
    expect(e.lifecycle).toEqual({ types: 6 });
    expect(e.injection).toEqual({ verdict: "complete", registrations: 6, bound: 1, partial: 1, injectEdges: 2 });
    expect(e.insights).toEqual({ triage: "read", open: 1, tolerated: 3, resolved: 1, other: 0, nodes: 3 });
    expect(e.routes).toEqual({ total: 6, listed: 5, required: 1, anonymous: 2, unknown: 2 });
    const old = modelEvidence(without215(example()));
    expect([old.effects, old.lifecycle, old.injection, old.insights, old.routes]).toEqual([null, null, null, null, null]);
    const before = modelEvidence(readJson<Model>("schema/examples/cycles.model.json"));
    expect([before.effects, before.lifecycle, before.injection, before.insights, before.routes]).toEqual([null, null, null, null, null]);
  });
});

describe("effects", () => {
  it("keeps verified pure, not analysed and effects apart", () => {
    const model = example();
    const byId = new Map(model.members!.map((x) => [x.id, x]));
    expect(effectsOf(byId.get(m("OrdersController.Status()"))!)).toMatchObject({ state: "pure", tokens: [] });
    expect(effectsOf(byId.get(m("Billing.Invoice.Amount"))!)).toBeNull();
    expect(effectsState(model, byId.get(m("Billing.Invoice.Amount"))!)).toBe("notAnalysed");
    expect(effectsState(without215(model), {})).toBe("unknown");
    expect(effectsOf(byId.get(m("OrdersController.Get(int)"))!)).toEqual({ state: "effects", tokens: ["database", "logging"], direct: ["logging"], propagated: ["database"], unknownTokens: [] });
  });

  it("keeps a token it does not know as written and counts it apart", () => {
    const lens = effectsLens(example())!;
    const cancel = lens.byMember[m("OrdersController.Cancel(int)")]!;
    expect(cancel.direct).toEqual(["messaging", "telemetry"]);
    expect(cancel.unknownTokens).toEqual(["telemetry"]);
    expect(lens.unknownTokens).toEqual(["telemetry"]);
    expect(Object.keys(lens.members.byToken)).toEqual(["io", "network", "database", "serialization", "logging", "cache", "messaging", "unknown", "telemetry"]);
    expect(lens.members.byToken.database).toEqual({ direct: 2, propagated: 3 });
    expect(lens.members).toMatchObject({ analysed: 9, pure: 3, notAnalysed: 1 });
    expect(lens.providerCounts!.telemetry).toEqual({ direct: 1, propagated: 0 });
    expect(lens.byType[t("Billing.Payment")]!.state).toBe("pure");
    expect(lens.byType[t("Billing.ILedger")]).toBeUndefined();
  });

  it("reads foreign values as not analysed, never as pure", () => {
    expect(readEffectTokens([])).toEqual([]);
    expect(readEffectTokens(undefined)).toBeNull();
    expect(readEffectTokens([1, 2])).toBeNull();
    expect(readEffectTokens(["io", 5, "io", "Bad Token"])).toEqual(["io"]);
    expect(effectsOf({ effects: ["io"], effectsPropagated: ["io", "network"] })!.propagated).toEqual(["io"]);
    expect(effectsLens(without215(example()))).toBeNull();
  });

  it("says it in one line", () => {
    expect(effectsText(null)).toBe("not analysed");
    expect(effectsText(effectsOf({ effects: [] }))).toBe("pure");
    expect(effectsText(effectsOf({ effects: ["database", "logging"], effectsPropagated: ["database"] }))).toBe("logging; through calls: database");
    expect(effectsText(effectsOf({ effects: ["io"], effectsPropagated: ["io"] }))).toBe("through calls: io");
  });
});

describe("lifecycle", () => {
  it("keeps a measured none (total 0) apart from not known", () => {
    const l = lifecycleLens(example())!;
    expect(l.cap).toBe(2);
    const orders = l.byType[t("OrdersController")]!;
    expect(orders.createdBy).toEqual({ ids: [], total: 0, capped: false });
    expect(lifecycleCountText(orders.createdBy)).toBe("none");
    expect(l.byType["t:Shop.Tests|Shop.Tests.OrdersTests"]).toBeUndefined();
    expect(l.notKnown).toBe(1);
    expect(readLifecycle({ createdBy: ["m:a"] })!.providedBy).toEqual({ ids: [], total: null, capped: false });
    expect(lifecycleCountText({ ids: [], total: null, capped: false })).toBe("not known");
    expect(readLifecycle({})).toBeNull();
    expect(readLifecycle("x")).toBeNull();
  });

  it("names a capped bucket and the types nothing makes", () => {
    const l = lifecycleLens(example())!;
    const invoice = l.byType[t("Billing.Invoice")]!;
    expect(invoice.createdBy).toMatchObject({ total: 12, capped: true });
    expect(lifecycleCountText(invoice.createdBy)).toBe("2 of 12");
    // Ledger: concrete, referenced, and created by no code: the container makes it. Interfaces are never listed.
    expect(l.neverMade).toEqual([t("Billing.Ledger"), t("OrdersController")]);
    expect(l.typesWith).toEqual({ createdBy: 2, providedBy: 1, injectedInto: 2, referencedBy: 6 });
    // A total below the IDs listed is foreign: never fewer than listed.
    expect(readLifecycle({ createdBy: ["m:a", "m:b"], createdByTotal: 1 })!.createdBy.total).toBe(2);
  });
});

describe("injection", () => {
  it("groups the registrations per service and implementation, tests included", () => {
    const j = injectionLens(example())!;
    expect(j.verdict).toBe("complete");
    expect(j.registrations).toHaveLength(6);
    expect(registrationsOf(j, t("Billing.ILedger"))!.map((r) => [r.implementationName, r.lifetime, r.test ?? false])).toEqual([
      ["Ledger", "scoped", false],
      ["FakeLedger", "transient", true],
    ]);
    expect(registrationsOf(j, "IMessageBus")!.map((r) => r.implementationName)).toEqual(["InMemoryBus"]);
    expect(j.byImplementation[t("Billing.Ledger")]).toEqual([0]);
    expect(j.tests).toBe(1);
    // A lifetime the reader does not know is kept as written.
    expect(j.lifetimes).toEqual({ singleton: 2, scoped: 1, transient: 1, dynamic: 1, pooled: 1 });
    expect(serviceKeyOf({ serviceForm: "dynamic" })).toBe("form:dynamic");
    expect(implementationText(j.registrations![1]!)).toBe("a factory");
    expect(implementationText(j.registrations![0]!, (id) => (id === t("Billing.Ledger") ? "Ledger (class)" : undefined))).toBe("Ledger (class)");
    expect(implementationText(j.registrations![4]!)).toBe("computed at runtime");
    expect(j.registrations![2]!.key).toBe("utc");
  });

  it("keeps bound, partial and not known inject edges apart", () => {
    const j = injectionLens(example())!;
    expect(j.edges[`${t("OrdersController")}|${t("Billing.ILedger")}`]).toEqual({ ids: [t("Billing.Ledger")], total: 1, partial: false });
    expect(j.edges[`${t("Billing.Payment")}|${t("Billing.IClock")}`]).toEqual({ ids: [], total: 0, partial: true });
    expect(j.injectEdges).toEqual({ total: 2, bound: 1, partial: 1, notKnown: 0 });
    expect(readImplementations({ implementations: ["t:a"], implementationsTotal: 25 })).toEqual({ ids: ["t:a"], total: 25, partial: false });
    expect(readImplementations({})).toBeNull();
  });

  it("knows nothing with notRun, and keeps a verdict it does not know", () => {
    const model = example();
    model.analyses!.injection = { ...model.analyses!.injection!, verdict: "notRun", reason: "No live solution." };
    const j = injectionLens(model)!;
    expect(j).toMatchObject({ verdict: "notRun", verdictKnown: true, registrations: null, reason: "No live solution." });
    expect(j.injectEdges).toEqual({ total: 2, bound: 0, partial: 0, notKnown: 2 });
    expect(registrationsOf(j, t("Billing.ILedger"))).toBeNull();
    model.analyses!.injection = { version: 1, verdict: "sampled", registrations: [{ serviceName: "X" }, { lifetime: "scoped" }] };
    expect(injectionLens(model)).toMatchObject({ verdict: "sampled", verdictKnown: false, registrations: [{ serviceName: "X" }] });
    model.analyses!.injection = { version: 1 };
    expect(injectionLens(model)).toMatchObject({ verdict: "unstated", verdictKnown: false, registrations: [] });
  });
});

describe("insights", () => {
  it("keeps open lines apart from tolerated, resolved and unknown states", () => {
    expect(["open", "inProgress", "suppressed", "dismissed", "resolved", "snoozed"].map(insightStanding)).toEqual(["open", "open", "tolerated", "tolerated", "resolved", "other"]);
    const lens = insightsLens(example())!;
    const orders = lens.byType[t("OrdersController")]!;
    expect(orders).toMatchObject({ total: 2, capped: false, open: 1, tolerated: 1, worstOpen: "warning" });
    expect(orders.items[0]!.member).toBe("Get");
    const invoice = lens.byType[t("Billing.Invoice")]!;
    expect(invoice).toMatchObject({ total: 12, capped: true, open: 0, tolerated: 1, resolved: 1, worstOpen: null });
    expect(insightsInOrder(invoice).tolerated.map((i) => i.producer)).toEqual(["quality-large-classes"]);
    expect(lens.listed).toEqual({ open: 1, tolerated: 3, resolved: 1, other: 0 });
    expect(lens.beyondLists).toBe(10);
    expect(lens.byProducer["async-missing-suffix"]).toEqual({ open: 0, tolerated: 2, resolved: 0, other: 0 });
    expect(lens).toMatchObject({ triage: "read", profile: "Default", thresholds: { longMethodLoc: 50, largeClassMembers: 25 }, unplaced: 1 });
    expect(lens.producers.map((p) => p.id)).toEqual(["quality-long-methods", "quality-large-classes"]);
  });

  it("keeps a state it does not know, and drops lines without producer or text", () => {
    const n = insightsOf({ insights: [{ producer: "p", severity: "warning", state: "snoozed", text: "x" }, { severity: "info", state: "open", text: "y" }, { producer: "q", severity: "info", state: "open" }] })!;
    expect(n.items).toHaveLength(1);
    expect(n).toMatchObject({ other: 1, open: 0, worstOpen: null });
    expect(insightsOf({})).toBeNull();
    expect(insightsLens(without215(example()))).toBeNull();
  });
});

describe("routes", () => {
  it("places routes on their action and controller, lambdas by file and line", () => {
    const r = routesLens(example())!;
    expect(r).toMatchObject({ total: 6, capped: true, minimalApiVerdict: "read", conventionalActions: 0 });
    expect(routesOf(r, m("OrdersController.Get(int)")).map(routeText)).toEqual(["GET /orders/{id}"]);
    expect(routesOf(r, t("OrdersController"))).toHaveLength(3);
    expect(r.unplaced.map((i) => routeText(r.routes[i]!))).toEqual(["GET /health", "* /ping (prefix may be missing)"]);
    expect(r.bySource).toEqual({ controller: 3, minimalApi: 2 });
  });

  it("reads an absent authorization as unknown, never as open", () => {
    const r = routesLens(example())!;
    expect(r.byAccess).toEqual({ required: 1, anonymous: 2, unknown: 2 });
    const cancel = routesOf(r, m("OrdersController.Cancel(int)"))[0]!;
    expect(cancel.authorization).toBeUndefined();
    expect(routeText(cancel)).toBe("POST \u2039Routes.Cancel\u203a");
  });

  it("keeps sources, handlers and authorization sources it does not know, and drops foreign values", () => {
    expect(readRoute({ source: "grpc", template: "/x", handler: "service", authorization: { effective: "required", from: "endpointFilter" } })).toEqual({ source: "grpc", template: "/x", handler: "service", authorization: { effective: "required", from: "endpointFilter" } });
    expect(readRoute({ source: "controller", authorization: { effective: "maybe" }, line: 0, verbs: [] })).toEqual({ source: "controller" });
    expect(readRoute({ template: "/x" })).toBeNull();
    expect(routesLens(without215(example()))).toBeNull();
  });
});

describe("export result and the head of a model file", () => {
  it("takes an unchanged answer before loading without counts, nothing else without them", () => {
    const answer = { outputPath: "C:/m.json", schema: "codecivitas.model/0.1", revision: "v2:A", warnings: [], parts: ["members"], unchanged: true, loaded: false };
    expect(parseExportResult(JSON.stringify(answer))).toMatchObject({ unchanged: true, loaded: false, countsUnknown: true, counts: { projects: 0, types: 0, members: 0, edges: 0 } });
    expect(() => parseExportResult(JSON.stringify({ ...answer, unchanged: undefined }))).toThrow(/counts/);
    expect(parseExportResult(JSON.stringify({ ...answer, counts: { projects: 1, types: 2, members: 3, edges: 4 } })).countsUnknown).toBeUndefined();
  });

  it("reads the head piece by piece, whatever the cut", () => {
    const text = '\uFEFF{ "schema" : "codecivitas.model/0.1", "projects": [{"id":"p:A","name":"a \\" ] }"}], "source": { "provider":"aicb", "files": [{"path":"x\\\\y \\"}\\" [.cs","hash":"00"}], "revision" : "v2:AB", "parts":["members","memberEdges"], "refactorLimit": 50, "buildInputs":"b1:00ff", "extra": {"deep":[[1,{"a":"}"}]]}, "analyzedAt": "2026-11-28T00:00:00Z" }, "types": [';
    const want = { schema: "codecivitas.model/0.1", source: { provider: "aicb", revision: "v2:AB", parts: ["members", "memberEdges"], refactorLimit: 50, buildInputs: "b1:00ff", analyzedAt: "2026-11-28T00:00:00Z" } };
    expect(readModelHead(text)).toEqual(want);
    for (const size of [1, 2, 3, 7, 64]) {
      const r = new ModelHeadReader();
      let done = false;
      for (let i = 0; i < text.length && !done; i += size) done = r.write(text.slice(i, i + size));
      expect(done).toBe(true);
      expect(r.head()).toEqual(want);
    }
  });

  it("reads the version of the mapping, an integer from 1, and nothing else in its place", () => {
    const head = (value: string) => readModelHead(`{"schema":"codecivitas.model/0.1","source":{"provider":"ecmascope","mappingVersion":${value},"revision":"r"}}`);
    expect(head("2")!.source).toEqual({ provider: "ecmascope", mappingVersion: 2, revision: "r" });
    for (const v of ["0", "1.5", '"2"', "[1]", "-1"]) expect(head(v)!.source).toEqual({ provider: "ecmascope", revision: "r" });
  });

  it("finds no head in what is no model, a cut text, or a source that is no object", () => {
    expect(readModelHead("[]")).toBeNull();
    expect(readModelHead('{"schema":"codecivitas.model/0.1"}')).toBeNull();
    expect(readModelHead('{"schema":"codecivitas.model/0.1","source":{"revision":"v2:A"')).toBeNull();
    expect(readModelHead('{"source":"x"}')).toBeNull();
    expect(readModelHead('{"source":{"parts":"members","refactorLimit":-1,"revision":7}}')).toEqual({ source: {} });
  });
});
