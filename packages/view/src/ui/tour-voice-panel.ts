/**
 * The tour sound settings in the panel Settings: a voice per language with a listening sample, and the
 * speed. What it shows comes from `tour-voice.ts` (tested in Node); this part only draws it and passes the choices
 * on. The section is built once and kept: the panel appends the same element whenever it redraws, and the section
 * updates its own fields, so a choice never takes the focus away. Voice names come from the system and are set as
 * text only.
 */

import { LOCALES, locale, localeVersion, messages } from "../i18n/i18n.js";
import { RATE_MAX, RATE_MIN, RATE_STEP, sampleSentence, voiceState, type TourVoiceControl } from "../app/tour-voice.js";
import type { VoiceLike } from "../app/tour-speech.js";
import type { SpeechResult } from "../app/tour-player.js";
import { soundProblemText } from "../app/tour-player.js";
import { button, h } from "./dom.js";
import { styleTourSound } from "./flight-sound.js";
import { languageName } from "./tour-text.js";

const m = messages("tour.voice", {
  section: { en: "Tour sound", de: "Tourton" },
  intro: {
    en: "Tours and the first flight start silent with subtitles; switch sound on to hear them. Voice and speed hold for both.",
    de: "Touren und der Erstflug starten stumm mit Untertiteln; schalte den Ton ein, um sie zu hören. Stimme und Tempo gelten für beide.",
  },
  noSpeech: { en: "This browser cannot speak: tours and the first flight show subtitles only.", de: "Dieser Browser kann nicht sprechen: Touren und der Erstflug zeigen nur Untertitel." },
  noVoices: { en: "The system has not listed its voices yet.", de: "Das System hat seine Stimmen noch nicht gemeldet." },
  voiceFor: { en: "Voice for {language}", de: "Stimme für {language}" },
  automatic: { en: "Automatic: {voice}", de: "Automatisch: {voice}" },
  automaticNone: { en: "Automatic", de: "Automatisch" },
  none: { en: "No voice for {language} on this system: subtitles only.", de: "Keine Stimme für {language} auf diesem System: nur Untertitel." },
  missing: { en: "The chosen voice “{voice}” is missing on this system: the automatic one speaks.", de: "Die gewählte Stimme „{voice}“ fehlt auf diesem System: Es spricht die automatische." },
  listen: { en: "Listen", de: "Anhören" },
  listenTitle: { en: "A short sample in this voice and speed", de: "Eine kurze Hörprobe in dieser Stimme und diesem Tempo" },
  speed: { en: "Speed", de: "Tempo" },
  speedValue: { en: "{rate}×", de: "{rate}×" },
  speedNormal: { en: "Normal", de: "Normal" },
  pieces: {
    en: "Texts are read sentence by sentence, long sentences in pieces: pause, next and skip stop the voice at once, and the subtitles follow it.",
    de: "Texte werden Satz für Satz gelesen, lange Sätze in Stücken: Anhalten, Weiter und Überspringen stoppen die Stimme sofort, und die Untertitel laufen mit.",
  },
  room: {
    en: "No room sound (hall, cinema): the browser's voice cannot be routed through an audio effect.",
    de: "Kein Raumklang (Halle, Kino): Die Stimme des Browsers lässt sich nicht durch einen Audioeffekt leiten.",
  },
});

export interface TourVoicePanelHooks {
  control: TourVoiceControl;
  /** The browser can speak at all. */
  supported: boolean;
  /** The voices of the system as known now. */
  voices(): VoiceLike[];
  /** Calls back when the browser lists its voices. */
  onVoices(listener: () => void): void;
  /** Plays the sample sentence in a language; `done` with how it ended. */
  sample(text: string, lang: string, done: (result: SpeechResult) => void): void;
}

interface Row {
  lang: string;
  select: HTMLSelectElement;
  note: HTMLElement;
  listen: HTMLButtonElement;
}

export class TourVoicePanel {
  readonly element: HTMLElement;
  private rows: Row[] = [];
  private rate: HTMLInputElement | null = null;
  private rateValue: HTMLOutputElement | null = null;
  private status: HTMLElement | null = null;
  /** What the section was built for: language of the window and the list of voices. */
  private builtFor = "";

  constructor(
    private readonly doc: Document,
    private readonly hooks: TourVoicePanelHooks,
  ) {
    styleTourSound(doc);
    this.element = h(doc, "div", { cls: "tour-voice" });
    hooks.onVoices(() => this.render());
    hooks.control.subscribe(() => this.update());
  }

  /** Draws the section for the language and voices of now; returns the element to append. */
  render(): HTMLElement {
    const voices = this.hooks.voices();
    const key = `${localeVersion()}|${this.hooks.supported}|${voices.map((v) => `${v.name}@${v.lang}`).join("|")}`;
    if (key !== this.builtFor) {
      this.builtFor = key;
      this.build(voices);
    }
    this.update();
    return this.element;
  }

  private build(voices: VoiceLike[]): void {
    const doc = this.doc;
    const root = this.element;
    root.textContent = "";
    this.rows = [];
    this.rate = null;
    this.rateValue = null;
    root.append(h(doc, "h3", { text: m("section") }));
    if (!this.hooks.supported) {
      root.append(h(doc, "p", { cls: "muted", text: m("noSpeech") }));
      return;
    }
    root.append(h(doc, "p", { cls: "muted", text: m("intro") }));
    if (voices.length === 0) root.append(h(doc, "p", { cls: "muted", text: m("noVoices") }));
    // The window's language first.
    const langs = [locale(), ...LOCALES.filter((l) => l !== locale())];
    for (const lang of langs) {
      const id = `tour-voice-${lang}`;
      const name = languageName(lang);
      const select = h(doc, "select", { attrs: { id } });
      select.addEventListener("change", () => this.hooks.control.setVoice(lang, select.value === "" ? null : select.value));
      const listen = button(doc, m("listen"), () => this.listen(lang, listen), { title: m("listenTitle") });
      const note = h(doc, "p", { cls: "muted tv-note" });
      const label = h(doc, "label", { text: m("voiceFor", { language: name }), attrs: { for: id } });
      root.append(h(doc, "div", { cls: "tv-row" }, label, select, listen), note);
      this.rows.push({ lang, select, note, listen });
    }
    const rate = h(doc, "input", { attrs: { type: "range", min: String(RATE_MIN), max: String(RATE_MAX), step: String(RATE_STEP), "aria-label": m("speed") } });
    const value = h(doc, "output", {});
    rate.addEventListener("input", () => {
      value.textContent = this.rateText(rate.valueAsNumber);
    });
    rate.addEventListener("change", () => this.hooks.control.setRate(rate.valueAsNumber));
    this.rate = rate;
    this.rateValue = value;
    root.append(h(doc, "label", { cls: "acts tv-speed" }, doc.createTextNode(m("speed")), rate, value));
    this.status = h(doc, "p", { cls: "muted", attrs: { role: "status", "aria-live": "polite" } });
    root.append(this.status, h(doc, "p", { cls: "muted", text: m("pieces") }), h(doc, "p", { cls: "muted", text: m("room") }));
  }

  /** The fields show the settings of now (built elements stay; the focus with them). */
  private update(): void {
    const settings = this.hooks.control.settings;
    const voices = this.hooks.voices();
    for (const row of this.rows) {
      const state = voiceState(voices, row.lang, settings);
      const name = languageName(row.lang);
      // The region only where the language has voices of several regions (de-DE, de-AT).
      const regions = new Set(state.options.map((v) => v.lang.toLowerCase())).size > 1;
      const wanted = [
        { value: "", text: state.automatic ? m("automatic", { voice: state.automatic.name }) : m("automaticNone") },
        ...state.options.map((v) => ({ value: v.name, text: regions ? `${v.name} · ${v.lang}` : v.name })),
      ];
      const now = [...row.select.options].map((o) => `${o.value}\u0001${o.text}`).join("\u0002");
      if (now !== wanted.map((o) => `${o.value}\u0001${o.text}`).join("\u0002")) {
        row.select.textContent = "";
        for (const o of wanted) row.select.append(h(this.doc, "option", { text: o.text, attrs: { value: o.value } }));
      }
      row.select.value = state.chosen?.name ?? "";
      row.select.disabled = voices.length > 0 && state.options.length === 0;
      row.listen.disabled = row.select.disabled;
      const note = state.missing ? m("missing", { voice: state.missing }) : voices.length > 0 && !state.automatic ? m("none", { language: name }) : "";
      row.note.textContent = note;
      row.note.hidden = note === "";
    }
    if (this.rate && this.rateValue && this.doc.activeElement !== this.rate) {
      this.rate.value = String(settings.rate);
      this.rateValue.textContent = this.rateText(settings.rate);
    }
  }

  private rateText(rate: number): string {
    return Math.abs(rate - 1) < 1e-6 ? m("speedNormal") : m("speedValue", { rate: rate.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 }) });
  }

  private listen(lang: string, from: HTMLButtonElement): void {
    if (this.status) this.status.textContent = "";
    from.setAttribute("aria-busy", "true");
    this.hooks.sample(sampleSentence(lang), lang, (result) => {
      from.removeAttribute("aria-busy");
      const problem = result === "ended" ? null : soundProblemText(result, languageName(lang));
      if (this.status) this.status.textContent = problem ?? "";
    });
  }
}
