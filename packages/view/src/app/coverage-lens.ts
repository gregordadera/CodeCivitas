/**
 * Measured test coverage in the lens Health: the third view of "what needs
 * repair first?", beside the compiler and the refactor list. The coverage file comes from the server (message
 * `coverage`, `CoverageInfo`). Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **A view of the lens Health, not a lens of its own.** Coverage answers the same question as the refactor list
 *   (where is risky code nobody checks?), and both are best read side by side; a lens of its own would cost the agent's
 *   tool list words it does not have, and the digit keys are taken.
 * - **Measured apart from static.** Everything here says "measured" (a run of the tests left the file); the static
 *   test reach (`testReach`, `testedBy`) keeps its own words on the card. Four states never mix: measured with a share
 *   (red 0 %, orange under 50 %, yellow under 80 %, green from 80 %), measured without a line of code (dimmed), not in
 *   the coverage file (hatched grey, "not measured", which is not 0 %), and no coverage file at all (daylight with a
 *   sentence). Tests and generated code are dimmed: they are not measured by nature.
 * - **Possibly out of date** (a source file saved after the measurement) is dotted over the colour, and said.
 * - **Names for the worst**: the ten largest buildings at 0 % carry "0 %" above them, so they are found from afar.
 */

import {
  coverageBand,
  coveragePercent,
  Flag,
  NodeKind,
  type CityPackage,
  type CoverageInfo,
  type CoverageTuple,
} from "@codecivitas/core";
import { NodeState, type ArcLabel } from "../render/types.js";
import type { KeyRow, LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow, ListToggle } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { formatNumber } from "../ui/number.js";
import { messages } from "../i18n/i18n.js";
import { dayPaint } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { factsMissing, type FactInput } from "./fact-lens.js";

/**
 * What of a coverage message reaches the details of a type: its state, the files read with their
 * time and size, and what is stale. Two messages of the same identity give the same details; another identity asks
 * for the details of the opened building again, so its floors follow a new coverage file at once.
 */
export function coverageIdentity(info: CoverageInfo | null): string {
  if (!info) return "absent";
  const files = info.files.map((f) => `${f.path}@${f.measuredAt}#${f.size}`).join("|");
  return [info.state, info.reason ?? "", info.named ?? "", files, info.analyzedAt ?? "", info.staleFiles ?? 0, (info.staleTypes ?? []).join(",")].join("\n");
}

const m = messages("lens.coverage", {
  view: { en: "Coverage", de: "Abdeckung" },
  viewTitle: { en: "Measured test coverage from a coverage file, per building and floor", de: "Gemessene Testabdeckung aus einer Abdeckungsdatei, je Gebäude und Etage" },
  unsupported: { en: "This server does not read coverage files yet: it is older than the window. Update CodeCivitas.", de: "Dieser Server liest noch keine Abdeckungsdateien: Er ist älter als das Fenster. CodeCivitas aktualisieren." },
  pending: { en: "Reading the coverage file.", de: "Die Abdeckungsdatei wird gelesen." },
  noFile: {
    en: "No coverage file under the solution. CodeCivitas never runs the tests: after `dotnet test --collect:\"XPlat Code Coverage\"` it finds the newest coverage.cobertura.xml by itself, or name a file below.",
    de: "Keine Abdeckungsdatei unter der Solution. CodeCivitas führt die Tests nie selbst aus: Nach `dotnet test --collect:\"XPlat Code Coverage\"` findet es die neueste coverage.cobertura.xml von selbst, oder unten eine Datei angeben.",
  },
  noFileLine: { en: "no coverage file", de: "keine Abdeckungsdatei" },
  noSolution: { en: "The model was opened without its solution, so no coverage file is looked for: name one below.", de: "Das Modell wurde ohne seine Solution geöffnet, darum wird keine Abdeckungsdatei gesucht: unten eine angeben." },
  failed: { en: "The coverage file could not be used: {message}.", de: "Die Abdeckungsdatei ließ sich nicht verwenden: {message}." },
  failedLine: { en: "coverage file not usable", de: "Abdeckungsdatei nicht verwendbar" },
  band0: { en: "measured 0 %: no line ran", de: "gemessen 0 %: keine Zeile lief" },
  band1: { en: "measured under 50 %", de: "gemessen unter 50 %" },
  band2: { en: "measured 50 to 79 %", de: "gemessen 50 bis 79 %" },
  band3: { en: "measured 80 % and more", de: "gemessen 80 % und mehr" },
  band0Short: { en: "0 %", de: "0 %" },
  band1Short: { en: "under 50 %", de: "unter 50 %" },
  band2Short: { en: "50–79 %", de: "50–79 %" },
  band3Short: { en: "80 % +", de: "80 % +" },
  notMeasured: { en: "not in the coverage file (not measured, not 0 %)", de: "nicht in der Abdeckungsdatei (nicht gemessen, nicht 0 %)" },
  notMeasuredShort: { en: "not measured", de: "nicht gemessen" },
  noCode: { en: "no measured line of code (or tests, generated code)", de: "keine gemessene Codezeile (oder Tests, generierter Code)" },
  stale: { en: "dotted: a file saved after the measurement (possibly out of date)", de: "gepunktet: eine Datei nach der Messung gespeichert (vielleicht veraltet)" },
  staleShort: { en: "possibly out of date", de: "vielleicht veraltet" },
  keyTitle: { en: "Measured coverage · {percent} of {lines} lines", de: "Gemessene Abdeckung · {percent} von {lines} Zeilen" },
  measuredNote: {
    en: "Measured: lines that ran in a test run, from {file}, written {measured}; the analysis was made {analysed}. Static test reach (which tests call a method) stays on the card apart.",
    de: "Gemessen: Zeilen, die in einem Testlauf liefen, aus {file}, geschrieben {measured}; die Analyse entstand {analysed}. Die statische Testreichweite (welche Tests eine Methode aufrufen) steht getrennt auf der Karte.",
  },
  measuredNoAnalysis: {
    en: "Measured: lines that ran in a test run, from {file}, written {measured}. Static test reach (which tests call a method) stays on the card apart.",
    de: "Gemessen: Zeilen, die in einem Testlauf liefen, aus {file}, geschrieben {measured}. Die statische Testreichweite (welche Tests eine Methode aufrufen) steht getrennt auf der Karte.",
  },
  merged: { en: "{count} files, one per test project, merged", de: "{count} Dateien, eine je Testprojekt, zusammengeführt" },
  older: { en: { one: "{count} older run left out.", other: "{count} older runs left out." }, de: { one: "{count} älterer Lauf weggelassen.", other: "{count} ältere Läufe weggelassen." } },
  olderThanAnalysis: { en: "The coverage file is older than the analysis.", de: "Die Abdeckungsdatei ist älter als die Analyse." },
  staleNote: {
    en: { one: "{count} source file was saved after the measurement: its buildings are dotted, their numbers may be out of date.", other: "{count} source files were saved after the measurement: their buildings are dotted, their numbers may be out of date." },
    de: { one: "{count} Quelldatei wurde nach der Messung gespeichert: Ihre Gebäude sind gepunktet, ihre Zahlen vielleicht veraltet.", other: "{count} Quelldateien wurden nach der Messung gespeichert: Ihre Gebäude sind gepunktet, ihre Zahlen vielleicht veraltet." },
  },
  mapped: { en: "Mapped {mapped} of {lines} lines of the file ({share}).", de: "{mapped} von {lines} Zeilen der Datei zugeordnet ({share})." },
  unmatched: { en: { one: "{count} line in {files} the model does not have, e.g. {example}", other: "{count} lines in {files} the model does not have, e.g. {example}" }, de: { one: "{count} Zeile in {files}, die das Modell nicht hat, z. B. {example}", other: "{count} Zeilen in {files}, die das Modell nicht hat, z. B. {example}" } },
  files: { en: { one: "{count} file", other: "{count} files" }, de: { one: "{count} Datei", other: "{count} Dateien" } },
  generated: { en: { one: "{count} line in generated files", other: "{count} lines in generated files" }, de: { one: "{count} Zeile in generierten Dateien", other: "{count} Zeilen in generierten Dateien" } },
  topLevel: { en: { one: "{count} line of top-level statements without a type", other: "{count} lines of top-level statements without a type" }, de: { one: "{count} Zeile mit Anweisungen auf oberster Ebene ohne Typ", other: "{count} Zeilen mit Anweisungen auf oberster Ebene ohne Typ" } },
  outside: { en: { one: "{count} line outside any type", other: "{count} lines outside any type" }, de: { one: "{count} Zeile außerhalb jedes Typs", other: "{count} Zeilen außerhalb jedes Typs" } },
  notMapped: { en: "Not mapped: {list}.", de: "Nicht zugeordnet: {list}." },
  byTail: { en: { one: "{count} line found by the tail of its path (the file was written on another machine).", other: "{count} lines found by the tail of their path (the file was written on another machine)." }, de: { one: "{count} Zeile über das Ende ihres Pfads gefunden (die Datei wurde auf einem anderen Rechner geschrieben).", other: "{count} Zeilen über das Ende ihres Pfads gefunden (die Datei wurde auf einem anderen Rechner geschrieben)." } },
  byName: { en: { one: "{count} line found by the class name only.", other: "{count} lines found by the class name only." }, de: { one: "{count} Zeile nur über den Klassennamen gefunden.", other: "{count} Zeilen nur über den Klassennamen gefunden." } },
  cardMeasured: {
    en: { one: "Measured coverage: {percent} ({covered} of {count} line{branches})", other: "Measured coverage: {percent} ({covered} of {count} lines{branches})" },
    de: { one: "Gemessene Abdeckung: {percent} ({covered} von {count} Zeile{branches})", other: "Gemessene Abdeckung: {percent} ({covered} von {count} Zeilen{branches})" },
  },
  cardBranches: { en: { one: ", {covered} of {count} branch", other: ", {covered} of {count} branches" }, de: { one: ", {covered} von {count} Verzweigung", other: ", {covered} von {count} Verzweigungen" } },
  cardNoLines: { en: "Measured coverage: the coverage file lists no line of code of it.", de: "Gemessene Abdeckung: Die Abdeckungsdatei führt keine Codezeile davon." },
  cardNotMeasured: { en: "Measured coverage: not in the coverage file (not measured, which is not 0 %).", de: "Gemessene Abdeckung: nicht in der Abdeckungsdatei (nicht gemessen, das ist nicht 0 %)." },
  cardStale: { en: "Possibly out of date: a file of it was saved after the measurement.", de: "Vielleicht veraltet: Eine seiner Dateien wurde nach der Messung gespeichert." },
  cardPlace: {
    en: { one: "Measured here: {percent} of {lines} lines on {count} building, {zero} at 0 %", other: "Measured here: {percent} of {lines} lines on {count} buildings, {zero} at 0 %" },
    de: { one: "Gemessen hier: {percent} von {lines} Zeilen an {count} Gebäude, {zero} bei 0 %", other: "Gemessen hier: {percent} von {lines} Zeilen an {count} Gebäuden, {zero} bei 0 %" },
  },
  hoverStale: { en: "{percent} measured, possibly out of date", de: "{percent} gemessen, vielleicht veraltet" },
  hover: { en: "{percent} measured", de: "{percent} gemessen" },
  chip: { en: "Measured {percent}", de: "Gemessen {percent}" },
  chipZero: { en: "{count} at 0 %", de: "{count} bei 0 %" },
  chipStale: { en: "possibly out of date", de: "vielleicht veraltet" },
  listTitle: { en: "Buildings by measured coverage, lowest first", de: "Gebäude nach gemessener Abdeckung, niedrigste zuerst" },
  colBuilding: { en: "Building", de: "Gebäude" },
  colMeasured: { en: "Measured", de: "Gemessen" },
  colLines: { en: "Lines", de: "Zeilen" },
  colMissed: { en: "Not run", de: "Nicht gelaufen" },
  colWhere: { en: "Where", de: "Wo" },
  staleCell: { en: "{percent} (possibly out of date)", de: "{percent} (vielleicht veraltet)" },
  listFooter: { en: { one: "{count} building measured", other: "{count} buildings measured" }, de: { one: "{count} Gebäude gemessen", other: "{count} Gebäude gemessen" } },
  listFooterMissed: { en: { one: "{count} line never ran", other: "{count} lines never ran" }, de: { one: "{count} Zeile lief nie", other: "{count} Zeilen liefen nie" } },
  zeroLabel: { en: "0 %", de: "0 %" },
  floorNoLines: { en: "floor without a measured line", de: "Etage ohne gemessene Zeile" },
  refactorCell: { en: "{percent} of {lines} lines", de: "{percent} von {lines} Zeilen" },
  refactorNotIn: { en: "not measured", de: "nicht gemessen" },
  refactorNote: {
    en: "The column Measured is from the coverage file: what a test run did run. The order stays the provider's (by complexity); a method of the list that ran at 80 % or more is less urgent than the static list says.",
    de: "Die Spalte Gemessen kommt aus der Abdeckungsdatei: was ein Testlauf wirklich ausführte. Die Reihenfolge bleibt die der Analyse (nach Komplexität); eine Methode der Liste, die zu 80 % oder mehr lief, ist weniger dringend, als die statische Liste sagt.",
  },
  fileLabel: { en: "Coverage file", de: "Abdeckungsdatei" },
  filePlaceholder: { en: "Absolute path of a .cobertura.xml or .opencover.xml", de: "Absoluter Pfad einer .cobertura.xml oder .opencover.xml" },
  fileUse: { en: "Use", de: "Verwenden" },
  fileAuto: { en: "Find the newest under the solution", de: "Neueste unter der Solution suchen" },
  fileAgain: { en: "Look again", de: "Erneut suchen" },
  fileFound: { en: "found: {path}", de: "gefunden: {path}" },
  fileNamed: { en: "named: {path}", de: "angegeben: {path}" },
  fileAsking: { en: "reading…", de: "wird gelesen …" },
  agoNow: { en: "just now", de: "gerade eben" },
  agoMin: { en: "{count} min ago", de: "vor {count} min" },
  agoHours: { en: "{count} h ago", de: "vor {count} h" },
  agoDays: { en: { one: "{count} day ago", other: "{count} days ago" }, de: { one: "vor {count} Tag", other: "vor {count} Tagen" } },
});

/** Colours of the bands, never ran (red) to 80 % and more (green); and what is not measured. */
export const COVERAGE_COLORS = ["#e5484d", "#f2a23a", "#e3cf5b", "#3fb27f"] as const;
export const COVERAGE_NOT_MEASURED = "#7d858f";
/** Buildings at 0 % that carry "0 %" above them. */
export const ZERO_NAMED = 10;

const fmt = (n: number) => formatNumber(n);
const counts = (t: CoverageTuple) => ({ covered: t[0], lines: t[1] });
const pct = (t: CoverageTuple) => coveragePercent(counts(t));

/** The coverage of the window: null when the server never sent one (older) or there is no model. */
const infoOf = (input: FactInput): CoverageInfo | null => input.coverage ?? null;

/** The coverage file is read and laid onto the model. */
export const coverageReady = (info: CoverageInfo | null | undefined): info is CoverageInfo & { byType: Record<string, CoverageTuple> } => info?.state === "ready" && info.byType !== undefined;

/** Why the view has nothing to draw; null when it has. */
export function coverageMissing(input: FactInput): string | null {
  if (!input.city || input.city.stage !== "full") return factsMissing(input);
  const info = infoOf(input);
  if (input.coverageKnown === false && !info) return m("unsupported");
  if (!info || info.state === "pending") return m("pending");
  if (info.state === "none") return input.hostNote ?? (info.reason === "no-solution" ? m("noSolution") : m("noFile"));
  if (info.state === "failed") return m("failed", { message: info.message ?? info.reason ?? "?" });
  return coverageReady(info) ? null : m("pending");
}

export const coverageChoice = (input: FactInput) => ({ label: m("view"), title: coverageMissing(input) ?? m("viewTitle") });

/** The band of a building, or null when it has no measured line. */
const bandOf = (t: CoverageTuple | undefined): 0 | 1 | 2 | 3 | null => (t ? coverageBand(counts(t)) : null);

const paints = new WeakMap<CityPackage, WeakMap<CoverageInfo, RelationPaint>>();

export function paintCoverage(input: FactInput): RelationPaint {
  const { city } = input;
  const info = infoOf(input);
  if (coverageMissing(input) || !city || !coverageReady(info)) return dayPaint();
  let byInfo = paints.get(city);
  if (!byInfo) paints.set(city, (byInfo = new WeakMap()));
  const known = byInfo.get(info);
  if (known) return known;
  const n = city.nodeCount;
  const palette = [...city.palette];
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) states[i] = NodeState.Dimmed;
  // Palette indices rise with the need (`strongest`: the mini map keeps the most urgent of a pixel): green first, red last.
  const notMeasured = palette.push(COVERAGE_NOT_MEASURED) - 1;
  const at = [...COVERAGE_COLORS].reverse().map((c) => palette.push(c) - 1);
  const stale = new Set(info.staleTypes ?? []);
  const zero: { node: number; lines: number }[] = [];
  for (const [id, t] of Object.entries(info.byType)) {
    const node = input.indexOf(id);
    if (node === undefined || city.kind[node] !== NodeKind.Building) continue;
    const band = bandOf(t);
    if (band === null) continue;
    colors[node] = at[3 - band]!;
    states[node] = NodeState.Highlighted | (stale.has(id) ? NodeState.Dotted : 0);
    if (band === 0) zero.push({ node, lines: t[1] });
  }
  for (const id of info.notMeasured ?? []) {
    const node = input.indexOf(id);
    if (node === undefined || city.kind[node] !== NodeKind.Building || (city.flags[node]! & (Flag.Test | Flag.Generated)) !== 0) continue;
    colors[node] = notMeasured;
    states[node] = NodeState.Hatched;
  }
  zero.sort((a, b) => b.lines - a.lines || a.node - b.node);
  const labels: ArcLabel[] = zero.slice(0, ZERO_NAMED).map((x) => ({ node: x.node, text: m("zeroLabel"), color: COVERAGE_COLORS[0] }));
  const paint: RelationPaint = { ...dayPaint(), daylight: "dusk", states, colors, palette, strongest: true, labels };
  byInfo.set(info, paint);
  return paint;
}

/** Buildings per band, not measured, and possibly out of date. */
function tally(input: FactInput, info: CoverageInfo & { byType: Record<string, CoverageTuple> }) {
  const bands = [0, 0, 0, 0];
  let none = 0;
  for (const [id, t] of Object.entries(info.byType)) {
    if (input.indexOf(id) === undefined) continue;
    const b = bandOf(t);
    if (b === null) none++;
    else bands[b]!++;
  }
  const notMeasured = (info.notMeasured ?? []).filter((id) => input.indexOf(id) !== undefined).length;
  const stale = (info.staleTypes ?? []).filter((id) => input.indexOf(id) !== undefined).length;
  return { bands, none, notMeasured, stale };
}

const BANDS = ["band0", "band1", "band2", "band3"] as const;
const BANDS_SHORT = ["band0Short", "band1Short", "band2Short", "band3Short"] as const;

export function coverageLegend(input: FactInput): LegendItem[] {
  const missing = coverageMissing(input);
  const info = infoOf(input);
  if (missing) {
    const line = info?.state === "none" ? m("noFileLine") : info?.state === "failed" ? m("failedLine") : undefined;
    return [{ swatch: "none", text: missing, ...(line ? { line } : {}) }];
  }
  const ready = info as CoverageInfo & { byType: Record<string, CoverageTuple> };
  const t = tally(input, ready);
  const items: LegendItem[] = [];
  for (let b = 0; b < 4; b++) if (t.bands[b]! > 0) items.push({ swatch: "box", color: COVERAGE_COLORS[b]!, text: `${m(BANDS[b]!)} (${fmt(t.bands[b]!)})`, line: m(BANDS_SHORT[b]!) });
  if (t.notMeasured > 0) items.push({ swatch: "hatch", color: COVERAGE_NOT_MEASURED, text: `${m("notMeasured")} (${fmt(t.notMeasured)})`, line: m("notMeasuredShort") });
  if (t.stale > 0) items.push({ swatch: "dots", color: COVERAGE_COLORS[2], text: `${m("stale")} (${fmt(t.stale)})`, line: m("staleShort") });
  return items;
}

/** "2 h ago": the age of a time, for the key. */
function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 90) return m("agoNow");
  if (s < 5400) return m("agoMin", { count: Math.round(s / 60) });
  if (s < 129_600) return m("agoHours", { count: Math.round(s / 3600) });
  return m("agoDays", { count: Math.round(s / 86_400) });
}

export function coverageKey(input: FactInput, now = Date.now()): LensKey {
  const missing = coverageMissing(input);
  if (missing) return { title: m("view"), rows: [], notes: [missing] };
  const info = infoOf(input) as CoverageInfo & { byType: Record<string, CoverageTuple> };
  const t = tally(input, info);
  const totals = info.totals ?? { covered: 0, lines: 0, branchesCovered: 0, branches: 0 };
  const rows: KeyRow[] = [0, 1, 2, 3].map((b) => ({ swatch: "box", color: COVERAGE_COLORS[b]!, label: m(BANDS[b]!), count: t.bands[b]! }));
  rows.push({ swatch: "hatch", color: COVERAGE_NOT_MEASURED, label: m("notMeasured"), count: t.notMeasured });
  rows.push({ swatch: "box", color: "#4a5260", label: m("noCode"), count: t.none });
  if (t.stale > 0) rows.push({ swatch: "dots", color: COVERAGE_COLORS[2], label: m("staleShort"), count: t.stale });
  const files = info.files;
  const file = files.length === 1 ? files[0]!.shown : m("merged", { count: files.length });
  const measured = files.length > 0 ? files.map((f) => f.measuredAt).sort()[0]! : null;
  const notes: string[] = [];
  if (measured) notes.push(info.analyzedAt ? m("measuredNote", { file, measured: ago(measured, now), analysed: ago(info.analyzedAt, now) }) : m("measuredNoAnalysis", { file, measured: ago(measured, now) }));
  if (measured && info.analyzedAt && Date.parse(measured) < Date.parse(info.analyzedAt)) notes.push(m("olderThanAnalysis"));
  if ((info.staleFiles ?? 0) > 0) notes.push(m("staleNote", { count: info.staleFiles! }));
  if ((info.olderFound ?? 0) > 0) notes.push(m("older", { count: info.olderFound! }));
  notes.push(...mappingNotes(info));
  return { title: m("keyTitle", { percent: coveragePercent(totals), lines: fmt(totals.lines) }), rows, notes };
}

/** What the reading could not lay onto the model, in words. */
export function mappingNotes(info: CoverageInfo): string[] {
  const x = info.mapping;
  if (!x) return [];
  const out = [m("mapped", { mapped: fmt(x.mapped), lines: fmt(x.lines), share: coveragePercent({ covered: x.mapped, lines: x.lines }) })];
  const parts: string[] = [];
  if (x.unmatchedLines > 0) parts.push(m("unmatched", { count: x.unmatchedLines, files: m("files", { count: x.unmatchedFiles }), example: x.examples[0] ?? "?" }));
  if (x.generatedLines > 0) parts.push(m("generated", { count: x.generatedLines }));
  if (x.topLevelLines > 0) parts.push(m("topLevel", { count: x.topLevelLines }));
  if (x.outside > 0) parts.push(m("outside", { count: x.outside }));
  if (parts.length > 0) out.push(m("notMapped", { list: parts.join("; ") }));
  if (x.bySuffix > 0) out.push(m("byTail", { count: x.bySuffix }));
  if (x.byName > 0) out.push(m("byName", { count: x.byName }));
  return out;
}

/**
 * The colour of a building's band, for the dot beside its card line: the selection paints the
 * chosen building in its own colour, so the card is where its band stays readable. Null when nothing was measured.
 */
export function coverageDot(info: CoverageInfo | null | undefined, id: string): string | null {
  if (!coverageReady(info)) return null;
  const band = bandOf(info.byType[id]);
  return band === null ? null : COVERAGE_COLORS[band]!;
}

/** The card line of measured coverage for a building, in any lens; null without a coverage file. */
export function coverageCardLine(info: CoverageInfo | null | undefined, id: string, test: boolean): string[] | null {
  if (!coverageReady(info)) return null;
  const t = info.byType[id];
  const lines: string[] = [];
  if (t && t[1] > 0) lines.push(m("cardMeasured", { percent: pct(t), covered: fmt(t[0]), count: fmt(t[1]), branches: t[3] > 0 ? m("cardBranches", { covered: fmt(t[2]), count: fmt(t[3]) }) : "" }));
  else if (t) lines.push(m("cardNoLines"));
  else if ((info.notMeasured ?? []).includes(id)) lines.push(m("cardNotMeasured"));
  else if (test) return null;
  else return null;
  if ((info.staleTypes ?? []).includes(id)) lines.push(m("cardStale"));
  return lines;
}

/** The card in the view Coverage: the building's line, or for a district or city its totals. */
export function coverageCard(input: FactInput, node: number): string[] | null {
  const info = infoOf(input);
  if (coverageMissing(input) || !input.city || !coverageReady(info)) return null;
  const city = input.city;
  const id = city.strings[city.idRef[node]!]!;
  if (city.kind[node] === NodeKind.Building) return coverageCardLine(info, id, (city.flags[node]! & Flag.Test) !== 0) ?? [m("cardNoLines")];
  let covered = 0;
  let lines = 0;
  let count = 0;
  let zero = 0;
  for (const [t, c] of Object.entries(info.byType)) {
    const v = input.indexOf(t);
    if (v === undefined || c[1] === 0 || !inside(city, v, node)) continue;
    covered += c[0];
    lines += c[1];
    count++;
    if (c[0] === 0) zero++;
  }
  return count > 0 ? [m("cardPlace", { percent: coveragePercent({ covered, lines }), lines: fmt(lines), count: fmt(count), zero: fmt(zero) })] : null;
}

function inside(city: CityPackage, v: number, node: number): boolean {
  for (let q = city.parent[v]!; q > 0; q = city.parent[q]!) if (q === node) return true;
  return false;
}

export function coverageHover(input: FactInput, node: number): string | null {
  const info = infoOf(input);
  if (coverageMissing(input) || !input.city || !coverageReady(info)) return null;
  const id = input.city.strings[input.city.idRef[node]!]!;
  const t = info.byType[id];
  if (!t || t[1] === 0) return (info.notMeasured ?? []).includes(id) ? m("notMeasuredShort") : null;
  return (info.staleTypes ?? []).includes(id) ? m("hoverStale", { percent: pct(t) }) : m("hover", { percent: pct(t) });
}

export function coverageChips(input: FactInput): { text: string; title: string }[] {
  const info = infoOf(input);
  if (coverageMissing(input) || !coverageReady(info)) return [];
  const t = tally(input, info);
  const chips = [{ text: m("chip", { percent: coveragePercent(info.totals ?? { covered: 0, lines: 0 }) }), title: mappingNotes(info).join(" ") }];
  if (t.bands[0]! > 0) chips.push({ text: m("chipZero", { count: fmt(t.bands[0]!) }), title: m("band0") });
  if (t.stale > 0) chips.push({ text: m("chipStale"), title: m("staleNote", { count: info.staleFiles ?? t.stale }) });
  return chips;
}

/** The list of the view: buildings by measured share, lowest first (most lines not run first at a tie). */
export function coverageList(input: FactInput, tabs: ListToggle[]): ListModel {
  const missing = coverageMissing(input);
  if (missing || !input.city) return { title: m("view"), columns: [], rows: [], tabs, empty: missing ?? "" };
  const city = input.city;
  const info = infoOf(input) as CoverageInfo & { byType: Record<string, CoverageTuple> };
  const stale = new Set(info.staleTypes ?? []);
  const rows: ListRow[] = [];
  let missed = 0;
  for (const [id, t] of Object.entries(info.byType)) {
    const node = input.indexOf(id);
    if (node === undefined || t[1] === 0) continue;
    missed += t[1] - t[0];
    const share = Math.round((t[0] / t[1]) * 1000) / 10;
    rows.push({
      index: node,
      cells: { building: labelOf(city, node), measured: share, lines: t[1], missed: t[1] - t[0], where: placeText(city, node) },
      shown: { measured: stale.has(id) ? m("staleCell", { percent: pct(t) }) : pct(t) },
    });
  }
  rows.sort((a, b) => (a.cells.measured as number) - (b.cells.measured as number) || (b.cells.missed as number) - (a.cells.missed as number));
  return {
    title: m("listTitle"),
    columns: [
      { key: "building", label: m("colBuilding") },
      { key: "measured", label: m("colMeasured"), numeric: true },
      { key: "lines", label: m("colLines"), numeric: true },
      { key: "missed", label: m("colMissed"), numeric: true },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    tabs,
    footer: `${m("listFooter", { count: fmt(rows.length) })} · ${m("listFooterMissed", { count: fmt(missed) })}`,
  };
}

/** The cell Measured of a row of the refactor list; null without a coverage file. */
export function refactorCoverageCell(info: CoverageInfo | null | undefined, member: string): { value: number; text: string } | null {
  if (!coverageReady(info)) return null;
  const t = info.members?.[member];
  if (!t || t[1] === 0) return { value: -1, text: m("refactorNotIn") };
  return { value: Math.round((t[0] / t[1]) * 1000) / 10, text: m("refactorCell", { percent: pct(t), lines: fmt(t[1]) }) };
}

export const refactorCoverageNote = () => m("refactorNote");
export const refactorCoverageColumn = () => m("colMeasured");

/** The floor class of a member in the view Coverage; null for a floor without a measured line. */
export function coverageFloor(t: CoverageTuple | undefined): { color: string; rank: number } | null {
  const b = bandOf(t);
  return b === null ? null : { color: COVERAGE_COLORS[b]!, rank: 4 - b };
}

/** The legend of the floors in the view Coverage: the bands that occur, then the floor without lines. */
export function coverageFloorLegend(shown: readonly ({ color: string; rank: number } | null)[]): LegendItem[] {
  const items: LegendItem[] = [];
  for (let b = 0; b < 4; b++) if (shown.some((c) => c?.rank === 4 - b)) items.push({ swatch: "box", color: COVERAGE_COLORS[b]!, text: m(BANDS[b]!) });
  items.push({ swatch: "box", color: "#5b6370", text: m("floorNoLines") });
  return items;
}

/** The texts of the file field in the panel. */
export function coverageFileTexts(info: CoverageInfo | null | undefined, asking: boolean): { label: string; placeholder: string; use: string; auto: string; again: string; now: string | null } {
  const f = info?.files[0];
  const now = asking ? m("fileAsking") : info?.named ? m("fileNamed", { path: info.named }) : f ? m("fileFound", { path: info.files.length > 1 ? m("merged", { count: info.files.length }) : f.shown }) : null;
  return { label: m("fileLabel"), placeholder: m("filePlaceholder"), use: m("fileUse"), auto: m("fileAuto"), again: m("fileAgain"), now };
}
