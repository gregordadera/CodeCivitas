/**
 * Readers and lens data for side effects (`include: ["effects"]`, AICB 0.5.530.215).
 *
 * Three states must stay apart, and a reader never folds one into another:
 * - `effects: []`: the code was analysed and touches nothing outside (verified pure);
 * - `effects: [...]`: the tokens it touches, its own (`direct`) and those that reach it only through calls
 *   (`effectsPropagated`);
 * - no `effects`: not analysed (a field, an auto-property, a member without a body), which says nothing.
 * A model without `analyses.effects` knows nothing about effects at all.
 *
 * With `include: ["effectsVia"]` (AICB 0.5.530.221) a member also names per propagated token the step it
 * arrives through (`effectStepOf`).
 *
 * The vocabulary is open: a token a reader does not know is kept as written (and counted apart in `unknownTokens`),
 * never dropped and never read as a known one. Pure functions; the model is never changed.
 */

import {
  EFFECT_TOKENS,
  type EffectToken,
  type KnownEffectToken,
  type Member,
  type Model,
  type TypeNode,
} from "./model.js";

/** A token as the provider spells it: a lower-case word in camel case. */
const TOKEN = /^[a-z][a-zA-Z0-9]*$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export const isKnownEffect = (token: string): token is KnownEffectToken => (EFFECT_TOKENS as readonly string[]).includes(token);

/**
 * The tokens of an `effects` or `effectsPropagated` field as written, without repeats; null when the field is absent
 * or foreign (not an array, or an array of which nothing is a token). `[]` stays `[]`: verified pure.
 */
export function readEffectTokens(raw: unknown): EffectToken[] | null {
  if (!Array.isArray(raw)) return null;
  const out: EffectToken[] = [];
  for (const t of raw) if (typeof t === "string" && TOKEN.test(t) && !out.includes(t)) out.push(t);
  return out.length === 0 && raw.length > 0 ? null : out;
}

/**
 * The step a token arrives through on a member (`effectsVia`): a member ID, or the ID of a type a unit of which brings
 * it. Null when the model names none (the part was not asked for, the token is the member's own or not carried, or it
 * arrives through code the model does not hold) or the field is foreign.
 */
export function effectStepOf(node: { effectsVia?: unknown }, token: string): string | null {
  const via = node.effectsVia;
  if (!isObject(via) || !Object.hasOwn(via, token)) return null;
  const to = via[token];
  return typeof to === "string" && to !== "" ? to : null;
}

/** What a reader knows of a node's effects. */
export type EffectsState = "pure" | "effects" | "notAnalysed" | "unknown";

/** The effects of one analysed node. */
export interface NodeEffects {
  /** `pure`: analysed, touches nothing outside; `effects`: touches something. */
  state: "pure" | "effects";
  /** Every token, in the provider's order. */
  tokens: EffectToken[];
  /** Tokens its own body causes. */
  direct: EffectToken[];
  /** Tokens that reach it only through calls. */
  propagated: EffectToken[];
  /** Tokens of `tokens` the reader does not know (kept as written). */
  unknownTokens: string[];
}

/** The effects of a node, or null when it was not analysed (no `effects`, or a foreign value). */
export function effectsOf(node: { effects?: unknown; effectsPropagated?: unknown }): NodeEffects | null {
  const tokens = readEffectTokens(node.effects);
  if (tokens === null) return null;
  // Propagated tokens are a part of the tokens; a propagated token the node does not list is foreign and left out.
  const propagated = (readEffectTokens(node.effectsPropagated) ?? []).filter((t) => tokens.includes(t));
  return {
    state: tokens.length === 0 ? "pure" : "effects",
    tokens,
    direct: tokens.filter((t) => !propagated.includes(t)),
    propagated,
    unknownTokens: tokens.filter((t) => !isKnownEffect(t)),
  };
}

/**
 * The state of a node in a model: `notAnalysed` only when the model carries the analysis (else `unknown`: the model
 * does not say).
 */
export function effectsState(model: Pick<Model, "analyses">, node: { effects?: unknown; effectsPropagated?: unknown }): EffectsState {
  const e = effectsOf(node);
  if (e) return e.state;
  return hasEffectsAnalysis(model) ? "notAnalysed" : "unknown";
}

/** The model carries `analyses.effects` (version 1 or later). */
export function hasEffectsAnalysis(model: Pick<Model, "analyses">): boolean {
  const a = model.analyses?.effects;
  return isObject(a) && isCount(a.version) && a.version >= 1;
}

/** Nodes per token, own and through calls. */
export interface EffectTally {
  direct: number;
  propagated: number;
}

/** How many nodes were analysed, of them pure, and how many carry each token. */
export interface EffectsCounts {
  analysed: number;
  pure: number;
  /** Nodes of the model without effects (not analysed). */
  notAnalysed: number;
  /** Per token, known ones first in the vocabulary's order, then unknown ones by name. */
  byToken: Record<string, EffectTally>;
}

export interface EffectsLens {
  /** Per type ID that was analysed. */
  byType: Record<string, NodeEffects>;
  /** Per member ID that was analysed. */
  byMember: Record<string, NodeEffects>;
  /** Counted from the nodes. */
  types: EffectsCounts;
  members: EffectsCounts;
  /** Members per token as the provider counted them (`analyses.effects.counts`); null when it did not say. */
  providerCounts: Record<string, EffectTally> | null;
  /** The tokens with their meaning as the provider names them; empty when it did not. */
  vocabulary: { token: string; meaning?: string }[];
  /** Tokens found on nodes that the reader does not know, sorted. */
  unknownTokens: string[];
}

function emptyCounts(): EffectsCounts {
  const byToken: Record<string, EffectTally> = {};
  for (const t of EFFECT_TOKENS) byToken[t] = { direct: 0, propagated: 0 };
  return { analysed: 0, pure: 0, notAnalysed: 0, byToken };
}

function count(into: EffectsCounts, e: NodeEffects | null, unknown: Set<string>): void {
  if (!e) {
    into.notAnalysed++;
    return;
  }
  into.analysed++;
  if (e.state === "pure") into.pure++;
  for (const t of e.direct) (into.byToken[t] ??= { direct: 0, propagated: 0 }).direct++;
  for (const t of e.propagated) (into.byToken[t] ??= { direct: 0, propagated: 0 }).propagated++;
  for (const t of e.unknownTokens) unknown.add(t);
}

/** Known tokens in the vocabulary's order, then unknown ones by name. */
function ordered(byToken: Record<string, EffectTally>): Record<string, EffectTally> {
  const out: Record<string, EffectTally> = {};
  for (const t of EFFECT_TOKENS) if (byToken[t]) out[t] = byToken[t]!;
  for (const t of Object.keys(byToken).filter((k) => !isKnownEffect(k)).sort()) out[t] = byToken[t]!;
  return out;
}

/** The lens data of effects; null without `analyses.effects`. */
export function effectsLens(model: Pick<Model, "types" | "members" | "analyses">): EffectsLens | null {
  if (!hasEffectsAnalysis(model)) return null;
  const a = model.analyses!.effects!;
  const unknown = new Set<string>();
  const byType: Record<string, NodeEffects> = {};
  const byMember: Record<string, NodeEffects> = {};
  const types = emptyCounts();
  const members = emptyCounts();
  for (const t of model.types as TypeNode[]) {
    const e = effectsOf(t);
    if (e) byType[t.id] = e;
    count(types, e, unknown);
  }
  for (const m of (model.members ?? []) as Member[]) {
    const e = effectsOf(m);
    if (e) byMember[m.id] = e;
    count(members, e, unknown);
  }
  types.byToken = ordered(types.byToken);
  members.byToken = ordered(members.byToken);
  let providerCounts: Record<string, EffectTally> | null = null;
  if (isObject(a.counts)) {
    const by: Record<string, EffectTally> = {};
    for (const [token, c] of Object.entries(a.counts)) {
      if (!TOKEN.test(token) || !isObject(c)) continue;
      by[token] = { direct: isCount(c.direct) ? c.direct : 0, propagated: isCount(c.propagated) ? c.propagated : 0 };
    }
    providerCounts = ordered(by);
  }
  const vocabulary: { token: string; meaning?: string }[] = [];
  for (const v of Array.isArray(a.vocabulary) ? a.vocabulary : []) {
    if (!isObject(v) || typeof v.token !== "string" || !TOKEN.test(v.token)) continue;
    vocabulary.push(typeof v.meaning === "string" && v.meaning !== "" ? { token: v.token, meaning: v.meaning } : { token: v.token });
  }
  return { byType, byMember, types, members, providerCounts, vocabulary, unknownTokens: [...unknown].sort() };
}

/** "pure", "database, logging; through calls: io", "not analysed": the line a card shows. */
export function effectsText(e: NodeEffects | null): string {
  if (!e) return "not analysed";
  if (e.state === "pure") return "pure";
  const own = e.direct.join(", ");
  const through = e.propagated.join(", ");
  if (!own) return `through calls: ${through}`;
  return through ? `${own}; through calls: ${through}` : own;
}
