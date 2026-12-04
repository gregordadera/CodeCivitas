import { describe, expect, it } from "vitest";
import { BrowserSpeaker, speechChunks, speechText, type SynthLike, type VoiceLike } from "../src/app/tour-speech.js";
import type { SpeechResult } from "../src/app/tour-player.js";
import {
  clampRate,
  DEFAULT_TOUR_VOICE,
  formatTourVoice,
  parseTourVoice,
  sampleSentence,
  TOUR_VOICE_COOKIE,
  TourVoiceControl,
  voiceFor,
  voiceState,
} from "../src/app/tour-voice.js";
import { MemoryStorage } from "./first-start-fakes.js";

const voice = (lang: string, name = lang, over: Partial<VoiceLike> = {}): VoiceLike => ({ lang, name, default: false, localService: true, ...over });
const VOICES = [
  voice("en-US", "David"),
  voice("en-US", "Aria Online (Natural)", { localService: false }),
  voice("en-GB", "George"),
  voice("de-DE", "Hedda"),
  voice("de-DE", "Katja Online (Natural)", { localService: false }),
  voice("de-AT", "Michael"),
];

describe("the stored settings", () => {
  it("read back what was written", () => {
    const settings = { voices: { de: "Hedda", en: "George" }, rate: 1.2 };
    expect(parseTourVoice(formatTourVoice(settings))).toEqual(settings);
  });
  it("need no cookie for the default", () => {
    expect(formatTourVoice(DEFAULT_TOUR_VOICE)).toBeNull();
    expect(parseTourVoice(null)).toEqual(DEFAULT_TOUR_VOICE);
    expect(parseTourVoice("")).toEqual(DEFAULT_TOUR_VOICE);
  });
  it("leave out what is broken", () => {
    expect(parseTourVoice("{nope")).toEqual(DEFAULT_TOUR_VOICE);
    expect(parseTourVoice("42")).toEqual(DEFAULT_TOUR_VOICE);
    expect(parseTourVoice(JSON.stringify({ r: "fast", v: { de: 3, "../x": "A", en: "", fr: "Julie" } }))).toEqual({ voices: { fr: "Julie" }, rate: 1 });
    expect(parseTourVoice(JSON.stringify({ r: 9 })).rate).toBe(1.5);
  });
  it("keep the speed in range and on its steps", () => {
    expect(clampRate(0.2)).toBe(0.7);
    expect(clampRate(3)).toBe(1.5);
    expect(clampRate(1.12)).toBe(1.1);
    expect(clampRate(1.13)).toBe(1.15);
    expect(clampRate(Number.NaN)).toBe(1);
    expect(clampRate(1)).toBe(1);
  });
});

describe("the voice for a language", () => {
  it("is the best one by itself, as pickVoice chooses", () => {
    expect(voiceFor(VOICES, "de", DEFAULT_TOUR_VOICE)?.name).toBe("Hedda");
    expect(voiceFor(VOICES, "en", DEFAULT_TOUR_VOICE)?.name).toBe("David");
  });
  it("is the chosen one for every region of the language", () => {
    const settings = { voices: { de: "Hedda" }, rate: 1 };
    expect(voiceFor(VOICES, "de", settings)?.name).toBe("Hedda");
    expect(voiceFor(VOICES, "de-AT", settings)?.name).toBe("Hedda");
    expect(voiceFor(VOICES, "en", settings)?.name).toBe("David");
  });
  it("falls back to the automatic one when the chosen voice is missing or speaks another language", () => {
    expect(voiceFor(VOICES, "de", { voices: { de: "Gone" }, rate: 1 })?.name).toBe("Hedda");
    expect(voiceFor(VOICES, "de", { voices: { de: "David" }, rate: 1 })?.name).toBe("Hedda");
  });
  it("is none for a language the system cannot speak, chosen or not", () => {
    expect(voiceFor(VOICES, "ja", { voices: { ja: "Haruka" }, rate: 1 })).toBeNull();
  });
});

describe("what the settings show for a language", () => {
  it("lists the voices of the language, the automatic one first", () => {
    const state = voiceState(VOICES, "de", DEFAULT_TOUR_VOICE);
    expect(state.options.map((v) => v.name)).toEqual(["Hedda", "Katja Online (Natural)", "Michael"]);
    expect(state.automatic?.name).toBe("Hedda");
    expect(state.chosen).toBeNull();
    expect(state.missing).toBeNull();
  });
  it("names a chosen voice the system does not have", () => {
    expect(voiceState(VOICES, "de", { voices: { de: "Gone" }, rate: 1 })).toMatchObject({ chosen: null, missing: "Gone" });
    expect(voiceState(VOICES, "de", { voices: { de: "Hedda" }, rate: 1 }).chosen?.name).toBe("Hedda");
    // Before the browser has listed its voices nothing is missing yet.
    expect(voiceState([], "de", { voices: { de: "Hedda" }, rate: 1 }).missing).toBeNull();
  });
  it("has no voice for a language without one", () => {
    expect(voiceState(VOICES, "fr", DEFAULT_TOUR_VOICE)).toMatchObject({ options: [], automatic: null });
  });
  it("has a sample sentence in the language it is spoken in", () => {
    expect(sampleSentence("de-AT")).toMatch(/^So klingen/);
    expect(sampleSentence("en")).toMatch(/^This is how/);
    expect(sampleSentence("fr")).toBe(sampleSentence("en"));
  });
});

describe("the control", () => {
  it("keeps the settings in its storage and tells its listeners", () => {
    const storage = new MemoryStorage();
    const control = new TourVoiceControl(storage);
    let told = 0;
    control.subscribe(() => told++);
    control.setVoice("de-DE", "Hedda");
    control.setRate(1.25);
    expect(told).toBe(2);
    expect(new TourVoiceControl(storage).settings).toEqual({ voices: { de: "Hedda" }, rate: 1.25 });
    control.setRate(1.25);
    expect(told).toBe(2); // nothing changed
    control.setVoice("de", null);
    control.setRate(1);
    expect(storage.getItem(TOUR_VOICE_COOKIE)).toBe("");
    expect(new TourVoiceControl(storage).settings).toEqual(DEFAULT_TOUR_VOICE);
  });
  it("works with a storage that throws, for as long as the page lives", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const control = new TourVoiceControl(broken);
    control.setRate(0.8);
    expect(control.rate).toBe(0.8);
  });
});

describe("speaking in pieces", () => {
  it("reads the middle dot of a caption as a pause", () => {
    expect(speechText("Largest district: Core · 9 buildings")).toBe("Largest district: Core, 9 buildings");
  });
  it("keeps a short sentence whole", () => {
    expect(speechChunks("One short sentence.")).toEqual(["One short sentence."]);
    expect(speechChunks("   ")).toEqual([]);
  });
  it("cuts a long sentence at its commas, never inside a word", () => {
    const long = "The billing service reads the contracts, checks the prices against the catalog, writes the invoices, and sends them to the customers through the mail gateway, which retries twice.";
    const pieces = speechChunks(long, 60);
    expect(pieces.length).toBeGreaterThan(2);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(60);
    expect(pieces.join(" ")).toBe(long);
    expect(pieces[0]).toBe("The billing service reads the contracts,");
  });
  it("cuts a long clause without commas between words", () => {
    const words = Array.from({ length: 40 }, (_, k) => `word${k}`).join(" ");
    const pieces = speechChunks(words, 50);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(50);
    expect(pieces.join(" ")).toBe(words);
  });
});

class FakeUtterance {
  lang = "";
  voice: unknown = null;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((e: { error?: string }) => void) | null = null;
  constructor(public text: string) {}
}

class FakeSynth implements SynthLike {
  voices: VoiceLike[] = VOICES;
  queue: FakeUtterance[] = [];
  getVoices() {
    return this.voices;
  }
  speak(u: unknown) {
    this.queue.push(u as FakeUtterance);
  }
  cancel() {
    const u = this.queue.shift();
    u?.onerror?.({ error: "interrupted" });
    this.queue = [];
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the browser's speech with the settings", () => {
  it("speaks in the chosen voice and speed", async () => {
    const synth = new FakeSynth();
    const control = new TourVoiceControl(null);
    control.setVoice("de", "Hedda");
    control.setRate(1.2);
    const speaker = new BrowserSpeaker(synth, FakeUtterance, control);
    expect(speaker.rate).toBe(1.2);
    speaker.speak("Hallo.", "de-DE", () => {});
    await flush();
    const u = synth.queue[0]!;
    expect((u.voice as VoiceLike).name).toBe("Hedda");
    expect(u.rate).toBe(1.2);
    expect(speaker.voiceFor("de")?.name).toBe("Hedda");
  });

  it("speaks a long sentence piece by piece and reports one end", async () => {
    const synth = new FakeSynth();
    const speaker = new BrowserSpeaker(synth, FakeUtterance);
    const results: SpeechResult[] = [];
    const long = Array.from({ length: 12 }, (_, k) => `the part number ${k} of a long sentence`).join(", ") + ".";
    speaker.speak(long, "en", (r) => results.push(r));
    await flush();
    const pieces = speechChunks(long);
    expect(pieces.length).toBeGreaterThan(1);
    for (let k = 0; k < pieces.length; k++) {
      expect(synth.queue.at(-1)!.text).toBe(pieces[k]);
      expect(results).toEqual([]);
      synth.queue.at(-1)!.onend!();
    }
    expect(results).toEqual(["ended"]);
    expect(synth.queue).toHaveLength(pieces.length);
  });

  it("stops between the pieces when cancelled", async () => {
    const synth = new FakeSynth();
    const speaker = new BrowserSpeaker(synth, FakeUtterance);
    const results: SpeechResult[] = [];
    const long = Array.from({ length: 12 }, (_, k) => `the part number ${k} of a long sentence`).join(", ") + ".";
    speaker.speak(long, "en", (r) => results.push(r));
    await flush();
    const first = synth.queue[0]!;
    speaker.cancel();
    first.onend?.();
    expect(synth.queue).toHaveLength(0);
    expect(results).toEqual([]);
  });

  it("stays silent for a language without a voice, whatever was chosen", async () => {
    const control = new TourVoiceControl(null);
    control.setVoice("ja", "Haruka");
    const speaker = new BrowserSpeaker(new FakeSynth(), FakeUtterance, control);
    const results: SpeechResult[] = [];
    speaker.speak("こんにちは。", "ja", (r) => results.push(r));
    await flush();
    expect(results).toEqual(["no-voice"]);
  });
});
