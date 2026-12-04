import { describe, expect, it } from "vitest";
import {
  buildCity,
  decodeCity,
  encodeCity,
  gatesOf,
  gatesSummaryText as gatesSummaryEn,
  hopsText as hopsEn,
  NodeKind,
  PATH_LIMITS,
  pathSummaryText as pathSummaryEn,
  pathTour as pathTourEn,
  readTour,
  START_KIND_TEXT,
  START_KINDS,
  STEP_TEXT,
  startOriginText as startOriginEn,
  stepText as stepEn,
  wayReasonText as wayReasonEn,
  type CityPackage,
  type EdgeKind,
  type Model,
  type Origin,
  type PathStep,
} from "@codecivitas/core";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  gatesSummaryText,
  START_KIND_TEXT_DE,
  START_KIND_TEXT_L,
  startKindsText,
  startOriginText,
} from "../src/i18n/core/gates.js";
import {
  hopsText,
  PATH_LIMITS_DE,
  pathLimits,
  pathSummaryText,
  pathTour,
  STEP_TEXT_DE,
  STEP_TEXT_L,
  stepClause,
  stepText,
  wayReasonText,
  withArticle,
} from "../src/i18n/core/lens-path.js";
import {
  DEFAULT_PATH_VIEW,
  gateLabels,
  gateSign,
  paintPath,
  pathCard,
  pathChips,
  pathChoices,
  pathFor,
  pathHover,
  pathKey,
  pathLegendLine,
  pathList,
  pathWalkTour,
  QUESTION_WORDS,
  shownWays,
} from "../src/app/path.js";
import { paintRelations, relationLegend } from "../src/app/relations.js";
import { relationName } from "../src/app/member-arcs.js";
import { probablyFollowedText } from "../src/app/follow.js";
import { makeModel, tid } from "../../core/test/model-builder.js";

const asWindow = (city: CityPackage) => decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
const ref = (name: string, tests: string[] = []) => (tests.includes(name) ? `App.Tests|App.Tests.${name}` : `App|App.${name}`);
function graph(typeNames: string[], edges: [string, string, EdgeKind?, number?, boolean?][], tests: string[] = []): Model {
  return makeModel(
    [{ name: "App" }, { name: "App.Tests", isTest: true }],
    [...typeNames.map((name) => ({ project: "App", ns: "App", name })), ...tests.map((name) => ({ project: "App.Tests", ns: "App.Tests", name }))],
    edges.map(([a, b, kind, count, uncertain]) => [ref(a, tests), ref(b, tests), kind ?? "call", count ?? 1, uncertain ?? false]),
  );
}
const cityOf = (m: Model) => asWindow(buildCity(m).city);
const nodeOf = (city: CityPackage, name: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.labelRef[i]!] === name && city.kind[i] === NodeKind.Building) return i;
  throw new Error(`no node ${name}`);
};
const id = (name: string, tests: string[] = []) => tid(ref(name, tests));

/** As in `lens-path-view.test.ts`: Program (entry point) → OrdersController; two controllers gates by name. */
function shopModel(): Model {
  const m = graph(
    ["Program", "OrdersController", "AdminController", "OrderService", "IRepo", "Repo", "Lonely", "Helper"],
    [
      ["Program", "OrdersController", "use"],
      ["OrdersController", "OrderService", "call", 4],
      ["AdminController", "OrderService", "use"],
      ["OrderService", "IRepo", "call"],
      ["Repo", "IRepo", "inherit"],
      ["OrdersTest", "Helper", "call"],
    ],
    ["OrdersTest"],
  );
  const role = (name: string, value: string, source: Origin) => (m.types.find((t) => t.id === tid(ref(name)))!.role = { value, source });
  role("Program", "EntryPoint", "fact");
  return m;
}

describe("lens Path in German: the words of core", () => {
  it("has German words for every kind of start, step and limit of core", () => {
    expect(Object.keys(START_KIND_TEXT_DE).sort()).toEqual(Object.keys(START_KIND_TEXT).sort());
    expect(Object.keys(START_KIND_TEXT_DE).sort()).toEqual([...START_KINDS].sort());
    expect(Object.keys(STEP_TEXT_DE).sort()).toEqual(Object.keys(STEP_TEXT).sort());
    expect(PATH_LIMITS_DE.length).toBe(PATH_LIMITS.length);
  });

  it("reads core's English exactly by default", () => {
    const c = cityOf(shopModel());
    const g = gatesOf(c)!;
    expect(gatesSummaryText(g)).toBe(gatesSummaryEn(g));
    expect(START_KIND_TEXT_L.request.many).toBe("request gates");
    expect(STEP_TEXT_L.call).toBe("calls");
    expect(pathLimits()).toEqual([...PATH_LIMITS]);
    expect(hopsText(1)).toBe(hopsEn(1));
    expect(startOriginText({ source: "role", certain: false })).toBe(startOriginEn({ source: "role", certain: false }));
    const step: PathStep = { kind: "call", locations: 3, uncertain: true } as PathStep;
    expect(stepText(step)).toBe(stepEn(step));
    for (const select of [[], [id("Repo")], [id("OrdersController"), id("Repo")], [id("Lonely")]]) {
      for (const mode of [null, "onward"] as const) {
        const r = pathFor(c, select, mode, null)!;
        expect(pathSummaryText(c, r)).toBe(pathSummaryEn(c, r));
        for (const s of shownWays(r)) {
          expect(pathTour(c, s.way)).toEqual(pathTourEn(c, s.way));
        }
      }
    }
    const r = pathFor(c, [id("Repo")], null, null)!;
    const facts = { calls: 2, uses: 0, others: 0, injections: 0, events: 0, inherits: 0, uncertain: 1, dispatch: 1, hubs: [1], tests: [], gates: [] };
    expect(wayReasonText(facts, 3)).toBe(wayReasonEn(facts, 3));
    expect(r.mode).toBe("gate");
  });

  it("says counts, steps and kinds in German, one and many", () => {
    withLocale("de", () => {
      expect(hopsText(0)).toBe("0 Schritte");
      expect(hopsText(1)).toBe("1 Schritt");
      expect(hopsText(1234)).toBe("1.234 Schritte");
      expect(stepText({ kind: "call", locations: 1, uncertain: false } as PathStep)).toBe("ruft auf (1 Stelle)");
      expect(stepText({ kind: "call", locations: 12, uncertain: true } as PathStep)).toBe("ruft auf (12 Stellen), unsicher");
      expect(stepText({ kind: "dispatch", locations: 0, uncertain: false, implementations: 3 } as PathStep)).toBe("wird implementiert von (eine von 3)");
      expect(stepClause("call", "A", "B")).toBe("A ruft B auf");
      expect(stepClause("inject", "A", "B")).toBe("A bekommt B injiziert");
      expect(withArticle("Einstiegspunkt")).toBe("ein Einstiegspunkt");
      expect(withArticle("Ansicht")).toBe("eine Ansicht");
      expect(withArticle("Anfragetor")).toBe("ein Anfragetor");
      expect(startOriginText({ source: "usage", certain: true })).toBe("aus der Nutzungsanalyse");
      expect(startOriginText({ source: "role", certain: false })).toBe("vom Analysewerkzeug abgeleitete Rolle");
      expect(startKindsText({ gates: 3, roots: 0, tests: 0, byKind: { entry: 1, request: 2 } } as never)).toBe("1 Einstiegspunkt und 2 Anfragetore");
      const one = { calls: 1, uses: 0, others: 0, injections: 0, events: 0, inherits: 0, uncertain: 0, dispatch: 0, hubs: [], tests: [], gates: [] };
      expect(wayReasonText(one, 1)).toBe("nur Aufrufe");
      expect(wayReasonText({ ...one, uses: 2, dispatch: 1, uncertain: 1, hubs: [4] }, 4)).toBe("1 Aufruf, 2 Benutzungen, 1 Dispatch-Schritt; 1 unsicherer Schritt; über 1 Hub");
      expect(pathLimits()[0]).toMatch(/^Eine Näherung über Typbeziehungen/);
    });
  });

  it("marks core's words in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(hopsText(2)).toBe("⁅2 steps⁆");
      expect(START_KIND_TEXT_L.entry.one).toBe("⁅entry point⁆");
    } finally {
      setLocale("en");
    }
  });
});

describe("lens Path in German: gates, ways, card, list and tour", () => {
  const c = cityOf(shopModel());
  const gates = pathFor(c, [], null, null)!;
  const select = [id("Repo")];
  const r = pathFor(c, select, null, null)!;

  it("names the gates in German: signs, legend, chips and list", () => {
    withLocale("de", () => {
      expect(gateLabels(c, gatesOf(c)!).map((l) => l.text)).toEqual(["3 Tore: 2 Anfrage, 1 Einstieg", "Program · Einstiegspunkt"]);
      expect(gateSign({ gates: 1, byKind: { message: 1 } })!.text).toBe("1 Nachrichten-Handler");
      expect(gateSign({ gates: 151, byKind: { request: 151 } })!.text).toBe("151 Anfragetore");
      const key = pathKey(c, gates);
      expect(key.title).toBe("Pfad · die Stadttore");
      expect(key.notes[0]).toMatch(/^3 Tore in 1 Stadt \(1 Einstiegspunkt und 2 Anfragetore\); aus /);
      expect(pathChips(c, [], gates, (x) => x)[0]!.text).toBe("3 Tore in 1 Stadt");
      const list = pathList(c, gates)!;
      expect(list.columns.map((x) => x.label)).toEqual(["Name", "Art", "Herkunft", "Wo"]);
      expect(list.sections![0]!.title).toBe("Tore je Stadt");
      expect(list.footer).toBe("1 Testtyp startet Tests: eigene Starts, nicht aufgeführt · ein Klick wählt das Tor");
      expect(pathLegendLine(c, gates).map((i) => i.text)).toContain("Einstiegspunkte 1");
      expect(pathHover(c, gates, nodeOf(c, "OrdersTest"))).toBe("Test: ein eigener Start");
      expect(pathCard(c, gates, nodeOf(c, "Lonely"))).toEqual(["Kein Tor."]);
    });
  });

  it("paints the signs again after a change of language", () => {
    const en = paintPath(c, gates);
    const de = withLocale("de", () => paintPath(c, gates));
    expect(de).not.toBe(en);
    expect(de.labels[0]!.text).toBe("3 Tore: 2 Anfrage, 1 Einstieg");
    expect(paintPath(c, gates).labels[0]!.text).toBe("3 gates: 2 request, 1 entry");
  });

  it("says the way from the gates in German", () => {
    withLocale("de", () => {
      const key = pathKey(c, r);
      expect(key.title).toBe("Pfad · wie ein Aufruf von A nach B kommt");
      expect(key.notes[0]).toBe("3 Schritte vom Anfragetor OrdersController; 3 von 3 Toren erreichen ihn.");
      expect(key.rows[0]!.label).toBe("▶ von OrdersController");
      expect(key.rows.find((x) => x.label === "Dispatch")!.detail).toBe("von einem Interface oder Basistyp zu einem Typ, der es implementiert, gepunktet");
      const chips = pathChips(c, select, r, (x) => x);
      expect(chips.map((x) => x.text)).toContain("3 von 3 Toren erreichen ihn");
      expect(chips.map((x) => x.text)).toContain("▶ Diesen Pfad abgehen");
      const choices = pathChoices(c, select, r);
      expect(choices[0]!.label).toBe("Frage");
      expect(choices[0]!.options.map((o) => o.text)).toEqual(["Von den Toren", "Zwischen zwei", "Weiter"]);
      expect(choices[1]!.options[1]!.title).toBe("Weg 2: vom Anfragetor AdminController, 3 Schritte");
      expect(QUESTION_WORDS.onward.label).toBe("Weiter");
      const service = nodeOf(c, "OrderService");
      expect(pathHover(c, r, service)).toBe("Station 2 von 4 · ruft auf (4 Stellen)");
      expect(pathCard(c, r, service)).toEqual(["Station 2 von 4: OrdersController ruft ihn auf (4 Stellen)."]);
      expect(pathCard(c, r, nodeOf(c, "Lonely"))).toEqual(["Nicht auf dem Weg."]);
      const list = pathList(c, r)!;
      expect(list.title).toBe("Von OrdersController (Anfragetor) · 3 Schritte · 2 Aufrufe, 1 Dispatch-Schritt");
      expect(list.columns.map((x) => x.label)).toEqual(["#", "Name", "Schritt", "Stellen", "Wo"]);
      expect(list.rows[0]!.cells.step).toBe("Start");
    });
    expect(QUESTION_WORDS.onward.label).toBe("Onward");
  });

  it("walks the way with German texts and a German voice", () => {
    const tour = withLocale("de", () => pathWalkTour(c, r, DEFAULT_PATH_VIEW, select, undefined))!;
    expect(tour.title).toBe("Vom Anfragetor OrdersController nach Repo");
    expect(tour.lang).toBe("de");
    expect(tour.stations[0]!.text).toBe("Der Weg beginnt bei `OrdersController` in `App`. 3 Schritte führen zu `Repo`.");
    expect(tour.stations[1]!.text).toBe("Station 2 von 4: `OrdersController` ruft `OrderService` auf, an 4 Stellen. `OrderService` liegt in `App`.");
    expect(tour.stations[2]!.text).toContain("`OrderService` ruft `IRepo` auf");
    expect(tour.stations[3]!.text).toMatch(/^Station 4 von 4: `IRepo` wird von `Repo` implementiert\./);
    expect(tour.stations[3]!.text).toContain("Eine Näherung über Typbeziehungen");
    expect(readTour(JSON.parse(JSON.stringify(tour))).problems).toEqual([]);
    expect(pathWalkTour(c, r, DEFAULT_PATH_VIEW, select, undefined)!.lang).toBe("en");
  });

  it("says the way between two and onward in German", () => {
    withLocale("de", () => {
      const between = pathFor(c, [id("OrdersController"), id("Repo")], null, null)!;
      expect(pathChips(c, [id("OrdersController"), id("Repo")], between, (x) => x).slice(0, 2).map((x) => x.text)).toEqual([`von ${id("OrdersController")}`, `nach ${id("Repo")}`]);
      expect(pathKey(c, between).notes[0]).toBe("3 Schritte von OrdersController nach Repo.");
      const onward = pathFor(c, [id("OrdersController")], "onward", null)!;
      expect(pathKey(c, onward).notes[0]).toMatch(/^Führt zu 3 Typen \(1 direkt, 1 in Entfernung 2, 1 in Entfernung 3 und mehr \(bis 3\)\)\.$/);
      expect(pathLegendLine(c, onward).map((i) => i.text).slice(0, 2)).toEqual(["Auswahl", "direkt 1"]);
      const none = pathFor(c, [id("Lonely"), id("Repo")], null, null)!;
      expect(pathKey(c, none).notes.join(" ")).toContain("In keiner Richtung ein Weg über Typbeziehungen");
    });
  });
});

describe("lens Relations, member arcs and follow in German", () => {
  it("writes the legend of the relations in German", () => {
    withLocale("de", () => {
      const legend = relationLegend();
      expect(legend.arcs.map((a) => a.label)).toEqual(["ruft auf", "erbt oder implementiert", "benutzt den Typ", "bekommt ihn injiziert", "Ereignis"]);
      expect(legend.nodes.map((n) => n.label)).toEqual(["der Fokus hängt davon ab", "benutzt den Fokus", "beides"]);
      expect(legend.marks[0]!.label).toBe("dicker: mehr Stellen im Code");
    });
    expect(relationLegend().arcs[0]!.label).toBe("calls");
    expect(typeof paintRelations).toBe("function");
  });

  it("names a constructor as code and the selection that followed", () => {
    expect(withLocale("de", () => relationName({ owner: "Invoice", name: ".ctor", kind: "constructor" }))).toBe("new Invoice");
    const label = (x: string) => x.split(".").pop()!;
    expect(probablyFollowedText([["A|A.Old", "A|A.New"]], label)).toBe("The selection followed Old to New, probably its new name (an estimate on weak evidence; the lens Changes shows why).");
    withLocale("de", () => {
      expect(probablyFollowedText([["A|A.Old", "A|A.New"]], label)).toBe("Die Auswahl wechselte von Old zu New, wahrscheinlich sein neuer Name (eine Schätzung auf schwacher Grundlage; die Linse Änderungen zeigt, warum).");
      expect(probablyFollowedText([["A|A.Old", "A|A.New"], ["A|A.X", "A|A.Y"]], label)).toMatch(/^Die Auswahl wechselte von Old zu New und 1 weiteren, wahrscheinlich ihre neuen Namen/);
    });
  });
});
