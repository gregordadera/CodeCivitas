/**
 * Where the zoning of the solution comes from, in the bar of the build mode: the plan the repository brings
 * (`.codecivitas/zoning.json`) or the user's own, and the way between them. Pure logic without DOM or three.js: the
 * status field (`ModelStatus.zoningOrigin`), the requests to the server (`zoning.origin`), their answers, and the
 * words of the window.
 *
 * Decisions:
 *
 * - **The server says it.** What the bar shows comes from the status every window gets; a window never guesses. An
 *   older server sends no origin, and the bar shows nothing of it.
 * - **Adopting asks first** ("Adopt the zoning of the repository?"), as "Reset to rules" does: it lays the whole city
 *   out anew. The question says that the own zoning is set aside, and which set-aside zoning it replaces.
 * - **Back** needs no question: nothing is lost (an own zoning made since is set aside in its place, and "Back" again
 *   brings that one).
 * - **Undo of the build mode** cannot cross a switch: its steps belong to the zoning before. Any window clears them when
 *   the server says the zoning was switched (`switchedAt`), the asking window when the answer comes.
 * - **One request at a time.** While one is out, both buttons wait; without an answer after `ZONING_ORIGIN_TIMEOUT_MS`
 *   (a lost connection) the window says so and the buttons are free again.
 * - **The last five set aside.** The home keeps the user's last `ZONING_SET_ASIDE_MAX` plans set aside; the bar offers
 *   each with its date and time, the newest first ("Back to my zoning (…)", then the others under "Earlier (n)").
 * - **A pull is asked about.** When the repository's plan changed on disk while the solution is open, the server names
 *   it (`repositoryChanged`) and the window asks "The zoning plan in the repository has changed – apply it?" (a note at
 *   the top of the city, in the bar while the build mode is on). The note is the question: "Apply" does what opening
 *   a clone does (the own plan is set aside as the newest); "Not now" drops it for every window until the file changes
 *   again.
 */

import { ZONING_SET_ASIDE_MAX, type ModelStatus, type ServerMessage, type ViewMessage, type ZoningOrigin } from "@codecivitas/core";
import { formatDateTime, formatTime, messages } from "../i18n/i18n.js";
import { serverErrorText } from "../ui/server-error-text.js";

const m = messages("zoning.origin", {
  fromRepository: { en: "Zoning from the repository", de: "Bebauungsplan aus dem Repository" },
  fromRepositoryHint: {
    en: "The city follows the zoning the repository brings (.codecivitas/zoning.json, {count}). Your first change makes it your own, kept in your CodeCivitas home.",
    de: "Die Stadt folgt dem Bebauungsplan, den das Repository mitbringt (.codecivitas/zoning.json, {count}). Deine erste Änderung macht ihn zu deinem eigenen, gespeichert in deinem CodeCivitas-Home.",
  },
  ownDiffers: { en: "Your own zoning; the repository brings another", de: "Dein eigener Bebauungsplan; das Repository bringt einen anderen mit" },
  ownDiffersHint: {
    en: "Your zoning is kept in your CodeCivitas home and wins. The repository's (.codecivitas/zoning.json, {count}) decides at least one building otherwise.",
    de: "Dein Bebauungsplan liegt in deinem CodeCivitas-Home und gilt. Der des Repositorys (.codecivitas/zoning.json, {count}) entscheidet mindestens ein Gebäude anders.",
  },
  ownSame: { en: "Your zoning is the repository's", de: "Dein Bebauungsplan ist der des Repositorys" },
  ownSameHint: {
    en: "Your zoning in your CodeCivitas home decides every building as the repository's does (.codecivitas/zoning.json, {count}).",
    de: "Dein Bebauungsplan in deinem CodeCivitas-Home entscheidet jedes Gebäude so wie der des Repositorys (.codecivitas/zoning.json, {count}).",
  },
  own: { en: "Your own zoning", de: "Dein eigener Bebauungsplan" },
  ownHint: { en: "Your zoning is kept in your CodeCivitas home.", de: "Dein Bebauungsplan liegt in deinem CodeCivitas-Home." },
  entries: { en: { one: "{count} entry", other: "{count} entries" }, de: { one: "{count} Eintrag", other: "{count} Einträge" } },
  adopt: { en: "Adopt the repository's zoning…", de: "Plan aus dem Repository übernehmen …" },
  adoptHint: {
    en: "Lays the city out with the zoning of the repository. Yours is set aside in your CodeCivitas home and can come back.",
    de: "Legt die Stadt mit dem Bebauungsplan des Repositorys an. Deiner wird in deinem CodeCivitas-Home beiseitegelegt und kann zurückkommen.",
  },
  back: { en: "Back to my zoning ({time})", de: "Zurück zu meinem Plan ({time})" },
  backHint: { en: "Your zoning set aside at {time} ({count}) becomes your own again.", de: "Dein am {time} beiseitegelegter Bebauungsplan ({count}) wird wieder dein eigener." },
  backHintSwap: {
    en: "Your zoning set aside at {time} ({count}) becomes your own again; the one you have now is set aside in its place.",
    de: "Dein am {time} beiseitegelegter Bebauungsplan ({count}) wird wieder dein eigener; der jetzige wird an seiner Stelle beiseitegelegt.",
  },
  question: {
    en: "Adopt the zoning of the repository ({count})? The city is laid out with it; your zoning is set aside in your CodeCivitas home, and “Back to my zoning” brings it back.",
    de: "Den Bebauungsplan des Repositorys übernehmen ({count})? Die Stadt wird damit angelegt; dein Bebauungsplan wird in deinem CodeCivitas-Home beiseitegelegt, und „Zurück zu meinem Plan“ holt ihn zurück.",
  },
  confirm: { en: "Adopt", de: "Übernehmen" },
  keep: { en: "Keep mine", de: "Meinen behalten" },
  asking: { en: "Switching the zoning …", de: "Bebauungsplan wird gewechselt …" },
  adopted: {
    en: "The city follows the zoning of the repository ({count}); yours is set aside. Your first change makes it your own.",
    de: "Die Stadt folgt dem Bebauungsplan des Repositorys ({count}); deiner ist beiseitegelegt. Deine erste Änderung macht ihn zu deinem eigenen.",
  },
  broughtBack: { en: "Your zoning is back ({count}).", de: "Dein Bebauungsplan ist zurück ({count})." },
  broughtBackSwap: {
    en: "Your zoning is back ({count}); the one made since is set aside.",
    de: "Dein Bebauungsplan ist zurück ({count}); der seither gemachte ist beiseitegelegt.",
  },
  noAnswer: { en: "The server did not answer; the zoning stays as it is.", de: "Der Server hat nicht geantwortet; der Bebauungsplan bleibt, wie er ist." },
  fromRepositoryChanged: {
    en: "Zoning from the repository; the repository's has changed since",
    de: "Bebauungsplan aus dem Repository; der des Repositorys hat sich seither geändert",
  },
  fromRepositoryChangedHint: {
    en: "The city follows the zoning the repository brought when the solution was opened. The file (.codecivitas/zoning.json, {count}) has changed since and decides at least one building otherwise.",
    de: "Die Stadt folgt dem Bebauungsplan, den das Repository beim Öffnen der Solution mitbrachte. Die Datei (.codecivitas/zoning.json, {count}) hat sich seither geändert und entscheidet mindestens ein Gebäude anders.",
  },
  applyChanged: { en: "Apply the changed zoning…", de: "Geänderten Plan übernehmen …" },
  applyChangedHint: {
    en: "Lays the city out with the zoning the repository brings now, as opening a fresh clone would.",
    de: "Legt die Stadt mit dem Bebauungsplan an, den das Repository jetzt mitbringt, wie beim Öffnen eines frischen Klons.",
  },
  questionFollow: {
    en: "Apply the changed zoning of the repository ({count})? The city is laid out with it.",
    de: "Den geänderten Bebauungsplan des Repositorys übernehmen ({count})? Die Stadt wird damit angelegt.",
  },
  questionDropsOldest: {
    en: "The home keeps your last {max} zonings set aside; the oldest, of {time}, goes.",
    de: "Das Home behält deine letzten {max} beiseitegelegten Bebauungspläne; der älteste, vom {time}, entfällt.",
  },
  earlier: { en: "Earlier ({count})", de: "Frühere ({count})" },
  earlierItem: { en: "{time} ({count})", de: "{time} ({count})" },
  earlierHint: {
    en: "Your zoning set aside at {time} ({count}) becomes your own again; it leaves the list.",
    de: "Dein am {time} beiseitegelegter Bebauungsplan ({count}) wird wieder dein eigener; er verlässt die Liste.",
  },
  earlierHintSwap: {
    en: "Your zoning set aside at {time} ({count}) becomes your own again; the one you have now is set aside as the newest.",
    de: "Dein am {time} beiseitegelegter Bebauungsplan ({count}) wird wieder dein eigener; der jetzige wird als neuester beiseitegelegt.",
  },
  changed: {
    en: "The zoning plan in the repository has changed – apply it?",
    de: "Der Bebauungsplan im Repository hat sich geändert – übernehmen?",
  },
  changedHintOwn: {
    en: "The repository's .codecivitas/zoning.json ({count}) changed, for example with a git pull. Applying lays the city out with it, as a fresh clone; your own zoning is set aside in your CodeCivitas home (the last {max} are kept) and the build mode brings it back.",
    de: "Die .codecivitas/zoning.json des Repositorys ({count}) hat sich geändert, zum Beispiel durch git pull. Übernehmen legt die Stadt damit an, wie bei einem frischen Klon; dein eigener Bebauungsplan wird in deinem CodeCivitas-Home beiseitegelegt (die letzten {max} bleiben), und der Baumodus holt ihn zurück.",
  },
  changedHintFollow: {
    en: "The repository's .codecivitas/zoning.json ({count}) changed, for example with a git pull. Applying lays the city out with it, as a fresh clone.",
    de: "Die .codecivitas/zoning.json des Repositorys ({count}) hat sich geändert, zum Beispiel durch git pull. Übernehmen legt die Stadt damit an, wie bei einem frischen Klon.",
  },
  apply: { en: "Apply", de: "Übernehmen" },
  later: { en: "Not now", de: "Nicht jetzt" },
  laterHint: {
    en: "The city stays as it is. The question comes again when the file changes again; the build mode offers the repository's zoning meanwhile.",
    de: "Die Stadt bleibt, wie sie ist. Die Frage kommt wieder, wenn sich die Datei erneut ändert; bis dahin bietet der Baumodus den Plan des Repositorys an.",
  },
  appliedChanged: {
    en: "The city follows the changed zoning of the repository ({count}).",
    de: "Die Stadt folgt dem geänderten Bebauungsplan des Repositorys ({count}).",
  },
});

/** Without an answer the request counts as lost after this long. */
export const ZONING_ORIGIN_TIMEOUT_MS = 15_000;

export type ZoningOriginAction = "adopt" | "back" | "later";

/** The origin the server names; null from an older server, while nothing is to say, and for a value not understood. */
export function zoningOriginOf(status: ModelStatus | null | undefined): ZoningOrigin | null {
  const o: unknown = status?.zoningOrigin;
  if (!o || typeof o !== "object") return null;
  const r = o as Partial<ZoningOrigin>;
  if (r.plan !== "repository" && r.plan !== "own") return null;
  const out: ZoningOrigin = { plan: r.plan };
  if (typeof r.repositoryEntries === "number" && Number.isFinite(r.repositoryEntries) && r.repositoryEntries > 0) out.repositoryEntries = r.repositoryEntries;
  if (r.differs === true) out.differs = true;
  const aside = r.setAside;
  const plan = (p: unknown): { at: string; entries: number } | null => {
    const v = p as { at?: unknown; entries?: unknown } | null;
    return v && typeof v === "object" && typeof v.at === "string" && !Number.isNaN(Date.parse(v.at)) && typeof v.entries === "number" && Number.isFinite(v.entries) ? { at: v.at, entries: v.entries } : null;
  };
  const newest = plan(aside);
  if (newest) {
    out.setAside = newest;
    const earlier = Array.isArray(r.earlier) ? r.earlier.map(plan).filter((p): p is { at: string; entries: number } => p !== null).slice(0, ZONING_SET_ASIDE_MAX - 1) : [];
    if (earlier.length > 0) out.earlier = earlier;
  }
  if (typeof r.repositoryChanged === "string" && !Number.isNaN(Date.parse(r.repositoryChanged)) && out.differs && out.repositoryEntries !== undefined) out.repositoryChanged = r.repositoryChanged;
  if (typeof r.switchedAt === "string") out.switchedAt = r.switchedAt;
  return out;
}

/** The moment of a plan set aside, always with its date: "Dec 9, 2026, 14:05" / "9. Dez. 2026, 14:05". */
export function setAsideText(iso: string): string {
  return formatDateTime(Date.parse(iso));
}

/** A moment as the bar says it: the time on the same day, else date and time. */
export function momentText(iso: string, now: number = Date.now()): string {
  const at = Date.parse(iso);
  return new Date(at).toDateString() === new Date(now).toDateString() ? formatTime(at) : formatDateTime(at);
}

const entriesText = (count: number) => m("entries", { count });

/** What the bar of the build mode shows about the origin: a line, its hint, and the buttons it offers. */
export interface ZoningOriginLine {
  text: string;
  title: string;
  /** "Adopt the repository's zoning…": the repository brings another one. */
  adopt: { label: string; title: string; disabled: boolean } | null;
  /** "Back to my zoning (Dec 9, 2026, 14:05)": the newest zoning of the user's set aside. */
  back: { label: string; title: string; disabled: boolean; at: string } | null;
  /** The zonings set aside before it, newest first, each with its date: brought back with `back(at)`. */
  earlier: { label: string; title: string; disabled: boolean; at: string }[];
  /** "Earlier (3)": the button that lists them. */
  earlierLabel: string;
  /** A request of this window is on its way: said instead of nothing. */
  busy: string | null;
}

/** The line of the bar, or null when the server names no origin (or nothing to say). */
export function zoningOriginLine(origin: ZoningOrigin | null, asking: ZoningOriginAction | null, now: number = Date.now()): ZoningOriginLine | null {
  if (!origin) return null;
  const count = entriesText(origin.repositoryEntries ?? 0);
  let text: string;
  let title: string;
  if (origin.plan === "repository" && origin.differs) {
    text = m("fromRepositoryChanged");
    title = m("fromRepositoryChangedHint", { count });
  } else if (origin.plan === "repository") {
    text = m("fromRepository");
    title = m("fromRepositoryHint", { count });
  } else if (origin.repositoryEntries !== undefined && origin.differs) {
    text = m("ownDiffers");
    title = m("ownDiffersHint", { count });
  } else if (origin.repositoryEntries !== undefined) {
    text = m("ownSame");
    title = m("ownSameHint", { count });
  } else {
    text = m("own");
    title = m("ownHint");
  }
  const busy = asking !== null;
  const offered = origin.differs === true && origin.repositoryEntries !== undefined;
  const adopt = !offered ? null : origin.plan === "own" ? { label: m("adopt"), title: m("adoptHint"), disabled: busy } : { label: m("applyChanged"), title: m("applyChangedHint"), disabled: busy };
  const aside = origin.setAside;
  const swap = origin.plan === "own";
  const time = aside ? setAsideText(aside.at) : "";
  const back = aside
    ? { label: m("back", { time }), title: m(swap ? "backHintSwap" : "backHint", { time, count: entriesText(aside.entries) }), disabled: busy, at: aside.at }
    : null;
  const earlier = (aside ? (origin.earlier ?? []) : []).map((p) => {
    const at = setAsideText(p.at);
    const count = entriesText(p.entries);
    return { label: m("earlierItem", { time: at, count }), title: m(swap ? "earlierHintSwap" : "earlierHint", { time: at, count }), disabled: busy, at: p.at };
  });
  return { text, title, adopt, back, earlier, earlierLabel: m("earlier", { count: earlier.length }), busy: busy ? m("asking") : null };
}

/**
 * The question before adopting from the bar: what happens, and, with the last `ZONING_SET_ASIDE_MAX` set aside
 * already, which of them goes. While the city follows the repository (its plan changed since), only that it is laid
 * out anew.
 */
export function adoptQuestion(origin: ZoningOrigin, now: number = Date.now()): { text: string; confirm: string; keep: string } {
  const count = entriesText(origin.repositoryEntries ?? 0);
  if (origin.plan === "repository") return { text: m("questionFollow", { count }), confirm: m("confirm"), keep: m("keep") };
  const lines = [m("question", { count })];
  const kept = origin.setAside ? [origin.setAside, ...(origin.earlier ?? [])] : [];
  if (kept.length >= ZONING_SET_ASIDE_MAX) lines.push(m("questionDropsOldest", { max: ZONING_SET_ASIDE_MAX, time: setAsideText(kept[kept.length - 1]!.at) }));
  return { text: lines.join(" "), confirm: m("confirm"), keep: m("keep") };
}

/**
 * The question after the repository's plan changed on disk (`repositoryChanged`), or null when none is open: the
 * sentence, its hint, and the two answers.
 */
export function repositoryChangedNote(origin: ZoningOrigin | null, asking: ZoningOriginAction | null): {
  text: string;
  title: string;
  apply: { label: string; disabled: boolean };
  later: { label: string; title: string; disabled: boolean };
  busy: string | null;
} | null {
  if (!origin?.repositoryChanged) return null;
  const count = entriesText(origin.repositoryEntries ?? 0);
  const busy = asking !== null;
  return {
    text: m("changed"),
    title: m(origin.plan === "own" ? "changedHintOwn" : "changedHintFollow", { count, max: ZONING_SET_ASIDE_MAX }),
    apply: { label: m("apply"), disabled: busy },
    later: { label: m("later"), title: m("laterHint"), disabled: busy },
    busy: busy ? m("asking") : null,
  };
}

export type ZoningOriginNote = { kind: "done" | "error"; action: ZoningOriginAction; text: string };

type Timer = (run: () => void, ms: number) => () => void;

const defaultTimer: Timer = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

export interface ZoningOriginOptions {
  send(message: ViewMessage): void;
  nextId(): string;
  /** Something changed for the window to draw; with a note the window says it. */
  changed(note?: ZoningOriginNote): void;
  /** The zoning was switched (here or in another window): the steps of the build mode before cannot be undone. */
  switched(): void;
  timer?: Timer;
}

/** The requests of one window about the origin of the zoning, and what the server said about it. */
export class ZoningOriginRequests {
  private pending: { requestId: string; action: ZoningOriginAction; cancel: () => void; followed: boolean } | null = null;
  private origin: ZoningOrigin | null = null;
  /** The last `switchedAt` the status named; undefined before the first status. */
  private seenSwitch: string | null | undefined = undefined;
  private readonly timer: Timer;

  constructor(private readonly options: ZoningOriginOptions) {
    this.timer = options.timer ?? defaultTimer;
  }

  /** The origin as the last status named it. */
  get current(): ZoningOrigin | null {
    return this.origin;
  }

  /** The action asked for while its answer is out. */
  get asking(): ZoningOriginAction | null {
    return this.pending?.action ?? null;
  }

  /**
   * Adopts the repository's zoning (also the answer "Apply" to a changed one); false while a request is out or the
   * repository brings no other one.
   */
  adopt(): boolean {
    if (this.origin?.differs !== true || this.origin.repositoryEntries === undefined) return false;
    return this.ask("adopt");
  }

  /**
   * Brings a set-aside zoning back: the one set aside at `at` (`setAside` or one of `earlier`), else the newest; false
   * while a request is out or nothing (or nothing at `at`) is set aside.
   */
  back(at?: string): boolean {
    const aside = this.origin?.setAside;
    if (!aside) return false;
    if (at !== undefined && at !== aside.at && !(this.origin?.earlier ?? []).some((p) => p.at === at)) return false;
    return this.ask("back", at);
  }

  /** "Not now" to the changed zoning of the repository; false while a request is out or no question is open. */
  later(): boolean {
    if (!this.origin?.repositoryChanged) return false;
    return this.ask("later");
  }

  private ask(action: ZoningOriginAction, at?: string): boolean {
    if (this.pending) return false;
    const requestId = this.nextId();
    const cancel = this.timer(() => this.timedOut(requestId), ZONING_ORIGIN_TIMEOUT_MS);
    this.pending = { requestId, action, cancel, followed: this.origin?.plan === "repository" };
    this.options.send({ type: "zoning.origin", requestId, action, ...(at !== undefined ? { at } : {}) });
    this.options.changed();
    return true;
  }

  private nextId(): string {
    return this.options.nextId();
  }

  private timedOut(requestId: string): void {
    const p = this.pending;
    if (!p || p.requestId !== requestId) return;
    this.pending = null;
    this.options.changed({ kind: "error", action: p.action, text: m("noAnswer") });
  }

  /** A new status: the origin it names; a switch named by another window clears the way back of the build mode. */
  statusChanged(status: ModelStatus): void {
    // Only a status of a city that stands names the origin; one while loading says nothing about it.
    if (status.state !== "ready") return;
    const origin = zoningOriginOf(status);
    const switchedAt = origin?.switchedAt ?? null;
    const before = this.seenSwitch;
    this.seenSwitch = switchedAt;
    this.origin = origin;
    if (before !== undefined && switchedAt !== null && switchedAt !== before) this.options.switched();
  }

  /** Takes the answers to this window's requests; true if `m` was one. */
  receive(msg: ServerMessage): boolean {
    const p = this.pending;
    if (!p || (msg.type !== "zoning.switched" && msg.type !== "error") || msg.requestId !== p.requestId) return false;
    p.cancel();
    this.pending = null;
    if (msg.type === "error") {
      this.options.changed({ kind: "error", action: p.action, text: serverErrorText(msg) });
      return true;
    }
    this.origin = zoningOriginOf({ state: "ready", solution: null, zoningOrigin: msg.origin }) ?? this.origin;
    // "Not now" switched nothing: the question is gone, the steps of the build mode stay.
    if (msg.action === "later") {
      this.options.changed();
      return true;
    }
    if (this.origin?.switchedAt !== undefined) this.seenSwitch = this.origin.switchedAt;
    this.options.switched();
    const count = entriesText(msg.entries);
    // Back with an own zoning made since: that one is set aside now. Adopted while the city followed the repository: its
    // changed plan, nothing set aside.
    const text = msg.action === "adopt" ? m(p.followed ? "appliedChanged" : "adopted", { count }) : m(msg.origin.setAside ? "broughtBackSwap" : "broughtBack", { count });
    this.options.changed({ kind: "done", action: msg.action, text });
    return true;
  }
}
