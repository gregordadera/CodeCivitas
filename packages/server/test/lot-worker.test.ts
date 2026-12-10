/**
 * The lots of a proposal from the layout after its steps, in a worker thread: every move and split, at any size, with
 * the free lots in the preview meanwhile. Traps: a test that only sees "a lot came" proves nothing, so every settled
 * lot is held against the real change (new ID, compared, plan followed, laid out); a result of a proposal that changed,
 * went, or of an older analysis or city plan must never arrive; and a worker that fails or stops leaves the
 * provisional preview as it was.
 */
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCity,
  freeLotsIn,
  FOOTPRINTS,
  sizeClassOf,
  type CityPlan,
  type Model,
  type MovePreview,
  type PreviewLot,
  type ProposalStep,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { ModelWorker, type LotLayoutInput, type LotLayoutResult, type LotLayouts } from "../src/model-worker.js";
import { ModelThread } from "../src/model-thread.js";
import { layoutLots } from "../src/proposal-lots.js";
import { ProposalStore, type LotGround } from "../src/proposals.js";
import { apart, box, lotOf, nodeOf, realMove } from "./lot-helpers.js";
import { proposal } from "./proposal-helpers.js";

const model = generateModel({ types: 600, seed: 11 });
const shown = buildCity(model, { plan: buildCity(model).plan });
const plan = shown.plan;

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

/** The model as its file, as the server reads it. */
function modelFile(m: Model): { path: string; mtimeMs: number } {
  const path = join(mkdtempSync(join(tmpdir(), "codecivitas-lotw-")), "m.model.json");
  writeFileSync(path, JSON.stringify(m));
  return { path, mtimeMs: statSync(path).mtimeMs };
}

const classes = model.types.filter((t) => !t.outer && t.kind === "class" && !model.types.some((x) => x.outer === t.id));
const districts = plan.ids.filter((d) => d.startsWith("~n:"));
const part = (district: string) => {
  const [project, ns] = district.slice(3).split("|") as [string, string];
  return { project, ns };
};
/** A small random sequence, the same in every run. */
function random(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

function storeWith(layouts: LotLayouts | null, ground: () => LotGround | null, planOf: () => CityPlan = () => plan) {
  const placed: number[][] = [];
  const log: string[] = [];
  const store = ProposalStore.open(mkdtempSync(join(tmpdir(), "codecivitas-lotw-")), join(tmpdir(), "Gen", "Gen.sln"), {
    plan: planOf,
    ground,
    layouts,
    placed: (ids) => placed.push(ids),
    log: (l) => log.push(l),
  });
  cleanup.push(() => store.stop());
  return { store, placed, log };
}

const lotOfStep = (store: ProposalStore, id: number): PreviewLot | undefined => (store.get(id)!.preview.steps[0] as MovePreview).lot;

// A thread started and the model read in it, and beside it the real change laid out in this thread for every move:
// about a second alone, more than 5 s under the whole suite.
describe("the layout after the steps in a worker thread", { timeout: 30_000 }, () => {
  it("gives every move the lot the real change gives, also where a lot is free now, and keeps the free one meanwhile", async () => {
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    const file = modelFile(model);
    const { store, placed } = storeWith(worker, () => ({ city: shown.city, zoning: null, model, file }));
    const next = random(5);
    let free = 0;
    for (let k = 0; k < 10; k++) {
      const t = classes[Math.floor(next() * classes.length)]!;
      const target = districts.filter((d) => d !== `~n:${t.project}|${t.ns}`)[Math.floor(next() * (districts.length - 1))]!;
      const { project, ns } = part(target);
      const p = store.create(proposal([{ op: "move", target: t.id, to: ns, project }]), model, { by: "agent" });
      // At once: the free lot when there is one, never settled, and the window hears that the layout follows.
      const now = (p.preview.steps[0] as MovePreview).lot;
      expect(now?.settled).toBeUndefined();
      expect(store.isPlacing(p.id)).toBe(true);
      await store.placed();
      expect(store.isPlacing(p.id)).toBe(false);
      expect(placed.at(-1)).toEqual([p.id]);
      const lot = lotOfStep(store, p.id)!;
      expect(lot.settled).toBe(true);
      const real = realMove(model, plan, t.id, ns, project);
      const i = nodeOf(real.city, real.id);
      expect(apart(box(lot), lotOf(real.city, i))).toBeLessThan(0.01);
      if (now) free++;
      // Kept in the file as settled.
      const kept = JSON.parse(readFileSync(store.path, "utf8")).proposals.find((x: { id: number }) => x.id === p.id);
      expect(kept.preview.steps[0].lot.settled).toBe(true);
    }
    expect(free).toBeGreaterThan(0);
    // One thread, one read of the model for all ten.
    expect(worker.starts).toBe(1);
    expect(store.lastSettle?.readMs).toBe(0);
  });

  it("lays out moves into a full district and into a new namespace too, with the district after the steps", async () => {
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    const { store } = storeWith(worker, () => ({ city: shown.city, zoning: null, model, file: modelFile(model) }));
    const big = classes.find((t) => t.metrics.members >= 24)!;
    // A district without a free lot for it (which one depends on the measures of the layout, `LAYOUT_METRIC`).
    const full = districts.find((d) => d !== `~n:${big.project}|${big.ns}` && freeLotsIn(plan, d, [FOOTPRINTS[sizeClassOf(big.metrics.members)]!])?.[0] === null)!;
    expect(full).toBeDefined();
    const brandNew = `${model.projects[0]!.name}.Brandnew`;
    for (const [ns, project] of [[part(full).ns, part(full).project], [brandNew, model.projects[0]!.id]] as const) {
      const p = store.create(proposal([{ op: "move", target: big.id, to: ns, project }]), model, { by: "user" });
      // No free lot: none at once (the main thread lays out nothing), the layout's afterwards.
      expect((p.preview.steps[0] as MovePreview).lot).toBeUndefined();
      await store.placed();
      const got = store.get(p.id)!;
      const lot = (got.preview.steps[0] as MovePreview).lot!;
      expect(lot).toMatchObject({ settled: true, estimate: true });
      // The district grows, or a few of its buildings make room: then no group changes, and
      // `ground` names the buildings that make room (proposal-room.test.ts).
      if (lot.district) expect(lot.district.id).toBe(`~n:${project}|${ns}`);
      if (got.preview.ground?.groups.length) expect(got.preview.ground.groups[0]?.id).toBe(`~n:${project}|${ns}`);
      else expect(got.preview.ground?.room?.length).toBeGreaterThan(0);
      expect((got.preview.steps[0] as MovePreview).notices.some((n) => n.includes("estimate from the layout after the steps"))).toBe(true);
      const real = realMove(model, plan, big.id, ns, project);
      expect(apart(box(lot), lotOf(real.city, nodeOf(real.city, real.id)))).toBeLessThan(0.01);
      store.withdraw(p.id);
    }
  });

  it("gives what the main thread gives, with the model as a file or as an object", async () => {
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    const t = classes[3]!;
    const { project, ns } = part(districts[7]!);
    const store = storeWith(null, () => null).store;
    const p = store.create(proposal([{ op: "move", target: t.id, to: ns, project }]), model, { by: "agent" });
    const asks = [{ id: t.id, district: `~n:${project}|${ns}` }];
    const here = layoutLots(p.preview, model, plan, asks, { zoning: null, groups: null });
    const input: LotLayoutInput = { model, file: modelFile(model), plan, zoning: null, city: shown.city, steps: p.preview.steps, asks };
    const byFile = await worker.layout(input);
    const second = new ModelWorker();
    const small = new ModelWorker({ cloneTypes: 100 });
    cleanup.push(() => second.close(), () => small.close());
    const byObject = await second.layout({ ...input, model: structuredClone(model), file: null });
    expect(byFile.lots[0]).toMatchObject({ x: here.lots[0]!.x, z: here.lots[0]!.z, w: here.lots[0]!.w, d: here.lots[0]!.d, settled: true });
    expect(byObject.lots).toEqual(byFile.lots);
    expect(byFile.readMs).toBeGreaterThan(0);
    // A large model without its file is not cloned in the main thread: it fails, the preview stays.
    await expect(small.layout({ ...input, file: null, model: structuredClone(model) })).rejects.toThrow("too large");
  });

  it("refuses a file that is not the model in memory", async () => {
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    const other = generateModel({ types: 300, seed: 4 });
    const t = classes[0]!;
    const { project, ns } = part(districts[2]!);
    const input = { plan, zoning: null, city: shown.city, steps: [], asks: [{ id: t.id, district: `~n:${project}|${ns}` }] };
    await expect(worker.layout({ ...input, model, file: modelFile(other) })).rejects.toThrow("not the analysis in memory");
    const file = modelFile(model);
    await expect(worker.layout({ ...input, model: structuredClone(model), file: { ...file, mtimeMs: file.mtimeMs - 5000 } })).rejects.toThrow("changed since it was read");
    // The thread on its own: a job without its model or plan.
    const thread = new ModelThread(() => ({ text: "{}", mtimeMs: 0 }));
    thread.receive({ kind: "lots", job: 1, model: 1, ground: 1, steps: [], asks: [] });
    expect(thread.step()).toMatchObject([{ ok: false, error: "no model for the job" }]);
  });

  it("stops when idle and starts again for the next job", async () => {
    const worker = new ModelWorker({ idleMs: 30 });
    cleanup.push(() => worker.close());
    const input: LotLayoutInput = { model, file: null, plan, zoning: null, city: shown.city, steps: [], asks: [] };
    await worker.layout(input);
    expect(worker.running).toBe(true);
    for (let k = 0; k < 300 && worker.running; k++) await new Promise((r) => setTimeout(r, 10));
    expect(worker.running).toBe(false);
    await worker.layout(input);
    expect(worker.starts).toBe(2);
  });
});

/** A stand-in for the worker: every call waits until the test answers it. */
function deferredLayouts() {
  const calls: { input: LotLayoutInput; resolve: (r: LotLayoutResult) => void; reject: (e: Error) => void }[] = [];
  const layouts: LotLayouts = {
    layout: (input) => new Promise((resolve, reject) => calls.push({ input, resolve, reject })),
  };
  const wrong = (input: LotLayoutInput): LotLayoutResult => ({ lots: input.asks.map(() => ({ x: 9999, z: 9999, w: 1, d: 1, settled: true })), ground: null, ms: 1, readMs: 0, totalMs: 1 });
  const right = (input: LotLayoutInput): LotLayoutResult => ({ ...layoutLots({ steps: input.steps }, input.model, input.plan, input.asks, { zoning: input.zoning }), readMs: 0, totalMs: 1 });
  const until = async (n: number) => {
    for (let k = 0; k < 200 && calls.length < n; k++) await new Promise((r) => setTimeout(r, 5));
    expect(calls.length).toBe(n);
  };
  return { layouts, calls, wrong, right, until };
}

describe("an outdated layout never arrives", () => {
  const t = classes[5]!;
  const { project, ns } = part(districts[4]!);
  const steps: ProposalStep[] = [{ op: "move", target: t.id, to: ns, project }];

  it("drops the result of a proposal that was withdrawn or replaced meanwhile", async () => {
    const d = deferredLayouts();
    const { store, placed } = storeWith(d.layouts, () => ({ city: shown.city, zoning: null, model }));
    const p = store.create(proposal(steps), model, { by: "agent" });
    const before = lotOfStep(store, p.id);
    await d.until(1);
    store.withdraw(p.id);
    d.calls[0]!.resolve(d.wrong(d.calls[0]!.input));
    await store.placed();
    expect(lotOfStep(store, p.id)).toEqual(before);
    expect(store.isPlacing(p.id)).toBe(false);
    // Replaced by a twin (same steps again): the first result does not go into the new one.
    const q = store.create(proposal(steps), model, { by: "agent" });
    await d.until(2);
    const r = store.create(proposal(steps), model, { by: "agent" });
    await d.until(2);
    d.calls[1]!.resolve(d.wrong(d.calls[1]!.input));
    await d.until(3);
    d.calls[2]!.resolve(d.right(d.calls[2]!.input));
    await store.placed();
    expect(store.get(q.id)).toBeUndefined();
    expect(lotOfStep(store, r.id)).toMatchObject({ settled: true });
    expect(lotOfStep(store, r.id)!.x).not.toBe(9999);
    expect(placed.flat()).toContain(r.id);
  });

  it("drops the result of an older analysis, and lays out again on a new city plan", async () => {
    const d = deferredLayouts();
    let ground: LotGround = { city: shown.city, zoning: null, model };
    let currentPlan = plan;
    const { store } = storeWith(d.layouts, () => ground, () => currentPlan);
    const p = store.create(proposal(steps), model, { by: "user" });
    await d.until(1);
    // The same analysis laid out again (the build mode): a new plan. The old result goes, the new plan is laid out.
    const relaid = buildCity(model, { plan });
    currentPlan = relaid.plan;
    ground = { city: relaid.city, zoning: null, model };
    expect(store.place()).toBe(1);
    d.calls[0]!.resolve(d.wrong(d.calls[0]!.input));
    await d.until(2);
    expect(d.calls[1]!.input.plan).toBe(relaid.plan);
    expect(store.isPlacing(p.id)).toBe(true);
    // Meanwhile a new analysis: this result goes too, and nothing is laid out for a preview of the older one.
    const newer = structuredClone(model);
    newer.source.analyzedAt = "2030-01-01T00:00:00Z";
    ground = { city: relaid.city, zoning: null, model: newer };
    d.calls[1]!.resolve(d.right(d.calls[1]!.input));
    await store.placed();
    expect(d.calls).toHaveLength(2);
    expect(lotOfStep(store, p.id)?.settled).toBeUndefined();
    expect(store.isPlacing(p.id)).toBe(false);
  });

  it("drops the result for a preview made again (the order) and takes the next one", async () => {
    const d = deferredLayouts();
    const { store } = storeWith(d.layouts, () => ({ city: shown.city, zoning: null, model }));
    const p = store.create(proposal(steps), model, { by: "user" });
    await d.until(1);
    await store.order(p.id, model);
    d.calls[0]!.resolve(d.wrong(d.calls[0]!.input));
    await d.until(2);
    d.calls[1]!.resolve(d.right(d.calls[1]!.input));
    await store.placed();
    const lot = lotOfStep(store, p.id)!;
    expect(lot.settled).toBe(true);
    expect(lot.x).not.toBe(9999);
    // Settled on this basis: a new city of the same plan asks for nothing.
    expect(store.place()).toBe(0);
  });

  it("keeps the provisional preview when the worker fails or stops", async () => {
    const d = deferredLayouts();
    const { store, log, placed } = storeWith(d.layouts, () => ({ city: shown.city, zoning: null, model }));
    const p = store.create(proposal(steps), model, { by: "agent" });
    const before = structuredClone(store.get(p.id)!.preview);
    await d.until(1);
    d.calls[0]!.reject(new Error("the worker ended (1)"));
    await store.placed();
    expect(store.get(p.id)!.preview).toEqual(before);
    expect(store.isPlacing(p.id)).toBe(false);
    expect(placed.flat()).toContain(p.id);
    expect(log.some((l) => l.includes("could not be laid out") && l.includes("keeps the free lots"))).toBe(true);
    // A real worker stopped in the middle of a job.
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    const real = storeWith(worker, () => ({ city: shown.city, zoning: null, model, file: modelFile(model) }));
    const q = real.store.create(proposal(steps), model, { by: "agent" });
    const provisional = structuredClone(real.store.get(q.id)!.preview);
    worker.stop();
    await real.store.placed();
    expect(real.store.get(q.id)!.preview).toEqual(provisional);
    expect(real.store.isPlacing(q.id)).toBe(false);
  });
});

describe("the parts of a split", () => {
  it("get the lots of the layout after the steps, each its own, beside the target", async () => {
    const methodsOf = (x: (typeof classes)[number]) => [...new Set((model.members ?? []).filter((m) => m.type === x.id && m.kind !== "constructor").map((m) => m.name))];
    const t = classes.find((x) => methodsOf(x).length >= 4)!;
    const names = methodsOf(t);
    const base = t.name.replace(/<.*$/, "");
    const d = deferredLayouts();
    const { store } = storeWith(d.layouts, () => ({ city: shown.city, zoning: null, model }));
    const p = store.create(proposal([{ op: "split", target: t.id, into: [{ name: `${base}PartA`, members: names.slice(0, 2) }, { name: `${base}PartB`, members: names.slice(2) }] }]), model, { by: "user" });
    await d.until(1);
    expect(d.calls[0]!.input.asks.map((a) => a.id)).toEqual([`${t.id}#split1`, `${t.id}#split2`]);
    const answer = d.right(d.calls[0]!.input);
    d.calls[0]!.resolve(answer);
    await store.placed();
    const parts = (store.get(p.id)!.preview.steps[0] as { parts: { lot?: PreviewLot }[] }).parts;
    parts.forEach((part, k) => expect(part.lot).toMatchObject({ x: answer.lots[k]!.x, z: answer.lots[k]!.z, settled: true }));
    expect(apart(box(parts[0]!.lot!), box(parts[1]!.lot!))).toBeGreaterThan(0);
  });
});

describe("a move onto a name that is taken at the target", () => {
  it("marks the lot with conflict and says that the move does not compile as written", async () => {
    // Two types of one name in different namespaces of a project: moving one onto the other is a clash.
    const byName = new Map<string, typeof classes>();
    for (const t of classes) byName.set(`${t.project}|${t.name}`, [...(byName.get(`${t.project}|${t.name}`) ?? []), t]);
    const twins = [...byName.values()].find((list) => list.length >= 2 && list[0]!.ns !== list[1]!.ns);
    expect(twins).toBeDefined();
    const [a, b] = twins!;
    const d = deferredLayouts();
    const { store } = storeWith(d.layouts, () => ({ city: shown.city, zoning: null, model }));
    const p = store.create(proposal([{ op: "move", target: a!.id, to: b!.ns, project: b!.project }]), model, { by: "agent" });
    const step = p.preview.steps[0] as MovePreview;
    expect(step.conflicts.length).toBeGreaterThan(0);
    if (step.lot) expect(step.lot.conflict).toBe(true);
    await d.until(1);
    d.calls[0]!.resolve(d.right(d.calls[0]!.input));
    await store.placed();
    const settled = store.get(p.id)!.preview.steps[0] as MovePreview;
    expect(settled.lot).toMatchObject({ settled: true, conflict: true });
    expect(settled.notices.filter((n) => n.includes("does not compile"))).toHaveLength(1);
  });
});
