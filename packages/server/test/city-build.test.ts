/**
 * The city of a large model is built in the model worker while the main thread stays free
 * (`buildWorker`; here 0, so every load takes that way). What counts:
 * - The same city as a load in the main thread: city message, plan, layout, counts, the comparison and what follows it.
 * - The city shown stays valid while a build runs; the status says that a city is built; look and show answer on it.
 * - One build at a time; a newer analysis stops the build of an older one, which never overwrites the newer city.
 * - A re-layout asked for during a build is made after it; a swap during a build lays the city out again.
 * - A broken file is told in the status and the city shown stays; `close()` in the middle of a build ends it.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BuildingForm,
  compareModels,
  encodeCity,
  type CityPackage,
  type CityPlan,
  type Model,
  type ServerMessage,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { takeLaid, zoningTypesFit, zoningTypesSteps } from "../src/city-build.js";
import { sourceIndexOf } from "../src/construction.js";
import { ModelWorker } from "../src/model-worker.js";
import { planPathFor, readPlan } from "../src/plans.js";
import { ZoningStore, type ZoningType } from "../src/zoning.js";
import { FakeView } from "./fixtures.js";
import { mutate } from "../../core/test/compare-mutations.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(test: () => boolean, timeoutMs = 20_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await pause(10);
  }
}

/** Resources that keep the process alive and that a server makes: ports, file watchers, ref'd timers, threads. */
function handles(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of process.getActiveResourcesInfo()) if (/TCPServerWrap|FSEventWrap|StatWatcher|Timeout|Worker|Process/.test(r)) out[r] = (out[r] ?? 0) + 1;
  return out;
}

const nodeOf = (city: CityPackage, id: string): number => {
  const s = city.strings.indexOf(id);
  for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === s) return k;
  return -1;
};
const lotOf = (city: CityPackage, id: string): number[] => [...city.lot.subarray(nodeOf(city, id) * 4, nodeOf(city, id) * 4 + 4)];
const formOf = (city: CityPackage, id: string): number => city.form[nodeOf(city, id)]!;

/** A server on a model file of its own; `write` replaces the file (a new analysis) with a newer modification time. */
async function serve(model: Model, options: Partial<ServerOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-build-"));
  const path = join(dir, "app.model.json");
  writeFileSync(path, JSON.stringify(model));
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 20, sources: false, chronicle: false, log: (l) => log.push(l), ...options });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const write = (next: Model) => writeFileSync(path, JSON.stringify(next));
  const cities = () => v.messages.filter((m): m is Extract<ServerMessage, { type: "city" }> => m.type === "city");
  return { dir, path, app, v, log, write, cities };
}

/** Field by field, so that a failure names the field. */
function sameShown(a: ReturnType<typeof shown>, b: ReturnType<typeof shown>): void {
  for (const key of Object.keys(b) as (keyof typeof b)[]) expect(a[key], key).toStrictEqual(b[key]);
}

/** What a load shows, without what may differ between two servers (paths, times). */
function shown(s: Awaited<ReturnType<typeof serve>>) {
  const store = s.app.hub.modelStore!;
  const status = s.app.hub.status;
  return {
    city: s.cities().at(-1)!.city,
    follow: s.cities().at(-1)!.follow ?? null,
    plan: store.plan,
    layout: store.layout,
    counts: store.counts,
    usage: store.usage,
    state: status.state,
    statusCounts: status.counts,
    planning: status.planning ?? null,
    changes: status.changes ?? null,
  };
}

const big = (seed: number, types = 3000) => generateModel({ ...PRESETS.S, types, seed, members: true });

describe("the city built in the model worker", () => {
  it("is the city a load in the main thread makes, for the first load and for a new analysis with a renamed type", { timeout: 60_000 }, async () => {
    const base = big(11);
    const here = await serve(base, { buildWorker: false });
    const there = await serve(base, { buildWorker: 0 });
    expect(there.log.some((l) => l.startsWith("city built in the model worker"))).toBe(true);
    expect(here.log.some((l) => l.startsWith("city built in the model worker"))).toBe(false);
    sameShown(shown(there), shown(here));
    // The city message is the same text, also where the worker made it.
    expect(JSON.stringify(there.cities().at(-1))).toBe(JSON.stringify(here.cities().at(-1)));

    // A renamed type (the comparison comes before the layout), an edit and a new type.
    const m = mutate(base, 3, 6, ["rename", "edit", "add", "move"]);
    for (const s of [here, there]) {
      const before = s.app.hub.modelStore!;
      const seen = s.cities().length;
      s.write(m.model);
      await waitFor(() => s.app.hub.modelStore !== before && s.app.hub.modelStore!.model !== before.model);
      await s.app.citySettled();
      // The window has the new city too (the message is on its way when the store is shown).
      await waitFor(() => s.cities().length > seen);
    }
    sameShown(shown(there), shown(here));
    expect(JSON.stringify(there.cities().at(-1))).toBe(JSON.stringify(here.cities().at(-1)));
    expect(there.app.changes?.followed).toStrictEqual(here.app.changes?.followed);
    const changesText = async (s: typeof here) => (await s.app.look(undefined, { changes: true })).text.replace(/compared in \d+ ms/,"compared in … ms");
    expect(await changesText(there)).toBe(await changesText(here));
    // A renamed type keeps its lot either way.
    const renamed = m.applied.find((a) => a.kind === "rename");
    if (renamed?.before && renamed.after) {
      const city = there.app.hub.modelStore!.city;
      expect(lotOf(city, renamed.after)).toEqual(lotOf(here.app.hub.modelStore!.city, renamed.after));
    }
  });

  it("keeps the city shown while it builds, says so, and look answers on the city shown", { timeout: 60_000 }, async () => {
    const base = big(12, 12_000);
    const s = await serve(base, { buildWorker: 0 });
    const before = s.app.hub.modelStore!;
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 100;
    s.write(next);
    await waitFor(() => s.app.hub.status.state === "loading");
    expect(s.app.hub.status.message).toMatch(/^building the city of the new analysis; the city shown is the previous analysis/);
    // The city shown is the one before, and the server answers on it.
    expect(s.app.hub.modelStore).toBe(before);
    const look = await s.app.look();
    expect(look.text).toMatch(/^Model: loading; building the city of the new analysis/);
    expect(look.text).toContain("Landscape:");
    const shownScene = await s.app.show({ select: [base.types[1]!.id] });
    expect(shownScene.text).not.toBe("");
    expect(s.app.hub.scene.select).toEqual([base.types[1]!.id]);
    await s.app.citySettled();
    expect(s.app.hub.modelStore!.model).not.toBe(before.model);
    expect(s.app.hub.status.state).toBe("ready");
    expect(s.app.hub.modelStore!.model.types[0]!.metrics.loc).toBe(next.types[0]!.metrics.loc);
  });

  it("builds one city at a time; the newest analysis wins and an older one never shows", { timeout: 60_000 }, async () => {
    const base = big(13, 8000);
    const s = await serve(base, { buildWorker: 0 });
    const shownModels: Model[] = [];
    const seenCities = s.cities().length;
    // Five analyses in quick succession, each a little bigger.
    let last = base;
    for (let k = 1; k <= 5; k++) {
      last = structuredClone(base);
      last.types[0]!.metrics.loc = 1000 + k;
      s.write(last);
      await pause(25 + k * 15);
      shownModels.push(s.app.hub.modelStore!.model);
    }
    await waitFor(() => s.app.hub.modelStore!.model.types[0]!.metrics.loc === 1005);
    await s.app.citySettled();
    await pause(200);
    await s.app.citySettled();
    // The last one shows, and stays.
    expect(s.app.hub.modelStore!.model.types[0]!.metrics.loc).toBe(1005);
    expect(s.app.hub.status.state).toBe("ready");
    expect(s.cities().length).toBeGreaterThan(seenCities);
    // Builds stopped by a newer analysis show nothing: at most one city for each analysis, and at least the last.
    const built = s.log.filter((l) => l.startsWith("city built in the model worker")).length;
    expect(built).toBeLessThanOrEqual(1 + 5);
    // The models shown along the way grew only (a stale build did not overwrite a newer one).
    const order = shownModels.map((m) => m.types[0]!.metrics.loc);
    for (let k = 1; k < order.length; k++) expect(order[k]!).toBeGreaterThanOrEqual(order[k - 1]!);
  });

  it("makes a re-layout asked for during a build after it, and lays out again when the plan changed meanwhile", { timeout: 60_000 }, async () => {
    const base = big(14, 8000);
    const s = await serve(base, { buildWorker: 0 });
    const target = base.types.find((t) => t.kind === "class")!.id;
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 7;
    s.write(next);
    await waitFor(() => s.app.hub.status.state === "loading");
    // A zoning during the build: the new city has it.
    s.app.zone([{ target, form: "post" }], { by: "user" });
    await waitFor(() => s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
    await s.app.citySettled();
    await waitFor(() => formOf(s.app.hub.modelStore!.city, target) === BuildingForm.Post);
    await s.app.citySettled();
    expect(s.app.hub.status.state).toBe("ready");
    expect(formOf(s.app.hub.modelStore!.city, target)).toBe(BuildingForm.Post);
  });

  it("tells a broken file in the status, keeps the city shown, and loads the file once it is whole", { timeout: 60_000 }, async () => {
    const base = big(15, 2000);
    const s = await serve(base, { buildWorker: 0 });
    const before = s.app.hub.modelStore!;
    writeFileSync(s.path, "{ half written");
    await waitFor(() => s.app.hub.status.state === "error");
    expect(s.app.hub.modelStore).toBe(before);
    writeFileSync(s.path, '{"schemaVersion": 1, "types": [}');
    await pause(100);
    await s.app.citySettled();
    expect(s.app.hub.status.state).toBe("error");
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 3;
    s.write(next);
    await waitFor(() => s.app.hub.status.state === "ready" && s.app.hub.modelStore !== before);
    expect(s.app.hub.modelStore!.model.types[0]!.metrics.loc).toBe(next.types[0]!.metrics.loc);
  });

  it("opens the same model twice at once with one build", { timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-build-"));
    mkdirSync(join(dir, "home"), { recursive: true });
    const path = join(dir, "twice.model.json");
    writeFileSync(path, JSON.stringify(big(16, 4000)));
    const log: string[] = [];
    const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 20, sources: false, chronicle: false, buildWorker: 0, log: (l) => log.push(l) });
    cleanup.push(() => app.close());
    const [a, b] = await Promise.all([app.open(path), app.open(path)]);
    await app.citySettled();
    expect(a.status.state).toBe("ready");
    expect(b.status.state).toBe("ready");
    expect(log.filter((l) => l.startsWith("city built in the model worker"))).toHaveLength(1);
  });

  it("ends a build at close: close returns soon, nothing is shown afterwards, and nothing keeps the process", { timeout: 60_000 }, async () => {
    const base = big(17, 12_000);
    const held = handles();
    const s = await serve(base, { buildWorker: 0 });
    const before = s.app.hub.modelStore!;
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 1;
    s.write(next);
    await waitFor(() => s.app.hub.status.state === "loading");
    const start = Date.now();
    s.v.close();
    await s.app.close();
    expect(Date.now() - start).toBeLessThan(3000);
    await pause(300);
    expect(s.app.hub.modelStore).toBe(before);
    await s.app.citySettled();
    // No port, watcher, timer or thread more than before (the model worker ended, the file is not watched).
    await waitFor(() => Object.entries(handles()).every(([k, n]) => n <= (held[k] ?? 0)), 5000);
  });

  it("ends a build at close while the file is still being read, and while the city is taken in parts", { timeout: 60_000 }, async () => {
    const base = big(20, 12_000);
    for (const wait of [0, 40, 400, 900]) {
      const s = await serve(base, { buildWorker: 0 });
      const before = s.app.hub.modelStore!;
      const next = structuredClone(base);
      next.types[1]!.metrics.loc += wait + 1;
      s.write(next);
      await waitFor(() => s.app.hub.status.state === "loading");
      await pause(wait);
      await s.app.close();
      await pause(100);
      // Either the build was done before close, or nothing of it was shown.
      const shownNow = s.app.hub.modelStore!;
      expect(shownNow === before || shownNow.model.types[1]!.metrics.loc === next.types[1]!.metrics.loc).toBe(true);
      await s.app.citySettled();
    }
  });

  it("lays the city out again when two buildings trade lots during a build, and the new city has the trade", { timeout: 60_000 }, async () => {
    const base = big(18, 8000);
    const s = await serve(base, { buildWorker: 0 });
    const plan = s.app.hub.modelStore!.plan;
    // Two buildings of the same district and footprint.
    const buildings = plan.ids.map((id, i) => ({ id, i })).filter(({ id }) => id.startsWith("t:"));
    let pair: [string, string] | null = null;
    for (const a of buildings) {
      const b = buildings.find((x) => x.i !== a.i && plan.parents[x.i] === plan.parents[a.i] && plan.rects[x.i * 4 + 2] === plan.rects[a.i * 4 + 2]);
      if (b) {
        pair = [a.id, b.id];
        break;
      }
    }
    const [a, b] = pair!;
    const before = s.app.hub.modelStore!.city;
    const next = structuredClone(base);
    next.types[0]!.metrics.loc += 9;
    s.write(next);
    await waitFor(() => s.app.hub.status.state === "loading");
    const done = await s.v.request({ type: "lots.swap", a, b, requestId: "swap1" } as never);
    expect(done).toMatchObject({ type: "zoning", swapped: [a, b] });
    await waitFor(() => s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
    await s.app.citySettled();
    // The trade is in the city of the new analysis (laid out again, or laid out after it), never lost.
    await waitFor(() => lotOf(s.app.hub.modelStore!.city, a).join() === lotOf(before, b).join());
    await s.app.citySettled();
    const city = s.app.hub.modelStore!.city;
    expect(lotOf(city, a)).toEqual(lotOf(before, b));
    expect(lotOf(city, b)).toEqual(lotOf(before, a));
  });

  it("writes the plan of a city of the worker to its file, without blocking, the last one last", { timeout: 60_000 }, async () => {
    const base = big(19, 3000);
    const s = await serve(base, { buildWorker: 0 });
    const target = base.types.find((t) => t.kind === "class")!.id;
    for (const form of ["post", "fire", "police"] as const) s.app.zone([{ target, form }], { by: "user" });
    s.app.flushRelayout();
    const next = mutate(base, 4, 3, ["rename", "add"]).model;
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types.length === next.types.length);
    await s.app.citySettled();
    await s.app.plansWritten();
    const file = planPathFor(join(s.dir, "home"), s.path);
    expect(JSON.stringify(readPlan(file))).toBe(JSON.stringify(s.app.hub.modelStore!.plan));
  });
});

/** A model with one class renamed, which the comparison matches surely (its zoning follows), and the two IDs. */
function renamedOf(base: Model, seed: number) {
  for (let k = 0; k < 50; k++) {
    const m = mutate(base, seed + k, 1, ["rename"]);
    const r = m.applied.find((a) => a.kind === "rename" && a.before && a.after);
    const t = r && base.types.find((x) => x.id === r.before);
    if (!r || !t || t.kind !== "class" || t.outer || /Test/.test(t.qualifiedName + t.project)) continue;
    const sure = compareModels(base, m.model).types.matched.find((p) => p.before === r.before);
    if (sure && (sure.match.confidence === "certain" || sure.match.confidence === "high")) return { m, before: r.before!, after: r.after! };
  }
  throw new Error("no sure rename");
}

const zoned = (s: { app: CodeCivitasServer }) => (s.app as unknown as { zoningDesk: { zoningStore: ZoningStore | null } }).zoningDesk.zoningStore!;

describe("the zoning and the comparison of a city built in the model worker (findings of an attacker's review)", () => {
  it("follows a renamed type with its zoning as a load in the main thread does", { timeout: 90_000 }, async () => {
    const base = big(31, 6000);
    const { m, before, after } = renamedOf(base, 100);
    const runs = [];
    for (const buildWorker of [0, false] as const) {
      const s = await serve(base, { buildWorker });
      s.app.zone([{ target: before, form: "post" }], { by: "user" });
      s.app.flushRelayout();
      await s.app.citySettled();
      await waitFor(() => formOf(s.app.hub.modelStore!.city, before) === BuildingForm.Post);
      s.write(m.model);
      await waitFor(() => s.app.hub.modelStore!.model.types.some((t) => t.id === after));
      await s.app.citySettled();
      runs.push({ form: formOf(s.app.hub.modelStore!.city, after), entries: zoned(s).list().map((e) => e.target), followed: s.app.changes?.followed, lot: lotOf(s.app.hub.modelStore!.city, after) });
    }
    expect(runs[0]).toStrictEqual(runs[1]);
    expect(runs[0]!.form).toBe(BuildingForm.Post);
    expect(runs[0]!.entries).toEqual([after]);
  });

  it("leaves the zoning as it was when the build of a renaming analysis is not shown (a newer one restores the name)", { timeout: 90_000 }, async () => {
    const base = big(32, 12_000);
    const { m, before } = renamedOf(base, 100);
    const s = await serve(base, { buildWorker: 0 });
    s.app.zone([{ target: before, form: "post" }], { by: "user" });
    s.app.flushRelayout();
    await s.app.citySettled();
    const logged = s.log.length;
    s.write(m.model);
    // The comparison before the layout is made; the city of the renaming analysis is not shown yet.
    await waitFor(() => s.log.slice(logged).some((l) => l.startsWith("compared with the previous analysis before the layout in a worker")));
    expect(s.app.hub.modelStore!.model.types.some((t) => t.id === before)).toBe(true);
    expect(zoned(s).list().map((e) => e.target)).toEqual([before]);
    await pause(30);
    // The old content again, newer: the renaming analysis is never shown.
    const again = structuredClone(base);
    again.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    s.write(again);
    await waitFor(() => s.app.hub.modelStore!.model.source.analyzedAt === again.source.analyzedAt);
    await s.app.citySettled();
    expect(zoned(s).list().map((e) => ({ target: e.target, lost: e.lost ?? false }))).toEqual([{ target: before, lost: false }]);
    expect(formOf(s.app.hub.modelStore!.city, before)).toBe(BuildingForm.Post);
  });

  it("follows a zoning set on the city shown while a renaming analysis is laid out, and lays out again with it", { timeout: 90_000 }, async () => {
    const base = big(33, 12_000);
    const { m, before, after } = renamedOf(base, 100);
    const s = await serve(base, { buildWorker: 0 });
    const logged = s.log.length;
    s.write(m.model);
    await waitFor(() => s.log.slice(logged).some((l) => l.startsWith("compared with the previous analysis before the layout in a worker")));
    expect(s.app.hub.modelStore!.model.types.some((t) => t.id === before)).toBe(true);
    const r = s.app.zone([{ target: before, form: "post" }], { by: "user" });
    expect(r.changed).toBeGreaterThan(0);
    await waitFor(() => s.app.hub.modelStore!.model.types.some((t) => t.id === after));
    await s.app.citySettled();
    expect(zoned(s).list().map((e) => e.target)).toEqual([after]);
    expect(formOf(s.app.hub.modelStore!.city, after)).toBe(BuildingForm.Post);
  });

  it("keeps the comparison of the analysis shown, and the model worker no model of a build not shown", { timeout: 90_000 }, async () => {
    const base = big(34, 12_000);
    const s = await serve(base, { buildWorker: 0 });
    const v1 = structuredClone(base);
    v1.types[0]!.metrics.loc += 5;
    s.write(v1);
    await waitFor(() => s.app.hub.modelStore!.model.types[0]!.metrics.loc === v1.types[0]!.metrics.loc && s.app.hub.status.state === "ready");
    const shown = s.app.hub.modelStore!;
    // Within the delay of the comparison of v1 with the base: v2, which takes that comparison along once it is read.
    const v2 = structuredClone(v1);
    v2.types[1]!.metrics.loc += 5;
    s.write(v2);
    await waitFor(() => (s.app as unknown as { comparisons: { pendingComparison: unknown } }).comparisons.pendingComparison === null, 10_000);
    // A file that cannot be read stops the build of v2.
    writeFileSync(s.path, "{ broken");
    await waitFor(() => s.app.hub.status.state === "error");
    await s.app.citySettled();
    await waitFor(() => s.app.changes !== null, 5000);
    expect(s.app.hub.modelStore).toBe(shown);
    expect(s.app.changes!.comparison.types.matched.some((p) => p.before === v1.types[0]!.id)).toBe(true);
    const held = (s.app as unknown as { modelWorker: { held: Map<number, unknown> } }).modelWorker.held;
    await waitFor(() => held.size <= 2, 5000);
  });
});

describe("one source index for both trackers", () => {
  it("is built once, in steps before the city is shown, and both trackers take that one", { timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-index-"));
    const model = big(22, 3000);
    model.source.solution = join(dir, "Sim.sln");
    writeFileSync(model.source.solution, "");
    const path = join(dir, "sim.model.json");
    writeFileSync(path, JSON.stringify(model));
    const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 20, chronicle: false, buildWorker: 0, sources: { git: false } });
    cleanup.push(() => app.close());
    await app.open(path);
    await app.citySettled();
    const store = app.hub.modelStore!;
    const index = sourceIndexOf(store.model, store.city, store.nodeOf);
    const trackers = app as unknown as { sources: { index: unknown } | null; churn: { index: unknown } | null };
    expect(trackers.sources?.index).toBe(index);
    if (trackers.churn) expect(trackers.churn.index).toBe(index);
  });
});

describe("plans by token in the model worker", () => {
  it("sends a plan the thread has by its token, sends it again when the thread let it go, and keeps a plan the layout kept", { timeout: 60_000 }, async () => {
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    const model = generateModel({ ...PRESETS.S, types: 400, seed: 21 });
    const text = JSON.stringify(model);
    const shared = new Uint8Array(new SharedArrayBuffer(Buffer.byteLength(text)));
    shared.set(Buffer.from(text, "utf8"));
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-plans-"));
    const build = worker.build({ bytes: shared, path: join(dir, "m.model.json"), solutionDir: null, modelsDir: null, projectFiles: false });
    await build.checked;
    const mine = JSON.parse(text) as Model;
    expect(worker.bind(mine, build.key)).toBe(true);
    const lay = async (plan: CityPlan | null, planOnDisk: boolean) => {
      const l = worker.lay({ model: mine, plan, planOnDisk, zoning: null, derived: false });
      const laid = await l.done;
      const city = await takeLaid(l, laid.parts, () => true, plan);
      worker.knowPlan(city.plan, city.planToken);
      return city;
    };
    const first = await lay(null, false);
    expect(first.planText).not.toBeNull();
    expect(JSON.parse(Buffer.from(first.planText!).toString("utf8"))).toEqual(JSON.parse(JSON.stringify(first.plan)));
    // The plan the thread laid out goes back by its token, and the layout keeps it: the same object, no text.
    const again = await lay(first.plan, true);
    expect(again.plan).toBe(first.plan);
    expect(again.planText).toBeNull();
    // Not in the file: its text comes along.
    expect((await lay(first.plan, false)).planText).not.toBeNull();
    // Five other plans: the thread keeps the last four, so the first is gone there, and is sent again in full.
    for (let k = 0; k < 5; k++) await lay(structuredClone(first.plan), true);
    const back = await lay(first.plan, true);
    expect(back.plan).toBe(first.plan);
    expect(JSON.stringify(encodeCity(back.city))).toBe(JSON.stringify(encodeCity(first.city)));
  });
});

describe("the types the zoning follows", () => {
  const t = (id: string, qualifiedName: string): ZoningType => ({ id, name: qualifiedName.slice(qualifiedName.lastIndexOf(".") + 1), qualifiedName, kind: "class" });
  const run = <T>(g: Generator<void, T, undefined>): T => {
    for (;;) {
      const r = g.next();
      if (r.done) return r.value;
    }
  };
  /** Two stores with the same entries: one follows all the types, the other what `zoningTypesSteps` gives. */
  const both = (setup: (z: ZoningStore) => void) => {
    const stores = [0, 1].map(() => {
      const dir = mkdtempSync(join(tmpdir(), "codecivitas-zoning-types-"));
      const z = ZoningStore.open(dir, join(dir, "A.sln"));
      setup(z);
      return z;
    });
    return stores as [ZoningStore, ZoningStore];
  };
  /** The entries without the times they were set (the two stores were set a moment apart). */
  const plain = (z: ZoningStore) => z.list().map((e) => JSON.parse(JSON.stringify(e, (k, v: unknown) => (k === "at" ? undefined : v))) as unknown);
  const many = Array.from({ length: 40_000 }, (_, i) => t(`t:A|A.N${i % 50}.T${i}`, `A.N${i % 50}.T${i}`));

  it("follows as with all the types: present, lost and back, renamed with a succession, found again by name", () => {
    const cases: { types: ZoningType[]; succession?: (id: string) => string | null | undefined; setup: (z: ZoningStore) => void }[] = [
      // Every entry has its type.
      { types: many, setup: (z) => z.set({ id: "t:A|A.N3.T3", name: "A.N3.T3", kind: "class" }, { by: "user" }, { form: "post" }) },
      // A renamed type with its successor, and one that went (lost).
      {
        types: [...many, t("t:A|A.New", "A.New")],
        succession: (id) => (id === "t:A|A.Old" ? "t:A|A.New" : id === "t:A|A.Gone" ? null : undefined),
        setup: (z) => {
          z.set({ id: "t:A|A.Old", name: "A.Old", kind: "class" }, { by: "user" }, { form: "post" });
          z.set({ id: "t:A|A.Gone", name: "A.Gone", kind: "class" }, { by: "user" }, { form: "fire" });
        },
      },
      // An entry whose type is not there and nothing settles it: looked for by name among all types.
      { types: [...many, t("t:B|A.Moved", "A.Moved")], setup: (z) => z.set({ id: "t:A|A.Moved", name: "A.Moved", kind: "class" }, { by: "user" }, { form: "police" }) },
    ];
    for (const c of cases) {
      const [all, some] = both(c.setup);
      const found = run(zoningTypesSteps(some.list(), c.types, c.succession));
      expect(zoningTypesFit(found, some.list())).toBe(true);
      expect(some.follow(found.types, c.succession)).toBe(all.follow(c.types, c.succession));
      expect(plain(some)).toEqual(plain(all));
      // And again without a succession, as the snapshot follows.
      const again = run(zoningTypesSteps(some.list(), c.types));
      expect(some.follow(again.types)).toBe(all.follow(c.types));
      expect(plain(some)).toEqual(plain(all));
    }
    // Lost entries whose ID comes back: the mark goes either way.
    const [all, some] = both((z) => z.set({ id: "t:A|A.Gone", name: "A.Gone", kind: "class" }, { by: "user" }, { form: "fire" }));
    for (const z of [all, some]) z.follow(many, (id) => (id === "t:A|A.Gone" ? null : undefined));
    expect(some.list()[0]!.lost).toBe(true);
    const back = [...many, t("t:A|A.Gone", "A.Gone")];
    const found = run(zoningTypesSteps(some.list(), back));
    expect(found.types.length).toBe(1);
    some.follow(found.types);
    all.follow(back);
    expect(plain(some)).toEqual(plain(all));
    expect(some.list()[0]!.lost).toBeUndefined();
  });

  it("gives no types for no entries, a few for a few, and says when entries set meanwhile do not fit", () => {
    expect(run(zoningTypesSteps([], many)).types).toEqual([]);
    const [z] = both((s) => s.set({ id: "t:A|A.N1.T1", name: "A.N1.T1", kind: "class" }, { by: "user" }, { form: "post" }));
    const found = run(zoningTypesSteps(z.list(), many));
    expect(found.types.map((x) => x.id)).toEqual(["t:A|A.N1.T1"]);
    z.set({ id: "t:A|A.N2.T2", name: "A.N2.T2", kind: "class" }, { by: "user" }, { form: "fire" });
    expect(zoningTypesFit(found, z.list())).toBe(false);
  });
});
