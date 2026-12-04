import { describe, expect, it } from "vitest";
import { BrowserSpeaker, pickVoice, type SynthLike, type VoiceLike } from "../src/app/tour-speech.js";
import type { SpeechResult } from "../src/app/tour-player.js";

const voice = (lang: string, name = lang, over: Partial<VoiceLike> = {}): VoiceLike => ({ lang, name, default: false, localService: true, ...over });

describe("the voice for a language", () => {
  const voices = [
    voice("en-GB", "George"),
    voice("en-US", "David"),
    voice("en-US", "Aria Online (Natural)", { localService: false }),
    voice("de-AT", "Michael"),
    voice("de-DE", "Hedda"),
    voice("de-DE", "Katja Online (Natural)", { localService: false }),
    voice("fr_FR", "Julie"),
  ];
  it("takes the exact tag first, voices of this computer before online ones", () => {
    expect(pickVoice(voices, "de-AT")?.name).toBe("Michael");
    expect(pickVoice(voices, "en-US")?.name).toBe("David");
    expect(pickVoice(voices, "en-gb")?.name).toBe("George");
  });
  it("takes the home region of a bare language", () => {
    expect(pickVoice(voices, "de")?.name).toBe("Hedda");
    expect(pickVoice(voices, "en")?.lang).toBe("en-US");
    expect(pickVoice(voices, "fr")?.name).toBe("Julie");
  });
  it("takes another region when the home one is missing", () => {
    expect(pickVoice([voice("de-CH", "Leni")], "de")?.name).toBe("Leni");
  });
  it("has none for a language the system cannot speak", () => {
    expect(pickVoice(voices, "ja")).toBeNull();
    expect(pickVoice([], "en")).toBeNull();
  });
  it("prefers the system's default among equals", () => {
    expect(pickVoice([voice("en-US", "A"), voice("en-US", "B", { default: true })], "en-US")?.name).toBe("B");
  });
  it("takes a natural voice of this computer before a plain one, and an online voice only when there is no other", () => {
    expect(pickVoice([voice("en-US", "A", { default: true }), voice("en-US", "Jenny (Natural)")], "en-US")?.name).toBe("Jenny (Natural)");
    expect(pickVoice([voice("de-DE", "Katja Online (Natural)", { localService: false })], "de")?.name).toBe("Katja Online (Natural)");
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
  voices: VoiceLike[] = [voice("en-US", "David"), voice("de-DE", "Hedda")];
  queue: FakeUtterance[] = [];
  cancels = 0;
  getVoices() {
    return this.voices;
  }
  speak(u: unknown) {
    this.queue.push(u as FakeUtterance);
  }
  cancel() {
    this.cancels++;
    const u = this.queue.shift();
    u?.onerror?.({ error: "interrupted" });
    this.queue = [];
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("speaking with the browser's speech", () => {
  it("speaks with the voice of the language and reports the end", async () => {
    const synth = new FakeSynth();
    const speaker = new BrowserSpeaker(synth, FakeUtterance);
    const results: SpeechResult[] = [];
    speaker.speak("Hallo.", "de", (r) => results.push(r));
    await flush();
    const u = synth.queue[0]!;
    expect(u.text).toBe("Hallo.");
    expect(u.lang).toBe("de-DE");
    expect((u.voice as VoiceLike).name).toBe("Hedda");
    u.onend!();
    expect(results).toEqual(["ended"]);
  });

  it("stays silent without a voice for the language", async () => {
    const speaker = new BrowserSpeaker(new FakeSynth(), FakeUtterance);
    const results: SpeechResult[] = [];
    speaker.speak("こんにちは。", "ja", (r) => results.push(r));
    await flush();
    expect(results).toEqual(["no-voice"]);
  });

  it("drops the end of a sentence that was cancelled", async () => {
    const synth = new FakeSynth();
    const speaker = new BrowserSpeaker(synth, FakeUtterance);
    const results: SpeechResult[] = [];
    speaker.speak("One.", "en", (r) => results.push(r));
    await flush();
    const u = synth.queue[0]!;
    speaker.cancel();
    u.onend?.();
    expect(results).toEqual([]);
  });

  it("says when the browser blocks speech (no user gesture yet)", async () => {
    const synth = new FakeSynth();
    const speaker = new BrowserSpeaker(synth, FakeUtterance);
    const results: SpeechResult[] = [];
    speaker.speak("One.", "en", (r) => results.push(r));
    await flush();
    synth.queue[0]!.onerror!({ error: "not-allowed" });
    expect(results).toEqual(["blocked"]);
  });

  it("cannot speak without the API", () => {
    const speaker = new BrowserSpeaker(undefined, undefined);
    expect(speaker.supported).toBe(false);
    const results: SpeechResult[] = [];
    speaker.speak("One.", "en", (r) => results.push(r));
    expect(results).toEqual(["failed"]);
    expect(BrowserSpeaker.fromWindow(undefined).supported).toBe(false);
  });
});
