import { describe, expect, it } from "vitest";
import { tourSentences, type TourFileInfo, type TourInfo, type TourStationInfo } from "@codecivitas/core";
import {
  chosenLang,
  chosenText,
  detourLine,
  originLine,
  outdatedLine,
  questionLine,
  sentenceRuns,
  stateLine,
  stationCount,
  stationEntries,
  symbolForCode,
  textChoices,
  tourBadge,
  tourFileRows,
  listNumbers,
  unnumberedTitle,
} from "../src/ui/tour-text.js";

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

describe("sentences with their marks", () => {
  it("keeps code and emphasis in the sentence they belong to, and never more text than tourSentences", () => {
    const text = "`InvoiceService` issues **every** invoice. It calls `TaxCalculator.Compute` twice.\n\nDimmed buildings have nothing to do with it.";
    const out = sentenceRuns(text);
    expect(out.map((s) => s.text)).toEqual(tourSentences(text));
    expect(out[0]!.runs).toEqual([
      { kind: "code", text: "InvoiceService" },
      { kind: "text", text: " issues " },
      { kind: "strong", text: "every" },
      { kind: "text", text: " invoice." },
    ]);
    expect(out[1]!.runs).toEqual([
      { kind: "text", text: "It calls " },
      { kind: "code", text: "TaxCalculator.Compute" },
      { kind: "text", text: " twice." },
    ]);
    expect(out.map((s) => s.paragraph)).toEqual([false, false, true]);
  });

  it("cuts a mark that spans two sentences, and keeps abbreviations inside one sentence", () => {
    const out = sentenceRuns("**One. Two** words. See e.g. this, z. B. jenes.");
    expect(out.map((s) => s.text)).toEqual(["One.", "Two words.", "See e.g. this, z. B. jenes."]);
    expect(out[0]!.runs).toEqual([{ kind: "strong", text: "One." }]);
    expect(out[1]!.runs[0]).toEqual({ kind: "strong", text: "Two" });
  });

  it("joins the runs back to the sentence, so nothing is lost or doubled", () => {
    const text = "A `b` c. **D** e `f`! G?\n\nH `i.j` k.";
    for (const s of sentenceRuns(text)) expect(s.runs.map((r) => r.text).join("")).toBe(s.text);
  });

  it("does not interpret markup: angle brackets stay text", () => {
    const out = sentenceRuns("<img src=x onerror=alert(1)> is text.");
    expect(out[0]!.runs).toEqual([{ kind: "text", text: "<img src=x onerror=alert(1)> is text." }]);
  });
});

describe("names in the text", () => {
  const symbols = [
    { id: "t:1", label: "InvoiceService" },
    { id: "m:2", label: "InvoiceService.Issue" },
    { id: "t:3", label: "Shop.Billing.TaxCalculator" },
  ];
  it("finds a symbol by its label, the end of its label, or a qualified name ending in it", () => {
    expect(symbolForCode("InvoiceService", symbols)?.id).toBe("t:1");
    expect(symbolForCode("Issue", symbols)?.id).toBe("m:2");
    expect(symbolForCode("Issue()", symbols)?.id).toBe("m:2");
    expect(symbolForCode("TaxCalculator", symbols)?.id).toBe("t:3");
    expect(symbolForCode("Other.InvoiceService", symbols)?.id).toBe("t:1");
  });
  it("links nothing for an unknown or ambiguous name", () => {
    expect(symbolForCode("Unknown", symbols)).toBeNull();
    expect(symbolForCode("Run", [{ id: "a", label: "A.Run" }, { id: "b", label: "B.Run" }])).toBeNull();
    expect(symbolForCode("  ", symbols)).toBeNull();
  });
});

describe("words of the bar", () => {
  it("names the agent from the tour or from hello, never a fixed name, and says the wording is unchecked", () => {
    expect(originLine({ origin: "agent", author: "Codex" }, "Claude")).toEqual({ text: "by Codex, wording unchecked", agent: true });
    expect(originLine({ origin: "agent" }, "OpenCode").text).toBe("by OpenCode, wording unchecked");
    expect(originLine({ origin: "agent" }, null).text).toBe("by your agent, wording unchecked");
    expect(originLine({ origin: "reviewed", author: "Jane" }, "Claude")).toEqual({ text: "by Jane, reviewed", agent: false });
    expect(originLine({ origin: "generated" }, null).agent).toBe(false);
  });

  it("counts stations with the planned total", () => {
    expect(stationCount(tour())).toBe("Station 1/5");
    expect(stationCount(tour({ index: 1, total: 1 }))).toBe("Station 2/2");
  });

  it("says why the tour waits", () => {
    expect(stateLine(tour(), "Claude")).toBeNull();
    expect(stateLine(tour({ state: "waiting" }), "Claude")).toBe("Claude is planning the next station …");
    expect(stateLine(tour({ state: "waiting" }), null)).toBe("Your agent is planning the next station …");
    expect(stateLine(tour({ state: "paused", pausedBy: "user" }), "Claude")).toBe("Paused while you look around.");
    expect(stateLine(tour({ state: "paused", pausedBy: "user" }), "Claude", true)).toBe("Paused.");
    expect(stateLine(tour({ state: "paused", pausedBy: "question" }), "Claude")).toBe("Paused for your question.");
    expect(stateLine(tour({ state: "paused", pausedBy: "agent" }), "Codex")).toBe("Paused by Codex.");
    expect(stateLine(tour({ state: "paused", pausedBy: "no-view" }), null)).toMatch(/no window/);
    // The pause button (a newer server says so): only that it pauses, in this window or another.
    expect(stateLine(tour({ state: "paused", pausedBy: "button" }), "Claude")).toBe("Paused.");
    expect(stateLine(tour({ state: "paused", pausedBy: "button" }), "Claude", true)).toBe("Paused.");
    expect(stateLine(tour({ state: "ended", index: 1, total: 2 }), null)).toBe("The tour has ended.");
    expect(stateLine(tour({ state: "ended", index: 0, total: 5 }), null)).toBe("The tour was ended.");
  });

  it("follows a question until the agent has read it", () => {
    const q = { station: 1, text: "Why so central?", at: "2026-11-27T10:00:00Z", read: false };
    expect(questionLine(tour({ question: q }), "Claude")).toBe("Your question at station 2 waits for Claude: “Why so central?”");
    expect(questionLine(tour({ question: { ...q, read: true } }), "Claude")).toBe("Claude has read your question at station 2: “Why so central?”");
    expect(questionLine(tour(), "Claude")).toBeNull();
  });

  it("names what is gone from an outdated station", () => {
    expect(outdatedLine(station())).toBeNull();
    expect(outdatedLine(station({ missing: ["Shop.Old"] }))).toBe("Outdated: Shop.Old is no longer in the model; the station shows what is left.");
    expect(outdatedLine(station({ missing: ["t:Shop.Core|Shop.A", "B", "C", "D"] }))).toBe("Outdated: Shop.A, B, C and 1 more are no longer in the model; the station shows what is left.");
  });

  it("lists the stations, marks detours and outdated ones, and the ones still planned", () => {
    const t = tour({ index: 1, stations: [station(), station({ title: "Answer", branch: true, missing: ["x"] })], total: 3 });
    const list = stationEntries(t, "Claude");
    expect(list.map((e) => e.label)).toEqual(["1. InvoiceService", "2. ✦ Answer (outdated)", "3. …"]);
    expect(["Where to repair first?", "1. B.Run", "What next"].map((_, i, all) => listNumbers(all)(i) + all[i])).toEqual(["Where to repair first?", "1. B.Run", "What next"]);
    // Only some titles count themselves (a first station renamed): never two numbers in a row.
    expect(["Start", "2. SessionCalculator", "Billing", "4. PaymentDto"].map((_, i, all) => listNumbers(all)(i) + all[i])).toEqual(["1. Start", "2. SessionCalculator", "3. Billing", "4. PaymentDto"]);
    expect(unnumberedTitle("2. SessionCalculator")).toBe("SessionCalculator");
    expect(unnumberedTitle("2.5 rules")).toBe("2.5 rules");
    expect(unnumberedTitle("7. ")).toBe("7. ");
    expect(list[1]).toMatchObject({ current: true, planned: false });
    expect(list[1]!.hint).toContain("detour of Claude");
    expect(list[2]).toMatchObject({ planned: true, hint: "Being planned by Claude" });
  });

  it("puts the badge at Tours while a tour runs", () => {
    expect(tourBadge(null)).toBeNull();
    expect(tourBadge(tour({ index: 1 }))).toEqual({ step: 2, of: 5 });
    expect(tourBadge(tour({ state: "ended" }))).toBeNull();
  });
});

describe("language and level", () => {
  const t = tour({
    lang: "en",
    level: "developer",
    stations: [
      station({ text: "English.", texts: [{ lang: "de", text: "Deutsch." }, { lang: "en", level: "beginner", text: "Simple." }] }),
      station({ text: "Two.", texts: [{ lang: "de", level: "beginner", text: "Zwei einfach." }] }),
    ],
  });
  it("offers what the texts have, the tour's own first", () => {
    const choices = textChoices(t);
    expect(choices[0]).toMatchObject({ lang: "en", level: "developer" });
    expect(choices.map((c) => `${c.lang}/${c.level}`)).toEqual(["en/developer", "de/beginner", "de/developer", "en/beginner"]);
    expect(choices[1]!.label).toMatch(/Beginner · German/);
  });
  it("offers nothing to choose when there is one text", () => {
    expect(textChoices(tour())).toHaveLength(1);
  });
  it("takes the chosen text, else the language, else the tour's", () => {
    const [a, b] = t.stations;
    expect(chosenText(a!, t, null)).toBe("English.");
    expect(chosenText(a!, t, { lang: "de", level: "developer" })).toBe("Deutsch.");
    expect(chosenText(a!, t, { lang: "en", level: "beginner" })).toBe("Simple.");
    expect(chosenText(b!, t, { lang: "de", level: "developer" })).toBe("Zwei einfach.");
    expect(chosenLang(a!, t, { lang: "de" })).toBe("de");
    expect(chosenLang(station(), t, { lang: "de" })).toBe("en");
    expect(chosenLang(a!, t, null)).toBe("en");
  });
});

describe("saved tours in the panel", () => {
  it("says how many stations, level, language and origin, and what is wrong", () => {
    const files: TourFileInfo[] = [
      { name: "first-look", title: "A first look", stations: 5, outdated: 2, level: "developer", lang: "en", origin: "agent", problems: 1 },
      { name: "billing", title: "Billing", stations: 1, outdated: 0, level: "architect", lang: "de", origin: "reviewed", problems: 0 },
    ];
    const rows = tourFileRows(files);
    expect(rows[0]).toMatchObject({ name: "first-look", agent: true, warnings: ["2 of 5 stations outdated", "1 correction while reading the file"] });
    expect(rows[0]!.detail).toBe("5 stations · Developer · English · wording unchecked");
    expect(rows[1]!.detail).toBe("1 station · Architect · German · reviewed");
    expect(rows[1]!.warnings).toEqual([]);
  });
  it("tells two tours of the same title apart by their file names", () => {
    const f: TourFileInfo = { name: "a", title: "Same", stations: 2, outdated: 0, level: "developer", lang: "en", origin: "agent", problems: 0 };
    expect(tourFileRows([f, { ...f, name: "b" }]).map((r) => r.detail.split(" · ")[0])).toEqual(["a", "b"]);
  });
});

describe("the line of a detour", () => {
  const q = { station: 0, text: "Why?", at: "2026-11-27T10:00:00Z", read: true };
  const stations = [station(), station({ branch: true, title: "Aside" }), station({ title: "Billing" })];

  it("speaks of the question only when this detour answers it", () => {
    expect(detourLine(tour({ stations, index: 1, question: q }), "claude")).toBe("Detour: Claude answers your question here; the tour goes on after it.");
    // No question at all: the agent added a station of its own.
    expect(detourLine(tour({ stations, index: 1 }), "claude")).toBe("Detour of Claude; the tour goes on after it.");
    // A question not read yet, or asked after the detour began, or with a normal station between: not this detour.
    expect(detourLine(tour({ stations, index: 1, question: { ...q, read: false } }), null)).toBe("Detour of your agent; the tour goes on after it.");
    expect(detourLine(tour({ stations, index: 1, question: { ...q, station: 1 } }), null)).toBe("Detour of your agent; the tour goes on after it.");
    const later = [station(), station(), station({ branch: true })];
    expect(detourLine(tour({ stations: later, index: 2, question: q }), "codex")).toBe("Detour of Codex; the tour goes on after it.");
  });

  it("says nothing at a normal station and after the end", () => {
    expect(detourLine(tour({ stations, index: 0, question: q }), "claude")).toBeNull();
    expect(detourLine(tour({ stations, index: 1, question: q, state: "ended" }), "claude")).toBeNull();
  });

  it("names who paused, never what the agent did", () => {
    expect(stateLine(tour({ state: "paused", pausedBy: "agent" }), "opencode")).toBe("Paused by Opencode.");
  });
});
