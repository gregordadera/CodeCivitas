/**
 * The built-in tour "Where to repair first?": the refactor list of the analysis (complex methods
 * no test aims at, ranked by complexity) weighed with the measured test coverage and the changes from Git, so the
 * methods where a change is riskiest come first. A generated tour (`origin: "generated"`) in English with a German
 * text beside every station. Pure: the server gathers the signals (`RepairTourInput`), this module orders and words
 * them.
 *
 * Decisions:
 *
 * - **Three signals, one plain estimate.** score = complexity / highest complexity of the list × (0.1 + 0.9 × gap) ×
 *   (0.5 + 0.5 × changes / most changes). The gap is the share of lines the tests did not run (measured), else what
 *   the static test reach says (no test reaches it 0.9, runs under tests that do not aim at it 0.5, not known 0.5);
 *   "not in the coverage file" and a file without lines of it count as not known (0.5), never as 0 %. Without a Git
 *   history the changes weigh nothing (factor 1). The first station says what the order rests on, the last one that
 *   it is an estimate; the refactor list of the lens keeps the analysis' own order.
 * - **Honest without a coverage file.** The tour still plays, and says that it rests on the static test reach of the
 *   analysis, not on a measurement, and how to get one (CodeCivitas never runs tests).
 * - **What a station shows**: the lens health in the view coverage (with a file) or the refactor list (without), the
 *   building framed and selected, the method open in the code panel (its floors in the colours of the view), a mark
 *   with the place in this tour.
 */

import { coveragePercent } from "./coverage.js";
import type { CoverageTuple } from "./protocol.js";
import { cleanTourText, TOUR_LIMITS, TOUR_SCHEMA, type Tour, type TourStation } from "./tour.js";
import type { Scene } from "./scene.js";

/** The name `codecivitas_tour` and the tour bar start it by; no saved tour can have it (`tourFileName` keeps no colon). */
export const REPAIR_TOUR_NAME = "builtin:repair-first";
export const REPAIR_TOUR_TITLE = "Where to repair first?";
export const REPAIR_TOUR_TITLE_DE = "Wo zuerst sanieren?";
/** Methods the tour stops at, at most. */
export const REPAIR_TOUR_STOPS = 5;

export interface RepairCandidate {
  /** Member ID of the method. */
  member: string;
  /** Type ID of its building. */
  type: string;
  /** "Type.Method", for the text. */
  name: string;
  /** Place in the refactor list, from 1. */
  rank: number;
  complexity: number;
  /** The static test reach of the analysis: `none`, `indirect`, `unknown`. */
  testState: string;
  depth?: number;
  /**
   * Measured coverage of the method (covered, lines, branches covered, branches); `"absent"`: the coverage file does
   * not list it; absent: there is no coverage file.
   */
  measured?: CoverageTuple | "absent";
  /** Commits that changed its type in the window of the history; absent: no history is known. */
  changes?: number;
}

export interface RepairTourInput {
  candidates: RepairCandidate[];
  /** Methods the rule of the analysis lists in all (the list holds the first 50); null: not said. */
  listed: number | null;
  coverage:
    | {
        state: "ready";
        /** The file as the user knows it (relative to the solution), or "3 files merged". */
        file: string;
        /** "measured 2 h ago". */
        age: string;
        /** The same in German ("gemessen vor 2 h"); absent: `age`. */
        ageDe?: string;
        /** Types whose source files were saved after the measurement. */
        staleTypes?: number;
      }
    | { state: "none" | "pending" | "failed"; /** Why, in a few English words. */ why?: string };
  history: { known: true; /** "the 12 months before the last commit (…)". */ window: string } | { known: false; why?: string };
  stops?: number;
}

export interface RepairStop {
  candidate: RepairCandidate;
  score: number;
  /** 0 to 1: how much of it the tests leave out (measured, else the static estimate). */
  gap: number;
  /** The gap is measured (not the static estimate). */
  measured: boolean;
}

/** The share of a method the tests leave out, and whether it is measured. */
export function repairGap(c: Pick<RepairCandidate, "measured" | "testState">): { gap: number; measured: boolean } {
  const m = c.measured;
  if (Array.isArray(m) && m[1] > 0) return { gap: 1 - m[0] / m[1], measured: true };
  if (m !== undefined) return { gap: 0.5, measured: false };
  return { gap: c.testState === "none" ? 0.9 : 0.5, measured: false };
}

/** The candidates in the order of the tour: highest score first, the place in the refactor list on a tie. */
export function repairOrder(input: Pick<RepairTourInput, "candidates" | "history">): RepairStop[] {
  const top = Math.max(1, ...input.candidates.map((c) => c.complexity));
  const most = input.history.known ? Math.max(0, ...input.candidates.map((c) => c.changes ?? 0)) : 0;
  return input.candidates
    .map((candidate) => {
      const { gap, measured } = repairGap(candidate);
      const heat = most > 0 ? (candidate.changes ?? 0) / most : null;
      const score = (candidate.complexity / top) * (0.1 + 0.9 * gap) * (heat === null ? 1 : 0.5 + 0.5 * heat);
      return { candidate, score, gap, measured };
    })
    .sort((a, b) => b.score - a.score || a.candidate.rank - b.candidate.rank);
}

const fmt = (n: number) => n.toLocaleString("en");
const fmtDe = (n: number) => n.toLocaleString("de");
/** A name as code; one with a backtick stays plain (a code mark ends at the first backtick). */
const code = (name: string) => (name.includes("`") ? name : `\`${name}\``);
/** A file name as code; words ("3 files merged") stay plain. */
const fileText = (file: string) => (/\s/.test(file) ? file : code(file));
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;
const pluralDe = (n: number, one: string, many: string) => `${fmtDe(n)} ${n === 1 ? one : many}`;

function coverageSentence(c: RepairCandidate): { en: string; de: string } {
  const m = c.measured;
  if (Array.isArray(m)) {
    if (m[1] === 0) return { en: "The coverage file lists no line of it.", de: "Die Abdeckungsdatei führt keine Zeile davon." };
    const branches = m[3] > 0 ? { en: `, ${fmt(m[2])} of ${fmt(m[3])} branches`, de: `, ${fmtDe(m[2])} von ${fmtDe(m[3])} Zweigen` } : { en: "", de: "" };
    if (m[0] === 0) return { en: `The tests never ran it: 0 % of its ${plural(m[1], "line", "lines")}${branches.en}.`, de: `Die Tests haben sie nie ausgeführt: 0 % ihrer ${pluralDe(m[1], "Zeile", "Zeilen")}${branches.de}.` };
    return {
      en: `The tests ran ${coveragePercent({ covered: m[0], lines: m[1] })} of its ${plural(m[1], "line", "lines")}${branches.en}.`,
      de: `Die Tests haben ${coveragePercent({ covered: m[0], lines: m[1] })} ihrer ${pluralDe(m[1], "Zeile", "Zeilen")} ausgeführt${branches.de}.`,
    };
  }
  if (m === "absent") return { en: "It is not in the coverage file: not measured, which is not 0 %.", de: "Sie steht nicht in der Abdeckungsdatei: nicht gemessen, das ist nicht 0 %." };
  if (c.testState === "none") return { en: "No test reaches it (the static test reach of the analysis).", de: "Kein Test erreicht sie (statische Testreichweite der Analyse)." };
  if (c.testState === "indirect") {
    const depth = c.depth !== undefined ? { en: `, ${plural(c.depth, "call", "calls")} away`, de: `, ${pluralDe(c.depth, "Aufruf", "Aufrufe")} entfernt` } : { en: "", de: "" };
    return { en: `It runs under tests that do not aim at it (the static test reach${depth.en}).`, de: `Sie läuft unter Tests, die nicht auf sie zielen (statische Testreichweite${depth.de}).` };
  }
  return { en: "The analysis cannot tell whether tests reach it.", de: "Die Analyse kann nicht sagen, ob Tests sie erreichen." };
}

function changesSentence(c: RepairCandidate, most: number, known: boolean): { en: string; de: string } {
  if (!known || c.changes === undefined) return { en: "", de: "" };
  if (c.changes === 0) return { en: " Its type did not change in that time.", de: " Ihr Typ hat sich in der Zeit nicht geändert." };
  const top = most > 0 && c.changes === most ? { en: ", the most of these methods", de: ", am meisten von diesen Methoden" } : { en: "", de: "" };
  return { en: ` Its type changed in ${plural(c.changes, "commit", "commits")}${top.en}.`, de: ` Ihr Typ wurde in ${pluralDe(c.changes, "Commit", "Commits")} geändert${top.de}.` };
}

/** A station; `titleDe` where the title is words (a title that is a name is the same in both). */
function station(title: string, scene: Scene, en: string, de: string, symbols: string[], titleDe?: string): TourStation {
  const line = (t: string) => cleanTourText(t.replace(/\s+/g, " "), TOUR_LIMITS.stationTitle);
  return {
    title: line(title),
    scene,
    text: cleanTourText(en, TOUR_LIMITS.text),
    texts: [{ lang: "de", text: cleanTourText(de, TOUR_LIMITS.text), ...(titleDe ? { title: line(titleDe) } : {}) }],
    symbols: [...new Set(symbols)].slice(0, TOUR_LIMITS.symbols),
  };
}

/**
 * The tour: a first station with the stops and what the order rests on, one station per stop, a last one with what
 * to do next. Null when the refactor list has no method in the model (nothing to stop at).
 */
export function repairTour(input: RepairTourInput): Tour | null {
  const order = repairOrder(input);
  const stops = order.slice(0, Math.max(1, Math.min(input.stops ?? REPAIR_TOUR_STOPS, TOUR_LIMITS.stations - 2)));
  if (stops.length === 0) return null;
  const measuredFile = input.coverage.state === "ready";
  const healthView = measuredFile ? "coverage" : "refactor";
  const types = [...new Set(stops.map((s) => s.candidate.type))];
  const marks = stops.map((s, i) => ({ at: s.candidate.type, text: `${i + 1}. ${s.candidate.name.split(".").pop() ?? s.candidate.name}`.slice(0, 200) }));
  // A building with several stops carries the first one's mark only (a mark per building).
  const firstMarks = marks.filter((m, i) => marks.findIndex((x) => x.at === m.at) === i);
  const most = input.history.known ? Math.max(0, ...input.candidates.map((c) => c.changes ?? 0)) : 0;
  const n = input.candidates.length;
  const listedEn = input.listed !== null && input.listed > n ? ` (of ${fmt(input.listed)} the rule finds)` : "";
  const listedDe = input.listed !== null && input.listed > n ? ` (von ${fmtDe(input.listed)}, die die Regel findet)` : "";

  // What the order rests on, said first.
  const cov = input.coverage;
  const measured = stops.filter((s) => s.measured).length;
  const measuredText = stops.length === 1
    ? { en: `this method is ${measured === 1 ? "" : "not "}in it`, de: `diese Methode steht ${measured === 1 ? "" : "nicht "}darin` }
    : { en: `${fmt(measured)} of these ${fmt(stops.length)} methods ${measured === 1 ? "is" : "are"} in it`, de: `${fmtDe(measured)} dieser ${fmtDe(stops.length)} Methoden ${measured === 1 ? "steht" : "stehen"} darin` };
  const coverageBasis = cov.state === "ready"
    ? {
        en: `Coverage is measured: ${fileText(cov.file)}, ${cov.age}; ${measuredText.en}.${cov.staleTypes ? ` Source files of ${plural(cov.staleTypes, "type", "types")} were saved after the measurement: possibly out of date.` : ""}`,
        de: `Die Abdeckung ist gemessen: ${fileText(cov.file)}, ${cov.ageDe ?? cov.age}; ${measuredText.de}.${cov.staleTypes ? ` Quelldateien von ${pluralDe(cov.staleTypes, "Typ", "Typen")} wurden nach der Messung gespeichert: vielleicht veraltet.` : ""}`,
      }
    : {
        en: `There is no measured coverage${cov.why ? ` (${cov.why})` : ""}: how well a method is tested rests on the static test reach of the analysis (which tests call it), not on a measurement. CodeCivitas never runs the tests; after \`dotnet test --collect:"XPlat Code Coverage"\` this tour weighs what the tests really ran.`,
        de: `Es gibt keine gemessene Abdeckung: Wie gut eine Methode getestet ist, beruht auf der statischen Testreichweite der Analyse (welche Tests sie aufrufen), nicht auf einer Messung. CodeCivitas führt die Tests nie aus; nach \`dotnet test --collect:"XPlat Code Coverage"\` wiegt diese Tour, was die Tests wirklich ausgeführt haben.`,
      };
  const historyBasis = input.history.known
    ? { en: `Changes are counted from Git over ${input.history.window}.`, de: "Änderungen sind aus der Git-Historie gezählt." }
    : { en: `The Git history is not known${input.history.why ? ` (${input.history.why})` : ""}, so changes are not weighed.`, de: "Die Git-Historie ist nicht bekannt, daher zählen Änderungen nicht mit." };

  const overview: Scene = { select: types, lens: "health", healthView, camera: { frame: types }, marks: firstMarks };
  const stations: TourStation[] = [
    station(
      REPAIR_TOUR_TITLE,
      overview,
      `**Where to repair first?** The refactor list of the analysis names ${plural(n, "complex method", "complex methods")} no test aims at${listedEn}. This tour stops at ${stops.length === 1 ? "the one" : `the ${fmt(stops.length)}`} where a change is riskiest: complex, changed often and badly covered.\n\n${coverageBasis.en} ${historyBasis.en}`,
      `**Wo zuerst sanieren?** Die Sanierungsliste der Analyse nennt ${pluralDe(n, "komplexe Methode", "komplexe Methoden")}, auf die kein Test zielt${listedDe}. Diese Tour hält bei ${stops.length === 1 ? "der einen" : `den ${fmtDe(stops.length)}`}, bei denen eine Änderung am riskantesten ist: komplex, oft geändert und schlecht abgedeckt.\n\n${coverageBasis.de} ${historyBasis.de}`,
      stops.map((s) => s.candidate.member),
      REPAIR_TOUR_TITLE_DE,
    ),
  ];
  stops.forEach((s, i) => {
    const c = s.candidate;
    const covText = coverageSentence(c);
    const chText = changesSentence(c, most, input.history.known);
    stations.push(
      station(
        `${i + 1}. ${c.name}`,
        { select: [c.type], lens: "health", healthView, camera: { frame: [c.type], distance: "building" }, open: { symbol: c.member }, marks: [marks[i]!] },
        `**${i + 1}. ${code(c.name)}**, place ${fmt(c.rank)} of the refactor list: complexity ${fmt(c.complexity)}. ${covText.en}${chText.en}`,
        `**${i + 1}. ${code(c.name)}**, Platz ${fmtDe(c.rank)} der Sanierungsliste: Komplexität ${fmtDe(c.complexity)}. ${covText.de}${chText.de}`,
        [c.member, c.type],
      ),
    );
  });
  const weighed = input.history.known ? "complexity × the share the tests leave out × changes" : "complexity × the share the tests leave out";
  const weighedDe = input.history.known ? "Komplexität × Anteil, den die Tests auslassen × Änderungen" : "Komplexität × Anteil, den die Tests auslassen";
  stations.push(
    station(
      "What next",
      { ...overview },
      `The order of this tour is an estimate: ${weighed}${measuredFile ? "" : " (estimated from the static test reach)"}. The refactor list in the lens health keeps the analysis' order by complexity${measuredFile ? ", with the measured share beside each row" : ""}.\n\nBefore changing one of these methods, a test that aims at it makes the change safe.`,
      `Die Reihenfolge dieser Tour ist eine Schätzung: ${weighedDe}${measuredFile ? "" : " (geschätzt aus der statischen Testreichweite)"}. Die Sanierungsliste in der Linse Zustand behält die Reihenfolge der Analyse nach Komplexität${measuredFile ? ", mit dem gemessenen Anteil neben jeder Zeile" : ""}.\n\nBevor eine dieser Methoden geändert wird, macht ein Test, der auf sie zielt, die Änderung sicher.`,
      stops.map((s) => s.candidate.member),
      "Wie weiter",
    ),
  );
  return { schema: TOUR_SCHEMA, title: REPAIR_TOUR_TITLE, titles: [{ lang: "de", title: REPAIR_TOUR_TITLE_DE }], lang: "en", level: "developer", origin: "generated", stations };
}
