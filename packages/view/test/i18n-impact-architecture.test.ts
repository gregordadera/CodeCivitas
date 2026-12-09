import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  architectureOf,
  architectureSummaryText,
  buildCity,
  classText as coreClassText,
  CYCLE_SIZE_BANDS,
  cycleBandText,
  decodeCity,
  encodeCity,
  Flag,
  IMPACT_LIMITS,
  IMPACT_STAGE_WORDS,
  impactLegend,
  impactStagesText,
  impactSummaryText,
  LAYER_RULE_LIMITS,
  NodeKind,
  layerSummaryText,
  layerTotals,
  ORIGINS,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  IMPACT_LIMITS_DE,
  IMPACT_STAGE_WORDS_DE,
  IMPACT_STAGE_WORDS_L,
  impactLegendRows,
  impactLimits,
  impactStages,
  impactSummary,
} from "../src/i18n/core/impact.js";
import { architectureSummary, cycleBand } from "../src/i18n/core/architecture.js";
import {
  classText,
  DERIVED_WORDS_DE,
  LAYER_RULE_LIMITS_DE,
  layerLegendRows,
  layerSummary,
  ruleLimits,
} from "../src/i18n/core/layers.js";
import {
  cityCountText,
  DEFAULT_IMPACT_FILTER,
  impactCard,
  impactChips,
  impactFor,
  impactHover,
  impactKey,
  impactLegendLine,
  impactList,
} from "../src/app/impact.js";
import {
  architectureCard,
  architectureChips,
  architectureHover,
  architectureKey,
  architectureLegendLine,
  architectureList,
  architectureSwitches,
  cutText,
  DEFAULT_ARCHITECTURE_FILTER,
  paintArchitecture,
} from "../src/app/architecture.js";
import {
  layerOptions,
  layersCard,
  layersChips,
  layersCommandLabel,
  layersKey,
  layersLegendLine,
  layersRoleChipName,
  layersRows,
} from "../src/app/layers.js";
import { complexityCommandLabel } from "../src/app/complexity.js";
import { hotspotsCommandLabel } from "../src/app/hotspots.js";
import { makeModel, tid } from "../../core/test/model-builder.js";
import { sampleCity } from "./helpers.js";

const asWindow = (city: CityPackage) => decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
const shopModel = () => JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  throw new Error(`no node ${id}`);
};
const label = (city: CityPackage) => (id: string) => city.strings[city.labelRef[nodeOf(city, id)]!]!;

/** Core.A ← Core.B ← Web.C ← Web.D, Tests.T → Core.A, Web.U ⇠ Core.A (uncertain), as in lens-impact-architecture.test.ts. */
function chain(): CityPackage {
  return asWindow(
    buildCity(
      makeModel(
        [{ name: "Core" }, { name: "Web" }, { name: "Core.Tests", isTest: true }],
        [
          { project: "Core", ns: "Core", name: "A" },
          { project: "Core", ns: "Core", name: "B" },
          { project: "Web", ns: "Web", name: "C" },
          { project: "Web", ns: "Web", name: "D" },
          { project: "Web", ns: "Web", name: "U" },
          { project: "Web", ns: "Web", name: "Lone" },
          { project: "Core.Tests", ns: "Core.Tests", name: "T" },
        ],
        [
          ["Core|Core.B", "Core|Core.A", "call", 2],
          ["Web|Web.C", "Core|Core.B", "use", 1],
          ["Web|Web.D", "Web|Web.C", "inherit", 1],
          ["Core.Tests|Core.Tests.T", "Core|Core.A", "call", 3],
          ["Web|Web.U", "Core|Core.A", "inject", 1, true],
        ],
      ),
    ).city,
  );
}

/** A ⇄ B with a direction, C ⇄ D without, a knot of 55, districts and cities in rings, as in lens-impact-architecture.test.ts. */
function rings(): CityPackage {
  const types = [
    { project: "App", ns: "App.One", name: "A" },
    { project: "App", ns: "App.One", name: "B" },
    { project: "App", ns: "App.One", name: "X" },
    { project: "App", ns: "App.One", name: "Y" },
    { project: "App", ns: "App.Two", name: "C" },
    { project: "App", ns: "App.Two", name: "D" },
    { project: "App", ns: "App.Two", name: "Outer" },
    { project: "App", ns: "App.Two", name: "Inner", outer: "Outer" },
    { project: "Lib", ns: "Lib", name: "L" },
    { project: "Lib", ns: "Lib", name: "M" },
  ];
  const edges: [string, string, ("use" | "call")?, number?][] = [
    ["App|App.One.A", "App|App.One.B", "use", 20],
    ["App|App.One.B", "App|App.One.A", "use", 1],
    ["App|App.Two.C", "App|App.Two.D", "call", 3],
    ["App|App.Two.D", "App|App.Two.C", "call", 3],
    ["App|App.One.X", "App|App.Two.Outer", "use", 2],
    ["App|App.Two.Inner", "App|App.One.Y", "use", 2],
    ["App|App.One.A", "Lib|Lib.L", "use", 5],
    ["Lib|Lib.M", "App|App.Two.C", "use", 5],
  ];
  for (let i = 0; i < 55; i++) {
    types.push({ project: "Lib", ns: "Lib.Knot", name: `K${i}` });
    edges.push([`Lib|Lib.Knot.K${i}`, `Lib|Lib.Knot.K${(i + 1) % 55}`, "use", 1]);
    edges.push([`Lib|Lib.Knot.K${(i + 1) % 55}`, `Lib|Lib.Knot.K${i}`, "use", 1]);
  }
  return asWindow(buildCity(makeModel([{ name: "App" }, { name: "Lib" }], types, edges)).city);
}

describe("the words of core for Impact, Architecture and Layers", () => {
  it("has German words for every stage, limit, size band and origin of core", () => {
    expect(IMPACT_STAGE_WORDS_DE.length).toBe(IMPACT_STAGE_WORDS.length);
    expect(IMPACT_LIMITS_DE.length).toBe(IMPACT_LIMITS.length);
    expect(LAYER_RULE_LIMITS_DE.length).toBe(LAYER_RULE_LIMITS.length);
    expect(Object.keys(DERIVED_WORDS_DE).sort()).toEqual([...ORIGINS].sort());
    for (let b = 0; b < CYCLE_SIZE_BANDS.length; b++) expect(cycleBand(b)).toBe(cycleBandText(b));
    withLocale("de", () => {
      expect(cycleBand(0)).toBe("2");
      expect(cycleBand(1)).toBe("3–5");
      expect(cycleBand(CYCLE_SIZE_BANDS.length - 1)).toBe("101 oder mehr");
      expect(IMPACT_STAGE_WORDS_L[1]).toBe("direkt");
      expect(impactLimits()[2]).toMatch(/^Nur die Typen dieser Solution/);
    });
    expect(IMPACT_STAGE_WORDS_L[3]).toBe("distance 3 or more");
    expect(impactLimits()).toEqual(IMPACT_LIMITS);
  });

  it("marks core's English in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(IMPACT_STAGE_WORDS_L[1]).toBe("⁅direct⁆");
      expect(cycleBand(1)).toBe("⁅3–5⁆");
      expect(ruleLimits([...LAYER_RULE_LIMITS])[0]).toBe(`⁅${LAYER_RULE_LIMITS[0]}⁆`);
    } finally {
      setLocale("en");
    }
  });

  it("has the same placeholders in both languages in the tables of these lenses", () => {
    for (const area of ["lens.complexity", "lens.impact", "lens.architecture", "lens.layers"]) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de), `${area}.${key}`).toEqual(placeholders(entry.en));
    }
  });
});

describe("lens Impact in German", () => {
  const city = chain();
  const at = (ref: string) => nodeOf(city, tid(ref));
  const r = impactFor(city, [tid("Core|Core.A")], null)!;

  it("says the summary and the stages like core, and in German", () => {
    expect(impactSummary(r)).toBe(impactSummaryText(r));
    expect(impactStages(r)).toBe(impactStagesText(r));
    expect(impactLegendRows(r)).toEqual(impactLegend(r));
    withLocale("de", () => {
      expect(impactSummary(r)).toBe("4 Typen in 2 Städten, 1 Typ in Testprojekten");
      expect(impactStages(r)).toMatch(/^\d+ direkt, \d+ in Entfernung 2, \d+ in Entfernung 3 und mehr \(bis \d+\)$/);
      expect(impactLegendRows(r).map((x) => x.label)).toEqual(["Auswahl", "direkt", "Entfernung 2", "Entfernung 3 und mehr", "in Testprojekten", "nur über unsichere Beziehungen"]);
      const none = impactFor(city, [], null)!;
      expect(impactSummary(none)).toBe("nichts ausgewählt");
      const lone = impactFor(city, [tid("Web|Web.Lone")], null)!;
      expect(impactSummary(lone)).toBe("kein anderer Typ hängt von der Auswahl ab");
    });
  });

  it("writes legend, chips, card, sign and list in German", () => {
    withLocale("de", () => {
      expect(impactLegendLine(city, r).map((i) => i.text)[0]).toBe("Auswahl");
      expect(impactLegendLine(city, r).at(-1)!.text).toBe("eine Näherung über Typbeziehungen");
      const chips = impactChips(city, [tid("Core|Core.A")], r, DEFAULT_IMPACT_FILTER, label(city)).map((c) => c.text);
      expect(chips).toContain("4 Typen in 2 Städten");
      expect(chips).toContain("1 Typ in Testprojekten");
      expect(chips).toContain("unsicher (1)");
      const hidden = impactChips(city, [tid("Core|Core.A")], r, { tests: false, uncertain: false }, label(city)).map((c) => c.text);
      expect(hidden).toEqual(expect.arrayContaining(["Testprojekte ausgeblendet", "unsichere ausgeblendet"]));
      expect(impactChips(city, [], impactFor(city, [], null)!, DEFAULT_IMPACT_FILTER, label(city))[0]!.text).toBe("Wähle einen Typ, ein Viertel oder eine Stadt");
      expect(impactHover(city, r, at("Core.Tests|Core.Tests.T"))).toBe("direkt · im Testprojekt");
      expect(impactHover(city, r, at("Web|Web.C"))).toBe("Entfernung 2");
      expect(impactHover(city, r, at("Web|Web.Lone"))).toBe("nicht betroffen");
      expect(impactCard(city, r, at("Core|Core.A"))![0]).toBe("Auswirkung: 4 Typen in 2 Städten, 1 Typ in Testprojekten");
      expect(impactCard(city, r, at("Web|Web.D"))).toEqual(["In Entfernung 3 von der Auswahl."]);
      expect(impactCard(city, r, at("Core.Tests|Core.Tests.T"))).toEqual(["Benutzt die Auswahl direkt · in einem Testprojekt."]);
      const web = city.parent[city.parent[at("Web|Web.C")]!]!;
      expect(impactCard(city, r, web)).toEqual(["Hier hängen 3 Typen von der Auswahl ab (1 direkt).", "1 nur über unsichere Beziehungen."]);
      const list = impactList(city, r)!;
      expect(list.title).toBe("4 Typen in 2 Städten, 1 Typ in Testprojekten · nächste zuerst");
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Entfernung", "Testprojekt", "Unsicher", "Wo"]);
      expect(impactKey(city, r).title).toBe("Auswirkung · was von der Auswahl abhängt");
    });
    expect(impactList(city, r)!.columns[1]!.label).toBe("Distance");
  });

  it("says one type and one city in the singular", () => {
    const one = impactFor(city, [tid("Web|Web.C")], null)!;
    withLocale("de", () => {
      expect(impactSummary(one)).toBe("1 Typ in 1 Stadt, keiner in Testprojekten");
      const g = one.cities.find((c) => c.types > 0)!;
      expect(cityCountText(city, g)).toMatch(/^Web 1 direkt$/);
      expect(impactCard(city, one, city.parent[city.parent[nodeOf(city, tid("Web|Web.D"))]!]!)).toEqual(["Hier hängt 1 Typ von der Auswahl ab (1 direkt)."]);
    });
  });
});

describe("lens Architecture in German", () => {
  const city = rings();
  const at = (ref: string) => nodeOf(city, tid(ref));
  const r = architectureOf(city)!;

  it("says the summary like core, and in German", () => {
    expect(architectureSummary(r)).toBe(architectureSummaryText(r));
    withLocale("de", () => expect(architectureSummary(r)).toMatch(/^\d+ Zyklen von Typen, \d+ von Vierteln, 1 von Städten; \d+ zwischen Städten gegen den Strom$/));
  });

  it("writes cards, signs, chips, switches, legend and list in German", () => {
    withLocale("de", () => {
      expect(architectureCard(city, r, at("App|App.One.A"))).toEqual(["In einem Zyklus aus 2 Typen: A, B.", "Schwächste schließende Beziehung: B → A (1 Stelle)."]);
      expect(architectureCard(city, r, at("App|App.Two.C"))).toEqual(["In einem Zyklus aus 2 Typen: C, D.", "Keine einzelne Schwachstelle: Die schließenden Beziehungen tragen 50 % seines Gewichts."]);
      expect(architectureCard(city, r, at("Lib|Lib.Knot.K3"))![0]).toBe("In einem Knoten aus 55 Typen.");
      expect(architectureHover(city, r, at("Lib|Lib.Knot.K3"))).toBe("Knoten aus 55");
      expect(architectureHover(city, r, at("App|App.One.B"))).toBe("Zyklus aus 2");
      expect(architectureChips(city, r, { ...DEFAULT_ARCHITECTURE_FILTER, types: false })[0]!.text).toBe("Zyklen von Typen ausgeblendet");
      expect(architectureSwitches(r, DEFAULT_ARCHITECTURE_FILTER).map((s) => s.label)).toEqual(["Zyklen von Typen", "Zyklen von Vierteln", "Zyklen von Städten", "Gegen den Strom", "Mit Tests und generiertem Code"]);
      expect(architectureLegendLine(city, r).map((i) => i.text)[1]).toBe("davon 1 Knoten (55 Typen)");
      expect(architectureLegendLine(city, "pending")[0]!.text).toBe("suche Zyklen …");
      expect(architectureKey(city, r).title).toBe("Architektur · Zyklen und Beziehungen gegen die Schichten");
      const list = architectureList(city, r)!;
      expect(list.title).toMatch(/^\d+ Zyklen · /);
      expect(list.columns.map((c) => c.label)).toEqual(["Ebene", "Größe", "Art", "Schwächster Schnitt", "Stellen", "Mitglieder", "Wo"]);
      expect(list.rows.some((row) => row.cells.kind === "Knoten")).toBe(true);
      const p = paintArchitecture(city, r, null);
      expect(p.labels.some((l) => l.text === "Knoten aus 55 Typen · keine einzelne Schwachstelle")).toBe(true);
      const cut = r.types.cycles.find((c) => c.clear && c.cuts.length > 0)!.cuts[0]!;
      expect(cutText(city, cut)).toBe("✂ B → A · 1 Stelle");
    });
    // Paints and lists are kept per language.
    expect(paintArchitecture(city, r, null).labels.some((l) => l.text === "knot of 55 types · no single weak point")).toBe(true);
    expect(architectureList(city, r)!.columns[0]!.label).toBe("Level");
  });

  it("names the pairs of layers and the flow in German in the sample", () => {
    const s = asWindow(sampleCity("S", 7, "tangled"));
    const a = architectureOf(s)!;
    withLocale("de", () => {
      expect(architectureList(s, a)!.sections!.map((x) => x.title.split(" ·")[0])).toEqual(["Gegen die Schichten", "Zwischen Städten gegen den Strom"]);
      expect(architectureKey(s, a).notes.some((n) => n.startsWith("Gegen die Schichten: in der Reihenfolge der Linse Schichten"))).toBe(true);
    });
  });
});

describe("lens Layers in German", () => {
  const shop = buildCity(shopModel()).city;
  const buildings = () => [...shop.kind.keys()].filter((i) => shop.kind[i] === NodeKind.Building);
  const invoice = nodeOf(shop, "t:Shop.Core|Shop.Billing.Invoice");

  it("says the class of a building and the summary like core, and in German", () => {
    for (const i of buildings()) {
      expect(classText(shop, "layer", i)).toBe(coreClassText(shop, "layer", i));
      expect(classText(shop, "role", i)).toBe(coreClassText(shop, "role", i));
    }
    expect(layerSummary(layerTotals(shop, "layer"))).toBe(layerSummaryText(layerTotals(shop, "layer")));
    withLocale("de", () => {
      expect(classText(shop, "layer", invoice)).toBe("Domain, aus Namen abgeleitet");
      expect(classText(shop, "role", invoice)).toBe("Entity, vom Analysewerkzeug erschlossen");
      expect(layerSummary(layerTotals(shop, "layer"))).toMatch(/^3 Schichten auf \d+ Typen \(.*aus Namen abgeleitet\)/);
      expect(layerLegendRows(shop, "layer").at(-1)!.label).toBe("Tests (keine Schicht)");
      expect(ruleLimits([...LAYER_RULE_LIMITS, "A sentence of another rule."])).toEqual([...LAYER_RULE_LIMITS_DE, "A sentence of another rule."]);
    });
  });

  it("writes card, chips, legend, key, list and switches in German", () => {
    const test = buildings().find((i) => (shop.flags[i]! & Flag.Test) !== 0)!;
    withLocale("de", () => {
      expect(layersCard(shop, invoice, "layer")).toEqual(["Schicht: Domain, aus Namen abgeleitet", "Rolle: Entity, vom Analysewerkzeug erschlossen"]);
      expect(layersCard(shop, test, "layer")![0]).toBe("Ein Test: Tests gehören zu keiner Schicht.");
      expect(layersChips(shop, "layer").map((c) => c.text)).toEqual(["nach Schicht · 3 Schichten", "keine sicher"]);
      expect(layersLegendLine(shop, "layer").map((i) => i.text)).toContain("gepunktet: aus Namen");
      expect(layersKey(shop, "layer").title).toBe("Schichten · Farbe nach Schicht");
      expect(layersKey(shop, "layer").notes).toContain(LAYER_RULE_LIMITS_DE[0]);
      const list = layersRows(shop, "layer")!;
      expect(list.title).toMatch(/^\d+ Typen nach Schicht$/);
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Schicht", "Herkunft", "Wo"]);
      expect(list.chips![0]!.label).toBe("nur sichere");
      expect(layerOptions(shop, "layer").map((o) => o.label)).toEqual(["Nach Schicht", "Nach Rolle"]);
    });
    expect(layersRows(shop, "layer")!.columns[1]!.label).toBe("Layer");
  });

  it("says a solution without roles in German", () => {
    const model = shopModel();
    for (const t of model.types) delete t.role;
    const noRoles = buildCity(model).city;
    withLocale("de", () => {
      expect(layersLegendLine(noRoles, "role")[0]!.text).toBe("keine Rollen bekannt: Das Modell nennt keine");
      expect(layersChips(noRoles, "role")[0]!.text).toBe("keine Rollen bekannt");
      expect(layersKey(noRoles, "role").notes.join(" ")).toMatch(/„Nach Schicht“ zeigt 3 Schichten\./);
    });
  });
});

describe("entries of the command palette for the metrics", () => {
  it("names them in English as the window did, and in German", () => {
    expect(complexityCommandLabel("lines")).toBe("Complexity: by lines");
    expect(complexityCommandLabel("complexity")).toBe("Complexity: by cyclomatic");
    expect(hotspotsCommandLabel("complexityMax")).toBe("Hotspots: max member × changes");
    expect(layersCommandLabel("role")).toBe("Layers: by role");
    expect(layersRoleChipName()).toBe("Layers · by role");
    withLocale("de", () => {
      expect(complexityCommandLabel("lines")).toBe("Komplexität: Zeilen");
      expect(complexityCommandLabel("complexity")).toBe("Komplexität: zyklomatisch");
      expect(hotspotsCommandLabel("lines")).toBe("Brennpunkte: Zeilen × Änderungen");
      expect(layersCommandLabel("layer")).toBe("Schichten: nach Schicht");
      expect(layersRoleChipName()).toBe("Schichten · nach Rolle");
    });
  });
});
