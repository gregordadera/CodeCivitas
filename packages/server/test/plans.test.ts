/**
 * Keeping the city plan: whether a plan changed is decided without serializing it, with the same
 * answer as comparing its JSON, and the plan file is written only when the plan changed.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { LAYOUT_METRIC, swapLots, type CityPlan } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { keepOldRulesPlan, OLD_RULES_PLANS_MAX, oldRulesPlansOf, planFileRules, planPathFor, readPlan, samePlan, writePlan } from "../src/plans.js";
import { shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const json = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function planOfSample(): Promise<CityPlan> {
  const ws = shopWorkspace();
  writeFileSync(ws.modelPath, JSON.stringify(generateModel({ ...PRESETS.tiny })));
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
  cleanup.push(() => app.close());
  await app.open(ws.modelPath);
  return app.hub.modelStore!.plan;
}

describe("samePlan", () => {
  it("agrees with comparing the JSON, change by change", async () => {
    const plan = await planOfSample();
    const copy = (): CityPlan => JSON.parse(JSON.stringify(plan)) as CityPlan;
    const changes: [string, (p: CityPlan) => void][] = [
      ["nothing", () => {}],
      ["a rect", (p) => (p.rects[5] = p.rects[5]! + 0.5)],
      ["an id", (p) => (p.ids[3] = `${p.ids[3]}x`)],
      ["a parent", (p) => (p.parents[2] = -1)],
      ["a field", (p) => p.fields.push(0, 1, 2, 3, 4)],
      ["the metric", (p) => (p.metric = `${p.metric}+`)],
      ["vacant lots added", (p) => (p.vacant = [1, 2, 3, 4])],
      ["an empty optional list", (p) => (p.margins = [])],
      ["undefined optional field", (p) => (p.rims = undefined)],
      ["-0 for 0", (p) => (p.rects[p.rects.indexOf(0)] = -0)],
      ["NaN for a number", (p) => (p.rects[0] = Number.NaN)],
      ["a shorter list", (p) => p.rects.pop()],
      ["an extra key", (p) => ((p as unknown as Record<string, unknown>).extra = 1)],
      ["an undefined in a list", (p) => ((p.ids as unknown[])[1] = undefined)],
    ];
    for (const [what, change] of changes) {
      const b = copy();
      change(b);
      expect(samePlan(plan, b), what).toBe(json(plan, b));
      expect(samePlan(b, plan), `${what} (other way)`).toBe(json(b, plan));
    }
    // Key order is the one place they differ: the same plan written in another order is the same plan.
    const reordered = Object.fromEntries(Object.entries(copy()).reverse()) as unknown as CityPlan;
    expect(samePlan(plan, reordered)).toBe(true);
    // NaN and null write the same.
    const a = copy();
    const b = copy();
    a.rects[0] = Number.NaN;
    (b.rects as unknown[])[0] = null;
    expect(samePlan(a, b)).toBe(json(a, b));
  });
});

describe("keeping the plan of a layout", () => {
  it("writes the plan file when the plan changed, and leaves it when the city was laid out the same again", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30 });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const file = planPathFor(ws.home, ws.modelPath);
    const first = readFileSync(file, "utf8");
    // Back-date the file, so a rewrite shows in its time of change.
    utimesSync(file, new Date(2000, 0, 1), new Date(2000, 0, 1));
    const old = statSync(file).mtimeMs;

    // The same model again (a new time of change, the same content): the same plan, no write.
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    await expect.poll(() => app.hub.status.state === "ready" && app.hub.modelStore !== null, { timeout: 10_000 }).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(statSync(file).mtimeMs).toBe(old);
    expect(readFileSync(file, "utf8")).toBe(first);

    // A new type: a new plan, written once, as JSON of the plan in memory.
    const service = ws.model.types.find((t) => t.name === "InvoiceService")!;
    ws.model.types.push({ ...service, id: `t:${service.project.slice(2)}|${service.ns}.InvoiceArchive`, name: "InvoiceArchive", qualifiedName: `${service.ns}.InvoiceArchive`, files: [] });
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    await expect.poll(() => statSync(file).mtimeMs !== old, { timeout: 10_000 }).toBe(true);
    expect(readPlan(file)!.ids).toContain(`t:${service.project.slice(2)}|${service.ns}.InvoiceArchive`);
    expect(readFileSync(file, "utf8")).toBe(JSON.stringify(app.hub.modelStore!.plan));
  });
});

describe("a plan file of other layout rules", () => {
  /** Two buildings of one district and one footprint in a plan. */
  function twins(plan: CityPlan): [string, string] {
    const seen = new Map<string, string>();
    const fields = new Set<number>();
    for (let f = 0; f < plan.fields.length; f += 5) fields.add(plan.fields[f]!);
    for (let i = 0; i < plan.ids.length; i++) {
      const p = plan.parents[i]!;
      if (!fields.has(p) || plan.ids[i]!.startsWith("~") || plan.parents.includes(i)) continue;
      const key = `${p}|${plan.rects[i * 4 + 2]}|${plan.rects[i * 4 + 3]}`;
      const other = seen.get(key);
      if (other) return [other, plan.ids[i]!];
      seen.set(key, plan.ids[i]!);
    }
    throw new Error("no two buildings of one footprint in one district");
  }
  const rectOf = (plan: CityPlan, id: string) => {
    const i = plan.ids.indexOf(id);
    return plan.rects.slice(i * 4, i * 4 + 4);
  };

  it("is copied beside the plan before the new layout replaces it, with the trades by hand carried over, and said once", async () => {
    const ws = shopWorkspace();
    const first = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    await first.open(ws.modelPath);
    const fresh = first.hub.modelStore!.plan;
    await first.close();
    const file = planPathFor(ws.home, ws.modelPath);
    expect(oldRulesPlansOf(file)).toEqual([]);

    // The plan of an older CodeCivitas: another metric, and two buildings traded by hand.
    const [a, b] = twins(fresh);
    const traded = swapLots(fresh, a, b);
    if (typeof traded === "string") throw new Error(traded);
    const oldText = JSON.stringify({ ...traded, metric: "ccl-0" });
    writeFileSync(file, oldText, "utf8");

    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    await expect.poll(() => readPlan(file)?.metric, { timeout: 10_000 }).toBe(LAYOUT_METRIC);
    // The old plan lies beside the new one, byte for byte.
    const copies = oldRulesPlansOf(file);
    expect(copies).toHaveLength(1);
    expect(basename(copies[0]!)).toMatch(/\.before-new-rules\.\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ\.plan\.json$/);
    expect(readFileSync(copies[0]!, "utf8")).toBe(oldText);
    // The city is laid out anew, the trade kept: each of the two stands on the fresh lot of the other.
    const now = readPlan(file)!;
    expect(rectOf(now, a)).toEqual(rectOf(fresh, b));
    expect(rectOf(now, b)).toEqual(rectOf(fresh, a));
    expect(app.hub.modelStore!.layout.outdated).toMatchObject({ metric: "ccl-0", moved: 2 });
    // The window hears it with the status, `look` once.
    await expect.poll(() => app.hub.status.resurvey?.newRules, { timeout: 10_000 }).toEqual({ at: expect.any(String), backup: basename(copies[0]!), arranged: true });
    const look = (await app.look()).text;
    expect(look).toContain("The city was laid out anew once: its plan was made by another CodeCivitas under other layout rules (its plan: metric ccl-0;");
    expect(look).toContain("trades made by hand included");
    expect(look).toContain(copies[0]!);
    expect((await app.look()).text).not.toContain("laid out anew once");
    await app.close();

    // A plan of the rules of now: nothing is copied, nothing said.
    const again = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    cleanup.push(() => again.close());
    await again.open(ws.modelPath);
    await again.close();
    expect(oldRulesPlansOf(file)).toEqual(copies);
    expect(again.hub.status.resurvey?.newRules).toBeUndefined();
    expect(readPlan(file)!.metric).toBe(LAYOUT_METRIC);
  });

  it("is told by the head of the file; anything else that is no plan of now is copied too, and only the last copies stay", () => {
    const home = shopWorkspace().home;
    const file = join(home, "plans", "Shop-0123456789.plan.json");
    mkdirSync(dirname(file), { recursive: true });
    const plan = (metric: string): CityPlan => ({ schema: "codecivitas.plan/0.1", metric, ids: ["~root"], parents: [-1], rects: [0, 0, 10, 10], fields: [] });
    expect(planFileRules(file)).toEqual({ kind: "none" });
    expect(keepOldRulesPlan(file)).toBeNull();
    writePlan(file, plan(LAYOUT_METRIC));
    expect(planFileRules(file)).toEqual({ kind: "current" });
    expect(keepOldRulesPlan(file)).toBeNull();
    // Written in another key order: read whole to tell.
    writeFileSync(file, JSON.stringify({ metric: LAYOUT_METRIC, ...plan(LAYOUT_METRIC) }));
    expect(planFileRules(file)).toEqual({ kind: "current" });
    writeFileSync(file, JSON.stringify(plan("ccl-1")));
    expect(planFileRules(file)).toEqual({ kind: "other", schema: "codecivitas.plan/0.1", metric: "ccl-1" });
    writeFileSync(file, "not json");
    expect(planFileRules(file)).toEqual({ kind: "other" });

    const made: string[] = [];
    for (let k = 0; k < OLD_RULES_PLANS_MAX + 2; k++) {
      writeFileSync(file, JSON.stringify(plan(`ccl-${k}`)));
      const kept = keepOldRulesPlan(file, new Date(Date.UTC(2020, 11, 10, 8, k)))!;
      expect(kept).toMatchObject({ schema: "codecivitas.plan/0.1", metric: `ccl-${k}`, at: new Date(Date.UTC(2020, 11, 10, 8, k)).toISOString() });
      made.push(kept.path);
    }
    // The oldest went; the newest stay, each a copy of its plan.
    expect(oldRulesPlansOf(file)).toEqual(made.slice(-OLD_RULES_PLANS_MAX));
    for (const gone of made.slice(0, 2)) expect(existsSync(gone)).toBe(false);
    expect(readPlan(made.at(-1)!)!.metric).toBe(`ccl-${OLD_RULES_PLANS_MAX + 1}`);
    // `writePlan` copies before it replaces, and says so; a plan of now it replaces without a copy.
    writeFileSync(file, JSON.stringify(plan("ccl-9")));
    const kept = writePlan(file, plan(LAYOUT_METRIC));
    expect(kept?.metric).toBe("ccl-9");
    expect(readPlan(kept!.path)!.metric).toBe("ccl-9");
    expect(writePlan(file, plan(LAYOUT_METRIC))).toBeNull();
    expect(readdirSync(dirname(file)).filter((n) => n.includes(".before-new-rules.")).length).toBe(OLD_RULES_PLANS_MAX);
  });
});
