// Runtime calls through the tool set model-export-live (AICB 0.5.530.217 and .218), against the fake AICB.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LIVE_TOOL_SET,
  MODEL_SCHEMA,
  SymbolNames,
  readChangeSetAnswer,
  readReviewAnswer,
  type Model,
} from "@codecivitas/core";
import {
  AicbProvider,
  DEFAULT_AICB_LAUNCH,
  EXPORT_ONLY_TOOLS,
  REVIEW_SYMBOLS_MAX,
  type AicbLaunch,
} from "../src/index.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "./fake-version.js";

const fake = fileURLToPath(new URL("./fake-aicb.mjs", import.meta.url));
const providers: AicbProvider[] = [];
const launch = (env: Record<string, string> = {}): AicbLaunch => ({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env } });
async function start(env: Record<string, string> = {}, options: { live?: boolean } = {}): Promise<AicbProvider> {
  const p = await AicbProvider.start(launch(env), options);
  providers.push(p);
  return p;
}
afterEach(async () => {
  await Promise.all(providers.splice(0).map((p) => p.close()));
});

/** Up to three starts of the fake, each a Node process with the MCP SDK. */
const STARTS_MS = 30_000;
// Every test starts the fake at least once; under the load of a full parallel run a start takes seconds.
vi.setConfig({ testTimeout: 20_000 });

const model: Model = {
  schema: MODEL_SCHEMA,
  source: { provider: "test", solution: "Shop.sln" },
  projects: [{ id: "p:Fake", name: "Fake", path: "Shop/Shop.csproj", folder: null, isTest: false, analyzed: true }],
  types: [{ id: "t:Fake|A", project: "p:Fake", ns: "", name: "A", qualifiedName: "A", kind: "class", access: "public", outer: null, generated: false, files: [{ path: "Shop/A.cs", start: 1, end: 9 }], metrics: { loc: 9, members: 1 } }],
  members: [{ id: "m:Fake|A.M()", type: "t:Fake|A", name: "M", kind: "method", access: "public", file: 0, start: 5, end: 7, loc: 3 }],
  edges: [],
};

describe("the tool set with the runtime calls", () => {
  it("starts an AICB from 0.5.530.217 with model-export-live and reads the calls from the tool list", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-live-"));
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.217+88fb3be12" });
    expect(p.toolSet).toBe(LIVE_TOOL_SET);
    expect([...p.runtimeCalls].sort()).toEqual(["evaluate_change_set", "explain_symbol", "get_diagnostics", "review_context"]);
    await p.exportModel({ solution: join(dir, "Shop.sln"), outputPath: join(dir, "a.model.json"), include: ["members"] });
    expect(JSON.parse(readFileSync(join(dir, "a.model.json"), "utf8")).tools).toBe(LIVE_TOOL_SET);
    const ids = await start({ FAKE_AICB_VERSION: "0.5.530.218" });
    expect(ids.runtimeCalls).toContain("find_usages");
  }, STARTS_MS);

  it("keeps model-export-only below 0.5.530.217, when asked to, and when an AICB does not know the live set", async () => {
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.216" });
    expect(old.toolSet).toBe(EXPORT_ONLY_TOOLS);
    expect(old.runtimeCalls).toEqual([]);
    const notLive = await start({ FAKE_AICB_VERSION: "0.5.530.218" }, { live: false });
    expect(notLive.toolSet).toBe(EXPORT_ONLY_TOOLS);
    const unknown = await start({ FAKE_AICB_VERSION: "0.5.530.217", FAKE_AICB_NO_LIVE: "1" });
    expect(unknown.toolSet).toBe(EXPORT_ONLY_TOOLS);
  }, STARTS_MS);

  it("says how to update an AICB that lacks a call", async () => {
    const old = await start({ FAKE_AICB_VERSION: "0.5.530.216" });
    await expect(old.diagnostics("Shop.sln")).rejects.toMatchObject({ code: "too-old", message: expect.stringMatching(/get_diagnostics comes to this provider with AICB 0\.5\.530\.217 \(tool set model-export-live\)\. Update it with: dotnet tool update/) });
    const p217 = await start({ FAKE_AICB_VERSION: "0.5.530.217" });
    await expect(p217.findUsages("Shop.sln", "A")).rejects.toMatchObject({ code: "too-old", message: expect.stringMatching(/0\.5\.530\.218/) });
  }, STARTS_MS);
});

describe("the runtime calls", () => {
  it("refreshes before the diagnostics and reads them with the floor warning", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218", FAKE_AICB_REVISION: "1" });
    const d = await p.diagnostics("Shop.sln");
    expect(d.answer.counts).toEqual({ errors: 1, warnings: 1, infos: 0 });
    expect(d.answer.severityFloor).toBe("warning");
    expect(d.answer.items[0]).toMatchObject({ code: "CS0029", severity: "error", location: "Shop\\A.cs:6", memberId: "m:Fake|A.M()" });
    expect(d.changed).toBe(true);
    expect(d.revision).toMatch(/^v2:/);
  });

  it("answers the readers of core lay onto the model, IDs from AICB", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218" });
    const names = new SymbolNames(model);
    const review = await p.reviewContext("Shop.sln", ["A", "A", " Zed "]);
    const entries = readReviewAnswer(review.value, names)!;
    expect(entries.map((e) => [e.symbol, e.typeIds, e.idsFrom])).toEqual([
      ["A", ["t:Fake|A"], "answer"],
      ["Zed", [], "none"],
    ]);
    const verdict = readChangeSetAnswer((await p.evaluateChangeSet("Shop.sln", [{ filePath: "C:/s/Shop/A.cs", oldText: "a", newText: "b" }], { policy: "advisory" })).value, names)!;
    expect(verdict).toMatchObject({ result: "warn", policy: "advisory", introduced: [{ typeId: "t:Fake|A", memberId: "m:Fake|A.M()", placedBy: "answer" }] });
    const usages = await p.findUsages("Shop.sln", "A", { includeTests: false });
    expect(usages.value).toMatchObject({ symbol: "A", includeTests: false });
  });

  it("review context without IDs (0.5.530.217): the names are laid onto the model here", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.217" });
    const entries = readReviewAnswer((await p.reviewContext("Shop.sln", ["A.M"])).value, new SymbolNames(model))!;
    expect(entries[0]).toMatchObject({ symbol: "A.M", memberIds: ["m:Fake|A.M()"], idsFrom: "model" });
  });

  it("explains as Markdown with a budget of at least 8,000 and cuts a long answer", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218", FAKE_AICB_EXPLAIN_BYTES: "4000" });
    const e = await p.explainSymbol("Shop.sln", "A", { budget: 100 });
    expect(e.markdown).toMatch(/include: callers, implementations, tests \| budget: 8000/);
    expect(e.clipped).toBe(false);
    const cut = await p.explainSymbol("Shop.sln", "A", { maxBytes: 1000 });
    expect(cut.clipped).toBe(true);
    expect(Buffer.byteLength(cut.markdown)).toBeLessThanOrEqual(1000);
    expect(cut.bytes).toBeGreaterThan(3900);
  });

  it("refuses bad requests and answers over the limit, passes on AICB's error, and ends a call by its time or a cancel", async () => {
    const p = await start({ FAKE_AICB_VERSION: "0.5.530.218" });
    await expect(p.reviewContext("Shop.sln", [])).rejects.toMatchObject({ code: "call-failed" });
    await expect(p.reviewContext("Shop.sln", Array.from({ length: REVIEW_SYMBOLS_MAX + 1 }, (_, i) => `T${i}`))).rejects.toMatchObject({ code: "too-large" });
    await expect(p.reviewContext("Shop.sln", ["a\nb"])).rejects.toMatchObject({ code: "call-failed" });
    await expect(p.reviewContext("Shop.sln", ["boom"])).rejects.toMatchObject({ code: "call-failed", message: "review_context: Review failed." });
    await expect(p.reviewContext("Shop.sln", ["A"], { maxBytes: 10 })).rejects.toMatchObject({ code: "too-large" });
    await expect(p.evaluateChangeSet("Shop.sln", [])).rejects.toMatchObject({ code: "call-failed" });
    await expect(p.evaluateChangeSet("Shop.sln", [{ filePath: "/x", oldText: "a", newText: "b" }], { policy: "strict" as never })).rejects.toMatchObject({ code: "call-failed" });
    await expect(p.evaluateChangeSet("Shop.sln", [{ filePath: "/hang.cs", oldText: "a", newText: "b" }], { timeoutMs: 300 })).rejects.toMatchObject({ code: "timeout" });
    const ac = new AbortController();
    const call = p.evaluateChangeSet("Shop.sln", [{ filePath: "/hang.cs", oldText: "a", newText: "b" }], { signal: ac.signal });
    setTimeout(() => ac.abort(), 100);
    await expect(call).rejects.toMatchObject({ code: "cancelled" });
    // The provider stays usable.
    await expect(p.reviewContext("Shop.sln", ["A"])).resolves.toMatchObject({ value: [{ symbol: "A" }] });
  });
});
