/**
 * Tours made from runtime calls: "Changed places by risk" (`builtin:changed-by-risk`, from the
 * review of the changed members) and the short tour over the callers of a symbol. Generated tours (`origin:
 * "generated"`) in English with a German text beside every station, and German titles where a title is words and not
 * just a symbol's name. Pure: the server gathers the facts.
 *
 * Decisions:
 *
 * - **The provider's numbers as they are.** A risk not answered is said as not known, never as low; summed numbers
 *   (overloads, namesakes) are "at most"; a name several symbols share is said to be ambiguous.
 * - **Short.** At most `REVIEW_STOPS` changed places, at most `CALLER_STOPS` callers; the rest is named in numbers.
 */

import type { LiveReviewInfo, ReviewRow } from "./live.js";
import type { Scene } from "./scene.js";
import { cleanTourText, TOUR_LIMITS, TOUR_SCHEMA, type Tour, type TourStation } from "./tour.js";

export const REVIEW_TOUR_NAME = "builtin:changed-by-risk";
export const REVIEW_TOUR_TITLE = "Changed places by risk";
const REVIEW_TOUR_TITLE_DE = "Geänderte Stellen nach Risiko";
export const REVIEW_STOPS = 6;
export const CALLER_STOPS = 8;

const fmt = (n: number) => n.toLocaleString("en");
const fmtDe = (n: number) => n.toLocaleString("de");
const code = (name: string) => (name.includes("`") ? name : `\`${name}\``);
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;
const pluralDe = (n: number, one: string, many: string) => `${fmtDe(n)} ${n === 1 ? one : many}`;
const short = (label: string) => label.split(".").pop() ?? label;

function station(title: string, scene: Scene, en: string, de: string, symbols: string[], titleDe?: string): TourStation {
  const line = (s: string) => cleanTourText(s.replace(/\s+/g, " "), TOUR_LIMITS.stationTitle);
  return {
    title: line(title),
    scene,
    text: cleanTourText(en, TOUR_LIMITS.text),
    texts: [{ lang: "de", text: cleanTourText(de, TOUR_LIMITS.text), ...(titleDe ? { title: line(titleDe) } : {}) }],
    symbols: [...new Set(symbols)].slice(0, TOUR_LIMITS.symbols),
  };
}

const RISK_DE: Record<string, string> = { critical: "kritisch", high: "hoch", medium: "mittel", low: "niedrig" };
/** "none" reads as a sentence of its own, never "Risk none". */
const noRisk = (risk: string) => risk.toLowerCase() === "none";

function riskSentence(r: ReviewRow): { en: string; de: string } {
  if (r.notAnswered) return { en: "The provider gave no answer for it: its risk is not known.", de: "Das Analysewerkzeug hat dazu nichts geantwortet: Das Risiko ist nicht bekannt." };
  const risk = !r.risk ? { en: "Risk not stated", de: "Risiko nicht genannt" } : noRisk(r.risk) ? { en: "No risk", de: "Kein Risiko" } : { en: `Risk ${r.risk}`, de: `Risiko ${RISK_DE[r.risk.toLowerCase()] ?? r.risk}` };
  const upper = r.countsUnion ? { en: "at most ", de: "höchstens " } : { en: "", de: "" };
  const tests = r.testsOfDeclaration
    ? r.tests === 0
      ? { en: "no test refers to this declaration", de: "kein Test nennt diese Deklaration" }
      : { en: `${plural(r.tests, "test refers", "tests refer")} to this declaration${r.testsTruncated ? " (cut)" : ""}`, de: `${pluralDe(r.tests, "Test nennt", "Tests nennen")} diese Deklaration${r.testsTruncated ? " (gekürzt)" : ""}` }
    : r.tests === 0 ? { en: "no test covers it", de: "kein Test deckt sie ab" } : { en: `${upper.en}${plural(r.tests, "test covers", "tests cover")} it${r.testsTruncated ? " (cut)" : ""}`, de: `${upper.de}${pluralDe(r.tests, "Test deckt", "Tests decken")} sie ab${r.testsTruncated ? " (gekürzt)" : ""}` };
  let en = `${risk.en}: ${upper.en}${plural(r.fanIn, "direct user", "direct users")}, ${upper.en}${plural(r.transitive, "dependent", "dependents")} in all, ${tests.en}.`;
  let de = `${risk.de}: ${upper.de}${pluralDe(r.fanIn, "direkter Nutzer", "direkte Nutzer")}, insgesamt ${upper.de}${pluralDe(r.transitive, "Abhängiger", "Abhängige")}, ${tests.de}.`;
  if (r.ambiguous) {
    en += " The name stands for several symbols: the numbers may mean another one.";
    de += " Der Name steht für mehrere Symbole: Die Zahlen können ein anderes meinen.";
  }
  return { en, de };
}

function changedSentence(r: ReviewRow): { en: string; de: string } {
  if (r.lines === 0) return { en: "Lines were removed in it.", de: "Darin wurden Zeilen gelöscht." };
  return { en: `${plural(r.lines, "line", "lines")} of it changed.`, de: `${pluralDe(r.lines, "Zeile", "Zeilen")} darin ${r.lines === 1 ? "wurde" : "wurden"} geändert.` };
}

function baseSentence(review: LiveReviewInfo): { en: string; de: string } {
  const b = review.base;
  if (!b) return { en: "", de: "" };
  return b.kind === "branch"
    ? { en: `Changed since the branch left ${b.ref ?? "its base"} (${b.commit}), uncommitted work included.`, de: `Geändert, seit der Zweig ${b.ref ?? "seine Basis"} verlassen hat (${b.commit}), samt nicht committeter Arbeit.` }
    : { en: `Changed since the last commit (${b.commit}).`, de: `Geändert seit dem letzten Commit (${b.commit}).` };
}

/** The tour over the riskiest changed places; null when the review has none. */
export function reviewTour(review: LiveReviewInfo, stops = REVIEW_STOPS): Tour | null {
  const rows = review.rows.slice(0, Math.max(1, Math.min(stops, TOUR_LIMITS.stations - 2)));
  if (rows.length === 0) return null;
  const buildings = [...new Set(review.rows.map((r) => r.typeId))].slice(0, 100);
  const marks: { at: string; text: string }[] = [];
  rows.forEach((r, i) => {
    if (!marks.some((m) => m.at === r.typeId)) marks.push({ at: r.typeId, text: `${i + 1}. ${short(r.label)}`.slice(0, 200) });
  });
  const base = baseSentence(review);
  const total = review.rows.length + review.cut;
  const caveatEn = [
    review.partial ? "The review was cancelled part way: only what was answered is ordered." : "",
    review.outdated ? "The code changed since the review: run it again for the current state." : "",
    review.staleFiles ? `${plural(review.staleFiles, "file was", "files were")} saved after the analysis: lines may belong to other members.` : "",
  ].filter((x) => x).join(" ");
  const caveatDe = [
    review.partial ? "Die Prüfung wurde abgebrochen: Geordnet ist nur, was beantwortet wurde." : "",
    review.outdated ? "Der Code hat sich seit der Prüfung geändert: für den aktuellen Stand neu prüfen." : "",
    review.staleFiles ? `${pluralDe(review.staleFiles, "Datei wurde", "Dateien wurden")} nach der Analyse gespeichert: Zeilen können zu anderen Membern gehören.` : "",
  ].filter((x) => x).join(" ");
  const overview: Scene = { select: buildings, lens: "overview", camera: { frame: buildings }, marks };
  const stations: TourStation[] = [
    station(
      REVIEW_TOUR_TITLE,
      overview,
      `**Changed places by risk.** ${base.en} ${plural(total, "changed place", "changed places")} in ${plural(buildings.length, "building", "buildings")}; this tour stops at the ${rows.length === 1 ? "first" : `first ${fmt(rows.length)}`}, highest risk first, as the provider judges it.${caveatEn ? `\n\n${caveatEn}` : ""}`,
      `**Geänderte Stellen nach Risiko.** ${base.de} ${pluralDe(total, "geänderte Stelle", "geänderte Stellen")} in ${pluralDe(buildings.length, "Gebäude", "Gebäuden")}; diese Tour hält bei ${rows.length === 1 ? "der ersten" : `den ersten ${fmtDe(rows.length)}`}, höchstes Risiko zuerst, so wie der Analyse-Anbieter es einschätzt.${caveatDe ? `\n\n${caveatDe}` : ""}`,
      rows.map((r) => r.memberId ?? r.typeId),
      REVIEW_TOUR_TITLE_DE,
    ),
  ];
  rows.forEach((r, i) => {
    const risk = riskSentence(r);
    const changed = changedSentence(r);
    stations.push(
      station(
        `${i + 1}. ${r.label}`,
        {
          select: [r.typeId],
          lens: "relations",
          focus: { direction: "in", depth: 1, rest: "dim" },
          camera: { frame: [r.typeId], distance: "building" },
          open: { symbol: r.memberId ?? r.typeId },
          marks: [{ at: r.typeId, text: `${i + 1}. ${short(r.label)}`.slice(0, 200) }],
        },
        `**${i + 1}. ${code(r.label)}**. ${risk.en} ${changed.en}`,
        `**${i + 1}. ${code(r.label)}**. ${risk.de} ${changed.de}`,
        [r.memberId ?? r.typeId, r.typeId],
      ),
    );
  });
  const rest = total - rows.length;
  stations.push(
    station(
      "What next",
      { ...overview },
      `${rest > 0 ? `${plural(rest, "more changed place", "more changed places")} follow in the list of the review. ` : ""}Places with users and no test are the ones a test pays off first.`,
      `${rest > 0 ? `${pluralDe(rest, "weitere geänderte Stelle steht", "weitere geänderte Stellen stehen")} in der Liste der Prüfung. ` : ""}Bei Stellen mit Nutzern und ohne Test lohnt sich ein Test zuerst.`,
      rows.map((r) => r.memberId ?? r.typeId),
      "Wie weiter",
    ),
  );
  return { schema: TOUR_SCHEMA, title: REVIEW_TOUR_TITLE, titles: [{ lang: "de", title: REVIEW_TOUR_TITLE_DE }], lang: "en", level: "developer", origin: "generated", stations };
}

export interface CallerStop {
  /** The building of the caller. */
  typeId: string;
  memberId?: string;
  /** "Type.Member" or "Type". */
  label: string;
}

export interface CallersTourInput {
  /** The symbol asked about: its building, its member, its name as shown. */
  typeId: string;
  memberId?: string;
  label: string;
  callers: CallerStop[];
  /** Users the provider counted in all. */
  total: number;
  truncated: boolean;
  /** The name asked stands for several symbols. */
  ambiguous: boolean;
}

/** A short tour over the callers of a symbol; null without a caller in the model. */
export function callersTour(input: CallersTourInput): Tour | null {
  const stops = input.callers.slice(0, Math.min(CALLER_STOPS, TOUR_LIMITS.stations - 1));
  if (stops.length === 0) return null;
  const name = input.label;
  const buildings = [...new Set([input.typeId, ...input.callers.map((c) => c.typeId)])].slice(0, 100);
  const focus = { direction: "in" as const, depth: 1, rest: "dim" as const };
  const rest = Math.max(0, input.total - stops.length);
  const noteEn = `${input.ambiguous ? " The name stands for several symbols: users of all of them are listed." : ""}${input.truncated ? " The provider cut the list." : ""}`;
  const noteDe = `${input.ambiguous ? " Der Name steht für mehrere Symbole: Gelistet sind die Nutzer aller." : ""}${input.truncated ? " Der Analyse-Anbieter hat die Liste gekürzt." : ""}`;
  const stations: TourStation[] = [
    station(
      `Who uses ${short(name)}?`,
      { select: [input.typeId], lens: "relations", focus, camera: { frame: buildings }, marks: [{ at: input.typeId, text: short(name).slice(0, 200) }] },
      // The provider counts members and types that use it: more than the types the card counts.
      `**Who uses ${code(name)}?** ${plural(input.total, "member or type uses it", "members and types use it")}; this tour visits ${fmt(stops.length)}${rest > 0 ? `, ${fmt(rest)} not visited` : ""}.${noteEn}`,
      `**Wer nutzt ${code(name)}?** ${pluralDe(input.total, "Member oder Typ benutzt es", "Member und Typen benutzen es")}; diese Tour besucht ${fmtDe(stops.length)}${rest > 0 ? `, ${fmtDe(rest)} nicht` : ""}.${noteDe}`,
      [input.memberId ?? input.typeId, ...stops.map((s) => s.memberId ?? s.typeId)],
      `Wer nutzt ${short(name)}?`,
    ),
    ...stops.map((s, i) =>
      station(
        `${i + 1}. ${s.label}`,
        { select: [s.typeId], lens: "overview", camera: { frame: [s.typeId], distance: "building" }, open: { symbol: s.memberId ?? s.typeId }, marks: [{ at: s.typeId, text: short(s.label).slice(0, 200) }] },
        `**${code(s.label)}** uses ${code(name)} (${i + 1} of ${fmt(stops.length)}).`,
        `**${code(s.label)}** nutzt ${code(name)} (${i + 1} von ${fmtDe(stops.length)}).`,
        [s.memberId ?? s.typeId, input.memberId ?? input.typeId],
      ),
    ),
  ];
  return { schema: TOUR_SCHEMA, title: `Who uses ${name}`.slice(0, TOUR_LIMITS.title), titles: [{ lang: "de", title: `Wer nutzt ${name}`.slice(0, TOUR_LIMITS.title) }], lang: "en", level: "developer", origin: "generated", stations };
}
