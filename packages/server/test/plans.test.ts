/**
 * Keeping the city plan: whether a plan changed is decided without serializing it, with the same
 * answer as comparing its JSON, and the plan file is written only when the plan changed.
 */

import { readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { generateModel, PRESETS } from "@codecivitas/sample";
import type { CityPlan } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { planPathFor, readPlan, samePlan } from "../src/plans.js";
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
