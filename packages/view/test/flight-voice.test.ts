import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CityPackage, ModelFacts, ModelStatus } from "@codecivitas/core";
import { FirstStart, NARRATION_MAX_MS, type FirstStartCaption } from "../src/app/first-start.js";
import { captionSentences, FLIGHT_LINGER_MS, FlightVoice } from "../src/app/flight-voice.js";
import { SENTENCE_GAP_MS, type SpeechResult, type TourClock, type TourSpeaker } from "../src/app/tour-player.js";
import { setLocale } from "../src/i18n/i18n.js";
import { MemoryStorage, StageRenderer } from "./first-start-fakes.js";
import { gridCity } from "./helpers.js";

class FakeSpeaker implements TourSpeaker {
  supported = true;
  spoken: { text: string; lang: string }[] = [];
  cancels = 0;
  private done: ((r: SpeechResult) => void) | null = null;
  speak(text: string, lang: string, done: (r: SpeechResult) => void) {
    this.spoken.push({ text, lang });
    this.done = done;
  }
  cancel() {
    this.cancels++;
    this.done = null;
  }
  /** The voice finished the sentence (or failed). */
  end(result: SpeechResult = "ended") {
    const d = this.done;
    this.done = null;
    d?.(result);
  }
  get speaking() {
    return this.done !== null;
  }
}

const clock: TourClock = { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };
const caption = (text: string, step = 1): FirstStartCaption => ({ text, step, of: 3, hint: "" });

function voice(lang = "en") {
  const speaker = new FakeSpeaker();
  let changes = 0;
  const v = new FlightVoice({ speaker, clock, lang: () => lang, changed: () => changes++ });
  return { speaker, v, changes: () => changes, setLang: (l: string) => (lang = l) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  setLocale("en");
});

describe("the sentences of a caption", () => {
  it("are the sentences of its text", () => {
    expect(captionSentences("Most central building: Core · 87 types depend on it. It holds the prices.")).toEqual(["Most central building: Core · 87 types depend on it.", "It holds the prices."]);
    expect(captionSentences("2 cities, 36 buildings")).toEqual(["2 cities, 36 buildings"]);
    expect(captionSentences("  ")).toEqual([]);
  });
});

describe("FlightVoice on its own", () => {
  it("is silent until sound is switched on", () => {
    const { speaker, v } = voice();
    v.station(caption("2 cities, 36 buildings"));
    expect(speaker.spoken).toEqual([]);
    expect(v.busy).toBe(false);
  });

  it("reads the caption shown from its start when switched on, sentence by sentence", () => {
    const { speaker, v } = voice("de");
    v.station(caption("Erster Satz. Zweiter Satz."));
    v.setSound(true);
    expect(speaker.spoken).toEqual([{ text: "Erster Satz.", lang: "de" }]);
    expect(v.busy).toBe(true);
    speaker.end();
    expect(v.busy).toBe(true); // the short pause between the sentences
    vi.advanceTimersByTime(SENTENCE_GAP_MS);
    expect(speaker.spoken.at(-1)).toEqual({ text: "Zweiter Satz.", lang: "de" });
    speaker.end();
    expect(v.busy).toBe(true); // a moment after the last sentence
    vi.advanceTimersByTime(FLIGHT_LINGER_MS);
    expect(v.busy).toBe(false);
  });

  it("reads every caption while sound is on, and stops at once between stations", () => {
    const { speaker, v } = voice();
    v.setSound(true);
    v.station(caption("First."));
    expect(speaker.spoken).toHaveLength(1);
    v.station(null);
    expect(speaker.cancels).toBe(1);
    expect(v.busy).toBe(false);
    v.station(caption("Second.", 2));
    expect(speaker.spoken.at(-1)!.text).toBe("Second.");
  });

  it("stops at once when switched off, and is silent again after the flight", () => {
    const { speaker, v } = voice();
    v.station(caption("First."));
    v.setSound(true);
    v.setSound(false);
    expect(speaker.cancels).toBe(1);
    expect(v.busy).toBe(false);
    v.setSound(true);
    v.ended();
    expect(v.sound).toBe(false);
    v.station(caption("Next flight."));
    expect(speaker.spoken.filter((s) => s.text === "Next flight.")).toHaveLength(0);
  });

  it("says why the caption is not spoken, and the station goes on silently", () => {
    setLocale("en");
    const { speaker, v } = voice("de");
    v.setSound(true);
    v.station(caption("Erster Satz. Zweiter Satz."));
    speaker.end("no-voice");
    expect(v.busy).toBe(false);
    expect(v.problem).toBe("No voice for “de” on this system: subtitles only.");
    expect(v.problemReason).toBe("no-voice");
    vi.advanceTimersByTime(60_000);
    expect(speaker.spoken).toHaveLength(1); // nothing more at this station
    v.station(caption("Dritter Satz.", 2)); // the next one tries again
    expect(speaker.spoken.at(-1)!.text).toBe("Dritter Satz.");
    v.setSound(false);
    expect(v.problem).toBeNull();
    expect(v.problemReason).toBeNull();
  });

  it("does not hang on a voice that never reports its end", () => {
    const { v } = voice();
    v.setSound(true);
    v.station(caption("A voice that never ends."));
    vi.advanceTimersByTime(20_000);
    expect(v.busy).toBe(false);
  });

  it("goes on in the new language at the sentence it had reached", () => {
    let text = "First sentence. Second sentence.";
    const { speaker, v, setLang } = voice("en");
    const live: FirstStartCaption = { get text() { return text; }, step: 1, of: 3, hint: "" };
    v.setSound(true);
    v.station(live);
    speaker.end();
    vi.advanceTimersByTime(SENTENCE_GAP_MS);
    expect(speaker.spoken.at(-1)).toEqual({ text: "Second sentence.", lang: "en" });
    text = "Erster Satz. Zweiter Satz.";
    setLang("de");
    v.relocalize();
    expect(speaker.spoken.at(-1)).toEqual({ text: "Zweiter Satz.", lang: "de" });
  });

  it("cannot speak without speech in the browser", () => {
    const { speaker, v } = voice();
    speaker.supported = false;
    v.setSound(true);
    v.station(caption("First."));
    expect(speaker.spoken).toEqual([]);
    expect(v.supported).toBe(false);
  });
});

describe("FlightVoice in the first flight", () => {
  const grid = gridCity();
  const full = grid.city;
  const site: CityPackage = { ...gridCity().city, stage: "site" };
  const facts: ModelFacts = { lines: 212_000, central: { id: full.strings[full.idRef[grid.buildings[2]![4]!]!]!, dependents: 87 } };
  const ready: ModelStatus = { state: "ready", solution: "Grid.sln", facts };

  async function flying() {
    const renderer = new StageRenderer();
    const first = new FirstStart(renderer, { storage: new MemoryStorage(), now: () => Date.now() + 1e9, monotonic: () => Date.now() });
    const speaker = new FakeSpeaker();
    const v = new FlightVoice({ speaker, clock, lang: () => "en", changed: () => first.narrationChanged() });
    first.narrator = v;
    first.statusChanged({ state: "waiting", solution: "Grid.sln" });
    first.cityLoaded(site, null);
    first.cityLoaded(full, site);
    first.statusChanged(ready);
    await vi.advanceTimersByTimeAsync(4000);
    renderer.finishGrowth();
    await vi.advanceTimersByTimeAsync(0);
    return { first, speaker, v };
  }

  it("starts the automatic flight silent with captions", async () => {
    const { first, speaker } = await flying();
    expect(first.phase).toBe("flight");
    expect(first.caption?.step).toBe(1);
    expect(speaker.spoken).toEqual([]);
  });

  it("speaks from the station shown when sound comes on, and the station waits for the voice", async () => {
    const { first, speaker, v } = await flying();
    await vi.advanceTimersByTimeAsync(4000); // most of the first station has passed
    v.setSound(true);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["2 cities, 36 buildings, 212,000 lines of code"]);
    await vi.advanceTimersByTimeAsync(3000); // its own time is over, the voice still speaks
    expect(first.caption?.step).toBe(1);
    speaker.end();
    await vi.advanceTimersByTimeAsync(FLIGHT_LINGER_MS - 10);
    expect(first.caption?.step).toBe(1);
    await vi.advanceTimersByTimeAsync(10); // on to the next station (the fake camera arrives at once)
    expect(first.caption?.step).toBe(2);
    expect(speaker.spoken.at(-1)!.text).toMatch(/^Largest district/);
  });

  it("stops the voice when the user skips the flight, and the next flight is silent again", async () => {
    const { first, speaker, v } = await flying();
    v.setSound(true);
    expect(speaker.speaking).toBe(true);
    first.userInput();
    expect(speaker.speaking).toBe(false);
    expect(v.sound).toBe(false);
    first.replay();
    await vi.advanceTimersByTimeAsync(0);
    expect(first.caption?.step).toBe(1);
    expect(speaker.spoken).toHaveLength(1);
  });

  it("stops the voice when a scene comes first (another window leads, or the agent shows something)", async () => {
    const { first, speaker, v } = await flying();
    v.setSound(true);
    first.cancel();
    expect(speaker.speaking).toBe(false);
    expect(v.busy).toBe(false);
  });

  it("never holds a station longer than its time and the longest wait for a voice", async () => {
    const { first, v } = await flying();
    // A narrator that says it is busy for ever.
    first.narrator = { station: () => {}, ended: () => v.ended(), busy: true };
    await vi.advanceTimersByTimeAsync(5000 + NARRATION_MAX_MS - 10);
    expect(first.caption?.step).toBe(1);
    await vi.advanceTimersByTimeAsync(20);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.caption?.step).toBe(2);
  });
});
