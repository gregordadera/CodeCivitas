/**
 * What `look` and `open` say about the analyses of AICB 0.5.530.210 and .211: type cycles, the
 * kinds of methods by name, the entrances and their authorization, the tests per building, and the domain map with
 * the call that changes it (way 1). One short line per analysis, once per analysis (`factLines`, beside
 * `evidenceLines`), and per selection what the model says about the first selected node (`selectionFactLines`).
 */

import {
  diagnosticsLens,
  refactorList,
  cycleOfType,
  domainLens,
  methodKinds,
  modelEvidence,
  securityLens,
  testsOf,
  testsCountText,
  typeCycles,
  type DiagnosticsLens,
  type DomainLens,
  type Model,
  type ModelEvidence,
  type SecurityLens,
  type TypeCycles,
  type HealthView,
  layerRuleLine,
} from "@codecivitas/core";
import { DOMAIN_RULES_TOOL } from "./domain-rules.js";
import { codeFactsOf } from "./code-facts.js";
import { facts215Lines, findingsLensLines, lens215Lines, selection215Lines } from "./facts-215.js";
import type { LensMetric } from "@codecivitas/core";

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** Kinds of methods named in `look` at most; the rest is counted. */
const KINDS_SHOWN = 3;
/** Steps of a cycle's path named at most. */
const PATH_SHOWN = 6;
/** Tests named per selection at most. */
const TESTS_SHOWN = 3;

const cyclesOf = new WeakMap<Model, TypeCycles>();
const domainsOf = new WeakMap<Model, DomainLens | null>();
const securityOf = new WeakMap<Model, SecurityLens | null>();

function cycles(model: Model): TypeCycles {
  let c = cyclesOf.get(model);
  if (!c) cyclesOf.set(model, (c = typeCycles(model)));
  return c;
}

function domains(model: Model): DomainLens | null {
  if (!domainsOf.has(model)) domainsOf.set(model, domainLens(model));
  return domainsOf.get(model)!;
}

const diagnosticsCache = new WeakMap<Model, DiagnosticsLens | null>();

function diagnosticsOf(model: Model): DiagnosticsLens | null {
  if (!diagnosticsCache.has(model)) diagnosticsCache.set(model, diagnosticsLens(model));
  return diagnosticsCache.get(model)!;
}

function security(model: Model): SecurityLens | null {
  if (!securityOf.has(model)) securityOf.set(model, securityLens(model));
  return securityOf.get(model)!;
}

/** Words for the kinds of entrances, by entry kind (an entrance by its routing attribute alone is a routed method). */
const ENTRANCE_WORDS: Record<string, string> = {
  action: "controller action",
  pageHandler: "page handler",
  hubMethod: "hub method",
  mcpTool: "MCP tool",
  route: "routed method",
};

/** How tests reach a method of the refactor list. */
const TEST_STATE_WORDS: Record<string, string> = {
  none: "no test reaches it",
  indirect: "it runs under tests that do not aim at it",
  unknown: "whether tests reach it is not known",
};

/** The example of a domain map an agent can follow. */
const MAP_EXAMPLE = '[{"namespace":"Shop.Billing","domain":"Billing"},{"project":"Shop.Tests","domain":"Tests"}]';

/**
 * The lines of the new analyses, each only when the model carries it. The cycles are named as the provider found them
 * (a model without `analyses.cycles` gets the lens from its relations, but `look` stays as it was for it).
 */
export function factLines(model: Model, e: ModelEvidence = modelEvidence(model)): string[] {
  const out: string[] = [];
  if (e.cycles && e.cycles.count > 0) {
    const c = cycles(model);
    const nested = c.cycles.filter((x) => x.nested).length;
    // Two counts of cycles: the provider's, each type on its own, and the lens architecture's.
    out.push(`Type cycles: ${fmt(e.cycles.count)} over ${plural(e.cycles.types, "type")}, the largest of ${fmt(e.cycles.largest)}${nested > 0 ? `; ${fmt(nested)} of them only a type with its nested types` : ""}. The lens architecture counts them otherwise: it merges nested types into their outer type and leaves tests apart.`);
  }
  if (e.returnsSemantic) {
    const k = methodKinds(model);
    const total = k ? k.values.reduce((n, v) => n + v.members, 0) : 0;
    if (k && total > 0) {
      const shown = k.values.slice(0, KINDS_SHOWN).map((v) => `${fmt(v.members)} ${v.value}`);
      const rest = total - k.values.slice(0, KINDS_SHOWN).reduce((n, v) => n + v.members, 0);
      out.push(`Method kinds by name (a hint, not read from the body): ${shown.join(", ")}${rest > 0 ? ` and ${fmt(rest)} more` : ""} of ${plural(total, "method")} with a kind.`);
    }
  }
  const s = e.attributes ? security(model) : null;
  if (s && s.entrances.length > 0) {
    const t = s.totals;
    const kinds = new Map<string, number>();
    for (const x of s.entrances) {
      const kind = x.by.find((b) => b !== "route" && b in ENTRANCE_WORDS) ?? "route";
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    const what = [...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => plural(n, ENTRANCE_WORDS[k]!)).join(", ");
    const access =
      t.required + t.anonymous === 0
        ? "none carries [Authorize] or [AllowAnonymous], so whether a caller must be authorized is not known (a base class or a global policy may require it)"
        : `${fmt(t.required)} ${t.required === 1 ? "requires" : "require"} authorization, ${fmt(t.anonymous)} ${t.anonymous === 1 ? "allows" : "allow"} anonymous callers, ${fmt(t.unknown)} unknown (no attribute says; a base class or a global policy may still require it)`;
    out.push(`Entrances: ${what}; ${access}.`);
  }
  if (e.testedBy && e.testedBy.types + e.testedBy.members > 0) {
    const tests = model.analyses?.testedBy?.tests;
    out.push(`Tests per building: ${typeof tests === "number" ? `${plural(tests, "test")} reach ` : "tests reach "}${plural(e.testedBy.types, "type")} and ${plural(e.testedBy.members, "member")}${e.testedBy.cap ? ` (at most ${fmt(e.testedBy.cap)} listed each)` : ""}; from recorded calls, no test was run.`);
  }
  if (e.refactor && e.refactor.listed > 0) {
    const r = refactorList(model)!;
    const top = r.entries[0]!;
    const last = r.entries[r.entries.length - 1]!;
    out.push(`Refactor list: ${fmt(r.entries.length)}${r.candidates !== null && r.candidates > r.entries.length ? ` of ${fmt(r.candidates)}` : ""} complex methods no test aims at, by complexity (${fmt(top.complexity)} down to ${fmt(last.complexity)}); first ${top.name ?? top.member} (${TEST_STATE_WORDS[top.testState] ?? top.testState}).`);
  }
  if (e.diagnostics) {
    const d = e.diagnostics;
    if (d.verdict === "notRun" || !d.counts) out.push(`Compiler diagnostics were not run${d.reason ? `: ${d.reason.replace(/\.$/, "")}` : ""}. That is not "no errors": nothing was compiled.`);
    else {
      const c = d.counts;
      const partial = d.verdict === "complete" ? "" : `; ${d.verdict}: some projects did not resolve their references, their diagnostics are not counted`;
      // `onTypes` of the analysis counts diagnostics on the lines of types, not types: said as such.
      const located = diagnosticsPlaces(model, d.types);
      out.push(`Compiler (in memory, no build): ${plural(c.errors, "error")}, ${plural(c.warnings, "warning")}, ${plural(c.infos, "info")}${located}${partial}.${staleRestoreText(model, c)}`);
    }
  }
  if (e.audit) {
    const a = e.audit;
    const severities = (["critical", "high", "moderate", "low"] as const).filter((k) => a.bySeverity[k] > 0).map((k) => `${fmt(a.bySeverity[k])} ${k}`);
    const unchecked = a.notChecked > 0 ? `; ${plural(a.notChecked, "project")} not audited` : "";
    if (a.audited === 0 && a.findings === 0) out.push("Package audit: no project could be audited (no restore output with audit data), so nothing is known about vulnerable packages.");
    else out.push(
      a.findings > 0
        ? `Vulnerable packages: ${fmt(a.findings)} (worst severity: ${severities.join(", ")}), direct and transitive${unchecked}.`
        : `Package audit: no known vulnerabilities${a.audited !== null ? ` in ${plural(a.audited, "audited project")}` : ""}${unchecked}.`,
    );
  }
  if (e.domainMap) {
    const types = model.types.length;
    out.push(
      e.domainMap.rules > 0
        ? `Domain map: ${plural(e.domainMap.rules, "rule")} give ${fmt(e.domainMap.types)} of ${plural(types, "type")} a domain. To change it, call ${DOMAIN_RULES_TOOL} with sessionId (the solution) and domainRulesJson (the whole map, a JSON array of {namespace, project, domain}). Then export_model again.`
        : `No domain map yet: to give districts a business domain, call ${DOMAIN_RULES_TOOL} with sessionId (the solution) and domainRulesJson, e.g. '${MAP_EXAMPLE}' (namespace prefix, longest wins); it writes <Solution>.aicb.json beside the solution. Then export_model again.`,
    );
  }
  // AICB 0.5.530.215: effects, wiring, findings, routes, from the lens data of the model.
  out.push(...facts215Lines(codeFactsOf(model)));
  return out;
}

/**
 * For the first selected type or member: the cycle it stands in, its domain, the tests that reach it and, for an
 * entrance, its authorization. Empty when the model says none of it.
 */
export function selectionFactLines(model: Model, selected: readonly string[], label: (id: string) => string): string[] {
  const id = selected[0];
  if (!id) return [];
  const out: string[] = [];
  const type = model.types.find((t) => t.id === id);
  const member = type ? undefined : model.members?.find((m) => m.id === id);
  if (!type && !member) return [];
  if (type) {
    const c = cycleOfType(cycles(model), id);
    if (c) {
      // A closed path through the selected type itself: the provider's path runs through the
      // first type of the cycle, which is seldom the one selected.
      const path = c.path.includes(id) ? rotated(c.path, id) : cycleThrough(model, c.types, id);
      // Nested types count on their own here, unlike in the lens architecture: said where the cycle holds one.
      const withNested = !c.nested && model.types.some((t) => typeof t.outer === "string" && c.types.includes(t.id));
      const counted = `${plural(c.types.length, "type")}${c.nested ? " (a type with its nested types)" : withNested ? ", each nested type on its own" : ""}`;
      if (path.length === 0) out.push(`${label(id)} stands in a type cycle of ${counted}.`);
      else {
        const steps = path.slice(0, PATH_SHOWN).map(label);
        const closing = path.length > PATH_SHOWN ? `… (${plural(path.length - PATH_SHOWN, "step")} more)` : label(path[0]!);
        out.push(`${label(id)} stands in a type cycle of ${counted}: ${[...steps, closing].join(" → ")}.`);
      }
    }
    const d = domains(model)?.byType[id];
    if (d) out.push(`Domain of ${label(id)}: ${d.value} (${d.source === "rule" ? `from the domain map${d.rule ? `, rule ${d.rule}` : ""}` : d.source === "explicit" ? "stated by its author" : d.source}).`);
  }
  const node = type ?? member!;
  const tests = model.analyses?.testedBy ? testsOf(node) : null;
  if (tests) {
    const names = tests.tests.slice(0, TESTS_SHOWN).map((t) => label(t.testMethod));
    out.push(`Tests that reach ${label(id)}: ${testsCountText(tests)} (${names.join(", ")}${tests.tests.length > TESTS_SHOWN ? ", …" : ""}).`);
  }
  if (type) {
    // Which namespace rule gave the layer (AICB 0.5.530.219), where the model carries the rules.
    const rule = layerRuleLine(model, type);
    if (rule) out.push(`${label(id)}: ${rule}.`);
    const d = diagnosticsOf(model);
    const c = d?.byType[id];
    if (c) {
      const first = d!.itemsByType[id]?.[0];
      out.push(`Compiler on ${label(id)}: ${plural(c.errors, "error")}, ${plural(c.warnings, "warning")}, ${plural(c.infos, "info")}${first ? ` (first: ${first.id} line ${first.line}: ${first.message.length > 120 ? `${first.message.slice(0, 117)}...` : first.message})` : ""}${d!.staleByType[id] ? `; ${fmt(d!.staleByType[id]!)} of the listed ones in out-of-date restore output (dotnet restore clears them)` : ""}.`);
    }
  }
  if (member) {
    const entry = model.analyses?.refactorPriority ? refactorList(model)?.entries.find((x) => x.member === id) : undefined;
    if (entry) out.push(`${label(id)} is number ${entry.rank} of the refactor list: complexity ${fmt(entry.complexity)}, ${TEST_STATE_WORDS[entry.testState] ?? entry.testState}.`);
    const entrance = security(model)?.entrances.find((x) => x.member === id);
    if (entrance) {
      // Stated at the Map call or its route group (AICB 0.5.530.215), where no attribute stands.
      const stated = entrance.statedAt === "group" ? "on the route group" : entrance.statedAt === "route" ? "on the route" : null;
      const access =
        entrance.access === "required"
          ? `requires authorization (${stated ?? (entrance.from === "type" ? "on its type" : "on the method")})`
          : entrance.access === "anonymous"
            ? `allows anonymous callers${stated ? ` (${stated})` : ""}`
            : "authorization unknown (no attribute says)";
      const routes = entrance.routes && entrance.routes.length > 0 ? `; routes ${entrance.routes.slice(0, 3).join(", ")}${entrance.routes.length > 3 ? ", …" : ""}` : "";
      out.push(`${label(id)} is an entrance (${entrance.by.join(", ")}${entrance.verbs.length > 0 ? `, ${entrance.verbs.join("/")}` : ""}${entrance.route ? ` ${entrance.route}` : ""}${routes}); ${access}.`);
    }
  }
  // AICB 0.5.530.215: effects with the chain to their cause, who builds it, findings, routes.
  out.push(...selection215Lines(model, codeFactsOf(model), selected, label));
  return out;
}

/**
 * Where the diagnostics stand: ": 68 on 22 types, 8 on no type" (`onTypes` and `outsideTypes` of the analysis count
 * diagnostics, not types; "on no type": outside any type's lines or without a source location), or " on 22 types" when
 * the analysis does not say.
 */
function diagnosticsPlaces(model: Model, types: number): string {
  const a = model.analyses?.diagnostics;
  const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
  const onTypes = count(a?.onTypes);
  if (onTypes === null) return types > 0 ? ` on ${plural(types, "type")}` : "";
  const u = a?.unlocated;
  const elsewhere = (count(a?.outsideTypes) ?? 0) + (u ? (count(u.errors) ?? 0) + (count(u.warnings) ?? 0) + (count(u.infos) ?? 0) : 0);
  return `: ${fmt(onTypes)} on ${plural(types, "type")}${elsewhere > 0 ? `, ${fmt(elsewhere)} on no type` : ""}`;
}

/**
 * How many of the diagnostics stand in projects whose restore output is out of date (AICB
 * 0.5.530.213, `staleRestore`), which `dotnet restore` clears. Empty when the analysis names none.
 */
export function staleRestoreText(model: Model, counts: { errors: number; warnings: number; infos: number }, short = false): string {
  const d = diagnosticsOf(model);
  const s = d?.inStaleRestore;
  if (!d || !s || d.staleRestore.length === 0) return "";
  const n = s.errors + s.warnings + s.infos;
  if (n === 0) return "";
  const all = s.errors === counts.errors && s.warnings === counts.warnings && s.infos === counts.infos;
  const which = all ? "All of them come" : `${fmt(n)} of them (${plural(s.errors, "error")}) ${n === 1 ? "comes" : "come"}`;
  if (short) return ` ${which} from out-of-date restore output in ${plural(d.staleRestore.length, "project")}: dotnet restore clears them.`;
  return ` ${which} from out-of-date restore output in ${plural(d.staleRestore.length, "project")} (a package version differs from the project file), likely not errors of the code: dotnet restore clears them.`;
}

/** A closed path that starts at `id` (which it holds). */
function rotated(path: readonly string[], id: string): string[] {
  const i = path.indexOf(id);
  return [...path.slice(i), ...path.slice(0, i)];
}

/**
 * A shortest closed path from `id` back to it over the relations inside a cycle (`types`), breadth first, as the
 * provider defines a cycle (every relation but those only a documentation cref makes). Empty when none is found.
 */
function cycleThrough(model: Model, types: readonly string[], id: string): string[] {
  const inside = new Set(types);
  const succ = new Map<string, Set<string>>();
  for (const e of model.edges) {
    if (e.docCrefOnly === true || e.from === e.to || !inside.has(e.from) || !inside.has(e.to)) continue;
    let s = succ.get(e.from);
    if (!s) succ.set(e.from, (s = new Set()));
    s.add(e.to);
  }
  const from = new Map<string, string | null>([[id, null]]);
  const queue = [id];
  for (let q = 0; q < queue.length; q++) {
    const v = queue[q]!;
    for (const w of [...(succ.get(v) ?? [])].sort()) {
      if (w === id) {
        const path: string[] = [];
        for (let x: string | null = v; x !== null; x = from.get(x) ?? null) path.push(x);
        return path.reverse();
      }
      if (from.has(w)) continue;
      from.set(w, v);
      queue.push(w);
    }
  }
  return [];
}

/** The lenses whose data is the lens data of the model (`codeFacts`; effects and wiring too). */
export const FACT_LENSES: readonly string[] = ["domain", "security", "health", "effects", "wiring"];

/**
 * What the lenses Domain, Security and Health show, for `look` and `show` when the scene's lens is
 * one of them: one or two sentences from the lens data (`codeFactsOf`), and why a lens has nothing to show. Empty for
 * any other lens.
 */
/**
 * The view of the lens Health the window shows, by the window's rule (`healthViewOf` in the view):
 * the one asked for (`scene.healthView`), else the compiler when it ran, else the refactor list; a coverage file alone
 * (no compiler run, no refactor list) shows its view.
 */
export function healthViewShown(model: Model, asked: HealthView | undefined, coverageReady: boolean): HealthView {
  if (asked) return asked;
  const f = codeFactsOf(model);
  const ran = !!f.diagnostics && f.diagnostics.verdict !== "notRun";
  if (!ran && !f.refactor && coverageReady) return "coverage";
  // The findings alone (no compiler run, no refactor list, no coverage file): their view.
  if (!ran && !f.refactor && f.findings) return "findings";
  return ran || !f.refactor ? "compiler" : "refactor";
}

export function factLensLines(model: Model, lens: string, way?: "agent" | "provider", metric?: LensMetric | null): string[] {
  if (!FACT_LENSES.includes(lens)) return [];
  const f = codeFactsOf(model);
  // AICB 0.5.530.215: the lenses Effects and Wiring, the sight Routes of Security.
  const more = lens215Lines(f, lens, metric);
  if (more) return more;
  if (lens === "domain") {
    const d = f.domain;
    if (!d) return ["The lens domain has nothing to show: the analysis says nothing about business domains (it needs the part semantics, AICB 0.5.530.209 or later)."];
    const typed = Object.keys(d.byType).length;
    if (typed === 0) return [`The lens domain has nothing to show yet: no type has a domain. Give districts one in the window's zoning plan, or call ${DOMAIN_RULES_TOOL} with a domain map.`];
    const shown = d.values.slice(0, KINDS_SHOWN).map((v) => `${v.value} ${fmt(v.types)}`);
    const rest = d.values.length - shown.length;
    return [
      `The lens domain colours ${fmt(typed)} of ${plural(model.types.length, "type")} by their domain (${shown.join(", ")}${rest > 0 ? ` and ${plural(rest, "more domain")}` : ""}); districts and cities by their dominant one; types without a domain stay grey, nothing is guessed.`,
    ];
  }
  if (lens === "security") {
    const s = f.security;
    if (!s) return ["The lens security has nothing to show: the analysis carries neither attributes nor entry kinds (it needs the part attributes, AICB 0.5.530.211 or later)."];
    if (s.entrances.length === 0) return ["The lens security finds no entrance from outside: no routing attribute ([HttpGet], [Route], …), controller action, page handler, hub method or MCP tool."];
    const t = s.totals;
    const buildings = Object.keys(s.byType).length;
    // Without attributes (an analysis before AICB 0.5.530.211) only the kinds are known: said once, plainly.
    if (!s.attributesRead) {
      return [`The lens security marks ${plural(s.entrances.length, "entrance")} on ${plural(buildings, "building")} by their kind alone: the analysis carries no attributes (the part attributes, AICB 0.5.530.211 or later), so for none of them is it known whether a caller must sign in.`];
    }
    return [
      `The lens security marks ${plural(s.entrances.length, "entrance")} on ${plural(buildings, "building")}: ${fmt(t.required)} need a sign-in, ${fmt(t.anonymous)} allow anonymous callers, ${fmt(t.unknown)} unknown. Unknown is not open: a base class, a global filter or a fallback policy may still require it.`,
    ];
  }
  const out: string[] = [];
  const d = f.diagnostics;
  // Who brings the part: on way 1 the agent's export, which look then names.
  const turnOn =
    way === "agent" ? "the user turns it on in the window; look then names the export_model call that brings it" : way === "provider" ? "the user turns it on in the window, which analyses again" : "the user turns it on in the window";
  if (!d) out.push(`Compiler diagnostics are not in the analysis (the part diagnostics, written on request: about 11 s on a large solution; ${turnOn}).`);
  else if (d.verdict === "notRun" || !d.counts) out.push(`Compiler diagnostics were not run${d.reason ? ` (${d.reason.replace(/\.$/, "")})` : ""}: the lens health shows nothing known, never a clean city.`);
  else {
    const types = Object.keys(d.byType).length;
    out.push(`The lens health marks ${plural(types, "building")} with compiler diagnostics: ${plural(d.counts.errors, "error")}, ${plural(d.counts.warnings, "warning")}${d.verdict === "complete" ? "" : ` (${d.verdict}: ${plural(d.incompleteProjects.length, "project")} not counted)`}.${staleRestoreText(model, d.counts, true)}`);
  }
  const r = f.refactor;
  if (!r) out.push("The refactor list is not in the analysis (the part refactorPriority, AICB 0.5.530.212 or later).");
  else out.push(r.entries.length === 0 ? "The refactor list is empty: no complex method lacks a test that aims at it." : `The refactor list ranks ${fmt(r.entries.length)}${r.candidates !== null && r.candidates > r.entries.length ? ` of ${fmt(r.candidates)}` : ""} complex methods no test aims at; the window lists them in that order (lens health, sight refactor list).`);
  return out;
}
