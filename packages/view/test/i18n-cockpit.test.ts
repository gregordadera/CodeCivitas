import { describe, expect, it } from "vitest";
import type { Bookmark } from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  areas,
  describeView,
  DRAWN_LENSES,
  lensCatalog,
  lensInfo,
  lensWord,
  selectionWords,
} from "../src/ui/cockpit.js";
import { describeBookmark, suggestBookmarkName } from "../src/ui/bookmarks.js";

const mark = (name: string, extra: Partial<Bookmark> = {}): Bookmark => ({ name, select: [], lens: "overview", focus: null, frame: [], savedAt: "2026-11-25T10:00:00.000Z", ...extra });
const view = (select: string[], lens: "overview" | "relations" | "hotspots" = "overview", map = false) => ({ select, lens, focus: null, map });
const label = (id: string) => ({ a: "Invoice", b: "Order" })[id] ?? null;

describe("the cockpit in German", () => {
  it("names the areas of the rail, with the name of the agent as it is", () => {
    withLocale("de", () => {
      expect(areas(null, { upkeep: true }).map((a) => a.name)).toEqual(["Linsen", "Orte", "Struktur", "Liste", "Touren", "Pflege", "Agent", "Einstellungen"]);
      expect(areas("Codex").find((a) => a.id === "agent")!.title).toBe("Codex: Fragen, Markierungen und Vorschläge des Agenten");
      expect(areas(null).find((a) => a.id === "lenses")!.title).toBe("Linsen: Was will ich wissen?");
    });
  });

  it("names the lenses and asks their questions as the concept does", () => {
    withLocale("de", () => {
      const named = Object.fromEntries(lensCatalog().flatMap((g) => g.lenses).map((l) => [l.lens, [l.name, l.question]]));
      expect(named).toMatchObject({
        overview: ["Überblick", "Woraus besteht das System?"],
        relations: ["Beziehungen", "Wer benutzt das? Was benutzt es?"],
        complexity: ["Komplexität", "Wo ist es kompliziert?"],
        layers: ["Schichten", "Wie ist das System gegliedert?"],
        unused: ["Ungenutzt", "Was wird nicht mehr benutzt?"],
        changes: ["Änderungen", "Was hat sich geändert?"],
        impact: ["Auswirkung", "Was ist betroffen, wenn ich das ändere?"],
        architecture: ["Architektur", "Wo verletzt der Code die Regeln?"],
        path: ["Pfad", "Wie kommt man von A nach B?"],
        hotspots: ["Brennpunkte", "Wo ist es kompliziert und wird oft geändert?"],
      });
      expect(lensCatalog().map((g) => g.title)).toEqual(["Verstehen", "Bewerten", "Ändern"]);
      expect(lensInfo("hotspots").chip).toBe("Komplex und oft geändert?");
      // The chip beside a long name stays short in German too.
      for (const l of lensCatalog(DRAWN_LENSES).flatMap((g) => g.lenses)) expect((l.chip ?? l.question).length, l.lens).toBeLessThanOrEqual(42);
    });
  });

  it("switches back to English with the language", () => {
    withLocale("de", () => expect(lensInfo("relations").name).toBe("Beziehungen"));
    expect(lensInfo("relations").name).toBe("Relations");
    expect(lensCatalog()[0]!.title).toBe("Understand");
  });

  it("names a view and a bookmark in a few German words", () => {
    withLocale("de", () => {
      expect(describeView(view([]), label)).toBe("ganze Solution");
      expect(describeView(view(["a"], "relations"), label)).toBe("Invoice · Beziehungen");
      expect(describeView(view(["a", "b"], "overview", true), label)).toBe("2 ausgewählt · Karte");
      expect(describeBookmark(mark("x", { select: ["a"], frame: ["a"], lens: "hotspots" }), label)).toBe("Invoice · Brennpunkte");
      expect(describeBookmark(mark("x", { select: ["a", "b", "c"], frame: ["a", "b", "c"] }), label)).toBe("3 ausgewählt");
      expect(describeBookmark(mark("x"), label)).toBe("ganze Solution");
      expect(selectionWords(1_200)).toBe("1.200 ausgewählt");
      expect(lensWord("path")).toBe("Pfad");
      expect(suggestBookmarkName("  ", [])).toBe("Lesezeichen");
    });
    // English keeps the id of the lens, as before.
    expect(lensWord("relations")).toBe("relations");
    expect(suggestBookmarkName("", [])).toBe("Bookmark");
  });

  it("marks every text in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(lensInfo("overview").name).toBe("⁅Overview⁆");
      expect(describeView(view([]), label)).toBe("⁅whole solution⁆");
    } finally {
      setLocale("en");
    }
  });

  it("has the same placeholders in both languages", () => {
    for (const area of ["cockpit", "bookmarks"]) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de), `${area}.${key}`).toEqual(placeholders(entry.en));
    }
  });
});
