// Runtime calls of a provider laid onto the model: places, Git hunks, names to IDs, the answers of
// get_diagnostics, review_context, find_usages and evaluate_change_set, and a proposal as a change set.
import { describe, expect, it } from "vitest";
import {
  MODEL_SCHEMA,
  PlaceIndex,
  SymbolNames,
  anchored,
  changedSymbols,
  clipText,
  diagnosticsOnModel,
  parseUnifiedDiff,
  proposalChangeSet,
  readChangeSetAnswer,
  readDiagnosticsAnswer,
  readReviewAnswer,
  readUsagesAnswer,
  reviewRequestFor,
  solutionDirOf,
  splitLocation,
  type Member,
  type Model,
  type TypeNode,
} from "@codecivitas/core";

const FILES: Record<string, string> = {
  "Shop.Core/Palette.A.cs": [
    "namespace Shop.Core",
    "{",
    "    public partial class Palette",
    "    {",
    "        /// <summary>Counts.</summary>",
    "        public int Count() { return 0; }",
    "        public int Count(int x) { return x; }",
    "",
    "        public class Inner",
    "        {",
    "            public void Go() { }",
    "        }",
    "    }",
    "}",
    "",
  ].join("\r\n"),
  "Shop.Core/Palette.B.cs": ["namespace Shop.Core", "{", "    public partial class Palette", "    {", "        private int _size = 1;", "        public int Size() { return _size; }", "    }", "}", ""].join("\n"),
  "Shop.App/Palette.cs": ["namespace Shop.App", "{", "    public class Palette", "    {", "        public Palette() { }", "        public int Count() { return 2; }", "    }", "}", ""].join("\n"),
  "Shop.App/Mixer.cs": ["using Shop.Core;", "", "namespace Shop.App", "{", "    public class Mixer", "    {", "        public int Mix(int a)", "        {", "            return a;", "        }", "    }", "}", ""].join("\n"),
};

const T = {
  palette: "t:Shop.Core|Shop.Core.Palette",
  inner: "t:Shop.Core|Shop.Core.Palette.Inner",
  appPalette: "t:Shop.App|Shop.App.Palette",
  mixer: "t:Shop.App|Shop.App.Mixer",
};
const M = {
  count: "m:Shop.Core|Shop.Core.Palette.Count()",
  countInt: "m:Shop.Core|Shop.Core.Palette.Count(int)",
  size: "m:Shop.Core|Shop.Core.Palette.Size()",
  go: "m:Shop.Core|Shop.Core.Palette.Inner.Go()",
  appCtor: "m:Shop.App|Shop.App.Palette.Palette()",
  appCount: "m:Shop.App|Shop.App.Palette.Count()",
  mix: "m:Shop.App|Shop.App.Mixer.Mix(int)",
};

function type(id: string, project: string, ns: string, name: string, files: TypeNode["files"], outer: string | null = null): TypeNode {
  const qualifiedName = outer ? `${ns}.Palette.${name}` : `${ns}.${name}`;
  return { id, project: `p:${project}`, ns, name, qualifiedName, kind: "class", access: "public", outer, generated: false, files, metrics: { loc: 10, members: 2 } };
}
function member(id: string, typeId: string, name: string, file: number, start: number, end: number, kind: Member["kind"] = "method"): Member {
  return { id, type: typeId, name, kind, access: "public", file, start, end, loc: end - start + 1 };
}

function shop(): Model {
  return {
    schema: MODEL_SCHEMA,
    source: { provider: "test", solution: "C:/src/Shop/Shop.sln" },
    projects: [
      { id: "p:Shop.Core", name: "Shop.Core", path: "Shop.Core/Shop.Core.csproj", folder: null, isTest: false, analyzed: true },
      { id: "p:Shop.App", name: "Shop.App", path: "Shop.App/Shop.App.csproj", folder: null, isTest: false, analyzed: true },
    ],
    types: [
      type(T.palette, "Shop.Core", "Shop.Core", "Palette", [
        { path: "Shop.Core/Palette.A.cs", start: 3, end: 13 },
        { path: "Shop.Core/Palette.B.cs", start: 3, end: 7 },
      ]),
      type(T.inner, "Shop.Core", "Shop.Core", "Inner", [{ path: "Shop.Core/Palette.A.cs", start: 9, end: 12 }], T.palette),
      type(T.appPalette, "Shop.App", "Shop.App", "Palette", [{ path: "Shop.App/Palette.cs", start: 3, end: 7 }]),
      type(T.mixer, "Shop.App", "Shop.App", "Mixer", [{ path: "Shop.App/Mixer.cs", start: 5, end: 11 }]),
    ],
    members: [
      member(M.count, T.palette, "Count", 0, 6, 6),
      member(M.countInt, T.palette, "Count", 0, 7, 7),
      member(M.size, T.palette, "Size", 1, 6, 6),
      member(M.go, T.inner, "Go", 0, 11, 11),
      member(M.appCtor, T.appPalette, "Palette", 0, 5, 5, "constructor"),
      member(M.appCount, T.appPalette, "Count", 0, 6, 6),
      member(M.mix, T.mixer, "Mix", 0, 7, 10),
    ],
    edges: [],
    memberEdges: [],
  };
}

const SOLUTION_DIR = "C:/src/Shop";
const readFile = (files: Record<string, string>) => (abs: string) => {
  const rel = abs.replace(/\\/g, "/").replace(`${SOLUTION_DIR}/`, "");
  return files[rel] ?? null;
};

describe("places in the code", () => {
  const index = new PlaceIndex(shop(), { solutionDir: SOLUTION_DIR });

  it("takes the innermost type and member of each file of a partial type, apart from a namesake in another project", () => {
    expect(index.placeOf("Shop.Core\\Palette.A.cs", 7)).toMatchObject({ typeId: T.palette, memberId: M.countInt, state: "inMember", match: "path" });
    expect(index.placeOf("Shop.Core/Palette.B.cs", 6)).toMatchObject({ typeId: T.palette, memberId: M.size });
    // A field the model has no member for counts for the type.
    expect(index.placeOf("Shop.Core/Palette.B.cs", 5)).toMatchObject({ typeId: T.palette, state: "inType" });
    expect(index.placeOf("Shop.Core/Palette.A.cs", 11)).toMatchObject({ typeId: T.inner, memberId: M.go });
    expect(index.placeOf("Shop.App/Palette.cs", 6)).toMatchObject({ typeId: T.appPalette, memberId: M.appCount });
    expect(index.placeOf("C:\\src\\Shop\\Shop.App\\Palette.cs", 6)).toMatchObject({ typeId: T.appPalette, match: "path" });
    expect(index.placeOf("Shop.App/Mixer.cs", 1)).toEqual({ file: "Shop.App/Mixer.cs", state: "outside", match: "path" });
  });

  it("never matches by a file name two files share, and says so", () => {
    // The one file of that name: found by its tail.
    expect(index.placeOf("Palette.cs", 6)).toMatchObject({ typeId: T.appPalette, match: "suffix" });
    expect(index.placeOf("D:/elsewhere/Palette.A.cs", 6)).toMatchObject({ typeId: T.palette, match: "suffix" });
    const model = shop();
    model.types.push({ ...model.types[2]!, id: "t:Shop.Web|Shop.Web.Palette", project: "p:Shop.Web", files: [{ path: "Shop.Web/Palette.cs", start: 3, end: 7 }] });
    const two = new PlaceIndex(model, { solutionDir: SOLUTION_DIR });
    expect(two.placeOf("Palette.cs", 6).state).toBe("ambiguousFile");
    expect(two.placeOf("D:/elsewhere/Palette.cs", 6).state).toBe("ambiguousFile");
    expect(two.placeOf("D:/elsewhere/Shop.Web/Palette.cs", 6)).toMatchObject({ typeId: "t:Shop.Web|Shop.Web.Palette", match: "suffix" });
    expect(index.placeOf("Shop.Web/Other.cs", 2).state).toBe("unknownFile");
  });

  it("marks places of files that changed since the model", () => {
    const changed = new PlaceIndex(shop(), { solutionDir: SOLUTION_DIR, changedFiles: ["C:/src/Shop/Shop.Core/Palette.B.cs"] });
    expect(changed.placeOf("Shop.Core/Palette.B.cs", 6).stale).toBe(true);
    expect(changed.placeOf("Shop.Core/Palette.A.cs", 6).stale).toBeUndefined();
  });

  it("splits AICB's locations and finds the solution directory", () => {
    expect(splitLocation("Shop.Core\\Palette.B.cs:5")).toEqual({ path: "Shop.Core\\Palette.B.cs", line: 5 });
    expect(splitLocation("C:\\x\\A.cs:12:7")).toEqual({ path: "C:\\x\\A.cs", line: 12, column: 7 });
    expect(splitLocation("(no source location)")).toBeNull();
    expect(solutionDirOf("C:\\src\\Shop\\Shop.sln")).toBe("C:\\src\\Shop");
  });
});

describe("Git hunks on the model", () => {
  const diff = [
    "diff --git a/Shop.Core/Palette.A.cs b/Shop.Core/Palette.A.cs",
    "--- a/Shop.Core/Palette.A.cs",
    "+++ b/Shop.Core/Palette.A.cs",
    "@@ -7 +7 @@",
    "-        public int Count(int x) { return x + 0; }",
    "+        public int Count(int x) { return x; }",
    "diff --git a/Shop.App/Mixer.cs b/Shop.App/Mixer.cs",
    "--- a/Shop.App/Mixer.cs",
    "+++ b/Shop.App/Mixer.cs",
    "@@ -9,2 +8,0 @@",
    "-            var b = a;",
    "-            b++;",
    "diff --git a/Shop.Core/Palette.B.cs b/Shop.Core/Palette.B.cs",
    "--- a/Shop.Core/Palette.B.cs",
    "+++ b/Shop.Core/Palette.B.cs",
    "@@ -4,3 +4,3 @@",
    "     {",
    "-        private int _size = 2;",
    "+        private int _size = 1;",
    "         public int Size() { return _size; }",
    "diff --git a/Shop.Core/Old.cs b/Shop.Core/Old.cs",
    "deleted file mode 100644",
    "--- a/Shop.Core/Old.cs",
    "+++ /dev/null",
    "@@ -1,3 +0,0 @@",
    "-namespace Shop.Core",
    "-{",
    "-}",
    "diff --git a/Shop.Web/New.cs b/Shop.Web/New.cs",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/Shop.Web/New.cs",
    "@@ -0,0 +1,2 @@",
    "+namespace Shop.Web",
    "+{ }",
  ].join("\n");

  it("reads the new side's lines, deletions as gaps, added and deleted files", () => {
    const { files, truncated } = parseUnifiedDiff(diff);
    expect(truncated).toBe(false);
    expect(files.map((f) => [f.path, f.ranges, f.deleted ?? false, f.added ?? false])).toEqual([
      ["Shop.Core/Palette.A.cs", [{ start: 7, end: 7 }], false, false],
      ["Shop.App/Mixer.cs", [{ start: 9, end: 8 }], false, false],
      ["Shop.Core/Palette.B.cs", [{ start: 5, end: 5 }], false, false],
      ["Shop.Core/Old.cs", [], true, false],
      ["Shop.Web/New.cs", [{ start: 1, end: 2 }], false, true],
    ]);
  });

  it("finds the changed member of an overload pair, a deletion inside a member, a field on the type", () => {
    const model = shop();
    const index = new PlaceIndex(model, { solutionDir: SOLUTION_DIR });
    const { files } = parseUnifiedDiff(diff);
    const changed = changedSymbols(index, model, files);
    expect(changed.members).toEqual([
      { memberId: M.countInt, typeId: T.palette, lines: 1 },
      { memberId: M.mix, typeId: T.mixer, lines: 0 },
    ]);
    expect(changed.types).toEqual([{ typeId: T.palette, lines: 1 }]);
    expect(changed.unplacedFiles).toEqual([
      { path: "Shop.Core/Old.cs", reason: "deleted" },
      { path: "Shop.Web/New.cs", reason: "unknownFile" },
    ]);
  });

  it("turns the changed members into the names review_context takes, overloads under one name", () => {
    const model = shop();
    const changed = changedSymbols(new PlaceIndex(model, { solutionDir: SOLUTION_DIR }), model, parseUnifiedDiff(["--- a/Shop.Core/Palette.A.cs", "+++ b/Shop.Core/Palette.A.cs", "@@ -6,2 +6,2 @@", "-a", "-b", "+a", "+b"].join("\n")).files);
    const req = reviewRequestFor(new SymbolNames(model), [...changed.members.map((m) => m.memberId), T.mixer, "t:gone"], 1);
    expect(req).toEqual({ names: ["Shop.Core.Palette.Count"], idsByName: { "Shop.Core.Palette.Count": [M.count, M.countInt] }, notAskable: ["t:gone"], cut: [T.mixer] });
  });

  it("reads a renamed file and context lines", () => {
    const { files } = parseUnifiedDiff(["diff --git a/x/A.cs b/y/A.cs", "--- a/x/A.cs", "+++ b/y/A.cs", "@@ -1,3 +1,5 @@", " a", "+b", "+c", " d", "-e", "+f"].join("\n"));
    expect(files).toEqual([{ path: "y/A.cs", oldPath: "x/A.cs", ranges: [{ start: 2, end: 3 }, { start: 5, end: 5 }] }]);
  });
});

describe("names to model IDs", () => {
  const names = new SymbolNames(shop());

  it("keeps namesakes and overloads, never the first", () => {
    expect(names.resolve("Palette")).toEqual({ kind: "type", typeIds: [T.palette, T.appPalette], memberIds: [] });
    expect(names.resolve("Shop.App.Palette").typeIds).toEqual([T.appPalette]);
    expect(names.resolve("Palette.Inner").typeIds).toEqual([T.inner]);
    expect(names.resolve("Count").memberIds).toEqual([M.count, M.countInt, M.appCount]);
    expect(names.resolve("Palette.Count").memberIds).toEqual([M.count, M.countInt, M.appCount]);
    expect(names.resolve("Shop.Core.Palette.Count").memberIds).toEqual([M.count, M.countInt]);
    expect(names.resolve("Shop.Core.Palette.Count(int)").memberIds).toEqual([M.countInt]);
    expect(names.resolve("Palette.Palette", "constructor").memberIds).toEqual([M.appCtor]);
    expect(names.resolve("Nothing").kind).toBe("none");
    expect(names.resolve("Palette", "not_found").kind).toBe("none");
  });

  it("asks by the name that narrows most, and says what the answer unions", () => {
    expect(names.askName(T.mixer)).toEqual({ name: "Mixer", covers: [T.mixer] });
    expect(names.askName(T.palette)).toEqual({ name: "Shop.Core.Palette", covers: [T.palette, T.appPalette], union: "namesakes" });
    expect(names.askName(M.countInt)).toEqual({ name: "Shop.Core.Palette.Count", covers: [M.countInt, M.count], union: "overloads" });
    expect(names.askName(M.mix)).toEqual({ name: "Mixer.Mix", covers: [M.mix] });
    expect(names.askName(M.appCtor)?.name).toBe("Shop.App.Palette.Palette");
    expect(names.askName("t:nope")).toBeNull();
    // The class of top-level statements and compiler names: AICB resolves neither.
    const model = shop();
    model.types.push({ ...model.types[3]!, id: "t:Shop.App|Program", ns: "", name: "Program", qualifiedName: "Program" });
    model.members!.push({ ...model.members![6]!, id: "m:Shop.App|Program.<Main>$(string[])", type: "t:Shop.App|Program", name: "<Main>$" });
    const top = new SymbolNames(model);
    expect(top.askName("t:Shop.App|Program")).toBeNull();
    expect(top.askName("m:Shop.App|Program.<Main>$(string[])")).toBeNull();
  });
});

describe("get_diagnostics on the model", () => {
  const answer = {
    scope: "solution",
    severityFloor: "warning",
    projectsScanned: 2,
    errorCount: 1,
    warningCount: 3,
    infoCount: 0,
    diagnostics: {
      items: [
        { id: "CS0029", severity: "Error", message: "Cannot convert", location: "Shop.Core\\Palette.B.cs:6", project: "Shop.Core" },
        { id: "CS0219", severity: "Warning", message: "unused", location: "Shop.App\\Palette.cs:6", project: "Shop.App" },
        { id: "CS0219", severity: "Warning", message: "unused", location: "Shop.Core\\Palette.A.cs:7", project: "Shop.Core", memberId: M.countInt, typeId: T.palette },
        { id: "CS1705", severity: "Error", message: "assembly", location: "(no source location)", project: "Shop.App" },
      ],
      count: 4,
      totalFound: 4,
      truncated: false,
    },
    incompleteProjects: [],
  };

  it("reads the answer and places items by AICB's IDs, else by file and line", () => {
    const read = readDiagnosticsAnswer(answer)!;
    expect(read.counts).toEqual({ errors: 1, warnings: 3, infos: 0 });
    expect(read.items).toHaveLength(4);
    expect(read.items[3]!.location).toBeUndefined();
    const on = diagnosticsOnModel(read, shop(), { solutionDir: SOLUTION_DIR });
    expect(on.byType).toEqual({ [T.palette]: { errors: 1, warnings: 1, infos: 0 }, [T.appPalette]: { errors: 0, warnings: 1, infos: 0 } });
    expect(on.byMember).toEqual({ [M.size]: { errors: 1, warnings: 0, infos: 0 }, [M.appCount]: { errors: 0, warnings: 1, infos: 0 }, [M.countInt]: { errors: 0, warnings: 1, infos: 0 } });
    expect(on.placed).toEqual({ byAnswer: 1, byLine: 2, unplaced: 1, idsNotInModel: 0 });
    expect(on.items[3]).toMatchObject({ unplaced: "noLocation", placedBy: "none" });
    expect(on.complete).toBe(true);
  });

  it("falls back to the line when AICB names an ID the model lacks, and is not complete when the list is cut", () => {
    const stale = { ...answer, diagnostics: { ...answer.diagnostics, items: [{ ...answer.diagnostics.items[2]!, memberId: "m:new", typeId: "t:new" }], totalFound: 9, truncated: true } };
    const on = diagnosticsOnModel(readDiagnosticsAnswer(stale)!, shop(), { solutionDir: SOLUTION_DIR });
    expect(on.items[0]).toMatchObject({ memberId: M.countInt, placedBy: "model" });
    expect(on.placed.idsNotInModel).toBe(1);
    expect(on.complete).toBe(false);
    expect(readDiagnosticsAnswer({ errorCount: 0 })).toBeNull();
  });
});

describe("review_context on the model", () => {
  const names = new SymbolNames(shop());

  it("takes AICB's IDs, unions and tests", () => {
    const entries = readReviewAnswer(
      [
        { symbol: "Mixer.Mix", resolvedKind: "method", directUsages: 2, transitiveImpact: 5, risk: "medium", implementations: [], coveringTestsTotal: 1, coveringTestsTruncated: false, coveringTests: [{ testType: "Mixer", testMethod: "Mix", project: "Shop.App", matchReason: "invokes" }], memberId: M.mix, typeId: T.mixer },
        { symbol: "Shop.Core.Palette", note: "UNION", resolvedKind: "type", directUsages: 0, transitiveImpact: 0, risk: "none", implementations: [], coveringTestsTotal: 0, coveringTests: [], typeId: T.palette },
        { symbol: "Count", resolvedKind: "method", directUsages: 0, transitiveImpact: 0, implementations: [], coveringTests: [], memberIds: [M.count, M.countInt, M.appCount], typeIds: [T.palette, T.appPalette] },
      ],
      names,
    )!;
    expect(entries[0]).toMatchObject({ memberIds: [M.mix], typeIds: [T.mixer], idsFrom: "answer", risk: "medium", tests: [{ typeIds: [T.mixer], memberIds: [M.mix] }] });
    expect(entries[0]!.ambiguous).toBeUndefined();
    expect(entries[0]!.countsUnion).toBeUndefined();
    expect(entries[1]).toMatchObject({ typeIds: [T.palette], countsUnion: true });
    expect(entries[1]!.ambiguous).toBeUndefined();
    expect(entries[2]).toMatchObject({ ambiguous: true, countsUnion: true, idsFrom: "answer" });
  });

  it("completes IDs AICB cut at 10 from the model, only when the model holds every listed one", () => {
    const row = { resolvedKind: "type", directUsages: 0, transitiveImpact: 0, implementations: [], coveringTests: [] };
    const [cut, foreign] = readReviewAnswer(
      [
        { ...row, symbol: "Palette", typeIds: [T.palette], typeIdsTotal: 2 },
        { ...row, symbol: "Palette", typeIds: [T.appPalette, "t:Other|X.Palette"], typeIdsTotal: 12 },
      ],
      names,
    )!;
    expect(cut!.typeIds).toEqual([T.palette, T.appPalette]);
    expect(foreign!.typeIds).toEqual([T.palette, T.appPalette]);
    // An ID the model lacks is dropped; the listed ones the model has are all in its resolution, so the model's list stands.
  });

  it("maps names itself for an AICB without IDs, ambiguous ones honestly", () => {
    const entries = readReviewAnswer(
      [
        { symbol: "Mixer.Mix", resolvedKind: "method", directUsages: 2, transitiveImpact: 5, implementations: [], coveringTests: [] },
        { symbol: "Palette.Count", resolvedKind: "method", directUsages: 0, transitiveImpact: 0, implementations: [], coveringTests: [] },
        { symbol: "Shop.Core.Palette.Count", resolvedKind: "method", directUsages: 0, transitiveImpact: 0, implementations: [], coveringTests: [] },
        { symbol: "Nope", resolvedKind: "not_found", note: "resolved to nothing", nearest: "Mixer", directUsages: 0, transitiveImpact: 0, implementations: [], coveringTests: [] },
      ],
      names,
    )!;
    expect(entries[0]).toMatchObject({ memberIds: [M.mix], idsFrom: "model" });
    expect(entries[1]).toMatchObject({ memberIds: [M.count, M.countInt, M.appCount], ambiguous: true, countsUnion: true });
    expect(entries[2]).toMatchObject({ memberIds: [M.count, M.countInt], countsUnion: true });
    expect(entries[2]!.ambiguous).toBeUndefined();
    expect(entries[3]).toMatchObject({ memberIds: [], typeIds: [], idsFrom: "none", nearest: "Mixer" });
    expect(readReviewAnswer({}, names)).toBeNull();
  });
});

describe("find_usages on the model", () => {
  it("takes AICB's IDs, else the declaration line of each user", () => {
    const model = shop();
    const u = readUsagesAnswer(
      {
        symbol: "Palette.Size",
        resolvedKind: "method",
        usedBy: {
          items: [
            { name: "Shop.App.Mixer.Mix(int)", file: "Shop.App/Mixer.cs", line: 7 },
            { name: "Shop.Core.Palette.Count()", file: "Shop.Core/Palette.A.cs", line: 6, memberId: M.count, typeId: T.palette },
            { name: "Elsewhere", file: "Other/X.cs", line: 3 },
          ],
          count: 3,
          totalFound: 3,
          truncated: false,
        },
      },
      new SymbolNames(model),
      new PlaceIndex(model, { solutionDir: SOLUTION_DIR }),
    )!;
    expect(u.memberIds).toEqual([M.size]);
    expect(u.idsFrom).toBe("model");
    expect(u.users.map((x) => [x.memberId, x.placedBy])).toEqual([
      [M.mix, "model"],
      [M.count, "answer"],
      [undefined, "none"],
    ]);
    expect(u.found).toBe(true);
  });

  it("marks a name AICB does not know, and an answer without a list of users, as not found: no count of nobody", () => {
    const model = shop();
    const read = (value: unknown) => readUsagesAnswer(value, new SymbolNames(model), new PlaceIndex(model, { solutionDir: SOLUTION_DIR }))!;
    const unknown = read({ symbol: "Palette.Sise", resolvedKind: "not_found", nearest: "Palette.Size", usedBy: { items: [], count: 0, totalFound: 0, truncated: false } });
    expect(unknown).toMatchObject({ found: false, total: 0, nearest: "Palette.Size" });
    expect(read({ symbol: "Palette.Size", resolvedKind: "method" }).found).toBe(false);
    expect(read({ symbol: "Palette.Size", resolvedKind: "method", usedBy: { items: [], count: 0, totalFound: 0, truncated: false } })).toMatchObject({ found: true, total: 0 });
  });
});

describe("evaluate_change_set on the model", () => {
  const names = new SymbolNames(shop());

  it("reads pass, warn and block with the introduced findings on model IDs", () => {
    const v = readChangeSetAnswer(
      {
        result: "warn",
        reason: "1 new finding",
        policy: "block_on_critical",
        introduced: [
          { id: "quality-complexity-hotspots", detail: "Mixer.Mix: cognitive 21", severity: "info", locator: { typeName: "Mixer", memberName: "Mix", typeId: T.mixer, memberId: M.mix } },
          { id: "design-unused-type", detail: "class Part", severity: "info", locator: { typeName: "Part" } },
          { id: "x", detail: "", severity: "warning", locator: { typeName: "Palette", memberName: "Count" } },
          { id: "y", detail: "", severity: "info", locator: { typeName: "Mixer", memberName: "Mix" } },
        ],
      },
      names,
      ["Part"],
    )!;
    expect(v.result).toBe("warn");
    expect(v.introduced.map((f) => [f.placedBy, f.typeId, f.memberId])).toEqual([
      ["answer", T.mixer, M.mix],
      ["new", undefined, undefined],
      ["ambiguous", undefined, undefined],
      ["model", T.mixer, M.mix],
    ]);
    expect(v.introduced[2]!.candidates).toEqual([T.palette, T.appPalette]);
    // "Unused" on a name the change set declared without its uses: the change set's limit, said so.
    const limit = readChangeSetAnswer({ result: "warn", introduced: [{ id: "design-unused-type", detail: "", severity: "info", locator: { typeName: "Swatch" } }, { id: "quality-complexity-hotspots", detail: "", severity: "info", locator: { typeName: "Swatch", memberName: "M" } }] }, names, [], ["Swatch"])!;
    expect(limit.introduced.map((f) => f.declarationOnly ?? false)).toEqual([true, false]);
    expect(readChangeSetAnswer({ result: "maybe" }, names)!.result).toBe("other");
    expect(readChangeSetAnswer({}, names)).toBeNull();
  });
});

describe("a proposal as a change set", () => {
  const proposal = (steps: unknown[]) => ({ schema: "codecivitas.proposal/0.1", title: "t", origin: "user", steps });
  const run = (steps: unknown[], files = FILES) => proposalChangeSet(proposal(steps), shop(), { solutionDir: SOLUTION_DIR, readFile: readFile(files) });

  it("renames a member at its declaration, as an anchor that occurs once, keeping CRLF", () => {
    const cs = run([{ op: "rename", target: M.countInt, name: "Tally" }]);
    expect(cs.ok).toBe(true);
    expect(cs.changes).toEqual([{ filePath: `${SOLUTION_DIR}/Shop.Core/Palette.A.cs`, oldText: "        public int Count(int x) { return x; }\r\n", newText: "        public int Tally(int x) { return x; }\r\n" }]);
    expect(cs.declarationOnly).toEqual([0]);
  });

  it("moves a member with its doc comment into another type, indented as there", () => {
    const cs = run([{ op: "move", target: M.count, to: "Mixer" }]);
    expect(cs.ok).toBe(true);
    const from = cs.changes.find((c) => c.filePath.endsWith("Palette.A.cs"))!;
    expect(from).toMatchObject({ newText: "" });
    expect("oldText" in from && from.oldText).toBe("        /// <summary>Counts.</summary>\r\n        public int Count() { return 0; }\r\n");
    const into = cs.changes.find((c) => c.filePath.endsWith("Mixer.cs"))!;
    expect("newText" in into && into.newText).toBe("        }\n\n        /// <summary>Counts.</summary>\n        public int Count() { return 0; }\n");
  });

  it("splits members off into a new file with the usings and namespace, and names the new type", () => {
    const cs = run([{ op: "split", target: "Shop.App.Mixer", into: [{ name: "MixPart", members: ["Mix"] }] }]);
    expect(cs.ok).toBe(true);
    expect(cs.newTypes).toEqual(["MixPart"]);
    expect(cs.declarationOnly).toEqual([0]);
    expect(cs.declarationOnlyNames).toEqual(["MixPart"]);
    const add = cs.changes.find((c) => "operation" in c && c.operation === "add")!;
    expect(add).toEqual({
      filePath: `${SOLUTION_DIR}/Shop.App/MixPart.cs`,
      operation: "add",
      newContent: ["using Shop.Core;", "", "namespace Shop.App", "{", "    public class MixPart", "    {", "        public int Mix(int a)", "        {", "            return a;", "        }", "    }", "}", ""].join("\n"),
    });
  });

  it("renames a type in every part and its constructors; moves a lone type by its namespace line", () => {
    const cs = run([{ op: "rename", target: "Shop.App.Palette", name: "Swatch" }]);
    expect(cs.ok).toBe(true);
    expect(cs.changes).toHaveLength(1);
    const c = cs.changes[0]!;
    expect("newText" in c && c.newText).toBe("    public class Swatch\n    {\n        public Swatch() { }\n");
    const parts = run([{ op: "rename", target: "Shop.Core.Palette", name: "Colors" }]);
    expect(parts.changes.map((x) => x.filePath.split("/").pop())).toEqual(["Palette.A.cs", "Palette.B.cs"]);
    const moved = run([{ op: "move", target: "Mixer", to: "Shop.Mixing" }]);
    expect(moved.changes).toEqual([{ filePath: `${SOLUTION_DIR}/Shop.App/Mixer.cs`, oldText: "namespace Shop.App\n", newText: "namespace Shop.Mixing\n" }]);
  });

  it("removes a member, deletes a file of a lone type, skips notes", () => {
    const cs = run([
      { op: "remove", target: M.size },
      { op: "remove", target: "Mixer" },
      { op: "note", target: "Shop.App.Palette", kind: "keep", text: "Used by reflection." },
    ]);
    expect(cs.ok).toBe(true);
    expect(cs.skipped).toEqual([2]);
    expect(cs.changes).toContainEqual({ filePath: `${SOLUTION_DIR}/Shop.App/Mixer.cs`, operation: "delete" });
    expect(cs.changes).toContainEqual({ filePath: `${SOLUTION_DIR}/Shop.Core/Palette.B.cs`, oldText: "        public int Size() { return _size; }\n", newText: "" });
    // Applying the anchor gives the file without the line.
    const c = cs.changes.find((x) => x.filePath.endsWith("Palette.B.cs"))!;
    expect("oldText" in c && FILES["Shop.Core/Palette.B.cs"]!.replace(c.oldText, c.newText)).toBe(["namespace Shop.Core", "{", "    public partial class Palette", "    {", "        private int _size = 1;", "    }", "}", ""].join("\n"));
  });

  it("refuses a file that changed since the model, an overlap, and a proposal that does not check", () => {
    const changed = { ...FILES, "Shop.App/Mixer.cs": FILES["Shop.App/Mixer.cs"]!.replace("public int Mix(int a)", "public int Blend(int a)") };
    const stale = run([{ op: "rename", target: M.mix, name: "Stir" }], changed);
    expect(stale.ok).toBe(false);
    expect(stale.problems[0]!.code).toBe("stale");
    expect(stale.changes).toEqual([]);
    const overlap = run([
      { op: "rename", target: M.mix, name: "Stir" },
      { op: "remove", target: "Shop.App.Palette.Count" },
      { op: "move", target: M.count, to: "Mixer" },
      { op: "move", target: M.countInt, to: "Mixer" },
    ]);
    expect(overlap.ok).toBe(true);
    const bad = run([{ op: "rename", target: "Palette", name: "X" }]);
    expect(bad.problems[0]!.code).toBe("proposal");
  });

  it("anchors with more context until the text occurs once, else sends the whole file", () => {
    const f = { lines: ["a", "x", "b", "x", "c"], eol: "\n", trailing: true };
    expect(anchored("/f", f, ["a", "x", "b", "y", "c"])).toEqual({ filePath: "/f", oldText: "b\nx\n", newText: "b\ny\n" });
    const same = { lines: ["x", "x"], eol: "\n", trailing: false };
    expect(anchored("/g", same, ["x", "y"])).toEqual({ filePath: "/g", oldText: "x\nx", newText: "x\ny" });
    // An anchor that would have to be larger than 64 KB: the whole file.
    const big = { lines: ["k", ...Array.from({ length: 70_000 }, () => "z"), "k"], eol: "\n", trailing: true };
    const after = [...big.lines];
    after[after.length - 1] = "q";
    after[0] = "q";
    expect(anchored("/h", big, after)).toMatchObject({ filePath: "/h", operation: "modify" });
  });
});

describe("explain_symbol text", () => {
  it("cuts at a line end within the bytes, counting UTF-8", () => {
    const text = "äöü line one\nline two\nline three";
    expect(clipText(text, 1000)).toEqual({ text, bytes: 35, clipped: false });
    const long = `äöü line one\n${"x".repeat(100)}`;
    const cut = clipText(long, 50);
    expect(cut).toEqual({ text: "äöü line one\n\n(cut at 50 of 116 bytes)", bytes: 116, clipped: true });
    expect(new TextEncoder().encode(cut.text).length).toBeLessThanOrEqual(50);
  });
});
