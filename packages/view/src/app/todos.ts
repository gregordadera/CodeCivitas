/**
 * The to-do list in the view: types the user remembers for later, what the card and the panel say
 * about them, the pins over the buildings and the sentence for the agent. The server keeps the list; the view shows
 * it and sends the changes. The sentences the user copies for the chat are the user's words: they follow the
 * language of the window; names and the user's own text go in as they are.
 *
 * No DOM here, tested in Node.
 */

import type { TodoItem, TodoKind } from "@codecivitas/core";
import { localTable, messages } from "../i18n/i18n.js";
import { shortName } from "./notes.js";

const m = messages("todos", {
  refactor: { en: "Refactor", de: "Umbauen" },
  review: { en: "Review", de: "Prüfen" },
  test: { en: "Test", de: "Testen" },
  later: { en: "Later", de: "Später" },
  refactorHint: { en: "Change the structure, keep the behaviour", de: "Die Struktur ändern, das Verhalten behalten" },
  reviewHint: { en: "Read it again, with fresh eyes", de: "Noch einmal lesen, mit frischem Blick" },
  testHint: { en: "Write or fix tests for it", de: "Tests dafür schreiben oder reparieren" },
  laterHint: { en: "Come back to it, for whatever reason", de: "Später darauf zurückkommen, aus welchem Grund auch immer" },
  refactorPrompt: { en: "What should change? e.g. Split parsing from validation.", de: "Was soll sich ändern? z. B. Parsen und Prüfen trennen." },
  reviewPrompt: { en: "What to look at? e.g. Error handling on timeouts.", de: "Worauf achten? z. B. Fehlerbehandlung bei Timeouts." },
  testPrompt: { en: "What is missing? e.g. No test for an empty basket.", de: "Was fehlt? z. B. Kein Test für einen leeren Warenkorb." },
  laterPrompt: { en: "Why remember it? (optional)", de: "Warum merken? (optional)" },
  listSentence: {
    en: "Please go through the open entries of my CodeCivitas to-do list (codecivitas_look lists them) and propose how to do each.",
    de: "Bitte geh die offenen Einträge meiner CodeCivitas-Merkliste durch (codecivitas_look listet sie) und schlag für jeden vor, wie er sich erledigen lässt.",
  },
  refactorRequest: { en: "Please refactor {name}.", de: "Bitte baue {name} um." },
  refactorRequestText: { en: "Please refactor {name}: {text}", de: "Bitte baue {name} um: {text}" },
  reviewRequest: { en: "Please review {name}.", de: "Bitte prüfe {name}." },
  reviewRequestText: { en: "Please review {name}: {text}", de: "Bitte prüfe {name}: {text}" },
  testRequest: { en: "Please write tests for {name}.", de: "Bitte schreib Tests für {name}." },
  testRequestText: { en: "Please write tests for {name}: {text}", de: "Bitte schreib Tests für {name}: {text}" },
  laterRequest: { en: "Please look at {name}.", de: "Bitte sieh dir {name} an." },
  laterRequestText: { en: "Please look at {name}: {text}", de: "Bitte sieh dir {name} an: {text}" },
  notInModel: { en: "not in the model now", de: "gerade nicht im Modell" },
});

export const TODO_KIND_NAMES: Record<TodoKind, string> = localTable(() => ({ refactor: m("refactor"), review: m("review"), test: m("test"), later: m("later") }));

/** What each kind means, for the title of its button. */
export const TODO_KIND_HINTS: Record<TodoKind, string> = localTable(() => ({ refactor: m("refactorHint"), review: m("reviewHint"), test: m("testHint"), later: m("laterHint") }));

/**
 * Colour of the pin per kind. Chosen apart from the colours of the lenses and the accent, and each pin carries the
 * letter of its kind too: colour is never the only sign.
 */
export const TODO_COLORS: Record<TodoKind, string> = { refactor: "#8b5cf6", review: "#0ea5e9", test: "#14b8a6", later: "#94a3b8" };

/** What the text field asks, per kind. */
export const TODO_PROMPTS: Record<TodoKind, string> = localTable(() => ({ refactor: m("refactorPrompt"), review: m("reviewPrompt"), test: m("testPrompt"), later: m("laterPrompt") }));

/** The sentence for the whole list, in English as at load (the agent reads the list through `look`). */
export const TODO_LIST_SENTENCE = m("listSentence");

/** The sentence for the whole list in the language of the window: the user pastes it into the chat. */
export function todoListSentence(): string {
  return m("listSentence");
}

/** A request for one entry, to paste into the chat: "Please refactor Shop.Billing.InvoiceService: Split it." */
export function todoRequest(item: TodoItem): string {
  return item.text ? m(`${item.kind}RequestText`, { name: item.name, text: item.text }) : m(`${item.kind}Request`, { name: item.name });
}

/** The entries on one type: open ones first, in the order they were made. */
export function todosOf(list: readonly TodoItem[], target: string): TodoItem[] {
  return list.filter((t) => t.target === target).sort((a, b) => Number(a.done) - Number(b.done) || a.id - b.id);
}

export interface TodoRow {
  item: TodoItem;
  /** "Refactor · InvoiceService" */
  title: string;
  /** The text, or a word on what is missing. */
  detail: string;
  /** The type is in the model now; an entry outlives a rename and then says so. */
  known: boolean;
}

/**
 * Rows of the panel: the open entries in the order they were made (a list to work through), then the done ones,
 * the last ticked first. `kind` keeps one kind; done entries only with `done`.
 */
export function todoRows(list: readonly TodoItem[], known: (id: string) => boolean, filter: { kind?: TodoKind | null; done?: boolean } = {}): TodoRow[] {
  const open = list.filter((t) => !t.done).sort((a, b) => a.id - b.id);
  const done = filter.done ? list.filter((t) => t.done).sort((a, b) => b.changedAt.localeCompare(a.changedAt) || b.id - a.id) : [];
  return [...open, ...done]
    .filter((t) => !filter.kind || t.kind === filter.kind)
    .map((t) => {
      const isKnown = known(t.target);
      return {
        item: t,
        title: `${TODO_KIND_NAMES[t.kind]} · ${shortName(t.name, t.target)}`,
        detail: [t.text, isKnown ? "" : m("notInModel")].filter((x) => x).join(" · "),
        known: isKnown,
      };
    });
}

/** How many entries are open, in all and per kind; for the badge and the filter. */
export function todoCounts(list: readonly TodoItem[]): { open: number; done: number; byKind: Record<TodoKind, number> } {
  const byKind: Record<TodoKind, number> = { refactor: 0, review: 0, test: 0, later: 0 };
  let open = 0;
  for (const t of list) {
    if (t.done) continue;
    open++;
    byKind[t.kind]++;
  }
  return { open, done: list.length - open, byKind };
}

/** A pin over a building with open entries: the kinds in the order of `TODO_KIND_NAMES`, and how many there are. */
export interface TodoPin {
  target: string;
  kinds: TodoKind[];
  count: number;
  /** For the title of the pin: one line per entry. */
  lines: string[];
}

export function todoPins(list: readonly TodoItem[]): TodoPin[] {
  const order = Object.keys(TODO_KIND_NAMES) as TodoKind[];
  const pins = new Map<string, TodoPin>();
  for (const t of list) {
    if (t.done) continue;
    let pin = pins.get(t.target);
    if (!pin) pins.set(t.target, (pin = { target: t.target, kinds: [], count: 0, lines: [] }));
    pin.count++;
    if (!pin.kinds.includes(t.kind)) pin.kinds.push(t.kind);
    pin.lines.push(`${TODO_KIND_NAMES[t.kind]}${t.text ? `: ${t.text}` : ""}`);
  }
  for (const pin of pins.values()) pin.kinds.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...pins.values()];
}
