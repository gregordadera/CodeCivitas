import { describe, expect, it } from "vitest";
import {
  checkModel,
  isCandidate,
  noteMatcher,
  readUsage,
  type Model,
  type NodeUsage,
  type UsageReading,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

// Real exports of test/fixtures/notes/solution (a small solution with one case each), written by the AICB provider:
// with members, member edges, notes and usage; with notes and usage on types only; and without both analyses.
const DIR = "packages/core/test/fixtures/notes/";
const load = (name: string) => readJson<Model>(`${DIR}${name}.model.json`);
const full = () => load("notes-usage-members");

const typeByName = (r: UsageReading, model: Model, name: string): NodeUsage => {
  const t = model.types.find((x) => x.name === name);
  if (!t) throw new Error(`no type ${name}`);
  return r.types.get(t.id)!;
};
const memberByName = (r: UsageReading, model: Model, name: string): NodeUsage => {
  const m = model.members!.find((x) => x.name === name);
  if (!m) throw new Error(`no member ${name}`);
  return r.members.get(m.id)!;
};

describe("model fixtures with notes and usage", () => {
  const { model: validate } = validators();
  for (const name of ["notes-usage-members", "notes-usage-types", "plain"]) {
    it(`${name} conforms to the schema and the checks`, () => {
      const data = load(name);
      const ok = validate(data);
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
      expect(checkModel(data).filter((i) => i.level === "error")).toEqual([]);
    });
  }

  it("the schema still accepts unknown kinds of notes, roots and doubts", () => {
    const data = full() as any;
    data.types[0].notes = [{ kind: "deprecated", form: "comment" }];
    data.types[1].usage = { state: "root", root: "plugin" };
    data.types[2].usage = { state: "unused", confidence: "possible", doubts: ["somethingNew"] };
    data.analyses.future = { version: 1 };
    expect(validate(data)).toBe(true);
  });
});

describe("readUsage", () => {
  it("reads the verdicts as the provider wrote them", () => {
    const model = full();
    const r = readUsage(model);
    expect(r.judged).toBe(true);
    expect(typeByName(r, model, "Program").verdict).toEqual({ state: "root", root: "entryPoint" });
    expect(typeByName(r, model, "OrderService").verdict).toEqual({ state: "used" });
    expect(typeByName(r, model, "Forgotten").verdict).toEqual({
      state: "unused",
      confidence: "likely",
      reasons: ["noReferences"],
      depth: 0,
      doubts: [],
    });
    expect(typeByName(r, model, "IslandA").verdict).toMatchObject({ state: "unused", reasons: ["unreachable"], depth: 1 });
    expect(typeByName(r, model, "OnlyTests").verdict).toMatchObject({ state: "testsOnly", confidence: "likely" });
    expect(typeByName(r, model, "PluginLoader").verdict).toMatchObject({ confidence: "possible", doubts: ["nameInText"] });
    expect(r.roots).toMatchObject({ entryPoint: 2, declared: 1 });
    expect(r.limits.length).toBeGreaterThan(0);
    expect(r.source).toMatchObject({ provider: "aicb", analysis: 1 });
  });

  it("keeps the verdict of a kept type and puts the note beside it", () => {
    const model = full();
    const r = readUsage(model);
    const loader = typeByName(r, model, "PluginLoader");
    expect(loader.verdict.state).toBe("unused");
    expect(loader.notes).toEqual([{ kind: "keep", form: "comment", text: "Loaded by name from plugins.json.", file: 0, line: 27 }]);
    expect(loader.heldBy).toBeUndefined();
    const suppressed = typeByName(r, model, "Suppressed");
    expect(suppressed.verdict.state).toBe("unused");
    expect(suppressed.notes).toEqual([{ kind: "keep", form: "suppression", via: "CA1812", file: 0, line: 53 }]);
  });

  it("takes an attribute that declares a use as a root, with its note", () => {
    const model = full();
    const r = readUsage(model);
    const reflected = typeByName(r, model, "Reflected");
    expect(reflected.verdict).toEqual({ state: "root", root: "declared" });
    expect(reflected.notes[0]).toMatchObject({ kind: "keep", form: "attribute", via: "UsedImplicitly" });
    expect(reflected.noteNotNeeded).toBeUndefined();
  });

  it("derives that what only kept code reaches is held by the note", () => {
    const model = full();
    const r = readUsage(model);
    const loader = model.types.find((t) => t.name === "PluginLoader")!;
    const helper = typeByName(r, model, "PluginHelper");
    expect(helper.verdict).toMatchObject({ state: "unused", confidence: "likely", depth: 1 });
    expect(helper.heldBy).toBe(loader.id);
    // The members of the helper go with it.
    expect(memberByName(r, model, "Help").heldBy).toBe(loader.id);
    // An island nobody keeps stays a plain candidate.
    expect(typeByName(r, model, "IslandA").heldBy).toBeUndefined();
    expect(typeByName(r, model, "IslandB").heldBy).toBeUndefined();
  });

  it("does not judge test projects, generated types, or projects in notJudged", () => {
    const model = full();
    const r = readUsage(model);
    expect(typeByName(r, model, "OnlyTestsCheck").verdict).toEqual({ state: "notJudged" });

    const listed = full();
    listed.analyses!.usage!.notJudged = ["p:Lib"];
    const r2 = readUsage(listed);
    expect(typeByName(r2, listed, "Forgotten").verdict).toEqual({ state: "notJudged" });
    expect(typeByName(r2, listed, "OrderService").verdict).toEqual({ state: "notJudged" });
    expect(memberByName(r2, listed, "Unused").verdict).toEqual({ state: "notJudged" });
    expect(typeByName(r2, listed, "Program").verdict.state).toBe("root");

    const generated = full();
    generated.types.find((t) => t.name === "Forgotten")!.generated = true;
    expect(typeByName(readUsage(generated), generated, "Forgotten").verdict).toEqual({ state: "notJudged" });
  });

  it("judges members inside a used type and lets members of a candidate share its verdict", () => {
    const model = full();
    const r = readUsage(model);
    expect(memberByName(r, model, "Unused").verdict).toMatchObject({ state: "unused", confidence: "likely" });
    const rounded = memberByName(r, model, "Rounded");
    expect(rounded.verdict).toMatchObject({ state: "unused", confidence: "possible", doubts: ["publicInLibrary"] });
    expect(rounded.notes).toEqual([{ kind: "caution", form: "comment", text: "Rounding is fixed by the tax office.", file: 0, line: 11 }]);
    expect(memberByName(r, model, "Total").verdict).toEqual({ state: "used" });
    expect(memberByName(r, model, "Main").verdict).toEqual({ state: "root", root: "entryPoint" });
    expect(memberByName(r, model, "Run").verdict).toEqual(typeByName(r, model, "Forgotten").verdict);
  });

  it("flags a keep note on code that is used again", () => {
    const model = full();
    delete model.types.find((t) => t.name === "PluginLoader")!.usage;
    const r = readUsage(model);
    expect(typeByName(r, model, "PluginLoader").noteNotNeeded).toBe(true);
    expect(typeByName(r, model, "PluginHelper").heldBy).toBeUndefined();
  });

  it("skips unknown kinds, roots, reasons and doubts", () => {
    const model = full() as any;
    const at = (name: string) => model.types.find((t: any) => t.name === name);
    at("Forgotten").notes = [{ kind: "deprecated", form: "comment", text: "x" }];
    at("Forgotten").usage = { state: "unused", confidence: "likely", reasons: ["noReferences", "fresh"], doubts: ["somethingNew"], depth: 0 };
    at("Program").usage = { state: "root", root: "plugin" };
    at("Text").usage = { state: "archived" };
    model.analyses.usage.roots.plugin = 3;
    const r = readUsage(model);
    const forgotten = typeByName(r, model, "Forgotten");
    expect(forgotten.notes).toEqual([]);
    // An unknown doubt is still a doubt: the candidate is only possible.
    expect(forgotten.verdict).toEqual({ state: "unused", confidence: "possible", reasons: ["noReferences"], doubts: [], depth: 0 });
    expect(typeByName(r, model, "Program").verdict).toEqual({ state: "root", root: null });
    expect(typeByName(r, model, "Text").verdict).toEqual({ state: "notJudged" });
    expect(r.roots).not.toHaveProperty("plugin");
  });

  it("works on the export with notes and usage but without members", () => {
    const model = load("notes-usage-types");
    const r = readUsage(model);
    expect(r.members.size).toBe(0);
    expect(typeByName(r, model, "PluginHelper").heldBy).toBe(model.types.find((t) => t.name === "PluginLoader")!.id);
    expect(typeByName(r, model, "OrderService").notes).toEqual([]);
  });

  it("judges nothing in an export without the analyses", () => {
    const model = load("plain");
    expect(model.analyses).toBeUndefined();
    const r = readUsage(model);
    expect(r.judged).toBe(false);
    expect([...r.types.values(), ...r.members.values()].every((u) => u.verdict.state === "notJudged" && u.notes.length === 0)).toBe(true);
    expect([...r.types.values()].some((u) => isCandidate(u.verdict))).toBe(false);
    expect(r.roots).toEqual({});
    expect(r.source).toBeUndefined();
  });
});

describe("noteMatcher", () => {
  const syntax = full().analyses!.notes!;

  it("finds notes with the provider's pattern, not with a built-in spelling", () => {
    const match = noteMatcher(syntax);
    expect(match('    /// <ai keep="Loaded by name." />')).toEqual({ kind: "keep", reason: "Loaded by name." });
    expect(match('/// <ai role="Service" caution="Fixed by law." />')).toEqual({ kind: "caution", reason: "Fixed by law." });
    expect(match('    public const string Note = "/// <ai keep=\\"x\\" />";')).toBeNull();
    expect(match("// keep this")).toBeNull();

    const other = noteMatcher({ ...syntax, syntax: { keep: { example: "// KEEP: <reason>", pattern: "^\\s*// KEEP: (?<reason>.*)$" } } });
    expect(other("  // KEEP: plugin")).toEqual({ kind: "keep", reason: "plugin" });
    expect(other('/// <ai keep="x" />')).toBeNull();
  });

  it("skips unknown kinds and patterns that do not compile", () => {
    const match = noteMatcher({
      version: 1,
      placement: "lineBeforeDeclaration",
      syntax: { keep: { example: "", pattern: "(" }, frozen: { example: "", pattern: "^x" }, caution: { example: "", pattern: "^c" } },
    });
    expect(match("x")).toBeNull();
    expect(match("c")).toEqual({ kind: "caution" });
    expect(noteMatcher(undefined)("anything")).toBeNull();
  });
});
