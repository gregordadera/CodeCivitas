// The server's side of AICB 0.5.530.215 and of layers per district: the lines of `look` for Effects, Wiring, Findings
// and Routes, the details of a type, the log of an export AICB did not load, and the layer rules (preview, way 1, way 2,
// blocked). Unknown stays its own count everywhere; nothing of the file is lost silently.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { namespaceId, type Model, type TypeDetails } from "@codecivitas/core";
import { CodeCivitasServer, exportLogLine } from "../src/app.js";
import { codeFactsOf } from "../src/code-facts.js";
import { facts215Lines, findingsLensLines, lens215Lines, selection215Lines, with215Facts } from "../src/facts-215.js";
import {
  LAYER_PICKS_MAX,
  layerAskArrived,
  layerPicksOf,
  layerRulesAgentText,
  previewLayerRules,
  writeLayerRules,
  type LayerRulesContext,
} from "../src/layer-rules.js";
import { FakeView } from "./fixtures.js";

const wiring = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/wiring.model.json", import.meta.url)), "utf8")) as Model;
const shop = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/shop.model.json", import.meta.url)), "utf8")) as Model;
const BILLING = namespaceId("p:Shop.Core", "Shop.Billing");

describe("look with the parts of AICB 0.5.530.215", () => {
  it("has one line per part, with not analysed and unknown as counts of their own", () => {
    const lines = facts215Lines(codeFactsOf(wiring()));
    const text = lines.join("\n");
    expect(text).toMatch(/not analysed/);
    expect(text).toMatch(/registrations/);
    expect(text).toMatch(/unknown/);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    // A model without the parts says nothing about them.
    expect(facts215Lines(codeFactsOf(shop()))).toEqual([]);
  });

  it("names the lens lines by sight and token, and the findings view", () => {
    const f = codeFactsOf(wiring());
    expect(lens215Lines(f, "effects", "logging")!.join(" ")).toMatch(/logging/);
    expect(lens215Lines(f, "wiring", "container")!.join(" ")).toMatch(/registration/);
    expect(lens215Lines(f, "security", "routes")!.join(" ")).toMatch(/2 state nothing \(unknown, not open\)/);
    expect(lens215Lines(f, "overview", null)).toBeNull();
    expect(findingsLensLines(f).join(" ")).toMatch(/open/);
  });

  it("names effects, maker and findings of the first selected", () => {
    const m = wiring();
    const lines = selection215Lines(m, codeFactsOf(m), ["t:Shop.Web|Shop.Web.Billing.Invoice", "t:Shop.Web|Shop.Web.Billing.IClock"], (id) => id.replace(/^t:[^|]*\|/, ""));
    const text = lines.join("\n");
    expect(text).toMatch(/Invoice/);
    expect(text).toMatch(/through calls/);
    expect(text).toMatch(/Container: no registration names it/);
    expect(text).not.toMatch(/IClock/);
  });

  it("gives the details lifecycle names, findings and the chain of an effect", () => {
    const m = wiring();
    const base: TypeDetails = { id: "t:Shop.Web|Shop.Web.OrdersController", members: [] } as unknown as TypeDetails;
    const d = with215Facts(base, m, codeFactsOf(m), (id) => id);
    expect(d.findings?.open.length).toBe(1);
    expect(d.lifecycle?.referencedBy).toEqual({ ids: [{ id: "t:Shop.Tests|Shop.Tests.OrdersTests", name: "t:Shop.Tests|Shop.Tests.OrdersTests" }], total: 1 });
    // No type the controller calls has the database itself; the provider's steps name the way of its members.
    const [trail] = d.effectTrails!;
    expect(trail!.token).toBe("database");
    expect(trail!.chains.map((c) => c.map((s) => s.id.replace(/^.*\.(\w+)\.(\w+)\(.*$/, "$1.$2")))).toEqual([["OrdersController.Get", "Invoice.Pay", "Ledger.Record"]]);
    expect(trail!.chains[0]!.some((s) => s.unit)).toBe(false);
  });

  it("names no chain where neither steps nor calls lead to a cause, and marks one that ends at a unit of a type", () => {
    const m = wiring();
    const base = { id: "t:Shop.Web|Shop.Web.OrdersController", members: [] } as unknown as TypeDetails;
    for (const x of m.members!) delete x.effectsVia;
    // Never a made-up chain.
    expect(with215Facts(base, m, codeFactsOf(m), (id) => id).effectTrails).toBeUndefined();
    const unit = structuredClone(m);
    const ledger = "t:Shop.Web|Shop.Web.Billing.Ledger";
    unit.members!.find((x) => x.id.endsWith("OrdersController.Get(int)"))!.effectsVia = { database: ledger };
    const d = with215Facts(base, unit, codeFactsOf(unit), (id) => id);
    expect(d.effectTrails![0]!.chains[0]!.map((s) => [s.id === ledger, s.unit === true])).toEqual([[false, false], [true, true]]);
    const text = selection215Lines(unit, codeFactsOf(unit), [base.id], (id) => id.replace(/^t:[^|]*\|/, "")).join("\n");
    expect(text).toContain("through a unit of the type (static initialization or constructor)");
  });
});

describe("the log of an export", () => {
  it("does not say 0 types when AICB has not loaded the solution", () => {
    expect(exportLogLine({ counts: { types: 0, edges: 0 }, unchanged: true, loaded: false, countsUnknown: true }, 40)).toBe("model file current, AICB has not loaded the solution (40 ms)");
    expect(exportLogLine({ counts: { types: 12, edges: 30 }, unchanged: true, loaded: false }, 40)).toBe("model file current, AICB has not loaded the solution (40 ms): 12 types, 30 relations");
    expect(exportLogLine({ counts: { types: 12, edges: 30 }, unchanged: true }, 40)).toBe("model file current: 12 types, 30 relations (40 ms)");
    expect(exportLogLine({ counts: { types: 12, edges: 30 } }, 40)).toBe("model exported: 12 types, 30 relations (40 ms)");
  });
});

describe("layer rules", () => {
  const ctx = (over: Partial<LayerRulesContext> = {}): LayerRulesContext => ({
    solution: "C:/src/Shop.sln",
    model: shop(),
    provider: null,
    readFile: () => ({ path: "C:/src/Shop.aicb.json", exists: true, rules: [{ pattern: "Legacy", matchType: "Exact", layer: "Domain" }] }),
    ...over,
  });

  it("previews without writing: new rules, the rules of the file with what they do, per type the layer", async () => {
    const a = await previewLayerRules(ctx(), [{ node: BILLING, layer: "Domain" }]);
    expect(a.written).toBe(false);
    expect(a.blocked).toBeUndefined();
    expect(a.file).toBe("Shop.aicb.json");
    expect(a.generated.length).toBeGreaterThan(0);
    expect(a.kept).toEqual([{ rule: { pattern: "Legacy", matchType: "Exact", layer: "Domain" }, index: 0, status: "idle" }]);
    expect(Object.values(a.preview!.byType)).toContain("Domain");
    expect(a.lines[0]).toMatch(/new rule/);
  });

  it("blocks on entries of the file the provider would refuse, and on no solution", async () => {
    const foreign = await previewLayerRules(ctx({ readFile: () => ({ path: "C:/src/Shop.aicb.json", exists: true, rules: [{ pattern: "X" }] }) }), [{ node: BILLING, layer: "Domain" }]);
    expect(foreign).toMatchObject({ blocked: "foreign", written: false });
    expect(foreign.message).toMatch(/no\. 1/);
    expect(await previewLayerRules(ctx({ solution: null }), [])).toMatchObject({ blocked: "noSolution" });
    const unreadable = await previewLayerRules(ctx({ readFile: () => { throw new Error("broken JSON"); } }), [{ node: BILLING, layer: "Domain" }]);
    expect(unreadable).toMatchObject({ blocked: "unreadable", message: "broken JSON" });
  });

  it("refuses too many picks before anything else", async () => {
    const many = Array.from({ length: LAYER_PICKS_MAX + 1 }, (_, i) => ({ node: `n${i}`, layer: "X" }));
    expect((await writeLayerRules(ctx(), many)).message).toMatch(/^At most 500/);
  });

  it("names the call on way 1 and knows when the file holds it", async () => {
    const a = await writeLayerRules(ctx(), [{ node: BILLING, layer: "Domain" }]);
    expect(a.written).toBe(false);
    expect(a.call).toMatch(/^apply_solution_config \{"sessionId":"C:\/src\/Shop.sln","layerRulesJson":/);
    const ask = { solution: "C:/src/Shop.sln", json: a.json, call: a.call!, rules: a.rules.length };
    expect(layerAskArrived(ask, () => ({ rules: JSON.parse(a.json) }))).toBe(true);
    expect(layerAskArrived(ask, () => ({ rules: [] }))).toBe(false);
  });

  it("writes on way 2 and analyses again; an AICB too old says so in its own sentence", async () => {
    const written: string[] = [];
    let again = 0;
    const ok = await writeLayerRules(
      ctx({
        provider: async () => ({ applyLayerRules: async (_s: string, json: string) => (written.push(json), { layerRuleCount: 2, sidecarPath: "C:/src/Shop.aicb.json" }) }) as never,
        reanalyse: () => (again++, null),
      }),
      [{ node: BILLING, layer: "Domain" }],
    );
    expect(ok).toMatchObject({ written: true, count: 2, file: "Shop.aicb.json" });
    expect(written).toHaveLength(1);
    expect(again).toBe(1);
    const tooOld = Object.assign(new Error("AICB 0.5.530.215 is too old for layerRulesJson; update to 0.5.530.216."), { code: "too-old" });
    const old = await writeLayerRules(ctx({ provider: async () => ({ applyLayerRules: async () => { throw tooOld; } }) as never }), [{ node: BILLING, layer: "Domain" }]);
    expect(old).toMatchObject({ written: false, blocked: "tooOld", message: tooOld.message });
    const none = await writeLayerRules(ctx({ provider: async () => ({}) as never }), [{ node: BILLING, layer: "Domain" }]);
    expect(none).toMatchObject({ written: false, blocked: "tooOld" });
  });

  it("answers the window and the agent's zone with layers on an open model (a model file has no solution)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-layers-"));
    const path = join(dir, "app.model.json");
    writeFileSync(path, JSON.stringify(shop()));
    const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 20, sources: false, chronicle: false });
    let view: FakeView | null = null;
    try {
      const opened = await app.open(path);
      await app.citySettled();
      view = await FakeView.connect(opened.url, {}, {});
      const wait = view.next("layerRules", (m) => m.requestId === "l1", 20_000);
      view.send({ type: "layerRules.preview", requestId: "l1", picks: [{ node: BILLING, layer: "Domain" }] });
      expect((await wait).answer).toMatchObject({ blocked: "noSolution", written: false });
      expect(await app.planCityAndLayers([{ id: BILLING, layer: "Domain" }])).toMatch(/^Layer rules: No solution is open/);
    } finally {
      view?.close();
      await app.close();
    }
  });

  it("takes the layers of codecivitas_zone, an empty one removing the rules of its place", async () => {
    expect(layerPicksOf([{ id: BILLING, layer: "Domain" }, { id: "p:Shop.Web", layer: "" }, { id: "x" }])).toEqual([{ node: BILLING, layer: "Domain" }, { node: "p:Shop.Web", layer: null }]);
    const a = await previewLayerRules(ctx(), [{ node: "nowhere", layer: "Domain" }]);
    expect(layerRulesAgentText(a)).toMatch(/Not taken: nowhere \(unknown\)/);
  });
});
