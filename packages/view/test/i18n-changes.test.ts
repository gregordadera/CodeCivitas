import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  CHANGE_KINDS,
  CHANGE_WORDS,
  changedTypeLines,
  cityChanges,
  cityChangesSummary,
  compareModels,
  goneTypeLine,
  type ChangedType,
  type CityChangeCounts,
  type ConstructionInfo,
  type ConstructionType,
  type GoneType,
  type Model,
} from "@codecivitas/core";
import { allMessages, placeholders, setLocale, withLocale } from "../src/i18n/i18n.js";
import {
  CHANGE_WORDS_DE,
  CHANGE_WORDS_L,
  changedLines,
  changesSummary,
  EVIDENCE_WORDS_DE,
  FIELD_WORDS_DE,
  goneLine,
} from "../src/i18n/core/changes.js";
import {
  changesBasisChoice,
  changesCard,
  changesChips,
  changesLegend,
  changesNotes,
  changesRows,
  changesSwitches,
  memberChangeLines,
  sinceWords,
} from "../src/app/changes.js";
import { changeLotHover, goneCard } from "../src/app/changes-lots.js";
import { changesLine, localTime } from "../src/ui/changes-line.js";
import {
  constructionCardLines,
  constructionLegend,
  constructionRows,
  constructionSummary,
  constructionWord,
  CONSTRUCTION_WORDS,
  districtCardLine,
  freshness,
} from "../src/app/construction.js";
import { constructionLinesL } from "../src/i18n/core/construction.js";
import { floorTitle, layoutFloors } from "../src/app/floors.js";
import { floorChangesLegend, removedText, slabChangeWords, type FloorChanges } from "../src/app/floor-changes.js";
import type { Floor } from "../src/ui/code.js";
import { gridCity } from "./helpers.js";

const counts = (over: Partial<CityChangeCounts> = {}): CityChangeCounts => ({ added: 0, moved: 0, renamed: 0, changed: 0, relations: 0, weak: 0, removed: 0, ambiguous: 0, ...over });
const gone = (over: Partial<GoneType> = {}): GoneType => ({ id: "t:x", qualifiedName: "Shop.Billing.Line", kind: "class", place: "Shop.Billing in Shop.Core", lines: 40, ...over });

describe("Changes in German: the words of core", () => {
  it("has a German word for every kind of core", () => {
    expect(Object.keys(CHANGE_WORDS_DE).sort()).toEqual([...CHANGE_KINDS].sort());
    expect(Object.keys(CHANGE_WORDS).sort()).toEqual([...CHANGE_KINDS].sort());
    expect(CHANGE_WORDS_L.relations).toBe("relations only");
    expect(withLocale("de", () => CHANGE_WORDS_L.relations)).toBe("nur Beziehungen");
    // The keys core uses for evidence and fields (`compare.ts`, `TypeChanges`), each with German words.
    for (const k of ["fullName", "name", "file", "folder", "members", "relations", "size", "namespace", "project", "outer"]) expect(EVIDENCE_WORDS_DE[k], k).toBeDefined();
    for (const k of ["kind", "access", "role", "modifiers", "files", "usage", "memberAccess"]) expect(FIELD_WORDS_DE[k], k).toBeDefined();
  });

  it("reads exactly core's English by default", () => {
    const c = counts({ added: 2, renamed: 1, relations: 3, ambiguous: 1 });
    expect(changesSummary(c)).toBe(cityChangesSummary(c));
    expect(changesSummary(counts())).toBe("");
    const e: ChangedType = { id: "t:a", kind: "moved", weak: true, from: "Shop.Old", fromPlace: "Shop.Tax in Shop.Core", evidence: ["name", "file"], doubts: ["size"], members: [1, 2], lines: [10, 20], fields: ["access"], uses: [1, 1], usedBy: [2, 0] };
    expect(changedLines(e)).toEqual(changedTypeLines(e));
    expect(goneLine(gone({ candidates: ["a", "b"] }))).toBe(goneTypeLine(gone({ candidates: ["a", "b"] })));
  });

  it("says the summary and the gone types in German", () => {
    withLocale("de", () => {
      expect(changesSummary(counts({ added: 2, renamed: 3, moved: 1, changed: 4, relations: 6, removed: 1, ambiguous: 1 }))).toBe(
        "2 neu, 3 umbenannt, 1 verschoben, 4 geändert, 6 nur mit anderen Beziehungen, 1 entfernt, 1 ohne sicheren Nachfolger",
      );
      expect(goneLine(gone())).toBe("Shop.Billing.Line wurde entfernt. Er stand in Shop.Billing in Shop.Core.");
      expect(goneLine(gone({ candidates: ["a"] }))).toBe("Shop.Billing.Line ist verschwunden, ohne sicheren Nachfolger: 1 neuer Typ könnte es sein, nichts wurde übernommen. Er stand in Shop.Billing in Shop.Core.");
      expect(goneLine(gone({ candidates: ["a", "b"] }))).toMatch(/: 2 neue Typen könnten es sein, /);
    });
  });

  it("says what changed in a type in German, a fact or an estimate", () => {
    withLocale("de", () => {
      expect(changedLines({ id: "t:a", kind: "added", took: "Shop.Billing.Bill" }).map((l) => l.text)).toEqual(["Neu seit der letzten Analyse.", "Seine ID gehörte einem Typ, der umbenannt wurde: jetzt Shop.Billing.Bill."]);
      expect(changedLines({ id: "t:a", kind: "renamed", from: "Shop.InvoiceState" }).map((l) => l.text)).toEqual(["Umbenannt, vorher Shop.InvoiceState.", "Er hat sein Grundstück behalten."]);
      expect(changedLines({ id: "t:a", kind: "renamed", fromPlace: "Shop.Billing in Shop.Core" })[0]!.text).toBe("Sein Namespace oder Projekt wurde umbenannt: vorher in Shop.Billing in Shop.Core.");
      const weak = changedLines({ id: "t:a", kind: "moved", weak: true, fromPlace: "Shop.Tax in Shop.Core", lot: [0, 0, 1, 1], evidence: ["name", "file", "members"], doubts: ["size"] });
      expect(weak.map((l) => l.text)).toEqual([
        "Wahrscheinlich aus Shop.Tax in Shop.Core hierher verschoben.",
        "Er hat ein Grundstück in diesem Viertel bekommen; sein altes Grundstück ist jetzt frei.",
        "Eine Schätzung auf schwacher Grundlage: der Name, seine Datei und seine Member stimmen überein, mit Zweifeln. Bebauungsplan, Merkliste und Notizen sind ihr nicht gefolgt.",
      ]);
      expect(weak.map((l) => l.estimate === true)).toEqual([true, false, true]);
      expect(changedLines({ id: "t:a", kind: "renamed", weak: true, evidence: ["name"] })[2]!.text).toMatch(/: der Name stimmt überein\./);
      const changed = changedLines({ id: "t:a", kind: "changed", members: [1, 0], lines: [1200, 1300], fields: ["access", "memberAccess"], uses: [1, 2], usedBy: [3, 1] });
      expect(changed.map((l) => l.text)).toEqual([
        "Seit der letzten Analyse geändert.",
        "1 Member hinzugefügt.",
        "Zeilen: 1.200 → 1.300.",
        "Außerdem geändert: Zugriff und Zugriff der Member.",
        "Benutzt: 1 neue Beziehung zu einem anderen Typ, 2 weggefallen.",
        "Benutzt von: 3 Typen mehr benutzen ihn, 1 weniger.",
      ]);
      expect(changedLines({ id: "t:a", kind: "relations" })[0]!.text).toBe("Der Typ ist unverändert; seine Beziehungen zu anderen Typen haben sich geändert.");
    });
  });
});

describe("Changes in German: the lens", () => {
  const before = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
  const after = structuredClone(before);
  const line = after.types.find((t) => t.name === "Line")!.id;
  after.types = after.types.filter((t) => t.id !== line);
  after.edges = after.edges.filter((e) => e.from !== line && e.to !== line);
  if (after.members) after.members = after.members.filter((m) => m.type !== line);
  const service = after.types.find((t) => t.name === "InvoiceService")!;
  service.metrics = { ...service.metrics, loc: service.metrics.loc + 40 };
  const city = buildCity(after).city;
  const changes = cityChanges(compareModels(before, after), before, after, { since: "2026-11-26T10:00:00.000Z" });

  it("says since when in German, in the dative after „seit“", () => {
    withLocale("de", () => {
      expect(localTime("2026-11-26T10:05:00")).toBe("26.11.2026 10:05");
      expect(sinceWords(changes)).toMatch(/^der Analyse vom 26\.11\.2026 \d\d:00$/);
      expect(sinceWords(changes, true)).toMatch(/^deinem letzten Besuch \(26\.11\.2026 \d\d:00\)$/);
    });
    expect(localTime("2026-11-26T10:05:00")).toBe("2026-11-26 10:05");
  });

  it("writes legend, list, card, chips, switch and notes in German", () => {
    withLocale("de", () => {
      const legend = changesLegend(changes, false).map((i) => i.text);
      expect(legend).toContain("geändert (1)");
      expect(legend.some((t) => /^1 Typ verschwunden: nicht gezeichnet/.test(t))).toBe(true);
      expect(legend[legend.length - 1]).toMatch(/^gedimmt: unverändert (oder nur andere Beziehungen )?seit der Analyse vom /);
      const list = changesRows(city, changes)!;
      expect(list.title).toMatch(/^Seit der Analyse vom .+: 1 geändert, 1 entfernt$/);
      expect(list.columns.map((c) => c.label)).toEqual(["Name", "Änderung", "Vorher", "Was", "Wo", "Grundlage"]);
      expect(list.rows.map((r) => r.cells.change)).toEqual(["geändert", "entfernt"]);
      expect(list.rows[1]!.cells.what).toMatch(/^\d+ Zeilen$/);
      expect(list.rows[0]!.cells.basis).toBe("Tatsache");
      const node = list.rows[0]!.index!;
      expect(changesCard(city, node, changes)![0]!.text).toBe("Seit der letzten Analyse geändert.");
      expect(changesChips(null, false)[0]).toEqual({ text: "noch nichts zu vergleichen", title: "Die Linse braucht zwei Analysen desselben Modells: Mit der nächsten füllt sie sich" });
      expect(changesSwitches()[0]!.label).toBe("Nur Beziehungen");
      const choice = changesBasisChoice(DEFAULT, { available: false, pending: false, reason: "x", since: null });
      expect([choice.label, ...choice.options.map((o) => o.text)]).toEqual(["Seit", "letzter Analyse", "deinem letzten Besuch"]);
      expect(changesNotes(city, changes, false)[0]).toMatch(/^Seit der Analyse vom .+: 1 geändert, 1 entfernt\.$/);
      expect(changesNotes(city, null, true)).toEqual(["Der Server vergleicht diese Analyse mit der vorigen; die Linse füllt sich gleich."]);
      expect(memberChangeLines({ id: "t", kind: "changed", memberChanges: { added: ["A()", "B()", "C()", "D()", "E()", "F()"] } })).toEqual(["Neue Member: A(), B(), C(), D() und 2 weitere."]);
    });
  });

  it("writes the line of the window and the brownfields in German", () => {
    withLocale("de", () => {
      expect(changesLine({ since: "2026-11-26T09:05:00Z", types: 1, lines: [] })!.text).toBe("1 Änderung seit der letzten Analyse");
      const both = changesLine({ since: "x", types: 7, lines: ["7 types changed."] }, { since: "x", counts: { relations: 1 } })!;
      expect(both.text).toBe("7 Änderungen seit der letzten Analyse, dazu 1 nur mit Beziehungen");
      expect(both.short).toBe("7 Änderungen + 1 nur Beziehungen");
      expect(both.title).toBe("Geänderte, entfernte oder neue Typen seit der Analyse vom x. 1 weiterer Typ hat sich nur in seinen Beziehungen zu anderen Typen geändert (Linse Änderungen, Taste 9). Klicke für die Liste.");
      expect(both.lines).toEqual(["Seit der Analyse vom x:", "7 types changed."]);
      expect(changesLine({ since: "x", types: 0, lines: [] }, { since: "x", counts: { relations: 15 } })!.text).toBe("15 nur mit Beziehungen seit der letzten Analyse");
      const card = goneCard(gone({ lines: 1, candidates: ["t:b"] }), "2026-11-26T10:05:00", (id) => (id === "t:b" ? "Shop.Billing.Bill" : null));
      expect(card.kind).toBe("class · verschwunden seit der Analyse vom 26.11.2026 10:05");
      expect(card.lines.slice(1)).toEqual(["1 Zeile. Das Grundstück ist frei: Kies, bis dort etwas gebaut wird.", "Infrage kommen: Shop.Billing.Bill."]);
      expect(changeLotHover({ x: 0, z: 0, w: 1, d: 1, kind: "gone", gone: gone() }, () => "")).toBe("Hier stand Shop.Billing.Line: entfernt · klicken für mehr");
      expect(changeLotHover({ x: 0, z: 0, w: 1, d: 1, kind: "left", node: 3 }, () => "Invoice")).toBe("Hier stand Invoice: verschoben · klicken, um hinzugehen");
    });
  });
});

const DEFAULT = { relations: false };

describe("Construction in German", () => {
  const NOW = 1_800_000_000_000;
  const g = gridCity();
  const indexOf = (id: string) => {
    const i = g.city.strings.indexOf(id);
    return i >= 0 ? i : undefined;
  };
  const B = (k: number) => g.city.strings[g.buildings[0]![k]!]!;
  const D0 = g.city.strings[g.districts[0]!]!;
  const info = (more: Partial<ConstructionInfo> = {}): ConstructionInfo => ({ since: "commit", files: 0, types: [], districts: [], newFiles: [], summaryFrom: 10, ...more });
  const type = (id: string, change: ConstructionType["change"], at: number, more: Partial<ConstructionType> = {}): ConstructionType => ({ id, change, parts: [{ file: 0, change }], at, ...more });

  it("says times and lines in German, one and many", () => {
    withLocale("de", () => {
      expect(freshness(NOW, NOW)).toBe("gerade eben");
      expect(freshness(NOW - 60_000, NOW)).toBe("vor 1 Min.");
      expect(freshness(NOW - 5 * 60_000, NOW)).toBe("vor 5 Min.");
      expect(freshness(NOW - 3 * 3_600_000, NOW)).toBe("vor 3 Std.");
      expect(freshness(NOW - 3 * 86_400_000, NOW)).toBe("vor 3 Tagen");
      const part = (lines: [number, number][], inserted?: [number, number][]) => ({ file: 0, change: "modified" as const, lines, ...(inserted ? { inserted } : {}) });
      expect(constructionLinesL([part([[7, 7]])])).toBe("Zeile 7");
      expect(constructionLinesL([part([[33, 40]])])).toBe("Zeilen 33–40");
      expect(constructionLinesL([part([[1, 1], [3, 4], [6, 6], [9, 9]])])).toBe("Zeilen 1, 3–4, 6, …");
      expect(constructionLinesL([part([[1_200, 1_214]], [[1_042, 9]])])).toBe("Zeilen 1.200–1.214, 9 Zeilen nach Zeile 1.042 eingefügt");
      expect(constructionLinesL([part([], [[5, 1]])])).toBe("1 Zeile nach Zeile 5 eingefügt");
      expect(CONSTRUCTION_WORDS.file).toBe("Neue Dateien");
    });
    expect(freshness(NOW - 5 * 60_000, NOW)).toBe("5 min ago");
  });

  it("writes card, district, list, legend and word in German", () => {
    const i = info({
      files: 3,
      types: [type(B(0), "modified", NOW, { parts: [{ file: 0, change: "modified", lines: [[33, 40]] }] }), type(B(1), "added", NOW - 5), type(B(2), "deleted", NOW - 9)],
      districts: [{ id: D0, types: 12, newFiles: 1, buildings: 30, summary: true }],
      newFiles: [{ path: "src/New.cs", at: NOW, district: D0 }],
    });
    withLocale("de", () => {
      const card = constructionCardLines(i, B(0), ["src/BatchService.cs"], NOW)!;
      expect(card.map((l) => l.text)).toEqual(["Im Bau seit dem letzten Commit: Zeilen 33–40 in BatchService.cs, gerade eben", "Die gezeigte Analyse hat die Änderung noch nicht: Die Stadt zeigt den Code, wie er war.", "Arbeiter auf dem Baugerüst: in den letzten zwei Minuten geändert."]);
      expect(constructionCardLines(info({ ...i, since: "load", refused: { kind: "program", setting: "filter.x.clean" } }), B(2), null, NOW)![0]!.text).toBe("Gelöscht, seit das Modell geladen wurde: Datei 1 (gelöscht), gerade eben");
      expect(constructionCardLines(info({ ...i, since: "load", refused: { kind: "program", setting: "filter.x.clean" } }), B(2), null, NOW)!.at(-1)!.text).toMatch(/^Nach Dateizeit: Git wird hier nicht benutzt: .+\.$/);
      expect(districtCardLine(i, D0)!.map((l) => l.text)).toEqual([
        "Im Bau seit dem letzten Commit: 12 von 30 Gebäuden · 1 neue Datei, noch nicht analysiert",
        "Auf einem Schild zusammengefasst; die Baugerüste zeigen sich aus der Nähe, und die Liste in Orte nennt sie.",
      ]);
      const rows = constructionRows(g.city, i, indexOf, "all", NOW).rows;
      expect(rows.find((r) => r.kind === "file")!.detail).toMatch(/^neue Datei, noch nicht analysiert · in .+ · gerade eben$/);
      expect(rows.find((r) => r.kind === "new")!.detail).toBe("neu · gerade eben");
      expect(constructionSummary(i)).toBe("Seit dem letzten Commit: 3 Typen in 2 Dateien, 1 neue Datei noch nicht analysiert");
      expect(constructionLegend(i)!.text).toBe("im Bau seit dem letzten Commit (4)");
      expect(constructionWord(i, B(1))).toBe("neu, nicht committet");
      expect(constructionWord(i, B(0))).toBe("im Bau");
    });
  });
});

describe("Floors in German", () => {
  const member = (name: string, start: number, lines: number, more: Partial<Floor> = {}): Floor => ({ id: `m:${name}`, name, kind: "method", access: "public", file: 0, start, end: start + lines - 1, loc: lines, ...more });

  it("names a floor and a merged slab in German", () => {
    const stack = layoutFloors([member("Issue", 10, 24), member("Lost", 0, 1, { file: null, start: 0, end: -1 })]);
    withLocale("de", () => {
      expect(floorTitle(stack, 0, "T", { complexity: true })).toBe("Issue · Methode · public · 24 Zeilen · Komplexität nicht bekannt");
      expect(floorTitle(stack, 1, "T")).toBe("Lost · Methode · public · 1 Zeile · Stelle im Quelltext unbekannt");
      const many = layoutFloors(Array.from({ length: 200 }, (_, k) => member(`M${k}`, 10 + k * 3, 1)));
      const merged = many.slabs.findIndex((s) => s.members.length > 1);
      expect(floorTitle(many, merged, "T")).toMatch(/^M\d+ … M\d+ · \d+ Member · \d+ Zeilen$/);
    });
  });

  it("says the changes of the floors in German", () => {
    const fc = (over: Partial<FloorChanges> = {}): FloorChanges => ({ of: () => "added", added: false, weak: false, removed: ["Cancel(int)"], removedCount: 1, hashed: false, more: 0, unknown: false, ...over });
    const slab = (n: number) => ({ members: Array.from({ length: n }, (_, k) => member(`M${k}`, k, 1)) }) as never;
    withLocale("de", () => {
      expect(slabChangeWords(slab(1), fc())).toBe("neuer Member");
      expect(slabChangeWords(slab(2), fc({ weak: true }))).toBe("wahrscheinlich ein neuer Member darunter");
      expect(slabChangeWords(slab(1), fc({ of: () => "changed" }))).toBe("geändert (Zeilen oder Zugriff)");
      expect(removedText(fc())).toBe("1 Member entfernt: Cancel(int)");
      expect(removedText(fc({ removed: [], removedCount: 2, hashed: true }))).toBe("2 Member entfernt (keine Etage mehr)");
      expect(floorChangesLegend([slab(1)], fc({ more: 1500 })).map((i) => i.text)).toEqual(["Etage: neuer Member", "1 Member entfernt: Cancel(int)", "1.500 weitere geänderte Member nicht aufgeführt"]);
    });
  });
});

describe("the tables of changes, hotspots, chronicle, construction and floors", () => {
  it("say the same placeholders in both languages", async () => {
    await import("../src/app/hotspots.js");
    await import("../src/app/chronicle.js");
    const areas = ["lens.changes", "changes.lots", "changes-line", "construction", "floors", "floor-changes", "lens.hotspots", "chronicle"];
    for (const area of areas) {
      const table = allMessages().get(area);
      expect(table, area).toBeDefined();
      for (const [key, entry] of Object.entries(table!)) expect(placeholders(entry.de), `${area}.${key}`).toEqual(placeholders(entry.en));
    }
  });
});

describe("pseudo marks the words of core in the lens Changes", () => {
  it("marks the summary and the kinds", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(changesSummary(counts({ added: 2 }))).toBe("⁅2 new⁆");
      expect(CHANGE_WORDS_L.added).toBe("⁅new⁆");
    } finally {
      setLocale("en");
    }
  });
});
