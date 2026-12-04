import { describe, expect, it } from "vitest";
import {
  chronicleBrownfieldLine,
  chronicleLines,
  chronicleOf,
  chronicleSummary,
  chronicleUseBits,
  printOf,
  type ChronicleInfo,
  type ChronicleReport,
  type Model,
} from "@codecivitas/core";
import { generateModel } from "../../sample/src/generator.js";
import { withLocale } from "../src/i18n/i18n.js";
import { chronicleSummaryText } from "../src/i18n/core/chronicle.js";
import {
  brownfieldsTitle,
  chronicleHasNews,
  chronicleTab,
  chronicleUseWords,
  sectionLine,
} from "../src/app/chronicle.js";

// The tab Chronicle of the panel Upkeep with the state of use and the brownfields: the same words as
// `look`, in German too, and nothing about use where an analysis had none.

const SINCE = "2026-12-01T16:40:00.000Z";
const info = (report: ChronicleReport): ChronicleInfo => ({ visit: "2026-12-02T06:00:00.000Z", since: SINCE, report, summary: chronicleSummary(report), visits: [] });

/** A generated model and the next analysis: a few types go, a few members and types change their use. */
function pair(): { before: Model; after: Model } {
  const before = generateModel({ types: 500, seed: 21, members: true });
  const after = structuredClone(before);
  const gone = new Set(after.types.filter((t, i) => i % 50 === 7 && t.outer === null).map((t) => t.id));
  after.types = after.types.filter((t) => !gone.has(t.id));
  after.edges = after.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
  after.members = after.members!.filter((m) => !gone.has(m.type));
  if (after.memberEdges) {
    const left = new Set(after.members.map((m) => m.id));
    after.memberEdges = after.memberEdges.filter((e) => left.has(e.from) && left.has(e.to));
  }
  // Members of used, judged types: some lose their last user, one is used again.
  const judged = new Set(after.projects.filter((p) => !p.isTest && p.outputKind !== "test").map((p) => p.id));
  const usedType = new Set(after.types.filter((t) => !t.usage && judged.has(t.project) && !t.generated).map((t) => t.id));
  const members = after.members.filter((m) => usedType.has(m.type) && !m.usage && !m.enumMember && !m.implicit && !m.primary);
  for (const m of members.slice(0, 5)) m.usage = { state: "unused", confidence: "likely", reasons: ["noReferences"], depth: 0 };
  members[5]!.usage = { state: "testsOnly", confidence: "likely", reasons: ["testsOnly"] };
  const candidate = after.members.find((m) => usedType.has(m.type) && m.usage?.state === "unused" && !members.slice(0, 5).includes(m));
  if (candidate) delete candidate.usage;
  return { before, after };
}

describe("the state of use and the brownfields in the tab Chronicle", () => {
  const { before, after } = pair();
  const report = chronicleOf(printOf(before), printOf(after), { since: SINCE });

  it("says the same as look: the state of use, the types whose use changed, the brownfields", () => {
    expect(report.usage!.members!.unused + report.usage!.members!.testsOnly).toBe(6);
    expect(report.brownfields!.left).toBeGreaterThan(0);
    const tab = chronicleTab(info(report), () => true);
    const look = chronicleLines(report);
    const use = tab.sections.find((s) => s.title === "State of use")!;
    expect(look).toContain(sectionLine(use));
    expect(use.rows.every((r) => r.lens === "unused")).toBe(true);
    const brown = tab.sections.find((s) => s.title.startsWith("Brownfields"))!;
    expect(sectionLine(brown)).toBe(chronicleBrownfieldLine(report.brownfields!));
    expect(look).toContain(sectionLine(brown));
    // The types whose use changed: the words of look, the building to fly to.
    const list = tab.sections.find((s) => s.title === "Use changed")!;
    report.usage!.list.forEach((t, k) => {
      expect(list.rows[k]!.sub).toBe(chronicleUseBits(t));
      expect(list.rows[k]!.go).toBe(t.id);
      expect(look).toContain(`- ${t.qualifiedName} = ${t.id} (${chronicleUseWords(t)})`);
    });
    // Sections in the order of look: the state of use and the brownfields after the groups, before the types.
    const titles = tab.sections.map((s) => s.title);
    expect(titles.indexOf("State of use")).toBeLessThan(titles.indexOf("Types"));
    expect(titles.indexOf(brown.title)).toBe(titles.indexOf("Types") - 1);
    expect(tab.summary).toMatch(/members? no longer used/);
  });

  it("is news on its own: a change of use without any other change shows the notice", () => {
    const quiet = structuredClone(report);
    for (const k of Object.keys(quiet.counts) as (keyof ChronicleReport["counts"])[]) quiet.counts[k] = 0;
    quiet.districts = { count: { renamed: 0, added: 0, removed: 0 }, renamed: [], added: [], removed: [] };
    quiet.cities = { renamed: [], added: [], removed: [] };
    quiet.regions = [];
    quiet.architecture = { layering: 0, projectCycles: 0, districtCycles: 0 };
    delete quiet.brownfields;
    expect(chronicleHasNews(quiet)).toBe(true);
    expect(chronicleSummary(quiet)).toBe(`no type changed in itself; ${chronicleSummary(report).split("; ").at(-1)}`);
    quiet.usage = { types: { unused: 0, testsOnly: 0, used: 0 }, members: { unused: 0, testsOnly: 0, used: 0 }, list: [], count: 0 };
    expect(chronicleHasNews(quiet)).toBe(false);
  });

  it("shows nothing about use when an analysis had none", () => {
    const bare = structuredClone(after);
    delete bare.analyses!.usage;
    const r = chronicleOf(printOf(before), printOf(bare), { since: SINCE });
    expect(r.usage).toBeUndefined();
    const tab = chronicleTab(info(r), () => true);
    expect(tab.sections.map((s) => s.title)).not.toContain("State of use");
    expect(tab.sections.map((s) => s.title)).not.toContain("Use changed");
    expect(tab.summary).not.toMatch(/used/);
  });

  it("speaks German", () => {
    withLocale("de", () => {
      const tab = chronicleTab(info(report), () => true);
      const use = tab.sections.find((s) => s.title === "Nutzung")!;
      expect(use.rows[0]!.text).toBe("nicht mehr benutzt");
      expect(use.rows[0]!.sub).toMatch(/^\d+ Member, 1 nur in Tests$|^\d+ Typen? und \d+ Member, 1 nur in Tests$/);
      expect(tab.sections.some((s) => s.title === "Nutzung geändert")).toBe(true);
      const b = report.brownfields!;
      expect(brownfieldsTitle(b)).toBe(`Brachen (${b.left} ${b.left === 1 ? "Grundstück" : "Grundstücke"} frei geworden${b.moved > 0 ? `, ${b.moved} davon durch ${b.moved === 1 ? "einen verschobenen Typ" : "verschobene Typen"}` : ""})`);
      expect(chronicleSummaryText(report)).toMatch(/; (\d+ Typen? und )?\d+ Member nicht mehr benutzt(, .+ jetzt benutzt)?$/);
      expect(chronicleUseWords({ id: "t", qualifiedName: "T", members: [2, 1] })).toBe("2 Member nicht mehr benutzt, 1 jetzt benutzt");
      expect(chronicleUseWords({ id: "t", qualifiedName: "T", type: "testsOnly" })).toBe("jetzt nur von Tests benutzt");
    });
    expect(chronicleUseWords({ id: "t", qualifiedName: "T", members: [1, 0] })).toBe("1 member no longer used");
    expect(chronicleUseWords({ id: "t", qualifiedName: "T", members: [0, 3] })).toBe("3 members now used");
  });
});
