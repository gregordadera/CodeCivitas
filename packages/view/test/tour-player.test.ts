import { describe, expect, it } from "vitest";
import type { Tour, TourInfo, TourStationInfo, ViewMessage } from "@codecivitas/core";
import { LocalTour } from "../src/app/local-tour.js";
import { setLocale } from "../src/i18n/i18n.js";
import {
  ARRIVE_WAIT_MS,
  FOLLOWER_SOUND_TEXT,
  LINGER_MS,
  SENTENCE_GAP_MS,
  SENTENCE_MIN_MS,
  sameSentenceAt,
  sentenceSchedule,
  soundSettingsHelp,
  speechEstimateMs,
  speechWatchdogMs,
  TourPlayback,
  type SpeechResult,
  type TourSpeaker,
} from "../src/app/tour-player.js";

/** A clock that only moves when the test says so. */
class FakeClock {
  t = 0;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private next = 1;
  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const id = this.next++;
    this.timers.push({ at: this.t + ms, fn, id });
    return id;
  };
  clearTimeout = (id: unknown) => {
    this.timers = this.timers.filter((x) => x.id !== id);
  };
  /** Moves the time on, running every timer that falls due on the way, in order. */
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const due = this.timers[0];
      if (!due || due.at > end) break;
      this.timers.shift();
      this.t = due.at;
      due.fn();
    }
    this.t = end;
  }
  get pending() {
    return this.timers.length;
  }
}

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

const station = (text: string, seconds = 6, over: Partial<TourStationInfo> = {}): TourStationInfo => ({ title: "S", text, symbols: [], seconds, ...over });
const info = (over: Partial<TourInfo> = {}): TourInfo => ({
  id: 1,
  title: "Tour",
  lang: "en",
  level: "developer",
  origin: "agent",
  stations: [station("One sentence here. And a second one."), station("Station two."), station("Station three.")],
  total: 3,
  index: 0,
  state: "playing",
  ...over,
});

function setup() {
  const clock = new FakeClock();
  const speaker = new FakeSpeaker();
  const sent: ViewMessage[] = [];
  let changes = 0;
  const p = new TourPlayback({ send: (m) => sent.push(m), clock, speaker, changed: () => changes++ });
  const controls = () => sent.filter((m): m is Extract<ViewMessage, { type: "tour.control" }> => m.type === "tour.control");
  return { clock, speaker, sent, p, controls, changes: () => changes };
}

describe("schedule of the sentences", () => {
  it("shares the station's time by the length of the sentences", () => {
    const ms = sentenceSchedule(["One two three four five six seven eight.", "Nine ten."], 10_000);
    expect(ms[0]).toBeGreaterThan(ms[1]!);
    expect(ms[0]! + ms[1]!).toBe(10_000);
  });
  it("keeps every sentence at least SENTENCE_MIN_MS", () => {
    const ms = sentenceSchedule(["A.", "B.", "C.", "This one is much longer than the others, with many words in it."], 4000);
    expect(Math.min(...ms)).toBeGreaterThanOrEqual(SENTENCE_MIN_MS);
  });
  it("estimates speech and gives the voice a generous limit", () => {
    expect(speechEstimateMs("Hi.")).toBe(1500);
    expect(speechEstimateMs("one two three four five six seven eight nine ten eleven twelve thirteen")).toBe(Math.round((13 / 2.6) * 1000 + 600));
    expect(speechWatchdogMs("Hi.")).toBe(1500 * 2 + 4000);
  });
});

describe("the text starts once the camera has arrived", () => {
  it("waits for the scene, then shows the sentences one by one and steps on after the station's time", () => {
    const { p, clock, controls } = setup();
    p.update(info());
    expect(p.phase).toBe("arriving");
    expect(p.snapshot.sentence).toBe(-1);
    clock.advance(1000);
    expect(controls()).toHaveLength(0);
    p.arrived(1, 0, 900, false);
    expect(p.phase).toBe("reading");
    expect(p.snapshot.sentence).toBe(0);
    expect(p.snapshot.sentences.map((s) => s.text)).toEqual(["One sentence here.", "And a second one."]);
    const [first, second] = sentenceSchedule(["One sentence here.", "And a second one."], 6000);
    clock.advance(first! - 1);
    expect(p.snapshot.sentence).toBe(0);
    clock.advance(1);
    expect(p.snapshot.sentence).toBe(1);
    expect(controls()).toHaveLength(0);
    clock.advance(second!);
    expect(controls()).toEqual([{ type: "tour.control", action: "next", at: 0, auto: true }]);
    expect(p.phase).toBe("stepping");
  });

  it("ignores the arrival of an older station or another tour", () => {
    const { p, clock, controls } = setup();
    p.update(info({ index: 1 }));
    p.arrived(1, 0, 100, false);
    p.arrived(2, 1, 100, false);
    expect(p.phase).toBe("arriving");
    p.arrived(1, 1, 100, false);
    expect(p.phase).toBe("reading");
    clock.advance(60_000);
    expect(controls().at(-1)).toMatchObject({ action: "next", at: 1, auto: true });
  });

  it("starts the text anyway when no scene comes (a window that reconnected mid-station)", () => {
    const { p, clock } = setup();
    p.update(info());
    clock.advance(ARRIVE_WAIT_MS - 1);
    expect(p.phase).toBe("arriving");
    clock.advance(1);
    expect(p.phase).toBe("reading");
    expect(p.arrivals.at(-1)).toMatchObject({ fallback: true, camera: false });
  });

  it("records how each scene was confirmed", () => {
    const { p } = setup();
    p.update(info());
    p.arrived(1, 0, 840, false, true);
    expect(p.arrivals.at(-1)).toMatchObject({ index: 0, durationMs: 840, fallback: false, camera: true });
  });

  it("sends next only while the tour plays at that station", () => {
    const { p, clock, controls } = setup();
    p.update(info());
    p.arrived(1, 0, 10, false);
    // The user paused in another window: the server says so before the text is done.
    p.update(info({ state: "paused", pausedBy: "user" }));
    clock.advance(60_000);
    expect(controls()).toHaveLength(0);
    expect(p.phase).toBe("idle");
    expect(p.snapshot.sentence).toBe(-1);
  });

  it("keeps reading when the same station plays on (stations added, a question read)", () => {
    const { p, clock } = setup();
    p.update(info({ total: 5 }));
    p.arrived(1, 0, 10, false);
    clock.advance(500);
    p.update(info({ total: 5, stations: [...info().stations, station("Four.")] }));
    expect(p.phase).toBe("reading");
    expect(p.snapshot.sentence).toBe(0);
  });

  it("expects a new scene on a step, on resume and on a new tour", () => {
    const { p } = setup();
    p.update(info());
    p.arrived(1, 0, 10, false);
    p.update(info({ index: 1 }));
    expect(p.phase).toBe("arriving");
    p.update(info({ index: 1, state: "paused", pausedBy: "user" }));
    expect(p.phase).toBe("idle");
    p.update(info({ index: 1 }));
    expect(p.phase).toBe("arriving");
    p.arrived(1, 1, 10, false);
    p.update(info({ id: 2, index: 0 }));
    expect(p.phase).toBe("arriving");
  });

  it("plays a station again when its scene comes again (back at the first station, go to the same one)", () => {
    const { p, clock } = setup();
    p.update(info());
    p.arrived(1, 0, 10, false);
    clock.advance(4000);
    expect(p.snapshot.sentence).toBe(1);
    p.arrived(1, 0, 10, false);
    expect(p.snapshot.sentence).toBe(0);
  });

  it("waits at the end of the stations planned so far, and goes on when the next one plays", () => {
    const { p, clock, controls } = setup();
    p.update(info({ stations: [station("Only one.")], total: 3 }));
    p.arrived(1, 0, 10, false);
    clock.advance(10_000);
    expect(controls()).toHaveLength(1);
    p.update(info({ stations: [station("Only one.")], total: 3, state: "waiting" }));
    expect(p.phase).toBe("idle");
    p.update(info({ stations: [station("Only one."), station("Two.")], total: 3, index: 1 }));
    expect(p.phase).toBe("arriving");
  });
});

describe("sound", () => {
  it("speaks sentence by sentence, then lingers, and keeps at least the station's time", () => {
    const { p, clock, speaker, controls } = setup();
    p.setSound(true);
    p.update(info({ stations: [station("First. Second.", 10)] }));
    p.arrived(1, 0, 10, false);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["First."]);
    clock.advance(800);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["First.", "Second."]);
    clock.advance(800);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS);
    // Spoken in 1.9 s of 10 s: the station stays until its time is up.
    expect(p.phase).toBe("lingering");
    clock.advance(10_000 - 1900 - SENTENCE_GAP_MS * 2 - 1);
    expect(controls()).toHaveLength(0);
    clock.advance(SENTENCE_GAP_MS * 2 + 1);
    expect(controls()).toHaveLength(1);
  });

  it("lingers LINGER_MS after speech that took longer than the station's time", () => {
    const { p, clock, speaker, controls } = setup();
    p.setSound(true);
    p.update(info({ stations: [station("Long sentence.", 3)] }));
    p.arrived(1, 0, 10, false);
    clock.advance(5000);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS + LINGER_MS - 1);
    expect(controls()).toHaveLength(0);
    clock.advance(1);
    expect(controls()).toHaveLength(1);
  });

  it("speaks in the tour's language", () => {
    const { p, speaker } = setup();
    p.setSound(true);
    p.update(info({ lang: "de", stations: [station("Hallo Welt.")] }));
    p.arrived(1, 0, 10, false);
    expect(speaker.spoken[0]).toEqual({ text: "Hallo Welt.", lang: "de" });
  });

  it("shows the rest of the station silently when the voice fails, and says why", () => {
    const { p, clock, speaker, controls } = setup();
    p.setSound(true);
    p.update(info({ lang: "xx", stations: [station("One. Two.", 6)] }));
    p.arrived(1, 0, 10, false);
    speaker.end("no-voice");
    expect(p.snapshot.soundProblem).toMatch(/No voice for “xx”/);
    // The bar links this line to the tour sound settings.
    expect(p.snapshot.soundProblemReason).toBe("no-voice");
    expect(soundSettingsHelp(p.snapshot.soundProblemReason)).toBe(true);
    expect(p.snapshot.sentence).toBe(0);
    expect(speaker.speaking).toBe(false);
    clock.advance(6000);
    expect(speaker.spoken).toHaveLength(1);
    expect(controls()).toHaveLength(1);
  });

  it("does not hang on a voice that never reports its end", () => {
    const { p, clock, controls } = setup();
    p.setSound(true);
    p.update(info({ stations: [station("Silent voice.", 3)] }));
    p.arrived(1, 0, 10, false);
    clock.advance(speechWatchdogMs("Silent voice.") + SENTENCE_GAP_MS + LINGER_MS + 10);
    expect(controls()).toHaveLength(1);
  });

  it("switching sound on mid-station speaks the sentence shown; off cuts the voice", () => {
    const { p, clock, speaker } = setup();
    p.update(info());
    p.arrived(1, 0, 10, false);
    clock.advance(4000);
    expect(p.snapshot.sentence).toBe(1);
    p.setSound(true);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["And a second one."]);
    p.setSound(false);
    expect(speaker.cancels).toBeGreaterThan(0);
    expect(p.snapshot.sentence).toBe(1);
  });

  it("is never on before the user switches it on", () => {
    const { p, speaker } = setup();
    p.update(info());
    p.arrived(1, 0, 10, false);
    expect(speaker.spoken).toHaveLength(0);
    expect(p.snapshot.sound).toBe(false);
  });
});

describe("the tour bar's controls", () => {
  it("sends every control with the station shown, and cuts what plays at once", () => {
    const { p, speaker, controls } = setup();
    p.setSound(true);
    p.update(info({ index: 1 }));
    p.arrived(1, 1, 10, false);
    expect(speaker.speaking).toBe(true);
    p.control("pause");
    expect(speaker.speaking).toBe(false);
    expect(p.phase).toBe("idle");
    p.control("next");
    p.control("back");
    p.control("go", 2);
    p.control("go", 7);
    p.control("stop");
    expect(controls()).toEqual([
      { type: "tour.control", action: "pause", at: 1 },
      { type: "tour.control", action: "next", at: 1 },
      { type: "tour.control", action: "back", at: 1 },
      { type: "tour.control", action: "go", at: 1, index: 2 },
      { type: "tour.control", action: "stop", at: 1 },
    ]);
  });

  it("toggles: pause while it plays or waits, resume when paused, again when ended", () => {
    const { p, controls } = setup();
    p.update(info());
    p.control("toggle");
    p.update(info({ state: "paused", pausedBy: "user" }));
    p.control("toggle");
    p.update(info({ state: "waiting" }));
    p.control("toggle");
    p.update(info({ state: "ended", index: 2 }));
    p.control("toggle");
    expect(controls().map((c) => `${c.action}${c.index !== undefined ? c.index : ""}`)).toEqual(["pause", "resume", "pause", "go0"]);
  });

  it("knows that the pause was pressed here, for the words of the bar", () => {
    const { p, clock } = setup();
    p.update(info());
    p.control("pause");
    p.update(info({ state: "paused", pausedBy: "user" }));
    expect(p.snapshot.pausedHere).toBe(true);
    clock.advance(6000);
    expect(p.snapshot.pausedHere).toBe(false);
  });

  it("sends a question with the station and stops the voice", () => {
    const { p, sent, speaker } = setup();
    p.setSound(true);
    p.update(info());
    p.arrived(1, 0, 10, false);
    expect(p.ask("   ")).toBe(false);
    expect(p.ask("  Why is this\n so central? ")).toBe(true);
    expect(sent.at(-1)).toEqual({ type: "tour.question", text: "Why is this so central?", at: 0 });
    expect(speaker.speaking).toBe(false);
  });

  it("closes the bar of an ended tour; a new tour or step brings it back", () => {
    const { p, controls } = setup();
    p.update(info({ state: "ended", index: 2 }));
    expect(p.active).toBe(true);
    p.control("stop");
    expect(p.active).toBe(false);
    expect(controls()).toHaveLength(0);
    p.update(info({ state: "playing", index: 0 }));
    expect(p.active).toBe(true);
    p.update(info({ state: "ended" }));
    p.dismiss();
    p.update(info({ id: 2, state: "ended" }));
    expect(p.active).toBe(true);
  });

  it("does nothing without a tour", () => {
    const { p, sent } = setup();
    p.control("next");
    expect(p.ask("hello")).toBe(false);
    expect(sent).toHaveLength(0);
    p.update(null);
    expect(p.active).toBe(false);
  });
});

describe("language and level", () => {
  it("starts the text again in the chosen language, with its voice", () => {
    const { p, speaker } = setup();
    p.setSound(true);
    p.update(info({ stations: [station("English text.", 6, { texts: [{ lang: "de", text: "Deutscher Text." }] })] }));
    p.arrived(1, 0, 10, false);
    p.choose({ lang: "de", level: "developer" });
    expect(p.snapshot.sentences.map((s) => s.text)).toEqual(["Deutscher Text."]);
    expect(speaker.spoken.at(-1)).toEqual({ text: "Deutscher Text.", lang: "de" });
  });

  it("changes only the text shown while paused", () => {
    const { p, speaker } = setup();
    p.update(info({ state: "paused", pausedBy: "user", stations: [station("English text.", 6, { texts: [{ lang: "de", text: "Deutscher Text." }] })] }));
    p.choose({ lang: "de", level: "developer" });
    expect(p.snapshot.sentences.map((s) => s.text)).toEqual(["Deutscher Text."]);
    expect(p.snapshot.sentence).toBe(-1);
    expect(speaker.spoken).toHaveLength(0);
  });

  it("goes back to the tour's own text with a new tour", () => {
    const { p } = setup();
    p.update(info());
    p.choose({ lang: "de", level: "developer" });
    p.update(info({ id: 2 }));
    expect(p.snapshot.choice).toBeNull();
  });

  it("follows a change of the window's language at once, at the same share of the station", () => {
    const { p, speaker } = setup();
    try {
      p.setSound(true);
      const texts = [{ lang: "de", text: "Erster Satz. Zweiter Satz. Dritter Satz. Vierter Satz." }];
      p.update(info({ stations: [station("First one. Second one. Third one. Fourth one.", 6, { texts })] }));
      p.arrived(1, 0, 10, false);
      speaker.end();
      // The second sentence is spoken now.
      expect(p.snapshot.sentence).toBe(0);
      setLocale("de");
      p.relocalize();
      expect(p.snapshot.choice).toEqual({ lang: "de", level: "developer" });
      expect(p.snapshot.sentences.map((s) => s.text)).toEqual(["Erster Satz.", "Zweiter Satz.", "Dritter Satz.", "Vierter Satz."]);
      expect(p.snapshot.sentence).toBe(0);
      expect(speaker.spoken.at(-1)).toEqual({ text: "Erster Satz.", lang: "de" });
      // Without a change of text nothing starts again.
      const spoken = speaker.spoken.length;
      p.relocalize();
      expect(speaker.spoken.length).toBe(spoken);
    } finally {
      setLocale("en");
    }
  });

  it("goes on at the sentence it was at in the new words", () => {
    const { p, clock } = setup();
    try {
      const texts = [{ lang: "de", text: "Eins. Zwei. Drei. Vier." }];
      p.update(info({ stations: [station("One. Two. Three. Four.", 8, { texts })] }));
      p.arrived(1, 0, 10, false);
      clock.advance(4100);
      const at = p.snapshot.sentence;
      expect(at).toBeGreaterThan(0);
      setLocale("de");
      p.relocalize();
      expect(p.snapshot.sentence).toBe(at);
      expect(p.snapshot.sentences[at]!.text).toBe(["Eins.", "Zwei.", "Drei.", "Vier."][at]);
    } finally {
      setLocale("en");
    }
  });

  it("keeps a text the user chose when the window changes its language", () => {
    const { p } = setup();
    try {
      p.update(info({ stations: [station("English text.", 6, { texts: [{ lang: "de", text: "Deutscher Text." }] })] }));
      p.arrived(1, 0, 10, false);
      p.choose({ lang: "en", level: "developer" });
      setLocale("de");
      p.relocalize();
      expect(p.snapshot.sentences.map((s) => s.text)).toEqual(["English text."]);
    } finally {
      setLocale("en");
    }
  });
});

describe("a walk of the window in other words", () => {
  const tour = (words: string): Tour => ({ title: `Walk ${words}`, lang: words === "de" ? "de" : "en", level: "developer", stations: [{ text: `One ${words}.`, scene: {} }, { text: `Two ${words}.`, scene: {} }] }) as Tour;

  it("changes titles and texts, not the station, its state or the id", () => {
    const published: (TourInfo | null)[] = [];
    const local = new LocalTour({ publish: (i) => published.push(i), play: () => {} });
    expect(local.retext(tour("de"), () => null)).toBe(false);
    local.start(tour("en"), () => null);
    local.control("next");
    const before = local.info!;
    expect(local.retext(tour("de"), () => null)).toBe(true);
    const after = local.info!;
    expect(after.id).toBe(before.id);
    expect(after.index).toBe(1);
    expect(after.state).toBe(before.state);
    expect(after.lang).toBe("de");
    expect(after.stations.map((s) => s.text)).toEqual(["One de.", "Two de."]);
    expect(published.at(-1)).toBe(after);
    // Another number of stations is another walk: no change.
    expect(local.retext({ ...tour("en"), stations: [{ text: "Only.", scene: {} }] } as Tour, () => null)).toBe(false);
    expect(local.info!.lang).toBe("de");
  });
});

describe("a station whose words come late", () => {
  // A walk of the window: the documentation summary of a station comes while its text is read already.
  const first = "The way starts at Alpha. Four steps lead to Beta.";
  const summary = "Its documentation: Keeps the sessions.";

  it("shows the summary at once in the subtitles of the station that plays, without starting it again", () => {
    const { p, clock, controls } = setup();
    p.update(info({ stations: [station(first)], total: 1 }));
    p.arrived(1, 0, 10, false);
    clock.advance(500);
    expect(p.snapshot.sentence).toBe(0);
    const progress = p.snapshot.progress!;
    p.update(info({ stations: [station(`${first} ${summary}`, 8)], total: 1 }));
    expect(p.phase).toBe("reading");
    expect(p.snapshot.sentences.map((s) => s.text)).toEqual(["The way starts at Alpha.", "Four steps lead to Beta.", summary]);
    // The same sentence; its line goes on from where it stood, not from its start.
    expect(p.snapshot.sentence).toBe(0);
    expect(p.snapshot.progress!.from).toBeGreaterThan(0);
    expect(p.snapshot.progress!.to).toBeCloseTo(1 / 3);
    expect(p.snapshot.progress!.ms).toBe(progress.ms - 500);
    // It reads on to the summary, then steps on.
    clock.advance(progress.ms - 500);
    expect(p.snapshot.sentence).toBe(1);
    clock.advance(20_000);
    expect(controls().map((c) => c.action)).toEqual(["next"]);
  });

  it("speaks the sentence shown once and the summary after it", () => {
    const { p, clock, speaker } = setup();
    p.setSound(true);
    p.update(info({ stations: [station(first)], total: 1 }));
    p.arrived(1, 0, 10, false);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["The way starts at Alpha."]);
    const cancels = speaker.cancels;
    p.update(info({ stations: [station(`${first} ${summary}`, 8)], total: 1 }));
    // Nothing cut, nothing said again.
    expect(speaker.cancels).toBe(cancels);
    expect(speaker.speaking).toBe(true);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["The way starts at Alpha.", "Four steps lead to Beta.", summary]);
  });

  it("reads the summary that comes while the station lingers after its last sentence", () => {
    const { p, clock, speaker } = setup();
    p.setSound(true);
    p.update(info({ stations: [station("The way starts at Alpha.", 30)], total: 1 }));
    p.arrived(1, 0, 10, false);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS);
    expect(p.phase).toBe("lingering");
    p.update(info({ stations: [station(`The way starts at Alpha. ${summary}`, 30)], total: 1 }));
    expect(p.phase).toBe("reading");
    expect(p.snapshot.sentence).toBe(1);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["The way starts at Alpha.", summary]);
  });

  it("does not go back for a sentence added before the one shown", () => {
    const { p, clock, speaker } = setup();
    p.setSound(true);
    p.update(info({ stations: [station("Station 5 of 5: Gamma calls Delta.\n\nAn approximation.")], total: 1 }));
    p.arrived(1, 0, 10, false);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS);
    expect(p.snapshot.sentence).toBe(1);
    p.update(info({ stations: [station(`Station 5 of 5: Gamma calls Delta. ${summary}\n\nAn approximation.`)], total: 1 }));
    expect(p.snapshot.sentence).toBe(2);
    expect(p.snapshot.sentences[2]!.text).toBe("An approximation.");
    expect(speaker.spoken.map((s) => s.text)).toEqual(["Station 5 of 5: Gamma calls Delta.", "An approximation."]);
  });

  it("finds the sentence shown in the new text, or says it cannot", () => {
    expect(sameSentenceAt(["A.", "B."], ["A.", "B.", "S."], 1)).toBe(1);
    expect(sameSentenceAt(["A.", "B."], ["A.", "S.", "B."], 1)).toBe(2);
    expect(sameSentenceAt(["A.", "B."], ["A.", "S.", "B."], 0)).toBe(0);
    expect(sameSentenceAt(["A.", "B."], ["X.", "Y."], 0)).toBeNull();
    expect(sameSentenceAt(["A."], ["A."], -1)).toBeNull();
  });

  it("a walk of the window says the summary in the station that plays (LocalTour to the bar)", () => {
    const { p } = setup();
    const walk = (text: string): Tour => ({ title: "Walk", lang: "en", level: "developer", stations: [{ text, scene: {} }, { text: "Two.", scene: {} }] }) as Tour;
    const local = new LocalTour({ publish: (i) => p.update(i), play: () => {} });
    local.start(walk(first), () => null);
    p.arrived(local.info!.id, 0, 10, false);
    expect(p.snapshot.sentences).toHaveLength(2);
    local.retext(walk(`${first} ${summary}`), () => null);
    expect(p.snapshot.sentences.map((s) => s.text).at(-1)).toBe(summary);
    expect(p.snapshot.sentence).toBe(0);
  });
});

describe("a hidden window", () => {
  it("waits without sound until it is seen again", () => {
    const { p, clock, controls } = setup();
    p.update(info({ stations: [station("Alone.", 4)] }));
    p.arrived(1, 0, 10, false);
    clock.advance(1000);
    p.setHidden(true);
    expect(p.snapshot.held).toBe(true);
    clock.advance(60_000);
    expect(controls()).toHaveLength(0);
    p.setHidden(false);
    clock.advance(2999);
    expect(controls()).toHaveLength(0);
    clock.advance(1);
    expect(controls()).toHaveLength(1);
  });

  it("goes on with sound, as one listens to a talk", () => {
    const { p, clock, speaker, controls } = setup();
    p.setSound(true);
    p.update(info({ stations: [station("Listen.", 3)] }));
    p.arrived(1, 0, 10, false);
    p.setHidden(true);
    clock.advance(1000);
    speaker.end();
    clock.advance(SENTENCE_GAP_MS + 3000);
    expect(controls()).toHaveLength(1);
  });

  it("a station that starts while hidden waits from its first sentence", () => {
    const { p, clock, controls } = setup();
    p.setHidden(true);
    p.update(info({ stations: [station("Later.", 3)] }));
    p.arrived(1, 0, 10, false);
    clock.advance(30_000);
    expect(controls()).toHaveLength(0);
    expect(clock.pending).toBe(0);
    p.setHidden(false);
    clock.advance(3000);
    expect(controls()).toHaveLength(1);
  });
});

describe("a dropped connection", () => {
  it("sends the step at the end of a station again when the connection is back, while the station still plays", () => {
    const { p, clock, controls } = setup();
    p.update(info({ stations: [station("Short.", 2), station("Two.")] }));
    p.arrived(1, 0, 10, false);
    // The connection drops; the bridge loses the step sent at the end of the station.
    p.connectionChanged(false);
    clock.advance(2000);
    expect(p.phase).toBe("stepping");
    expect(controls()).toHaveLength(1);
    p.connectionChanged(true);
    expect(controls()).toEqual([
      { type: "tour.control", action: "next", at: 0, auto: true },
      { type: "tour.control", action: "next", at: 0, auto: true },
    ]);
    // The server took it: the next station plays, and nothing goes out again.
    p.update(info({ stations: [station("Short.", 2), station("Two.")], index: 1 }));
    p.connectionChanged(true);
    expect(controls()).toHaveLength(2);
  });

  it("sends nothing again while the station is read, or when the tour stopped meanwhile", () => {
    const { p, clock, controls } = setup();
    p.update(info());
    p.arrived(1, 0, 10, false);
    p.connectionChanged(true);
    expect(controls()).toHaveLength(0);
    clock.advance(60_000);
    expect(controls()).toHaveLength(1);
    p.update(info({ state: "paused", pausedBy: "user" }));
    p.connectionChanged(true);
    expect(controls()).toHaveLength(1);
  });
});

describe("one voice for several windows", () => {
  it("a window that does not lead shows the subtitles without sound, and says where the sound plays", () => {
    const { p, clock, speaker, controls } = setup();
    p.setSound(true);
    p.setFollowing(true);
    p.update(info({ stations: [station("First. Second.", 6)] }));
    p.arrived(1, 0, 10, false);
    expect(speaker.spoken).toHaveLength(0);
    expect(p.snapshot.sentence).toBe(0);
    expect(p.snapshot.soundProblem).toBe(FOLLOWER_SOUND_TEXT);
    // At its own pace, as without sound.
    clock.advance(6000);
    expect(controls()).toHaveLength(1);
    expect(speaker.spoken).toHaveLength(0);
  });

  it("stops speaking when another window leads, and speaks the sentence shown when it leads again", () => {
    const { p, clock, speaker } = setup();
    p.setSound(true);
    p.update(info());
    p.arrived(1, 0, 10, false);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["One sentence here."]);
    p.setFollowing(true);
    expect(speaker.speaking).toBe(false);
    expect(speaker.cancels).toBeGreaterThan(0);
    expect(p.snapshot.sentence).toBe(0);
    clock.advance(sentenceSchedule(["One sentence here.", "And a second one."], 6000)[0]!);
    expect(p.snapshot.sentence).toBe(1);
    expect(speaker.spoken).toHaveLength(1);
    p.setFollowing(false);
    expect(speaker.spoken.map((s) => s.text)).toEqual(["One sentence here.", "And a second one."]);
    expect(p.snapshot.soundProblem).toBeNull();
  });

  it("without sound nothing changes for a following window", () => {
    const { p, speaker } = setup();
    p.update(info());
    p.arrived(1, 0, 10, false);
    p.setFollowing(true);
    expect(p.snapshot.sentence).toBe(0);
    expect(p.snapshot.soundProblem).toBeNull();
    expect(speaker.cancels).toBe(0);
  });
});
