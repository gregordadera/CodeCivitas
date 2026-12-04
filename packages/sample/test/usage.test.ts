import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkModel,
  hasUsage,
  noteMatcher,
  readUsage,
  summarizeUsage,
  usageCandidates,
  whyAlive,
  type Model,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../src/generator.js";
import { sampleSources } from "../src/sources.js";
import { SAMPLE_KEEP_REASON } from "../src/usage.js";
import { validators } from "../../core/test/helpers.js";

const { model: validateModel } = validators();

describe("simulated analysis of use in the sample", () => {
  const model = generateModel(PRESETS.S);
  const plain = generateModel({ ...PRESETS.S, usage: false });

  it("only adds fields: types, members and relations stay as they are", () => {
    expect(model.analyses?.usage).toBeDefined();
    expect(plain.analyses?.usage).toBeUndefined();
    const strip = (m: Model) =>
      JSON.stringify({
        ...m,
        analyses: undefined,
        projects: m.projects.map((p) => ({ ...p, outputKind: undefined, publicApi: undefined, friends: undefined })),
        types: m.types.map((t) => ({ ...t, usage: undefined, notes: undefined })),
        members: m.members?.map((x) => ({ ...x, usage: undefined })),
      });
    expect(strip(model)).toBe(strip(plain));
    // The spelling of code notes is still named.
    expect(model.analyses?.notes).toEqual(plain.analyses?.notes);
    // The same seed judges the same way.
    expect(JSON.stringify(generateModel(PRESETS.S))).toBe(JSON.stringify(model));
  });

  it("is valid against the schema and the checks, also for the tiny preset", () => {
    for (const m of [model, generateModel(PRESETS.tiny)]) {
      const ok = validateModel(m);
      expect(validateModel.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
      expect(checkModel(m).filter((i) => i.level === "error")).toEqual([]);
    }
  });

  it("has one case of each kind: likely, possible with a doubt, tests only, an island, members, a keep note", () => {
    const city = buildCity(model).city;
    expect(hasUsage(city)).toBe(true);
    const list = usageCandidates(city);
    const s = summarizeUsage(city, list);
    expect(s.likely).toBeGreaterThan(0);
    expect(s.possible).toBeGreaterThan(0);
    expect(s.testsOnly).toBeGreaterThan(0);
    expect(s.members).toBeGreaterThan(0);
    expect(s.islands).toBeGreaterThan(0);
    expect(list.some((c) => c.confidence === "possible" && c.doubts.includes("publicInLibrary"))).toBe(true);
    // A share a real solution could have: a few per cent of the types, not half the city.
    expect(s.types).toBeGreaterThan(model.types.length * 0.01);
    expect(s.types).toBeLessThan(model.types.length * 0.1);
    const kept = list.filter((c) => c.confidence === "kept" && c.keptBy === "note");
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ level: "type", note: SAMPLE_KEEP_REASON });
    // The island of the generator (three classes in a ring) is one of the islands.
    expect(city.usageInfo!.islands.some((g) => g.length >= 3)).toBe(true);
    expect(city.usageInfo!.limits[0]).toMatch(/^Simulated by the sample generator/);
  });

  it("is consistent with the relations: what a used type refers to is not unused", () => {
    const r = readUsage(model);
    const state = (id: string) => r.types.get(id)!.verdict.state;
    const generated = new Set(model.types.filter((t) => t.generated).map((t) => t.id));
    for (const e of model.edges) {
      if (generated.has(e.from) || generated.has(e.to)) continue;
      if (state(e.from) === "used" || state(e.from) === "root") expect(state(e.to), `${e.from} -> ${e.to}`).not.toBe("unused");
      if (state(e.from) === "used" || state(e.from) === "root") expect(state(e.to)).not.toBe("testsOnly");
    }
    // Nearly every used type has a way from a root; nested types live with their outer type and have none.
    const why = whyAlive(model, r);
    const used = model.types.filter((t) => state(t.id) === "used");
    const without = used.filter((t) => why(t.id) === null);
    expect(without.length).toBeLessThan(used.length * 0.02);
  });

  it("writes the keep note into the source text, in the spelling the model names", () => {
    const kept = model.types.find((t) => t.notes?.some((n) => n.kind === "keep"))!;
    const note = kept.notes![0]!;
    expect(note).toMatchObject({ kind: "keep", form: "comment", file: 0, text: SAMPLE_KEEP_REASON, line: kept.files[0]!.start - 1 });
    expect(kept.usage).toMatchObject({ state: "unused", confidence: "possible", doubts: ["nameInText"] });
    const line = sampleSources(model).get(kept.files[0]!.path)!.split("\n")[note.line! - 1]!;
    expect(noteMatcher(model.analyses!.notes)(line)).toEqual({ kind: "keep", reason: SAMPLE_KEEP_REASON });
  });

  it("judges no members without relations between members", () => {
    const m = generateModel({ ...PRESETS.S, memberEdges: false });
    expect(m.members!.some((x) => x.usage)).toBe(false);
    expect(m.types.some((t) => t.usage?.state === "unused")).toBe(true);
  });
});
