// Lens logic for the parts of AICB 0.5.530.215: Effects, Wiring, Findings, Routes and the
// entrances of Security from the routes. The boundaries are the point: not analysed is never pure, an unknown access is
// never open, a relation without implementations is never unbound, a line in a state nobody knows is never open.
import { describe, expect, it } from "vitest";
import {
  captiveHintText,
  containerCardLine,
  effectStage,
  effectStageCounts,
  effectsCardLine,
  effectsFacts,
  effectTrail,
  effectWaysFor,
  findingLinesOf,
  findingsCardLine,
  findingsFacts,
  gateLine,
  gatesInOrder,
  lensFacts215,
  madeCardLine,
  mostOpenAccess,
  projectOfFile,
  registrationRows,
  routesFacts,
  routesSummaryLine,
  securityLens,
  wiringFacts,
  type Edge,
  type Member,
  type Model,
  type TypeNode,
} from "../src/index.js";
import { readJson } from "./helpers.js";

type T = Partial<TypeNode> & { id: string };
type M = Partial<Member> & { id: string; type: string };

function model(parts: { types: T[]; members?: M[]; edges?: Partial<Edge>[]; memberEdges?: Partial<Edge>[]; analyses?: Record<string, unknown>; projects?: Model["projects"] }): Model {
  const projects = parts.projects ?? [
    { id: "p:Shop", name: "Shop", path: "src/Shop/Shop.csproj", folder: null, isTest: false, analyzed: true },
    { id: "p:Shop.Tests", name: "Shop.Tests", path: "test/Shop.Tests/Shop.Tests.csproj", folder: null, isTest: true, analyzed: true },
  ];
  return {
    schema: "codecivitas.model/0.1",
    source: { provider: "test", providerVersion: "0", solution: "Shop.sln", analyzedAt: "2026-11-28T00:00:00Z" },
    projects,
    types: parts.types.map((t) => ({ project: "p:Shop", ns: "Shop", name: t.id, qualifiedName: t.id, kind: "class", access: "public", outer: null, generated: false, files: [], metrics: { loc: 1 }, ...t })),
    members: (parts.members ?? []).map((m) => ({ name: m.id, kind: "method", access: "public", file: null, start: 1, end: 2, loc: 1, ...m })),
    edges: (parts.edges ?? []).map((e) => ({ count: 1, kind: "call", ...e })),
    ...(parts.memberEdges ? { memberEdges: parts.memberEdges.map((e) => ({ count: 1, kind: "call", ...e })) } : {}),
    analyses: parts.analyses ?? {},
  } as unknown as Model;
}

const FX = { effects: { version: 1, limits: ["Reflection is not followed."] } };

describe("Effects", () => {
  const m = () =>
    model({
      types: [
        { id: "Repo", effects: ["database", "logging"] },
        { id: "Service", effects: ["database", "logging"], effectsPropagated: ["database", "logging"] },
        { id: "Ui", effects: ["database", "logging", "unknown"], effectsPropagated: ["database", "logging"] },
        { id: "Calc", effects: [] },
        { id: "Dto" },
        { id: "Odd", effects: ["unknown"] },
        { id: "Bus", effects: ["telemetry"] },
        { id: "IRepo", kind: "interface" },
      ],
      members: [
        { id: "Repo.Save", type: "Repo", effects: ["database", "logging"] },
        { id: "IRepo.Save", type: "IRepo", implements: undefined },
        { id: "Repo.Save2", type: "Repo", effects: ["database"], implements: ["IRepo.Save"] },
        { id: "Service.Run", type: "Service", effects: ["database", "logging"], effectsPropagated: ["database", "logging"] },
        { id: "Service.Via", type: "Service", effects: ["database"], effectsPropagated: ["database"] },
        { id: "Ui.Click", type: "Ui", effects: ["database", "logging", "unknown"], effectsPropagated: ["database", "logging"] },
        { id: "Calc.Add", type: "Calc", effects: [] },
        { id: "Calc.Field", type: "Calc", kind: "field" },
        { id: "Dto.Name", type: "Dto", kind: "property" },
      ],
      memberEdges: [
        { from: "Ui.Click", to: "Service.Run" },
        { from: "Service.Run", to: "Repo.Save" },
        { from: "Service.Via", to: "IRepo.Save" },
        { from: "Calc.Add", to: "Repo.Save", kind: "use" },
      ],
      analyses: FX,
    });

  it("keeps not analysed apart from pure, and unknown in a stage of its own", () => {
    const f = effectsFacts(m())!;
    expect(effectStage(f.byType.Calc ?? null)).toEqual({ stage: "pure", token: null });
    expect(effectStage(f.byType.Dto ?? null)).toEqual({ stage: "notAnalysed", token: null });
    expect(f.byType.Dto).toBeUndefined();
    expect(effectStage(f.byType.Odd ?? null)).toEqual({ stage: "unclassified", token: "unknown" });
    expect(effectStage(f.byType.Repo!)).toEqual({ stage: "direct", token: "database" });
    expect(effectStage(f.byType.Service!)).toEqual({ stage: "throughCalls", token: "database" });
    // A known token leads before unknown, also through calls.
    expect(effectStage(f.byType.Ui!)).toEqual({ stage: "throughCalls", token: "database" });
    // A foreign token is kept and leads like a known one, after the heavy ones.
    expect(effectStage(f.byType.Bus!)).toEqual({ stage: "direct", token: "telemetry" });
    expect(f.tokens.find((r) => r.token === "telemetry")).toMatchObject({ known: false, types: { direct: 1, through: 0 } });
    expect(f.analysedTypes).toBe(6);
    expect(f.notAnalysedTypes).toBe(2);
    expect(f.pureTypes).toBe(1);
    expect(f.limits).toEqual(["Reflection is not followed."]);
  });

  it("shows the street lamps: logging lit, analysed ones without it dark, not analysed hatched, pure clear", () => {
    const mm = m();
    const f = effectsFacts(mm)!;
    expect(effectStage(f.byType.Repo!, "logging").stage).toBe("direct");
    expect(effectStage(f.byType.Service!, "logging").stage).toBe("throughCalls");
    expect(effectStage(f.byType.Odd!, "logging").stage).toBe("without");
    expect(effectStage(f.byType.Calc!, "logging").stage).toBe("pure");
    expect(effectStage(null, "logging").stage).toBe("notAnalysed");
    expect(effectStageCounts(mm, f, "logging")).toEqual({ direct: 1, throughCalls: 2, unclassified: 0, without: 2, pure: 1, notAnalysed: 2 });
    expect(effectStage(f.byType.Ui!, "unknown").stage).toBe("unclassified");
  });

  it("counts the members of a building and says it in a card line", () => {
    const f = effectsFacts(m())!;
    expect(f.byType.Calc!.members).toEqual({ analysed: 1, pure: 1, notAnalysed: 1 });
    expect(effectsCardLine(f.byType.Calc!)).toBe("Effects: pure, touches nothing outside. Members: 1 analysed (1 pure), 1 not analysed.");
    expect(effectsCardLine(f.byType.Service!)).toMatch(/^Effects: only through calls: database, logging\./);
    expect(effectsCardLine(null)).toMatch(/not analysed/);
  });

  it("draws the ways from where a token arrives through calls to where it is caused, over member calls", () => {
    const f = effectsFacts(m())!;
    expect(f.waysFrom).toBe("memberCalls");
    expect(f.ways).toEqual([
      { from: "Service", to: "Repo", tokens: ["database", "logging"], calls: 1 },
      { from: "Ui", to: "Service", tokens: ["database", "logging"], calls: 1 },
    ]);
    // Calc.Add uses Repo.Save but is pure: nothing travels that way. Via calls an interface member: not analysed, no way.
    expect(effectWaysFor(f, "logging")).toHaveLength(2);
    expect(f.sources[0]).toEqual({ type: "Repo", direct: ["database", "logging"], feeds: 1 });
  });

  it("falls back to the type relations without member relations", () => {
    const mm = model({ types: [{ id: "A", effects: ["io"], effectsPropagated: ["io"] }, { id: "B", effects: ["io"] }], edges: [{ from: "A", to: "B", count: 3 }], analyses: FX });
    const f = effectsFacts(mm)!;
    expect(f.waysFrom).toBe("typeCalls");
    expect(f.ways).toEqual([{ from: "A", to: "B", tokens: ["io"], calls: 3 }]);
  });

  it("follows a token to where it is caused, through an interface to its implementation", () => {
    const mm = m();
    expect(effectTrail(mm, "Ui.Click", "database")).toEqual([["Ui.Click", "Service.Run", "Repo.Save"]]);
    expect(effectTrail(mm, "Service.Via", "database")).toEqual([["Service.Via", "IRepo.Save", "Repo.Save2"]]);
    // Not through calls (own), not carried, not analysed: no trail.
    expect(effectTrail(mm, "Repo.Save", "database")).toEqual([]);
    expect(effectTrail(mm, "Calc.Add", "database")).toEqual([]);
    expect(effectTrail(mm, "Dto.Name", "database")).toEqual([]);
  });

  it("has no lens without the analysis: never a pure city", () => {
    const mm = model({ types: [{ id: "A", effects: [] }] });
    expect(effectsFacts(mm)).toBeNull();
    expect(lensFacts215(mm).effects).toBeNull();
  });
});

const REG = (r: Record<string, unknown>) => r;

describe("Wiring", () => {
  const base = (injection: Record<string, unknown>, lifecycle = true) =>
    model({
      types: [
        { id: "Cache", lifecycle: { createdBy: [], createdByTotal: 0, providedBy: [], providedByTotal: 0, injectedInto: ["Api"], injectedIntoTotal: 1, referencedBy: ["Api"], referencedByTotal: 1 } },
        { id: "Db", lifecycle: { createdByTotal: 0, providedByTotal: 0, injectedIntoTotal: 1, injectedInto: ["Cache"], referencedByTotal: 117, referencedBy: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] } },
        { id: "IDb", kind: "interface" },
        { id: "Api", lifecycle: { createdBy: ["Program.Main"], createdByTotal: 1 } },
        { id: "Clock" },
        { id: "Helper", lifecycle: { createdByTotal: 0, providedByTotal: 0, injectedIntoTotal: 0, referencedByTotal: 4, referencedBy: ["Api"] } },
        { id: "ILogger", kind: "interface" },
      ],
      edges: [
        { from: "Cache", to: "IDb", kind: "inject", implementations: ["Db"] },
        { from: "Api", to: "Cache", kind: "inject" },
        { from: "Api", to: "ILogger", kind: "inject" },
        { from: "Api", to: "IDb", kind: "inject", implementationsPartial: true },
      ],
      analyses: { injection: { version: 1, ...injection }, ...(lifecycle ? { lifecycle: { version: 1, cap: 10 } } : {}) },
    });
  const regs = [
    REG({ service: "IDb", implementation: "Db", lifetime: "scoped", file: "src/Program.cs", line: 12 }),
    REG({ service: "Cache", implementation: "Cache", lifetime: "singleton", file: "src/Program.cs", line: 13 }),
    REG({ service: "IDb", implementation: "Clock", lifetime: "singleton", test: true }),
  ];

  it("colours by lifetime, keeps test registrations apart, and never calls a relation without implementations unbound", () => {
    const f = wiringFacts(base({ verdict: "complete", registrations: regs }))!;
    expect(f.byType.Db!.container).toBe("scoped");
    expect(f.byType.Cache!.container).toBe("singleton");
    expect(f.byType.IDb!.container).toBe("scoped");
    expect(f.byType.ILogger!.container).toBe("injectedNotKnown");
    expect(f.byType.Clock!.inTests).toEqual([2]);
    expect(f.byType.Clock!.container).toBe("none");
    expect(f.lifetimes).toEqual({ production: { scoped: 1, singleton: 1 }, tests: { singleton: 1 } });
    expect(f.ways.map((w) => [w.from, w.service, w.state, w.implementations])).toEqual([
      ["Cache", "IDb", "bound", ["Db"]],
      ["Api", "Cache", "notKnown", []],
      ["Api", "ILogger", "notKnown", []],
      ["Api", "IDb", "partial", []],
    ]);
    expect(f.waysCounts).toEqual({ bound: 1, partial: 1, notKnown: 2 });
    expect(containerCardLine(f, "ILogger")).toMatch(/not unbound/);
    expect(containerCardLine(f, "Db")).toBe("Container: registered scoped (src/Program.cs:12).");
  });

  it("gives the captive dependency hint only when it follows for sure", () => {
    const f = wiringFacts(base({ verdict: "complete", registrations: regs }))!;
    expect(f.hints).toEqual([{ kind: "scopedInSingleton", consumer: "Cache", service: "IDb", consumerRegistrations: [1], serviceRegistrations: [0] }]);
    expect(captiveHintText(f.hints[0]!)).toMatch(/^Cache is registered singleton but takes IDb, which is registered scoped/);
    // A key, a second lifetime of the service, a factory for the consumer, a dynamic lifetime: no hint.
    const keyed = [{ ...regs[0], key: "main" }, regs[1], regs[2]];
    expect(wiringFacts(base({ verdict: "complete", registrations: keyed }))!.hints).toEqual([]);
    const mixed = [...regs, REG({ service: "IDb", implementation: "Db", lifetime: "transient" })];
    expect(wiringFacts(base({ verdict: "complete", registrations: mixed }))!.hints).toEqual([]);
    const factory = [regs[0], REG({ service: "Cache", implementationForm: "factory", lifetime: "singleton" }), regs[2]];
    expect(wiringFacts(base({ verdict: "complete", registrations: factory }))!.hints).toEqual([]);
    const dynamic = [{ ...regs[0], lifetime: "dynamic" }, regs[1]];
    expect(wiringFacts(base({ verdict: "complete", registrations: dynamic }))!.hints).toEqual([]);
  });

  it("knows nothing with notRun: not none, no hint", () => {
    const f = wiringFacts(base({ verdict: "notRun", reason: "recalled session" }))!;
    expect(f.registrations).toBeNull();
    expect(Object.values(f.byType).every((t) => t.container === "notKnown")).toBe(true);
    expect(f.containerCounts).toEqual({ notKnown: 7 });
    expect(f.hints).toEqual([]);
    expect(f.waysCounts.notKnown).toBe(4);
    expect(containerCardLine(f, "Db")).toMatch(/not known, not none/);
  });

  it("says who makes a type: created, provided, injected, never made, not known", () => {
    const f = wiringFacts(base({ verdict: "complete", registrations: regs }))!;
    expect(f.byType.Api!.made).toBe("created");
    expect(f.byType.Cache!.made).toBe("injected");
    expect(f.byType.Helper!.made).toBe("neverMade");
    expect(f.byType.Clock!.made).toBe("notKnown");
    expect(madeCardLine(f.byType.Db!.lifecycle)).toBe("Made: created by none, provided by none, injected into 1, referenced by 10 of 117.");
    expect(madeCardLine(f.byType.Api!.lifecycle)).toBe("Made: created by 1, provided by not known, injected into not known, referenced by not known.");
    expect(madeCardLine(undefined)).toMatch(/not known/);
    const wire = lensFacts215(base({ verdict: "complete", registrations: regs })).wiring!;
    expect(wire.byType.Db!.counts).toEqual([0, 0, 1, 117]);
    expect(wire.byType.Api!.counts).toEqual([1, null, null, null]);
    expect(JSON.stringify(wire)).not.toContain('"referencedBy"');
  });

  it("lists registrations production first, then tests", () => {
    const f = wiringFacts(base({ verdict: "complete", registrations: regs }))!;
    expect(registrationRows(f).map((r) => [r.service, r.implementation, r.lifetime, r.test, r.where ?? null])).toEqual([
      ["Cache", "Cache", "singleton", false, "src/Program.cs:13"],
      ["IDb", "Db", "scoped", false, "src/Program.cs:12"],
      ["IDb", "Clock", "singleton", true, null],
    ]);
  });

  it("has no lens without both parts", () => {
    expect(wiringFacts(model({ types: [{ id: "A" }] }))).toBeNull();
  });
});

describe("Findings", () => {
  const line = (state: string, severity = "warning", producer = "quality-long-methods") => ({ producer, severity, state, text: `${state} line` });
  const m = (triage = "read") =>
    model({
      types: [
        { id: "Open", insights: [line("open", "warning"), line("dismissed")] },
        { id: "Work", insights: [line("inProgress", "critical")] },
        { id: "Tolerated", insights: [line("suppressed"), line("dismissed")], insightsTotal: 5 },
        { id: "Done", insights: [line("resolved")] },
        { id: "Odd", insights: [line("snoozed")] },
        { id: "Floors" },
        { id: "Clean" },
      ],
      members: [{ id: "Floors.Run", type: "Floors", insights: [line("open", "info", "async-missing-suffix")] }],
      analyses: { insights: { version: 1, triage, producers: [{ id: "quality-long-methods", title: "Methods longer than 50 lines" }] } },
    });

  it("marks open, greys tolerated, keeps resolved apart, and never reads an unknown state as open", () => {
    const f = findingsFacts(m())!;
    expect(f.byType.Open).toMatchObject({ stage: "open", worst: "warning", open: 1, tolerated: 1 });
    expect(f.byType.Work).toMatchObject({ stage: "open", worst: "critical" });
    expect(f.byType.Tolerated).toMatchObject({ stage: "tolerated", worst: null, beyond: 3 });
    expect(f.byType.Done!.stage).toBe("resolved");
    expect(f.byType.Odd).toMatchObject({ stage: "other", open: 0, other: 1 });
    expect(f.byType.Floors).toMatchObject({ stage: "open", worst: "info", members: ["Floors.Run"] });
    expect(f.byType.Clean).toBeUndefined();
    expect(f.counts).toEqual({ open: 3, other: 1, tolerated: 1, resolved: 1 });
    expect(f.open.map((r) => r.node)).toEqual(["Work", "Open", "Floors.Run"]);
    expect(f.tolerated).toHaveLength(3);
    expect(f.triageNote).toBeNull();
    expect(f.producers[0]).toMatchObject({ id: "quality-long-methods", title: "Methods longer than 50 lines", open: 2 });
    expect(findingsCardLine(f.byType.Tolerated)).toBe("Findings: 2 tolerated; 3 more lines not listed.");
    expect(findingsCardLine(f.byType.Odd)).toBe("Findings: 1 in a state not known.");
  });

  it("says honestly that every line is open when no triage was read", () => {
    const f = findingsFacts(m("notRead"))!;
    expect(f.triage).toBe("notRead");
    expect(f.triageNote).toMatch(/every line counts as open because nobody's decisions were read/);
  });

  it("lists a node's lines by standing for a card", () => {
    const mm = m();
    const lines = findingLinesOf(mm.types.find((t) => t.id === "Tolerated")!);
    expect(lines.tolerated).toHaveLength(2);
    expect(lines.open).toHaveLength(0);
    expect(lines.beyond).toBe(3);
  });
});

describe("Routes and the entrances of Security", () => {
  const route = (r: Record<string, unknown>) => r;
  const m = (routes: Record<string, unknown>[], extra: Partial<Parameters<typeof model>[0]> = {}) =>
    model({
      projects: [
        { id: "p:Api", name: "Api", path: "src/Api/Api.csproj", folder: null, isTest: false, analyzed: true },
        { id: "p:Web", name: "Web", path: "src/Web/Web.csproj", folder: null, isTest: false, analyzed: true },
      ],
      types: [{ id: "OrdersController", project: "p:Web" }, { id: "Endpoints", project: "p:Api" }],
      members: [
        { id: "OrdersController.Get", type: "OrdersController", attributes: [{ name: "HttpGet" }], authorization: { effective: "required", from: "type" } },
        { id: "OrdersController.Old", type: "OrdersController", attributes: [{ name: "HttpPost" }] },
        { id: "Endpoints.List", type: "Endpoints" },
        { id: "Endpoints.Admin", type: "Endpoints" },
      ],
      analyses: { attributes: { version: 1 }, routes: { version: 1, items: routes, total: routes.length } },
      ...extra,
    });
  const items = [
    route({ source: "controller", verbs: ["GET"], template: "/orders/{id}", member: "OrdersController.Get", type: "OrdersController", authorization: { effective: "required", from: "type" } }),
    route({ source: "minimalApi", verbs: ["GET"], template: "/items", member: "Endpoints.List", type: "Endpoints", handler: "method" }),
    route({ source: "minimalApi", verbs: ["POST"], template: "/admin", member: "Endpoints.Admin", type: "Endpoints", handler: "method", authorization: { effective: "required", from: "group" } }),
    route({ source: "minimalApi", verbs: ["GET"], template: "/health", handler: "lambda", file: "src/Api/Program.cs", line: 20, authorization: { effective: "anonymous", from: "route" } }),
    route({ source: "minimalApi", verbs: ["GET"], templateExpression: "Base + \"/x\"", handler: "lambda", file: "src/Api/Program.cs", line: 21, prefixKnown: false }),
  ];

  it("shows gates with their access; nothing stated is unknown, never open", () => {
    const f = routesFacts(m(items))!;
    expect(f.gates.map((g) => [g.text, g.access])).toEqual([
      ["GET /orders/{id}", "required"],
      ["GET /items", "unknown"],
      ["POST /admin", "required"],
      ["GET /health", "anonymous"],
      ['GET ‹Base + "/x"› (prefix may be missing)', "unknown"],
    ]);
    expect(f.byType).toEqual({ OrdersController: [0], Endpoints: [1, 2] });
    expect(f.unplaced).toEqual([{ project: "p:Api", gates: [3, 4] }]);
    expect(gatesInOrder(f).map((g) => g.index)).toEqual([3, 1, 4, 0, 2]);
    expect(gateLine(f.gates[2]!)).toBe("POST /admin · sign-in required (on the route group)");
    expect(gateLine(f.gates[1]!)).toBe("GET /items · access unknown (not stated, not open)");
    expect(mostOpenAccess(["required", "unknown"])).toBe("unknown");
    expect(mostOpenAccess([])).toBeNull();
    expect(routesSummaryLine(f)).toMatch(/2 require a sign-in, 1 allow anonymous callers, 2 state nothing \(unknown, not open\); 2 with a lambda handler/);
  });

  it("stands a minimal-API method handler on its type, which AICB names for controllers only", () => {
    const f = routesFacts(
      m([
        route({ source: "minimalApi", verbs: ["GET"], template: "/items", member: "Endpoints.List", handler: "method" }),
        // A handler the model does not list as a member stands at its city, like a lambda.
        route({ source: "minimalApi", verbs: ["GET"], template: "/gone", member: "Endpoints.Gone", handler: "method", file: "src/Api/Program.cs", line: 3 }),
      ]),
    )!;
    expect(f.gates[0]!.type).toBe("Endpoints");
    expect(f.byType).toEqual({ Endpoints: [0] });
    expect(f.byMember).toEqual({ "Endpoints.List": [0], "Endpoints.Gone": [1] });
    expect(f.unplaced).toEqual([{ project: "p:Api", gates: [1] }]);
  });

  it("finds minimal-API entrances the attributes cannot show, and gathers lambda routes by project", () => {
    const s = securityLens(m(items))!;
    expect(s.routesRead).toBe(true);
    const by = Object.fromEntries(s.entrances.map((e) => [e.member, e]));
    expect(by["Endpoints.List"]).toMatchObject({ access: "unknown", by: ["route"], verbs: ["GET"], route: "/items", routes: ["GET /items"] });
    expect(by["Endpoints.Admin"]).toMatchObject({ access: "required", statedAt: "group" });
    expect(by["Endpoints.Admin"]!.from).toBeUndefined();
    expect(by["OrdersController.Get"]).toMatchObject({ access: "required", from: "type", by: ["HttpGet", "route"] });
    // An entrance by its attribute that no route names stays as it was.
    expect(by["OrdersController.Old"]).toMatchObject({ access: "unknown", by: ["HttpPost"] });
    expect(s.totals).toEqual({ required: 2, anonymous: 0, unknown: 2 });
    expect(s.unplaced!.map((u) => [u.text, u.access, u.project])).toEqual([
      ["GET /health", "anonymous", "p:Api"],
      ['GET ‹Base + "/x"› (prefix may be missing)', "unknown", "p:Api"],
    ]);
    expect(s.unplacedTotals).toEqual({ required: 0, anonymous: 1, unknown: 1 });
  });

  it("takes the attributes where a route states nothing, and shows the most open route of a member", () => {
    const two = [
      route({ source: "controller", verbs: ["GET"], template: "/a", member: "OrdersController.Get", type: "OrdersController" }),
      route({ source: "controller", verbs: ["GET"], template: "/b", member: "OrdersController.Get", type: "OrdersController", authorization: { effective: "anonymous", from: "member" } }),
    ];
    const s = securityLens(m(two))!;
    expect(s.entrances.find((e) => e.member === "OrdersController.Get")).toMatchObject({ access: "anonymous", from: "member", routes: ["GET /a", "GET /b"] });
    const one = securityLens(m([two[0]!]))!;
    expect(one.entrances.find((e) => e.member === "OrdersController.Get")).toMatchObject({ access: "required", from: "type" });
  });

  it("finds the project of a file by the deepest directory", () => {
    const mm = model({ types: [], projects: [{ id: "p:A", name: "A", path: "src/A.csproj", folder: null, isTest: false, analyzed: true }, { id: "p:B", name: "B", path: "src/B/B.csproj", folder: null, isTest: false, analyzed: true }] });
    expect(projectOfFile(mm, "src\\B\\Program.cs")).toBe("p:B");
    expect(projectOfFile(mm, "src/Other.cs")).toBe("p:A");
    expect(projectOfFile(mm, "tools/x.cs")).toBeNull();
  });

  it("reads the example: routes, registrations, findings and effects together", () => {
    const ex = readJson<Model>("schema/examples/wiring.model.json");
    const all = lensFacts215(ex);
    expect(all.effects).not.toBeNull();
    expect(all.wiring).not.toBeNull();
    expect(all.routes!.gates.length).toBeGreaterThan(0);
    const s = securityLens(ex)!;
    expect(s.routesRead).toBe(true);
    expect(s.entrances.filter((e) => e.by.includes("route")).length).toBe(all.routes!.gates.filter((g) => g.member).length);
    for (const e of s.entrances) if (e.by.includes("route")) expect(e.routes!.length).toBeGreaterThan(0);
  });
});
