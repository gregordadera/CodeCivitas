/**
 * Whether the city folds its pure data types (interfaces, type aliases, enums without code) into the building of their
 * file (`konzept/19`, B0e), a setting of the solution. Pure logic without DOM: the request to the server, its answer and
 * the words of the panel Settings.
 *
 * Decisions, as for the layer direction (`layer-style.ts`):
 *
 * - **The server's value is shown** (`ModelStatus.dataTypes.folded`); a pick sends `fold` and waits for a status that
 *   names it, or for the new city. One request at a time; after `FOLD_TIMEOUT_MS` without an answer the choice is free
 *   again (an older server drops the message).
 * - **Only where there is something to fold**: the section shows while the status names data types, so never for a
 *   C# solution. Folded is the default, so a large repository of TypeScript is a city and not a carpet of small houses.
 * - Folded types stay findable: the search lists them by name, a click selects them in the building of their file.
 */

import type { ModelStatus, ServerMessage, ViewMessage } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";

const m = messages("fold.choice", {
  section: { en: "Data types", de: "Datentypen" },
  folded: { en: "In the building of their file", de: "Im Gebäude ihrer Datei" },
  foldedLine: {
    en: "Interfaces, type aliases and enums without code stand in the building of their file, whose card lists them. Search finds them by name.",
    de: "Interfaces, Typ-Aliase und Enums ohne Code stehen im Gebäude ihrer Datei, dessen Karte sie auflistet. Die Suche findet sie mit Namen.",
  },
  own: { en: "Buildings of their own", de: "Eigene Gebäude" },
  ownLine: {
    en: "Every interface, type alias and enum stands on its own lot, as a class does. Relations lead to the exact type.",
    de: "Jedes Interface, jeder Typ-Alias und jeder Enum steht auf eigenem Grund wie eine Klasse. Relationen führen zum genauen Typ.",
  },
  intro: {
    en: {
      one: "{count} data type of this city has no code. It holds for this solution, in every window and for your agent; each way keeps its own city plan.",
      other: "{count} data types of this city have no code. It holds for this solution, in every window and for your agent; each way keeps its own city plan.",
    },
    de: {
      one: "{count} Datentyp dieser Stadt hat keinen Code. Das gilt für diese Solution, in jedem Fenster und für deinen Agenten; jede Art behält ihren eigenen Stadtplan.",
      other: "{count} Datentypen dieser Stadt haben keinen Code. Das gilt für diese Solution, in jedem Fenster und für deinen Agenten; jede Art behält ihren eigenen Stadtplan.",
    },
  },
  asking: { en: "The city is laid out again …", de: "Die Stadt wird neu angelegt …" },
  noAnswer: { en: "No answer from the server; the city stays as it is.", de: "Keine Antwort vom Server; die Stadt bleibt, wie sie ist." },
  refused: { en: "The server keeps the city as it is: {message}", de: "Der Server lässt die Stadt, wie sie ist: {message}" },
});

/** How long the window waits for the answer of `fold` before it offers the choice again. */
export const FOLD_TIMEOUT_MS = 20_000;

type Timer = (run: () => void, ms: number) => () => void;
const defaultTimer: Timer = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

export class FoldRequests {
  private pending: { requestId: string; fold: boolean; cancel: () => void } | null = null;
  /** What the last request ended with, for the panel; null while there is nothing to say. */
  note: string | null = null;

  constructor(
    private readonly send: (m: ViewMessage) => void,
    private readonly nextId: () => string,
    private readonly changed: () => void,
    private readonly timer: Timer = defaultTimer,
  ) {}

  /** The state asked for while its answer is out; null otherwise. */
  get asking(): boolean | null {
    return this.pending?.fold ?? null;
  }

  /** The user picked a state. Sends `fold` unless one is on its way or the server shows that state already. */
  choose(fold: boolean, status: ModelStatus): boolean {
    if (this.pending || !status.dataTypes || status.dataTypes.folded === fold) return false;
    const requestId = this.nextId();
    const cancel = this.timer(() => this.timedOut(requestId), FOLD_TIMEOUT_MS);
    this.pending = { requestId, fold, cancel };
    this.note = null;
    this.send({ type: "fold", requestId, fold });
    this.changed();
    return true;
  }

  /** A new status: one that names the state asked for answers the request. */
  statusChanged(status: ModelStatus): void {
    const p = this.pending;
    if (!p || status.dataTypes?.folded !== p.fold) return;
    p.cancel();
    this.pending = null;
    this.changed();
  }

  /** Takes a refusal of the request; true if `msg` was one. */
  receive(msg: ServerMessage): boolean {
    const p = this.pending;
    if (!p || msg.type !== "error" || msg.requestId !== p.requestId) return false;
    p.cancel();
    this.pending = null;
    this.note = m("refused", { message: msg.message });
    this.changed();
    return true;
  }

  /** Stops waiting (the window closes, or the connection is new). */
  reset(): void {
    this.pending?.cancel();
    this.pending = null;
  }

  private timedOut(requestId: string): void {
    if (this.pending?.requestId !== requestId) return;
    this.pending = null;
    this.note = m("noAnswer");
    this.changed();
  }
}

/** The section of the panel Settings, or null when the city has no data types to fold. */
export function foldSection(status: ModelStatus, requests: Pick<FoldRequests, "asking" | "note">): { title: string; intro: string; options: { fold: boolean; label: string; line: string; on: boolean; disabled: boolean }[]; note: string | null } | null {
  const types = status.dataTypes;
  if (!types) return null;
  const asking = requests.asking;
  const option = (fold: boolean) => ({ fold, label: m(fold ? "folded" : "own"), line: m(fold ? "foldedLine" : "ownLine"), on: types.folded === fold, disabled: asking !== null });
  return {
    title: m("section"),
    intro: m("intro", { count: types.count }),
    options: [option(true), option(false)],
    note: asking !== null ? m("asking") : requests.note,
  };
}
