// The server side of the readers for AICB .219/.220: the path a model's lists belong to
// (`source.filter`), and the layer rules on the base core reads from the analysis.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { namespaceId, type Model } from "@codecivitas/core";
import { previewLayerRules, writeLayerRules, type LayerRulesContext } from "../src/layer-rules.js";
import { keyPathOf } from "../src/store.js";

const shop = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/shop.model.json", import.meta.url)), "utf8")) as Model;
const BILLING = namespaceId("p:Shop.Core", "Shop.Billing");

describe("the path of a model made through a solution filter", () => {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-slnf-"));
  mkdirSync(join(dir, "src"));
  const solution = join(dir, "src", "Shop.sln");
  const filter = join(dir, "Part.slnf");
  writeFileSync(filter, JSON.stringify({ solution: { path: "src\\Shop.sln", projects: [] } }));
  const source = (over: object) => ({ provider: "aicb", solution, ...over }) as Model["source"];

  it("is the filter when the file filters exactly that solution", () => {
    expect(keyPathOf(source({ filter }))).toBe(filter);
    expect(keyPathOf(source({}))).toBe(solution);
  });

  it("is the solution for a filter of another one, a missing file, a relative or network path", () => {
    const other = join(dir, "Other.slnf");
    writeFileSync(other, JSON.stringify({ solution: { path: "src\\Other.sln" } }));
    for (const bad of [other, join(dir, "Gone.slnf"), "Part.slnf", "\\\\host\\share\\Part.slnf", join(dir, "src", "Shop.sln")]) {
      expect(keyPathOf(source({ filter: bad }))).toBe(solution);
    }
  });
});

describe("layer rules on the base of the analysis", () => {
  const ctx = (model: Model, file: unknown[]): LayerRulesContext => ({
    solution: "C:/src/Shop.sln",
    model,
    provider: null,
    readFile: () => ({ path: "C:/src/Shop.aicb.json", exists: true, rules: file }),
  });
  const judged = (rules: object[], version: string): Model => {
    const m = shop();
    m.analyses = { ...m.analyses, layers: { rules, profile: null } } as Model["analyses"];
    m.source = { ...m.source, providerVersion: version };
    return m;
  };
  const scoped = { pattern: "Legacy", matchType: "Exact", layer: "Domain", project: "Shop.Core" };

  it("says when the file changed since the analysis, and builds on the file", async () => {
    const a = await previewLayerRules(ctx(judged([{ pattern: "A", matchType: "Exact", layer: "Web" }], "0.5.530.220"), [{ pattern: "Legacy", matchType: "Exact", layer: "Domain" }]), [{ node: BILLING, layer: "Domain" }]);
    expect(a.base).toMatchObject({ from: "file", differs: true });
    expect(a.lines[0]).toMatch(/other layer rules than this analysis/);
    expect(a.kept.map((k) => k.rule.pattern)).toEqual(["Legacy"]);
  });

  it("does not write rules limited to a project with an AICB that would drop the project", async () => {
    const old = ctx(judged([scoped], "0.5.530.216"), [scoped]);
    const preview = await previewLayerRules(old, [{ node: BILLING, layer: "Domain" }]);
    expect(preview.needsProjectRules).toBe(true);
    const written = await writeLayerRules(old, [{ node: BILLING, layer: "Domain" }]);
    expect(written).toMatchObject({ written: false, blocked: "needsProjectRules" });
    expect(written.call).toBeUndefined();
    const current = await writeLayerRules(ctx(judged([scoped], "0.5.530.220"), [scoped]), [{ node: BILLING, layer: "Domain" }]);
    expect(current.blocked).toBeUndefined();
    expect(current.call).toMatch(/apply_solution_config/);
  });
});
