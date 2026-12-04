/**
 * The city chronicle in the server with the brownfields built on: the server passes the city plan
 * of every analysis to the chronicle, so `look` and the window hear which new buildings stand on a brownfield of the last
 * visit, in the main thread and in the model worker alike, and nothing when the last visit kept no plan.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, printOf, type CityPlan, type Model } from "@codecivitas/core";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { chronicleDirFor } from "../src/chronicle.js";
import { decodePrint, encodePrint } from "../src/chronicle-print.js";
import { ModelWorker } from "../src/model-worker.js";
import { makeModel, type TypeSpec } from "../../core/test/model-builder.js";
import { shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const FAST = { delayMs: 0, seenWriteMs: 10, endWriteMs: 10 };
const SINCE = "2026-12-01T08:00:00.000Z";
const STATE = "t:Shop.Core|Shop.Billing.InvoiceState";
const STATUS = "t:Shop.Core|Shop.Billing.InvoiceStatus";
const HERE: ServerOptions = { lotWorker: false, compareWorker: false };
/** The city built in the worker, which holds the model: the plan goes there by its token. */
const BUILT_THERE: ServerOptions = { buildWorker: 0, compareWorker: 0 };
/** A small model the worker prints from the bytes of its file: the plan goes there packed. */
const FROM_BYTES: ServerOptions = { buildWorker: false, lotWorker: true };

let tick = 0;

async function visit(ws: ReturnType<typeof shopWorkspace>, model: Model, options: ServerOptions) {
  const m = structuredClone(model);
  m.source.analyzedAt = new Date(Date.now() + ++tick * 1000).toISOString();
  writeFileSync(ws.modelPath, JSON.stringify(m));
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: false, chronicle: FAST, log: (l) => log.push(l), ...options });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await app.close();
  };
  cleanup.push(close);
  await app.open(ws.modelPath);
  await app.citySettled();
  await app.chronicle!.settled();
  return { app, close, log };
}

/** InvoiceState is gone from Shop.Billing, which stays: its lot is a brownfield. */
function withoutState(model: Model): Model {
  const m = structuredClone(model);
  m.types = m.types.filter((t) => t.id !== STATE);
  m.edges = m.edges.filter((e) => e.from !== STATE && e.to !== STATE);
  m.members = m.members?.filter((x) => x.type !== STATE);
  return m;
}

/** A new InvoiceStatus of the size InvoiceState had: the layout puts it on the brownfield. */
function withStatus(model: Model): Model {
  const m = withoutState(model);
  const state = model.types.find((t) => t.id === STATE)!;
  m.types.push({ ...structuredClone(state), id: STATUS, name: "InvoiceStatus", qualifiedName: "Shop.Billing.InvoiceStatus", files: [{ path: "src/Shop.Core/Billing/InvoiceStatus.cs", start: 1, end: 20 }] });
  return m;
}

const LINE = "Brownfields built on (1 new building): Shop.Billing.InvoiceStatus = t:Shop.Core|Shop.Billing.InvoiceStatus (Shop.Billing in Shop.Core).";

describe("brownfields built on in the city chronicle of the server", () => {
  for (const [name, options] of [
    ["in the main thread", HERE],
    ["in the model worker, which built the city", BUILT_THERE],
    ["in the model worker, from the bytes of the file", FROM_BYTES],
  ] as const) {
    it(`tells look and the window which brownfield of the last visit a new building took (${name})`, { timeout: 60_000 }, async () => {
      const ws = shopWorkspace();
      await (await visit(ws, ws.model, options)).close();
      // The last visit: InvoiceState went, its lot is a brownfield of the city the user saw.
      const last = await visit(ws, withoutState(ws.model), options);
      expect(last.app.hub.modelStore!.plan.vacant?.length).toBe(4);
      await last.close();
      // Now: InvoiceStatus stands on it.
      const now = await visit(ws, withStatus(ws.model), options);
      const store = now.app.hub.modelStore!;
      expect(store.plan.vacant).toBeUndefined();
      const full = (await now.app.look(undefined, { changes: true })).text;
      expect(full).toContain(LINE);
      expect(now.app.chronicle!.info()!.report!.built).toMatchObject({ count: 1, moved: 0, types: [{ id: STATUS }] });
      // Not in the sentence: it is a detail.
      expect((await now.app.look()).text).not.toMatch(/built on/);
      if (options !== HERE) expect(now.log.find((l) => l.startsWith("chronicle "))).toMatch(/\(worker/);
      // A city the worker laid out: its plan goes there by its token, not packed in the main thread.
      const counts = (now.app as unknown as { modelWorker: ModelWorker | null }).modelWorker?.counts;
      if (options === BUILT_THERE) expect(counts).toMatchObject({ chroniclePlansByToken: 1, chroniclePlansPacked: 0 });
      if (options === FROM_BYTES) expect(counts).toMatchObject({ chroniclePlansByToken: 0, chroniclePlansPacked: 1 });
      expect(now.log.filter((l) => /failed|plan any more/.test(l))).toStrictEqual([]);
    });
  }

  it("says nothing about it when the print of the last visit kept no plan (an older version)", { timeout: 60_000 }, async () => {
    const ws = shopWorkspace();
    await (await visit(ws, ws.model, HERE)).close();
    await (await visit(ws, withoutState(ws.model), HERE)).close();
    // The print the last visit keeps, as an older version wrote it: without its lots.
    const dir = chronicleDirFor(ws.home, ws.model.source.solution);
    const meta = JSON.parse(readFileSync(join(dir, "chronicle.json"), "utf8")) as { seen: { print: string } };
    const file = join(dir, `${meta.seen.print}.print.json.gz`);
    const print = decodePrint(new Uint8Array(readFileSync(file)))!;
    expect(print.lots?.districts).toHaveLength(1);
    delete print.lots;
    writeFileSync(file, encodePrint(print).bytes);
    const now = await visit(ws, withStatus(ws.model), HERE);
    const full = (await now.app.look(undefined, { changes: true })).text;
    expect(full).toMatch(/Since your last visit \([^)]+\): 1 new type\./);
    expect(full).not.toMatch(/built on/);
    expect(now.app.chronicle!.info()!.report!.built).toBeUndefined();
  });
});

describe("brownfields built on in the model worker", () => {
  const type = (name: string): TypeSpec => ({ project: "App", ns: "App.Catalog", name, members: 5 });
  const catalog = Array.from({ length: 14 }, (_, k) => type(`Type${String.fromCharCode(65 + k)}`));
  const model = (list: TypeSpec[]) => makeModel([{ name: "App" }], list);
  const last = catalog.filter((t) => t.name !== "TypeC");
  const seen = buildCity(model(last), { plan: buildCity(model(catalog)).plan });
  const now = model([...last, type("TypeBz")]);
  const next = buildCity(now, { plan: seen.plan });
  const before = encodePrint(printOf(model(last), { plan: seen.plan })).bytes;

  function worker(): ModelWorker {
    const w = new ModelWorker();
    cleanup.push(() => w.close());
    return w;
  }

  it("sends the plan again when the thread let go of the one its token named, whatever the print is made from", { timeout: 30_000 }, async () => {
    const w = worker();
    w.hold(now, new TextEncoder().encode(JSON.stringify(now)));
    const plan: CityPlan = structuredClone(next.plan);
    // A token the thread never kept (it ended and started again, or let the plan go).
    w.knowPlan(plan, 9_999);
    const held = await w.chronicle({ model: now }, before, SINCE, plan).done;
    expect(w.counts).toMatchObject({ chroniclePlansByToken: 1, chroniclePlansPacked: 1 });
    expect(held.report!.built).toMatchObject({ count: 1, types: [{ qualifiedName: "App.Catalog.TypeBz" }] });
    // The print of now keeps the lots for the next visit (no brownfield left: an empty list).
    const made = decodePrint(held.print.bytes)!;
    expect(made.lots).toEqual({ metric: plan.metric, districts: [] });
    // A print made before, compared again on a new visit; a print made in the main thread; the bytes of the file.
    const again = await w.chronicle({ packed: held.print.bytes }, before, SINCE, plan).done;
    expect(again.report!.built?.count).toBe(1);
    const printed = await w.chronicle({ print: printOf(now, { plan }) }, before, SINCE, plan).done;
    expect(printed.report!.built?.count).toBe(1);
    const fromBytes = await worker().chronicle({ bytes: new TextEncoder().encode(JSON.stringify(now)), of: now }, before, SINCE, plan).done;
    expect(fromBytes.report!.built?.count).toBe(1);
    // Without the plan of now: nothing said, and the print keeps no lots.
    const bare = await w.chronicle({ model: now }, before, SINCE).done;
    expect(bare.report!.built).toBeUndefined();
    expect(decodePrint(bare.print.bytes)!.lots).toBeUndefined();
  });
});
