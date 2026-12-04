/**
 * The data of the sight Routes of the lens Security (AICB 0.5.530.215): the
 * HTTP routes of the solution as gates on their buildings ("GET /api/orders/{id}" on the controller, on the floor of
 * the action) with the access stated at the route: `required`, `anonymous`, or `unknown` when nothing states it, which
 * is never open (a fallback policy, a filter or a base class are not read).
 *
 * A minimal-API route with a lambda handler names no member and no type: it is gathered by the project its file lies
 * in (`unplaced`), so the city still shows the gate. Pure functions on the model and the reader (`routes.ts`).
 */

import { ordinal } from "./lens-cycles.js";
import type { Model, Route } from "./model.js";
import { routeAccess, routesLens, routeText, type RouteAccess, type RoutesLens } from "./routes.js";

/** One gate: a route as the city shows it. */
export interface RouteGate {
  /** Index into the provider's list. */
  index: number;
  /** "GET /api/orders/{id}", "‹BaseRoute + "/x"›", "/x (prefix may be missing)". */
  text: string;
  access: RouteAccess;
  /** Where the access is stated: member, type, route, group, as written. */
  from?: string;
  source: string;
  handler?: string;
  member?: string;
  type?: string;
  file?: string;
  line?: number;
}

/** Routes without a type (a lambda handler, a handler outside the model), by the project their file lies in. */
export interface UnplacedGates {
  /** Project ID, or null when the file lies in no project of the model (or is not named). */
  project: string | null;
  /** Indices into `gates`. */
  gates: number[];
}

export interface RoutesFacts {
  gates: RouteGate[];
  /** Per type and member ID: indices into `gates`. */
  byType: Record<string, number[]>;
  byMember: Record<string, number[]>;
  unplaced: UnplacedGates[];
  /** Every route, also those beyond the provider's list; `capped` when it lists fewer. */
  total: number;
  capped: boolean;
  byAccess: Record<RouteAccess, number>;
  bySource: Record<string, number>;
  /** `notRun`: minimal-API routes were not read (only controller routes are listed). */
  minimalApiVerdict: string | null;
  conventionalActions: number | null;
}

/** The access a building shows: its most open gate (anonymous, then unknown, then required); null without one. */
export function mostOpenAccess(accesses: Iterable<RouteAccess>): RouteAccess | null {
  let best: RouteAccess | null = null;
  const rank: Record<RouteAccess, number> = { anonymous: 0, unknown: 1, required: 2 };
  for (const a of accesses) if (best === null || rank[a] < rank[best]) best = a;
  return best;
}

/**
 * The project a file of the solution lies in: the project whose directory holds it, the deepest one when several do.
 * Paths are relative to the solution directory, with either slash; case does not matter.
 */
export function projectOfFile(model: Pick<Model, "projects">, file: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
  const f = norm(file);
  let best: string | null = null;
  let length = -1;
  for (const p of model.projects) {
    const slash = norm(p.path).lastIndexOf("/");
    const dir = slash < 0 ? "" : norm(p.path).slice(0, slash + 1);
    if (dir === "" || !f.startsWith(dir) || dir.length <= length) continue;
    best = p.id;
    length = dir.length;
  }
  return best;
}

const cache = new WeakMap<object, RoutesFacts | null>();

/**
 * The lens data of Routes; null without `analyses.routes`. Kept per model.
 *
 * AICB names the type for a controller action only; a minimal-API route with a method handler names the method alone,
 * so its type comes from the model's members (else the route would stand nowhere in the city). A route whose type stays
 * unknown is gathered by the project its file lies in, like a lambda.
 */
export function routesFacts(model: Pick<Model, "projects" | "analyses" | "members">, lens: RoutesLens | null = null): RoutesFacts | null {
  if (cache.has(model)) return cache.get(model)!;
  const r = lens ?? routesLens(model);
  if (!r) {
    cache.set(model, null);
    return null;
  }
  const gates = r.routes.map((route, index) => gateOf(route, index));
  const unnamed = new Set(gates.filter((g) => !g.type && g.member).map((g) => g.member!));
  if (unnamed.size > 0) {
    const typeOf = new Map<string, string>();
    for (const member of model.members ?? []) if (unnamed.has(member.id)) typeOf.set(member.id, member.type);
    for (const g of gates) {
      const type = !g.type && g.member ? typeOf.get(g.member) : undefined;
      if (type !== undefined) g.type = type;
    }
  }
  const byType: Record<string, number[]> = {};
  const byMember: Record<string, number[]> = {};
  const unplaced = new Map<string | null, number[]>();
  for (const g of gates) {
    if (g.type) (byType[g.type] ??= []).push(g.index);
    if (g.member) (byMember[g.member] ??= []).push(g.index);
    if (!g.type) {
      const project = g.file ? projectOfFile(model, g.file) : null;
      (unplaced.get(project) ?? unplaced.set(project, []).get(project)!).push(g.index);
    }
  }
  const out: RoutesFacts = {
    gates,
    byType,
    byMember,
    unplaced: [...unplaced].map(([project, ids]) => ({ project, gates: ids.sort((a, b) => ordinal(gates[a]!.text, gates[b]!.text) || a - b) })).sort((a, b) => ordinal(a.project ?? "￿", b.project ?? "￿")),
    total: r.total,
    capped: r.capped,
    byAccess: r.byAccess,
    bySource: r.bySource,
    minimalApiVerdict: r.minimalApiVerdict,
    conventionalActions: r.conventionalActions,
  };
  cache.set(model, out);
  return out;
}

function gateOf(route: Route, index: number): RouteGate {
  const g: RouteGate = { index, text: routeText(route), access: routeAccess(route), source: route.source };
  if (route.authorization?.from) g.from = route.authorization.from;
  for (const k of ["handler", "member", "type", "file"] as const) if (route[k] !== undefined) g[k] = route[k];
  if (route.line !== undefined) g.line = route.line;
  return g;
}

/** Gates in the order a list shows them: most open first, then by text. */
export function gatesInOrder(facts: RoutesFacts): RouteGate[] {
  const rank: Record<RouteAccess, number> = { anonymous: 0, unknown: 1, required: 2 };
  return [...facts.gates].sort((a, b) => rank[a.access] - rank[b.access] || ordinal(a.text, b.text) || a.index - b.index);
}

/** "GET /api/orders/{id} · sign-in required (on the route group)": a gate in one line, for a card or `look`. */
export function gateLine(g: RouteGate): string {
  const access = g.access === "required" ? "sign-in required" : g.access === "anonymous" ? "open (anonymous allowed)" : "access unknown (not stated, not open)";
  const from = g.access !== "unknown" && g.from ? ` (${FROM_WORDS[g.from] ?? `from ${g.from}`})` : "";
  return `${g.text} · ${access}${from}`;
}

const FROM_WORDS: Record<string, string> = {
  member: "on the method",
  type: "on its type",
  route: "on the route",
  group: "on the route group",
};

/** The line `look` says once for the model. */
export function routesSummaryLine(f: RoutesFacts): string {
  const a = f.byAccess;
  const sources = Object.entries(f.bySource).map(([s, n]) => `${n.toLocaleString("en-US")} ${s === "minimalApi" ? "minimal API" : s}`).join(", ");
  const lambda = f.unplaced.reduce((n, u) => n + u.gates.length, 0);
  const notRun = f.minimalApiVerdict === "notRun" ? " Minimal-API routes were not read: only controller routes are listed." : "";
  if (f.gates.length === 0) return `HTTP routes: none${f.conventionalActions ? ` with a template (${f.conventionalActions.toLocaleString("en-US")} controller methods reached by conventional routing only)` : ""}.${notRun}`;
  return `HTTP routes: ${f.total.toLocaleString("en-US")}${f.capped ? ` (${f.gates.length.toLocaleString("en-US")} listed)` : ""} (${sources}); ${a.required.toLocaleString("en-US")} require a sign-in, ${a.anonymous.toLocaleString("en-US")} allow anonymous callers, ${a.unknown.toLocaleString("en-US")} state nothing (unknown, not open)${lambda > 0 ? `; ${lambda.toLocaleString("en-US")} with a lambda handler, shown at their city` : ""}.${notRun}`;
}
