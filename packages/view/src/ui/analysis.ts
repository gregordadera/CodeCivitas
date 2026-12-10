/**
 * The analysis behind the city in the words of the window: the data state in the location bar,
 * its tooltip, and the details behind it (popup and panel Settings). No DOM, tested in Node.
 *
 *   dataState        "loaded 2 min ago", "3 files newer than the analysis", "new analysis running · 12 s",
 *                    "waiting for your agent", "laying out anew"
 *   statusSentence   "Ready: 24 types in 5 projects." from the fields of the status, not from its English `message`
 *   analysisDetails  the sentences about the freshness (`ModelStatus.freshness`), the files that changed, the button
 *                    "Analyse again" (way 2 only) and the notes of the analyser (`warnings`)
 *   agentWaitCaption way 1: the caption that says what to do when the agent has not analysed after a minute
 *   analysisCard     way 2: the progress over the building land while the first analysis runs
 *
 * Decisions:
 *
 * - **Way 1 or way 2 while no model is there.** A newer server says it (`ModelStatus.way`).
 *   Before that, the server's way-1 status is "waiting" with the message `WAY1_WAITING_MESSAGE` and no progress (way
 *   2 starts with "starting the analysis" and then carries the provider's progress). That one English message is
 *   read as a sign, never shown in German, and only when the status has no `way`.
 * - **The first analysis is seen**: below 1200 px the bar shows only a pulsing dot, and a large
 *   solution takes a minute or more. So while no city is there, a card names the phase, the share where the provider
 *   counts, and the seconds. The provider's phases (AICB's English progress texts) are said in the window's words; a
 *   text not known is shown as it is.
 * - **The status line is translated from its fields**: `counts` for ready, `resurvey.running` and the counts carried
 *   over for a relayout of the same model, whether a city is shown for a new one. The server's English `message`
 *   shows only where the fields say nothing (an error).
 * - **A relayout of a moment shows nothing.** The build mode lays the city out again on every change (about 0.2 s on
 *   a large city); for `RELAYOUT_QUIET_MS` the data state keeps what it said, so it does not flicker "laying out
 *   anew" on every click. A longer one says so.
 * - Paths and the analyser's notes go to the page as text only (`textContent`); this module only makes strings.
 */

import { Flag, NodeKind, type CityPackage, type LiveAicbInfo, type ModelStatus } from "@codecivitas/core";
import { formatDateTime, formatTime, locale, messages } from "../i18n/i18n.js";
import { moreTextDe, NOM_F } from "../i18n/core/more-de.js";
import { wayOf } from "../app/status-fields.js";
import { formatNumber } from "./number.js";

const m = messages("analysis", {
  noSolution: { en: "no solution open", de: "keine Solution offen" },
  noSolutionTitle: { en: "Ask your agent to open a solution.", de: "Bitte deinen Agenten, eine Solution zu öffnen." },
  running: { en: "analysis running", de: "Analyse läuft" },
  runningAt: { en: "analysis running · {percent} %", de: "Analyse läuft · {percent} %" },
  waitingFile: { en: "Waiting for the model file {path}", de: "Warte auf die Modelldatei {path}" },
  waiting: { en: "Waiting for the model.", de: "Warte auf das Modell." },
  analysingTitle: { en: "CodeCivitas is analysing the solution with AICB{progress}. The city appears when it is done; a large solution takes a minute or more.", de: "CodeCivitas analysiert die Solution mit AICB{progress}. Die Stadt erscheint, wenn das fertig ist; bei einer großen Solution dauert es eine Minute oder länger." },
  agentWaiting: { en: "waiting for {agent}", de: "wartet auf {agent}" },
  agentWaitingYours: { en: "waiting for your agent", de: "wartet auf deinen Agenten" },
  agentWaitingLong: { en: "Waiting for {agent} to analyse", de: "Wartet auf die Analyse durch {agent}" },
  agentWaitingLongYours: { en: "Waiting for your agent to analyse", de: "Wartet auf die Analyse durch deinen Agenten" },
  agentWaitingTitle: {
    en: "{agent} analyses the solution and writes the model file {path}; the city follows by itself.",
    de: "{agent} analysiert die Solution und schreibt die Modelldatei {path}; die Stadt folgt von selbst.",
  },
  agentWaitingTitleYours: {
    en: "Your agent analyses the solution and writes the model file {path}; the city follows by itself.",
    de: "Dein Agent analysiert die Solution und schreibt die Modelldatei {path}; die Stadt folgt von selbst.",
  },
  agentHint: {
    en: "Nothing has come yet. Ask {agent} to analyse the solution: it calls export_model, and the city follows by itself.",
    de: "Bisher ist nichts gekommen. Bitte {agent}, die Solution zu analysieren: Er ruft export_model auf, und die Stadt folgt von selbst.",
  },
  agentHintYours: {
    en: "Nothing has come yet. Ask your agent to analyse the solution: it calls export_model, and the city follows by itself.",
    de: "Bisher ist nichts gekommen. Bitte deinen Agenten, die Solution zu analysieren: Er ruft export_model auf, und die Stadt folgt von selbst.",
  },
  // AICB's shared mode: a short line for the tooltip, a sentence for the details.
  aicbShort: { en: "AICB shared · server process {pid}", de: "AICB gemeinsam · Serverprozess {pid}" },
  aicbShortNoPid: { en: "AICB shared", de: "AICB gemeinsam" },
  aicbShared: {
    en: "AICB runs shared (server process {pid}): {agent} and CodeCivitas work with the same AICB.",
    de: "AICB läuft gemeinsam (Serverprozess {pid}): {agent} und CodeCivitas arbeiten mit demselben AICB.",
  },
  aicbSharedNoPid: {
    en: "AICB runs shared: {agent} and CodeCivitas work with the same AICB.",
    de: "AICB läuft gemeinsam: {agent} und CodeCivitas arbeiten mit demselben AICB.",
  },
  aicbSharedYours: {
    en: "AICB runs shared (server process {pid}): your agent and CodeCivitas work with the same AICB.",
    de: "AICB läuft gemeinsam (Serverprozess {pid}): Dein Agent und CodeCivitas arbeiten mit demselben AICB.",
  },
  aicbSharedYoursNoPid: {
    en: "AICB runs shared: your agent and CodeCivitas work with the same AICB.",
    de: "AICB läuft gemeinsam: Dein Agent und CodeCivitas arbeiten mit demselben AICB.",
  },
  loading: { en: "loading the model", de: "Modell wird geladen" },
  loadingNew: { en: "loading the new analysis", de: "neue Analyse wird geladen" },
  loadingNewTitle: { en: "The city shows the previous analysis until the new one is laid out.", de: "Die Stadt zeigt die vorige Analyse, bis die neue angelegt ist." },
  relaying: { en: "laying out anew", de: "wird neu angelegt" },
  relayingTitle: { en: "The city is laid out again after a change of its plan.", de: "Die Stadt wird nach einer Änderung ihres Plans neu angelegt." },
  resurveying: { en: "surveying anew", de: "wird neu vermessen" },
  resurveyingTitle: { en: "The city is laid out fresh; the city shown stays until then.", de: "Die Stadt wird frisch angelegt; bis dahin bleibt die gezeigte." },
  undoing: { en: "undoing the survey", de: "Neuvermessung wird zurückgenommen" },
  undoingTitle: { en: "The city is put back as it stood before it was surveyed anew.", de: "Die Stadt wird zurückgesetzt, wie sie vor dem Neuvermessen stand." },
  modelError: { en: "model error", de: "Fehler im Modell" },
  modelErrorTitle: { en: "The model could not be loaded.", de: "Das Modell ließ sich nicht laden." },
  loaded: { en: "loaded {age}", de: "geladen {age}" },
  ready: { en: "ready", de: "bereit" },
  notAnalysed: {
    en: { one: "{count} project not analysed", other: "{count} projects not analysed" },
    de: { one: "{count} Projekt nicht analysiert", other: "{count} Projekte nicht analysiert" },
  },
  model: { en: "Model {revision}", de: "Modell {revision}" },
  justNow: { en: "just now", de: "gerade eben" },
  minutes: { en: "{count} min ago", de: "vor {count} Min." },
  hours: { en: "{count} h ago", de: "vor {count} Std." },
  days: { en: { one: "{count} day ago", other: "{count} days ago" }, de: { one: "vor {count} Tag", other: "vor {count} Tagen" } },
  // The card of the first analysis.
  cardTitle: { en: "Analysing the solution with AICB", de: "AICB analysiert die Solution" },
  cardTitleBuilding: { en: "Building the city", de: "Die Stadt wird gebaut" },
  phaseStarting: { en: "starting AICB", de: "AICB wird gestartet" },
  phaseOpening: { en: "opening the solution (MSBuild)", de: "Solution wird geöffnet (MSBuild)" },
  phaseDocuments: { en: "analysing documents: {done} of {total}", de: "Dokumente werden analysiert: {done} von {total}" },
  phaseFinishing: { en: "relations, metrics and the model file", de: "Beziehungen, Kennzahlen und Modelldatei" },
  phaseAnalysing: { en: "analysing", de: "wird analysiert" },
  phaseReading: { en: "reading the model and laying out the city", de: "Modell wird gelesen und die Stadt angelegt" },
  cardSince: { en: "{span} so far", de: "bisher {span}" },
  // The status line, from the fields.
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  inProjects: { en: { one: "{count} project", other: "{count} projects" }, de: { one: "{count} Projekt", other: "{count} Projekten" } },
  readySentence: { en: "Ready: {types} in {projects}.", de: "Bereit: {types} in {projects}." },
  readyPlain: { en: "Ready.", de: "Bereit." },
  // Freshness: the short form for the location bar …
  reanalysing: { en: "new analysis running · {since}", de: "neue Analyse läuft · {since}" },
  older: {
    en: { one: "{count} file newer than the analysis", other: "{count} files newer than the analysis" },
    de: { one: "{count} Datei neuer als die Analyse", other: "{count} Dateien neuer als die Analyse" },
  },
  failedShort: { en: "last analysis failed", de: "letzte Analyse fehlgeschlagen" },
  // … and the sentences behind it.
  seconds: { en: "{count} s", de: "{count} s" },
  minutesShort: { en: "{count} min", de: "{count} Min." },
  runningSentence: { en: "New analysis running (since {since}); the city shows the analysis of {time}.", de: "Neue Analyse läuft (seit {since}); die Stadt zeigt die Analyse von {time}." },
  staleSentence: {
    en: { one: "Analysis older than the code: {count} file changed since {time}.", other: "Analysis older than the code: {count} files changed since {time}." },
    de: { one: "Analyse älter als der Code: {count} Datei seit {time} geändert.", other: "Analyse älter als der Code: {count} Dateien seit {time} geändert." },
  },
  dueSentence: { en: "Next analysis in {since}.", de: "Nächste Analyse in {since}." },
  dueNow: { en: "Next analysis starts now.", de: "Nächste Analyse beginnt gleich." },
  failedSentence: { en: "The last analysis failed: {message}", de: "Die letzte Analyse ist fehlgeschlagen: {message}" },
  showsSentence: { en: "The city shows the analysis of {time}.", de: "Die Stadt zeigt die Analyse von {time}." },
  agentCan: { en: "{agent} can analyse again.", de: "{agent} kann neu analysieren." },
  agentCanYours: { en: "Your agent can analyse again.", de: "Dein Agent kann neu analysieren." },
  currentAuto: {
    en: "The analysis of {time} has every saved change; the server analyses again by itself when the code changes.",
    de: "Die Analyse von {time} hat jede gespeicherte Änderung; der Server analysiert von selbst neu, wenn sich der Code ändert.",
  },
  current: { en: "The analysis of {time} has every saved change.", de: "Die Analyse von {time} hat jede gespeicherte Änderung." },
  changedFiles: { en: "Changed: {files}", de: "Geändert: {files}" },
  moreFiles: { en: "{files} and {count} more", de: moreTextDe("{files} und {count} {weitere}", NOM_F) },
  warningsTitle: { en: "Notes of the analyser ({count})", de: "Hinweise der Analyse ({count})" },
  details: { en: "Click for details.", de: "Klicke für Einzelheiten." },
  analysis: { en: "Analysis", de: "Analyse" },
  // The button of way 2.
  reanalyze: { en: "Analyse again", de: "Neu analysieren" },
  reanalyzeHint: {
    en: "Analyses the solution again now; the city stays as it is until the new analysis is there.",
    de: "Analysiert die Solution jetzt neu; die Stadt bleibt, wie sie ist, bis die neue Analyse da ist.",
  },
  reanalyzeRunning: { en: "A new analysis is running.", de: "Eine neue Analyse läuft." },
  reanalyzeAsked: { en: "Starting …", de: "Wird gestartet …" },
  // Older servers refuse while one runs; newer ones keep the ask (`reanalyzeQueued…`).
  reanalyzeBusy: {
    en: "An analysis runs already, or the city is still being built; try again in a moment.",
    de: "Es läuft schon eine Analyse, oder die Stadt wird noch gebaut; versuch es gleich noch einmal.",
  },
  reanalyzeQueuedAnalysis: {
    en: "An analysis is running; the solution is analysed again when it ends.",
    de: "Es läuft schon eine Analyse; die Solution wird neu analysiert, sobald sie fertig ist.",
  },
  reanalyzeQueuedCity: {
    en: "The city is still being built; the solution is analysed again once it is shown.",
    de: "Die Stadt wird noch gebaut; die Solution wird neu analysiert, sobald sie steht.",
  },
  reanalyzeNoProvider: {
    en: "Only your agent can analyse this solution again: it calls export_model.",
    de: "Nur dein Agent kann diese Solution neu analysieren: Er ruft export_model auf.",
  },
});

/**
 * The status of way 1 while the agent has not written the model yet (`packages/server`, `open` of a .sln without a
 * provider). A sign only, see the header.
 */
export const WAY1_WAITING_MESSAGE = "waiting for the model file";
/** Way 1: after this long without a model the caption says what to do. */
export const AGENT_HINT_AFTER_MS = 60_000;
/** A relayout shorter than this keeps the data state as it was. */
export const RELAYOUT_QUIET_MS = 400;

/**
 * True while the window waits for the agent to analyse (way 1): nothing on this side would bring a model. A newer
 * server says the way (`ModelStatus.way`); an older one is read from its status text.
 */
export function waitsForAgent(status: ModelStatus): boolean {
  if (status.state !== "waiting") return false;
  const way = wayOf(status);
  if (way !== undefined) return way === "agent";
  return status.progress === undefined && status.message === WAY1_WAITING_MESSAGE;
}

/**
 * What the data state is about now, for `ViewApp.statusSince`: the time a phase began counts the seconds of a
 * relayout and of the wait for the agent. Ready and its freshness are one phase (their times are in the status).
 */
export function statusPhase(status: ModelStatus): string {
  switch (status.state) {
    case "waiting":
      return waitsForAgent(status) ? "waiting-agent" : "waiting";
    case "loading":
      return status.resurvey?.running ? `loading-${status.resurvey.running}` : status.counts ? "loading-relayout" : "loading";
    default:
      return status.state;
  }
}

export interface DataState {
  text: string;
  /** `busy` pulses, `warn` stands out, `ok` is quiet. */
  tone: "ok" | "busy" | "warn";
  /** Longer explanation for the tooltip. */
  title: string;
  /** The text changes with the clock (seconds of a running analysis, the wait for the agent): render it every second. */
  ticking?: boolean;
  /** Render again at this time (ms since 1970): a quiet relayout ends. */
  recheckAt?: number;
}

/** What the data state knows beyond the status. */
export interface AnalysisContext {
  /** When the phase of the status began (`statusPhase`), ms since 1970; null when unknown. */
  since?: number | null;
  /** The connected agent's name, or null. */
  agent?: string | null;
  /**
   * The resurvey or its undo this window asked for and has no answer to yet (`CityActions.waitingFor`). A city laid
   * out meanwhile is that resurvey, also when the status does not say so (`resurvey.running`).
   */
  surveying?: "resurvey" | "undo" | null;
  /** AICB's shared mode as the server says it (`LiveInfo.aicb`, way 2); null or absent when AICB works alone. */
  aicb?: LiveAicbInfo | null;
}

/** "AICB shared · server process 4711": the short line for the tooltip of the data state; null when not shared. */
export function aicbSharedShort(aicb: LiveAicbInfo | null | undefined): string | null {
  if (!aicb?.shared) return null;
  return aicb.pid !== undefined ? m("aicbShort", { pid: String(aicb.pid) }) : m("aicbShortNoPid");
}

/** The sentence of the details: AICB runs shared, and who works with it; null when not shared. */
export function aicbSharedSentence(aicb: LiveAicbInfo | null | undefined, agent: string | null): string | null {
  if (!aicb?.shared) return null;
  const pid = aicb.pid !== undefined ? { pid: String(aicb.pid) } : null;
  if (agent) return pid ? m("aicbShared", { ...pid, agent }) : m("aicbSharedNoPid", { agent });
  return pid ? m("aicbSharedYours", pid) : m("aicbSharedYoursNoPid");
}

/** "just now", "2 min ago", "3 h ago". */
export function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return m("justNow");
  if (min < 60) return m("minutes", { count: min });
  const h = Math.floor(min / 60);
  if (h < 48) return m("hours", { count: h });
  return m("days", { count: Math.floor(h / 24) });
}

/** A span of time as the window says it: "12 s", "3 min". */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 90 ? m("seconds", { count: s }) : m("minutesShort", { count: Math.round(s / 60) });
}

/** The time of an analysis: "14:05" today, "Nov 26, 2026, 9:12 AM" before. */
export function analysisTime(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  return new Date(at).toDateString() === new Date(now).toDateString() ? formatTime(at) : formatDateTime(at);
}

/**
 * What the status says in one sentence, in the language of the window: "Bereit: 24 Typen in 5 Projekten." Built from
 * the fields; the server's English `message` only for an error, where nothing else says why.
 */
export function statusSentence(status: ModelStatus, context: AnalysisContext = {}): string {
  switch (status.state) {
    case "none":
      return m("noSolutionTitle");
    case "waiting":
      if (waitsForAgent(status)) return agentWaitingTitle(status, context.agent ?? null);
      // Way 2 analyses by itself: naming the model file it writes would read as if the user had to provide it.
      if (wayOf(status) === "provider") return m("analysingTitle", { progress: status.progress !== undefined ? ` (${Math.round(status.progress * 100)} %)` : "" });
      return status.expectedModelPath ? m("waitingFile", { path: status.expectedModelPath }) : m("waiting");
    case "loading": {
      const running = status.resurvey?.running ?? context.surveying ?? undefined;
      if (running === "resurvey") return m("resurveyingTitle");
      if (running === "undo") return m("undoingTitle");
      return status.counts ? m("relayingTitle") : m("loadingNewTitle");
    }
    case "error":
      return status.message ?? m("modelErrorTitle");
    case "ready":
      return status.counts ? m("readySentence", { types: m("types", { count: status.counts.types }), projects: m("inProjects", { count: status.counts.projects }) }) : m("readyPlain");
  }
}

function agentWaitingTitle(status: ModelStatus, agent: string | null): string {
  const path = status.expectedModelPath ?? "";
  return agent ? m("agentWaitingTitle", { agent, path }) : m("agentWaitingTitleYours", { path });
}

/**
 * What the data behind the city is, in a few words for the location bar: "loaded 2 min ago", "3 files newer than the
 * analysis", "new analysis running · 12 s", "waiting for your agent". `loadedAt` is when this view received the model.
 */
export function dataState(status: ModelStatus, city: CityPackage | null, loadedAt: number | null, now: number, context: AnalysisContext = {}): DataState {
  const since = context.since ?? null;
  const agent = context.agent ?? null;
  switch (status.state) {
    case "none":
      return { text: m("noSolution"), tone: "ok", title: m("noSolutionTitle") };
    case "waiting": {
      if (waitsForAgent(status)) {
        const long = since !== null && now - since >= AGENT_HINT_AFTER_MS;
        const title = [agentWaitingTitle(status, agent), long ? (agent ? m("agentHint", { agent }) : m("agentHintYours")) : ""].filter(Boolean).join(" ");
        return { text: agent ? m("agentWaiting", { agent }) : m("agentWaitingYours"), tone: long ? "warn" : "busy", title, ...(long ? {} : { ticking: true }) };
      }
      const text = status.progress !== undefined ? m("runningAt", { percent: Math.round(status.progress * 100) }) : m("running");
      return { text, tone: "busy", title: statusSentence(status, context) };
    }
    case "loading": {
      const running = status.resurvey?.running ?? context.surveying ?? undefined;
      if (!running && status.counts && city?.stage === "full") {
        // A relayout of the city shown (build mode, zoning): quiet for a moment, then said.
        if (since === null || now - since < RELAYOUT_QUIET_MS) {
          const shown = readyState(status, city, loadedAt, now, context);
          return { ...shown, recheckAt: (since ?? now) + RELAYOUT_QUIET_MS };
        }
        return { text: m("relaying"), tone: "busy", title: m("relayingTitle") };
      }
      const text =
        running === "resurvey" ? m("resurveying")
        : running === "undo" ? m("undoing")
        : status.progress !== undefined ? m("runningAt", { percent: Math.round(status.progress * 100) })
        : city?.stage === "full" ? m("loadingNew")
        : m("loading");
      return { text, tone: "busy", title: statusSentence(status, context) };
    }
    case "error":
      return { text: m("modelError"), tone: "warn", title: status.message ?? m("modelErrorTitle") };
    case "ready":
      return readyState(status, city, loadedAt, now, context);
  }
}

function readyState(status: ModelStatus, city: CityPackage | null, loadedAt: number | null, now: number, context: AnalysisContext): DataState {
  let missing = 0;
  if (city) for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && city.flags[i]! & Flag.NotAnalyzed) missing++;
  const f = status.freshness;
  const parts: string[] = [];
  let tone: DataState["tone"] = missing > 0 ? "warn" : "ok";
  let ticking = false;
  if (f?.running) {
    parts.push(m("reanalysing", { since: span(now - (f.runningSince ?? now)) }));
    tone = "busy";
    ticking = f.runningSince !== undefined;
  } else if (f?.failed) {
    parts.push(m("failedShort"));
    tone = "warn";
  } else if (f && f.changedFiles > 0) {
    parts.push(m("older", { count: f.changedFiles }));
    tone = "warn";
    ticking = f.dueAt !== undefined;
  } else {
    const age = loadedAt === null ? "" : ago(now - loadedAt);
    parts.push(age ? m("loaded", { age }) : m("ready"));
  }
  if (missing > 0) parts.push(m("notAnalysed", { count: missing }));
  const sentences = [status.revision ? `${m("model", { revision: status.revision })} ·` : "", statusSentence(status, context), ...freshnessSentences(status, now, context.agent ?? null)];
  const title = `${sentences.filter(Boolean).join(" ")} ${m("details")}`;
  return { text: parts.join(" · "), tone, title, ...(ticking ? { ticking: true } : {}) };
}

/**
 * The sentences about the freshness of the analysis (`ModelStatus.freshness`), most important first: running, failed,
 * older than the code with when the next one comes (way 2) or that the agent can analyse again (way 1), or current.
 */
export function freshnessSentences(status: ModelStatus, now: number, agent: string | null = null): string[] {
  const f = status.freshness;
  if (!f || status.state !== "ready") return [];
  const time = analysisTime(f.analyzedAt, now);
  const out: string[] = [];
  if (f.running) out.push(m("runningSentence", { since: span(now - (f.runningSince ?? now)), time }));
  if (f.failed) out.push(m("failedSentence", { message: f.failed }), ...(f.running ? [] : [m("showsSentence", { time })]));
  if (f.changedFiles > 0 && !f.running) {
    out.push(m("staleSentence", { count: f.changedFiles, time }));
    if (f.auto && f.dueAt !== undefined) out.push(f.dueAt - now > 500 ? m("dueSentence", { since: span(f.dueAt - now) }) : m("dueNow"));
    if (!f.auto) out.push(agent ? m("agentCan", { agent }) : m("agentCanYours"));
  }
  if (out.length === 0) out.push(f.auto ? m("currentAuto", { time }) : m("current", { time }));
  return out;
}

/** The button "Analyse again" of way 2: shown only when the server analyses by itself (`freshness.auto`). */
export interface ReanalyzeButton {
  label: string;
  title: string;
  disabled: boolean;
}

/** Everything the details of the analysis show: in the popup of the data state and in the panel Settings. */
export interface AnalysisDetails {
  /** The status sentence ("Ready: 24 types in 5 projects."). */
  head: string;
  /** The freshness, one sentence each. */
  lines: string[];
  /** "Changed: src/A.cs, src/B.cs and 4 more"; null when no file is named. */
  files: string | null;
  reanalyze: ReanalyzeButton | null;
  /** The notes of the analyser, as the server gives them (English, from the model). */
  warnings: readonly string[];
  /** "Notes of the analyser (2)"; null without notes. */
  warningsTitle: string | null;
  /** AICB runs shared with the agent; null when it works alone or the server does not say. */
  shared: string | null;
}

/**
 * The details of the analysis. `asked`: the window asked for a new analysis and the server did not answer yet (the
 * button waits). Way 1 has no button: only the agent can analyse (`freshness.auto` false).
 */
export function analysisDetails(status: ModelStatus, now: number, context: AnalysisContext & { asked?: boolean } = {}): AnalysisDetails {
  const f = status.state === "ready" ? status.freshness : undefined;
  const lines = freshnessSentences(status, now, context.agent ?? null);
  if (status.state === "waiting" && waitsForAgent(status) && context.since != null && now - context.since >= AGENT_HINT_AFTER_MS) {
    lines.push(context.agent ? m("agentHint", { agent: context.agent }) : m("agentHintYours"));
  }
  let files: string | null = null;
  if (f && f.changedFiles > 0 && f.examples.length > 0 && !f.running) {
    const list = f.examples.join(", ");
    const more = f.changedFiles - f.examples.length;
    files = m("changedFiles", { files: more > 0 ? m("moreFiles", { files: list, count: more }) : list });
  }
  let reanalyze: ReanalyzeButton | null = null;
  if (f?.auto) {
    const asked = context.asked === true && !f.running;
    reanalyze = {
      label: asked ? m("reanalyzeAsked") : m("reanalyze"),
      title: f.running ? m("reanalyzeRunning") : m("reanalyzeHint"),
      disabled: f.running === true || asked,
    };
  }
  const warnings = status.warnings ?? [];
  return {
    head: statusSentence(status, context),
    lines,
    files,
    reanalyze,
    warnings,
    warningsTitle: warnings.length > 0 ? m("warningsTitle", { count: warnings.length }) : null,
    shared: aicbSharedSentence(context.aicb, context.agent ?? null),
  };
}

/** The name of the details, for the popup and its button. */
export function analysisLabel(): string {
  return m("analysis");
}

/**
 * Way 1, after `AGENT_HINT_AFTER_MS` without a model: the caption says what the user can do.
 * Null before, and on way 2.
 */
export function agentWaitCaption(status: ModelStatus, since: number | null, now: number, agent: string | null): { text: string; hint: string } | null {
  if (!waitsForAgent(status) || since === null || now - since < AGENT_HINT_AFTER_MS) return null;
  return {
    text: agent ? m("agentWaitingLong", { agent }) : m("agentWaitingLongYours"),
    hint: agent ? m("agentHint", { agent }) : m("agentHintYours"),
  };
}

/** The card of the first analysis: what runs, in which phase, how far where known (0 to 1), and the seconds. */
export interface AnalysisCard {
  title: string;
  phase: string;
  progress: number | null;
}

const count = (text: string) => formatNumber(Number(text.replace(/[^0-9]/g, "")));

/** The phase of a status message of way 2: the server's own texts and AICB's progress texts. */
export function analysisPhaseText(message: string): string {
  const docs = /^Analyzing documents:\s*(\d+)\s*\/\s*(\d+)/.exec(message);
  if (docs) return m("phaseDocuments", { done: count(docs[1]!), total: count(docs[2]!) });
  if (message === "starting the analysis") return m("phaseStarting");
  if (message.startsWith("Opening solution")) return m("phaseOpening");
  if (message.startsWith("finishing the analysis")) return m("phaseFinishing");
  if (message === "analysing the solution" || message === "") return m("phaseAnalysing");
  return message.length > 120 ? `${message.slice(0, 117)}…` : message;
}

/**
 * The card while no city is there yet (way 2): the analysis runs, or its file is read and laid out. Null with a city on
 * screen, without a solution, or where only the agent analyses (way 1 has its own caption).
 */
export function analysisCard(status: ModelStatus, city: CityPackage | null, since: number | null, now: number): AnalysisCard | null {
  if (city?.stage === "full" || (status.state !== "waiting" && status.state !== "loading")) return null;
  if (status.state === "waiting" && (waitsForAgent(status) || wayOf(status) === "agent")) return null;
  if (status.state === "loading" && status.counts) return null;
  const phase = status.state === "loading" ? m("phaseReading") : analysisPhaseText(status.message ?? "");
  const known = status.state === "waiting" && typeof status.progress === "number" && status.progress >= 0 && status.progress <= 1;
  const progress = known ? status.progress! : null;
  const parts = [phase, progress !== null ? `${Math.round(progress * 100)} %` : "", since !== null && now - since >= 2000 ? m("cardSince", { span: span(now - since) }) : ""];
  return { title: m(status.state === "loading" ? "cardTitleBuilding" : "cardTitle"), phase: parts.filter(Boolean).join(" · "), progress };
}

/** What the window says when the server refuses `reanalyze`: its own reason in English, the code's in German. */
export function reanalyzeRefusedText(code: string, message: string): string {
  if (locale() === "en" && message) return message;
  return code === "no-provider" ? m("reanalyzeNoProvider") : code === "busy" ? m("reanalyzeBusy") : message;
}

/**
 * What the window says when the server keeps `reanalyze` (`reanalyze.queued`): the new analysis follows when the
 * running one ends, or once the city being built is shown. A reason this window does not know: the server's sentence.
 */
export function reanalyzeQueuedText(after: string, message: string): string {
  return after === "analysis" ? m("reanalyzeQueuedAnalysis") : after === "city" ? m("reanalyzeQueuedCity") : message;
}
