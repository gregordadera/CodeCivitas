import { afterEach, describe, expect, it } from "vitest";
import {
  tourQuestionSentence,
  type TourFileInfo,
  type TourInfo,
  type TourStationInfo,
  type ViewMessage,
} from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import { tourQuestion } from "../src/i18n/core/tour.js";
import {
  languageName,
  LEVEL_NAMES,
  originLine,
  outdatedLine,
  preferredChoice,
  questionLine,
  saveSentence,
  stateLine,
  stationCount,
  stationEntries,
  textChoices,
  TOUR_REQUEST_SENTENCE,
  tourFileRows,
  tourRequestSentence,
} from "../src/ui/tour-text.js";
import {
  FOLLOWER_SOUND_TEXT,
  soundProblemText,
  TourPlayback,
  type TourClock,
  type TourSpeaker,
} from "../src/app/tour-player.js";
// The bar registers its table on import; its words are checked with the others below.
import "../src/ui/tour-bar.js";

const station = (over: Partial<TourStationInfo> = {}): TourStationInfo => ({ title: "InvoiceService", text: "Here invoices are issued.", symbols: [], seconds: 6, ...over });
const tour = (over: Partial<TourInfo> = {}): TourInfo => ({
  id: 1,
  title: "A first look",
  lang: "en",
  level: "developer",
  origin: "agent",
  stations: [station(), station({ title: "Billing" })],
  total: 5,
  index: 0,
  state: "playing",
  ...over,
});
const file = (over: Partial<TourFileInfo> = {}): TourFileInfo => ({ name: "first", title: "A first look", stations: 5, outdated: 0, level: "developer", lang: "en", origin: "agent", problems: 0, ...over });

afterEach(() => setLocale("en"));

describe("the words of the tour bar in German", () => {
  it("says who wrote the tour, with and without the agent's name", () => {
    setLocale("de");
    expect(originLine(tour(), "Claude").text).toBe("von Claude, Wortlaut ungeprüft");
    expect(originLine(tour(), null).text).toBe("von deinem Agenten, Wortlaut ungeprüft");
    expect(originLine(tour({ origin: "reviewed", author: "Ada" }), null).text).toBe("von Ada, geprüft");
    expect(originLine(tour({ origin: "reviewed" }), null).text).toBe("von einem Menschen geprüft");
    expect(originLine(tour({ origin: "generated" }), null).text).toBe("aus Kennzahlen erstellt");
  });

  it("counts the stations and says why the tour waits", () => {
    setLocale("de");
    expect(stationCount(tour({ index: 1 }))).toBe("Station 2/5");
    expect(stateLine(tour({ state: "waiting" }), "codex")).toBe("Codex plant die nächste Station …");
    expect(stateLine(tour({ state: "waiting" }), null)).toBe("Dein Agent plant die nächste Station …");
    expect(stateLine(tour({ state: "ended", index: 4 }), null)).toBe("Die Tour ist zu Ende.");
    expect(stateLine(tour({ state: "ended", index: 1 }), null)).toBe("Die Tour wurde beendet.");
    expect(stateLine(tour({ state: "paused", pausedBy: "question" }), null)).toBe("Angehalten für deine Frage.");
    expect(stateLine(tour({ state: "paused", pausedBy: "agent" }), null)).toBe("Von deinem Agenten angehalten.");
    expect(stateLine(tour({ state: "paused", pausedBy: "agent" }), "claude")).toBe("Von Claude angehalten.");
    expect(stateLine(tour({ state: "paused", pausedBy: "user" }), null)).toBe("Angehalten, während du dich umsiehst.");
    expect(stateLine(tour({ state: "paused", pausedBy: "user" }), null, true)).toBe("Angehalten.");
  });

  it("keeps the question of the user as it is, in German quotes", () => {
    setLocale("de");
    const q = { station: 1, text: "Why twice?", at: "2026-11-27T10:00:00Z", read: false };
    expect(questionLine(tour({ question: q }), null)).toBe("Deine Frage an Station 2 wartet auf deinen Agenten: „Why twice?“");
    expect(questionLine(tour({ question: { ...q, read: true } }), "opencode")).toBe("Opencode hat deine Frage an Station 2 gelesen: „Why twice?“");
  });

  it("names levels and languages in the language of the window", () => {
    setLocale("de");
    expect(LEVEL_NAMES.beginner).toBe("Einstieg");
    expect(languageName("en")).toBe("Englisch");
    const t = tour({ stations: [station({ texts: [{ lang: "de", text: "Hier werden Rechnungen gestellt." }] })] });
    expect(textChoices(t).map((c) => c.label)).toEqual(["Englisch", "Deutsch"]);
    setLocale("en");
    expect(LEVEL_NAMES.beginner).toBe("Beginner");
    expect(languageName("de")).toBe("German");
  });

  it("lists the stations, the outdated ones and the saved tours", () => {
    setLocale("de");
    const t = tour({ stations: [station(), station({ title: "Billing", branch: true, missing: ["t:App|App.A"] })], index: 0, total: 3 });
    const entries = stationEntries(t, null);
    expect(entries.map((e) => e.hint)).toEqual(["Jetzt", "Zu Station 2 · Umweg deines Agenten · veraltet: 1 nicht mehr im Modell", "Wird von deinem Agenten geplant"]);
    expect(entries[1]!.label).toBe("2. ✦ Billing (veraltet)");
    expect(outdatedLine({ missing: ["t:App|App.A"] })).toBe("Veraltet: App.A ist nicht mehr im Modell; die Station zeigt, was übrig ist.");
    expect(outdatedLine({ missing: ["t:App|A", "t:App|B", "t:App|C", "t:App|D", "t:App|E"] })).toBe("Veraltet: A, B, C und 2 weitere sind nicht mehr im Modell; die Station zeigt, was übrig ist.");
    const [row] = tourFileRows([file({ stations: 1, outdated: 1, problems: 2, lang: "de" })]);
    expect(row!.detail).toBe("1 Station · Entwicklung · Deutsch · Wortlaut ungeprüft");
    expect(row!.warnings).toEqual(["1 von 1 Station veraltet", "2 Korrekturen beim Lesen der Datei"]);
    expect(tourFileRows([file({ stations: 1200, origin: "reviewed" })])[0]!.detail).toBe("1.200 Stationen · Entwicklung · Englisch · geprüft");
  });

  it("writes the sentences for the chat in the language of the window, the tour's title as it is", () => {
    setLocale("de");
    expect(saveSentence({ title: "A first look" })).toBe("Speichere die Tour „A first look“ in CodeCivitas mit codecivitas_tour (do \"save\"), damit sie im Panel Touren wieder abgespielt werden kann.");
    expect(tourRequestSentence()).toMatch(/^Gib mir eine Tour/);
    expect(tourQuestion(2, 5)).toBe("Ich habe an Station 2/5 der Tour in CodeCivitas eine Frage gestellt; lies sie mit codecivitas_look.");
    expect(tourQuestion(2, 5, "look")).toMatch(/lies sie mit look\.$/);
    // The constant stays English, as at load.
    expect(TOUR_REQUEST_SENTENCE).toMatch(/^Give me a tour/);
  });

  it("says why the voice is silent", () => {
    setLocale("de");
    expect(soundProblemText("no-voice", "xx")).toBe("Keine Stimme für „xx“ auf diesem System: nur Untertitel.");
    expect(soundProblemText("blocked", "de")).toMatch(/^Der Browser hat das Sprechen noch nicht erlaubt/);
    expect(soundProblemText("ended", "de")).toBeNull();
  });
});

describe("English stays as it was", () => {
  it("has the same words as before the tables", () => {
    expect(originLine(tour(), null).text).toBe("by your agent, wording unchecked");
    expect(stateLine(tour({ state: "waiting" }), "claude")).toBe("Claude is planning the next station …");
    expect(stateLine(tour({ state: "paused", pausedBy: "agent" }), null)).toBe("Paused by your agent.");
    expect(outdatedLine({ missing: ["t:App|A", "t:App|B"] })).toBe("Outdated: A, B are no longer in the model; the station shows what is left.");
    expect(tourFileRows([file({ stations: 1, outdated: 1, problems: 1 })])[0]!.warnings).toEqual(["1 of 1 station outdated", "1 correction while reading the file"]);
    expect(saveSentence({ title: "T" })).toBe("Save the tour “T” in CodeCivitas with codecivitas_tour (do \"save\"), so it can be played again from the panel Tours.");
    expect(tourRequestSentence()).toBe(TOUR_REQUEST_SENTENCE);
    expect(FOLLOWER_SOUND_TEXT).toBe("Sound plays in the window in use; this one shows the subtitles.");
    expect(soundProblemText("failed", "en")).toBe("The voice stopped: this station goes on with subtitles.");
  });

  it("asks the question with exactly core's sentence", () => {
    for (const [s, of, tool] of [[2, 5, undefined], [1, 1, "codecivitas_look"], [12, 1200, "look"]] as const) {
      expect(tourQuestion(s, of, tool)).toBe(tourQuestionSentence(s, of, tool));
    }
  });

  it("marks core's English in pseudo", () => {
    setLocale("en", { pseudo: true });
    expect(tourQuestion(2, 5)).toBe(`⁅${tourQuestionSentence(2, 5)}⁆`);
    expect(stationCount(tour())).toBe("⁅Station 1/5⁆");
  });
});

describe("tables", () => {
  it("have the same placeholders in both languages", () => {
    for (const area of ["tour.text", "tour.bar", "tour.player"]) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de).sort(), `${area}.${key}`).toEqual(placeholders(entry.en).sort());
    }
  });
});

describe("the text a tour shows first", () => {
  const withDe = (over: Partial<TourInfo> = {}) =>
    tour({ stations: [station({ texts: [{ lang: "de", text: "Hier." }, { lang: "de", level: "beginner", text: "Hier, einfach." }] }), station()], ...over });

  it("follows the window's language when the stations carry texts in it", () => {
    expect(preferredChoice(withDe(), "de")).toEqual({ lang: "de", level: "developer" });
    // A text without a level has the tour's; only another level there: that one.
    expect(preferredChoice(withDe({ level: "architect" }), "de")).toEqual({ lang: "de", level: "architect" });
    const onlyBeginner = tour({ stations: [station({ texts: [{ lang: "de", level: "beginner", text: "Hier, einfach." }] })] });
    expect(preferredChoice(onlyBeginner, "de")).toEqual({ lang: "de", level: "beginner" });
    expect(withLocale("de", () => preferredChoice(withDe()))).toEqual({ lang: "de", level: "developer" });
  });

  it("keeps the tour's own text when it is already in that language or there is none in it", () => {
    expect(preferredChoice(withDe(), "en")).toBeNull();
    expect(preferredChoice(tour({ lang: "de-AT" }), "de")).toBeNull();
    expect(preferredChoice(tour(), "de")).toBeNull();
  });

  const clock: TourClock = { now: () => 0, setTimeout: () => 0, clearTimeout: () => {} };
  const speaker: TourSpeaker = { supported: false, speak: () => {}, cancel: () => {} };
  const sent: ViewMessage[] = [];

  it("is picked by the player until the user chooses one, and again for the next tour", () => {
    setLocale("de");
    const p = new TourPlayback({ send: (m) => sent.push(m), clock, speaker, changed: () => {} });
    p.update(withDe({ state: "paused" }));
    expect(p.snapshot.choice).toEqual({ lang: "de", level: "developer" });
    expect(p.snapshot.sentences.map((s) => s.text)).toEqual(["Hier."]);
    p.choose(null);
    p.update(withDe({ state: "paused", index: 1 }));
    expect(p.snapshot.choice).toBeNull();
    p.update(withDe({ id: 2, state: "paused" }));
    expect(p.snapshot.choice).toEqual({ lang: "de", level: "developer" });
  });
});
