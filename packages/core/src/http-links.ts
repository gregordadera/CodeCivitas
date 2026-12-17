/**
 * Which outgoing HTTP call reaches which route: derived from two analyses, the routes of one model (`routes.ts`) and
 * the calls of another (`http-calls.ts`). No provider knows the other side; the link is this reader's conclusion and
 * is graded by what it rests on:
 *
 * - **fact**: the call stands in a generated client and names the `operationId` exactly one route carries;
 * - **derived**: verb and path are constants on both sides and fit exactly one route. Drawn as uncertain;
 * - a route name that equals something is no link, and is never compared;
 * - a call that fits several routes equally well is **ambiguous**: no link.
 *
 * Until this has run, nothing is known about the relation of two models: `deriveHttpLinks` answers `null` where one
 * of the two analyses is missing, which reads "not examined", never "independent".
 *
 * Placeholders are compared in a normal form (`normalizeHttpPath`): providers write a placeholder the way the code
 * does (`{id}`, `{id:int}`, `:id`, `[id]`, `${id}`), and all of them mean "one segment, any value" here.
 *
 * Pure functions: no window, no world, nothing stored; the models are never changed.
 */

import { httpCallsOf } from "./http-calls.js";
import type { HttpCall, Model, Route } from "./model.js";
import { routesLens } from "./routes.js";

/** One segment of a path in the normal form. */
export type HttpPathSegment =
  /** Constant text, lower case. */
  | { kind: "literal"; text: string }
  /** A placeholder that fills the segment. `optional`: the segment may be missing (`{id?}`, `:id?`). */
  | { kind: "param"; optional: boolean }
  /** Constant text with placeholders inside (`report-{id}.pdf`): the text lower case, `MIXED_SLOT` for each placeholder. */
  | { kind: "mixed"; text: string }
  /** A placeholder that takes the rest of the path, also nothing (`{*rest}`, `[...rest]`, `*`). */
  | { kind: "rest" };

/** What stands for a placeholder inside the text of a `mixed` segment. */
export const MIXED_SLOT = "\u0001";

export interface HttpPathForm {
  segments: HttpPathSegment[];
  /** The text began with a placeholder before its first slash (`${base}/orders`): a base address that is not known. */
  openFront: boolean;
}

/** The end of a placeholder that begins at `start` with `open` ("${" or "{"): the index after its closing brace. */
function placeholderEnd(text: string, start: number, open: string): number {
  let depth = 0;
  for (let i = start + open.length - 1; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i + 1;
  }
  return text.length;
}

type Part = { text: string; placeholder: boolean };

/**
 * A path as its segments, the same for every notation of placeholders:
 * scheme and host fall away, a placeholder before the first slash is an unknown base (`openFront`), query and fragment
 * fall away, empty segments fall away (a leading, a trailing, a doubled slash), constant text is lower case.
 */
export function normalizeHttpPath(text: string): HttpPathForm {
  const rest = text.trim().replace(/^(?:[a-zA-Z][a-zA-Z0-9+.-]*:)?\/\/[^/?#]*/, "");
  const rooted = rest.startsWith("/") || rest !== text.trim();
  // The parts of each segment: constant text and placeholders in braces, cut at the slashes outside placeholders.
  const segments: Part[][] = [[]];
  const push = (part: Part) => {
    const here = segments[segments.length - 1]!;
    const last = here[here.length - 1];
    if (last && !last.placeholder && !part.placeholder) last.text += part.text;
    else here.push(part);
  };
  for (let i = 0; i < rest.length; ) {
    const c = rest[i]!;
    const open = c === "$" && rest[i + 1] === "{" ? "${" : c === "{" ? "{" : null;
    if (open) {
      const end = placeholderEnd(rest, i, open);
      push({ text: rest.slice(i, end), placeholder: true });
      i = end;
    } else if (c === "/") {
      segments.push([]);
      i++;
    } else if (c === "#" || (c === "?" && !optionalMark(rest, i, segments[segments.length - 1]!))) {
      // The query or the fragment: no part of the path.
      break;
    } else {
      push({ text: c, placeholder: false });
      i++;
    }
  }
  let filled = segments.filter((parts) => parts.length > 0);
  // A placeholder where the address begins stands for the base address, whatever it holds.
  const openFront = !rooted && filled.length > 0 && filled[0]!.length === 1 && filled[0]![0]!.placeholder;
  if (openFront) filled = filled.slice(1);
  return { segments: filled.map(segmentOf), openFront };
}

/** A `?` that marks the parameter before it as optional (`/users/:id?`), not the start of a query. */
function optionalMark(text: string, at: number, segment: readonly Part[]): boolean {
  const next = text[at + 1];
  return (next === undefined || next === "/") && segment.length === 1 && !segment[0]!.placeholder && segment[0]!.text.startsWith(":");
}

function segmentOf(parts: readonly Part[]): HttpPathSegment {
  if (parts.length === 1) {
    const { text, placeholder } = parts[0]!;
    if (placeholder) {
      if (text.startsWith("$")) return { kind: "param", optional: false };
      const inner = text.slice(1, -1).trim();
      if (inner.startsWith("*")) return { kind: "rest" };
      return { kind: "param", optional: inner.endsWith("?") || (inner.includes("=") && !inner.includes("(")) };
    }
    if (text === "*" || text === "**") return { kind: "rest" };
    if (text.startsWith(":") && text.length > 1) {
      if (text.endsWith("*") || text.endsWith("+")) return { kind: "rest" };
      return { kind: "param", optional: text.endsWith("?") };
    }
    if (/^\[\[?\.\.\.[^\][]+\]\]?$/.test(text)) return { kind: "rest" };
    if (/^\[[^\][]+\]$/.test(text)) return { kind: "param", optional: false };
    return { kind: "literal", text: text.toLowerCase() };
  }
  return { kind: "mixed", text: parts.map((p) => (p.placeholder ? MIXED_SLOT : p.text.toLowerCase())).join("") };
}

/** What a matching constant segment counts: the route that shares more constant text with the call is the nearer one. */
const LITERAL_SCORE = 2;
const MIXED_SCORE = 1;

/** How well one segment of a call fits one of a route; null: it does not. */
function segmentScore(route: HttpPathSegment, call: HttpPathSegment): number | null {
  switch (route.kind) {
    case "literal":
      return call.kind === "literal" && call.text === route.text ? LITERAL_SCORE : null;
    case "param":
    case "rest":
      // A parameter of the route takes whatever the call sends there.
      return 0;
    case "mixed": {
      if (call.kind === "mixed") return call.text === route.text ? MIXED_SCORE : null;
      if (call.kind !== "literal") return null;
      const pattern = route.text.split(MIXED_SLOT).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+");
      return new RegExp(`^${pattern}$`).test(call.text) ? MIXED_SCORE : null;
    }
  }
}

/** The score of a call's segments against a route's, both from their first segment; null: they do not fit. */
function segmentsScore(route: readonly HttpPathSegment[], call: readonly HttpPathSegment[]): number | null {
  let score = 0;
  let j = 0;
  for (const r of route) {
    if (r.kind === "rest") return score;
    if (j >= call.length) {
      // The call has ended: only parameters that may be missing can follow.
      if (r.kind === "param" && r.optional) continue;
      return null;
    }
    const s = segmentScore(r, call[j]!);
    if (s === null) return null;
    score += s;
    j++;
  }
  return j === call.length ? score : null;
}

interface PathSide extends HttpPathForm {
  /** The front of the path is not known: a base address or a prefix may be missing. */
  open: boolean;
}

/**
 * How well a call's path fits a route's. With both fronts known the whole paths must fit. Where a front is open the
 * ends are compared, and at least one constant segment must agree: `assumed` then says the front was taken on trust.
 */
function pathScore(route: PathSide, call: PathSide): { score: number; assumed: boolean } | null {
  if (!route.open && !call.open) {
    const score = segmentsScore(route.segments, call.segments);
    return score === null ? null : { score, assumed: false };
  }
  let best: number | null = null;
  const take = (score: number | null) => {
    if (score !== null && (best === null || score > best)) best = score;
  };
  // The call is the end of the route's path, or the route the end of the call's.
  if (call.open) for (let k = 0; k <= route.segments.length; k++) take(segmentsScore(route.segments.slice(k), call.segments));
  if (route.open) for (let k = 0; k <= call.segments.length; k++) take(segmentsScore(route.segments, call.segments.slice(k)));
  return best !== null && best >= MIXED_SCORE ? { score: best, assumed: true } : null;
}

const verbFits = (route: readonly string[], verb: string): boolean => {
  const sent = verb.toUpperCase();
  return route.some((v) => v === "*" || v.toUpperCase() === sent);
};

/** What a link rests on: a fact of the code, or a conclusion of this reader. */
export const HTTP_LINK_GRADES = ["fact", "derived"] as const;
export type HttpLinkGrade = (typeof HTTP_LINK_GRADES)[number];

export interface HttpLink {
  /** Index into the calls and into the routes the links were derived from. */
  call: number;
  route: number;
  grade: HttpLinkGrade;
  /** `operationId`: a generated client names the route's operation (fact). `verbAndPath`: they fit one route (derived). */
  by: "operationId" | "verbAndPath";
  /** The front of one path was not known (a base address, a prefix): the ends fit. */
  prefixAssumed?: true;
}

/**
 * What became of a call:
 * `fact`, `derived` it is linked; `ambiguous` it fits several routes equally well, which is no link; `conflict` it
 * names the operation of a route whose verb or path it contradicts (a client out of date, or of another service);
 * `unmatched` it can be compared and no route fits; `notComparable` it names no operation and its verb or path is no
 * constant, so nobody could look.
 */
export const HTTP_CALL_OUTCOMES = ["fact", "derived", "ambiguous", "conflict", "unmatched", "notComparable"] as const;
export type HttpCallOutcome = (typeof HTTP_CALL_OUTCOMES)[number];

export interface HttpLinks {
  links: HttpLink[];
  /** Per call, in the order of the calls. */
  outcomes: HttpCallOutcome[];
  /** Per ambiguous or conflicting call (its index): the routes in question. */
  candidates: Record<number, number[]>;
  /** Calls with a link: `facts` plus `derived`. */
  linked: number;
  facts: number;
  derived: number;
  ambiguous: number;
  conflicting: number;
  unmatched: number;
  notComparable: number;
  /** Routes that verb and path cannot reach: their verbs or their template are no constants. */
  routesNotComparable: number;
  /**
   * Both lists hold every route and every call. `false`: one of them is cut at its cap, so an unmatched call may have
   * its route beyond the list.
   */
  complete: boolean;
}

/**
 * The links between calls and routes. `complete`: whether the two lists are whole (`deriveHttpLinks` knows from the
 * analyses).
 */
export function linkHttpCalls(routes: readonly Route[], calls: readonly HttpCall[], complete = true): HttpLinks {
  const sides: (PathSide | null)[] = routes.map((r) => {
    if (!r.template || !r.verbs || r.verbs.length === 0) return null;
    const form = normalizeHttpPath(r.template);
    return { ...form, open: form.openFront || r.prefixKnown === false };
  });
  const byOperation = new Map<string, number[]>();
  routes.forEach((r, i) => {
    if (!r.operationId) return;
    const same = byOperation.get(r.operationId);
    if (same) same.push(i);
    else byOperation.set(r.operationId, [i]);
  });
  const out: HttpLinks = {
    links: [],
    outcomes: [],
    candidates: {},
    linked: 0,
    facts: 0,
    derived: 0,
    ambiguous: 0,
    conflicting: 0,
    unmatched: 0,
    notComparable: 0,
    routesNotComparable: sides.filter((s) => s === null).length,
    complete,
  };
  /** The call's path, where verb and path are constants that say something. */
  const sideOf = (c: HttpCall): PathSide | null => {
    if (!c.verb || !c.path) return null;
    const form = normalizeHttpPath(c.path);
    // Only a base address, nothing behind it: no path to compare.
    if (form.segments.length === 0 && form.openFront) return null;
    return { ...form, open: form.openFront || c.baseKnown === false };
  };
  const fits = (route: number, call: HttpCall, side: PathSide) => {
    const r = sides[route];
    return r && verbFits(routes[route]!.verbs!, call.verb!) ? pathScore(r, side) : null;
  };

  calls.forEach((call, i) => {
    const side = sideOf(call);
    const set = (outcome: HttpCallOutcome, candidates?: number[]) => {
      out.outcomes[i] = outcome;
      if (candidates) out.candidates[i] = candidates;
    };
    const same = call.operationId ? (byOperation.get(call.operationId) ?? []) : [];
    if (same.length > 1) return set("ambiguous", same);
    if (same.length === 1) {
      const route = same[0]!;
      // Where both sides also state verb and path, they must not contradict the operation they share.
      if (side && sides[route] && !fits(route, call, side)) return set("conflict", same);
      out.links.push({ call: i, route, grade: "fact", by: "operationId" });
      return set("fact");
    }
    if (!side) return set("notComparable");
    let best = -1;
    let found: { route: number; assumed: boolean }[] = [];
    for (let route = 0; route < routes.length; route++) {
      const fit = fits(route, call, side);
      if (!fit || fit.score < best) continue;
      if (fit.score > best) found = [];
      best = fit.score;
      found.push({ route, assumed: fit.assumed });
    }
    if (found.length === 0) return set("unmatched");
    if (found.length > 1) return set("ambiguous", found.map((f) => f.route));
    const { route, assumed } = found[0]!;
    out.links.push(assumed ? { call: i, route, grade: "derived", by: "verbAndPath", prefixAssumed: true } : { call: i, route, grade: "derived", by: "verbAndPath" });
    set("derived");
  });

  for (const outcome of out.outcomes) {
    if (outcome === "fact") out.facts++;
    else if (outcome === "derived") out.derived++;
    else if (outcome === "ambiguous") out.ambiguous++;
    else if (outcome === "conflict") out.conflicting++;
    else if (outcome === "unmatched") out.unmatched++;
    else out.notComparable++;
  }
  out.linked = out.facts + out.derived;
  return out;
}

/**
 * The links from the calls of one model to the routes of another (the same model may be given twice: code that calls
 * its own routes). The indices of the result count in `routesLens(routesModel).routes` and
 * `httpCallsOf(callsModel).calls`.
 *
 * `null`: one of the two analyses is missing, so the relation of the two models is **not examined**. That is not
 * "no links", and never "independent".
 */
export function deriveHttpLinks(routesModel: Pick<Model, "analyses">, callsModel: Pick<Model, "analyses">): HttpLinks | null {
  const routes = routesLens(routesModel);
  const calls = httpCallsOf(callsModel);
  if (!routes || !calls) return null;
  return linkHttpCalls(routes.routes, calls.calls, !routes.capped && !calls.capped);
}
