import { describe, expect, it } from "vitest";
import {
  attachUsage,
  buildCity,
  decodeCity,
  doubtsOf,
  encodeCity,
  hasUsage,
  isCandidateCode,
  keptByUser,
  NodeKind,
  reasonsOf,
  ROOT_KIND_TEXT,
  ROOT_KINDS,
  rootKindOf,
  summarizeUsage,
  USAGE_DOUBT_TEXT,
  USAGE_DOUBTS,
  USAGE_REASON_TEXT,
  USAGE_REASONS,
  USAGE_WHY_DOUBTS_MAX,
  USAGE_WHY_REASONS_MAX,
  UsageBit,
  usageCandidates,
  UsageCode,
  usageCodeOf,
  usageSourceText,
  usageSummaryText,
  type CityPackage,
  type CodeOrder,
  type Model,
} from "../src/index.js";
import { readJson } from "./helpers.js";

// Real exports of the small solution in test/fixtures/notes (one case each), see usage.test.ts.
const DIR = "packages/core/test/fixtures/notes/";
const load = (name: string) => readJson<Model>(`${DIR}${name}.model.json`);
const full = () => load("notes-usage-members");

const nodeOf = (city: CityPackage, name: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.strings[city.labelRef[i]!] === name) return i;
  throw new Error(`no building ${name}`);
};

describe("usage in the city package", () => {
  const city = buildCity(full()).city;
  if (!hasUsage(city)) throw new Error("the fixture has an analysis of use");
  const code = (name: string) => usageCodeOf(city.usage[nodeOf(city, name)]!);
  const bits = (name: string) => city.usage[nodeOf(city, name)]! & ~0x07;
  const why = (name: string) => city.usageWhy[nodeOf(city, name)]!;

  it("carries one verdict per building, as the provider wrote it", () => {
    expect(code("Program")).toBe(UsageCode.Root);
    expect(rootKindOf(why("Program"))).toBe("entryPoint");
    expect(code("OrderService")).toBe(UsageCode.Used);
    expect(code("Forgotten")).toBe(UsageCode.Unused);
    expect(bits("Forgotten")).toBe(0);
    expect(reasonsOf(why("Forgotten"))).toEqual(["noReferences"]);
    expect(doubtsOf(why("Forgotten"))).toEqual([]);
    expect(reasonsOf(why("IslandA"))).toEqual(["unreachable"]);
    expect(code("OnlyTests")).toBe(UsageCode.TestsOnly);
    expect(reasonsOf(why("OnlyTests"))).toEqual(["testsOnly"]);
    // Test projects are not judged; the ground carries nothing.
    expect(code("OnlyTestsCheck")).toBe(UsageCode.NotJudged);
    expect(city.usage[0]).toBe(UsageCode.None);
    expect(isCandidateCode(city.usage[nodeOf(city, "OnlyTests")]!)).toBe(true);
    expect(isCandidateCode(city.usage[nodeOf(city, "OrderService")]!)).toBe(false);
  });

  it("keeps the verdict and sets the note beside it", () => {
    // A doubt makes possible; the keep note does not change the verdict.
    expect(code("PluginLoader")).toBe(UsageCode.Unused);
    expect(bits("PluginLoader")).toBe(UsageBit.Possible | UsageBit.Kept);
    expect(doubtsOf(why("PluginLoader"))).toEqual(["nameInText"]);
    // What only kept code reaches is held by it.
    expect(bits("PluginHelper")).toBe(UsageBit.Held);
    // A suppressed rule keeps as well; an attribute is a root, declared and kept.
    expect(bits("Suppressed")).toBe(UsageBit.Kept);
    expect(code("Reflected")).toBe(UsageCode.Root);
    expect(rootKindOf(why("Reflected"))).toBe("declared");
    expect(bits("Reflected")).toBe(UsageBit.Kept);
    const info = city.usageInfo;
    expect(info.kept.map((k) => [city.strings[city.labelRef[k.node]!], k.form, k.text ?? k.via])).toEqual(
      expect.arrayContaining([
        ["PluginLoader", "comment", "Loaded by name from plugins.json."],
        ["Reflected", "attribute", "UsedImplicitly"],
        ["Suppressed", "suppression", "CA1812"],
      ]),
    );
    expect(info.kept).toHaveLength(3);
    expect(info.held).toEqual([{ node: nodeOf(city, "PluginHelper"), by: "PluginLoader" }]);
  });

  it("names where the verdict comes from", () => {
    const info = city.usageInfo;
    expect(info.provider).toBe("aicb");
    expect(info.analysis).toBe(1);
    expect(info.roots).toMatchObject({ entryPoint: 2, declared: 1 });
    expect(info.limits.length).toBeGreaterThan(0);
    expect(info.notJudgedProjects).toBe(0);
    expect(usageSourceText(info)).toBe(`analysis by aicb ${info.providerVersion}, 2026-11-26`);
  });

  it("groups unused types that refer only to each other into islands", () => {
    const islands = city.usageInfo.islands.map((g) => g.map((n) => city.strings[city.labelRef[n]!]).sort());
    expect(islands).toHaveLength(2);
    expect(islands).toEqual(expect.arrayContaining([["IslandA", "IslandB"], ["PluginHelper", "PluginLoader"]]));
    for (const g of city.usageInfo.islands) expect([...g].sort((a, b) => a - b)).toEqual(g);
  });

  it("lists the unused members of used types, not those of a candidate", () => {
    const members = city.usageInfo.members;
    expect(members.map((m) => m.name).sort()).toEqual(["Rounded", "Unused"]);
    const rounded = members.find((m) => m.name === "Rounded")!;
    expect(rounded.node).toBe(nodeOf(city, "OrderService"));
    expect(usageCodeOf(rounded.verdict)).toBe(UsageCode.Unused);
    expect(rounded.verdict & UsageBit.Possible).toBe(UsageBit.Possible);
    expect(doubtsOf(rounded.why)).toEqual(["publicInLibrary"]);
    // A caution note keeps nothing.
    expect(rounded.note).toBeUndefined();
    expect(members.find((m) => m.name === "Unused")!.verdict).toBe(UsageCode.Unused);
  });

  it("survives the transport", () => {
    const back = decodeCity(JSON.parse(JSON.stringify(encodeCity(city))));
    expect(hasUsage(back)).toBe(true);
    expect([...back.usage!]).toEqual([...city.usage]);
    expect([...back.usageWhy!]).toEqual([...city.usageWhy]);
    expect(back.usageInfo).toEqual(city.usageInfo);
  });

  it("writes nothing without an analysis of use, and nothing on building land", () => {
    const plain = buildCity(load("plain")).city;
    expect(hasUsage(plain)).toBe(false);
    expect(plain.usage).toBeUndefined();
    expect(plain.usageInfo).toBeUndefined();
    expect(usageCandidates(plain)).toEqual([]);
    expect(summarizeUsage(plain).candidates).toBe(0);
    const site: CityPackage = { ...buildCity(full()).city, stage: "site", usage: undefined as never, usageWhy: undefined as never, usageInfo: undefined as never };
    attachUsage(site, full());
    expect(site.usage).toBeUndefined();
    // Members only with the members in the model.
    const typesOnly = buildCity(load("notes-usage-types")).city;
    expect(hasUsage(typesOnly)).toBe(true);
    expect(typesOnly.usageInfo!.members).toEqual([]);
  });

  it("lists the candidates by confidence, then by lines", () => {
    const list = usageCandidates(city);
    const rank = { likely: 0, possible: 1, kept: 2 } as const;
    for (let k = 1; k < list.length; k++) {
      const a = list[k - 1]!;
      const b = list[k]!;
      expect(rank[a.confidence]).toBeLessThanOrEqual(rank[b.confidence]);
      if (a.confidence === b.confidence) expect(a.lines).toBeGreaterThanOrEqual(b.lines);
    }
    const by = (name: string) => list.find((c) => c.name === name)!;
    expect(by("Forgotten")).toMatchObject({ level: "type", state: "unused", confidence: "likely", reasons: ["noReferences"], doubts: [] });
    expect(by("IslandA")).toMatchObject({ confidence: "likely", island: 2 });
    expect(by("OnlyTests")).toMatchObject({ state: "testsOnly", confidence: "likely" });
    expect(by("PluginLoader")).toMatchObject({ confidence: "kept", keptBy: "note", note: "Loaded by name from plugins.json.", doubts: ["nameInText"] });
    expect(by("PluginHelper")).toMatchObject({ confidence: "kept", keptBy: "held", note: "needed by PluginLoader, which is kept" });
    expect(by("Suppressed")).toMatchObject({ confidence: "kept", note: "suppressed rule CA1812" });
    expect(by("OrderService.Rounded")).toMatchObject({ level: "member", confidence: "possible", doubts: ["publicInLibrary"], node: nodeOf(city, "OrderService") });
    expect(by("OrderService.Unused")).toMatchObject({ level: "member", confidence: "likely" });
    // Roots and used types are no candidates, whatever notes they carry.
    expect(list.some((c) => c.name === "Reflected" || c.name === "OrderService")).toBe(false);
  });

  it("counts them, and says the total in one line", () => {
    const s = summarizeUsage(city);
    // Types: Forgotten, IslandA, IslandB, OnlyTests, Text; members: Rounded, Unused. Kept: PluginLoader, PluginHelper, Suppressed.
    expect(s).toMatchObject({ candidates: 7, likely: 6, possible: 1, testsOnly: 1, types: 5, members: 2, typesWithMembers: 1, kept: 3, islands: 2, notJudged: 1 });
    expect(usageSummaryText(s)).toMatch(/^7 candidates · about \d+ lines · 3 kept$/);
    expect(usageSummaryText({ ...s, candidates: 1, lines: 0, kept: 0 })).toBe("1 candidate");
  });

  it("counts what the user keeps outside the model as kept", () => {
    const forgotten = city.strings[city.idRef[nodeOf(city, "Forgotten")]!]!;
    const order = (state: CodeOrder["state"], target: string): CodeOrder => ({ id: 1, action: "add", kind: "keep", target, name: "x", file: "x.cs", line: 1, reason: "Needed by the installer.", comment: "", state, createdAt: "", changedAt: "" });
    const member = city.usageInfo.members.find((m) => m.name === "Unused")!.id;
    const kept = keptByUser([order("found", forgotten), order("waiting", "t:other")], [{ target: member, name: "x", kind: "keep", reason: "Called by a script.", savedAt: "" }, { target: "t:c", name: "c", kind: "caution", reason: "no", savedAt: "" }]);
    expect([...kept.keys()].sort()).toEqual([forgotten, member].sort());
    const list = usageCandidates(city, kept);
    expect(list.find((c) => c.name === "Forgotten")).toMatchObject({ confidence: "kept", keptBy: "user", note: "Needed by the installer. (line in the file, not yet analysed)" });
    expect(list.find((c) => c.name === "OrderService.Unused")).toMatchObject({ confidence: "kept", keptBy: "user", note: "Called by a script. (local note)" });
    expect(summarizeUsage(city, list)).toMatchObject({ candidates: 5, kept: 5 });
    // The model's own note wins over a local one.
    const loader = city.strings[city.idRef[nodeOf(city, "PluginLoader")]!]!;
    expect(usageCandidates(city, new Map([[loader, "mine"]])).find((c) => c.name === "PluginLoader")!.keptBy).toBe("note");
  });

  it("has a sentence for every reason, doubt and kind of root, and room for them in the column", () => {
    for (const r of USAGE_REASONS) expect(USAGE_REASON_TEXT[r].sentence).toMatch(/\.$/);
    for (const d of USAGE_DOUBTS) expect(USAGE_DOUBT_TEXT[d].sentence).toMatch(/\.$/);
    for (const k of ROOT_KINDS) expect(ROOT_KIND_TEXT[k].length).toBeGreaterThan(3);
    expect(USAGE_REASONS.length).toBeLessThanOrEqual(USAGE_WHY_REASONS_MAX);
    expect(USAGE_DOUBTS.length).toBeLessThanOrEqual(USAGE_WHY_DOUBTS_MAX);
    // Every known reason and doubt comes back from its bit.
    const model = full();
    const t = model.types.find((x) => x.name === "Forgotten")!;
    t.usage = { state: "unused", confidence: "possible", reasons: [...USAGE_REASONS, "somethingNew"], doubts: [...USAGE_DOUBTS, "alsoNew"] };
    const all = buildCity(model).city;
    const node = nodeOf(all, "Forgotten");
    expect(reasonsOf(all.usageWhy![node]!)).toEqual([...USAGE_REASONS]);
    expect(doubtsOf(all.usageWhy![node]!)).toEqual([...USAGE_DOUBTS]);
    expect(rootKindOf(0)).toBeNull();
  });
});
