import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cleanReason,
  isOpenOrder,
  noteLine,
  orderConfirmed,
  orderDoneInFile,
  orderStateText,
  orderText,
  readUsage,
  reasonProblem,
  spellingOf,
  type CodeOrder,
  type Model,
} from "../src/index.js";
import { readJson } from "./helpers.js";

// A real export of the small notes solution, and its source file.
const model = readJson<Model>("packages/core/test/fixtures/notes/notes-usage-members.model.json");
const analysis = model.analyses!.notes!;
const source = readFileSync("packages/core/test/fixtures/notes/solution/Lib/Code.cs", "utf8").split(/\r?\n/);
const loader = model.types.find((t) => t.name === "PluginLoader")!;

const order = (over: Partial<CodeOrder> = {}): CodeOrder => ({
  id: 1,
  action: "add",
  kind: "keep",
  target: loader.id,
  name: loader.qualifiedName,
  file: loader.files[0]!.path,
  line: loader.files[0]!.start,
  reason: "Loaded by name from plugins.json.",
  comment: noteLine(spellingOf(analysis).keep!, "Loaded by name from plugins.json."),
  state: "waiting",
  createdAt: "2026-11-26T10:00:00Z",
  changedAt: "2026-11-26T10:00:00Z",
  ...over,
});

describe("spelling of code notes", () => {
  it("comes from the analyser, and only for kinds whose pattern finds the line again", () => {
    expect(spellingOf(analysis)).toEqual({ keep: '/// <ai keep="<reason>" />', caution: '/// <ai caution="<reason>" />' });
    expect(spellingOf(undefined)).toEqual({});
    // An example its own pattern does not find is not offered.
    expect(spellingOf({ ...analysis, syntax: { keep: { example: "// KEEP: <reason>", pattern: analysis.syntax.keep!.pattern } } })).toEqual({});
  });

  it("puts the reason in, as one line without double quotes", () => {
    expect(noteLine('/// <ai keep="<reason>" />', '  Used by "Plugins"\n  host. ')).toBe("/// <ai keep=\"Used by 'Plugins' host.\" />");
    expect(cleanReason(" a\tb ")).toBe("a b");
    expect(reasonProblem("   ")).toMatch(/one sentence/);
    expect(reasonProblem("x".repeat(201))).toMatch(/200/);
    expect(reasonProblem("Read by the report job.")).toBeNull();
  });
});

describe("orders", () => {
  it("are done in the file when the line stands near the declaration, also after lines moved", () => {
    // The fixture has this very note above PluginLoader.
    expect(orderDoneInFile(order(), source, analysis)).toBe(true);
    expect(orderDoneInFile(order({ reason: "Something else." }), source, analysis)).toBe(false);
    const shifted = ["// new header", "// more", ...source];
    expect(orderDoneInFile(order(), shifted, analysis)).toBe(true);
    // A note of another kind does not count; a removal is done once the line is gone.
    expect(orderDoneInFile(order({ kind: "caution" }), source, analysis)).toBe(false);
    expect(orderDoneInFile(order({ action: "remove" }), source, analysis)).toBe(false);
    const without = source.filter((l) => !l.includes("plugins.json"));
    expect(orderDoneInFile(order({ action: "remove" }), without, analysis)).toBe(true);
    // A note text inside a string elsewhere in the file is not a note.
    expect(orderDoneInFile(order({ reason: "not a note", line: 65 }), source, analysis)).toBe(false);
  });

  it("are confirmed by an analysis that shows the note, and only by one that reads notes", () => {
    const notes = readUsage(model).types.get(loader.id)!.notes;
    expect(orderConfirmed(order(), notes, true)).toBe(true);
    expect(orderConfirmed(order({ reason: "Another reason." }), notes, true)).toBe(false);
    expect(orderConfirmed(order(), [], true)).toBe(false);
    expect(orderConfirmed(order(), notes, false)).toBeNull();
    expect(orderConfirmed(order({ action: "remove" }), notes, true)).toBe(false);
    expect(orderConfirmed(order({ action: "remove" }), [], true)).toBe(true);
  });

  it("tell the agent file, place and the exact line, and the user where they stand", () => {
    const text = orderText(order({ id: 7 }));
    expect(text).toContain(`Order 7 (add a keep note) for ${loader.qualifiedName} = ${loader.id}`);
    expect(text).toContain("in Lib/Code.cs");
    expect(text).toContain("line 28");
    expect(text.split("\n")[1]).toBe('/// <ai keep="Loaded by name from plugins.json." />');
    expect(orderText(order({ action: "remove" }))).toMatch(/delete this line/);
    expect(orderStateText(order(), "Codex")).toBe("waiting for Codex");
    expect(orderStateText(order({ state: "found" }), null)).toBe("line found in the file, not yet analysed");
    expect(isOpenOrder(order({ state: "notSeen" }))).toBe(true);
    expect(isOpenOrder(order({ state: "found" }))).toBe(false);
  });
});
