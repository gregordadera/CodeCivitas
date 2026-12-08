/**
 * The build mode: the user changes what a building is, where it stands in its district and where a
 * district stands in its city, and swaps two buildings of the same footprint. Pure logic without DOM or three.js:
 * the requests to the server, what came back, and undo and redo as a stack. The window (`window/build-mode.ts`) draws it.
 *
 * - Every change goes to the server at once (`zoning.set`, `zoning.reset`, `lots.swap`) and is kept there; the city
 *   comes back laid out anew. Nothing is kept in the window but the way back.
 * - The answer of the server names the zoning before and after the change. Undo sends the state before back
 *   (`restore`), redo the state after; a swap is undone by swapping again.
 * - One request at a time for undo and redo: a second press while the first is on its way is left out, so the stack
 *   never runs ahead of the server.
 * - The user before the agent: what the user sets is the user's layer; "back to the suggestion" takes it away, and
 *   what the agent suggested (or else the rules) is in force again. The agent's own words stay its words.
 * - A building moves to a free lot of its district (`lots.move`): the server lists the free lots
 *   (`lots.free`), the window offers them; undo moves it back to the corner it left. A free lot under a building of
 *   the same footprint is a swap.
 * - "Reset to rules" asks whether the suggestions of the agent go too (a tick, off at first). Undo puts back both
 *   layers as the answer named them (`zoning.set` with `restore` and `agents`), in several requests when it is large.
 * - A building at the square or the edge may swap or move: the server sets it to normal in the same step and names it
 *   in the answer; the note says so, and undo puts its place back with the swap (`restore` of `lots.swap`).
 * - A new analysis that renamed types (`city.follow`) renames the steps too (`follow`).
 * - Dragging a building (`drag.ts`) uses the same requests: `swap` and `moveTo` for what letting go does,
 *   and `askFree` for the free lots it snaps to, without opening the list in the card.
 */

import {
  ZONING_FORM_KEYS,
  type FreeLotsInfo,
  type ServerMessage,
  type TourInfo,
  type ViewMessage,
  type ZoningAgentRestore,
  type ZoningInfo,
  type ZoningUserChange,
} from "@codecivitas/core";
import { formatList, localTable, messages } from "../i18n/i18n.js";
import { buildingForms } from "../i18n/core/townscape.js";
import { ringWord } from "../i18n/core/zoning.js";

const t = messages("build", {
  ringByYou: { en: "Ring: {ring}, set by you{reason}", de: "Ring: {ring}, von dir gesetzt{reason}" },
  ringSuggested: { en: "✦ Ring: {ring}, suggested by {agent}{reason}", de: "✦ Ring: {ring}, von {agent} vorgeschlagen{reason}" },
  ringSuggestedYourAgent: { en: "✦ Ring: {ring}, suggested by your agent{reason}", de: "✦ Ring: {ring}, von deinem Agenten vorgeschlagen{reason}" },
  backToSuggestion: { en: "Back to the suggestion of {agent}", de: "Zurück zum Vorschlag von {agent}" },
  backToSuggestionYourAgent: { en: "Back to the suggestion of your agent", de: "Zurück zum Vorschlag deines Agenten" },
  backToRules: { en: "Back to the rules", de: "Zurück zu den Regeln" },
  north: { en: "north", de: "nördlich" },
  south: { en: "south", de: "südlich" },
  east: { en: "east", de: "östlich" },
  west: { en: "west", de: "westlich" },
  northEast: { en: "north-east", de: "nordöstlich" },
  northWest: { en: "north-west", de: "nordwestlich" },
  southEast: { en: "south-east", de: "südöstlich" },
  southWest: { en: "south-west", de: "südwestlich" },
  here: { en: "here", de: "hier" },
  lot: { en: "{metres} m {where}", de: "{metres} m {where}" },
  lotBrownfield: { en: "{metres} m {where}, brownfield", de: "{metres} m {where}, Brache" },
  choices: { en: { one: "{count} choice of yours", other: "{count} choices of yours" }, de: { one: "{count} Entscheidung von dir", other: "{count} Entscheidungen von dir" } },
  suggestions: { en: { one: "{count} suggestion of {agent}", other: "{count} suggestions of {agent}" }, de: { one: "{count} Vorschlag von {agent}", other: "{count} Vorschläge von {agent}" } },
  suggestionsYourAgent: { en: { one: "{count} suggestion of your agent", other: "{count} suggestions of your agent" }, de: { one: "{count} Vorschlag deines Agenten", other: "{count} Vorschläge deines Agenten" } },
  rulesEverywhere: { en: "; the rules decide everywhere", de: "; überall entscheiden die Regeln" },
  reset: {
    en: { one: "Reset to rules: {parts} taken away{rest}. Undo brings it back.", other: "Reset to rules: {parts} taken away{rest}. Undo brings them back." },
    de: { one: "Auf die Regeln zurückgesetzt: {parts} entfernt{rest}. Rückgängig holt es zurück.", other: "Auf die Regeln zurückgesetzt: {parts} entfernt{rest}. Rückgängig holt sie zurück." },
  },
  resetLabel: { en: "Reset to rules", de: "Zurücksetzen auf die Regeln" },
  onlyPart: { en: " Only part of it was put back; try again.", de: " Nur ein Teil wurde zurückgeholt; versuch es noch einmal." },
  nothingToResetAgent: { en: "Nothing to reset: neither you nor your agent set anything yet.", de: "Nichts zurückzusetzen: Weder du noch dein Agent haben bisher etwas gesetzt." },
  nothingToReset: { en: "Nothing to reset: you set nothing yet.", de: "Nichts zurückzusetzen: Du hast noch nichts gesetzt." },
  undone: { en: "Undone: {label}", de: "Rückgängig gemacht: {label}" },
  redone: { en: "Redone: {label}", de: "Wiederholt: {label}" },
});

/** Directions of a free lot from the building, by "north-east" and so on. */
const DIRECTIONS = localTable(() => ({
  north: t("north"),
  south: t("south"),
  east: t("east"),
  west: t("west"),
  "north-east": t("northEast"),
  "north-west": t("northWest"),
  "south-east": t("southEast"),
  "south-west": t("southWest"),
  here: t("here"),
}));

/**
 * The zoning a swap or a move changed with it: a building at the square or the edge became normal. Undo puts
 * the user's layer back as `before` says, redo as `after` says, in the same request as the swap or the move.
 */
export interface StepZoning {
  before?: ZoningInfo[];
  after?: ZoningInfo[];
}

/** One step the user can take back. */
export type BuildStep =
  /** `agent`: the step changed the agents' layers too (a reset that took the suggestions); undo puts both back. */
  | { kind: "zoning"; label: string; before: ZoningInfo[]; after: ZoningInfo[]; agent?: true }
  | ({ kind: "swap"; label: string; a: string; b: string } & StepZoning)
  /** A building moved to a free lot: corners in world metres; undo goes back to `from`. */
  | ({ kind: "move"; label: string; id: string; x: number; z: number; from: { x: number; z: number } } & StepZoning);

/** At most this many steps are kept to go back. */
export const BUILD_HISTORY_MAX = 100;

/** Undo and redo: the steps done, newest last, and the steps taken back, newest last. */
export class BuildHistory {
  private done: BuildStep[] = [];
  private undone: BuildStep[] = [];

  /** A new step: the steps taken back are gone, as in every editor. */
  push(step: BuildStep): void {
    this.done.push(step);
    if (this.done.length > BUILD_HISTORY_MAX) this.done.shift();
    this.undone = [];
  }
  get canUndo(): boolean {
    return this.done.length > 0;
  }
  get canRedo(): boolean {
    return this.undone.length > 0;
  }
  /** The step undo would take back, without taking it. */
  nextUndo(): BuildStep | null {
    return this.done[this.done.length - 1] ?? null;
  }
  nextRedo(): BuildStep | null {
    return this.undone[this.undone.length - 1] ?? null;
  }
  /** The server confirmed the undo of `nextUndo()`. */
  undoneOne(): void {
    const s = this.done.pop();
    if (s) this.undone.push(s);
  }
  /** The server confirmed the redo of `nextRedo()`. */
  redoneOne(): void {
    const s = this.undone.pop();
    if (s) this.done.push(s);
  }
  clear(): void {
    this.done = [];
    this.undone = [];
  }
  /** Renamed types and districts: every step names the new IDs. */
  follow(next: (id: string) => string | undefined): void {
    const one = (id: string) => next(id) ?? id;
    const info = (i: ZoningInfo): ZoningInfo => ({ ...i, id: one(i.id) });
    const zoning = (s: StepZoning): StepZoning => ({ ...(s.before ? { before: s.before.map(info) } : {}), ...(s.after ? { after: s.after.map(info) } : {}) });
    const step = (s: BuildStep): BuildStep =>
      s.kind === "swap"
        ? { ...s, a: one(s.a), b: one(s.b), ...zoning(s) }
        : s.kind === "move"
          ? { ...s, id: one(s.id), ...zoning(s) }
          : { ...s, before: s.before.map(info), after: s.after.map(info) };
    this.done = this.done.map(step);
    this.undone = this.undone.map(step);
  }
}

const TYPE_FIELDS = ["form", "place"] as const;

/** The changes that make the user's layer of each entry what `infos` say it was: given fields set, the others cleared. */
export function restoreChanges(infos: readonly ZoningInfo[]): ZoningUserChange[] {
  return infos.map((info) => {
    const user = info.user ?? {};
    const change: ZoningUserChange = { target: info.id };
    const clear: ("form" | "place" | "ring")[] = [];
    if (info.kind === "district") {
      if (user.ring !== undefined) change.ring = user.ring;
      else clear.push("ring");
    } else {
      for (const f of TYPE_FIELDS) {
        if (user[f] !== undefined) (change as unknown as Record<string, unknown>)[f] = user[f];
        else clear.push(f);
      }
    }
    if (user.reason !== undefined) change.reason = user.reason;
    if (clear.length > 0) change.clear = clear;
    return change;
  });
}

/** The agents' layers as `infos` say they were, for undo and redo of a reset that took the suggestions too. */
export function agentRestores(infos: readonly ZoningInfo[]): ZoningAgentRestore[] {
  return infos.map((info) => (info.agent ? { target: info.id, layer: { ...info.agent } } : { target: info.id }));
}

/** At most this many targets per request of an undo or redo, and about this many characters (the server takes 1 MB). */
export const RESTORE_CHUNK_TARGETS = 2000;
export const RESTORE_CHUNK_CHARS = 400_000;

/**
 * The requests that put the zoning back as `infos` say it was: the user's layer, with `agent` the agents' layers as
 * well. Several requests when it is large (a reset of a city an agent planned): the server takes at most 5,000
 * changes and 1 MB per message.
 */
export function restoreRequests(infos: readonly ZoningInfo[], agent: boolean): { changes: ZoningUserChange[]; agents?: ZoningAgentRestore[] }[] {
  const changes = restoreChanges(infos);
  const agents = agent ? agentRestores(infos) : null;
  const out: { changes: ZoningUserChange[]; agents?: ZoningAgentRestore[] }[] = [];
  let part: { changes: ZoningUserChange[]; agents?: ZoningAgentRestore[] } | null = null;
  let chars = 0;
  for (let k = 0; k < changes.length; k++) {
    const size = JSON.stringify(changes[k]).length + (agents ? JSON.stringify(agents[k]).length : 0);
    if (!part || part.changes.length >= RESTORE_CHUNK_TARGETS || (chars + size > RESTORE_CHUNK_CHARS && part.changes.length > 0)) {
      part = agents ? { changes: [], agents: [] } : { changes: [] };
      out.push(part);
      chars = 0;
    }
    part.changes.push(changes[k]!);
    if (agents) part.agents!.push(agents[k]!);
    chars += size;
  }
  return out;
}

/** Who decides a field now: the user, the agent, or the rules (nobody set it). */
export type DecidedBy = "user" | "agent" | "rules";

/** The value of a field in force and who set it. The form of the rules is `info.rule`; a place by the rules is normal. */
export function inForce(info: ZoningInfo, field: "form" | "place" | "ring"): { value: string | undefined; by: DecidedBy } {
  const user = info.user?.[field];
  if (user !== undefined) return { value: user, by: "user" };
  const agent = info.agent?.[field];
  if (agent !== undefined) return { value: agent, by: "agent" };
  return { value: field === "form" ? info.rule : field === "place" ? "normal" : undefined, by: "rules" };
}

/**
 * What the card of a district says about its ring, in the style of the line about the kind of a building: "Ring: core,
 * set by you (our domain)" or "✦ Ring: edge, suggested by Claude: talks to the payment provider". Null while the
 * server has not answered and when nobody chose a ring (the layout then decides).
 */
export function ringCardLine(info: ZoningInfo | undefined, agent: string | null): { text: string; agent: boolean } | null {
  if (!info) return null;
  const user = info.user?.ring !== undefined ? info.user : undefined;
  const suggestion = !user && info.agent?.ring !== undefined ? info.agent : undefined;
  const layer = user ?? suggestion;
  if (!layer?.ring) return null;
  const reason = layer.reason ? (user ? ` (${layer.reason})` : `: ${layer.reason}`) : "";
  const ring = ringWord(layer.ring);
  if (user) return { text: t("ringByYou", { ring, reason }), agent: false };
  const who = info.agent?.agent ?? agent;
  return { text: who ? t("ringSuggested", { ring, agent: who, reason }) : t("ringSuggestedYourAgent", { ring, reason }), agent: true };
}

/**
 * A tour starts or plays on now: the build mode closes, since a tour moves camera and
 * selection while the user moves buildings. True when the tour plays (or waits for its next station) and before it did
 * not: another tour, the first news of one, one that had ended, or one that was paused. The other way round, opening
 * the build mode pauses a tour that plays (the window): the later of the two wins.
 */
export function tourStarts(before: Pick<TourInfo, "id" | "state"> | null, now: Pick<TourInfo, "id" | "state"> | null): boolean {
  if (!now || (now.state !== "playing" && now.state !== "waiting")) return false;
  return !before || before.id !== now.id || (before.state !== "playing" && before.state !== "waiting");
}

/** One form in the palette. */
export interface FormChoice {
  key: string;
  word: string;
  /** What it stands for in the code ("does the work: handler, worker, job, builder"). */
  meaning: string;
  look: string;
  /** The form the city shows now. */
  current: boolean;
  /** The form the rules give it. */
  rule: boolean;
  /** The form the agent suggested. */
  suggested: boolean;
}

/**
 * The palette: every form a user may choose (`ZONING_FORM_KEYS`), with its meaning from the townscape. `shown` is the
 * key of the form the city shows now; framework, kiosk and school are not offered, they say a fact of the code.
 */
export function formChoices(info: ZoningInfo | null | undefined, shown: string | undefined): FormChoice[] {
  return buildingForms().filter((f) => ZONING_FORM_KEYS.includes(f.key)).map((f) => ({
    key: f.key,
    word: f.word,
    meaning: f.meaning,
    look: f.look,
    current: f.key === shown,
    rule: f.key === info?.rule,
    suggested: f.key === info?.agent?.form,
  }));
}

/** The way back for one entry: to the suggestion of the agent where it made one, else to the rules; null when the user set nothing. */
export function backLabel(info: ZoningInfo | null | undefined, agent: string | null): string | null {
  if (!info?.user) return null;
  const fields = info.kind === "district" ? (["ring"] as const) : TYPE_FIELDS;
  if (!fields.some((f) => info.user![f] !== undefined)) return null;
  const suggested = fields.some((f) => info.user![f] !== undefined && info.agent?.[f] !== undefined);
  if (!suggested) return t("backToRules");
  const who = info.agent?.agent ?? agent;
  return who ? t("backToSuggestion", { agent: who }) : t("backToSuggestionYourAgent");
}

/**
 * A free lot in words, from the building's own lot: "18 m north-east", "6 m west, brownfield". North is −z: the city
 * grows south.
 */
export function freeLotLabel(own: { x: number; z: number; w: number; d: number }, lot: { x: number; z: number; w: number; d: number; brownfield?: boolean }): string {
  const dx = lot.x + lot.w / 2 - (own.x + own.w / 2);
  const dz = lot.z + lot.d / 2 - (own.z + own.d / 2);
  const metres = Math.round(Math.hypot(dx, dz));
  const ns = Math.abs(dz) * 2.4 < Math.abs(dx) ? "" : dz < 0 ? "north" : "south";
  const ew = Math.abs(dx) * 2.4 < Math.abs(dz) ? "" : dx > 0 ? "east" : "west";
  const where = DIRECTIONS[([ns, ew].filter((w) => w).join("-") || "here") as keyof typeof DIRECTIONS];
  return t(lot.brownfield ? "lotBrownfield" : "lot", { metres: String(metres), where });
}

/** What the window tells the user after an answer of the server. */
export interface BuildNote {
  kind: "done" | "undone" | "redone" | "error" | "info";
  text: string;
  /**
   * A swap the server refused because the two buildings stand in different districts (`other-district`): the
   * window offers a proposal to move the first into the district of the second (`crossingOffer` in `proposals.ts`).
   */
  crossing?: [string, string];
  /**
   * A swap or a move set these buildings to normal: they stood at the square or the edge by the zoning and would
   * have gone back there. The window names them ("InvoiceService was at the square, now as laid out").
   */
  placed?: { id: string; was: "square" | "edge" }[];
}

/** The buildings a swap or a move set to normal: their place in force before, where it was not normal. */
export function placedNormal(before: readonly ZoningInfo[]): { id: string; was: "square" | "edge" }[] {
  const out: { id: string; was: "square" | "edge" }[] = [];
  for (const info of before) {
    const was = inForce(info, "place").value;
    if (was === "square" || was === "edge") out.push({ id: info.id, was });
  }
  return out;
}

/** What a reset took away: entries with a choice of the user, and entries with a suggestion of an agent. */
export function resetText(before: readonly ZoningInfo[], agent: boolean, fallbackAgent: string | null): string {
  const user = before.filter((i) => i.user).length;
  const suggested = agent ? before.filter((i) => i.agent).length : 0;
  const who = before.find((i) => i.agent?.agent)?.agent?.agent ?? fallbackAgent;
  const parts: string[] = [];
  if (user > 0) parts.push(t("choices", { count: user }));
  if (suggested > 0) parts.push(who ? t("suggestions", { count: suggested, agent: who }) : t("suggestionsYourAgent", { count: suggested }));
  return t("reset", { count: user + suggested, parts: formatList(parts), rest: agent ? t("rulesEverywhere") : "" });
}

type Purpose = "get" | "free" | "do" | "undo" | "redo";

interface Pending {
  purpose: Purpose;
  label: string;
  /** For `get` and `free`: the ID asked about. */
  id?: string;
  /** A swap that is being done, undone or redone. */
  swap?: [string, string];
  /** A move that is being done: a swap if the server says so. */
  move?: { id: string; x: number; z: number };
  /** The step that is being undone or redone. */
  step?: BuildStep;
  /** For `free`: who asked, instead of the list in the card (`askFree`). Null: the server refused. */
  then?: (free: FreeLotsInfo | null) => void;
  /** A reset: with the suggestions of agents too. */
  agent?: boolean;
  /** An undo or redo in several requests: those still to send after this one is confirmed. */
  rest?: ViewMessage[];
  /** Requests of this undo or redo the server confirmed already. */
  confirmed?: number;
}

/** The build mode of one view: on or off, the zoning asked for, the swap being chosen, and the way back. */
export class BuildMode {
  private active = false;
  readonly history = new BuildHistory();
  private readonly infos = new Map<string, ZoningInfo>();
  private readonly pending = new Map<string, Pending>();
  /** The building the user wants to swap: the next building clicked swaps with it. */
  private swapFrom: string | null = null;
  /** The building whose free lots the window lists, and what the server said (null while it is asked). */
  private moveFrom: string | null = null;
  private free: FreeLotsInfo | null = null;

  constructor(
    private readonly send: (m: ViewMessage) => void,
    private readonly nextId: () => string,
    /** Something changed for the window to draw; with a note the window also says it. */
    private readonly changed: (note?: BuildNote) => void,
  ) {}

  get on(): boolean {
    return this.active;
  }

  /** Switches the mode; off also drops a swap being chosen. The way back stays for the next time. */
  setOn(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    if (!on) {
      this.swapFrom = null;
      this.moveFrom = null;
      this.free = null;
    }
    this.changed();
  }

  /** The zoning of a type or district as the server last said it, or undefined before it answered. */
  info(id: string): ZoningInfo | undefined {
    return this.infos.get(id);
  }

  /** Asks the server for the zoning of a type or district, unless the answer is known or on its way. */
  request(id: string): void {
    if (this.infos.has(id) || [...this.pending.values()].some((p) => p.purpose === "get" && p.id === id)) return;
    this.ask({ type: "zoning.get", requestId: "", id }, { purpose: "get", label: "", id });
  }

  /** True while an undo or a redo is on its way. */
  get busy(): boolean {
    return [...this.pending.values()].some((p) => p.purpose === "undo" || p.purpose === "redo");
  }

  /** A change of the user's layer; `label` is what undo will say ("InvoiceService: post office"). */
  change(changes: ZoningUserChange[], label: string): void {
    if (changes.length === 0) return;
    this.ask({ type: "zoning.set", requestId: "", changes }, { purpose: "do", label });
  }

  /**
   * "Reset to rules": everything the user set goes; the suggestions of the agent stay, or go too with `agent` (the
   * tick "also the agent's suggestions"). Undo brings back what went, both layers.
   */
  reset(label = t("resetLabel"), agent = false): void {
    this.ask({ type: "zoning.reset", requestId: "", ...(agent ? { agent: true as const } : {}) }, { purpose: "do", label, agent });
  }

  get swapping(): string | null {
    return this.swapFrom;
  }

  /** The next building clicked swaps lots with this one (or null: no longer). */
  startSwap(id: string | null): void {
    this.swapFrom = id;
    this.changed();
  }

  /** Swaps the building chosen with `startSwap` and this one. False if no swap was being chosen. */
  swapWith(id: string, label: string): boolean {
    const from = this.swapFrom;
    if (from === null) return false;
    this.swapFrom = null;
    if (from === id) {
      this.changed();
      return true;
    }
    this.ask({ type: "lots.swap", requestId: "", a: from, b: id }, { purpose: "do", label, swap: [from, id] });
    return true;
  }

  /** Swaps the lots of two buildings at once (a drag onto a building of the same size); `label` is what undo will say. */
  swap(a: string, b: string, label: string): void {
    if (a === b) return;
    this.swapFrom = null;
    this.ask({ type: "lots.swap", requestId: "", a, b }, { purpose: "do", label, swap: [a, b] });
  }

  /**
   * Asks the server for the free lots of a building without listing them in the card: `then` gets the answer, or
   * null when the server refused. For a drag, which snaps to them.
   */
  askFree(id: string, then: (free: FreeLotsInfo | null) => void): void {
    this.ask({ type: "lots.free", requestId: "", id }, { purpose: "free", label: "", id, then });
  }

  /** The building whose free lots are listed (`startMove`), or null. */
  get moving(): string | null {
    return this.moveFrom;
  }

  /** The free lots of `moving` as the server listed them; null while they are asked for. */
  get freeLots(): FreeLotsInfo | null {
    return this.free;
  }

  /** Lists the free lots of this building (asks the server), or stops listing (null). */
  startMove(id: string | null): void {
    this.moveFrom = id;
    this.free = null;
    if (id !== null) this.ask({ type: "lots.free", requestId: "", id }, { purpose: "free", label: "", id });
    else this.changed();
  }

  /** Moves a building to the lot with this corner (world metres); `label` is what undo will say. */
  moveTo(id: string, x: number, z: number, label: string): void {
    this.moveFrom = null;
    this.free = null;
    this.ask({ type: "lots.move", requestId: "", id, x, z }, { purpose: "do", label, move: { id, x, z } });
  }

  /** Renamed types and districts: the swap or move being chosen and every step take the new IDs. */
  follow(next: (id: string) => string | undefined): void {
    if (this.swapFrom !== null) this.swapFrom = next(this.swapFrom) ?? this.swapFrom;
    if (this.moveFrom !== null) this.moveFrom = next(this.moveFrom) ?? this.moveFrom;
    this.history.follow(next);
  }

  undo(): boolean {
    const step = this.history.nextUndo();
    if (!step || this.busy) return false;
    this.replay(step, "undo", step.kind === "zoning" ? step.before : null);
    return true;
  }

  redo(): boolean {
    const step = this.history.nextRedo();
    if (!step || this.busy) return false;
    this.replay(step, "redo", step.kind === "zoning" ? step.after : null);
    return true;
  }

  private replay(step: BuildStep, purpose: "undo" | "redo", state: ZoningInfo[] | null): void {
    if (step.kind === "swap" || step.kind === "move") {
      // The places a swap or a move set to normal come back in the same request (and go again with redo).
      const places = purpose === "undo" ? step.before : step.after;
      const restore = places && places.length > 0 ? { restore: restoreChanges(places) } : {};
      if (step.kind === "swap") this.ask({ type: "lots.swap", requestId: "", a: step.a, b: step.b, ...restore }, { purpose, label: step.label, step, swap: [step.a, step.b] });
      else {
        const at = purpose === "undo" ? step.from : { x: step.x, z: step.z };
        this.ask({ type: "lots.move", requestId: "", id: step.id, x: at.x, z: at.z, ...restore }, { purpose, label: step.label, step });
      }
      return;
    }
    // A large reset goes back in several requests; the step counts as undone when the last one is confirmed.
    const [first, ...rest] = restoreRequests(state!, step.agent === true).map((r): ViewMessage => ({ type: "zoning.set", requestId: "", ...r, restore: true }));
    if (!first) {
      // Nothing to put back: a step without entries (not pushed by `receive`, but kept safe).
      if (purpose === "undo") this.history.undoneOne();
      else this.history.redoneOne();
      this.changed();
      return;
    }
    this.ask(first as ViewMessage & { requestId: string }, { purpose, label: step.label, step, ...(rest.length > 0 ? { rest, confirmed: 0 } : {}) });
  }

  /** A new city: what the server said about the zoning may be older now (an agent planned meanwhile). */
  cityChanged(): void {
    this.infos.clear();
    // The free lots were those of the city before; the list asks again.
    if (this.moveFrom !== null && this.free !== null) this.startMove(this.moveFrom);
  }

  private ask(m: ViewMessage & { requestId: string }, p: Pending): void {
    const requestId = this.nextId();
    this.pending.set(requestId, p);
    this.send({ ...m, requestId } as ViewMessage);
    this.changed();
  }

  /** Takes the answers of the server to the build mode; true if `m` was one. */
  receive(m: ServerMessage): boolean {
    if ((m.type !== "zoning" && m.type !== "error" && m.type !== "lots") || m.requestId === undefined) return false;
    const p = this.pending.get(m.requestId);
    if (!p) return false;
    this.pending.delete(m.requestId);
    if (m.type === "lots") {
      if (p.then) p.then(m.free);
      else if (p.purpose === "free" && p.id === this.moveFrom) this.free = m.free;
      this.changed();
      return true;
    }
    if (m.type === "error") {
      // A change the server refused changed nothing; the reason is for the user.
      if (p.then) {
        p.then(null);
        this.changed();
      } else if (p.purpose === "free") {
        if (p.id === this.moveFrom) this.moveFrom = null;
        this.changed({ kind: "error", text: m.message });
      } else if (p.purpose === "get") this.changed();
      else {
        // Part of a large undo or redo went through already: the step stays, a second try puts back the rest.
        const part = (p.confirmed ?? 0) > 0 ? t("onlyPart") : "";
        this.changed({ kind: "error", text: m.message + part, ...(m.code === "other-district" && p.purpose === "do" && p.swap ? { crossing: p.swap } : {}) });
      }
      return true;
    }
    for (const e of m.entries) this.infos.set(e.id, e);
    if (p.purpose === "get") {
      this.changed();
      return true;
    }
    if (p.purpose === "do") {
      // The places a swap or a move set to normal go with the step.
      const before = m.before ?? [];
      const places: StepZoning = (p.swap || p.move) && before.length > 0 ? { before, after: m.entries } : {};
      const placed = (p.swap || p.move) && before.length > 0 ? placedNormal(before) : [];
      // A reset with nothing to reset is no step.
      if (p.swap) this.history.push({ kind: "swap", label: p.label, a: p.swap[0], b: p.swap[1], ...places });
      else if (p.move && m.swapped) this.history.push({ kind: "swap", label: p.label, a: m.swapped[0], b: m.swapped[1], ...places });
      else if (p.move && m.moved) this.history.push({ kind: "move", label: p.label, id: m.moved.id, x: m.moved.x, z: m.moved.z, from: m.moved.from, ...places });
      else if (before.length > 0) this.history.push({ kind: "zoning", label: p.label, before, after: m.entries, ...(p.agent ? { agent: true as const } : {}) });
      // Only `reset` sets `agent` (true or false).
      const reset = !p.swap && !p.move && p.agent !== undefined;
      if (before.length === 0 && !p.swap && !p.move) {
        this.changed({ kind: "info", text: p.agent ? t("nothingToResetAgent") : t("nothingToReset") });
      } else if (reset) this.changed({ kind: "done", text: resetText(before, p.agent === true, null) });
      else this.changed({ kind: "done", text: p.label, ...(placed.length > 0 ? { placed } : {}) });
      return true;
    }
    // A large undo or redo: the next request, the step counts once the last one is confirmed.
    if (p.rest && p.rest.length > 0) {
      const [next, ...rest] = p.rest;
      this.ask(next as ViewMessage & { requestId: string }, { ...p, rest, confirmed: (p.confirmed ?? 0) + 1 });
      return true;
    }
    if (p.purpose === "undo") this.history.undoneOne();
    else this.history.redoneOne();
    this.changed({ kind: p.purpose === "undo" ? "undone" : "redone", text: t(p.purpose === "undo" ? "undone" : "redone", { label: p.label }) });
    return true;
  }
}
