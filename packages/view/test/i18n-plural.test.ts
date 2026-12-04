/**
 * Singular and plural of the texts that put a number before a noun: "1 commit counted", not "1 commits counted";
 * "an 1 Gebäude", not "an 1 Gebäuden". Each text is rendered for 0, 1 and 2 in English and German, and a scan of all
 * tables keeps a counted noun from coming back without its singular.
 */

import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { allMessages, render, type Locale, type Params, type Text } from "../src/i18n/i18n.js";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith(".ts") && !name.endsWith(".d.ts") ? [path] : [];
  });
}
// One after the other, as in the catalog test: every module with a table registers it when it is loaded.
for (const f of sources(src).filter((f) => !f.endsWith("-worker.ts"))) await import(/* @vite-ignore */ `../src/${relative(src, f).replace(/\\/g, "/").replace(/\.ts$/, ".js")}`);

const tables = allMessages();
function say(id: string, l: Locale, params: Params): string {
  const dot = id.lastIndexOf(".");
  const entry = tables.get(id.slice(0, dot))?.[id.slice(dot + 1)];
  if (!entry) throw new Error(`no text ${id}`);
  return render(entry, params, l);
}

/** A text, its other parameters, and the expected forms; `#` stands for the number. */
interface Case {
  id: string;
  params?: Params;
  en: [one: string, other: string];
  de: [one: string, other: string];
}

const CASES: Case[] = [
  { id: "lens.hotspots.commitsCounted", en: ["# commit counted", "# commits counted"], de: ["# Commit gezählt", "# Commits gezählt"] },
  {
    id: "lens.hotspots.hotOf",
    params: { all: 40, tier: "high" },
    en: ["# of 40 rated types is a hotspot (high or above)", "# of 40 rated types are hotspots (high or above)"],
    de: ["# von 40 bewerteten Typen ist ein Brennpunkt (high oder höher)", "# von 40 bewerteten Typen sind Brennpunkte (high oder höher)"],
  },
  {
    id: "lens.complexity.hotChipTitle",
    params: { what: "Lines", rated: 40, bound: "500" },
    en: ["Lines: # of 40 rated types has 500 or more", "Lines: # of 40 rated types have 500 or more"],
    de: ["Lines: # von 40 bewerteten Typen hat 500 oder mehr", "Lines: # von 40 bewerteten Typen haben 500 oder mehr"],
  },
  { id: "lens.changes.lines", en: ["# line", "# lines"], de: ["# Zeile", "# Zeilen"] },
  { id: "lens.changes.linesLotFree", en: ["# line; lot free", "# lines; lot free"], de: ["# Zeile; Grundstück frei", "# Zeilen; Grundstück frei"] },
  { id: "chronicle.lines", en: ["# line", "# lines"], de: ["# Zeile", "# Zeilen"] },
  { id: "core.unused.aboutLines", en: ["about # line", "about # lines"], de: ["etwa # Zeile", "etwa # Zeilen"] },
  { id: "core.unused.atLeastLines", en: ["at least # line", "at least # lines"], de: ["mindestens # Zeile", "mindestens # Zeilen"] },
  { id: "core.usage.aboutLines", en: ["about # line", "about # lines"], de: ["etwa # Zeile", "etwa # Zeilen"] },
  { id: "core.usage.atLeastLines", en: ["at least # line", "at least # lines"], de: ["mindestens # Zeile", "mindestens # Zeilen"] },
  {
    id: "land.key.offMapMeaning",
    en: ["# road or crossing found no room; `look` lists it", "# roads or crossings found no room; `look` lists them"],
    de: ["# Straße oder Übergang fand keinen Platz; `look` nennt sie", "# Straßen oder Übergänge fanden keinen Platz; `look` nennt sie"],
  },
  { id: "proposals.moreCycles", en: ["And # more cycle.", "And # more cycles."], de: ["Und # weiterer Zyklus.", "Und # weitere Zyklen."] },
  { id: "planning-line.districtsDone", params: { subject: "Planned", done: 0 }, en: ["Planned: 0 of # district", "Planned: 0 of # districts"], de: ["Planned: 0 von # Viertel", "Planned: 0 von # Vierteln"] },
  { id: "planning-line.typesDone", params: { subject: "Planned", done: 0 }, en: ["Planned: 0 of # type", "Planned: 0 of # types"], de: ["Planned: 0 von # Typ", "Planned: 0 von # Typen"] },
  { id: "lens.layers.byLayerShows", en: ["By layer shows # layer.", "By layer shows # layers."], de: ["„Nach Schicht“ zeigt # Schicht.", "„Nach Schicht“ zeigt # Schichten."] },
  { id: "lens.layers.byRoleShows", en: ["By role shows # role.", "By role shows # roles."], de: ["„Nach Rolle“ zeigt # Rolle.", "„Nach Rolle“ zeigt # Rollen."] },
  { id: "lens.layers.optionLayer", params: { assigned: 12 }, en: ["# layer on 12 types", "# layers on 12 types"], de: ["# Schicht auf 12 Typen", "# Schichten auf 12 Typen"] },
  { id: "lens.layers.optionRole", params: { assigned: 12 }, en: ["# role on 12 types", "# roles on 12 types"], de: ["# Rolle auf 12 Typen", "# Rollen auf 12 Typen"] },
  {
    id: "lens.cycles.legend",
    params: { nested: 0 },
    en: ["# type cycle of the analysis (0 a type with its nested types)", "# type cycles of the analysis (0 a type with its nested types)"],
    de: ["# Typzyklus der Analyse (0 ein Typ mit seinen geschachtelten)", "# Typzyklen der Analyse (0 ein Typ mit seinen geschachtelten)"],
  },
  { id: "lens.cycles.legendLine", en: ["# cycle in the analysis", "# cycles in the analysis"], de: ["# Zyklus in der Analyse", "# Zyklen in der Analyse"] },
  {
    id: "lens.coverage.cardMeasured",
    params: { percent: "100 %", covered: 1, branches: "" },
    en: ["Measured coverage: 100 % (1 of # line)", "Measured coverage: 100 % (1 of # lines)"],
    de: ["Gemessene Abdeckung: 100 % (1 von # Zeile)", "Gemessene Abdeckung: 100 % (1 von # Zeilen)"],
  },
  { id: "lens.coverage.cardBranches", params: { covered: 0 }, en: [", 0 of # branch", ", 0 of # branches"], de: [", 0 von # Verzweigung", ", 0 von # Verzweigungen"] },
  {
    id: "lens.coverage.cardPlace",
    params: { percent: "80 %", lines: 50, zero: 0 },
    en: ["Measured here: 80 % of 50 lines on # building, 0 at 0 %", "Measured here: 80 % of 50 lines on # buildings, 0 at 0 %"],
    de: ["Gemessen hier: 80 % von 50 Zeilen an # Gebäude, 0 bei 0 %", "Gemessen hier: 80 % von 50 Zeilen an # Gebäuden, 0 bei 0 %"],
  },
  { id: "lens.coverage.listFooter", en: ["# building measured", "# buildings measured"], de: ["# Gebäude gemessen", "# Gebäude gemessen"] },
  { id: "lens.coverage.listFooterMissed", en: ["# line never ran", "# lines never ran"], de: ["# Zeile lief nie", "# Zeilen liefen nie"] },
  { id: "lens.health.refactorKeyTitle", en: ["Refactor list · # method", "Refactor list · # methods"], de: ["Sanierungsliste · # Methode", "Sanierungsliste · # Methoden"] },
  {
    id: "lens.health.testIndirectDepth",
    en: ["runs under tests that do not aim at it, # call behind", "runs under tests that do not aim at it, # calls behind"],
    de: ["läuft unter Tests, die nicht auf sie zielen, # Aufruf dahinter", "läuft unter Tests, die nicht auf sie zielen, # Aufrufe dahinter"],
  },
  {
    id: "lens.health.cardPlaceDiag",
    params: { list: "2 errors" },
    en: ["Compiler here: 2 errors on # building", "Compiler here: 2 errors on # buildings"],
    de: ["Compiler hier: 2 errors an # Gebäude", "Compiler hier: 2 errors an # Gebäuden"],
  },
  {
    id: "lens.health.cardPlaceRefactor",
    params: { rank: 3 },
    en: ["# method of the refactor list here, #3", "# methods of the refactor list here, first #3"],
    de: ["# Methode der Sanierungsliste hier, #3", "# Methoden der Sanierungsliste hier, zuerst #3"],
  },
  {
    id: "lens.health.listRefactor",
    en: ["Refactor list: # complex method no test aims at", "Refactor list: # complex methods no test aims at"],
    de: ["Sanierungsliste: # komplexe Methode, auf die kein Test zielt", "Sanierungsliste: # komplexe Methoden, auf die kein Test zielt"],
  },
  {
    id: "lens.security.cardPlace",
    params: { required: 0, anonymous: 1, unknown: 0 },
    en: ["# entrance here: 0 with sign-in, 1 open, 0 unknown", "# entrances here: 0 with sign-in, 1 open, 0 unknown"],
    de: ["# Eingang hier: 0 mit Anmeldung, 1 offen, 0 unbekannt", "# Eingänge hier: 0 mit Anmeldung, 1 offen, 0 unbekannt"],
  },
  { id: "lens.findings.cardPlace", en: ["Here: # building with open findings.", "Here: # buildings with open findings."], de: ["Hier: # Gebäude mit offenen Mängeln.", "Hier: # Gebäude mit offenen Mängeln."] },
  {
    id: "lens.unused.notCounted",
    params: { summary: "3 types" },
    en: ["3 types. Not counted: # entry point, test or generated type.", "3 types. Not counted: # entry points, tests and generated types."],
    de: ["3 types. Nicht gezählt: # Einstiegspunkt, Test oder generierter Typ.", "3 types. Nicht gezählt: # Einstiegspunkte, Tests und generierte Typen."],
  },
  {
    id: "lens.domain.cardShare",
    params: { value: "Billing", percent: 50 },
    en: ["Domain: Billing (its only type)", "Domain: Billing, 50 % of its # types"],
    de: ["Fachbereich: Billing (sein einziger Typ)", "Fachbereich: Billing, 50 % seiner # Typen"],
  },
  {
    id: "lens.domain.chipTypedTitle",
    params: { types: 40 },
    en: ["# of 40 types has a domain; the others stay grey", "# of 40 types have a domain; the others stay grey"],
    de: ["# von 40 Typen hat einen Fachbereich; die anderen bleiben grau", "# von 40 Typen haben einen Fachbereich; die anderen bleiben grau"],
  },
  {
    id: "card.together.rowDetail",
    params: { other: 4 },
    en: ["Changed in # commit here, 4 there", "Changed in # commits here, 4 there"],
    de: ["Hier in # Commit geändert, dort in 4", "Hier in # Commits geändert, dort in 4"],
  },
  {
    id: "carPark.full",
    en: ["the car park is full: # car stands on it, the number above counts", "the car park is full: # cars stand on it, the number above counts"],
    de: ["der Parkplatz ist voll: # Auto steht darauf, es zählt die Zahl oben", "der Parkplatz ist voll: # Autos stehen darauf, es zählt die Zahl oben"],
  },
];

describe("a number before a noun", () => {
  for (const c of CASES) {
    it(`${c.id}: 0, 1 and 2 in English and German`, () => {
      for (const l of ["en", "de"] as const) {
        for (const n of [0, 1, 2]) {
          const [one, other] = c[l];
          expect(say(c.id, l, { ...c.params, count: n })).toBe((n === 1 ? one : other).replace("#", String(n)));
        }
      }
    });
  }

  it("keeps the singular: no text puts {count} before a counted noun without a form for one", () => {
    const nouns: Record<Locale, RegExp> = {
      en: /\{count\} (?:(?!of |with |in |on )[a-z-]+ )?(?:types|members|lines|buildings|files|commits|relations|districts|cities|projects|methods|steps|calls|changes|cycles|stations|routes|entrances|gates|layers|roles|domains|tests|cars|branches|errors|warnings|hotspots|candidates|ways|arcs)\b/,
      de: /\{count\} (?:[a-zäöüß]+e[nr]? )?(?:Typen|Gebäuden|Zeilen|Dateien|Beziehungen|Schritte|Schritten|Projekte|Projekten|Methoden|Städte|Städten|Stationen|Routen|Eingänge|Tore|Schichten|Rollen|Zyklen|Fachbereiche|Commits|Tests|Autos|Verzweigungen|Fehler|Warnungen|Brennpunkte|Kandidaten|Wege|Bögen|Aufrufe|Vierteln|Membern)\b/,
    };
    // Counted by their nature as two or more: a cycle, several files merged, too many to select, overloads, the
    // total of a list that shows only some of it.
    const twoOrMore = new Set([
      "card.facts61.testsCapped",
      "lens.security.routesCapped",
      "lens.findings.listMore",
      "lens.health.candidates",
      "lens.wiring.waysDrawn",
      "floors.members",
      "lens.path.gatesSign",
      "lens.architecture.citiesWhere",
      "lens.cycles.card",
      "lens.coverage.merged",
      "window.tooManyFramed",
      "live.panel.overloads",
      "lens.path.equalCount",
      "lens.unused.verdict.island",
      "lens.architecture.inDistrictCycle",
      "code.panel.filesCount",
    ]);
    const missing: string[] = [];
    for (const [area, table] of tables) {
      for (const [key, entry] of Object.entries(table)) {
        if (twoOrMore.has(`${area}.${key}`)) continue;
        for (const l of ["en", "de"] as const) {
          const text: Text = entry[l];
          if (typeof text === "string" && nouns[l].test(text)) missing.push(`${area}.${key}.${l}: ${text}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
