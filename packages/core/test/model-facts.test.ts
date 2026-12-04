import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  approximateUnused,
  attachUsage,
  buildCity,
  checkModel,
  countsAsRelation,
  docRefsLeftOut,
  entryText,
  fileFingerprints,
  fingerprintsComparable,
  gatesOf,
  implementersOf,
  kinOf,
  layerRankedAs,
  livesWithItsType,
  memberChange,
  modelEvidence,
  normalizeModel,
  readEntry,
  readHash,
  readMemberTestReach,
  readReachedVia,
  readSigns,
  readTypeTestReach,
  readUsage,
  readSummary,
  semanticsOf,
  startKindOfEntry,
  testReachTally,
  usageCandidates,
  witnessChain,
  witnessIndex,
  withoutDocRefs,
  analysisVersions,
  hasUsage,
  NodeKind,
  METRIC_UNKNOWN,
  type Model,
} from "../src/index.js";

const facts = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/facts.model.json", import.meta.url)), "utf8")) as Model;

describe("readers of the facts of AICB up to 0.5.530.209", () => {
  it("reads reachedVia and drops what is foreign", () => {
    expect(readReachedVia({ kind: "call", from: "t:A" })).toEqual({ kind: "call", from: "t:A" });
    expect(readReachedVia({ kind: "user", user: "App/Program.cs (top-level)" })).toEqual({ kind: "user", user: "App/Program.cs (top-level)" });
    // An unknown kind of step is kept as written; a step that names nothing, or a kind that is no word, is dropped.
    expect(readReachedVia({ kind: "somethingNew", from: "t:A" })).toEqual({ kind: "somethingNew", from: "t:A" });
    expect(readReachedVia({ kind: "call" })).toBeNull();
    expect(readReachedVia({ kind: 3, from: "t:A" })).toBeNull();
    expect(readReachedVia({ kind: "Call me", from: "t:A" })).toBeNull();
    expect(readReachedVia("call")).toBeNull();
    expect(readReachedVia(undefined)).toBeNull();
  });

  it("walks reachedVia to the root, with a guard against cycles and a limit of steps", () => {
    const model = facts();
    const nodeOf = witnessIndex(model);
    // Color ← Mixer.Mix ← Program.<Main>$ (a root of kind entryPoint).
    const chain = witnessChain(nodeOf, "t:Paint.Core|Paint.Core.Color")!;
    expect(chain.end).toBe("root");
    expect(chain.rootKind).toBe("entryPoint");
    expect(chain.steps.map((s) => s.id)).toEqual(["t:Paint.Core|Paint.Core.Color", "m:Paint.Core|Paint.Core.Mixer.Mix(Paint.Core.Color)", "m:Paint.App|Program.<Main>$(string[])"]);
    // A node that is a root: a chain of one step.
    expect(witnessChain(nodeOf, "t:Paint.App|Program")).toEqual({ steps: [{ id: "t:Paint.App|Program", via: null }], end: "root", rootKind: "entryPoint" });
    // Not reached (a candidate): unknown. Not in the model: null.
    expect(witnessChain(nodeOf, "t:Paint.Core|Paint.Core.Legacy")!.end).toBe("unknown");
    expect(witnessChain(nodeOf, "t:Nowhere")).toBeNull();

    const ring = new Map<string, { reachedVia: unknown }>([
      ["a", { reachedVia: { kind: "use", from: "b" } }],
      ["b", { reachedVia: { kind: "use", from: "a" } }],
      ["c", { reachedVia: { kind: "use", from: "gone" } }],
      ["u", { reachedVia: { kind: "user", user: "generated code" } }],
    ]);
    expect(witnessChain((id) => ring.get(id), "a")!.end).toBe("cycle");
    expect(witnessChain((id) => ring.get(id), "c")!.end).toBe("broken");
    expect(witnessChain((id) => ring.get(id), "u")).toMatchObject({ end: "user", user: "generated code" });
    const line = new Map<string, { reachedVia: unknown }>();
    for (let i = 0; i < 200; i++) line.set(`n${i}`, { reachedVia: { kind: "call", from: `n${i + 1}` } });
    const long = witnessChain((id) => line.get(id), "n0", 10)!;
    expect(long.end).toBe("limit");
    expect(long.steps.length).toBe(11);
  });

  it("reads test reach of members and types; an unknown state is not judged", () => {
    expect(readMemberTestReach({ state: "indirect", depth: 2, viaDispatch: true, why: ["x", 3] })).toEqual({ state: "indirect", depth: 2, viaDispatch: true, why: ["x"] });
    expect(readMemberTestReach({ state: "partly" })).toBeNull();
    expect(readMemberTestReach({ state: "none", depth: -1 })).toEqual({ state: "none" });
    expect(readTypeTestReach({ direct: 1, indirect: 0, none: 2, unknown: 0 })).toEqual({ direct: 1, indirect: 0, none: 2, unknown: 0 });
    expect(readTypeTestReach({ direct: 1, indirect: 0, none: 2 })).toBeNull();
    expect(readTypeTestReach({ direct: 1.5, indirect: 0, none: 2, unknown: 0 })).toBeNull();
    expect(testReachTally(facts())).toEqual({ direct: 1, indirect: 0, none: 1, unknown: 0, judged: 2 });
    expect(testReachTally({ members: [] })).toBeNull();
  });

  it("reads fingerprints and tells a rename from a change", () => {
    const model = facts();
    expect(fileFingerprints(model).get("Paint.Core/Mixer.cs")).toBe("a1b2c3d4e5f60718");
    expect(fileFingerprints({ source: { provider: "x", solution: "x.sln" } }).size).toBe(0);
    expect(readHash("ABCDEF0123456789")).toBeNull();
    expect(readHash("abc")).toBeNull();
    expect(memberChange({ hash: "aaaaaaaa11111111", bodyHash: "bbbbbbbb22222222" }, { hash: "aaaaaaaa11111111", bodyHash: "cccccccc33333333" })).toBe("same");
    expect(memberChange({ hash: "aaaaaaaa11111111", bodyHash: "bbbbbbbb22222222" }, { hash: "dddddddd44444444", bodyHash: "bbbbbbbb22222222" })).toBe("renamed");
    expect(memberChange({ hash: "aaaaaaaa11111111" }, { hash: "dddddddd44444444" })).toBe("changed");
    expect(memberChange({}, { hash: "dddddddd44444444" })).toBeNull();
    const v1 = { analyses: { fingerprints: { version: 1 } } } as Model;
    expect(fingerprintsComparable(model, model)).toBe(true);
    expect(fingerprintsComparable(model, v1)).toBe(false);
    expect(fingerprintsComparable({} as Model, {} as Model)).toBe(false);
  });

  it("reads the signs obsolete and task beside the notes of use, which stay keep and caution", () => {
    const legacy = facts().types.find((t) => t.name === "Legacy")!;
    expect(readSigns(legacy.notes)).toEqual([
      { kind: "obsolete", form: "attribute", via: "Obsolete", text: "Use Mixer.", error: true },
      { kind: "task", form: "comment", via: "TODO", text: "remove after 2.0", file: 0, line: 5 },
    ]);
    expect(readSigns([{ kind: "keep", form: "comment" }, { kind: "task", form: "elsewhere" as never }])).toEqual([]);
    // The reader of use does not take the signs for notes.
    expect(readUsage(facts()).types.get(legacy.id)!.notes).toEqual([]);
  });

  it("reads the kind of an entry and names it", () => {
    expect(readEntry({ state: "root", root: "entryPoint", entry: { kind: "topLevel" } })).toEqual({ kind: "topLevel" });
    expect(readEntry({ state: "root", root: "framework", entry: { kind: "attribute", via: "Fact" } })).toEqual({ kind: "attribute", via: "Fact" });
    expect(readEntry({ state: "root", entry: { kind: "" } })).toBeNull();
    expect(entryText({ kind: "mcpTool" })).toBe("an MCP tool");
    expect(entryText({ kind: "attribute", via: "Fact" })).toBe("called because of an attribute (via Fact)");
    expect(entryText({ kind: "brandNew" })).toBe("brandNew");
    expect(readUsage(facts()).types.get("t:Paint.App|Program")!.verdict).toEqual({ state: "root", root: "entryPoint", entry: { kind: "topLevel" } });
  });

  it("reads the member facts", () => {
    const members = facts().members!;
    const byName = (n: string) => members.find((m) => m.name === n)!;
    expect(livesWithItsType(byName("Red"))).toBe(true);
    expect(livesWithItsType(byName("Palette"))).toBe(true);
    expect(livesWithItsType(byName("Mixer"))).toBe(true);
    expect(livesWithItsType(byName("Mix"))).toBe(false);
    expect(kinOf({ overrides: "m:a", implements: ["m:b", "m:a", ""] })).toEqual(["m:a", "m:b"]);
    // AICB 0.5.530.208 writes overrides as a list of one ID.
    expect(kinOf({ overrides: ["m:base"] })).toEqual(["m:base"]);
    expect(implementersOf(facts()).get("m:Paint.Core|Paint.Core.Mixer.Reset()")).toEqual(["m:Paint.App|Paint.App.Ui.Palette.Paint()"]);
  });

  it("counts what the model knows, and the versions of its analyses", () => {
    const model = withoutDocRefs(facts());
    const e = modelEvidence(model);
    expect(e.reachedVia).toBe(3);
    expect(e.testReach?.judged).toBe(2);
    expect(e.fingerprints).toEqual({ version: 2, files: 6, types: 3, members: 1 });
    expect(e.signs).toEqual({ obsolete: 1, obsoleteError: 1, task: 1 });
    expect(e.entries).toEqual({ topLevel: 2, view: 1 });
    expect(e.docRefs).toBe(1);
    expect(analysisVersions(model)).toMatchObject({ usage: 4, notes: 2, references: 2, fingerprints: 2, tests: 1, layers: 1, roles: 2, edges: 1, members: 1, generated: 1 });
    expect(layerRankedAs(model).get("UI")).toBe("Presentation");
  });

  it("reads summaries and semantics (AICB 0.5.530.209)", () => {
    const model = facts();
    const mixer = model.types.find((t) => t.name === "Mixer")!;
    expect(readSummary(mixer.summary)).toBe("Mixes two colours.");
    expect(readSummary("  two\n lines ")).toBe("two lines");
    expect(readSummary("")).toBeNull();
    expect(readSummary("x".repeat(500))).toBeNull();
    expect(readSummary(42)).toBeNull();
    expect(semanticsOf(mixer)).toEqual({ domain: { value: "Colour", source: "explicit" }, responsibility: { value: "Blends colours by weight", source: "explicit" }, context: "none" });
    // An origin this reader does not know is foreign; a domain derived by rule is read as it comes.
    expect(semanticsOf({ domain: { value: "Billing", source: "guessed" } }).domain).toBeNull();
    expect(semanticsOf({ domain: { value: "Billing", source: "rule" } }).domain).toEqual({ value: "Billing", source: "rule" });
    const e = modelEvidence(model);
    expect(e.summaries).toEqual({ types: 1, members: 1 });
    expect(e.semantics).toEqual({ domain: 2, responsibility: 1 });
    expect(analysisVersions(model)).toMatchObject({ summaries: 1, semantics: 1 });
  });

  it("passes the conformance check, an implicit constructor not counted against the metrics", () => {
    const issues = checkModel(facts());
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
    expect(issues.filter((i) => i.code === "members-over-count")).toEqual([]);
  });
});

describe("data rules of AICB up to 0.5.530.209 that change what the city counts", () => {
  it("does not count a relation only a documentation cref makes", () => {
    const model = facts();
    expect(countsAsRelation({ docCrefOnly: true })).toBe(false);
    expect(countsAsRelation({})).toBe(true);
    const without = withoutDocRefs(model);
    expect(without.edges.length).toBe(model.edges.length - 1);
    expect(docRefsLeftOut(without)).toBe(1);
    expect(model.edges.length).toBe(5);
    // A model without any is the same model.
    expect(withoutDocRefs(without)).toBe(without);
    expect(docRefsLeftOut(model)).toBe(0);
    // The normalized model leaves it out as well: DocOnly has no incoming relation, so stage 1 of the lens Unused finds it.
    const n = normalizeModel(model);
    expect(n.docRefs).toBe(1);
    expect(n.edges.count).toBe(4);
    const { city } = buildCity(model);
    const stage1 = approximateUnused({ ...city, usage: undefined, usageWhy: undefined, usageInfo: undefined } as typeof city)!;
    const docOnly = [...Array(city.nodeCount).keys()].find((i) => city.strings[city.idRef[i]!] === "t:Paint.Core|Paint.Core.DocOnly")!;
    expect(city.fanIn![docOnly]).toBe(0);
    expect(stage1.state[docOnly]).not.toBe(0);
  });

  it("never counts enum members, implicit and primary constructors as unused, whatever the model says", () => {
    const model = facts();
    const reading = readUsage(model);
    // Written as unused in the model; read as used with their used type.
    expect(reading.members.get("m:Paint.Core|Paint.Core.Color.Red")!.verdict).toEqual({ state: "used" });
    expect(reading.members.get("m:Paint.Core|Paint.Core.Mixer.Mixer(int)")!.verdict).toEqual({ state: "used" });
    expect(reading.members.get("m:Paint.App|Paint.App.Ui.Palette.Palette()")!.verdict).toEqual({ state: "used" });
    // A plain method stays a candidate.
    expect(reading.members.get("m:Paint.Core|Paint.Core.Mixer.Reset()")!.verdict.state).toBe("unused");
    const { city } = buildCity(model);
    expect(hasUsage(city)).toBe(true);
    expect(city.usageInfo!.members.map((m) => m.name)).toEqual(["Reset"]);
    const names = usageCandidates(city).map((c) => city.strings[city.labelRef[c.node]!]);
    expect(names).not.toContain("Red");
  });

  it("keeps complexity that is not known as not known, never as 0", () => {
    const { city } = buildCity(facts());
    const legacy = [...Array(city.nodeCount).keys()].find((i) => city.kind[i] === NodeKind.Building && city.strings[city.idRef[i]!] === "t:Paint.Core|Paint.Core.Legacy")!;
    const color = [...Array(city.nodeCount).keys()].find((i) => city.strings[city.idRef[i]!] === "t:Paint.Core|Paint.Core.Color")!;
    expect(city.complexity![legacy]).toBe(METRIC_UNKNOWN);
    expect(city.cognitive![legacy]).toBe(METRIC_UNKNOWN);
    // An enum has no code: 0 is a value.
    expect(city.complexity![color]).toBe(0);
    // Legacy.Run carries no complexity: the most complex member of Legacy is not known.
    expect(city.complexityMax![legacy]).toBe(METRIC_UNKNOWN);
  });

  it("leaves test types without a layer out of the layers, not as unknown", () => {
    const { city } = buildCity(facts());
    expect(city.layerInfo!.tests).toBe(1);
    expect(city.layerInfo!.unknownLayer).toBe(0);
    // UI takes its place as Presentation in the provider's order.
    expect(city.layerInfo!.layers.find((l) => l.value === "UI")).toMatchObject({ rankedAs: "Presentation", slot: 0 });
  });

  it("makes the Program node of top-level statements a gate; no entry point without a type is left", () => {
    const { city } = buildCity(withoutDocRefs(facts()));
    const gates = gatesOf(city)!;
    expect(city.usageInfo!.unplaced).toBeUndefined();
    expect(gates.topLevel).toBeNull();
    const program = [...Array(city.nodeCount).keys()].find((i) => city.strings[city.idRef[i]!] === "t:Paint.App|Program")!;
    const start = gates.starts.find((s) => s.node === program)!;
    expect(start).toMatchObject({ kind: "entry", source: "usage", entry: "topLevel" });
    // The kind of entry travels in the package, for the lenses Unused and Path.
    expect(city.usageInfo!.entries).toEqual(expect.arrayContaining([{ node: program, kind: "topLevel" }]));
    // The view of a markup file is a page by its entry kind, without a code-behind file name.
    const palette = [...Array(city.nodeCount).keys()].find((i) => city.strings[city.idRef[i]!] === "t:Paint.App|Paint.App.Ui.Palette")!;
    expect(gates.starts.find((s) => s.node === palette)).toMatchObject({ kind: "page", entry: "view" });
  });

  it("maps the kinds of entries to gates", () => {
    expect(startKindOfEntry("topLevel")).toBe("entry");
    expect(startKindOfEntry("action")).toBe("request");
    expect(startKindOfEntry("mcpTool")).toBe("request");
    expect(startKindOfEntry("hostedService")).toBe("background");
    expect(startKindOfEntry("viewComponent")).toBe("page");
    expect(startKindOfEntry("migration")).toBe("framework");
    expect(startKindOfEntry("role")).toBeNull();
    expect(startKindOfEntry("unheardOf")).toBeNull();
  });

  it("writes nothing new into the package of a model without the facts", () => {
    const model = facts();
    for (const t of model.types) {
      delete t.usage?.entry;
    }
    const { city } = buildCity(model);
    expect(city.usageInfo!.entries).toBeUndefined();
    attachUsage(city, model);
    expect(city.usageInfo!.entries).toBeUndefined();
  });
});
