/**
 * Words of the lens Path in the language of the window. Core writes them in English (`STEP_TEXT`, `PATH_LIMITS`,
 * `stepText`, `wayReasonText`, `hopsText`, `startKindWord`, `withArticle`, `pathSummaryText`, `pathTour`), the words
 * `look`, `show` and the agent read; the window says the same in German, built from the same structured answer.
 * The functions keep core's names and signatures: English is core's text exactly (marked in pseudo).
 *
 * German needs whole clauses for a step ("A ruft B auf": the verb splits), so `stepClause` says a step with both
 * ends; `STEP_TEXT_L` is the short word for a column or a mark.
 */

import {
  PATH_LIMITS,
  STEP_TEXT,
  TOUR_LIMITS,
  cleanTourText,
  hopsText as hopsTextEn,
  pathSummaryText as pathSummaryTextEn,
  pathTour as pathTourEn,
  sideGateOf,
  startKindWord as startKindWordEn,
  stepText as stepTextEn,
  wayReasonText as wayReasonTextEn,
  withArticle as withArticleEn,
  type CityPackage,
  type KnownEdgeKind,
  type PathResult,
  type PathStep,
  type PathWay,
  type StartKind,
  type Tour,
  type WayFacts,
} from "@codecivitas/core";
import { localList, localTable, locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english, englishTable } from "./english.js";
import { START_KIND_TEXT_DE, startKindGender } from "./gates.js";
import { furtherTypesDe, shareTextDe } from "./impact.js";
import type { Gender } from "./townscape.js";

type StepKind = KnownEdgeKind | "dispatch";

const fmt = (n: number) => formatNumber(n);
const countOf = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** The short German word of a step, for a column, a mark or a legend: "ruft auf", "erbt von". */
export const STEP_TEXT_DE: Readonly<Record<StepKind, string>> = {
  call: "ruft auf",
  use: "benutzt",
  inherit: "erbt von",
  inject: "bekommt injiziert",
  event: "Ereignis",
  dispatch: "wird implementiert von",
};

/** A step with both ends as a German clause: "{a} ruft {b} auf". */
const STEP_CLAUSE_DE: Readonly<Record<StepKind, (a: string, b: string) => string>> = {
  call: (a, b) => `${a} ruft ${b} auf`,
  use: (a, b) => `${a} benutzt ${b}`,
  inherit: (a, b) => `${a} erbt von ${b}`,
  inject: (a, b) => `${a} bekommt ${b} injiziert`,
  event: (a, b) => `${a} behandelt oder löst ein Ereignis von ${b} aus`,
  dispatch: (a, b) => `${a} wird von ${b} implementiert`,
};

/** What the lens can and cannot tell, one sentence each, in German (the order of core's `PATH_LIMITS`). */
export const PATH_LIMITS_DE = [
  "Eine Näherung über Typbeziehungen: Jede Station verweist auf die nächste. Das heißt nicht, dass zur Laufzeit ein Aufruf zum nächsten führt.",
  "Member werden nicht verfolgt: Ein Typ kann aus einem Member auf den nächsten verweisen, den der Weg nie erreicht.",
  "Ein Aufruf über ein Interface oder einen Basistyp wird zu jedem Typ weiterverfolgt, der es implementiert (Dispatch); welcher läuft, entscheidet sich zur Laufzeit.",
  "Nur die Typen dieser Solution: Pakete, andere Solutions und Aufrufer von außen sind nicht im Modell.",
] as const satisfies { length: (typeof PATH_LIMITS)["length"] };

/** Short words of the steps in the language of the window: `STEP_TEXT_L[kind]`. */
export const STEP_TEXT_L: Readonly<Record<StepKind, string>> = localTable(() => (locale() === "de" ? STEP_TEXT_DE : englishTable(STEP_TEXT)));

/** The limits of the lens in the language of the window. */
export const pathLimits = localList<string>(() => (locale() === "de" ? PATH_LIMITS_DE : englishTable<readonly string[]>(PATH_LIMITS)));

/**
 * A step with both ends: "A calls B" / "A ruft B auf". English as core puts it in a line ("A calls B"); the names
 * come in as they are.
 */
export function stepClause(kind: StepKind, a: string, b: string): string {
  if (locale() !== "de") return english(`${a} ${STEP_TEXT[kind]} ${b}`);
  return STEP_CLAUSE_DE[kind](a, b);
}

/** "calls (12 locations)", "is implemented by (one of 3), uncertain" / "ruft auf (12 Stellen)", … */
export function stepText(step: PathStep): string {
  if (locale() !== "de") return english(stepTextEn(step));
  return STEP_TEXT_DE[step.kind] + stepDetails(step);
}

/** " (12 Stellen)", " (eine von 3)" and ", unsicher": what German says after a step. */
export function stepDetails(step: PathStep): string {
  if (locale() !== "de") return "";
  let text = "";
  if (step.kind === "dispatch") {
    if (step.implementations && step.implementations > 1) text += ` (eine von ${fmt(step.implementations)})`;
  } else if (step.locations > 0) text += ` (${countOf(step.locations, "Stelle", "Stellen")})`;
  return step.uncertain ? `${text}, unsicher` : text;
}

/**
 * German only: the step that leads to a station, said of the station ("ihn", the type): "X ruft ihn auf (4 Stellen)".
 * English needs no clause ("X calls (4 places) it"); the view writes it.
 */
export function stepOnto(step: PathStep, before: string): string {
  return `${STEP_CLAUSE_DE[step.kind](before, AFTER_VON.has(step.kind) ? "ihm" : "ihn")}${stepDetails(step)}`;
}

/** The clauses of `STEP_CLAUSE_DE` that name the station after "von" (dative: "erbt von ihm"); the others take it as their object ("ruft ihn auf"). */
const AFTER_VON: ReadonlySet<StepKind> = new Set<StepKind>(["inherit", "event", "dispatch"]);

/** Why a way ranks where it does: "only calls", "2 calls, 1 use; 1 uncertain step" / "nur Aufrufe", … */
export function wayReasonText(f: WayFacts, hops: number): string {
  if (locale() !== "de") return english(wayReasonTextEn(f, hops));
  const parts: string[] = [];
  if (hops > 0 && f.calls === hops) parts.push("nur Aufrufe");
  else {
    const kinds: string[] = [];
    if (f.calls > 0) kinds.push(countOf(f.calls, "Aufruf", "Aufrufe"));
    if (f.injections > 0) kinds.push(countOf(f.injections, "Injektion", "Injektionen"));
    if (f.events > 0) kinds.push(countOf(f.events, "Ereignis", "Ereignisse"));
    if (f.inherits > 0) kinds.push(countOf(f.inherits, "Vererbung", "Vererbungen"));
    if (f.uses > 0) kinds.push(countOf(f.uses, "Benutzung", "Benutzungen"));
    if (f.dispatch > 0) kinds.push(countOf(f.dispatch, "Dispatch-Schritt", "Dispatch-Schritte"));
    if (kinds.length > 0) parts.push(kinds.join(", "));
  }
  if (f.uncertain > 0) parts.push(countOf(f.uncertain, "unsicherer Schritt", "unsichere Schritte"));
  if (f.hubs.length > 0) parts.push(`über ${countOf(f.hubs.length, "Hub", "Hubs")}`);
  if (f.gates.length > 0) parts.push(`über ${countOf(f.gates.length, "Tor", "Tore")}`);
  if (f.tests.length > 0) parts.push(`über ${countOf(f.tests.length, "Test", "Tests")}`);
  return parts.join("; ");
}

/** "3 steps" / "3 Schritte". */
export function hopsText(hops: number): string {
  return locale() !== "de" ? english(hopsTextEn(hops)) : countOf(hops, "Schritt", "Schritte");
}

/** The word of a start kind or "test": "request gate" / "Anfragetor". */
export function startKindWord(k: StartKind | "test"): string {
  if (locale() !== "de") return english(startKindWordEn(k));
  return k === "test" ? "Test" : START_KIND_TEXT_DE[k].one;
}

/** Gender of a German word of a start kind (by the word), neuter when it is not one. */
function genderOfWord(word: string): Gender {
  if (word === "Test") return "m";
  for (const k of Object.keys(START_KIND_TEXT_DE) as StartKind[]) if (START_KIND_TEXT_DE[k].one === word) return START_KIND_TEXT_DE[k].gender;
  return "n";
}

/** "an entry point", "a request gate" / "ein Einstiegspunkt", "eine Seite" (nominative). */
export function withArticle(word: string): string {
  if (locale() !== "de") return english(withArticleEn(word));
  return `${genderOfWord(word) === "f" ? "eine" : "ein"} ${word}`;
}

/**
 * The word of a start kind after "von" ("vom …", "von der …", "von einem …"): the dative. Only the two words with
 * an adjective change ("vom im Markup genannten Typ", "von der deklarierten Wurzel"); English has one form.
 */
export function startKindWordAfterVon(k: StartKind | "test"): string {
  if (locale() !== "de") return startKindWord(k);
  return k === "markup" ? "im Markup genannten Typ" : k === "declared" ? "deklarierten Wurzel" : startKindWord(k);
}

/** German only: "vom Anfragetor X", "von der Seite X": from a start of a kind, named. */
export function fromKindDe(k: StartKind | "test", name: string): string {
  return `${startKindGender(k) === "f" ? "von der" : "vom"} ${startKindWordAfterVon(k)} ${name}`;
}

/** German: "3 von 40 Toren erreichen ihn", "1 von 1 Tor erreicht ihn". */
function reachTextDe(n: number, of: number): string {
  return `${fmt(n)} von ${countOf(of, "Tor", "Toren")} ${n === 1 ? "erreicht" : "erreichen"} ihn`;
}

/** The sentence of the filter bar and of `show` for each question; German built from the same answer. */
export function pathSummaryText(city: CityPackage, r: PathResult, name: (node: number) => string = (v) => city.strings[city.labelRef[v]!]!): string {
  if (locale() !== "de") return english(pathSummaryTextEn(city, r, name));
  if (r.mode === "gates") {
    if (!r.gates) return "noch keine Gebäude";
    const t = r.gates.total;
    const top = r.gates.topLevel ? `${countOf(r.gates.topLevel.files, "Einstiegspunkt", "Einstiegspunkte")} ohne Typ` : "";
    if (t.gates === 0 && t.roots === 0) return top ? `kein Tor, das ein Typ trägt; ${top}` : "keine Tore bekannt";
    return `${countOf(t.gates, "Tor", "Tore")}${t.roots > 0 ? `, ${countOf(t.roots, "andere Wurzel", "andere Wurzeln")}` : ""}${top ? `, ${top}` : ""}`;
  }
  if (r.unknown.length > 0) return `nicht in der Stadt: ${r.unknown.join(", ")}`;
  if (r.mode === "between" && r.toNode === null) return "wähle ein zweites Symbol: der Weg führt vom ersten zum zweiten";
  if (r.mode === "gate" && r.test) return "es ist ein Test: Tests sind eigene Starts, kein Tor führt zu ihnen";
  if (r.mode === "gate" && !r.available && r.self) return `er ist selbst ${withArticle(startKindWord(r.self.kind))}`;
  if (!r.available) return "Beziehungen in diesem Paket nicht bekannt";
  if (r.mode === "between") {
    if (r.same) return "die beiden Auswahlen teilen sich einen Typ";
    const from = name(r.fromNode!);
    const to = name(r.toNode!);
    const round = (w: PathWay) => (w.around !== undefined ? ` um den Hub ${name(w.around)} herum` : "");
    if (r.ways.length === 0 && r.limited) return `kein Weg von ${from} nach ${to} innerhalb der Suchgrenze gefunden`;
    if (r.ways.length === 0) return r.back ? `kein Weg von ${from} nach ${to}; von ${to} nach ${from} in ${countOf(r.back.hops, "Schritt", "Schritten")}${round(r.back)}` : `kein Weg zwischen ${from} und ${to}, in keiner Richtung`;
    const w = r.ways[0]!;
    if (w.around !== undefined) {
      const through = r.ways.find((x) => x.around === undefined);
      return `${hopsText(w.hops)} von ${from} nach ${to}${round(w)}${through ? ` (${hopsText(through.hops)} durch ihn hindurch)` : ""}`;
    }
    const more = r.equal > 1 ? `, ${r.equal >= 1e15 ? "sehr viele" : fmt(r.equal)} gleich kurze` : "";
    return `${hopsText(w.hops)} von ${from} nach ${to}${more}${r.limited ? "; die Suche hielt an ihrer Grenze an" : ""}`;
  }
  if (r.mode === "gate") {
    const self = r.self ? `er ist selbst ${withArticle(startKindWord(r.self.kind))}` : "";
    if (r.gates.length > 0) {
      const g = r.gates[0]!;
      const side = sideGateOf(city, g);
      const where = side ? ` im Nebenprojekt ${side.project}` : "";
      const main = side && r.main ? ` (von der Anwendung aus: ${hopsText(r.main.way.hops)} ${fromKindDe(r.main.kind, name(r.main.node))})` : "";
      return `${self ? `${self}; ` : ""}${hopsText(g.way.hops)} ${fromKindDe(g.kind, name(g.node))}${where}${main}; ${reachTextDe(r.reached.gates, r.gateCount)}`;
    }
    if (self) return self;
    if (r.enteredSelf) return "kein Tor, das ein Typ trägt, erreicht ihn, und er braucht keins: höchstwahrscheinlich starten ihn die Top-Level-Anweisungen";
    if (r.entered.length > 0) return `kein Tor, das ein Typ trägt, erreicht ihn; ${hopsText(r.entered[0]!.way.hops)} von ${name(r.entered[0]!.node)}, den höchstwahrscheinlich die Top-Level-Anweisungen starten`;
    if (r.roots.length > 0) return `kein Tor erreicht ihn; ${hopsText(r.roots[0]!.way.hops)} ${fromKindDe(r.roots[0]!.kind, name(r.roots[0]!.node))}`;
    if (r.tests.length > 0) return `kein Tor erreicht ihn, nur Tests: ${hopsText(r.tests[0]!.way.hops)} von ${name(r.tests[0]!.node)}`;
    return "kein Tor, keine Wurzel und kein Test erreicht ihn über Typbeziehungen";
  }
  if (r.types === 0 && r.tests === 0) return "er hängt von keinem anderen Typ der Solution ab";
  const s = r.stages;
  const parts = r.wide
    ? `${fmt(s[1]!)} direkt, ${fmt(s[2]!)} in Entfernung 2 und ${furtherTypesDe(s[3]!)} in Entfernung 3 und mehr, ${shareTextDe(r.share, r.solution)}`
    : [`${fmt(s[1]!)} direkt`, ...(s[2]! > 0 || s[3]! > 0 ? [`${fmt(s[2]!)} in Entfernung 2`] : []), ...(s[3]! > 0 ? [`${fmt(s[3]!)} in Entfernung 3 und mehr (bis ${r.maxDistance})`] : [])].join(", ");
  return `führt zu ${countOf(r.types, "Typ", "Typen")} (${parts})${r.tests > 0 ? `, ${countOf(r.tests, "Test", "Tests")}` : ""}`;
}

/**
 * A tour along a way (core's `pathTour`): the same stations, scenes and symbols; in German the texts, the marks and
 * the language of the tour (`lang: "de"`, so the voice reads German). English is core's tour as it is.
 */
export function pathTour(city: CityPackage, way: PathWay, title?: string): Tour {
  const tour = pathTourEn(city, way, title);
  if (locale() !== "de") {
    if (title === undefined) tour.title = english(tour.title);
    for (const st of tour.stations) {
      st.text = english(st.text);
      for (const mark of st.scene.marks ?? []) mark.text = english(mark.text);
    }
    return tour;
  }
  const label = (v: number) => city.strings[city.labelRef[v]!]!;
  const code = (v: number) => (label(v).includes("`") ? label(v) : `\`${label(v)}\``);
  const first = way.stations[0]!.node;
  const last = way.stations[way.stations.length - 1]!.node;
  const total = way.stations.length;
  const max = TOUR_LIMITS.stations;
  const shown = total <= max ? way.stations.map((_, i) => i) : [...Array.from({ length: max - 1 }, (_, i) => i), total - 1];
  const gap = total > max ? `Stationen ${max} bis ${total - 1}` : "";
  tour.stations = tour.stations.map((station, k) => {
    const i = shown[k]!;
    const s = way.stations[i]!;
    const where = s.city >= 0 ? ` in ${code(s.city)}` : "";
    const before = i > 0 ? way.stations[i - 1]!.node : -1;
    let text: string;
    if (i === 0) {
      text = `Der Weg beginnt bei ${code(s.node)}${where}. ${way.hops === 1 ? `1 Schritt führt` : `${fmt(way.hops)} Schritte führen`} zu ${code(last)}.`;
      if (gap) text += ` Eine Tour fasst ${fmt(max)} Stationen: Diese zeigt die ersten ${fmt(max - 1)} und die letzte, ${gap} fehlen.`;
    } else {
      const step = s.step!;
      const how =
        step.kind === "dispatch"
          ? `${stepClause("dispatch", code(before), code(s.node))}${step.implementations && step.implementations > 1 ? `, eine von ${fmt(step.implementations)} Implementierungen` : ""}`
          : `${stepClause(step.kind, code(before), code(s.node))}${step.locations > 0 ? `, an ${countOf(step.locations, "Stelle", "Stellen")}` : ""}`;
      const skipped = gap && i === total - 1 ? ` (${gap} fehlen)` : "";
      text = `Station ${fmt(i + 1)} von ${fmt(total)}${skipped}: ${how}.${where ? ` ${code(s.node)} liegt${where}.` : ""}${step.uncertain ? " Das Analysewerkzeug markiert diese Beziehung als unsicher." : ""}`;
      if (i === total - 1) text += "\n\nEine Näherung über Typbeziehungen: Der Weg zeigt, welcher Typ auf welchen verweist, nicht, was zur Laufzeit läuft.";
    }
    const mark = i === 0 ? "1 · Start" : `${i + 1} · ${s.step ? STEP_TEXT_DE[s.step.kind] : ""}`;
    const marks = (station.scene.marks ?? []).map((m) => ({ ...m, text: mark }));
    return { ...station, scene: { ...station.scene, marks }, text: cleanTourText(text, TOUR_LIMITS.text) };
  });
  if (title === undefined) tour.title = cleanTourText(`Von ${label(first)} nach ${label(last)}`, TOUR_LIMITS.title);
  tour.lang = "de";
  return tour;
}
