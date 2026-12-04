/**
 * Server III: the layer direction per solution (set by the user, kept in the home, judged with in
 * the model worker, named by `look`), the way in the status, a resurvey that would move nothing is always `fresh`,
 * `/health` names who answers, and `codecivitas_open` names a window of the user on the same solution.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  architectureKnown,
  architectureOf,
  buildCity,
  type Model,
  type ServerMessage,
  type ViewMessage,
} from "@codecivitas/core";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { architectureLook, layersLook, lensShowLine } from "../src/lens-look.js";
import { planPathFor, writePlan } from "../src/plans.js";
import { lockKeyOf } from "../src/running.js";
import { settingsPathFor } from "../src/settings.js";
import { ModelStore } from "../src/store.js";
import { makeModel } from "../../core/test/model-builder.js";
import { FakeView } from "./fixtures.js";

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

/** One project with Presentation, Application, Domain and Infrastructure that depend on each other every way. */
function layered(): Model {
  const m = makeModel(
    [{ name: "App" }],
    [
      { project: "App", ns: "App.Pages", name: "Page" },
      { project: "App", ns: "App.UseCases", name: "UseCase" },
      { project: "App", ns: "App.Model", name: "Entity" },
      { project: "App", ns: "App.Data", name: "Store" },
    ],
    [
      ["App|App.Pages.Page", "App|App.UseCases.UseCase", "use", 1],
      ["App|App.UseCases.UseCase", "App|App.Data.Store", "use", 2],
      ["App|App.Data.Store", "App|App.UseCases.UseCase", "use", 1],
      ["App|App.Data.Store", "App|App.Model.Entity", "use", 3],
      ["App|App.Model.Entity", "App|App.Pages.Page", "use", 1],
    ],
  );
  const layer = ["Presentation", "Application", "Domain", "Infrastructure"];
  m.types.forEach((t, i) => (t.layer = { value: layer[i]!, source: "fact" }));
  return m;
}

async function serve(model: Model, options: Partial<ServerOptions> & { dir?: string; resurvey?: boolean } = {}) {
  const { dir: given, resurvey = true, ...rest } = options;
  const dir = given ?? mkdtempSync(join(tmpdir(), "codecivitas-iii-"));
  const path = join(dir, "app.model.json");
  const home = join(dir, "home");
  if (!given) writeFileSync(path, JSON.stringify(model));
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: false, ...rest });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url, {}, { resurvey });
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  return { dir, path, home, app, v };
}

let asked = 0;
async function ask(v: FakeView, m: Record<string, unknown> & { type: string }, answers: ServerMessage["type"][]): Promise<ServerMessage> {
  const requestId = `q${++asked}`;
  const waits = answers.map((t) => v.next(t, (x) => (x as { requestId?: string }).requestId === requestId, 20_000).catch(() => null));
  v.send({ ...m, requestId } as ViewMessage);
  const first = await Promise.race(waits);
  if (!first) throw new Error(`no answer to ${m.type}`);
  return first;
}

describe("the layer direction in look", () => {
  it("names the direction set, and with auto that Infrastructure has none and how many relations that leaves", () => {
    const store = new ModelStore(layered(), null);
    const label = (id: string) => store.label(id);
    const auto = architectureLook(store.city, [], label);
    expect(auto.find((l) => l.startsWith("Layer direction"))).toBe(
      "Layer direction: auto: Infrastructure has no direction to Application or Domain because none is set for this solution (layered and clean architectures disagree there), so 2 relations between them count neither way; the user can set clean or classic in the window.",
    );
    const clean = architectureLook(store.city, [], label, "clean");
    expect(clean.find((l) => l.startsWith("Against the layers"))).toMatch(/: 2 relations \(2 certain\): /);
    expect(clean.find((l) => l.startsWith("Layer direction"))).toMatch(/^Layer direction: clean \(set by the user\): Infrastructure is the outer ring/);
    const classic = architectureLook(store.city, [], label, "classic");
    expect(classic.find((l) => l.startsWith("Against the layers"))).toMatch(/: 3 relations \(3 certain\): .*Infrastructure → /);
    expect(layersLook(store.city, "layer", label, "classic").at(-1)).toMatch(/^Layer direction: classic \(set by the user\)/);
    expect(layersLook(store.city, "layer", label).at(-1)).toMatch(/^Layer direction: auto: Infrastructure has no direction to Application or Domain because none is set/);
    // Without both layers auto says nothing; role says nothing either.
    expect(layersLook(store.city, "role", label).some((l) => l.startsWith("Layer direction"))).toBe(false);
    expect(lensShowLine(store.city, { lens: "architecture" }, ["architecture"], null, "classic")).toMatch(/^Architecture: .*3 relations against the layers/);
    // auto is as before: the lines without the new sentence are those of architectureOf without a direction.
    expect(architectureOf(store.city)!.layerTotals.relations).toBe(1);
  });
});

describe("the layer direction from the window", () => {
  it("is kept per solution, sent with the status, judged with in the worker, and outlasts a restart", { timeout: 60_000 }, async () => {
    const { app, v, home, dir } = await serve(layered(), { compareWorker: 0 });
    expect(app.hub.status.layerStyle).toBe("auto");
    const bad = await ask(v, { type: "layerStyle", style: "onion" }, ["error"]);
    expect(bad).toMatchObject({ type: "error", code: "invalid" });
    const status = v.next("model.status", (m) => m.status.layerStyle === "clean");
    v.send({ type: "layerStyle", style: "clean" } as ViewMessage);
    await status;
    expect(app.layerStyle).toBe("clean");
    const city = app.hub.modelStore!.city;
    await waitFor(() => architectureKnown(city, "clean"));
    expect(architectureOf(city, undefined, "clean")!.layerTotals.relations).toBe(2);
    // classic finds other breaches than clean: the setting arrives.
    const classic = v.next("model.status", (m) => m.status.layerStyle === "classic");
    v.send({ type: "layerStyle", style: "classic" } as ViewMessage);
    await classic;
    await waitFor(() => architectureKnown(city, "classic"));
    expect(architectureOf(city, undefined, "classic")!.layerTotals.relations).toBe(3);
    await app.close();
    // A new server on the same home and file: the direction is still there.
    const again = await serve(layered(), { dir });
    expect(again.app.layerStyle).toBe("classic");
    expect(again.app.hub.status.layerStyle).toBe("classic");
    expect(settingsPathFor(home, join(dir, "app.model.json"))).toContain(join(home, "settings"));
  });

  it("is refused without a model", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-iii-"));
    const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, sources: false, chronicle: false });
    cleanup.push(() => app.close());
    await app.endpoint.start();
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const answer = await ask(v, { type: "layerStyle", style: "clean" }, ["error"]);
    expect(answer).toMatchObject({ code: "no-model" });
  });
});

describe("the way in the status", () => {
  it("is agent on way 1 (waiting for the agent's export), provider on way 2, absent for a model file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-iii-"));
    const sln = join(dir, "Shop.sln");
    writeFileSync(sln, "Microsoft Visual Studio Solution File, Format Version 12.00\n");
    const one = new CodeCivitasServer({ home: join(dir, "home1"), openBrowser: false, sources: false, chronicle: false });
    cleanup.push(() => one.close());
    const r1 = await one.open(sln);
    expect(r1.status.state).toBe("waiting");
    expect(one.hub.status.way).toBe("agent");
    const two = new CodeCivitasServer({
      home: join(dir, "home2"),
      openBrowser: false,
      sources: false,
      chronicle: false,
      modelProvider: () => Promise.resolve({ exportModel: () => new Promise<never>(() => {}), close: async () => {} }),
    });
    cleanup.push(() => two.close());
    await two.open(sln);
    await waitFor(() => two.hub.status.way !== undefined);
    expect(two.hub.status.way).toBe("provider");
    const { app } = await serve(layered());
    expect(app.hub.status.way).toBeUndefined();
  });
});

describe("a resurvey that would move nothing", () => {
  it("is refused as fresh on a city laid out without a plan, and the status says so before", { timeout: 60_000 }, async () => {
    const { app, v } = await serve(layered());
    await waitFor(() => app.hub.status.resurvey?.fresh === true);
    const answer = await ask(v, { type: "resurvey" }, ["resurveyed", "error"]);
    expect(answer).toMatchObject({ type: "error", code: "fresh" });
  });

  it("is fresh on a plan a fresh layout would make (measured in the model worker), and after a layout that moved nothing", { timeout: 60_000 }, async () => {
    const model = layered();
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-iii-"));
    const path = join(dir, "app.model.json");
    writeFileSync(path, JSON.stringify(model));
    // The plan of a fresh layout is on disk already: the city stands on it, and nothing would move.
    const home = join(dir, "home");
    mkdirSync(join(home, "plans"), { recursive: true });
    writePlan(planPathFor(home, path), buildCity(model).plan);
    const logs: string[] = [];
    const { app, v } = await serve(model, { dir, compareWorker: 0, log: (l) => logs.push(l) });
    expect(app.hub.modelStore!.layout.planUsed).toBe(true);
    await waitFor(() => app.hub.status.resurvey?.fresh === true);
    expect(logs.some((l) => l.startsWith("fresh layout measured in the model worker"))).toBe(true);
    expect(await ask(v, { type: "resurvey" }, ["resurveyed", "error"])).toMatchObject({ type: "error", code: "fresh" });
  });

  it("answers fresh, not resurveyed with nothing moved, when it was not measured", { timeout: 60_000 }, async () => {
    const model = layered();
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-iii-"));
    const path = join(dir, "app.model.json");
    writeFileSync(path, JSON.stringify(model));
    const home = join(dir, "home");
    mkdirSync(join(home, "plans"), { recursive: true });
    writePlan(planPathFor(home, path), buildCity(model).plan);
    // No worker, and no measure (a window without the button is not measured for): the layout itself finds it.
    const { app, v } = await serve(model, { dir, compareWorker: false, resurvey: false });
    expect(app.hub.status.resurvey?.fresh).toBeUndefined();
    expect(await ask(v, { type: "resurvey" }, ["resurveyed", "error"])).toMatchObject({ type: "error", code: "fresh" });
    expect(app.hub.status.resurvey?.undo).toBeUndefined();
  });
});

describe("/health", () => {
  const health = (port: number) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      get({ host: "127.0.0.1", port, path: "/health", agent: false }, (res) => {
        let body = "";
        res.on("data", (d: Buffer) => (body += d.toString()));
        res.on("end", () => resolve(JSON.parse(body) as Record<string, unknown>));
      }).on("error", reject);
    });

  it("says who answers, without the token: the instance given, else one of its own", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-iii-"));
    const a = new CodeCivitasServer({ home: join(dir, "h"), openBrowser: false, sources: false, chronicle: false, instance: "lock-a_1" });
    const b = new CodeCivitasServer({ home: join(dir, "h"), openBrowser: false, sources: false, chronicle: false, instance: "../bad" });
    cleanup.push(() => a.close(), () => b.close());
    await a.endpoint.start();
    await b.endpoint.start();
    const port = (app: CodeCivitasServer) => Number(new URL(app.url).port);
    expect(await health(port(a))).toEqual({ ok: true, app: "codecivitas", instance: "lock-a_1" });
    const hb = await health(port(b));
    expect(hb.instance).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(hb.instance).toBe(b.instance);
    expect(hb).not.toHaveProperty("protocol");
  });
});

describe("codecivitas_open and a window of the user", () => {
  it("names the window the command line started on the same file, not the agent's own lock", async () => {
    const { app, path, home } = await serve(layered());
    expect(app.userWindowLine(path)).toBeNull();
    mkdirSync(join(home, "running"), { recursive: true });
    const lock = join(home, "running", `${lockKeyOf(path)}.json`);
    // The parent of the test runner stands for a window that runs.
    writeFileSync(lock, JSON.stringify({ lock: 1, pid: process.ppid, port: 4831, state: "ready", role: "window", instance: "w", startedAt: "", version: "0" }));
    expect(app.userWindowLine(path)).toBe(
      `The user already has a CodeCivitas window on this solution, started from the command line (http://localhost:4831, process ${process.ppid}); you steer only the window above, so ask the user to look there (both keep the same plans and notes).`,
    );
    writeFileSync(lock, JSON.stringify({ lock: 1, pid: process.ppid, port: 4831, state: "ready", role: "agent", instance: "w", startedAt: "", version: "0" }));
    expect(app.userWindowLine(path)).toBeNull();
    writeFileSync(lock, JSON.stringify({ lock: 1, pid: 999999999, port: 4831, state: "ready", role: "window", instance: "w", startedAt: "", version: "0" }));
    expect(app.userWindowLine(path)).toBeNull();
  });
});
