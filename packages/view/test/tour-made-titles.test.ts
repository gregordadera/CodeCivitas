// The titles CodeCivitas makes itself are in the language read: the tour "Where to repair
// first?", the station title "Overview of …" and the list of saved tours. Words of a person or an agent stay as they are.
import { afterEach, describe, expect, it } from "vitest";
import {
  repairTour,
  stationTitleIn,
  tourTitleIn,
  type TourFileInfo,
  type TourInfo,
  type TourStationInfo,
} from "@codecivitas/core";
import { setLocale } from "../src/i18n/i18n.js";
import { editorStations, stationDraft, stationEditOf } from "../src/ui/tour-edit-text.js";
import { tourFileRows } from "../src/ui/tour-text.js";

afterEach(() => setLocale("en"));

const overview: TourStationInfo = { title: "Overview of Shop", titles: [{ lang: "de", title: "Überblick über Shop" }], text: "Vier Projekte.", symbols: [], seconds: 4 };
const named: TourStationInfo = { title: "Billing", text: "Das Herz.", symbols: [], seconds: 4 };

describe("titles CodeCivitas makes", () => {
  it("the tour where to repair first has German titles, the methods keep their names", () => {
    const tour = repairTour({
      candidates: [{ member: "m:B.Run()", type: "t:B", name: "B.Run", rank: 1, complexity: 30, testState: "none" }],
      listed: 1,
      coverage: { state: "none" },
      history: { known: false },
    })!;
    expect(tourTitleIn(tour, "de-AT")).toBe("Wo zuerst sanieren?");
    expect(tourTitleIn(tour, "en")).toBe("Where to repair first?");
    expect(tour.stations.map((s) => stationTitleIn(s, tour.lang, "de"))).toEqual(["Wo zuerst sanieren?", "1. B.Run", "Wie weiter"]);
    expect(tour.stations.map((s) => stationTitleIn(s, tour.lang))).toEqual(["Where to repair first?", "1. B.Run", "What next"]);
  });

  it("the overview station follows the language its text is read in, also in a German tour", () => {
    // A German tour of the agent, read in its own language.
    expect(stationTitleIn(overview, "de")).toBe("Überblick über Shop");
    expect(stationTitleIn(overview, "de", "de")).toBe("Überblick über Shop");
    // An English one read in English, and in a German translation without a title of its own.
    expect(stationTitleIn(overview, "en")).toBe("Overview of Shop");
    expect(stationTitleIn(overview, "en", "de")).toBe("Überblick über Shop");
    // A translated title of the station wins over the words of CodeCivitas.
    expect(stationTitleIn({ ...overview, texts: [{ lang: "de", text: "x", title: "Der Laden" }] }, "en", "de")).toBe("Der Laden");
    expect(stationTitleIn(named, "de")).toBe("Billing");
  });

  it("the editor shows the overview title of a German tour in German and sends no edit for it", () => {
    const stations = [overview, named];
    expect(editorStations({ stations, index: 0, lang: "de" }).map((s) => s.label)).toEqual(["1. Überblick über Shop", "2. Billing"]);
    const tour = { lang: "de", level: "developer" } as Pick<TourInfo, "lang" | "level">;
    expect(stationDraft(overview, "de").title).toBe("Überblick über Shop");
    expect(stationEditOf(0, overview, stationDraft(overview, "de"), tour)).toEqual({ edit: null });
    expect(stationEditOf(0, overview, { ...stationDraft(overview, "de"), title: "Start" }, tour).edit).toMatchObject({ title: "Start" });
  });

  it("the list of saved tours takes the title of the window's language where the file has one", () => {
    const file: TourFileInfo = { name: "repair", title: "Where to repair first?", titles: [{ lang: "de", title: "Wo zuerst sanieren?" }], stations: 3, outdated: 0, level: "developer", lang: "en", origin: "generated", problems: 0 };
    const own: TourFileInfo = { name: "intro", title: "Our shop", stations: 2, outdated: 0, level: "developer", lang: "en", origin: "agent", problems: 0 };
    setLocale("de");
    expect(tourFileRows([file, own]).map((r) => r.title)).toEqual(["Wo zuerst sanieren?", "Our shop"]);
    setLocale("en");
    expect(tourFileRows([file, own]).map((r) => r.title)).toEqual(["Where to repair first?", "Our shop"]);
  });
});
