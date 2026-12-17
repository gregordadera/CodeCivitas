/**
 * Readers and lens data for HTTP routes (`include: ["routes"]`, AICB 0.5.530.215): the addresses a service answers
 * at (controller actions, minimal-API Map calls, the route handlers of other frameworks) with verbs, template, the
 * member and type they lead to, and the authorization stated at the route. The calls that reach them from other code
 * are `http-calls.ts`; the two are linked in `http-links.ts`.
 *
 * Reader rules:
 * - an absent `authorization` is not stated, which does not mean open (a fallback policy, a filter or a base class are
 *   not read): the access reads `unknown`, never `anonymous`;
 * - without `template` the route's text is the source expression (`templateExpression`); `prefixKnown: false` says a
 *   group prefix may be missing;
 * - a minimal-API route with a lambda handler names no member and no type: it stands by its file and line;
 * - sources, handlers and authorization sources a reader does not know are kept as written;
 * - `operationId` is the ID of the route in the API description, `name` the name the framework gives it: only the
 *   first is ever compared with a call.
 * Pure functions; the model is never changed.
 */

import { AUTHORIZATION_EFFECTS, type Model, type Route, type RouteAuthorization } from "./model.js";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const WORD = /^[a-z][a-zA-Z0-9]*$/;

/** A route's authorization, or null when absent or foreign (an unknown effect is foreign: it cannot be shown as either). */
export function readRouteAuthorization(raw: unknown): RouteAuthorization | null {
  if (!isObject(raw) || !(AUTHORIZATION_EFFECTS as readonly unknown[]).includes(raw.effective)) return null;
  const out: RouteAuthorization = { effective: raw.effective as RouteAuthorization["effective"] };
  if (typeof raw.from === "string" && WORD.test(raw.from)) out.from = raw.from;
  return out;
}

/** One route as written; null without a source word. */
export function readRoute(raw: unknown): Route | null {
  if (!isObject(raw) || typeof raw.source !== "string" || !WORD.test(raw.source)) return null;
  const r: Route = { source: raw.source };
  if (Array.isArray(raw.verbs)) {
    const verbs = raw.verbs.filter(isText);
    if (verbs.length > 0) r.verbs = verbs;
  }
  for (const k of ["template", "templateExpression", "operationId", "name", "member", "type", "file"] as const) if (isText(raw[k])) r[k] = raw[k];
  if (typeof raw.prefixKnown === "boolean") r.prefixKnown = raw.prefixKnown;
  if (isCount(raw.line) && raw.line >= 1) r.line = raw.line;
  if (typeof raw.handler === "string" && WORD.test(raw.handler)) r.handler = raw.handler;
  const auth = readRouteAuthorization(raw.authorization);
  if (auth) r.authorization = auth;
  return r;
}

/** Who may call a route: stated `required` or `anonymous`, or `unknown` when nothing states it. */
export type RouteAccess = "required" | "anonymous" | "unknown";

export const routeAccess = (r: Route): RouteAccess => r.authorization?.effective ?? "unknown";

export interface RoutesLens {
  /** As listed (at most `cap`). */
  routes: Route[];
  /** Every route, also those beyond the list; never fewer than listed. */
  total: number;
  /** The list holds fewer than `total`. */
  capped: boolean;
  /** Per type ID (the controller) and member ID (the action or handler method): indices into `routes`. */
  byType: Record<string, number[]>;
  byMember: Record<string, number[]>;
  /** Routes that name no member (a lambda handler, a handler outside the model): indices into `routes`. */
  unplaced: number[];
  /** Listed routes per source and per access. */
  bySource: Record<string, number>;
  byAccess: Record<RouteAccess, number>;
  /** `read`, `notRun` (only controller routes are listed), as written, or null when the model does not say. */
  minimalApiVerdict: string | null;
  /** Public controller methods without a template: reached through conventional routing only (not listed). */
  conventionalActions: number | null;
}

/** The lens data of routes; null without `analyses.routes`. */
export function routesLens(model: Pick<Model, "analyses">): RoutesLens | null {
  const a = model.analyses?.routes;
  if (!isObject(a) || !isCount(a.version) || a.version < 1) return null;
  const routes: Route[] = [];
  for (const raw of Array.isArray(a.items) ? a.items : []) {
    const r = readRoute(raw);
    if (r) routes.push(r);
  }
  const total = isCount(a.total) && a.total >= routes.length ? a.total : routes.length;
  const out: RoutesLens = {
    routes,
    total,
    capped: total > routes.length,
    byType: {},
    byMember: {},
    unplaced: [],
    bySource: {},
    byAccess: { required: 0, anonymous: 0, unknown: 0 },
    minimalApiVerdict: typeof a.minimalApiVerdict === "string" && WORD.test(a.minimalApiVerdict) ? a.minimalApiVerdict : null,
    conventionalActions: isCount(a.conventionalActions) ? a.conventionalActions : null,
  };
  routes.forEach((r, i) => {
    if (r.type) (out.byType[r.type] ??= []).push(i);
    if (r.member) (out.byMember[r.member] ??= []).push(i);
    else out.unplaced.push(i);
    out.bySource[r.source] = (out.bySource[r.source] ?? 0) + 1;
    out.byAccess[routeAccess(r)]++;
  });
  return out;
}

/** The routes of a type or member; [] when none. */
export function routesOf(lens: RoutesLens, id: string): Route[] {
  return (lens.byMember[id] ?? lens.byType[id] ?? []).map((i) => lens.routes[i]!);
}

/**
 * "GET /api/orders/{id}", "GET, POST /x", "* /health", "GET ‹BaseRoute + "/x"›" (no constant), "/x (prefix may be
 * missing)": a route in one line. Without verbs, the template alone.
 */
export function routeText(r: Route): string {
  const verbs = r.verbs?.join(", ");
  const where = r.template ?? (r.templateExpression ? `‹${r.templateExpression}›` : "‹template not known›");
  const prefix = r.prefixKnown === false ? " (prefix may be missing)" : "";
  return `${verbs ? `${verbs} ` : ""}${where}${prefix}`;
}
