/**
 * The data of the lens Effects (AICB 0.5.530.215): what each building
 * touches outside the code (database, network, files, logging, ...), whether its own code does so or only the code it
 * calls, and the ways along which effects flow through the city, from where they arrive only through calls to where
 * they are caused. The street lamps are the filter `logging`: buildings that write a log are lit, analysed
 * ones that do not are dark alleys.
 *
 * Stages of a building, for a filter (`all` or one token), and never folded into each other:
 * - `direct`: its own code causes the token (filled in the token's colour);
 * - `throughCalls`: it arrives only through calls (an outline in the token's colour);
 * - `unclassified`: only `unknown` reaches it, an outside call no rule classifies (its own stage, never a known token);
 * - `without`: analysed, the token does not reach it, but others do (with the filter `logging`: a dark alley);
 * - `pure`: analysed, it touches nothing outside (clear);
 * - `notAnalysed`: none of its members was analysed (hatched): that says nothing, and is never drawn as pure.
 * A model without `analyses.effects` has no lens at all (null), never a pure city.
 *
 * Pure functions on the model and the reader (`effects.ts`); IDs are model IDs.
 */

import {
  effectStepOf,
  effectsLens,
  effectsOf,
  hasEffectsAnalysis,
  isKnownEffect,
  type EffectsLens,
  type NodeEffects,
} from "./effects.js";
import { ordinal } from "./lens-cycles.js";
import { EFFECT_TOKENS, type Edge, type Member, type Model } from "./model.js";

/**
 * Which token leads where a building carries several: the heavier contact with the outside first (a database before a
 * log line). Tokens this order does not name (foreign ones) follow by name; `unknown` comes last.
 */
export const EFFECT_LEAD: readonly string[] = ["database", "network", "io", "messaging", "cache", "serialization", "logging"];

/** What the lens shows: every token, or one (`logging` are the street lamps). */
export type EffectFilter = "all" | (string & {});
export const EFFECT_FILTERS: readonly string[] = ["all", ...EFFECT_TOKENS];

export const EFFECT_STAGES = ["direct", "throughCalls", "unclassified", "without", "pure", "notAnalysed"] as const;
export type EffectStage = (typeof EFFECT_STAGES)[number];

/** The effects of a building as the lens holds them: absent from `byType` when not analysed. */
export interface TypeEffectsFact {
  /** Tokens its own members cause, in lead order. */
  direct: string[];
  /** Tokens that reach it only through calls, in lead order. */
  through: string[];
  /** Its members: analysed (with `effects`), of them pure, and those not analysed (fields, auto-properties, no body). */
  members: { analysed: number; pure: number; notAnalysed: number };
}

/** A way along which effects flow: `from` calls `to`, and what reaches `from` only through calls is caused at or behind `to`. */
export interface EffectWay {
  from: string;
  to: string;
  /** The tokens that travel it, in lead order. */
  tokens: string[];
  /** Calls between the two (member calls, or the type relation's count). */
  calls: number;
}

/** One row of the legend per token. */
export interface EffectTokenRow {
  token: string;
  /** A token of the known vocabulary (else kept as the provider wrote it). */
  known: boolean;
  meaning?: string;
  /** Buildings and members that cause it themselves, and those it reaches only through calls. */
  types: { direct: number; through: number };
  members: { direct: number; through: number };
}

/** A building that causes effects itself, with how many buildings draw them from it through calls. */
export interface EffectSource {
  type: string;
  direct: string[];
  /** Distinct buildings with a way into it that carries one of its own tokens. */
  feeds: number;
}

export interface EffectsFacts {
  /** Per analysed type ID. */
  byType: Record<string, TypeEffectsFact>;
  /** Types the analysis has nothing for. */
  notAnalysedTypes: number;
  /** Analysed types of them pure. */
  analysedTypes: number;
  pureTypes: number;
  /** In lead order; only tokens some node carries. */
  tokens: EffectTokenRow[];
  /** Ways between buildings, most calls first, at most `EFFECT_WAYS_MAX`. */
  ways: EffectWay[];
  waysTotal: number;
  /** What the ways are read from: member calls (precise), type relations (coarse), or nothing. */
  waysFrom: "memberCalls" | "typeCalls" | "none";
  /** Buildings that cause effects, those that feed most first, at most `EFFECT_SOURCES_MAX`. */
  sources: EffectSource[];
  sourcesTotal: number;
  /** The provider's limits, as written. */
  limits: string[];
}

export const EFFECT_WAYS_MAX = 2000;
export const EFFECT_SOURCES_MAX = 100;

/** Lead order: known heavy tokens, foreign ones by name, then `unknown`. */
export function effectRank(token: string): number {
  const i = EFFECT_LEAD.indexOf(token);
  if (i >= 0) return i;
  return token === "unknown" ? EFFECT_LEAD.length + 2 : EFFECT_LEAD.length + 1;
}

export const byEffectRank = (a: string, b: string): number => effectRank(a) - effectRank(b) || ordinal(a, b);

const sorted = (tokens: Iterable<string>): string[] => [...new Set(tokens)].sort(byEffectRank);

/**
 * The stage of a building or a floor for a filter, and the token that colours it (null for pure, without and not
 * analysed). `e` null: not analysed.
 */
export function effectStage(e: { direct: readonly string[]; through: readonly string[] } | null, filter: EffectFilter = "all"): { stage: EffectStage; token: string | null } {
  if (!e) return { stage: "notAnalysed", token: null };
  if (filter !== "all") {
    if (e.direct.includes(filter)) return { stage: filter === "unknown" ? "unclassified" : "direct", token: filter };
    if (e.through.includes(filter)) return { stage: filter === "unknown" ? "unclassified" : "throughCalls", token: filter };
    return { stage: e.direct.length + e.through.length === 0 ? "pure" : "without", token: null };
  }
  const own = e.direct.filter((t) => t !== "unknown").sort(byEffectRank);
  if (own.length > 0) return { stage: "direct", token: own[0]! };
  const through = e.through.filter((t) => t !== "unknown").sort(byEffectRank);
  if (through.length > 0) return { stage: "throughCalls", token: through[0]! };
  if (e.direct.includes("unknown") || e.through.includes("unknown")) return { stage: "unclassified", token: "unknown" };
  return { stage: "pure", token: null };
}

/** A member's effects in the lens's terms; null when not analysed. */
export function memberEffectsFact(e: NodeEffects | null | undefined): { direct: string[]; through: string[] } | null {
  return e ? { direct: sorted(e.direct), through: sorted(e.propagated) } : null;
}

const cache = new WeakMap<object, EffectsFacts | null>();
const readerCache = new WeakMap<object, EffectsLens | null>();

/** The reader's lens data of effects (`effectsLens`), kept per model. */
export function effectsLensOf(model: Pick<Model, "types" | "members" | "analyses">): EffectsLens | null {
  if (!readerCache.has(model)) readerCache.set(model, effectsLens(model));
  return readerCache.get(model)!;
}

/** The lens data of Effects; null without `analyses.effects`. Kept per model. */
export function effectsFacts(model: Pick<Model, "types" | "members" | "edges" | "memberEdges" | "analyses">, lens: EffectsLens | null = null): EffectsFacts | null {
  if (cache.has(model)) return cache.get(model)!;
  const fx = lens ?? effectsLensOf(model);
  if (!fx) {
    cache.set(model, null);
    return null;
  }
  const byType: Record<string, TypeEffectsFact> = {};
  let analysedTypes = 0;
  let pureTypes = 0;
  // Legend rows: every token a node carries, and the known ones the provider counted.
  const rows = new Map<string, EffectTokenRow>();
  const row = (token: string) => {
    let r = rows.get(token);
    if (!r) rows.set(token, (r = { token, known: isKnownEffect(token), types: { direct: 0, through: 0 }, members: { direct: 0, through: 0 } }));
    return r;
  };
  for (const t of model.types) {
    const e = fx.byType[t.id];
    if (!e) continue;
    analysedTypes++;
    if (e.state === "pure") pureTypes++;
    const f: TypeEffectsFact = { direct: e.direct.length > 1 ? sorted(e.direct) : e.direct, through: e.propagated.length > 1 ? sorted(e.propagated) : e.propagated, members: { analysed: 0, pure: 0, notAnalysed: 0 } };
    byType[t.id] = f;
  }
  // The reader counted the nodes per token already (own and through calls).
  for (const [k, c] of Object.entries(fx.types.byToken)) Object.assign(row(k).types, { direct: c.direct, through: c.propagated });
  for (const [k, c] of Object.entries(fx.members.byToken)) Object.assign(row(k).members, { direct: c.direct, through: c.propagated });
  for (const r of [...rows.values()]) if (r.types.direct + r.types.through + r.members.direct + r.members.through === 0) rows.delete(r.token);
  /** Per analysed member its type (only those can carry a way). */
  const memberType = new Map<string, string>();
  for (const m of model.members ?? []) {
    const e = fx.byMember[m.id];
    const into = byType[m.type];
    if (e) memberType.set(m.id, m.type);
    if (!into) continue;
    if (!e) into.members.notAnalysed++;
    else {
      into.members.analysed++;
      if (e.state === "pure") into.members.pure++;
    }
  }
  // Ways: calls where the caller gets a token only through calls and the callee carries it.
  const pairs = new Map<string, Map<string, { tokens: Set<string>; calls: number }>>();
  const add = (from: string, to: string, a: NodeEffects, b: NodeEffects, calls: number) => {
    if (from === to) return;
    let p: { tokens: Set<string>; calls: number } | undefined;
    for (const t of a.propagated) {
      if (!b.tokens.includes(t)) continue;
      if (!p) {
        let inner = pairs.get(from);
        if (!inner) pairs.set(from, (inner = new Map()));
        p = inner.get(to);
        if (!p) inner.set(to, (p = { tokens: new Set(), calls: 0 }));
        p.calls += calls;
      }
      p.tokens.add(t);
    }
  };
  let waysFrom: EffectsFacts["waysFrom"] = "none";
  if (model.memberEdges && model.memberEdges.length > 0) {
    waysFrom = "memberCalls";
    for (const e of model.memberEdges) {
      if (e.kind !== "call") continue;
      const a = fx.byMember[e.from];
      if (!a || a.propagated.length === 0) continue;
      const b = fx.byMember[e.to];
      if (!b || b.tokens.length === 0) continue;
      const from = memberType.get(e.from);
      const to = memberType.get(e.to);
      if (from !== undefined && to !== undefined) add(from, to, a, b, 1);
    }
  } else if (model.edges.some((e) => e.kind === "call")) {
    waysFrom = "typeCalls";
    for (const e of model.edges) {
      if (e.kind !== "call") continue;
      const a = fx.byType[e.from];
      const b = fx.byType[e.to];
      if (a && b && a.propagated.length > 0) add(e.from, e.to, a, b, e.count);
    }
  }
  const allWays: EffectWay[] = [];
  for (const [from, inner] of pairs) for (const [to, p] of inner) allWays.push({ from, to, tokens: sorted(p.tokens), calls: p.calls });
  allWays.sort((a, b) => b.calls - a.calls || ordinal(a.from, b.from) || ordinal(a.to, b.to));
  // Sources: buildings that cause a token, by how many buildings draw one of their own tokens from them.
  const feeders = new Map<string, Set<string>>();
  for (const w of allWays) {
    const own = byType[w.to]?.direct ?? [];
    if (!w.tokens.some((t) => own.includes(t))) continue;
    let s = feeders.get(w.to);
    if (!s) feeders.set(w.to, (s = new Set()));
    s.add(w.from);
  }
  const allSources = Object.entries(byType)
    .filter(([, f]) => f.direct.length > 0)
    .map(([type, f]): EffectSource => ({ type, direct: f.direct, feeds: feeders.get(type)?.size ?? 0 }))
    .sort((a, b) => b.feeds - a.feeds || b.direct.length - a.direct.length || ordinal(a.type, b.type));
  for (const v of fx.vocabulary) if (v.meaning && rows.has(v.token)) rows.get(v.token)!.meaning = v.meaning;
  const limits = Array.isArray(model.analyses?.effects?.limits) ? model.analyses!.effects!.limits!.filter((l): l is string => typeof l === "string" && l !== "") : [];
  const out: EffectsFacts = {
    byType,
    notAnalysedTypes: model.types.length - analysedTypes,
    analysedTypes,
    pureTypes,
    tokens: [...rows.values()].sort((a, b) => byEffectRank(a.token, b.token)),
    ways: allWays.slice(0, EFFECT_WAYS_MAX),
    waysTotal: allWays.length,
    waysFrom,
    sources: allSources.slice(0, EFFECT_SOURCES_MAX),
    sourcesTotal: allSources.length,
    limits,
  };
  cache.set(model, out);
  return out;
}

/** Buildings per stage for a filter; `types` limits the count to some (a city, a district), else all of the model. */
export function effectStageCounts(model: Pick<Model, "types">, facts: EffectsFacts, filter: EffectFilter = "all", types?: Iterable<string>): Record<EffectStage, number> {
  const out = { direct: 0, throughCalls: 0, unclassified: 0, without: 0, pure: 0, notAnalysed: 0 } as Record<EffectStage, number>;
  for (const id of types ?? model.types.map((t) => t.id)) out[effectStage(facts.byType[id] ?? null, filter).stage]++;
  return out;
}

/** The ways a filter shows: those that carry the token (all for `all`). */
export function effectWaysFor(facts: EffectsFacts, filter: EffectFilter = "all"): EffectWay[] {
  return filter === "all" ? facts.ways : facts.ways.filter((w) => w.tokens.includes(filter));
}

// --- the trail of a token ------------------------------------------------------------------------------------------

const adjacency = new WeakMap<object, { members: Map<string, string[]>; types: Map<string, string[]> }>();

/** Members by ID, and type IDs, kept per model: all that following the provider's steps needs. */
const nodeIndex = new WeakMap<object, { members: Map<string, Member>; types: Set<string> }>();

function nodesOf(model: Pick<Model, "types" | "members">): { members: Map<string, Member>; types: Set<string> } {
  let n = nodeIndex.get(model);
  if (!n) {
    n = { members: new Map(), types: new Set() };
    for (const m of model.members ?? []) n.members.set(m.id, m);
    for (const t of model.types) n.types.add(t.id);
    nodeIndex.set(model, n);
  }
  return n;
}

/** The members a member implements or overrides, directly. */
const basesOf = (m: Member): string[] => [...(m.implements ?? []), ...(Array.isArray(m.overrides) ? m.overrides : typeof m.overrides === "string" ? [m.overrides] : [])].filter((b) => b !== m.id);

/** Steps followed at most where the provider names them (AICB itself: 13 at most); only a guard against a broken model. */
export const EFFECT_VIA_MAX = 256;

/**
 * The chain the provider's steps name (`effectsVia`) from a member to the cause of a token: it ends at a member that
 * causes the token itself, or at a type a unit of which brings it (`effectTrailUnit`). Null when there are no steps to
 * follow: no step for the start (a type, an older model, a way through code the model does not hold) or a broken one
 * (a step to a node that is not there or does not carry the token, a cycle).
 */
function namedChain(model: Pick<Model, "types" | "members">, start: string, token: string): string[] | null {
  const nodes = nodesOf(model);
  let at = nodes.members.get(start);
  if (!at || !effectsOf(at)?.propagated.includes(token)) return null;
  const chain = [start];
  const seen = new Set(chain);
  while (chain.length <= EFFECT_VIA_MAX) {
    const to = effectStepOf(at, token);
    if (to === null || seen.has(to)) return null;
    chain.push(to);
    seen.add(to);
    const next: Member | undefined = nodes.members.get(to);
    if (!next) return nodes.types.has(to) ? chain : null;
    const e = effectsOf(next);
    if (!e || !e.tokens.includes(token)) return null;
    if (e.direct.includes(token)) return chain;
    at = next;
  }
  return null;
}

/**
 * Per caller the members it calls or uses among those that implement something or are implemented: all that putting a
 * base back into a chain looks at. One pass over the member relations, once per model and only when a chain needs it.
 */
const dispatched = new WeakMap<object, Map<string, Set<string>>>();

function dispatchedCalls(model: Pick<Model, "types" | "members" | "memberEdges">): Map<string, Set<string>> {
  let out = dispatched.get(model);
  if (out) return out;
  const ends = new Set<string>();
  for (const m of model.members ?? []) {
    const bases = basesOf(m);
    if (bases.length === 0) continue;
    ends.add(m.id);
    for (const b of bases) ends.add(b);
  }
  out = new Map();
  for (const e of model.memberEdges ?? []) {
    if ((e.kind !== "call" && e.kind !== "use") || !ends.has(e.to)) continue;
    let s = out.get(e.from);
    if (!s) out.set(e.from, (s = new Set()));
    s.add(e.to);
  }
  dispatched.set(model, out);
  return out;
}

/**
 * The provider names an implementation as the step of a call through an interface or abstract member. Where the caller
 * does not call it itself but a member it implements or overrides, that member is put back between them (the first by
 * ID, of several), so the chain reads as the code calls.
 */
function withCalledBases(model: Pick<Model, "types" | "members" | "memberEdges">, chain: string[]): string[] {
  const nodes = nodesOf(model);
  const out: string[] = [];
  for (let i = 0; i < chain.length; i++) {
    out.push(chain[i]!);
    const next = i + 1 < chain.length ? nodes.members.get(chain[i + 1]!) : undefined;
    if (!next) continue;
    const queue = basesOf(next);
    if (queue.length === 0) continue;
    const calls = dispatchedCalls(model).get(chain[i]!);
    if (!calls || calls.has(next.id)) continue;
    let called: string | undefined;
    const seen = new Set<string>();
    for (let k = 0; k < queue.length; k++) {
      const id = queue[k]!;
      if (seen.has(id)) continue;
      seen.add(id);
      if (calls.has(id) && !chain.includes(id) && (called === undefined || ordinal(id, called) < 0)) called = id;
      const m = nodes.members.get(id);
      if (m) queue.push(...basesOf(m));
    }
    if (called !== undefined) out.push(called);
  }
  return out;
}

/**
 * The type a member's chain ends at when the token arrives through a unit of it that has no member node (its static
 * initialization, or a constructor the compiler adds for field initializers); null for a chain that ends at a cause,
 * and for a chain over type relations. Where it is not null, say so (`EFFECT_UNIT_WORDS`): the chain does not end at a
 * member that causes the token.
 */
export function effectTrailUnit(model: Pick<Model, "types" | "members">, chain: readonly string[]): string | null {
  if (chain.length < 2) return null;
  const nodes = nodesOf(model);
  const last = chain[chain.length - 1]!;
  return nodes.members.has(chain[0]!) && !nodes.members.has(last) && nodes.types.has(last) ? last : null;
}

/** What is said of the end of a chain that `effectTrailUnit` names, after the type's name. */
export const EFFECT_UNIT_WORDS = "through a unit of the type (static initialization or constructor)";

/**
 * Where effects travel, as the provider propagates them: calls, and the uses of a member (a property's accessors, a
 * constructor a creation binds); a call of an interface or abstract member reaches its implementations and overrides.
 */
function callsOf(model: Pick<Model, "edges" | "memberEdges" | "members">): { members: Map<string, string[]>; types: Map<string, string[]> } {
  let a = adjacency.get(model);
  if (a) return a;
  const build = (edges: readonly Edge[] | undefined, kinds: readonly string[]) => {
    const out = new Map<string, string[]>();
    for (const e of edges ?? []) if (kinds.includes(e.kind) && e.from !== e.to) (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e.to);
    return out;
  };
  const members = build(model.memberEdges, ["call", "use"]);
  for (const m of model.members ?? []) {
    const bases = [...(m.implements ?? []), ...(Array.isArray(m.overrides) ? m.overrides : typeof m.overrides === "string" ? [m.overrides] : [])];
    for (const b of bases) if (b !== m.id) (members.get(b) ?? members.set(b, []).get(b)!).push(m.id);
  }
  for (const list of members.values()) list.sort(ordinal);
  const types = build(model.edges, ["call"]);
  for (const list of types.values()) list.sort(ordinal);
  a = { members, types };
  adjacency.set(model, a);
  return a;
}

/** Steps the search of a trail follows at most. */
export const EFFECT_TRAIL_DEPTH = 12;

/**
 * How a token reaches a member or type only through calls.
 *
 * Where the provider names the steps (`effectsVia`, AICB 0.5.530.221), a member's answer is that one chain: it ends at
 * a member that causes the token, or at a type a unit of which brings it (`effectTrailUnit`). It holds without the
 * relations between members; with them, an interface member the caller calls is named before its implementation.
 *
 * Otherwise (a type, an older model, a token without a step) the calls are searched: the shortest chain of calls from
 * `start` to the nearest node that causes the token itself, over member calls when `start` is a member (type relations
 * for a type); at most `limit` chains, shortest first, then by ID.
 *
 * Each chain starts with `start`. Empty when the token does not reach it only through calls, or neither the steps nor
 * the calls that carry it are in the model.
 */
export function effectTrail(model: Pick<Model, "types" | "members" | "edges" | "memberEdges" | "analyses">, start: string, token: string, limit = 3): string[][] {
  if (limit > 0 && model.members && hasEffectsAnalysis(model)) {
    const named = namedChain(model, start, token);
    if (named) return [withCalledBases(model, named)];
  }
  const fx = effectsLensOf(model);
  if (!fx) return [];
  const isMember = fx.byMember[start] !== undefined;
  const nodes = isMember ? fx.byMember : fx.byType;
  const first = nodes[start];
  if (!first || !first.propagated.includes(token)) return [];
  const calls = isMember ? callsOf(model).members : callsOf(model).types;
  const parent = new Map<string, string | null>([[start, null]]);
  let frontier = [start];
  const ends: string[] = [];
  for (let depth = 0; depth < EFFECT_TRAIL_DEPTH && frontier.length > 0 && ends.length === 0; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const to of calls.get(id) ?? []) {
        if (parent.has(to)) continue;
        const e = nodes[to];
        // An interface or abstract member is not analysed: the way runs on to its implementations.
        if (e ? !e.tokens.includes(token) : !isMember) continue;
        parent.set(to, id);
        if (!e) {
          next.push(to);
          continue;
        }
        if (e.direct.includes(token)) ends.push(to);
        else next.push(to);
      }
    }
    frontier = next;
  }
  return ends
    .sort(ordinal)
    .slice(0, limit)
    .map((end) => {
      const chain: string[] = [];
      for (let at: string | null = end; at !== null; at = parent.get(at) ?? null) chain.push(at);
      return chain.reverse();
    });
}

// --- words -----------------------------------------------------------------------------------------------------------

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * The line a card or `look` shows for a building: "database, logging; through calls: network. Members: 12 analysed (5
 * pure), 3 not analysed." Without analysis: "Effects: not analysed (says nothing about its effects)."
 */
export function effectsCardLine(f: TypeEffectsFact | null): string {
  if (!f) return "Effects: not analysed (that says nothing about its effects).";
  const own = f.direct.join(", ");
  const through = f.through.join(", ");
  const what = f.direct.length + f.through.length === 0 ? "pure, touches nothing outside" : own ? (through ? `${own}; through calls: ${through}` : own) : `only through calls: ${through}`;
  const m = f.members;
  const members = m.analysed + m.notAnalysed > 0 ? ` Members: ${plural(m.analysed, "analysed", "analysed")} (${m.pure.toLocaleString("en-US")} pure)${m.notAnalysed > 0 ? `, ${m.notAnalysed.toLocaleString("en-US")} not analysed` : ""}.` : "";
  return `Effects: ${what}.${members}`;
}

/** The line `look` says once for the model: "Effects: 412 of 530 types analysed, 120 pure; database 40 own …". */
export function effectsSummaryLine(facts: EffectsFacts): string {
  const shown = facts.tokens.filter((r) => r.types.direct + r.types.through > 0).slice(0, 5);
  const tokens = shown.map((r) => `${r.token} ${r.types.direct.toLocaleString("en-US")} own, ${r.types.through.toLocaleString("en-US")} through calls`).join("; ");
  const total = facts.analysedTypes + facts.notAnalysedTypes;
  const notAnalysed = facts.notAnalysedTypes > 0 ? `; ${plural(facts.notAnalysedTypes, "type")} not analysed (no member with a body: says nothing)` : "";
  return `Effects: ${facts.analysedTypes.toLocaleString("en-US")} of ${plural(total, "type")} analysed, ${facts.pureTypes.toLocaleString("en-US")} pure${notAnalysed}${tokens ? `. Per token (types): ${tokens}` : ""}.`;
}
