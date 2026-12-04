/**
 * The tour sound of the window in one piece: the settings (`TourVoiceControl`), the voice of the first flight
 * (`FlightVoice`) with its switch at the caption, and the section of the panel Settings. The window shell creates it
 * once and asks it at a few places: the speaker of the tour bar, the input that skips the flight, the caption, the
 * panels Settings and Tours, a change of language.
 *
 * One voice at a time per window: tours, the first flight and the sample each have a speaker of their own on the same
 * `speechSynthesis`, and each new sentence stops what the others were saying. Across windows only the leading one
 * flies and speaks: a window that stops leading cancels its flight, and its voice goes with it.
 *
 * The key V switches the sound of whatever runs (`sound-key.ts`): the first flight, a tour, the interface guide. The
 * shell connects the tour and the guide (`connect`) and hands every key to `soundKey` before anything else sees it.
 */

import { messages } from "../i18n/i18n.js";
import { button } from "../ui/dom.js";
import { FlightSoundSwitch } from "../ui/flight-sound.js";
import { TourVoicePanel } from "../ui/tour-voice-panel.js";
import type { FirstStart, SeenStorage } from "./first-start.js";
import { FlightVoice } from "./flight-voice.js";
import { isSoundKey, soundOwner, type SoundOwner } from "./sound-key.js";
import type { TourClock } from "./tour-player.js";
import { BrowserSpeaker } from "./tour-speech.js";
import { TourVoiceControl } from "./tour-voice.js";

const m = messages("tour.sound", {
  withSound: { en: "First flight with sound", de: "Erstflug mit Ton" },
  withSoundHint: { en: "The flight over the solution, its subtitles read aloud (switch the voice off with V)", de: "Der Flug über die Solution, die Untertitel vorgelesen (Stimme mit V ausschalten)" },
  noSpeech: { en: "This browser cannot speak: the flight shows subtitles only", de: "Dieser Browser kann nicht sprechen: Der Flug zeigt nur Untertitel" },
});

export interface TourSoundOptions {
  doc: Document;
  /** Where the settings are kept (`cookieStorage`). */
  storage: SeenStorage | null;
  firstStart: FirstStart;
  /** The caption of the first flight; the switch goes into it. */
  caption: HTMLElement;
  /** Opens the panel Settings at the section "Tour sound" (the hint "no voice" links there). */
  openSettings?(): void;
}

/** Something else with sound the key V switches: a tour, the interface guide. */
export interface SoundSource {
  /** It runs now. */
  running(): boolean;
  /** Its sound is on. */
  on(): boolean;
  /** Sound on or off. */
  toggle(): void;
}

const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
/** A widget whose letters are its own: the tree of the panel Structure jumps to names as they are typed. */
const ownLetters = (t: EventTarget | null) => t instanceof Element && t.closest("[role='tree']") !== null;

export class TourSound {
  readonly control: TourVoiceControl;
  readonly flight: FlightVoice;
  readonly panel: TourVoicePanel;
  readonly switch: FlightSoundSwitch;
  private readonly win: Window | null;
  private readonly sampleSpeaker: BrowserSpeaker;
  private readonly sources: Partial<Record<"guide" | "tour", SoundSource>> = {};

  constructor(private readonly options: TourSoundOptions) {
    const { doc, firstStart } = options;
    this.win = doc.defaultView;
    this.control = new TourVoiceControl(options.storage);
    const clock: TourClock = { now: () => performance.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
    let drawn = false;
    this.flight = new FlightVoice({
      speaker: BrowserSpeaker.fromWindow(this.win, this.control),
      clock,
      changed: () => {
        firstStart.narrationChanged();
        if (drawn) this.switch.render();
      },
    });
    firstStart.narrator = this.flight;
    this.switch = new FlightSoundSwitch(doc, {
      voice: this.flight,
      flying: () => firstStart.phase === "flight",
      toggle: () => this.toggle(),
      ...(options.openSettings ? { settings: options.openSettings } : {}),
    });
    options.caption.append(this.switch.element);
    drawn = true;
    this.sampleSpeaker = BrowserSpeaker.fromWindow(this.win, this.control);
    const sampler = this.sampleSpeaker;
    this.panel = new TourVoicePanel(doc, {
      control: this.control,
      supported: sampler.supported,
      voices: () => sampler.voices(),
      onVoices: (listener) => void sampler.onVoices(listener),
      sample: (text, lang, done) => sampler.speak(text, lang, done),
    });
  }

  /** A speaker for the tour bar, with the same settings. */
  tourSpeaker(): BrowserSpeaker {
    return BrowserSpeaker.fromWindow(this.win, this.control);
  }

  /** The switch at the caption shows (the flight runs), so the caption stays on screen between its stations. */
  get flying(): boolean {
    return this.options.firstStart.phase === "flight";
  }

  /**
   * Input that does not skip the first flight (the shell asks before it counts an input): the sound switch by pointer,
   * Enter or Space, and Tab, which only walks the focus, so the keyboard can reach the switch. The key V is
   * `soundKey`'s, asked first.
   */
  spares(e: Event): boolean {
    const target = e.target instanceof Node ? e.target : null;
    if (!(e instanceof KeyboardEvent)) return this.switch.contains(target);
    if (!this.flying) return false;
    if (e.key === "Tab") return true;
    return this.switch.contains(target) && (e.key === "Enter" || e.key === " ");
  }

  /** A tour or the interface guide joins the key V. */
  connect(owner: "guide" | "tour", source: SoundSource): void {
    this.sources[owner] = source;
  }

  /** What V switches now; null when nothing with sound runs. */
  soundOwner(): SoundOwner | null {
    const { guide, tour } = this.sources;
    return soundOwner({
      flight: { running: this.flying, on: this.flight.sound },
      ...(guide ? { guide: { running: guide.running(), on: guide.on() } } : {}),
      ...(tour ? { tour: { running: tour.running(), on: tour.on() } } : {}),
    });
  }

  /** The sound of what runs now on or off (V, the search); false when nothing with sound runs. */
  toggleSound(): boolean {
    const owner = this.soundOwner();
    if (owner === null) return false;
    if (owner === "flight") this.toggle();
    else this.sources[owner]!.toggle();
    return true;
  }

  /**
   * The key V, before any other handler of the window sees it (the shell calls it first in the capture phase): it
   * switches the sound of what runs and goes no further, wherever the focus is, in the tour bar, the guide's card, a
   * panel or the draft. Not in a text field or the tree of the panel Structure (their letters are theirs), and not
   * when nothing with sound runs. True: the key was taken.
   */
  soundKey(e: Event): boolean {
    if (!(e instanceof KeyboardEvent) || e.type !== "keydown" || !isSoundKey(e) || typing(e.target) || ownLetters(e.target)) return false;
    if (this.soundOwner() === null) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) this.toggleSound();
    return true;
  }

  /** Sound of the running flight on or off. */
  toggle(): void {
    if (!this.flying || !this.flight.supported) return;
    this.flight.setSound(!this.flight.sound);
  }

  /** The caption was drawn: the switch follows. */
  renderCaption(): void {
    this.switch.render();
  }

  /** The window speaks another language: the caption being read goes on in it; the switch in new words. */
  relocalize(): void {
    this.flight.relocalize();
    this.switch.render();
  }

  /** The section of the panel Settings (the same element each time; it keeps its fields). */
  settingsSection(): HTMLElement {
    return this.panel.render();
  }

  /** "First flight with sound" for the panel Tours, beside the plain start; `replay` starts the flight. */
  withSoundButton(replay: () => void): HTMLButtonElement {
    const supported = this.flight.supported;
    const b = button(this.options.doc, m("withSound"), () => {
      replay();
      // A flight that did not start (no city yet) gets no sound for later.
      if (this.flying) this.flight.setSound(true);
    }, { title: supported ? m("withSoundHint") : m("noSpeech") });
    b.disabled = !supported;
    return b;
  }
}
