/**
 * A model read twice from one file is one model, on both sides of the model worker. The server
 * holds a model without the relations only a documentation cref makes (`docCrefOnly`, `heldModelOf`); the main
 * thread's own copy beside the worker and every reading in the worker's thread hold it so too. Before, the main thread
 * kept those relations: on every model with them (AICB from 0.5.530.209 on) the worker's city was refused ("the model
 * read here is not the one the worker read"), and so were its chronicle and the fresh layout. What counts:
 * - The city, the chronicle, the comparison and the fresh layout of such a model are made in the worker, nothing fails
 *   over to the main thread, and the city is the one a load in the main thread makes.
 * - The model in memory counts the relations without those; the evidence still says how many were left out, also
 *   after the references were read from the project files.
 * - A resurvey that would move nothing is answered `fresh`, and the status says so (`resurvey.fresh`).
 * - A fingerprint that differs names what differs.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCity,
  docRefsLeftOut,
  modelEvidence,
  withoutDocRefs,
  type Model,
  type ServerMessage,
  type ViewMessage,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { checkFingerprint, fingerprintDiff, fingerprintOf } from "../src/model-thread.js";
import { planPathFor, writePlan } from "../src/plans.js";
import { withReferences } from "../src/project-files.js";
import { heldModelOf, modelOfBytes } from "../src/store.js";
import { FakeView } from "./fixtures.js";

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

/** How many `docCrefOnly` relations `withCrefs` adds. */
const CREFS = 120;

/**
 * A model of the sample generator as AICB 0.5.530.209 and later export it: relations only a documentation cref makes
 * (new pairs, and the flag on relations that are there), a member that is a primary constructor, a file outside the
 * solution, and values CodeCivitas does not know (a field, an edge kind, a top-level key).
 */
function withCrefs(seed = 5): Model {
  const model = generateModel({ ...PRESETS.S, types: 1500, seed, members: true });
  for (const p of model.projects) delete p.folder;
  const pairs = new Set(model.edges.map((e) => `${e.from}>${e.to}`));
  const ids = model.types.map((t) => t.id);
  let added = 0;
  for (let i = 0; added < CREFS - 20 && i < ids.length; i++) {
    const from = ids[i]!;
    const to = ids[(i * 7 + 13) % ids.length]!;
    if (from === to || pairs.has(`${from}>${to}`)) continue;
    pairs.add(`${from}>${to}`);
    model.edges.push({ from, to, kind: "use", count: 1, docCrefOnly: true });
    added++;
  }
  // The flag on relations already there (a cref beside a relation of another kind would be a pair of its own).
  let flagged = 0;
  for (const e of model.edges) {
    if (flagged === 20) break;
    if (e.docCrefOnly || e.kind !== "use") continue;
    e.docCrefOnly = true;
    flagged++;
  }
  expect(added + flagged).toBe(CREFS);
  const ctor = model.members!.find((m) => m.kind === "constructor");
  if (ctor) ctor.primary = true;
  const file = model.types.find((t) => (t.files?.length ?? 0) > 0)?.files?.[0] as unknown as Record<string, unknown> | undefined;
  if (file) file.external = true;
  (model.types[3] as unknown as Record<string, unknown>).someFieldOfANewerProvider = { a: 1 };
  model.edges.push({ from: ids[1]!, to: ids[2]!, kind: "someNewKind", count: 2 });
  (model as unknown as Record<string, unknown>).aNewerTopLevelKey = [1, 2, 3];
  return model;
}

/** Log lines of a worker job that failed over to the main thread, or of a model the worker refused. */
const FAILED = /not the analysis in memory|not the one the worker read|could not be built in the model worker|in a worker failed|could not be measured/;

async function serve(model: Model, options: Partial<ServerOptions> & { plan?: boolean } = {}) {
  const { plan, ...rest } = options;
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-held-"));
  const path = join(dir, "app.model.json");
  const home = join(dir, "home");
  writeFileSync(path, JSON.stringify(model));
  if (plan) {
    // The plan file of a city laid out before: the city stands on it, so the fresh layout is measured in the worker.
    mkdirSync(join(home, "plans"), { recursive: true });
    writePlan(planPathFor(home, path), buildCity(withoutDocRefs(model)).plan);
  }
  const log: string[] = [];
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: { delayMs: 0, seenWriteMs: 10, endWriteMs: 10 }, log: (l) => log.push(l), ...rest });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url, {}, { resurvey: true });
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const write = (next: Model) => writeFileSync(path, JSON.stringify(next));
  const cities = () => v.messages.filter((m): m is Extract<ServerMessage, { type: "city" }> => m.type === "city");
  return { dir, path, app, v, log, write, cities };
}

let asked = 0;
async function ask(v: FakeView, m: { type: "resurvey" | "resurveyUndo" }): Promise<ServerMessage> {
  const requestId = `h${++asked}`;
  const answer = v.next("resurveyed", (x) => x.requestId === requestId, 30_000).catch(() => null);
  const error = v.next("error", (x) => x.requestId === requestId, 30_000).catch(() => null);
  v.send({ ...m, requestId } as ViewMessage);
  const first = await Promise.race([answer, error]);
  if (!first) throw new Error(`no answer to ${m.type}`);
  return first;
}

describe("the model worker on a model with relations only a documentation cref makes", () => {
  it("builds the city, makes the chronicle and measures the fresh layout in the worker; a resurvey that moves nothing is `fresh`", { timeout: 90_000 }, async () => {
    const model = withCrefs();
    const s = await serve(model, { buildWorker: 0, plan: true });
    const here = await serve(model, { buildWorker: false, plan: true });
    expect(s.log.some((l) => l.startsWith("city built in the model worker"))).toBe(true);
    // The model in memory leaves those relations out, on both ways, and tells how many.
    const store = s.app.hub.modelStore!;
    expect(store.counts.edges).toBe(model.edges.length - CREFS);
    expect(store.counts).toStrictEqual(here.app.hub.modelStore!.counts);
    expect(docRefsLeftOut(store.model)).toBe(CREFS);
    expect(modelEvidence(store.model).docRefs).toBe(CREFS);
    // The same city as a load in the main thread.
    expect(JSON.stringify(s.cities().at(-1))).toBe(JSON.stringify(here.cities().at(-1)));

    // The chronicle of this first visit is made in the worker from the model it holds, not printed here.
    await waitFor(() => s.log.some((l) => l.startsWith("chronicle ")));
    expect(s.log.find((l) => l.startsWith("chronicle "))).toMatch(/\(worker[,)]/);
    expect(s.log.find((l) => l.startsWith("chronicle "))).not.toContain("printed here");

    // The fresh layout is measured in the worker; it puts every building where it stands: `fresh`.
    await s.app.look();
    expect(s.log.some((l) => l.startsWith("fresh layout measured in the model worker"))).toBe(true);
    await waitFor(() => s.app.hub.status.resurvey?.fresh === true);
    expect(await ask(s.v, { type: "resurvey" })).toMatchObject({ type: "error", code: "fresh" });

    // A new analysis: built in the worker again, compared there, its chronicle made there.
    const next = structuredClone(model);
    next.types[0]!.metrics.loc += 7;
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    const before = s.app.hub.modelStore!;
    s.write(next);
    await waitFor(() => s.app.hub.modelStore !== before && s.app.hub.modelStore!.model.types[0]!.metrics.loc === next.types[0]!.metrics.loc);
    await s.app.citySettled();
    await waitFor(() => s.log.filter((l) => l.startsWith("city built in the model worker")).length === 2);
    await waitFor(() => s.log.filter((l) => l.startsWith("chronicle ")).length === 2);
    expect(s.log.filter((l) => l.startsWith("chronicle ")).at(-1)).not.toContain("printed here");
    expect(s.log.filter((l) => FAILED.test(l))).toStrictEqual([]);
    expect(here.log.filter((l) => FAILED.test(l))).toStrictEqual([]);
  });

  it("holds a model loaded in the main thread in the worker for its comparison, its chronicle and its fresh layout", { timeout: 90_000 }, async () => {
    const model = withCrefs(8);
    const s = await serve(model, { buildWorker: false, compareWorker: 0, plan: true });
    const worker = (s.app as unknown as { modelWorker: { counts: { fresh: number; compared?: number } } }).modelWorker;
    await waitFor(() => s.log.some((l) => l.startsWith("chronicle ")));
    expect(s.log.find((l) => l.startsWith("chronicle "))).not.toContain("printed here");
    await s.app.look();
    expect(worker.counts.fresh).toBe(1);
    expect(s.log.some((l) => l.startsWith("fresh layout measured in the model worker"))).toBe(true);
    await waitFor(() => s.app.hub.status.resurvey?.fresh === true);

    const next = structuredClone(model);
    next.types[2]!.metrics.loc += 5;
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    const before = s.app.hub.modelStore!;
    s.write(next);
    await waitFor(() => s.app.hub.modelStore !== before);
    await s.app.citySettled();
    await waitFor(() => s.log.some((l) => l.startsWith("compared with the previous analysis")));
    expect(s.log.find((l) => l.startsWith("compared with the previous analysis"))).toContain("worker");
    expect(s.log.filter((l) => FAILED.test(l))).toStrictEqual([]);
  });

  it("says in the status that the city is surveyed anew also when it is laid out in the main thread, and keeps the counts", { timeout: 90_000 }, async () => {
    const model = withCrefs(4);
    // An older plan: the cities in one column, so a fresh layout moves them.
    const held = withoutDocRefs(model);
    const plan = structuredClone(buildCity(held).plan);
    let z = 0;
    for (let i = 0; i < plan.ids.length; i++) {
      if (plan.parents[i] !== 0) continue;
      plan.rects[i * 4] = 0;
      plan.rects[i * 4 + 1] = z;
      z += plan.rects[i * 4 + 3]! + 80;
    }
    plan.rects[3] = z + 88;
    const s = await serve(model, { buildWorker: false, compareWorker: false, lotWorker: false, plan: false });
    // The plan of the city shown is replaced by the older one through a restart on its plan file.
    await s.app.close();
    const home = join(s.dir, "home");
    writePlan(planPathFor(home, s.path), buildCity(held, { plan }).plan);
    const log: string[] = [];
    const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: false, buildWorker: false, compareWorker: false, lotWorker: false, log: (l) => log.push(l) });
    cleanup.push(() => app.close());
    const opened = await app.open(s.path);
    await app.citySettled();
    const v = await FakeView.connect(opened.url, {}, { resurvey: true });
    cleanup.push(() => v.close());
    await v.next("city", (m) => m.city.stage === "full");
    const seen = v.messages.length;
    const done = await ask(v, { type: "resurvey" });
    expect(done).toMatchObject({ type: "resurveyed", resurvey: { kind: "resurvey" } });
    const loading = v.messages.slice(seen).filter((m): m is Extract<ServerMessage, { type: "model.status" }> => m.type === "model.status" && m.status.state === "loading");
    expect(loading.length).toBeGreaterThan(0);
    for (const m of loading) {
      expect(m.status.resurvey?.running).toBe("resurvey");
      expect(m.status.message).toBe("surveying the city anew; the city shown stays until then");
      expect(m.status.counts).toBeDefined();
    }
  });

  it("reads a model file into the model it holds, keeps the count of what it left out with the references, and names what differs", () => {
    const model = withCrefs(2);
    const bytes = Buffer.from(JSON.stringify(model));
    const read = modelOfBytes(bytes);
    const again = heldModelOf(JSON.parse(bytes.toString("utf8")) as Model);
    expect(fingerprintOf(again)).toStrictEqual(fingerprintOf(read));
    expect(read.edges.length).toBe(model.edges.length - CREFS);
    // The raw file is another model: the fingerprint says which count differs.
    const raw = JSON.parse(bytes.toString("utf8")) as Model;
    expect(fingerprintDiff(fingerprintOf(raw), fingerprintOf(read))).toBe(`edges ${model.edges.length} here, ${model.edges.length - CREFS} there`);
    expect(fingerprintDiff(fingerprintOf(again), fingerprintOf(read))).toBeNull();
    expect(() => checkFingerprint(raw, fingerprintOf(read), "the model read here is not the one the worker read")).toThrow(/^the model read here is not the one the worker read \(edges \d+ here, \d+ there\)$/);
    // The references read from the project files make a copy of the model: the count goes along.
    const withRefs = withReferences(read, read.projects, { version: 1 } as never);
    expect(docRefsLeftOut(withRefs)).toBe(CREFS);
    // A model without such relations is held as it is.
    const plain = generateModel({ ...PRESETS.S, types: 50, seed: 1 });
    expect(heldModelOf(plain)).toBe(plain);
  });
});
