/**
 * The translations of a station in the editor, the warning about a file changed on disk
 * and the state line while a tour is edited, without DOM. The trap: "Apply text" must send only what the person changed,
 * the whole list of translations when one of them changed, and never a translation the server would refuse.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { TourInfo, TourStationInfo } from "@codecivitas/core";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  editorStations,
  fileChangedLine,
  newTranslationProblem,
  stationDraft,
  stationEditOf,
  translationName,
} from "../src/ui/tour-edit-text.js";
import { stateLine } from "../src/ui/tour-text.js";

const station = (over: Partial<TourStationInfo> = {}): TourStationInfo => ({
  title: "Billing",
  text: "Billing is the heart.",
  texts: [{ lang: "de", text: "Billing ist das Herz.", stale: true }, { lang: "en", level: "beginner", text: "Billing makes the bills." }],
  symbols: [],
  seconds: 6,
  ...over,
});
const tour = (over: Partial<TourInfo> = {}): TourInfo => ({ id: 1, title: "Shop", lang: "en", level: "developer", origin: "agent", stations: [station()], total: 1, index: 0, state: "paused", ...over });

afterEach(() => setLocale("en"));

describe("translations in the tour editor", () => {
  it("names a translation by its language, and its level when it is not the tour's", () => {
    expect(translationName({ lang: "de" }, tour())).toBe("de");
    expect(translationName({ lang: "en", level: "beginner" }, tour())).toBe("en · Beginner");
    expect(translationName({ lang: "de", level: "developer" }, tour())).toBe("de");
  });

  it("sends only what changed: nothing, the text, or the whole list of translations", () => {
    const s = station();
    expect(stationEditOf(0, s, stationDraft(s), tour())).toEqual({ edit: null });
    const text = { ...stationDraft(s), text: "Billing issues invoices." };
    expect(stationEditOf(0, s, text, tour())).toEqual({ edit: { op: "station", index: 0, text: "Billing issues invoices." } });
    // "Still fits": the mark goes, the list is sent as a whole.
    const fits = stationDraft(s);
    delete fits.texts[0]!.stale;
    expect(stationEditOf(0, s, fits, tour()).edit).toEqual({ op: "station", index: 0, texts: [{ lang: "de", text: "Billing ist das Herz." }, { lang: "en", level: "beginner", text: "Billing makes the bills." }] });
    // Removed and added.
    const changed = stationDraft(s);
    changed.texts.splice(0, 1);
    changed.texts.push({ lang: " fr ", text: "La facturation." });
    expect(stationEditOf(0, s, changed, tour()).edit).toEqual({ op: "station", index: 0, texts: [{ lang: "en", level: "beginner", text: "Billing makes the bills." }, { lang: "fr", text: "La facturation." }] });
    // The draft of a station keeps the marks as the server sent them.
    expect(stationDraft(s).texts[0]).toEqual({ lang: "de", text: "Billing ist das Herz.", stale: true });
    expect(stationDraft(station({ texts: undefined })).texts).toEqual([]);
  });

  it("holds back a translation the server would refuse, with the reason", () => {
    const s = station();
    const empty = stationDraft(s);
    empty.texts[1]!.text = "  ";
    expect(stationEditOf(0, s, empty, tour())).toEqual({ edit: null, problem: "The translation en · Beginner has no text: write one or remove it." });
    const twice = stationDraft(s);
    twice.texts.push({ lang: "DE", text: "Noch einmal." });
    expect(stationEditOf(0, s, twice, tour()).problem).toBe("There is a translation DE already.");
  });

  it("says why a new translation cannot be added", () => {
    const t = tour();
    const existing = station().texts!;
    expect(newTranslationProblem("fr", undefined, existing, t)).toBeNull();
    expect(newTranslationProblem("de", "architect", existing, t)).toBeNull();
    expect(newTranslationProblem("deutsch!", undefined, existing, t)).toBe("“deutsch!” is no language tag: write for example de or en-GB.");
    expect(newTranslationProblem("en", undefined, existing, t)).toMatch(/^en is the language and level of the tour/);
    expect(newTranslationProblem("EN", "developer", existing, t)).toMatch(/is the language and level of the tour/);
    expect(newTranslationProblem("de", "developer", existing, t)).toBe("There is a translation de already.");
    expect(newTranslationProblem("fr", undefined, Array.from({ length: 6 }, (_, i) => ({ lang: `x${i}a` })), t)).toBe("A station has at most 6 translations.");
    withLocale("de", () => expect(newTranslationProblem("de", undefined, existing, t)).toBe("Es gibt schon eine Übersetzung de."));
  });

  it("marks a station with a translation to check in the list", () => {
    expect(editorStations(tour()).at(0)!.notes).toEqual(["shown now", "translation to check"]);
    expect(editorStations(tour({ stations: [station({ texts: [{ lang: "de", text: "x" }] })] })).at(0)!.notes).toEqual(["shown now"]);
  });
});

describe("a tour file changed on disk, and the state while editing", () => {
  it("warns about a changed or removed file of the tour, and only then", () => {
    expect(fileChangedLine(tour({ file: "shop" }))).toBeNull();
    expect(fileChangedLine(tour({ fileChanged: "changed" }))).toBeNull();
    expect(fileChangedLine(tour({ file: "shop", fileChanged: "changed" }))).toBe("shop.tour.json changed on disk since the tour was opened here (for example by git pull). Saving to it would replace that version.");
    expect(fileChangedLine(tour({ file: "shop", fileChanged: "removed" }))).toBe("shop.tour.json was removed on disk since the tour was opened here.");
    withLocale("de", () => expect(fileChangedLine(tour({ file: "shop", fileChanged: "removed" }))).toBe("shop.tour.json wurde auf der Platte gelöscht, seit die Tour hier geöffnet wurde."));
  });

  it("says the tour is paused for the editing, in both languages", () => {
    expect(stateLine(tour({ pausedBy: "edit" }), "Claude")).toBe("Paused while the tour is being edited.");
    withLocale("de", () => expect(stateLine(tour({ pausedBy: "edit" }), null)).toBe("Angehalten, während die Tour bearbeitet wird."));
  });
});
