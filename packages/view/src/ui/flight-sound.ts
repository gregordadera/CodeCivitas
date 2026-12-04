/**
 * The sound switch at the caption of the first flight, and the small style sheet of the tour sound parts
 * (this switch, the section in the panel Settings). Draws what `FlightVoice` holds; the switch is a button the
 * keyboard reaches (Tab, then Enter or Space) and the key V switches it from anywhere during the flight. Neither
 * counts as the input that skips the flight (`TourSound.spares`, `TourSound.soundKey`).
 *
 * Without a voice for the language the line beside the switch links to the tour sound settings (`soundSettingsLink`,
 * the same link as in the tour bar and the guide's card).
 */

import type { FlightVoice } from "../app/flight-voice.js";
import { soundSettingsHelp } from "../app/tour-player.js";
import { localeVersion, messages } from "../i18n/i18n.js";
import { button, h } from "./dom.js";

const m = messages("flight.sound", {
  sound: { en: "Sound", de: "Ton" },
  off: { en: "Sound: off. Hear the subtitles read aloud (V)", de: "Ton: aus. Die Untertitel vorlesen lassen (V)" },
  on: { en: "Sound: on. Switch the voice off (V)", de: "Ton: an. Die Stimme ausschalten (V)" },
  noSpeech: { en: "This browser cannot speak: subtitles only", de: "Dieser Browser kann nicht sprechen: nur Untertitel" },
  settings: { en: "Sound settings", de: "Ton-Einstellungen" },
  settingsTitle: { en: "Choose a voice and its speed (panel Settings, Tour sound)", de: "Stimme und Tempo wählen (Panel Einstellungen, Tourton)" },
});

/**
 * The link from a line about a missing voice to the tour sound settings, for the caption of the first flight, the
 * tour bar and the guide's card.
 */
export function soundSettingsLink(doc: Document, open: () => void): HTMLButtonElement {
  styleTourSound(doc);
  return button(doc, m("settings"), () => open(), { cls: "link sound-settings-link", title: m("settingsTitle") });
}

/** The link in the words of the window now (after a change of language). */
export function relabelSoundSettingsLink(b: HTMLButtonElement): void {
  if (b.textContent !== m("settings")) b.textContent = m("settings");
  if (b.title !== m("settingsTitle")) b.title = m("settingsTitle");
}

const SVG = "http://www.w3.org/2000/svg";
/** The symbols of the tour bar's sound button (24 × 24): a speaker with waves, or crossed out. */
const ICONS: Record<"sound" | "mute", { d: string; fill?: boolean }[]> = {
  sound: [{ d: "M4 9v6h4l5 4V5L8 9z", fill: true }, { d: "M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" }],
  mute: [{ d: "M4 9v6h4l5 4V5L8 9z", fill: true }, { d: "M17 9.5l5 5M22 9.5l-5 5" }],
};

/** The style of the tour sound parts, written once per document into its head (as the structure icons are). */
const STYLE = `
#caption .flight-sound { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 10px; margin-top: 6px; pointer-events: auto; }
#caption .flight-sound[hidden] { display: none; }
#caption .flight-sound button { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; font-size: 12px; }
#caption .flight-sound button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 600; }
#caption .flight-sound svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
#caption .flight-sound svg .fill { fill: currentColor; stroke-width: 1.5; }
#caption .flight-sound .fs-problem { font-size: 12px; }
#caption .flight-sound .fs-problem[hidden] { display: none; }
button.link.sound-settings-link { color: var(--accent-text); text-decoration: underline; font-size: inherit; padding: 0 2px; margin-left: 4px; }
button.link.sound-settings-link:hover { text-decoration: none; }
.tour-voice .tv-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 6px; align-items: center; margin: 8px 0 2px; }
.tour-voice .tv-row label { grid-column: 1 / -1; }
.tour-voice select { min-width: 0; width: 100%; font: inherit; color: var(--fg); background: var(--button); border: 1px solid var(--line); border-radius: 6px; padding: 3px 6px; }
.tour-voice .tv-note { margin: 2px 0 6px; }
.tour-voice .tv-speed input { flex: 1; min-width: 0; }
`;

const styled = new WeakSet<Document>();
/** Writes the style sheet of the tour sound parts into the document once. */
export function styleTourSound(doc: Document): void {
  if (styled.has(doc)) return;
  styled.add(doc);
  const style = doc.createElement("style");
  style.dataset.tourSound = "";
  style.textContent = STYLE;
  (doc.head ?? doc.documentElement).append(style);
}

export interface FlightSoundHooks {
  voice: FlightVoice;
  /** The first flight runs (the switch shows only then). */
  flying(): boolean;
  toggle(): void;
  /** Opens the tour sound settings; missing: the line about a missing voice has no link. */
  settings?(): void;
}

export class FlightSoundSwitch {
  readonly element: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly word: HTMLElement;
  private readonly problem: HTMLElement;
  private readonly problemText: HTMLElement;
  private readonly settingsLink: HTMLButtonElement | null;
  private drawn = "";

  constructor(
    private readonly doc: Document,
    private readonly hooks: FlightSoundHooks,
  ) {
    styleTourSound(doc);
    this.word = h(doc, "span", {});
    this.button = button(doc, "", () => hooks.toggle(), { cls: "fs-toggle", attrs: { "aria-pressed": "false" } });
    this.problemText = h(doc, "span", {});
    const settings = hooks.settings;
    this.settingsLink = settings ? soundSettingsLink(doc, () => settings()) : null;
    this.problem = h(doc, "span", { cls: "fs-problem muted" }, this.problemText, ...(this.settingsLink ? [this.settingsLink] : []));
    this.element = h(doc, "div", { cls: "flight-sound" }, this.button, this.problem);
    this.element.hidden = true;
  }

  /** The switch is on screen. */
  get shown(): boolean {
    return !this.element.hidden;
  }

  contains(node: Node | null): boolean {
    return node !== null && this.element.contains(node);
  }

  render(): void {
    const voice = this.hooks.voice;
    const shown = this.hooks.flying();
    const on = voice.sound;
    const problem = shown ? voice.problem : null;
    const help = problem !== null && soundSettingsHelp(voice.problemReason);
    const key = `${shown}|${on}|${voice.supported}|${problem}|${help}|${localeVersion()}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.element.hidden = !shown;
    if (!shown) return;
    const b = this.button;
    b.textContent = "";
    b.append(this.icon(on ? "sound" : "mute"), this.word, h(this.doc, "kbd", { text: "V" }));
    this.word.textContent = m("sound");
    b.setAttribute("aria-pressed", String(on));
    b.disabled = !voice.supported;
    const label = !voice.supported ? m("noSpeech") : on ? m("on") : m("off");
    b.title = label;
    b.setAttribute("aria-label", label);
    this.problemText.textContent = problem ?? "";
    if (this.settingsLink) {
      this.settingsLink.hidden = !help;
      relabelSoundSettingsLink(this.settingsLink);
    }
    this.problem.hidden = problem === null;
  }

  private icon(name: "sound" | "mute"): SVGSVGElement {
    const svg = this.doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const shape of ICONS[name]) {
      const path = this.doc.createElementNS(SVG, "path");
      path.setAttribute("d", shape.d);
      if (shape.fill) path.setAttribute("class", "fill");
      svg.append(path);
    }
    return svg;
  }
}
