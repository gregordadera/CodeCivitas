import { describe, expect, it } from "vitest";
import { COMPLEXITY_METRIC_TEXT, COMPLEXITY_METRICS, TIER_WORDS, tierRangeText } from "@codecivitas/core";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  COMPLEXITY_METRIC_TEXT_DE,
  COMPLEXITY_METRIC_TEXT_L,
  TIER_WORDS_DE,
  TIER_WORDS_L,
  tierRange,
  tierWords,
} from "../src/i18n/core/lens-complexity.js";
import {
  complexityCard,
  complexityChipName,
  complexityChips,
  complexityKey,
  complexityLegendLine,
  complexityRows,
  floorComplexityLegend,
  floorComplexityText,
  metricOptions,
  paintComplexity,
} from "../src/app/complexity.js";
import { sampleCity } from "./helpers.js";

describe("lens Complexity in German: the words of core", () => {
  it("has a German word for every tier and metric of core", () => {
    expect(TIER_WORDS_DE.length).toBe(TIER_WORDS.length);
    expect(Object.keys(COMPLEXITY_METRIC_TEXT_DE).sort()).toEqual(Object.keys(COMPLEXITY_METRIC_TEXT).sort());
    for (const k of COMPLEXITY_METRICS) expect(COMPLEXITY_METRIC_TEXT_DE[k].additive, k).toBe(COMPLEXITY_METRIC_TEXT[k].additive);
  });

  it("reads core's English by default and German in German", () => {
    expect(TIER_WORDS_L[3]).toBe("high");
    expect(tierWords()).toEqual(TIER_WORDS);
    expect(COMPLEXITY_METRIC_TEXT_L.lines.name).toBe("lines of code");
    withLocale("de", () => {
      expect(TIER_WORDS_L[3]).toBe("hoch");
      expect(TIER_WORDS_L[4]).toBe("sehr hoch");
      expect(COMPLEXITY_METRIC_TEXT_L.lines.name).toBe("Codezeilen");
    });
  });

  it("says the range of a tier like core, in German words", () => {
    const bounds = [5, 10, 25, 1000];
    for (let t = 0; t <= 4; t++) expect(tierRange(bounds, t)).toBe(tierRangeText(bounds, t));
    withLocale("de", () => {
      expect(tierRange(bounds, 0)).toBe("< 5");
      expect(tierRange(bounds, 1)).toBe("5–9");
      expect(tierRange(bounds, 4)).toBe("1.000 oder mehr");
    });
  });

  it("marks core's words in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(TIER_WORDS_L[0]).toBe("⁅low⁆");
      expect(tierRange([5, 10, 25, 50], 4)).toBe("⁅50 or more⁆");
    } finally {
      setLocale("en");
    }
  });
});

describe("lens Complexity in German: legend, chips, card and list", () => {
  const city = sampleCity("S");

  it("names the lens chip and the metrics", () => {
    expect(complexityChipName("lines")).toBe("Complexity · lines");
    expect(complexityChipName("complexity")).toBe("Complexity · cyclomatic");
    withLocale("de", () => {
      expect(complexityChipName("lines")).toBe("Komplexität · Zeilen");
      expect(complexityChipName("complexity")).toBe("Komplexität · zyklomatisch");
      const lines = metricOptions(city, "lines").find((o) => o.metric === "lines")!;
      expect(lines.label).toBe("Zeilen");
      expect(lines.title).toBe("Codezeilen eines Typs");
    });
  });

  it("writes the legend, chips and list in German", () => {
    withLocale("de", () => {
      const key = complexityKey(city, "lines");
      expect(key.title).toMatch(/^Codezeilen · (feste Skala|relativ zu dieser Solution)$/);
      expect(key.rows[0]!.label).toBe("sehr hoch");
      expect(key.notes.join(" ")).toContain("Innerhalb einer Stufe wird die Farbe mit dem Wert heller.");
      expect(complexityLegendLine(city, "lines")[0]!.text).toBe("Codezeilen:");
      const chips = complexityChips(city, "lines");
      expect(chips[0]!.text).toMatch(/^Zeilen · [\d.]+ hoch oder höher$/);
      const list = complexityRows(city, "lines")!;
      expect(list.title).toMatch(/^[\d.]+ Typen · Codezeilen( · außerhalb der Tests)?$/);
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Zeilen", "Stufe", "Wo"]);
      expect(list.tabs!.map((t) => t.label)).toEqual(["Typen", "Viertel"]);
      expect(list.footer).toMatch(/[\d.]+ bewertet · [\d.]+ hoch oder höher · Zeilen gesamt [\d.]+/);
      const districts = complexityRows(city, "lines", { tab: "districts", hot: false, hideTests: false })!;
      expect(districts.columns.map((c) => c.label)).toEqual(["Viertel", "Hoch+", "Anteil", "Gesamt", "Spitze", "Wo"]);
    });
    // The list is kept per language: English again after German.
    expect(complexityRows(city, "lines")!.columns[0]!.label).toBe("Name");
  });

  it("says a metric the model lacks in German", () => {
    withLocale("de", () => {
      const line = complexityLegendLine(city, "cognitive");
      expect(line[0]!.text).toMatch(/^kognitive Komplexität ist in diesem Modell nicht bekannt: /);
      expect(complexityKey(city, "cognitive").notes[0]).toMatch(/Die Stadt bleibt im Tageslicht; wähle eine andere Kennzahl\.$/);
    });
  });

  it("writes the card of a district in German", () => {
    const district = [...city.kind.keys()].find((i) => city.kind[i] === 2 && (complexityCard(city, i, "lines")?.length ?? 0) > 1)!;
    withLocale("de", () => {
      const card = complexityCard(city, district, "lines")!;
      expect(card[0]).toMatch(/^[\d.]+ von [\d.]+ Typen hoch oder höher · Zeilen gesamt [\d.]+$/);
      expect(card[1]).toMatch(/^Am höchsten: .+ \([\d.]+, .+\)$/);
    });
  });

  it("names the floors in German, one and many", () => {
    expect(floorComplexityText(9)).toBe("complexity 9 (moderate)");
    withLocale("de", () => {
      expect(floorComplexityText(9)).toBe("Komplexität 9 (mäßig)");
      expect(floorComplexityText(undefined)).toBe("Komplexität nicht bekannt");
      const legend = floorComplexityLegend(true, true).map((i) => i.text);
      expect(legend[0]).toBe("Etage: sehr hoch 51 oder mehr");
      expect(legend.slice(-2)).toEqual(["Komplexität nicht bekannt", "keine Codepfade (Feld, Ereignis)"]);
    });
  });

  it("paints the labels again after a change of language", () => {
    const en = paintComplexity(city, "lines");
    const de = withLocale("de", () => paintComplexity(city, "lines"));
    expect(de).not.toBe(en);
  });
});
