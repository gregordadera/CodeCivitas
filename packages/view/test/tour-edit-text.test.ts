/** The decisions and words of the tour editor in the panel Tours, without DOM. */
import { afterEach, describe, expect, it } from "vitest";
import type { TourFileInfo, TourInfo, TourStationInfo } from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  brokenLine,
  canAddStation,
  editorStations,
  fileCheckLines,
  fileNameState,
  notSavedLine,
  reviewedByDefault,
  savedLine,
  suggestedFileName,
} from "../src/ui/tour-edit-text.js";

const station = (over: Partial<TourStationInfo> = {}): TourStationInfo => ({ title: "InvoiceService", text: "Here invoices are issued.", symbols: [], seconds: 6, ...over });
const tour = (over: Partial<TourInfo> = {}): TourInfo => ({ id: 1, title: "A first look", lang: "en", level: "developer", origin: "agent", stations: [station(), station({ title: "Billing", branch: true }), station({ title: "Old", missing: ["X"] })], total: 3, index: 1, state: "paused", ...over });
const file = (name: string): Pick<TourFileInfo, "name"> => ({ name });

afterEach(() => setLocale("en"));

describe("the tour editor", () => {
  it("lists the stations with what may be done to each", () => {
    const rows = editorStations(tour());
    expect(rows.map((r) => r.label)).toEqual(["1. InvoiceService", "2. Billing", "3. Old"]);
    expect(rows.map((r) => [r.canUp, r.canDown, r.canDelete])).toEqual([[false, true, true], [true, true, true], [true, false, true]]);
    expect(rows[1]).toMatchObject({ current: true, notes: ["shown now", "detour of the agent, not saved"] });
    expect(rows[2]!.notes).toEqual(["outdated"]);
    // A walk taken over by an older version kept its numbers in the titles; a renamed first station never doubles one.
    expect(editorStations(tour({ stations: [station({ title: "Start" }), station({ title: "2. SessionCalculator" })] })).map((r) => r.label)).toEqual(["1. Start", "2. SessionCalculator"]);
    // The last station cannot be deleted.
    expect(editorStations(tour({ stations: [station()], index: 0 }))[0]).toMatchObject({ canUp: false, canDown: false, canDelete: false });
    expect(canAddStation(tour())).toBe(true);
    expect(canAddStation(tour({ stations: Array.from({ length: 30 }, () => station()) }))).toBe(false);
  });

  it("suggests a free file name from the title and tells a taken one", () => {
    expect(suggestedFileName("Onboarding: Billing", [])).toBe("onboarding-billing");
    expect(suggestedFileName("Onboarding", [file("onboarding"), file("Onboarding-2")])).toBe("onboarding-3");
    expect(suggestedFileName("!!!", [])).toBe("");
    expect(fileNameState("Shop Tour", [file("shop-tour")])).toEqual({ name: "shop-tour", taken: true });
    // The tour's own file is no other tour's.
    expect(fileNameState("Shop Tour", [file("shop-tour")], "shop-tour")).toEqual({ name: "shop-tour", taken: false });
    expect(fileNameState("  ", [])).toEqual({ name: "", taken: false });
  });

  it("starts the review box ticked only for a reviewed tour, and says what was saved", () => {
    expect(reviewedByDefault({ origin: "reviewed" })).toBe(true);
    expect(reviewedByDefault({ origin: "agent" })).toBe(false);
    expect(savedLine("shop", "reviewed")).toBe("Saved as shop, reviewed by a person.");
    expect(savedLine("shop", "agent")).toBe("Saved as shop.");
    expect(notSavedLine("Codex")).toBe("Not saved. Edit and save it here, or ask Codex to save it.");
    expect(notSavedLine(null)).toMatch(/your agent/);
  });

  it("shows the check of a saved tour as the command prints it", () => {
    expect(fileCheckLines({ missing: ["t:Shop.Core|Shop.Billing.Gone", "A", "B", "C"], notes: ["Station 1: scene: 1 unknown field left out."] })).toEqual([
      "Gone from the model: Shop.Billing.Gone, A, B and 1 more",
      "Station 1: scene: 1 unknown field left out.",
    ]);
    expect(fileCheckLines({})).toEqual([]);
    expect(brokenLine({ name: "half", problem: "Not valid JSON." })).toBe("half: cannot play. Not valid JSON.");
  });

  it("has every word in German too, with the same placeholders", () => {
    const table = allMessages().get("tour.editor")!;
    for (const [key, entry] of Object.entries(table)) {
      const en = typeof entry.en === "string" ? entry.en : Object.values(entry.en).join(" ");
      const de = typeof entry.de === "string" ? entry.de : Object.values(entry.de).join(" ");
      expect(de, key).not.toBe("");
      expect(placeholders(de).sort(), key).toEqual(placeholders(en).sort());
    }
    withLocale("de", () => expect(savedLine("shop", "reviewed")).toBe("Gespeichert als shop, von einem Menschen geprüft."));
  });
});
