import { describe, expect, it } from "vitest";
import {
  buildCity,
  chronicleBuiltBits,
  chronicleBuiltLine,
  chronicleBuiltTitle,
  chronicleLines,
  chronicleOf,
  chronicleSummary,
  printOf,
  type ChronicleInfo,
  type ChronicleReport,
  type CityPlan,
} from "@codecivitas/core";
import { makeModel, type TypeSpec } from "../../core/test/model-builder.js";
import { withLocale } from "../src/i18n/i18n.js";
import { builtTitle, chronicleTab, sectionLine } from "../src/app/chronicle.js";

// The tab Chronicle with the brownfields of the last visit that new buildings took: the words of
// `look`, in German too, and nothing without the city plan of the last visit.

const SINCE = "2026-12-01T16:40:00.000Z";
const info = (report: ChronicleReport): ChronicleInfo => ({ visit: "2026-12-02T06:00:00.000Z", since: SINCE, report, summary: chronicleSummary(report), visits: [] });
const type = (name: string, ns = "App.Catalog"): TypeSpec => ({ project: "App", ns, name, members: 5 });
const catalog = Array.from({ length: 14 }, (_, k) => type(`Type${String.fromCharCode(65 + k)}`));
const others = ["Order", "OrderLine", "Payment"].map((n) => type(n, "App.Orders"));
const model = (list: TypeSpec[]) => makeModel([{ name: "App" }], list);
const build = (list: TypeSpec[], plan: CityPlan | null) => buildCity(model(list), { plan });

/** Last visit: TypeC and TypeF went (two brownfields). Now: TypeBz and TypeEz took them, and OrderLine moved away. */
function visits(): { report: ChronicleReport; plain: ChronicleReport } {
  const base = build([...catalog, ...others], null);
  const last = [...catalog, ...others].filter((t) => t.name !== "TypeC" && t.name !== "TypeF");
  const seen = build(last, base.plan);
  const now = [...last, type("TypeBz"), type("TypeEz")];
  const next = build(now, seen.plan);
  const after = printOf(model(now), { plan: next.plan });
  return {
    report: chronicleOf(printOf(model(last), { plan: seen.plan }), after, { since: SINCE, plan: next.plan }),
    plain: chronicleOf(printOf(model(last)), after, { since: SINCE, plan: next.plan }),
  };
}

describe("brownfields built on in the tab Chronicle", () => {
  const { report, plain } = visits();

  it("says the same as look: the title, then each new building with its district", () => {
    expect(report.built?.count).toBe(2);
    const tab = chronicleTab(info(report), () => true);
    const look = chronicleLines(report);
    const section = tab.sections.find((s) => s.title.startsWith("Brownfields built on"))!;
    expect(section.title).toBe(chronicleBuiltTitle(report.built!));
    expect(look).toContain(chronicleBuiltLine(report.built!));
    expect(look.find((l) => l.startsWith(`${section.title}: `))).toBeDefined();
    report.built!.types.forEach((t, k) => {
      const row = section.rows[k]!;
      expect(row.sub).toBe(chronicleBuiltBits(t));
      expect(row.go).toBe(t.id);
      expect(look.join("\n")).toContain(`${t.qualifiedName} = ${t.id} (${chronicleBuiltBits(t)})`);
    });
    expect(sectionLine(section)).toBe("Brownfields built on (2 new buildings): TypeBz (App.Catalog in App), TypeEz (App.Catalog in App).");
    // Before the types, after the brownfields left free; not in the sentence.
    const titles = tab.sections.map((s) => s.title);
    expect(titles.indexOf(section.title)).toBe(titles.indexOf("Types") - 1);
    expect(tab.summary).not.toMatch(/brownfield/i);
  });

  it("shows nothing without the plan of the last visit", () => {
    expect(plain.built).toBeUndefined();
    const tab = chronicleTab(info(plain), () => true);
    expect(tab.sections.some((s) => s.title.startsWith("Brownfields built on"))).toBe(false);
  });

  it("speaks German", () => {
    withLocale("de", () => {
      const tab = chronicleTab(info(report), () => false);
      const section = tab.sections.find((s) => s.title.startsWith("Brachen bebaut"))!;
      expect(section.title).toBe("Brachen bebaut (2 neue Gebäude)");
      expect(section.rows.every((r) => r.go === undefined)).toBe(true);
      expect(builtTitle({ count: 1, moved: 1, types: [] })).toBe("Brachen bebaut (1 neues Gebäude, 1 davon durch einen hierher verschobenen Typ)");
      expect(builtTitle({ count: 3, moved: 2, types: [] })).toBe("Brachen bebaut (3 neue Gebäude, 2 davon durch hierher verschobene Typen)");
      const moved = chronicleTab(info({ ...report, built: { count: 1, moved: 1, types: [{ ...report.built!.types[0]!, moved: true }] } }), () => true);
      expect(moved.sections.find((s) => s.title.startsWith("Brachen bebaut"))!.rows[0]!.sub).toBe("App.Catalog in App, hierher verschoben");
    });
    expect(builtTitle({ count: 1, moved: 1, types: [] })).toBe(chronicleBuiltTitle({ count: 1, moved: 1, types: [] }));
    expect(builtTitle({ count: 4, moved: 2, types: [] })).toBe(chronicleBuiltTitle({ count: 4, moved: 2, types: [] }));
  });
});
