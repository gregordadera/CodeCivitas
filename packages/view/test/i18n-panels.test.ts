import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  BUILDING_FORMS,
  BuildingForm,
  EMPTY_SCENE,
  NodeKind,
  type Arc,
  type CityPackage,
  type Model,
  type ResolvedScene,
} from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  airportKey,
  askText,
  cityKey,
  contentRows,
  filterChips,
  KIND_WORDS,
  legendItems,
  lookOfForm,
  memberRelationRows,
  NIGHT_WINDOWS_TEXT,
  nightWindowsText,
  relationRows,
  type RelationsInfo,
} from "../src/ui/panels.js";
import { ago, buildingWord, dataState, hoverText, KIND_NAMES, summarize, summaryLine } from "../src/ui/places.js";
import { sampleCity } from "./helpers.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const shop: CityPackage = buildCity(model).city;
const idOf = (c: CityPackage, i: number) => c.strings[c.idRef[i]!]!;
const indexOf = (c: CityPackage, id: string) => {
  for (let i = 0; i < c.nodeCount; i++) if (idOf(c, i) === id) return i;
  return undefined;
};
const label = (id: string) => {
  const i = indexOf(shop, id);
  return i === undefined ? id : shop.strings[shop.labelRef[i]!]!;
};
const info = (over: Partial<RelationsInfo> = {}): RelationsInfo => ({ mode: "focus", collapse: "building", truncated: false, shown: 2, pending: false, incoming: 7, outgoing: 2, ...over });
const scene = (over: Partial<ResolvedScene>): ResolvedScene => ({ ...EMPTY_SCENE, lens: "relations", select: [SERVICE], focus: { direction: "both", depth: 1, rest: "dim" }, ...over });

describe("places in German", () => {
  it("names the kinds of places and follows the language", () => {
    withLocale("de", () => expect([NodeKind.Land, NodeKind.Region, NodeKind.City, NodeKind.District, NodeKind.Building].map((k) => KIND_NAMES[k])).toEqual(["Solution", "Solution-Ordner", "Projekt", "Namespace", "Typ"]));
    expect(KIND_NAMES[NodeKind.City]).toBe("project");
  });

  it("says what is under the pointer in German, the name as it is", () => {
    const service = indexOf(shop, SERVICE)!;
    const project = shop.parent[shop.parent[service]!]!;
    withLocale("de", () => {
      expect(hoverText(shop, service)).toBe("InvoiceService · Bürohaus");
      expect(hoverText(shop, indexOf(shop, CONTROLLER)!)).toBe("InvoiceController · Rathaus");
      expect(hoverText(shop, project)).toMatch(/ · (Projekt|Namespace)/);
      const invoice = indexOf(shop, "t:Shop.Core|Shop.Billing.Invoice")!;
      expect(buildingWord(shop, invoice)).toBe("Wohnhaus (geschätzt)");
    });
  });

  it("counts with the right plural", () => {
    const s = summarize(shop, 0);
    withLocale("de", () => {
      expect(summaryLine({ ...s, cities: 1, districts: 2, buildings: 1, tests: 0 })).toBe("1 Projekt · 2 Namespaces · 1 Typ");
      expect(summaryLine({ ...s, cities: 0, districts: 0, buildings: 1243, tests: 12 })).toBe("1.243 Typen · 12 Testtypen");
    });
    expect(summaryLine({ ...s, cities: 1, districts: 0, buildings: 0, tests: 1 })).toBe("1 project · 0 types · 1 test type");
  });

  it("says the state of the data in German", () => {
    withLocale("de", () => {
      expect(dataState({ state: "none" }, null, null, 0)).toMatchObject({ text: "keine Solution offen", title: "Bitte deinen Agenten, eine Solution zu öffnen." });
      expect(dataState({ state: "loading", solution: "S.sln", progress: 0.42 }, null, null, 0).text).toBe("Analyse läuft · 42 %");
      expect(dataState({ state: "waiting", solution: "S.sln" }, null, null, 0)).toMatchObject({ text: "Analyse läuft", title: "Warte auf das Modell." });
      expect(dataState({ state: "error", solution: "S.sln" }, null, null, 0)).toMatchObject({ text: "Fehler im Modell", title: "Das Modell ließ sich nicht laden." });
      const ready = dataState({ state: "ready", solution: "S.sln", revision: "abc" }, shop, 0, 3 * 60_000);
      expect(ready.text).toMatch(/^geladen vor 3 Min\./);
      expect(ready.title).toBe("Modell abc · Bereit. Klicke für Einzelheiten.");
      expect(dataState({ state: "ready", solution: "S.sln" }, null, null, 0).text).toBe("bereit");
      expect([ago(10_000), ago(5 * 60_000), ago(90 * 60_000), ago(3 * 86_400_000)]).toEqual(["gerade eben", "vor 5 Min.", "vor 1 Std.", "vor 3 Tagen"]);
    });
  });
});

describe("the filter bar, the legend and the list in German", () => {
  it("names the kinds of relations as nouns", () => {
    withLocale("de", () => expect({ ...KIND_WORDS }).toEqual({ call: "Aufrufe", inherit: "Vererbung", use: "Typnutzung", inject: "Injektion", event: "Ereignisse" }));
    expect(KIND_WORDS.call).toBe("calls");
  });

  it("says what the filter bar shows", () => {
    withLocale("de", () => {
      expect(filterChips(scene({}), info(), label).map((c) => c.text)).toEqual(["InvoiceService", "7 Bögen herein · 2 Bögen hinaus"]);
      const narrow = filterChips(scene({ focus: { direction: "in", depth: 2, rest: "isolate", kinds: ["call", "inherit"] } }), info({ collapse: "district", truncated: true }), label);
      expect(narrow.map((c) => c.text)).toEqual([
        "InvoiceService",
        "nur, wer es benutzt (7 Bögen herein)",
        "bis zu 2 Schritte entfernt",
        "nur Aufrufe, Vererbung",
        "alles andere ausgeblendet",
        "ferne Enden nach Namespace gebündelt",
        "nur die nächsten und stärksten gezeigt",
      ]);
      expect(narrow[1]!.title).toBe("Beide Richtungen zeigen");
      expect(filterChips(scene({}), info({ member: "InvoiceService.Issue" }), label)[1]!.text).toBe("Etage InvoiceService.Issue");
      expect(filterChips(scene({ select: [] }), info({ mode: "network" }), label).map((c) => c.text)).toEqual(["Hauptverbindungen zwischen Projekten"]);
    });
  });

  it("writes the legend and the floors in German", () => {
    withLocale("de", () => {
      const day = legendItems("overview", "overview", shop, undefined, { lens: "visibility", arcs: false, partial: true, counts: true });
      expect(day.slice(0, 4).map((i) => i.text)).toEqual(["Etage: öffentlicher Member", "nicht öffentlich", "wird gelesen", "blasse Etagen: andere Datei"]);
      expect(day.map((i) => i.text)).toEqual(expect.arrayContaining(["Farbe: Projekt", "Höhe: Codezeilen", "Grundfläche: Member", "Park: freies Bauland", "Tür: öffentlich"]));
      expect(day.map((i) => i.text).find((t) => t.startsWith("Fenster: "))).toMatch(/^Fenster: eine Reihe pro (Stockwerk|[\d.]+ Zeilen?)$/);
      const unused = legendItems("overview", "overview", shop, undefined, { lens: "unused", marks: [], arcs: false, partial: false, counts: false });
      expect(unused[0]!.text).toBe("Etagen: alle Member benutzt");
      const focus = legendItems("relations", "focus", shop, new Set(["call"]));
      expect(focus.map((i) => i.text)).toEqual(expect.arrayContaining(["unsicher", "dicker: mehr Stellen im Code"]));
      expect(nightWindowsText()).toBe("helle Fenster: andere Typen verweisen darauf");
    });
    expect(nightWindowsText()).toBe(NIGHT_WINDOWS_TEXT);
  });

  it("explains the city in German, with the building words of the glossary", () => {
    withLocale("de", () => {
      const key = cityKey(null, true, true);
      expect(key.map((s) => s.title)).toEqual(["Gebäude", "Fenster und Türen", "Boden", "Leben", "Land hinter dem Land"]);
      expect(key[0]!.entries).toHaveLength(BUILDING_FORMS.length);
      expect(key[0]!.entries.map((e) => e.word)).toEqual(expect.arrayContaining(["Bürohaus", "Lager", "Polizeiwache", "Zolltor"]));
      const words = key.flatMap((s) => s.entries.map((e) => e.word));
      expect(words).toEqual(expect.arrayContaining(["Fenster", "Tür oder offenes Tor vorne", "Park, Wiese", "Straße", "Menschen", "Autos", "Bäume"]));
      expect(airportKey()[0]!.word).toBe("Flughafen");
      expect(lookOfForm(BuildingForm.Warehouse, "Rolltor")).toBe("Rolltor");
      expect(lookOfForm(17, "etwas Neues")).toBe("vorerst als Bürohaus gezeichnet");
      // The water of a solution folder is named once, in the word of the land key.
      const city = sampleCity("M");
      const all = cityKey(city, false, false, true).flatMap((s) => s.entries.map((e) => e.word));
      expect(all.filter((w) => w.startsWith("Wasser")).length).toBeLessThanOrEqual(1);
      expect(all).not.toContain("water");
    });
  });

  it("lists relations and contents in German", () => {
    const arcs: Arc[] = [
      { from: CONTROLLER, to: SERVICE, kind: "call", count: 7, edges: 1, uncertain: false, distance: 1 },
      { from: SERVICE, to: STORE, kind: "inject", count: 1, edges: 1, uncertain: false, distance: 1 },
    ];
    withLocale("de", () => {
      const list = relationRows(arcs, [SERVICE], (id) => indexOf(shop, id), label);
      expect(list.title).toBe("2 Beziehungen von InvoiceService");
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Richtung", "Art", "Stellen", "Schritte", "Über"]);
      expect(list.rows.map((r) => [r.cells.direction, r.cells.kind])).toEqual([
        ["benutzt die Auswahl", "Aufrufe"],
        ["von der Auswahl benutzt", "Injektion"],
      ]);
      expect(relationRows(arcs.slice(0, 1), [SERVICE], (id) => indexOf(shop, id), label).title).toBe("1 Beziehung von InvoiceService");
      const hit = { kind: "method" as const, access: "public" as const, file: 0, line: 1 };
      const member = memberRelationRows(
        { id: "m:Issue", known: true, callers: [{ ...hit, id: "m:Post", type: CONTROLLER, owner: "InvoiceController", name: "Post", edge: "call", count: 2, uncertain: true }], callees: [], moreCallers: 3, moreCallees: 0 },
        "InvoiceService.Issue",
        (id) => indexOf(shop, id),
      );
      expect(member.title).toBe("1 Beziehung von InvoiceService.Issue (3 weitere nicht aufgeführt)");
      expect(member.rows[0]!.cells).toMatchObject({ direction: "benutzt den Member", certain: "unsicher" });
      const content = contentRows(shop, 0);
      expect(content.title).toMatch(/^Die Solution: \d+ Teile?$/);
      const district = shop.parent[indexOf(shop, SERVICE)!]!;
      expect(contentRows(shop, district).columns.map((c) => c.label)).toEqual(["Name", "Art", "Gebäude", "Höhe"]);
      expect(contentRows(shop, district).rows.every((r) => r.cells.kind === "Typ")).toBe(true);
    });
  });

  it("asks the agent in the language of the window", () => {
    withLocale("de", () => {
      expect(askText("Shop.Billing.InvoiceService", KIND_NAMES[NodeKind.Building], "Shop.Core › Billing")).toBe("In CodeCivitas habe ich den Typ Shop.Billing.InvoiceService (Shop.Core › Billing) ausgewählt. ");
      expect(askText("Shop.Web", KIND_NAMES[NodeKind.City], "")).toBe("In CodeCivitas habe ich das Projekt Shop.Web ausgewählt. ");
      expect(askText("Shop", KIND_NAMES[NodeKind.Land], "")).toBe("In CodeCivitas habe ich die Solution Shop ausgewählt. ");
    });
    expect(askText("Shop.Web", KIND_NAMES[NodeKind.City], "")).toBe("In CodeCivitas I selected the project Shop.Web. ");
  });

  it("marks the texts in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(KIND_WORDS.call).toBe("⁅calls⁆");
      expect(dataState({ state: "none" }, null, null, 0).text).toBe("⁅no solution open⁆");
    } finally {
      setLocale("en");
    }
  });

  it("has the same placeholders in both languages", () => {
    for (const area of ["panels", "places"]) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de), `${area}.${key}`).toEqual(placeholders(entry.en));
    }
  });
});
