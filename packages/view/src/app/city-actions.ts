/**
 * What the user asks of the whole city: a new analysis (`reanalyze`, way 2) and surveying the
 * city anew (`resurvey`, its undo `resurveyUndo`; contract "Surveying the city anew"). Pure logic
 * without DOM or three.js: the requests to the server, their answers and refusals, and the words of the window. The
 * window draws the button of the analysis (`window/data-state.ts`), the question in the bar of the build mode
 * (`window/build-mode.ts`) and the notes (`window/refresh.ts`).
 *
 * Decisions:
 *
 * - **One request of a kind at a time.** A second press while one is on its way does nothing; the button shows that
 *   it waits. A new analysis counts as answered once the status says it runs (`freshness.running`), or after
 *   `ASK_TIMEOUT_MS` when nothing came, so the button never stays locked. While one runs or a city is built, the
 *   server keeps the ask (`reanalyze.queued`) and the window says that the new analysis follows; older servers refuse
 *   it as `busy`.
 * - **Surveying asks first, its undo does not.** Surveying anew moves every building once (the user's picture of the
 *   city changes); its undo only puts back what the user had a moment ago.
 * - **What the city was laid out from is the server's.** Whether undo is still possible, whether a fresh layout would
 *   be more compact, and whether one runs come from `ModelStatus.resurvey`, so every window shows the same.
 * - Refusals are said in the words of the window by their code (`busy`, `fresh`, `stale`, `nothing-to-undo`,
 *   `no-model`); `failed` and unknown codes add the server's own reason.
 */

import type { LandSize, ModelStatus, NewRulesInfo, ResurveyInfo, ServerMessage, ViewMessage } from "@codecivitas/core";
import { formatTime, messages } from "../i18n/i18n.js";
import { resurveyFresh } from "./status-fields.js";

const m = messages("city.actions", {
  survey: { en: "Survey anew…", de: "Neu vermessen …" },
  surveyHint: {
    en: "Lays the city out fresh, as at its first analysis. Asks first.",
    de: "Legt die Stadt frisch an wie bei ihrer ersten Analyse. Fragt vorher.",
  },
  surveyHintCompact: {
    en: "A fresh layout would take {percent} % less land. Asks first.",
    de: "Frisch angelegt bräuchte die Stadt {percent} % weniger Land. Fragt vorher.",
  },
  surveyHintShape: {
    en: "A fresh layout would fit the screen better. Asks first.",
    de: "Frisch angelegt passte die Stadt besser auf den Bildschirm. Fragt vorher.",
  },
  surveyBusy: { en: "The city is being laid out right now.", de: "Die Stadt wird gerade angelegt." },
  surveyFresh: {
    en: "The city is laid out fresh already: surveying anew would move nothing.",
    de: "Die Stadt ist schon frisch angelegt: Neu vermessen würde nichts bewegen.",
  },
  surveyNotReady: { en: "Only a city that stands can be surveyed anew.", de: "Nur eine fertige Stadt lässt sich neu vermessen." },
  question: {
    en: "Survey the city anew? It is laid out fresh, as at its first analysis: buildings move to new lots, all at once. Zoning, bookmarks, tours, the to-do list and notes stay; brownfields go. You can undo it.",
    de: "Stadt neu vermessen? Sie wird frisch angelegt wie bei ihrer ersten Analyse: Gebäude rücken auf neue Grundstücke, alle auf einmal. Zonierung, Lesezeichen, Touren, Merkliste und Vermerke bleiben; Brachen verschwinden. Du kannst es rückgängig machen.",
  },
  compactArea: {
    en: "Laid out fresh, the land would be {w} × {d} m instead of {w0} × {d0} m ({percent} % less area).",
    de: "Frisch angelegt wäre das Land {w} × {d} m statt {w0} × {d0} m ({percent} % weniger Fläche).",
  },
  compactShape: {
    en: "Laid out fresh, the land would be {w} × {d} m instead of {w0} × {d0} m and fit the screen better.",
    de: "Frisch angelegt wäre das Land {w} × {d} m statt {w0} × {d0} m und passte besser auf den Bildschirm.",
  },
  confirm: { en: "Survey anew", de: "Neu vermessen" },
  keep: { en: "Keep the city", de: "Stadt behalten" },
  running: { en: "Surveying the city anew …", de: "Die Stadt wird neu vermessen …" },
  undoRunning: { en: "Putting the city back …", de: "Die Stadt wird zurückgesetzt …" },
  done: {
    en: { one: "City surveyed anew: {count} of {buildings} buildings moved.", other: "City surveyed anew: {count} of {buildings} buildings moved." },
    de: { one: "Stadt neu vermessen: {count} von {buildings} Gebäuden ist gerückt.", other: "Stadt neu vermessen: {count} von {buildings} Gebäuden sind gerückt." },
  },
  nothingMoved: {
    en: "Nothing moved: the city is laid out fresh already, so there is nothing to undo.",
    de: "Nichts ist gerückt: Die Stadt ist schon frisch angelegt; es gibt nichts rückgängig zu machen.",
  },
  groupsMoved: { en: { one: "{count} district, city or region moved too.", other: "{count} districts, cities or regions moved too." }, de: { one: "{count} Viertel, Stadt oder Region ist mitgerückt.", other: "{count} Viertel, Städte oder Regionen sind mitgerückt." } },
  groupsOnly: { en: { one: "No building moved, but {count} district, city or region did.", other: "No building moved, but {count} districts, cities or regions did." }, de: { one: "Kein Gebäude ist gerückt, aber {count} Viertel, Stadt oder Region.", other: "Kein Gebäude ist gerückt, aber {count} Viertel, Städte oder Regionen." } },
  waysMoved: { en: { one: "{count} way runs otherwise.", other: "{count} ways run otherwise." }, de: { one: "{count} Weg verläuft anders.", other: "{count} Wege verlaufen anders." } },
  undoAction: { en: "Undo", de: "Rückgängig" },
  undoButton: { en: "Undo survey ({time})", de: "Neu vermessen rückgängig ({time})" },
  undoHint: {
    en: "Puts the city back as it stood before it was surveyed anew at {time}, as long as nothing changed its plan since.",
    de: "Stellt die Stadt wieder her, wie sie vor dem Neuvermessen um {time} stand, solange nichts ihren Plan geändert hat.",
  },
  undone: {
    en: { one: "Survey undone: the city stands as before ({count} building moved back).", other: "Survey undone: the city stands as before ({count} buildings moved back)." },
    de: { one: "Neu vermessen rückgängig gemacht: Die Stadt steht wieder wie vorher ({count} Gebäude ist zurückgerückt).", other: "Neu vermessen rückgängig gemacht: Die Stadt steht wieder wie vorher ({count} Gebäude sind zurückgerückt)." },
  },
  busy: {
    en: "The city is being built or laid out right now; try again in a moment.",
    de: "Die Stadt wird gerade gebaut oder angelegt; versuch es gleich noch einmal.",
  },
  fresh: {
    en: "Nothing to survey: the city is laid out fresh already, so no building moved and there is nothing to undo.",
    de: "Nichts neu zu vermessen: Die Stadt ist schon frisch angelegt; kein Gebäude ist gerückt, es gibt nichts rückgängig zu machen.",
  },
  stale: { en: "Undo is no longer possible: the city changed since.", de: "Rückgängig geht nicht mehr: Die Stadt hat sich seitdem geändert." },
  nothingToUndo: { en: "Nothing to undo.", de: "Nichts rückgängig zu machen." },
  noModel: { en: "There is no city to survey yet.", de: "Es gibt noch keine Stadt zum Vermessen." },
  failed: { en: "Surveying anew failed; the city stays as it was. ({message})", de: "Neu vermessen ist gescheitert; die Stadt bleibt, wie sie war. ({message})" },
  undoFailed: { en: "Undoing the survey failed; the city stays as it is. ({message})", de: "Rückgängig ist gescheitert; die Stadt bleibt, wie sie ist. ({message})" },
  newRules: {
    en: "This version of CodeCivitas lays out cities by new rules, so the city was laid out anew. Zoning, bookmarks, tours, the to-do list and notes stay, and the buildings keep their order in each district, trades by hand included; a building moved onto free land by hand stands among its neighbours again. The old city plan is kept as {file} in plans/ of your CodeCivitas home.",
    de: "Diese Version von CodeCivitas legt Städte nach neuen Regeln an, deshalb wurde die Stadt neu angelegt. Zonierung, Lesezeichen, Touren, Merkliste und Vermerke bleiben, und die Gebäude behalten ihre Reihenfolge im Viertel, auch von Hand getauschte; ein von Hand auf freies Land gerücktes Gebäude steht wieder zwischen seinen Nachbarn. Der alte Stadtplan liegt als {file} in plans/ deines CodeCivitas-Home.",
  },
  newRulesUnread: {
    en: "This version of CodeCivitas lays out cities by new rules and could not read the old city plan, so the city was laid out anew, as at its first analysis. Zoning, bookmarks, tours, the to-do list and notes stay. The old city plan is kept as {file} in plans/ of your CodeCivitas home.",
    de: "Diese Version von CodeCivitas legt Städte nach neuen Regeln an und konnte den alten Stadtplan nicht lesen, deshalb wurde die Stadt neu angelegt wie bei ihrer ersten Analyse. Zonierung, Lesezeichen, Touren, Merkliste und Vermerke bleiben. Der alte Stadtplan liegt als {file} in plans/ deines CodeCivitas-Home.",
  },
});

/** A request of the window that got no answer for this long counts as answered (the button is free again). */
export const ASK_TIMEOUT_MS = 10_000;
/**
 * A resurvey or its undo whose answer comes later than `ASK_TIMEOUT_MS` is still heard for this long (at AICB a
 * resurvey laid out in the main thread answered after the button was free again, and the window
 * said nothing). Its button is free meanwhile; the answer is said when it comes.
 */
export const LATE_ANSWER_MS = 5 * 60_000;

export type CityActionKind = "reanalyze" | "resurvey" | "undo";

/** What the window says after an answer: done (with the undo of a survey), or refused with the reason. */
export type CityActionNote =
  | { kind: "surveyed"; info: ResurveyInfo; text: string }
  | { kind: "undone"; info: ResurveyInfo; text: string }
  | { kind: "refused"; action: CityActionKind; code: string; message: string; text: string }
  /** The new analysis follows once the running one ends (`after: "analysis"`) or the city is shown (`"city"`). */
  | { kind: "queued"; action: "reanalyze"; after: string; message: string; text: string }
  /** The city was laid out anew because its plan was made under other layout rules (`status.resurvey.newRules`); said once. */
  | { kind: "newRules"; info: NewRulesInfo; text: string };

export class CityActions {
  private readonly pending = new Map<string, { kind: CityActionKind; at: number }>();
  /**
   * Requests for a new analysis the status answered (one runs): a refusal that comes after it ("busy", because the
   * server had started one a moment before) is no news; the status line says it runs.
   */
  private readonly answered = new Map<string, number>();
  /** Resurveys and undos asked longer than `ASK_TIMEOUT_MS` ago without an answer: still heard (`LATE_ANSWER_MS`). */
  private readonly late = new Map<string, { kind: CityActionKind; at: number }>();
  /** When the city was laid out anew by new layout rules, as this window said it (`status.resurvey.newRules.at`). */
  private newRulesSaid: string | null = null;

  constructor(
    private readonly send: (m: ViewMessage) => void,
    private readonly nextId: () => string,
    /** Something changed for the window to draw; with a note the window also says it. */
    private readonly changed: (note?: CityActionNote) => void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The kind waits for its answer. */
  asking(kind: CityActionKind): boolean {
    const now = this.now();
    for (const [id, p] of this.pending) {
      if (now - p.at > ASK_TIMEOUT_MS) {
        this.pending.delete(id);
        if (p.kind !== "reanalyze") this.late.set(id, p);
      } else if (p.kind === kind) return true;
    }
    return false;
  }

  /**
   * The resurvey or undo this window asked for and has no answer to yet, also after its button is free again
   * (`LATE_ANSWER_MS`): the location bar says "surveying anew" meanwhile, whatever the status says. Null when none.
   */
  waitingFor(): "resurvey" | "undo" | null {
    const now = this.now();
    this.asking("resurvey");
    let found: "resurvey" | "undo" | null = null;
    for (const p of this.pending.values()) if (p.kind !== "reanalyze") found = p.kind;
    for (const [id, p] of this.late) {
      if (now - p.at > LATE_ANSWER_MS) this.late.delete(id);
      else if (found === null && p.kind !== "reanalyze") found = p.kind;
    }
    return found;
  }

  /** "Analyse again" (way 2). False when one is on its way already. */
  reanalyze(): boolean {
    return this.ask("reanalyze", { type: "reanalyze" });
  }

  /** "Survey anew", after the user confirmed. */
  resurvey(): boolean {
    if (this.asking("undo")) return false;
    return this.ask("resurvey", { type: "resurvey" });
  }

  /** "Undo survey". */
  undoResurvey(): boolean {
    if (this.asking("resurvey")) return false;
    return this.ask("undo", { type: "resurveyUndo" });
  }

  /**
   * A new status: a new analysis that runs answers "Analyse again"; a city laid out anew by new layout rules is said
   * once (`resurvey.newRules`).
   */
  statusChanged(status: ModelStatus): void {
    const relaid = status.state === "ready" ? status.resurvey?.newRules : undefined;
    if (relaid && typeof relaid.at === "string" && relaid.at !== this.newRulesSaid) {
      this.newRulesSaid = relaid.at;
      this.changed({ kind: "newRules", info: relaid, text: newRulesText(relaid) });
    }
    if (!status.freshness?.running && status.state === "ready") return;
    let any = false;
    const now = this.now();
    for (const [id, at] of this.answered) if (now - at > ASK_TIMEOUT_MS) this.answered.delete(id);
    for (const [id, p] of this.pending) {
      if (p.kind !== "reanalyze") continue;
      this.pending.delete(id);
      this.answered.set(id, now);
      any = true;
    }
    if (any) this.changed();
  }

  /** Takes the answers of the server to these requests; true if `m` was one. */
  receive(m: ServerMessage): boolean {
    if ((m.type !== "resurveyed" && m.type !== "error" && m.type !== "reanalyze.queued") || m.requestId === undefined) return false;
    if (m.type === "reanalyze.queued") {
      // Kept on the server: news also after a status that said one runs (that one has not the changes since).
      const ours = this.answered.delete(m.requestId) || this.pending.get(m.requestId)?.kind === "reanalyze";
      if (!ours) return false;
      this.pending.delete(m.requestId);
      this.changed({ kind: "queued", action: "reanalyze", after: m.after, message: m.message, text: m.message });
      return true;
    }
    if (this.answered.delete(m.requestId)) return true;
    const p = this.pending.get(m.requestId) ?? this.late.get(m.requestId);
    if (!p) return false;
    this.pending.delete(m.requestId);
    this.late.delete(m.requestId);
    if (m.type === "error") {
      this.changed({ kind: "refused", action: p.kind, code: m.code, message: m.message, text: p.kind === "reanalyze" ? m.message : refusedText(p.kind, m.code, m.message) });
      return true;
    }
    const info = m.resurvey;
    this.changed(info.kind === "undo" ? { kind: "undone", info, text: undoneText(info) } : { kind: "surveyed", info, text: surveyedText(info) });
    return true;
  }

  private ask(kind: CityActionKind, message: ViewMessage): boolean {
    if (this.asking(kind)) return false;
    const requestId = this.nextId();
    this.pending.set(requestId, { kind, at: this.now() });
    this.send({ ...message, requestId } as ViewMessage);
    this.changed();
    return true;
  }
}

// --- words -------------------------------------------------------------------------------------------------------

/** "City surveyed anew: 5,089 of 5,089 buildings moved." */
export function surveyedText(info: ResurveyInfo): string {
  // Districts and ways (newer servers): said when an answer carries them.
  const groups = info.groups ?? 0;
  const ways = info.ways ?? 0;
  const head = info.moved === 0 ? (groups > 0 ? m("groupsOnly", { count: groups }) : ways > 0 ? null : m("nothingMoved")) : m("done", { count: info.moved, buildings: info.buildings });
  const parts = [head, info.moved > 0 && groups > 0 ? m("groupsMoved", { count: groups }) : null, ways > 0 ? m("waysMoved", { count: ways }) : null];
  return parts.filter((p): p is string => p !== null).join(" ");
}

/** The city laid out anew by new layout rules: what stayed and where the old city plan lies. */
export function newRulesText(info: NewRulesInfo): string {
  return m(info.arranged === true ? "newRules" : "newRulesUnread", { file: info.backup });
}

/** "Survey undone: the city stands as before (5,089 buildings moved back)." */
export function undoneText(info: ResurveyInfo): string {
  return m("undone", { count: info.moved });
}

/** "Undo", the action of the note after a survey. */
export function undoActionLabel(): string {
  return m("undoAction");
}

/** A refusal in the words of the window. */
export function refusedText(kind: CityActionKind, code: string, message: string): string {
  switch (code) {
    case "busy":
      return m("busy");
    case "fresh":
      return m("fresh");
    case "stale":
      return m("stale");
    case "nothing-to-undo":
      return m("nothingToUndo");
    case "no-model":
      return m("noModel");
    default:
      return kind === "undo" ? m("undoFailed", { message }) : m("failed", { message });
  }
}

/** The area of a fresh layout less than that of the city shown, in whole percent (from `compact.share`). */
export function lessArea(share: number): number {
  return Math.max(0, Math.round((1 - share) * 100));
}

/** Markedly less area (at most 85 %, the server's threshold); else the fresh layout wins by its shape. */
const AREA_SHARE = 0.85;

/** The button "Survey anew…" and its undo, as the bar of the build mode shows them. */
export interface SurveyButtons {
  /** "Survey anew…"; absent while undo is possible (a city surveyed just now is fresh: nothing would move). */
  survey: { label: string; title: string; disabled: boolean; suggested: boolean; fresh?: true } | null;
  /** "Undo survey (14:05)" while `ModelStatus.resurvey.undo` stands. */
  undo: { label: string; title: string; disabled: boolean } | null;
  /** "Surveying the city anew …" while one runs (in any window). */
  running: string | null;
}

/** What the bar of the build mode offers for surveying, from the status and the requests of this window. */
export function surveyButtons(status: ModelStatus, actions: Pick<CityActions, "asking"> & Partial<Pick<CityActions, "waitingFor">>): SurveyButtons {
  const r = status.resurvey;
  // A resurvey of this window that waits for its answer runs, also when the status does not say so.
  const runningKind = r?.running ?? (actions.asking("resurvey") ? "resurvey" : actions.asking("undo") ? "undo" : null) ?? (status.state === "loading" ? (actions.waitingFor?.() ?? null) : null);
  const running = runningKind === "resurvey" ? m("running") : runningKind === "undo" ? m("undoRunning") : null;
  const ready = status.state === "ready";
  if (r?.undo) {
    const time = formatTime(Date.parse(r.undo.at));
    return { survey: null, undo: { label: m("undoButton", { time }), title: m("undoHint", { time }), disabled: !ready || running !== null }, running };
  }
  // The server says ahead that nothing would move (`resurvey.fresh`): said before the click.
  if (ready && running === null && resurveyFresh(status)) {
    return { survey: { label: m("survey"), title: m("surveyFresh"), disabled: true, suggested: false, fresh: true }, undo: null, running };
  }
  const compact = r?.compact;
  const title = !ready ? m("surveyNotReady") : running !== null ? m("surveyBusy") : compact ? (compact.share <= AREA_SHARE ? m("surveyHintCompact", { percent: lessArea(compact.share) }) : m("surveyHintShape")) : m("surveyHint");
  return { survey: { label: m("survey"), title, disabled: !ready || running !== null, suggested: compact !== undefined }, undo: null, running };
}

/** The question before surveying anew, with the land of a fresh layout when the server measured it (`compact`). */
export function surveyQuestion(status: ModelStatus, land: LandSize | null): string[] {
  const lines = [m("question")];
  const compact = status.resurvey?.compact;
  if (compact && land) {
    const sizes = { w: Math.round(compact.land.width), d: Math.round(compact.land.depth), w0: Math.round(land.width), d0: Math.round(land.depth) };
    lines.push(compact.share <= AREA_SHARE ? m("compactArea", { ...sizes, percent: lessArea(compact.share) }) : m("compactShape", sizes));
  }
  return lines;
}

/** The two answers to the question. */
export function surveyChoices(): { confirm: string; keep: string } {
  return { confirm: m("confirm"), keep: m("keep") };
}
