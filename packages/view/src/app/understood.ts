/**
 * "What do I know already?" in the window: the user marks a type as understood (card, tour station, palette), the
 * mark lapses when the code changes, and the switch in the panel Lenses lights what is not marked yet. The server
 * judges the marks (`core/understanding.ts`); this module says them in words and colours.
 *
 * Decisions:
 * - **A switch of the overview, not a lens.** It recolours the city only while the overview lens is on, is a choice of
 *   this window (neither scene nor bookmark nor the agent knows it), and every other lens ends it.
 * - **Not knowing something is no fault.** Unmarked buildings glow soft white (the white spots); nothing is red or
 *   amber, no word says "missing" or "only".
 * - **No game:** no counts of what is marked, no share, no bar, no rank.
 * - **Never "unchanged" without a comparison:** a mark that cannot be checked says so, with the reason.
 *
 * No DOM here, tested in Node.
 */

import {
  Flag,
  NodeKind,
  type CityPackage,
  type TourSymbol,
  type UncheckedReason,
  type UnderstoodMessage,
  type UnderstoodType,
} from "@codecivitas/core";
import { localeTag, messages } from "../i18n/i18n.js";
import type { LegendItem } from "../ui/panels.js";
import { NodeState } from "../render/types.js";
import type { RelationPaint } from "./relations.js";

const m = messages("understood", {
  mark: { en: "I understand this", de: "Das habe ich verstanden" },
  markTitle: {
    en: "Remember that you understand this type. The mark lapses when its code changes. Only you can set it, not the agent.",
    de: "Merken, dass du diesen Typ verstanden hast. Der Vermerk verfällt, wenn sich sein Code ändert. Nur du kannst ihn setzen, nicht der Agent.",
  },
  again: { en: "Understood again", de: "Wieder verstanden" },
  againTitle: { en: "You know the code as it is now: mark this state.", de: "Du kennst den Code, wie er jetzt ist: diesen Stand vermerken." },
  remove: { en: "Remove mark", de: "Vermerk entfernen" },
  removeTitle: { en: "Take the mark away. Undo brings it back.", de: "Den Vermerk wegnehmen. „Rückgängig“ holt ihn zurück." },
  undo: { en: "Undo", de: "Rückgängig" },
  undoTitle: { en: "Take back your last change of this mark", de: "Deine letzte Änderung an diesem Vermerk zurücknehmen" },
  understood: { en: "Understood on {date}. By the last analysis the code is unchanged since.", de: "Verstanden am {date}. Laut letzter Analyse ist der Code seither unverändert." },
  changed: { en: "Changed since you understood it on {date}.", de: "Seitdem geändert (verstanden am {date})." },
  unchecked: { en: "Understood on {date}. Whether the code changed since cannot be told.", de: "Verstanden am {date}. Ob sich der Code seither geändert hat, ist nicht feststellbar." },
  whyNoHashThen: { en: "When you marked it, the analysis carried no fingerprint of this type.", de: "Als du es vermerkt hast, hatte die Analyse keine Prüfsumme dieses Typs." },
  whyNoHashNow: {
    en: "This analysis carries no fingerprint of this type (an older AICB, or a model without them).",
    de: "Diese Analyse hat keine Prüfsumme dieses Typs (ältere AICB-Version oder ein Modell ohne Prüfsummen).",
  },
  whyVersion: { en: "The analyser compares code differently now (another fingerprint version).", de: "Das Analysewerkzeug vergleicht Code jetzt anders (andere Version der Prüfsummen)." },
  pending: {
    en: "Source files changed after this analysis: the next analysis may still change this.",
    de: "Nach dieser Analyse wurden Quelldateien geändert: Die nächste Analyse kann das noch ändern.",
  },
  moved: {
    en: "The code of this type changed with a new analysis while you had it open. Look at it again before you mark it.",
    de: "Der Code dieses Typs hat sich mit einer neuen Analyse geändert, während du ihn offen hattest. Vor dem Vermerken noch einmal ansehen.",
  },
  readOnly: { en: "The marks were written by a newer CodeCivitas and cannot be changed here.", de: "Die Vermerke stammen von einem neueren CodeCivitas und lassen sich hier nicht ändern." },
  notCheckable: {
    en: "This analysis carries no fingerprints: a mark made now cannot tell later whether the code changed.",
    de: "Diese Analyse hat keine Prüfsummen: Ein jetzt gesetzter Vermerk kann später nicht sagen, ob sich der Code geändert hat.",
  },
  marked: { en: "Marked as understood: {name}", de: "Als verstanden vermerkt: {name}" },
  removed: { en: "Mark removed: {name}", de: "Vermerk entfernt: {name}" },
  undone: { en: "Taken back: {name}", de: "Zurückgenommen: {name}" },
  switchLabel: { en: "What I know", de: "Was ich kenne" },
  switchQuestion: { en: "What have I not marked yet?", de: "Was habe ich noch nicht vermerkt?" },
  switchTitle: {
    en: "Lights the buildings you have not marked as understood, and those that changed since. Only on this screen; the agent does not switch it.",
    de: "Lässt die Gebäude leuchten, die du nicht als verstanden vermerkt hast, und die seitdem geänderten. Gilt nur für diesen Bildschirm; der Agent schaltet es nicht.",
  },
  switchHint: {
    en: "Mark a building on its card (“I understand this”). The mark lapses when its code changes.",
    de: "Vermerke ein Gebäude auf seiner Karte („Das habe ich verstanden“). Der Vermerk verfällt, wenn sich sein Code ändert.",
  },
  command: { en: "What do I know already? Light what is not marked", de: "Was kenne ich schon? Nicht Vermerktes leuchten lassen" },
  commandOff: { en: "Leave “What I know”", de: "„Was ich kenne“ ausblenden" },
  chip: { en: "What I know", de: "Was ich kenne" },
  chipQuestion: { en: "What do I know already?", de: "Was kenne ich schon?" },
  chipOff: { en: "Show the city as before", de: "Die Stadt wieder wie vorher zeigen" },
  legendNone: { en: "nothing marked yet: “I understand this” on a building's card", de: "noch nichts vermerkt: „Das habe ich verstanden“ auf der Karte eines Gebäudes" },
  legendUnmarked: { en: "bright: not marked yet", de: "hell: noch nicht vermerkt" },
  legendUnderstood: { en: "dark: understood, unchanged", de: "dunkel: verstanden, unverändert" },
  legendChanged: { en: "violet, hatched: changed since you understood it", de: "violett schraffiert: seit dem Verstehen geändert" },
  legendUnchecked: { en: "dotted: understood, change cannot be told", de: "gepunktet: verstanden, Änderung nicht feststellbar" },
  legendGenerated: { en: "faded: generated code, left out", de: "blass: generierter Code, bleibt außen vor" },
  legendMissing: {
    en: { one: "{count} mark is for a type not in this analysis; it is kept", other: "{count} marks are for types not in this analysis; they are kept" },
    de: { one: "{count} Vermerk gehört zu einem Typ, der nicht in dieser Analyse ist; er bleibt erhalten", other: "{count} Vermerke gehören zu Typen, die nicht in dieser Analyse sind; sie bleiben erhalten" },
  },
  tourOne: { en: "I understand {name}", de: "{name} habe ich verstanden" },
  tourOneMarked: { en: "✓ {name} understood", de: "✓ {name} verstanden" },
  tourOneChanged: { en: "{name}: changed, understood again", de: "{name}: geändert, wieder verstanden" },
  tourMany: { en: "Understood …", de: "Verstanden …" },
  tourMenu: { en: "Mark as understood", de: "Als verstanden vermerken" },
  tourTitle: { en: "Mark types of this station as understood, one by one. The tour goes on.", de: "Typen dieser Station einzeln als verstanden vermerken. Die Tour läuft weiter." },
  itemMark: { en: "{name}: I understand this", de: "{name}: Das habe ich verstanden" },
  itemRemove: { en: "{name}: remove mark", de: "{name}: Vermerk entfernen" },
  itemAgain: { en: "{name}: understood again (changed since)", de: "{name}: wieder verstanden (seitdem geändert)" },
  itemUndo: { en: "{name}: undo", de: "{name}: rückgängig" },
  outdated: { en: "A new analysis arrived just now: nothing was marked. Look at the type again.", de: "Gerade kam eine neue Analyse: Nichts wurde vermerkt. Sieh dir den Typ noch einmal an." },
  forbidden: { en: "Only the CodeCivitas window can mark types.", de: "Nur das CodeCivitas-Fenster kann Typen vermerken." },
  offline: { en: "No connection to the server: nothing was marked.", de: "Keine Verbindung zum Server: Nichts wurde vermerkt." },
});

export const UNDERSTOOD_COMMANDS = { show: () => m("command"), hide: () => m("commandOff") };

/** What the window says about a refusal of the server; null for any other error. */
export function understoodRefusal(code: string, message: string): string | null {
  if (code === "understood-outdated") return m("outdated");
  if (code === "understood-forbidden") return m("forbidden");
  return code === "understood-refused" ? message : null;
}
export const understoodWords = () => ({
  offline: m("offline"),
  switchLabel: m("switchLabel"),
  switchQuestion: m("switchQuestion"),
  switchTitle: m("switchTitle"),
  switchHint: m("switchHint"),
  chip: m("chip"),
  chipQuestion: m("chipQuestion"),
  chipOff: m("chipOff"),
});

/** What the window holds of the marks: the last `understood` message. Null: the server does not send them. */
export interface Understood {
  basis: number;
  types: ReadonlyMap<string, UnderstoodType>;
  missing: number;
  undo: ReadonlySet<string>;
  readOnly: boolean;
}

export function readUnderstood(message: UnderstoodMessage): Understood {
  return {
    basis: message.basis,
    types: new Map(message.types.map((t) => [t.id, t])),
    missing: message.missing,
    undo: new Set(message.undo),
    readOnly: message.readOnly === true,
  };
}

/**
 * Whether the code of the one selected type changed while it stayed selected: a new analysis arrived under the reader's
 * hands. A mark would then cover code that may not have been read.
 */
export class Reading {
  private id: string | null = null;
  private fingerprint: string | null = null;
  private changed = false;

  /** Another selection starts over. */
  select(id: string | null): void {
    if (id === this.id) return;
    this.id = id;
    this.fingerprint = null;
    this.changed = false;
  }

  /** The type got another ID (renamed or moved with a new analysis) and stays selected. */
  follow(next: (id: string) => string | undefined): void {
    if (this.id !== null) this.id = next(this.id) ?? this.id;
  }

  /** The fingerprint of the details that arrived for a type. True when the answer of `moved` changed. */
  details(id: string, fingerprint: string | undefined): boolean {
    if (id !== this.id || fingerprint === undefined) return false;
    const was = this.changed;
    // Fingerprints of another version ("<version>:<hash>") do not compare: no word of a change then.
    const version = (f: string) => f.slice(0, f.indexOf(":"));
    if (this.fingerprint !== null && version(this.fingerprint) === version(fingerprint) && this.fingerprint !== fingerprint) this.changed = true;
    this.fingerprint = fingerprint;
    return was !== this.changed;
  }

  /** The user said something about this state of the code: the warning has done its work. */
  seen(id: string): void {
    if (id === this.id) this.changed = false;
  }

  moved(id: string): boolean {
    return this.changed && id === this.id;
  }
}

// --- the city ----------------------------------------------------------------------------------------------------

export const UNDERSTOOD_COLORS = {
  unmarked: "#c3cedd",
  understood: "#46597a",
  changed: "#c58ad9",
} as const;

/** Colours and states of the switch "What I know": dusk, the unmarked buildings glow. */
export function paintUnderstood(city: CityPackage | null, data: Understood, indexOf: (id: string) => number | undefined): RelationPaint {
  const paint: RelationPaint = { mode: "off", daylight: "dusk", states: null, colors: null, palette: undefined, arcs: [], labels: [], incoming: 0, outgoing: 0, truncated: false };
  if (!city || city.stage !== "full") return { ...paint, daylight: "day" };
  const n = city.nodeCount;
  const base = city.palette.length;
  const palette = [...city.palette, UNDERSTOOD_COLORS.unmarked, UNDERSTOOD_COLORS.understood, UNDERSTOOD_COLORS.changed];
  const [unmarked, understood, changed] = [base, base + 1, base + 2];
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    if (city.flags[i]! & Flag.Generated) {
      states[i] = NodeState.Dimmed;
      continue;
    }
    colors[i] = unmarked;
    states[i] = NodeState.Highlighted;
  }
  for (const t of data.types.values()) {
    const i = indexOf(t.id);
    if (i === undefined || city.kind[i] !== NodeKind.Building) continue;
    if (t.state === "changed") {
      colors[i] = changed;
      states[i] = NodeState.Highlighted | NodeState.Hatched;
    } else {
      colors[i] = understood;
      states[i] = t.state === "unchecked" ? NodeState.Dotted : 0;
    }
  }
  return { ...paint, states, colors, palette };
}

export function understoodLegend(city: CityPackage | null, data: Understood): LegendItem[] {
  const items: LegendItem[] = [{ swatch: "box", color: UNDERSTOOD_COLORS.unmarked, text: m("legendUnmarked") }];
  const states = new Set([...data.types.values()].map((t) => t.state));
  items.push({ swatch: "box", color: UNDERSTOOD_COLORS.understood, text: m("legendUnderstood") });
  if (states.has("changed")) items.push({ swatch: "hatch", color: UNDERSTOOD_COLORS.changed, text: m("legendChanged") });
  if (states.has("unchecked")) items.push({ swatch: "dots", color: UNDERSTOOD_COLORS.understood, text: m("legendUnchecked") });
  if (city && city.flags.some((f, i) => i > 0 && city.kind[i] === NodeKind.Building && (f & Flag.Generated) !== 0)) items.push({ swatch: "none", text: m("legendGenerated") });
  if (data.missing > 0) items.push({ swatch: "none", text: m("legendMissing", { count: data.missing }) });
  if (data.types.size === 0) items.unshift({ swatch: "none", text: m("legendNone") });
  return items;
}

// --- the card ----------------------------------------------------------------------------------------------------

export type UnderstoodAction = "mark" | "remove" | "undo";

export interface UnderstoodButton {
  action: UnderstoodAction;
  label: string;
  title: string;
}

export interface UnderstoodCard {
  /** What the mark says; null without a mark. */
  text: string | null;
  state: UnderstoodType["state"] | "unmarked";
  /** Reason, warnings: smaller lines below. */
  notes: string[];
  buttons: UnderstoodButton[];
}

const WHY: Record<UncheckedReason, () => string> = {
  "no-hash-then": () => m("whyNoHashThen"),
  "no-hash-now": () => m("whyNoHashNow"),
  version: () => m("whyVersion"),
};

const date = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "?" : new Intl.DateTimeFormat(localeTag(), { dateStyle: "medium" }).format(t);
};

export interface CardContext {
  /** Source files changed after the analysis shown (`status.freshness.changedFiles`). */
  changedFiles: number;
  /** The code of this type changed with a new analysis while it was selected. */
  moved: boolean;
  /** The details of the type carry a fingerprint (`undefined`: not known yet). */
  fingerprint: boolean | undefined;
}

/** What the card of a type says about its mark. */
export function understoodCard(data: Understood, id: string, context: CardContext): UnderstoodCard {
  const t = data.types.get(id);
  const out: UnderstoodCard = { text: null, state: t?.state ?? "unmarked", notes: [], buttons: [] };
  if (t) {
    out.text = t.state === "understood" ? m("understood", { date: date(t.at) }) : t.state === "changed" ? m("changed", { date: date(t.at) }) : m("unchecked", { date: date(t.at) });
    if (t.why) out.notes.push(WHY[t.why]());
    if (t.state === "understood" && context.changedFiles > 0) out.notes.push(m("pending"));
  } else if (context.fingerprint === false) out.notes.push(m("notCheckable"));
  if (context.moved) out.notes.push(m("moved"));
  if (data.readOnly) {
    out.notes.push(m("readOnly"));
    return out;
  }
  // No mark is offered before the details of the type are there: the user marks what the card shows.
  const known = context.fingerprint !== undefined;
  if (!t) {
    if (known) out.buttons.push({ action: "mark", label: m("mark"), title: m("markTitle") });
  } else {
    // Marking again helps where the mark lapsed or could not be checked and this analysis can tell from now on.
    if (known && (t.state === "changed" || (t.state === "unchecked" && context.fingerprint === true))) out.buttons.push({ action: "mark", label: m("again"), title: m("againTitle") });
    out.buttons.push({ action: "remove", label: m("remove"), title: m("removeTitle") });
  }
  if (data.undo.has(id)) out.buttons.push({ action: "undo", label: m("undo"), title: m("undoTitle") });
  return out;
}

export function understoodSaid(action: UnderstoodAction, name: string): string {
  return action === "mark" ? m("marked", { name }) : action === "remove" ? m("removed", { name }) : m("undone", { name });
}

// --- a tour station ----------------------------------------------------------------------------------------------

export interface StationType {
  id: string;
  name: string;
}

/**
 * The types a station of a tour is about: its evidence (a member stands for its type) and what it selects. Each once,
 * only types the city has a building for.
 */
export function stationTypes(
  city: CityPackage | null,
  symbols: readonly TourSymbol[],
  selected: readonly string[],
  indexOf: (id: string) => number | undefined,
  nameOf: (index: number) => string,
): StationType[] {
  const out = new Map<string, StationType>();
  if (!city) return [];
  for (const id of [...symbols.map((s) => s.type ?? s.id), ...selected]) {
    const i = indexOf(id);
    if (i === undefined || city.kind[i] !== NodeKind.Building || out.has(id)) continue;
    out.set(id, { id, name: nameOf(i) });
  }
  return [...out.values()];
}

export interface TourMarkItem {
  id: string;
  name: string;
  action: UnderstoodAction;
  label: string;
}

export interface TourMarks {
  label: string;
  title: string;
  menu: string;
  /** One type, one thing to do: the button does it. Else it opens a menu of the items. */
  items: TourMarkItem[];
  direct: boolean;
}

/** The button of the tour bar; null when the station is about no type, or nothing may be changed. */
export function tourMarks(data: Understood | null, types: readonly StationType[]): TourMarks | null {
  if (!data || data.readOnly || types.length === 0) return null;
  const items: TourMarkItem[] = [];
  for (const { id, name } of types) {
    const state = data.types.get(id)?.state;
    if (!state) items.push({ id, name, action: "mark", label: m("itemMark", { name }) });
    else {
      if (state === "changed") items.push({ id, name, action: "mark", label: m("itemAgain", { name }) });
      items.push({ id, name, action: "remove", label: m("itemRemove", { name }) });
    }
    if (data.undo.has(id)) items.push({ id, name, action: "undo", label: m("itemUndo", { name }) });
  }
  const one = types.length === 1 ? types[0]! : null;
  const state = one ? data.types.get(one.id)?.state : undefined;
  // A single unmarked or changed type: one click marks it. Anything that takes a mark away goes through the menu.
  const direct = one !== null && (state === undefined || state === "changed") && !data.undo.has(one.id);
  const label = !one ? m("tourMany") : state === undefined ? m("tourOne", { name: one.name }) : state === "changed" ? m("tourOneChanged", { name: one.name }) : m("tourOneMarked", { name: one.name });
  return { label, title: m("tourTitle"), menu: m("tourMenu"), items: direct ? items.filter((i) => i.action === "mark") : items, direct };
}
