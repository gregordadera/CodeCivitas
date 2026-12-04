/**
 * What `look`, `show` and `details` say about the analyses of AICB 0.5.530.215: effects, wiring
 * (who builds a type, the container), the findings of the insight producers and the HTTP routes. The lens data come
 * from the model worker with the rest of `codeFacts` (`codeFactsReady`); per selection the server reads the one node
 * (its lifecycle, findings, effects) and, for a token that reaches a type only through calls, the chain of calls to
 * its cause over the type relations.
 *
 * Unknown stays its own number everywhere: "not analysed" is never pure, "not known" is never none, an access no route
 * states is never open, and an inject relation the analysis has nothing for is never "unbound".
 */

import {
  EFFECT_METRICS,
  LIFECYCLE_BUCKETS,
  captiveHintText,
  containerCardLine,
  EFFECT_UNIT_WORDS,
  effectStepOf,
  effectTrail,
  effectTrailUnit,
  effectsCardLine,
  effectsOf,
  effectsSummaryLine,
  findingLinesOf,
  findingsCardLine,
  findingsSummaryLine,
  gateLine,
  hasEffectsAnalysis,

  madeCardLine,
  readLifecycle,
  routesSummaryLine,
  type CodeFacts,
  type FindingLines,
  type LensMetric,
  type LifecycleList,
  type Model,
  type TypeDetails,
  type TypeWiringFact,
  type WiringFacts,
  type WiringWire,
} from "@codecivitas/core";

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** Chains of calls named per token at most, on a card and in `look`. */
export const TRAILS_SHOWN = 3;
/** Tokens a card explains with a chain at most. */
export const TRAIL_TOKENS_MAX = 4;

/** The effect token a metric of the lens Effects filters by: `all`, or the token (`unclassified` is `unknown`). */
export function effectFilterOf(metric: LensMetric | null | undefined): string {
  if (!metric || metric === "effects" || !(EFFECT_METRICS as readonly string[]).includes(metric)) return "all";
  return metric === "unclassified" ? "unknown" : metric;
}

// --- once per analysis -----------------------------------------------------------------------------------------------

/** The wiring of the model in one line: who builds the types, and the container with its inject relations. */
export function wiringSummaryLine(w: WiringWire): string {
  const parts: string[] = [];
  if (w.lifecycleRead) {
    const c = w.madeCounts;
    parts.push(
      `Who builds the types: ${fmt(c.created)} created by code, ${fmt(c.provided)} provided by a factory, ${fmt(c.injected)} injected, ${fmt(c.neverMade)} never made though referenced, ${fmt(c.other)} other${c.notKnown > 0 ? `, ${fmt(c.notKnown)} not known` : ""}`,
    );
  } else parts.push("Who builds the types: not known (the analysis has no lifecycle)");
  if (w.injectionVerdict === null) parts.push("container: the analysis has no registrations");
  else if (w.registrations === null) parts.push(`container: the registrations were not read (${w.injectionVerdict}: not known, not none)`);
  else {
    const prod = Object.entries(w.lifetimes.production).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${fmt(n)} ${k}`).join(", ");
    const tests = Object.values(w.lifetimes.tests).reduce((a, b) => a + b, 0);
    const ways = w.waysCounts;
    parts.push(
      `container: ${plural(w.registrations.length - tests, "registration")} (${prod || "none"})${tests > 0 ? `, ${fmt(tests)} more in tests` : ""}; inject relations ${fmt(ways.bound)} bound, ${fmt(ways.partial)} partly known, ${fmt(ways.notKnown)} not known (never "unbound": a framework service or a form not read)`,
    );
    if (w.hints.length > 0) parts.push(`${plural(w.hints.length, "singleton")} take a scoped service (a captive dependency)`);
  }
  return `Wiring: ${parts.join("; ")}.`;
}

/** The lines of the four parts, once per analysis, each only when the model carries it. */
export function facts215Lines(f: CodeFacts): string[] {
  const out: string[] = [];
  if (f.effects) out.push(effectsSummaryLine(f.effects));
  if (f.wiring) out.push(wiringSummaryLine(f.wiring));
  if (f.findings) out.push(findingsSummaryLine(f.findings));
  if (f.routes) out.push(routesSummaryLine(f.routes));
  return out;
}

// --- per selection ---------------------------------------------------------------------------------------------------

/** A type of the wire as the card functions of core read it (empty lists where the wire leaves them out). */
function wiringOf(w: WiringWire, id: string): WiringFacts {
  const t = w.byType[id];
  const one: TypeWiringFact | undefined = t ? { made: t.made, container: t.container, asImplementation: t.asImplementation ?? [], asService: t.asService ?? [], inTests: t.inTests ?? [] } : undefined;
  return { ...w, byType: one ? { [id]: one } : {} };
}

/** A model with the type relations only, kept per model: the trail of a type follows them (`effectTrail`). */
const typeViews = new WeakMap<Model, Model>();
function typeView(model: Model): Model {
  let v = typeViews.get(model);
  if (!v) {
    // Without members and their relations: the trail of a type runs over type relations, and the reader of effects
    // then reads the types only (a large model's members would cost the main thread a tenth of a second once).
    const { members: _members, memberEdges: _memberEdges, ...rest } = model;
    v = rest as Model;
    typeViews.set(model, v);
  }
  return v;
}

/** Per model the members of each type, built on first use. */
const membersByType = new WeakMap<Model, Map<string, NonNullable<Model["members"]>>>();
function membersOf(model: Model, id: string): NonNullable<Model["members"]> {
  let map = membersByType.get(model);
  if (!map) {
    membersByType.set(model, (map = new Map()));
    for (const m of model.members ?? []) {
      const list = map.get(m.type);
      if (list) list.push(m);
      else map.set(m.type, [m]);
    }
  }
  return map.get(id) ?? [];
}

/**
 * The chains of the members of a type that take a token on only through calls, by the provider's steps (`effectsVia`,
 * AICB 0.5.530.221): one per member and cause, in source order.
 */
function steppedTrails(model: Model, id: string, token: string): string[][] {
  const out: string[][] = [];
  const ends = new Set<string>();
  for (const m of membersOf(model, id)) {
    if (out.length >= TRAILS_SHOWN) break;
    if (!effectsOf(m)?.propagated.includes(token) || effectStepOf(m, token) === null) continue;
    const [chain] = effectTrail(model, m.id, token, 1);
    if (!chain || ends.has(chain[chain.length - 1]!)) continue;
    ends.add(chain[chain.length - 1]!);
    out.push(chain);
  }
  return out;
}

/**
 * For each token that reaches a type only through calls: where the provider names the steps, the chains of its members
 * to their causes (`steppedTrails`); else the shortest chains by type relations, and where those name none (a call
 * through an interface runs between members), the chain of one of its members.
 */
export function typeEffectTrails(model: Model, facts: CodeFacts, id: string): { token: string; chains: string[][] }[] {
  const e = facts.effects?.byType[id];
  if (!e || e.through.length === 0) return [];
  const view = typeView(model);
  const out: { token: string; chains: string[][] }[] = [];
  for (const token of e.through.slice(0, TRAIL_TOKENS_MAX)) {
    let chains = steppedTrails(model, id, token);
    if (chains.length === 0) chains = effectTrail(view, id, token, TRAILS_SHOWN);
    if (chains.length === 0) {
      // The members of the type that take the token on only through calls, first ones first.
      for (const m of membersOf(model, id)) {
        if (!effectsOf(m)?.propagated.includes(token)) continue;
        chains = effectTrail(model, m.id, token, 1);
        if (chains.length > 0) break;
      }
    }
    if (chains.length > 0) out.push({ token, chains });
  }
  return out;
}

/** A chain as `look` writes it, with the words for an end at a unit of a type that has no member node. */
function chainText(model: Model, label: (id: string) => string, chain: readonly string[]): string {
  const text = chain.map((step) => stepName(model, label, step)).join(" → ");
  return effectTrailUnit(model, chain) === null ? text : `${text}, ${EFFECT_UNIT_WORDS}`;
}

/** What `look` says of the first selected type or member about effects, wiring, findings and routes. */
export function selection215Lines(model: Model, facts: CodeFacts, selected: readonly string[], label: (id: string) => string): string[] {
  const id = selected[0];
  if (!id) return [];
  const out: string[] = [];
  const type = model.types.find((t) => t.id === id);
  const member = type ? undefined : model.members?.find((m) => m.id === id);
  if (!type && !member) return [];
  if (type) {
    if (facts.effects) {
      out.push(`${label(id)}: ${effectsCardLine(facts.effects.byType[id] ?? null)}`);
      for (const t of typeEffectTrails(model, facts, id)) out.push(`${t.token} reaches ${label(id)} through: ${t.chains.map((c) => chainText(model, label, c)).join("; ")}.`);
    }
    if (facts.wiring) {
      if (facts.wiring.lifecycleRead) out.push(`${label(id)}: ${madeCardLine(readLifecycle(type.lifecycle) ?? undefined)}`);
      if (facts.wiring.injectionVerdict !== null) out.push(`${label(id)}: ${containerCardLine(wiringOf(facts.wiring, id), id)}`);
      for (const h of facts.wiring.hints) if (h.consumer === id || h.service === id) out.push(captiveHintText(h, label));
    }
    if (facts.findings) {
      const line = findingsCardLine(facts.findings.byType[id]);
      out.push(`${label(id)}: ${line ?? "Findings: none."}`);
    }
    const gates = facts.routes?.byType[id];
    if (facts.routes && gates && gates.length > 0) out.push(`Routes on ${label(id)}: ${gates.slice(0, 5).map((g) => gateLine(facts.routes!.gates[g]!)).join("; ")}${gates.length > 5 ? `; ${fmt(gates.length - 5)} more` : ""}.`);
  } else {
    if (facts.effects) out.push(`${label(id)}: ${memberEffectsLine(member!)}`);
    if (facts.findings) {
      const lines = findingLinesOf(member!);
      const n = lines.open.length + lines.tolerated.length + lines.resolved.length + lines.other.length;
      if (n > 0) out.push(`${label(id)}: ${findingsCardLine({ stage: "open", worst: null, open: lines.open.length, tolerated: lines.tolerated.length, resolved: lines.resolved.length, other: lines.other.length, beyond: lines.beyond, members: [] })} First: ${(lines.open[0] ?? lines.other[0] ?? lines.tolerated[0] ?? lines.resolved[0])!.text}`);
    }
    const gates = facts.routes?.byMember[id];
    if (facts.routes && gates && gates.length > 0) out.push(`Routes to ${label(id)}: ${gates.map((g) => gateLine(facts.routes!.gates[g]!)).join("; ")}.`);
  }
  return out;
}

/** "Effects: database; through calls: logging.", "pure", "not analysed (says nothing)". */
export function memberEffectsLine(m: { effects?: unknown; effectsPropagated?: unknown }): string {
  const e = effectsOf(m);
  if (!e) return "Effects: not analysed (a field, an auto-property or no body: that says nothing about its effects).";
  if (e.tokens.length === 0) return "Effects: pure, touches nothing outside.";
  const own = e.direct.join(", ");
  const through = e.propagated.join(", ");
  return `Effects: ${own ? (through ? `${own}; through calls: ${through}` : own) : `only through calls: ${through}`}.`;
}

// --- the lenses ------------------------------------------------------------------------------------------------------

/** What `show` and `look` say for the lenses Effects and Wiring, the view Findings and the sight Routes. */
export function lens215Lines(f: CodeFacts, lens: string, metric: LensMetric | null | undefined): string[] | null {
  if (lens === "effects") {
    const e = f.effects;
    if (e === undefined) return ["The lens effects has nothing to show: this server sends no effects."];
    if (e === null) return ["The lens effects has nothing to show: the analysis carries no effects (the part effects, AICB 0.5.530.215 or later)."];
    const filter = effectFilterOf(metric);
    const row = filter === "all" ? null : e.tokens.find((r) => r.token === filter);
    const head =
      filter === "all"
        ? `The lens effects colours ${fmt(e.analysedTypes)} analysed buildings by the heaviest token that reaches them: filled where their own code causes it, outlined where it comes only through calls; ${fmt(e.pureTypes)} pure (clear), ${fmt(e.notAnalysedTypes)} not analysed (hatched, never pure).`
        : `The lens effects shows ${filter === "unknown" ? "unclassified outside calls" : filter}${filter === "logging" ? " (the street lamps: lit where a log is written, dark alleys where analysed code writes none)" : ""}: ${fmt(row?.types.direct ?? 0)} buildings cause it, ${fmt(row?.types.through ?? 0)} get it only through calls; ${fmt(e.notAnalysedTypes)} not analysed (hatched).`;
    const ways = e.waysFrom === "none" ? " No ways: the model has no call relations." : ` ${plural(e.waysTotal, "way")} of calls carry tokens${e.ways.length < e.waysTotal ? ` (${fmt(e.ways.length)} drawn)` : ""}, from ${e.waysFrom === "memberCalls" ? "member calls" : "type relations"}.`;
    return [head + ways];
  }
  if (lens === "wiring") {
    const w = f.wiring;
    if (w === undefined) return ["The lens wiring has nothing to show: this server sends no wiring."];
    if (w === null) return ["The lens wiring has nothing to show: the analysis carries neither lifecycle nor injection (AICB 0.5.530.215 or later)."];
    const sight = metric === "container" ? "container" : "made";
    if (sight === "made") return [`The lens wiring, sight made (who builds it): ${wiringSummaryLine(w).replace(/^Wiring: /, "")}`];
    return [`The lens wiring, sight container: buildings by the lifetime of their registrations, inject ways to the implementation (partly known dashed, not known grey). ${wiringSummaryLine(w).replace(/^Wiring: /, "")}`];
  }
  if (lens === "security" && metric === "routes") {
    const r = f.routes;
    if (r === undefined) return ["The sight routes has nothing to show: this server sends no routes."];
    if (r === null) return ["The sight routes has nothing to show: the analysis carries no HTTP routes (the part routes, AICB 0.5.530.215 or later)."];
    return [`The lens security, sight routes: signs with the route on buildings and floors, lambda handlers at their city gate. ${routesSummaryLine(r)}`];
  }
  return null;
}

/** What the view Findings of the lens Health says. */
export function findingsLensLines(f: CodeFacts): string[] {
  const x = f.findings;
  if (x === undefined) return ["The sight findings has nothing to show: this server sends no findings."];
  if (x === null) return ["The sight findings has nothing to show: the analysis carries no findings (the part insights, AICB 0.5.530.215 or later, asked for on request: the user turns it on in the window)."];
  return [`The lens health, sight findings: open buildings marked by their worst severity, tolerated grey, resolved apart. ${findingsSummaryLine(x)}`];
}

// --- details for the card --------------------------------------------------------------------------------------------

/** The lines of a node for the card, or null when it has none listed. */
export function findingLinesFor(node: { insights?: unknown; insightsTotal?: unknown }): FindingLines | null {
  const l = findingLinesOf(node);
  return l.open.length + l.tolerated.length + l.resolved.length + l.other.length + l.beyond > 0 ? l : null;
}

/** The name of a step of a chain: a member with its type before it ("IAppLogger.LogInformation"), a type by `label`. */
const memberTypes = new WeakMap<Model, Map<string, string>>();
function stepName(model: Model, label: (id: string) => string, id: string): string {
  if (id.startsWith("t:")) return label(id);
  let types = memberTypes.get(model);
  if (!types) memberTypes.set(model, (types = new Map((model.members ?? []).map((m) => [m.id, m.type] as const))));
  const type = types.get(id);
  return type ? `${label(type)}.${label(id)}` : label(id);
}

/** The details of a type with what AICB 0.5.530.215 says: lifecycle with names, its findings, the trails of its tokens. */
export function with215Facts(details: TypeDetails, model: Model, facts: CodeFacts | null, name: (id: string) => string): TypeDetails {
  const t = model.types.find((x) => x.id === details.id);
  if (!t) return details;
  const out: TypeDetails = { ...details };
  const life = readLifecycle(t.lifecycle);
  if (life) {
    const bucket = (l: LifecycleList) => ({ ids: l.ids.map((id) => ({ id, name: name(id) })), ...(l.total !== null ? { total: l.total } : {}) });
    out.lifecycle = Object.fromEntries(LIFECYCLE_BUCKETS.map((b) => [b, bucket(life[b])])) as NonNullable<TypeDetails["lifecycle"]>;
  }
  if (model.analyses?.insights) {
    const lines = findingLinesFor(t);
    if (lines) out.findings = lines;
  }
  if (facts?.effects) {
    const trails = typeEffectTrails(model, facts, t.id);
    if (trails.length > 0)
      out.effectTrails = trails.map((x) => ({
        token: x.token,
        chains: x.chains.map((c) => {
          const unit = effectTrailUnit(model, c);
          return c.map((id, i) => ({ id, name: stepName(model, name, id), ...(unit !== null && i === c.length - 1 ? { unit: true as const } : {}) }));
        }),
      }));
  }
  const effects = hasEffectsAnalysis(model);
  const insights = !!model.analyses?.insights;
  if (effects || insights) {
    const byId = new Map((model.members ?? []).filter((m) => m.type === t.id).map((m) => [m.id, m] as const));
    out.members = details.members.map((m) => {
      const node = byId.get(m.id);
      if (!node) return m;
      const more: Partial<TypeDetails["members"][number]> = {};
      if (effects) {
        const e = effectsOf(node);
        if (e) more.effects = { direct: e.direct, through: e.propagated };
        else more.effectsNotAnalysed = true;
      }
      if (insights) {
        const lines = findingLinesFor(node);
        if (lines) more.findings = lines;
      }
      return Object.keys(more).length > 0 ? { ...m, ...more } : m;
    });
  }
  return out;
}

