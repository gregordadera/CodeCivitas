/**
 * The model worker keeps the ground of its last layout (city
 * plan, zoning and the whole city package) only as long as the model it belongs to. Trap: the old worker held the city
 * and the plan of the last preview after a new analysis and after the thread stopped (about 4.7 MB at M), until the
 * next preview.
 */
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, type CityPackage } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { ModelThread } from "../src/model-thread.js";
import { ModelWorker, type LotLayoutInput } from "../src/model-worker.js";

const model = generateModel({ types: 400, seed: 21 });
const shown = buildCity(model, { plan: buildCity(model).plan });

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const groundOf = (w: ModelWorker) => (w as unknown as { ground: { city: CityPackage; key: number } | null }).ground;
const input = (m = model, city = shown.city): LotLayoutInput => ({ model: m, file: null, plan: shown.plan, zoning: null, city, steps: [], asks: [] });

describe("the ground of the model worker", () => {
  it("goes with the model it belongs to, and when the thread stops", async () => {
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    await worker.layout(input());
    expect(groundOf(worker)?.city).toBe(shown.city);
    // A new analysis is shown: the worker keeps only that one (the server's retainModels).
    const next = structuredClone(model);
    worker.retain([next]);
    expect(groundOf(worker)).toBeNull();
    // Laid out again for the new model, then stopped (idle, a crash): nothing of the city stays.
    const city = buildCity(next, { plan: shown.plan }).city;
    await worker.layout(input(next, city));
    expect(groundOf(worker)?.city).toBe(city);
    worker.stop("idle");
    expect(groundOf(worker)).toBeNull();
    // The next layout sends model and ground again and works.
    const again = await worker.layout(input(next, city));
    expect(again.lots).toEqual([]);
    expect(worker.starts).toBe(2);
  });

  it("is dropped in the thread with the key of its model", () => {
    const thread = new ModelThread(() => ({ text: "{}", mtimeMs: 0 }));
    thread.receive({ kind: "model", key: 1, source: { model } });
    thread.step();
    thread.receive({ kind: "ground", key: 2, plan: shown.plan, zoning: null, groups: { ids: [], boxes: new Float32Array(0) } as never });
    thread.receive({ kind: "drop", keys: [1, 2] });
    thread.step();
    expect((thread as unknown as { ground: unknown }).ground).toBeNull();
    thread.receive({ kind: "lots", job: 1, model: 1, ground: 2, steps: [], asks: [] });
    expect(thread.step()).toMatchObject([{ ok: false }]);
  });
});
