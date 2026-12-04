/**
 * Simulated parts of AICB 0.5.530.215 for a generated model: side effects, lifecycles, the
 * container's registrations with the implementations behind inject edges, insight findings and HTTP routes. So the
 * readers and the lenses built on them can be tried on a city of any size without AICB.
 *
 * - Effects by layer and position: infrastructure touches the database (and every fifth method the file system), hosts
 *   the network and logging, tests something no rule knows (`unknown`); the core is mostly pure. A method also carries
 *   what the methods it calls cause themselves (one call deep: a simulation, not AICB's closure). Properties, fields and
 *   events are not analysed (no `effects`), as AICB leaves out members without a body. Each token that arrives through a
 *   call names its step (`effectsVia`, AICB 0.5.530.221): the first callee by ID that causes it.
 * - Lifecycles from the relations: referenced by every type with a relation to it, injected into by the `from` side of
 *   inject edges, created by the methods that call one of its constructors. Nothing is provided (`providedByTotal: 0`).
 * - One registration per injected type: an implementation that inherits it, else the type itself; every seventh
 *   through a factory, which leaves its inject edges partial. Lifetimes by position; tests register a stub.
 * - Insights: complex methods (complexity 8 and more) and large classes (more than 12 members); every fifth line
 *   suppressed, every seventh dismissed.
 * - Routes: on the first public method of each type in an Api or Web project, every second required, every fifth
 *   anonymous, the others not stated; and two minimal-API routes with a lambda handler in the host's Program.cs.
 *
 * Deterministic: chosen by position, no random stream. Only fields are added; nothing else of the model changes.
 */

import type { Edge, Insight, Member, Model, Registration, Route, TypeNode } from "@codecivitas/core";

const CAP = 10;
export const SAMPLE_WIRING_LIMIT = "Simulated by the sample generator: chosen by layer and position, not read from code.";

const layerOf = (projectName: string): string => projectName.split(".").pop() ?? "";
const analysable = (m: Member) => m.kind === "method" || m.kind === "constructor" || m.kind === "operator";
const capped = (ids: string[]) => ids.slice(0, CAP);

/** Adds the five parts to a generated model, in place. */
export function simulateWiring(model: Model): void {
  const projectName = new Map(model.projects.map((p) => [p.id, p.name]));
  const isTest = new Map(model.projects.map((p) => [p.id, p.isTest]));
  const typeOf = new Map(model.types.map((t) => [t.id, t]));
  const members = model.members ?? [];
  const membersOf = new Map<string, Member[]>();
  for (const m of members) (membersOf.get(m.type) ?? membersOf.set(m.type, []).get(m.type)!).push(m);
  const layer = (t: TypeNode) => (isTest.get(t.project) ? "Tests" : layerOf(projectName.get(t.project) ?? ""));

  // Effects: own tokens by layer and position, then one call deep.
  const own = new Map<string, string[]>();
  members.forEach((m, i) => {
    if (!analysable(m)) return;
    const t = typeOf.get(m.type);
    if (!t) return;
    const tokens: string[] = [];
    switch (layer(t)) {
      case "Infrastructure":
        if (i % 2 === 0) tokens.push("database");
        if (i % 5 === 0) tokens.push("io");
        if (i % 9 === 0) tokens.push("cache");
        break;
      case "Api":
      case "Web":
        if (i % 3 === 0) tokens.push("network");
        if (i % 2 === 0) tokens.push("logging");
        break;
      case "Worker":
        if (i % 2 === 0) tokens.push("messaging");
        break;
      case "Tests":
        tokens.push("unknown");
        break;
      default:
        if (i % 11 === 0) tokens.push("logging");
        if (i % 13 === 0) tokens.push("serialization");
    }
    own.set(m.id, tokens);
  });
  /** Per member the tokens its callees cause, each with the step it arrives through. */
  const reached = new Map<string, Map<string, string>>();
  for (const e of model.memberEdges ?? []) {
    if (e.kind !== "call" || !own.has(e.from)) continue;
    for (const token of own.get(e.to) ?? []) {
      const steps = reached.get(e.from) ?? reached.set(e.from, new Map()).get(e.from)!;
      const step = steps.get(token);
      if (step === undefined || e.to < step) steps.set(token, e.to);
    }
  }
  const counts: Record<string, { direct: number; propagated: number }> = {};
  let analysed = 0;
  let pure = 0;
  for (const m of members) {
    const mine = own.get(m.id);
    if (!mine) continue;
    const through = [...(reached.get(m.id)?.keys() ?? [])].filter((x) => !mine.includes(x)).sort();
    m.effects = [...mine, ...through];
    if (through.length > 0) {
      m.effectsPropagated = through;
      m.effectsVia = Object.fromEntries(through.map((x) => [x, reached.get(m.id)!.get(x)!]));
    }
    analysed++;
    if (m.effects.length === 0) pure++;
    for (const x of mine) (counts[x] ??= { direct: 0, propagated: 0 }).direct++;
    for (const x of through) (counts[x] ??= { direct: 0, propagated: 0 }).propagated++;
  }
  let typesAnalysed = 0;
  let typesPure = 0;
  for (const t of model.types) {
    const carrying = (membersOf.get(t.id) ?? []).filter((m) => m.effects);
    if (carrying.length === 0) continue;
    const direct = new Set(carrying.flatMap((m) => m.effects!.filter((x) => !(m.effectsPropagated ?? []).includes(x))));
    const all = [...new Set(carrying.flatMap((m) => m.effects!))];
    t.effects = all;
    const through = all.filter((x) => !direct.has(x));
    if (through.length > 0) t.effectsPropagated = through;
    typesAnalysed++;
    if (all.length === 0) typesPure++;
  }

  // Lifecycles from the relations.
  const referencedBy = new Map<string, Set<string>>();
  const injectedInto = new Map<string, Set<string>>();
  for (const e of model.edges) {
    if (e.from === e.to || e.docCrefOnly) continue;
    (referencedBy.get(e.to) ?? referencedBy.set(e.to, new Set()).get(e.to)!).add(e.from);
    if (e.kind === "inject") (injectedInto.get(e.to) ?? injectedInto.set(e.to, new Set()).get(e.to)!).add(e.from);
  }
  const ctorType = new Map(members.filter((m) => m.kind === "constructor").map((m) => [m.id, m.type]));
  const createdBy = new Map<string, Set<string>>();
  for (const e of model.memberEdges ?? []) {
    const target = e.kind === "call" ? ctorType.get(e.to) : undefined;
    if (target) (createdBy.get(target) ?? createdBy.set(target, new Set()).get(target)!).add(e.from);
  }
  const typesWith = { createdBy: 0, providedBy: 0, injectedInto: 0, referencedBy: 0 };
  for (const t of model.types) {
    const bucket = (map: Map<string, Set<string>>, name: keyof typeof typesWith) => {
      const ids = [...(map.get(t.id) ?? [])].sort();
      if (ids.length > 0) typesWith[name]++;
      return ids;
    };
    const made = bucket(createdBy, "createdBy");
    const injected = bucket(injectedInto, "injectedInto");
    const refs = bucket(referencedBy, "referencedBy");
    t.lifecycle = {
      ...(made.length > 0 ? { createdBy: capped(made) } : {}),
      createdByTotal: made.length,
      providedByTotal: 0,
      ...(injected.length > 0 ? { injectedInto: capped(injected) } : {}),
      injectedIntoTotal: injected.length,
      ...(refs.length > 0 ? { referencedBy: capped(refs) } : {}),
      referencedByTotal: refs.length,
    };
  }

  // The container: one registration per injected type.
  const implementer = new Map<string, string>();
  for (const e of model.edges) if (e.kind === "inherit" && !implementer.has(e.to)) implementer.set(e.to, e.from);
  const host = model.projects.find((p) => !p.isTest && /\.(Api|Web|Worker)$/.test(p.name)) ?? model.projects.find((p) => !p.isTest);
  const test = model.projects.find((p) => p.isTest);
  const registrations: Registration[] = [];
  const bound = new Map<string, { impl?: string; partial: boolean }>();
  const lifetimes = ["singleton", "scoped", "transient"] as const;
  [...injectedInto.keys()].sort().forEach((service, i) => {
    const t = typeOf.get(service);
    if (!t || !host) return;
    const line = 10 + registrations.length;
    const where = { file: `${host.name}/Program.cs`, line, project: host.id, declaringMethod: "Program.Main" };
    if (i % 7 === 6) {
      registrations.push({ service, serviceName: t.name, implementationForm: "factory", lifetime: "singleton", ...where, note: "factory" });
      bound.set(service, { partial: true });
      return;
    }
    const impl = implementer.get(service) ?? service;
    registrations.push({ service, serviceName: t.name, implementation: impl, implementationName: typeOf.get(impl)?.name ?? t.name, lifetime: lifetimes[i % 3]!, ...where });
    bound.set(service, { impl, partial: false });
    if (test && i % 5 === 0) registrations.push({ service, serviceName: t.name, implementationName: `Fake${t.name}`, lifetime: "transient", file: `${test.name}/Setup.cs`, line: 5 + i, project: test.id, test: true });
  });
  let enriched = 0;
  let partial = 0;
  let injectEdges = 0;
  for (const e of model.edges as Edge[]) {
    if (e.kind !== "inject") continue;
    injectEdges++;
    const b = bound.get(e.to);
    if (!b) continue;
    enriched++;
    if (b.impl) e.implementations = [b.impl];
    if (b.partial) {
      e.implementationsPartial = true;
      partial++;
    }
  }

  // Insights on complex methods and large classes.
  let line = 0;
  let onMembers = 0;
  let onTypes = 0;
  const byState: Record<string, number> = { open: 0, suppressed: 0, dismissed: 0 };
  const state = () => {
    line++;
    const s = line % 5 === 0 ? "suppressed" : line % 7 === 0 ? "dismissed" : "open";
    byState[s]!++;
    return s;
  };
  for (const m of members) {
    if ((m.complexity ?? 0) < 8) continue;
    const t = typeOf.get(m.type);
    m.insights = [{ producer: "quality-complexity-hotspots", severity: "warning", state: state(), text: `${t?.name ?? ""}.${m.name}: complexity ${m.complexity}` }];
    onMembers++;
  }
  for (const t of model.types) {
    const n = (membersOf.get(t.id) ?? []).length;
    if (n <= 12) continue;
    const lines: Insight[] = [{ producer: "quality-large-classes", severity: "info", state: state(), text: `${t.name}: ${n} members` }];
    t.insights = lines;
    onTypes++;
  }

  // Routes on the first public method of each type in an Api or Web project.
  const items: Route[] = [];
  let k = 0;
  for (const t of model.types) {
    if (!/\.(Api|Web)$/.test(projectName.get(t.project) ?? "") || isTest.get(t.project)) continue;
    const action = (membersOf.get(t.id) ?? []).find((m) => m.kind === "method" && m.access === "public");
    if (!action) continue;
    k++;
    const route: Route = { source: "controller", verbs: [k % 3 === 0 ? "POST" : "GET"], template: `/${t.name.replace(/<.*$/, "").toLowerCase()}/${action.name.toLowerCase()}`, member: action.id, type: t.id, file: t.files[0]?.path ?? "", line: action.start };
    if (!route.file) delete route.file;
    if (k % 5 === 0) route.authorization = { effective: "anonymous", from: "member" };
    else if (k % 2 === 0) route.authorization = { effective: "required", from: "type" };
    items.push(route);
  }
  // Two minimal-API routes with a lambda handler in the host's Program.cs: no member, no type, so
  // they are gathered at their city; one states anonymous access on the route, the other states nothing.
  let minimalApi = 0;
  if (host) {
    const dir = host.path.includes("/") ? host.path.slice(0, host.path.lastIndexOf("/") + 1) : "";
    const file = `${dir}Program.cs`;
    items.push({ source: "minimalApi", verbs: ["GET"], template: "/health", handler: "lambda", file, line: 40, authorization: { effective: "anonymous", from: "route" } });
    items.push({ source: "minimalApi", verbs: ["GET"], template: "/api/status", handler: "lambda", file, line: 41 });
    minimalApi = 2;
  }

  model.analyses ??= {};
  model.analyses.effects = {
    version: 1,
    vocabulary: ["io", "network", "database", "serialization", "logging", "cache", "messaging", "unknown"].map((token) => ({ token })),
    members: { analysed, pure, notAnalysed: members.length - analysed },
    types: { analysed: typesAnalysed, pure: typesPure },
    counts,
    limits: [SAMPLE_WIRING_LIMIT],
  };
  model.analyses.lifecycle = { version: 1, cap: CAP, types: model.types.length, typesWith, limits: [SAMPLE_WIRING_LIMIT] };
  model.analyses.injection = {
    version: 1,
    verdict: "complete",
    registrationCount: registrations.length,
    testRegistrations: registrations.filter((r) => r.test).length,
    services: bound.size,
    injectEdges,
    injectEdgesEnriched: enriched,
    injectEdgesPartial: partial,
    registrations,
    limits: [SAMPLE_WIRING_LIMIT],
  };
  model.analyses.insights = { version: 1, triage: "read", onTypes, onMembers, cappedNodes: 0, byState, limits: [SAMPLE_WIRING_LIMIT] };
  model.analyses.routes = { version: 1, total: items.length, controller: items.length - minimalApi, minimalApi, minimalApiVerdict: "read", handlersNotMembers: minimalApi, cap: 2000, items, limits: [SAMPLE_WIRING_LIMIT] };
}
