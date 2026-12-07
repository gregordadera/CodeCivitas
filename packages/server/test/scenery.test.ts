/**
 * The landscape of a solution (its scenery): kept with the settings of the solution, named in the status, taken from
 * the window, told to the agent in `look`, and never a reason for a layout.
 */

import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, type Model, type ServerMessage, type ViewMessage } from "@codecivitas/core";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { landscapeLook } from "../src/landscape-look.js";
import { planPathFor } from "../src/plans.js";
import { sceneryRequest, type ScenerySettings } from "../src/scenery-setting.js";
import { SETTINGS_SCHEMA, settingsPathFor, SolutionSettings } from "../src/settings.js";
import { makeModel, type ProjectSpec } from "../../core/test/model-builder.js";
import { FakeView } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const projects: ProjectSpec[] = [
  { name: "App", folder: "apps" },
  { name: "Web", folder: "apps" },
  { name: "Lib", folder: "libs" },
];
function model(): Model {
  const ref = (p: string) => `${p}|${p}.Main`;
  return makeModel(
    projects,
    projects.map((p) => ({ project: p.name, ns: p.name, name: "Main", members: 8 })),
    [
      [ref("Web"), ref("App"), "call", 40],
      [ref("App"), ref("Lib"), "call", 120],
    ],
  );
}

async function serve(options: Partial<ServerOptions> & { dir?: string } = {}) {
  const { dir: given, ...rest } = options;
  const dir = given ?? mkdtempSync(join(tmpdir(), "codecivitas-scenery-"));
  const path = join(dir, "app.model.json");
  const home = join(dir, "home");
  if (!given) writeFileSync(path, JSON.stringify(model()));
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 20, sources: false, chronicle: false, ...rest });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  return { dir, path, home, app, v };
}

let asked = 0;
async function ask(v: FakeView, m: Record<string, unknown> & { type: string }, answers: ServerMessage["type"][]): Promise<ServerMessage> {
  const requestId = `s${++asked}`;
  const waits = answers.map((t) => v.next(t, (x) => (x as { requestId?: string }).requestId === requestId, 20_000).catch(() => null));
  v.send({ ...m, requestId } as ViewMessage);
  const first = await Promise.race(waits);
  if (!first) throw new Error(`no answer to ${m.type}`);
  return first;
}

describe("the scenery in the settings of a solution", () => {
  it("is none until somebody chose, is kept beside the other settings, and an unknown value counts as none", () => {
    const home = mkdtempSync(join(tmpdir(), "codecivitas-scenery-"));
    const solution = join(home, "Shop.sln");
    const settings = SolutionSettings.open(home, solution);
    expect(settings.scenery).toBeNull();
    expect(settings.setLayerStyle("clean")).toBe(true);
    expect(settings.setScenery("winter")).toBe(true);
    expect(settings.setScenery("winter")).toBe(false);
    expect(settings.scenery).toBe("winter");
    // The other settings stay, and another process reads the same.
    const file = JSON.parse(readFileSync(settingsPathFor(home, solution), "utf8"));
    expect(file).toMatchObject({ schema: SETTINGS_SCHEMA, layerStyle: "clean", scenery: "winter" });
    expect(SolutionSettings.open(home, solution).scenery).toBe("winter");
    // A scenery of a later version, or a broken value: none, so the default shows.
    writeFileSync(settingsPathFor(home, solution), JSON.stringify({ ...file, scenery: "moon" }));
    expect(SolutionSettings.open(home, solution).scenery).toBeNull();
    expect(SolutionSettings.open(home, solution).layerStyle).toBe("clean");
  });

  it("reads settings written before there was a scenery: none, and nothing else changes", () => {
    const home = mkdtempSync(join(tmpdir(), "codecivitas-scenery-"));
    const solution = join(home, "Old.sln");
    const path = settingsPathFor(home, solution);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ schema: SETTINGS_SCHEMA, solution, layerStyle: "classic" }));
    const settings = SolutionSettings.open(home, solution);
    expect(settings.scenery).toBeNull();
    expect(settings.layerStyle).toBe("classic");
  });
});

describe("the request for a scenery", () => {
  const host = (settings: ScenerySettings | null) => {
    const sent: ServerMessage[] = [];
    let published = 0;
    return { sent, published: () => published, host: { settings: () => settings, publish: () => void published++ }, reply: (m: ServerMessage) => void sent.push(m) };
  };

  it("refuses what is no scenery, and a choice while nothing is shown", () => {
    const kept: ScenerySettings = { scenery: null, setScenery: () => true };
    const a = host(kept);
    sceneryRequest(a.host, { requestId: "r1", scenery: "desert" }, a.reply);
    expect(a.sent).toEqual([{ type: "error", requestId: "r1", code: "invalid", message: "The landscape is one of: woodland, winter, south." }]);
    expect(a.published()).toBe(0);
    const b = host(null);
    sceneryRequest(b.host, { scenery: "winter" }, b.reply);
    expect(b.sent).toMatchObject([{ type: "error", code: "no-model" }]);
  });

  it("keeps the scenery and publishes the status, also when it was that already; says when it cannot be written", () => {
    let now: string | null = null;
    const kept: ScenerySettings = {
      get scenery() {
        return now as ScenerySettings["scenery"];
      },
      setScenery(s) {
        const changed = now !== s;
        now = s;
        return changed;
      },
    };
    const a = host(kept);
    sceneryRequest(a.host, { scenery: "south" }, a.reply);
    sceneryRequest(a.host, { scenery: "south" }, a.reply);
    expect(now).toBe("south");
    expect(a.sent).toEqual([]);
    expect(a.published()).toBe(2);
    const b = host({ scenery: null, setScenery: () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); } });
    sceneryRequest(b.host, { requestId: "r2", scenery: "winter" }, b.reply);
    expect(b.sent).toMatchObject([{ type: "error", requestId: "r2", code: "failed" }]);
    expect(b.published()).toBe(0);
  });
});

describe("the scenery from the window", () => {
  it("is absent until chosen, kept per solution, sent with the status, and outlasts a restart", { timeout: 60_000 }, async () => {
    const { app, v, home, dir } = await serve();
    // Nobody chose: the status names none, so a window shows the default and may offer the choice.
    expect(app.hub.status.state).toBe("ready");
    expect(app.hub.status.scenery).toBeUndefined();
    const bad = await ask(v, { type: "scenery", scenery: "desert" }, ["error"]);
    expect(bad).toMatchObject({ type: "error", code: "invalid" });
    const winter = v.next("model.status", (m) => m.status.scenery === "winter");
    v.send({ type: "scenery", scenery: "winter" } as ViewMessage);
    await winter;
    expect(app.hub.status.scenery).toBe("winter");
    expect(JSON.parse(readFileSync(settingsPathFor(home, app.hub.modelStore!.solutionKey), "utf8")).scenery).toBe("winter");
    // A second window of the same solution is told at once, before its city.
    const second = await FakeView.connect(app.url);
    cleanup.push(() => second.close());
    await second.next("city", (m) => m.city.stage === "full");
    const firstStatus = second.messages.findIndex((m) => m.type === "model.status");
    expect(second.messages[firstStatus]).toMatchObject({ status: { scenery: "winter" } });
    expect(firstStatus).toBeLessThan(second.messages.findIndex((m) => m.type === "city"));
    await app.close();
    // A new server on the same home and file: the scenery is still there.
    const again = await serve({ dir });
    expect(again.app.hub.status.scenery).toBe("winter");
  });

  it("changes the picture only: no city is sent, the city and its plan stay as they are", { timeout: 60_000 }, async () => {
    const { app, v, home, path } = await serve();
    const store = app.hub.modelStore!;
    const city = store.city;
    const plan = store.plan;
    const planFile = planPathFor(home, path);
    const before = { bytes: readFileSync(planFile, "utf8"), at: statSync(planFile).mtimeMs };
    const cities = () => v.messages.filter((m) => m.type === "city").length;
    const sent = cities();
    for (const scenery of ["winter", "woodland"]) {
      const status = v.next("model.status", (m) => m.status.scenery === scenery);
      v.send({ type: "scenery", scenery } as ViewMessage);
      await status;
    }
    await app.citySettled();
    expect(cities()).toBe(sent);
    // The agent reads the land in the words of the scenery that shows, and the default as it always read.
    expect((await app.look()).text).toContain("Landscape: forest around 3 cities");
    const south = v.next("model.status", (m) => m.status.scenery === "south");
    v.send({ type: "scenery", scenery: "south" } as ViewMessage);
    await south;
    expect((await app.look()).text).toContain(`Landscape "South" (the user's choice; the borders mean the same in every landscape): olive grove around 3 cities`);
    expect(cities()).toBe(sent);
    expect(app.hub.modelStore).toBe(store);
    expect(app.hub.modelStore!.city).toBe(city);
    expect(app.hub.modelStore!.plan).toBe(plan);
    expect(readFileSync(planFile, "utf8")).toBe(before.bytes);
    expect(statSync(planFile).mtimeMs).toBe(before.at);
    expect(before.bytes).not.toContain("scenery");
  });

  it("is refused without a model", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-scenery-"));
    const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, sources: false, chronicle: false });
    cleanup.push(() => app.close());
    await app.endpoint.start();
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const answer = await ask(v, { type: "scenery", scenery: "winter" }, ["error"]);
    expect(answer).toMatchObject({ code: "no-model" });
  });
});

describe("look about the landscape in a scenery", () => {
  it("names the borders as the window shows them, and says that they mean the same", () => {
    const { city } = buildCity(model());
    const plain = landscapeLook(city);
    expect(plain[0]).toBe("Landscape: forest around 3 cities, water around 2 folders, mountains on three sides, coast in the south.");
    expect(landscapeLook(city, "woodland")).toEqual(plain);
    const winter = landscapeLook(city, "winter");
    expect(winter[0]).toBe(
      'Landscape "Winter" (the user\'s choice; the borders mean the same in every landscape): pine forest around 3 cities, icy water around 2 folders, snow mountains on three sides, icy coast in the south.',
    );
    expect(landscapeLook(city, "south")[0]).toBe(
      'Landscape "South" (the user\'s choice; the borders mean the same in every landscape): olive grove around 3 cities, water around 2 folders, limestone mountains on three sides, rocky coast in the south.',
    );
    // The crossings are counted and named the same in every scenery.
    expect(winter.slice(1)).toEqual(plain.slice(1));
  });
});
