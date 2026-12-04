/**
 * The voice of the first flight. Plain logic without DOM: speaker and clock
 * are passed in, so it runs in Node tests. `FirstStart` tells it every caption and the end of the flight
 * (`FlightNarrator`); the shell switches the sound.
 *
 * - **Silent unless asked.** A flight starts silent with captions, the automatic one on the first opening as well
 *   as "Play the first flight" and I. Sound comes on with "First flight with sound" or the switch at the caption,
 *   and goes off again when the flight is over: the next flight is silent again.
 * - **From the station shown.** Switched on in the middle of a station, the voice reads its caption from the start;
 *   the station waits for the voice (`busy`), then the flight goes on.
 * - **The same voice as the tours.** One `TourSpeaker` with the tour sound settings (voice per language, speed);
 *   sentence by sentence, a short pause between them, a moment after the last one.
 * - **The language of the window.** The captions follow it; a change while one is read starts that caption again
 *   in the new words and voice, at the sentence it had reached.
 * - **Nothing stays stuck.** No voice for the language, speech blocked or a voice that stopped: the station goes on
 *   silently and the switch says why; a voice that never reports its end is cut after a generous estimate.
 */

import { locale } from "../i18n/i18n.js";
import { sentenceRuns } from "../ui/tour-text.js";
import type { FirstStartCaption, FlightNarrator } from "./first-start.js";
import {
  SENTENCE_GAP_MS,
  soundProblemText,
  speechWatchdogMs,
  type SpeechResult,
  type TourClock,
  type TourSpeaker,
} from "./tour-player.js";

/** After the last sentence of a caption the picture stays this long before the flight goes on. */
export const FLIGHT_LINGER_MS = 600;

export interface FlightVoiceOptions {
  speaker: TourSpeaker;
  clock: TourClock;
  /** The language the captions are written in now; default: the window's. */
  lang?: () => string;
  /** Sound, speaking or a problem changed (the switch redraws; a station waiting for the voice may go on). */
  changed: () => void;
}

/** The sentences of a caption, as they are read. */
export function captionSentences(text: string): string[] {
  const sentences = sentenceRuns(text).map((s) => s.text.trim()).filter((s) => s !== "");
  return sentences.length > 0 ? sentences : text.trim() === "" ? [] : [text.trim()];
}

export class FlightVoice implements FlightNarrator {
  private soundOn = false;
  private caption: FirstStartCaption | null = null;
  /** The words being read and the language they are read in. */
  private sentences: string[] = [];
  private readText = "";
  private readLang = "";
  private index = -1;
  /** Counts the starts of sentences, so an old end of speech is not taken for a new one. */
  private token = 0;
  private timer: unknown = null;
  private speaking = false;
  private lingering = false;
  private problemNow: { result: SpeechResult; lang: string } | null = null;

  constructor(private readonly options: FlightVoiceOptions) {}

  /** The user wants sound for this flight. */
  get sound(): boolean {
    return this.soundOn;
  }

  /** The browser can speak at all. */
  get supported(): boolean {
    return this.options.speaker.supported;
  }

  get busy(): boolean {
    return this.speaking || this.lingering;
  }

  /** Why the caption is not spoken, in the words of the window; null when sound works or is off. */
  get problem(): string | null {
    return this.soundOn && this.problemNow ? soundProblemText(this.problemNow.result, this.problemNow.lang) : null;
  }

  /** The reason behind `problem`; null when sound works or is off. */
  get problemReason(): SpeechResult | null {
    return this.soundOn && this.problemNow ? this.problemNow.result : null;
  }

  // --- from the first start ----------------------------------------------------------------------------------------

  station(caption: FirstStartCaption | null): void {
    this.stop();
    this.caption = caption;
    if (caption && this.voiced) this.read(0);
    this.options.changed();
  }

  ended(): void {
    this.stop();
    this.caption = null;
    this.soundOn = false;
    this.problemNow = null;
    this.options.changed();
  }

  // --- from the user -----------------------------------------------------------------------------------------------

  /** Sound on (the caption shown now is read from its start) or off (the voice stops at once). */
  setSound(on: boolean): void {
    if (on === this.soundOn) return;
    this.soundOn = on;
    this.problemNow = null;
    this.stop();
    if (on && this.caption && this.voiced) this.read(0);
    this.options.changed();
  }

  /** The window speaks another language: a caption being read goes on in the new words, from the same sentence. */
  relocalize(): void {
    const caption = this.caption;
    if (!caption || !this.busy) return;
    if (caption.text === this.readText && this.lang() === this.readLang) return;
    const at = this.lingering ? -1 : this.index;
    this.stop();
    const sentences = captionSentences(caption.text);
    if (at < 0 || sentences.length === 0) return this.options.changed();
    this.read(Math.min(at, sentences.length - 1));
    this.options.changed();
  }

  dispose(): void {
    this.stop();
    this.caption = null;
  }

  // --- reading -----------------------------------------------------------------------------------------------------

  private get voiced(): boolean {
    return this.soundOn && this.options.speaker.supported;
  }

  private lang(): string {
    return this.options.lang?.() ?? locale();
  }

  /** Reads the caption shown now from sentence `from`. */
  private read(from: number): void {
    const caption = this.caption!;
    this.readText = caption.text;
    this.readLang = this.lang();
    this.sentences = captionSentences(this.readText);
    if (this.sentences.length === 0) return;
    this.say(Math.max(0, Math.min(from, this.sentences.length - 1)));
  }

  private say(i: number): void {
    this.clearTimer();
    this.index = i;
    this.speaking = true;
    this.lingering = false;
    const sentence = this.sentences[i]!;
    const token = ++this.token;
    const pace = Math.min(1, Math.max(0.5, this.options.speaker.rate ?? 1));
    // A voice that never says it ended must not hold the flight (set first: a speaker may answer at once).
    this.wait(Math.round(speechWatchdogMs(sentence) / pace), () => this.spoken(token, "ended"));
    this.options.speaker.speak(sentence, this.readLang, (result) => this.spoken(token, result));
  }

  private spoken(token: number, result: SpeechResult): void {
    if (token !== this.token || !this.speaking) return;
    this.speaking = false;
    this.clearTimer();
    if (result !== "ended") {
      // Silent for the rest of this station; the next one tries again.
      this.problemNow = { result, lang: this.readLang };
      this.token++;
      this.options.changed();
      return;
    }
    this.problemNow = null;
    if (this.index + 1 < this.sentences.length) {
      this.speaking = true;
      this.wait(SENTENCE_GAP_MS, () => this.say(this.index + 1));
      return;
    }
    this.lingering = true;
    this.wait(FLIGHT_LINGER_MS, () => {
      this.lingering = false;
      this.options.changed();
    });
    this.options.changed();
  }

  /** Stops the voice and the timers; the caption stays. */
  private stop(): void {
    this.token++;
    this.clearTimer();
    if (this.speaking) this.options.speaker.cancel();
    this.speaking = false;
    this.lingering = false;
    this.index = -1;
  }

  private wait(ms: number, fn: () => void): void {
    this.clearTimer();
    const handle = this.options.clock.setTimeout(() => {
      if (this.timer !== handle) return;
      this.timer = null;
      fn();
    }, ms);
    this.timer = handle;
  }

  private clearTimer(): void {
    if (this.timer !== null) this.options.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
