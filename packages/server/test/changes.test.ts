import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BuildingForm,
  buildCity,
  checkCity,
  cityChangesTotal,
  compareModels,
  decodeCity,
  followPlan,
  NodeKind,
  type CityPackage,
  type CityPlan,
  type Model,
  type ServerMessage,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import {
  changesInfo,
  changesLook,
  compareAnalyses,
  idsVanished,
  sureSuccessor,
  typesVanished,
} from "../src/changes.js";
import type { ModelWorker } from "../src/model-worker.js";
import { ZoningStore, type ZoningType } from "../src/zoning.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";
import { mutate } from "../../core/test/compare-mutations.js";

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const BILL = "t:Shop.Core|Shop.Billing.Bill";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";
const STARTUP = "t:Shop.Web|Shop.Web.Startup";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The type `from` under a new simple name; its file, members (by signature) and relations go with it. */
function renamed(model: Model, from: string, name: string): Model {
  const m = structuredClone(model);
  const t = m.types.find((x) => x.id === from)!;
  const project = from.slice(2, from.indexOf("|"));
  const oldKey = `${project}|${t.qualifiedName}.`;
  t.name = name;
  t.qualifiedName = t.ns === "" ? name : `${t.ns}.${name}`;
  t.id = `t:${project}|${t.qualifiedName}`;
  const newKey = `${project}|${t.qualifiedName}.`;
  for (const e of m.edges) {
    if (e.from === from) e.from = t.id;
    if (e.to === from) e.to = t.id;
  }
  const memberIds = new Map<string, string>();
  for (const x of m.members ?? []) {
    if (x.type !== from) continue;
    const id = x.id.startsWith(`m:${oldKey}`) ? `m:${newKey}${x.id.slice(2 + oldKey.length)}` : x.id;
    memberIds.set(x.id, id);
    x.id = id;
    x.type = t.id;
  }
  for (const e of m.memberEdges ?? []) {
    e.from = memberIds.get(e.from) ?? e.from;
    e.to = memberIds.get(e.to) ?? e.to;
  }
  for (const x of m.types) if (x.outer === from) x.outer = t.id;
  return m;
}

const nodeOf = (city: CityPackage, id: string): number => {
  const s = city.strings.indexOf(id);
  for (let k = 0; k < city.nodeCount; k++) if (city.idRef[k] === s) return k;
  return -1;
};
const lotOf = (city: CityPackage, id: string): number[] => {
  const k = nodeOf(city, id);
  if (k < 0) throw new Error(`${id} is not in the city`);
  return [...city.lot.subarray(k * 4, k * 4 + 4)];
};

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

/** The shop opened from its .sln with one view; `write` replaces the model file and waits for the new store. */
async function opened(home?: string, options: { compareWorker?: number | false } = {}) {
  const ws = shopWorkspace();
  if (home) ws.home = home;
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, log: (l) => log.push(l), ...options });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const r = await app.open(ws.slnPath);
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(r.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const write = async (model: Model) => {
    const before = app.hub.modelStore;
    writeFileSync(modelPath, JSON.stringify(model));
    await waitFor(() => app.hub.modelStore !== before && app.hub.modelStore?.model !== before?.model);
    return app.hub.modelStore!;
  };
  return { ws, app, v, log, write, modelPath };
}

describe("the comparison of two analyses in the server", () => {
  it("follows a renamed type: the same lot, and its zoning, to-do, bookmark and local note; look says what changed", async () => {
    const { app, v, log, write } = await opened();
    const before = app.hub.modelStore!;
    expect((await app.look()).text).not.toContain("Changes since");
    expect((await app.look(undefined, { changes: true })).text).toContain("No earlier analysis of this model to compare with");

    app.zone([{ target: INVOICE, form: "post" }], { by: "user" });
    app.hub.todos!.save({ target: INVOICE, kind: "refactor", text: "split it" }, "Shop.Billing.Invoice");
    app.hub.bookmarks!.save({ name: "Bills", lens: "relations", select: [INVOICE, RATES], frame: [INVOICE] });
    app.hub.notes!.saveLocal({ target: INVOICE, kind: "keep", reason: "Read by the export." }, "Shop.Billing.Invoice", new Date(Date.UTC(2026, 10, 1)));
    const old = lotOf(app.hub.modelStore!.city, INVOICE);

    const model = renamed(shopModel(), INVOICE, "Bill");
    model.source.solution = before.model.source.solution;
    const c = compareModels(before.model, model);
    expect(c.types.matched.find((p) => p.before === INVOICE)).toMatchObject({ after: BILL, match: { confidence: "high" } });
    const seen = v.messages.length;
    const store = await write(model);

    // Before the layout, because a type ID went: the building stands where it stood.
    expect(log.filter((l) => l.startsWith("compared with the previous analysis before the layout"))).toHaveLength(1);
    expect(nodeOf(store.city, INVOICE)).toBe(-1);
    expect(lotOf(store.city, BILL)).toEqual(old);
    expect(store.layout).toMatchObject({ planUsed: true, placed: 0 });
    expect(store.city.brownfields?.length ?? 0).toBe(0);
    // In the city the windows get, too.
    await waitFor(() => v.messages.slice(seen).some((m) => m.type === "city"));
    const sent = v.messages.slice(seen).filter((m) => m.type === "city").pop() as Extract<ServerMessage, { type: "city" }>;
    expect(lotOf(decodeCity(sent.city), BILL)).toEqual(old);

    // Zoning, to-do list, bookmark and local note hang on the new ID.
    expect(app.zoning!.get(BILL)).toMatchObject({ name: "Shop.Billing.Bill", user: { form: "post" } });
    expect(app.zoning!.get(INVOICE)).toBeUndefined();
    expect(store.city.form![nodeOf(store.city, BILL)]).toBe(BuildingForm.Post);
    expect(app.hub.todos!.list()).toMatchObject([{ target: BILL, name: "Shop.Billing.Bill", text: "split it" }]);
    expect(app.hub.bookmarks!.list()[0]).toMatchObject({ select: [BILL, RATES], frame: [BILL] });
    expect(app.hub.notes!.localNotes()).toEqual([{ target: BILL, name: "Shop.Billing.Bill", kind: "keep", reason: "Read by the export.", savedAt: new Date(Date.UTC(2026, 10, 1)).toISOString() }]);
    // The windows hear of it.
    await v.next("todos", (m) => m.todos.some((t) => t.target === BILL));
    await v.next("bookmarks", (m) => m.bookmarks.some((b) => b.select.includes(BILL)));
    await v.next("orders", (m) => m.localNotes.some((n) => n.target === BILL));
    const status = await v.next("model.status", (m) => m.status.changes !== undefined);
    expect(status.status.changes).toMatchObject({ types: 1, since: "2026-11-25T10:00:00Z" });
    expect(status.status.changes!.lines).toEqual(["1 type renamed.", "Renamed or moved (1):", "Invoice → Shop.Billing.Bill", "Carried over to the new names: 1 lot, 1 zoning entry, 1 to-do, 1 bookmark, 1 local note."]);

    const look = (await app.look()).text;
    expect(look).toContain("Changes since the previous analysis (2026-11-25 ");
    expect(look).toContain("1 type renamed.");
    expect(look).toContain("Carried over to the new names: 1 lot, 1 zoning entry, 1 to-do, 1 bookmark, 1 local note.");
    expect(look).not.toContain("not in the model now");
    const full = (await app.look(undefined, { changes: true })).text;
    expect(full).toContain("Renamed or moved (1):");
    expect(full).toContain(`- Invoice → Shop.Billing.Bill = ${BILL}, was ${INVOICE} (evidence: `);
  });

  it("says a restore that moved inside an unchanged range, in look and in the lines of the window", async () => {
    const { app, v, write } = await opened();
    const solution = app.hub.modelStore!.model.source.solution;
    const withLib = (lib: { version?: string; resolved?: string }, analyzedAt: string): Model => {
      const m = shopModel();
      m.source.solution = solution;
      m.source.analyzedAt = analyzedAt;
      m.analyses = { ...m.analyses, references: { version: 1, source: "fact", by: "test" } };
      m.projects.find((p) => p.name === "Shop.Core")!.packages = [{ name: "Example.Lib", ...lib }, { name: "Serilog", version: "3.1.1", resolved: "3.1.1" }];
      return m;
    };
    await write(withLib({ version: "[1.0,2.0)", resolved: "1.2.0" }, "2026-12-08T10:00:00Z"));
    await write(withLib({ version: "[1.0,2.0)", resolved: "1.3.0" }, "2026-12-09T10:00:00Z"));
    const line = "Packages: Example.Lib in Shop.Core: restored version 1.2.0 → 1.3.0 (declared range [1.0,2.0) unchanged).";
    const full = (await app.look(undefined, { changes: true })).text;
    expect(full).toContain(line);
    const status = await v.next("model.status", (m) => m.status.changes?.lines.includes(line) === true);
    expect(status.status.changes!.since).toBe("2026-12-08T10:00:00Z");
    // A model that does not know the restored version: no upgrade or downgrade is read from it.
    await write(withLib({ version: "[1.0,2.0)" }, "2026-12-09T11:00:00Z"));
    expect((await app.look(undefined, { changes: true })).text).not.toContain("Example.Lib");
  });

  it("moves only the lot along a weak match; look names it, and zoning and to-do stay", async () => {
    const { app, write } = await opened();
    app.zone([{ target: PROGRAM, form: "post" }], { by: "user" });
    app.hub.todos!.save({ target: PROGRAM, kind: "review" }, "Shop.Web.Program");
    const old = lotOf(app.hub.modelStore!.city, PROGRAM);
    const model = renamed(shopModel(), PROGRAM, "Startup");
    model.source.solution = app.hub.modelStore!.model.source.solution;
    const store = await write(model);
    expect(compareModels(shopModel(), model).types.matched[0]!.match.confidence).toBe("low");

    expect(lotOf(store.city, STARTUP)).toEqual(old);
    expect(app.zoning!.get(PROGRAM)).toMatchObject({ user: { form: "post" }, lost: true });
    expect(app.zoning!.get(STARTUP)).toBeUndefined();
    expect(store.city.form![nodeOf(store.city, STARTUP)]).not.toBe(BuildingForm.Post);
    expect(app.hub.todos!.list()[0]!.target).toBe(PROGRAM);
    const look = (await app.look()).text;
    expect(look).toContain(`Weak match (the lot followed; zoning, to-do list and notes did not): Program → Startup = ${STARTUP}.`);
    expect(look).toContain("Carried over to the new names: 1 lot.");
    expect(look).toContain(`(not in the model now)`);
  });

  it("hands nothing on from a removed type to a stranger of its name, not even after a restart", async () => {
    const home = mkdtempSync(join(tmpdir(), "codecivitas-changes-"));
    const first = await opened(home);
    first.app.zone([{ target: RATES, form: "customs" }], { by: "user" });
    // RateProvider is gone; a new one of that name and kind is in another namespace.
    const model = shopModel();
    model.source.solution = first.app.hub.modelStore!.model.source.solution;
    const rates = model.types.find((t) => t.id === RATES)!;
    model.types = model.types.filter((t) => t.id !== RATES);
    model.edges = model.edges.filter((e) => e.from !== RATES && e.to !== RATES);
    const stranger = { ...rates, id: "t:Shop.Core|Shop.Billing.RateProvider<TRegion>", ns: "Shop.Billing", qualifiedName: "Shop.Billing.RateProvider<TRegion>", files: [{ path: "src/Shop.Core/Billing/Rates.cs", start: 1, end: 12 }], metrics: { loc: 11, members: 1 } };
    model.types.push(stranger);
    await first.write(model);
    const c = first.app.changes!.comparison;
    expect(c.types.removed.map((t) => t.id)).toEqual([RATES]);
    expect(first.app.zoning!.get(RATES)).toMatchObject({ lost: true, user: { form: "customs" } });
    expect(first.app.zoning!.get(stranger.id)).toBeUndefined();

    // A new server knows no previous analysis; the zoning still does not look for the name.
    await first.app.close();
    const log: string[] = [];
    const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 30, log: (l) => log.push(l) });
    cleanup.push(() => app.close());
    await app.open(first.modelPath);
    await waitFor(() => app.hub.modelStore !== null);
    expect(app.zoning!.get(stranger.id)).toBeUndefined();
    expect(app.zoning!.get(RATES)!.lost).toBe(true);
    expect(app.changes).toBeNull();
    expect((await app.look()).text).not.toContain("Changes since");
  });

  it("compares nothing on a re-layout from memory and keeps what look says", async () => {
    const { app, log, write } = await opened();
    const model = renamed(shopModel(), INVOICE, "Bill");
    model.source.solution = app.hub.modelStore!.model.source.solution;
    await write(model);
    const changes = app.changes;
    expect(changes).not.toBeNull();
    const compared = log.filter((l) => l.startsWith("compared")).length;
    const before = app.hub.modelStore!;
    app.zone([{ target: BILL, form: "post" }], { by: "user" });
    expect(app.hub.modelStore).not.toBe(before);
    expect(app.hub.modelStore!.model).toBe(before.model);
    expect(app.changes).toBe(changes);
    expect(log.filter((l) => l.startsWith("compared")).length).toBe(compared);
    expect((await app.look()).text).toContain("1 type renamed.");
  });

  it("makes a comparison no lot depends on after the load, or when look asks first", async () => {
    const { app, log, write } = await opened();
    const model = shopModel();
    model.source.solution = app.hub.modelStore!.model.source.solution;
    model.types.find((t) => t.id === INVOICE)!.metrics.loc += 30;
    await write(model);
    expect(log.some((l) => l.startsWith("compared"))).toBe(false);
    const look = (await app.look()).text;
    expect(log.filter((l) => l.startsWith("compared with the previous analysis in"))).toHaveLength(1);
    expect(look).toContain("Changes since the previous analysis");
    expect(look).toContain("1 type changed.");
    expect((await app.look(undefined, { changes: true })).text).toContain("Changed in place (1): Invoice (lines 38 → 68).");
    // Back to the first state: without look, the timer makes the comparison a moment later and tells the windows.
    const back = shopModel();
    back.source.solution = model.source.solution;
    await write(back);
    expect(app.hub.status.changes).toBeUndefined();
    await waitFor(() => app.hub.status.changes !== undefined, 3000);
    expect(log.filter((l) => l.startsWith("compared"))).toHaveLength(2);
    expect(app.hub.status.changes).toMatchObject({ types: 1, lines: ["1 type changed."] });
  });

  it("gives a type that took over the name of a renamed one a new lot; the renamed one keeps the old", async () => {
    // A generated model has members, so the comparison sees that the type under the old ID is another one.
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-reuse-"));
    const base = generateModel({ types: 300, seed: 7 });
    const path = join(dir, "m.model.json");
    writeFileSync(path, JSON.stringify(base));
    const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 30 });
    cleanup.push(() => app.close());
    await app.open(path);
    await waitFor(() => app.hub.modelStore !== null);
    const m = mutate(base, 5, 1, ["renameReuse"]);
    const step = m.applied.find((a) => a.kind === "renameReuse")!;
    expect(step).toBeDefined();
    const oldId = step.before!;
    const newId = step.after!;
    expect(typesVanished(base, m.model)).toBe(false);
    app.zone([{ target: oldId, place: "square" }], { by: "user" });
    // A model of this size (some 1.5 MB) is laid out in the model worker (`buildWorker`): the city of the zoning comes
    // a moment later.
    await app.citySettled();
    const old = lotOf(app.hub.modelStore!.city, oldId);
    const first = app.hub.modelStore!;
    writeFileSync(path, JSON.stringify(m.model));
    await waitFor(() => app.hub.modelStore?.model !== first.model);
    // At first the newcomer stands on the old lot; the comparison (asked for by look) moves the renamed type back.
    const changes = app.changes!;
    expect(changes.comparison.types.added.find((a) => a.id === oldId)?.reusesId).toBe(true);
    await app.citySettled();
    const store = app.hub.modelStore!;
    expect(lotOf(store.city, newId)).toEqual(old);
    expect(lotOf(store.city, oldId)).not.toEqual(old);
    expect(app.zoning!.get(newId)?.user?.place).toBe("square");
    expect(app.zoning!.get(oldId)).toBeUndefined();
    expect(changes.followed).toMatchObject({ plan: 1, zoning: 1 });
  });
});

describe("the comparison after the load in a worker thread", () => {
  const grown = (solution: string) => {
    const model = shopModel();
    model.source.solution = solution;
    model.types.find((t) => t.id === INVOICE)!.metrics.loc += 30;
    return model;
  };
  const inWorker = (log: string[]) => log.filter((l) => /^compared with the previous analysis in \d+ ms in a worker/.test(l));
  const inMain = (log: string[]) => log.filter((l) => /^compared with the previous analysis (before the layout )?in \d+ ms$/.test(l));
  const workerOf = (app: object) => (app as { modelWorker: ModelWorker }).modelWorker;

  it("tells the windows and look what the main thread would, and holds the new model for the next one", async () => {
    const { app, v, log, write } = await opened(undefined, { compareWorker: 0 });
    const solution = app.hub.modelStore!.model.source.solution;
    const seen = v.messages.length;
    // Held from the load on: nothing is read again, so the next analysis may come at once.
    expect(workerOf(app).holds(app.hub.modelStore!.model)).toBe(true);
    await write(grown(solution));
    await waitFor(() => app.hub.status.changes !== undefined, 4000);
    expect(inWorker(log)).toHaveLength(1);
    expect(log.filter((l) => l.startsWith("compared"))).toHaveLength(1);
    expect(app.hub.status.changes).toMatchObject({ types: 1, lines: ["1 type changed."] });
    const sent = () => v.messages.slice(seen).filter((m): m is Extract<ServerMessage, { type: "changes" }> => m.type === "changes");
    await waitFor(() => sent().some((m) => m.changes !== null));
    expect(sent().at(-1)!.changes!.types.find((t) => t.id === INVOICE)).toMatchObject({ kind: "changed" });
    expect((await app.look()).text).toContain("1 type changed.");
    expect(log.filter((l) => l.startsWith("compared"))).toHaveLength(1);
    // The worker holds the new model, and only it: the next comparison runs there too.
    const shown = app.hub.modelStore!.model;
    expect(workerOf(app).holds(shown)).toBe(true);
    const back = shopModel();
    back.source.solution = solution;
    await write(back);
    await waitFor(() => inWorker(log).length === 2, 4000);
    expect(app.hub.status.changes).toMatchObject({ types: 1 });
    expect(workerOf(app).holds(shown)).toBe(false);
    expect(workerOf(app).holds(app.hub.modelStore!.model)).toBe(true);
    expect(inMain(log)).toHaveLength(0);
  });

  it("is waited for by look, which says the same as without a worker", async () => {
    const { app, log, write } = await opened(undefined, { compareWorker: 0 });
    await write(grown(app.hub.modelStore!.model.source.solution));
    // Before the timer: look starts the run in the worker and waits for it.
    const look = (await app.look()).text;
    expect(inWorker(log)).toHaveLength(1);
    expect(look).toContain("Changes since the previous analysis");
    expect(look).toContain("1 type changed.");
    expect((await app.look(undefined, { changes: true })).text).toContain("Changed in place (1): Invoice (lines 38 → 68).");
  });

  it("falls back to the main thread when the worker fails", async () => {
    const { app, log, write } = await opened(undefined, { compareWorker: 0 });
    await write(grown(app.hub.modelStore!.model.source.solution));
    // The worker gets another model's file for the new model (before the comparison starts): it refuses it.
    const other = generateModel({ types: 50, seed: 9 });
    workerOf(app).hold(app.hub.modelStore!.model, new TextEncoder().encode(JSON.stringify(other)));
    await waitFor(() => app.hub.status.changes !== undefined, 4000);
    // What differs is named.
    expect(log.some((l) => /^the comparison in a worker failed \(the new model file is not the analysis in memory \(types 50 here, \d+ there; .*\)\)/.test(l))).toBe(true);
    expect(inWorker(log)).toHaveLength(0);
    expect(log.filter((l) => l.startsWith("compared with the previous analysis in"))).toHaveLength(1);
    expect(app.hub.status.changes).toMatchObject({ types: 1, lines: ["1 type changed."] });
  });

  it("reads the model file only while it loads it: the file may be replaced or gone right after, the worker compares and lays out", async () => {
    const { app, log, write, modelPath } = await opened(undefined, { compareWorker: 0 });
    // Before, the server read the file once more in the background, which on Windows kept an exporter from replacing it
    // (EPERM) and, when the next analysis came first, left the comparison to the main thread.
    renameSync(modelPath, `${modelPath}.gone`);
    rmSync(`${modelPath}.gone`);
    await write(grown(app.hub.modelStore!.model.source.solution));
    rmSync(modelPath);
    await waitFor(() => inWorker(log).length === 1, 4000);
    expect(inMain(log)).toHaveLength(0);
    // The lots of a proposal come from the model the worker holds; its file is gone.
    const model = app.hub.modelStore!.model;
    const project = model.types.find((t) => t.id === INVOICE)!.project;
    const p = app.propose({ title: "Bills to tax", steps: [{ op: "move", target: INVOICE, to: "Shop.Tax", project }] });
    expect(p.ok).toBe(true);
    await app.hub.proposals!.placed();
    expect(app.hub.proposals!.lastSettle).toMatchObject({ lots: 1 });
    expect(log.some((l) => l.includes("could not be laid out"))).toBe(false);
  });

  it("compares a second analysis that came before the comparison of the first with the analysis before both, in the worker", async () => {
    const { app, log, write } = await opened(undefined, { compareWorker: 0 });
    const solution = app.hub.modelStore!.model.source.solution;
    const first = app.hub.modelStore!.model;
    await write(grown(solution));
    // At once, before the comparison of the first one starts (a second after its load).
    const second = grown(solution);
    second.types.find((t) => t.id === RATES)!.metrics.loc += 5;
    second.source.analyzedAt = "2030-01-01T00:00:00.000Z";
    await write(second);
    const look = (await app.look()).text;
    expect(log.some((l) => l.startsWith("a new analysis came before the comparison with the previous one was made"))).toBe(true);
    expect(inMain(log)).toHaveLength(0);
    expect(inWorker(log)).toHaveLength(1);
    // The second holds, compared with the analysis the stores stood on: both changes since then.
    const shown = app.hub.modelStore!.model;
    expect(shown.source.analyzedAt).toBe("2030-01-01T00:00:00.000Z");
    expect(app.hub.status.changes).toMatchObject({ types: 2, since: first.source.analyzedAt ?? expect.any(String) });
    expect(look).toContain("2 types changed.");
    // The worker holds the second only, and lays out proposals on it.
    expect(workerOf(app).holds(shown)).toBe(true);
    expect(workerOf(app).holds(first)).toBe(false);
    const project = shown.types.find((t) => t.id === INVOICE)!.project;
    const p = app.propose({ title: "Bills to tax", steps: [{ op: "move", target: INVOICE, to: "Shop.Tax", project }] });
    const id = Number(/Proposal (\d+)/.exec(p.text)?.[1]);
    await app.hub.proposals!.placed();
    expect(app.hub.proposals!.lastSettle).toMatchObject({ id, lots: 1 });
    expect(app.hub.proposals!.get(id)!.previewOf).toMatchObject({ analyzedAt: "2030-01-01T00:00:00.000Z" });
  });

  it("stays in the main thread for small models by default", async () => {
    const { app, log, write } = await opened();
    await write(grown(app.hub.modelStore!.model.source.solution));
    await waitFor(() => app.hub.status.changes !== undefined, 4000);
    expect(log.filter((l) => l.startsWith("compared with the previous analysis in"))).toHaveLength(1);
    expect(inWorker(log)).toHaveLength(0);
  });
});

describe("following random changes", () => {
  it("keeps every renamed type on its lot and gives every moved one a lot in its new district", () => {
    for (const seed of [1, 2, 3]) {
      const base = generateModel({ types: 800, seed });
      const m = mutate(base, seed, 40);
      // Through the server's way: compare, follow the plan, lay out.
      const before = buildCity(base);
      const changes = compareAnalyses(base, m.model, "2026-11-26T00:00:00Z");
      const after = buildCity(m.model, { plan: followPlan(before.plan, changes.index) });
      expect(checkCity(after.city).filter((i) => i.level === "error")).toEqual([]);
      const lots = new Set<string>();
      for (let k = 0; k < after.city.nodeCount; k++) {
        if (after.city.kind[k] !== NodeKind.Building) continue;
        const key = `${after.city.parent[k]}:${after.city.lot.subarray(k * 4, k * 4 + 2).join(",")}`;
        expect(lots.has(key)).toBe(false);
        lots.add(key);
      }
      // In the plans: the lot of a building relative to the building field of its district.
      const rectOf = (plan: CityPlan, id: string) => {
        const i = plan.ids.indexOf(id);
        return { rect: plan.rects.slice(i * 4, i * 4 + 4), parent: plan.ids[plan.parents[i]!]! };
      };
      const fieldOf = (plan: CityPlan, id: string) => {
        const n = plan.ids.indexOf(id);
        for (let f = 0; f < plan.fields.length; f += 5) if (plan.fields[f] === n) return plan.fields.slice(f + 3, f + 5).join("x");
        return "";
      };
      let kept = 0;
      let fresh = 0;
      for (const p of changes.comparison.types.matched) {
        if (p.before === p.after || !p.renamed || p.moved) continue;
        // Its size may have changed with it; then the layout may move it within the district.
        if (p.changes.loc || p.changes.members) continue;
        const was = rectOf(before.plan, p.before);
        const now = rectOf(after.plan, p.after);
        expect(now.parent).toBe(was.parent);
        // A district whose field the layout laid out anew (its field changed) keeps no lot at all.
        if (fieldOf(before.plan, was.parent) !== fieldOf(after.plan, now.parent)) {
          fresh++;
          continue;
        }
        expect(now.rect).toEqual(was.rect);
        kept++;
      }
      for (const p of changes.comparison.types.matched.filter((x) => x.moved)) {
        const t = m.model.types.find((x) => x.id === p.after)!;
        if (t.outer) continue;
        // In a district of its new namespace (single-child chains are merged into one district), not the old one.
        const district = rectOf(after.plan, p.after).parent;
        expect(district).not.toBe(rectOf(before.plan, p.before).parent);
        expect(district.startsWith(`~n:${t.project}|`)).toBe(true);
        expect(`${t.ns}.`.startsWith(`${district.slice(district.indexOf("|") + 1)}.`)).toBe(true);
      }
      expect(kept).toBeGreaterThan(fresh);
    }
  }, 60_000);

  it("counts the line of the window like the lens, without the relation-only changes", () => {
    for (const seed of [4, 5]) {
      const base = generateModel({ types: 400, seed });
      const m = mutate(base, seed, 30);
      const changes = compareAnalyses(base, m.model, "2026-11-26T00:00:00Z");
      const k = changes.city.counts;
      expect(k.relations).toBeGreaterThan(0);
      expect(changesInfo(changes).types).toBe(cityChangesTotal(k) - k.relations);
      expect(changesInfo(changes).types).toBe(k.added + k.moved + k.renamed + k.changed + k.removed + k.ambiguous);
    }
  });
});

describe("which store follows which match", () => {
  it("moves zoning entries along a succession, lets a stale one give way, and marks the lost until their ID is back", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-follow-"));
    const z = ZoningStore.open(dir, join(dir, "A.sln"));
    const t = (id: string, qualifiedName: string): ZoningType => ({ id, name: qualifiedName.slice(qualifiedName.lastIndexOf(".") + 1), qualifiedName, kind: "class" });
    z.set({ id: "t:A|A.Old", name: "A.Old", kind: "class" }, { by: "user" }, { form: "post" });
    z.set({ id: "t:A|A.New", name: "A.New", kind: "class" }, { by: "agent" }, { form: "fire" });
    z.set({ id: "t:A|A.Gone", name: "A.Gone", kind: "class" }, { by: "user" }, { form: "hospital" });
    const types = [t("t:A|A.New", "A.New"), t("t:A|B.Gone", "B.Gone")];
    const succession = (id: string) => (id === "t:A|A.Old" ? "t:A|A.New" : id === "t:A|A.Gone" ? null : undefined);
    expect(z.follow(types, succession)).toBe(1);
    // The entry that followed its type wins over the one that was under the new ID.
    expect(z.get("t:A|A.New")).toMatchObject({ name: "A.New", user: { form: "post" } });
    expect(z.get("t:A|A.New")!.agent).toBeUndefined();
    // The gone type is not looked for by name, though B.Gone has its simple name and kind.
    expect(z.get("t:A|A.Gone")).toMatchObject({ lost: true });
    expect(z.get("t:A|B.Gone")).toBeUndefined();
    expect(z.follow(types)).toBe(0);
    expect(ZoningStore.open(dir, join(dir, "A.sln")).get("t:A|A.Gone")!.lost).toBe(true);
    // Its ID back in a model: the mark goes.
    z.follow([...types, t("t:A|A.Gone", "A.Gone")]);
    expect(z.get("t:A|A.Gone")!.lost).toBeUndefined();
  });

  it("lets sure matches through, holds weak ones back unless the old ID went to a stranger, and knows the gone", () => {
    const STATE = "t:Shop.Web|Shop.Web.Generated.RouteTable";
    const before = shopModel();
    const weak = renamed(renamed(before, INVOICE, "Bill"), PROGRAM, "Startup");
    weak.types = weak.types.filter((t) => t.id !== STATE);
    weak.edges = weak.edges.filter((e) => e.from !== STATE && e.to !== STATE);
    const c = compareModels(before, weak);
    expect(c.types.matched.map((p) => [p.before, p.match.confidence])).toEqual([
      [INVOICE, "high"],
      [PROGRAM, "low"],
    ]);
    const next = sureSuccessor(c);
    expect(next(INVOICE)).toBe(BILL);
    expect(next(PROGRAM)).toBeNull();
    expect(next(STATE)).toBeNull();
    expect(next(RATES)).toBeUndefined();
    expect(next("t:Nowhere|X")).toBeUndefined();
    expect(typesVanished(before, weak)).toBe(true);
    expect(typesVanished(before, shopModel())).toBe(false);
    // A renamed solution folder leaves every type ID, but its region goes: compare before the layout.
    const inFolder = (folder: string) => {
      const m = shopModel();
      for (const p of m.projects) p.folder = folder;
      return m;
    };
    expect(idsVanished(inFolder("src/app"), inFolder("src/app"))).toBe(false);
    expect(idsVanished(inFolder("src/app"), inFolder("src/web"))).toBe(true);
    // A new folder below one that stays: nothing went.
    expect(idsVanished(inFolder("src"), inFolder("src/inner"))).toBe(false);
    expect(idsVanished(before, weak)).toBe(true);

    const changes = compareAnalyses(before, weak, "2026-11-26T09:05:00Z");
    const short = changesLook(changes);
    expect(short[0]).toMatch(/^Changes since the previous analysis \(2026-11-26 \d\d:05\): 3 changes: 2 renamed, 1 removed\./);
    expect(short).toContain(`Weak match (the lot followed; zoning, to-do list and notes did not): Program → Startup = ${STARTUP}.`);
    expect(short.join("\n").length).toBeLessThan(600);
    const full = changesLook(changes, { full: true }).join("\n");
    expect(full).toContain(`Removed (1): RouteTable.`);
    expect(full).toContain(`(weak evidence: `);
  });

  it("names new, removed and changed types the same short way, and in full only where the short name is shared", () => {
    const before = shopModel();
    const after = shopModel();
    const service = after.types.find((t) => t.id === "t:Shop.Core|Shop.Billing.InvoiceService")!;
    const add = (ns: string, name: string, project = "p:Shop.Core") =>
      after.types.push({ ...service, id: `t:${project.slice(2)}|${ns}.${name}`, project, ns, name, qualifiedName: `${ns}.${name}`, files: [], outer: null });
    add("Shop.Billing", "Archive");
    add("Shop.Billing", "Builder");
    add("Shop.Tax", "Builder");
    add("Shop.Tax", "Builder", "p:Shop.Web");
    const full = changesLook(compareAnalyses(before, after, "2026-11-26T09:05:00Z"), { full: true }).join("\n");
    const line = full.split("\n").find((l) => l.startsWith("New (4)"))!;
    expect(line).toContain("Archive");
    expect(line).not.toContain("Shop.Billing.Archive");
    expect(line).toContain("Shop.Billing.Builder,");
    // The same full name in two projects: only the ID tells them apart.
    expect(line).toContain("Shop.Tax.Builder = t:Shop.Core|Shop.Tax.Builder");
    expect(line).toContain("Shop.Tax.Builder = t:Shop.Web|Shop.Tax.Builder");
    // With the model's names: a short name another type of the model shares is not short enough.
    const store = { taken: new Set(["Archive"]) };
    const named = changesLook(compareAnalyses(before, after, "2026-11-26T09:05:00Z"), { full: true, names: (n) => !store.taken.has(n) }).join("\n");
    expect(named).toContain("Shop.Billing.Archive");
    // A gone type keeps its short name unless a type of the model shown still answers to it.
    const back = compareAnalyses(after, before, "2026-11-26T09:05:00Z");
    const removed = (taken?: (n: string) => boolean) =>
      changesLook(back, { full: true, ...(taken ? { taken } : {}) }).find((l) => l.startsWith("Removed (4)"))!;
    expect(removed()).toMatch(/: Archive, /);
    expect(removed((n) => n === "Archive")).toContain("Shop.Billing.Archive");
  });
});
