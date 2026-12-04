// The runtime calls as shown: lines of a compiled change set back on the file as it is, the order
// of the changed places, the tours from a review and the callers, one overload by its parameter list (AICB
// 0.5.530.226) and the project's layer by name (0.5.530.223).
import { describe, expect, it } from "vitest";
import {
  anchored,
  callersTour,
  stationTitleIn,
  tourTitleIn,
  applyTourEdit,
  liveBuildings,
  MODEL_SCHEMA,
  orderReview,
  overlayLine,
  projectNameLayers,
  readReviewAnswer,
  readTour,
  reviewRequestFor,
  reviewTour,
  riskRank,
  SymbolNames,
  type LiveReviewInfo,
  type Member,
  type Model,
  type ReviewRow,
} from "@codecivitas/core";
import { validators } from "./helpers.js";

describe("a line of a compiled change set in the file as it is", () => {
  const file = { lines: ["class A", "{", "    int One() => 1;", "    int Two() => 2;", "}"], eol: "\n", trailing: true };
  const original = `${file.lines.join("\n")}\n`;

  it("keeps lines before the change and shifts the ones after by the difference of the block", () => {
    const change = anchored("/x/A.cs", file, ["class A", "{", "    // added", "    // added", "    int One() => 1;", "    int Two() => 2;", "}"]);
    expect(overlayLine(change, original, 1)).toEqual({ line: 1, exact: true });
    // "int Two" stands on line 6 of the changed text and on line 4 of the file.
    expect(overlayLine(change, original, 6)).toEqual({ line: 4, exact: true });
    expect(overlayLine(change, original, 0)).toBeNull();
  });

  it("says when the line of the old block is only about", () => {
    const change = anchored("/x/A.cs", file, ["class A", "{", "    int Uno() => 1;", "    int Two() => 2;", "}"]);
    const at = overlayLine(change, original, 3);
    expect(at).toEqual({ line: 3, exact: false });
  });
});

const row = (label: string, patch: Partial<ReviewRow> = {}): ReviewRow => ({ typeId: `t:P|${label.split(".")[0]}`, label, lines: 1, fanIn: 0, transitive: 0, tests: 0, risk: "low", ...patch });

describe("the changed places by risk", () => {
  it("puts the riskiest first, then the most used, the least tested, and unanswered ones last", () => {
    const ordered = orderReview([
      row("A.Unanswered", { notAnswered: true, risk: "high" }),
      row("B.Low", { fanIn: 9 }),
      row("C.HighTested", { risk: "high", fanIn: 2, tests: 3 }),
      row("D.HighUntested", { risk: "high", fanIn: 2 }),
      row("E.Medium", { risk: "medium" }),
    ]);
    expect(ordered.map((r) => r.label)).toEqual(["D.HighUntested", "C.HighTested", "E.Medium", "B.Low", "A.Unanswered"]);
    expect(riskRank("CRITICAL")).toBeLessThan(riskRank("high"));
    expect(riskRank("odd")).toBeGreaterThan(riskRank("low"));
  });

  const review: LiveReviewInfo = {
    state: "ready",
    at: 0,
    base: { kind: "branch", ref: "main", commit: "abc1234" },
    rows: [row("Foo.Bar", { memberId: "m:P|Foo.Bar()", risk: "high", fanIn: 3, countsUnion: true }), row("Baz.Qux", { memberId: "m:P|Baz.Qux()", notAnswered: true })],
    changed: { members: 2, types: 0, testMembers: 0, files: 2, unplacedFiles: 0, outsideLines: 0 },
    cut: 0,
    partial: true,
  };

  it("makes a tour that says upper bounds and what was not answered, never a low risk for it", () => {
    const tour = reviewTour(review)!;
    expect(readTour(JSON.parse(JSON.stringify(tour))).problems).toEqual([]);
    expect(tour.stations).toHaveLength(4);
    expect(tour.stations[0]!.text).toContain("cancelled part way");
    expect(tour.stations[1]!.text).toContain("at most 3 direct users");
    expect(tour.stations[2]!.text).toContain("risk is not known");
    expect(tour.stations[2]!.text).not.toContain("low");
    expect(reviewTour({ ...review, rows: [] })).toBeNull();
  });

  it("makes a short tour over callers, saying an ambiguous name and a cut list", () => {
    const callers = Array.from({ length: 12 }, (_, i) => ({ typeId: `t:P|C${i}`, label: `C${i}.Use` }));
    const tour = callersTour({ typeId: "t:P|Foo", label: "Foo.Bar", callers, total: 30, truncated: true, ambiguous: true })!;
    expect(readTour(JSON.parse(JSON.stringify(tour))).problems).toEqual([]);
    expect(tour.stations.length).toBeLessThanOrEqual(9);
    expect(tour.stations[0]!.text).toContain("30 members and types use it");
    // German titles beside the English ones: the tour and its first station.
    expect(tour.titles).toEqual([{ lang: "de", title: "Wer nutzt Foo.Bar" }]);
    expect(tourTitleIn(tour, "de-DE")).toBe("Wer nutzt Foo.Bar");
    expect(tourTitleIn(tour, "en")).toBe("Who uses Foo.Bar");
    expect(stationTitleIn(tour.stations[0]!, tour.lang, "de")).toBe("Wer nutzt Bar?");
    expect(stationTitleIn(tour.stations[0]!, tour.lang)).toBe("Who uses Bar?");
    expect(stationTitleIn(tour.stations[1]!, tour.lang, "de")).toBe(tour.stations[1]!.title);
    // A tour file keeps them, and a new title by a person drops the translated ones.
    const read = readTour(JSON.parse(JSON.stringify(tour))).tour!;
    expect(read.titles).toEqual(tour.titles);
    expect(read.stations[0]!.texts![0]!.title).toBe("Wer nutzt Bar?");
    expect(validators().tour(JSON.parse(JSON.stringify(tour)))).toBe(true);
    const renamed = applyTourEdit({ tour: read, branch: read.stations.map(() => false), index: 0, total: read.stations.length }, { op: "tour", title: "Callers" }).tour;
    expect(renamed.titles).toBeUndefined();
    const station = applyTourEdit({ tour: read, branch: read.stations.map(() => false), index: 0, total: read.stations.length }, { op: "station", index: 0, title: "Start" }).tour.stations[0]!;
    expect(station.texts![0]!.title).toBeUndefined();
    expect(tour.stations[0]!.text).toContain("several symbols");
    expect(tour.stations[0]!.text).toContain("cut the list");
    expect(callersTour({ typeId: "t:P|Foo", label: "Foo", callers: [], total: 0, truncated: false, ambiguous: false })).toBeNull();
  });
});

describe("diagnostics per building", () => {
  it("keeps errors first, the file's path and the member, and counts what lies nowhere", () => {
    const { byBuilding, unplaced } = liveBuildings({
      onModel: {
        counts: { errors: 1, warnings: 1, infos: 0 },
        byType: {},
        byMember: {},
        complete: true,
        placed: { byAnswer: 2, byLine: 0, unplaced: 1, idsNotInModel: 0 },
        items: [
          { code: "CS0168", severity: "warning", message: "w", location: "P\\Sub\\File.cs:3", typeId: "t:x" },
          { code: "CS0103", severity: "error", message: "e", location: "P\\Sub\\File.cs:9:4", typeId: "t:x", memberId: "m:x" },
          { code: "CS0006", severity: "error", message: "no place" },
        ],
      } as never,
      answer: {} as never,
      buildingOf: (t) => (t === "t:x" ? "b" : null),
      memberName: () => "Go",
    });
    expect(unplaced).toBe(1);
    expect(byBuilding.b).toMatchObject({ errors: 1, warnings: 1 });
    expect(byBuilding.b!.items[0]).toEqual({ code: "CS0103", severity: "error", message: "e", file: "File.cs", path: "P/Sub/File.cs", line: 9, member: "Go", memberId: "m:x" });
  });
});

function overloads(): Model {
  const type = { id: "t:P|N.Calc", project: "p:P", ns: "N", name: "Calc", qualifiedName: "N.Calc", kind: "class" as const, access: "public" as const, outer: null, generated: false, files: [{ path: "Calc.cs", start: 1, end: 20 }], metrics: { loc: 20, members: 5 } };
  const box = { ...type, id: "t:P|N.Box<T>", name: "Box<T>", qualifiedName: "N.Box" };
  const m = (key: string, name: string, kind: Member["kind"] = "method", owner = type.id): Member => ({ id: `m:P|${key}`, type: owner, name, kind, access: "public", file: 0, start: 1, end: 2, loc: 2 });
  return {
    schema: MODEL_SCHEMA,
    source: { provider: "test", solution: "x.sln" },
    projects: [{ id: "p:P", name: "P", path: "P.csproj", folder: null, isTest: false, analyzed: true }],
    types: [type, box],
    members: [
      m("N.Calc.Add(int, int)", "Add"),
      m("N.Calc.Add(ref int, out int, string[])", "Add"),
      m("N.Calc.Add<T>(T)", "Add"),
      m("N.Calc.Add((int left, string right))", "Add"),
      m("N.Calc.Run(int)", "Run"),
      m("N.Calc.Calc(int)", "Calc", "constructor"),
      m("N.Calc.Calc()", "Calc", "constructor"),
      m("N.Box<T>.Put(System.Collections.Generic.IEnumerable<T>)", "Put", "method", box.id),
      m("N.Box<T>.Put(T)", "Put", "method", box.id),
    ],
    edges: [],
    memberEdges: [],
  };
}

describe("one overload by its parameter list (AICB 0.5.530.226)", () => {
  const names = new SymbolNames(overloads());
  const ask = (key: string) => names.askName(`m:P|${key}`, { signatures: true })!;

  it("asks with the parameters as the model writes them, without the method's type parameters", () => {
    expect(ask("N.Calc.Add(int, int)")).toEqual({ name: "Calc.Add(int, int)", covers: ["m:P|N.Calc.Add(int, int)"], signature: true });
    expect(ask("N.Calc.Add(ref int, out int, string[])").name).toBe("Calc.Add(ref int, out int, string[])");
    expect(ask("N.Calc.Add<T>(T)").name).toBe("Calc.Add(T)");
    expect(ask("N.Calc.Add((int left, string right))").name).toBe("Calc.Add((int left, string right))");
    expect(ask("N.Box<T>.Put(System.Collections.Generic.IEnumerable<T>)").name).toBe("Box.Put(System.Collections.Generic.IEnumerable<T>)");
  });

  it("asks plainly without overloads, without the feature and, in a review, for constructors", () => {
    expect(ask("N.Calc.Run(int)")).toEqual({ name: "Calc.Run", covers: ["m:P|N.Calc.Run(int)"] });
    expect(names.askName("m:P|N.Calc.Add(int, int)")).toMatchObject({ name: "Calc.Add", union: "overloads" });
    const request = reviewRequestFor(names, ["m:P|N.Calc.Add(int, int)", "m:P|N.Calc.Calc(int)"], 50, { signatures: true });
    expect(request.names).toEqual(["Calc.Add(int, int)", "Calc.Calc"]);
  });
});

describe("a namesake type by its qualified name (AICB 0.5.530.227)", () => {
  const twins = (): Model => {
    const model = overloads();
    const twin = (id: string, ns: string, name: string) => ({ ...model.types[0]!, id: `t:P|${id}`, ns, name, qualifiedName: `${ns}.Twin` });
    model.types.push(twin("A.Twin", "A", "Twin"), twin("B.Twin", "B", "Twin"), twin("B.Twin<T>", "B", "Twin<T>"));
    return model;
  };

  it("asks for that declaration alone, keeping types of one qualified name together", () => {
    const names = new SymbolNames(twins());
    expect(names.askName("t:P|A.Twin", { declarations: true })).toEqual({ name: "A.Twin", covers: ["t:P|A.Twin"], declaration: true });
    expect(names.askName("t:P|B.Twin<T>", { declarations: true })).toEqual({ name: "B.Twin", covers: ["t:P|B.Twin<T>", "t:P|B.Twin"], union: "namesakes" });
    expect(names.askName("t:P|A.Twin")).toMatchObject({ name: "A.Twin", union: "namesakes" });
  });

  it("does not call such an answer an upper bound, but does so for an older provider", () => {
    const names = new SymbolNames(twins());
    const raw = [{ symbol: "A.Twin", resolvedKind: "type", directUsages: 1, transitiveImpact: 1, implementations: [], coveringTests: [], typeId: "t:P|A.Twin" }];
    expect(readReviewAnswer(raw, names, { declarations: true })![0]!.countsUnion).toBeUndefined();
    expect(readReviewAnswer(raw, names)![0]!.countsUnion).toBe(true);
  });
});

describe("the layer a project's name gives (AICB 0.5.530.223)", () => {
  const model = (providerVersion: string, layerByName?: string): Model => ({
    schema: MODEL_SCHEMA,
    source: { provider: "aicb", providerVersion, solution: "x.sln" },
    projects: [
      { id: "p:Shop.Domain", name: "Shop.Domain", path: "a.csproj", folder: null, isTest: false, analyzed: true, ...(layerByName ? { layerByName } : {}) },
      { id: "p:Shop.Tool", name: "Shop.Tool", path: "b.csproj", folder: null, isTest: false, analyzed: true },
    ],
    types: [],
    members: [],
    edges: [],
    memberEdges: [],
    analyses: { layers: { version: 1, rules: [] } } as never,
  });

  it("takes what the provider states, and knows that a project without one gets none from its name", () => {
    const layers = projectNameLayers(model("0.5.530.226+abc", "Domain"));
    expect([...layers]).toEqual([
      ["p:Shop.Domain", "Domain"],
      ["p:Shop.Tool", null],
    ]);
  });

  it("reads the types of an older provider", () => {
    expect([...projectNameLayers(model("0.5.530.222"))]).toEqual([]);
  });

  it("knows by the provider's version that no name gives a layer when it states none, also for a later release", () => {
    for (const version of ["0.5.530.223", "0.5.530.242+abc", "0.5.600.1", "1.0.0.0"]) {
      expect([...projectNameLayers(model(version))], version).toEqual([
        ["p:Shop.Domain", null],
        ["p:Shop.Tool", null],
      ]);
    }
  });
});
