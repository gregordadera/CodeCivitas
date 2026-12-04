import { describe, expect, it } from "vitest";
import {
  chronicleOf,
  chronicleRenameBits,
  chronicleSummary,
  printOf,
  type ChronicleInfo,
  type ChronicleReport,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { mutate } from "../../core/test/compare-mutations.js";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import { chronicleRenameText, chronicleSummaryText } from "../src/i18n/core/chronicle.js";
import {
  ChronicleNotice,
  chronicleKindWord,
  chronicleSentence,
  chronicleTab,
  chronicleTypeBits,
  sectionLine,
  visitBasis,
  visitRow,
} from "../src/app/chronicle.js";

const SINCE = "2026-11-26T16:40:00.000Z";
const model = generateModel({ types: 600, seed: 3, members: true });
const real = chronicleOf(printOf(model), printOf(mutate(model, 51, 40).model), { since: SINCE });

/** A report with nothing in it but what `over` says, on the frame of a real one. */
function report(over: (r: ChronicleReport) => void): ChronicleReport {
  const r = structuredClone(real);
  for (const k of Object.keys(r.counts) as (keyof ChronicleReport["counts"])[]) r.counts[k] = 0;
  r.districts = { count: { renamed: 0, added: 0, removed: 0 }, renamed: [], added: [], removed: [] };
  r.cities = { renamed: [], added: [], removed: [] };
  r.regions = [];
  r.architecture = { layering: 0, projectCycles: 0, districtCycles: 0 };
  r.hot = [];
  r.hotCities = [];
  r.types = [];
  r.providerChanged = false;
  delete r.usage;
  delete r.brownfields;
  over(r);
  return r;
}

const info = (r: ChronicleReport, summary = chronicleSummary(r)): ChronicleInfo => ({ visit: "2026-11-27T06:00:00.000Z", since: SINCE, report: r, summary, visits: [] });

describe("the chronicle in German: the sentence of core", () => {
  it("reads exactly core's English by default", () => {
    expect(chronicleSummaryText(real)).toBe(chronicleSummary(real));
    const x = { from: "A", to: "B", id: "n:x", types: 12, within: 2 };
    expect(chronicleRenameText(x)).toBe(chronicleRenameBits(x));
  });

  it("counts types in German, one and many, the noun in the first part", () => {
    withLocale("de", () => {
      expect(chronicleSummaryText(report(() => {}))).toBe("nichts geändert");
      expect(chronicleSummaryText(report((r) => Object.assign(r.counts, { changed: 3, grown: 2, shrunk: 1, added: 1, removed: 2 })))).toBe("3 Typen geändert (2 gewachsen, 1 geschrumpft), 1 neu, 2 entfernt");
      expect(chronicleSummaryText(report((r) => Object.assign(r.counts, { added: 1, removed: 1 })))).toBe("1 neuer Typ, 1 entfernt");
      expect(chronicleSummaryText(report((r) => Object.assign(r.counts, { added: 4 })))).toBe("4 neue Typen");
      expect(chronicleSummaryText(report((r) => Object.assign(r.counts, { changed: 1 })))).toBe("1 Typ geändert");
      expect(chronicleSummaryText(report((r) => Object.assign(r.counts, { moved: 1200 })))).toBe("1.200 Typen verschoben");
    });
  });

  it("names places, groups, the architecture and the analyser in German", () => {
    const r = report((r) => {
      Object.assign(r.counts, { changed: 5, renamed: 1, reidentified: 2 });
      r.hot = [{ id: "n:a", name: "Shop.Billing in Shop.Core", types: 4 }];
      r.cities.renamed = [{ from: "Shop.Old", to: "Shop.New", id: "c:x", types: 3 }];
      r.cities.added = [{ id: "c:1", name: "A" }, { id: "c:2", name: "B" }];
      r.districts = { count: { renamed: 0, added: 2, removed: 1 }, renamed: [], added: [{ id: "d:1", name: "X" }, { id: "d:2", name: "Y" }], removed: [{ id: "d:3", name: "Z" }] };
      r.architecture = { layering: 1, projectCycles: 1, districtCycles: 1 };
      r.providerChanged = true;
      r.before.provider = "roslyn 1";
      r.after.provider = "roslyn 2";
    });
    withLocale("de", () => {
      expect(chronicleSummaryText(r)).toBe(
        "5 Typen geändert, 1 Typ umbenannt; am meisten in Shop.Billing in Shop.Core; Stadt Shop.Old heißt jetzt Shop.New, neue Städte A und B, 2 neue Viertel, Viertel Z verschwunden; 1 neue Abhängigkeit gegen die Schichten, 2 neue oder gewachsene Zyklen; 2 Typen haben eine neue ID mit demselben Namen (das Analysewerkzeug hat gewechselt, roslyn 1 → roslyn 2: manche Unterschiede können daher kommen)",
      );
      expect(chronicleRenameText({ from: "A", to: "B", id: "n:x", types: 1 })).toBe("1 Typ");
      expect(chronicleRenameText({ from: "A", to: "B", id: "n:x", types: 76, within: 5 })).toBe("mit 5 Namespaces darin, 76 Typen");
    });
  });

  it("says renamed districts in German", () => {
    const one = report((r) => {
      Object.assign(r.counts, { changed: 1 });
      r.districts = { count: { renamed: 1, added: 0, removed: 0 }, renamed: [{ from: "Shop.Billing in Shop.Core", to: "Shop.Invoicing in Shop.Core", id: "d:1", types: 4, namespaces: ["Shop.Billing", "Shop.Invoicing"] }], added: [], removed: [] };
    });
    withLocale("de", () => expect(chronicleSummaryText(one)).toBe("1 Typ geändert; Viertel Shop.Billing in Shop.Core heißt jetzt Shop.Invoicing"));
  });
});

describe("the chronicle in German: notice, tab and switch", () => {
  const r = report((r) => {
    Object.assign(r.counts, { changed: 2, added: 1, removed: 1, ambiguous: 1, weak: 1 });
    r.types = [{ id: "t:a", qualifiedName: "Shop.Billing.Invoice", kind: "changed", lines: [120, 180], members: [2, 1] }, { id: "t:b", qualifiedName: "Shop.Old", kind: "ambiguous", lines: [1, 1] }];
    r.cities.renamed = [{ from: "Shop.Old", to: "Shop.New", id: "c:x", types: 1 }];
  });
  const i = info(r);

  it("writes the sentence from the report, not the server's English", () => {
    expect(chronicleSentence(i)).toContain(chronicleSummary(r));
    withLocale("de", () => {
      expect(chronicleSentence(i)).toMatch(/^Seit deinem letzten Besuch \(26\.11\.2026 \d\d:40\): 2 Typen geändert, 1 neu, 1 entfernt; Stadt Shop\.Old heißt jetzt Shop\.New\.$/);
      const notice = new ChronicleNotice(null);
      notice.update(i);
      expect(notice.shown!.title).toBe("Seit deinem letzten Besuch");
      expect(notice.shown!.text).toBe("2 Typen geändert, 1 neu, 1 entfernt; Stadt Shop.Old heißt jetzt Shop.New.");
    });
  });

  it("writes the tab in German", () => {
    withLocale("de", () => {
      const tab = chronicleTab(i, () => true);
      expect(tab.heading).toMatch(/^Seit deinem letzten Besuch · 26\.11\.2026 \d\d:40$/);
      expect(tab.compared).toMatch(/^Verglichen: die Analyse vom .+ \([\d.]+ Typen\) mit der gezeigten \(.+, [\d.]+ Typen\)\.$/);
      expect(tab.notes).toEqual(["1 Zuordnung beruht auf schwacher Grundlage: eine Schätzung, keine Tatsache."]);
      expect(tab.sections.map((s) => s.title)).toEqual(["Zahlen", "Umbenannte Städte", "Typen"]);
      expect(tab.sections[0]!.rows.map((x) => x.text)).toEqual(["geändert", "neu", "entfernt"]);
      expect(tab.sections[0]!.rows[2]!.sub).toBe("1 könnte einer von mehreren neuen Typen sein");
      expect(sectionLine(tab.sections[1]!)).toBe("Umbenannte Städte: Shop.Old → Shop.New (1 Typ).");
      expect(tab.sections[2]!.rows.slice(0, 2).map((x) => x.sub)).toEqual(["geändert: Zeilen 120 → 180, 2 Member hinzugefügt, 1 Member entfernt", "verschwunden, mehrere kommen infrage: 1 Zeile"]);
      expect(tab.sections[2]!.rows[2]!.text).toBe("und 2 weitere");
      expect(chronicleKindWord({ id: "x", qualifiedName: "X", kind: "moved" })).toBe("verschoben");
      expect(chronicleTypeBits({ id: "x", qualifiedName: "X", kind: "renamed", from: "Y", weak: true })).toEqual(["vorher Y", "schwache Grundlage"]);
      expect(chronicleTab({ visit: "v", visits: [], missing: "first" }).stateText).toMatch(/^Das ist der erste aufgezeichnete Besuch/);
    });
    // The separator of renamed groups does not hang on the English title.
    expect(sectionLine(chronicleTab(i, () => true).sections[1]!)).toBe("Cities renamed: Shop.Old → Shop.New (1 type).");
  });

  it("writes the visits and the switch of the lens in German", () => {
    withLocale("de", () => {
      const row = visitRow({ start: "2026-11-26T08:10:00.000Z", end: "2026-11-26T09:40:00.000Z", analyzedAt: "", types: 5, since: "x", counts: { ...r.counts, changed: 3, added: 0, removed: 0 }, summary: "3 types changed" });
      expect(row.text).toMatch(/^26\.11\.2026 \d\d:10–\d\d:40$/);
      expect(row.sub).toBe("3 geändert");
      expect(row.title).toBeUndefined();
      expect(visitRow({ start: "", end: "2026-11-26T09:40:00.000Z", analyzedAt: "", types: 5 }).sub).toBe("erster Besuch");
      expect(visitBasis(i).reason).toMatch(/^Die Änderungen seit deinem letzten Besuch, der am 26\.11\.2026 \d\d:40 endete \(die Stadtchronik\)$/);
      expect(visitBasis(null).reason).toBe("Keine Chronik: Der Server führt die Besuche einer Solution, und keine ist geöffnet.");
      expect(visitBasis({ visit: "v", visits: [], missing: "unreadable" }).reason).toBe("Nicht verfügbar: die Aufzeichnung deines letzten Besuchs ließ sich nicht lesen; die Chronik beginnt mit diesem Besuch neu.");
    });
  });

  it("marks core's sentence in pseudo", () => {
    setLocale("en", { pseudo: true });
    try {
      expect(chronicleSummaryText(r)).toBe(`⁅${chronicleSummary(r)}⁆`);
    } finally {
      setLocale("en");
    }
  });
});
