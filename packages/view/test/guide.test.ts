// The interface guide "Learn the interface": chapters, checks and flow, with a fake window and a fake voice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeKind } from "@codecivitas/core";
import { FlightVoice } from "../src/app/flight-voice.js";
import {
  CHECKS,
  chapterOf,
  Guide,
  GUIDE_CHAPTERS,
  guideExample,
  SETTLE_MS,
  TURN_MIN,
  turnedBy,
  type GuideAbsent,
  type GuideHost,
  type GuideObserved,
  type GuideScene,
  type GuideShow,
  type GuideShowResult,
  type GuideTarget,
} from "../src/app/guide.js";
import type { SpeechResult, TourClock, TourSpeaker } from "../src/app/tour-player.js";
import { setLocale } from "../src/i18n/i18n.js";

class FakeSpeaker implements TourSpeaker {
  supported = true;
  spoken: string[] = [];
  cancels = 0;
  private done: ((r: SpeechResult) => void) | null = null;
  speak(text: string, _lang: string, done: (r: SpeechResult) => void) {
    this.spoken.push(text);
    this.done = done;
  }
  cancel() {
    this.cancels++;
    this.done = null;
  }
  end(result: SpeechResult = "ended") {
    const d = this.done;
    this.done = null;
    d?.(result);
  }
  get speaking() {
    return this.done !== null;
  }
}

const blank = (): GuideObserved => ({ azimuth: 0, selected: null, lens: "overview", codeOpen: false, searchOpen: false, panel: null, draftOpen: false });

class FakeHost implements GuideHost {
  now: GuideObserved = blank();
  prepared: GuideScene[] = [];
  shown: GuideShow[] = [];
  focused: GuideTarget[] = [];
  missing = new Map<GuideTarget, GuideAbsent>();
  showResult: GuideShowResult = "ok";
  agentName: string | null = "Codex";
  endings = 0;
  ended() {
    this.endings++;
  }
  observe() {
    return { ...this.now };
  }
  absent(target: GuideTarget) {
    return this.missing.get(target) ?? null;
  }
  prepare(scene: GuideScene) {
    this.prepared.push(scene);
    this.now = { ...this.now, selected: scene === "example" ? "t:Example" : null, lens: "overview", codeOpen: false, searchOpen: false, draftOpen: false, panel: null };
  }
  show(action: GuideShow) {
    this.shown.push(action);
    return this.showResult;
  }
  focus(target: GuideTarget) {
    this.focused.push(target);
  }
  example() {
    return "QuoteAmount";
  }
  agent() {
    return this.agentName;
  }
  askLabel() {
    return this.agentName ? `Ask ${this.agentName}` : "Ask your agent";
  }
}

const clock: TourClock = { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

function setup(options: { practice?: boolean } = {}) {
  const host = new FakeHost();
  const speaker = new FakeSpeaker();
  let changes = 0;
  const voice = new FlightVoice({ speaker, clock, lang: () => "en", changed: () => changes++ });
  const guide = new Guide({ host, narrator: voice, clock, practice: options.practice ?? false, changed: () => changes++ });
  return { host, speaker, voice, guide, changes: () => changes };
}

beforeEach(() => {
  vi.useFakeTimers();
  setLocale("en");
});
afterEach(() => {
  vi.useRealTimers();
  setLocale("en");
});

describe("the chapters", () => {
  it("are the five topics of the plan, in its order", () => {
    expect(GUIDE_CHAPTERS).toEqual(["move", "find", "relations", "card", "agent"]);
    const { guide } = setup();
    guide.open();
    const titles = guide.view().topics.map((t) => t.title);
    expect(titles).toEqual(["Move the city and use the compass", "Search for a type and select it", "Make relations visible with a lens", "Understand the building card and the code panel", "Ask Codex, up to the draft"]);
  });

  it("speak German as well, and name the agent by its name or as yours", () => {
    const { guide, host } = setup();
    setLocale("de");
    guide.open("agent");
    expect(guide.view().title).toBe("Codex fragen, bis zum Entwurf");
    expect(guide.view().text).toContain("sieht Codex dieselbe Stadt");
    host.agentName = null;
    expect(guide.view().title).toBe("Deinen Agenten fragen, bis zum Entwurf");
    expect(guide.view().text).toContain("sieht dein Agent dieselbe Stadt");
    setLocale("en");
    expect(guide.view().title).toBe("Ask your agent, up to the draft");
  });

  it("each have three steps; every step with a check asks for it with “Try it”", () => {
    const { guide } = setup();
    for (const [k] of GUIDE_CHAPTERS.entries()) {
      guide.open(GUIDE_CHAPTERS[k]!);
      const v = guide.view();
      expect(v.steps).toBe(3);
      for (let s = 0; s < v.steps; s++) {
        guide.goTo(k, s);
        const step = guide.view();
        expect(step.text.length).toBeGreaterThan(20);
        expect(step.canShow || step.canTry).toBe(true);
      }
    }
  });

  it("read a chapter from an address, and nothing else", () => {
    expect(chapterOf("relations")).toBe("relations");
    expect(chapterOf("")).toBeNull();
    expect(chapterOf("constructor")).toBeNull();
    expect(chapterOf(null)).toBeNull();
  });
});

describe("the checks", () => {
  const base = blank();
  it("count a drag or wheel of the city, not a still camera", () => {
    expect(CHECKS["move.drag"]!(base, base, [])).toBe(false);
    expect(CHECKS["move.drag"]!(base, base, [{ kind: "camera" }])).toBe(true);
  });

  it("count a turn of about 30 degrees, either way and across north", () => {
    const at = (azimuth: number | null) => ({ ...base, azimuth });
    expect(CHECKS["move.compass"]!(at(0.2), at(0), [])).toBe(false);
    expect(CHECKS["move.compass"]!(at(TURN_MIN + 0.01), at(0), [])).toBe(true);
    expect(CHECKS["move.compass"]!(at(-0.6), at(0), [])).toBe(true);
    expect(turnedBy(6.2, 0.1)).toBeCloseTo(2 * Math.PI - 6.1, 5);
    expect(CHECKS["move.compass"]!(at(null), at(0), [])).toBe(false);
  });

  it("count Home or a click on the land", () => {
    expect(CHECKS["move.land"]!(base, base, [{ kind: "key", key: "Home" }])).toBe(true);
    expect(CHECKS["move.land"]!(base, base, [{ kind: "click", target: "land" }])).toBe(true);
    expect(CHECKS["move.land"]!(base, base, [{ kind: "key", key: "End" }])).toBe(false);
  });

  it("count an open search, a new selection, a lens, the code, the panel and the draft", () => {
    expect(CHECKS["find.search"]!({ ...base, searchOpen: true }, base, [])).toBe(true);
    expect(CHECKS["find.search"]!(base, base, [{ kind: "key", key: "search" }])).toBe(true);
    expect(CHECKS["find.select"]!({ ...base, selected: "t:A" }, base, [])).toBe(true);
    expect(CHECKS["find.select"]!(base, base, [])).toBe(false);
    expect(CHECKS["relations.arcs"]!({ ...base, selected: "t:A" }, { ...base, selected: "t:A" }, [])).toBe(false);
    expect(CHECKS["relations.arcs"]!({ ...base, selected: "t:B" }, { ...base, selected: "t:A" }, [])).toBe(true);
    expect(CHECKS["relations.lens"]!({ ...base, lens: "relations" }, base, [])).toBe(true);
    expect(CHECKS["relations.filters"]!(base, { ...base, lens: "relations" }, [])).toBe(true);
    expect(CHECKS["relations.filters"]!(base, base, [])).toBe(false);
    expect(CHECKS["card.code"]!({ ...base, codeOpen: true }, base, [])).toBe(true);
    expect(CHECKS["card.floors"]!(base, { ...base, codeOpen: true }, [])).toBe(true);
    expect(CHECKS["agent.panel"]!({ ...base, panel: "agent" }, base, [])).toBe(true);
    expect(CHECKS["agent.ask"]!({ ...base, draftOpen: true }, base, [])).toBe(true);
  });
});

describe("the flow", () => {
  it("opens at the first topic with its view, silent, the text on the card", () => {
    const { guide, host, speaker, voice } = setup();
    guide.open();
    expect(host.prepared).toEqual(["land"]);
    const v = guide.view();
    expect(v.state).toBe("open");
    expect(v.topicLine).toBe("Topic 1 of 5");
    expect(v.stepLine).toBe("Step 1 of 3");
    expect(v.text).toContain("Drag the city");
    expect(v.target).toBe("city");
    expect(v.first).toBe(true);
    expect(voice.sound).toBe(false);
    expect(speaker.spoken).toEqual([]);
  });

  it("goes on with Next through steps and topics; a new topic starts with its view", () => {
    const { guide, host } = setup();
    guide.open();
    guide.next();
    guide.next();
    expect(guide.view().stepLine).toBe("Step 3 of 3");
    expect(host.prepared).toEqual(["land"]);
    guide.next();
    expect(guide.view().topicLine).toBe("Topic 2 of 5");
    expect(host.prepared).toEqual(["land", "land"]);
    expect(guide.view().topics[0]!.visited).toBe(true);
    guide.goTo(3);
    expect(host.prepared.at(-1)).toBe("example");
    expect(guide.view().title).toBe("Understand the building card and the code panel");
  });

  it("goes back across a topic to its last step, with that topic's view", () => {
    const { guide, host } = setup();
    guide.open("relations");
    guide.back();
    expect(guide.view().topicLine).toBe("Topic 2 of 5");
    expect(guide.view().stepLine).toBe("Step 3 of 3");
    expect(host.prepared).toEqual(["example", "land"]);
    guide.back();
    expect(host.prepared).toEqual(["example", "land"]);
  });

  it("says it is through after the last step, and Next then ends it", () => {
    const { guide } = setup({ practice: true });
    guide.open("agent");
    guide.next();
    guide.next();
    guide.next();
    const v = guide.view();
    expect(v.state).toBe("finished");
    expect(v.text).toContain("Your solution was not touched");
    expect(v.canShow || v.canTry).toBe(false);
    guide.next();
    expect(guide.isOpen).toBe(false);
  });

  it("marks a step done when the user did it, after the view of the topic settled", () => {
    const { guide, host } = setup();
    guide.open("relations");
    // During the flight of the topic's view nothing counts.
    host.now = { ...host.now, lens: "relations" };
    guide.observe();
    expect(guide.view().status).toBe("open");
    vi.advanceTimersByTime(SETTLE_MS + 10);
    expect(guide.view().status).toBe("done");
    expect(guide.view().noteText).toBe("Done. Go on with Next.");
  });

  it("does not take the guide's own turn of the camera for the user's", () => {
    const { guide, host } = setup();
    guide.open("move");
    guide.next(); // compass
    guide.showMe();
    expect(host.shown).toEqual(["turn"]);
    expect(guide.view().status).toBe("shown");
    host.now = { ...host.now, azimuth: 1.2 };
    vi.advanceTimersByTime(SETTLE_MS + 10);
    guide.observe();
    expect(guide.view().status).toBe("shown");
    host.now = { ...host.now, azimuth: 2.2 };
    guide.observe();
    expect(guide.view().status).toBe("done");
  });

  it("does not count what “Show me” opened as the user's doing", () => {
    const { guide, host } = setup();
    guide.open("card");
    guide.next(); // code
    guide.showMe();
    host.now = { ...host.now, codeOpen: true };
    vi.advanceTimersByTime(SETTLE_MS + 10);
    guide.observe();
    expect(guide.view().status).toBe("shown");
  });

  it("says why the compass does not turn on a map from above", () => {
    const { guide, host } = setup();
    host.missing.set("compass", "map");
    guide.open("move");
    guide.next();
    expect(guide.view().noteText).toContain("north stays up");
    setLocale("de");
    expect(guide.view().noteText).toContain("Norden oben");
  });

  it("keeps the guide open while trying: the focus goes to the control, the card asks for it", () => {
    const { guide, host } = setup();
    guide.open("find");
    vi.advanceTimersByTime(SETTLE_MS + 10);
    guide.tryIt();
    expect(host.focused).toEqual(["search"]);
    const v = guide.view();
    expect(v.practicing).toBe(true);
    expect(v.text).toBe("Your turn: open the search and type QuoteAmount.");
    expect(guide.isOpen).toBe(true);
    host.now = { ...host.now, searchOpen: true };
    guide.observe();
    expect(guide.view().practicing).toBe(false);
    expect(guide.view().status).toBe("done");
  });

  it("explains a control that is not on screen and lets the user go on", () => {
    const { guide, host } = setup();
    host.missing.set("compass", "hidden");
    guide.open("move");
    guide.next();
    const v = guide.view();
    expect(v.note).toBe("hidden");
    expect(v.target).toBeNull();
    expect(v.canTry).toBe(false);
    expect(v.canShow).toBe(true);
    guide.next();
    expect(guide.view().stepLine).toBe("Step 3 of 3");
    host.missing.set("askButton", "agent");
    guide.open("agent");
    guide.next();
    expect(guide.view().noteText).toContain("No agent is connected here");
  });

  it("does not turn the camera with reduced motion, and says so", () => {
    const { guide, host } = setup();
    host.showResult = "reduced";
    guide.open("move");
    guide.next();
    guide.showMe();
    expect(guide.view().note).toBe("reduced");
    expect(guide.view().status).toBe("open");
  });

  it("pauses and resumes; the pause button and the topic list work in every state", () => {
    const { guide, speaker } = setup();
    guide.open();
    guide.setSound(true);
    expect(speaker.spoken.length).toBe(1);
    guide.pause();
    expect(guide.view().state).toBe("paused");
    expect(speaker.cancels).toBeGreaterThan(0);
    expect(guide.target).toBeNull();
    guide.resume();
    expect(guide.view().state).toBe("open");
    expect(speaker.spoken.length).toBe(2);
    guide.pause();
    guide.goTo(2);
    expect(guide.view().state).toBe("open");
  });

  it("ends the old sentence at once on Next, Back and a jump, and speaks the new step", () => {
    const { guide, speaker } = setup();
    guide.open();
    guide.setSound(true);
    expect(speaker.speaking).toBe(true);
    const first = speaker.spoken.at(-1)!;
    const cancels = speaker.cancels;
    guide.next();
    expect(speaker.cancels).toBe(cancels + 1);
    expect(speaker.spoken.at(-1)).not.toBe(first);
    expect(speaker.spoken.at(-1)).toContain("compass");
    guide.back();
    expect(speaker.spoken.at(-1)).toBe(first);
    guide.goTo(4);
    expect(speaker.spoken.at(-1)).toContain("Codex");
    guide.end();
    expect(speaker.speaking).toBe(false);
  });

  it("cleans up when it ends: the host closes what the guide left open (the draft), once", () => {
    const { guide, host } = setup();
    guide.open(chapterOf("agent"));
    guide.next();
    guide.showMe();
    expect(host.shown).toContain("draft");
    expect(host.endings).toBe(0);
    guide.end();
    expect(host.endings).toBe(1);
    guide.end(); // closed already: nothing more to clean up
    expect(host.endings).toBe(1);
  });

  it("cleans up as well when Next ends it after the last step", () => {
    const { guide, host } = setup();
    guide.open(chapterOf("agent"));
    guide.goTo(GUIDE_CHAPTERS.length - 1, 2);
    guide.next();
    expect(guide.finished).toBe(true);
    expect(host.endings).toBe(0);
    guide.next();
    expect(guide.isOpen).toBe(false);
    expect(host.endings).toBe(1);
  });

  it("names why the step is not spoken, so the card can link to the sound settings", () => {
    setLocale("en");
    const { guide, speaker } = setup();
    guide.open();
    guide.setSound(true);
    speaker.end("no-voice");
    expect(guide.view().sound.reason).toBe("no-voice");
    expect(guide.view().sound.problem).toMatch(/No voice/);
    guide.setSound(false);
    expect(guide.view().sound.reason).toBeNull();
  });

  it("starts silent again after it ended", () => {
    const { guide, speaker, voice } = setup();
    guide.open();
    guide.setSound(true);
    guide.end();
    expect(voice.sound).toBe(false);
    const spoken = speaker.spoken.length;
    guide.open();
    expect(speaker.spoken.length).toBe(spoken);
  });

  it("speaks the new language at the step reached", () => {
    const { guide, speaker } = setup();
    guide.open("find");
    guide.setSound(true);
    setLocale("de");
    guide.relocalize();
    expect(guide.view().text).toContain("Die Suche findet");
    setLocale("en");
    expect(speaker.spoken.length).toBeGreaterThan(0);
  });
});

describe("the example building", () => {
  const B = NodeKind.Building;
  it("is the most central type, else the first building", () => {
    const kinds = [NodeKind.Land, NodeKind.City, NodeKind.District, B, B, B];
    expect(guideExample(kinds, B, 5)).toBe(5);
    expect(guideExample(kinds, B, undefined)).toBe(3);
    expect(guideExample(kinds, B, 2)).toBe(3);
    expect(guideExample([NodeKind.Land, NodeKind.City], B, undefined)).toBeNull();
  });
});
