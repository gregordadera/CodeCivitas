/**
 * The lens Health: what needs repair first? Two views of one question,
 * switched in the panel Lenses and the filter bar: the compiler's errors and warnings per building
 * (`lens-diagnostics.ts`), and the refactor list, the complex methods no test aims at (`lens-refactor.ts`). Pure logic
 * without DOM or three.js.
 *
 * Decisions:
 *
 * - **Not run is not clean.** Without the part diagnostics, or with the verdict `notRun`, the city stays in daylight
 *   and the legend says why and how to turn the compiler on; it never shows a city without red as "no errors".
 *   `partial` and `inconclusive` say which projects are not counted, and their buildings are hatched grey ("not
 *   counted"), so a quiet city there is not read as clean.
 * - **Errors before warnings.** A building with an error is red, one with only warnings amber; infos alone are not
 *   drawn (they are counted in the key and listed on the card). Diagnostics without a place (a reference that does not
 *   bind) are on no building: the legend and the key count them.
 * - **The refactor list in the provider's order** (by complexity, no score): the buildings of its methods glow in a
 *   ramp by rank, the first ten carry their rank ("#1 Parse"). The test state is said in words: "no test reaches it",
 *   "runs under tests that do not aim at it", "not known".
 * - **A view per list.** Which one is shown is asked for by the user or the agent (`HealthView`, in the scene as
 *   `healthView`); the default is the compiler when it ran, else the refactor list.
 */

import {
  HEALTH_VIEWS,
  memberShortOfId,
  NodeKind,
  type CityPackage,
  type CodeFacts,
  type DiagnosticsLens,
  type HealthView,
  type RefactorEntry,
} from "@codecivitas/core";
import { HOT_RAMP_STOPS } from "../render/lens-ramp.js";
import { NodeState, type ArcLabel } from "../render/types.js";
import type { KeyRow, LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow, ListToggle } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { readableName } from "../ui/generated-names.js";
import { formatNumber } from "../ui/number.js";
import { localeVersion, messages } from "../i18n/i18n.js";
import {
  buildChip,
  buildFailureNotes,
  isUnconfirmed,
  liveCompilerCard,
  liveNotes,
  outdatedChip,
  restoreChip,
} from "./live.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { buildingsIn, factsMissing, type FactInput } from "./fact-lens.js";
import {
  coverageCard,
  coverageChips,
  coverageChoice,
  coverageHover,
  coverageKey,
  coverageLegend,
  coverageList,
  coverageMissing,
  coverageReady,
  paintCoverage,
  refactorCoverageCell,
  refactorCoverageColumn,
  refactorCoverageNote,
} from "./coverage-lens.js";
import type { CoverageInfo, TypeDetails } from "@codecivitas/core";
import {
  findingsCard,
  findingsChips,
  findingsChoice,
  findingsHover,
  findingsKey,
  findingsLegend,
  findingsList,
  findingsMissing,
  paintFindings,
} from "./findings-lens.js";

const m = messages("lens.health", {
  compiler: { en: "Compiler", de: "Compiler" },
  refactor: { en: "Refactor list", de: "Sanierungsliste" },
  compilerTitle: { en: "Errors and warnings of an in-memory compilation, per building", de: "Fehler und Warnungen einer Kompilierung im Speicher, je Gebäude" },
  refactorTitle: { en: "The complex methods no test aims at, most complex first", de: "Die komplexen Methoden, auf die kein Test zielt, komplexeste zuerst" },
  diagNone: {
    en: "The compiler's diagnostics are not in the analysis: they are written on request. Turn them on below (about 11 s more on a large solution).",
    de: "Die Diagnosen des Compilers sind nicht in der Analyse: Sie werden nur auf Anfrage geschrieben. Unten einschalten (bei einer großen Solution etwa 11 s mehr).",
  },
  diagNoneLine: { en: "compiler not asked for", de: "Compiler nicht angefordert" },
  notRun: { en: "The compiler did not run: {reason}. That is not “no errors”: nothing was compiled.", de: "Der Compiler lief nicht: {reason}. Das heißt nicht „keine Fehler“: Nichts wurde kompiliert." },
  notRunNoReason: { en: "The compiler did not run. That is not “no errors”: nothing was compiled.", de: "Der Compiler lief nicht. Das heißt nicht „keine Fehler“: Nichts wurde kompiliert." },
  notRunLine: { en: "compiler not run", de: "Compiler nicht gelaufen" },
  partial: {
    en: { one: "Partial: {count} project did not resolve its references; its diagnostics are not counted (hatched).", other: "Partial: {count} projects did not resolve their references; their diagnostics are not counted (hatched)." },
    de: { one: "Teilweise: {count} Projekt hat seine Verweise nicht aufgelöst; seine Diagnosen sind nicht gezählt (schraffiert).", other: "Teilweise: {count} Projekte haben ihre Verweise nicht aufgelöst; ihre Diagnosen sind nicht gezählt (schraffiert)." },
  },
  inconclusive: {
    en: { one: "Inconclusive: {count} project did not resolve its references, most of the code is not counted (hatched).", other: "Inconclusive: {count} projects did not resolve their references, most of the code is not counted (hatched)." },
    de: { one: "Nicht aussagekräftig: {count} Projekt hat seine Verweise nicht aufgelöst, der größte Teil des Codes ist nicht gezählt (schraffiert).", other: "Nicht aussagekräftig: {count} Projekte haben ihre Verweise nicht aufgelöst, der größte Teil des Codes ist nicht gezählt (schraffiert)." },
  },
  clean: { en: "The compiler found no error and no warning on any building.", de: "Der Compiler fand an keinem Gebäude einen Fehler oder eine Warnung." },
  cleanLine: { en: "no error, no warning", de: "kein Fehler, keine Warnung" },
  errors: { en: { one: "{count} error", other: "{count} errors" }, de: { one: "{count} Fehler", other: "{count} Fehler" } },
  warnings: { en: { one: "{count} warning", other: "{count} warnings" }, de: { one: "{count} Warnung", other: "{count} Warnungen" } },
  infos: { en: { one: "{count} info", other: "{count} infos" }, de: { one: "{count} Hinweis", other: "{count} Hinweise" } },
  withErrors: { en: "with errors", de: "mit Fehlern" },
  withWarnings: { en: "only warnings", de: "nur Warnungen" },
  notCounted: { en: "not counted", de: "nicht gezählt" },
  unlocated: { en: "{count} without a place (on no building)", de: "{count} ohne Ort (an keinem Gebäude)" },
  unlocatedNote: { en: "Diagnostics without a place in the code (a reference that does not bind) stand on no building: {list}.", de: "Diagnosen ohne Ort im Code (ein Verweis, der nicht bindet) stehen an keinem Gebäude: {list}." },
  outsideNote: { en: { one: "{count} listed diagnostic stands outside any type (usings, a namespace, top-level statements).", other: "{count} listed diagnostics stand outside any type (usings, a namespace, top-level statements)." }, de: { one: "{count} aufgeführte Diagnose steht außerhalb jedes Typs (Usings, ein Namespace, Anweisungen auf oberster Ebene).", other: "{count} aufgeführte Diagnosen stehen außerhalb jedes Typs (Usings, ein Namespace, Anweisungen auf oberster Ebene)." } },
  stale: { en: "{count} from out-of-date restore output: run dotnet restore", de: "{count} aus veralteter Restore-Ausgabe: dotnet restore ausführen" },
  staleLine: { en: "{count} from old restore", de: "{count} aus altem Restore" },
  staleRow: { en: "only out-of-date restore output", de: "nur veraltete Restore-Ausgabe" },
  staleNote: {
    en: "Out-of-date restore output: in {projects} a declared package version differs from the restored one. {list} likely go away after `dotnet restore`; they are drawn apart (hatched violet), not as errors of the code.",
    de: "Veraltete Restore-Ausgabe: In {projects} weicht eine angegebene Paketversion von der wiederhergestellten ab. {list} verschwinden wahrscheinlich nach `dotnet restore`; sie sind getrennt gezeichnet (violett schraffiert), nicht als Fehler des Codes.",
  },
  staleItem: { en: "(out-of-date restore output)", de: "(veraltete Restore-Ausgabe)" },
  cardStale: { en: "All of them from out-of-date restore output: run dotnet restore.", de: "Alle aus veralteter Restore-Ausgabe: dotnet restore ausführen." },
  inMemoryNote: { en: "From an in-memory compilation while the model was written; no build was run.", de: "Aus einer Kompilierung im Speicher beim Schreiben des Modells; kein Build wurde ausgeführt." },
  infosNote: { en: "Infos are counted, not drawn.", de: "Hinweise werden gezählt, nicht gezeichnet." },
  diagTitle: { en: "Compiler diagnostics", de: "Diagnosen des Compilers" },
  refactorNone: { en: "The refactor list is not in the analysis: it needs AICB 0.5.530.212 or later.", de: "Die Sanierungsliste ist nicht in der Analyse: Dafür braucht es AICB 0.5.530.212 oder neuer." },
  refactorEmpty: { en: "The refactor list is empty: no complex method lacks a test that aims at it.", de: "Die Sanierungsliste ist leer: Keiner komplexen Methode fehlt ein Test, der auf sie zielt." },
  refactorEmptyLine: { en: "refactor list empty", de: "Sanierungsliste leer" },
  refactorKeyTitle: { en: { one: "Refactor list · {count} method", other: "Refactor list · {count} methods" }, de: { one: "Sanierungsliste · {count} Methode", other: "Sanierungsliste · {count} Methoden" } },
  rankTop: { en: "places 1 to 10", de: "Plätze 1 bis 10" },
  rankMid: { en: "places 11 to 25", de: "Plätze 11 bis 25" },
  rankRest: { en: "places 26 and after", de: "Plätze ab 26" },
  // The legend line with its count: the band ends in a number itself ("places 1 to 10 10" read as one number).
  rankCount: { en: "{band} ({count})", de: "{band} ({count})" },
  refactorNote: {
    en: "By cyclomatic complexity, as the analysis ranked them; no score. A method reached only through an interface or a virtual call counts as reached by no test (a test double may stand in there).",
    de: "Nach zyklomatischer Komplexität, wie die Analyse sie geordnet hat; keine Punktzahl. Eine Methode, die nur über eine Schnittstelle oder einen virtuellen Aufruf erreicht wird, gilt als von keinem Test erreicht (dort kann ein Test-Double einspringen).",
  },
  candidates: { en: "The first {listed} of {count} methods the rule finds.", de: "Die ersten {listed} von {count} Methoden, die die Regel findet." },
  testNone: { en: "no test reaches it", de: "kein Test erreicht sie" },
  testIndirect: { en: "runs under tests that do not aim at it", de: "läuft unter Tests, die nicht auf sie zielen" },
  testIndirectDepth: {
    en: { one: "runs under tests that do not aim at it, {count} call behind", other: "runs under tests that do not aim at it, {count} calls behind" },
    de: { one: "läuft unter Tests, die nicht auf sie zielen, {count} Aufruf dahinter", other: "läuft unter Tests, die nicht auf sie zielen, {count} Aufrufe dahinter" },
  },
  testUnknown: { en: "not known whether tests reach it", de: "nicht bekannt, ob Tests sie erreichen" },
  rank: { en: "#{rank}", de: "#{rank}" },
  rankLabel: { en: "#{rank} {name}", de: "#{rank} {name}" },
  cardDiag: { en: "Compiler: {list}", de: "Compiler: {list}" },
  cardDiagNone: { en: "Compiler: no error and no warning here.", de: "Compiler: hier kein Fehler und keine Warnung." },
  cardNotCounted: { en: "Compiler: not counted (its project did not resolve its references).", de: "Compiler: nicht gezählt (sein Projekt hat seine Verweise nicht aufgelöst)." },
  cardItem: { en: "{id} line {line}: {message}", de: "{id} Zeile {line}: {message}" },
  cardRefactor: { en: { one: "On the refactor list: {list}", other: "On the refactor list: {list}" }, de: { one: "Auf der Sanierungsliste: {list}", other: "Auf der Sanierungsliste: {list}" } },
  cardRefactorItem: { en: "#{rank} {name} (complexity {complexity}, {tests})", de: "#{rank} {name} (Komplexität {complexity}, {tests})" },
  cardRefactorNone: { en: "Not on the refactor list.", de: "Nicht auf der Sanierungsliste." },
  cardPlaceDiag: { en: { one: "Compiler here: {list} on {count} building", other: "Compiler here: {list} on {count} buildings" }, de: { one: "Compiler hier: {list} an {count} Gebäude", other: "Compiler hier: {list} an {count} Gebäuden" } },
  cardPlaceRefactor: { en: { one: "{count} method of the refactor list here, #{rank}", other: "{count} methods of the refactor list here, first #{rank}" }, de: { one: "{count} Methode der Sanierungsliste hier, #{rank}", other: "{count} Methoden der Sanierungsliste hier, zuerst #{rank}" } },
  colRank: { en: "#", de: "#" },
  colMethod: { en: "Method", de: "Methode" },
  colBuilding: { en: "Building", de: "Gebäude" },
  colComplexity: { en: "Complexity", de: "Komplexität" },
  colTests: { en: "Tests", de: "Tests" },
  colErrors: { en: "Errors", de: "Fehler" },
  colWarnings: { en: "Warnings", de: "Warnungen" },
  colWhere: { en: "Where", de: "Wo" },
  listRefactor: {
    en: { one: "Refactor list: {count} complex method no test aims at", other: "Refactor list: {count} complex methods no test aims at" },
    de: { one: "Sanierungsliste: {count} komplexe Methode, auf die kein Test zielt", other: "Sanierungsliste: {count} komplexe Methoden, auf die kein Test zielt" },
  },
  listDiag: { en: "Buildings with compiler diagnostics, errors first", de: "Gebäude mit Diagnosen des Compilers, Fehler zuerst" },
  // Live diagnostics after a save.
  nothingListed: { en: "Nothing listed, but the answer is not complete.", de: "Nichts aufgeführt, aber die Antwort ist nicht vollständig." },
  nothingListedLine: { en: "not complete", de: "unvollständig" },
  nothingConfirmed: { en: "Nothing listed, but not confirmed: a design-time build reported a failure.", de: "Nichts aufgeführt, aber nicht bestätigt: Ein Design-Time-Build meldete einen Fehler." },
  nothingConfirmedLine: { en: "unconfirmed", de: "unbestätigt" },
  unconfirmedRow: { en: "unconfirmed (design-time build)", de: "unbestätigt (Design-Time-Build)" },
  atLeast: { en: "at least {list}", de: "mindestens {list}" },
  liveChip: { en: "live", de: "live" },
});

/** A live answer that does not list everything: no count of it is the whole, and none says "0". */
const liveIncomplete = (d: DiagnosticsLens): boolean => d.live !== undefined && !d.live.complete;
/** Nothing listed proves nothing: the answer is incomplete, or a design-time build reported a failure. */
const unproven = (d: DiagnosticsLens): boolean => liveIncomplete(d) || d.live?.unconfirmed !== undefined;
const nothingKey = (d: DiagnosticsLens) => (liveIncomplete(d) ? "nothingListed" : d.live?.unconfirmed ? "nothingConfirmed" : "clean");
const lowerBound = (d: DiagnosticsLens, text: string): string => (liveIncomplete(d) ? m("atLeast", { list: text }) : text);
const noteRows = (notes: readonly string[]): LegendItem[] => notes.map((text) => ({ swatch: "none" as const, text }));

/**
 * The views of the lens Health; `coverage`: measured test coverage from a coverage file. Part of
 * the scene (`Scene.healthView`), so the list lives in core.
 */
export { HEALTH_VIEWS, type HealthView } from "@codecivitas/core";

/** Colours of the compiler's findings, and of what is not counted. */
export const HEALTH_COLORS = {
  error: "#e5484d",
  warning: "#f2a23a",
  notCounted: "#7d858f",
  /** Only items of out-of-date restore output (AICB 0.5.530.213): likely gone after `dotnet restore`. Light, so the hatched
   *  buildings stand out of the dark city of the lens. */
  stale: "#c3b5ff",
  /** Floors: a member without a finding. */
  idle: "#4a5260",
} as const;

/**
 * Colours of the ranks of the refactor list, places 1 to 10 first: the most urgent the strongest colour (vermilion),
 * then amber, the rest pale cream. Check III found the scale the other way round: the first ten pale cream, the most
 * urgent the palest on the legend and by day.
 */
export const RANK_COLORS = [HOT_RAMP_STOPS[3]!, HOT_RAMP_STOPS[4]!, HOT_RAMP_STOPS[5]!] as const;
/** Methods of the refactor list that carry their rank above their building. */
export const RANKS_NAMED = 10;

const fmt = (n: number) => formatNumber(n);

/** The rank band of a place in the list: 0 for 1 to 10, 1 for 11 to 25, 2 after. */
export const rankBand = (rank: number): number => (rank <= 10 ? 0 : rank <= 25 ? 1 : 2);

/** How tests reach a method of the refactor list, in words. */
export function testStateText(e: Pick<RefactorEntry, "testState" | "depth">): string {
  if (e.testState === "none") return m("testNone");
  if (e.testState === "indirect") return e.depth !== undefined ? m("testIndirectDepth", { count: e.depth }) : m("testIndirect");
  return m("testUnknown");
}

/** The view shown: the one asked for when it has data, else the one that has. */
export function healthViewOf(facts: CodeFacts | null, asked: HealthView | null, coverage?: CoverageInfo | null): HealthView {
  const ran = !!facts?.diagnostics && facts.diagnostics.verdict !== "notRun";
  if (asked === "compiler" || asked === "refactor" || asked === "coverage" || asked === "findings") return asked;
  // A coverage file alone (no compiler run, no refactor list): its view.
  if (!ran && !facts?.refactor && coverageReady(coverage)) return "coverage";
  // The findings alone (AICB 0.5.530.215): their view.
  if (!ran && !facts?.refactor && facts?.findings) return "findings";
  return ran || !facts?.refactor ? "compiler" : "refactor";
}

/** Why the view has nothing to show; null when it has (a clean compile is something to show). */
export function healthMissing(input: FactInput, view: HealthView): string | null {
  if (view === "coverage") return coverageMissing(input);
  if (view === "findings") return findingsMissing(input);
  const missing = factsMissing(input);
  if (missing) return missing;
  const f = input.facts!;
  if (view === "refactor") return f.refactor ? null : m("refactorNone");
  const d = f.diagnostics;
  if (!d) return input.hostNote ?? m("diagNone");
  if (d.verdict === "notRun" || !d.counts) return d.reason ? m("notRun", { reason: d.reason.replace(/\.$/, "") }) : m("notRunNoReason");
  return null;
}

/** The view switch: two choices, with why one has no data. */
export function healthChoices(input: FactInput, view: HealthView): { view: HealthView; label: string; title: string; on: boolean }[] {
  return HEALTH_VIEWS.map((v) =>
    v === "coverage"
      ? { view: v, ...coverageChoice(input), on: v === view }
      : v === "findings"
        ? { view: v, ...findingsChoice(input), on: v === view }
        : { view: v, label: m(v), title: healthMissing(input, v) ?? m(v === "compiler" ? "compilerTitle" : "refactorTitle"), on: v === view },
  );
}

/** Every listed item of the type stands in out-of-date restore output (AICB 0.5.530.213). */
export function staleOnly(d: DiagnosticsLens, typeId: string): boolean {
  const stale = d.staleByType?.[typeId] ?? 0;
  return stale > 0 && stale === (d.itemsByType[typeId]?.length ?? 0);
}

/** Errors and warnings without those of out-of-date restore output. */
function realCounts(d: DiagnosticsLens): { errors: number; warnings: number; staleErrors: number; staleWarnings: number } {
  const c = d.counts!;
  const s = d.inStaleRestore;
  return { errors: c.errors - (s?.errors ?? 0), warnings: c.warnings - (s?.warnings ?? 0), staleErrors: s?.errors ?? 0, staleWarnings: s?.warnings ?? 0 };
}

/** Buildings of projects whose diagnostics are not counted. */
function notCountedNodes(input: FactInput, d: DiagnosticsLens): Set<number> {
  const out = new Set<number>();
  if (d.verdict === "complete") return out;
  for (const p of d.incompleteProjects) {
    const node = input.indexOf(p);
    if (node !== undefined) for (const b of buildingsIn(input.city!, node)) out.add(b);
  }
  return out;
}

/** Buildings without an entry in projects whose live diagnostics are unconfirmed (a failed design-time build). */
function unconfirmedNodes(input: FactInput, d: DiagnosticsLens): number[] {
  const u = d.live?.unconfirmed;
  const city = input.city;
  if (!u || !city) return [];
  const out: number[] = [];
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const id = city.strings[city.idRef[i]!]!;
    if (isUnconfirmed(u, id) && !d.byType[id]) out.push(i);
  }
  return out;
}

/** Per city and data the paints of the views, per language (the signs are texts). */
const paints = new WeakMap<CityPackage, WeakMap<CodeFacts, Map<string, RelationPaint>>>();

export function paintHealth(input: FactInput, view: HealthView): RelationPaint {
  if (view === "coverage") return paintCoverage(input);
  if (view === "findings") return paintFindings(input);
  const { city, facts } = input;
  if (healthMissing(input, view) || !city || !facts) return dayPaint();
  let byFacts = paints.get(city);
  if (!byFacts) paints.set(city, (byFacts = new WeakMap()));
  let byView = byFacts.get(facts);
  if (!byView) byFacts.set(facts, (byView = new Map()));
  const key = `${localeVersion()}:${view}`;
  const known = byView.get(key);
  if (known) return known;
  const n = city.nodeCount;
  const palette = [...city.palette];
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) states[i] = NodeState.Dimmed;
  const labels: ArcLabel[] = [];
  if (view === "compiler") {
    const d = facts.diagnostics!;
    const at = { notCounted: palette.push(HEALTH_COLORS.notCounted) - 1, stale: palette.push(HEALTH_COLORS.stale) - 1, warning: palette.push(HEALTH_COLORS.warning) - 1, error: palette.push(HEALTH_COLORS.error) - 1 };
    for (const b of [...notCountedNodes(input, d), ...unconfirmedNodes(input, d)]) {
      colors[b] = at.notCounted;
      states[b] = NodeState.Hatched;
    }
    const named: { node: number; errors: number }[] = [];
    const staleNamed: { node: number; items: number }[] = [];
    for (const [id, c] of Object.entries(d.byType)) {
      const node = input.indexOf(id);
      if (node === undefined || c.errors + c.warnings === 0) continue;
      // Only items of out-of-date restore output: apart from real errors, hatched.
      if (staleOnly(d, id)) {
        colors[node] = at.stale;
        states[node] = NodeState.Highlighted | NodeState.Hatched;
        staleNamed.push({ node, items: c.errors + c.warnings });
        continue;
      }
      colors[node] = c.errors > 0 ? at.error : at.warning;
      states[node] = NodeState.Highlighted;
      if (c.errors > 0) named.push({ node, errors: c.errors });
    }
    named.sort((a, b) => b.errors - a.errors || a.node - b.node);
    for (const x of named.slice(0, RANKS_NAMED)) labels.push({ node: x.node, text: m("errors", { count: x.errors }), color: HEALTH_COLORS.error });
    // Buildings with only out-of-date restore output are small and hatched, hard to find in the dark city of the lens:
    // the places the errors leave are named for them, "3 from old restore".
    staleNamed.sort((a, b) => b.items - a.items || a.node - b.node);
    for (const x of staleNamed.slice(0, Math.max(0, RANKS_NAMED - labels.length))) labels.push({ node: x.node, text: m("staleLine", { count: x.items }), color: HEALTH_COLORS.stale });
  } else {
    const r = facts.refactor!;
    // Palette indices rise with urgency (`strongest`: the mini map keeps the most urgent of a pixel): at[k] holds band 2 - k.
    const at = [...RANK_COLORS].reverse().map((c) => palette.push(c) - 1);
    for (const [id, ranks] of Object.entries(r.byType)) {
      const node = input.indexOf(id);
      if (node === undefined || ranks.length === 0) continue;
      const best = Math.min(...ranks);
      colors[node] = at[2 - rankBand(best)]!;
      states[node] = NodeState.Highlighted;
    }
    for (const e of r.entries.slice(0, RANKS_NAMED)) {
      const node = e.type ? input.indexOf(e.type) : undefined;
      if (node !== undefined && !labels.some((l) => l.node === node)) labels.push({ node, text: m("rankLabel", { rank: e.rank, name: readableName(e.name ?? "") }).trim(), color: RANK_COLORS[0] });
    }
  }
  const paint: RelationPaint = { ...dayPaint(), daylight: "dusk", states, colors, palette, strongest: true, labels };
  byView.set(key, paint);
  return paint;
}

export function healthLegend(input: FactInput, view: HealthView): LegendItem[] {
  if (view === "coverage") return coverageLegend(input);
  if (view === "findings") return findingsLegend(input);
  const missing = healthMissing(input, view);
  if (missing) {
    const short = view === "refactor" ? undefined : !input.facts?.diagnostics ? m("diagNoneLine") : input.facts.diagnostics.verdict === "notRun" ? m("notRunLine") : undefined;
    return [{ swatch: "none", text: missing, ...(short && !factsMissing(input) ? { line: short } : {}) }, ...(view === "compiler" ? noteRows(liveNotes(input.live ?? null, undefined)) : [])];
  }
  const f = input.facts!;
  if (view === "refactor") {
    const r = f.refactor!;
    if (r.entries.length === 0) return [{ swatch: "none", text: m("refactorEmpty"), line: m("refactorEmptyLine") }];
    const bands = [0, 0, 0];
    for (const e of r.entries) bands[rankBand(e.rank)]!++;
    return [
      { swatch: "box", color: RANK_COLORS[0], text: m("rankCount", { band: m("rankTop"), count: fmt(bands[0]!) }) },
      ...(bands[1]! > 0 ? [{ swatch: "box" as const, color: RANK_COLORS[1], text: m("rankCount", { band: m("rankMid"), count: fmt(bands[1]!) }) }] : []),
      ...(bands[2]! > 0 ? [{ swatch: "box" as const, color: RANK_COLORS[2], text: m("rankCount", { band: m("rankRest"), count: fmt(bands[2]!) }) }] : []),
    ];
  }
  const d = f.diagnostics!;
  const c = d.counts!;
  const r = realCounts(d);
  const items: LegendItem[] = [];
  if (c.errors + c.warnings === 0) items.push(unproven(d) ? { swatch: "none", text: m(nothingKey(d)), line: m(liveIncomplete(d) ? "nothingListedLine" : "nothingConfirmedLine") } : { swatch: "none", text: m("clean"), line: m("cleanLine") });
  else if (r.errors + r.warnings > 0) items.push({ swatch: "box", color: HEALTH_COLORS.error, text: lowerBound(d, m("errors", { count: r.errors })) }, { swatch: "box", color: HEALTH_COLORS.warning, text: lowerBound(d, m("warnings", { count: r.warnings })) });
  if (r.staleErrors + r.staleWarnings > 0) {
    const n = r.staleErrors + r.staleWarnings;
    items.push({ swatch: "hatch", color: HEALTH_COLORS.stale, text: m("stale", { count: n }), line: m("staleLine", { count: n }) });
  }
  if (d.verdict !== "complete") items.push({ swatch: "hatch", color: HEALTH_COLORS.notCounted, text: m(d.verdict === "partial" ? "partial" : "inconclusive", { count: d.incompleteProjects.length }), line: m("notCounted") });
  if (d.live?.unconfirmed) items.push({ swatch: "hatch", color: HEALTH_COLORS.notCounted, text: buildFailureNotes(d.live.unconfirmed)[0]!, line: m("unconfirmedRow") });
  const u = d.unlocated;
  if (u && u.errors + u.warnings > 0) items.push({ swatch: "none", text: m("unlocated", { count: u.errors + u.warnings }) });
  items.push(...noteRows(liveNotes(input.live ?? null, d)));
  return items;
}

export function healthKey(input: FactInput, view: HealthView): LensKey {
  if (view === "coverage") return coverageKey(input);
  if (view === "findings") return findingsKey(input);
  const missing = healthMissing(input, view);
  const title = view === "refactor" ? m("refactor") : m("diagTitle");
  if (missing) return { title, rows: [], notes: [missing, ...(view === "compiler" ? liveNotes(input.live ?? null, undefined) : [])] };
  const f = input.facts!;
  if (view === "refactor") {
    const r = f.refactor!;
    const bands = [0, 0, 0];
    for (const e of r.entries) bands[rankBand(e.rank)]!++;
    const rows: KeyRow[] = [m("rankTop"), m("rankMid"), m("rankRest")].map((label, k) => ({ swatch: "box", color: RANK_COLORS[k]!, label, count: bands[k]! }));
    const notes = [r.entries.length === 0 ? m("refactorEmpty") : m("refactorNote")];
    if (r.entries.length > 0 && coverageReady(input.coverage)) notes.push(refactorCoverageNote());
    if (r.candidates !== null && r.candidates > r.entries.length) notes.push(m("candidates", { listed: r.entries.length, count: r.candidates }));
    return { title: m("refactorKeyTitle", { count: r.entries.length }), rows: r.entries.length === 0 ? [] : rows, notes };
  }
  const d = f.diagnostics!;
  const c = d.counts!;
  let errors = 0;
  let warnings = 0;
  let stale = 0;
  for (const [id, x] of Object.entries(d.byType)) {
    if (x.errors + x.warnings > 0 && staleOnly(d, id)) stale++;
    else if (x.errors > 0) errors++;
    else if (x.warnings > 0) warnings++;
  }
  const real = realCounts(d);
  const rows: KeyRow[] = [
    { swatch: "box", color: HEALTH_COLORS.error, label: m("withErrors"), detail: m("errors", { count: real.errors }), count: errors },
    { swatch: "box", color: HEALTH_COLORS.warning, label: m("withWarnings"), detail: m("warnings", { count: real.warnings }), count: warnings },
  ];
  if (stale > 0 || real.staleErrors + real.staleWarnings > 0) rows.push({ swatch: "hatch", color: HEALTH_COLORS.stale, label: m("staleRow"), detail: m("stale", { count: real.staleErrors + real.staleWarnings }), count: stale });
  const live = liveNotes(input.live ?? null, d);
  const notes = d.live ? [...live] : [m("inMemoryNote"), ...live];
  if (d.staleRestore.length > 0 || real.staleErrors + real.staleWarnings > 0) {
    const list = [real.staleErrors > 0 ? m("errors", { count: real.staleErrors }) : "", real.staleWarnings > 0 ? m("warnings", { count: real.staleWarnings }) : ""].filter((x) => x).join(", ");
    notes.push(m("staleNote", { projects: d.staleRestore.map((s) => s.project).join(", ") || "?", list: list || "?" }));
  }
  if (c.errors + c.warnings === 0) notes.unshift(m(nothingKey(d)));
  if (d.live?.unconfirmed) rows.push({ swatch: "hatch", color: HEALTH_COLORS.notCounted, label: m("unconfirmedRow"), count: unconfirmedNodes(input, d).length });
  if (d.verdict !== "complete") {
    rows.push({ swatch: "hatch", color: HEALTH_COLORS.notCounted, label: m("notCounted"), count: notCountedNodes(input, d).size });
    notes.push(m(d.verdict === "partial" ? "partial" : "inconclusive", { count: d.incompleteProjects.length }));
  }
  if (c.infos > 0) notes.push(`${m("infos", { count: c.infos })}. ${m("infosNote")}`);
  if (d.outside.length > 0) notes.push(m("outsideNote", { count: d.outside.length }));
  const u = d.unlocated;
  if (u && u.errors + u.warnings + u.infos > 0) notes.push(m("unlocatedNote", { list: [u.errors > 0 ? m("errors", { count: u.errors }) : "", u.warnings > 0 ? m("warnings", { count: u.warnings }) : "", u.infos > 0 ? m("infos", { count: u.infos }) : ""].filter((x) => x).join(", ") }));
  return { title, rows, notes };
}

/** What the card says first in the lens Health: the building's diagnostics with the first items, or its places on the list. */
export function healthCard(input: FactInput, node: number, view: HealthView, details: TypeDetails | null = null): string[] | null {
  if (view === "coverage") return coverageCard(input, node);
  if (view === "findings") return findingsCard(input, node, details);
  if (healthMissing(input, view) || !input.city) return null;
  const city = input.city;
  const f = input.facts!;
  const id = city.strings[city.idRef[node]!]!;
  const building = city.kind[node] === NodeKind.Building;
  if (view === "compiler") {
    const d = f.diagnostics!;
    if (building) {
      if (notCountedNodes(input, d).has(node)) return [m("cardNotCounted")];
      const c = d.byType[id];
      if (!c) return liveCompilerCard(d, id, null) ?? [m("cardDiagNone")];
      const list = [c.errors > 0 ? m("errors", { count: c.errors }) : "", c.warnings > 0 ? m("warnings", { count: c.warnings }) : "", c.infos > 0 ? m("infos", { count: c.infos }) : ""].filter((x) => x);
      const lines = [m("cardDiag", { list: list.join(", ") })];
      if (staleOnly(d, id)) lines.push(m("cardStale"));
      for (const item of (d.itemsByType[id] ?? []).slice(0, 3)) {
        const text = m("cardItem", { id: item.id, line: item.line, message: item.message.length > 140 ? `${item.message.slice(0, 137)}…` : item.message });
        lines.push(item.staleRestore && !staleOnly(d, id) ? `${text} ${m("staleItem")}` : text);
      }
      return liveCompilerCard(d, id, lines) ?? lines;
    }
    let errors = 0;
    let warnings = 0;
    let buildings = 0;
    for (const [t, c] of Object.entries(d.byType)) {
      const v = input.indexOf(t);
      if (v === undefined || !inside(city, v, node)) continue;
      errors += c.errors;
      warnings += c.warnings;
      if (c.errors + c.warnings > 0) buildings++;
    }
    if (errors + warnings === 0) return null;
    return [m("cardPlaceDiag", { list: [m("errors", { count: errors }), m("warnings", { count: warnings })].join(", "), count: buildings })];
  }
  const r = f.refactor!;
  if (building) {
    const ranks = r.byType[id] ?? [];
    if (ranks.length === 0) return [m("cardRefactorNone")];
    const items = ranks.slice(0, 3).map((k) => {
      const e = r.entries[k - 1]!;
      return m("cardRefactorItem", { rank: e.rank, name: readableName(e.name ?? e.member), complexity: e.complexity, tests: testStateText(e) });
    });
    return [m("cardRefactor", { count: ranks.length, list: items.join("; ") })];
  }
  const here = r.entries.filter((e) => {
    const v = e.type ? input.indexOf(e.type) : undefined;
    return v !== undefined && inside(city, v, node);
  });
  return here.length > 0 ? [m("cardPlaceRefactor", { count: here.length, rank: here[0]!.rank })] : null;
}

function inside(city: CityPackage, v: number, node: number): boolean {
  for (let q = city.parent[v]!; q > 0; q = city.parent[q]!) if (q === node) return true;
  return false;
}

export function healthHover(input: FactInput, node: number, view: HealthView): string | null {
  if (view === "coverage") return coverageHover(input, node);
  if (view === "findings") return findingsHover(input, node);
  if (healthMissing(input, view) || !input.city) return null;
  const id = input.city.strings[input.city.idRef[node]!]!;
  const f = input.facts!;
  if (view === "compiler") {
    const c = f.diagnostics!.byType[id];
    if (!c || c.errors + c.warnings === 0) return null;
    return [c.errors > 0 ? m("errors", { count: c.errors }) : "", c.warnings > 0 ? m("warnings", { count: c.warnings }) : ""].filter((x) => x).join(", ");
  }
  const ranks = f.refactor!.byType[id];
  return ranks && ranks.length > 0 ? ranks.slice(0, 3).map((r) => m("rank", { rank: r })).join(" ") : null;
}

export function healthChips(input: FactInput, view: HealthView): { text: string; title: string }[] {
  if (view === "coverage") return coverageChips(input);
  if (view === "findings") return findingsChips(input);
  if (healthMissing(input, view)) return [];
  const f = input.facts!;
  if (view === "refactor") {
    const r = f.refactor!;
    return [{ text: `${m("refactor")} ${fmt(r.entries.length)}`, title: r.candidates !== null && r.candidates > r.entries.length ? m("candidates", { listed: r.entries.length, count: r.candidates }) : m("refactorTitle") }];
  }
  const d = f.diagnostics!;
  const c = realCounts(d);
  const title = d.live ? liveNotes(input.live ?? null, d).join(" ") : m("inMemoryNote");
  // Of an incomplete live answer only what was found counts: never "0 errors".
  const chips = [
    ...(c.errors > 0 || !unproven(d) ? [{ text: lowerBound(d, m("errors", { count: c.errors })), title }] : []),
    ...(c.warnings > 0 || !unproven(d) ? [{ text: lowerBound(d, m("warnings", { count: c.warnings })), title }] : []),
  ];
  // An outdated answer is not called "live".
  const old = outdatedChip(input.live ?? null, d);
  if (old) chips.push(old);
  if (d.live && (!old || liveIncomplete(d))) chips.push({ text: m(liveIncomplete(d) ? "nothingListedLine" : "liveChip"), title });
  const build = buildChip(d);
  if (build) chips.push(build);
  const restore = restoreChip(d);
  if (restore) chips.push(restore);
  if (c.staleErrors + c.staleWarnings > 0) chips.push({ text: m("staleLine", { count: c.staleErrors + c.staleWarnings }), title: m("stale", { count: c.staleErrors + c.staleWarnings }) });
  if (d.verdict !== "complete") chips.push({ text: m("notCounted"), title: m(f.diagnostics!.verdict === "partial" ? "partial" : "inconclusive", { count: f.diagnostics!.incompleteProjects.length }) });
  return chips;
}

/** The list of the view: the refactor list (a click opens the method), or the buildings with diagnostics. */
export function healthList(input: FactInput, view: HealthView): ListModel | null {
  if (!input.city || factsMissing(input)) return null;
  const city = input.city;
  const f = input.facts!;
  const tabs: ListToggle[] = healthChoices(input, view).map((c) => ({ id: `health:${c.view}`, label: c.label, on: c.on, title: c.title }));
  if (view === "coverage") return coverageList(input, tabs);
  if (view === "findings") return findingsList(input, tabs);
  const missing = healthMissing(input, view);
  if (missing) return { title: view === "refactor" ? m("refactor") : m("diagTitle"), columns: [], rows: [], tabs, empty: missing };
  if (view === "refactor") {
    const r = f.refactor!;
    // Measured coverage beside the static test state, where a coverage file is read.
    const measured = coverageReady(input.coverage);
    const rows: ListRow[] = r.entries.map((e) => {
      const node = e.type ? input.indexOf(e.type) : undefined;
      const cell = measured ? refactorCoverageCell(input.coverage, e.member) : null;
      return {
        index: node ?? null,
        open: e.member,
        cells: { rank: e.rank, method: readableName(e.name ?? shortMember(e.member)), building: node === undefined ? "" : labelOf(city, node), complexity: e.complexity, tests: testStateText(e), ...(cell ? { measured: cell.value } : {}) },
        ...(cell ? { shown: { measured: cell.text } } : {}),
      };
    });
    return {
      title: m("listRefactor", { count: rows.length }),
      columns: [
        { key: "rank", label: m("colRank"), numeric: true },
        { key: "method", label: m("colMethod") },
        { key: "building", label: m("colBuilding") },
        { key: "complexity", label: m("colComplexity"), numeric: true },
        { key: "tests", label: m("colTests") },
        ...(measured ? [{ key: "measured", label: refactorCoverageColumn(), numeric: true }] : []),
      ],
      rows,
      tabs,
      ...(r.candidates !== null && r.candidates > r.entries.length ? { footer: m("candidates", { listed: r.entries.length, count: r.candidates }) } : {}),
      ...(rows.length === 0 ? { empty: m("refactorEmpty") } : {}),
    };
  }
  const d = f.diagnostics!;
  const rows: ListRow[] = [];
  for (const [id, c] of Object.entries(d.byType)) {
    const node = input.indexOf(id);
    if (node === undefined || c.errors + c.warnings === 0) continue;
    rows.push({ index: node, cells: { building: labelOf(city, node), errors: c.errors, warnings: c.warnings, where: placeText(city, node) } });
  }
  rows.sort((a, b) => (b.cells.errors as number) - (a.cells.errors as number) || (b.cells.warnings as number) - (a.cells.warnings as number));
  return {
    title: m("listDiag"),
    columns: [
      { key: "building", label: m("colBuilding") },
      { key: "errors", label: m("colErrors"), numeric: true },
      { key: "warnings", label: m("colWarnings"), numeric: true },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    tabs,
    ...(rows.length === 0 ? { empty: m(nothingKey(d)) } : {}),
  };
}

/** "Gone.Method" for a member the model no longer holds: the last two parts of its ID, without the parameters. */
export function shortMember(id: string): string {
  const path = memberShortOfId(id);
  if (path !== null) return path;
  const key = id.slice(id.lastIndexOf("|") + 1);
  const head = key.includes("(") ? key.slice(0, key.indexOf("(")) : key;
  return head.split(".").slice(-2).join(".");
}
