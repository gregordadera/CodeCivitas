/**
 * Speech for the tour bar and the first flight (Web Speech in the window, sentence by sentence; sound is an
 * extra). The browser's `speechSynthesis` behind `TourSpeaker`; `pickVoice` chooses the voice for the tour's language
 * and is tested in Node. Without a voice for the language the tour stays silent and shows its subtitles.
 *
 * Voice and speed come from the tour sound settings (`SpeechTuning`, `tour-voice.ts`) when the window passes them;
 * a long sentence is spoken in pieces (`speechChunks`) and reported as one.
 */

import type { SpeechResult, TourSpeaker } from "./tour-player.js";
import type { SpeechTuning } from "./tour-voice.js";

/** The parts of `SpeechSynthesisVoice` the choice looks at. */
export interface VoiceLike {
  lang: string;
  name: string;
  default: boolean;
  localService: boolean;
}

const norm = (lang: string) => lang.replace(/_/g, "-").toLowerCase();
const base = (lang: string) => norm(lang).split("-")[0]!;
/** The region a bare language is spoken in first, where it is not the language's own code ("en" → en-US). */
const HOME: Record<string, string> = { en: "en-us", pt: "pt-br", zh: "zh-cn", ja: "ja-jp", ko: "ko-kr", sv: "sv-se", da: "da-dk", cs: "cs-cz", el: "el-gr", uk: "uk-ua" };

/**
 * The voice for a language tag: the exact tag first ("de-AT"), else the same language ("de" → "de-DE"), its home
 * region before others. Among equals: voices of this computer first (`localService`: the text stays here; a browser
 * may offer voices its vendor computes online, Edge's "Online (Natural)" ones), then natural (neural) voices, then the
 * system's default. A voice chosen in Settings (Tour sound) is not picked here. Null when the system has no voice for
 * the language.
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], lang: string): V | null {
  const want = norm(lang);
  const rank = (v: V) => (v.localService ? 4 : 0) + (/natural|neural/i.test(v.name) ? 2 : 0) + (v.default ? 1 : 0);
  const best = (list: V[]) => list.sort((a, b) => rank(b) - rank(a))[0] ?? null;
  const exact = voices.filter((v) => norm(v.lang) === want);
  if (exact.length > 0) return best(exact);
  const same = voices.filter((v) => base(v.lang) === base(want));
  if (same.length === 0) return null;
  const home = HOME[base(want)] ?? `${base(want)}-${base(want)}`;
  const homeVoices = same.filter((v) => norm(v.lang) === home);
  return best(homeVoices.length > 0 ? homeVoices : same);
}

/** The longest piece spoken in one utterance (about twelve seconds at rate 1). */
export const CHUNK_MAX = 180;

/**
 * A sentence as the voice reads it: the middle dot of the captions ("Largest district: X · 12 buildings") becomes a
 * pause (a comma), spaces are tidied.
 */
export function speechText(text: string): string {
  return text.replace(/\s*·\s*/g, ", ").replace(/\s+/g, " ").trim();
}

/**
 * A sentence in pieces of at most `max` characters, so no utterance runs into the time limit some browser voices
 * have (about fifteen seconds) and a stop never waits for a long one. A short sentence stays whole; a long one is cut
 * after a comma, semicolon, colon or dash, a clause that is still too long between two words; never inside a word.
 */
export function speechChunks(text: string, max = CHUNK_MAX): string[] {
  const t = speechText(text);
  if (t === "") return [];
  if (t.length <= max) return [t];
  const out: string[] = [];
  let piece = "";
  const push = (part: string) => {
    if (piece === "") piece = part;
    else if (piece.length + 1 + part.length <= max) piece += " " + part;
    else {
      out.push(piece);
      piece = part;
    }
  };
  for (const clause of t.split(/(?<=[,;:–—])\s+/)) {
    if (clause.length <= max) push(clause);
    else for (const word of clause.split(" ")) push(word);
  }
  if (piece !== "") out.push(piece);
  return out;
}

/** The pieces of the Web Speech API the speaker uses, so a test or an older browser can pass something else. */
export interface SynthLike {
  getVoices(): (VoiceLike & object)[];
  speak(utterance: unknown): void;
  cancel(): void;
  addEventListener?(type: "voiceschanged", listener: () => void): void;
  removeEventListener?(type: "voiceschanged", listener: () => void): void;
}

interface UtteranceLike {
  text: string;
  lang: string;
  voice: unknown;
  rate: number;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
}

/** Longest wait for the list of voices, which Chrome fills only after the page has loaded. */
const VOICES_WAIT_MS = 1000;

/** `speechSynthesis` of the browser as a `TourSpeaker`. */
export class BrowserSpeaker implements TourSpeaker {
  readonly supported: boolean;
  private generation = 0;
  /** Held, so the browser does not collect the utterance before its end event (Chrome). */
  private current: UtteranceLike | null = null;
  private voicesReady: Promise<void>;

  constructor(
    private readonly synth: SynthLike | undefined,
    private readonly Utterance: (new (text: string) => UtteranceLike) | undefined,
    private readonly tuning: SpeechTuning | null = null,
  ) {
    this.supported = synth !== undefined && Utterance !== undefined;
    this.voicesReady = new Promise<void>((resolve) => {
      if (!synth || synth.getVoices().length > 0) return resolve();
      synth.addEventListener?.("voiceschanged", () => resolve());
      setTimeout(resolve, VOICES_WAIT_MS);
    });
  }

  /** The browser's speech, or one that cannot speak. */
  static fromWindow(win: Window | null | undefined, tuning: SpeechTuning | null = null): BrowserSpeaker {
    const w = win as (Window & { speechSynthesis?: SynthLike; SpeechSynthesisUtterance?: new (text: string) => UtteranceLike }) | null | undefined;
    return new BrowserSpeaker(w?.speechSynthesis, w?.SpeechSynthesisUtterance, tuning);
  }

  /** Speed of the voice (the settings'), so the player can guess how long a sentence takes. */
  get rate(): number {
    return this.tuning?.rate ?? 1;
  }

  /** The voices of the system as known now (empty until the browser has listed them). */
  voices(): VoiceLike[] {
    return this.synth?.getVoices() ?? [];
  }

  /** Calls back when the browser lists its voices (again); returns a function that stops it. */
  onVoices(listener: () => void): () => void {
    const synth = this.synth;
    if (!synth?.addEventListener) return () => {};
    synth.addEventListener("voiceschanged", listener);
    return () => synth.removeEventListener?.("voiceschanged", listener);
  }

  /** The voice a language would be spoken in now; null: none, or the voices are not known yet. */
  voiceFor(lang: string): VoiceLike | null {
    const voices = this.voices();
    return voices.length === 0 ? null : (this.tuning?.voice(voices, lang) ?? pickVoice(voices, lang));
  }

  speak(text: string, lang: string, done: (result: SpeechResult) => void): void {
    const synth = this.synth;
    const Utterance = this.Utterance;
    if (!synth || !Utterance) return done("failed");
    const generation = ++this.generation;
    synth.cancel();
    const finish = (result: SpeechResult) => {
      if (generation !== this.generation) return;
      this.generation++;
      this.current = null;
      done(result);
    };
    void this.voicesReady.then(() => {
      if (generation !== this.generation) return;
      const voices = synth.getVoices();
      const voice = voices.length > 0 ? (this.tuning?.voice(voices, lang) ?? pickVoice(voices, lang)) : null;
      // The voices are known and none speaks this language: silent, with subtitles.
      if (voices.length > 0 && !voice) return finish("no-voice");
      const pieces = speechChunks(text);
      if (pieces.length === 0) return finish("ended");
      // The pieces one after the other; the sentence has ended with the last one.
      const say = (k: number) => {
        const u = new Utterance(pieces[k]!);
        u.lang = voice?.lang ?? lang;
        if (voice) u.voice = voice;
        u.rate = this.rate;
        u.onend = () => {
          if (generation !== this.generation) return;
          if (k + 1 < pieces.length) say(k + 1);
          else finish("ended");
        };
        u.onerror = (e) => {
          // A cancel of ours ends the sentence on purpose; the generation has moved on already.
          if (e.error === "interrupted" || e.error === "canceled") return finish("ended");
          finish(e.error === "not-allowed" ? "blocked" : e.error === "language-unavailable" || e.error === "voice-unavailable" ? "no-voice" : "failed");
        };
        this.current = u;
        synth.speak(u);
      };
      say(0);
    });
  }

  cancel(): void {
    this.generation++;
    this.current = null;
    this.synth?.cancel();
  }
}
