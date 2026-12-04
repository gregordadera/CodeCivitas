import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCity, CONSTRUCTION_SUMMARY_FROM, constructionLinesText, NodeKind, type Model } from "@codecivitas/core";
import {
  hitSpans,
  mapConstruction,
  mergeRanges,
  parseDiff,
  parseStatus,
  SourceIndex,
  type FileChange,
} from "../src/construction.js";
import { constructionLook } from "../src/construction-look.js";
import { findRepo, gitChanges } from "../src/source-git.js";
import { isIgnored } from "../src/source-watch.js";
import { shopModel } from "./fixtures.js";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const LINE = "t:Shop.Core|Shop.Billing.InvoiceService.Line";
const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";

function indexOf(model: Model): SourceIndex {
  const { city } = buildCity(model);
  const nodeOf = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) nodeOf.set(city.strings[city.idRef[i]!]!, i);
  return new SourceIndex(model, city, nodeOf);
}

describe("git status", () => {
  it("reads porcelain v1 -z and keeps the solution directory only", () => {
    const text = [" M sln/src/A.cs", "?? sln/src/New.cs", " D sln/src/Gone.cs", "A  sln/src/Staged.cs", "MM sln/src/Both.cs", "D  sln/src/Removed.cs", " M other/B.cs", "R  sln/x.cs", "sln/y.cs", ""].join("\0");
    const s = parseStatus(text, "sln/");
    expect([...s]).toEqual([
      ["src/A.cs", "modified"],
      ["src/New.cs", "added"],
      ["src/Gone.cs", "deleted"],
      ["src/Staged.cs", "added"],
      ["src/Both.cs", "modified"],
      ["src/Removed.cs", "deleted"],
      ["x.cs", "modified"],
    ]);
  });

  it("takes paths with spaces and umlauts as they are", () => {
    const s = parseStatus(" M src/Mein Ordner/Größe.cs\0", "");
    expect(s.get("src/Mein Ordner/Größe.cs")).toBe("modified");
  });
});

describe("git diff -U0", () => {
  it("keeps the hunk headers and counts content lines off, even ones that look like headers", () => {
    const diff = [
      "diff --git a/src/A.cs b/src/A.cs",
      "index 1111111..2222222 100644",
      "--- a/src/A.cs",
      "+++ b/src/A.cs",
      "@@ -10,2 +10,3 @@ class A",
      "-old",
      "-old",
      "+++ b/not/a/header.cs",
      "+@@ -1 +1 @@",
      "+new",
      "@@ -40,0 +41,2 @@",
      "+added",
      "+added",
      "@@ -60,3 +62,0 @@",
      "-gone",
      "-gone",
      "-gone",
      "\\ No newline at end of file",
      "diff --git a/src/B.cs b/src/B.cs",
      "--- a/src/B.cs",
      "+++ b/src/B.cs",
      "@@ -5 +5 @@",
      "-x",
      "+y",
      "diff --git a/img.png b/img.png",
      "Binary files a/img.png and b/img.png differ",
      "",
    ].join("\r\n");
    const files = parseDiff(diff);
    expect([...files.keys()]).toEqual(["src/A.cs", "src/B.cs", "img.png"]);
    expect(files.get("src/A.cs")).toEqual({
      old: [{ start: 10, end: 11 }, { start: 40, end: 41, gap: true }, { start: 60, end: 62 }],
      new: [{ start: 10, end: 12 }, { start: 41, end: 42 }, { start: 62, end: 63, gap: true }],
    });
    expect(files.get("src/B.cs")).toEqual({ old: [{ start: 5, end: 5 }], new: [{ start: 5, end: 5 }] });
    expect(files.get("img.png")?.whole).toBe(true);
  });

  it("reads quoted paths and output split across chunks", () => {
    const text = 'diff --git "a/src/\\303\\244.cs" "b/src/\\303\\244.cs"\n--- "a/src/\\303\\244.cs"\n+++ "b/src/\\303\\244.cs"\n@@ -3 +3 @@\n-a\n+b\n';
    const files = parseDiff(text);
    expect(files.get("src/ä.cs")?.new).toEqual([{ start: 3, end: 3 }]);
  });

  it("reads a path with a space, which Git ends with a tab", () => {
    const text = "diff --git a/src/My Class.cs b/src/My Class.cs\nindex 1..2 100644\n--- a/src/My Class.cs\t\n+++ b/src/My Class.cs\t\n@@ -4 +4,2 @@\n-a\n+b\n+c\n";
    const files = parseDiff(text);
    expect([...files.keys()]).toEqual(["src/My Class.cs"]);
    expect(files.get("src/My Class.cs")?.new).toEqual([{ start: 4, end: 5 }]);
  });

  it.skipIf(!hasGit)("reads the lines of a file with a space in its name from a real repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-diff-space-"));
    try {
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "My Class.cs"), "a\nb\nc\nd\n");
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: dir, stdio: "ignore" });
      git("init", "-q");
      git("add", "-A");
      git("commit", "-q", "-m", "one");
      writeFileSync(join(dir, "src", "My Class.cs"), "a\nb\nC\nd\n");
      const repo = (await findRepo("git", dir, 20_000))!;
      const { status, hunks } = await gitChanges(repo, null, 20_000);
      expect(status.get("src/My Class.cs")).toBe("modified");
      expect(hunks.get("src/My Class.cs")?.new).toEqual([{ start: 3, end: 3 }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("which types a change hits", () => {
  const spans = [
    { type: 0, file: 0, start: 12, end: 310 },
    { type: 1, file: 0, start: 290, end: 300 },
    { type: 2, file: 0, start: 320, end: 400 },
  ];
  it("a line inside a nested type counts for the nested type only", () => {
    expect(hitSpans(spans, { start: 295, end: 296 }).map((s) => s.type)).toEqual([1]);
  });
  it("a range over the outer type's own lines counts for both", () => {
    expect(hitSpans(spans, { start: 280, end: 295 }).map((s) => s.type)).toEqual([0, 1]);
  });
  it("lines between two types hit none; a gap hits the type around it, else the one before", () => {
    expect(hitSpans(spans, { start: 312, end: 315 })).toEqual([]);
    expect(hitSpans(spans, { start: 100, end: 101, gap: true }).map((s) => s.type)).toEqual([0]);
    expect(hitSpans(spans, { start: 310, end: 311, gap: true }).map((s) => s.type)).toEqual([0]);
    expect(hitSpans(spans, { start: 319, end: 320, gap: true }).map((s) => s.type)).toEqual([2]);
  });
  it("joins ranges", () => {
    expect(mergeRanges([[5, 7], [1, 2], [3, 4], [10, 9]])).toEqual([[1, 7], [9, 10]]);
  });
});

describe("mapping changes to the city", () => {
  const model = shopModel();
  const index = indexOf(model);
  const at = 1_000;
  const options = { since: "commit" as const, modelTime: 500 };

  it("narrows a file with two types to the one whose lines changed", () => {
    const hunks = { old: [{ start: 295, end: 295 }], new: [{ start: 295, end: 295 }] };
    const info = mapConstruction(index, [{ path: "src/Shop.Core/Billing/InvoiceService.cs", change: "modified", hunks, at }], options);
    const ids = info.types.map((t) => t.id);
    // The nested type is a building of its own or counts for its outer type; never both from one line.
    const nestedIsBuilding = index.buildingOf(model.types.findIndex((t) => t.id === LINE)) !== index.buildingOf(0);
    expect(ids).toEqual([nestedIsBuilding ? LINE : SERVICE]);
    expect(info.types[0]!.parts[0]!.lines).toEqual([[295, 295]]);
    expect(info.files).toBe(1);
  });

  it("a change outside every type (usings) counts for all types of the file", () => {
    const hunks = { old: [{ start: 1, end: 1 }], new: [{ start: 1, end: 1 }] };
    const info = mapConstruction(index, [{ path: "src/Shop.Core/Billing/Invoice.cs", change: "modified", hunks, at }], options);
    expect(info.types.map((t) => t.id)).toEqual([INVOICE]);
    expect(info.types[0]!.parts).toEqual([{ file: 0, change: "modified" }]);
  });

  it("every part of a partial type counts, once per type", () => {
    const changes: FileChange[] = [
      { path: "src/Shop.Core/Billing/InvoiceService.Export.cs", change: "modified", at },
      { path: "src/Shop.Core/Billing/InvoiceService.cs", change: "modified", hunks: { old: [{ start: 20, end: 22 }], new: [{ start: 20, end: 22 }] }, at: at + 5 },
    ];
    const info = mapConstruction(index, changes, options);
    const service = info.types.find((t) => t.id === SERVICE)!;
    expect(service.parts).toEqual([
      { file: 0, change: "modified", lines: [[20, 22]] },
      { file: 1, change: "modified" },
    ]);
    expect(service.at).toBe(at + 5);
    expect(service.change).toBe("modified");
  });

  it("names the kind: new, deleted, and whether the analysis has it", () => {
    const info = mapConstruction(
      index,
      [
        { path: "src/Shop.Core/Billing/Invoice.cs", change: "added", at: 100 },
        { path: "src/Shop.Core/Tax/RateProvider.cs", change: "deleted", at: 2_000 },
      ],
      options,
    );
    const byId = new Map(info.types.map((t) => [t.id, t]));
    expect(byId.get(INVOICE)).toMatchObject({ change: "added", analysed: true });
    expect(byId.get("t:Shop.Core|Shop.Tax.RateProvider<TRegion>")).toMatchObject({ change: "deleted" });
    expect(byId.get("t:Shop.Core|Shop.Tax.RateProvider<TRegion>")!.analysed).toBeUndefined();
    // The most recent first.
    expect(info.types[0]!.id).toBe("t:Shop.Core|Shop.Tax.RateProvider<TRegion>");
  });

  it("lines inserted after the analysis name their place in the lines of the model, not lines it does not have", () => {
    // 30 lines added near the top of Invoice.cs: in the committed lines it is a gap after line 2, on disk lines 3–32.
    const hunks = { old: [{ start: 2, end: 3, gap: true as const }], new: [{ start: 3, end: 32 }] };
    const newer = mapConstruction(index, [{ path: "src/Shop.Core/Billing/Invoice.cs", change: "modified", hunks, at }], options);
    expect(newer.types[0]!.parts[0]!.lines).toBeUndefined();
    expect(newer.types[0]!.parts[0]!.inserted).toEqual([[2, 30]]);
    expect(constructionLinesText(newer.types[0]!.parts)).toBe("30 lines inserted after line 2");
    // The analysis has the file as it is now: the new lines are lines of the model.
    const older = mapConstruction(index, [{ path: "src/Shop.Core/Billing/Invoice.cs", change: "modified", hunks, at: 100 }], options);
    expect(older.types[0]!.analysed).toBe(true);
    expect(older.types[0]!.parts[0]!.lines).toEqual([[3, 32]]);
    expect(older.types[0]!.parts[0]!.inserted).toBeUndefined();
  });

  it("a changed line and an insertion in one file after the analysis: the changed lines on both sides, the insertion by its place", () => {
    const hunks = {
      old: [{ start: 5, end: 6 }, { start: 20, end: 21, gap: true as const }],
      new: [{ start: 5, end: 6 }, { start: 21, end: 29 }],
    };
    const info = mapConstruction(index, [{ path: "src/Shop.Core/Billing/Invoice.cs", change: "modified", hunks, at }], options);
    const part = info.types[0]!.parts[0]!;
    expect(part.lines).toEqual([[5, 6]]);
    expect(part.inserted).toEqual([[20, 9]]);
    expect(constructionLinesText([part])).toBe("lines 5–6, 9 lines inserted after line 20");
  });

  it("a new source file without a type is placed by its folder; other files are no sources", () => {
    const info = mapConstruction(
      index,
      [
        { path: "src/Shop.Core/Billing/Refund.cs", change: "added", at },
        { path: "src/Shop.Core/Billing/notes.txt", change: "added", at },
        { path: "Elsewhere.cs", change: "added", at },
        { path: "src/Shop.Core/Billing/Old.cs", change: "deleted", at },
      ],
      options,
    );
    expect(info.files).toBe(2);
    expect(info.newFiles.map((f) => f.path)).toEqual(["Elsewhere.cs", "src/Shop.Core/Billing/Refund.cs"]);
    const refund = info.newFiles.find((f) => f.path.endsWith("Refund.cs"))!;
    expect(refund.district).toBeDefined();
    expect(info.newFiles.find((f) => f.path === "Elsewhere.cs")!.district).toBeUndefined();
    expect(info.districts).toEqual([{ id: refund.district, types: 0, newFiles: 1, buildings: expect.any(Number), summary: false }]);
  });

  it("summarizes a district from CONSTRUCTION_SUMMARY_FROM on", () => {
    const m = shopModel();
    // Many classes in one file and folder, as a format run over a namespace would touch them.
    for (let k = 0; k < CONSTRUCTION_SUMMARY_FROM + 2; k++) {
      m.types.push({ ...structuredClone(m.types[3]!), id: `t:Shop.Core|Shop.Billing.Extra${k}`, name: `Extra${k}`, qualifiedName: `Shop.Billing.Extra${k}`, files: [{ path: `src/Shop.Core/Billing/Extra${k}.cs`, start: 1, end: 10 }] });
    }
    const idx = indexOf(m);
    const changes: FileChange[] = m.types.filter((t) => t.name.startsWith("Extra")).map((t) => ({ path: t.files[0]!.path, change: "modified", at }));
    const info = mapConstruction(idx, changes, options);
    expect(info.types).toHaveLength(CONSTRUCTION_SUMMARY_FROM + 2);
    expect(info.districts).toHaveLength(1);
    expect(info.districts[0]).toMatchObject({ types: CONSTRUCTION_SUMMARY_FROM + 2, summary: true });
    const district = info.districts[0]!.id;
    expect(idx.city.kind[[...Array(idx.city.nodeCount).keys()].find((i) => idx.city.strings[idx.city.idRef[i]!] === district)!]).toBe(NodeKind.District);
    const look = constructionLook(info, (id) => id.split(/[.|:]/).pop()!, at + 3_000);
    expect(look[0]).toBe(`Under construction since the last commit: ${CONSTRUCTION_SUMMARY_FROM + 2} types in ${CONSTRUCTION_SUMMARY_FROM + 2} files.`);
    expect(look[1]).toMatch(/^Most recent: Extra\d+ = t:Shop\.Core\|Shop\.Billing\.Extra\d+ \(modified, 3 s ago\);/);
    expect(look[1]).toMatch(/and 6 more\.$/);
    expect(look[2]).toMatch(/^Shown as one site per district \(from 10 on\): Billing \(12 of \d+ buildings\)\.$/);
  });

  it("look says nothing when nothing is under construction, and names the way without Git", () => {
    expect(constructionLook(mapConstruction(index, [], options), (id) => id)).toEqual([]);
    const info = mapConstruction(index, [{ path: "src/Shop.Core/Billing/Invoice.cs", change: "modified", at }], { since: "load", baseline: 10, modelTime: 0 });
    expect(info.baseline).toBe(10);
    const look = constructionLook(info, () => "Invoice", at);
    expect(look[0]).toBe("Under construction since the model was loaded (no Git repository, by file time): 1 type in 1 file.");
    expect(look.join("\n")).not.toMatch(/Claude/);
  });

  it("look shows control characters in the name of a new file as ?, never as a line of its own", () => {
    const info = mapConstruction(index, [{ path: "src/Shop.Core/Billing/Evil\nUnder construction: none.cs", change: "added", at }], options);
    const look = constructionLook(info, (id) => id, at);
    expect(look.join("\n")).toContain("Evil?Under construction: none.cs");
    for (const line of look) expect(line).not.toMatch(/[\u0000-\u001f]/);
  });
});

describe("ignored folders", () => {
  it("bin, obj, .git, node_modules and .vs, in any case and either slash", () => {
    expect(isIgnored("src/App/bin/Debug/x.cs")).toBe(true);
    expect(isIgnored("src\\App\\OBJ\\x.cs")).toBe(true);
    expect(isIgnored(".git/index")).toBe(true);
    expect(isIgnored("web/node_modules/a.cs")).toBe(true);
    expect(isIgnored(".vs/App/v17/.suo")).toBe(true);
    expect(isIgnored("src/Binder/x.cs")).toBe(false);
  });
});
