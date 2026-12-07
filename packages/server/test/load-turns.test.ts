/**
 * What a load of a large model reads outside the turn that shows the city, and how the city plan is read without
 * blocking. What counts:
 * - The key figures of a model (`facts`) are made once and shared by a store laid out again; each caller gets a copy.
 * - The plan read ahead (`PlanKeeper.readAhead`) is the plan `planFor` would read, and `planFor` then finds it.
 * - A plan read ahead never replaces a plan this run kept while it was read (a layout shown, a resurvey), nor one of a
 *   file that changed meanwhile; two loads of one file share one read; a read after `close` takes nothing.
 * - A plan file that is not a plan, or cannot be read, is treated as before: the city is laid out fresh.
 * - A server started anew continues the plan on disk, in the model worker as in the main thread; so does the next
 *   layout after another CodeCivitas wrote the plan.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCity, type CityPlan, type Model } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { PlanKeeper } from "../src/app/plan-keeper.js";
import { planPathFor, readPlan, writePlan } from "../src/plans.js";
import { backupPathsFor, planHash, RESURVEY_SCHEMA, writeMeta } from "../src/resurvey.js";
import { ModelStore } from "../src/store.js";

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

describe("the key figures of a store", () => {
  it("are made once per model, shared by a store laid out again, and each call gets a copy of its own", () => {
    const model = generateModel({ ...PRESETS.S, types: 300, seed: 3, members: true });
    const store = new ModelStore(model, null);
    const made = vi.spyOn(ModelStore.prototype as unknown as { factsOfModel(): unknown }, "factsOfModel");
    try {
      const a = store.facts;
      const b = store.facts;
      expect(a.lines).toBeGreaterThan(0);
      expect(a.central).toBeDefined();
      expect(b).toEqual(a);
      expect(b).not.toBe(a);
      expect(b.central).not.toBe(a.central);
      // A caller that changes its copy changes no other.
      a.lines = -1;
      a.central!.dependents = -1;
      expect(store.facts).toEqual(b);
      expect(store.relaid().facts).toEqual(b);
      expect(made).toHaveBeenCalledTimes(1);
    } finally {
      made.mockRestore();
    }
  });
});

/** The plan of a fresh layout with its cities in one column: one a fresh layout never makes. */
function stripPlan(model: Model): CityPlan {
  const plan = structuredClone(buildCity(model).plan);
  let z = 0;
  let width = 0;
  for (let i = 0; i < plan.ids.length; i++) {
    if (plan.parents[i] !== 0) continue;
    plan.rects[i * 4] = 0;
    plan.rects[i * 4 + 1] = z;
    z += plan.rects[i * 4 + 3]! + 80;
    width = Math.max(width, plan.rects[i * 4 + 2]!);
  }
  plan.rects[2] = width + 88;
  plan.rects[3] = z + 88;
  delete plan.margins;
  delete plan.rims;
  delete plan.ways;
  delete plan.gates;
  delete plan.passes;
  return buildCity(model, { plan }).plan;
}

/** Where the cities stand: the rects of the plan's top level, by ID. */
function cities(plan: CityPlan): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < plan.ids.length; i++) if (plan.parents[i] === 0) out[plan.ids[i]!] = plan.rects.slice(i * 4, i * 4 + 4).join();
  return out;
}

const sample = (seed: number, types = 400) => generateModel({ ...PRESETS.S, types, seed });

describe("the city plan read ahead", () => {
  /** A plan keeper on a home of its own, with a model path and its plan file; `closed` as the server says it. */
  function keeper() {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-ahead-"));
    const home = join(dir, "home");
    const host = { closed: false, home, resurveying: null };
    const log: string[] = [];
    const k = new PlanKeeper(host, { log: (l) => log.push(l) });
    const modelPath = join(dir, "app.model.json");
    const file = planPathFor(home, modelPath);
    mkdirSync(join(home, "plans"), { recursive: true });
    return { k, host, modelPath, file, log };
  }
  const model = sample(31);
  const disk = buildCity(model).plan;
  const other = stripPlan(model);

  it("takes the plan planFor would read, and planFor finds it there", async () => {
    const { k, modelPath, file } = keeper();
    writePlan(file, disk);
    await k.readAhead(modelPath);
    const taken = k.plans.get(modelPath);
    expect(JSON.stringify(taken)).toBe(JSON.stringify(readPlan(file)));
    // Not read again: gone from disk, planFor still has it.
    rmSync(file);
    expect(k.planFor(modelPath)).toBe(taken);
  });

  it("shares one read between two loads of one file", async () => {
    const { k, modelPath, file } = keeper();
    writePlan(file, disk);
    const a = k.readAhead(modelPath);
    expect(k.readAhead(modelPath)).toBe(a);
    await a;
    // Once done, a new call starts anew (and finds nothing to read).
    expect(k.readAhead(modelPath)).not.toBe(a);
  });

  it("never replaces a plan this run kept while it read: a layout shown, a resurvey", async () => {
    // A layout shown meanwhile (the plan file is written with it).
    const a = keeper();
    writePlan(a.file, disk);
    const readA = a.k.readAhead(a.modelPath);
    a.k.keepPlan(a.modelPath, other);
    await readA;
    expect(a.k.plans.get(a.modelPath)).toBe(other);
    expect(a.k.planFor(a.modelPath)).toBe(other);
    // The plan kept reaches its file once the read let it go (Windows replaces no file that is open).
    await a.k.plansWritten();
    expect(cities(readPlan(a.file)!)).toEqual(cities(other));
    expect(a.log.filter((l) => /could not keep/.test(l))).toEqual([]);
    // A resurvey that lays the city out without a plan; the file stays as it was.
    const b = keeper();
    writePlan(b.file, disk);
    const readB = b.k.readAhead(b.modelPath);
    b.k.plans.set(b.modelPath, null);
    await readB;
    expect(b.k.plans.get(b.modelPath)).toBeNull();
    expect(b.k.planFor(b.modelPath)).toBeNull();
  });

  it("reads a plan another CodeCivitas wrote, unless this run kept one while it read", async () => {
    const { k, modelPath, file, log } = keeper();
    writePlan(file, disk);
    const first = k.planFor(modelPath)!;
    // Nothing new on disk: nothing read.
    await k.readAhead(modelPath);
    expect(k.plans.get(modelPath)).toBe(first);
    // The other one wrote its plan: read ahead, and the next layout continues from it.
    writePlan(file, other);
    await k.readAhead(modelPath);
    expect(cities(k.plans.get(modelPath)!)).toEqual(cities(other));
    expect(log.some((l) => /another CodeCivitas wrote/.test(l))).toBe(true);
    // It writes again, and while that is read this run keeps a plan of a layout: that one stays.
    writePlan(file, disk);
    const read = k.readAhead(modelPath);
    const mine = structuredClone(first);
    k.keepPlan(modelPath, mine);
    await read;
    expect(k.plans.get(modelPath)).toBe(mine);
    expect(k.planFor(modelPath)).toBe(mine);
    await k.plansWritten();
    expect(JSON.stringify(readPlan(file))).toBe(JSON.stringify(mine));
    expect(k.planFor(modelPath)).toBe(mine);
    expect(log.filter((l) => /could not keep/.test(l))).toEqual([]);
  });

  it("takes nothing from a file that changed while it was read; planFor reads the file as it is then", async () => {
    const { k, host, modelPath, file } = keeper();
    writePlan(file, disk);
    // The file changes once its bytes were read, when the first turn of the parse asks whether to go on.
    let changed = false;
    Object.defineProperty(host, "closed", {
      get: () => {
        if (!changed) {
          changed = true;
          writePlan(file, other);
        }
        return false;
      },
    });
    await k.readAhead(modelPath);
    expect(changed).toBe(true);
    expect(k.plans.has(modelPath)).toBe(false);
    expect(cities(k.planFor(modelPath)!)).toEqual(cities(other));
  });

  it("treats a file that holds no plan, or cannot be read, as planFor does", async () => {
    for (const text of ["{ not json", "null", "[]", JSON.stringify({ schema: "x" })]) {
      const { k, modelPath, file } = keeper();
      writeFileSync(file, text);
      await k.readAhead(modelPath);
      expect(k.plans.has(modelPath)).toBe(true);
      expect(k.plans.get(modelPath)).toBeNull();
      expect(k.planFor(modelPath)).toBeNull();
    }
    // A folder where the file should be: nothing taken ahead, planFor reads as always (none).
    const { k, modelPath, file } = keeper();
    mkdirSync(file);
    await k.readAhead(modelPath);
    expect(k.plans.has(modelPath)).toBe(false);
    expect(k.planFor(modelPath)).toBeNull();
    // No file at all: nothing to read ahead.
    const none = keeper();
    await none.k.readAhead(none.modelPath);
    expect(none.k.plans.has(none.modelPath)).toBe(false);
  });

  it("writes no plan the same as before while it reads, so a plan another CodeCivitas wrote is not replaced by it", async () => {
    const { k, modelPath, file } = keeper();
    writePlan(file, disk);
    const first = k.planFor(modelPath)!;
    writePlan(file, other);
    const read = k.readAhead(modelPath);
    // A layout of this run that kept the plan as it was: nothing to write.
    k.keepPlan(modelPath, structuredClone(first));
    await read;
    await k.plansWritten();
    expect(cities(readPlan(file)!)).toEqual(cities(other));
    // The next layout continues from the plan of the other one, as when no read ran.
    expect(cities(k.planFor(modelPath)!)).toEqual(cities(other));
  });

  it("shares a read only with a call that finds this run's plans as that read found them; close waits for reads", async () => {
    const { k, modelPath, file } = keeper();
    writePlan(file, disk);
    const first = k.readAhead(modelPath);
    // Taken meanwhile by planFor: a call now would only wait for a read that is refused.
    const now = k.planFor(modelPath);
    const again = k.readAhead(modelPath);
    expect(again).not.toBe(first);
    // Waiting for the plans written waits for the reads too (nothing holds the file after close).
    await k.plansWritten();
    const both = await Promise.race([Promise.all([first, again]).then(() => true), new Promise<boolean>((r) => setImmediate(() => r(false)))]);
    expect(both).toBe(true);
    expect(k.plans.get(modelPath)).toBe(now);
    // Before the read is taken, close waits for it as well.
    const b = keeper();
    writePlan(b.file, disk);
    void b.k.readAhead(b.modelPath);
    await b.k.plansWritten();
    expect(b.k.plans.has(b.modelPath)).toBe(true);
  });

  it("offers the undo of the last resurvey after a restart, read ahead as with planFor", async () => {
    const { k, modelPath, file } = keeper();
    writePlan(file, disk);
    const land = { width: 10, depth: 10 };
    writeFileSync(backupPathsFor(file).plan, JSON.stringify(other));
    writeMeta(file, { schema: RESURVEY_SCHEMA, after: planHash(readFileSync(file)), resurvey: { kind: "resurvey", at: new Date().toISOString(), moved: 3, buildings: 10, before: land, after: land } as never });
    await k.readAhead(modelPath);
    expect(k.plans.has(modelPath)).toBe(true);
    expect(k.resurveys.get(modelPath)?.after).toBe(k.plans.get(modelPath));
  });

  it("takes nothing once the server closed during the read", async () => {
    const { k, host, modelPath, file } = keeper();
    writePlan(file, disk);
    const read = k.readAhead(modelPath);
    host.closed = true;
    await read;
    expect(k.plans.has(modelPath)).toBe(false);
  });
});

describe("the city plan of a load in the model worker", () => {
  /** A model file and a home; `open` starts a server on them. */
  function place(model: Model) {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-ahead-load-"));
    const path = join(dir, "app.model.json");
    writeFileSync(path, JSON.stringify(model));
    const home = join(dir, "home");
    const open = async (options: Partial<ServerOptions> = {}) => {
      const log: string[] = [];
      const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: false, log: (l) => log.push(l), ...options });
      cleanup.push(() => app.close());
      await app.open(path);
      await app.citySettled();
      return { app, log };
    };
    return { dir, path, home, file: planPathFor(home, path), open };
  }

  it("continues the plan on disk when a server starts anew, in the worker as in the main thread", { timeout: 60_000 }, async () => {
    const model = sample(32);
    const strip = stripPlan(model);
    expect(cities(strip)).not.toEqual(cities(buildCity(model).plan));
    for (const buildWorker of [0, false] as const) {
      const p = place(model);
      mkdirSync(join(p.home, "plans"), { recursive: true });
      writePlan(p.file, strip);
      const { app, log } = await p.open({ buildWorker });
      expect(log.some((l) => l.startsWith("city built in the model worker"))).toBe(buildWorker === 0);
      expect(cities(app.hub.modelStore!.plan)).toEqual(cities(strip));
      await app.close();
    }
  });

  it("lays the city out fresh from a plan file that holds no plan or cannot be read, in the worker as in the main thread", { timeout: 60_000 }, async () => {
    const model = sample(33);
    const fresh = cities(buildCity(model).plan);
    for (const broken of ["text", "folder"] as const) {
      const shown: string[] = [];
      for (const buildWorker of [0, false] as const) {
        const p = place(model);
        mkdirSync(join(p.home, "plans"), { recursive: true });
        if (broken === "text") writeFileSync(p.file, "{ not a plan");
        else mkdirSync(p.file);
        const { app } = await p.open({ buildWorker });
        expect(app.hub.status.state).toBe("ready");
        expect(cities(app.hub.modelStore!.plan)).toEqual(fresh);
        shown.push(JSON.stringify(app.hub.modelStore!.plan));
        await app.close();
      }
      expect(shown[0]).toBe(shown[1]);
    }
  });

  it("never lets an older plan win: a stopped build reads a plan of another CodeCivitas after a newer analysis was shown", { timeout: 90_000 }, async () => {
    const model = sample(35, 600);
    // The same analysis written wide is laid out in the model worker, written tight in the main thread at once.
    const wide = (m: Model) => JSON.stringify(m, null, 2);
    const tight = (m: Model) => JSON.stringify(m);
    const buildWorker = Math.round((Buffer.byteLength(wide(model)) + Buffer.byteLength(tight(model))) / 2);
    const p = place(model);
    writeFileSync(p.path, wide(model));
    const { app, log } = await p.open({ buildWorker });
    expect(log.some((l) => l.startsWith("city built in the model worker"))).toBe(true);
    await app.plansWritten();
    const keeper = (app as unknown as { planKeeper: PlanKeeper }).planKeeper;
    const reads = keeper as unknown as { readPlanInTurns(file: string): Promise<unknown> };
    // Another CodeCivitas writes its plan (a strip); the read ahead of the next build is held once it read it.
    const strip = stripPlan(model);
    writePlan(p.file, strip);
    const own = reads.readPlanInTurns.bind(keeper);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = false;
    let back = false;
    reads.readPlanInTurns = async (file) => {
      const read = await own(file);
      held = true;
      await gate;
      back = true;
      return read;
    };
    const first = structuredClone(model);
    first.types[0]!.metrics.loc += 5;
    writeFileSync(p.path, wide(first));
    await waitFor(() => held);
    // It writes again (a fresh layout), and a newer analysis comes, loaded at once in the main thread with that plan.
    const fresh = buildCity(model).plan;
    writePlan(p.file, fresh);
    const newest = structuredClone(model);
    newest.types[0]!.metrics.loc += 9;
    writeFileSync(p.path, tight(newest));
    await waitFor(() => app.hub.modelStore!.model.types[0]!.metrics.loc === newest.types[0]!.metrics.loc);
    const shown = app.hub.modelStore!.plan;
    expect(cities(shown)).toEqual(cities(fresh));
    // The read of the build that was stopped comes back only now: the plan of this run stays the one shown.
    release();
    await waitFor(() => back);
    await app.citySettled();
    await pause(50);
    expect(keeper.plans.get(p.path)).toBe(shown);
    await app.plansWritten();
    expect(cities(readPlan(p.file)!)).toEqual(cities(fresh));
    // The next analysis, built in the worker, continues from it.
    const later = structuredClone(model);
    later.types[0]!.metrics.loc += 13;
    writeFileSync(p.path, wide(later));
    await waitFor(() => app.hub.modelStore!.model.types[0]!.metrics.loc === later.types[0]!.metrics.loc);
    await app.citySettled();
    expect(cities(app.hub.modelStore!.plan)).toEqual(cities(fresh));
  });

  it("continues a plan another CodeCivitas wrote with the next analysis, built in the worker", { timeout: 60_000 }, async () => {
    const model = sample(34);
    const p = place(model);
    const { app, log } = await p.open({ buildWorker: 0 });
    await app.plansWritten();
    const strip = stripPlan(model);
    writePlan(p.file, strip);
    const next = structuredClone(model);
    next.types[0]!.metrics.loc += 5;
    const before = app.hub.modelStore!;
    writeFileSync(p.path, JSON.stringify(next));
    await waitFor(() => app.hub.modelStore !== before && app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
    await app.citySettled();
    expect(log.some((l) => /another CodeCivitas wrote/.test(l))).toBe(true);
    expect(cities(app.hub.modelStore!.plan)).toEqual(cities(strip));
  });
});
