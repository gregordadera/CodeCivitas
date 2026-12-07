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
 */

import type { ModelStatus, ServerMessage, ViewMessage, ZoningOrigin } from "@codecivitas/core";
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
  backHint: { en: "Your zoning set aside at {time} ({count}) becomes your own again.", de: "Dein um {time} beiseitegelegter Bebauungsplan ({count}) wird wieder dein eigener." },
  backHintSwap: {
    en: "Your zoning set aside at {time} ({count}) becomes your own again; the one you have now is set aside in its place.",
    de: "Dein um {time} beiseitegelegter Bebauungsplan ({count}) wird wieder dein eigener; der jetzige wird an seiner Stelle beiseitegelegt.",
  },
  question: {
    en: "Adopt the zoning of the repository ({count})? The city is laid out with it; your zoning is set aside in your CodeCivitas home, and “Back to my zoning” brings it back.",
    de: "Den Bebauungsplan des Repositorys übernehmen ({count})? Die Stadt wird damit angelegt; dein Bebauungsplan wird in deinem CodeCivitas-Home beiseitegelegt, und „Zurück zu meinem Plan“ holt ihn zurück.",
  },
  questionReplaces: {
    en: "It takes the place of your zoning set aside at {time}.",
    de: "Er tritt an die Stelle deines um {time} beiseitegelegten Bebauungsplans.",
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
});

/** Without an answer the request counts as lost after this long. */
export const ZONING_ORIGIN_TIMEOUT_MS = 15_000;

export type ZoningOriginAction = "adopt" | "back";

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
  if (aside && typeof aside.at === "string" && !Number.isNaN(Date.parse(aside.at)) && typeof aside.entries === "number") out.setAside = { at: aside.at, entries: aside.entries };
  if (typeof r.switchedAt === "string") out.switchedAt = r.switchedAt;
  return out;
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
  /** "Back to my zoning (14:05)": a zoning of the user's is set aside. */
  back: { label: string; title: string; disabled: boolean } | null;
  /** A request of this window is on its way: said instead of nothing. */
  busy: string | null;
}

/** The line of the bar, or null when the server names no origin (or nothing to say). */
export function zoningOriginLine(origin: ZoningOrigin | null, asking: ZoningOriginAction | null, now: number = Date.now()): ZoningOriginLine | null {
  if (!origin) return null;
  const count = entriesText(origin.repositoryEntries ?? 0);
  let text: string;
  let title: string;
  if (origin.plan === "repository") {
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
  const adopt = origin.plan === "own" && origin.differs === true && origin.repositoryEntries !== undefined ? { label: m("adopt"), title: m("adoptHint"), disabled: busy } : null;
  const aside = origin.setAside;
  const time = aside ? momentText(aside.at, now) : "";
  const back = aside
    ? { label: m("back", { time }), title: m(origin.plan === "own" ? "backHintSwap" : "backHint", { time, count: entriesText(aside.entries) }), disabled: busy }
    : null;
  return { text, title, adopt, back, busy: busy ? m("asking") : null };
}

/** The question before adopting: what happens, and which set-aside zoning it replaces. */
export function adoptQuestion(origin: ZoningOrigin, now: number = Date.now()): { text: string; confirm: string; keep: string } {
  const lines = [m("question", { count: entriesText(origin.repositoryEntries ?? 0) })];
  if (origin.setAside) lines.push(m("questionReplaces", { time: momentText(origin.setAside.at, now) }));
  return { text: lines.join(" "), confirm: m("confirm"), keep: m("keep") };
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
  private pending: { requestId: string; action: ZoningOriginAction; cancel: () => void } | null = null;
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

  /** Adopts the repository's zoning; false while a request is out or the repository brings no other one. */
  adopt(): boolean {
    if (this.origin?.plan !== "own" || this.origin.differs !== true) return false;
    return this.ask("adopt");
  }

  /** Brings the set-aside zoning back; false while a request is out or nothing is set aside. */
  back(): boolean {
    if (!this.origin?.setAside) return false;
    return this.ask("back");
  }

  private ask(action: ZoningOriginAction): boolean {
    if (this.pending) return false;
    const requestId = this.nextId();
    const cancel = this.timer(() => this.timedOut(requestId), ZONING_ORIGIN_TIMEOUT_MS);
    this.pending = { requestId, action, cancel };
    this.options.send({ type: "zoning.origin", requestId, action });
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
    if (this.origin?.switchedAt !== undefined) this.seenSwitch = this.origin.switchedAt;
    this.options.switched();
    const count = entriesText(msg.entries);
    // Back with an own zoning made since: that one is set aside now.
    const text = msg.action === "adopt" ? m("adopted", { count }) : m(msg.origin.setAside ? "broughtBackSwap" : "broughtBack", { count });
    this.options.changed({ kind: "done", action: msg.action, text });
    return true;
  }
}
