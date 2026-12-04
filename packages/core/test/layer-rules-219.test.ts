// Readers of AICB 0.5.530.219 and .220: source.filter, the layer rules in the model
// (analyses.layers.rules, types[].layerRule), a rule's project, and the plan built on them. What the plan expects was
// measured to be what AICB 0.5.530.220 exports after writing it.
import { describe, expect, it } from "vitest";
import {
  EXPORT_INCLUDE,
  EXPORT_PARTS,
  layerRuleLine,
  layerRuleMatches,
  layerRuleOrigin,
  layerRulesBase,
  layerRulesFor,
  layerRulesJson,
  layerRulesPlanLines,
  matchLayerRule,
  ModelHeadReader,
  namespaceId,
  projectNameLayers,
  readLayerRules,
  readModelLayerRules,
  ruleText,
  SIDECAR_LAYER_PROFILE,
  solutionPathOf,
  type LayerRule,
  type Model,
} from "../src/index.js";
import { readJson, validators } from "./helpers.js";

type T = [project: string, ns: string, name: string, layer?: [value: string, source: string], layerRule?: number];

/** A model as AICB writes it: layers with their origin, the rules, and the rule that decided per type. */
function model(types: T[], rules: LayerRule[] | null, options: { tests?: string[]; profile?: string } = {}): Model {
  const names = [...new Set(types.map((t) => t[0]))];
  return {
    projects: names.map((n) => ({ id: `p:${n}`, name: n, path: `src/${n}/${n}.csproj`, folder: null, isTest: options.tests?.includes(n) ?? false, analyzed: true })),
    types: types.map(([p, ns, name, layer, layerRule]) => ({
      id: `t:${p}|${ns}.${name}`,
      project: `p:${p}`,
      ns,
      name,
      ...(layer ? { layer: { value: layer[0], source: layer[1] } } : {}),
      ...(layerRule !== undefined ? { layerRule } : {}),
    })),
    analyses: {
      layers: {
        version: 1,
        order: ["Contracts", "Domain", "Application", "Infrastructure", "Presentation"],
        ...(rules === null ? {} : { rules: rules.map((r) => ({ ...r, matchType: r.matchType ?? "Contains" })) }),
        ...(options.profile ? { profile: options.profile } : {}),
      },
    },
  } as unknown as Model;
}

const id = (p: string, ns: string, name: string) => `t:${p}|${ns}.${name}`;

/** Contracts and Infrastructure share a namespace; a tag in Core; a host whose name gives no layer. */
const mixed = (rules: LayerRule[] | null = []) =>
  model(
    [
      ["Shop.Contracts", "Shop.Contracts", "IOrder", ["Contracts", "rule"]],
      ["Shop.Contracts", "Shop.Contracts", "Order", ["Contracts", "rule"]],
      ["Shop.Infrastructure", "Shop.Contracts", "Probe", ["Infrastructure", "rule"]],
      ["Shop.Infrastructure", "Shop.Infrastructure", "Store", ["Infrastructure", "rule"]],
      ["Shop.Core", "Shop.Core.Helpers", "Clamp", ["Domain", "rule"]],
      ["Shop.Core", "Shop.Core.Helpers", "Tagged", ["Presentation", "explicit"]],
      ["Shop.Console", "Shop.Console", "Runner"],
      ["Shop.Console", "", "Program", ["Presentation", "inferred"]],
    ],
    rules,
  );

describe("the model's layer rules", () => {
  it("reads them, with a project, and tells a model without them", () => {
    const m = mixed([{ pattern: ".Core", layer: "Shared" }, { pattern: "Shop.Contracts", matchType: "Exact", layer: "Domain", project: "Shop.Contracts" }]);
    expect(readModelLayerRules(m)).toEqual({
      rules: [{ pattern: ".Core", matchType: "Contains", layer: "Shared" }, { pattern: "Shop.Contracts", matchType: "Exact", layer: "Domain", project: "Shop.Contracts" }],
      foreign: [],
      profile: null,
    });
    expect(readModelLayerRules(mixed(null))).toBeNull();
    expect(readModelLayerRules({})).toBeNull();
  });

  it("reads a project as AICB reads a file: empty or null is none, another value is no rule", () => {
    expect(
      readLayerRules([
        { pattern: "a", layer: "X", project: " Shop.Web " },
        { pattern: "b", layer: "X", project: "" },
        { pattern: "c", layer: "X", project: null },
        { pattern: "d", layer: "X", project: 3 },
      ]),
    ).toEqual({ rules: [{ pattern: "a", layer: "X", project: "Shop.Web" }, { pattern: "b", layer: "X" }, { pattern: "c", layer: "X" }], foreign: [3] });
  });

  it("matches a rule with a project only for that project, the target framework of the project's name left out", () => {
    const rule: LayerRule = { pattern: "Shop", matchType: "StartsWith", layer: "X", project: "shop.web" };
    expect(layerRuleMatches(rule, "Shop.Web", "Shop.Web")).toBe(true);
    expect(layerRuleMatches(rule, "Shop.Web", "Shop.Web(net8.0)")).toBe(true);
    expect(layerRuleMatches(rule, "Shop.Web", "Shop.Api")).toBe(false);
    // Never where the project is not known.
    expect(layerRuleMatches(rule, "Shop.Web")).toBe(false);
    // A framework written in the rule matches nothing (measured on AICB 0.5.530.220).
    expect(layerRuleMatches({ ...rule, project: "Shop.Web(net8.0)" }, "Shop.Web", "Shop.Web(net8.0)")).toBe(false);
    expect(matchLayerRule([rule, { pattern: "Shop", layer: "Y" }], "Shop.Web", "Shop.Api")).toBe(1);
    expect(layerRulesJson([rule])).toBe('[{"pattern":"Shop","matchType":"StartsWith","layer":"X","project":"shop.web"}]');
    expect(ruleText(rule)).toBe("StartsWith Shop → X (only shop.web)");
  });
});

describe("which rules a plan builds on", () => {
  const rules: LayerRule[] = [{ pattern: ".Core", matchType: "Contains", layer: "Shared" }];
  const sidecar = () => model([["Shop.Core", "Shop.Core", "A", ["Shared", "rule"], 0]], rules, { profile: SIDECAR_LAYER_PROFILE });

  it("takes the model's rules where the file agrees or was not read", () => {
    expect(layerRulesBase(sidecar(), { rules: [{ pattern: ".core", layer: "Shared" }] })).toMatchObject({ from: "model", differs: false, note: null, foreign: [] });
    expect(layerRulesBase(sidecar())).toMatchObject({ from: "model", differs: false, rules, note: expect.stringContaining("was not read") });
  });

  it("takes the file where it changed since the analysis, and says so", () => {
    const now = { pattern: "Shop.Web", matchType: "StartsWith", layer: "Presentation" };
    expect(layerRulesBase(sidecar(), { rules: [...rules, now] })).toMatchObject({ from: "file", differs: true, rules: [...rules, now], note: expect.stringContaining("a write builds on the file") });
    // Emptied since: the file, too.
    expect(layerRulesBase(sidecar(), { rules: [] })).toMatchObject({ from: "file", differs: true, rules: [] });
    // An entry no writer may keep stays visible.
    expect(layerRulesBase(sidecar(), { rules: [...rules, { pattern: "", layer: "X" }] })).toMatchObject({ from: "file", foreign: [1] });
  });

  it("keeps the rules of another profile when the file has none", () => {
    const m = model([["Shop.Core", "Shop.Core", "A", ["Shared", "rule"], 0]], rules, { profile: "Clean Architecture" });
    expect(layerRulesBase(m, { rules: [] })).toMatchObject({ from: "model", differs: false, rules, note: expect.stringContaining('the profile "Clean Architecture"') });
  });

  it("takes the file for a model without rules, and says when neither is known", () => {
    expect(layerRulesBase(mixed(null), { rules })).toMatchObject({ from: "file", differs: false, note: null, rules });
    expect(layerRulesBase(mixed(null))).toMatchObject({ from: "unknown", rules: [], note: expect.stringContaining("not known") });
  });

  it("is the default base of a plan", () => {
    const m = model([["Shop.Core", "Shop.Core", "A", ["Shared", "rule"], 0]], rules);
    expect(layerRulesFor(m, []).kept.map((k) => k.rule)).toEqual(rules);
    expect(layerRulesFor(m, [], []).kept).toEqual([]);
  });
});

describe("rules limited to a project", () => {
  const picks = [
    { node: "p:Shop.Contracts", layer: "Domain" },
    { node: "p:Shop.Infrastructure", layer: "Infrastructure" },
  ];

  it("without them a shared namespace is a conflict: one layer for both projects", () => {
    const plan = layerRulesFor(mixed(), picks);
    expect(plan.conflicts).toEqual([{ namespace: "Shop.Contracts", layers: ["Domain", "Infrastructure"] }]);
    expect(plan.preview.get(id("Shop.Contracts", "Shop.Contracts", "IOrder"))!.layer).toBe("Infrastructure");
    expect(plan.rules.every((r) => r.project === undefined)).toBe(true);
  });

  it("with them each project gets its layer there, and only the shared namespace is limited", () => {
    const plan = layerRulesFor(mixed(), picks, [], { projectRules: true });
    expect(plan.generated.map(ruleText)).toEqual([
      "Exact Shop.Contracts → Domain (only Shop.Contracts)",
      "Exact Shop.Contracts → Infrastructure (only Shop.Infrastructure)",
      "StartsWith Shop.Infrastructure → Infrastructure",
    ]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.spills).toEqual([]);
    expect(plan.preview.get(id("Shop.Contracts", "Shop.Contracts", "IOrder"))!.layer).toBe("Domain");
    expect(plan.preview.get(id("Shop.Infrastructure", "Shop.Contracts", "Probe"))!.layer).toBe("Infrastructure");
    expect(plan.needsProjectRules).toBe(false);
    expect(layerRulesPlanLines(plan)).toContain("2 new rules limited to one project, so the other projects in the same namespace keep their layer.");
  });

  it("limits a rule only where another project would get the layer too", () => {
    const only = layerRulesFor(mixed(), [{ node: "p:Shop.Contracts", layer: "Domain" }], [], { projectRules: true });
    expect(only.generated).toEqual([{ pattern: "Shop.Contracts", matchType: "Exact", layer: "Domain", project: "Shop.Contracts" }]);
    expect(only.spills).toEqual([]);
    expect(only.preview.has(id("Shop.Infrastructure", "Shop.Contracts", "Probe"))).toBe(false);
    // Without the limit the other project's type would get it as well.
    expect(layerRulesFor(mixed(), [{ node: "p:Shop.Contracts", layer: "Domain" }]).spills).toHaveLength(1);
    // Both picked with one layer: one rule without project.
    const same = layerRulesFor(mixed(), picks.map((p) => ({ ...p, layer: "Domain" })), [], { projectRules: true });
    expect(same.generated.every((r) => r.project === undefined)).toBe(true);
  });

  it("keeps the rules of the file as they are, and replaces or removes a limited one only for its project", () => {
    const base: LayerRule[] = [
      { pattern: "Shop.Contracts", matchType: "Exact", layer: "Contracts", project: "shop.contracts" },
      { pattern: "Shop.Contracts", matchType: "Exact", layer: "Shared", project: "Shop.Infrastructure" },
      { pattern: ".Helpers", matchType: "EndsWith", layer: "Shared" },
    ];
    const plan = layerRulesFor(mixed(base), [{ node: "p:Shop.Contracts", layer: "Domain" }], base, { projectRules: true });
    expect(plan.replaced.map((r) => r.index)).toEqual([0]);
    expect(plan.kept.map((k) => [k.index, k.status])).toEqual([[1, "active"], [2, "active"]]);
    expect(plan.kept[1]!.rule).toEqual(base[2]);
    const gone = layerRulesFor(mixed(base), [{ node: "p:Shop.Infrastructure", layer: null }], base, { projectRules: true });
    expect(gone.removed.map((r) => r.index)).toEqual([1]);
  });

  it("says when rules of the file need a provider that keeps a project", () => {
    const base: LayerRule[] = [{ pattern: "Shop.Contracts", matchType: "Exact", layer: "Domain", project: "Shop.Contracts" }];
    const plan = layerRulesFor(mixed(base), [{ node: "p:Shop.Core", layer: "Domain" }], base);
    expect(plan.needsProjectRules).toBe(true);
    expect(layerRulesPlanLines(plan).some((l) => l.includes("cannot be written with it"))).toBe(true);
  });
});

describe("tags and types that lose their rule", () => {
  const rules: LayerRule[] = [
    { pattern: "Shop.Core.Helpers", matchType: "StartsWith", layer: "Shared" },
    { pattern: "Shop.Console", matchType: "StartsWith", layer: "Application" },
    { pattern: "Shop.Contracts", matchType: "StartsWith", layer: "Domain" },
  ];
  const ruled = () =>
    model(
      [
        ["Shop.Contracts", "Shop.Contracts", "IOrder", ["Domain", "rule"], 2],
        ["Shop.Core", "Shop.Core.Helpers", "Clamp", ["Shared", "rule"], 0],
        ["Shop.Core", "Shop.Core", "Money", ["Domain", "rule"]],
        ["Shop.Core", "Shop.Core.Helpers", "Tagged", ["Presentation", "explicit"]],
        ["Shop.Console", "Shop.Console", "Runner", ["Application", "rule"], 1],
        ["Shop.Console", "", "Program", ["Presentation", "inferred"]],
      ],
      rules,
    );

  it("tells what a project's name gives from the types no rule decided", () => {
    expect([...projectNameLayers(ruled())]).toEqual([["p:Shop.Core", "Domain"], ["p:Shop.Console", null]]);
    expect(projectNameLayers(mixed(null)).size).toBe(0);
  });

  it("previews the fall back to the project's name, and leaves open what only the next analysis knows", () => {
    const plan = layerRulesFor(ruled(), [
      { node: "p:Shop.Core", layer: null },
      { node: "p:Shop.Console", layer: null },
      { node: "p:Shop.Contracts", layer: null },
    ]);
    expect(plan.removed).toHaveLength(3);
    expect(plan.fallbacksKnown).toBe(true);
    expect(plan.fallbacks.get(id("Shop.Core", "Shop.Core.Helpers", "Clamp"))).toEqual({ layer: "Domain", by: "projectName" });
    expect(plan.fallbacks.get(id("Shop.Console", "Shop.Console", "Runner"))).toEqual({ layer: null, by: "role" });
    expect(plan.fallbacks.get(id("Shop.Contracts", "Shop.Contracts", "IOrder"))).toEqual({ layer: null, by: "unknown" });
    // The tagged type and those no rule decided are not touched.
    expect(plan.fallbacks.size).toBe(3);
    expect(plan.changed).toBe(1);
    expect(layerRulesPlanLines(plan)).toEqual(
      expect.arrayContaining([
        "1 type loses its rule and takes the layer of the project's name (Domain).",
        "2 types lose their rule; the layer then (from the project's name or the role) is known only after the next analysis.",
      ]),
    );
  });

  it("keeps the layer of a tag: a tag goes before every rule", () => {
    const plan = layerRulesFor(ruled(), [{ node: "p:Shop.Core", layer: "Application" }]);
    expect(plan.tagged).toBe(1);
    expect(plan.preview.has(id("Shop.Core", "Shop.Core.Helpers", "Tagged"))).toBe(false);
    expect(layerRulesPlanLines(plan)).toContain("1 type keeps the layer of its <ai layer> tag: a tag goes before every rule.");
  });

  it("cannot tell a fall back for a model without rules", () => {
    const plan = layerRulesFor(mixed(null), [{ node: namespaceId("p:Shop.Core", "Shop.Core.Helpers"), layer: null }]);
    expect(plan.fallbacksKnown).toBe(false);
    expect(plan.fallbacks.size).toBe(0);
  });
});

describe("where a type's layer came from (lens)", () => {
  const rules: LayerRule[] = [{ pattern: "Nothing", layer: "X" }, { pattern: "Shop.Domain", matchType: "StartsWith", layer: "Domain" }, { pattern: "Shop.Common", matchType: "Exact", layer: "Shared", project: "Shop.Web" }];
  const m = model(
    [
      ["Shop.Web", "Shop.Domain", "A", ["Domain", "rule"], 1],
      ["Shop.Web", "Shop.Common", "B", ["Shared", "rule"], 2],
      ["Shop.Web", "Shop.Web", "C", ["Presentation", "rule"]],
      ["Shop.Web", "Shop.Web", "D", ["Presentation", "inferred"]],
    ],
    rules,
  );
  const line = (i: number, of: Model = m) => layerRuleLine(of, of.types[i]!);

  it("names the rule, counted from 1, or the project's name", () => {
    expect(line(0)).toBe("Layer from rule 2: StartsWith Shop.Domain");
    expect(line(1)).toBe("Layer from rule 3: Exact Shop.Common (only Shop.Web)");
    expect(line(2)).toBe("Layer from the project name: no rule matched");
    expect(line(3)).toBeNull();
    expect(layerRuleOrigin(m, m.types[0]!)).toEqual({ by: "rule", index: 1, rule: rules[1] });
    const none = model([["Shop.Web", "Shop.Web", "C", ["Presentation", "rule"]]], []);
    expect(line(0, none)).toBe("Layer from the project name: the analysis had no layer rules");
  });

  it("says nothing for a model without rules: either could be it", () => {
    const old = mixed(null);
    expect(old.types.map((t) => layerRuleLine(old, t))).toEqual(old.types.map(() => null));
  });
});

describe("source.filter", () => {
  it("names the solution a model belongs to: the filter before the solution", () => {
    expect(solutionPathOf({ solution: "C:/r/App.sln", filter: "C:/r/sub/Part.slnf" })).toBe("C:/r/sub/Part.slnf");
    expect(solutionPathOf({ solution: "C:/r/App.sln" })).toBe("C:/r/App.sln");
    expect(solutionPathOf({ solution: "C:/r/App.sln", filter: "C:/r/Other.sln" })).toBe("C:/r/App.sln");
    expect(solutionPathOf({ solution: "C:/r/App.sln", filter: 3 as unknown as string })).toBe("C:/r/App.sln");
    expect(solutionPathOf(null)).toBe("");
  });

  it("is read from the head of a model file", () => {
    const reader = new ModelHeadReader();
    reader.write('{"schema":"codecivitas.model/0.1","source":{"provider":"aicb","solution":"C:/r/App.sln","filter":"C:/r/Part.slnf","files":[],"revision":"v2:1"},"projects":[]}');
    expect(reader.head()?.source).toMatchObject({ solution: "C:/r/App.sln", filter: "C:/r/Part.slnf", revision: "v2:1" });
  });
});

describe("contract", () => {
  it("knows the part layerRules", () => {
    expect(EXPORT_PARTS).toContain("layerRules");
  });

  it("accepts the fields in the schema, and refuses null", () => {
    const { model: validate } = validators();
    const data = readJson<any>("schema/examples/facts.model.json");
    data.source.filter = "C:/r/Part.slnf";
    data.analyses.layers.rules.push({ pattern: "x", matchType: "AnotherKind", layer: "Y" });
    expect(validate(data)).toBe(true);
    data.analyses.layers.rules[0].project = null;
    expect(validate(data)).toBe(false);
  });
});

describe("the layerRules part", () => {
  it("is asked for by default", () => {
    expect(EXPORT_INCLUDE).toContain("layerRules");
  });
});
