import { describe, expect, it } from "vitest";
import { gitRefusalText, type ConstructionInfo, type ConstructionType } from "@codecivitas/core";
import {
  constructionCardLines,
  constructionCounts,
  constructionLegend,
  constructionRefusedText,
  constructionRows,
  constructionSites,
  constructionSummary,
  constructionWord,
  CONSTRUCTION_ROWS_MAX,
  districtCardLine,
  fileName,
  freshness,
  touchedSlabs,
} from "../src/app/construction.js";
import { constructionLinesL } from "../src/i18n/core/construction.js";
import { layoutFloors } from "../src/app/floors.js";
import type { Floor } from "../src/ui/code.js";
import { gridCity } from "./helpers.js";

const NOW = 1_800_000_000_000;
const g = gridCity();
/** In the grid city the ID of a node is its label. */
const indexOf = (id: string) => {
  const i = g.city.strings.indexOf(id);
  return i >= 0 ? i : undefined;
};
const B = (k: number) => g.city.strings[g.buildings[0]![k]!]!;
const D0 = g.city.strings[g.districts[0]!]!;

function info(more: Partial<ConstructionInfo> = {}): ConstructionInfo {
  return { since: "commit", files: 0, types: [], districts: [], newFiles: [], summaryFrom: 10, ...more };
}
const type = (id: string, change: ConstructionType["change"], at: number, more: Partial<ConstructionType> = {}): ConstructionType => ({ id, change, parts: [{ file: 0, change }], at, ...more });

describe("constructionSites", () => {
  it("null without a message, a full city, or anything under construction", () => {
    expect(constructionSites(g.city, null, indexOf)).toBeNull();
    expect(constructionSites(null, info({ types: [type(B(0), "modified", NOW)] }), indexOf)).toBeNull();
    expect(constructionSites({ ...g.city, stage: "pending" }, info({ types: [type(B(0), "modified", NOW)] }), indexOf)).toBeNull();
    expect(constructionSites(g.city, info(), indexOf)).toBeNull();
  });

  it("buildings with their kind and time; districts with the words of their sign and their pit", () => {
    const s = constructionSites(
      g.city,
      info({
        files: 3,
        types: [type(B(0), "modified", NOW, { analysed: true }), type(B(1), "added", NOW - 5), type(B(2), "deleted", NOW - 9), type("Nowhere", "modified", NOW), type(D0, "modified", NOW)],
        districts: [{ id: D0, types: 12, newFiles: 2, buildings: 30, summary: true }, { id: "Gone", types: 1, newFiles: 0, buildings: 1, summary: false }],
      }),
      indexOf,
    )!;
    expect(s.buildings).toEqual([
      { node: g.buildings[0]![0], kind: "renovation", at: NOW, analysed: true },
      { node: g.buildings[0]![1], kind: "new", at: NOW - 5 },
      { node: g.buildings[0]![2], kind: "demolition", at: NOW - 9 },
    ]);
    expect(s.districts).toEqual([{ node: g.districts[0], summary: true, newFiles: 2, text: "12 of 30 under construction", pitText: "2 new files" }]);
  });
});

describe("words", () => {
  it("freshness", () => {
    expect(freshness(NOW, NOW)).toBe("just now");
    expect(freshness(NOW - 44_000, NOW)).toBe("just now");
    expect(freshness(NOW - 60_000, NOW)).toBe("1 min ago");
    expect(freshness(NOW - 120_000, NOW)).toBe("2 min ago");
    expect(freshness(NOW - 3 * 3_600_000, NOW)).toBe("3 h ago");
    expect(freshness(NOW - 3 * 86_400_000, NOW)).toBe("3 days ago");
    expect(freshness(NOW + 5000, NOW)).toBe("just now");
  });

  it("the changed lines in core's words, with the lines inserted where the model has none, and fileName", () => {
    const part = (lines: [number, number][], inserted?: [number, number][]) => ({ file: 0, change: "modified" as const, lines, ...(inserted ? { inserted } : {}) });
    expect(constructionLinesL([part([[7, 7]])])).toBe("line 7");
    expect(constructionLinesL([part([[33, 40]])])).toBe("lines 33–40");
    expect(constructionLinesL([part([[1, 1], [3, 4], [9, 9], [12, 12], [20, 22]])])).toBe("lines 1, 3–4, 9, …");
    expect(constructionLinesL([part([[12, 14]], [[42, 9]])])).toBe("lines 12–14, 9 lines inserted after line 42");
    expect(constructionLinesL([part([], [[5, 1]])])).toBe("1 line inserted after line 5");
    expect(constructionLinesL([part([])])).toBe("");
    expect(fileName("src/Shop/Billing/BatchService.cs")).toBe("BatchService.cs");
    expect(fileName("src\\Shop\\X.cs")).toBe("X.cs");
  });
});

describe("constructionCardLines", () => {
  const files = ["src/Shop/BatchService.cs", "src/Shop/BatchService.Part.cs"];
  it("what changed where and how long ago, with the file name", () => {
    const t = type(B(0), "modified", NOW - 120_000, { parts: [{ file: 0, change: "modified", lines: [[33, 40]] }] });
    const lines = constructionCardLines(info({ types: [t] }), B(0), files, NOW)!;
    expect(lines[0]!.text).toBe("Under construction since the last commit: lines 33–40 in BatchService.cs, 2 min ago");
    expect(lines.slice(1).every((l) => l.detail)).toBe(true);
    expect(lines.some((l) => l.text.startsWith("Workers"))).toBe(false);
  });

  it("young: workers; analysed: the facade is finished; partial types name every part", () => {
    const t = type(B(0), "modified", NOW - 1000, { analysed: true, parts: [{ file: 0, change: "modified", lines: [[5, 5]] }, { file: 1, change: "modified" }] });
    const lines = constructionCardLines(info({ types: [t] }), B(0), files, NOW)!;
    expect(lines[0]!.text).toBe("Under construction since the last commit: line 5 in BatchService.cs; BatchService.Part.cs, outside a member or as a whole, just now");
    expect(lines.map((l) => l.text).join(" ")).toContain("new facade is finished");
    const young = constructionCardLines(info({ types: [{ ...t, analysed: undefined } as ConstructionType] }), B(0), files, NOW)!;
    expect(young.some((l) => l.text.startsWith("Workers"))).toBe(true);
  });

  it("new and deleted, without Git, and without the details yet", () => {
    expect(constructionCardLines(info({ types: [type(B(1), "added", NOW)] }), B(1), files, NOW)![0]!.text).toBe("New since the last commit, not committed yet: BatchService.cs (new), just now");
    expect(constructionCardLines(info({ types: [type(B(2), "deleted", NOW)] }), B(2), null, NOW)![0]!.text).toBe("Deleted since the last commit: file 1 (deleted), just now");
    expect(constructionCardLines(info({ since: "load", types: [type(B(0), "modified", NOW)] }), B(0), files, NOW)![0]!.text).toMatch(/^Changed since the model was loaded: /);
  });

  it("null for a building that is not under construction", () => {
    expect(constructionCardLines(info({ types: [type(B(0), "modified", NOW)] }), B(1), files, NOW)).toBeNull();
    expect(constructionCardLines(null, B(0), files, NOW)).toBeNull();
  });
});

describe("districtCardLine", () => {
  it("count of the district, and a word on the sign when summed up", () => {
    const lines = districtCardLine(info({ districts: [{ id: D0, types: 12, newFiles: 1, buildings: 30, summary: true }] }), D0)!;
    expect(lines[0]!.text).toBe("Under construction since the last commit: 12 of 30 buildings · 1 new file, not analysed yet");
    expect(lines[1]!.detail).toBe(true);
    expect(districtCardLine(info(), D0)).toBeNull();
  });
});

describe("the list in Places", () => {
  const msg = info({
    files: 4,
    types: [type(B(0), "modified", NOW - 3000, { parts: [{ file: 0, change: "modified", lines: [[8, 8]] }] }), type(B(1), "added", NOW - 1000), type(B(2), "deleted", NOW - 2000), type("t:Shop|Shop.Gone", "modified", NOW - 4000)],
    newFiles: [{ path: "src/Shop/Retry.cs", district: D0, at: NOW - 500 }],
    more: 7,
    moreNewFiles: 2,
  });

  it("most recent first, with the filter; the rest is counted", () => {
    const all = constructionRows(g.city, msg, indexOf, "all", NOW);
    expect(all.rows.map((r) => r.kind)).toEqual(["file", "new", "demolition", "renovation", "renovation"]);
    expect(all.rows[0]!.title).toBe("Retry.cs");
    expect(all.rows[0]!.index).toBe(g.districts[0]);
    expect(all.rows[0]!.detail).toBe(`new file, not analysed yet · in ${D0} · just now`);
    expect(all.rows[3]!.detail).toBe("line 8 · just now");
    expect(all.rows[4]!.title).toBe("Gone");
    expect(all.rows[4]!.index).toBeNull();
    expect(all.more).toBe(9);
    expect(constructionRows(g.city, msg, indexOf, "new", NOW).rows.map((r) => r.id)).toEqual([B(1)]);
    expect(constructionRows(g.city, msg, indexOf, "file", NOW).more).toBe(2);
    expect(constructionRows(g.city, msg, indexOf, "renovation", NOW).more).toBe(0);
  });

  it("at most CONSTRUCTION_ROWS_MAX rows", () => {
    const many = info({ types: Array.from({ length: 100 }, (_, k) => type(`T${k}`, "modified", NOW - k)) });
    const r = constructionRows(g.city, many, indexOf, "all", NOW);
    expect(r.rows).toHaveLength(CONSTRUCTION_ROWS_MAX);
    expect(r.more).toBe(100 - CONSTRUCTION_ROWS_MAX);
  });

  it("counts, head, legend and the word under the pointer", () => {
    expect(constructionCounts(msg)).toEqual({ all: 4 + 7 + 3, renovation: 2, new: 1, demolition: 1, file: 3 });
    expect(constructionSummary(msg)).toBe("Since the last commit: 11 types in 1 file, 3 new files not analysed yet");
    expect(constructionSummary(info())).toBeNull();
    expect(constructionLegend(msg)).toEqual({ swatch: "scaffold", text: "under construction since the last commit (14)" });
    expect(constructionLegend(info({ since: "load", types: [type(B(0), "modified", NOW)] }))!.text).toBe("under construction since loading (1)");
    expect(constructionLegend(info())).toBeNull();
    // A repository whose own configuration keeps Git from being called: legend, list and card say why, as look does.
    const refusal = { kind: "network" as const, setting: "remote.origin.url" };
    const refused = info({ since: "load", refused: refusal, types: [type(B(0), "modified", NOW)] });
    expect(constructionLegend(refused)!.text).toBe("under construction since loading, Git not used here (1)");
    expect(constructionRefusedText(refused)).toBe(`By file time: ${gitRefusalText(refusal)}.`);
    expect(constructionCardLines(refused, B(0), ["a/B.cs"], NOW)!.at(-1)).toEqual({ text: constructionRefusedText(refused), detail: true });
    expect(constructionRefusedText(info({ since: "load" }))).toBeNull();
    expect(constructionRefusedText(msg)).toBeNull();
    expect(constructionWord(msg, B(0))).toBe("under construction");
    expect(constructionWord(msg, B(1))).toBe("new, not committed");
    expect(constructionWord(msg, B(2))).toBe("file deleted");
    expect(constructionWord(msg, B(3))).toBeNull();
  });
});

describe("touchedSlabs", () => {
  const member = (name: string, file: number | null, start: number, lines: number): Floor => ({ id: `m:${name}`, name, kind: "method", access: "public", file, start, end: start + lines - 1, loc: lines });
  const stack = layoutFloors([member("A", 0, 10, 20), member("B", 0, 32, 20), member("C", 1, 5, 20)]);
  const slabOf = (name: string) => stack.slabs.findIndex((s) => s.members.some((m) => m.name === name));

  it("the floors whose members lie in a changed range of their file", () => {
    expect([...touchedSlabs(stack, [{ file: 0, change: "modified", lines: [[35, 36]] }])]).toEqual([slabOf("B")]);
    expect([...touchedSlabs(stack, [{ file: 0, change: "modified", lines: [[29, 33]] }])].sort()).toEqual([slabOf("A"), slabOf("B")].sort());
    expect(touchedSlabs(stack, [{ file: 0, change: "modified", lines: [[1, 3]] }]).size).toBe(0);
  });

  it("a part without ranges counts as a whole; nothing without parts or a stack", () => {
    expect([...touchedSlabs(stack, [{ file: 1, change: "added" }])]).toEqual([slabOf("C")]);
    expect(touchedSlabs(stack, []).size).toBe(0);
    expect(touchedSlabs(null, [{ file: 0, change: "modified" }]).size).toBe(0);
  });
});
