/**
 * The landscape of the solution: which scenery the land between the cities is shown as (`Scenery` of core), chosen by
 * the user. Pure logic without DOM or three.js: where the choice is kept, the request to the server, its answer, the
 * note that offers the choice when a solution is opened for the first time, and the words of the window.
 *
 * Decisions:
 *
 * - **A city keeps its landscape.** The choice belongs to the solution: the server keeps it with the settings of the
 *   solution and names it in every status (`ModelStatus.scenery`), so every window, a tour, a postcard and a screenshot
 *   of the same solution show the same land, today and after a restart.
 * - **The server's value is shown, never the window's own pick**, as with the layer direction: a pick sends `scenery`
 *   and waits for a status that names it. One request at a time; an older server does not answer, and after
 *   `SCENERY_TIMEOUT_MS` the window says so and stops offering.
 * - **Where nothing is saved** (the demo in the browser, the practice city) the choice is a setting of this browser,
 *   kept in a cookie like the appearance, and applies at once.
 * - **Nobody chose yet:** the default scenery shows, and a note offers the others once the city stands. Any answer,
 *   also "keep it", is a choice. The note shows once per browser (`SCENERY_NOTICE_KEY`, like the note about motion):
 *   not again in a later window, for no solution; a solution that has a choice counts as seen.
 * - **Only the picture changes.** The window tells the renderer and draws its legend, key and mini map again. No
 *   message asks for a layout, and none comes back.
 */

import { DEFAULT_SCENERY, isScenery, SCENERIES, type ModelStatus, type Scenery, type ServerMessage, type ViewMessage } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { sceneryLine, sceneryName } from "../i18n/core/landscape.js";

const m = messages("scenery", {
  section: { en: "Landscape", de: "Landschaft" },
  intro: {
    en: "How the land between the cities looks. Every landscape means the same: a belt around each city, water around each folder, mountains at the border, the coast with the harbour. It holds for this solution, in every window and for your agent.",
    de: "Wie das Land zwischen den Städten aussieht. Jede Landschaft bedeutet dasselbe: ein Gürtel um jede Stadt, Wasser um jeden Ordner, Berge an der Grenze, die Küste mit dem Hafen. Das gilt für diese Solution, in jedem Fenster und für deinen Agenten.",
  },
  introLocal: {
    en: "How the land between the cities looks. Every landscape means the same: a belt around each city, water around each folder, mountains at the border, the coast with the harbour. It holds for this browser.",
    de: "Wie das Land zwischen den Städten aussieht. Jede Landschaft bedeutet dasselbe: ein Gürtel um jede Stadt, Wasser um jeden Ordner, Berge an der Grenze, die Küste mit dem Hafen. Das gilt für diesen Browser.",
  },
  asking: { en: "Changing the landscape …", de: "Landschaft wird gewechselt …" },
  noModel: { en: "Open a solution first: the landscape belongs to a solution.", de: "Öffne zuerst eine Solution: Die Landschaft gehört zu einer Solution." },
  unsupported: {
    en: "This server does not know the choice of a landscape yet; it shows {name}.",
    de: "Dieser Server kennt die Wahl der Landschaft noch nicht; er zeigt {name}.",
  },
  done: { en: "Landscape: {name}. Settings offers the others.", de: "Landschaft: {name}. Die Einstellungen bieten die anderen." },
  invalid: { en: "The server does not know this landscape; it stays {name}.", de: "Der Server kennt diese Landschaft nicht; sie bleibt {name}." },
  refusedNoModel: { en: "There is no solution to choose a landscape for.", de: "Es gibt keine Solution, für die sich eine Landschaft wählen ließe." },
  failed: { en: "The landscape could not be changed; it stays {name}. ({message})", de: "Die Landschaft ließ sich nicht wechseln; sie bleibt {name}. ({message})" },
  noAnswer: {
    en: "The server did not answer; it may be older and not know the choice of a landscape yet. It stays {name}.",
    de: "Der Server hat nicht geantwortet; vielleicht ist er älter und kennt die Wahl der Landschaft noch nicht. Sie bleibt {name}.",
  },
  noticeTitle: { en: "Choose a landscape", de: "Wähle eine Landschaft" },
  noticeWhy: {
    en: "The land between the cities can look different. Every landscape means the same, and the city stays as it is.",
    de: "Das Land zwischen den Städten kann anders aussehen. Jede Landschaft bedeutet dasselbe, und die Stadt bleibt, wie sie ist.",
  },
  noticeWhere: { en: "You can change it any time under Settings.", de: "Unter Einstellungen lässt es sich jederzeit ändern." },
  keep: { en: "Keep {name}", de: "{name} behalten" },
  keepHint: { en: "The landscape of this solution stays as it is; this note does not come back in this browser.", de: "Die Landschaft dieser Solution bleibt, wie sie ist; dieser Hinweis kommt in diesem Browser nicht wieder." },
  keepHintLocal: { en: "The landscape stays as it is; this note does not come back in this browser.", de: "Die Landschaft bleibt, wie sie ist; dieser Hinweis kommt in diesem Browser nicht wieder." },
  pickHint: { en: "{name}: {line}", de: "{name}: {line}" },
});

/** Cookie that remembers the scenery where the host keeps nothing (the demo). */
export const SCENERY_COOKIE = "codecivitas_scenery";

/** Without a status that names the scenery asked for, the request counts as unanswered after this long. */
export const SCENERY_TIMEOUT_MS = 10_000;

/** view → server: set the scenery of the solution shown. */
export type SceneryMessage = Extract<ViewMessage, { type: "scenery" }>;

/** The scenery the server names; null when nobody chose one, from an older server, and for a value unknown here. */
export function sceneryOfStatus(status: ModelStatus): Scenery | null {
  const scenery: unknown = status.scenery;
  return isScenery(scenery) ? scenery : null;
}

export type SceneryNote =
  | { kind: "set"; scenery: Scenery; text: string }
  | { kind: "refused"; scenery: Scenery; code: string; text: string }
  | { kind: "noAnswer"; scenery: Scenery; text: string };

/** Where the choice is kept in a browser whose host keeps nothing; `cookieStorage` in the browser. */
export interface SceneryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type Timer = (run: () => void, ms: number) => () => void;

const defaultTimer: Timer = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

export interface SceneryChoiceOptions {
  send(message: ViewMessage): void;
  nextId(): string;
  /** The scenery that applies changed: the renderer and the window follow. */
  apply(scenery: Scenery): void;
  /** Something changed for the window to draw; `scenery` when it was the scenery itself, a note to say. */
  changed(what: { scenery: boolean; note?: SceneryNote }): void;
  /** The host keeps nothing (`HostLimits` lacks "save"): the choice is kept in this browser. */
  local?: boolean;
  storage?: SceneryStorage | null;
  timer?: Timer;
}

export class SceneryChoice {
  private current: Scenery = DEFAULT_SCENERY;
  private made = false;
  private ready = false;
  private unanswered = false;
  private pending: { requestId: string; scenery: Scenery; cancel: () => void } | null = null;
  private readonly local: boolean;
  private readonly timer: Timer;

  constructor(private readonly options: SceneryChoiceOptions) {
    this.local = options.local === true;
    this.timer = options.timer ?? defaultTimer;
    if (!this.local) return;
    const stored = read(options.storage ?? null);
    if (!isScenery(stored)) return;
    this.made = true;
    if (stored !== this.current) {
      this.current = stored;
      options.apply(stored);
    }
  }

  /** The scenery that applies. */
  get scenery(): Scenery {
    return this.current;
  }

  /** Somebody chose a scenery for this solution (or, where nothing is saved, for this browser). */
  get chosen(): boolean {
    return this.made;
  }

  /** The scenery asked for while its answer is out; null otherwise. */
  get asking(): Scenery | null {
    return this.pending?.scenery ?? null;
  }

  /** The choice can be made now: a solution is shown and the host takes it. */
  get offerable(): boolean {
    return this.local || (this.ready && !this.unanswered);
  }

  /** The server did not answer a choice: it is older and shows the default scenery. */
  get unsupported(): boolean {
    return this.unanswered;
  }

  /** Kept in this browser instead of with the solution. */
  get keptHere(): boolean {
    return this.local;
  }

  /**
   * The user picked a scenery, also the one that applies ("keep it" is a choice). True when taken: kept here at once
   * where the host keeps nothing, else sent to the server unless a request is on its way or it holds that choice.
   */
  choose(scenery: Scenery): boolean {
    if (this.local) {
      const changed = scenery !== this.current;
      if (!changed && this.made) return false;
      this.made = true;
      this.current = scenery;
      try {
        this.options.storage?.setItem(SCENERY_COOKIE, scenery);
      } catch {
        // No place to remember it (cookies are off): the choice holds for this window.
      }
      if (changed) this.options.apply(scenery);
      this.options.changed({ scenery: changed, note: { kind: "set", scenery, text: m("done", { name: sceneryName(scenery) }) } });
      return true;
    }
    if (this.pending || !this.ready || (this.made && scenery === this.current)) return false;
    const requestId = this.options.nextId();
    const cancel = this.timer(() => this.timedOut(requestId), SCENERY_TIMEOUT_MS);
    this.pending = { requestId, scenery, cancel };
    const message: SceneryMessage = { type: "scenery", requestId, scenery };
    this.options.send(message);
    this.options.changed({ scenery: false });
    return true;
  }

  /** A new status: the scenery it names applies; one that names the scenery asked for answers the request. */
  statusChanged(status: ModelStatus): void {
    if (this.local) return;
    this.ready = status.state === "ready";
    const named = sceneryOfStatus(status);
    // While a model loads the status may not name the scenery: the land stays as it is until the status is ready.
    const next = named ?? (this.ready ? DEFAULT_SCENERY : this.current);
    const changed = next !== this.current;
    const madeBefore = this.made;
    // A status before the model is there says nothing about a choice that was made.
    this.made = named !== null || (this.made && !this.ready);
    if (named !== null) this.unanswered = false;
    this.current = next;
    if (changed) this.options.apply(next);
    const p = this.pending;
    if (p && named === p.scenery) {
      p.cancel();
      this.pending = null;
      return this.options.changed({ scenery: changed, note: { kind: "set", scenery: p.scenery, text: m("done", { name: sceneryName(p.scenery) }) } });
    }
    if (changed || madeBefore !== this.made) this.options.changed({ scenery: changed });
  }

  /** Takes a refusal of the request; true if `msg` was one. */
  receive(msg: ServerMessage): boolean {
    const p = this.pending;
    if (!p || msg.type !== "error" || msg.requestId !== p.requestId) return false;
    p.cancel();
    this.pending = null;
    const name = sceneryName(this.current);
    const text = msg.code === "invalid" ? m("invalid", { name }) : msg.code === "no-model" ? m("refusedNoModel") : m("failed", { name, message: msg.message });
    this.options.changed({ scenery: false, note: { kind: "refused", scenery: p.scenery, code: msg.code, text } });
    return true;
  }

  /** Stops waiting (the window closes, or the connection is new). */
  reset(): void {
    this.pending?.cancel();
    this.pending = null;
  }

  private timedOut(requestId: string): void {
    const p = this.pending;
    if (!p || p.requestId !== requestId) return;
    this.pending = null;
    this.unanswered = true;
    this.options.changed({ scenery: false, note: { kind: "noAnswer", scenery: p.scenery, text: m("noAnswer", { name: sceneryName(this.current) }) } });
  }
}

function read(storage: SceneryStorage | null): string | null {
  return readKey(storage, SCENERY_COOKIE);
}

function readKey(storage: SceneryStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

// --- words -------------------------------------------------------------------------------------------------------

export interface SceneryOption {
  scenery: Scenery;
  /** "Winter". */
  label: string;
  /** What it looks like, in one line. */
  line: string;
  /** It applies now. */
  on: boolean;
  disabled: boolean;
}

type ChoiceState = Pick<SceneryChoice, "scenery" | "asking" | "offerable" | "unsupported" | "keptHere">;

/** The section in the panel Settings: what the landscape is, the sceneries, and what is in the way of a choice. */
export function scenerySection(choice: ChoiceState): { title: string; intro: string; options: SceneryOption[]; note: string | null } {
  const locked = choice.asking !== null || !choice.offerable;
  const options = SCENERIES.map((scenery) => ({ scenery, label: sceneryName(scenery), line: sceneryLine(scenery), on: scenery === choice.scenery, disabled: locked }));
  const note = choice.asking !== null ? m("asking") : choice.unsupported ? m("unsupported", { name: sceneryName(choice.scenery) }) : !choice.offerable ? m("noModel") : null;
  return { title: m("section"), intro: choice.keptHere ? m("introLocal") : m("intro"), options, note };
}

/** "Landscape", the name of the setting. */
export const sceneryWord = (): string => m("section");

export interface SceneryNoticeView {
  title: string;
  why: string;
  where: string;
  /** The sceneries to pick from, the one that applies first: picking it keeps it. */
  options: { scenery: Scenery; label: string; title: string; keeps: boolean }[];
}

/** What the note says that offers the choice; `local` where the choice is kept in this browser, not with the solution. */
export function sceneryNoticeView(current: Scenery, local = false): SceneryNoticeView {
  const others = SCENERIES.filter((s) => s !== current);
  return {
    title: m("noticeTitle"),
    why: m("noticeWhy"),
    where: m("noticeWhere"),
    options: [
      { scenery: current, label: m("keep", { name: sceneryName(current) }), title: m(local ? "keepHintLocal" : "keepHint"), keeps: true },
      ...others.map((scenery) => ({ scenery, label: sceneryName(scenery), title: m("pickHint", { name: sceneryName(scenery), line: sceneryLine(scenery) }), keeps: false })),
    ],
  };
}

/** Set once the note that offers the choice has been shown, or a solution with a choice was seen; it does not come back. */
export const SCENERY_NOTICE_KEY = "codecivitas_scenery_notice";

/**
 * Whether the note shows that offers the choice. It is due while a choice can be made and nobody made one. `update`
 * takes whether something else has the stage (the first flight, the card after it, a tour, another note): the note
 * waits for it and steps aside for it later. `dismiss` puts it away for this window without a choice.
 *
 * Once per browser, like the note about motion: the first time it is due and nothing stands in front, it opens and is
 * remembered in `storage` (`SCENERY_NOTICE_KEY`), so no later window offers it again, for no solution; in this window
 * it stays until it is answered. A solution that has a choice counts as seen too: whoever answered the note for it
 * does not get it again for the next one. Without `storage` it is due in every window, as long as nobody chose.
 */
export class SceneryNotice {
  private opened = false;
  private closed = false;
  private visible = false;
  private remembered = false;

  constructor(
    private readonly choice: Pick<SceneryChoice, "chosen" | "offerable" | "asking">,
    private readonly storage: SceneryStorage | null = null,
  ) {}

  get shown(): boolean {
    return this.visible;
  }

  /** Returns whether the note shows now. */
  update(blocked: boolean): boolean {
    if (this.choice.offerable && this.choice.chosen) this.remember();
    const due = this.choice.offerable && !this.choice.chosen && !this.closed;
    if (due && !this.opened && !blocked) {
      if (this.storage && readKey(this.storage, SCENERY_NOTICE_KEY)) this.closed = true;
      else {
        this.opened = true;
        this.remember();
      }
    }
    this.visible = due && !this.closed && !blocked;
    return this.visible;
  }

  private remember(): void {
    if (this.remembered || !this.storage) return;
    this.remembered = true;
    try {
      this.storage.setItem(SCENERY_NOTICE_KEY, "1");
    } catch {
      // Storage blocked: the note shows once for this window.
    }
  }

  dismiss(): void {
    this.closed = true;
    this.visible = false;
  }
}
