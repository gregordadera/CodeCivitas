/**
 * Tour sound settings ("Tourton"): one place for how the window speaks, shared by the tour bar, the first
 * flight and later guides. Plain logic without DOM; the browser side is `BrowserSpeaker` (`tour-speech.ts`) and the
 * section of the panel Settings (`ui/tour-voice-panel.ts`).
 *
 * - **A voice per language.** The user may choose a voice for each language (by its base code, "de"); without a choice
 *   the window takes the best one by itself (`pickVoice`). A chosen voice the system no longer has (another machine,
 *   an update) counts as no choice, and the settings say so.
 * - **Speed.** One rate for every voice, `RATE_MIN` to `RATE_MAX`, 1 being the system's own pace.
 * - **Reading in pieces.** Texts are spoken sentence by sentence, so pause, next and skip cut in at once and
 *   the subtitles follow the voice. A long sentence is spoken in pieces at its commas (`speechChunks` in
 *   `tour-speech.ts`): some browser voices stop after about fifteen seconds of one utterance.
 * - **A sample.** `sampleSentence` is the short sentence the settings play in the chosen voice and speed.
 * - **Kept like the other settings of the view:** in a cookie (`cookieStorage`), since the server's port may change.
 *   Only the voice names and the rate are stored, never a path.
 * - **No room sound.** `speechSynthesis` plays straight to the speakers and gives no audio stream, so its voice cannot
 *   be routed through Web Audio: a hall or cinema echo on it is not possible, and nothing here pretends otherwise.
 */

import type { SeenStorage } from "./first-start.js";
import { pickVoice, type VoiceLike } from "./tour-speech.js";

/** What the speaker needs from the settings: which voice for a language, and how fast. */
export interface SpeechTuning {
  voice<V extends VoiceLike>(voices: readonly V[], lang: string): V | null;
  readonly rate: number;
}

export interface TourVoiceSettings {
  /** The voice chosen per language (base code, lower case: "de"), by its name. A missing language: automatic. */
  readonly voices: Readonly<Record<string, string>>;
  /** Speed of every voice; 1 is the system's own pace. */
  readonly rate: number;
}

/** Cookie that keeps the settings (JSON: `{"r":1.1,"v":{"de":"…"}}`). */
export const TOUR_VOICE_COOKIE = "codecivitas_tour_voice";
export const RATE_MIN = 0.7;
export const RATE_MAX = 1.5;
export const RATE_STEP = 0.05;
export const DEFAULT_TOUR_VOICE: TourVoiceSettings = Object.freeze({ voices: Object.freeze({}), rate: 1 });
/** Longest voice name kept; a longer one is no name of a voice. */
const NAME_MAX = 200;

const norm = (lang: string) => lang.replace(/_/g, "-").toLowerCase();
/** "de-AT" → "de". */
export const baseLang = (lang: string) => norm(lang).split("-")[0]!;

/** A rate in range and on its step; anything that is no number is 1. */
export function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  const r = Math.min(RATE_MAX, Math.max(RATE_MIN, rate));
  return Number((Math.round(r / RATE_STEP) * RATE_STEP).toFixed(2));
}

/** The settings a stored value means; anything broken is left out, nothing at all is the default. */
export function parseTourVoice(value: string | null | undefined): TourVoiceSettings {
  if (!value) return DEFAULT_TOUR_VOICE;
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return DEFAULT_TOUR_VOICE;
  }
  if (typeof raw !== "object" || raw === null) return DEFAULT_TOUR_VOICE;
  const r = (raw as { r?: unknown }).r;
  const v = (raw as { v?: unknown }).v;
  const voices: Record<string, string> = {};
  if (typeof v === "object" && v !== null) {
    for (const [lang, name] of Object.entries(v)) {
      if (/^[a-z]{2,3}$/.test(lang) && typeof name === "string" && name.trim() !== "" && name.length <= NAME_MAX) voices[lang] = name;
    }
  }
  return { voices, rate: typeof r === "number" ? clampRate(r) : 1 };
}

/** The stored form of the settings; null: the default, nothing to store. */
export function formatTourVoice(settings: TourVoiceSettings): string | null {
  const voices = Object.keys(settings.voices).length > 0 ? settings.voices : undefined;
  if (!voices && settings.rate === 1) return null;
  return JSON.stringify({ ...(settings.rate !== 1 ? { r: settings.rate } : {}), ...(voices ? { v: voices } : {}) });
}

/** The voice a language is spoken in: the chosen one while the system has it, else the best one (`pickVoice`). */
export function voiceFor<V extends VoiceLike>(voices: readonly V[], lang: string, settings: TourVoiceSettings): V | null {
  const chosen = settings.voices[baseLang(lang)];
  if (chosen) {
    const voice = voices.find((v) => v.name === chosen && baseLang(v.lang) === baseLang(lang));
    if (voice) return voice;
  }
  return pickVoice(voices, lang);
}

/** What the settings show for a language. */
export interface VoiceState<V extends VoiceLike> {
  /** The voices of the language: the automatic one first, then by name. */
  options: V[];
  /** The voice the window takes by itself; null: none for the language. */
  automatic: V | null;
  /** The chosen voice, while the system has it; null: automatic. */
  chosen: V | null;
  /** A chosen voice the system does not have (now): its name. */
  missing: string | null;
}

export function voiceState<V extends VoiceLike>(voices: readonly V[], lang: string, settings: TourVoiceSettings): VoiceState<V> {
  const base = baseLang(lang);
  const own = voices.filter((v) => baseLang(v.lang) === base);
  const automatic = pickVoice(own, lang);
  const options = [...own].sort((a, b) => (a === automatic ? -1 : b === automatic ? 1 : a.name.localeCompare(b.name) || a.lang.localeCompare(b.lang)));
  const name = settings.voices[base];
  const chosen = name ? (own.find((v) => v.name === name) ?? null) : null;
  return { options, automatic, chosen, missing: name && !chosen && voices.length > 0 ? name : null };
}

/** The sentence of the listening sample, in the language it is spoken in (not the window's). */
const SAMPLES: Readonly<Record<string, string>> = {
  en: "This is how tours and the first flight sound in CodeCivitas.",
  de: "So klingen Touren und der Erstflug in CodeCivitas.",
};

/** The sample sentence for a language; English where there is none of its own. */
export function sampleSentence(lang: string): string {
  return SAMPLES[baseLang(lang)] ?? SAMPLES.en!;
}

/**
 * The settings held for the window: read once from the storage, written on every change, with listeners for the
 * parts of the window that show them. The speaker asks it for voice and rate at each sentence (`SpeechTuning`), so a
 * change holds from the next sentence on.
 */
export class TourVoiceControl implements SpeechTuning {
  private now: TourVoiceSettings;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: SeenStorage | null = null) {
    let stored: string | null = null;
    try {
      stored = storage?.getItem(TOUR_VOICE_COOKIE) ?? null;
    } catch {
      // Storage blocked: the default.
    }
    this.now = parseTourVoice(stored);
  }

  get settings(): TourVoiceSettings {
    return this.now;
  }

  get rate(): number {
    return this.now.rate;
  }

  voice<V extends VoiceLike>(voices: readonly V[], lang: string): V | null {
    return voiceFor(voices, lang, this.now);
  }

  /** A voice for a language; null: automatic again. */
  setVoice(lang: string, name: string | null): void {
    const base = baseLang(lang);
    const voices = { ...this.now.voices };
    if (name === null || name === "") delete voices[base];
    else voices[base] = name.slice(0, NAME_MAX);
    this.set({ ...this.now, voices });
  }

  setRate(rate: number): void {
    this.set({ ...this.now, rate: clampRate(rate) });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: TourVoiceSettings): void {
    if (next.rate === this.now.rate && JSON.stringify(next.voices) === JSON.stringify(this.now.voices)) return;
    this.now = next;
    try {
      // The default needs no cookie; an empty value reads as the default.
      this.storage?.setItem(TOUR_VOICE_COOKIE, formatTourVoice(next) ?? "");
    } catch {
      // Storage blocked or full: the settings hold for this page.
    }
    for (const listener of [...this.listeners]) listener();
  }
}
