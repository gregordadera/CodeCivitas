/**
 * The provider's runtime calls in the window: what the server says they gave (`live`,
 * `live.answer`), the requests behind the buttons, the diagnostics after a save laid over the analysis for the lens
 * Health, and the words of the card, the proposals and the review. Pure logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Only what can be asked is offered**: the buttons follow `calls` of the server (way 2 and the provider's tools).
 * - **Never "clean" of an incomplete answer.** Where the live answer is incomplete, a building it lists nothing on keeps
 *   its state of the analysis (and the legend says so); nothing says "0 errors".
 * - **A failed design-time build is said**: in those projects and the ones that depend on them the
 *   answer is unconfirmed, so nothing there is called clean and the totals are not offered as checked.
 * - **An answer of an older state says so** (`outdated`): "the code changed since".
 * - Every text of the provider is foreign: one line, cut, set as text by the window.
 */

import {
  LIVE_CALL_KINDS,
  liveDiagnosticsComplete,
  plainLine,
  type CodeFacts,
  type DiagnosticCounts,
  type DiagnosticsLens,
  type LiveAicbInfo,
  type LiveAnswerInfo,
  type LiveBuilding,
  type LiveCallKind,
  type LiveDiagnosticsInfo,
  type LiveEvaluation,
  type LiveInfo,
  type LiveReviewInfo,
  type ReviewRow,
  type ServerMessage,
  type ViewMessage,
} from "@codecivitas/core";
import { formatTime, locale, messages } from "../i18n/i18n.js";
import { sentenceDe } from "../i18n/core/acceptance.js";

const m = messages("live", {
  errors: { en: { one: "{count} error", other: "{count} errors" }, de: { one: "{count} Fehler", other: "{count} Fehler" } },
  warnings: { en: { one: "{count} warning", other: "{count} warnings" }, de: { one: "{count} Warnung", other: "{count} Warnungen" } },
  // The diagnostics after a save, on the card and in the lens Health.
  sinceSave: { en: "Since you saved (live, {time}): {list}.", de: "Seit dem Speichern (live, {time}): {list}." },
  asked: { en: "Compiled just now (live, {time}): {list}.", de: "Gerade kompiliert (live, {time}): {list}." },
  atLeast: { en: "at least {list}", de: "mindestens {list}" },
  nothingHere: { en: "no error and no warning here", de: "hier kein Fehler und keine Warnung" },
  nothingListed: {
    en: "Compiled live ({time}): nothing listed here, but the answer is incomplete, so this is not known to be clean.",
    de: "Live kompiliert ({time}): hier nichts aufgeführt, aber die Antwort ist unvollständig, also ist nicht bekannt, ob es sauber ist.",
  },
  changedSince: { en: "The code changed since.", de: "Der Code wurde seither geändert." },
  changedSinceOff: {
    en: "The code changed since: these are not the current diagnostics. Compile now to see those.",
    de: "Der Code wurde seither geändert: Das sind nicht die aktuellen Diagnosen. „Jetzt kompilieren“ holt sie.",
  },
  afterSaveOff: { en: "Saving does not compile: switched off.", de: "Speichern kompiliert nicht: ausgeschaltet." },
  olderState: { en: "Earlier state (live, {time}): {list}.", de: "Früherer Stand (live, {time}): {list}." },
  chipOutdated: { en: "outdated", de: "veraltet" },
  compilingAgain: { en: "The code changed since: compiling again.", de: "Der Code wurde seither geändert: Es wird neu kompiliert." },
  item: { en: "{code} line {line}: {message}", de: "{code} Zeile {line}: {message}" },
  itemNoLine: { en: "{code}: {message}", de: "{code}: {message}" },
  legendLive: { en: "Compiled live after saving, {time}.", de: "Nach dem Speichern live kompiliert, {time}." },
  legendAsked: { en: "Compiled live, {time}.", de: "Live kompiliert, {time}." },
  legendIncomplete: {
    en: "Not complete: the numbers are at least this, and a building without a mark is not known to be clean.",
    de: "Nicht vollständig: Die Zahlen sind mindestens so hoch, und bei einem Gebäude ohne Markierung ist nicht bekannt, ob es sauber ist.",
  },
  legendFromAnalysis: {
    en: { one: "{count} building shows its state of the analysis: the live answer lists nothing there.", other: "{count} buildings show their state of the analysis: the live answer lists nothing there." },
    de: { one: "{count} Gebäude zeigt den Stand der Analyse: Die Live-Antwort führt dort nichts auf.", other: "{count} Gebäude zeigen den Stand der Analyse: Die Live-Antwort führt dort nichts auf." },
  },
  legendStale: { en: "The provider says its answer is of an older state (stale).", de: "Das Analysewerkzeug meldet, dass seine Antwort von einem älteren Stand ist (stale)." },
  legendInconclusive: { en: "The provider calls the answer inconclusive.", de: "Das Analysewerkzeug nennt die Antwort nicht aussagekräftig." },
  legendUnplaced: { en: { one: "{count} listed diagnostic is on no building.", other: "{count} listed diagnostics are on no building." }, de: { one: "{count} aufgeführte Diagnose liegt auf keinem Gebäude.", other: "{count} aufgeführte Diagnosen liegen auf keinem Gebäude." } },
  buildFailed: {
    en: "The design-time build of {projects} reported a failure: the diagnostics there are unconfirmed (too many or too few) until a real build agrees.",
    de: "Der Design-Time-Build von {projects} meldete einen Fehler: Die Diagnosen dort sind unbestätigt (zu viele oder zu wenige), bis ein echter Build sie bestätigt.",
  },
  buildDependents: { en: "The same holds for what depends on it: {projects}.", de: "Dasselbe gilt für alles, was davon abhängt: {projects}." },
  buildMessage: { en: "First message of the build: {message}", de: "Erste Meldung des Builds: {message}" },
  cardBuild: {
    en: "Unconfirmed: the design-time build of its project (or one it depends on) reported a failure.",
    de: "Unbestätigt: Der Design-Time-Build seines Projekts (oder eines, von dem es abhängt) meldete einen Fehler.",
  },
  cardBuildNothing: {
    en: "Compiled live ({time}): nothing listed here, but not known to be clean: the design-time build of its project (or one it depends on) reported a failure.",
    de: "Live kompiliert ({time}): hier nichts aufgeführt, aber nicht bekannt, ob sauber: Der Design-Time-Build seines Projekts (oder eines, von dem es abhängt) meldete einen Fehler.",
  },
  chipBuild: { en: "build unconfirmed", de: "Build unbestätigt" },
  restore: { en: "Restore output out of date in {projects}: run dotnet restore. Errors there may go away.", de: "Restore-Ausgabe in {projects} veraltet: dotnet restore ausführen. Fehler dort verschwinden möglicherweise." },
  cardRestore: { en: "The restore output of its project is out of date: run dotnet restore; this may go away.", de: "Die Restore-Ausgabe seines Projekts ist veraltet: dotnet restore ausführen; das verschwindet möglicherweise." },
  chipRestore: { en: "restore out of date", de: "Restore veraltet" },
  liveFailed: { en: "Compiling live failed: {message}", de: "Live-Kompilieren fehlgeschlagen: {message}" },
  liveRunning: { en: "Compiling live …", de: "Kompiliert live …" },
  // Running calls.
  runningDiagnostics: { en: "AICB compiles the solution", de: "AICB kompiliert die Solution" },
  runningExplain: { en: "AICB explains {label}", de: "AICB erklärt {label}" },
  runningUsages: { en: "AICB looks for the callers of {label}", de: "AICB sucht die Aufrufer von {label}" },
  runningReview: { en: "AICB rates the changed places", de: "AICB bewertet die geänderten Stellen" },
  runningEvaluate: { en: "AICB checks {label}", de: "AICB prüft {label}" },
  progress: { en: "{done} of {total}", de: "{done} von {total}" },
  waiting: { en: "waiting for the analysis", de: "wartet auf die Analyse" },
  loadsFirst: { en: "AICB loads the solution first", de: "AICB lädt zuerst die Solution" },
  warming: { en: "AICB loads the solution in the background, so questions answer quickly", de: "AICB lädt die Solution im Hintergrund, damit Fragen schnell beantwortet werden" },
  cancelled: { en: "Cancelled.", de: "Abgebrochen." },
  seconds: { en: "{s} s", de: "{s} s" },
  // Callers.
  noCallers: { en: "AICB finds nobody that uses {name}.", de: "AICB findet niemanden, der {name} benutzt." },
  // AICB does not know the name: no count of users, never "nobody uses it".
  callersUnknown: { en: "AICB does not know {name}, so it cannot say who uses it. A new analysis may help.", de: "AICB kennt {name} nicht und kann daher nicht sagen, wer es benutzt. Eine neue Analyse kann helfen." },
  callersUnknownNearest: { en: "AICB does not know {name} (the nearest it knows: {nearest}), so it cannot say who uses it. A new analysis may help.", de: "AICB kennt {name} nicht (am nächsten kommt {nearest}) und kann daher nicht sagen, wer es benutzt. Eine neue Analyse kann helfen." },
  answerOutdated: { en: "A new analysis was shown while AICB answered: ask again.", de: "Während AICB antwortete, kam eine neue Analyse: Bitte noch einmal fragen." },
  // AICB counts the members and types that use a symbol, not only types: the number is larger than the card's.
  callersTour: { en: { one: "{name}: used by {count} member or type (AICB's count). The tour shows it.", other: "{name}: used by {count} members and types (AICB's count). The tour shows them." }, de: { one: "{name}: von {count} Member oder Typ benutzt (Zählung von AICB). Die Tour zeigt ihn.", other: "{name}: von {count} Membern und Typen benutzt (Zählung von AICB). Die Tour zeigt sie." } },
  callersOutside: { en: { one: "{name} is used by {count} member or type, not on a building shown.", other: "{name} is used by {count} members and types, none of them on a building shown." }, de: { one: "{name} wird von {count} Member oder Typ benutzt, nicht auf einem gezeigten Gebäude.", other: "{name} wird von {count} Membern und Typen benutzt, keiner davon auf einem gezeigten Gebäude." } },
  ambiguousName: { en: "The name stands for several symbols: the answer may mix them.", de: "Der Name steht für mehrere Symbole: Die Antwort kann sie vermischen." },
  usagesCard: { en: { one: "Asked AICB ({time}): used by {count} member or type.", other: "Asked AICB ({time}): used by {count} members and types." }, de: { one: "Bei AICB erfragt ({time}): von {count} Member oder Typ benutzt.", other: "Bei AICB erfragt ({time}): von {count} Membern und Typen benutzt." } },
  // Review of the changed places.
  reviewNothing: { en: "No changed member of the code outside tests.", de: "Kein geänderter Member außerhalb der Tests." },
  reviewBaseBranch: { en: "Compared with where the branch left {ref} ({commit}), with what is not committed.", de: "Verglichen mit dem Abzweig von {ref} ({commit}), samt nicht Committetem." },
  reviewBaseUncommitted: { en: "Compared with the last commit ({commit}): what is not committed.", de: "Verglichen mit dem letzten Commit ({commit}): was nicht committet ist." },
  reviewCounts: { en: { one: "{count} changed place asked about.", other: "{count} changed places asked about, riskiest first." }, de: { one: "{count} geänderte Stelle erfragt.", other: "{count} geänderte Stellen erfragt, die riskanteste zuerst." } },
  reviewTests: { en: { one: "{count} changed test member is not listed.", other: "{count} changed test members are not listed." }, de: { one: "{count} geänderter Test-Member ist nicht aufgeführt.", other: "{count} geänderte Test-Member sind nicht aufgeführt." } },
  reviewCut: { en: { one: "{count} more place was not asked about (limit).", other: "{count} more places were not asked about (limit)." }, de: { one: "{count} weitere Stelle wurde nicht erfragt (Grenze).", other: "{count} weitere Stellen wurden nicht erfragt (Grenze)." } },
  reviewOutside: { en: { one: "{count} changed line lies outside any type.", other: "{count} changed lines lie outside any type." }, de: { one: "{count} geänderte Zeile liegt außerhalb jedes Typs.", other: "{count} geänderte Zeilen liegen außerhalb jedes Typs." } },
  reviewUnplaced: { en: { one: "{count} changed file is not in the analysis.", other: "{count} changed files are not in the analysis." }, de: { one: "{count} geänderte Datei ist nicht in der Analyse.", other: "{count} geänderte Dateien sind nicht in der Analyse." } },
  reviewStale: { en: { one: "{count} file was saved after the analysis: its places may be off. Analyse anew for exact ones.", other: "{count} files were saved after the analysis: their places may be off. Analyse anew for exact ones." }, de: { one: "{count} Datei wurde nach der Analyse gespeichert: Die Stellen können verschoben sein. Für genaue Angaben neu analysieren.", other: "{count} Dateien wurden nach der Analyse gespeichert: Die Stellen können verschoben sein. Für genaue Angaben neu analysieren." } },
  reviewPartial: { en: "Cancelled part way: only what was answered is rated.", de: "Mittendrin abgebrochen: Bewertet ist nur, was beantwortet war." },
  reviewOutdated: { en: "The code or the analysis changed since: check again.", de: "Code oder Analyse wurden seither geändert: erneut prüfen." },
  reviewFailed: { en: "The check failed: {message}", de: "Die Prüfung ist fehlgeschlagen: {message}" },
  riskCritical: { en: "risk critical", de: "Risiko kritisch" },
  riskHigh: { en: "risk high", de: "Risiko hoch" },
  riskMedium: { en: "risk medium", de: "Risiko mittel" },
  riskLow: { en: "risk low", de: "Risiko niedrig" },
  riskWord: { en: "risk {word}", de: "Risiko {word}" },
  riskNone: { en: "no risk", de: "kein Risiko" },
  severityError: { en: "error", de: "Fehler" },
  severityWarning: { en: "warning", de: "Warnung" },
  severityInfo: { en: "info", de: "Hinweis" },
  notAnswered: { en: "not rated", de: "nicht bewertet" },
  users: { en: { one: "{count} direct user (AICB)", other: "{count} direct users (AICB)" }, de: { one: "{count} direkter Nutzer (AICB)", other: "{count} direkte Nutzer (AICB)" } },
  upTo: { en: "up to {list}", de: "bis zu {list}" },
  dependents: { en: { one: "{count} depends on it through others", other: "{count} depend on it through others" }, de: { one: "{count} hängt mittelbar daran", other: "{count} hängen mittelbar daran" } },
  tests: { en: { one: "{count} test", other: "{count} tests" }, de: { one: "{count} Test", other: "{count} Tests" } },
  noTests: { en: "no test", de: "kein Test" },
  testsDeclaration: { en: "{list} referring to this declaration", de: "{list} mit Bezug auf diese Deklaration" },
  testsAtLeast: { en: "at least {list}", de: "mindestens {list}" },
  lines: { en: { one: "{count} line changed", other: "{count} lines changed" }, de: { one: "{count} Zeile geändert", other: "{count} Zeilen geändert" } },
  removedInside: { en: "lines removed", de: "Zeilen entfernt" },
  ambiguousRow: { en: "several symbols of this name", de: "mehrere Symbole dieses Namens" },
  candidates: { en: "candidates: {list}", de: "Kandidaten: {list}" },
  changedCard: { en: "Changed: {label}, {facts}.", de: "Geändert: {label}, {facts}." },
  diagnosticsMore: { en: { one: "And {count} more (lens Health, sight Compiler).", other: "And {count} more (lens Health, sight Compiler)." }, de: { one: "Und {count} weitere Meldung (Linse Zustand, Sicht Compiler).", other: "Und {count} weitere Meldungen (Linse Zustand, Sicht Compiler)." } },
  changedMore: { en: { one: "And {count} more changed place here.", other: "And {count} more changed places here." }, de: { one: "Und {count} weitere geänderte Stelle hier.", other: "Und {count} weitere geänderte Stellen hier." } },
  // The check of a proposal.
  verdictPass: { en: "AICB: pass. No new finding.", de: "AICB: bestanden. Kein neuer Befund." },
  verdictWarn: { en: "AICB: warn.", de: "AICB: Warnung." },
  verdictBlock: { en: "AICB: block.", de: "AICB: blockiert." },
  verdictOther: { en: "AICB: {word}.", de: "AICB: {word}." },
  verdictFailed: { en: "AICB could not check it: {message}", de: "AICB konnte es nicht prüfen: {message}" },
  setFailed: { en: "Not checked: {message}", de: "Nicht geprüft: {message}" },
  declaredOnly: { en: "Only the declaration was changed for the check: its uses follow with the work.", de: "Für die Prüfung wurde nur die Deklaration geändert: Die Benutzungen folgen mit der Arbeit." },
  declaredOnlyNotCompiled: { en: "Only the declaration was checked, nothing was compiled (AICB 0.5.530.225 or later compiles).", de: "Nur die Deklaration geprüft, nichts kompiliert (ab AICB 0.5.530.225 wird kompiliert)." },
  notCompiled: { en: "Nothing was compiled: only the findings were judged.", de: "Nichts kompiliert: nur die Befunde bewertet." },
  compiledNothing: { en: "No project was compiled: the check says nothing about compile errors.", de: "Kein Projekt wurde kompiliert: Die Prüfung sagt nichts über Kompilierfehler." },
  compiledClean: { en: { one: "Compiled {count} project: no new compile error.", other: "Compiled {count} projects: no new compile error." }, de: { one: "{count} Projekt kompiliert: kein neuer Kompilierfehler.", other: "{count} Projekte kompiliert: kein neuer Kompilierfehler." } },
  compiledErrors: { en: { one: "Compiling gives {count} new error.", other: "Compiling gives {count} new errors." }, de: { one: "Beim Kompilieren entsteht {count} neuer Fehler.", other: "Beim Kompilieren entstehen {count} neue Fehler." } },
  errorsAtUses: { en: "Errors at uses show what must change along, not a flaw of the plan.", de: "Fehler an Benutzungen zeigen, was mitgeändert werden muss, keinen Fehler im Plan." },
  errorsBefore: { en: { one: "{count} error was there before and is not counted.", other: "{count} errors were there before and are not counted." }, de: { one: "{count} Fehler bestand schon vorher und zählt nicht.", other: "{count} Fehler bestanden schon vorher und zählen nicht." } },
  compileError: { en: "{code} {where}: {message}", de: "{code} {where}: {message}" },
  atLine: { en: "{file} line {line}", de: "{file} Zeile {line}" },
  aboutLine: { en: "{file} about line {line}", de: "{file} etwa Zeile {line}" },
  finding: { en: "{severity}: {detail}", de: "{severity}: {detail}" },
  followsDeclaration: { en: "(follows from changing only the declaration)", de: "(folgt daraus, dass nur die Deklaration geändert wurde)" },
  checkOutdated: { en: "The code, the analysis or the proposal changed since this check.", de: "Code, Analyse oder Vorhaben wurden seit dieser Prüfung geändert." },
  checkCard: { en: "Check of “{title}”: {code} line {line}: {message}", de: "Prüfung von „{title}“: {code} Zeile {line}: {message}" },
  failed: { en: "AICB did not answer: {message}", de: "AICB hat nicht geantwortet: {message}" },
  noWay: { en: "Only the CodeCivitas that analyses the solution itself can ask AICB this.", de: "Das kann nur das CodeCivitas fragen, das die Solution selbst analysiert." },
});

const counts = (c: DiagnosticCounts, atLeast = false): string => {
  const list = [c.errors > 0 ? m("errors", { count: c.errors }) : "", c.warnings > 0 ? m("warnings", { count: c.warnings }) : ""].filter((x) => x).join(", ");
  if (list === "") return "";
  return atLeast ? m("atLeast", { list }) : list;
};
const cut = (s: string, n = 200) => plainLine(s, n);
const time = (at: number) => formatTime(at);
const baseName = (path: string) => path.split("/").pop() ?? path;

// --- the requests ------------------------------------------------------------------------------------------------

export interface Explanation {
  requestId: string;
  id: string;
  label: string;
  state: "waiting" | "ready" | "failed";
  answer?: Extract<LiveAnswerInfo, { kind: "explain" }>;
  message?: string;
}

export interface LiveNote {
  kind: "info" | "error";
  text: string;
}

export class LiveRequests {
  info: LiveInfo | null = null;
  /** Counts every change, for the keys of the window. */
  version = 0;
  explanation: Explanation | null = null;
  private readonly pending = new Map<string, LiveCallKind>();

  constructor(
    private readonly send: (m: ViewMessage) => void,
    private readonly nextId: () => string,
    private readonly changed: (note?: LiveNote) => void,
  ) {}

  can(kind: LiveCallKind): boolean {
    return this.info?.calls.includes(kind) ?? false;
  }

  /** A call of the kind runs, or an own request of it waits for its answer. */
  busy(kind: LiveCallKind): boolean {
    return (this.info?.running.some((r) => r.kind === kind) ?? false) || [...this.pending.values()].includes(kind);
  }

  private ask(kind: LiveCallKind, message: (requestId: string) => ViewMessage): string {
    const requestId = this.nextId();
    this.pending.set(requestId, kind);
    this.send(message(requestId));
    this.bump();
    return requestId;
  }

  private bump(note?: LiveNote): void {
    this.version++;
    this.changed(note);
  }

  explain(id: string, label: string): void {
    const requestId = this.ask("explain", (requestId) => ({ type: "live.explain", requestId, id }));
    this.explanation = { requestId, id, label, state: "waiting" };
    this.bump();
  }

  closeExplanation(): void {
    if (!this.explanation) return;
    if (this.explanation.state === "waiting") this.cancel("explain", true);
    this.explanation = null;
    this.bump();
  }

  usages(id: string): void {
    // The callers become a tour: an explanation already read would lie over it, and Escape ends the tour first.
    if (this.explanation && this.explanation.state !== "waiting") this.closeExplanation();
    this.ask("usages", (requestId) => ({ type: "live.usages", requestId, id }));
  }

  review(scope: "branch" | "uncommitted"): void {
    this.ask("review", (requestId) => ({ type: "live.review", requestId, scope }));
  }

  evaluate(proposal: number): void {
    this.ask("evaluate", (requestId) => ({ type: "live.evaluate", requestId, proposal }));
  }

  diagnostics(): void {
    this.ask("diagnostics", (requestId) => ({ type: "live.diagnostics", requestId }));
  }

  /** Whether a save compiles; null when this server has no such switch (or nothing to compile with). */
  get afterSave(): boolean | null {
    return this.can("diagnostics") ? (this.info?.afterSave ?? null) : null;
  }

  /** The switch; the server answers with the state, which is what the window then shows. */
  setAfterSave(on: boolean): void {
    this.send({ type: "live.afterSave", requestId: this.nextId(), on });
  }

  /** Cancels the call of a kind, and says so: the strip goes at once, which alone looks like an answer. */
  cancel(kind: LiveCallKind, quiet = false): void {
    this.send({ type: "live.cancel", requestId: this.nextId(), kind });
    if (!quiet) this.bump({ kind: "info", text: m("cancelled") });
  }

  /** The server's messages about the runtime calls; true when it was one (or the refusal of one of these requests). */
  receive(message: ServerMessage): boolean {
    if (message.type === "live") {
      this.info = message.live && readLiveInfo(message.live);
      this.bump();
      return true;
    }
    if (message.type === "error") {
      const kind = message.requestId === undefined ? undefined : this.pending.get(message.requestId);
      if (kind === undefined) return false;
      this.pending.delete(message.requestId!);
      this.answered(message.requestId!, { kind: "failed", what: kind, code: message.code, message: message.message });
      return true;
    }
    if (message.type !== "live.answer") return false;
    if (!this.pending.has(message.requestId)) return true;
    this.pending.delete(message.requestId);
    this.answered(message.requestId, message.answer);
    return true;
  }

  private answered(requestId: string, a: LiveAnswerInfo): void {
    const mine = this.explanation?.requestId === requestId;
    if (a.kind === "explain") {
      if (mine) this.explanation = { ...this.explanation!, state: "ready", answer: a };
      return this.bump();
    }
    if (a.kind === "failed") {
      if (a.code === "cancelled") {
        if (mine) this.explanation = null;
        return this.bump();
      }
      if (mine) {
        this.explanation = { ...this.explanation!, state: "failed", message: a.message };
        return this.bump();
      }
      if (a.code === "not-found" && a.name) {
        const name = cut(a.name);
        return this.bump({ kind: "info", text: a.nearest ? m("callersUnknownNearest", { name, nearest: cut(a.nearest) }) : m("callersUnknown", { name }) });
      }
      if (a.code === "outdated") return this.bump({ kind: "info", text: m("answerOutdated") });
      // The check of a proposal and the review keep their failure in the state; a toast says it too.
      return this.bump({ kind: "error", text: m("failed", { message: cut(a.message, 300) }) });
    }
    if (a.kind === "usages") {
      const name = cut(a.name);
      const ambiguous = a.ambiguous ? ` ${m("ambiguousName")}` : "";
      const text = a.total === 0 ? m("noCallers", { name }) : a.tour ? m("callersTour", { name, count: a.total }) : m("callersOutside", { name, count: a.total });
      return this.bump({ kind: "info", text: `${text}${ambiguous}` });
    }
    if (a.what === "review" && a.message === "nothing") return this.bump({ kind: "info", text: m("reviewNothing") });
    this.bump();
  }
}

/** The state as sent, with the lists this window reads; a server of another version may leave fields out. */
export function readLiveInfo(info: LiveInfo): LiveInfo {
  const { aicb: _aicb, ...rest } = info;
  const aicb = readAicb(info.aicb);
  return {
    ...rest,
    calls: Array.isArray(info.calls) ? info.calls.filter((c) => (LIVE_CALL_KINDS as readonly string[]).includes(c)) : [],
    running: Array.isArray(info.running) ? info.running : [],
    evaluations: Array.isArray(info.evaluations) ? info.evaluations : [],
    usages: Array.isArray(info.usages) ? info.usages : [],
    ...(aicb ? { aicb } : {}),
  };
}

/** `LiveInfo.aicb` as sent: kept only when it says shared; a process ID only as a whole number. */
function readAicb(value: unknown): LiveAicbInfo | null {
  if (typeof value !== "object" || value === null || (value as { shared?: unknown }).shared !== true) return null;
  const pid = (value as { pid?: unknown }).pid;
  return { shared: true, ...(typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? { pid } : {}) };
}

/** AICB's shared mode, when the server says the provider runs in it; null otherwise (alone, way 1, older server). */
export const aicbSharedOf = (info: LiveInfo | null): LiveAicbInfo | null => (info?.way === "provider" ? (info.aicb ?? null) : null);

// --- the diagnostics over the analysis -----------------------------------------------------------------------------

/** Complete: every diagnostic counted is listed, and the provider calls the answer reliable (core, as `look` says it). */
export const liveComplete = liveDiagnosticsComplete;

const overlays = new WeakMap<CodeFacts, { key: string; facts: CodeFacts }>();

/**
 * The lens data with the diagnostics after a save laid over the analysis: complete answers replace them; an incomplete
 * one keeps the analysis' buildings it lists nothing on. A failed call keeps the analysis and says so. The same object
 * for the same state, so the paints are kept.
 */
export function liveFacts(facts: CodeFacts | null, info: LiveInfo | null): CodeFacts | null {
  const d = info?.diagnostics;
  if (!facts || !d) return facts;
  const running = info!.running.some((r) => r.kind === "diagnostics");
  const key = `${d.at}|${d.state}|${d.outdated ?? ""}|${running}|${d.unplaced}|${Object.keys(d.byBuilding ?? {}).length}|${d.counts?.errors}/${d.counts?.warnings}`;
  const known = overlays.get(facts);
  if (known && known.key === key) return known.facts;
  const out = overlay(facts, d, running);
  overlays.set(facts, { key, facts: out });
  return out;
}

function overlay(facts: CodeFacts, d: LiveDiagnosticsInfo, running: boolean): CodeFacts {
  if (d.state !== "ready" || !d.counts) return facts;
  const complete = liveComplete(d);
  const base = facts.diagnostics;
  const byType: DiagnosticsLens["byType"] = {};
  const itemsByType: DiagnosticsLens["itemsByType"] = {};
  const staleByType: DiagnosticsLens["staleByType"] = {};
  let fromAnalysis = 0;
  if (!complete && base && base.verdict !== "notRun") {
    for (const [id, c] of Object.entries(base.byType)) {
      if (d.byBuilding[id]) continue;
      byType[id] = c;
      itemsByType[id] = base.itemsByType[id] ?? [];
      if (base.staleByType?.[id]) staleByType[id] = base.staleByType[id]!;
      if (c.errors + c.warnings > 0) fromAnalysis++;
    }
  }
  for (const [id, b] of Object.entries(d.byBuilding)) {
    byType[id] = { errors: b.errors, warnings: b.warnings, infos: b.infos };
    itemsByType[id] = b.items.map((i) => ({
      id: i.code,
      severity: i.severity,
      message: i.message,
      line: i.line ?? 0,
      path: i.path ?? i.file ?? "",
      ...(i.memberId ? { memberId: i.memberId } : {}),
    }));
  }
  const incompleteProjects = d.incompleteProjects ?? [];
  const lens: DiagnosticsLens = {
    verdict: incompleteProjects.length > 0 ? "partial" : "complete",
    counts: d.counts,
    incompleteProjects,
    byType,
    itemsByType,
    outside: [],
    unlocated: null,
    staleRestore: [],
    inStaleRestore: null,
    staleByType,
    live: {
      at: d.at,
      complete,
      unplaced: d.unplaced,
      ...(d.outdated ? { outdated: true as const } : {}),
      ...(running ? { running: true as const } : {}),
      ...(d.verdict ? { verdict: d.verdict } : {}),
      ...(d.staleRestore ? { restore: d.staleRestore.projects.map((p) => cut(p, 80)) } : {}),
      ...(fromAnalysis > 0 ? { fromAnalysis } : {}),
      ...(d.buildFailures
        ? {
            unconfirmed: {
              failed: d.buildFailures.projects.map((p) => cut(p, 80)),
              dependents: d.buildFailures.dependents.map((p) => cut(p, 80)),
              ...(d.buildFailures.unconfirmed !== undefined ? { count: d.buildFailures.unconfirmed } : {}),
              ...(d.buildFailures.message ? { message: cut(d.buildFailures.message, 300) } : {}),
            },
          }
        : {}),
    },
  };
  return { ...facts, diagnostics: lens };
}

/** What the legend and the key of the view Compiler say first about live diagnostics; empty without them. */
export function liveNotes(info: LiveInfo | null, lens: DiagnosticsLens | undefined): string[] {
  const out: string[] = [];
  const d = info?.diagnostics;
  if (d?.state === "failed") out.push(m("liveFailed", { message: cut(d.message ?? "", 300) }));
  const live = lens?.live;
  if (live) {
    out.push(m(d?.after === "asked" ? "legendAsked" : "legendLive", { time: time(live.at) }));
    if (live.outdated) out.push(m(live.running ? "compilingAgain" : info?.afterSave === false ? "changedSinceOff" : "changedSince"));
    if (info?.afterSave === false) out.push(m("afterSaveOff"));
    if (!live.complete) out.push(m("legendIncomplete"));
    if (live.verdict === "stale") out.push(m("legendStale"));
    if (live.verdict === "inconclusive") out.push(m("legendInconclusive"));
    if (live.fromAnalysis) out.push(m("legendFromAnalysis", { count: live.fromAnalysis }));
    if (live.unplaced > 0) out.push(m("legendUnplaced", { count: live.unplaced }));
    if (live.restore && live.restore.length > 0) out.push(m("restore", { projects: live.restore.join(", ") }));
    if (live.unconfirmed) out.push(...buildFailureNotes(live.unconfirmed));
  } else {
    if (info?.running.some((r) => r.kind === "diagnostics")) out.push(m("liveRunning"));
    if (info?.afterSave === false) out.push(m("afterSaveOff"));
  }
  return out;
}

const itemText = (i: LiveBuilding["items"][number]) =>
  i.line !== undefined ? m("item", { code: cut(i.code, 40), line: i.line, message: cut(i.message, 140) }) : m("itemNoLine", { code: cut(i.code, 40), message: cut(i.message, 140) });

export interface CardLine {
  text: string;
  /** The first line of its block. */
  head?: true;
  kind: "diagnostics" | "review" | "check" | "usages";
}

/** Whether a type (ID `t:Project|Name`) stands in a project whose restore output a live answer calls out of date. */
const inStaleProject = (projects: readonly string[] | undefined, id: string): boolean => (projects ?? []).some((p) => id.startsWith(`t:${p}|`));

/** What a failed design-time build means, for the legend, the key and the chip. */
export function buildFailureNotes(u: NonNullable<NonNullable<DiagnosticsLens["live"]>["unconfirmed"]>): string[] {
  const list = (names: string[]) => (names.length > 6 ? `${names.slice(0, 6).join(", ")}, …` : names.join(", "));
  const out = [m("buildFailed", { projects: list(u.failed) || "?" })];
  if (u.dependents.length > 0) out.push(m("buildDependents", { projects: list(u.dependents) }));
  if (u.message) out.push(m("buildMessage", { message: u.message }));
  return out;
}

/** The chip of the view Compiler when a design-time build reported a failure; null without. */
export function buildChip(lens: DiagnosticsLens): { text: string; title: string } | null {
  const u = lens.live?.unconfirmed;
  return u ? { text: m("chipBuild"), title: buildFailureNotes(u).join(" ") } : null;
}

/** Whether a type (ID `t:Project|Name`) stands in a project whose live diagnostics are unconfirmed. */
export function isUnconfirmed(u: { failed?: readonly string[]; projects?: readonly string[]; dependents: readonly string[] } | undefined, id: string): boolean {
  if (!u) return false;
  // A project built for several frameworks may be named "Name(net8.0)".
  const plain = (p: string) => p.replace(/\([^()]*\)$/, "");
  return [...(u.failed ?? u.projects ?? []), ...u.dependents].some((p) => id.startsWith(`t:${p}|`) || id.startsWith(`t:${plain(p)}|`));
}

/** The chip of the view Compiler when the code was saved after the live answer; null without. */
export function outdatedChip(info: LiveInfo | null, lens: DiagnosticsLens): { text: string; title: string } | null {
  return lens.live?.outdated ? { text: m("chipOutdated"), title: liveNotes(info, lens).join(" ") } : null;
}

/** The chip of the view Compiler when a live answer names an out-of-date restore; null without. */
export function restoreChip(lens: DiagnosticsLens): { text: string; title: string } | null {
  const projects = lens.live?.restore;
  return projects && projects.length > 0 ? { text: m("chipRestore"), title: m("restore", { projects: projects.join(", ") }) } : null;
}

/** The diagnostics after a save on a building; nothing where a complete answer lists nothing. */
export function diagnosticsCardLines(info: LiveInfo | null, id: string): CardLine[] {
  const d = info?.diagnostics;
  if (!d || d.state !== "ready") return [];
  const b = d.byBuilding[id];
  if (!b || b.errors + b.warnings === 0) return [];
  // With the switch off an older answer says so first: neither "since you saved" nor "just now" holds for it.
  const head = m(d.outdated && info?.afterSave === false ? "olderState" : d.after === "save" ? "sinceSave" : "asked", { time: time(d.at), list: counts(b, !liveComplete(d)) });
  const lines: CardLine[] = [{ text: head, head: true, kind: "diagnostics" }];
  const listed = b.items.filter((x) => x.severity === "error" || x.severity === "warning");
  for (const i of listed.slice(0, 3)) lines.push({ text: itemText(i), kind: "diagnostics" });
  // The card shows three; the rest is said, else 16 errors read as three.
  const more = b.errors + b.warnings - Math.min(3, listed.length);
  if (more > 0 && listed.length > 0) lines.push({ text: m("diagnosticsMore", { count: more }), kind: "diagnostics" });
  if (inStaleProject(d.staleRestore?.projects, id)) lines.push({ text: m("cardRestore"), kind: "diagnostics" });
  if (isUnconfirmed(d.buildFailures, id)) lines.push({ text: m("cardBuild"), kind: "diagnostics" });
  if (d.outdated) lines.push({ text: m("changedSince"), kind: "diagnostics" });
  return lines;
}

/** The lines of the view Compiler on a building of the overlay; null where there is no live answer. */
export function liveCompilerCard(lens: DiagnosticsLens, id: string, listed: string[] | null): string[] | null {
  const live = lens.live;
  if (!live) return listed;
  const c = lens.byType[id];
  const lines = listed && c ? [...listed] : [];
  const unconfirmed = isUnconfirmed(live.unconfirmed, id);
  if (!c) {
    lines.push(unconfirmed ? m("cardBuildNothing", { time: time(live.at) }) : live.complete ? m(live.outdated ? "changedSince" : "nothingHere") : m("nothingListed", { time: time(live.at) }));
  } else if (unconfirmed) lines.push(m("cardBuild"));
  if (c && inStaleProject(live.restore, id)) lines.push(m("cardRestore"));
  lines.push(m("legendAsked", { time: time(live.at) }));
  if (live.outdated && c) lines.push(m("changedSince"));
  return lines;
}

// --- the review --------------------------------------------------------------------------------------------------

function severityWords(severity: string): string {
  if (severity === "error") return m("severityError");
  if (severity === "warning") return m("severityWarning");
  if (severity === "info") return m("severityInfo");
  return cut(severity, 20);
}

export function riskWords(risk: string | undefined): string {
  const word = (risk ?? "").toLowerCase();
  if (word === "none") return m("riskNone");
  if (word === "critical") return m("riskCritical");
  if (word === "high") return m("riskHigh");
  if (word === "medium") return m("riskMedium");
  if (word === "low") return m("riskLow");
  return word ? m("riskWord", { word: cut(word, 30) }) : m("notAnswered");
}

/** "risk high, 3 users, no test, 2 lines changed": the numbers of a namesake union as an upper bound. */
export function rowFacts(row: ReviewRow): string {
  if (row.notAnswered) return m("notAnswered");
  const users = m("users", { count: row.fanIn });
  const count = row.tests === 0 ? m("noTests") : row.testsTruncated ? m("testsAtLeast", { list: m("tests", { count: row.tests }) }) : m("tests", { count: row.tests });
  const tests = row.testsOfDeclaration ? m("testsDeclaration", { list: count }) : count;
  const parts = [riskWords(row.risk), row.countsUnion ? m("upTo", { list: users }) : users, tests];
  if (row.transitive > row.fanIn) parts.push(m("dependents", { count: row.transitive }));
  parts.push(row.lines > 0 ? m("lines", { count: row.lines }) : m("removedInside"));
  if (row.ambiguous) parts.push(m("ambiguousRow"));
  return parts.join(", ");
}

/** Which symbols a several-symbol answer may mean. */
export const rowCandidates = (row: ReviewRow): string | null =>
  row.candidates && row.candidates.length > 0 ? m("candidates", { list: row.candidates.slice(0, 6).map((c) => cut(c, 160)).join(", ") }) : null;

/** What a review says above its rows. */
export function reviewNotes(r: LiveReviewInfo): { text: string; warn?: true }[] {
  if (r.state === "failed") return [{ text: m("reviewFailed", { message: cut(r.message ?? "", 300) }), warn: true }];
  const out: { text: string; warn?: true }[] = [];
  if (r.outdated) out.push({ text: m("reviewOutdated"), warn: true });
  if (r.base) out.push({ text: r.base.kind === "branch" ? m("reviewBaseBranch", { ref: cut(r.base.ref ?? "?", 80), commit: cut(r.base.commit, 12) }) : m("reviewBaseUncommitted", { commit: cut(r.base.commit, 12) }) });
  out.push({ text: r.rows.length === 0 ? m("reviewNothing") : m("reviewCounts", { count: r.rows.length }) });
  if (r.partial) out.push({ text: m("reviewPartial"), warn: true });
  if (r.staleFiles) out.push({ text: m("reviewStale", { count: r.staleFiles }), warn: true });
  if (r.cut > 0) out.push({ text: m("reviewCut", { count: r.cut }) });
  if (r.changed.testMembers > 0) out.push({ text: m("reviewTests", { count: r.changed.testMembers }) });
  if (r.changed.outsideLines > 0) out.push({ text: m("reviewOutside", { count: r.changed.outsideLines }) });
  if (r.changed.unplacedFiles > 0) out.push({ text: m("reviewUnplaced", { count: r.changed.unplacedFiles }) });
  if (r.message) out.push({ text: cut(r.message, 300) });
  return out;
}

/** The changed places of the review on a building, riskiest first (the rows are ordered). */
export function reviewCardLines(info: LiveInfo | null, id: string, max = 4): CardLine[] {
  const r = info?.review;
  if (!r || r.state !== "ready") return [];
  const rows = r.rows.filter((row) => row.typeId === id);
  if (rows.length === 0) return [];
  const lines: CardLine[] = rows.slice(0, max).map((row, k) => ({ text: m("changedCard", { label: cut(row.label, 120), facts: rowFacts(row) }), kind: "review", ...(k === 0 ? { head: true as const } : {}) }));
  if (rows.length > max) lines.push({ text: m("changedMore", { count: rows.length - max }), kind: "review" });
  if (r.outdated) lines.push({ text: m("reviewOutdated"), kind: "review" });
  return lines;
}

// --- the check of a proposal --------------------------------------------------------------------------------------

export const evaluationOf = (info: LiveInfo | null, proposal: number): LiveEvaluation | null => info?.evaluations.find((e) => e.proposal === proposal) ?? null;

const where = (e: { file?: string; line?: number; exact?: boolean; label?: string }) => {
  const file = cut(e.file ? baseName(e.file) : (e.label ?? "?"), 120);
  return e.line === undefined ? file : m(e.exact === false ? "aboutLine" : "atLine", { file, line: e.line });
};

export interface CheckLine {
  text: string;
  kind: "verdict" | "note" | "error" | "finding";
  /** The building the line is about. */
  typeId?: string;
}

/** Why a check gave no verdict: in German where CodeCivitas itself said why, else the message as it came. */
function failedCheckText(e: LiveEvaluation): string {
  const de = locale() === "de" && e.notes && e.notes.length > 0 ? e.notes.map((n) => sentenceDe(n)) : [];
  if (de.length > 0 && de.every((x) => x !== null)) return m("setFailed", { message: cut(de.join(" "), 600) });
  return m("verdictFailed", { message: cut(e.message ?? "", 400) });
}

/** The answer of a check in lines: the verdict first, then what the compiler said, then the findings. */
export function evaluationLines(e: LiveEvaluation): CheckLine[] {
  if (e.state === "failed") return [{ text: failedCheckText(e), kind: "verdict" }];
  const verdict = e.result === "pass" ? m("verdictPass") : e.result === "warn" ? m("verdictWarn") : e.result === "block" ? m("verdictBlock") : m("verdictOther", { word: cut(e.resultText ?? "?", 40) });
  // The provider's reason (its words, in English) only where no compile result says the same in lines of its own.
  const out: CheckLine[] = [{ text: e.reason && !e.compile ? `${verdict} ${cut(e.reason, 300)}` : verdict, kind: "verdict" }];
  if (e.outdated) out.push({ text: m("checkOutdated"), kind: "note" });
  if (!e.compiled) out.push({ text: m(e.declarationOnly ? "declaredOnlyNotCompiled" : "notCompiled"), kind: "note" });
  else if (e.declarationOnly) out.push({ text: m("declaredOnly"), kind: "note" });
  if (e.compile) {
    // No project compiled: no new error is no finding at all.
    if (e.compile.introducedCount === 0) out.push({ text: e.compile.projects === 0 ? m("compiledNothing") : m("compiledClean", { count: e.compile.projects }), kind: "note" });
    else {
      out.push({ text: m("compiledErrors", { count: e.compile.introducedCount }), kind: "note" });
      for (const x of e.compile.introduced.slice(0, 8)) out.push({ text: m("compileError", { code: cut(x.id, 40), where: where(x), message: cut(x.message, 160) }), kind: "error", ...(x.typeId ? { typeId: x.typeId } : {}) });
      if (e.declarationOnly) out.push({ text: m("errorsAtUses"), kind: "note" });
    }
    if (e.compile.errorsBefore > 0) out.push({ text: m("errorsBefore", { count: e.compile.errorsBefore }), kind: "note" });
  }
  for (const f of e.findings.slice(0, 6)) {
    // AICB's detail often names the member itself: never "X: X: …".
    const named = f.label && !f.detail.startsWith(f.label) ? `${f.label}: ${f.detail}` : f.detail;
    const text = m("finding", { severity: severityWords(f.severity), detail: cut(named, 200) });
    out.push({ text: f.declarationOnly ? `${text} ${m("followsDeclaration")}` : text, kind: "finding", ...(f.typeId ? { typeId: f.typeId } : {}) });
  }
  return out;
}

/** The buildings the new compile errors of a check stand in. */
export const evaluationBuildings = (e: LiveEvaluation): string[] => [...new Set((e.compile?.introduced ?? []).map((x) => x.typeId).filter((x): x is string => !!x))];

/** The new compile errors of the checks on a building. */
export function checkCardLines(info: LiveInfo | null, id: string): CardLine[] {
  const out: CardLine[] = [];
  for (const e of info?.evaluations ?? []) {
    if (e.outdated) continue;
    for (const x of (e.compile?.introduced ?? []).filter((x) => x.typeId === id).slice(0, 3)) {
      out.push({ text: m("checkCard", { title: cut(e.title, 80), code: cut(x.id, 40), line: x.line ?? 0, message: cut(x.message, 140) }), kind: "check", ...(out.length === 0 ? { head: true as const } : {}) });
    }
  }
  return out.slice(0, 5);
}

/** The last answer about the callers of a building or member. */
export function usagesCardLine(info: LiveInfo | null, id: string): CardLine | null {
  const u = info?.usages.find((x) => x.typeId === id && x.memberId === undefined);
  if (!u) return null;
  const text = m("usagesCard", { time: time(u.at), count: u.total });
  return { text: u.ambiguous ? `${text} ${m("ambiguousName")}` : text, head: true, kind: "usages" };
}

// --- running calls ------------------------------------------------------------------------------------------------

/** "AICB rates the changed places, 15 of 42, 4 s"; the callers' first question may take long, said after 5 s. */
export function runningText(run: LiveInfo["running"][number], now: number): string {
  const label = cut(run.label ?? "", 80);
  const head =
    run.kind === "diagnostics"
      ? m("runningDiagnostics")
      : run.kind === "explain"
        ? m("runningExplain", { label })
        : run.kind === "usages"
          ? m("runningUsages", { label })
          : run.kind === "review"
            ? m("runningReview")
            : m("runningEvaluate", { label });
  const parts = [head];
  if (run.total !== undefined && run.total > 0) parts.push(m("progress", { done: run.done ?? 0, total: run.total }));
  if (run.waiting) parts.push(m("waiting"));
  else if (run.loads) parts.push(m("loadsFirst"));
  const s = Math.max(0, Math.floor((now - run.startedAt) / 1000));
  if (s >= 2) parts.push(m("seconds", { s }));
  return parts.join(", ");
}

/** "AICB loads the solution in the background, so questions answer quickly, 12 s". */
export function warmingText(warming: NonNullable<LiveInfo["warming"]>, now: number): string {
  const s = Math.max(0, Math.floor((now - warming.startedAt) / 1000));
  return s >= 2 ? `${m("warming")}, ${m("seconds", { s })}` : m("warming");
}
