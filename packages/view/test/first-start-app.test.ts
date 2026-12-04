import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCity, encodeCity, layoutSite, NodeKind, PROTOCOL, type Model, type ModelStatus } from "@codecivitas/core";
import { ViewApp } from "../src/app/view-app.js";
import { NodeState } from "../src/render/types.js";
import { StageBridge, StageRenderer } from "./first-start-fakes.js";

/** The first start inside the ViewApp: how it meets scenes, user input, selection states and the leading view. */

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const city = buildCity(model).city;
const site = layoutSite({
  source: city.source,
  projects: model.projects.map((p) => ({ id: p.id, name: p.name, folder: p.folder, isTest: p.isTest })),
});
const ready: ModelStatus = { state: "ready", solution: city.source.solution, facts: { lines: 4321, central: { id: SERVICE, dependents: 7 } } };

function setup() {
  let now = 50_000;
  const bridge = new StageBridge();
  const renderer = new StageRenderer();
  const app = new ViewApp(bridge, renderer, { now: () => now });
  void app.start();
  bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1 });
  const pass = async (ms: number) => {
    now += ms;
    await vi.advanceTimersByTimeAsync(ms);
  };
  return { bridge, renderer, app, pass };
}

/** Way 1 until the first flight shows its first caption. */
async function openUntilFlight(s: ReturnType<typeof setup>) {
  s.bridge.receive({ type: "model.status", status: { state: "waiting", solution: city.source.solution } });
  s.bridge.receive({ type: "city", city: encodeCity(site) });
  s.bridge.receive({ type: "scene", seq: 0, scene: { select: [], lens: "overview" }, origin: "server", timeoutMs: 0 });
  s.bridge.receive({ type: "city", city: encodeCity(city) });
  s.bridge.receive({ type: "model.status", status: ready });
  await s.pass(4000);
  s.renderer.finishGrowth();
  await s.pass(0);
}

describe("first start in the ViewApp", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("turns above the building land, grows the city and flies, without counting as user input", async () => {
    const s = setup();
    s.bridge.receive({ type: "model.status", status: { state: "waiting", solution: city.source.solution } });
    s.bridge.receive({ type: "city", city: encodeCity(site) });
    expect(s.app.firstStart.phase).toBe("site");
    expect(s.app.firstStart.analysis?.text).toBe("analysis running");
    expect(s.renderer.orbiting).toBe(true);

    await openUntilFlight(s);
    expect(s.renderer.grows).toHaveLength(1);
    expect(s.app.firstStart.phase).toBe("flight");
    expect(s.app.firstStart.caption?.text).toBe(`${model.projects.length} cities, ${model.types.length} buildings, 4,321 lines of code`);
    // The flight is the view's own doing: no user action is reported to the server.
    expect(s.bridge.all("state")).toHaveLength(0);
  });

  it("lights up the place a station talks about", async () => {
    const s = setup();
    await openUntilFlight(s);
    await s.pass(5000);
    const district = s.app.firstStart.spotlight!;
    expect(s.app.cityPackage!.kind[district]).toBe(NodeKind.District);
    expect(s.renderer.states[district]! & NodeState.Highlighted).toBeTruthy();
    await s.pass(4500);
    const landmark = s.app.indexOf(SERVICE)!;
    expect(s.app.firstStart.spotlight).toBe(landmark);
    expect(s.renderer.states[landmark]! & NodeState.Highlighted).toBeTruthy();
    expect(s.renderer.states[district]! & NodeState.Highlighted).toBeFalsy();
    expect(s.app.firstStart.caption?.text).toBe("Most central building: InvoiceService · 7 types depend on it");
    await s.pass(4500);
    expect(s.renderer.states[landmark]! & NodeState.Highlighted).toBeFalsy();
    expect(s.app.scene.select).toEqual([]); // the flight never touches the shared scene
  });

  it("lets a scene from Claude end the flight; the scene is applied and confirmed, not suggested", async () => {
    const s = setup();
    await openUntilFlight(s);
    await s.pass(5200);
    expect(s.app.firstStart.caption?.step).toBe(2);

    s.bridge.receive({ type: "scene", seq: 7, scene: { select: [CONTROLLER], camera: { frame: [CONTROLLER] } }, origin: "llm", timeoutMs: 4000 });
    expect(s.app.firstStart.phase).toBe("done");
    expect(s.app.firstStart.caption).toBeNull();
    await s.pass(0);
    expect(s.bridge.last("scene.ack")).toMatchObject({ seq: 7, report: { status: "applied", focus: [CONTROLLER] } });
    expect(s.renderer.frames.at(-1)).toMatchObject({ nodes: [s.app.indexOf(CONTROLLER)], transition: "fly" });
    expect(s.app.pendingSuggestion).toBe(false);
    const frames = s.renderer.frames.length;
    await s.pass(60_000);
    expect(s.renderer.frames).toHaveLength(frames); // the flight does not come back
  });

  it("keeps flying through the scene the server sends for synchronisation", async () => {
    const s = setup();
    await openUntilFlight(s);
    s.bridge.receive({ type: "scene", seq: 3, scene: { select: [], lens: "overview" }, origin: "server", timeoutMs: 0 });
    expect(s.app.firstStart.phase).toBe("flight");
  });

  it("lets raw user input skip the flight; after that the user has priority as usual", async () => {
    const s = setup();
    await openUntilFlight(s);
    expect(s.app.userInput()).toBe("flight");
    expect(s.app.firstStart.phase).toBe("done");
    expect(s.bridge.last("state")?.state.lastActions[0]?.action).toBe("camera");
    expect(s.app.userInput()).toBeNull();

    await s.pass(1000);
    s.bridge.receive({ type: "scene", seq: 8, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    expect(s.bridge.last("scene.ack")?.report.status).toBe("suggested");
  });

  it("holds the main connections back until the city stands", async () => {
    const s = setup();
    s.bridge.receive({ type: "model.status", status: { state: "waiting", solution: city.source.solution } });
    s.bridge.receive({ type: "city", city: encodeCity(site) });
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    s.bridge.receive({ type: "model.status", status: ready });
    expect(s.app.firstStart.phase).toBe("growing");

    const request = s.bridge.last("arcs.request")!;
    expect(request.query.from).toEqual([]); // no focus: the main connections
    const cities: string[] = [];
    for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City) cities.push(s.app.idOf(i));
    const arc = { from: cities[0]!, to: cities[1]!, kind: "call" as const, count: 5, edges: 2, uncertain: false, distance: 0 };
    s.bridge.receive({ type: "arcs", requestId: request.requestId, arcs: [arc], truncated: false });
    expect(s.renderer.arcs).toHaveLength(0);
    expect(s.app.relationsInfo.shown).toBe(0);

    s.renderer.finishGrowth();
    await s.pass(0);
    expect(s.app.firstStart.phase).not.toBe("growing");
    expect(s.renderer.arcs).toHaveLength(1);
    expect(s.app.relationsInfo.shown).toBe(1);
  });

  it("shows the arcs of a selection at once, also while the city grows", async () => {
    const s = setup();
    s.bridge.receive({ type: "city", city: encodeCity(site) });
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    expect(s.app.firstStart.phase).toBe("growing");

    s.bridge.receive({ type: "scene", seq: 4, scene: { select: [SERVICE], lens: "relations" }, origin: "llm", timeoutMs: 4000 });
    const request = s.bridge.last("arcs.request")!;
    expect(request.query.from).toEqual([SERVICE]);
    const arc = { from: CONTROLLER, to: SERVICE, kind: "call" as const, count: 3, edges: 1, uncertain: false, distance: 1 };
    s.bridge.receive({ type: "arcs", requestId: request.requestId, arcs: [arc], truncated: false });
    expect(s.app.firstStart.phase).toBe("growing");
    expect(s.renderer.arcs).toHaveLength(1);
  });

  it("ends the turning with any action of the user", async () => {
    const s = setup();
    s.bridge.receive({ type: "city", city: encodeCity(site) });
    expect(s.renderer.orbiting).toBe(true);
    s.app.select(1);
    expect(s.renderer.orbiting).toBe(false);
  });

  it("replays the flight on request", async () => {
    const s = setup();
    await openUntilFlight(s);
    s.app.userInput();
    s.app.replayFirstFlight();
    await s.pass(0);
    expect(s.app.firstStart.phase).toBe("flight");
    expect(s.app.firstStart.caption?.step).toBe(1);
  });

  it("stops flying when another view takes the lead", async () => {
    const s = setup();
    await openUntilFlight(s);
    s.bridge.receive({ type: "views.lead", viewId: "v2", generation: 2 });
    expect(s.app.firstStart.phase).toBe("done");
    expect(s.renderer.suspended).toBe(true);
  });
});
