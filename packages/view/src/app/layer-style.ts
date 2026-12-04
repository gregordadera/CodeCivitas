/**
 * The direction of the layers between Infrastructure and Application or Domain, a setting of the solution (the user's
 * decision): "auto" (no direction there, as before), "clean" (Infrastructure is outside: Application
 * or Domain → Infrastructure is a breach) or "classic" (Infrastructure is at the bottom: Infrastructure → Application or
 * Domain is a breach). Pure logic without DOM or three.js: the request to the server, its answer, and the words of the
 * window (panel Settings, the lenses Architecture and Layers).
 *
 * Decisions:
 *
 * - **The server's value is shown, never the window's own pick.** The choice in Settings is checked from
 *   `ModelStatus.layerStyle`; a pick only sends `layerStyle` and waits. It counts as taken when a status carries the
 *   style asked for, so every window and the agent's `look` show the same, and a window that only switched itself
 *   cannot happen.
 * - **One request at a time.** While one is on its way the choice is locked and says it waits.
 * - **An older server does not answer** (it drops unknown messages): after `LAYER_STYLE_TIMEOUT_MS` without a status
 *   that carries the style, the choice is free again, shows the server's value, and the window says why.
 * - **auto is the safe default**: a wrong breach does more harm than a missing one. With auto the lenses say it only
 *   in the whole legend, quietly, with where to set it.
 * - Refusals in the window's words by their code (`invalid`, `no-model`); other codes with the server's reason.
 */

import type { ModelStatus, ServerMessage, ViewMessage } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { LAYER_STYLES, layerStyleOf, type LayerStyle, type LayerStyleMessage } from "./status-fields.js";

const m = messages("layer.style", {
  section: { en: "Layer direction", de: "Schichtenrichtung" },
  intro: {
    en: "How the lens Architecture reads relations between Infrastructure and Application or Domain. It holds for this solution, in every window and for your agent.",
    de: "Wie die Linse Architektur Beziehungen zwischen Infrastructure und Application oder Domain liest. Das gilt für diese Solution, in jedem Fenster und für deinen Agenten.",
  },
  auto: { en: "Auto", de: "Automatisch" },
  clean: { en: "Clean", de: "Clean" },
  classic: { en: "Classic", de: "Klassisch" },
  autoLine: {
    en: "No direction between Infrastructure and Application or Domain: no breach is reported there. The safe choice when you are not sure.",
    de: "Keine Richtung zwischen Infrastructure und Application oder Domain: Dort wird kein Verstoß gemeldet. Die sichere Wahl, wenn du nicht sicher bist.",
  },
  cleanLine: {
    en: "Infrastructure is outside: a relation from Application or Domain to Infrastructure is a breach.",
    de: "Infrastructure liegt außen: Eine Beziehung von Application oder Domain zu Infrastructure ist ein Verstoß.",
  },
  classicLine: {
    en: "Infrastructure is at the bottom: a relation from Infrastructure to Application or Domain is a breach.",
    de: "Infrastructure liegt unten: Eine Beziehung von Infrastructure zu Application oder Domain ist ein Verstoß.",
  },
  asking: { en: "Setting the layer direction …", de: "Schichtenrichtung wird eingestellt …" },
  noModel: { en: "Open a solution first: the layer direction belongs to a solution.", de: "Öffne zuerst eine Solution: Die Schichtenrichtung gehört zu einer Solution." },
  done: { en: "Layer direction: {style}.", de: "Schichtenrichtung: {style}." },
  invalid: { en: "The server does not know this layer direction; it stays {style}.", de: "Der Server kennt diese Schichtenrichtung nicht; sie bleibt {style}." },
  refusedNoModel: { en: "There is no solution to set the layer direction for.", de: "Es gibt keine Solution, für die sich die Schichtenrichtung einstellen ließe." },
  failed: { en: "The layer direction could not be set; it stays {style}. ({message})", de: "Die Schichtenrichtung ließ sich nicht einstellen; sie bleibt {style}. ({message})" },
  noAnswer: {
    en: "The server did not answer; it may be older and not know the layer direction yet. It stays {style}.",
    de: "Der Server hat nicht geantwortet; vielleicht ist er älter und kennt die Schichtenrichtung noch nicht. Sie bleibt {style}.",
  },
  // In the lenses: the legend line names a direction other than auto …
  lineClean: { en: "Clean: Infrastructure outside", de: "Clean: Infrastructure außen" },
  lineClassic: { en: "Classic: Infrastructure at the bottom", de: "Klassisch: Infrastructure unten" },
  // … and the whole legend says it in a sentence, auto with where to set it.
  noteAuto: {
    en: "Infrastructure without a direction to Application or Domain at the same rank (layer direction Auto): set it in Settings.",
    de: "Infrastructure ohne Richtung zu Application oder Domain auf gleichem Rang (Schichtenrichtung Automatisch): in den Einstellungen festlegen.",
  },
  noteClean: {
    en: "Layer direction Clean: Infrastructure is outside; a relation from Application or Domain to Infrastructure counts against the layers. Change it in Settings.",
    de: "Schichtenrichtung Clean: Infrastructure liegt außen; eine Beziehung von Application oder Domain zu Infrastructure zählt gegen die Schichten. Ändern in den Einstellungen.",
  },
  noteClassic: {
    en: "Layer direction Classic: Infrastructure is at the bottom; a relation from Infrastructure to Application or Domain counts against the layers. Change it in Settings.",
    de: "Schichtenrichtung Klassisch: Infrastructure liegt unten; eine Beziehung von Infrastructure zu Application oder Domain zählt gegen die Schichten. Ändern in den Einstellungen.",
  },
  // The item in the panel Lenses that leads to Settings.
  lensItem: { en: "Layer direction: {style}", de: "Schichtenrichtung: {style}" },
  lensItemAuto: { en: "Infrastructure without a direction: set it in Settings", de: "Infrastructure ohne Richtung: in den Einstellungen festlegen" },
  lensItemSet: { en: "Change it in Settings", de: "Ändern in den Einstellungen" },
  lensItemNone: {
    en: "No relation between Infrastructure and Application or Domain: nothing to direct",
    de: "Keine Beziehung zwischen Infrastructure und Application oder Domain: nichts festzulegen",
  },
});

/** Without a status that carries the style asked for, the request counts as unanswered after this long. */
export const LAYER_STYLE_TIMEOUT_MS = 10_000;

export type LayerStyleNote =
  | { kind: "set"; style: LayerStyle; text: string }
  | { kind: "refused"; style: LayerStyle; code: string; text: string }
  | { kind: "noAnswer"; style: LayerStyle; text: string };

type Timer = (run: () => void, ms: number) => () => void;

const defaultTimer: Timer = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

export class LayerStyleRequests {
  private pending: { requestId: string; style: LayerStyle; cancel: () => void } | null = null;
  private status: ModelStatus | null = null;

  constructor(
    private readonly send: (m: ViewMessage) => void,
    private readonly nextId: () => string,
    /** Something changed for the window to draw; with a note the window also says it. */
    private readonly changed: (note?: LayerStyleNote) => void,
    private readonly timer: Timer = defaultTimer,
  ) {}

  /** The style asked for while its answer is out; null otherwise. */
  get asking(): LayerStyle | null {
    return this.pending?.style ?? null;
  }

  /**
   * The user picked a style. Sends `layerStyle` unless one is on its way or the server holds that style already.
   * True when sent.
   */
  choose(style: LayerStyle, status: ModelStatus): boolean {
    this.status = status;
    if (this.pending || layerStyleOf(status) === style) return false;
    const requestId = this.nextId();
    const cancel = this.timer(() => this.timedOut(requestId), LAYER_STYLE_TIMEOUT_MS);
    this.pending = { requestId, style, cancel };
    const message: LayerStyleMessage = { type: "layerStyle", requestId, style };
    this.send(message);
    this.changed();
    return true;
  }

  /** A new status: one that carries the style asked for answers the request. */
  statusChanged(status: ModelStatus): void {
    this.status = status;
    const p = this.pending;
    if (!p || layerStyleOf(status) !== p.style) return;
    p.cancel();
    this.pending = null;
    this.changed({ kind: "set", style: p.style, text: m("done", { style: styleName(p.style) }) });
  }

  /** Takes a refusal of the request; true if `m` was one. */
  receive(msg: ServerMessage): boolean {
    const p = this.pending;
    if (!p || msg.type !== "error" || msg.requestId !== p.requestId) return false;
    p.cancel();
    this.pending = null;
    const now = styleName(this.status ? layerStyleOf(this.status) : "auto");
    const text = msg.code === "invalid" ? m("invalid", { style: now }) : msg.code === "no-model" ? m("refusedNoModel") : m("failed", { style: now, message: msg.message });
    this.changed({ kind: "refused", style: p.style, code: msg.code, text });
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
    const now = styleName(this.status ? layerStyleOf(this.status) : "auto");
    this.changed({ kind: "noAnswer", style: p.style, text: m("noAnswer", { style: now }) });
  }
}

// --- words -------------------------------------------------------------------------------------------------------

/** "Auto", "Clean", "Classic" in the language of the window. */
export function styleName(style: LayerStyle): string {
  return m(style);
}

/** The line that explains a style. */
export function styleLine(style: LayerStyle): string {
  return m(style === "auto" ? "autoLine" : style === "clean" ? "cleanLine" : "classicLine");
}

export interface LayerStyleChoice {
  style: LayerStyle;
  label: string;
  line: string;
  /** The server holds this style. */
  on: boolean;
  disabled: boolean;
}

/** The section of the panel Settings: the three choices, checked by the server's value, locked while one is asked. */
export function layerStyleSection(status: ModelStatus, asking: LayerStyle | null): { title: string; intro: string; choices: LayerStyleChoice[]; note: string | null } {
  const now = layerStyleOf(status);
  const solution = status.solution !== null && status.state !== "none";
  return {
    title: m("section"),
    intro: m("intro"),
    choices: LAYER_STYLES.map((style) => ({ style, label: styleName(style), line: styleLine(style), on: style === now, disabled: asking !== null || !solution })),
    note: asking !== null ? m("asking") : !solution ? m("noModel") : null,
  };
}

/** The legend line of the lenses Architecture and Layers: the direction when it is not auto (auto says nothing). */
export function layerStyleLegendItem(style: LayerStyle): { text: string; line: string } | null {
  if (style === "auto") return null;
  return { text: layerStyleNote(style), line: m(style === "clean" ? "lineClean" : "lineClassic") };
}

/** The sentence of the whole legend; with auto the quiet hint where to set it. */
export function layerStyleNote(style: LayerStyle): string {
  return m(style === "auto" ? "noteAuto" : style === "clean" ? "noteClean" : "noteClassic");
}

/**
 * The sentence for the legend in the panel Lenses, where the item "Layer direction" (`layerStyleLensItem`) stands
 * above it already: with auto that item says the same, so the legend says nothing (else it stood twice); a set
 * direction is explained here, what counts against it.
 */
export function layerStyleKeyNote(style: LayerStyle): string | null {
  return style === "auto" ? null : layerStyleNote(style);
}

/**
 * The item in the panel Lenses (Architecture, Layers) that opens Settings. `undirected`: the type relations between
 * Infrastructure and Application or Domain (`layerUndirectedOf` of core; null while not known). With auto and none of
 * them the item does not ask for a direction (not even at 0 relations): it says
 * that there is nothing to direct, and still leads to Settings.
 */
export function layerStyleLensItem(style: LayerStyle, undirected: number | null = null): { title: string; sub: string } {
  const sub = style !== "auto" ? m("lensItemSet") : undirected === 0 ? m("lensItemNone") : m("lensItemAuto");
  return { title: m("lensItem", { style: styleName(style) }), sub };
}
