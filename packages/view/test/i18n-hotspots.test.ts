import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  CHURN_UNKNOWN,
  CHURN_WORDS,
  ChurnBit,
  churnCountsText,
  churnRangeText,
  churnState as coreChurnState,
  churnStateText,
  churnThinText,
  churnWindowText,
  gitRefusalText,
  hotspotRangeText,
  hotspotScaleText,
  rateHotspots,
  type CityChurn,
  type CityPackage,
  type ChurnInfo,
  type Model,
} from "@codecivitas/core";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  CHURN_WORDS_DE,
  CHURN_WORDS_L,
  churnCounts,
  churnDay,
  churnLegendL,
  churnRange,
  churnState,
  churnThin,
  churnWindow,
  churnWindowIn,
  gitRefusal,
  hotspotLegendL,
  hotspotRange,
  hotspotScale,
} from "../src/i18n/core/hotspots.js";
import {
  churnBitWords,
  historySentence,
  hotspotMatrix,
  hotspotsCard,
  hotspotsChipName,
  hotspotsChips,
  hotspotsKey,
  hotspotsLegendLine,
  hotspotsRows,
  NO_HISTORY,
  type HotspotHistory,
} from "../src/app/hotspots.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";

const shop: CityPackage = buildCity(JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model).city;
const nodeOf = (id: string) => {
  for (let i = 0; i < shop.nodeCount; i++) if (shop.strings[shop.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};

function info(over: Partial<ChurnInfo> = {}): ChurnInfo {
  return {
    ...coreChurnState(shop, "none").info,
    state: "ready",
    head: "a1b2c3d",
    headAt: "2026-11-27T10:00:00.000Z",
    from: "2025-11-27T10:00:00.000Z",
    oldest: "2025-11-28T10:00:00.000Z",
    commits: 140,
    counted: 120,
    sweeping: 2,
    sweepFrom: 20,
    moves: 1,
    authors: 5,
    ...over,
  };
}

function history(over: Partial<ChurnInfo> = {}): HotspotHistory {
  const n = shop.nodeCount;
  const churn: CityChurn = { info: info(over), changes: new Uint16Array(n), authors: new Uint8Array(n), lastDay: new Uint16Array(n), bits: new Uint8Array(n) };
  for (const [id, v] of Object.entries({ [SERVICE]: 30, [CONTROLLER]: 10, [RATES]: 9, [INVOICE]: 40, [LINE]: null } as Record<string, number | null>)) {
    const i = nodeOf(id);
    churn.changes![i] = v === null ? CHURN_UNKNOWN : v;
    churn.authors![i] = v ? 3 : 0;
    churn.lastDay![i] = v ? 20_418 : 0;
  }
  churn.bits![nodeOf(SERVICE)] = ChurnBit.Shared;
  churn.bits![nodeOf(LINE)] = ChurnBit.NotCommitted;
  return { info: churn.info, churn, carried: false, updating: false };
}

describe("Hotspots in German: the words of core", () => {
  it("has a German word for every change tier of core", () => {
    expect(CHURN_WORDS_DE.length).toBe(CHURN_WORDS.length);
    expect(CHURN_WORDS_L[0]).toBe("rarely");
    expect(withLocale("de", () => CHURN_WORDS_L[4])).toBe("sehr oft");
  });

  it("reads exactly core's English by default", () => {
    const i = info();
    const r = rateHotspots(shop, history().churn!, "complexity");
    for (let t = 0; t < 5; t++) {
      expect(churnRange(t)).toBe(churnRangeText(t));
      expect(hotspotRange(r, t)).toBe(hotspotRangeText(r, t));
    }
    expect(churnWindow(i)).toBe(churnWindowText(i));
    expect(churnWindowIn(i)).toBe(churnWindowText(i));
    expect(churnCounts(i)).toBe(churnCountsText(i));
    expect(churnThin(info({ counted: 3 }))).toBe(churnThinText(info({ counted: 3 })));
    expect(hotspotScale(r)).toBe(hotspotScaleText(r));
    expect(gitRefusal({ kind: "network", setting: "remote.origin.url" })).toBe(gitRefusalText({ kind: "network", setting: "remote.origin.url" }));
    for (const reason of ["off", "no-solution", "no-git", "no-repository", "no-commit", "failed"] as const) {
      const none = coreChurnState(shop, "none", reason).info;
      expect(churnState(none)).toBe(churnStateText(none));
    }
    expect(churnDay(20_418)).toBe("2025-11-26");
  });

  it("says the history in German", () => {
    withLocale("de", () => {
      expect(churnRange(0)).toBe("0–1");
      expect(churnRange(4)).toBe("25 oder mehr");
      expect(churnDay(20_418)).toBe("26.11.2025");
      expect(churnDay(0)).toBe("");
      expect(churnWindow(info({ oldest: "2025-11-27T10:00:00.000Z" }))).toBe("die 12 Monate vor dem letzten Commit (a1b2c3d, 27.11.2026)");
      expect(churnWindowIn(info({ oldest: "2025-11-27T10:00:00.000Z" }))).toBe("den 12 Monaten vor dem letzten Commit (a1b2c3d, 27.11.2026)");
      expect(churnWindowIn(info({ oldest: "2026-11-18T10:00:00.000Z", shallow: true }))).toBe(
        "den 9 Tagen Verlauf vor dem letzten Commit (a1b2c3d, 27.11.2026) – das Repository ist ein flacher Klon, der Verlauf endet früh",
      );
      expect(churnWindow(info({ oldest: "2026-11-26T10:00:00.000Z" }))).toBe("der 1 Tag Verlauf vor dem letzten Commit (a1b2c3d, 27.11.2026)");
      expect(churnCounts(info())).toBe(
        "120 Commits gezählt; 2 Massen-Commits nicht gezählt (der erste Commit oder 20 oder mehr Quelldateien auf einmal: ein Import, ein Formatierungslauf, ein umbenannter Namespace); 1 Commit, der nur Dateien verschob, verfolgt, nicht gezählt",
      );
      expect(churnCounts(info({ counted: 1, sweeping: 0, moves: 3, limited: "commits", maxCommits: 10_000 }))).toBe(
        "1 Commit gezählt; 3 Commits, die nur Dateien verschoben, verfolgt, nicht gezählt; nur die neuesten 10.000 Commits gelesen",
      );
      expect(churnThin(info({ counted: 0 }))).toMatch(/^Kein Commit im Zeitraum zählt/);
      expect(churnThin(info({ counted: 1 }))).toBe("Wenig Verlauf: 1 gezählter Commit; die Stufen der Änderungen sagen noch wenig.");
      expect(churnThin(info({ counted: 3 }))).toBe("Wenig Verlauf: 3 gezählte Commits; die Stufen der Änderungen sagen noch wenig.");
      expect(churnThin(info())).toBeNull();
      expect(churnState(coreChurnState(shop, "none", "no-git").info)).toBe("Kein Verlauf: Git wurde nicht gefunden (nicht installiert oder nicht im PATH); die Linse braucht die Commits der Dateien.");
      expect(churnState(coreChurnState(shop, "pending").info)).toBe("Der Verlauf der Quellen wird aus Git gelesen; die Änderungen folgen gleich.");
      expect(churnState(coreChurnState(shop, "none", "refused", { kind: "program", setting: "filter.x.clean" }).info)).toMatch(/^Kein Verlauf: Git wird hier nicht benutzt: .*\(filter\.x\.clean\).*neu\.$/);
      expect(gitRefusal({ kind: "unreadable", setting: "include.path" })).toBe(
        "Git wird hier nicht benutzt: Die eigene Konfiguration des Repositorys lässt sich nicht prüfen (include.path: unlesbar, zu groß oder nicht so, wie Git sie schreibt)",
      );
      const r = rateHotspots(shop, history().churn!, "complexity");
      expect(hotspotRange(r, 0)).toMatch(/^Komplexität < [\d.]+ oder weniger als 2 Änderungen$/);
      expect(hotspotRange(r, 3)).toMatch(/^Komplexität [\d.]+\+ und 10\+ Änderungen$/);
      expect(hotspotScale(r)).toMatch(/^die niedrigere aus der Stufe für Komplexität \(.+\) und der Stufe für Änderungen \(2\/5\/10\/25 Änderungen\)$/);
      expect(hotspotLegendL(r)[3]!.label).toBe("hoch");
      expect(hotspotLegendL(r).find((x) => x.kind === "unknownHistory")!.label).toBe("Verlauf nicht bekannt");
      expect(churnLegendL(r.changes)[0]!.label).toBe("selten");
    });
  });

  it("marks core's sentences in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(churnState(coreChurnState(shop, "none", "no-git").info)).toMatch(/^⁅No history: .*⁆$/);
      expect(CHURN_WORDS_L[1]).toBe("⁅now and then⁆");
    } finally {
      setLocale("en");
    }
  });
});

describe("Hotspots in German: the lens", () => {
  it("names the chip, the history and the bits in German", () => {
    withLocale("de", () => {
      expect(hotspotsChipName("lines")).toBe("Brennpunkte · Zeilen");
      expect(hotspotsChipName("complexity")).toBe("Brennpunkte · zyklomatisch");
      expect(historySentence(NO_HISTORY)).toMatch(/^Noch kein Verlauf: /);
      expect(hotspotsChips(shop, NO_HISTORY, "complexity")[0]!.text).toBe("noch kein Verlauf");
      expect(churnBitWords(ChurnBit.Shared | ChurnBit.NotCommitted).map((w) => w.word)).toEqual(["geschätzt", "nicht committet"]);
    });
    expect(hotspotsChipName("complexity")).toBe("Hotspots · cyclomatic");
  });

  it("writes card, legend, chips and list in German", () => {
    const h = history();
    withLocale("de", () => {
      const card = hotspotsCard(shop, h, nodeOf(SERVICE), "complexity")!;
      expect(card[0]).toMatch(/^(Brennpunkt|Fast ein Brennpunkt|Kein Brennpunkt)[,:] .+ × 30 Änderungen \(sehr oft\)$/);
      expect(card[1]).toBe("30 Änderungen von 3 Autoren (nur gezählt) · zuletzt 26.11.2025");
      expect(card[2]).toBe("geschätzt");
      expect(card[3]).toBe("In den 12 Monaten vor dem letzten Commit (a1b2c3d, 27.11.2026).");
      const line = hotspotsCard(shop, h, nodeOf(LINE), "complexity")!;
      expect(line.slice(0, 2)).toEqual(["Verlauf nicht bekannt: Eine Datei dieses Typs ist nicht im letzten Commit (neu oder außerhalb des Repositorys).", "Nicht bekannt heißt nicht „nie geändert“."]);
      const key = hotspotsKey(shop, h, "complexity");
      expect(key.title).toBe("Brennpunkte · Komplexität × Änderungen");
      expect(key.notes[0]).toMatch(/^Ein Brennpunkt ist kompliziert und wird oft geändert: Seine Stufe ist die niedrigere/);
      expect(key.notes.some((n) => n.startsWith("Änderungen in den 12 Monaten vor dem letzten Commit") && n.endsWith("5 Autoren, nur gezählt: Namen werden nie ausgelesen."))).toBe(true);
      expect(key.sections![0]!.title).toBe("Nur Änderungen (jede Komplexität)");
      expect(key.matrix!.colAxis).toBe("Änderungen");
      expect(key.matrix!.colWords).toEqual([...CHURN_WORDS_DE]);
      expect(hotspotMatrix(rateHotspots(shop, h.churn!, "complexity")).cells[0]![0]!.title).toMatch(/^Komplexität sehr hoch \(.+\) und selten geändert \(0–1\): \d+ Typen?, Stufe niedrig$/);
      expect(hotspotsLegendLine(shop, h, "complexity")[0]!.text).toBe("Brennpunkte (Komplexität × Änderungen):");
      expect(hotspotsChips(shop, h, "complexity")[0]!.text).toMatch(/^\d+ Brennpunkte? · hoch oder höher$/);
      const list = hotspotsRows(shop, h, "complexity")!;
      expect(list.tabs!.map((t) => t.label)).toEqual(["Brennpunkte", "Oft geändert", "Viertel"]);
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Stufe", "Wertung", "Zuletzt", "Wo", "Zyklomatisch", "Änderungen"]);
      expect(list.footer).toMatch(/bewertet · \d+ Brennpunkte? · 120 Commits gezählt/);
      const changed = hotspotsRows(shop, h, "complexity", { tab: "changed", hot: false, byCity: false, hideTests: true })!;
      expect(changed.title).toMatch(/^\d+ Typen? im Zeitraum geändert, häufigste zuerst · außerhalb der Tests$/);
      expect(changed.rows.some((r) => r.shown?.last === "26.11.2025")).toBe(true);
      const cities = hotspotsRows(shop, h, "complexity", { tab: "districts", hot: false, byCity: true, hideTests: false })!;
      expect(cities.title).toMatch(/^\d+ (Stadt|Städte) · \d+ mit Brennpunkten, die meisten zuerst$/);
    });
    // Kept per language: English again afterwards.
    expect(hotspotsRows(shop, h, "complexity")!.tabs![1]!.label).toBe("Changed most");
    expect(hotspotsRows(shop, h, "complexity", { tab: "changed", hot: false, byCity: false, hideTests: false })!.rows.some((r) => r.shown?.last === "2025-11-26")).toBe(true);
  });
});
