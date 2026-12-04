/**
 * The model worker: one thread holds the analysis shown, compares it with the next one and lays
 * out proposals on it. Traps: a comparison that "worked" proves nothing unless it equals the main thread's; a model
 * that is not the analysis in memory must be refused; and work that is outdated before it starts (a model dropped, a
 * comparison cancelled) must not be done at all, which only the thread's own counts show.
 */
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, type CityPackage, type Model } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { compareAnalyses, lotsOf, typeLots } from "../src/changes.js";
import { fingerprintOf, ModelThread, type ThreadMessage } from "../src/model-thread.js";
import { ModelWorker } from "../src/model-worker.js";
import { mutate } from "../../core/test/compare-mutations.js";

const SINCE = "2026-11-26T00:00:00Z";
const bytesOf = (m: Model) => new TextEncoder().encode(JSON.stringify(m));
const nodesOf = (city: CityPackage) => {
  const out = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, i);
  return out;
};

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});
function worker(): ModelWorker {
  const w = new ModelWorker();
  cleanup.push(() => w.close());
  return w;
}

describe("the comparison in the model worker", () => {
  it("gives what the main thread gives, lots of the previous city included, from the models it holds", async () => {
    for (const seed of [1, 2]) {
      const base = generateModel({ types: 600, seed });
      const m = mutate(base, seed, 40).model;
      const { city } = buildCity(base);
      const nodeOf = nodesOf(city);
      const here = compareAnalyses(base, m, SINCE, lotsOf(city, nodeOf));
      const w = worker();
      const bytes = bytesOf(base);
      expect(w.hold(base, bytes)).toBe(true);
      // Moved to the thread: the main thread keeps nothing of them.
      expect(bytes.byteLength).toBe(0);
      w.hold(m, bytesOf(m));
      expect(w.holds(base) && w.holds(m)).toBe(true);
      const there = await w.compare({ before: base, after: m, since: SINCE, lots: typeLots(base, city, nodeOf) }).done;
      expect(there.comparison).toEqual(here.comparison);
      expect(there.city).toEqual(here.city);
      expect(there.city.gone.some((g) => g.lot)).toBe(true);
      expect(there.since).toBe(SINCE);
      expect(there.followed).toEqual(here.followed);
      expect(there.index.afterOf(here.comparison.types.matched[0]!.before)).toBe(here.comparison.types.matched[0]!.after);
      // The time the thread took to read the new model is reported once.
      expect(there.readMs).toBeGreaterThan(0);
      expect(w.counts.compared).toBe(1);
      // Both stay held until the server lets one go: the next comparison reads nothing.
      w.retain([m]);
      expect(w.holds(base)).toBe(false);
      expect(w.holds(m)).toBe(true);
      expect(w.starts).toBe(1);
    }
  });

  it("refuses a file that is not the model in memory", async () => {
    const base = generateModel({ types: 100, seed: 3 });
    const other = generateModel({ types: 120, seed: 4 });
    const { city } = buildCity(base);
    const w = worker();
    w.hold(base, bytesOf(other));
    const next = structuredClone(base);
    w.hold(next, bytesOf(next));
    await expect(w.compare({ before: base, after: next, since: SINCE, lots: typeLots(base, city, nodesOf(city)) }).done).rejects.toThrow("the previous model file is not the analysis in memory");
    // Not held at all: refused at once, nothing sent.
    await expect(w.compare({ before: other, after: next, since: SINCE, lots: new Float32Array(0) }).done).rejects.toThrow("does not hold both models");
  });

  it("drops a cancelled run, and fails the jobs of a thread that stops", async () => {
    const base = generateModel({ types: 100, seed: 5 });
    const { city } = buildCity(base);
    const w = worker();
    w.hold(base, bytesOf(base));
    const run = w.compare({ before: base, after: base, since: SINCE, lots: typeLots(base, city, nodesOf(city)) });
    run.cancel();
    await expect(run.done).rejects.toThrow("cancelled");
    const again = w.compare({ before: base, after: base, since: SINCE, lots: typeLots(base, city, nodesOf(city)) });
    w.stop();
    await expect(again.done).rejects.toThrow("the worker stopped");
    // The models went with the thread.
    expect(w.holds(base)).toBe(false);
  });
});

describe("the thread of the model worker", () => {
  const base = generateModel({ types: 200, seed: 6 });
  const source = (m: Model) => ({ bytes: bytesOf(m), projects: m.projects, analyses: m.analyses ?? null, fingerprint: fingerprintOf(m) });
  const drain = (t: ModelThread) => {
    const out = [];
    while (t.waiting) out.push(...t.step());
    return out;
  };

  it("does not read a model dropped or sent again before it came up, nor make a comparison cancelled before it started", () => {
    const t = new ModelThread(() => ({ text: "{}", mtimeMs: 0 }));
    const next = structuredClone(base);
    next.source.analyzedAt = "2030-01-01T00:00:00Z";
    const messages: ThreadMessage[] = [
      { kind: "model", key: 1, source: source(base) },
      { kind: "model", key: 2, source: source(base) },
      { kind: "drop", keys: [2] },
      { kind: "model", key: 3, source: source(base) },
      { kind: "model", key: 3, source: source(next) },
      { kind: "compare", job: 1, before: 1, after: 3, since: SINCE, lots: new Float32Array(base.types.length * 4).fill(Number.NaN) },
      { kind: "cancel", job: 1 },
      { kind: "compare", job: 2, before: 1, after: 3, since: SINCE, lots: new Float32Array(base.types.length * 4).fill(Number.NaN) },
    ];
    for (const m of messages) t.receive(m);
    const replies = drain(t);
    expect(t.counts).toMatchObject({ read: 2, skipped: 2, compared: 1, cancelled: 1 });
    expect(replies).toMatchObject([{ job: 1, ok: false, error: "cancelled" }, { job: 2, ok: true, kind: "compare" }]);
    expect(t.held.sort()).toEqual([1, 3]);
  });

  it("reads one model per step, so a cancel that comes meanwhile is heard before the comparison", () => {
    const t = new ModelThread(() => ({ text: "{}", mtimeMs: 0 }));
    t.receive({ kind: "model", key: 1, source: source(base) });
    t.receive({ kind: "compare", job: 7, before: 1, after: 1, since: SINCE, lots: new Float32Array(base.types.length * 4).fill(Number.NaN) });
    expect(t.step()).toEqual([]);
    expect(t.counts.read).toBe(1);
    // Came while the model was read.
    t.receive({ kind: "cancel", job: 7 });
    expect(drain(t)).toEqual([{ job: 7, ok: false, error: "cancelled" }]);
    expect(t.counts.compared).toBe(0);
  });

  it("answers a job without its model or plan with an error", () => {
    const t = new ModelThread(() => ({ text: "{}", mtimeMs: 0 }));
    t.receive({ kind: "lots", job: 1, model: 1, ground: 1, steps: [], asks: [] });
    t.receive({ kind: "compare", job: 2, before: 1, after: 2, since: SINCE, lots: new Float32Array(0) });
    t.receive({ kind: "model", key: 5, source: { model: base } });
    t.receive({ kind: "compare", job: 3, before: 5, after: 5, since: SINCE, lots: new Float32Array(0) });
    expect(drain(t)).toMatchObject([
      { job: 1, ok: false, error: "no model for the job" },
      { job: 2, ok: false, error: "no previous model for the job" },
      { job: 3, ok: false, error: "the previous model is not held in full" },
    ]);
  });
});
