/**
 * The lens "Hotspots": where is it complicated *and* changed often? What it paints, says in the legend,
 * the card and the filter bar, and lists. The numbers come from core (`lens-hotspots.ts`: `rateHotspots`, the
 * rankings, the legends and the sentences), the same functions `look` uses, so window and agent say the same. The
 * complexity is the one of the city package; the changes come from the server beside it (message `churn`).
 *
 * - The city turns to dusk with the tiers of `rateHotspots` (`paintTiers`), on a warm ramp of its own
 *   (`HOT_RAMP_STOPS`: wine, vermilion, amber), never the cool one of the lens Complexity: the two lenses must not
 *   be taken for each other. The hottest carry their name with both numbers ("Program · 112 × 40"), which no other
 *   lens writes.
 * - "History not known" (a file not committed, no history for it) glows a dim grey and is hatched, as every "not
 *   known" does; it never looks like "rarely changed" (tier 0 recedes into the dark city). Generated code is not
 *   rated and dimmed.
 * - Most code is simple or rarely changed, so the city is nearly dark and only a few buildings glow. That is the
 *   finding, not an empty lens: chips, legend and list say how many hotspots there are and why, and the list has a
 *   tab "Changed most" that has rows whatever the complexity.
 * - Without a history (none yet, being read, no Git, no repository …) the city stays in daylight and every part of
 *   the lens says why, in the words of `look`.
 * - The history belongs to one city (per node). A new city takes the history of the one before by ID until the
 *   server sends its own (`carryChurn`), so a new analysis does not flash the city into daylight; a new commit
 *   paints anew in place.
 *
 * No DOM here, tested in Node.
 */

import {
  CHURN_BOUNDS,
  CHURN_UNKNOWN,
  ChurnBit,
  churnFits,
  churnRanking,
  COMPLEXITY_METRICS,
  COMPLEXITY_TIERS,
  Flag,
  HOT_TIER,
  HOTSPOT_METRICS,
  hotspotGroups,
  hotspotMetricFor,
  hotspotRanking,
  hotspotUnknownOf,
  metricAvailability,
  metricAtLeast,
  metricValue,
  NodeKind,
  rateHotspots,
  Tier,
  type CityChurn,
  type CityPackage,
  type ChurnInfo,
  type ComplexityMetric,
  type HotspotEntry,
  type HotspotGroups,
  type HotspotMetric,
  type HotspotRating,
  type LensMetric,
} from "@codecivitas/core";
import {
  duskShown,
  GLOW_TIER,
  hexRgb,
  HOT_RAMP_STOPS,
  luminance,
  TIER_STATE_COLORS,
  tierSwatch,
} from "../render/lens-ramp.js";
import { NodeState, type ArcLabel } from "../render/types.js";
import { countText, type KeyMatrix, type KeyRow, type LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListColumn, ListModel, ListRow, ListToggle } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { dayPaint, paintTiers, tierInk } from "./lens-tiers.js";
import { metricLabel, metricShortWord, type MetricOption } from "./complexity.js";
import type { RelationPaint } from "./relations.js";
import { capital, localeVersion, localTable, messages } from "../i18n/i18n.js";
import {
  COMPLEXITY_METRIC_TEXT_L as COMPLEXITY_METRIC_TEXT,
  TIER_WORDS_L as TIER_WORDS,
  tierRange as tierRangeText,
  tierWords,
} from "../i18n/core/lens-complexity.js";
import {
  CHURN_WORDS_L as CHURN_WORDS,
  churnCounts as churnCountsText,
  churnDay as churnDayText,
  churnLegendL as churnLegend,
  churnRange as churnRangeText,
  churnState as churnStateText,
  churnThin as churnThinText,
  churnWindowIn,
  churnWords,
  hotspotLegendL as hotspotLegend,
  hotspotRange as hotspotRangeText,
  hotspotScale as hotspotScaleText,
} from "../i18n/core/hotspots.js";

const m = messages("lens.hotspots", {
  chipName: { en: "Hotspots · {metric}", de: "Brennpunkte · {metric}" },
  command: { en: "Hotspots: {metric} × changes", de: "Brennpunkte: {metric} × Änderungen" },
  needsMembers: { en: "needs members", de: "braucht Member" },
  notReported: { en: "not reported by the provider", de: "vom Analysewerkzeug nicht gemeldet" },
  needsLayout: { en: "needs a city of the current layout", de: "braucht eine Stadt im aktuellen Layout" },
  optionTitle: { en: "{what}, against the changes", de: "{what}, gegen die Änderungen" },
  historyWaiting: {
    en: "No history yet: the server has sent none for this city (it is reading it, or it does not follow the sources of this solution).",
    de: "Noch kein Verlauf: Der Server hat für diese Stadt keinen geschickt (er liest ihn gerade, oder er verfolgt die Quellen dieser Solution nicht).",
  },
  bitShared: { en: "estimated", de: "geschätzt" },
  bitSharedTitle: { en: "It shares a file with other types: the commits of that file are split by lines", de: "Teilt sich eine Datei mit anderen Typen: Die Commits dieser Datei werden nach Zeilen aufgeteilt" },
  bitPartial: { en: "partial", de: "partial" },
  bitPartialTitle: { en: "A partial type: a commit that changes several of its files counts once", de: "Ein partieller Typ: Ein Commit, der mehrere seiner Dateien ändert, zählt einmal" },
  bitFrequent: { en: "frequent file", de: "häufige Datei" },
  bitFrequentTitle: {
    en: "One of its files is changed by most commits (30 % or more): each type in it counts those commits",
    de: "Eine seiner Dateien wird von den meisten Commits geändert (30 % oder mehr): Jeder Typ darin zählt diese Commits",
  },
  bitNotCommitted: { en: "not committed", de: "nicht committet" },
  bitNotCommittedTitle: {
    en: "A file of it is not in the last commit (new, or outside the repository): its history is not known",
    de: "Eine seiner Dateien ist nicht im letzten Commit (neu oder außerhalb des Repositorys): Ihr Verlauf ist nicht bekannt",
  },
  bitGenerated: { en: "generated file", de: "generierte Datei" },
  bitGeneratedTitle: { en: "A file of it looks generated by its name: its commits do not count", de: "Eine seiner Dateien sieht nach ihrem Namen generiert aus: Ihre Commits zählen nicht" },
  bitSweeping: { en: "only sweeping commits", de: "nur Massen-Commits" },
  bitSweepingTitle: {
    en: "Changed in the window only by sweeping commits (an import, a formatting run), which do not count",
    de: "Im Zeitraum nur durch Massen-Commits geändert (ein Import, ein Formatierungslauf), die nicht zählen",
  },
  atLeast: { en: "at least {value}", de: "mindestens {value}" },
  changes: { en: { one: "{count} change", other: "{count} changes" }, de: { one: "{count} Änderung", other: "{count} Änderungen" } },
  notRated: { en: "generated, not rated", de: "generiert, nicht bewertet" },
  historyNotKnown: { en: "history not known", de: "Verlauf nicht bekannt" },
  metricNotKnown: { en: "{metric} not known · {changes}", de: "{metric} nicht bekannt · {changes}" },
  cardMissing: {
    en: "{metric} not known in this model: the lens has nothing to weigh against the changes. Choose another metric.",
    de: "{metric} ist in diesem Modell nicht bekannt: Die Linse hat nichts, was sie gegen die Änderungen abwägen kann. Wähle eine andere Kennzahl.",
  },
  cardNotRated: { en: "Generated code: not rated.", de: "Generierter Code: nicht bewertet." },
  cardNotCommitted: {
    en: "History not known: a file of this type is not in the last commit (new, or outside the repository).",
    de: "Verlauf nicht bekannt: Eine Datei dieses Typs ist nicht im letzten Commit (neu oder außerhalb des Repositorys).",
  },
  cardGenerated: {
    en: "History not known: its files look generated by name, and their commits do not count.",
    de: "Verlauf nicht bekannt: Seine Dateien sehen nach ihrem Namen generiert aus, und ihre Commits zählen nicht.",
  },
  cardNoPath: { en: "History not known for this type: its files have no path in the model.", de: "Verlauf dieses Typs nicht bekannt: Seine Dateien haben im Modell keinen Pfad." },
  notNever: { en: "Not known is not “never changed”.", de: "Nicht bekannt heißt nicht „nie geändert“." },
  hotspotHead: { en: "Hotspot, {tier}", de: "Brennpunkt, {tier}" },
  nearlyHead: { en: "Nearly a hotspot: {tier}", de: "Fast ein Brennpunkt: {tier}" },
  notHead: { en: "Not a hotspot: {tier}", de: "Kein Brennpunkt: {tier}" },
  byAuthors: {
    en: { one: "{changes} by {count} author (a count only)", other: "{changes} by {count} authors (a count only)" },
    de: { one: "{changes} von {count} Autor (nur gezählt)", other: "{changes} von {count} Autoren (nur gezählt)" },
  },
  manyAuthors: { en: "255 or more", de: "255 oder mehr" },
  lastDay: { en: "last {day}", de: "zuletzt {day}" },
  inWindow: { en: "In {window}.", de: "In {window}." },
  noRated: { en: "No rated types here (no history, or no value).", de: "Hier gibt es keine bewerteten Typen (kein Verlauf oder kein Wert)." },
  hotOf: {
    en: { one: "{count} of {all} rated types is a hotspot ({tier} or above)", other: "{count} of {all} rated types are hotspots ({tier} or above)" },
    de: { one: "{count} von {all} bewerteten Typen ist ein Brennpunkt ({tier} oder höher)", other: "{count} von {all} bewerteten Typen sind Brennpunkte ({tier} oder höher)" },
  },
  hottest: { en: "Hottest: {name} ({value} × {changes}, {tier})", de: "Am heißesten: {name} ({value} × {changes}, {tier})" },
  fewNone: {
    en: "No hotspot: most types here are simple, or changed rarely, so the city stays dark. That is the usual finding, not an empty lens. The list (L) shows under “Changed most” what changes often, whatever its complexity.",
    de: "Kein Brennpunkt: Die meisten Typen hier sind einfach oder werden selten geändert, darum bleibt die Stadt dunkel. Das ist der übliche Befund, keine leere Linse. Die Liste (L) zeigt unter „Oft geändert“, was sich oft ändert, egal wie komplex.",
  },
  fewSome: {
    en: {
      one: "Only {count} hotspot: most types here are simple, or changed rarely, so the city stays dark. That is the usual finding, not an empty lens. The list (L) shows under “Changed most” what changes often, whatever its complexity.",
      other: "Only {count} hotspots: most types here are simple, or changed rarely, so the city stays dark. That is the usual finding, not an empty lens. The list (L) shows under “Changed most” what changes often, whatever its complexity.",
    },
    de: {
      one: "Nur {count} Brennpunkt: Die meisten Typen hier sind einfach oder werden selten geändert, darum bleibt die Stadt dunkel. Das ist der übliche Befund, keine leere Linse. Die Liste (L) zeigt unter „Oft geändert“, was sich oft ändert, egal wie komplex.",
      other: "Nur {count} Brennpunkte: Die meisten Typen hier sind einfach oder werden selten geändert, darum bleibt die Stadt dunkel. Das ist der übliche Befund, keine leere Linse. Die Liste (L) zeigt unter „Oft geändert“, was sich oft ändert, egal wie komplex.",
    },
  },
  cellTitle: {
    en: {
      one: "{metric} {tier} ({range}) and changed {churn} ({churnRange}): {count} type, tier {result}",
      other: "{metric} {tier} ({range}) and changed {churn} ({churnRange}): {count} types, tier {result}",
    },
    de: {
      one: "{metric} {tier} ({range}) und {churn} geändert ({churnRange}): {count} Typ, Stufe {result}",
      other: "{metric} {tier} ({range}) und {churn} geändert ({churnRange}): {count} Typen, Stufe {result}",
    },
  },
  matrixTitle: { en: "{metric} × changes", de: "{metric} × Änderungen" },
  changesAxis: { en: "changes", de: "Änderungen" },
  keyTitle: { en: "Hotspots · {metric} × changes", de: "Brennpunkte · {metric} × Änderungen" },
  waiting: { en: "Waiting for the buildings.", de: "Warte auf die Gebäude." },
  daylightNote: {
    en: "The city stays in daylight until the history is there. The lens Complexity (3) shows the complexity alone.",
    de: "Die Stadt bleibt im Tageslicht, bis der Verlauf da ist. Die Linse Komplexität (3) zeigt die Komplexität allein.",
  },
  keyMissing: {
    en: "{metric} not known in this model: the lens has nothing to weigh against the changes. The city stays in daylight; choose another metric.",
    de: "{metric} ist in diesem Modell nicht bekannt: Die Linse hat nichts, was sie gegen die Änderungen abwägen kann. Die Stadt bleibt im Tageslicht; wähle eine andere Kennzahl.",
  },
  notRatedTitle: { en: "Generated code is not rated: nobody maintains it", de: "Generierter Code wird nicht bewertet: niemand pflegt ihn" },
  hatched: { en: "hatched", de: "schraffiert" },
  unknownHistoryTitle: {
    en: "No Git history for their files (not committed yet, or outside the repository): not known is not “never changed”",
    de: "Kein Git-Verlauf für ihre Dateien (noch nicht committet oder außerhalb des Repositorys): Nicht bekannt heißt nicht „nie geändert“",
  },
  unknownMetricTitle: { en: "The model gives no {metric} for these types", de: "Das Modell nennt für diese Typen keinen Wert ({metric})" },
  notKnown: { en: "not known", de: "nicht bekannt" },
  noHistoryTitle: { en: "No history for their files", de: "Kein Verlauf für ihre Dateien" },
  rangeChanges: { en: "{range} changes", de: "{range} Änderungen" },
  changedTitle: { en: "Changed {word}: {range} counted commits in the window", de: "{range} gezählte Commits im Zeitraum: {word} geändert" },
  scaleNote: {
    en: "A hotspot is complicated and changed often: its tier is {scale}, so neither alone makes one. Inside a tier the colour grows lighter; the five hottest carry their name with both numbers.",
    de: "Ein Brennpunkt ist kompliziert und wird oft geändert: Seine Stufe ist {scale}, also macht keines von beiden allein einen Brennpunkt. Innerhalb einer Stufe wird die Farbe heller; die fünf heißesten tragen ihren Namen mit beiden Zahlen.",
  },
  changesNote: {
    en: {
      one: "Changes in {window}: {counts}. {count} author, a count only: names are never read out.",
      other: "Changes in {window}: {counts}. {count} authors, a count only: names are never read out.",
    },
    de: {
      one: "Änderungen in {window}: {counts}. {count} Autor, nur gezählt: Namen werden nie ausgelesen.",
      other: "Änderungen in {window}: {counts}. {count} Autoren, nur gezählt: Namen werden nie ausgelesen.",
    },
  },
  frequentNote: { en: "Files most commits change (each type in them counts those commits): {files}.", de: "Dateien, die die meisten Commits ändern (jeder Typ darin zählt diese Commits): {files}." },
  perFileNote: {
    en: "Counted per file, not per line: a type that shares a file gets its share by lines (estimated), a partial type counts a commit once; merges, moves and files generated by name do not count.",
    de: "Gezählt wird pro Datei, nicht pro Zeile: Ein Typ, der sich eine Datei teilt, bekommt seinen Anteil nach Zeilen (geschätzt), ein partieller Typ zählt einen Commit einmal; Merges, Verschiebungen und nach dem Namen generierte Dateien zählen nicht.",
  },
  carriedNote: { en: "The history of the analysis before, by type, until the server has mapped it to this one.", de: "Der Verlauf der vorigen Analyse, nach Typ, bis der Server ihn dieser Analyse zugeordnet hat." },
  carriedTitle: { en: "The history of the analysis before, by type, until the server has mapped it to this one", de: "Der Verlauf der vorigen Analyse, nach Typ, bis der Server ihn dieser Analyse zugeordnet hat" },
  changesAlone: { en: "Changes alone (any complexity)", de: "Nur Änderungen (jede Komplexität)" },
  waitingLine: { en: "waiting for the buildings", de: "warte auf die Gebäude" },
  lineNoHistory: { en: "Hotspots: no history yet", de: "Brennpunkte: noch kein Verlauf" },
  lineReading: { en: "Hotspots: reading the history from Git …", de: "Brennpunkte: Verlauf wird aus Git gelesen …" },
  lineState: { en: "Hotspots · {state}", de: "Brennpunkte · {state}" },
  lineMissing: { en: "{metric} not known in this model: choose another metric", de: "{metric} ist in diesem Modell nicht bekannt: wähle eine andere Kennzahl" },
  lineLead: { en: "Hotspots ({metric} × changes):", de: "Brennpunkte ({metric} × Änderungen):" },
  lineHistoryNotKnown: { en: "history not known {count}", de: "Verlauf nicht bekannt {count}" },
  thinHistory: { en: "thin history", de: "wenig Verlauf" },
  chipReading: { en: "reading history …", de: "Verlauf wird gelesen …" },
  chipNoHistoryYet: { en: "no history yet", de: "noch kein Verlauf" },
  chipNoHistory: { en: "no history", de: "kein Verlauf" },
  chipMissing: { en: "{metric}: not known in this model", de: "{metric}: in diesem Modell nicht bekannt" },
  chipMissingTitle: { en: "{metric} is not in this model; choose another metric in the panel Lenses", de: "{metric} ist nicht in diesem Modell; wähle im Panel Linsen eine andere Kennzahl" },
  chipHot: { en: { one: "{count} hotspot · {tier} or above", other: "{count} hotspots · {tier} or above" }, de: { one: "{count} Brennpunkt · {tier} oder höher", other: "{count} Brennpunkte · {tier} oder höher" } },
  chipNoHot: { en: "No hotspot {tier} or above ✓", de: "Kein Brennpunkt {tier} oder höher ✓" },
  chipHotTitle: { en: "{range}: {count} of {rated} rated types", de: "{range}: {count} von {rated} bewerteten Typen" },
  chipUpdating: { en: "updating history …", de: "Verlauf wird aktualisiert …" },
  updatingTitle: { en: "A newer history is being read; the one shown stays meanwhile", de: "Ein neuerer Verlauf wird gelesen; der gezeigte bleibt so lange" },
  tabHotspots: { en: "Hotspots", de: "Brennpunkte" },
  tabHotspotsTitle: { en: "Rated types, hottest first", de: "Bewertete Typen, die heißesten zuerst" },
  tabChanged: { en: "Changed most", de: "Oft geändert" },
  tabChangedTitle: { en: "Types changed most often in the window, whatever their complexity", de: "Die im Zeitraum am häufigsten geänderten Typen, egal wie komplex" },
  tabDistricts: { en: "Districts", de: "Viertel" },
  tabDistrictsTitle: { en: "Districts (or whole cities) with the most hotspots", de: "Viertel (oder ganze Städte) mit den meisten Brennpunkten" },
  orAbove: { en: "{tier} or above", de: "{tier} oder höher" },
  onlyHotspots: { en: "Only the hotspots: {range}", de: "Nur die Brennpunkte: {range}" },
  wholeCities: { en: "whole cities", de: "ganze Städte" },
  wholeCitiesTitle: { en: "Cities instead of districts", de: "Städte statt Viertel" },
  hideTests: { en: "hide tests", de: "Tests ausblenden" },
  hideTestsTitle: { en: "Leave out the types of test projects", de: "Typen aus Testprojekten weglassen" },
  listMissing: { en: "{metric} not known in this model", de: "{metric} ist in diesem Modell nicht bekannt" },
  chooseOther: { en: "Choose another metric in the panel Lenses.", de: "Wähle im Panel Linsen eine andere Kennzahl." },
  rated: { en: "{count} rated", de: "{count} bewertet" },
  hotspots: { en: { one: "{count} hotspot", other: "{count} hotspots" }, de: { one: "{count} Brennpunkt", other: "{count} Brennpunkte" } },
  commitsCounted: { en: { one: "{count} commit counted", other: "{count} commits counted" }, de: { one: "{count} Commit gezählt", other: "{count} Commits gezählt" } },
  countHistoryNotKnown: { en: "{count} history not known", de: "{count} ohne bekannten Verlauf" },
  countGenerated: { en: "{count} generated", de: "{count} generiert" },
  districtsTitle: {
    en: { one: "{count} district · {hot} with hotspots, most first", other: "{count} districts · {hot} with hotspots, most first" },
    de: "{count} Viertel · {hot} mit Brennpunkten, die meisten zuerst",
  },
  citiesTitle: {
    en: { one: "{count} city · {hot} with hotspots, most first", other: "{count} cities · {hot} with hotspots, most first" },
    de: { one: "{count} Stadt · {hot} mit Brennpunkten, die meisten zuerst", other: "{count} Städte · {hot} mit Brennpunkten, die meisten zuerst" },
  },
  colDistrict: { en: "District", de: "Viertel" },
  colCity: { en: "City", de: "Stadt" },
  colHotspots: { en: "Hotspots", de: "Brennpunkte" },
  colScoreSum: { en: "{metric} × changes", de: "{metric} × Änderungen" },
  colHottest: { en: "Hottest", de: "Spitze" },
  colWhere: { en: "Where", de: "Wo" },
  colName: { en: "Name", de: "Name" },
  colChanges: { en: "Changes", de: "Änderungen" },
  colAuthors: { en: "Authors", de: "Autoren" },
  colLast: { en: "Last", de: "Zuletzt" },
  colHotspot: { en: "Hotspot", de: "Brennpunkt" },
  colTier: { en: "Tier", de: "Stufe" },
  colScore: { en: "Score", de: "Wertung" },
  hotOfShown: { en: "{count} of {rated}", de: "{count} von {rated}" },
  noDistrictRated: { en: "No district has a rated type.", de: "Kein Viertel hat einen bewerteten Typ." },
  noCityRated: { en: "No city has a rated type.", de: "Keine Stadt hat einen bewerteten Typ." },
  noDistrictHot: { en: "No district has a hotspot; they are ordered by {metric} × changes.", de: "Kein Viertel hat einen Brennpunkt; sie sind nach {metric} × Änderungen geordnet." },
  noCityHot: { en: "No city has a hotspot; they are ordered by {metric} × changes.", de: "Keine Stadt hat einen Brennpunkt; sie sind nach {metric} × Änderungen geordnet." },
  changedListTitle: {
    en: { one: "{count} type changed in the window, most first", other: "{count} types changed in the window, most first" },
    de: { one: "{count} Typ im Zeitraum geändert, häufigste zuerst", other: "{count} Typen im Zeitraum geändert, häufigste zuerst" },
  },
  withoutTests: { en: "outside tests", de: "außerhalb der Tests" },
  noChanged: { en: "No type was changed by a counted commit in the window.", de: "Kein Typ wurde im Zeitraum durch einen gezählten Commit geändert." },
  ratedTypesFirst: { en: { one: "{count} rated type, hottest first", other: "{count} rated types, hottest first" }, de: { one: "{count} bewerteter Typ, heißester zuerst", other: "{count} bewertete Typen, heißeste zuerst" } },
  noHotspot: {
    en: "No hotspot: no type is {tier} or above in both {metric} and changes. “Changed most” lists what changes often.",
    de: "Kein Brennpunkt: Kein Typ ist bei {metric} und bei den Änderungen {tier} oder höher. „Oft geändert“ listet, was sich oft ändert.",
  },
  noMatch: { en: "No type matches the filters.", de: "Kein Typ passt zu den Filtern." },
});

// One formatter for all numbers (`ui/number.ts`): the list of a city of 100,000 types formats hundreds of thousands.
const fmt = formatNumber;
/** "2025-11-26" per day number, kept per language: a history has few distinct days and a list many rows. */
const dayTexts = new Map<number, string>();
let dayTextsAt = -1;
const dayText = (d: number) => {
  if (dayTextsAt !== localeVersion()) {
    dayTexts.clear();
    dayTextsAt = localeVersion();
  }
  let s = dayTexts.get(d);
  if (s === undefined) dayTexts.set(d, (s = churnDayText(d)));
  return s;
};
/** Buildings named in the dusk: the hottest of those that glow. */
export const HOTSPOT_LABELS = 5;
/** A new city takes the history of the one before when at least this share of its buildings had one there. */
export const CARRY_MIN_SHARE = 0.5;

// --- the history as the window holds it ----------------------------------------------------------------------

/** What the window knows of the history of the city shown (`ViewApp.hotspotHistory`). */
export interface HotspotHistory {
  /** What the server said last for the city shown; null when nothing came for it yet. */
  info: ChurnInfo | null;
  /** The columns the lens shows: ready and of this city (its own, or carried over from the city before). */
  churn: CityChurn | null;
  /** The columns are those of the city before, taken over by ID until the server sends the ones of this city. */
  carried: boolean;
  /** A newer history is on its way; the one shown stays meanwhile. */
  updating: boolean;
}

export const NO_HISTORY: HotspotHistory = Object.freeze({ info: null, churn: null, carried: false, updating: false }) as HotspotHistory;

/** Where the history stands, for chips and sentences: `ready` only with columns of this city. */
export type HistoryStage = "ready" | "waiting" | "pending" | "none";

export function historyStage(h: HotspotHistory): HistoryStage {
  if (h.churn) return "ready";
  if (!h.info) return "waiting";
  return h.info.state === "none" ? "none" : h.info.state === "pending" ? "pending" : "waiting";
}

/** Why the lens shows nothing yet, in the words of `look`; null when it shows the history. */
export function historySentence(h: HotspotHistory): string | null {
  const stage = historyStage(h);
  if (stage === "ready") return null;
  if (stage === "waiting") return m("historyWaiting");
  return churnStateText(h.info!);
}

/**
 * The history of `from` for a new city `to`, by the IDs of the buildings: a building `to` has that `from` had keeps its
 * columns, a new one is "not known". Null when it does not fit, or when fewer than `CARRY_MIN_SHARE` of the buildings of
 * `to` are found (another solution: its history would be mostly "not known").
 */
export function carryChurn(from: CityPackage | null, churn: CityChurn | null, to: CityPackage): CityChurn | null {
  if (!from || !churnFits(from, churn) || to.stage !== "full") return null;
  const old = new Map<string, number>();
  for (let i = 0; i < from.nodeCount; i++) if (from.kind[i] === NodeKind.Building) old.set(from.strings[from.idRef[i]!]!, i);
  const n = to.nodeCount;
  const changes = new Uint16Array(n);
  const authors = new Uint8Array(n);
  const lastDay = new Uint16Array(n);
  const bits = new Uint8Array(n);
  let buildings = 0;
  let found = 0;
  for (let i = 0; i < n; i++) {
    if (to.kind[i] !== NodeKind.Building) continue;
    buildings++;
    const j = old.get(to.strings[to.idRef[i]!]!);
    if (j === undefined) {
      changes[i] = CHURN_UNKNOWN;
      continue;
    }
    found++;
    changes[i] = churn.changes[j]!;
    authors[i] = churn.authors[j]!;
    lastDay[i] = churn.lastDay[j]!;
    bits[i] = churn.bits[j]!;
  }
  if (buildings === 0 || found < buildings * CARRY_MIN_SHARE) return null;
  return { info: { ...churn.info, nodes: n }, changes, authors, lastDay, bits };
}

// --- metric ----------------------------------------------------------------------------------------------------

/** The complexity metric of the scene when it is one of the lens Complexity (core decides whether Hotspots takes it). */
function complexityChoice(metric: LensMetric | null | undefined): ComplexityMetric | undefined {
  return metric && (COMPLEXITY_METRICS as readonly string[]).includes(metric) ? (metric as ComplexityMetric) : undefined;
}

/** The scene's metric when the lens Hotspots weighs it, else undefined (the lens's default). */
export function hotspotChoice(metric: LensMetric | null | undefined): HotspotMetric | undefined {
  return metric && (HOTSPOT_METRICS as readonly string[]).includes(metric) ? (metric as HotspotMetric) : undefined;
}

/** The metric the lens weighs against the changes, as `look` takes it (`hotspotMetricFor`). */
export function shownHotspotMetric(city: CityPackage | null, metric: LensMetric | null | undefined): HotspotMetric {
  return hotspotMetricFor(city, complexityChoice(metric));
}

/** "Hotspots · cyclomatic": the lens chip names the metric. */
export function hotspotsChipName(metric: HotspotMetric): string {
  // English as the label in lower case; German nouns keep their capital ("Zeilen"), "zyklomatisch" is an adjective.
  return m("chipName", { metric: metric === "complexity" ? metricLabel(metric).toLowerCase() : COMPLEXITY_METRIC_TEXT[metric].short });
}

/** "Hotspots: lines × changes" / "Brennpunkte: Zeilen × Änderungen": the entry of the command palette that chooses a metric. */
export function hotspotsCommandLabel(metric: HotspotMetric): string {
  return m("command", { metric: metricShortWord(metric) });
}

const MISSING_WORDS = localTable(() => ({ members: m("needsMembers"), provider: m("notReported"), layout: m("needsLayout") }));

/** The metrics the lens can weigh, each with whether the package carries it and why not. */
export function hotspotMetricOptions(city: CityPackage | null, shown: HotspotMetric): MetricOption[] {
  return metricAvailability(city)
    .filter((a) => (HOTSPOT_METRICS as readonly string[]).includes(a.metric))
    .map((a) => {
      const text = COMPLEXITY_METRIC_TEXT[a.metric];
      const reason = a.available ? undefined : MISSING_WORDS[a.missing ?? "provider"];
      return {
        metric: a.metric,
        label: metricLabel(a.metric),
        title: reason ? `${capital(text.name)}: ${reason}` : m("optionTitle", { what: capital(text.what) }),
        available: a.available,
        ...(reason ? { reason } : {}),
        on: a.metric === shown,
      };
    });
}

// --- cache -------------------------------------------------------------------------------------------------------

const ratings = new WeakMap<CityChurn, Map<string, HotspotRating | null>>();
const groupCache = new WeakMap<HotspotRating, HotspotGroups>();
/** Paints with the version of the language their signs were written in. */
const paints = new WeakMap<HotspotRating, { at: number; paint: RelationPaint }>();

/** The rating for a history of this city and a metric, once per history and metric; null without the history. */
export function hotspotRatingOf(city: CityPackage | null, h: HotspotHistory, metric: HotspotMetric): HotspotRating | null {
  if (!city || city.stage !== "full" || !h.churn || !churnFits(city, h.churn)) return null;
  let byMetric = ratings.get(h.churn);
  if (!byMetric) ratings.set(h.churn, (byMetric = new Map()));
  const key = `${city.nodeCount}|${metric}`;
  if (!byMetric.has(key)) byMetric.set(key, rateHotspots(city, h.churn, metric));
  return byMetric.get(key)!;
}

function groupsOf(city: CityPackage, churn: CityChurn, r: HotspotRating): HotspotGroups {
  let g = groupCache.get(r);
  if (!g) groupCache.set(r, (g = hotspotGroups(city, churn, r)));
  return g;
}

/** The lens has something to show: the history is there and the metric is known for some building. */
function rated(r: HotspotRating | null): r is HotspotRating {
  return r !== null && r.complexity.available;
}

// --- the city ----------------------------------------------------------------------------------------------------

/** "Program · 112 × 40": a sign at one of the hottest buildings. */
export function hotspotSign(city: CityPackage, e: HotspotEntry): string {
  return `${labelOf(city, e.node)} · ${e.atLeast ? "≥ " : ""}${fmt(e.value)} × ${fmt(e.changes)}`;
}

/** States, colours and signs of the lens; the city stays in daylight without a history or without the metric. */
export function paintHotspots(city: CityPackage | null, h: HotspotHistory, metric: HotspotMetric): RelationPaint {
  const r = hotspotRatingOf(city, h, metric);
  if (!city || !rated(r)) return dayPaint();
  const kept = paints.get(r);
  if (kept && kept.at === localeVersion()) return kept.paint;
  // The signs go to production code, as `look` ranks; a solution of tests only signs its tests.
  const outside = hotspotRanking(city, h.churn, r, HOTSPOT_LABELS, GLOW_TIER, { tests: false });
  const labels: ArcLabel[] = (outside.length > 0 ? outside : hotspotRanking(city, h.churn, r, HOTSPOT_LABELS, GLOW_TIER)).map((e) => ({ node: e.node, text: hotspotSign(city, e), color: tierInk(e.tier, 1, HOT_RAMP_STOPS) }));
  const paint = paintTiers(city, { tier: r.tier, emphasis: r.emphasis, ramp: HOT_RAMP_STOPS }, labels);
  paints.set(r, { at: localeVersion(), paint });
  return paint;
}

// --- words for a building --------------------------------------------------------------------------------------

/** "estimated", "partial", "frequent file", "not committed", "generated file", "only sweeping commits": the bits in words. */
export function churnBitWords(bits: number): { word: string; title: string }[] {
  const out: { word: string; title: string }[] = [];
  if (bits & ChurnBit.Shared) out.push({ word: m("bitShared"), title: m("bitSharedTitle") });
  if (bits & ChurnBit.Partial) out.push({ word: m("bitPartial"), title: m("bitPartialTitle") });
  if (bits & ChurnBit.Frequent) out.push({ word: m("bitFrequent"), title: m("bitFrequentTitle") });
  if (bits & ChurnBit.NotCommitted) out.push({ word: m("bitNotCommitted"), title: m("bitNotCommittedTitle") });
  if (bits & ChurnBit.GeneratedFile) out.push({ word: m("bitGenerated"), title: m("bitGeneratedTitle") });
  if (bits & ChurnBit.OnlySweeping) out.push({ word: m("bitSweeping"), title: m("bitSweepingTitle") });
  return out;
}

function valueText(city: CityPackage, metric: HotspotMetric, node: number): string | null {
  const v = metricValue(city, metric, node);
  if (v === null) return null;
  return metricAtLeast(city, metric, node) ? m("atLeast", { value: v }) : fmt(v);
}

const changesText = (n: number) => m("changes", { count: n });

/** "complexity 84 × 23 changes · high" for the sign under the pointer; null where the lens has nothing to say. */
export function hotspotsHover(city: CityPackage | null, h: HotspotHistory, node: number, metric: HotspotMetric): string | null {
  if (!city || city.kind[node] !== NodeKind.Building) return null;
  const r = hotspotRatingOf(city, h, metric);
  if (!rated(r)) return null;
  const t = r.tier[node]!;
  const word = COMPLEXITY_METRIC_TEXT[metric].short;
  if (t === Tier.NotRated) return m("notRated");
  const why = hotspotUnknownOf(r, node);
  if (why === "history") return m("historyNotKnown");
  const changes = h.churn!.changes![node]!;
  if (why === "complexity") return m("metricNotKnown", { metric: word, changes: changesText(changes) });
  return `${word} ${valueText(city, metric, node)} × ${changesText(changes)} · ${TIER_WORDS[t]}`;
}

/**
 * What the card says first in this lens. A building: its tier with both numbers, the changes with authors (a count) and
 * the last day, the bits in words, the window. A district or city: how many of its types are hotspots, and the hottest.
 */
export function hotspotsCard(city: CityPackage | null, h: HotspotHistory, node: number, metric: HotspotMetric): string[] | null {
  if (!city || city.stage !== "full") return null;
  const kind = city.kind[node];
  const isPlace = kind === NodeKind.District || kind === NodeKind.City || kind === NodeKind.Region || kind === NodeKind.Land;
  if (kind !== NodeKind.Building && !isPlace) return null;
  const sentence = historySentence(h);
  if (sentence) return [sentence];
  const r = hotspotRatingOf(city, h, metric)!;
  const text = COMPLEXITY_METRIC_TEXT[metric];
  const churn = h.churn!;
  const info = churn.info;
  if (!r.complexity.available) return [m("cardMissing", { metric: capital(text.name) })];
  if (kind === NodeKind.Building) {
    const t = r.tier[node]!;
    if (t === Tier.NotRated) return [m("cardNotRated")];
    const lines: string[] = [];
    const why = hotspotUnknownOf(r, node);
    const bits = churn.bits![node]!;
    const changes = churn.changes![node]!;
    if (why === "history") {
      lines.push(bits & ChurnBit.NotCommitted ? m("cardNotCommitted") : bits & ChurnBit.GeneratedFile ? m("cardGenerated") : m("cardNoPath"));
      lines.push(m("notNever"));
      const v = valueText(city, metric, node);
      if (v !== null) lines.push(`${capital(text.short)} ${v} · ${TIER_WORDS[r.complexity.tier[node]!] ?? ""}`.trim());
      return lines;
    }
    const ct = r.complexity.tier[node]!;
    const ht = r.changes.tier[node]!;
    const changeWords = `${changesText(changes)} (${CHURN_WORDS[ht]})`;
    if (why === "complexity") lines.push(m("metricNotKnown", { metric: capital(text.short), changes: changeWords }));
    else {
      const tier = TIER_WORDS[t]!;
      const head = t >= HOT_TIER ? m("hotspotHead", { tier }) : t >= GLOW_TIER ? m("nearlyHead", { tier }) : m("notHead", { tier });
      lines.push(`${head} · ${text.short} ${valueText(city, metric, node)} (${TIER_WORDS[ct]}) × ${changeWords}`);
    }
    const authors = churn.authors![node]!;
    const last = churnDayText(churn.lastDay![node]!);
    const said = capital(changesText(changes));
    const who = changes > 0 && authors > 0 ? (authors >= 255 ? m("byAuthors", { changes: said, count: m("manyAuthors") }) : m("byAuthors", { changes: said, count: authors })) : said;
    lines.push(last ? `${who} · ${m("lastDay", { day: last })}` : who);
    const words = churnBitWords(bits);
    if (words.length > 0) lines.push(words.map((w) => w.word).join(" · "));
    lines.push(m("inWindow", { window: churnWindowIn(info) }));
    return lines;
  }
  const g = groupsOf(city, churn, r);
  const all = g.rated[node]!;
  if (all === 0) return [m("noRated")];
  const lines = [m("hotOf", { count: g.hot[node]!, all, tier: TIER_WORDS[HOT_TIER]! })];
  const top = g.maxNode[node]!;
  if (top >= 0) lines.push(m("hottest", { name: labelOf(city, top), value: valueText(city, metric, top) ?? "", changes: changesText(churn.changes![top]!), tier: TIER_WORDS[r.tier[top]!]! }));
  return lines;
}

// --- legend -------------------------------------------------------------------------------------------------------

const unknownSwatch = () => TIER_STATE_COLORS.unknown;
const notRatedSwatch = (night: boolean) => duskShown("#8a9099", NodeState.Dimmed, night);
const hotSwatch = (t: number, night: boolean) => tierSwatch(t, night, HOT_RAMP_STOPS);
/** Bars of the tiers that recede: their samples are nearly the dark ground. */
const DIM_BAR = "#6f7b8a";
/** Bars of the second axis (changes alone): neutral, it has no colour in the city. */
const AXIS_BAR = "#8c96a3";

/** The sentence that explains a city with few hotspots: the usual finding, and where to look on. */
function fewSentence(r: HotspotRating): string | null {
  if (r.hot > Math.max(10, r.rated * 0.02)) return null;
  return r.hot === 0 ? m("fewNone") : m("fewSome", { count: r.hot });
}

/** Short words of the columns of the matrix and the rows of the second axis: "0–1", "25+". */
const churnShort = (t: number) => (t >= CHURN_BOUNDS.length ? `${CHURN_BOUNDS[CHURN_BOUNDS.length - 1]}+` : churnRangeText(t));
const complexityShort = (bounds: readonly number[], t: number) => (t >= bounds.length ? `${fmt(bounds[bounds.length - 1]!)}+` : tierRangeText(bounds, t));

/** The 5 × 5 grid of the rated buildings by complexity tier (rows, highest on top) and change tier (columns). */
export function hotspotMatrix(r: HotspotRating, night = false): KeyMatrix {
  const short = COMPLEXITY_METRIC_TEXT[r.metric].short;
  const rows: string[] = [];
  const rowWords: string[] = [];
  const cells: KeyMatrix["cells"] = [];
  for (let c = COMPLEXITY_TIERS - 1; c >= 0; c--) {
    rows.push(complexityShort(r.complexity.bounds, c));
    rowWords.push(TIER_WORDS[c]!);
    const line: KeyMatrix["cells"][number] = [];
    for (let h = 0; h < COMPLEXITY_TIERS; h++) {
      const count = r.matrix[c * COMPLEXITY_TIERS + h]!;
      const t = Math.min(c, h);
      const color = hotSwatch(t, night);
      line.push({
        count,
        color,
        ink: luminance(hexRgb(color)) > 0.28 ? "#1b2530" : "#eef2f6",
        hot: t >= HOT_TIER,
        title: m("cellTitle", { metric: short, tier: TIER_WORDS[c]!, range: tierRangeText(r.complexity.bounds, c), churn: CHURN_WORDS[h]!, churnRange: churnRangeText(h), count, result: TIER_WORDS[t]! }),
      });
    }
    cells.push(line);
  }
  const words = churnWords();
  return {
    title: m("matrixTitle", { metric: capital(short) }),
    rowAxis: short,
    colAxis: m("changesAxis"),
    rows,
    cols: words.map((_, h) => churnShort(h)),
    rowWords,
    colWords: [...words],
    cells,
  };
}

/** The whole legend of the lens for the panel Lenses: tiers, not known, not rated; the matrix; the changes alone; notes. */
export function hotspotsKey(city: CityPackage | null, h: HotspotHistory, metric: HotspotMetric, night = false): LensKey {
  const text = COMPLEXITY_METRIC_TEXT[metric];
  const title = m("keyTitle", { metric: text.short });
  if (!city || city.stage !== "full") return { title, rows: [], notes: [m("waiting")] };
  const sentence = historySentence(h);
  if (sentence) return { title, rows: [], notes: [sentence, m("daylightNote")] };
  const r = hotspotRatingOf(city, h, metric)!;
  const info = h.churn!.info;
  if (!r.complexity.available) return { title, rows: [], notes: [m("keyMissing", { metric: capital(text.name) })] };
  const legend = hotspotLegend(r);
  const rows: KeyRow[] = [];
  for (const row of legend.filter((x) => x.kind === "tier").reverse()) {
    const t = row.tier;
    rows.push({ swatch: "box", color: hotSwatch(t, night), ...(t < GLOW_TIER ? { barColor: DIM_BAR } : {}), label: row.label, detail: row.range, count: row.count, share: row.share, title: `${row.label}: ${row.range} · ${countText(row.count, row.share)}` });
  }
  for (const row of legend.filter((x) => x.kind !== "tier")) {
    if (row.kind === "notRated") rows.push({ swatch: "box", color: notRatedSwatch(night), barColor: DIM_BAR, label: row.label, count: row.count, share: row.share, title: m("notRatedTitle") });
    else
      rows.push({
        swatch: "hatch-fill",
        color: unknownSwatch(),
        label: row.label,
        detail: m("hatched"),
        count: row.count,
        share: row.share,
        title: row.kind === "unknownHistory" ? m("unknownHistoryTitle") : m("unknownMetricTitle", { metric: text.short }),
      });
  }
  const changes = churnLegend(r.changes);
  const all = r.changes.rated + r.changes.unknown;
  const changeRows: KeyRow[] = [...changes.filter((row) => row.kind === "tier").reverse(), ...changes.filter((row) => row.kind !== "tier")].map((row) =>
    row.kind === "unknown"
      ? { swatch: "hatch-fill", color: unknownSwatch(), label: m("notKnown"), detail: m("hatched"), count: row.count, share: all > 0 ? row.count / all : 0, title: m("noHistoryTitle") }
      : { swatch: "none", label: row.label, detail: m("rangeChanges", { range: row.range }), count: row.count, share: all > 0 ? row.count / all : 0, barColor: AXIS_BAR, title: m("changedTitle", { word: row.label, range: row.range }) },
  );
  const notes = [m("scaleNote", { scale: hotspotScaleText(r) })];
  const few = fewSentence(r);
  if (few) notes.push(few);
  const thin = churnThinText(info);
  if (thin) notes.push(thin);
  notes.push(m("changesNote", { window: churnWindowIn(info), counts: churnCountsText(info), count: info.authors }));
  if (info.frequent.length > 0) notes.push(m("frequentNote", { files: info.frequent.slice(0, 3).map((f) => `${f.path} (${Math.round(f.share * 100)} %)`).join("; ") }));
  notes.push(m("perFileNote"));
  if (h.carried) notes.push(m("carriedNote"));
  return {
    title,
    rows,
    notes,
    matrix: hotspotMatrix(r, night),
    sections: [{ title: m("changesAlone"), rows: changeRows }],
  };
}

/** The legend line: the lens with its metric, the glowing tiers with their counts, "history not known"; else why not. */
export function hotspotsLegendLine(city: CityPackage | null, h: HotspotHistory, metric: HotspotMetric, night = false): LegendItem[] {
  if (!city || city.stage !== "full") return [{ swatch: "none", text: m("waitingLine") }];
  const stage = historyStage(h);
  if (stage === "waiting") return [{ swatch: "none", text: m("lineNoHistory") }];
  if (stage === "pending") return [{ swatch: "none", text: m("lineReading") }];
  if (stage === "none") return [{ swatch: "none", text: m("lineState", { state: churnStateText(h.info!)!.replace(/\.(⁆?)$/, "$1") }) }];
  const r = hotspotRatingOf(city, h, metric)!;
  const short = COMPLEXITY_METRIC_TEXT[metric].short;
  if (!r.complexity.available) return [{ swatch: "none", text: m("lineMissing", { metric: short }) }];
  const items: LegendItem[] = [{ swatch: "none", text: m("lineLead", { metric: short }) }];
  for (let t = COMPLEXITY_TIERS - 1; t >= 0; t--) items.push({ swatch: "box", color: hotSwatch(t, night), text: `${TIER_WORDS[t]} ${fmt(r.counts[t]!)}` });
  if (r.unknownHistory > 0) items.push({ swatch: "hatch-fill", color: unknownSwatch(), text: m("lineHistoryNotKnown", { count: r.unknownHistory }) });
  if (churnThinText(h.churn!.info)) items.push({ swatch: "none", text: m("thinHistory") });
  return items;
}

/** Chips of the filter bar: how many hotspots, a thin or older history, or why there is none. They only inform. */
export function hotspotsChips(city: CityPackage | null, h: HotspotHistory, metric: HotspotMetric): { text: string; title: string }[] {
  if (!city || city.stage !== "full") return [];
  const stage = historyStage(h);
  if (stage !== "ready") {
    const text = stage === "pending" ? m("chipReading") : stage === "waiting" ? m("chipNoHistoryYet") : m("chipNoHistory");
    return [{ text, title: historySentence(h)! }];
  }
  const r = hotspotRatingOf(city, h, metric)!;
  const short = COMPLEXITY_METRIC_TEXT[metric].short;
  if (!r.complexity.available) return [{ text: m("chipMissing", { metric: short }), title: m("chipMissingTitle", { metric: capital(COMPLEXITY_METRIC_TEXT[metric].name) }) }];
  const few = fewSentence(r);
  const hotTitle = m("chipHotTitle", { range: hotspotRangeText(r, HOT_TIER), count: r.hot, rated: r.rated });
  // No hotspot: a positive sentence, not a zero.
  const chips = [{ text: r.hot === 0 ? m("chipNoHot", { tier: TIER_WORDS[HOT_TIER]! }) : m("chipHot", { count: r.hot, tier: TIER_WORDS[HOT_TIER]! }), title: few ? `${hotTitle}. ${few}` : hotTitle }];
  const thin = churnThinText(h.churn!.info);
  if (thin) chips.push({ text: m("thinHistory"), title: thin });
  if (h.updating) chips.push({ text: m("chipUpdating"), title: h.carried ? m("carriedTitle") : m("updatingTitle") });
  return chips;
}

// --- list ----------------------------------------------------------------------------------------------------

/** Settings of the list of the lens; not part of the scene. */
export interface HotspotsListState {
  tab: "hotspots" | "changed" | "districts";
  /** Only tiers `HOT_TIER` and above (tab Hotspots). */
  hot: boolean;
  /** Tab Districts: whole cities instead. */
  byCity: boolean;
  hideTests: boolean;
}

/** The list ranks outside tests, as `look` does; the chip "hide tests" brings them back. */
export const DEFAULT_HOTSPOTS_LIST: HotspotsListState = Object.freeze({ tab: "hotspots", hot: false, byCity: false, hideTests: true }) as HotspotsListState;

/** Rated buildings in test projects, once per rating: leaving the tests out changes a list only when there are some. */
const testsOf = new WeakMap<HotspotRating, boolean>();
function hasRatedTests(city: CityPackage, r: HotspotRating): boolean {
  let known = testsOf.get(r);
  if (known === undefined) {
    known = false;
    for (let i = 0; i < city.nodeCount && !known; i++) if (city.kind[i] === NodeKind.Building && r.tier[i]! < COMPLEXITY_TIERS && (city.flags[i]! & Flag.Test) !== 0) known = true;
    testsOf.set(r, known);
  }
  return known;
}

/** A tab or switch of the list toggled by its id. */
export function toggleHotspotsList(state: HotspotsListState, id: string): HotspotsListState {
  if (id === "hotspots" || id === "changed" || id === "districts") return { ...state, tab: id };
  if (id === "hot") return { ...state, hot: !state.hot };
  if (id === "cities") return { ...state, byCity: !state.byCity };
  if (id === "tests") return { ...state, hideTests: !state.hideTests };
  return state;
}

const lists = new WeakMap<HotspotRating, Map<string, ListModel>>();

function placesOf(city: CityPackage): (node: number) => string {
  const byParent = new Map<number, string>();
  return (node) => {
    const p = city.parent[node]!;
    let s = byParent.get(p);
    if (s === undefined) byParent.set(p, (s = placeText(city, node)));
    return s;
  };
}

/** Rows of the list without building it (the badge on the rail): the type tabs count, the place tabs are small. */
export function hotspotsRowCount(city: CityPackage | null, h: HotspotHistory, metric: HotspotMetric, state: HotspotsListState = DEFAULT_HOTSPOTS_LIST): number | null {
  if (!city || city.stage !== "full") return null;
  const r = hotspotRatingOf(city, h, metric);
  if (!r) return 0;
  if (state.tab === "districts") return hotspotsRows(city, h, metric, state)!.rows.length;
  const churn = h.churn!;
  const hideTests = state.hideTests && hasRatedTests(city, r);
  let n = 0;
  for (let i = 0; i < city.nodeCount; i++) {
    if (hideTests && (city.flags[i]! & Flag.Test) !== 0) continue;
    if (state.tab === "changed") {
      if (r.changes.tier[i]! < COMPLEXITY_TIERS && churn.changes![i]! > 0) n++;
      continue;
    }
    const t = r.tier[i]!;
    if (t >= COMPLEXITY_TIERS || (state.hot && t < HOT_TIER)) continue;
    n++;
  }
  return n;
}

/**
 * The list: tab Hotspots (every rated type, hottest first; "high or above" narrows to the hotspots), tab Changed most
 * (every type changed in the window, most first, whatever its complexity), tab Districts (or whole cities: by hotspots,
 * then by the sum of value × changes). Kept per rating and settings.
 */
export function hotspotsRows(city: CityPackage | null, h: HotspotHistory, metric: HotspotMetric, state: HotspotsListState = DEFAULT_HOTSPOTS_LIST): ListModel | null {
  if (!city || city.stage !== "full") return null;
  const tabs: ListToggle[] = [
    { id: "hotspots", label: m("tabHotspots"), on: state.tab === "hotspots", title: m("tabHotspotsTitle") },
    { id: "changed", label: m("tabChanged"), on: state.tab === "changed", title: m("tabChangedTitle") },
    { id: "districts", label: m("tabDistricts"), on: state.tab === "districts", title: m("tabDistrictsTitle") },
  ];
  const sentence = historySentence(h);
  if (sentence) return { title: m("tabHotspots"), columns: [], rows: [], tabs, empty: sentence };
  const r = hotspotRatingOf(city, h, metric)!;
  const key = `${state.tab}|${state.hot}|${state.byCity}|${state.hideTests}|${localeVersion()}`;
  let byState = lists.get(r);
  if (!byState) lists.set(r, (byState = new Map()));
  let model = byState.get(key);
  if (!model) byState.set(key, (model = buildRows(city, h.churn!, r, state, tabs)));
  return model;
}

function buildRows(city: CityPackage, churn: CityChurn, r: HotspotRating, state: HotspotsListState, tabs: ListToggle[]): ListModel {
  const text = COMPLEXITY_METRIC_TEXT[r.metric];
  const chips: ListToggle[] = [
    { id: "hot", label: m("orAbove", { tier: TIER_WORDS[HOT_TIER]! }), on: state.hot, title: m("onlyHotspots", { range: hotspotRangeText(r, HOT_TIER) }) },
    { id: "cities", label: m("wholeCities"), on: state.byCity, title: m("wholeCitiesTitle") },
    { id: "tests", label: m("hideTests"), on: state.hideTests, title: m("hideTestsTitle") },
  ];
  if (!r.complexity.available) return { title: m("listMissing", { metric: capital(text.name) }), columns: [], rows: [], tabs, empty: m("chooseOther") };
  const where = placesOf(city);
  const test = (i: number) => (city.flags[i]! & Flag.Test) !== 0;
  // Without tests in the solution the switch changes nothing: no chip, and no word for it in the title.
  const tests = hasRatedTests(city, r);
  const hideTests = state.hideTests && tests;
  if (!tests) chips.splice(chips.findIndex((c) => c.id === "tests"), 1);
  const footer = [m("rated", { count: r.rated }), m("hotspots", { count: r.hot }), m("commitsCounted", { count: churn.info.counted })];
  if (r.unknownHistory > 0) footer.push(m("countHistoryNotKnown", { count: r.unknownHistory }));
  if (r.notRated > 0) footer.push(m("countGenerated", { count: r.notRated }));
  const notKnown = m("notKnown");
  // The words once for all rows: a list at L builds 100,000 of them.
  const tiers = tierWords();
  const valueColumn: ListColumn = { key: "value", label: metricLabel(r.metric), numeric: true };
  // `shown` only where the text differs from the plain number the window formats for the rows on screen: a list of
  // 100,000 rated types builds every row, and formatting each cell up front took seconds at L.
  const entryRow = (e: HotspotEntry): ListRow => {
    const rated = e.tier < COMPLEXITY_TIERS;
    const shown: Record<string, string> = {
      score: rated ? `${e.atLeast ? "≥ " : ""}${fmt(e.value)} × ${fmt(e.changes)}` : "",
      tier: rated ? tiers[e.tier]! : notKnown,
      last: dayText(e.lastDay),
    };
    if (e.complexityTier >= COMPLEXITY_TIERS) shown.value = notKnown;
    else if (e.atLeast) shown.value = m("atLeast", { value: e.value });
    if (e.authors >= 255) shown.authors = "255+";
    return {
      index: e.node,
      cells: { name: labelOf(city, e.node), where: where(e.node), value: e.complexityTier < COMPLEXITY_TIERS ? e.value : -1, tier: rated ? e.tier : -1, score: rated ? e.score : -1, changes: e.changes, authors: e.authors, last: e.lastDay },
      shown,
    };
  };

  if (state.tab === "districts") {
    const g = groupsOf(city, churn, r);
    const kind = state.byCity ? NodeKind.City : NodeKind.District;
    const direct = kind === NodeKind.District;
    const found: { node: number; hot: number; rated: number; total: number }[] = [];
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] !== kind || (hideTests && test(i))) continue;
      const all = direct ? g.ratedDirect[i]! : g.rated[i]!;
      if (all > 0) found.push({ node: i, hot: direct ? g.hotDirect[i]! : g.hot[i]!, rated: all, total: g.total[i]! });
    }
    found.sort((a, b) => b.hot - a.hot || b.total - a.total || a.node - b.node);
    const rows: ListRow[] = found.map((d) => {
      const top = g.maxNode[d.node]!;
      return {
        index: d.node,
        cells: { name: labelOf(city, d.node), where: where(d.node), hot: d.hot, rated: d.rated, total: d.total, top: top >= 0 ? labelOf(city, top) : "" },
        shown: { hot: m("hotOfShown", { count: d.hot, rated: d.rated }) },
      };
    });
    const withHot = found.filter((d) => d.hot > 0).length;
    return {
      title: `${m(direct ? "districtsTitle" : "citiesTitle", { count: found.length, hot: withHot })}${hideTests ? ` · ${m("withoutTests")}` : ""}`,
      columns: [
        { key: "name", label: direct ? m("colDistrict") : m("colCity") },
        { key: "hot", label: m("colHotspots"), numeric: true },
        { key: "total", label: m("colScoreSum", { metric: capital(text.short) }), numeric: true },
        { key: "top", label: m("colHottest") },
        ...(direct ? [{ key: "where", label: m("colWhere") }] : []),
      ],
      rows,
      tabs,
      chips: chips.filter((c) => c.id === "cities" || c.id === "tests"),
      footer: footer.join(" · "),
      ...(rows.length === 0
        ? { empty: direct ? m("noDistrictRated") : m("noCityRated") }
        : withHot === 0
          ? { empty: m(direct ? "noDistrictHot" : "noCityHot", { metric: text.short }) }
          : {}),
    };
  }

  const withoutTests = hideTests ? ` · ${m("withoutTests")}` : "";
  if (state.tab === "changed") {
    const rows: ListRow[] = [];
    for (const e of churnRanking(city, churn, r)) if (!(hideTests && test(e.node))) rows.push(entryRow(e));
    return {
      title: `${m("changedListTitle", { count: rows.length })}${withoutTests}`,
      columns: [
        { key: "name", label: m("colName") },
        { key: "changes", label: m("colChanges"), numeric: true },
        { key: "authors", label: m("colAuthors"), numeric: true },
        { key: "last", label: m("colLast"), numeric: true },
        valueColumn,
        { key: "tier", label: m("colHotspot"), numeric: true },
        { key: "where", label: m("colWhere") },
      ],
      rows,
      tabs,
      chips: chips.filter((c) => c.id === "tests"),
      footer: footer.join(" · "),
      ...(rows.length === 0 ? { empty: churnThinText(churn.info) ?? m("noChanged") } : {}),
    };
  }

  const rows: ListRow[] = [];
  for (const e of hotspotRanking(city, churn, r, Infinity, state.hot ? HOT_TIER : 0)) if (!(hideTests && test(e.node))) rows.push(entryRow(e));
  const hotTier = TIER_WORDS[HOT_TIER]!;
  const narrowed = [state.hot ? m("orAbove", { tier: hotTier }) : "", hideTests ? m("withoutTests") : ""].filter((s) => s).join(", ");
  return {
    title: state.hot
      ? `${m("hotspots", { count: rows.length })} (${hotspotRangeText(r, HOT_TIER)})${withoutTests}`
      : `${m("hotspots", { count: r.hot })} · ${m("ratedTypesFirst", { count: rows.length })}${narrowed ? ` · ${narrowed}` : ""}`,
    // Tier and both numbers first ("112 × 40", sorted by the product), so a narrow panel shows what ranks them.
    columns: [
      { key: "name", label: m("colName") },
      { key: "tier", label: m("colTier"), numeric: true },
      { key: "score", label: m("colScore"), numeric: true },
      { key: "last", label: m("colLast"), numeric: true },
      { key: "where", label: m("colWhere") },
      valueColumn,
      { key: "changes", label: m("colChanges"), numeric: true },
    ],
    rows,
    tabs,
    chips: chips.filter((c) => c.id === "hot" || c.id === "tests"),
    footer: footer.join(" · "),
    ...(rows.length === 0 ? { empty: state.hot ? m("noHotspot", { tier: hotTier, metric: text.short }) : m("noMatch") } : {}),
  };
}
