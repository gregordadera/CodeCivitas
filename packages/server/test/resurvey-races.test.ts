/**
 * Surveying the city anew while other things happen: builds, new analyses, zoning, the build
 * mode, undo, close and a window that goes away. Each test states what must hold.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildCity,
  type CityPackage,
  type CityPlan,
  type Model,
  type ServerMessage,
  type ViewCapabilities,
  type ViewMessage,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { planPathFor, readPlan, writePlan } from "../src/plans.js";
import { backupPathsFor } from "../src/resurvey.js";
import { FakeView } from "./fixtures.js";

const rejections: unknown[] = [];
const onRejection = (e: unknown) => rejections.push(e);
beforeAll(() => {
  process.on("unhandledRejection", onRejection);
});
afterAll(() => {
  process.off("unhandledRejection", onRejection);
});

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
  await pause(50);
  expect(rejections.splice(0).map((e) => String((e as Error)?.stack ?? e))).toEqual([]);
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(test: () => boolean, timeoutMs = 20_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await pause(5);
  }
}

function sample(types: number, seed = 3): Model {
  const model = generateModel({ ...PRESETS.S, types, seed, members: true });
  for (const p of model.projects) delete p.folder;
  return model;
}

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
  // An older plan has no ways either; the first layout on it lays them once and keeps them.
  delete plan.ways;
  delete plan.gates;
  delete plan.passes;
  return buildCity(model, { plan }).plan;
}

const lotsOf = (city: CityPackage) => {
  const out = new Map<string, string>();
  for (let i = 0; i < city.nodeCount; i++) out.set(city.strings[city.idRef[i]!]!, city.lot.subarray(i * 4, i * 4 + 4).join());
  return out;
};

async function serve(model: Model, options: Partial<ServerOptions> & { plan?: CityPlan; capabilities?: Partial<ViewCapabilities>; dir?: string } = {}) {
  const { plan, capabilities, dir: given, ...rest } = options;
  const dir = given ?? mkdtempSync(join(tmpdir(), "codecivitas-resurvey-attack-"));
  const path = join(dir, "app.model.json");
  const home = join(dir, "home");
  if (!given) writeFileSync(path, JSON.stringify(model));
  if (plan) {
    mkdirSync(join(home, "plans"), { recursive: true });
    writePlan(planPathFor(home, path), plan);
  }
  const log: string[] = [];
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: false, log: (l) => log.push(l), ...rest });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url, {}, { resurvey: true, ...capabilities });
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  const write = (next: Model) => writeFileSync(path, JSON.stringify(next));
  const planFile = planPathFor(home, path);
  return { dir, path, home, app, v, log, write, planFile, url: opened.url };
}

let asked = 0;
/** Sends without waiting; returns the requestId. */
function send(v: FakeView, type: "resurvey" | "resurveyUndo"): string {
  const requestId = `a${++asked}`;
  v.send({ type, requestId } as ViewMessage);
  return requestId;
}
/** Every answer (resurveyed or error) with this requestId so far. */
function answersTo(v: FakeView, requestId: string): ServerMessage[] {
  return v.messages.filter((m) => (m.type === "resurveyed" || m.type === "error") && (m as { requestId?: string }).requestId === requestId);
}
async function answer(v: FakeView, requestId: string, timeoutMs = 30_000): Promise<ServerMessage> {
  await waitFor(() => answersTo(v, requestId).length > 0, timeoutMs);
  return answersTo(v, requestId)[0]!;
}
async function ask(v: FakeView, type: "resurvey" | "resurveyUndo", timeoutMs = 30_000): Promise<ServerMessage> {
  return answer(v, send(v, type), timeoutMs);
}
const bumped = (model: Model, i: number, loc: number) => {
  const next = structuredClone(model);
  next.types[i]!.metrics.loc += loc;
  next.source.analyzedAt = new Date(Date.now() + 60_000 + loc).toISOString();
  return next;
};
const planText = (p: CityPlan | null) => JSON.stringify(p);
/** Settles: no build, ready, no resurvey running. */
async function settled(app: CodeCivitasServer) {
  await waitFor(() => !app.hub.status.resurvey?.running && app.hub.status.state === "ready");
  await app.citySettled();
  await app.plansWritten();
}

describe("attack 1: new analyses and builds around a resurvey (worker)", () => {
  it("1a refuses while a new analysis is built in the worker", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    s.write(bumped(model, 0, 9));
    await waitFor(() => s.app.hub.status.state === "loading");
    const r = await ask(s.v, "resurvey");
    expect(r).toMatchObject({ type: "error", code: "busy" });
    await settled(s.app);
    expect(existsSync(backupPathsFor(s.planFile).plan)).toBe(false);
  });

  it("1b a new analysis during the resurvey build is laid out fresh, answer exactly once", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    const id = send(s.v, "resurvey");
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey" && s.app.hub.status.state === "loading");
    const next = bumped(model, 2, 40);
    s.write(next);
    await answer(s.v, id);
    await settled(s.app);
    await pause(300);
    expect(answersTo(s.v, id)).toHaveLength(1);
    expect(answersTo(s.v, id)[0]).toMatchObject({ type: "resurveyed" });
    expect(s.app.hub.modelStore!.model.types[2]!.metrics.loc).toBe(next.types[2]!.metrics.loc);
    expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(lotsOf(buildCity(next).city));
    expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
    expect(s.app.hub.status.resurvey?.undo).toBeDefined();
  });

  it("1c two new analyses during the resurvey build: answer once, the last analysis laid out fresh", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    const id = send(s.v, "resurvey");
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey" && s.app.hub.status.state === "loading");
    s.write(bumped(model, 2, 40));
    await pause(60);
    const last = bumped(model, 3, 50);
    s.write(last);
    await answer(s.v, id);
    await waitFor(() => s.app.hub.modelStore!.model.types[3]!.metrics.loc === last.types[3]!.metrics.loc);
    await settled(s.app);
    await pause(300);
    expect(answersTo(s.v, id)).toHaveLength(1);
    expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(lotsOf(buildCity(last).city));
    expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
  });

  it("1d main thread: a new analysis written right after the request (during the backup copy) gives one answer and leaves nothing running", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip });
    const id = send(s.v, "resurvey");
    const next = bumped(model, 1, 30);
    s.write(next);
    await answer(s.v, id);
    await waitFor(() => s.app.hub.modelStore!.model.types[1]!.metrics.loc === next.types[1]!.metrics.loc);
    await settled(s.app);
    await pause(200);
    expect(answersTo(s.v, id)).toHaveLength(1);
    const a = answersTo(s.v, id)[0]!;
    // Whichever way it went, nothing runs, and the state agrees with the answer.
    expect(s.app.hub.status.resurvey?.running).toBeUndefined();
    if (a.type === "resurveyed") {
      expect(s.app.hub.status.resurvey?.undo).toBeDefined();
      expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
    } else {
      expect(a).toMatchObject({ code: "busy" });
      expect(s.app.hub.status.resurvey?.undo).toBeUndefined();
      // Asked again it works.
      expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    }
  });
});

describe("attack 2: two resurveys at once", () => {
  for (const worker of [false, true]) {
    it(`same tick (${worker ? "worker" : "main thread"}): one resurveyed, one busy; third fresh; backup is the original`, { timeout: 90_000 }, async () => {
      const model = sample(worker ? 1500 : 400);
      const strip = stripPlan(model);
      const s = await serve(model, { plan: strip, ...(worker ? { buildWorker: 0 } : {}) });
      const a = send(s.v, "resurvey");
      const b = send(s.v, "resurvey");
      const ra = await answer(s.v, a);
      const rb = await answer(s.v, b);
      const kinds = [ra.type === "resurveyed" ? "ok" : (ra as { code: string }).code, rb.type === "resurveyed" ? "ok" : (rb as { code: string }).code].sort();
      expect(kinds).toEqual(["busy", "ok"]);
      await settled(s.app);
      expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
      expect(await ask(s.v, "resurvey")).toMatchObject({ type: "error", code: "fresh" });
      expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
      const meta = JSON.parse(readFileSync(backupPathsFor(s.planFile).meta, "utf8"));
      expect(meta.resurvey.kind).toBe("resurvey");
      await pause(200);
      expect(answersTo(s.v, a)).toHaveLength(1);
      expect(answersTo(s.v, b)).toHaveLength(1);
    });
  }
});

describe("attack 3: undo after a new analysis", () => {
  it("3a a new analysis that changes the plan (a new type): undo is refused, the backup stays", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip });
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    const next = structuredClone(model);
    const proto = next.types.find((t) => t.kind === "class" && !t.outer && !/Test/.test(t.project))!;
    next.types.push({ ...structuredClone(proto), id: `${proto.id}Extra`, name: `${proto.name}Extra`, qualifiedName: `${proto.qualifiedName}Extra` });
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types.length === next.types.length);
    await settled(s.app);
    const r = await ask(s.v, "resurveyUndo");
    expect(r.type).toBe("error");
    expect(["stale", "nothing-to-undo"]).toContain((r as { code: string }).code);
    expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
  });

  it("3b a new analysis that keeps the plan: undo, if offered, restores the old plan for the new analysis", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip });
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    const freshPlan = planText(s.app.hub.modelStore!.plan);
    const next = bumped(model, 5, 1);
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types[5]!.metrics.loc === next.types[5]!.metrics.loc);
    await settled(s.app);
    const kept = planText(s.app.hub.modelStore!.plan) === freshPlan;
    const r = await ask(s.v, "resurveyUndo");
    if (kept) {
      expect(r).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
      expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(lotsOf(buildCity(next, { plan: strip }).city));
      await s.app.plansWritten();
      expect(planText(readPlan(s.planFile))).toBe(planText(strip));
    } else {
      expect(r.type).toBe("error");
    }
  });
});

describe("attack 4: undo right after, and undo during", () => {
  it("4a worker: resurvey then undo at once restores the old city and the plan file", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    const before = lotsOf(s.app.hub.modelStore!.city);
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    expect(await ask(s.v, "resurveyUndo")).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
    await settled(s.app);
    expect(lotsOf(s.app.hub.modelStore!.city)).toEqual(before);
    expect(planText(readPlan(s.planFile))).toBe(planText(strip));
    expect(existsSync(backupPathsFor(s.planFile).plan)).toBe(false);
    expect(existsSync(backupPathsFor(s.planFile).meta)).toBe(false);
  });

  it("4b worker: undo while the resurvey runs is busy, and so is one in the same tick", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    const a = send(s.v, "resurvey");
    const same = send(s.v, "resurveyUndo");
    expect(await answer(s.v, same)).toMatchObject({ type: "error", code: "busy" });
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey");
    expect(await ask(s.v, "resurveyUndo")).toMatchObject({ type: "error", code: "busy" });
    expect(await answer(s.v, a)).toMatchObject({ type: "resurveyed" });
  });

  it("4c worker: resurvey sent while the undo runs is busy; after undo resurvey works again", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    const u = send(s.v, "resurveyUndo");
    const r = send(s.v, "resurvey");
    expect(await answer(s.v, r)).toMatchObject({ type: "error", code: "busy" });
    expect(await answer(s.v, u)).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
    await settled(s.app);
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
  });
});

describe("attack 5: zoning and the build mode during a resurvey", () => {
  it("5a worker: zoning set while the resurvey builds; one answer, the zoning reaches the city, nothing stuck", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    const target = model.types.find((t) => t.kind === "class" && !/Test/.test(t.project))!.id;
    const id = send(s.v, "resurvey");
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey" && s.app.hub.status.state === "loading");
    s.app.zone([{ target, form: "post" }], { by: "user" });
    await answer(s.v, id);
    await settled(s.app);
    await waitFor(() => s.app.hub.modelStore!.zoning?.layout.types?.get(target) !== undefined);
    await settled(s.app);
    await pause(200);
    expect(answersTo(s.v, id)).toHaveLength(1);
    expect(s.app.hub.status.resurvey?.running).toBeUndefined();
    // Report: is the undo still offered after the zoning re-layout?
  });

  it("5b main thread: a pending re-layout (build-mode zoning) before the resurvey is folded into it", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const s = await serve(model, { plan: stripPlan(model) });
    const target = model.types.find((t) => t.kind === "class" && !/Test/.test(t.project))!.id;
    // The re-layout of the zoning waits `USER_RELAYOUT_DELAY_MS` (50 ms) after the answer. On a busy machine that
    // timer ran out before the resurvey arrived, and the case was another one (two cities). The first re-layout the
    // zoning asks for is held until the resurvey takes it over; any later one runs as usual.
    const loader = (s.app as unknown as { loader: { scheduleRelayout(delayMs?: number): void; relayoutTimer: unknown } }).loader;
    const schedule = loader.scheduleRelayout.bind(loader);
    let held = false;
    loader.scheduleRelayout = (delayMs?: number) => {
      if (held) return schedule(delayMs);
      held = true;
      schedule(600_000);
    };
    const z = await s.v.request({ type: "zoning.set", requestId: "z1", changes: [{ target, form: "post" }] } as never);
    expect(z.type).toBe("zoning");
    expect(held).toBe(true);
    expect(loader.relayoutTimer).not.toBeNull();
    const cities = s.v.messages.filter((m) => m.type === "city").length;
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    // Taken over: the timer is gone, it never lays the city out a second time.
    expect(loader.relayoutTimer).toBeNull();
    await pause(1500);
    await settled(s.app);
    expect(s.app.hub.modelStore!.zoning?.layout.types?.get(target)).toBeDefined();
    // One city for the resurvey, no extra one from the timer that was pending.
    expect(s.v.messages.filter((m) => m.type === "city").length).toBe(cities + 1);
    expect(s.app.hub.status.resurvey?.undo).toBeDefined();
  });

  it("5c main thread: app.zone right after the request (during the backup copy): one answer, state consistent", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const s = await serve(model, { plan: stripPlan(model) });
    const target = model.types.find((t) => t.kind === "class" && !/Test/.test(t.project))!.id;
    const id = send(s.v, "resurvey");
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey", 5000).catch(() => {});
    s.app.zone([{ target, form: "post" }], { by: "user" });
    const a = await answer(s.v, id);
    await settled(s.app);
    await pause(200);
    expect(answersTo(s.v, id)).toHaveLength(1);
    expect(s.app.hub.status.resurvey?.running).toBeUndefined();
    expect(s.app.hub.modelStore!.zoning?.layout.types?.get(target)).toBeDefined();
  });

  it("5d worker: lots.swap, lots.move and lots.free during the resurvey are busy", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    const ids = s.app.hub.modelStore!.model.types.map((t) => t.id);
    const id = send(s.v, "resurvey");
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey");
    expect(await s.v.request({ type: "lots.swap", requestId: "s1", a: ids[0]!, b: ids[1]! } as never)).toMatchObject({ type: "error", code: "busy" });
    expect(await s.v.request({ type: "lots.move", requestId: "s2", id: ids[0]!, x: 1, z: 1 } as never)).toMatchObject({ type: "error", code: "busy" });
    expect(await s.v.request({ type: "lots.free", requestId: "s3", id: ids[0]! } as never)).toMatchObject({ type: "error", code: "busy" });
    expect(await answer(s.v, id)).toMatchObject({ type: "resurveyed" });
  });
});

describe("attack 6: close during a resurvey", () => {
  it("6a worker: close while the city is laid out; restart sees the old plan (no undo) or the new one (undo)", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    send(s.v, "resurvey");
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey" && s.app.hub.status.state === "loading");
    await s.app.close();
    s.v.close();
    const onDisk = planText(readPlan(s.planFile));
    const fresh = planText(buildCity(model).plan);
    expect([planText(strip), fresh]).toContain(onDisk);
    const again = await serve(model, { dir: s.dir, buildWorker: 0 });
    if (onDisk === planText(strip)) {
      expect(again.app.hub.status.resurvey?.undo).toBeUndefined();
      expect(lotsOf(again.app.hub.modelStore!.city)).toEqual(lotsOf(buildCity(model, { plan: strip }).city));
      // A resurvey works after the restart.
      expect(await ask(again.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    } else {
      expect(again.app.hub.status.resurvey?.undo).toBeDefined();
    }
  });

  it("6b main thread: close in the same tick as the request (during the backup copy)", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip });
    send(s.v, "resurvey");
    // Let the message arrive, then close at once.
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey", 5000).catch(() => {});
    await s.app.close();
    s.v.close();
    await pause(100);
    const onDisk = planText(readPlan(s.planFile));
    expect([planText(strip), planText(buildCity(model).plan)]).toContain(onDisk);
    const again = await serve(model, { dir: s.dir });
    const undo = again.app.hub.status.resurvey?.undo;
    expect(undo !== undefined).toBe(onDisk !== planText(strip));
  });

  it("6c worker: close while the undo runs; restart is consistent", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip, buildWorker: 0 });
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    await s.app.plansWritten();
    send(s.v, "resurveyUndo");
    await waitFor(() => s.app.hub.status.resurvey?.running === "undo");
    await s.app.close();
    s.v.close();
    // Undo writes the old plan before it lays the city out: after the restart the old city shows, and no undo is offered.
    expect(planText(readPlan(s.planFile))).toBe(planText(strip));
    const again = await serve(model, { dir: s.dir, buildWorker: 0 });
    expect(lotsOf(again.app.hub.modelStore!.city)).toEqual(lotsOf(buildCity(model, { plan: strip }).city));
    expect(again.app.hub.status.resurvey?.undo).toBeUndefined();
  });
});

describe("attack 7: the window goes away", () => {
  it("7a worker: the view closes before the answer; no throw, the server ends the resurvey and another view sees undo", { timeout: 90_000 }, async () => {
    const model = sample(1500);
    const s = await serve(model, { plan: stripPlan(model), buildWorker: 0 });
    send(s.v, "resurvey");
    await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey");
    s.v.close();
    await settled(s.app);
    expect(s.app.hub.status.resurvey?.undo).toBeDefined();
    const v2 = await FakeView.connect(s.url, {}, { resurvey: true });
    cleanup.push(() => v2.close());
    expect(await ask(v2, "resurveyUndo")).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
  });

  it("7b main thread: the view closes in the same tick as the request", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const s = await serve(model, { plan: stripPlan(model) });
    send(s.v, "resurvey");
    s.v.ws.terminate();
    await pause(300);
    await settled(s.app);
    expect(s.app.hub.status.state).toBe("ready");
  });
});

describe("attack 8: the chronicle hears no analysis", () => {
  for (const worker of [false, true]) {
    it(`resurvey and undo (${worker ? "worker" : "main thread"})`, { timeout: 90_000 }, async () => {
      const model = sample(worker ? 1500 : 400);
      const s = await serve(model, { plan: stripPlan(model), chronicle: { delayMs: 10 }, ...(worker ? { buildWorker: 0 } : {}) });
      const analysis = vi.spyOn(s.app.chronicle!, "analysis");
      expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
      await settled(s.app);
      expect(await ask(s.v, "resurveyUndo")).toMatchObject({ type: "resurveyed" });
      await settled(s.app);
      // A refused one too.
      await ask(s.v, "resurveyUndo");
      await pause(200);
      expect(analysis).not.toHaveBeenCalled();
    });
  }
});

describe("extra attacks", () => {
  it("E1 main thread: undo survives a restart (plan hash written without the worker's text)", { timeout: 60_000 }, async () => {
    const model = sample(400);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip });
    const before = lotsOf(s.app.hub.modelStore!.city);
    const done = (await ask(s.v, "resurvey")) as Extract<ServerMessage, { type: "resurveyed" }>;
    await s.app.plansWritten();
    await s.app.close();
    s.v.close();
    const again = await serve(model, { dir: s.dir });
    expect(again.app.hub.status.resurvey?.undo).toEqual(done.resurvey);
    expect(await ask(again.v, "resurveyUndo")).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
    expect(lotsOf(again.app.hub.modelStore!.city)).toEqual(before);
  });

  it("E2 worker: a rename during the resurvey; undo after a restart gives the same city as undo without one", { timeout: 120_000 }, async () => {
    const model = sample(1500);
    const strip = stripPlan(model);
    const t = model.types.find((x) => x.kind === "class" && !x.outer && !/Test/.test(x.project) && model.members!.filter((m) => m.type === x.id).length >= 3)!;
    const renamed = `${t.qualifiedName}Renamed`;
    const newId = t.id.replace(t.qualifiedName, renamed);
    const next = JSON.parse(JSON.stringify(model).split(t.id).join(newId)) as Model;
    const row = next.types.find((x) => x.id === newId)!;
    row.name = `${t.name}Renamed`;
    row.qualifiedName = renamed;
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();

    const run = async (restart: boolean) => {
      const s = await serve(model, { plan: strip, buildWorker: 0 });
      const id = send(s.v, "resurvey");
      await waitFor(() => s.app.hub.status.resurvey?.running === "resurvey");
      s.write(next);
      expect(await answer(s.v, id)).toMatchObject({ type: "resurveyed" });
      await settled(s.app);
      const backup = readPlan(backupPathsFor(s.planFile).plan)!;
      expect([backup.ids.includes(t.id), backup.ids.includes(newId)]).toEqual([false, true]);
      let v = s.v;
      let app = s.app;
      if (restart) {
        await s.app.close();
        s.v.close();
        const again = await serve(next, { dir: s.dir, buildWorker: 0 });
        v = again.v;
        app = again.app;
      }
      expect(await ask(v, "resurveyUndo")).toMatchObject({ type: "resurveyed", resurvey: { kind: "undo" } });
      await settled(app);
      const lots = lotsOf(app.hub.modelStore!.city);
      return lots.get(newId);
    };
    const live = await run(false);
    const restarted = await run(true);
    expect(live).toBeDefined();
    expect(restarted).toBe(live);
  });

  it("E3 a second resurvey after the undo lapsed replaces the backup with the plan before it", { timeout: 60_000 }, async () => {
    const model = sample(300);
    const strip = stripPlan(model);
    const s = await serve(model, { plan: strip });
    expect(await ask(s.v, "resurvey")).toMatchObject({ type: "resurveyed" });
    // The undo lapses through a swap-free change: a new analysis adding a type.
    const next = structuredClone(model);
    const proto = next.types.find((x) => x.kind === "class" && !x.outer && !/Test/.test(x.project))!;
    next.types.push({ ...structuredClone(proto), id: `${proto.id}Extra`, name: `${proto.name}Extra`, qualifiedName: `${proto.qualifiedName}Extra` });
    next.source.analyzedAt = new Date(Date.now() + 60_000).toISOString();
    s.write(next);
    await waitFor(() => s.app.hub.modelStore!.model.types.length === next.types.length);
    await settled(s.app);
    expect(planText(readPlan(backupPathsFor(s.planFile).plan))).toBe(planText(strip));
    const plan = s.app.hub.modelStore!.plan;
    const r = await ask(s.v, "resurvey");
    const backupNow = planText(readPlan(backupPathsFor(s.planFile).plan));
    expect(r.type).toBe("resurveyed");
    if ((r as Extract<ServerMessage, { type: "resurveyed" }>).resurvey.moved > 0) {
      // Something moved: the backup is the plan before this resurvey, with its meta.
      expect(backupNow).toBe(planText(plan));
      expect(existsSync(backupPathsFor(s.planFile).meta)).toBe(true);
    } else {
      // Nothing moved (the new type found its fresh place): no backup of it, the one of the first stays.
      expect(backupNow).toBe(planText(strip));
    }
    expect(existsSync(`${backupPathsFor(s.planFile).plan}.pending`)).toBe(false);
  });
});

