// Layer rules written back to the provider. The rules follow what AICB
// 0.5.530.216 was measured to do: namespace match without regard to case, the first matching rule wins.
import { describe, expect, it } from "vitest";
import {
  layerRuleMatches,
  layerRulesFor,
  layerRulesJson,
  layerRulesPlanLines,
  matchLayerRule,
  namespaceId,
  readLayerRules,
  ruleText,
  type Model,
} from "../src/index.js";

function model(types: [project: string, ns: string, layer?: string][], tests: string[] = []): Model {
  const names = [...new Set([...types.map((t) => t[0]), ...tests])];
  return {
    projects: names.map((n) => ({ id: `p:${n}`, name: n, path: `src/${n}/${n}.csproj`, folder: null, isTest: tests.includes(n), analyzed: true })),
    types: types.map(([p, ns, layer], i) => ({ id: `t:${p}|${ns}.T${i}`, project: `p:${p}`, ns, name: `T${i}`, ...(layer ? { layer: { value: layer, source: "rule" } } : {}) })),
    analyses: { layers: { version: 1, order: ["Contracts", "Domain", "Application", "Infrastructure", "Presentation"] } },
  } as unknown as Model;
}

const shop = () =>
  model(
    [
      ["Shop.Core", "Shop.Core", "Domain"],
      ["Shop.Core", "Shop.Core.Models", "Domain"],
      ["Shop.Core", "Shop.Core.Services", "Domain"],
      ["Shop.Web", "Shop.Web", "Presentation"],
      ["Shop.Web", "Shop.Web.Controllers", "Presentation"],
      ["Shop.Data", "Shop.Data", "Infrastructure"],
      ["Shop.Data", "Shop.CoreExtras", "Infrastructure"],
      ["Shop.Web", "", "Presentation"],
      ["Shop.Tests", "Shop.Core.Tests"],
    ],
    ["Shop.Tests"],
  );

describe("matching as AICB matches", () => {
  it("matches namespaces by type, without regard to case, and the first rule wins", () => {
    expect(layerRuleMatches({ pattern: "shop.core", matchType: "StartsWith", layer: "X" }, "Shop.Core.Models")).toBe(true);
    expect(layerRuleMatches({ pattern: ".Core", layer: "X" }, "Shop.Core")).toBe(true);
    expect(layerRuleMatches({ pattern: ".Core", layer: "X" }, "Shop.ApplicationCore")).toBe(false);
    expect(layerRuleMatches({ pattern: "Models", matchType: "EndsWith", layer: "X" }, "Shop.Core.Models")).toBe(true);
    expect(layerRuleMatches({ pattern: "Shop.Core", matchType: "Exact", layer: "X" }, "Shop.Core.Models")).toBe(false);
    const rules = [{ pattern: "Shop", matchType: "StartsWith" as const, layer: "A" }, { pattern: "Shop.Core", matchType: "StartsWith" as const, layer: "B" }];
    expect(matchLayerRule(rules, "Shop.Core")).toBe(0);
    expect(matchLayerRule([...rules].reverse(), "Shop.Core")).toBe(0);
    expect(matchLayerRule(rules, "Other")).toBe(-1);
  });

  it("reads the rules of a file and names entries AICB would refuse", () => {
    expect(readLayerRules([{ pattern: ".Core", matchType: "Contains", layer: "Domain" }, { pattern: "", layer: "X" }, { pattern: "a", matchType: "Regex", layer: "X" }, { pattern: "b", layer: "Y" }, "x"])).toEqual({
      rules: [{ pattern: ".Core", matchType: "Contains", layer: "Domain" }, { pattern: "b", layer: "Y" }],
      foreign: [1, 2, 4],
    });
    expect(readLayerRules(undefined)).toEqual({ rules: [], foreign: [] });
  });

  it("writes every rule with its matchType", () => {
    expect(layerRulesJson([{ pattern: ".Web", layer: "Presentation" }])).toBe('[{"pattern":".Web","matchType":"Contains","layer":"Presentation"}]');
    expect(layerRulesJson([])).toBe("[]");
  });
});

describe("rules from picks", () => {
  it("gives a city the shortest prefix that is unique, with a boundary where the text is not", () => {
    const plan = layerRulesFor(shop(), [{ node: "p:Shop.Web", layer: "Presentation" }, { node: "p:Shop.Core", layer: "Application" }]);
    // "Shop.Core" also starts "Shop.CoreExtras" (another project): Exact and "Shop.Core." instead of one StartsWith.
    // The test namespace "Shop.Core.Tests" lies below, but tests carry no layer, so it does not block the prefix.
    // The longer pattern first (the first match wins), Exact before StartsWith, then by text.
    expect(plan.generated.map(ruleText)).toEqual(["StartsWith Shop.Core. → Application", "Exact Shop.Core → Application", "StartsWith Shop.Web → Presentation"]);
    expect(plan.rules).toEqual(plan.generated);
    expect(plan.preview.get("t:Shop.Core|Shop.Core.Models.T1")).toEqual({ layer: "Application", rule: 0 });
    expect(plan.preview.has("t:Shop.Data|Shop.CoreExtras.T6")).toBe(false);
    expect(plan.changed).toBe(3);
    expect(plan.unreachable).toBe(1);
    expect(plan.spills).toEqual([]);
  });

  it("lets a district win over its city, whatever the order of the picks", () => {
    const picks = [
      { node: namespaceId("p:Shop.Core", "Shop.Core.Models"), layer: "Contracts" },
      { node: "p:Shop.Core", layer: "Domain" },
    ];
    const plan = layerRulesFor(shop(), picks);
    // A rule for Domain over Shop.Core and one for Models would be three rules as well: side by side at a tie.
    expect(plan.generated.map(ruleText)).toEqual(["StartsWith Shop.Core.Services → Domain", "StartsWith Shop.Core.Models → Contracts", "Exact Shop.Core → Domain"]);
    // A district over its city is meant, no conflict.
    expect(plan.conflicts).toEqual([]);
    expect(layerRulesFor(shop(), [...picks].reverse()).generated).toEqual(plan.generated);
  });

  it("names a conflict where two cities sharing a namespace get different layers; the later pick wins", () => {
    const m = model([
      ["Core", "Shop"],
      ["Web", "Shop"],
    ]);
    const plan = layerRulesFor(m, [{ node: "p:Core", layer: "Domain" }, { node: "p:Web", layer: "Presentation" }]);
    expect(plan.conflicts).toEqual([{ namespace: "Shop", layers: ["Domain", "Presentation"] }]);
    expect(plan.generated.map(ruleText)).toEqual(["StartsWith Shop → Presentation"]);
    // Both cities were named, so neither spills.
    expect(plan.spills).toEqual([]);
  });

  it("joins siblings with one layer under their common prefix", () => {
    const m = model([
      ["A", "Co.A"],
      ["B", "Co.B"],
    ]);
    expect(layerRulesFor(m, [{ node: "p:A", layer: "Domain" }, { node: "p:B", layer: "Domain" }]).generated.map(ruleText)).toEqual(["StartsWith Co → Domain"]);
    expect(layerRulesFor(m, [{ node: "p:A", layer: "Domain" }, { node: "p:B", layer: "Application" }]).generated.map(ruleText)).toEqual(["StartsWith Co.A → Domain", "StartsWith Co.B → Application"]);
  });

  it("covers a prefix with the layer most of it has, the others first, when that takes fewer rules", () => {
    const m = model([
      ["A", "Co.A"],
      ["B", "Co.B"],
      ["C", "Co.C"],
      ["D", "Co.D"],
      ["E", "Other"],
    ]);
    const picks = [
      { node: "p:A", layer: "Domain" },
      { node: "p:B", layer: "Domain" },
      { node: "p:C", layer: "Domain" },
      { node: "p:D", layer: "Application" },
    ];
    const plan = layerRulesFor(m, picks);
    expect(plan.generated.map(ruleText)).toEqual(["StartsWith Co.D → Application", "StartsWith Co → Domain"]);
    expect([...plan.preview].map(([id, v]) => [id.split("|")[1], v.layer])).toEqual([
      ["Co.A.T0", "Domain"],
      ["Co.B.T1", "Domain"],
      ["Co.C.T2", "Domain"],
      ["Co.D.T3", "Application"],
    ]);
  });

  it("names the types of another project a shared namespace reaches", () => {
    const m = model([
      ["Core", "Shop"],
      ["Core", "Shop.Billing"],
      ["Web", "Shop"],
    ]);
    const plan = layerRulesFor(m, [{ node: "p:Core", layer: "Domain" }]);
    expect(plan.generated.map(ruleText)).toEqual(["StartsWith Shop → Domain"]);
    expect(plan.spills).toEqual([{ project: "p:Web", namespace: "Shop", types: 1, layer: "Domain" }]);
    expect(layerRulesPlanLines(plan, (id) => id.slice(2)).join(" ")).toMatch(/Shop also holds 1 type of Web: they get Domain too/);
  });

  it("refuses what no rule can name", () => {
    const plan = layerRulesFor(shop(), [
      { node: "p:Shop.Tests", layer: "Domain" },
      { node: namespaceId("p:Shop.Web", ""), layer: "Domain" },
      { node: "t:Shop.Web|Shop.Web.T3", layer: "Domain" },
      { node: "p:Nope", layer: "Domain" },
      { node: "p:Shop.Web", layer: "x".repeat(61) },
    ]);
    expect(plan.refused).toEqual([
      { node: "p:Shop.Tests", reason: "test" },
      { node: namespaceId("p:Shop.Web", ""), reason: "global" },
      { node: "t:Shop.Web|Shop.Web.T3", reason: "unknown" },
      { node: "p:Nope", reason: "unknown" },
      { node: "p:Shop.Web", reason: "tooLong" },
    ]);
    expect(plan.rules).toEqual([]);
  });

  it("names a layer outside the order, which is not judged", () => {
    expect(layerRulesFor(shop(), [{ node: "p:Shop.Web", layer: "Toolbox" }]).unranked).toEqual(["Toolbox"]);
    expect(layerRulesFor(shop(), [{ node: "p:Shop.Web", layer: "presentation" }]).unranked).toEqual([]);
  });
});

describe("the rules of the file are never dropped silently", () => {
  const base = [
    { pattern: ".Web", matchType: "Contains" as const, layer: "Presentation" },
    { pattern: "Shop.Core.Models", matchType: "StartsWith" as const, layer: "Domain" },
    { pattern: "Legacy.", matchType: "StartsWith" as const, layer: "Infrastructure" },
    { pattern: "Shop.Data", matchType: "StartsWith" as const, layer: "Domain" },
    { pattern: "Data", matchType: "EndsWith" as const, layer: "Shared" },
  ];

  it("puts the new rules first and keeps every other rule in its order, saying what it still does", () => {
    const plan = layerRulesFor(shop(), [{ node: "p:Shop.Core", layer: "Application" }], base);
    expect(plan.rules.map(ruleText)).toEqual([
      "StartsWith Shop.Core. → Application",
      "Exact Shop.Core → Application",
      "Contains .Web → Presentation",
      "StartsWith Shop.Core.Models → Domain",
      "StartsWith Legacy. → Infrastructure",
      "StartsWith Shop.Data → Domain",
      "EndsWith Data → Shared",
    ]);
    expect(plan.kept.map((k) => [k.index, k.status])).toEqual([
      [0, "active"],
      [1, "shadowed"],
      [2, "idle"],
      [3, "active"],
      [4, "covered"],
    ]);
    expect(plan.replaced).toEqual([]);
    expect(plan.removed).toEqual([]);
    const lines = layerRulesPlanLines(plan).join(" ");
    expect(lines).toMatch(/Kept, but now covered by the new rules \(they decide no type\): StartsWith Shop.Core.Models → Domain/);
    expect(lines).toMatch(/Kept, matching no namespace of this solution: StartsWith Legacy. → Infrastructure/);
  });

  it("replaces a rule of the same pattern and match, and removes the rule of a place given no layer", () => {
    const plan = layerRulesFor(shop(), [{ node: "p:Shop.Data", layer: "Infrastructure" }], base);
    // Shop.Data's namespaces are Shop.Data and Shop.CoreExtras: two rules, the first with the pattern of a rule of the file.
    expect(plan.generated.map(ruleText)).toEqual(["StartsWith Shop.CoreExtras → Infrastructure", "StartsWith Shop.Data → Infrastructure"]);
    expect(plan.replaced).toEqual([{ rule: base[3], index: 3 }]);
    const removing = layerRulesFor(shop(), [{ node: namespaceId("p:Shop.Core", "Shop.Core.Models"), layer: null }], base);
    expect(removing.removed).toEqual([{ rule: base[1], index: 1 }]);
    expect(removing.generated).toEqual([]);
    expect(removing.rules).toEqual([base[0], base[2], base[3], base[4]]);
  });

  it("removes all rules only when asked: no picks keep the file as it is", () => {
    expect(layerRulesFor(shop(), [], base).rules).toEqual(base);
  });
});

describe("removing the rule of a place whose own namespace holds no type", () => {
  const types: [string, string][] = [["Lab.Core", "Lab.Core.Models"], ["Lab.Core", "Lab.Core.Services"], ["Lab.App", "Lab.App"]];
  const base = [{ pattern: "Lab.Core", matchType: "StartsWith" as const, layer: "Infrastructure" }, { pattern: ".Core", matchType: "Contains" as const, layer: "Domain" }];

  it("removes the prefix rule the project pick wrote, and keeps it where only a part is emptied", () => {
    const all = layerRulesFor(model(types), [{ node: "p:Lab.Core", layer: null }], base);
    expect(all.removed.map((r) => r.index)).toEqual([0]);
    expect(all.rules).toEqual([base[1]]);
    const part = layerRulesFor(model(types), [{ node: namespaceId("p:Lab.Core", "Lab.Core.Models"), layer: null }], base);
    expect(part.removed).toEqual([]);
  });
});
