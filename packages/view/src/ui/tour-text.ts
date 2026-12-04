/**
 * Words and text pieces of the tour bar, without DOM: what the window draws is decided here and
 * tested in Node.
 *
 * - **Sentences with their marks.** A station is shown and spoken sentence by sentence (`tourSentences`). Each
 *   sentence keeps the marks of its part of the text (`` `code` ``, `**emphasis**`), so a subtitle can link a name
 *   to its symbol. The runs are always drawn as text nodes, never as HTML.
 * - **Who wrote it.** A tour of the agent says so in the agent's own name (from the tour or the `hello` of the
 *   server), never a fixed "Claude", and that its wording is unchecked.
 * - **Why it waits.** Paused, waiting for the agent, ended: one line each, in the words of the user.
 */

import {
  stationText,
  stationTitleIn,
  TOUR_LEVELS,
  tourSentences,
  tourTextRuns,
  tourTitleIn,
  type TourFileInfo,
  type TourInfo,
  type TourLevel,
  type TourStationInfo,
  type TourSymbol,
  type TourTextRun,
} from "@codecivitas/core";
import { capital, locale, localeTag, localTable, messages, type Locale } from "../i18n/i18n.js";
import { moreTextDe, NOM_M } from "../i18n/core/more-de.js";

const m = messages("tour.text", {
  byAgent: { en: "by {agent}, wording unchecked", de: "von {agent}, Wortlaut ungeprüft" },
  byYourAgent: { en: "by your agent, wording unchecked", de: "von deinem Agenten, Wortlaut ungeprüft" },
  byReviewed: { en: "by {author}, reviewed", de: "von {author}, geprüft" },
  reviewedByPerson: { en: "reviewed by a person", de: "von einem Menschen geprüft" },
  draftedReviewed: { en: "drafted by {drafter}, reviewed by {author}", de: "Entwurf von {drafter}, geprüft von {author}" },
  draftedReviewedByPerson: { en: "drafted by {drafter}, reviewed by a person", de: "Entwurf von {drafter}, von einem Menschen geprüft" },
  keyFigures: { en: "made from key figures", de: "aus Kennzahlen erstellt" },
  stationCount: { en: "Station {index}/{total}", de: "Station {index}/{total}" },
  planningAgent: { en: "{agent} is planning the next station …", de: "{agent} plant die nächste Station …" },
  planningYourAgent: { en: "Your agent is planning the next station …", de: "Dein Agent plant die nächste Station …" },
  hasEnded: { en: "The tour has ended.", de: "Die Tour ist zu Ende." },
  wasEnded: { en: "The tour was ended.", de: "Die Tour wurde beendet." },
  pausedQuestion: { en: "Paused for your question.", de: "Angehalten für deine Frage." },
  pausedAgent: { en: "Paused by {agent}.", de: "Von {agent} angehalten." },
  pausedYourAgent: { en: "Paused by your agent.", de: "Von deinem Agenten angehalten." },
  pausedShowing: { en: "Paused: {agent} is showing you something.", de: "Angehalten: {agent} zeigt dir etwas." },
  pausedShowingYours: { en: "Paused: your agent is showing you something.", de: "Angehalten: Dein Agent zeigt dir etwas." },
  detourAnswerAgent: { en: "Detour: {agent} answers your question here; the tour goes on after it.", de: "Umweg: {agent} beantwortet hier deine Frage; danach geht die Tour weiter." },
  detourAnswerYourAgent: { en: "Detour: your agent answers your question here; the tour goes on after it.", de: "Umweg: Dein Agent beantwortet hier deine Frage; danach geht die Tour weiter." },
  detourShowAgent: { en: "Detour of {agent}; the tour goes on after it.", de: "Umweg von {agent}; danach geht die Tour weiter." },
  detourShowYourAgent: { en: "Detour of your agent; the tour goes on after it.", de: "Umweg deines Agenten; danach geht die Tour weiter." },
  pausedNoView: { en: "Paused: no window was open to show the station.", de: "Angehalten: Kein Fenster war offen, um die Station zu zeigen." },
  paused: { en: "Paused.", de: "Angehalten." },
  pausedLooking: { en: "Paused while you look around.", de: "Angehalten, während du dich umsiehst." },
  pausedEditing: { en: "Paused while the tour is being edited.", de: "Angehalten, während die Tour bearbeitet wird." },
  questionReadAgent: { en: "{agent} has read your question at station {station}: “{text}”", de: "{agent} hat deine Frage an Station {station} gelesen: „{text}“" },
  questionReadYourAgent: { en: "Your agent has read your question at station {station}: “{text}”", de: "Dein Agent hat deine Frage an Station {station} gelesen: „{text}“" },
  questionWaitsAgent: { en: "Your question at station {station} waits for {agent}: “{text}”", de: "Deine Frage an Station {station} wartet auf {agent}: „{text}“" },
  questionWaitsYourAgent: { en: "Your question at station {station} waits for your agent: “{text}”", de: "Deine Frage an Station {station} wartet auf deinen Agenten: „{text}“" },
  beginner: { en: "Beginner", de: "Einstieg" },
  developer: { en: "Developer", de: "Entwicklung" },
  architect: { en: "Architect", de: "Architektur" },
  detourAgent: { en: "detour of {agent}", de: "Umweg von {agent}" },
  detourYourAgent: { en: "detour of your agent", de: "Umweg deines Agenten" },
  outdatedGone: { en: "outdated: {count} gone from the model", de: "veraltet: {count} nicht mehr im Modell" },
  outdatedSuffix: { en: " (outdated)", de: " (veraltet)" },
  now: { en: "Now", de: "Jetzt" },
  goTo: { en: "Go to station {station}", de: "Zu Station {station}" },
  plannedByAgent: { en: "Being planned by {agent}", de: "Wird von {agent} geplant" },
  plannedByYourAgent: { en: "Being planned by your agent", de: "Wird von deinem Agenten geplant" },
  namesMore: { en: "{names} and {count} more", de: moreTextDe("{names} und {count} {weitere}", NOM_M) },
  outdatedLine: {
    en: { one: "Outdated: {names} is no longer in the model; the station shows what is left.", other: "Outdated: {names} are no longer in the model; the station shows what is left." },
    de: { one: "Veraltet: {names} ist nicht mehr im Modell; die Station zeigt, was übrig ist.", other: "Veraltet: {names} sind nicht mehr im Modell; die Station zeigt, was übrig ist." },
  },
  originUnchecked: { en: "wording unchecked", de: "Wortlaut ungeprüft" },
  originReviewed: { en: "reviewed", de: "geprüft" },
  originKeyFigures: { en: "from key figures", de: "aus Kennzahlen" },
  outdatedStations: {
    en: { one: "{outdated} of {count} station outdated", other: "{outdated} of {count} stations outdated" },
    de: { one: "{outdated} von {count} Station veraltet", other: "{outdated} von {count} Stationen veraltet" },
  },
  corrections: {
    en: { one: "{count} correction while reading the file", other: "{count} corrections while reading the file" },
    de: { one: "{count} Korrektur beim Lesen der Datei", other: "{count} Korrekturen beim Lesen der Datei" },
  },
  stations: { en: { one: "{count} station", other: "{count} stations" }, de: { one: "{count} Station", other: "{count} Stationen" } },
  save: {
    en: "Save the tour “{title}” in CodeCivitas with codecivitas_tour (do \"save\"), so it can be played again from the panel Tours.",
    de: "Speichere die Tour „{title}“ in CodeCivitas mit codecivitas_tour (do \"save\"), damit sie im Panel Touren wieder abgespielt werden kann.",
  },
  request: {
    en: "Give me a tour of this solution in CodeCivitas: five stations, the most important parts and how they work together.",
    de: "Gib mir eine Tour durch diese Solution in CodeCivitas: fünf Stationen, die wichtigsten Teile und wie sie zusammenarbeiten.",
  },
});

/** One sentence of a station text with the marks of its part of the text. */
export interface TourSentence {
  /** Plain text, as spoken. */
  text: string;
  /** The same text as runs: `text`, `code`, `strong` (no `paragraph`; see `paragraph`). */
  runs: TourTextRun[];
  /** The sentence starts a new paragraph (not for the first one). */
  paragraph: boolean;
}

/**
 * The sentences of a station text (`tourSentences`), each with its runs (`tourTextRuns`). A mark that spans two
 * sentences is cut in two. A sentence that cannot be found in the text again (it never happens with the functions
 * of `core`, but the text is foreign data) is kept as plain text.
 */
export function sentenceRuns(text: string): TourSentence[] {
  const runs = tourTextRuns(text);
  let plain = "";
  const spans: { kind: TourTextRun["kind"]; start: number; end: number }[] = [];
  for (const r of runs) {
    const start = plain.length;
    plain += r.kind === "paragraph" ? "\n\n" : r.text;
    spans.push({ kind: r.kind, start, end: plain.length });
  }
  const out: TourSentence[] = [];
  let cursor = 0;
  for (const s of tourSentences(text)) {
    const at = plain.indexOf(s, cursor);
    if (at < 0) {
      out.push({ text: s, runs: [{ kind: "text", text: s }], paragraph: false });
      continue;
    }
    const end = at + s.length;
    const own: TourTextRun[] = [];
    for (const span of spans) {
      if (span.kind === "paragraph") continue;
      const a = Math.max(span.start, at);
      const b = Math.min(span.end, end);
      if (a >= b) continue;
      const piece = plain.slice(a, b);
      const last = own[own.length - 1];
      if (span.kind === "text" && last?.kind === "text") last.text += piece;
      else own.push({ kind: span.kind, text: piece });
    }
    out.push({ text: s, runs: own, paragraph: out.length > 0 && plain.slice(cursor, at).includes("\n\n") });
    cursor = end;
  }
  return out;
}

/**
 * The symbol a `code` mark names, among the evidence of the station: the same label, or a label that ends in it
 * ("Shop.Billing.InvoiceService" for `InvoiceService`, "InvoiceService.Issue" for `Issue`), or one it ends in
 * (`Billing.InvoiceService` for "InvoiceService"). Null when no symbol fits or several fit equally.
 */
export function symbolForCode(code: string, symbols: readonly TourSymbol[]): TourSymbol | null {
  const name = code.trim().replace(/\(\)$/, "");
  if (name === "") return null;
  const exact = symbols.filter((s) => s.label === name);
  if (exact.length > 0) return exact.length === 1 ? exact[0]! : null;
  const ends = symbols.filter((s) => s.label.endsWith(`.${name}`) || name.endsWith(`.${s.label}`));
  return ends.length === 1 ? ends[0]! : null;
}

/** Who wrote the words of the tour. `agent`: the display name from `hello`, null when unknown. */
export function originLine(tour: Pick<TourInfo, "origin" | "author" | "draftedBy">, agent: string | null): { text: string; agent: boolean } {
  if (tour.origin === "agent") {
    const who = tour.author ?? agent;
    return { text: who ? m("byAgent", { agent: who }) : m("byYourAgent"), agent: true };
  }
  if (tour.origin === "reviewed") {
    // A review that kept the author of the draft names both: whose words, and who checked them.
    if (tour.draftedBy) return { text: tour.author ? m("draftedReviewed", { drafter: tour.draftedBy, author: tour.author }) : m("draftedReviewedByPerson", { drafter: tour.draftedBy }), agent: false };
    return { text: tour.author ? m("byReviewed", { author: tour.author }) : m("reviewedByPerson"), agent: false };
  }
  return { text: m("keyFigures"), agent: false };
}

/** "Station 2/5" (1-based); the total grows while the agent still plans. */
export function stationCount(tour: Pick<TourInfo, "index" | "total" | "stations">): string {
  return m("stationCount", { index: Math.min(tour.index + 1, Math.max(1, tour.stations.length)), total: Math.max(tour.total, tour.stations.length) });
}

/**
 * What the tour bar says about the state, or null while it plays. `pausedHere`: the user pressed pause in this
 * window a moment ago (an older server says "user" for that and for a move in the city; a newer one says "button").
 */
export function stateLine(tour: Pick<TourInfo, "state" | "pausedBy" | "index" | "total" | "stations" | "agentAction">, agent: string | null, pausedHere = false): string | null {
  switch (tour.state) {
    case "playing":
      return null;
    case "waiting":
      return agent ? m("planningAgent", { agent: capital(agent) }) : m("planningYourAgent");
    case "ended":
      return tour.index + 1 >= Math.max(tour.total, tour.stations.length) ? m("hasEnded") : m("wasEnded");
    case "paused":
      switch (tour.pausedBy) {
        case "question":
          return m("pausedQuestion");
        case "agent":
          // The agent showed a scene of its own (`agentAction: "show"`): the tour waits under it. Else it paused the
          // tour (`"pause"`, or an older server that does not say which).
          if (tour.agentAction === "show") return agent ? m("pausedShowing", { agent: capital(agent) }) : m("pausedShowingYours");
          return agent ? m("pausedAgent", { agent: capital(agent) }) : m("pausedYourAgent");
        case "no-view":
          return m("pausedNoView");
        case "button":
          // The pause button, in this window or another one: nothing else happened, so nothing else is said.
          return m("paused");
        case "edit":
          // A person edits the tour in a window: an edit, a station shown or a saved tour opened in the editor.
          return m("pausedEditing");
        case "user":
        default:
          // A move in the city, a search, a click on the evidence: the user looks around for themselves.
          return pausedHere ? m("paused") : m("pausedLooking");
      }
  }
}

/**
 * The line of a detour (a station the agent added with `branch`), or null when the station is none or the tour has
 * ended (the bar then only says so). It speaks of the user's question only when there is one this detour answers:
 * asked at an earlier station, read by the agent, and nothing but detours since.
 */
export function detourLine(tour: Pick<TourInfo, "question" | "state" | "index" | "stations">, agent: string | null): string | null {
  const station = tour.stations[tour.index];
  if (!station?.branch || tour.state === "ended") return null;
  const q = tour.question;
  let answers = q !== undefined && q.read === true && q.station < tour.index;
  for (let i = (q?.station ?? 0) + 1; answers && i < tour.index; i++) if (!tour.stations[i]?.branch) answers = false;
  const who = agent ? capital(agent) : null;
  if (answers) return who ? m("detourAnswerAgent", { agent: who }) : m("detourAnswerYourAgent");
  return who ? m("detourShowAgent", { agent: who }) : m("detourShowYourAgent");
}

/** What a question of the user is waiting for, for the line under the bar. Null without a question at this tour. */
export function questionLine(tour: Pick<TourInfo, "question" | "state" | "pausedBy">, agent: string | null): string | null {
  const q = tour.question;
  if (!q) return null;
  // The question is the user's own words: it goes in as it is.
  const station = q.station + 1;
  if (q.read) return agent ? m("questionReadAgent", { agent: capital(agent), station, text: q.text }) : m("questionReadYourAgent", { station, text: q.text });
  return agent ? m("questionWaitsAgent", { agent, station, text: q.text }) : m("questionWaitsYourAgent", { station, text: q.text });
}

/** Names of the levels of a text in the language of the window. */
export const LEVEL_NAMES: Record<TourLevel, string> = localTable(() => ({ beginner: m("beginner"), developer: m("developer"), architect: m("architect") }));

/**
 * The name of a language in the language of the window ("de" → "German" / "Deutsch"); the tag itself when the
 * browser does not know it.
 */
export function languageName(lang: string): string {
  try {
    const names = new Intl.DisplayNames([localeTag()], { type: "language" });
    return names.of(lang) ?? lang;
  } catch {
    return lang;
  }
}

/**
 * The text a tour shows first in this window: the tour's own, unless it is in another language than the window's
 * and the stations carry texts in the window's language too; then those (the tour's level if they have it). Null:
 * the tour's own text. The user can always choose another one in the bar.
 */
export function preferredChoice(tour: Pick<TourInfo, "lang" | "level" | "stations">, l: Locale = locale()): { lang: string; level: TourLevel } | null {
  const base = (x: string) => x.toLowerCase().split(/[-_]/)[0];
  if (base(tour.lang) === l) return null;
  const own = textChoices(tour).filter((c) => base(c.lang) === l);
  const pick = own.find((c) => c.level === tour.level) ?? own[0];
  return pick ? { lang: pick.lang, level: pick.level } : null;
}

/** A text the user can choose for the tour: language and level, and how it reads in the menu. */
export interface TextChoice {
  lang: string;
  level: TourLevel;
  label: string;
}

/**
 * The languages and levels the stations have texts in (the level changes the words, never the facts). The
 * tour's own text comes first. Fewer than two: nothing to choose.
 */
export function textChoices(tour: Pick<TourInfo, "lang" | "level" | "stations">): TextChoice[] {
  const seen = new Map<string, { lang: string; level: TourLevel }>();
  const add = (lang: string, level: TourLevel) => {
    const key = `${lang.toLowerCase()}|${level}`;
    if (!seen.has(key)) seen.set(key, { lang, level });
  };
  add(tour.lang, tour.level);
  for (const s of tour.stations) for (const t of s.texts ?? []) add(t.lang, t.level ?? tour.level);
  const list = [...seen.values()];
  const langs = new Set(list.map((c) => c.lang.toLowerCase()));
  const levels = new Set(list.map((c) => c.level));
  return list
    .map((c, i) => ({ ...c, i }))
    .sort((a, b) => (a.i === 0 ? -1 : b.i === 0 ? 1 : a.lang.localeCompare(b.lang) || TOUR_LEVELS.indexOf(a.level) - TOUR_LEVELS.indexOf(b.level)))
    .map(({ lang, level }) => ({
      lang,
      level,
      label: [levels.size > 1 ? LEVEL_NAMES[level] : null, langs.size > 1 ? languageName(lang) : null].filter(Boolean).join(" · ") || LEVEL_NAMES[level],
    }));
}

/** The text of a station in the chosen language and level (`stationText`). */
export function chosenText(station: Pick<TourStationInfo, "text" | "texts">, tour: Pick<TourInfo, "lang" | "level">, choice: { lang: string; level: TourLevel } | null): string {
  return choice ? stationText(station, tour, choice.lang, choice.level) : station.text;
}

/** The language the text of a station is in, for the voice: the chosen one if the station has it, else the tour's. */
export function chosenLang(station: Pick<TourStationInfo, "texts">, tour: Pick<TourInfo, "lang">, choice: { lang: string } | null): string {
  if (!choice) return tour.lang;
  const base = (l: string) => l.toLowerCase().split("-")[0];
  if (base(choice.lang) === base(tour.lang)) return tour.lang;
  return (station.texts ?? []).find((t) => base(t.lang) === base(choice.lang))?.lang ?? tour.lang;
}

/** One entry of the station list (`go`). */
export interface StationEntry {
  index: number;
  label: string;
  hint: string;
  current: boolean;
  /** Not planned yet: the agent still plans it. */
  planned: boolean;
}

/** A title that counts itself: a number and a dot before the name ("2. SessionCalculator"). */
const NUMBERED = /^\d+\.\s/;

/**
 * The number a station list puts before each title. None at all when the titles count themselves (the tours made from
 * a ranking title their stops "1. Name", matching the marks on the buildings): two numbers would contradict each other.
 * Nor before a single title that starts with a number of its own ("2. SessionCalculator" after a first station the
 * person renamed): never "2. 2. SessionCalculator".
 */
export function listNumbers(titles: readonly string[]): (index: number) => string {
  const own = titles.some((t) => t.startsWith("1. "));
  return (index) => (own || NUMBERED.test(titles[index] ?? "") ? "" : `${index + 1}. `);
}

/**
 * A title without the number it starts with ("2. SessionCalculator" → "SessionCalculator"): for stations whose place
 * the list says. A title that is nothing but a number stays as it is.
 */
export function unnumberedTitle(title: string): string {
  const rest = title.replace(NUMBERED, "").trim();
  return rest === "" ? title : rest;
}

/** The station list: every station with its title, the current one marked, detours and outdated ones named. */
export function stationEntries(tour: Pick<TourInfo, "stations" | "total" | "index" | "lang">, agent: string | null, lang?: string): StationEntry[] {
  const titles = tour.stations.map((s) => stationTitleIn(s, tour.lang, lang));
  const number = listNumbers(titles);
  const out: StationEntry[] = tour.stations.map((s, i) => {
    const notes = [s.branch ? (agent ? m("detourAgent", { agent }) : m("detourYourAgent")) : null, s.missing?.length ? m("outdatedGone", { count: s.missing.length }) : null].filter(Boolean);
    return {
      index: i,
      label: `${number(i)}${s.branch ? "✦ " : ""}${titles[i]}${s.missing?.length ? m("outdatedSuffix") : ""}`,
      hint: [i === tour.index ? m("now") : m("goTo", { station: i + 1 }), ...notes].join(" · "),
      current: i === tour.index,
      planned: false,
    };
  });
  const planned = agent ? m("plannedByAgent", { agent }) : m("plannedByYourAgent");
  for (let i = tour.stations.length; i < tour.total; i++) out.push({ index: i, label: `${number(i)}…`, hint: planned, current: false, planned: true });
  return out;
}

/** The line about an outdated station: what is gone, and that the rest still plays. */
export function outdatedLine(station: Pick<TourStationInfo, "missing">): string | null {
  const gone = station.missing ?? [];
  if (gone.length === 0) return null;
  const list = gone.slice(0, 3).map((r) => r.replace(/^[a-z]:[^|]*\|/, "")).join(", ");
  const names = gone.length > 3 ? m("namesMore", { names: list, count: gone.length - 3 }) : list;
  return m("outdatedLine", { count: gone.length, names });
}

/** A saved tour as the panel Tours lists it. */
export interface TourFileRow {
  name: string;
  title: string;
  detail: string;
  /** Warnings: outdated stations, corrections while reading. */
  warnings: string[];
  agent: boolean;
}

export function tourFileRows(files: readonly TourFileInfo[]): TourFileRow[] {
  // A tour CodeCivitas made (and a file that names more titles) has its title in the language of the window.
  const shown = files.map((f) => tourTitleIn(f, locale()));
  // Two files of the same title are told apart by their names.
  const titles = new Map<string, number>();
  for (const title of shown) titles.set(title, (titles.get(title) ?? 0) + 1);
  return files.map((f, i) => {
    const origin = f.origin === "agent" ? m("originUnchecked") : f.origin === "reviewed" ? m("originReviewed") : m("originKeyFigures");
    const warnings: string[] = [];
    if (f.outdated > 0) warnings.push(m("outdatedStations", { outdated: f.outdated, count: f.stations }));
    if (f.problems > 0) warnings.push(m("corrections", { count: f.problems }));
    return {
      name: f.name,
      title: shown[i]!,
      detail: `${(titles.get(shown[i]!) ?? 0) > 1 ? `${f.name} · ` : ""}${m("stations", { count: f.stations })} · ${LEVEL_NAMES[f.level]} · ${languageName(f.lang)} · ${origin}`,
      warnings,
      agent: f.origin === "agent",
    };
  });
}

/** The badge at Tours in the bar: the station of a running tour, else nothing. */
export function tourBadge(tour: TourInfo | null): { step: number; of: number } | null {
  if (!tour || tour.state === "ended") return null;
  return { step: Math.min(tour.index + 1, Math.max(1, tour.stations.length)), of: Math.max(tour.total, tour.stations.length) };
}

/**
 * A sentence for the chat that asks the agent to save the running tour (the window cannot save; the agent can). It
 * is the user's words in the chat, so it follows the language of the window.
 */
export function saveSentence(tour: Pick<TourInfo, "title">): string {
  return m("save", { title: tour.title });
}

/** A sentence for the chat that asks the agent for a tour, in the language of the window. */
export function tourRequestSentence(): string {
  return m("request");
}

/** The same in English, as at load (kept for callers of the constant; the window uses `tourRequestSentence`). */
export const TOUR_REQUEST_SENTENCE = m("request");
