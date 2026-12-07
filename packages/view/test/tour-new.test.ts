/** "New tour" at the top of the panel Tours: what it offers, the request, the composed tour. */
import { afterEach, describe, expect, it } from "vitest";
import { readTourEdit, tourByPerson, type Tour, type TourInfo } from "@codecivitas/core";
import { allMessages, placeholders, setLocale } from "../src/i18n/i18n.js";
import {
  composedArrived,
  composedUnsaved,
  composeProblem,
  draftTitle,
  newTourEdit,
  newTourOffer,
  newTourWords,
  replaceWarning,
  shownOriginLine,
  tourDraftRequest,
  walkTourEdit,
} from "../src/ui/tour-new-text.js";
import { w as windowWords } from "../src/app/window-text.js";
import { TourNew, type TourNewHost } from "../src/ui/tour-new.js";

afterEach(() => setLocale("en"));

const tour = (over: Partial<TourInfo> = {}): TourInfo => ({
  id: 4,
  title: "Mine",
  lang: "en",
  level: "developer",
  origin: "reviewed",
  stations: [{ title: "Start", text: "Here.", symbols: [], seconds: 6 }],
  total: 1,
  index: 0,
  state: "paused",
  pausedBy: "edit",
  edited: "unsaved",
  ...over,
});

describe("what New tour offers", () => {
  it("names the agent, offers both ways with an agent and saving, and only composing without an agent", () => {
    expect(newTourOffer({ agent: true, save: true, city: true }, "Codex")).toEqual({ intro: expect.stringContaining("Codex drafts one"), draft: "Draft with Codex", compose: true });
    expect(newTourOffer({ agent: true, save: true, city: true }, "Claude").draft).toBe("Draft with Claude");
    expect(newTourOffer({ agent: true, save: true, city: true }, null)).toMatchObject({ intro: expect.stringContaining("your agent drafts one"), draft: "Draft with your agent" });
    expect(newTourOffer({ agent: false, save: true, city: true }, "Codex")).toMatchObject({ draft: null, compose: true });
    expect(draftTitle("OpenCode")).toBe("A new tour by OpenCode");
    setLocale("de");
    expect(newTourOffer({ agent: true, save: true, city: true }, "Codex").draft).toBe("Mit Codex entwerfen");
    expect(newTourOffer({ agent: true, save: true, city: true }, null).draft).toBe("Mit deinem Agenten entwerfen");
  });

  it("offers no button in the demo and says what can be tried there", () => {
    const demo = newTourOffer({ agent: false, save: false, city: true }, null);
    expect(demo).toEqual({ intro: expect.stringMatching(/^On this page nothing is saved.*first flight \(I\).*Walk this path/), draft: null, compose: false });
    setLocale("de");
    expect(newTourOffer({ agent: false, save: false, city: true }, null).intro).toMatch(/^Auf dieser Seite wird nichts gespeichert.*Erstflug \(I\).*„Diesen Pfad abgehen“/);
  });
});

describe("the request for the agent", () => {
  it("asks for a new tour saved with the solution, in the window's language, starting at the selection", () => {
    expect(tourDraftRequest()).toMatch(/^Draft a new tour of this solution in CodeCivitas with codecivitas_tour: about five stations.*do "save"/);
    expect(tourDraftRequest(" Shop.Billing.\nInvoiceService ")).toContain("starting at Shop.Billing. InvoiceService:");
    expect(tourDraftRequest("x".repeat(200))).toContain(`${"x".repeat(79)}…:`);
    setLocale("de");
    expect(tourDraftRequest()).toMatch(/^Entwirf mit codecivitas_tour eine neue Tour.*Panel Touren/);
    expect(tourDraftRequest("Shop.Web")).toContain("beginnend bei Shop.Web:");
  });
});

describe("composing a tour", () => {
  it("starts only with a title and a text, and says what is missing", () => {
    expect(composeProblem("Tour", "Text")).toBeNull();
    expect(composeProblem(" ", " ")).toBe("Give the tour a title and the first station a text.");
    expect(composeProblem("", "Text")).toBe("The tour needs a title.");
    expect(composeProblem("Tour", "\n")).toBe("The first station needs a text: what does it explain?");
  });

  it("sends an edit the server reads, in the window's language", () => {
    const edit = newTourEdit("Billing", "Invoices start here.", { select: ["Shop.Billing"] }, "de");
    expect(edit).toEqual({ op: "new", title: "Billing", scene: { select: ["Shop.Billing"] }, text: "Invoices start here.", lang: "de" });
    expect(readTourEdit(JSON.parse(JSON.stringify(edit)))).toEqual(edit);
    expect((newTourEdit("t".repeat(500), "x".repeat(5000), {}, "en") as { title: string; text: string }).title).toHaveLength(120);
  });

  it("knows the composed tour from saved ones, the agent's and made ones, and when it arrived", () => {
    expect(composedUnsaved(tour())).toBe(true);
    expect(composedUnsaved(tour({ file: "mine" }))).toBe(false);
    expect(composedUnsaved(tour({ origin: "agent" }))).toBe(false);
    expect(composedUnsaved(tour({ origin: "generated" }))).toBe(false);
    expect(composedUnsaved(null)).toBe(false);
    // Another tour than the one shown when "Start the tour" was pressed, without a file, unsaved.
    expect(composedArrived(tour(), null)).toBe(true);
    expect(composedArrived(tour(), 3)).toBe(true);
    expect(composedArrived(tour(), 4)).toBe(false);
    expect(composedArrived(tour({ edited: "saved" }), 3)).toBe(false);
    expect(composedArrived(tour({ origin: "agent" }), 3)).toBe(false);
    expect(composedArrived(null, 3)).toBe(false);
  });

  it("calls the composed tour the user's own until it is saved, never the agent's", () => {
    expect(shownOriginLine(tour(), "Codex")).toEqual({ text: "your own tour", agent: false });
    expect(shownOriginLine(tour({ file: "mine", author: "Jane" }), "Codex")).toEqual({ text: "by Jane, reviewed", agent: false });
    expect(shownOriginLine(tour({ origin: "agent" }), "Codex")).toEqual({ text: "by Codex, wording unchecked", agent: true });
    setLocale("de");
    expect(shownOriginLine(tour(), null).text).toBe("deine eigene Tour");
  });
});

describe("a walk along a path taken over as the user's own tour", () => {
  const scene = (at: string) => ({ select: ["A"], lens: "path" as const, path: "between" as const, focus: null, camera: { frame: [at], distance: "building" as const } });
  const walk: Tour = {
    schema: "codecivitas.tour/0.1",
    title: "Von A nach C",
    lang: "de",
    level: "developer",
    origin: "generated",
    stations: [
      { title: "1. A", scene: scene("A"), text: "Der Weg beginnt bei `A`.", symbols: ["A"], seconds: 6 },
      { title: "2. B", scene: scene("B"), text: "Station 2 von 3: `A` ruft `B` auf. Seine Dokumentation: Macht B.", symbols: ["B", "A"], seconds: 8 },
      { title: "3. C", scene: scene("C"), text: "Station 3 von 3: `B` ruft `C` auf.\n\nEine Annäherung.", symbols: ["C", "B"], seconds: 7 },
    ],
  };

  it("sends every station in one edit the server reads, in order, with scene, title, text and evidence", () => {
    const edit = walkTourEdit(walk)!;
    // The titles without the walk's numbers: the station list numbers by place. It says it is a walk.
    expect(edit).toEqual({
      op: "new",
      title: "Von A nach C",
      scene: scene("A"),
      text: "Der Weg beginnt bei `A`.",
      stationTitle: "A",
      symbols: ["A"],
      more: [
        { scene: scene("B"), text: "Station 2 von 3: `A` ruft `B` auf. Seine Dokumentation: Macht B.", title: "B", symbols: ["B", "A"] },
        { scene: scene("C"), text: "Station 3 von 3: `B` ruft `C` auf.\n\nEine Annäherung.", title: "C", symbols: ["C", "B"] },
      ],
      lang: "de",
      level: "developer",
      madeFrom: "walk",
    });
    // Over the wire as JSON, the server reads it unchanged and makes the user's tour of it.
    const read = readTourEdit(JSON.parse(JSON.stringify(edit)));
    expect(read).toEqual(JSON.parse(JSON.stringify(edit)));
    const made = tourByPerson(read as Extract<typeof read, { op: "new" }>, new Date("2026-12-02T12:00:00Z"));
    expect(made.origin).toBe("reviewed");
    expect(made.stations.map(({ title, text, symbols, scene: s }) => ({ title, text, symbols, frame: s.camera?.frame, lens: s.lens, path: s.path }))).toEqual(
      walk.stations.map(({ title, text, symbols, scene: s }) => ({ title: title!.slice(3), text, symbols, frame: s.camera?.frame, lens: s.lens, path: s.path })),
    );
    // The file has no word of where it came from: `madeFrom` is the server's, beside the unsaved tour.
    expect(made).not.toHaveProperty("madeFrom");
    // A walk of one station has no more; none has no edit.
    expect(walkTourEdit({ ...walk, stations: walk.stations.slice(0, 1) })).not.toHaveProperty("more");
    expect(walkTourEdit({ ...walk, stations: [] })).toBeNull();
  });

  it("names a tour of the server with unsaved edits before a new one replaces it, in both languages", () => {
    expect(replaceWarning(null)).toBeNull();
    expect(replaceWarning(tour({ edited: "saved", file: "mine" }))).toBeNull();
    expect(replaceWarning(tour({ edited: undefined }))).toBeNull();
    expect(replaceWarning(tour())).toBe("Your own tour “Mine” is not saved yet. Taking the walk over replaces it, and it is lost.");
    expect(replaceWarning(tour({ file: "billing", title: "Billing" }))).toBe("The tour “Billing” has unsaved changes. Taking the walk over replaces it, and the changes are lost.");
    setLocale("de");
    expect(replaceWarning(tour())).toBe("Deine eigene Tour „Mine“ ist noch nicht gespeichert. Übernimmst du den Gang, wird sie ersetzt und ist verloren.");
  });

  it("calls the button by the name of the walk's button in the lens Path", () => {
    expect(newTourWords("walkLine")).toContain("take it over as your own tour");
    expect(windowWords("walkPath")).toBe("▶ Walk this path");
    setLocale("de");
    expect(windowWords("walkPath")).toBe("▶ Diesen Pfad abgehen");
    expect(newTourWords("takeWalk")).toBe("Als eigene Tour übernehmen");
    expect(newTourWords("fromWalkSave")).toMatch(/^Du hast diese Tour aus einem Gang entlang des Pfads übernommen/);
  });

  it("knows a walk taken over by what the server says, so the editor still asks after a reload", () => {
    const panel = new TourNew({} as Document, {} as TourNewHost);
    expect(panel.tookFromWalk(tour({ madeFrom: "walk" }))).toBe(true);
    // Composed from views, saved, or no tour: no.
    expect(panel.tookFromWalk(tour())).toBe(false);
    expect(panel.tookFromWalk(tour({ madeFrom: "walk", file: "mine" }))).toBe(false);
    expect(panel.tookFromWalk(null)).toBe(false);
    // Only the known word: the server refuses another.
    expect(() => readTourEdit({ op: "new", title: "T", text: "x", scene: {}, madeFrom: "ranking" })).toThrow("madeFrom must be walk.");
  });

  it("takes the numbers out of the walk's titles, and only a number with its dot", () => {
    const edit = walkTourEdit({ ...walk, stations: [{ ...walk.stations[0]!, title: "12. Billing.Core" }, { ...walk.stations[1]!, title: "2.5 rules" }, { ...walk.stations[2]!, title: "3." }] })!;
    expect([edit.stationTitle, ...edit.more!.map((s) => s.title)]).toEqual(["Billing.Core", "2.5 rules", "3."]);
  });
});

describe("the words of New tour", () => {
  it("has every text in English and German with the same placeholders", () => {
    void newTourWords;
    const table = allMessages().get("tour.new")!;
    expect(table).toBeDefined();
    for (const [key, entry] of Object.entries(table)) {
      const e = entry as { en: string; de: string };
      expect(e.de, key).toBeTruthy();
      expect(placeholders(e.de).sort(), key).toEqual(placeholders(e.en).sort());
    }
  });
});
