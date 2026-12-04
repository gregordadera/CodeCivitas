import { describe, expect, it } from "vitest";
import {
  ABROAD_STATE_TEXT,
  ABROAD_TEXT,
  AGAINST_FLOW_TEXT,
  cityCrossings,
  Crossing,
  CROSSING_TEXT,
  CrossingFlag,
  gateReason,
  LANDSCAPE_TEXT,
  NO_BRIDGE_TEXT,
  UNRESOLVED_REASON_TEXT,
  type CityAbroad,
  type CityPackage,
} from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import "../src/app/unused.js";
import "../src/i18n/core/unused.js";
import {
  ABROAD_STATE_TEXT_DE,
  ABROAD_TEXT_DE,
  ABROAD_TEXT_L,
  gateReasonL,
  UNRESOLVED_REASON_TEXT_DE,
} from "../src/i18n/core/abroad.js";
import {
  againstFlowText,
  CROSSING_TEXT_DE,
  CROSSING_TEXT_L,
  LANDSCAPE_TEXT_DE,
  LANDSCAPE_TEXT_L,
  noBridgeText,
} from "../src/i18n/core/landscape.js";
import { approximateText, landKey, landLegend } from "../src/ui/land-key.js";
import { abroadSourceNote, landCard, landHover } from "../src/ui/land-text.js";
import { sampleCity } from "./helpers.js";

const S = sampleCity("S");
const A = S.abroad as CityAbroad;
const withAbroad = (change: (a: CityAbroad) => void): CityPackage => {
  const abroad = structuredClone(A);
  change(abroad);
  return { ...S, abroad };
};
const sortedKeys = (o: object) => Object.keys(o).sort();

describe("landscape and abroad in German: the words of core", () => {
  it("has German words for every kind of landscape, crossing and thing abroad of core, with the same fields", () => {
    expect(sortedKeys(LANDSCAPE_TEXT_DE)).toEqual(sortedKeys(LANDSCAPE_TEXT));
    expect(sortedKeys(CROSSING_TEXT_DE)).toEqual(sortedKeys(CROSSING_TEXT));
    expect(sortedKeys(ABROAD_TEXT_DE)).toEqual(sortedKeys(ABROAD_TEXT));
    for (const k of Object.keys(ABROAD_TEXT) as (keyof typeof ABROAD_TEXT)[]) expect(sortedKeys(ABROAD_TEXT_DE[k]), k).toEqual(sortedKeys(ABROAD_TEXT[k]));
    expect(sortedKeys(ABROAD_STATE_TEXT_DE)).toEqual(sortedKeys(ABROAD_STATE_TEXT));
    expect(sortedKeys(UNRESOLVED_REASON_TEXT_DE)).toEqual(sortedKeys(UNRESOLVED_REASON_TEXT));
  });

  it("keeps the form of a legend, so the key can split it", () => {
    for (const k of Object.keys(LANDSCAPE_TEXT_DE)) expect(LANDSCAPE_TEXT_DE[Number(k) as keyof typeof LANDSCAPE_TEXT_DE].legend).toMatch(/^[^:]+: /);
    for (const k of Object.keys(CROSSING_TEXT_DE)) expect(CROSSING_TEXT_DE[Number(k) as keyof typeof CROSSING_TEXT_DE].legend).toMatch(/^[^:]+: /);
    expect(againstFlowText()).toBe(AGAINST_FLOW_TEXT);
    expect(noBridgeText()).toBe(NO_BRIDGE_TEXT);
    withLocale("de", () => {
      expect(againstFlowText().split(":")[0]).toBe("gegen den Strom");
      expect(noBridgeText()).toBe("keine Brücke: die beiden Ordner hängen nicht voneinander ab");
      expect(CROSSING_TEXT_L[Crossing.Ferry].word).toBe("Fähre");
      expect(ABROAD_TEXT_L.gate.word).toBe("Grenzübergang");
    });
    expect(LANDSCAPE_TEXT_L).toEqual(LANDSCAPE_TEXT);
  });

  it("says the reason of a closed crossing like core, in German words", () => {
    for (const g of [{}, { reason: "fileMissing" }, { reason: "notFound", message: "MSB4019 not found" }, { reason: "weird" }]) expect(gateReasonL(g)).toBe(gateReason(g));
    withLocale("de", () => {
      expect(gateReasonL({})).toBe("");
      expect(gateReasonL({ reason: "fileMissing" })).toBe("Datei fehlt");
      expect(gateReasonL({ reason: "loadFailed", message: "MSB4019" })).toBe("Laden fehlgeschlagen: MSB4019");
      expect(gateReasonL({ reason: "weird" })).toBe("weird");
    });
  });

  it("marks core's words in pseudo, and says nothing for no reason", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(ABROAD_TEXT_L.harbour.word).toBe("⁅harbour⁆");
      expect(againstFlowText()).toBe(`⁅${AGAINST_FLOW_TEXT}⁆`);
      expect(gateReasonL({})).toBe("");
    } finally {
      setLocale("en");
    }
  });
});

describe("tables of the lens Unused and of the land", () => {
  it("say the same placeholders in both languages", () => {
    const areas = ["lens.unused", "lens.unused.verdict", "core.usage", "core.unused", "land.key", "land.text"];
    for (const area of areas) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de), `${area}.${key}`).toEqual(placeholders(entry.en));
    }
  });
});

describe("key, legend and cards of landscape and abroad in German", () => {
  it("writes the key and the legend line in German", () => {
    withLocale("de", () => {
      const sections = landKey(S);
      expect(sections.map((s) => s.title)).toEqual(["Landschaft", "Straßen und Brücken", "Ausland"]);
      const words = sections.flatMap((s) => s.entries.map((e) => e.word));
      expect(words).toContain("Wald");
      expect(words).toContain("Brücke");
      expect(words).toContain("Hafen an der Küste");
      const legend = landLegend(S).map((i) => i.text);
      expect(legend).toContain("Wald: getrennte Projekte");
      expect(legend).toContain("Hafen: Pakete");
      const rule = withAbroad((a) => (a.origin = "rule"));
      expect(landLegend(rule).map((i) => i.text)).toContain("Ausland: ungefähr");
      expect(landKey(rule).flatMap((s) => s.entries.map((e) => e.word))).toContain("ungefähr");
      expect(approximateText()).toBe("ungefähr: aus den Projektdateien gelesen, nicht von einem Build ausgewertet");
    });
  });

  it("writes the card of a package, one user and many", () => {
    withLocale("de", () => {
      const one = withAbroad((a) => (a.packages[0]!.users = a.packages[0]!.users.slice(0, 1)));
      const card = landCard(one, { kind: "package", index: 0 })!;
      expect(card.lines[0]).toMatch(/^benutzt von 1 Projekt: /);
      expect(card.kind).toMatch(/^Paket · (Lagerhaus|Containerstapel)$/);
      const crowded = withAbroad((a) => (a.packages[0]!.users = Array.from({ length: 9 }, () => a.packages[0]!.users[0]!)));
      expect(landCard(crowded, { kind: "package", index: 0 })!.lines[0]).toMatch(/^benutzt von 9 Projekten: .* und 3 weitere$/);
      const rule = withAbroad((a) => {
        a.origin = "rule";
        a.by = "projectFiles";
      });
      expect(abroadSourceNote(rule)).toBe("aus den Projektdateien gelesen: ungefähr");
    });
  });

  it("writes the cards of border crossings, roads, a country and the harbour", () => {
    withLocale("de", () => {
      const closed = A.gates.findIndex((g) => g.closed && g.kind === "project");
      const card = landCard(S, { kind: "gate", index: closed })!;
      expect(card.kind).toBe("geschlossener Grenzübergang");
      expect(card.lines[0]).toContain("seine Datei: fehlt");
      expect(card.warning).toMatch(/^geschlossen/);
      const loose = A.gates.findIndex((q) => q.kind === "unresolved");
      expect(landCard(S, { kind: "gate", index: loose })!.lines[0]).toMatch(/, der sich nicht auflösen lässt$/);
      const shut = A.roads.findIndex((q) => A.gates[q.gate]!.closed);
      const road = landCard(S, { kind: "borderRoad", index: shut })!;
      expect(road.kind).toBe("Straße zur Grenze");
      expect(road.lines[0]).toMatch(/ verweist auf /);
      expect(road.warning).toMatch(/^der Grenzübergang ist geschlossen/);
      const country = landCard(S, { kind: "country", index: 0 })!;
      expect(country.kind).toBe("Nachbarland");
      expect(country.lines[0]).toMatch(/^ein Ordner außerhalb der Solution, im (Norden|Westen): /);
      const harbour = landCard(S, { kind: "harbour" })!;
      expect(harbour.title).toBe("Hafen");
      expect(harbour.lines[0]).toMatch(/^\d+ Pakete, die die Solution benutzt \(.*(Lagerhäuser|Lagerhaus|Containerstapel)/);
      expect(landHover(S, { kind: "harbour" })).toMatch(/^Hafen · \d+ Pakete/);
    });
  });

  it("writes the card of a crossing, with its warning first in the sign", () => {
    const crossings = cityCrossings(S);
    const against = crossings.findIndex((c) => c.flags & CrossingFlag.Against && c.kind === Crossing.Bridge);
    withLocale("de", () => {
      const card = landCard(S, { kind: "crossing", index: against })!;
      expect(card.kind).toBe("Brücke");
      expect(card.lines[0]).toMatch(/ hängt von .+ ab: \d+ Stellen? im Code$/);
      expect(landHover(S, { kind: "crossing", index: against })).toBe(`${card.title} · Brücke, gegen den Strom`);
      const foot = crossings.findIndex((q) => q.kind === Crossing.Footbridge);
      expect(landCard(S, { kind: "crossing", index: foot })!.lines[0]).toMatch(/^Hintertür.*InternalsVisibleTo/);
      const cyc = { ...S, crossings: Uint32Array.from(S.crossings!) };
      cyc.crossings[against * 10 + 1] = CrossingFlag.Against | CrossingFlag.Cycle;
      expect(landCard(cyc, { kind: "crossing", index: against })!.warning).toBe("in einem Zyklus: die beiden Projekte hängen voneinander ab");
    });
  });
});
