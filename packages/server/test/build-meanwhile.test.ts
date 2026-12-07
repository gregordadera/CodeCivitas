/**
 * What changes while the model worker builds the city of a new analysis, made at a turn the test chooses (no timing):
 * - A plan kept meanwhile (two buildings trade lots in the build mode) is in the city shown, also when it comes in the
 *   turns after the plan was checked, in which the zoning of a renamed type is found.
 * - A zoning set meanwhile is in the city shown, also when it comes after the zoning was taken for the layout.
 * - A trade or a zoning while the newest analysis cannot be read (a file still being written) is in the city shown,
 *   which stays the previous analysis, and the status keeps saying why.
 * - The selection follows a comparison after a load that ends while the next analysis is built or loaded.
 * - A zoning set on a renamed type after the zoning followed by name otherwise than foreseen ends under its new ID.
 * - A stream of trades holds a new analysis back for a few layouts at most, and no trade is lost.
 * The turns are chosen by wrapping the step before the city is shown (`readyToShow`), the first read of the zoning
 * after it, the start of a build and the comparison it takes, so each change lands at the same point of the build on
 * every run; the comparison after a load waits until the test makes it (`holdComparisons`).
 */
import { mkdtempSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BuildingForm, compareModels, swapLots, type CityPackage, type Model, type ServerMessage } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { BUILD_LAYOUTS_MAX } from "../src/app/city-loader.js";
import { thenFollow } from "../src/app/common.js";
import { swapPrecheck } from "../src/build-mode.js";
import type { ZoningStore } from "../src/zoning.js";
import { mutate } from "../../core/test/compare-mutations.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(test: () => boolean, timeoutMs = 30_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await pause(10);
  }
}

const nodeOf = (city: CityPackage, id: string): number => {
  const s = city.strings.indexOf(id);
  for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === s) return k;
  return -1;
};
const lotOf = (city: CityPackage, id: string): number[] => [...city.lot.subarray(nodeOf(city, id) * 4, nodeOf(city, id) * 4 + 4)];
const formOf = (city: CityPackage, id: string): number => city.form[nodeOf(city, id)]!;

const big = (seed: number, types = 3000) => generateModel({ ...PRESETS.S, types, seed, members: true });

/** What the tests reach inside the server: the step before a city is shown, and the zoning store. */
type Inside = {
  loader: { readyToShow(store: unknown, live: () => boolean): Promise<void> };
  zoningDesk: { zoningStore: ZoningStore | null };
};
const inside = (app: CodeCivitasServer) => app as unknown as Inside;

/**
 * A server that builds every city in the model worker (unless `options` say otherwise), on a model file of its own.
 * `write` replaces the file in one step (written beside it, then renamed), so the poll never sees it half written;
 * `writeHalf` replaces it with the start of the model only, as a file that is still being written.
 */
async function serve(model: Model, options: Partial<ServerOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-meanwhile-"));
  const path = join(dir, "app.model.json");
  writeFileSync(path, JSON.stringify(model));
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 20, sources: false, chronicle: false, buildWorker: 0, log: (l) => log.push(l), ...options });
  cleanup.push(() => app.close());
  await app.open(path);
  await app.citySettled();
  if (options.buildWorker === undefined) expect(log.some((l) => l.startsWith("city built in the model worker"))).toBe(true);
  const replace = (text: string) => {
    writeFileSync(`${path}.next`, text);
    renameSync(`${path}.next`, path);
  };
  return { app, path, log, write: (next: Model) => replace(JSON.stringify(next)), writeHalf: (next: Model, length = 4000) => replace(JSON.stringify(next).slice(0, length)) };
}

/** Lays out every re-layout that waits, and waits for each. */
async function settleAll(app: CodeCivitasServer): Promise<void> {
  await app.citySettled();
  while (app.flushRelayout()) await app.citySettled();
}

/** A model with one class renamed, which the comparison matches surely (the zoning follows it), and the two IDs. */
function renamedOf(base: Model, seed: number, not: readonly string[] = []) {
  for (let k = 0; k < 50; k++) {
    const m = mutate(base, seed + k, 1, ["rename"]);
    const r = m.applied.find((a) => a.kind === "rename" && a.before && a.after);
    const t = r && base.types.find((x) => x.id === r.before);
    if (!r || !t || t.kind !== "class" || t.outer || /Test/.test(t.qualifiedName + t.project) || not.includes(r.before!)) continue;
    const sure = compareModels(base, m.model).types.matched.find((p) => p.before === r.before);
    if (sure && (sure.match.confidence === "certain" || sure.match.confidence === "high")) return { model: m.model, before: r.before!, after: r.after! };
  }
  throw new Error("no sure rename");
}

/**
 * A model with one class renamed and a new type under its old ID: no type ID goes, so the comparison is made after
 * the load, and the zoning, the plan and the selection follow the renamed class then.
 */
function reusedOf(base: Model, seed: number) {
  for (let k = 0; k < 50; k++) {
    const m = mutate(base, seed + k, 1, ["renameReuse"]);
    const r = m.applied.find((a) => a.kind === "renameReuse" && a.before && a.after);
    const t = r && base.types.find((x) => x.id === r.before);
    if (!r || !t || t.kind !== "class" || t.outer || /Test/.test(t.qualifiedName + t.project)) continue;
    const c = compareModels(base, m.model);
    const sure = c.types.matched.find((p) => p.before === r.before);
    const reused = c.types.added.some((a) => a.id === r.before && a.reusesId);
    if (reused && sure?.after === r.after && (sure.match.confidence === "certain" || sure.match.confidence === "high")) return { model: m.model, before: r.before!, after: r.after! };
  }
  throw new Error("no sure rename whose old ID a new type took");
}

/** Two buildings of the city shown that may trade lots, neither of them one of `not`. */
function tradingPair(app: CodeCivitasServer, not: readonly string[]): [string, string] {
  const store = app.hub.modelStore!;
  const plan = store.plan;
  const buildings = plan.ids.map((id, i) => ({ id, i })).filter(({ id }) => id.startsWith("t:") && !not.includes(id));
  for (const a of buildings) {
    for (const b of buildings) {
      if (b.i === a.i || plan.parents[b.i] !== plan.parents[a.i] || plan.rects[b.i * 4 + 2] !== plan.rects[a.i * 4 + 2]) continue;
      if (swapPrecheck(store, a.id, b.id) === null && typeof swapLots(plan, a.id, b.id) !== "string") return [a.id, b.id];
    }
  }
  throw new Error("no pair of buildings that may trade lots");
}

/** The two buildings trade lots in the build mode, as a window asks for it; the answer is returned. */
function trade(app: CodeCivitasServer, a: string, b: string): ServerMessage[] {
  const answers: ServerMessage[] = [];
  app.hub.zoningHandler!({ type: "lots.swap", a, b, requestId: "trade" } as never, (m) => answers.push(m));
  return answers;
}

/** Calls `what` once, in the next build, when its city is laid out and about to be made ready to be shown. */
function atReadyToShow(app: CodeCivitasServer, what: () => void): { fired: () => boolean } {
  const loader = inside(app).loader;
  const own = loader.readyToShow.bind(loader);
  let fired = false;
  loader.readyToShow = async (store, live) => {
    if (!fired) {
      fired = true;
      what();
    }
    return own(store, live);
  };
  return { fired: () => fired };
}

/**
 * Calls `what` once, in the next build, in the turns after its city was made ready to be shown: right after the first
 * read of the zoning store from then on (with a renamed type, the read that finds the types the zoning follows), once
 * the build waits for the next turn.
 */
function afterReady(app: CodeCivitasServer, what: () => void): { fired: () => boolean } {
  const loader = inside(app).loader;
  const zoning = inside(app).zoningDesk.zoningStore!;
  const own = loader.readyToShow.bind(loader);
  const list = zoning.list.bind(zoning);
  let armed = false;
  let fired = false;
  loader.readyToShow = async (store, live) => {
    await own(store, live);
    if (!fired) armed = true;
  };
  zoning.list = () => {
    const entries = list();
    if (armed) {
      armed = false;
      fired = true;
      queueMicrotask(what);
    }
    return entries;
  };
  return { fired: () => fired };
}

/** Calls `what` once, right after the next build in the model worker began (it reads the model file then). */
function atBuildStart(app: CodeCivitasServer, what: () => void): { fired: () => boolean } {
  const loader = inside(app).loader as unknown as { buildInWorker(run: unknown): Promise<boolean> };
  const own = loader.buildInWorker.bind(loader);
  let fired = false;
  loader.buildInWorker = (run) => {
    const done = own(run);
    if (!fired) {
      fired = true;
      what();
    }
    return done;
  };
  return { fired: () => fired };
}

describe("a change while the model worker builds the city of a new analysis", () => {
  it("keeps a trade of lots made in the turns that find the zoning of a renamed type", { timeout: 90_000 }, async () => {
    const base = big(41);
    const renamed = renamedOf(base, 100);
    const s = await serve(base);
    const [a, b] = tradingPair(s.app, [renamed.before]);
    const before = s.app.hub.modelStore!.city;
    const answers: ServerMessage[] = [];
    const hook = afterReady(s.app, () => answers.push(...trade(s.app, a, b)));
    s.write(renamed.model);
    await waitFor(hook.fired);
    await s.app.citySettled();
    expect(answers).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
    // The comparison came before the layout: the build took the way in which the zoning follows the renamed type.
    expect(s.log.some((l) => l.startsWith("compared with the previous analysis before the layout"))).toBe(true);
    // The re-layout the trade asked for, if it still waits.
    s.app.flushRelayout();
    await s.app.citySettled();
    const city = s.app.hub.modelStore!.city;
    expect(s.app.hub.modelStore!.model.types.some((t) => t.id === renamed.after)).toBe(true);
    expect(lotOf(city, a)).toEqual(lotOf(before, b));
    expect(lotOf(city, b)).toEqual(lotOf(before, a));
  });

  it("keeps a trade of lots made after the city was laid out", { timeout: 90_000 }, async () => {
    const base = big(42);
    const s = await serve(base);
    const [a, b] = tradingPair(s.app, []);
    const before = s.app.hub.modelStore!.city;
    const answers: ServerMessage[] = [];
    const hook = atReadyToShow(s.app, () => answers.push(...trade(s.app, a, b)));
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 7;
    s.write(next);
    await waitFor(hook.fired);
    await s.app.citySettled();
    expect(answers).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
    s.app.flushRelayout();
    await s.app.citySettled();
    const city = s.app.hub.modelStore!.city;
    expect(s.app.hub.modelStore!.model.types[0]!.metrics.loc).toBe(next.types[0]!.metrics.loc);
    expect(lotOf(city, a)).toEqual(lotOf(before, b));
    expect(lotOf(city, b)).toEqual(lotOf(before, a));
  });

  it("shows a zoning set after the zoning was taken for the layout", { timeout: 90_000 }, async () => {
    const base = big(43);
    const s = await serve(base);
    const target = base.types.find((t) => t.kind === "class" && !/Test/.test(t.qualifiedName + t.project))!.id;
    expect(formOf(s.app.hub.modelStore!.city, target)).not.toBe(BuildingForm.Post);
    let zoned = 0;
    const hook = atReadyToShow(s.app, () => (zoned = s.app.zone([{ target, form: "post" }], { by: "user" }).changed));
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 7;
    s.write(next);
    await waitFor(hook.fired);
    await s.app.citySettled();
    expect(zoned).toBe(1);
    // The city shown is the new analysis with that zoning, and no layout waits.
    expect(s.app.hub.modelStore!.model.types[0]!.metrics.loc).toBe(next.types[0]!.metrics.loc);
    expect(formOf(s.app.hub.modelStore!.city, target)).toBe(BuildingForm.Post);
    expect(s.app.flushRelayout()).toBe(false);
    expect(s.app.hub.status.state).toBe("ready");
  });

  it("shows a zoning set on a renamed type in the turns that find what its zoning follows, under its new ID", { timeout: 90_000 }, async () => {
    const base = big(44);
    const renamed = renamedOf(base, 100);
    const s = await serve(base);
    let zoned = 0;
    const hook = afterReady(s.app, () => (zoned = s.app.zone([{ target: renamed.before, form: "post" }], { by: "user" }).changed));
    s.write(renamed.model);
    await waitFor(hook.fired);
    await s.app.citySettled();
    expect(zoned).toBe(1);
    expect(s.log.some((l) => l.startsWith("compared with the previous analysis before the layout"))).toBe(true);
    expect(s.app.hub.modelStore!.model.types.some((t) => t.id === renamed.after)).toBe(true);
    expect(inside(s.app).zoningDesk.zoningStore!.list().map((e) => e.target)).toEqual([renamed.after]);
    expect(formOf(s.app.hub.modelStore!.city, renamed.after)).toBe(BuildingForm.Post);
  });
});

describe("a change while the newest analysis cannot be read", () => {
  it("lays a trade made while a new analysis is built into the city shown when that analysis cannot be read", { timeout: 90_000 }, async () => {
    const base = big(45);
    const s = await serve(base);
    const [a, b] = tradingPair(s.app, []);
    const before = s.app.hub.modelStore!;
    const answers: ServerMessage[] = [];
    // The trade, and the re-layout it asks for, while the build reads the file.
    const hook = atBuildStart(s.app, () => {
      answers.push(...trade(s.app, a, b));
      expect(s.app.flushRelayout()).toBe(true);
    });
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 7;
    s.writeHalf(next);
    await waitFor(hook.fired);
    await settleAll(s.app);
    expect(answers).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
    // The analysis shown stays, laid out with the trade; the status still says why the new one is not shown.
    expect(s.app.hub.modelStore!.model).toBe(before.model);
    expect(lotOf(s.app.hub.modelStore!.city, a)).toEqual(lotOf(before.city, b));
    expect(lotOf(s.app.hub.modelStore!.city, b)).toEqual(lotOf(before.city, a));
    expect(s.app.hub.status.state).toBe("error");
    // Once the file is whole, the new analysis is shown with the trade.
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
    await settleAll(s.app);
    expect(s.app.hub.status.state).toBe("ready");
    expect(lotOf(s.app.hub.modelStore!.city, a)).toEqual(lotOf(before.city, b));
    expect(lotOf(s.app.hub.modelStore!.city, b)).toEqual(lotOf(before.city, a));
  });

  for (const buildWorker of [0, false] as const) {
    it(`lays a trade and a zoning made after a new analysis could not be read into the city shown (${buildWorker === false ? "main thread" : "model worker"})`, { timeout: 90_000 }, async () => {
      const base = big(46);
      const s = await serve(base, { buildWorker });
      const [a, b] = tradingPair(s.app, []);
      const target = base.types.find((t) => t.kind === "class" && !/Test/.test(t.qualifiedName + t.project) && t.id !== a && t.id !== b)!.id;
      const before = s.app.hub.modelStore!;
      const next = structuredClone(base);
      next.types[0]!.metrics.loc += 7;
      s.writeHalf(next);
      await waitFor(() => s.app.hub.status.state === "error");
      await settleAll(s.app);
      const refused = s.app.hub.status.message;
      // The trade of the build mode, and a zoning of the agent: each lays the city shown out again.
      expect(trade(s.app, a, b)).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
      await settleAll(s.app);
      expect(s.app.zone([{ target, form: "post" }], { by: "agent", agent: "test" }).changed).toBe(1);
      await settleAll(s.app);
      const store = s.app.hub.modelStore!;
      expect(store.model).toBe(before.model);
      expect(lotOf(store.city, a)).toEqual(lotOf(before.city, b));
      expect(lotOf(store.city, b)).toEqual(lotOf(before.city, a));
      expect(formOf(store.city, target)).toBe(BuildingForm.Post);
      // The newest analysis still cannot be read, and the status still says so.
      expect(s.app.hub.status).toMatchObject({ state: "error", message: refused });
      s.write(next);
      await waitFor(() => s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
      await settleAll(s.app);
      expect(s.app.hub.status.state).toBe("ready");
      expect(lotOf(s.app.hub.modelStore!.city, a)).toEqual(lotOf(before.city, b));
      expect(formOf(s.app.hub.modelStore!.city, target)).toBe(BuildingForm.Post);
    });
  }
});

/**
 * Holds the comparison after a load until the test makes it (`changes`): its timer finds it waiting until `release`.
 * So the comparison is still to be made when the next analysis comes, on every run.
 */
function holdComparisons(app: CodeCivitasServer): () => void {
  const comparisons = (app as unknown as { comparisons: { startComparison(): Promise<void> } }).comparisons;
  const own = comparisons.startComparison.bind(comparisons);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  comparisons.startComparison = () => gate.then(() => own());
  cleanup.push(() => release());
  return () => {
    comparisons.startComparison = own;
    release();
  };
}

/** Calls `what` once, when the next build takes the analysis it compares its own with: after it began, before it compares. */
function atComparisonBasis(app: CodeCivitasServer, what: () => void): { fired: () => boolean } {
  const comparisons = (app as unknown as { comparisons: { comparisonBasis(previous: unknown): unknown } }).comparisons;
  const own = comparisons.comparisonBasis.bind(comparisons);
  let fired = false;
  comparisons.comparisonBasis = (previous) => {
    if (!fired) {
      fired = true;
      what();
    }
    return own(previous);
  };
  return { fired: () => fired };
}

/** The pairs every city sent to the windows asked their selection to follow (`city.follow`), by model. */
function followsOf(app: CodeCivitasServer): { model: Model | undefined; pairs: [string, string][] }[] {
  const hub = app.hub;
  const own = hub.setStore.bind(hub);
  const seen: { model: Model | undefined; pairs: [string, string][] }[] = [];
  hub.setStore = (store, follow) => {
    seen.push({ model: store?.model, pairs: follow?.pairs ?? [] });
    own(store, follow);
  };
  return seen;
}

describe("the selection follows a comparison made after a load", () => {
  /**
   * A server whose city shows the analysis `reuse` and whose comparison with the one before still waits; a zoning on
   * the renamed class makes the comparison follow (zoning and plan).
   */
  async function waiting(seed: number, options: Partial<ServerOptions> = {}) {
    const base = big(seed);
    const reuse = reusedOf(base, 200);
    const s = await serve(base, options);
    expect(s.app.zone([{ target: reuse.before, place: "square" }], { by: "user" }).changed).toBe(1);
    await settleAll(s.app);
    holdComparisons(s.app);
    s.write(reuse.model);
    await waitFor(() => s.app.hub.modelStore!.model.types.some((t) => t.id === reuse.after));
    await settleAll(s.app);
    return { ...s, reuse, follows: followsOf(s.app) };
  }

  it("when it ends while the next analysis is built in the model worker", { timeout: 90_000 }, async () => {
    const s = await waiting(47);
    // The comparison ends (and asks for a re-layout) after the next build began, before it compares its analysis.
    let followed = 0;
    const hook = atComparisonBasis(s.app, () => {
      const f = s.app.changes!.followed;
      followed = f.plan + f.zoning;
    });
    const next = structuredClone(s.reuse.model);
    next.types[0]!.metrics.loc += 7;
    s.write(next);
    await waitFor(hook.fired);
    await settleAll(s.app);
    expect(followed).toBeGreaterThan(0);
    expect(s.app.hub.modelStore!.model.types[0]!.metrics.loc).toBe(next.types[0]!.metrics.loc);
    expect(s.follows.filter((c) => c.model !== s.app.hub.modelStore!.model)).toEqual([]);
    expect(s.follows[0]!.pairs).toContainEqual([s.reuse.before, s.reuse.after]);
  });

  it("when it ends while the next analysis is built, which a type ID left: both are followed", { timeout: 90_000 }, async () => {
    const s = await waiting(48);
    const hook = atComparisonBasis(s.app, () => void s.app.changes);
    const renamed = renamedOf(s.reuse.model, 300, [s.reuse.before, s.reuse.after]);
    s.write(renamed.model);
    await waitFor(hook.fired);
    await settleAll(s.app);
    expect(s.log.some((l) => l.startsWith("compared with the previous analysis before the layout"))).toBe(true);
    expect(s.app.hub.modelStore!.model.types.some((t) => t.id === renamed.after)).toBe(true);
    expect(s.follows[0]!.model).toBe(s.app.hub.modelStore!.model);
    expect(s.follows[0]!.pairs).toContainEqual([s.reuse.before, s.reuse.after]);
    expect(s.follows[0]!.pairs).toContainEqual([renamed.before, renamed.after]);
  });

  it("when the next analysis, loaded in the main thread, makes it first", { timeout: 90_000 }, async () => {
    const s = await waiting(49, { buildWorker: false });
    const next = structuredClone(s.reuse.model);
    next.types[0]!.metrics.loc += 7;
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
    await settleAll(s.app);
    expect(s.follows.map((c) => c.model)).toEqual([s.app.hub.modelStore!.model]);
    expect(s.follows[0]!.pairs).toContainEqual([s.reuse.before, s.reuse.after]);
  });

  it("when the next analysis, loaded in the main thread, makes it first and cannot be read: the city shown follows", { timeout: 90_000 }, async () => {
    const s = await waiting(54, { buildWorker: false });
    const shown = s.app.hub.modelStore!;
    const next = structuredClone(s.reuse.model);
    next.types[0]!.metrics.loc += 7;
    s.writeHalf(next);
    await waitFor(() => s.app.hub.status.state === "error");
    await settleAll(s.app);
    // The comparison was made for that load and moved the zoning and the plan: the city shown is laid out with them.
    expect(inside(s.app).zoningDesk.zoningStore!.list().map((e) => e.target)).toEqual([s.reuse.after]);
    expect(s.follows.map((c) => c.model)).toEqual([shown.model]);
    expect(s.follows[0]!.pairs).toContainEqual([s.reuse.before, s.reuse.after]);
    expect(s.app.hub.status.state).toBe("error");
  });
});

/** Calls `what` once, when the `n`th city from now (of a build or a re-layout) is about to be made ready to be shown. */
function atNthReadyToShow(app: CodeCivitasServer, n: number, what: () => void): { fired: () => boolean } {
  const loader = inside(app).loader;
  const own = loader.readyToShow.bind(loader);
  let calls = 0;
  loader.readyToShow = async (store, live) => {
    if (++calls === n) what();
    return own(store, live);
  };
  return { fired: () => calls >= n };
}

describe("a zoning whose renamed type is found by name while the city of a new analysis is laid out", () => {
  /**
   * Two classes renamed, both matched surely: the first is zoned by the user while the build runs, the second is the
   * type an older zoning entry finds by its name (it names the new name, under an ID no analysis had).
   */
  function twoRenamedOf(base: Model, seed: number) {
    for (let k = 0; k < 100; k++) {
      const m = mutate(base, seed + k, 2, ["rename"]);
      const pairs = m.applied.filter((a) => a.kind === "rename" && a.before && a.after);
      if (pairs.length !== 2) continue;
      const c = compareModels(base, m.model);
      const fit = pairs.every((r) => {
        const t = base.types.find((x) => x.id === r.before);
        const sure = c.types.matched.find((p) => p.before === r.before);
        return t && t.kind === "class" && !t.outer && !/Test/.test(t.qualifiedName + t.project) && sure?.after === r.after && (sure.match.confidence === "certain" || sure.match.confidence === "high");
      });
      if (!fit) continue;
      const found = m.model.types.find((t) => t.id === pairs[1]!.after)!;
      const simple = (t: { kind: string; name: string }) => `${t.kind}|${t.name.split(".").at(-1)}`;
      // Found by name in the new analysis only, and only it.
      if (base.types.some((t) => t.qualifiedName === found.qualifiedName || simple(t) === simple(found))) continue;
      if (m.model.types.filter((t) => t.qualifiedName === found.qualifiedName).length !== 1) continue;
      return { model: m.model, zoned: { before: pairs[0]!.before!, after: pairs[0]!.after! }, found };
    }
    throw new Error("no two sure renames");
  }

  it("shows the zoning the user sets on a renamed type while the city is laid out again for it", { timeout: 90_000 }, async () => {
    const base = big(50);
    const next = twoRenamedOf(base, 400);
    const s = await serve(base);
    const zoning = inside(s.app).zoningDesk.zoningStore!;
    zoning.set({ id: "t:Gone|Gone.Before", name: next.found.qualifiedName, kind: next.found.kind }, { by: "user" }, { form: "post" });
    // In the second city laid out from now on, the user zones the renamed class, under the ID the city shown gives it.
    let zoned = 0;
    let shownAs = "";
    const hook = atNthReadyToShow(s.app, 2, () => {
      shownAs = s.app.hub.modelStore!.model.types.some((t) => t.id === next.zoned.before) ? next.zoned.before : next.zoned.after;
      zoned = s.app.zone([{ target: shownAs, form: "post" }], { by: "user" }).changed;
    });
    s.write(next.model);
    await waitFor(hook.fired);
    await settleAll(s.app);
    expect(zoned).toBe(1);
    expect(s.log.some((l) => l.startsWith("the zoning followed otherwise than foreseen"))).toBe(true);
    const store = s.app.hub.modelStore!;
    expect(store.model.types.some((t) => t.id === next.zoned.after)).toBe(true);
    const entries = zoning.list();
    expect(entries.map((e) => e.target).sort()).toEqual([next.found.id, next.zoned.after].sort());
    expect(formOf(store.city, next.zoned.after)).toBe(BuildingForm.Post);
    expect(formOf(store.city, next.found.id)).toBe(BuildingForm.Post);
  });
});

describe("a stream of trades while the city of a new analysis is laid out", () => {
  for (const renaming of [false, true]) {
    it(`shows the new analysis after a few layouts and loses no trade${renaming ? " (a type ID went: the plan follows first)" : ""}`, { timeout: 120_000 }, async () => {
      const base = big(51);
      const renamed = renaming ? renamedOf(base, 500) : null;
      const s = await serve(base);
      const [a, b] = tradingPair(s.app, renamed ? [renamed.before] : []);
      const before = s.app.hub.modelStore!;
      const next = renamed ? structuredClone(renamed.model) : structuredClone(base);
      next.types[0]!.metrics.loc += 7;
      const nextShown = () => s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc;
      // A trade in every city laid out from now on, faster than any layout ends; an odd number, so a and b end traded.
      const TRADES = 9;
      let trades = 0;
      let shownAfter: number | null = null;
      const answers: ServerMessage[] = [];
      const loader = inside(s.app).loader;
      const own = loader.readyToShow.bind(loader);
      loader.readyToShow = async (store, live) => {
        if (shownAfter === null && nextShown()) shownAfter = trades;
        if (trades < TRADES) {
          trades++;
          answers.push(...trade(s.app, a, b));
        }
        return own(store, live);
      };
      s.write(next);
      await waitFor(() => trades >= TRADES);
      await settleAll(s.app);
      expect(answers.filter((m) => m.type === "zoning")).toHaveLength(TRADES);
      expect(nextShown()).toBe(true);
      // Shown while the trades still came, not only once they stopped.
      expect(shownAfter).not.toBeNull();
      expect(shownAfter!).toBeLessThan(TRADES);
      expect(shownAfter!).toBeLessThanOrEqual(BUILD_LAYOUTS_MAX);
      if (renamed) expect(s.log.some((l) => l.startsWith("compared with the previous analysis before the layout"))).toBe(true);
      const city = s.app.hub.modelStore!.city;
      expect(lotOf(city, a)).toEqual(lotOf(before.city, b));
      expect(lotOf(city, b)).toEqual(lotOf(before.city, a));
      expect(s.app.flushRelayout()).toBe(false);
    });
  }
});

describe("a change while the newest analysis cannot be read, found by the re-layout itself", () => {
  for (const buildWorker of [0, false] as const) {
    it(`lays a trade into the city shown when its re-layout is the first to read a file that cannot be used (${buildWorker === false ? "main thread" : "model worker"})`, { timeout: 90_000 }, async () => {
      const base = big(52);
      const s = await serve(base, { buildWorker });
      const [a, b] = tradingPair(s.app, []);
      const before = s.app.hub.modelStore!;
      const next = structuredClone(base);
      next.types[0]!.metrics.loc += 7;
      // In one turn: the trade, the file half written, and the re-layout of the trade, before the poll sees the file.
      expect(trade(s.app, a, b)).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
      s.writeHalf(next);
      expect(s.app.flushRelayout()).toBe(true);
      await settleAll(s.app);
      const store = s.app.hub.modelStore!;
      expect(store.model).toBe(before.model);
      expect(lotOf(store.city, a)).toEqual(lotOf(before.city, b));
      expect(lotOf(store.city, b)).toEqual(lotOf(before.city, a));
      expect(s.app.hub.status.state).toBe("error");
    });
  }

  it("lays a trade into the city shown when the build it reached gives way to a newer file that cannot be used either", { timeout: 90_000 }, async () => {
    const base = big(53);
    const s = await serve(base);
    const [a, b] = tradingPair(s.app, []);
    const before = s.app.hub.modelStore!;
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 7;
    const newer = structuredClone(base);
    newer.types[0]!.metrics.loc += 9;
    const loader = inside(s.app).loader as unknown as { load(path: string, solutionDir: string | null): Promise<boolean>; watch: { solutionDir: string | null } };
    // While the build of the half written file reads it: the trade and its re-layout, then the file is half written
    // anew and the poll's load comes (it stops the build and starts another).
    const hook = atBuildStart(s.app, () => {
      expect(trade(s.app, a, b)).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
      expect(s.app.flushRelayout()).toBe(true);
      // Written in place: the build holds the file open, and Windows replaces no file that is open.
      writeFileSync(s.path, JSON.stringify(newer).slice(0, 3000));
      // A time of change of its own, whatever the clock of the file system.
      utimesSync(s.path, new Date(), new Date(Date.now() + 5_000));
      void loader.load(s.path, loader.watch.solutionDir);
    });
    s.writeHalf(next);
    await waitFor(hook.fired);
    await settleAll(s.app);
    const store = s.app.hub.modelStore!;
    expect(store.model).toBe(before.model);
    expect(lotOf(store.city, a)).toEqual(lotOf(before.city, b));
    expect(lotOf(store.city, b)).toEqual(lotOf(before.city, a));
    expect(s.app.hub.status.state).toBe("error");
  });
});

describe("a stream of trades while the city shown is laid out again", () => {
  it("shows a layout after a few and loses no trade", { timeout: 120_000 }, async () => {
    const base = big(55);
    const s = await serve(base);
    const [a, b] = tradingPair(s.app, []);
    const before = s.app.hub.modelStore!;
    const follows = followsOf(s.app);
    const TRADES = 9;
    let trades = 0;
    let shownAfter: number | null = null;
    const loader = inside(s.app).loader;
    const own = loader.readyToShow.bind(loader);
    loader.readyToShow = async (store, live) => {
      if (shownAfter === null && follows.length > 0) shownAfter = trades;
      if (trades < TRADES) {
        trades++;
        expect(trade(s.app, a, b)).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
      }
      return own(store, live);
    };
    trades++;
    expect(trade(s.app, a, b)).toMatchObject([{ type: "zoning", swapped: [a, b] }]);
    expect(s.app.flushRelayout()).toBe(true);
    await waitFor(() => trades >= TRADES);
    await settleAll(s.app);
    expect(shownAfter).not.toBeNull();
    expect(shownAfter!).toBeLessThan(TRADES);
    const city = s.app.hub.modelStore!.city;
    expect(lotOf(city, a)).toEqual(lotOf(before.city, b));
    expect(lotOf(city, b)).toEqual(lotOf(before.city, a));
    expect(s.app.flushRelayout()).toBe(false);
  });
});

describe("two follows one after the other", () => {
  const follow = (pairs: [string, string][]) => ({ pairs, next: (id: string) => new Map(pairs).get(id) });
  it("moves an ID along both, leaves out what leads back, and keeps the pairs of the second for IDs the first left", () => {
    const both = thenFollow(follow([["t:A", "t:B"], ["t:X", "t:Y"]]), follow([["t:B", "t:C"], ["t:Y", "t:X"], ["t:P", "t:Q"]]));
    // The pairs say what `next` says: X went to Y and back, so it stays; an ID the first did not move follows the second.
    expect(both.pairs).toEqual([["t:A", "t:C"], ["t:B", "t:C"], ["t:Y", "t:X"], ["t:P", "t:Q"]]);
    expect(["t:A", "t:B", "t:X", "t:Y", "t:P", "t:Z"].map((id) => both.next(id))).toEqual(["t:C", "t:C", undefined, "t:X", "t:Q", undefined]);
  });
});
