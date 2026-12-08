// Layer rules through apply_solution_config (AICB 0.5.530.216), against the fake AICB.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AicbProvider,
  DEFAULT_AICB_LAUNCH,
  MIN_LAYER_RULE_PROJECT_VERSION,
  MIN_LAYER_RULES_VERSION,
  readLayerRulesFile,
  sidecarPathOf,
  type AicbLaunch,
  type LayeringPolicy,
} from "../src/index.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "./fake-version.js";

const fake = fileURLToPath(new URL("./fake-aicb.mjs", import.meta.url));
const providers: AicbProvider[] = [];
const launch = (env: Record<string, string> = {}): AicbLaunch => ({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env } });
async function start(env: Record<string, string> = {}, exportOnly = true): Promise<AicbProvider> {
  const p = await AicbProvider.start(launch(env), { exportOnly });
  providers.push(p);
  return p;
}
afterEach(async () => {
  await Promise.all(providers.splice(0).map((p) => p.close()));
});

/** Two starts of the fake (the provider's and a lean one for the call), each a Node process with the MCP SDK. */
const TWO_STARTS_MS = 30_000;
// Every test starts the fake at least once; under the load of a full parallel run a start takes seconds.
vi.setConfig({ testTimeout: 20_000 });
const RULES = JSON.stringify([{ pattern: "Shop.Core", matchType: "StartsWith", layer: "Domain" }]);

describe("writing layer rules (AICB 0.5.530.216)", () => {
  it("writes them through a lean AICB, keeps the domain map, and the next export reads them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const solution = join(dir, "Shop.sln");
    const out = join(dir, "a.model.json");
    writeFileSync(join(dir, "Shop.aicb.json"), JSON.stringify({ domainRules: [{ namespace: "Shop.Billing", domain: "Billing" }], testAttributeNames: ["Fact"] }));
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.216+040864fe0" });
    await p.exportModel({ solution, outputPath: out, include: ["members"] });
    const answer = await p.applyLayerRules(solution, RULES);
    expect(answer).toEqual({ layerRuleCount: 1, sidecarPath: join(dir, "Shop.aicb.json") });
    const file = JSON.parse(readFileSync(join(dir, "Shop.aicb.json"), "utf8"));
    expect(file).toEqual({ domainRules: [{ namespace: "Shop.Billing", domain: "Billing" }], testAttributeNames: ["Fact"], layerRules: JSON.parse(RULES) });
    const again = await p.exportModel({ solution, outputPath: out, include: ["members"] });
    expect(again.unchanged).toBeUndefined();
    expect(JSON.parse(readFileSync(out, "utf8")).layerRules).toEqual(JSON.parse(RULES));
    expect((await p.readLayerRules(solution)).rules).toEqual(JSON.parse(RULES));
  }, TWO_STARTS_MS);

  it("writes them with its own AICB when that lists the tool, with a policy, and [] removes them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const solution = join(dir, "Shop.sln");
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.216" }, false);
    await expect(p.applyLayerRules(solution, RULES, { layeringPolicy: "Strict" })).resolves.toMatchObject({ layerRuleCount: 1 });
    expect(readLayerRulesFile(solution)).toMatchObject({ exists: true, rules: JSON.parse(RULES), layeringPolicy: "Strict" });
    await expect(p.applyLayerRules(solution, RULES)).resolves.toMatchObject({ layerRuleCount: 1 });
    expect(readLayerRulesFile(solution).layeringPolicy).toBe("Strict");
    // As AICB 0.5.530.216 does: removing the rules removes their policy too.
    await expect(p.applyLayerRules(solution, "[]")).resolves.toMatchObject({ layerRuleCount: 0 });
    expect(readLayerRulesFile(solution)).toEqual({ path: join(dir, "Shop.aicb.json"), exists: true, rules: [] });
  });

  it("refuses an AICB before 0.5.530.216 and one whose tool does not take layerRulesJson, with a clear sentence", async () => {
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.215" });
    await expect(old.applyLayerRules("Shop.sln", RULES)).rejects.toMatchObject({ code: "too-old", message: expect.stringMatching(new RegExp(`${MIN_LAYER_RULES_VERSION.replace(/\./g, "\\.")} on\\. Update it with: dotnet tool update`)) });
    const without = await start({ FAKE_AICB_VERSION: "0.5.530.216", FAKE_AICB_NO_LAYER_RULES: "1" }, false);
    await expect(without.applyLayerRules("Shop.sln", RULES)).rejects.toMatchObject({ code: "too-old", message: expect.stringMatching(/without layerRulesJson/) });
  }, TWO_STARTS_MS);

  it("refuses what is no array, a policy AICB does not know, and passes on AICB's refusal of an entry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const solution = join(dir, "Shop.sln");
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.216" }, false);
    await expect(p.applyLayerRules(solution, '{"pattern":"x"}')).rejects.toMatchObject({ code: "config-failed", message: "The layer rules are no JSON array." });
    await expect(p.applyLayerRules(solution, RULES, { layeringPolicy: "Loose" as LayeringPolicy })).rejects.toMatchObject({ code: "config-failed" });
    await expect(p.applyLayerRules(solution, '[{"pattern":"","layer":"X"}]')).rejects.toMatchObject({ code: "config-failed", message: expect.stringMatching(/entry 0 is not usable/) });
    expect(readLayerRulesFile(solution).exists).toBe(false);
  });
});

describe("reading the layer rules of the file", () => {
  it("has none without a file, refuses a file it cannot read, and reads rules and policy as written", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const solution = join(dir, "Shop.slnx");
    expect(sidecarPathOf(solution)).toBe(join(dir, "Shop.aicb.json"));
    expect(sidecarPathOf(join(dir, "Shop.Web.slnf"))).toBe(join(dir, "Shop.Web.aicb.json"));
    expect(readLayerRulesFile(solution)).toEqual({ path: join(dir, "Shop.aicb.json"), exists: false, rules: [] });
    writeFileSync(join(dir, "Shop.aicb.json"), "{ not json");
    expect(() => readLayerRulesFile(solution)).toThrow(/cannot be read/);
    writeFileSync(join(dir, "Shop.aicb.json"), "[]");
    expect(() => readLayerRulesFile(solution)).toThrow(/no JSON object/);
    writeFileSync(join(dir, "Shop.aicb.json"), "﻿" + JSON.stringify({ layerRules: [{ pattern: ".Web", layer: "Presentation" }, { pattern: "" }], layeringPolicy: "Advisory" }));
    expect(readLayerRulesFile(solution)).toEqual({ path: join(dir, "Shop.aicb.json"), exists: true, rules: [{ pattern: ".Web", layer: "Presentation" }, { pattern: "" }], layeringPolicy: "Advisory" });
  });
});

describe("AICB 0.5.530.219 and .220", () => {
  const LIMITED = JSON.stringify([{ pattern: "Shop.Common", matchType: "Exact", layer: "Domain", project: "Shop.Web" }]);
  const parts = ["members", "layerRules"] as const;
  const fakeParts = { FAKE_AICB_PARTS: parts.join(",") };

  it("refuses a rule with a project before 0.5.530.220, which would write it for every project", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const solution = join(dir, "Shop.sln");
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.219+85ef5e121" }, false);
    expect(old.ruleProjects).toBe(false);
    await expect(old.applyLayerRules(solution, LIMITED)).rejects.toMatchObject({ code: "too-old", message: expect.stringContaining(MIN_LAYER_RULE_PROJECT_VERSION) });
    expect(readLayerRulesFile(solution).exists).toBe(false);
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.220" }, false);
    expect(p.ruleProjects).toBe(true);
    await expect(p.applyLayerRules(solution, LIMITED)).resolves.toMatchObject({ layerRuleCount: 1 });
    expect(readLayerRulesFile(solution).rules).toEqual(JSON.parse(LIMITED));
  }, TWO_STARTS_MS);

  it("asks for layerRules only an AICB 0.5.530.219 or later", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const include = (out: string) => (JSON.parse(readFileSync(out, "utf8")) as { include: string[] }).include;
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.218", ...fakeParts });
    await old.exportModel({ solution: join(dir, "Shop.sln"), outputPath: join(dir, "a.model.json"), include: [...parts] });
    expect(include(join(dir, "a.model.json"))).toEqual(["members"]);
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.219", ...fakeParts });
    await p.exportModel({ solution: join(dir, "Shop.sln"), outputPath: join(dir, "b.model.json"), include: [...parts] });
    expect(include(join(dir, "b.model.json"))).toEqual([...parts]);
  }, TWO_STARTS_MS);

  it("after a restart matches a solution filter by the filter its model file names", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const filter = join(dir, "Part.slnf");
    const out = join(dir, "part.model.json");
    const env = { FAKE_AICB_VERSION: "0.5.530.219", FAKE_AICB_REVISION: "1", FAKE_AICB_HEAD: "1", ...fakeParts };
    await (await start(env)).exportModel({ solution: filter, outputPath: out, include: [...parts] });
    expect(JSON.parse(readFileSync(out, "utf8")).source).toMatchObject({ filter: filter.replace(/\\/g, "/") });
    await expect((await start(env)).exportModel({ solution: filter, outputPath: out, include: [...parts] })).resolves.toMatchObject({ unchanged: true, loaded: false });
    // The solution the filter is of is another one: its call does not take the filter's file for its own.
    await (await start(env)).exportModel({ solution: join(dir, "Part.sln"), outputPath: out, include: [...parts] });
    expect(JSON.parse(readFileSync(out, "utf8")).unlessRevision).toBeNull();
  }, 60_000);
});
