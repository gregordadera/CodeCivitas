/**
 * What the main thread keeps of earlier analyses: after a few analyses, each with a proposal laid
 * out on it, only the model shown is still in memory. Traps: a test that holds a store or model itself (a variable,
 * a closure that waits for the next store) keeps it alive and proves nothing, so the test keeps only weak references;
 * and without a forced collection nothing is proven either, so the test collects until the result is stable.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, type CityPlan, type Model, type ProposalStep } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import type { LotLayouts } from "../src/model-worker.js";
import { layoutLots } from "../src/proposal-lots.js";
import { ProposalStore, type LotGround } from "../src/proposals.js";
import { shopModel, shopWorkspace } from "./fixtures.js";
import { proposal } from "./proposal-helpers.js";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Indexes of the references still alive, once a few collections in a row agree (timers and promises settle first). */
async function alive(refs: readonly WeakRef<object>[], want: number[], maxMs = 5000): Promise<number[]> {
  const deadline = Date.now() + maxMs;
  let now: number[] = [];
  for (;;) {
    for (let k = 0; k < 3; k++) {
      gc();
      await sleep(20);
    }
    now = refs.map((r, i) => (r.deref() ? i : -1)).filter((i) => i >= 0);
    if (JSON.stringify(now) === JSON.stringify(want) || Date.now() > deadline) return now;
    await sleep(100);
  }
}

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await sleep(10);
  }
}

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";

describe("earlier analyses are let go", () => {
  it("the proposals keep no basis they were laid out on", async () => {
    const generated = generateModel({ types: 400, seed: 5 });
    const shownCity = buildCity(generated);
    const plan: CityPlan = shownCity.plan;
    const target = generated.types.find((t) => !t.outer && t.kind === "class" && !generated.types.some((x) => x.outer === t.id))!;
    const other = generated.types.find((x) => x.project === target.project && x.ns !== target.ns && x.ns !== "")!;
    const steps: ProposalStep[] = [{ op: "move", target: target.id, to: other.ns, project: target.project }];
    const layouts: LotLayouts = { layout: async (input) => ({ ...layoutLots({ steps: input.steps }, input.model, input.plan, input.asks, { zoning: input.zoning }), readMs: 0, totalMs: 1 }) };
    let ground: LotGround | null = null;
    const store = ProposalStore.open(mkdtempSync(join(tmpdir(), "codecivitas-mem-")), join(tmpdir(), "Gen", "Gen.sln"), { plan: () => plan, ground: () => ground, layouts });
    cleanup.push(() => store.stop());
    const refs: WeakRef<Model>[] = [];
    // Each analysis a model of its own, laid out with a city of its own; only the last stays the ground.
    for (let k = 0; k < 4; k++) {
      const model: Model = structuredClone(generated);
      model.source.analyzedAt = new Date(Date.UTC(2026, 10, 1 + k)).toISOString();
      refs.push(new WeakRef(model));
      ground = { city: buildCity(model, { plan }).city, zoning: null, model };
      store.create(proposal(steps, { title: `Move ${k}` }), model, { by: "agent" });
      await store.placed();
      expect(store.lastSettle).not.toBeNull();
    }
    expect(store.list().filter((p) => p.state === "draft")).toHaveLength(1);
    expect(await alive(refs, [3])).toEqual([3]);
  });

  it("the server holds only the analysis shown after several, each with a proposal laid out in the worker", { timeout: 60_000 }, async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, compareWorker: 0, sources: false });
    cleanup.push(() => app.close());
    const modelPath = app.modelPathFor(ws.slnPath);
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(ws.model));
    await app.open(ws.slnPath);
    await waitFor(() => app.hub.modelStore !== null);
    const solution = app.hub.modelStore!.model.source.solution;
    const refs: WeakRef<Model>[] = [new WeakRef(app.hub.modelStore!.model)];
    for (let k = 1; k <= 4; k++) {
      const next = shopModel();
      next.source.solution = solution;
      next.source.analyzedAt = new Date(Date.UTC(2026, 10, 1 + k)).toISOString();
      next.types.find((t) => t.id === INVOICE)!.metrics.loc += 10 * k;
      // Only a weak reference to the store before: a strong one here would keep it alive.
      const before = new WeakRef(app.hub.modelStore!);
      writeFileSync(modelPath, JSON.stringify(next));
      await waitFor(() => app.hub.modelStore !== null && app.hub.modelStore !== before.deref());
      refs.push(new WeakRef(app.hub.modelStore!.model));
      await app.look();
      expect(app.propose({ title: `Move ${k}`, steps: [{ op: "move", target: INVOICE, to: "Shop.Tax", project: "Shop.Core" }] }).ok).toBe(true);
      await app.hub.proposals!.placed();
      expect(app.hub.proposals!.lastSettle).not.toBeNull();
    }
    expect(app.hub.status.changes).toBeDefined();
    expect(await alive(refs, [4])).toEqual([4]);
  });
});
