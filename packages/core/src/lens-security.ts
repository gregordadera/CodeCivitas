/**
 * The data of the lens Security (AICB 0.5.530.211): the entrances of the code
 * from outside (controller actions, endpoints, page handlers, hub methods, MCP tools) and whether a caller must be
 * authorized to use them.
 *
 * An entrance is a method with a routing attribute (`[HttpGet]` and the other verbs, `[AcceptVerbs]`, `[Route]`) or
 * whose entry kind (`usage.entry.kind`) is `action`, `pageHandler`, `hubMethod` or `mcpTool`. Its access is what the
 * provider read from the attributes (`authorization`): `required` (`[Authorize]` on the method or an enclosing type),
 * `anonymous` (`[AllowAnonymous]`, which wins), or `unknown` when no such attribute stands there. Unknown is never
 * open: a base class, a global filter or a fallback policy registered at startup may still require authorization, and
 * the provider does not read those. Without `analyses.attributes` every access is unknown (`attributesRead: false`).
 *
 * With `analyses.routes` (AICB 0.5.530.215) the HTTP routes the provider read come first: a
 * minimal-API route (`MapGet` and the like) carries no attribute, so only the routes find it. Each route with a member
 * makes that member an entrance (`by` holds "route"), with the route's verbs and template, and the access stated at the
 * route (on the method or its type, on the Map call or its group); where the route states none, the attributes decide
 * as before, else unknown. A route with a lambda handler names no member: it is listed in `unplaced`. Entrances from
 * attributes or entry kinds that no route names stay as they were.
 */

import { readAttributes, readAuthorization, readEntry } from "./model-facts.js";
import type { AuthorizationSource, Model } from "./model.js";
import { routeAccess, routesLens, routeText } from "./routes.js";
import { projectOfFile } from "./lens-routes.js";

export type EntranceAccess = "required" | "anonymous" | "unknown";

/** Attributes that make a method an entrance, with the HTTP verb each names. */
export const ENTRANCE_ATTRIBUTES: Readonly<Record<string, string | null>> = {
  HttpGet: "GET",
  HttpPost: "POST",
  HttpPut: "PUT",
  HttpDelete: "DELETE",
  HttpPatch: "PATCH",
  HttpHead: "HEAD",
  HttpOptions: "OPTIONS",
  AcceptVerbs: null,
  Route: null,
};

/** Entry kinds (`usage.entry.kind`) that make a method an entrance. */
export const ENTRANCE_ENTRY_KINDS: readonly string[] = ["action", "pageHandler", "hubMethod", "mcpTool"];

export interface Entrance {
  member: string;
  type: string;
  access: EntranceAccess;
  /** Where the deciding attribute stands, with `required` or `anonymous`. */
  from?: AuthorizationSource;
  /** Why it is an entrance: the routing attributes and the entry kind, as written. */
  by: string[];
  /** HTTP verbs its attributes name, e.g. ["GET"]; empty when none names one. */
  verbs: string[];
  /** The route template when an attribute gives one as a single string, e.g. "api/orders/{id}". */
  route?: string;
  /**
   * With routes read: the access is stated on the Map call (`route`) or its route group (`group`), where no attribute
   * stands (`from` is then absent).
   */
  statedAt?: "route" | "group";
  /** With routes read: every route that leads to it, in one line each ("GET /api/orders/{id}"). */
  routes?: string[];
}

/** A route that names no member (a lambda handler, a handler outside the model), with its access. */
export interface UnplacedEntrance {
  /** "GET /health" (`routeText`). */
  text: string;
  access: EntranceAccess;
  /** Where the access is stated (`route`, `group`, ...), as written. */
  from?: string;
  /** The project its file lies in, or null. */
  project: string | null;
  file?: string;
  line?: number;
}

export interface SecurityLens {
  /** In the order of the members of the model. */
  entrances: Entrance[];
  /** Per type ID with at least one entrance: its entrances per access. */
  byType: Record<string, Record<EntranceAccess, number>>;
  /** Over `entrances` (members); routes without a member are counted in `unplacedTotals`. */
  totals: Record<EntranceAccess, number>;
  /** The model carries the attributes and their authorization (`analyses.attributes`). */
  attributesRead: boolean;
  /** The model carries the HTTP routes (`analyses.routes`); then they decide where they speak. Absent from older data. */
  routesRead?: boolean;
  /** Routes without a member, by text. Present with `routesRead`. */
  unplaced?: UnplacedEntrance[];
  unplacedTotals?: Record<EntranceAccess, number>;
}

/** The lens Security; null when the model carries neither attributes, nor entry kinds, nor routes (it cannot tell an entrance). */
export function securityLens(model: Pick<Model, "members" | "analyses"> & Partial<Pick<Model, "projects">>): SecurityLens | null {
  const attributesRead = !!model.analyses?.attributes;
  const routes = routesLens(model);
  if (!attributesRead && !model.analyses?.usage && !routes) return null;
  /** Per member the routes that lead to it. */
  const routed = new Map<string, NonNullable<ReturnType<typeof routesLens>>["routes"]>();
  for (const r of routes?.routes ?? []) if (r.member) (routed.get(r.member) ?? routed.set(r.member, []).get(r.member)!).push(r);
  const entrances: Entrance[] = [];
  const byType: Record<string, Record<EntranceAccess, number>> = {};
  const totals: Record<EntranceAccess, number> = { required: 0, anonymous: 0, unknown: 0 };
  for (const m of model.members ?? []) {
    const its = routed.get(m.id);
    if (m.kind !== "method" && !its) continue;
    const by: string[] = [];
    const verbs: string[] = [];
    let route: string | undefined;
    for (const a of readAttributes(m.attributes)) {
      if (!Object.prototype.hasOwnProperty.call(ENTRANCE_ATTRIBUTES, a.name)) continue;
      by.push(a.name);
      const verb = ENTRANCE_ATTRIBUTES[a.name];
      if (verb && !verbs.includes(verb)) verbs.push(verb);
      if (route === undefined && a.args !== undefined) route = routeOf(a.args) ?? undefined;
    }
    const entry = readEntry(m.usage);
    if (entry && ENTRANCE_ENTRY_KINDS.includes(entry.kind)) by.push(entry.kind);
    if (its) by.push("route");
    if (by.length === 0) continue;
    const auth = readAuthorization(m.authorization);
    let access: EntranceAccess = auth ? auth.effective : "unknown";
    let from: AuthorizationSource | undefined = auth?.from;
    let statedAt: Entrance["statedAt"];
    if (its) {
      // Per route: the access stated at the route (it read the Map call and its group too), else the attributes, else
      // unknown. The member shows its most open route, as a building shows its most open entrance.
      const rank: Record<EntranceAccess, number> = { anonymous: 0, unknown: 1, required: 2 };
      type Decided = { access: EntranceAccess; from?: AuthorizationSource; statedAt?: Entrance["statedAt"] };
      let best: Decided | null = null as Decided | null;
      for (const r of its) {
        let one: Decided;
        if (r.authorization) {
          const f = r.authorization.from;
          one = { access: routeAccess(r) };
          if (f === "member" || f === "type") one.from = f as AuthorizationSource;
          else if (f === "route" || f === "group") one.statedAt = f as "route" | "group";
        } else one = auth ? { access: auth.effective, ...(auth.from ? { from: auth.from } : {}) } : { access: "unknown" };
        if (best === null || rank[one.access] < rank[best.access]) best = one;
      }
      access = best!.access;
      from = best!.from;
      statedAt = best!.statedAt;
      for (const r of its) for (const v of r.verbs ?? []) if (!verbs.includes(v)) verbs.push(v);
      if (its[0]!.template !== undefined) route = its[0]!.template;
    }
    const e: Entrance = { member: m.id, type: m.type, access, by, verbs };
    if (from) e.from = from;
    if (statedAt) e.statedAt = statedAt;
    if (route !== undefined) e.route = route;
    if (its) e.routes = its.map(routeText);
    entrances.push(e);
    totals[access]++;
    (byType[m.type] ??= { required: 0, anonymous: 0, unknown: 0 })[access]++;
  }
  const out: SecurityLens = { entrances, byType, totals, attributesRead };
  if (routes) {
    out.routesRead = true;
    const unplacedTotals: Record<EntranceAccess, number> = { required: 0, anonymous: 0, unknown: 0 };
    out.unplaced = routes.routes
      .filter((r) => !r.member)
      .map((r): UnplacedEntrance => {
        const u: UnplacedEntrance = { text: routeText(r), access: routeAccess(r), project: r.file && model.projects ? projectOfFile({ projects: model.projects }, r.file) : null };
        if (r.authorization?.from) u.from = r.authorization.from;
        if (r.file) u.file = r.file;
        if (r.line !== undefined) u.line = r.line;
        unplacedTotals[u.access]++;
        return u;
      })
      .sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
    out.unplacedTotals = unplacedTotals;
  }
  return out;
}

/** The route of an attribute's arguments when they start with one string literal ("\"api/x\"", "@\"api/x\"", "Name = ..." not). */
function routeOf(args: string): string | null {
  const m = /^@?"((?:[^"\\]|\\.|"")*)"\s*(,|$)/.exec(args.trim());
  return m ? m[1]!.replace(/""/g, '"') : null;
}
