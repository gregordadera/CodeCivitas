import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCity,
  NodeKind,
  churnState,
  memberSignature,
  encodeChurn,
  encodeCity,
  PROTOCOL,
  specialPlaces,
  type Arc,
  type CityChanges,
  type CityChurn,
  type CityPackage,
  type CoverageInfo,
  type EncodedCityChurn,
  type ConstructionInfo,
  type MemberRelations,
  type Model,
  type Scenery,
  type ServerMessage,
  type SourceText,
  type TimelineWire,
  type TourInfo,
  type TrailWire,
  type TypeDetails,
  type ViewCapabilities,
  type ViewMessage,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import type { Bridge } from "../src/bridge/types.js";
import { WebSocketBridge, type SocketLike } from "../src/bridge/websocket.js";
import { probablyFollowedText } from "../src/app/follow.js";
import { setLocale } from "../src/i18n/i18n.js";
import { FLOOR_COLORS } from "../src/app/floors.js";
import { RELATION_COLORS } from "../src/app/relations.js";
import { IMPACT_COLORS } from "../src/app/impact.js";
import { FLIGHT_REPORT_MS, ViewApp, type ViewAppEvent, type ViewAppOptions } from "../src/app/view-app.js";
import { ARC_DAY_INK, ARC_NIGHT_INK } from "../src/render/arc-style.js";
import { activeScenery, setActiveScenery } from "../src/render/scenery.js";
import {
  NodeState,
  type ArcLabel,
  type CityRenderer,
  type ConstructionSites,
  type Cutaway,
  type Daylight,
  type FrameRequest,
  type RenderArc,
  type TrailPicture,
} from "../src/render/types.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";

const model = JSON.parse(readFileSync(new URL("../../../schema/examples/shop.model.json", import.meta.url), "utf8")) as Model;
const city: CityPackage = buildCity(model).city;

class FakeBridge implements Bridge {
  readonly capabilities: ViewCapabilities = { host: "window", webgl: true, toolCalls: false, speech: false };
  sent: ViewMessage[] = [];
  private handlers: ((m: ServerMessage) => void)[] = [];
  connect() {
    return Promise.resolve();
  }
  send(m: ViewMessage) {
    this.sent.push(m);
  }
  onMessage(h: (m: ServerMessage) => void) {
    this.handlers.push(h);
    return () => {};
  }
  private connectionHandlers: ((connected: boolean) => void)[] = [];
  onConnectionChange(h: (connected: boolean) => void) {
    this.connectionHandlers.push(h);
    return () => {};
  }
  /** The connection to the server opened or was lost. */
  connection(connected: boolean) {
    this.connectionHandlers.forEach((h) => h(connected));
  }
  private lostHandlers: ((lost: "restarted" | "ended" | null) => void)[] = [];
  onLostChange(h: (lost: "restarted" | "ended" | null) => void) {
    this.lostHandlers.push(h);
    return () => {};
  }
  /** The bridge learned why the server does not come back, or that it is back. */
  lost(lost: "restarted" | "ended" | null) {
    this.lostHandlers.forEach((h) => h(lost));
  }
  close() {}
  receive(m: ServerMessage) {
    this.handlers.forEach((h) => h(m));
  }
  last<T extends ViewMessage["type"]>(type: T): Extract<ViewMessage, { type: T }> | undefined {
    return [...this.sent].reverse().find((m) => m.type === type) as Extract<ViewMessage, { type: T }> | undefined;
  }
  all<T extends ViewMessage["type"]>(type: T): Extract<ViewMessage, { type: T }>[] {
    return this.sent.filter((m) => m.type === type) as Extract<ViewMessage, { type: T }>[];
  }
}

class FakeRenderer implements CityRenderer {
  loaded: CityPackage | null = null;
  states = new Uint8Array(0);
  arcs: ReadonlyArray<RenderArc> = [];
  labels: ReadonlyArray<ArcLabel> = [];
  colors: Uint16Array | null = null;
  palette: string[] | undefined;
  daylight: Daylight = "day";
  frames: FrameRequest[] = [];
  /** Every `setMapView` call: on or off, and how. */
  maps: [boolean, "fly" | "cut" | undefined][] = [];
  /** The opened building as last set, and how often it was set. */
  cut: Cutaway | null = null;
  cuts = 0;
  suspended = false;
  /** When set, `frame` waits until `arrive()` is called. */
  holdFlights = false;
  private waiting: (() => void)[] = [];
  mount() {}
  /** What the renderer was told about the land, in order: "scenery:<name>" and "load". */
  land: string[] = [];
  load(c: CityPackage) {
    this.loaded = c;
    this.land.push("load");
  }
  setScenery(scenery: Scenery) {
    this.land.push(`scenery:${scenery}`);
  }
  setStates(s: Uint8Array) {
    this.states = new Uint8Array(s);
    this.stateWrites++;
  }
  /** How often the states of the whole city were written, and the node pointed at (`setPointer`). */
  stateWrites = 0;
  pointer: number | null = null;
  pointerCalls = 0;
  setPointer(node: number | null) {
    this.pointer = node;
    this.pointerCalls++;
  }
  setColors(c: Uint16Array | null, palette?: string[]) {
    this.colors = c ? new Uint16Array(c) : null;
    this.palette = palette;
  }
  setArcs(a: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []) {
    this.arcs = a;
    this.labels = labels;
  }
  setDaylight(d: Daylight) {
    this.daylight = d;
  }
  grow() {
    return Promise.resolve();
  }
  orbit() {
    return Promise.resolve("stopped" as const);
  }
  frame(r: FrameRequest) {
    this.frames.push(r);
    if (!this.holdFlights) return Promise.resolve();
    return new Promise<void>((resolve) => this.waiting.push(resolve));
  }
  arrive() {
    this.waiting.splice(0).forEach((r) => r());
  }
  pick() {
    return null;
  }
  setCutaway(cut: Cutaway | null) {
    this.cut = cut;
    this.cuts++;
  }
  pickSlab() {
    return null;
  }
  onCameraChange() {
    return () => {};
  }
  inView() {
    return [1];
  }
  screenPoint() {
    return null;
  }
  drive() {}
  setMapView(on: boolean, transition?: "fly" | "cut") {
    this.maps.push([on, transition]);
  }
  groundView() {
    return null;
  }
  lookAtGround() {}
  setDetail() {}
  onDetailChange() {
    return () => {};
  }
  stats() {
    return { fps: 0, drawCalls: 0, triangles: 0, gpu: "fake", lod: "" };
  }
  /** Every `setAgents` call: who is connected and works, and how. */
  agentCalls: [{ name: string; working: boolean }[], "fly" | "cut" | undefined][] = [];
  setAgents(agents: readonly { name: string; working: boolean }[], transition?: "fly" | "cut") {
    this.agentCalls.push([agents.map((a) => ({ ...a })), transition]);
  }
  suspend() {
    this.suspended = true;
  }
  resume() {
    this.suspended = false;
  }
  dispose() {}
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function setup(options: Pick<ViewAppOptions, "now" | "appearance"> = {}) {
  const bridge = new FakeBridge();
  const renderer = new FakeRenderer();
  const app = new ViewApp(bridge, renderer, { ackWaitMs: 3000, ...options });
  void app.start();
  bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1 });
  bridge.receive({ type: "model.status", status: { state: "ready", solution: "Shop.sln" } });
  bridge.receive({ type: "city", city: encodeCity(city) });
  return { bridge, renderer, app, index: (id: string) => app.indexOf(id)! };
}

const relationsArcs: Arc[] = [
  { from: CONTROLLER, to: SERVICE, kind: "call", count: 7, edges: 1, uncertain: false, distance: 1 },
  { from: SERVICE, to: STORE, kind: "inject", count: 1, edges: 1, uncertain: false, distance: 1 },
];

describe("ViewApp", () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => vi.useRealTimers());

  it("loads the city package and answers the initial server scene", async () => {
    const { bridge, renderer, app } = setup();
    expect(renderer.loaded?.nodeCount).toBe(city.nodeCount);
    expect(app.indexOf(SERVICE)).toBeGreaterThan(0);
    bridge.receive({ type: "scene", seq: 0, scene: { select: [], lens: "overview" }, origin: "server", timeoutMs: 0 });
    await flush();
    const ack = bridge.last("scene.ack");
    expect(ack?.seq).toBe(0);
    expect(ack?.report.status).toBe("applied");
    expect(ack?.report.visible.buildings).toBe(model.types.length);
  });

  it("confirms a relations scene only after the arcs arrived, and reports what is visible", async () => {
    const { bridge, renderer, index } = setup();
    bridge.receive({ type: "scene", seq: 1, scene: { select: [SERVICE], lens: "relations", camera: { frame: [SERVICE] } }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(bridge.all("scene.ack")).toHaveLength(0);
    const request = bridge.last("arcs.request")!;
    expect(request.query).toMatchObject({ from: [SERVICE], direction: "both", depth: 1 });
    expect(bridge.last("details.request")?.id).toBe(SERVICE);
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [index(SERVICE)], transition: "fly" });

    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    const ack = bridge.last("scene.ack")!;
    expect(ack.seq).toBe(1);
    expect(ack.report).toMatchObject({ status: "applied", focus: [SERVICE], visible: { incoming: 1, outgoing: 1 } });
    expect(ack.report.visible.dimmed).toBeGreaterThan(0);
    expect(renderer.arcs).toHaveLength(2);
    expect(renderer.states[index(SERVICE)]! & NodeState.Selected).toBeTruthy();
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Highlighted).toBeTruthy();
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Dimmed).toBeFalsy();
    expect(renderer.states[index("t:Shop.Web|Shop.Web.Program")]! & NodeState.Dimmed).toBeTruthy();
    // The plates under a related building stay lit.
    expect(renderer.states[0]).toBe(0);
  });

  it("turns to dusk with the relations lens and hands colours, arcs and labels to the renderer", async () => {
    const { bridge, renderer, app, index } = setup();
    // In the overview the main connections are asked for, and nothing waits for them.
    expect(bridge.all("arcs.request").map((r) => r.query.from)).toEqual([[]]);
    expect(renderer.daylight).toBe("day");
    expect(renderer.colors).toBeNull();

    bridge.receive({ type: "scene", seq: 1, scene: { select: [SERVICE], lens: "relations" }, origin: "llm", timeoutMs: 4000 });
    expect(renderer.daylight).toBe("dusk"); // at once, before the arcs are there
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    expect(renderer.palette).toHaveLength(city.palette.length + 5);
    expect(renderer.palette![renderer.colors![index(CONTROLLER)]!]).toBe(RELATION_COLORS.dependent);
    expect(renderer.palette![renderer.colors![index(STORE)]!]).toBe(RELATION_COLORS.dependency);
    expect(renderer.colors![index(SERVICE)]).toBe(city.color[index(SERVICE)]);
    expect(renderer.labels.map((l) => l.text)).toEqual(["InvoiceService", "InvoiceController", "IInvoiceStore"]);
    expect(app.relationsInfo).toEqual({ mode: "focus", collapse: "building", truncated: false, shown: 2, pending: false, incoming: 1, outgoing: 1, member: null });

    // Back to the overview: day, base colours, nothing dimmed, the main connections again.
    app.setLens("overview");
    expect(renderer.daylight).toBe("day");
    expect(renderer.colors).toBeNull();
    expect(renderer.states[index("t:Shop.Web|Shop.Web.Program")]! & NodeState.Dimmed).toBeFalsy();
    expect(renderer.states[index(SERVICE)]! & NodeState.Selected).toBeTruthy();
    expect(bridge.last("arcs.request")?.query.from).toEqual([]);
  });

  it("tells the LLM when the server cut the relations", async () => {
    const { bridge } = setup();
    bridge.receive({ type: "scene", seq: 1, scene: { select: ["p:Shop.Web"], lens: "relations" }, origin: "llm", timeoutMs: 4000 });
    await flush();
    const request = bridge.last("arcs.request")!;
    expect(request.query.collapse).toBe("city");
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: [{ from: "p:Shop.Web", to: "p:Shop.Core", kind: "call", count: 7, edges: 1, uncertain: false, distance: 1 }], truncated: true });
    expect(bridge.last("scene.ack")?.report.visible).toMatchObject({ incoming: 0, outgoing: 1, truncated: true });
    // Without a cut the field is left out.
    bridge.receive({ type: "scene", seq: 2, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    const next = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: next.requestId, arcs: relationsArcs, truncated: false });
    await flush();
    expect(bridge.last("scene.ack")?.seq).toBe(2);
    expect(bridge.last("scene.ack")?.report.visible).not.toHaveProperty("truncated");
  });

  it("opens a collapsed end with a click instead of selecting it", () => {
    const { bridge, app, index } = setup();
    app.setLens("relations");
    app.select(index("p:Shop.Web"));
    const request = bridge.last("arcs.request")!;
    const groups = [{ id: "p:Shop.Core", dependents: 0, dependencies: 2 }];
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: [{ from: "p:Shop.Web", to: "p:Shop.Core", kind: "call", count: 7, edges: 2, uncertain: false, distance: 1 }], truncated: false, groups });
    expect(app.expandRelation(index(SERVICE))).toBe(false); // not a collapsed end: the shell selects it
    expect(app.expandRelation(index("p:Shop.Core"))).toBe(true);
    expect(bridge.last("arcs.request")?.query).toMatchObject({ from: ["p:Shop.Web"], expand: ["p:Shop.Core"] });
    expect(app.scene.select).toEqual(["p:Shop.Web"]);
    expect(bridge.last("state")?.state.lastActions[0]).toMatchObject({ action: "focus", target: "p:Shop.Core" });
  });

  it("waits for the camera before confirming", async () => {
    const { bridge, renderer } = setup();
    renderer.holdFlights = true;
    bridge.receive({ type: "scene", seq: 2, scene: { camera: { frame: [SERVICE] } }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(bridge.all("scene.ack")).toHaveLength(0);
    renderer.arrive();
    await flush();
    expect(bridge.last("scene.ack")?.seq).toBe(2);
  });

  it("tells the server what is in view once a flight of the agent has arrived, not more often than it should", async () => {
    vi.useFakeTimers();
    const { bridge, renderer, index } = setup();
    renderer.holdFlights = true;
    let seen = [1];
    renderer.inView = () => seen;
    bridge.receive({ type: "scene", seq: 5, scene: { select: [SERVICE], camera: { frame: [SERVICE] } }, origin: "llm", timeoutMs: 4000 });
    // While the camera flies the server knows nothing new of the view.
    const before = bridge.all("state").length;
    await vi.advanceTimersByTimeAsync(FLIGHT_REPORT_MS * 2);
    expect(bridge.all("state").length).toBe(before);
    seen = [index(SERVICE)];
    renderer.arrive();
    await vi.advanceTimersByTimeAsync(0);
    expect(bridge.all("state").length).toBe(before + 1);
    expect(bridge.last("state")!.state.inView).toEqual([SERVICE]);
    // Flights in quick succession: one report when the time is up, with the view of that moment.
    for (let k = 0; k < 3; k++) {
      bridge.receive({ type: "scene", seq: 6 + k, scene: { camera: { frame: [CONTROLLER] } }, origin: "llm", timeoutMs: 4000 });
      renderer.arrive();
      await vi.advanceTimersByTimeAsync(10);
    }
    const reports = bridge.all("state").length;
    seen = [index(CONTROLLER)];
    await vi.advanceTimersByTimeAsync(FLIGHT_REPORT_MS);
    expect(bridge.all("state").length).toBe(reports + 1);
    expect(bridge.last("state")!.state.inView).toEqual([CONTROLLER]);
  });

  it("confirms anyway when the arcs never come", async () => {
    vi.useFakeTimers();
    const { bridge } = setup();
    bridge.receive({ type: "scene", seq: 3, scene: { select: [SERVICE], lens: "relations" }, origin: "llm", timeoutMs: 4000 });
    await vi.advanceTimersByTimeAsync(2900);
    expect(bridge.all("scene.ack")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(bridge.last("scene.ack")?.report.status).toBe("applied");
  });

  it("reports the special places it draws, and again when a new city draws others", () => {
    const { bridge, app, index } = setup();
    // The shop has no special place: the field is absent.
    expect(specialPlaces(city)).toEqual([]);
    app.select(index(CONTROLLER));
    expect(bridge.last("state")!.state).not.toHaveProperty("specialPlaces");
    // A city with all five: the window that leads says so without waiting for the next input.
    const special = buildCity(generateModel({ ...PRESETS.tiny, seed: 7, members: false, special: true })).city;
    const before = bridge.all("state").length;
    bridge.receive({ type: "city", city: encodeCity(special) });
    expect(bridge.all("state").length).toBeGreaterThan(before);
    expect(bridge.last("state")!.state.specialPlaces).toEqual(["market:p:Sample.SharedKernel", "sportsField:p:Sample.Benchmarks", "university:p:Sample.IntegrationTests", "circus:p:Sample.Demo", "lighthouse:FluentAssertions"]);
    // The same city again reports nothing new.
    const after = bridge.all("state").length;
    bridge.receive({ type: "city", city: encodeCity(special) });
    expect(bridge.all("state").length).toBe(after);
  });

  it("reports the special places a focus takes out of sight with their city, and when they are back", async () => {
    const { bridge, app, index } = setup();
    // A window leads once the user did something in it, and reports while it is connected.
    bridge.connection(true);
    app.select(index(CONTROLLER));
    const model = generateModel({ ...PRESETS.tiny, seed: 7, members: false, special: true });
    bridge.receive({ type: "city", city: encodeCity(buildCity(model).city) });
    expect(bridge.last("state")!.state).not.toHaveProperty("specialHidden");
    // A focus on one type of the demo project, with no relations: every other city is dimmed, and its place with it.
    const demo = model.types.find((t) => t.project === "p:Sample.Demo")!.id;
    bridge.receive({ type: "scene", seq: 1, scene: { select: [demo], lens: "relations", focus: { direction: "both", depth: 1, rest: "dim" } }, origin: "server", timeoutMs: 0 });
    await flush();
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: [], truncated: false });
    await flush();
    const hidden = bridge.last("state")!.state.specialHidden;
    expect(hidden).toEqual(["market:p:Sample.SharedKernel", "sportsField:p:Sample.Benchmarks", "university:p:Sample.IntegrationTests"]);
    // The circus is the demo's own; the lighthouse has no city.
    expect(bridge.last("state")!.state.specialPlaces).toContain("circus:p:Sample.Demo");
    // Hovering changes the states but not what is out of sight: nothing new is reported.
    const before = bridge.all("state").length;
    app.hover(app.indexOf(demo)!);
    await flush();
    expect(bridge.all("state").length).toBe(before);
    // Back to the overview: every place shows again, and the window says so.
    bridge.receive({ type: "scene", seq: 2, scene: { select: [], lens: "overview" }, origin: "server", timeoutMs: 0 });
    await flush();
    expect(bridge.last("state")!.state).not.toHaveProperty("specialHidden");
  });

  it("turns an LLM scene into a suggestion while the user is active", async () => {
    let now = 10_000;
    const { bridge, app, renderer, index } = setup({ now: () => now });
    const suggestions: (string | null)[] = [];
    app.subscribe((e) => e.type === "suggestion" && suggestions.push(e.text));
    app.select(index(CONTROLLER));
    const state = bridge.last("state")!;
    expect(state.state.scene.select).toEqual([CONTROLLER]);
    expect(state.state.lastActions[0]).toMatchObject({ action: "select", target: CONTROLLER });

    now += 1000;
    bridge.receive({ type: "scene", seq: 4, scene: { select: [SERVICE], camera: { frame: [SERVICE] } }, origin: "llm", timeoutMs: 4000 });
    expect(bridge.last("scene.ack")?.report).toMatchObject({ status: "suggested", reason: "user-active", focus: [CONTROLLER] });
    expect(suggestions).toEqual(["InvoiceService"]);
    expect(app.scene.select).toEqual([CONTROLLER]);

    app.acceptSuggestion();
    await flush();
    expect(app.scene.select).toEqual([SERVICE]);
    expect(renderer.frames.at(-1)?.nodes).toEqual([index(SERVICE)]);
    expect(suggestions.at(-1)).toBeNull();

    now += 5000;
    bridge.receive({ type: "scene", seq: 5, scene: { select: [STORE] }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(bridge.last("scene.ack")?.report.status).toBe("applied");
  });

  it("names the rest of a suggestion in German in the gender of the place", async () => {
    let now = 10_000;
    const { bridge, app, index } = setup({ now: () => now });
    const suggestions: (string | null)[] = [];
    app.subscribe((e) => e.type === "suggestion" && suggestions.push(e.text));
    app.select(index(CONTROLLER));
    const idOf = (i: number) => city.strings[city.idRef[i]!]!;
    const district = idOf([...city.kind].indexOf(NodeKind.District));
    const project = idOf([...city.kind].indexOf(NodeKind.City));
    setLocale("de");
    try {
      const suggest = (fourth: string, seq: number) => {
        now += 1000;
        app.select(index(CONTROLLER));
        bridge.receive({ type: "scene", seq, scene: { select: [SERVICE, STORE, CONTROLLER, fourth] }, origin: "llm", timeoutMs: 4000 });
        return suggestions.at(-1);
      };
      expect(suggest("t:Shop.Web|Shop.Web.Program", 10)).toBe("InvoiceService, IInvoiceStore, InvoiceController und 1 weiteren");
      expect(suggest(district, 11)).toMatch(/und 1 weiteres$/);
      expect(suggest(project, 12)).toMatch(/und 1 weitere$/);
    } finally {
      setLocale("en");
    }
  });

  it("opens the panel that comes with a scene, with a suggestion only on accepting, and reports the open panel", async () => {
    let now = 10_000;
    const { bridge, app, index } = setup({ now: () => now });
    const panels: string[] = [];
    const suggestions: (string | null)[] = [];
    app.subscribe((e) => {
      if (e.type === "panel") panels.push(e.panel);
      if (e.type === "suggestion") suggestions.push(e.text);
    });
    now += 10_000;
    bridge.receive({ type: "scene", seq: 1, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000, panel: "list" });
    await flush();
    expect(panels).toEqual(["list"]);

    // The window says what it opened; opened for the agent, it is no activity of the user.
    app.notePanel("list", false);
    expect(bridge.last("state")?.state.panel).toBe("list");
    expect(bridge.last("state")?.state.userActiveAt).toBe(0);

    app.select(index(CONTROLLER));
    now += 1000;
    bridge.receive({ type: "scene", seq: 2, scene: {}, origin: "llm", timeoutMs: 4000, panel: "places" });
    expect(suggestions.at(-1)).toBe("the places panel");
    expect(panels).toEqual(["list"]);
    app.acceptSuggestion();
    expect(panels).toEqual(["list", "places"]);

    app.notePanel(null);
    expect(bridge.last("state")?.state).not.toHaveProperty("panel");
    expect(app.panel).toBeNull();
  });

  it("suspends the renderer while another view leads", () => {
    const { bridge, renderer, app } = setup();
    bridge.receive({ type: "views.lead", viewId: "v2", generation: 2 });
    expect(renderer.suspended).toBe(true);
    expect(app.isLeading).toBe(false);
    bridge.receive({ type: "views.lead", viewId: "v1", generation: 1 });
    expect(renderer.suspended).toBe(false);
  });

  it("re-applies selection and camera when a new city package arrives", () => {
    const { bridge, renderer, index } = setup();
    bridge.receive({ type: "scene", seq: 6, scene: { select: [SERVICE], camera: { frame: [SERVICE], distance: "district" } }, origin: "llm", timeoutMs: 4000 });
    bridge.receive({ type: "city", city: encodeCity(city) });
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [index(SERVICE)], distance: "district", transition: "cut" });
    expect(renderer.states[index(SERVICE)]! & NodeState.Selected).toBeTruthy();
  });

  it("collapses far ends to the level of the selection", () => {
    const { bridge, app } = setup();
    app.setLens("relations");
    app.select(app.indexOf("p:Shop.Web")!);
    expect(bridge.last("arcs.request")?.query.collapse).toBe("city");
    app.select(app.cityPackage!.parent[app.indexOf(SERVICE)!]!);
    expect(bridge.last("arcs.request")?.query.collapse).toBe("district");
    app.select(app.indexOf(SERVICE)!);
    expect(bridge.last("arcs.request")?.query.collapse).toBe("building");
  });

  it("tells which request an error answers", () => {
    const { bridge, app } = setup();
    const errors: unknown[] = [];
    app.subscribe((e) => e.type === "error" && errors.push(e));
    app.openCode(SERVICE);
    const requestId = bridge.last("source.request")!.requestId;
    bridge.receive({ type: "error", requestId, code: "no-source", message: "unknown directory" });
    expect(errors).toEqual([{ type: "error", code: "no-source", message: "unknown directory", request: "source" }]);
  });

  it("opens and closes code", () => {
    const { bridge, app } = setup();
    const sources: unknown[] = [];
    app.subscribe((e) => e.type === "source" && sources.push(e.source));
    bridge.receive({ type: "scene", seq: 7, scene: { open: { symbol: SERVICE, line: 12 } }, origin: "llm", timeoutMs: 4000 });
    expect(bridge.last("source.request")).toMatchObject({ id: SERVICE, line: 12 });
    app.closeCode();
    expect(app.scene.open).toBeNull();
    expect(sources).toEqual([null]);
    expect(bridge.last("state")?.state.lastActions[0]?.action).toBe("open");
  });

  it("passes on only the latest source and member answers", () => {
    const { bridge, app } = setup();
    const events: string[] = [];
    app.subscribe((e) => {
      if (e.type === "source") events.push(`source ${e.source?.path ?? null}`);
      if (e.type === "members") events.push(`members ${e.query} ${e.hits.length}`);
      if (e.type === "error") events.push(`error ${e.request}`);
    });
    const text = (path: string) => ({ path, language: "csharp", startLine: 1, text: "class A {}" });
    app.openCode(SERVICE);
    const first = bridge.last("source.request")!.requestId;
    app.openCode(CONTROLLER, { file: 0 });
    const second = bridge.last("source.request")!;
    expect(second).toMatchObject({ id: CONTROLLER, file: 0 });
    bridge.receive({ type: "source", requestId: first, source: text("old.cs") });
    bridge.receive({ type: "error", requestId: first, code: "missing-file", message: "gone" });
    bridge.receive({ type: "source", requestId: second.requestId, source: text("new.cs") });
    app.findMembers("Iss");
    const a = bridge.last("members.request")!;
    app.findMembers("Issue");
    const b = bridge.last("members.request")!;
    expect(b).toMatchObject({ query: "Issue", limit: 20 });
    bridge.receive({ type: "members", requestId: a.requestId, query: "Iss", hits: [], more: false });
    bridge.receive({ type: "members", requestId: b.requestId, query: "Issue", hits: [{ id: "m:1", type: SERVICE, name: "Issue", kind: "method", access: "public", file: 0, line: 88 }], more: false });
    expect(events).toEqual(["source new.cs", "members Issue 1"]);
    // An answer after closing is dropped too.
    app.openCode(SERVICE);
    const late = bridge.last("source.request")!.requestId;
    app.closeCode();
    bridge.receive({ type: "source", requestId: late, source: text("late.cs") });
    expect(events.at(-1)).toBe("source null");
  });

  it("asks for the callers and callees of a member and passes the answer on", () => {
    const { bridge, app } = setup();
    const events: string[] = [];
    app.subscribe((e) => {
      if (e.type === "memberRelations") events.push(`${e.relations.id} ${e.relations.callers.length}`);
      if (e.type === "error") events.push(`error ${e.request}`);
    });
    app.requestMemberRelations("m:1");
    const asked = bridge.last("member.relations.request")!;
    expect(asked).toMatchObject({ id: "m:1" });
    bridge.receive({ type: "member.relations", requestId: asked.requestId, relations: { id: "m:1", known: true, callers: [], callees: [], moreCallers: 0, moreCallees: 0 } });
    app.requestMemberRelations("m:2");
    bridge.receive({ type: "error", requestId: bridge.last("member.relations.request")!.requestId, code: "unknown-symbol", message: "no" });
    expect(events).toEqual(["m:1 0", "error relations"]);
  });

  it("notes a move inside the code panel in the scene without asking again", () => {
    const { bridge, app } = setup();
    app.openCode(SERVICE);
    const requests = bridge.all("source.request").length;
    app.noteOpen("m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)");
    expect(app.scene.open).toEqual({ symbol: "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)" });
    expect(bridge.last("state")?.state.scene.open?.symbol).toContain("Issue");
    const states = bridge.all("state").length;
    app.noteOpen("m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)"); // the same again: nothing
    expect(bridge.all("state").length).toBe(states);
    app.requestDetails(CONTROLLER);
    expect(bridge.last("details.request")).toMatchObject({ id: CONTROLLER });
    expect(bridge.all("source.request").length).toBe(requests);
  });
});

describe("ViewApp: opened building", () => {
  const ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";
  const EXPORT = "m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)";
  const POST = "m:Shop.Web|Shop.Web.Controllers.InvoiceController.Post(Shop.Billing.Invoice)";
  const hit = { kind: "method" as const, access: "public" as const };
  /** The service as the server describes it: a partial class, one member per file. */
  const details = (counts = true): TypeDetails => ({
    id: SERVICE,
    qualifiedName: "Shop.Billing.InvoiceService",
    kind: "class",
    access: "public",
    modifiers: [],
    files: [
      { path: "src/Shop.Core/Billing/InvoiceService.cs", start: 12, end: 310 },
      { path: "src/Shop.Core/Billing/InvoiceService.Export.cs", start: 5, end: 120 },
    ],
    metrics: { loc: 412, members: 2 },
    members: [
      { ...hit, id: ISSUE, name: "Issue", file: 0, start: 88, end: 131, loc: 44, ...(counts ? { callers: 1, callees: 1 } : {}) },
      { ...hit, id: EXPORT, name: "Export", file: 1, start: 20, end: 64, loc: 45, ...(counts ? { callers: 1, callees: 0 } : {}) },
    ],
    counts: { incoming: 3, outgoing: 2 },
  });
  const text = (member?: string): SourceText => ({ path: "src/Shop.Core/Billing/InvoiceService.cs", language: "csharp", startLine: 1, text: "class A {}", type: SERVICE, file: 0, files: 2, ...(member ? { member } : {}) });
  const issueRelations = (known = true): MemberRelations => ({
    id: ISSUE,
    known,
    callers: known ? [{ ...hit, id: POST, type: CONTROLLER, owner: "InvoiceController", name: "Post", file: 0, line: 40, edge: "call", count: 2 }] : [],
    callees: known ? [{ ...hit, id: EXPORT, type: SERVICE, owner: "InvoiceService", name: "Export", file: 1, line: 20, edge: "call", count: 1 }] : [],
    moreCallers: 0,
    moreCallees: 0,
  });
  type Setup = ReturnType<typeof setup>;
  /** The source text the view asked for arrives, then the members of the type. */
  function arrive(s: Setup, member?: string, counts = true): void {
    s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: text(member) });
    const asked = s.bridge.all("details.request").filter((r) => r.id === SERVICE).at(-1)!;
    s.bridge.receive({ type: "details", requestId: asked.requestId, details: details(counts) });
  }
  function opened(symbol = SERVICE, s: Setup = setup()): Setup {
    s.app.openCode(symbol);
    arrive(s, symbol === SERVICE ? undefined : symbol);
    return s;
  }

  it("shows the building as floors once the source text and the members are there", () => {
    const s = setup();
    s.app.openCode(SERVICE);
    expect(s.renderer.cut).toBeNull();
    expect(s.app.floors).toBeNull();
    s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: text() });
    // The source text names the type; its members are asked for.
    expect(s.bridge.last("details.request")).toMatchObject({ id: SERVICE });
    expect(s.renderer.cut).toBeNull();
    s.bridge.receive({ type: "details", requestId: s.bridge.last("details.request")!.requestId, details: details() });
    const cut = s.renderer.cut!;
    expect(cut.node).toBe(s.index(SERVICE));
    expect(cut.slabs).toHaveLength(2);
    // Two public members; the one in the other file of the partial class is subdued.
    expect(cut.slabs.map((x) => [x.color, x.muted === true])).toEqual([[FLOOR_COLORS.public, false], [FLOOR_COLORS.public, true]]);
    expect(cut.slabs[0]!.top).toBeCloseTo(city.height[s.index(SERVICE)]!, 5);
    expect(cut.mark).toBeNull();
    expect(s.app.floors).toMatchObject({ type: SERVICE, node: s.index(SERVICE), lens: "visibility", arcs: false, partial: true, counts: true });
  });

  it("takes the view of the lens Health from the agent's scene and reports the user's choice", async () => {
    const s = setup();
    expect(s.app.healthView).toBe("compiler");
    s.bridge.receive({ type: "scene", seq: 1, scene: { lens: "health", healthView: "coverage" }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(s.app.healthView).toBe("coverage");
    expect(s.app.scene.healthView).toBe("coverage");
    // A later scene without the field keeps it.
    s.bridge.receive({ type: "scene", seq: 2, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(s.app.healthView).toBe("coverage");
    s.app.setHealthView("refactor");
    expect(s.bridge.last("state")!.state.scene.healthView).toBe("refactor");
  });

  it("lets the floors of the opened building follow a new coverage file at once", () => {
    const s = setup();
    const file = (measuredAt: string) => ({ path: "/r/TestResults/a/coverage.cobertura.xml", shown: "TestResults/a/coverage.cobertura.xml", source: "found" as const, format: "cobertura" as const, measuredAt, size: 100 });
    const coverage = (measuredAt: string): CoverageInfo => ({ state: "ready", files: [file(measuredAt)], totals: { lines: 20, covered: 10, branches: 0, branchesCovered: 0 } });
    const measured = (issue: [number, number, number, number]): TypeDetails => ({ ...details(), coverage: [10, 20, 0, 0], members: details().members.map((x) => (x.id === ISSUE ? { ...x, coverage: issue } : { ...x, coverage: [5, 5, 0, 0] as [number, number, number, number] })) });
    s.bridge.receive({ type: "coverage", coverage: coverage("2026-11-28T10:00:00Z") });
    s.app.setLens("health");
    s.app.setHealthView("coverage");
    s.app.openCode(SERVICE);
    s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: text() });
    s.bridge.receive({ type: "details", requestId: s.bridge.last("details.request")!.requestId, details: measured([0, 10, 0, 0]) });
    const before = s.renderer.cut!.slabs.map((x) => x.color);
    const asked = s.bridge.all("details.request").length;
    // The same coverage again (the server sends it with every look): nothing is asked.
    s.bridge.receive({ type: "coverage", coverage: coverage("2026-11-28T10:00:00Z") });
    s.bridge.receive({ type: "coverage", coverage: { state: "pending", files: [] } });
    expect(s.bridge.all("details.request")).toHaveLength(asked);
    // A new measurement: the details of the opened building are asked for again, and its floors change.
    s.bridge.receive({ type: "coverage", coverage: coverage("2026-11-28T11:00:00Z") });
    const again = s.bridge.all("details.request").slice(asked);
    expect(again.map((r) => r.id)).toEqual([SERVICE]);
    s.bridge.receive({ type: "details", requestId: again[0]!.requestId, details: measured([10, 10, 0, 0]) });
    const after = s.renderer.cut!.slabs.map((x) => x.color);
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });

  it("drops a late answer about a type that was asked for the city before", () => {
    const s = setup();
    const seen: (string | null)[] = [];
    s.app.subscribe((e) => e.type === "details" && seen.push(e.details?.id ?? null));
    s.app.select(s.index(SERVICE));
    const before = s.bridge.last("details.request")!;
    // As the panel Structure asks for the members of a type it opens.
    s.app.requestDetails(STORE, "dT1");
    expect(s.bridge.last("details.request")).toMatchObject({ requestId: "dT1", id: STORE });
    // Another analysis or another solution: its city arrives before the answers to the old one.
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    const again = s.bridge.last("details.request")!;
    expect(again).toMatchObject({ id: SERVICE });
    expect(again.requestId).not.toBe(before.requestId);
    seen.length = 0;
    s.bridge.receive({ type: "details", requestId: before.requestId, details: details() });
    s.bridge.receive({ type: "details", requestId: "dT1", details: { ...details(), id: STORE } });
    expect(seen).toEqual([]);
    // The answer asked for the city shown counts.
    s.bridge.receive({ type: "details", requestId: again.requestId, details: details() });
    expect(seen).toEqual([SERVICE]);
  });

  it("asks again for the members of the opened building when the answer came for the city before", () => {
    const s = setup();
    s.app.openCode(SERVICE);
    s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: text() });
    const asked = s.bridge.last("details.request")!;
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    const count = s.bridge.all("details.request").length;
    s.bridge.receive({ type: "details", requestId: asked.requestId, details: details() });
    expect(s.renderer.cut).toBeNull();
    const again = s.bridge.all("details.request");
    expect(again).toHaveLength(count + 1);
    expect(again.at(-1)).toMatchObject({ id: SERVICE });
    s.bridge.receive({ type: "details", requestId: again.at(-1)!.requestId, details: details() });
    expect(s.renderer.cut?.slabs).toHaveLength(2);
  });

  it("uses details that arrived before the source text, without asking again", () => {
    const s = setup();
    s.app.select(s.index(SERVICE)); // the selection asks for the details of the building
    const asked = s.bridge.all("details.request").length;
    s.bridge.receive({ type: "details", requestId: s.bridge.last("details.request")!.requestId, details: details() });
    s.app.openCode(SERVICE);
    s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: text() });
    expect(s.bridge.all("details.request").length).toBe(asked);
    expect(s.renderer.cut?.slabs).toHaveLength(2);
  });

  it("moves the mark to the member being read, at once and without a message", () => {
    const s = opened();
    const sent = s.bridge.sent.length;
    s.app.noteReading(EXPORT);
    expect(s.renderer.cut!.mark).toBe(1);
    const slab = s.renderer.cut!.slabs[1]!;
    expect(s.app.readingHeight).toBeCloseTo((slab.bottom + slab.top) / 2, 10);
    s.app.noteReading(ISSUE);
    expect(s.renderer.cut!.mark).toBe(0);
    // Above the first member nothing is read: the anchor goes to the roof.
    s.app.noteReading(null);
    expect(s.renderer.cut!.mark).toBeNull();
    expect(s.app.readingHeight).toBeUndefined();
    expect(s.bridge.sent.length).toBe(sent);
    // A member that was asked for is the one being read when its text arrives.
    expect(opened(ISSUE).renderer.cut!.mark).toBe(0);
  });

  it("names a floor and says where a click on it goes", () => {
    const s = opened();
    expect(s.app.floorAt(0)).toMatchObject({ type: SERVICE, floor: { id: ISSUE, start: 88 } });
    expect(s.app.floorAt(1)?.floor.id).toBe(EXPORT);
    expect(s.app.floorAt(5)).toBeNull();
    expect(s.app.floorTitle(0)).toBe("Issue · public method · 44 lines");
    expect(s.app.floorTitle(1)).toBe("Export · public method · 45 lines · in InvoiceService.Export.cs");
    s.app.hoverFloor(1);
    expect(s.renderer.cut!.hover).toBe(1);
    const cuts = s.renderer.cuts;
    s.app.hoverFloor(1); // the same slab again: nothing to draw
    expect(s.renderer.cuts).toBe(cuts);
    s.app.hoverFloor(null);
    expect(s.renderer.cut!.hover).toBeNull();
  });

  it("closes the building with the code", () => {
    const s = opened();
    s.app.closeCode();
    expect(s.renderer.cut).toBeNull();
    expect(s.app.floors).toBeNull();
    // A scene that closes the code closes the building too (a tour: a scene from Claude right after a user input
    // would only be a suggestion).
    const t = opened();
    t.bridge.receive({ type: "scene", seq: 3, scene: { open: null }, origin: "tour", timeoutMs: 4000 });
    expect(t.renderer.cut).toBeNull();
    // No source text: nothing is open.
    const u = setup();
    u.app.openCode(SERVICE);
    u.bridge.receive({ type: "error", requestId: u.bridge.last("source.request")!.requestId, code: "no-source", message: "unknown directory" });
    expect(u.renderer.cut).toBeNull();
  });

  it("shows the relations of the chosen member from its floor", () => {
    const s = setup();
    s.app.select(s.index(SERVICE));
    s.app.setLens("relations");
    s.bridge.receive({ type: "arcs", requestId: s.bridge.last("arcs.request")!.requestId, arcs: relationsArcs, truncated: false });
    expect(s.renderer.arcs).toHaveLength(2);
    s.app.openCode(ISSUE);
    arrive(s, ISSUE);
    // The relations of the member are asked for; until they arrive the arcs of the type stay.
    const asked = s.bridge.last("member.relations.request")!;
    expect(asked.id).toBe(ISSUE);
    expect(s.app.relationsInfo).toMatchObject({ pending: true, member: null });
    expect(s.renderer.arcs).toHaveLength(2);

    s.bridge.receive({ type: "member.relations", requestId: asked.requestId, relations: issueRelations() });
    // One arc: from the controller to the floor. The call inside the type is no arc.
    expect(s.renderer.arcs).toHaveLength(1);
    const arc = s.renderer.arcs[0]!;
    const slab = s.renderer.cut!.slabs[0]!;
    expect(arc).toMatchObject({ from: s.index(CONTROLLER), to: s.index(SERVICE), arc: { kind: "call", count: 2 } });
    expect(arc.toHeight).toBeCloseTo((slab.bottom + slab.top) / 2, 5);
    expect(s.renderer.labels.map((l) => l.text)).toEqual(["InvoiceService.Issue", "InvoiceController.Post"]);
    expect(s.app.relationsInfo).toMatchObject({ mode: "focus", member: "InvoiceService.Issue", incoming: 1, outgoing: 0, pending: false, collapse: "building" });
    // The floors: the chosen one, and the one it calls in warm.
    expect(s.renderer.cut!.slabs.map((x) => x.color)).toEqual([FLOOR_COLORS.chosen, FLOOR_COLORS.dependency]);
    expect(s.app.floors).toMatchObject({ lens: "relations", arcs: true });
    expect(s.renderer.states[s.index(CONTROLLER)]! & NodeState.Highlighted).toBeTruthy();
    expect(s.renderer.states[s.index(STORE)]! & NodeState.Dimmed).toBeTruthy();
    // A click on the far end opens the member there.
    expect(s.app.relatedAt(s.index(CONTROLLER))?.id).toBe(POST);
    expect(s.app.relatedAt(s.index(STORE))).toBeNull();
    expect(s.app.memberFocusRelations?.id).toBe(ISSUE);
    expect(s.app.floorTitle(1)).toContain("used by the chosen member 1×");

    // Reading on to another member moves the arcs there; without relations of its own it has none.
    s.app.noteOpen(EXPORT);
    const next = s.bridge.last("member.relations.request")!;
    expect(next.id).toBe(EXPORT);
    s.bridge.receive({ type: "member.relations", requestId: next.requestId, relations: { id: EXPORT, known: true, callers: issueRelations().callers.slice(0, 0), callees: [], moreCallers: 0, moreCallees: 0 } });
    expect(s.renderer.arcs).toHaveLength(0);
    expect(s.app.relationsInfo.member).toBe("InvoiceService.Export");
    // Back in the overview the floors show visibility again and the arcs are the main connections.
    s.app.setLens("overview");
    expect(s.app.relationsInfo.member).toBeNull();
    expect(s.renderer.cut!.slabs[0]!.color).toBe(FLOOR_COLORS.public);
  });

  it("keeps the arcs of the type when the model has no relations between members", () => {
    const s = setup();
    s.app.select(s.index(SERVICE));
    s.app.setLens("relations");
    s.bridge.receive({ type: "arcs", requestId: s.bridge.last("arcs.request")!.requestId, arcs: relationsArcs, truncated: false });
    s.app.openCode(ISSUE);
    arrive(s, ISSUE, false);
    s.bridge.receive({ type: "member.relations", requestId: s.bridge.last("member.relations.request")!.requestId, relations: issueRelations(false) });
    expect(s.renderer.arcs).toHaveLength(2);
    expect(s.renderer.arcs.every((a) => a.fromHeight === undefined && a.toHeight === undefined)).toBe(true);
    expect(s.app.relationsInfo).toMatchObject({ mode: "focus", member: null, pending: false, incoming: 1, outgoing: 1 });
    expect(s.renderer.cut!.slabs.map((x) => x.color)).toEqual([FLOOR_COLORS.plain, FLOOR_COLORS.plain]);
    expect(s.app.floors).toMatchObject({ arcs: false, counts: false });
    expect(s.app.relatedAt(s.index(CONTROLLER))).toBeNull();
    // The same when the server cannot answer for this member.
    const t = setup();
    t.app.setLens("relations");
    t.app.openCode(ISSUE);
    arrive(t, ISSUE);
    t.bridge.receive({ type: "error", requestId: t.bridge.last("member.relations.request")!.requestId, code: "unknown-symbol", message: "no" });
    expect(t.app.relationsInfo).toMatchObject({ mode: "network", member: null, pending: false });
  });

  it("leaves a type without members as it is", () => {
    // A model without members (the largest presets): the code opens, the building stays a body.
    const s = setup();
    s.app.select(s.index(SERVICE));
    s.app.setLens("relations");
    s.bridge.receive({ type: "arcs", requestId: s.bridge.last("arcs.request")!.requestId, arcs: relationsArcs, truncated: false });
    s.app.openCode(SERVICE);
    s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: text() });
    s.bridge.receive({ type: "details", requestId: s.bridge.last("details.request")!.requestId, details: { ...details(), members: [] } });
    expect(s.renderer.cut).toBeNull();
    expect(s.renderer.cuts).toBe(0);
    expect(s.app.floors).toBeNull();
    expect(s.app.readingHeight).toBeUndefined();
    expect(s.renderer.arcs).toHaveLength(2);
    expect(s.bridge.all("member.relations.request")).toHaveLength(0);
    expect(s.app.floorAt(0)).toBeNull();
    expect(s.app.floorTitle(0)).toBe("");
  });

  it("answers for the selection when something else is selected", () => {
    const s = opened(ISSUE);
    s.app.select(s.index(CONTROLLER));
    s.app.setLens("relations");
    expect(s.bridge.all("member.relations.request")).toHaveLength(0);
    expect(s.app.relationsInfo.member).toBeNull();
    // Selecting the opened building makes its chosen floor the focus.
    s.app.select(s.index(SERVICE));
    expect(s.bridge.last("member.relations.request")?.id).toBe(ISSUE);
    // With only the type open (nothing read yet) there is no member to answer for.
    const t = opened(SERVICE);
    t.app.setLens("relations");
    expect(t.bridge.all("member.relations.request")).toHaveLength(0);
  });

  it("confirms a scene that opens a member in the relations lens once its arcs are there", async () => {
    const s = setup();
    s.bridge.receive({ type: "scene", seq: 5, scene: { open: { symbol: ISSUE }, lens: "relations" }, origin: "llm", timeoutMs: 4000 });
    await flush();
    s.bridge.receive({ type: "arcs", requestId: s.bridge.last("arcs.request")!.requestId, arcs: [], truncated: false });
    expect(s.bridge.all("scene.ack")).toHaveLength(0);
    arrive(s, ISSUE);
    expect(s.bridge.all("scene.ack")).toHaveLength(0);
    s.bridge.receive({ type: "member.relations", requestId: s.bridge.last("member.relations.request")!.requestId, relations: issueRelations() });
    const ack = s.bridge.last("scene.ack")!;
    expect(ack.seq).toBe(5);
    expect(ack.report).toMatchObject({ status: "applied", visible: { incoming: 1, outgoing: 0 } });
    // Nothing was selected: the opened building is lit as the focus, its floor is the origin of the arc.
    expect(s.renderer.states[s.index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    expect(s.renderer.arcs[0]!.toHeight).toBeGreaterThan(0);
  });

  it("keeps the floors in its state on the map from above and points the anchor at the roof", () => {
    const s = opened(ISSUE);
    expect(s.app.readingHeight).toBeGreaterThan(0);
    s.app.setMapView(true);
    // The renderer shows the building closed on the map; what is open does not change.
    expect(s.renderer.cut).not.toBeNull();
    expect(s.app.readingHeight).toBeUndefined();
    s.app.setMapView(false);
    expect(s.app.readingHeight).toBeGreaterThan(0);
  });

  it("brings back the member that was open in a view", () => {
    const s = setup();
    const sources: unknown[] = [];
    s.app.subscribe((e) => e.type === "source" && sources.push(e.source));
    s.app.restoreView({ select: [SERVICE], lens: "overview", focus: null, open: ISSUE });
    expect(s.bridge.last("source.request")).toMatchObject({ id: ISSUE });
    expect(s.app.scene.open).toEqual({ symbol: ISSUE });
    arrive(s, ISSUE);
    expect(s.renderer.cut!.mark).toBe(0);
    // The same member again: nothing is asked.
    const asked = s.bridge.all("source.request").length;
    s.app.restoreView({ select: [SERVICE], lens: "overview", focus: null, open: ISSUE });
    expect(s.bridge.all("source.request").length).toBe(asked);
    // A view in which the code was closed closes it; a bookmark (no word about the code) leaves it alone.
    s.app.restoreView({ select: [SERVICE], lens: "overview", focus: null });
    expect(s.app.scene.open).toEqual({ symbol: ISSUE });
    s.app.restoreView({ select: [], lens: "overview", focus: null, open: null });
    expect(s.app.scene.open).toBeNull();
    expect(s.renderer.cut).toBeNull();
    expect(sources.at(-1)).toBeNull();
  });

  it("frames an opened building for reading its floors", () => {
    const s = setup();
    s.app.frameOpened(s.index(SERVICE));
    expect(s.renderer.frames.at(-1)).toEqual({ nodes: [s.index(SERVICE)], distance: "floors", transition: "fly" });
    expect(s.app.scene.camera).toEqual({ frame: [SERVICE], distance: "close" });
    expect(s.bridge.last("state")?.state.lastActions[0]?.action).toBe("camera");
  });

  it("asks for the relations of a member once and hands a known answer out again", async () => {
    const s = setup();
    const events: string[] = [];
    s.app.subscribe((e) => e.type === "memberRelations" && events.push(e.relations.id));
    s.app.requestMemberRelations(ISSUE);
    s.app.requestMemberRelations(ISSUE);
    expect(s.bridge.all("member.relations.request")).toHaveLength(1);
    s.bridge.receive({ type: "member.relations", requestId: s.bridge.last("member.relations.request")!.requestId, relations: issueRelations() });
    s.app.requestMemberRelations(ISSUE);
    await flush();
    expect(s.bridge.all("member.relations.request")).toHaveLength(1);
    expect(events).toEqual([ISSUE, ISSUE]);
    // A new city: what was known belongs to the old model.
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    s.app.requestMemberRelations(ISSUE);
    expect(s.bridge.all("member.relations.request")).toHaveLength(2);
  });

  it("drops an answer about a member's relations that was asked of the city before", async () => {
    const s = setup();
    const events: string[] = [];
    s.app.subscribe((e) => e.type === "memberRelations" && events.push(e.relations.id));
    s.app.requestMemberRelations(ISSUE);
    const late = s.bridge.last("member.relations.request")!;
    // A new analysis arrives before the answer: the answer describes the old model.
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    s.bridge.receive({ type: "member.relations", requestId: late.requestId, relations: issueRelations() });
    expect(events).toEqual([]);
    // The new city asks anew instead of handing out the stale answer.
    s.app.requestMemberRelations(ISSUE);
    expect(s.bridge.all("member.relations.request")).toHaveLength(2);
    expect(s.bridge.last("member.relations.request")!.requestId).not.toBe(late.requestId);
  });

  it("asks again for the details of the selection when a new city arrives", async () => {
    const s = setup();
    s.bridge.receive({ type: "scene", seq: 1, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 0 });
    await flush();
    const asked = s.bridge.all("details.request").length;
    expect(s.bridge.last("details.request")?.id).toBe(SERVICE);
    // The same model analysed again: the card would wait for details nobody asked for.
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    expect(s.bridge.all("details.request")).toHaveLength(asked + 1);
    expect(s.bridge.last("details.request")?.id).toBe(SERVICE);
  });
});

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

describe("WebSocketBridge", () => {
  it("builds the address from the page address and the token of the window", () => {
    expect(WebSocketBridge.urlFromLocation({ protocol: "http:", host: "127.0.0.1:4711" }, "a b")).toBe("ws://127.0.0.1:4711/ws?token=a%20b");
  });

  it("says hello on every connect and resumes its view ID after a drop", async () => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    const bridge = new WebSocketBridge({
      url: "ws://x/ws?token=t",
      capabilities: { host: "window", webgl: true, toolCalls: false, speech: false },
      reconnectMs: 100,
      createSocket: (url) => new FakeSocket(url),
    });
    const received: ServerMessage[] = [];
    const connection: boolean[] = [];
    bridge.onMessage((m) => received.push(m));
    bridge.onConnectionChange((c) => connection.push(c));
    const connected = bridge.connect();
    FakeSocket.all[0]!.open();
    await connected;
    expect(JSON.parse(FakeSocket.all[0]!.sent[0]!)).toMatchObject({ type: "hello", protocol: PROTOCOL });
    FakeSocket.all[0]!.onmessage?.({ data: JSON.stringify({ type: "hello", protocol: PROTOCOL, serverVersion: "t", viewId: "v9", generation: 3 }) });
    FakeSocket.all[0]!.onmessage?.({ data: "not json" });
    expect(received.map((m) => m.type)).toEqual(["hello"]);

    FakeSocket.all[0]!.close();
    await vi.advanceTimersByTimeAsync(100);
    FakeSocket.all[1]!.open();
    expect(JSON.parse(FakeSocket.all[1]!.sent[0]!)).toMatchObject({ type: "hello", resumeViewId: "v9" });
    expect(connection).toEqual([true, false, true]);
    bridge.close();
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeSocket.all).toHaveLength(2);
    vi.useRealTimers();
  });
});

describe("a server that is gone for more than a moment (final check before 0.1)", () => {
  it("is said by the app while it is not connected, with a change for the window to draw", () => {
    const { app, bridge } = setup();
    let changes = 0;
    app.subscribe((e) => {
      if (e.type === "changed") changes++;
    });
    bridge.connection(true);
    expect(app.serverLost).toBeNull();
    bridge.connection(false);
    expect(app.serverLost).toBeNull();
    const before = changes;
    bridge.lost("ended");
    expect(app.serverLost).toBe("ended");
    expect(changes).toBe(before + 1);
    bridge.lost("restarted");
    expect(app.serverLost).toBe("restarted");
    // Back: the bridge takes it back, and a connection alone ends it too.
    bridge.connection(true);
    expect(app.serverLost).toBeNull();
    bridge.lost(null);
    bridge.connection(false);
    expect(app.serverLost).toBeNull();
  });

  /** The server's side of a view that comes back (`hub.attach`): its greeting, the city, and the scene it heard last. */
  const resume = (bridge: FakeBridge, scene: Parameters<FakeBridge["receive"]>[0] & { type: "scene" }) => {
    bridge.connection(true);
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v2", generation: 2 });
    bridge.receive({ type: "city", city: encodeCity(city) });
    bridge.receive(scene);
  };

  it("keeps what the user did while the connection was down, and tells the server once it is back", async () => {
    const { app, bridge, index } = setup();
    bridge.connection(true);
    app.select(index(SERVICE));
    const heard = bridge.last("state")!.state.scene;
    expect(heard.select).toEqual([SERVICE]);
    const sent = bridge.all("state").length;
    bridge.connection(false);
    // The user goes on without the server: another lens, another building. Nothing is sent into the void.
    app.setLens("complexity");
    app.select(index(CONTROLLER));
    expect(bridge.all("state")).toHaveLength(sent);
    // Back: the server hears the user's view at its greeting, before its scene for synchronisation arrives.
    resume(bridge, { type: "scene", seq: 3, scene: heard, origin: "server", timeoutMs: 0 });
    await flush();
    expect(bridge.all("state").length).toBeGreaterThan(sent);
    expect(bridge.all("state")[sent]!.state.scene).toMatchObject({ lens: "complexity", select: [CONTROLLER] });
    expect(app.scene.lens).toBe("complexity");
    expect(app.scene.select).toEqual([CONTROLLER]);
    // Only that one scene: the next scene of the server is applied as always.
    bridge.receive({ type: "scene", seq: 4, scene: { select: [STORE] }, origin: "server", timeoutMs: 0 });
    await flush();
    expect(app.scene.select).toEqual([STORE]);
  });

  it("takes the server's scene after a drop in which the user did nothing", async () => {
    const { app, bridge } = setup();
    bridge.connection(true);
    bridge.connection(false);
    // Meanwhile the agent showed another building: the server's scene brings it.
    resume(bridge, { type: "scene", seq: 3, scene: { select: [STORE], lens: "relations" }, origin: "server", timeoutMs: 0 });
    await flush();
    expect(app.scene.select).toEqual([STORE]);
    expect(app.scene.lens).toBe("relations");
  });

  it("plays a tour's station that arrives first after a drop, though the user changed the view meanwhile", async () => {
    const { app, bridge, index } = setup();
    bridge.connection(true);
    bridge.connection(false);
    app.select(index(CONTROLLER));
    resume(bridge, { type: "scene", seq: 3, scene: { select: [STORE] }, origin: "tour", timeoutMs: 4000, tour: { id: 1, index: 0 } });
    await flush();
    expect(app.scene.select).toEqual([STORE]);
  });
});

describe("ViewApp: the landscape of the solution", () => {
  afterEach(() => setActiveScenery("woodland"));

  function open(status: Record<string, unknown> = {}, options: Partial<ViewAppOptions> = {}, limits?: Bridge["limits"]) {
    const bridge = new FakeBridge();
    if (limits) (bridge as { limits?: Bridge["limits"] }).limits = limits;
    const renderer = new FakeRenderer();
    const app = new ViewApp(bridge, renderer, { ackWaitMs: 3000, ...options });
    const events: ViewAppEvent[] = [];
    app.subscribe((e) => void events.push(e));
    void app.start();
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1 });
    bridge.receive({ type: "model.status", status: { state: "ready", solution: "Shop.sln", ...status } } as ServerMessage);
    bridge.receive({ type: "city", city: encodeCity(city) });
    return { bridge, renderer, app, events };
  }

  it("shows a solution nobody chose for as before: the renderer is told nothing, the choice is open", () => {
    const { renderer, app } = open();
    expect(renderer.land).toEqual(["load"]);
    expect(app.sceneries.scenery).toBe("woodland");
    expect(app.sceneries.chosen).toBe(false);
    expect(app.sceneries.offerable).toBe(true);
    expect(activeScenery()).toBe("woodland");
  });

  it("tells the renderer the scenery of the status before the city, so no other land shows first", () => {
    const { renderer, app, events } = open({ scenery: "winter" });
    expect(renderer.land).toEqual(["scenery:winter", "load"]);
    expect(app.sceneries.chosen).toBe(true);
    expect(activeScenery()).toBe("winter");
    expect(events.some((e) => e.type === "scenery")).toBe(true);
  });

  it("asks the server on a pick, changes the land with its status, and loads no city for it", () => {
    const { bridge, renderer, app, events } = open();
    expect(app.sceneries.choose("south")).toBe(true);
    expect(bridge.last("scenery")).toMatchObject({ type: "scenery", scenery: "south" });
    expect(renderer.land).toEqual(["load"]);
    bridge.receive({ type: "model.status", status: { state: "ready", solution: "Shop.sln", scenery: "south" } } as ServerMessage);
    expect(renderer.land).toEqual(["load", "scenery:south"]);
    expect(activeScenery()).toBe("south");
    const said = events.filter((e) => e.type === "scenery").at(-1) as Extract<ViewAppEvent, { type: "scenery" }>;
    expect(said.note).toMatchObject({ kind: "set", scenery: "south" });
    // A refusal goes to the choice, not to the list of errors of the window.
    app.sceneries.choose("winter");
    const errors: ViewAppEvent[] = [];
    app.subscribe((e) => e.type === "error" && errors.push(e));
    bridge.receive({ type: "error", requestId: bridge.last("scenery")!.requestId!, code: "failed", message: "no" });
    expect(errors).toEqual([]);
    expect((events.filter((e) => e.type === "scenery").at(-1) as Extract<ViewAppEvent, { type: "scenery" }>).note).toMatchObject({ kind: "refused" });
    expect(renderer.land).toEqual(["load", "scenery:south"]);
  });

  it("keeps the choice in the browser where the host saves nothing, and sends nothing", () => {
    const values: Record<string, string> = { codecivitas_scenery: "winter" };
    const sceneryStorage = { getItem: (k: string) => values[k] ?? null, setItem: (k: string, v: string) => void (values[k] = v) };
    const limits = { lacks: new Set(["save"]), note: () => "" } as unknown as Bridge["limits"];
    const { bridge, renderer, app } = open({}, { sceneryStorage }, limits);
    expect(renderer.land).toEqual(["scenery:winter", "load"]);
    expect(app.sceneries.keptHere).toBe(true);
    app.sceneries.choose("south");
    expect(values.codecivitas_scenery).toBe("south");
    expect(renderer.land).toEqual(["scenery:winter", "load", "scenery:south"]);
    expect(bridge.all("scenery")).toEqual([]);
  });
});

describe("ViewApp hooks for the interface", () => {
  it("adds to and takes out of the selection with toggle, and frames all selected", () => {
    const { app, bridge, renderer, index } = setup();
    app.select(index(SERVICE));
    app.select(index(STORE), { toggle: true, fly: true });
    expect(app.scene.select).toEqual([SERVICE, STORE]);
    expect([...renderer.frames.at(-1)!.nodes].sort()).toEqual([index(SERVICE), index(STORE)].sort());
    app.select(index(SERVICE), { toggle: true });
    expect(app.scene.select).toEqual([STORE]);
    app.select(index(CONTROLLER), { fly: true, via: "search" });
    expect(bridge.last("state")!.state.lastActions[0]).toMatchObject({ action: "search", target: CONTROLLER });
  });

  it("changes the focus settings and asks for the arcs again", () => {
    const { app, bridge, index } = setup();
    app.select(index(SERVICE));
    app.setLens("relations");
    const before = bridge.all("arcs.request").length;
    app.setFocus({ direction: "in", depth: 2, rest: "isolate" });
    expect(app.scene.focus).toEqual({ direction: "in", depth: 2, rest: "isolate" });
    expect(bridge.all("arcs.request").length).toBe(before + 1);
    expect(bridge.last("arcs.request")!.query).toMatchObject({ from: [SERVICE], direction: "in", depth: 2 });
    expect(bridge.last("state")!.state.lastActions[0]!.action).toBe("focus");
  });

  it("restores an earlier view and frames its selection", () => {
    const { app, renderer, index } = setup();
    app.restoreView({ select: [SERVICE, "t:Unknown|Gone"], lens: "relations", focus: { direction: "out", depth: 1, rest: "dim" } });
    expect(app.scene.select).toEqual([SERVICE]);
    expect(app.scene.lens).toBe("relations");
    expect(app.scene.focus?.direction).toBe("out");
    expect(renderer.frames.at(-1)!.nodes).toEqual([index(SERVICE)]);
  });

  it("switches isolation in place with the same relation answer", () => {
    const { app, bridge, renderer, index } = setup();
    app.select(index(SERVICE));
    app.setLens("relations");
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    const unrelated = index("t:Shop.Web|Shop.Web.Program");
    expect(renderer.states[unrelated]).toBe(NodeState.Dimmed);
    const { direction, depth } = request.query;
    app.setFocus({ direction, depth, rest: "isolate" });
    expect(renderer.states[unrelated]).toBe(NodeState.Hidden);
    expect(bridge.last("arcs.request")).toBe(request);
    app.setFocus({ direction, depth, rest: "dim" });
    expect(renderer.states[unrelated]).toBe(NodeState.Dimmed);
  });

  it("reports the counts of the focus and when the city arrived", () => {
    const { app, bridge, index } = setup({ now: () => 5_000 });
    expect(app.loadedAt).toBe(5_000);
    app.select(index(SERVICE));
    app.setLens("relations");
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    expect(app.relationsInfo).toMatchObject({ mode: "focus", incoming: 1, outgoing: 1 });
    app.setSelection([STORE, "t:Unknown|Gone"]);
    expect(app.scene.select).toEqual([STORE]);
  });
});

describe("ViewApp: bookmarks", () => {
  it("draws the lens Impact at once from the package, and confirms its scene without waiting for arcs", async () => {
    const { bridge, renderer, app, index } = setup();
    bridge.receive({ type: "scene", seq: 1, scene: { select: [SERVICE], lens: "impact" }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(renderer.daylight).toBe("dusk");
    expect(renderer.palette![renderer.colors![index(CONTROLLER)]!]).toBe(IMPACT_COLORS.stages[1]);
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Highlighted).toBeTruthy();
    expect(renderer.states[index("t:Shop.Web|Shop.Web.Program")]! & NodeState.Dimmed).toBeTruthy();
    expect(app.impact?.total.types).toBe(1);
    expect(bridge.last("scene.ack")?.report.status).toBe("applied");
    // Hiding the tests dims them and leaves the rest.
    const tests = index("t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests");
    expect(renderer.states[tests]! & NodeState.Dotted).toBeTruthy();
    app.setImpactFilter({ tests: false, uncertain: true });
    expect(renderer.states[tests]! & NodeState.Dimmed).toBeTruthy();
    app.setLens("overview");
    expect(renderer.daylight).toBe("day");
    expect(renderer.colors).toBeNull();
  });

  it("finds the cycles beside the city and draws them when they are there", async () => {
    const { renderer, app } = setup();
    app.setLens("architecture");
    expect(app.architecture).toBe("pending");
    expect(renderer.daylight).toBe("dusk");
    await new Promise((r) => setTimeout(r, 10));
    const r = app.architecture;
    expect(r !== "pending" && r !== null && r.available).toBe(true);
    expect(app.architectureMs).not.toBeNull();
    // The shop has no cycle: everything recedes, nothing glows.
    expect(renderer.states.some((s) => (s & NodeState.Highlighted) !== 0)).toBe(false);
    app.setLens("overview");
    expect(renderer.daylight).toBe("day");
  });

  it("keeps the list the server sends and saves the current view", () => {
    const { bridge, app, index } = setup();
    expect(app.bookmarks).toEqual([]);
    const saved = { name: "Billing", select: [SERVICE], lens: "relations" as const, focus: null, frame: [SERVICE], savedAt: "2026-11-25T10:00:00.000Z" };
    bridge.receive({ type: "bookmarks", bookmarks: [saved] });
    expect(app.bookmarks).toEqual([saved]);

    app.select(index(SERVICE));
    app.setLens("relations");
    app.saveBookmark("Mine", ["p:ignored"]);
    expect(bridge.last("bookmark.save")).toEqual({
      type: "bookmark.save",
      bookmark: { name: "Mine", select: [SERVICE], lens: "relations", focus: { direction: "both", depth: 1, rest: "dim" }, frame: [SERVICE] },
    });
    app.select(null);
    app.saveBookmark("Place", ["d:x"], "Old");
    expect(bridge.last("bookmark.save")).toMatchObject({ bookmark: { select: [], frame: ["d:x"] }, replaces: "Old" });
    app.deleteBookmark("Mine");
    expect(bridge.last("bookmark.delete")).toEqual({ type: "bookmark.delete", name: "Mine" });
  });

  it("goes to a bookmark: selection, lens and its place; symbols that are gone are left out", () => {
    const { bridge, renderer, app, index } = setup();
    bridge.receive({
      type: "bookmarks",
      bookmarks: [
        { name: "Billing", select: [SERVICE, "t:gone|Gone"], lens: "relations", focus: null, frame: [SERVICE], savedAt: "x" },
        { name: "Web", select: [], lens: "overview", focus: null, frame: [CONTROLLER], savedAt: "x" },
      ],
    });
    expect(app.openBookmark("billing")).toBe(true);
    expect(app.scene.select).toEqual([SERVICE]);
    expect(app.scene.lens).toBe("relations");
    expect(renderer.frames.at(-1)?.nodes).toEqual([index(SERVICE)]);

    expect(app.openBookmark("Web")).toBe(true);
    expect(app.scene.select).toEqual([]);
    expect(app.scene.camera?.frame).toEqual([CONTROLLER]);
    expect(renderer.frames.at(-1)?.nodes).toEqual([index(CONTROLLER)]);
    expect(app.openBookmark("nope")).toBe(false);
  });
});

describe("ViewApp: map from above", () => {
  /** A clock the test moves, so a scene from Claude is not taken for one that interrupts the user. */
  function mapSetup() {
    let t = 1_000_000;
    const s = setup({ now: () => t });
    return { ...s, later: (ms = 10_000) => (t += ms) };
  }

  it("switches the renderer, counts as user activity and tells the server", () => {
    const { app, renderer, bridge } = mapSetup();
    let changes = 0;
    app.subscribe((e) => {
      if (e.type === "changed") changes++;
    });
    expect(app.mapView).toBe(false);
    app.toggleMapView();
    expect(app.mapView).toBe(true);
    expect(renderer.maps).toEqual([[true, "fly"]]);
    expect(changes).toBe(1);
    const state = bridge.last("state")!.state;
    expect(state.mapView).toBe(true);
    expect(state.lastActions[0]!.action).toBe("camera");
    // The same again changes nothing and sends nothing.
    const sent = bridge.sent.length;
    app.setMapView(true);
    expect(bridge.sent.length).toBe(sent);
    app.toggleMapView();
    expect(renderer.maps.at(-1)).toEqual([false, "fly"]);
    // Off is the default and is not spelled out.
    expect("mapView" in bridge.last("state")!.state).toBe(false);
  });

  it("stays on the map from above on the 2D map and tells the server why", () => {
    const { app, renderer, bridge } = mapSetup();
    let changes = 0;
    app.subscribe((e) => {
      if (e.type === "changed") changes++;
    });
    expect(app.map2d).toBeNull();
    app.setMap2d("context-lost");
    expect(app.map2d).toBe("context-lost");
    expect(app.mapView).toBe(true);
    expect(renderer.maps.at(-1)).toEqual([true, "cut"]);
    expect(changes).toBe(1);
    expect(bridge.last("state")!.state).toMatchObject({ mapView: true, map2d: "context-lost" });
    // There is no 3D city to go back to: M changes nothing.
    app.toggleMapView();
    expect(app.mapView).toBe(true);
    app.setMapView(false);
    expect(app.mapView).toBe(true);
    // The same reason again is no change.
    app.setMap2d("context-lost");
    expect(changes).toBe(1);
  });

  it("frames on the map like in the city: the renderer decides how", () => {
    const { app, renderer, index } = mapSetup();
    app.setMapView(true);
    app.select(index(SERVICE), { fly: true });
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [index(SERVICE)], transition: "fly" });
    expect(app.mapView).toBe(true);
    app.frameLand();
    expect(app.mapView).toBe(true);
  });

  it("leaves the map for a camera request of Claude, not for a selection alone", async () => {
    const { app, renderer, bridge, index, later } = mapSetup();
    app.setMapView(true);
    later();
    bridge.receive({ type: "scene", seq: 1, scene: { select: [STORE] }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(app.mapView).toBe(true);
    expect(bridge.last("scene.ack")!.report.status).toBe("applied");

    bridge.receive({ type: "scene", seq: 2, scene: { select: [SERVICE], camera: { frame: [SERVICE] } }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(app.mapView).toBe(false);
    // First back into the city, then the flight there.
    expect(renderer.maps.at(-1)).toEqual([false, "fly"]);
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [index(SERVICE)], transition: "fly" });
    // The server hears that the map is off, without a user action being invented.
    const state = bridge.last("state")!.state;
    expect("mapView" in state).toBe(false);
    expect(state.lastActions[0]!.action).toBe("camera"); // still the M of before
    expect(state.lastActions).toHaveLength(1);
  });

  it("uses a cut to leave the map when the scene asks for a cut", async () => {
    const { app, renderer, bridge, later } = mapSetup();
    app.setMapView(true);
    later();
    bridge.receive({ type: "scene", seq: 1, scene: { camera: { frame: [SERVICE], transition: "cut" } }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(renderer.maps.at(-1)).toEqual([false, "cut"]);
  });

  it("keeps the map when the server only synchronises the scene", async () => {
    const { app, renderer, bridge } = mapSetup();
    app.setMapView(true);
    bridge.receive({ type: "scene", seq: 5, scene: { select: [SERVICE], lens: "overview", camera: { frame: [SERVICE] } }, origin: "server", timeoutMs: 0 });
    await flush();
    expect(app.mapView).toBe(true);
    expect(renderer.maps).toHaveLength(1);
    expect(renderer.frames.at(-1)).toMatchObject({ transition: "cut" });
  });

  it("leaves the map when the user accepts a suggestion with a camera request", async () => {
    const { app, bridge } = mapSetup();
    app.setMapView(true); // the user is active: the scene becomes a suggestion
    bridge.receive({ type: "scene", seq: 1, scene: { select: [SERVICE], camera: { frame: [SERVICE] } }, origin: "llm", timeoutMs: 4000 });
    expect(app.pendingSuggestion).toBe(true);
    expect(app.mapView).toBe(true);
    app.acceptSuggestion();
    await flush();
    expect(app.mapView).toBe(false);
  });

  it("restores a view as it was seen: on the map or in the city; a bookmark keeps what is on", () => {
    const { app, renderer, index } = mapSetup();
    const focus = { direction: "both" as const, depth: 1, rest: "dim" as const };
    app.restoreView({ select: [SERVICE], lens: "overview", focus: null, map: true });
    expect(app.mapView).toBe(true);
    expect(renderer.maps).toEqual([[true, "fly"]]);
    expect(renderer.frames.at(-1)).toMatchObject({ nodes: [index(SERVICE)] });
    // A bookmark knows no map: the map stays.
    app.restoreView({ select: [STORE], lens: "relations", focus, frame: [STORE] });
    expect(app.mapView).toBe(true);
    expect(renderer.maps).toHaveLength(1);
    // Back to a view from the city.
    app.restoreView({ select: [], lens: "overview", focus: null, map: false });
    expect(app.mapView).toBe(false);
    expect(renderer.maps.at(-1)).toEqual([false, "fly"]);
  });

  it("points from the structure tree without the hover and without writing the states of the city", () => {
    const { app, renderer, bridge, index } = mapSetup();
    const writes = renderer.stateWrites;
    const sent = bridge.sent.length;
    app.point(index(SERVICE));
    expect(renderer.pointer).toBe(index(SERVICE));
    expect(app.pointedAt).toBe(index(SERVICE));
    // No node state: the quiet hover of the city pointer stays as it is, and no buffer of the whole city is written.
    expect(renderer.stateWrites).toBe(writes);
    expect(renderer.states[index(SERVICE)]! & NodeState.Hovered).toBe(0);
    // The same place again is no call; nothing goes to the server.
    app.point(index(SERVICE));
    expect(renderer.pointerCalls).toBe(1);
    expect(bridge.sent.length).toBe(sent);
    // The hover of the city pointer and pointing live side by side.
    app.hover(index(CONTROLLER));
    expect(renderer.pointer).toBe(index(SERVICE));
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Hovered).toBeTruthy();
    // Out of range points at nothing; null takes the mark away.
    app.point(1e9);
    expect(renderer.pointer).toBe(null);
    app.point(index(STORE));
    app.point(null);
    expect(renderer.pointer).toBe(null);
    expect(app.pointedAt).toBe(null);
  });

  it("ends pointing with a new city", () => {
    const { app, bridge, index } = mapSetup();
    app.point(index(SERVICE));
    bridge.receive({ type: "city", city: encodeCity(city) });
    expect(app.pointedAt).toBe(null);
  });

  it("counts what the lens paints, so a second picture of the city knows when to redraw", () => {
    const { app, bridge, index } = mapSetup();
    const before = app.lensPaint;
    expect(before.daylight).toBe("day");
    app.hover(index(SERVICE));
    app.setMapView(true);
    expect(app.lensPaint.version).toBe(before.version); // hover and the map do not repaint the land

    app.select(index(SERVICE));
    app.setLens("relations");
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    const paint = app.lensPaint;
    expect(paint.version).toBeGreaterThan(before.version);
    expect(paint.daylight).toBe("dusk");
    expect(paint.palette![paint.colors![index(CONTROLLER)]!]).toBe(RELATION_COLORS.dependent);
    // The states of the lens, without the selection the app adds on top.
    expect(paint.states![index(CONTROLLER)]! & NodeState.Highlighted).toBeTruthy();
    expect(paint.states![index(SERVICE)]! & NodeState.Selected).toBeFalsy();
  });
});

describe("ViewApp: light and dark mode", () => {
  const overviewArcs: Arc[] = [{ from: "p:Shop.Web", to: "p:Shop.Core", kind: "call", count: 4, edges: 2, uncertain: false, distance: 0 }];

  it("starts in light mode: day, and dusk under the relations lens", () => {
    const { app, renderer } = setup();
    expect(app.appearance).toBe("light");
    expect(renderer.daylight).toBe("day");
    app.setLens("relations");
    expect(renderer.daylight).toBe("dusk");
  });

  it("starts dark before any city is there, so the first frame is the night", () => {
    const renderer = new FakeRenderer();
    const app = new ViewApp(new FakeBridge(), renderer, { appearance: "dark" });
    expect(app.appearance).toBe("dark");
    expect(renderer.daylight).toBe("night");
    expect(renderer.loaded).toBeNull();
  });

  it("shows night without a lens and the deeper dusk with it; the lens stays recognisable", () => {
    const { app, renderer } = setup({ appearance: "dark" });
    expect(renderer.daylight).toBe("night");
    app.setLens("relations");
    expect(renderer.daylight).toBe("deep-dusk");
    app.setLens("overview");
    expect(renderer.daylight).toBe("night");
  });

  it("changes interface and city together when the appearance changes, in both lenses", () => {
    const { app, renderer } = setup();
    let changes = 0;
    app.subscribe((e) => {
      if (e.type === "changed") changes++;
    });
    app.setAppearance("dark");
    expect(renderer.daylight).toBe("night");
    expect(changes).toBe(1);
    app.setAppearance("dark"); // no change, no event, no frame
    expect(changes).toBe(1);

    app.setLens("relations");
    app.setAppearance("light");
    expect(renderer.daylight).toBe("dusk");
    app.setAppearance("dark");
    expect(renderer.daylight).toBe("deep-dusk");
  });

  it("leaves the scene alone: the agent does not see the appearance", () => {
    const { app, bridge } = setup();
    const before = JSON.stringify(app.scene);
    const sent = bridge.sent.length;
    app.setAppearance("dark");
    expect(JSON.stringify(app.scene)).toBe(before);
    // Nothing is asked of the server and nothing is reported to it.
    expect(bridge.sent.length).toBe(sent);
    app.setAppearance("light");
    expect(bridge.sent.length).toBe(sent);
  });

  it("redraws the main connections in the ink of the ground", async () => {
    const { app, bridge, renderer } = setup();
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: overviewArcs, truncated: false });
    await flush(); // the main connections wait until the buildings stand
    expect(renderer.arcs.length).toBeGreaterThan(0);
    expect(renderer.arcs.every((a) => a.color === ARC_DAY_INK)).toBe(true);
    app.setAppearance("dark");
    expect(renderer.arcs.every((a) => a.color === ARC_NIGHT_INK)).toBe(true);
    app.setAppearance("light");
    expect(renderer.arcs.every((a) => a.color === ARC_DAY_INK)).toBe(true);
  });

  it("does not hand the arcs of a focus to the renderer again: their light pulse must not run twice", () => {
    const { app, bridge, renderer } = setup();
    bridge.receive({ type: "scene", seq: 1, scene: { select: [SERVICE], lens: "relations" }, origin: "llm", timeoutMs: 4000 });
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    const arcs = renderer.arcs;
    const set = vi.spyOn(renderer, "setArcs");
    app.setAppearance("dark");
    expect(renderer.daylight).toBe("deep-dusk");
    expect(set).not.toHaveBeenCalled();
    expect(renderer.arcs).toBe(arcs);
  });

  it("tells a second picture of the city that it is night", () => {
    const { app } = setup();
    const before = app.lensPaint;
    expect(before.night).toBe(false);
    app.setAppearance("dark");
    const after = app.lensPaint;
    expect(after.night).toBe(true);
    expect(after.daylight).toBe("day"); // what the lens asks for is unchanged
    expect(after.version).toBeGreaterThan(before.version);
  });
});

describe("ViewApp: the agent at the airport", () => {
  afterEach(() => vi.useRealTimers());

  /** A view whose server names `agent` in its first `hello` (or none). */
  function open(agent?: string, options: Pick<ViewAppOptions, "now" | "monotonic"> = {}) {
    const bridge = new FakeBridge();
    const renderer = new FakeRenderer();
    const app = new ViewApp(bridge, renderer, { ackWaitMs: 3000, ...options });
    void app.start();
    const hello = (name?: string) => bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1, ...(name ? { agent: name } : {}) });
    bridge.connection(true);
    hello(agent);
    bridge.receive({ type: "model.status", status: { state: "ready", solution: "Shop.sln" } });
    bridge.receive({ type: "city", city: encodeCity(city) });
    return { bridge, renderer, app, hello };
  }

  it("puts an agent that is there when the window opens at its gate at once", () => {
    const { renderer, app } = open("Claude", { now: () => 5000 });
    expect(renderer.agentCalls).toEqual([[[{ name: "Claude", working: false }], "cut"]]);
    expect(app.agentSince).toEqual({ at: 5000, seenArriving: false });
    expect(app.agentWorking).toBe(false);
  });

  it("knows no agent when the server names none", () => {
    const { renderer, app } = open();
    expect(renderer.agentCalls).toEqual([[[], "cut"]]);
    expect(app.agentSince).toBeNull();
    expect(app.agentWorking).toBe(false);
  });

  it("lets the aircraft leave when the server is gone, and land again when it is back", () => {
    let now = 1000;
    const { bridge, renderer, app, hello } = open("Claude", { now: () => now });
    bridge.connection(false);
    expect(renderer.agentCalls.at(-1)).toEqual([[], "fly"]);
    expect(app.agentSince).toBeNull();
    now = 9000;
    bridge.connection(true);
    hello("Claude");
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Claude", working: false }], "fly"]);
    expect(app.agentSince).toEqual({ at: 9000, seenArriving: true });
  });

  it("lands another agent when the server names a new one", () => {
    const { renderer, hello } = open("Claude");
    hello("Codex");
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Codex", working: false }], "fly"]);
  });

  it("counts the agent as working for a while after its scene, applied or suggested", async () => {
    vi.useFakeTimers();
    let clock = 100_000;
    const { bridge, renderer, app } = open("Claude", { monotonic: () => clock, now: () => clock });
    // The scene the server sends for synchronisation is not the agent's.
    bridge.receive({ type: "scene", seq: 1, scene: {}, origin: "server", timeoutMs: 4000 });
    expect(app.agentWorking).toBe(false);

    bridge.receive({ type: "scene", seq: 2, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    expect(app.agentWorking).toBe(true);
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Claude", working: true }], "fly"]);

    // Half a minute later the light is out, without anything else happening.
    clock += 12_000;
    await vi.advanceTimersByTimeAsync(12_000);
    expect(renderer.agentCalls.at(-1)![0]).toEqual([{ name: "Claude", working: true }]);
    clock += 9000;
    await vi.advanceTimersByTimeAsync(9000);
    expect(app.agentWorking).toBe(false);
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Claude", working: false }], "fly"]);

    // A scene that only becomes a suggestion (the user is active) is work as well.
    app.select(app.indexOf(CONTROLLER)!);
    bridge.receive({ type: "scene", seq: 3, scene: { select: [STORE] }, origin: "llm", timeoutMs: 4000 });
    expect(bridge.last("scene.ack")?.report.status).toBe("suggested");
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Claude", working: true }], "fly"]);

    // A second scene keeps the light on: it goes out 20 s after the last one.
    clock += 15_000;
    await vi.advanceTimersByTimeAsync(15_000);
    bridge.receive({ type: "scene", seq: 4, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    clock += 15_000;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(app.agentWorking).toBe(true);
    clock += 6000;
    await vi.advanceTimersByTimeAsync(6000);
    expect(app.agentWorking).toBe(false);
    app.stop();
  });

  it("does not take the work of one agent for that of the next", () => {
    let clock = 0;
    const { bridge, renderer, hello } = open("Claude", { monotonic: () => clock });
    bridge.receive({ type: "scene", seq: 2, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    bridge.connection(false);
    clock = 3000;
    bridge.connection(true);
    hello("Codex");
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Codex", working: false }], "fly"]);
  });

  it("lands and lets go of the agent live, when the server names it later", () => {
    let now = 1000;
    const { bridge, renderer, app } = open(undefined, { now: () => now });
    now = 4000;
    bridge.receive({ type: "agent", agent: "Codex" });
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Codex", working: false }], "fly"]);
    expect(app.agentSince).toEqual({ at: 4000, seenArriving: true });
    const calls = renderer.agentCalls.length;
    bridge.receive({ type: "agent", agent: "Codex" });
    expect(renderer.agentCalls).toHaveLength(calls);
    bridge.receive({ type: "agent", agent: null });
    expect(renderer.agentCalls.at(-1)).toEqual([[], "fly"]);
    expect(app.agent).toBeNull();
  });

  it("follows the signal of every tool call instead of scenes when the server sends it", async () => {
    vi.useFakeTimers();
    let clock = 100_000;
    const bridge = new FakeBridge();
    const renderer = new FakeRenderer();
    const app = new ViewApp(bridge, renderer, { ackWaitMs: 3000, monotonic: () => clock, now: () => clock });
    void app.start();
    bridge.connection(true);
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1, agent: "Claude", activity: true });
    bridge.receive({ type: "city", city: encodeCity(city) });
    // A scene alone is no sign any more: its tool call already sent one.
    bridge.receive({ type: "scene", seq: 2, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    expect(app.agentWorking).toBe(false);
    // A reading call (look) is work too; the light goes out 8 s after the last signal.
    bridge.receive({ type: "agent.activity" });
    expect(app.agentWorking).toBe(true);
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Claude", working: true }], "fly"]);
    clock += 5000;
    await vi.advanceTimersByTimeAsync(5000);
    bridge.receive({ type: "agent.activity" });
    clock += 7000;
    await vi.advanceTimersByTimeAsync(7000);
    expect(app.agentWorking).toBe(true);
    clock += 1100;
    await vi.advanceTimersByTimeAsync(1100);
    expect(app.agentWorking).toBe(false);
    expect(renderer.agentCalls.at(-1)).toEqual([[{ name: "Claude", working: false }], "fly"]);
    app.stop();
  });

  it("works with a renderer that has no airport", () => {
    const bridge = new FakeBridge();
    const renderer = new FakeRenderer();
    (renderer as { setAgents?: unknown }).setAgents = undefined;
    const app = new ViewApp(bridge, renderer);
    void app.start();
    expect(() => bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1, agent: "Claude" })).not.toThrow();
    expect(app.agent).toBe("Claude");
  });
});

describe("ViewApp: the build mode", () => {
  it("sends the changes with its own requests and takes their answers and refusals", () => {
    const bridge = new FakeBridge();
    const app = new ViewApp(bridge, new FakeRenderer());
    void app.start();
    bridge.receive({ type: "city", city: encodeCity(city) });
    const events: string[] = [];
    app.subscribe((e) => {
      if (e.type === "build") events.push(`${e.note.kind}: ${e.note.text}`);
      if (e.type === "error") events.push(`error event: ${e.message}`);
    });
    app.build.setOn(true);
    app.noteBuild(SERVICE);
    app.build.change([{ target: SERVICE, form: "post" }], "InvoiceService: post office");
    const set = bridge.last("zoning.set")!;
    expect(set.requestId).toMatch(/^z/);
    expect(set.changes).toEqual([{ target: SERVICE, form: "post" }]);
    expect(bridge.last("state")!.state.lastActions[0]).toMatchObject({ action: "build", target: SERVICE });
    bridge.receive({ type: "zoning", requestId: set.requestId, before: [{ id: SERVICE, kind: "class", rule: "office" }], entries: [{ id: SERVICE, kind: "class", rule: "office", user: { form: "post" } }] });
    expect(app.build.info(SERVICE)?.user).toEqual({ form: "post" });
    expect(app.build.history.canUndo).toBe(true);
    // A new city may carry what an agent planned meanwhile: the window asks again.
    bridge.receive({ type: "city", city: encodeCity(city) });
    expect(app.build.info(SERVICE)).toBeUndefined();

    app.build.undo();
    const undo = bridge.last("zoning.set")!;
    expect(undo).toMatchObject({ restore: true, changes: [{ target: SERVICE, clear: ["form", "place"] }] });
    bridge.receive({ type: "error", requestId: undo.requestId, code: "bad-zoning", message: "no" });
    expect(app.build.history.canUndo).toBe(true);
    expect(events).toEqual(["done: InvoiceService: post office", "error: no"]);
  });

  it("sends proposals with their own request IDs and takes the list and the refusals of the server", () => {
    const bridge = new FakeBridge();
    const app = new ViewApp(bridge, new FakeRenderer());
    void app.start();
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1, agent: "Codex" });
    bridge.receive({ type: "city", city: encodeCity(city) });
    const events: string[] = [];
    app.subscribe((e) => {
      if (e.type === "proposal") events.push(`${e.note.kind}: ${e.note.text}`);
      if (e.type === "error") events.push(`error event: ${e.message}`);
    });
    app.proposals.create({ title: "Remove it", steps: [{ op: "remove", target: SERVICE }] });
    const create = bridge.last("proposal.create")!;
    expect(create.requestId).toMatch(/^q/);
    expect(create.proposal).toEqual({ title: "Remove it", steps: [{ op: "remove", target: SERVICE }] });
    const entry = { id: 4, title: "Remove it", origin: "user" as const, state: "draft" as const, createdAt: "t", changedAt: "t", steps: [{ op: "remove" as const, target: SERVICE }], preview: [], summary: "Remove it: 1 step.", assumptions: [], basis: "approximation" as const, warnings: [], current: true };
    bridge.receive({ type: "proposals", proposals: [entry], requestId: create.requestId, id: 4 });
    expect(app.proposals.list).toEqual([entry]);
    app.proposals.order(4);
    const order = bridge.last("proposal.order")!;
    expect(order).toMatchObject({ id: 4 });
    bridge.receive({ type: "error", requestId: order.requestId, code: "bad-proposal", message: "The proposal cannot be used." });
    // The window's other answers are not disturbed: an error of a proposal request is the proposals' own.
    expect(events).toEqual(["created: Draft made: “Remove it”. Nothing is ordered yet.", "error: The proposal cannot be used."]);
  });
});

describe("ViewApp: the selection follows renames", () => {
  /** The shop with InvoiceService under a new name, as a new analysis would give it. */
  const renamedCity = (): CityPackage => {
    const m = structuredClone(model);
    const t = m.types.find((x) => x.id === SERVICE)!;
    t.name = "BillingService";
    t.qualifiedName = "Shop.Billing.BillingService";
    t.id = "t:Shop.Core|Shop.Billing.BillingService";
    for (const e of m.edges) {
      if (e.from === SERVICE) e.from = t.id;
      if (e.to === SERVICE) e.to = t.id;
    }
    for (const x of m.types) if (x.outer === SERVICE) x.outer = t.id;
    m.members = (m.members ?? []).filter((x) => x.type !== SERVICE);
    m.memberEdges = [];
    return buildCity(m).city;
  };
  const BILLING_SERVICE = "t:Shop.Core|Shop.Billing.BillingService";

  it("moves the selection to the new ID the city names, and tells the server and the shell", () => {
    const { bridge, app, index } = setup();
    const followed: string[] = [];
    app.subscribe((e) => {
      if (e.type === "followed") followed.push(e.next(SERVICE) ?? "-");
    });
    app.select(index(SERVICE));
    expect(app.scene.select).toEqual([SERVICE]);
    bridge.receive({ type: "city", city: encodeCity(renamedCity()), follow: [[SERVICE, BILLING_SERVICE]] });
    expect(app.scene.select).toEqual([BILLING_SERVICE]);
    expect(bridge.last("state")?.state.scene.select).toEqual([BILLING_SERVICE]);
    expect(followed).toEqual([BILLING_SERVICE]);
    // The details of the one selected building are asked for under its new ID.
    expect(bridge.last("details.request")?.id).toBe(BILLING_SERVICE);
  });

  it("clears a selection the new city does not have instead of keeping an empty card", () => {
    const { bridge, app, index } = setup();
    app.select(index(SERVICE));
    bridge.receive({ type: "city", city: encodeCity(renamedCity()) });
    expect(app.scene.select).toEqual([]);
    expect(bridge.last("state")?.state.scene.select).toEqual([]);
  });

  it("brings a selection that went back as its probable successor once the changes name one, and says it is an estimate", () => {
    const { bridge, app, index } = setup();
    const estimates: [string, string][][] = [];
    app.subscribe((e) => {
      if (e.type === "followed" && e.estimate) estimates.push(e.estimate);
    });
    app.select(index(SERVICE));
    bridge.receive({ type: "city", city: encodeCity(renamedCity()) });
    expect(app.scene.select).toEqual([]);
    const weak: CityChanges = {
      since: "2026-11-26T10:00:00.000Z",
      types: [{ id: BILLING_SERVICE, kind: "renamed", weak: true, fromId: SERVICE, from: "Shop.Billing.InvoiceService" }],
      gone: [],
      counts: { added: 0, moved: 0, renamed: 1, changed: 0, relations: 0, weak: 1, removed: 0, ambiguous: 0 },
    };
    // While the server still compares, nothing is guessed.
    bridge.receive({ type: "changes", changes: null, pending: true });
    expect(app.scene.select).toEqual([]);
    bridge.receive({ type: "changes", changes: weak });
    expect(app.scene.select).toEqual([BILLING_SERVICE]);
    expect(bridge.last("state")?.state.scene.select).toEqual([BILLING_SERVICE]);
    expect(estimates).toEqual([[[SERVICE, BILLING_SERVICE]]]);
    expect(probablyFollowedText(estimates[0]!, () => "BillingService")).toBe("The selection followed InvoiceService to BillingService, probably its new name (an estimate on weak evidence; the lens Changes shows why).");
    // Only once, and not over a choice of the user made meanwhile.
    bridge.receive({ type: "changes", changes: weak });
    expect(estimates).toHaveLength(1);
    const again = setup();
    again.app.select(again.index(SERVICE));
    again.bridge.receive({ type: "city", city: encodeCity(renamedCity()) });
    again.app.select(again.index(CONTROLLER));
    again.bridge.receive({ type: "changes", changes: weak });
    expect(again.app.scene.select).toEqual([CONTROLLER]);
  });

  it("keeps the selection of a city laid out again with the same IDs and sends no state for it", () => {
    const { bridge, app, index } = setup();
    app.select(index(SERVICE));
    const states = bridge.all("state").length;
    bridge.receive({ type: "city", city: encodeCity(city) });
    expect(app.scene.select).toEqual([SERVICE]);
    expect(bridge.all("state").length).toBe(states);
  });
});

describe("lens Changes in the app", () => {
  const changes: CityChanges = {
    since: "2026-11-26T10:00:00.000Z",
    types: [{ id: SERVICE, kind: "renamed", from: "Shop.Billing.OldService" }],
    gone: [],
    counts: { added: 0, moved: 0, renamed: 1, changed: 0, relations: 0, weak: 0, removed: 0, ambiguous: 0 },
  };

  it("leaves the city in daylight until changes come, then paints them; a re-layout keeps them", () => {
    const { bridge, app, renderer, index } = setup();
    bridge.receive({ type: "changes", changes: null, pending: true });
    app.setLens("changes");
    expect(app.changesPending).toBe(true);
    expect(renderer.daylight).toBe("day");
    expect(renderer.colors).toBeNull();
    const version = app.changesVersion;
    bridge.receive({ type: "changes", changes });
    expect(app.changesVersion).toBe(version + 1);
    expect(app.changesPending).toBe(false);
    expect(renderer.daylight).toBe("dusk");
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Dimmed).toBeTruthy();
    // The same city laid out again: the changes still hang on its IDs.
    bridge.receive({ type: "city", city: encodeCity(city) });
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    app.setChangesFilter({ relations: false });
    expect(app.changesFilter).toEqual({ relations: false });
  });

  it("paints the lens when it comes from another lens without arcs, and takes its paint away when it goes", () => {
    const { bridge, app, renderer, index } = setup();
    bridge.receive({ type: "changes", changes });
    // Structure, Unused and Changes ask the server for no arcs: the change of lens alone has to paint.
    app.setLens("structure");
    expect(renderer.daylight).toBe("day");
    app.setLens("changes");
    expect(renderer.daylight).toBe("dusk");
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Dimmed).toBeTruthy();
    expect(renderer.colors).not.toBeNull();
    app.setLens("structure");
    expect(renderer.daylight).toBe("day");
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Dimmed).toBe(0);
    expect(renderer.colors).toBeNull();
  });
});

describe("ViewApp: buildings under construction", () => {
  class SiteRenderer extends FakeRenderer {
    sites: (ConstructionSites | null)[] = [];
    setConstruction(s: ConstructionSites | null) {
      this.sites.push(s);
    }
  }
  function siteSetup() {
    const bridge = new FakeBridge();
    const renderer = new SiteRenderer();
    const app = new ViewApp(bridge, renderer, { ackWaitMs: 3000 });
    void app.start();
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1 });
    bridge.receive({ type: "model.status", status: { state: "ready", solution: "Shop.sln" } });
    bridge.receive({ type: "city", city: encodeCity(city) });
    return { bridge, renderer, app, index: (id: string) => app.indexOf(id)! };
  }
  const NOW = Date.now();
  const info = (types: ConstructionInfo["types"]): ConstructionInfo => ({ since: "commit", files: types.length, types, districts: [], newFiles: [], summaryFrom: 10 });

  it("hands the sites of each message to the renderer; null and an empty list take them down", () => {
    const s = siteSetup();
    expect(s.app.construction).toBeNull();
    s.bridge.receive({ type: "construction", construction: info([{ id: SERVICE, change: "modified", parts: [{ file: 0, change: "modified", lines: [[90, 92]] }], at: NOW }, { id: "t:Nowhere|X", change: "added", parts: [], at: NOW }]) });
    expect(s.app.construction?.types).toHaveLength(2);
    expect(s.renderer.sites.at(-1)).toEqual({ buildings: [{ node: s.index(SERVICE), kind: "renovation", at: NOW }], districts: [] });
    const version = s.app.constructionVersion;
    s.bridge.receive({ type: "construction", construction: info([]) });
    expect(s.renderer.sites.at(-1)).toBeNull();
    s.bridge.receive({ type: "construction", construction: null });
    expect(s.renderer.sites.at(-1)).toBeNull();
    expect(s.app.construction).toBeNull();
    expect(s.app.constructionVersion).toBe(version + 2);
  });

  it("a new city gets the sites again (the renderer forgets them on load)", () => {
    const s = siteSetup();
    s.bridge.receive({ type: "construction", construction: info([{ id: STORE, change: "deleted", parts: [{ file: 0, change: "deleted" }], at: NOW }]) });
    const calls = s.renderer.sites.length;
    s.bridge.receive({ type: "city", city: encodeCity(city) });
    expect(s.renderer.sites.length).toBe(calls + 1);
    expect(s.renderer.sites.at(-1)?.buildings).toEqual([{ node: s.index(STORE), kind: "demolition", at: NOW }]);
  });

  it("a renderer without sites and a window without the message work as before", () => {
    const { bridge, renderer, app } = setup();
    expect(() => bridge.receive({ type: "construction", construction: info([{ id: SERVICE, change: "modified", parts: [], at: NOW }]) })).not.toThrow();
    expect(app.construction?.types).toHaveLength(1);
    expect(renderer.loaded).not.toBeNull();
  });

  it("the opened building marks the floors whose lines changed, and follows the next message", () => {
    const s = siteSetup();
    s.app.openCode(SERVICE);
    s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: { path: "src/Shop.Core/Billing/InvoiceService.cs", language: "csharp", startLine: 1, text: "class A {}", type: SERVICE, file: 0, files: 1 } });
    const details: TypeDetails = {
      id: SERVICE,
      qualifiedName: "Shop.Billing.InvoiceService",
      kind: "class",
      access: "public",
      modifiers: [],
      files: [{ path: "src/Shop.Core/Billing/InvoiceService.cs", start: 12, end: 310 }],
      metrics: { loc: 300, members: 2 },
      members: [
        { id: "m:A", name: "Issue", kind: "method", access: "public", file: 0, start: 20, end: 80, loc: 61 },
        { id: "m:B", name: "Export", kind: "method", access: "public", file: 0, start: 90, end: 200, loc: 111 },
      ],
      counts: { incoming: 0, outgoing: 0 },
    };
    s.bridge.receive({ type: "details", requestId: s.bridge.last("details.request")!.requestId, details });
    expect(s.renderer.cut!.slabs).toHaveLength(2);
    expect(s.renderer.cut!.slabs.some((x) => x.construction)).toBe(false);
    s.bridge.receive({ type: "construction", construction: info([{ id: SERVICE, change: "modified", parts: [{ file: 0, change: "modified", lines: [[95, 96]] }], at: NOW }]) });
    // Only the floor of Export (lines 90–200) carries the scaffold.
    expect(s.renderer.cut!.slabs.map((x) => x.construction === true)).toEqual([false, true]);
    s.bridge.receive({ type: "construction", construction: null });
    expect(s.renderer.cut!.slabs.some((x) => x.construction)).toBe(false);
  });
});

describe("tours", () => {
  afterEach(() => vi.useRealTimers());
  const tourInfo = (over: Partial<TourInfo> = {}): TourInfo => ({
    id: 3,
    title: "A first look",
    lang: "en",
    level: "developer",
    origin: "agent",
    stations: [{ title: "InvoiceService", text: "Here invoices are issued.", symbols: [{ id: SERVICE, label: "InvoiceService" }], seconds: 5 }],
    total: 5,
    index: 0,
    state: "playing",
    ...over,
  });
  const tourEvents = (app: ViewApp) => {
    const events: ViewAppEvent[] = [];
    app.subscribe((e) => {
      if (e.type === "tour" || e.type === "tourArrived") events.push(e);
    });
    return events;
  };

  it("keeps the tour and the saved tours the server sends, and passes the tour on", () => {
    const { bridge, app } = setup();
    const events = tourEvents(app);
    bridge.receive({ type: "tour", tour: tourInfo() });
    bridge.receive({ type: "tours", tours: [{ name: "intro", title: "Intro", stations: 2, outdated: 0, level: "beginner", lang: "en", origin: "reviewed", problems: 0 }] });
    expect(app.tour?.title).toBe("A first look");
    expect(app.tourFiles.map((f) => f.name)).toEqual(["intro"]);
    expect(events).toEqual([{ type: "tour", tour: tourInfo() }]);
    bridge.receive({ type: "tour", tour: null });
    expect(app.tour).toBeNull();
  });

  it("says a station's scene arrived only once the camera has arrived, with the station it belongs to", async () => {
    const { bridge, renderer, app } = setup();
    const events = tourEvents(app);
    renderer.holdFlights = true;
    bridge.receive({ type: "tour", tour: tourInfo() });
    bridge.receive({ type: "scene", seq: 4, scene: { select: [SERVICE], lens: "overview", camera: { frame: [SERVICE] } }, origin: "tour", timeoutMs: 4000, tour: { id: 3, index: 0 } });
    await flush();
    expect(events.filter((e) => e.type === "tourArrived")).toHaveLength(0);
    expect(bridge.all("scene.ack")).toHaveLength(0);
    renderer.arrive();
    await flush();
    expect(bridge.last("scene.ack")?.seq).toBe(4);
    expect(events.filter((e) => e.type === "tourArrived")).toEqual([expect.objectContaining({ type: "tourArrived", id: 3, index: 0, fallback: false, camera: true })]);
  });

  it("says so after the time limit when the camera never arrives, marked as a fallback", async () => {
    vi.useFakeTimers();
    const { bridge, renderer, app } = setup();
    const events = tourEvents(app);
    renderer.holdFlights = true;
    bridge.receive({ type: "scene", seq: 5, scene: { select: [SERVICE], camera: { frame: [SERVICE] } }, origin: "tour", timeoutMs: 4000, tour: { id: 3, index: 1 } });
    await vi.advanceTimersByTimeAsync(3000);
    expect(bridge.last("scene.ack")?.seq).toBe(5);
    expect(events.at(-1)).toMatchObject({ type: "tourArrived", id: 3, index: 1, fallback: true, camera: false });
  });

  it("a scene of another origin is no station", async () => {
    const { bridge, app } = setup();
    const events = tourEvents(app);
    bridge.receive({ type: "scene", seq: 6, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(bridge.last("scene.ack")?.seq).toBe(6);
    expect(events).toHaveLength(0);
  });

  it("a tour scene is applied even right after a user input: the tour is the user's own", async () => {
    const { bridge, app, index } = setup();
    app.select(index(STORE));
    bridge.receive({ type: "scene", seq: 7, scene: { select: [SERVICE], camera: { frame: [SERVICE] } }, origin: "tour", timeoutMs: 4000, tour: { id: 3, index: 0 } });
    await flush();
    expect(bridge.last("scene.ack")?.report.status).toBe("applied");
    expect(app.scene.select).toEqual([SERVICE]);
  });

  it("tour controls and questions are no user input: neither lastActions nor userActiveAt changes", () => {
    const { bridge, app } = setup();
    const before = bridge.all("state").length;
    app.sendTour({ type: "tour.control", action: "pause", at: 0 });
    app.sendTour({ type: "tour.question", text: "Why?", at: 0 });
    expect(bridge.all("state")).toHaveLength(before);
    expect(bridge.last("tour.control")).toEqual({ type: "tour.control", action: "pause", at: 0 });
    expect(bridge.last("tour.question")).toEqual({ type: "tour.question", text: "Why?", at: 0 });
  });

  it("navigation in the city during a tour is a user action, which the server takes as a pause", () => {
    const { bridge, app } = setup();
    bridge.receive({ type: "tour", tour: tourInfo() });
    app.noteCamera();
    expect(bridge.last("state")?.state.lastActions[0]).toMatchObject({ action: "camera" });
  });
});

describe("ViewApp: lenses Complexity and Layers", () => {
  it("turns the city to dusk by complexity and repaints only colours when the metric changes", () => {
    const { bridge, renderer, app, index } = setup();
    app.setLens("complexity");
    expect(app.metric).toBe("complexity");
    expect(renderer.daylight).toBe("dusk");
    expect(app.lensPaint.strongest).toBe(true);
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    const colors = renderer.colors;
    app.setMetric("lines");
    expect(app.scene.metric).toBe("lines");
    expect(app.metric).toBe("lines");
    expect(renderer.colors).not.toEqual(colors);
    // The user's choice reaches the server with the scene, so the agent and look see it.
    expect(bridge.last("state")?.state.scene.metric).toBe("lines");
    expect(bridge.last("state")?.state.lastActions[0]).toMatchObject({ action: "lens", target: "complexity" });
    // The same metric again changes nothing.
    const version = app.lensPaint.version;
    app.setMetric("lines");
    expect(app.lensPaint.version).toBe(version);
  });

  it("keeps the city in daylight for a metric the model does not carry", () => {
    const { renderer, app } = setup();
    app.setLens("complexity");
    app.setMetric("cognitive");
    expect(app.lensPaint.daylight).toBe("day");
    expect(renderer.daylight).toBe("day");
  });

  it("colours by layer by day, by role on request, with the patterns of the origin", () => {
    const { renderer, app, index } = setup();
    app.setLens("layers");
    expect(app.metric).toBe("layer");
    expect(renderer.daylight).toBe("day");
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Hatched).toBeTruthy();
    expect(renderer.states[index("t:Shop.Core|Shop.Billing.Invoice")]! & NodeState.Dotted).toBeTruthy();
    app.setMetric("role");
    expect(app.metric).toBe("role");
    // InvoiceController's role is a fact: no pattern.
    expect(renderer.states[index(CONTROLLER)]! & (NodeState.Hatched | NodeState.Dotted)).toBe(0);
  });

  it("brings back the metric last chosen in a lens after the other lens changed it", () => {
    const { app } = setup();
    app.setLens("complexity");
    app.setMetric("fanIn");
    app.setLens("layers");
    app.setMetric("role");
    expect(app.scene.metric).toBe("role");
    app.setLens("complexity");
    expect(app.scene.metric).toBe("fanIn");
    app.setLens("layers");
    expect(app.metric).toBe("role");
  });

  it("follows the metric of a scene from the agent and repaints", async () => {
    const { bridge, renderer, app } = setup({ now: () => 1_000_000 });
    bridge.receive({ type: "scene", seq: 1, scene: { lens: "complexity", metric: "members" }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(bridge.last("scene.ack")?.report.status).toBe("applied");
    expect(app.metric).toBe("members");
    expect(renderer.daylight).toBe("dusk");
    const colors = renderer.colors;
    bridge.receive({ type: "scene", seq: 2, scene: { metric: "lines" }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(app.metric).toBe("lines");
    expect(renderer.colors).not.toEqual(colors);
  });

  it("saves the metric with a bookmark and brings it back", () => {
    const { bridge, app } = setup();
    app.setLens("complexity");
    app.setMetric("lines");
    app.saveBookmark("Big");
    expect(bridge.last("bookmark.save")?.bookmark).toMatchObject({ lens: "complexity", metric: "lines" });
    app.setMetric("fanOut");
    app.restoreView({ select: [], lens: "complexity", metric: "lines", focus: null });
    expect(app.metric).toBe("lines");
    // A bookmark of the lens without a metric shows the lens's default.
    app.restoreView({ select: [], lens: "complexity", focus: null });
    expect(app.scene.metric).toBeUndefined();
    expect(app.metric).toBe("complexity");
    app.setLens("overview");
    app.saveBookmark("Plain");
    expect(bridge.last("bookmark.save")?.bookmark.metric).toBeUndefined();
  });
});

describe("ViewApp: the lens Path", () => {
  const PROGRAM = "t:Shop.Web|Shop.Web.Program";

  it("shows the gates without a selection and the way from the nearest gate with one, drawn in the window", async () => {
    const { renderer, app, index } = setup();
    // Arcs wait while the city grows at its first start.
    await new Promise((r) => setTimeout(r, 20));
    app.setLens("path");
    expect(renderer.daylight).toBe("dusk");
    expect(app.pathAnswer?.mode).toBe("gates");
    expect(renderer.states[index(PROGRAM)]! & NodeState.Highlighted).toBeTruthy();
    expect(renderer.labels.some((l) => l.at !== undefined)).toBe(true);
    app.select(index(SERVICE));
    expect(app.pathAnswer?.mode).toBe("gate");
    expect(renderer.arcs.length).toBeGreaterThan(0);
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    app.setLens("overview");
    expect(renderer.daylight).toBe("day");
  });

  it("puts the question into the scene, the history and bookmarks; the way in front is the window's own", () => {
    const { bridge, app, index } = setup();
    app.setLens("path");
    app.select(index(SERVICE));
    app.setPath("onward");
    expect(app.scene.path).toBe("onward");
    expect(app.pathAnswer?.mode).toBe("onward");
    expect(bridge.last("state")?.state.scene.path).toBe("onward");
    app.saveBookmark("Onward");
    expect(bridge.last("bookmark.save")?.bookmark).toMatchObject({ lens: "path", path: "onward" });
    // Asking the question the selection implies clears the field.
    app.setPath(null);
    expect(app.scene.path).toBeUndefined();
    expect(app.pathAnswer?.mode).toBe("gate");
    app.restoreView({ select: [SERVICE], lens: "path", path: "onward", focus: null });
    expect(app.scene.path).toBe("onward");
    app.setPath(null);
    // A way beyond the ways there are is the last one; a new answer starts at the first.
    const ways = app.pathAnswer?.mode === "gate" ? app.pathAnswer.gates.length : 0;
    app.setPathWay(99);
    expect(app.pathView.way).toBe(Math.max(0, ways - 1));
    app.setPath("onward");
    expect(app.pathView.way).toBe(0);
  });

  it("walks the way in front as a tour of its own: the tour bar steps it, a click in the city pauses it", async () => {
    const { bridge, app, index } = setup();
    const events: ViewAppEvent[] = [];
    app.subscribe((e) => {
      if (e.type === "tour" || e.type === "tourArrived") events.push(e);
    });
    app.setLens("path");
    app.select(index(SERVICE));
    expect(app.walkPath()).toBe(true);
    expect(app.localTour).toBe(true);
    const tour = app.tour!;
    expect(tour.state).toBe("playing");
    expect(tour.index).toBe(0);
    await flush();
    // The station arrived: the bar hears it, the server hears no ack for a scene it never sent.
    expect(events.filter((e) => e.type === "tourArrived")).toEqual([expect.objectContaining({ id: tour.id, index: 0 })]);
    expect(bridge.all("scene.ack")).toHaveLength(0);
    expect(app.scene).toMatchObject({ select: [SERVICE], lens: "path" });
    // The bar's controls stay in the window.
    const sent = bridge.all("tour.control").length;
    app.sendTour({ type: "tour.control", action: "next", at: 0 });
    expect(bridge.all("tour.control")).toHaveLength(sent);
    expect(app.tour!.index).toBe(1);
    expect(app.pathView.station).toBe(1);
    // A question has no agent to go to: it pauses the walk.
    app.sendTour({ type: "tour.question", text: "Why?", at: 1 });
    expect(bridge.all("tour.question")).toHaveLength(0);
    expect(app.tour).toMatchObject({ state: "paused", pausedBy: "question" });
    app.sendTour({ type: "tour.control", action: "resume", at: 1 });
    expect(app.tour!.state).toBe("playing");
    // The human leads: selecting something pauses it.
    app.select(index(STORE));
    expect(app.tour).toMatchObject({ state: "paused", pausedBy: "user" });
    // A tour of the server takes its place.
    bridge.receive({ type: "tour", tour: { id: 3, title: "Server", lang: "en", level: "developer", origin: "reviewed", stations: [], total: 2, index: 0, state: "playing" } });
    expect(app.localTour).toBe(false);
    expect(app.tour?.id).toBe(3);
  });

  it("has nothing to walk without a way", () => {
    const { app } = setup();
    app.setLens("path");
    expect(app.walkPath()).toBe(false);
    expect(app.localTour).toBe(false);
  });

  it("plans the walk as the user's tour with the documentation summaries that came, the server tour still known", async () => {
    const { bridge, app, index } = setup();
    expect(await app.walkForTour(10)).toBeNull();
    // An unsaved tour of the user's on the server: the walk covers it in the bar, serverTour still names it.
    bridge.receive({ type: "tour", tour: { id: 7, title: "Mine", lang: "en", level: "developer", origin: "reviewed", stations: [], total: 1, index: 0, state: "ended", edited: "unsaved" } });
    app.setLens("path");
    app.select(index(SERVICE));
    expect(app.walkPath()).toBe(true);
    const walk = app.tour!;
    expect(walk.id).not.toBe(7);
    expect(app.serverTour).toMatchObject({ id: 7, edited: "unsaved" });
    const asked = bridge.all("details.request");
    expect(asked.length).toBeGreaterThan(0);
    const planning = app.walkForTour(2000);
    // The first station's type has a summary; the others have none.
    asked.forEach((r, i) => bridge.receive({ type: "details", requestId: r.requestId, details: { id: r.id, qualifiedName: `Shop.T${i}`, summary: r.id === asked[0]!.id ? "Makes the invoices." : undefined } as never }));
    const tour = (await planning)!;
    expect(tour.stations).toHaveLength(walk.stations.length);
    expect(tour.stations.filter((s) => s.text.includes("Its documentation: Makes the invoices."))).toHaveLength(1);
    expect(tour.stations.map((s) => s.title)).toEqual(walk.stations.map((s) => s.title));
    // The walk ends: no tour to plan from it.
    app.endWalk();
    expect(app.localTour).toBe(false);
    expect(app.tour?.id).toBe(7);
    expect(await app.walkForTour(10)).toBeNull();
  });

  it("does not wait for summaries that never come longer than it was told", async () => {
    const { app, index } = setup();
    app.setLens("path");
    app.select(index(SERVICE));
    app.walkPath();
    const start = Date.now();
    const tour = await app.walkForTour(120);
    expect(tour?.stations.length).toBe(app.tour!.stations.length);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it("offers to take over only the walk of the question the lens asks now", () => {
    const { app, index } = setup();
    app.setLens("path");
    app.select(index(SERVICE));
    expect(app.walkShown).toBe(false);
    app.walkPath();
    expect(app.walkShown).toBe(true);
    // Another question: the walk is still there (the panel Tours names it), but not the one the lens shows.
    app.setPath("onward");
    expect(app.localTour).toBe(true);
    expect(app.walkShown).toBe(false);
    app.setPath(null);
    expect(app.walkShown).toBe(true);
    app.setLens("overview");
    expect(app.walkShown).toBe(false);
  });
});

describe("ViewApp: the lens Hotspots", () => {
  const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
  /** A history for the city shown (as the server encodes it): changes per type ID, the rest 0. */
  const churnOf = (c: CityPackage, changes: Record<string, number>, state: "ready" | "pending" | "none" = "ready"): EncodedCityChurn => {
    const base = churnState(c, state === "ready" ? "pending" : state, state === "none" ? "no-git" : undefined);
    if (state !== "ready") return encodeChurn(base);
    const n = c.nodeCount;
    const churn: CityChurn = { info: { ...base.info, state: "ready", head: "a1b2c3d", headAt: "2026-11-27T10:00:00.000Z", commits: 50, counted: 50 }, changes: new Uint16Array(n), authors: new Uint8Array(n), lastDay: new Uint16Array(n), bits: new Uint8Array(n) };
    for (let i = 0; i < n; i++) {
      const v = changes[c.strings[c.idRef[i]!]!];
      if (v !== undefined) churn.changes![i] = v;
    }
    return encodeChurn(churn);
  };

  it("stays in daylight until the history comes, then turns to dusk with the hotspots glowing", () => {
    const { bridge, renderer, app, index } = setup();
    app.setLens("hotspots");
    expect(app.metric).toBe("complexity");
    expect(app.hotspotHistory).toEqual({ info: null, churn: null, carried: false, updating: false });
    expect(renderer.daylight).toBe("day");
    bridge.receive({ type: "churn", churn: churnOf(city, {}, "pending") });
    expect(app.hotspotHistory.info?.state).toBe("pending");
    expect(renderer.daylight).toBe("day");
    bridge.receive({ type: "churn", churn: churnOf(city, { [SERVICE]: 30, [INVOICE]: 40 }) });
    expect(renderer.daylight).toBe("dusk");
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    // Changed very often but simple: not a hotspot, so it recedes.
    expect(renderer.states[index(INVOICE)]! & NodeState.Dimmed).toBeTruthy();
    expect(renderer.labels.map((l) => l.text)).toEqual(["InvoiceService · 37 × 30"]);
  });

  it("paints a new commit in place, keeps the history shown while a newer one is read, and drops it for none", () => {
    const { bridge, renderer, app, index } = setup();
    app.setLens("hotspots");
    bridge.receive({ type: "churn", churn: churnOf(city, { [SERVICE]: 30 }) });
    const days: string[] = [];
    const set = renderer.setDaylight.bind(renderer);
    renderer.setDaylight = (d) => {
      days.push(d);
      set(d);
    };
    // A new commit: a new history for the same city, painted at once, never through daylight.
    bridge.receive({ type: "churn", churn: churnOf(city, { [SERVICE]: 30, [CONTROLLER]: 12 }) });
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Highlighted).toBeTruthy();
    // A newer history is read: the one shown stays.
    bridge.receive({ type: "churn", churn: churnOf(city, {}, "pending") });
    expect(app.hotspotHistory.updating).toBe(true);
    expect(app.hotspotHistory.churn).not.toBeNull();
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((d) => d === "dusk")).toBe(true);
    // No history any more (Git went away): daylight, and why.
    bridge.receive({ type: "churn", churn: churnOf(city, {}, "none") });
    expect(app.hotspotHistory.churn).toBeNull();
    expect(app.hotspotHistory.info).toMatchObject({ state: "none", reason: "no-git" });
    expect(renderer.daylight).toBe("day");
    // Not followed: the server says so with the reason; refused Git carries what keeps it from being called.
    bridge.receive({ type: "churn", churn: encodeChurn(churnState(city, "none", "off")) });
    expect(app.hotspotHistory.info).toMatchObject({ state: "none", reason: "off" });
    bridge.receive({ type: "churn", churn: encodeChurn(churnState(city, "none", "refused", { kind: "program", setting: "core.fsmonitor" })) });
    expect(app.hotspotHistory.info).toMatchObject({ state: "none", reason: "refused", refused: { kind: "program", setting: "core.fsmonitor" } });
    expect(renderer.daylight).toBe("day");
    // `null`: no model, so no history either; the lens waits.
    bridge.receive({ type: "churn", churn: null });
    expect(app.hotspotHistory.info).toBeNull();
    expect(app.hotspotHistory.churn).toBeNull();
  });

  it("carries the history over to a new analysis by ID until its own comes, without passing through daylight", () => {
    const { bridge, renderer, app, index } = setup();
    app.setLens("hotspots");
    bridge.receive({ type: "churn", churn: churnOf(city, { [SERVICE]: 30 }) });
    // A new analysis: a new city package of the same solution.
    bridge.receive({ type: "city", city: encodeCity(buildCity(model).city) });
    expect(app.hotspotHistory).toMatchObject({ carried: true, updating: true, info: null });
    expect(renderer.daylight).toBe("dusk");
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    // The server says it reads the history for the new city: the carried one stays.
    bridge.receive({ type: "churn", churn: churnOf(app.cityPackage!, {}, "pending") });
    expect(app.hotspotHistory.carried).toBe(true);
    expect(renderer.daylight).toBe("dusk");
    // Its own arrives.
    bridge.receive({ type: "churn", churn: churnOf(app.cityPackage!, { [SERVICE]: 31 }) });
    expect(app.hotspotHistory).toMatchObject({ carried: false, updating: false });
    // A history of another length (it came late, for a city before) is not this city's.
    bridge.receive({ type: "churn", churn: churnOf({ ...app.cityPackage!, nodeCount: app.cityPackage!.nodeCount + 1 } as CityPackage, {}) });
    expect(app.hotspotHistory.info).toBeNull();
    expect(app.hotspotHistory.churn).not.toBeNull();
  });

  it("remembers its metric apart from the lens Complexity, and only one it weighs", () => {
    const { app } = setup();
    app.setLens("hotspots");
    app.setMetric("lines");
    expect(app.metric).toBe("lines");
    app.setLens("complexity");
    app.setMetric("fanIn");
    app.setLens("hotspots");
    expect(app.scene.metric).toBe("lines");
    // A metric of Complexity alone is not weighed: the default.
    app.setMetric("members");
    expect(app.metric).toBe("complexity");
    app.restoreView({ select: [], lens: "hotspots", metric: "lines", focus: null });
    expect(app.metric).toBe("lines");
  });

  it("counts every message of the history and a history carried over to a new city, for the keys of the window", () => {
    const { bridge, app } = setup();
    const version = app.churnVersion;
    bridge.receive({ type: "churn", churn: churnOf(city, {}, "pending") });
    expect(app.churnVersion).toBe(version + 1);
    bridge.receive({ type: "churn", churn: churnOf(city, { [SERVICE]: 30 }) });
    expect(app.churnVersion).toBe(version + 2);
    bridge.receive({ type: "churn", churn: null });
    expect(app.churnVersion).toBe(version + 3);
    bridge.receive({ type: "churn", churn: churnOf(city, { [SERVICE]: 30 }) });
    // The same city laid out again takes the history over by ID until its own comes.
    bridge.receive({ type: "city", city: encodeCity(city) });
    expect(app.churnVersion).toBe(version + 5);
    expect(app.hotspotHistory.carried).toBe(true);
  });
});

describe("ViewApp: key F in the lens Path", () => {
  it("frames every station of the way in front; without a way the selection as everywhere", () => {
    const { renderer, app, index } = setup();
    app.setLens("path");
    app.setSelection([CONTROLLER, STORE]);
    const way = app.pathAnswer?.mode === "between" ? app.pathAnswer.ways[0] : undefined;
    expect(way?.stations.length).toBeGreaterThanOrEqual(3);
    renderer.frames = [];
    app.frameSelection();
    expect(renderer.frames[0]!.nodes).toEqual(way!.stations.map((s) => s.node));
    expect(renderer.frames[0]!.nodes).toContain(index(SERVICE));
    expect(app.scene.camera?.frame).toEqual(way!.stations.map((s) => app.idOf(s.node)));
    // The gates (no selection): F frames as everywhere.
    app.setSelection([]);
    renderer.frames = [];
    app.frameSelection();
    expect(renderer.frames[0]!.nodes).toEqual([]);
    // In another lens F frames the selection, not the way.
    app.setSelection([CONTROLLER, STORE]);
    app.setLens("overview");
    renderer.frames = [];
    app.frameSelection();
    expect(renderer.frames[0]!.nodes).toEqual([index(CONTROLLER), index(STORE)]);
  });
});

describe("ViewApp: the city chronicle", () => {
  const since = "2026-11-26T16:40:00.000Z";
  const visitChanges: CityChanges = {
    since,
    types: [{ id: CONTROLLER, kind: "changed" }],
    gone: [],
    counts: { added: 0, moved: 0, renamed: 0, changed: 1, relations: 0, weak: 0, removed: 0, ambiguous: 0 },
  };
  const analysisChanges: CityChanges = {
    since: "2026-11-27T06:00:00.000Z",
    types: [{ id: SERVICE, kind: "renamed", from: "Shop.Billing.OldService" }],
    gone: [],
    counts: { added: 0, moved: 0, renamed: 1, changed: 0, relations: 0, weak: 0, removed: 0, ambiguous: 0 },
  };
  const report = {
    before: { analyzedAt: since, types: 3, provider: "test" },
    after: { analyzedAt: "", types: 3, provider: "test" },
    counts: { added: 0, removed: 0, ambiguous: 0, renamed: 0, moved: 0, regrouped: 0, reidentified: 0, changed: 1, grown: 0, shrunk: 0, relations: 0, weak: 0 },
    hot: [],
    hotCities: [],
    districts: { added: [], removed: [], renamed: [], count: { added: 0, removed: 0, renamed: 0 } },
    cities: { added: [], removed: [], renamed: [] },
    regions: [],
    architecture: { layering: 0, projectCycles: 0, districtCycles: 0 },
    types: [],
    city: visitChanges,
  };

  it("keeps the chronicle and lets the lens Changes paint the changes since the last visit", () => {
    const { bridge, app, renderer, index } = setup();
    expect(app.visitBasis.available).toBe(false);
    expect(app.visitBasis.reason).toMatch(/older version/);
    bridge.receive({ type: "changes", changes: analysisChanges });
    bridge.receive({ type: "chronicle", chronicle: { visit: "2026-11-27T06:00:00.000Z", since, visits: [], pending: true } });
    expect(app.visitBasis).toMatchObject({ available: true, pending: true });
    app.setLens("changes");
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
    const version = app.changesVersion;
    app.setChangesFilter({ relations: false, visit: true });
    expect(app.changesVersion).toBe(version + 1);
    // The report is still being made: the lens waits in daylight and says it compares.
    expect(app.changes).toBeNull();
    expect(app.changesPending).toBe(true);
    expect(renderer.daylight).toBe("day");
    bridge.receive({ type: "chronicle", chronicle: { visit: "2026-11-27T06:00:00.000Z", since, visits: [], report, summary: "1 type changed" } });
    expect(app.chronicle?.report).toBeDefined();
    expect(app.changes).toBe(visitChanges);
    expect(app.analysisChanges).toBe(analysisChanges);
    expect(renderer.daylight).toBe("dusk");
    expect(renderer.states[index(CONTROLLER)]! & NodeState.Highlighted).toBeTruthy();
    expect(renderer.states[index(SERVICE)]! & NodeState.Dimmed).toBeTruthy();
    // Back to the last analysis.
    app.setChangesFilter({ relations: false, visit: false });
    expect(app.changes).toBe(analysisChanges);
    expect(renderer.states[index(SERVICE)]! & NodeState.Highlighted).toBeTruthy();
  });

  it("a window that comes to the front is a sign, no input: presentAt, at most every 15 s, only from the leading window", async () => {
    let now = 1_000_000;
    const { bridge, app } = setup({ now: () => now });
    bridge.connection(true);
    const before = bridge.all("state").length;
    app.notePresent();
    const state = bridge.last("state")!.state;
    expect(bridge.all("state")).toHaveLength(before + 1);
    expect(state.presentAt).toBe(now);
    expect(state.userActiveAt).toBe(0);
    expect(state.lastActions).toEqual([]);
    // Again at once: nothing new to say.
    app.notePresent();
    expect(bridge.all("state")).toHaveLength(before + 1);
    // A scene of the agent right after it is applied, not turned into a suggestion.
    bridge.receive({ type: "scene", seq: 3, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(bridge.last("scene.ack")?.report.status).toBe("applied");
    // Later input carries the sign on.
    now += 16_000;
    app.noteCamera();
    expect(bridge.last("state")!.state.presentAt).toBe(1_000_000);
    // A window that does not lead says nothing.
    bridge.receive({ type: "views.lead", viewId: "other", generation: 2 });
    now += 16_000;
    const count = bridge.all("state").length;
    app.notePresent();
    expect(bridge.all("state")).toHaveLength(count);
  });
});

describe("ViewApp: analysis, surveying anew and the state of the lens Relations", () => {
  it("reports what the lens Relations draws around the selection once the arcs are there", () => {
    const { bridge, app } = setup();
    bridge.connection(true);
    app.setLens("relations");
    app.select(app.indexOf(SERVICE)!);
    // The arcs are not there yet: no counts that would be wrong.
    expect(bridge.last("state")?.state.relations).toBeUndefined();
    const request = bridge.last("arcs.request")!;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    expect(bridge.last("state")?.state.relations).toEqual({ incoming: 1, outgoing: 1, collapse: "building" });
    // The same answer again reports nothing new; outside the lens the field is gone.
    const count = bridge.all("state").length;
    bridge.receive({ type: "arcs", requestId: request.requestId, arcs: relationsArcs, truncated: false });
    expect(bridge.all("state")).toHaveLength(count);
    app.setLens("overview");
    expect(bridge.last("state")?.state.relations).toBeUndefined();
  });

  it("knows since when the status is in its phase, and routes the answers to surveying anew", () => {
    let now = 5_000;
    const { bridge, app } = setup({ now: () => now });
    const since = app.statusSince;
    expect(since).not.toBeNull();
    now = 6_000;
    bridge.receive({ type: "model.status", status: { state: "ready", solution: "Shop.sln", counts: { projects: 2, types: 9, members: 1, edges: 1 } } });
    expect(app.statusSince).toBe(since);
    bridge.receive({ type: "model.status", status: { state: "loading", solution: "Shop.sln", counts: { projects: 2, types: 9, members: 1, edges: 1 } } });
    expect(app.statusSince).toBe(6_000);

    const events: ViewAppEvent[] = [];
    app.subscribe((e) => events.push(e));
    expect(app.cityActions.resurvey()).toBe(true);
    const asked = bridge.last("resurvey")!;
    expect(asked.requestId).toMatch(/^v/);
    const info = { kind: "resurvey" as const, at: "2026-11-27T13:05:00.000Z", moved: 3, buildings: 9, before: { width: 100, depth: 300 }, after: { width: 180, depth: 160 } };
    bridge.receive({ type: "resurveyed", requestId: asked.requestId!, resurvey: info });
    expect(events.find((e) => e.type === "city")).toMatchObject({ type: "city", note: { kind: "surveyed", info } });
    // A refused new analysis reaches the window as a note, not as a general error.
    app.cityActions.reanalyze();
    const again = bridge.last("reanalyze")!;
    bridge.receive({ type: "error", requestId: again.requestId!, code: "no-provider", message: "Only the agent can analyse this solution again." });
    expect(events.filter((e) => e.type === "error")).toHaveLength(0);
    expect(events.at(-2)).toMatchObject({ type: "city", note: { kind: "refused", action: "reanalyze", code: "no-provider" } });
    // A new analysis the server keeps (one runs): a note, not an error and not ignored.
    app.cityActions.reanalyze();
    const kept = bridge.last("reanalyze")!;
    expect(kept.requestId).not.toBe(again.requestId);
    bridge.receive({ type: "reanalyze.queued", requestId: kept.requestId!, after: "analysis", message: "An analysis runs already; the solution is analysed again when it ends." });
    expect(events.filter((e) => e.type === "error")).toHaveLength(0);
    expect(events.filter((e) => e.type === "city").at(-1)).toMatchObject({ type: "city", note: { kind: "queued", action: "reanalyze", after: "analysis" } });
    expect(app.cityActions.asking("reanalyze")).toBe(false);
  });
});

describe("ViewApp: the tour editor", () => {
  it("sends the user's edits and saves, takes broken files and the answer to a save, and counts no edit as navigation", async () => {
    const { bridge, app } = setup();
    await flush();
    app.setSelection([SERVICE]);
    await flush();
    const sent = bridge.sent.length;
    app.editTour({ op: "scene", index: 0, scene: app.stationSceneNow() });
    app.saveTour({ reviewed: true, author: "Jane", name: "shop" });
    app.saveTour({ reviewed: false });
    await flush();
    // Only the three messages: an edit is no navigation input, so no state with a user action goes out for it.
    expect(bridge.sent.slice(sent)).toEqual([
      { type: "tour.edit", edit: { op: "scene", index: 0, scene: { select: [SERVICE] } } },
      { type: "tour.save", reviewed: true, name: "shop", author: "Jane" },
      { type: "tour.save", reviewed: false },
    ]);
    const events: unknown[] = [];
    app.subscribe((e) => {
      if (e.type === "tourSaved") events.push(e);
    });
    bridge.receive({ type: "tours", tours: [], broken: [{ name: "half", problem: "Not valid JSON." }] });
    expect(app.tourFilesBroken).toEqual([{ name: "half", problem: "Not valid JSON." }]);
    bridge.receive({ type: "tours", tours: [] });
    expect(app.tourFilesBroken).toEqual([]);
    bridge.receive({ type: "tour.saved", file: "shop", origin: "reviewed" });
    expect(events).toEqual([{ type: "tourSaved", file: "shop", origin: "reviewed" }]);
  });
});

describe("ViewApp: changed together", () => {
  /** A history with one pair, the service and the controller (made up: in the sample they are related). */
  const historyWithPair = (state: "ready" | "pending" = "ready"): EncodedCityChurn => {
    const base = churnState(city, "pending");
    if (state === "pending") return encodeChurn(base);
    const n = city.nodeCount;
    const ids = Array.from({ length: n }, (_, i) => city.strings[city.idRef[i]!]!);
    return encodeChurn({
      info: { ...base.info, state: "ready", headAt: "2026-11-27T10:00:00.000Z", from: "2025-11-27T10:00:00.000Z" },
      changes: new Uint16Array(n),
      authors: new Uint8Array(n),
      lastDay: new Uint16Array(n),
      bits: new Uint8Array(n),
      together: { pairs: [{ a: ids.indexOf(SERVICE), b: ids.indexOf(CONTROLLER), shared: 7, ofA: 9, ofB: 8 }], counted: 20, large: 0, minShared: 5, minDegree: 0.3, maxFiles: 30, tests: 0, linked: 0, hosted: [] },
    });
  };
  const shown = () => {
    const all = setup();
    all.bridge.receive({ type: "churn", churn: historyWithPair() });
    all.app.select(all.index(SERVICE));
    all.app.setTogether(true);
    return all;
  };
  const dotted = (arcs: ReadonlyArray<RenderArc>) => arcs.length > 0 && arcs.every((a) => a.pattern === "dotted" && a.even === true);

  it("draws only its own arcs while asked for, and the lens again after", () => {
    const { app, renderer } = shown();
    expect(app.togetherShown).toBe(true);
    expect(renderer.arcs).toHaveLength(1);
    expect(dotted(renderer.arcs)).toBe(true);
    app.setTogether(false);
    expect(app.togetherShown).toBe(false);
    expect(dotted(renderer.arcs)).toBe(false);
  });

  it("follows the selection to a partner, and shows nothing for a type without one", () => {
    const { app, renderer, index } = shown();
    app.select(index(CONTROLLER));
    expect(app.togetherShown).toBe(true);
    expect(renderer.arcs[0]!.from).toBe(index(CONTROLLER));
    app.select(index(STORE));
    expect(app.togetherShown).toBe(false);
    expect(dotted(renderer.arcs)).toBe(false);
  });

  it.each<[string, (all: ReturnType<typeof shown>) => void]>([
    ["another lens", ({ app }) => app.setLens("relations")],
    ["another focus", ({ app }) => app.setFocus({ direction: "in", depth: 2, rest: "dim" })],
    ["a view that comes back", ({ app }) => app.restoreView({ select: [SERVICE], lens: "overview", focus: null })],
  ])("makes room for %s", (_, act) => {
    const all = shown();
    act(all);
    expect(all.app.togetherShown).toBe(false);
    expect(dotted(all.renderer.arcs)).toBe(false);
  });

  it.each([{ select: [SERVICE] }, { metric: "lines" as const }])("makes room for a scene of the agent (%o)", async (scene) => {
    // The agent's scene comes long enough after the user's own actions to be applied, not suggested.
    let time = 1_000_000;
    const { app, bridge, renderer, index } = setup({ now: () => time });
    bridge.receive({ type: "churn", churn: historyWithPair() });
    app.select(index(SERVICE));
    app.setTogether(true);
    time += 600_000;
    bridge.receive({ type: "scene", seq: 3, scene, origin: "llm", timeoutMs: 4000 });
    await flush();
    expect(app.togetherShown).toBe(false);
    expect(dotted(renderer.arcs)).toBe(false);
  });

  it("has painted a new history before the window hears of it", () => {
    const { app, bridge, renderer } = shown();
    const seen: [boolean, boolean][] = [];
    app.subscribe((e) => {
      if (e.type === "changed") seen.push([app.togetherShown, dotted(renderer.arcs)]);
    });
    bridge.receive({ type: "city", city: encodeCity(city) });
    bridge.receive({ type: "churn", churn: historyWithPair("pending") });
    bridge.receive({ type: "churn", churn: historyWithPair() });
    expect(seen.length).toBeGreaterThan(0);
    // Never the one without the other.
    expect(seen.filter(([on, arcs]) => on !== arcs)).toEqual([]);
    expect(app.togetherShown).toBe(true);
  });
});

/**
 * Members of the surface no other test reached (counted with marks in every member before `view-app.ts` was split into
 * its parts): what each sends, paints, reports and answers, so the parts are held to it.
 */
describe("ViewApp: the rest of its surface", () => {
  afterEach(() => {
    vi.useRealTimers();
    setLocale("en");
  });

  /** A renderer that draws footprints and knows how much of the selection is in the free part of the city. */
  class FullRenderer extends FakeRenderer {
    trails: (TrailPicture | null)[] = [];
    setTrail(trail: TrailPicture | null) {
      this.trails.push(trail);
    }
    /** The shares `framedShare` answers, one per call; 1 when none is left. */
    shares: number[] = [];
    framedShare() {
      return this.shares.shift() ?? 1;
    }
    glides: number[][] = [];
    glideIntoFree(nodes: readonly number[]) {
      this.glides.push([...nodes]);
      return Promise.resolve();
    }
    flying = false;
  }

  function full(options: Pick<ViewAppOptions, "now"> = {}) {
    const bridge = new FakeBridge();
    const renderer = new FullRenderer();
    const app = new ViewApp(bridge, renderer, { ackWaitMs: 3000, ...options });
    void app.start();
    bridge.connection(true);
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1 });
    bridge.receive({ type: "model.status", status: { state: "ready", solution: "Shop.sln" } });
    bridge.receive({ type: "city", city: encodeCity(city) });
    const events: ViewAppEvent[] = [];
    app.subscribe((e) => events.push(e));
    return { bridge, renderer, app, events, index: (id: string) => app.indexOf(id)! };
  }

  const AT = Date.parse("2026-11-28T18:00:00.000Z");
  const trailWire = (at = AT): TrailWire =>
    ({
      view: {
        at,
        agents: [{ key: "s1", label: "Claude", client: "s1", session: "s1", last: at, age: "fresh", calls: 2, lastRead: [SERVICE], lastTool: "review_context" }],
        buildings: [{ type: SERVICE, agents: ["s1"], count: 2, last: at, age: "fresh", floors: [] }],
        counts: { calls: 2, failed: 0, otherSolution: 0 },
      },
      cone: { seeds: [SERVICE], buildings: [{ type: SERVICE, distance: 0 }] },
      names: { [SERVICE]: "InvoiceService" },
      tools: { [SERVICE]: ["review_context"] },
      floors: {},
    }) as unknown as TrailWire;
  const timelineWire = (at = AT): TimelineWire => ({
    at,
    horizonMs: 8 * 3_600_000,
    lanes: [{ key: "s1", label: "Claude", trailKey: "s1", sources: ["aicb"], first: at - 60_000, last: at }],
    entries: [{ id: "1", lane: "s1", source: "aicb", tool: "find_symbol", start: at - 30_000, end: at - 29_000, ms: 1000, state: "done", ids: [SERVICE] }],
    has: { aicbEvents: true, agentEvents: false, footprints: false },
    counts: { calls: 1, otherSolution: 0 },
    names: { [SERVICE]: "InvoiceService" },
  });

  it("sends the orders, the start check, the local notes and the to-do list as they are", () => {
    const { bridge, app } = full();
    const before = bridge.sent.length;
    app.sendOrder("add", "keep", SERVICE, "used by reflection");
    app.withdrawOrder(4);
    app.startCheckLater();
    app.startCheckAsk("planning");
    app.saveLocalNote(SERVICE, "keep", "a plug-in");
    app.deleteLocalNote(SERVICE, "keep");
    app.setTodoDone(7, true);
    app.deleteTodo(8);
    expect(bridge.sent.slice(before)).toEqual([
      { type: "order.create", order: { action: "add", kind: "keep", target: SERVICE, reason: "used by reflection" } },
      { type: "order.withdraw", id: 4 },
      { type: "startCheck.later" },
      { type: "startCheck.ask", step: "planning" },
      { type: "note.save", note: { target: SERVICE, kind: "keep", reason: "a plug-in" } },
      { type: "note.delete", target: SERVICE, kind: "keep" },
      { type: "todo.done", id: 7, done: true },
      { type: "todo.delete", id: 8 },
    ]);
  });

  it("takes a suggestion away without applying it", async () => {
    let now = 10_000;
    const { bridge, app, index, events } = full({ now: () => now });
    app.select(index(CONTROLLER));
    now += 1000;
    bridge.receive({ type: "scene", seq: 4, scene: { select: [SERVICE] }, origin: "llm", timeoutMs: 4000 });
    expect(app.pendingSuggestion).toBe(true);
    const sent = bridge.sent.length;
    events.length = 0;
    app.dismissSuggestion();
    expect(app.pendingSuggestion).toBe(false);
    expect(events).toEqual([{ type: "suggestion", text: null }]);
    expect(app.scene.select).toEqual([CONTROLLER]);
    // Nothing goes out, and a second call has nothing to take away.
    expect(bridge.sent.length).toBe(sent);
    app.dismissSuggestion();
    expect(events).toHaveLength(1);
    app.acceptSuggestion();
    await flush();
    expect(app.scene.select).toEqual([CONTROLLER]);
  });

  it("forgets the hovered node with a new city", () => {
    const { bridge, renderer, app, index } = full();
    app.hover(index(SERVICE));
    expect(renderer.states[index(SERVICE)]! & NodeState.Hovered).toBeTruthy();
    bridge.receive({ type: "city", city: encodeCity(city) });
    expect(renderer.states[index(SERVICE)]! & NodeState.Hovered).toBeFalsy();
    // The same node again is a new hover.
    app.hover(index(SERVICE));
    expect(renderer.states[index(SERVICE)]! & NodeState.Hovered).toBeTruthy();
  });

  it("names the ancestors of a node, land first", () => {
    const { app, index } = full();
    expect(app.path(index(SERVICE))).toMatchInlineSnapshot(`
      [
        "Shop",
        "src",
        "Shop.Core",
        "Billing",
      ]
    `);
    expect(app.path(0)).toEqual([]);
  });

  it("frames nodes without selecting them, and flies to a station of the lens Path", () => {
    const { bridge, renderer, app, index } = full();
    app.select(index(STORE));
    renderer.frames.length = 0;
    app.frameNodes([index(SERVICE), index(CONTROLLER)]);
    expect(renderer.frames).toEqual([{ nodes: [index(SERVICE), index(CONTROLLER)], transition: "fly" }]);
    expect(app.scene.select).toEqual([STORE]);
    app.lookAt(index(CONTROLLER));
    expect(renderer.frames.at(-1)).toEqual({ nodes: [index(CONTROLLER)], transition: "fly", distance: "building" });
    expect(app.scene.select).toEqual([STORE]);
    expect(bridge.last("state")!.state.lastActions[0]).toMatchObject({ action: "camera" });
    // The land and a node out of the city are no station.
    const frames = renderer.frames.length;
    app.lookAt(0);
    app.lookAt(city.nodeCount);
    expect(renderer.frames.length).toBe(frames);
  });

  it("brings a covered selection back into the free part, and leaves it where nothing needs it", () => {
    const { renderer, app, index } = full();
    app.select(index(SERVICE));
    renderer.shares = [1];
    const before = app.framedNow();
    expect(before).toEqual({ nodes: [index(SERVICE)], share: 1 });
    renderer.shares = [0.5];
    expect(app.keepFramed(before)).toBe(true);
    expect(renderer.glides).toEqual([[index(SERVICE)]]);
    // Still free, nothing to keep, another selection, a flight under way: nothing moves.
    renderer.shares = [0.95];
    expect(app.keepFramed(before)).toBe(false);
    expect(app.keepFramed(null)).toBe(false);
    app.select(index(STORE));
    renderer.shares = [0.5];
    expect(app.keepFramed(before)).toBe(false);
    app.select(index(SERVICE));
    renderer.flying = true;
    expect(app.keepFramed(before)).toBe(false);
    expect(app.framedNow()).toBeNull();
    expect(renderer.glides).toHaveLength(1);
  });

  it("draws the footprints of a trail message, switches them off and on, and stops ageing them without any", () => {
    vi.useFakeTimers();
    const { bridge, renderer, app, events } = full({ now: () => AT });
    const ageing = () => vi.mocked(setInterval).mock.calls.filter(([, ms]) => ms === 5000).length;
    vi.spyOn(globalThis, "setInterval");
    vi.spyOn(globalThis, "clearInterval");
    const version = app.trailVersion;
    bridge.receive({ type: "trail", trail: trailWire() });
    expect(app.trailVersion).toBe(version + 1);
    expect(app.trailPrints.map((p) => [p.node, p.age])).toEqual([[app.indexOf(SERVICE), "fresh"]]);
    expect(app.trailShown).toEqual({ prints: 1, glows: true, stale: false });
    expect(renderer.trails.at(-1)?.prints).toHaveLength(1);
    expect(app.trailAgentRows.map((r) => r.label)).toEqual(["Claude"]);
    expect(app.trailCard(SERVICE)).not.toBeNull();
    expect(events.at(-1)).toEqual({ type: "changed" });
    // Off: nothing drawn, nothing in the mini map; the same switch again changes nothing.
    app.setFootprints(false);
    expect(app.footprints).toBe(false);
    expect(renderer.trails.at(-1)).toBeNull();
    expect(app.trailPrints).toEqual([]);
    expect(app.trailVersion).toBe(version + 2);
    app.setFootprints(false);
    expect(app.trailVersion).toBe(version + 2);
    app.setFootprints(true);
    expect(renderer.trails.at(-1)?.prints).toHaveLength(1);
    expect(app.trailVersion).toBe(version + 3);
    // Nothing aged: the timer draws nothing new.
    const drawn = renderer.trails.length;
    vi.advanceTimersByTime(5000);
    expect(renderer.trails.length).toBe(drawn);
    expect(ageing()).toBe(1);
    expect(clearInterval).not.toHaveBeenCalled();
    bridge.receive({ type: "trail", trail: { ...trailWire(), view: { ...trailWire().view, buildings: [] } } as TrailWire });
    expect(clearInterval).toHaveBeenCalledTimes(1);
    bridge.receive({ type: "trail", trail: trailWire() });
    expect(ageing()).toBe(2);
    bridge.receive({ type: "trail", trail: null });
    expect(app.trailSetup).toBeNull();
    expect(app.trailPrints).toEqual([]);
  });

  it("ages the footprints by the server's clock and stops the timer with the app", () => {
    vi.useFakeTimers();
    let now = AT;
    const { bridge, renderer, app, events } = full({ now: () => now });
    vi.spyOn(globalThis, "clearInterval");
    // The server's clock is a minute ahead: the ages count from it.
    bridge.receive({ type: "trail", trail: trailWire(AT + 60_000) });
    expect(app.trailPrints[0]?.age).toBe("fresh");
    const version = app.trailVersion;
    events.length = 0;
    now += 3 * 60_000;
    vi.advanceTimersByTime(5000);
    expect(app.trailPrints[0]?.age).toBe("recent");
    expect(renderer.trails.at(-1)?.prints[0]?.age).toBe("recent");
    expect(app.trailVersion).toBe(version + 1);
    expect(events).toEqual([{ type: "changed" }]);
    expect(clearInterval).not.toHaveBeenCalled();
    app.stop();
    expect(clearInterval).toHaveBeenCalledTimes(1);
    // Stopped: the footprints age no more.
    now += 60 * 60_000;
    vi.advanceTimersByTime(5000);
    expect(app.trailPrints[0]?.age).toBe("recent");
  });

  it("shows the timeline of the server in its panel, with the colours of the footprints", () => {
    const { bridge, app } = full({ now: () => AT + 1000 });
    expect(app.hasTimeline).toBe(false);
    expect(app.timelinePanel({ lane: null, source: null })).toBeNull();
    const version = app.timelineVersion;
    bridge.receive({ type: "timeline", timeline: timelineWire(AT + 5000) });
    expect(app.hasTimeline).toBe(true);
    expect(app.timelineVersion).toBe(version + 1);
    const panel = app.timelinePanel({ lane: null, source: null })!;
    expect(panel.rows.map((r) => [r.tool, r.state, r.target, r.duration])).toEqual([["find_symbol", "done", SERVICE, "1.0 s"]]);
    expect(panel.lanes.map((l) => l.label)).toEqual(["Claude"]);
    expect(app.timelinePanel({ lane: "nobody", source: null })!.rows).toEqual([]);
  });

  it("narrows the lenses Unused, Impact and Architecture and paints again only in that lens", () => {
    const { app, events } = full();
    const lenses = [
      ["unused", (f: object) => app.setUnusedFilter(f as never), () => app.unusedFilter],
      ["impact", (f: object) => app.setImpactFilter(f as never), () => app.impactFilter],
      ["architecture", (f: object) => app.setArchitectureFilter(f as never), () => app.architectureFilter],
    ] as const;
    for (const [lens, set, get] of lenses) {
      app.setLens("overview");
      const filter = { ...get(), probe: lens };
      let version = app.lensPaint.version;
      events.length = 0;
      set(filter);
      expect(get()).toEqual(filter);
      expect(get()).not.toBe(filter);
      expect(app.lensPaint.version).toBe(version);
      expect(events).toEqual([{ type: "changed" }]);
      app.setLens(lens);
      version = app.lensPaint.version;
      set({ ...filter });
      expect(app.lensPaint.version).toBe(version + 1);
    }
  });

  it("counts what the user keeps outside the model for the lens Unused, in the language of the window", () => {
    const { bridge, app } = full();
    expect(app.keptElsewhere.size).toBe(0);
    bridge.receive({ type: "orders", orders: [], localNotes: [{ target: SERVICE, kind: "keep", reason: "a plug-in", at: "2026-11-29T10:00:00Z" }], spelling: {}, notNeeded: [] } as unknown as ServerMessage);
    const kept = app.keptElsewhere;
    expect([...kept.keys()]).toEqual([SERVICE]);
    expect(app.keptElsewhere).toBe(kept);
    setLocale("de");
    expect(app.keptElsewhere).not.toBe(kept);
    expect([...app.keptElsewhere.keys()]).toEqual([SERVICE]);
    expect([kept.get(SERVICE), app.keptElsewhere.get(SERVICE)]).toMatchInlineSnapshot(`
      [
        "a plug-in (local note)",
        "a plug-in (lokale Notiz)",
      ]
    `);
  });

  it("lights what is not marked yet, and sends a mark only with the marks of the server and a connection", () => {
    const { bridge, app, renderer } = full();
    expect(app.changeUnderstood(SERVICE, "mark")).toBe(false);
    bridge.receive({ type: "understood", basis: 3, types: [{ id: CONTROLLER, state: "understood", at: "2026-11-29T10:00:00Z" }], missing: 0, undo: [] } as unknown as ServerMessage);
    app.setLens("relations");
    const version = app.understoodVersion;
    app.setUnderstoodShown(true);
    expect(app.scene.lens).toBe("overview");
    expect(app.understoodShown).toBe(true);
    expect(app.understoodVersion).toBe(version + 1);
    expect(renderer.colors).not.toBeNull();
    expect(bridge.last("state")?.state.lastActions[0]).toMatchObject({ action: "lens" });
    const sent = bridge.sent.length;
    app.setUnderstoodShown(true);
    expect(bridge.sent.length).toBe(sent);
    const marks = app.understoodVersion;
    expect(app.changeUnderstood(SERVICE, "mark")).toBe(true);
    expect(app.understoodVersion).toBe(marks + 1);
    expect(bridge.last("understood.set")).toEqual({ type: "understood.set", id: SERVICE, on: true, basis: 3 });
    expect(app.changeUnderstood(SERVICE, "unmark")).toBe(true);
    expect(bridge.last("understood.set")).toEqual({ type: "understood.set", id: SERVICE, on: false, basis: 3 });
    expect(app.changeUnderstood(SERVICE, "undo")).toBe(true);
    expect(bridge.last("understood.undo")).toEqual({ type: "understood.undo", id: SERVICE });
    app.setUnderstoodShown(false);
    expect(app.understoodShown).toBe(false);
    expect(renderer.colors).toBeNull();
    bridge.connection(false);
    expect(app.changeUnderstood(SERVICE, "mark")).toBe(false);
  });

  it("shows the preview of the domain map only while the build plan edits domains", () => {
    const { bridge, app, events } = full();
    expect(app.domainPreview).toBeNull();
    events.length = 0;
    app.setDomainPreview(false);
    expect(events).toEqual([]);
    app.setLens("domain");
    const version = app.lensPaint.version;
    app.setDomainPreview(true);
    expect(app.domainPreview).toBeNull();
    expect(app.lensPaint.version).toBe(version + 1);
    expect(events.at(-1)).toEqual({ type: "changed" });
    const sent = bridge.sent.length;
    events.length = 0;
    app.setDomainPreview(false);
    // Off again: the preview of the lens data is dropped (it tells the view, which paints anew), and nothing goes out.
    expect(bridge.sent.length).toBe(sent);
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "type": "changed",
        },
        {
          "type": "changed",
        },
      ]
    `);
    expect(app.lensPaint.version - version).toMatchInlineSnapshot(`3`);
  });

  describe("the floors of the opened building", () => {
    const ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";
    const EXPORT = "m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)";
    const member = { kind: "method" as const, access: "public" as const };
    const details = {
      id: SERVICE,
      qualifiedName: "Shop.Billing.InvoiceService",
      kind: "class",
      access: "public",
      modifiers: [],
      files: [{ path: "src/Shop.Core/Billing/InvoiceService.cs", start: 12, end: 310 }],
      metrics: { loc: 412, members: 2 },
      members: [
        { ...member, id: ISSUE, name: "Issue", file: 0, start: 88, end: 131, loc: 44, complexity: 12, returnsSemantic: "command" },
        { ...member, id: EXPORT, name: "Export", file: 0, start: 140, end: 184, loc: 45 },
      ],
      counts: { incoming: 3, outgoing: 2 },
    } as unknown as TypeDetails;
    function opened() {
      const s = full();
      s.app.openCode(SERVICE);
      s.bridge.receive({ type: "source", requestId: s.bridge.last("source.request")!.requestId, source: { path: "src/Shop.Core/Billing/InvoiceService.cs", language: "csharp", startLine: 1, text: "class A {}", type: SERVICE, file: 0, files: 1 } });
      s.bridge.receive({ type: "details", requestId: s.bridge.last("details.request")!.requestId, details });
      return s;
    }

    it("say in the lens Complexity which floors have no value", () => {
      const { app } = opened();
      app.setLens("complexity");
      expect(app.floors).toMatchObject({ lens: "complexity" });
      expect([app.floors?.complexityUnknown, app.floors?.complexityNone]).toMatchInlineSnapshot(`
        [
          true,
          false,
        ]
      `);
      app.setLens("overview");
      expect(app.floors).not.toHaveProperty("complexityUnknown");
    });

    it("show the changes of their members in the lens Changes, and say them under the pointer", () => {
      const { bridge, app } = opened();
      const changes = {
        since: "2026-11-26T10:00:00.000Z",
        types: [{ id: SERVICE, kind: "changed", members: [1, 0], memberChanges: { added: [memberSignature(ISSUE, SERVICE, "Issue")], removed: ["Shop.Billing.InvoiceService.Archive()"] } }],
        gone: [],
        counts: { added: 0, moved: 0, renamed: 0, changed: 1, relations: 0, weak: 0, removed: 0, ambiguous: 0 },
        members: true,
      } as unknown as CityChanges;
      bridge.receive({ type: "changes", changes });
      app.setLens("changes");
      const floors = app.floors!;
      expect(floors.lens).toBe("changes");
      expect(floors.changeItems).toMatchInlineSnapshot(`
        [
          {
            "color": "#4fd68b",
            "swatch": "box",
            "text": "floor: new member",
          },
          {
            "color": "#2c3746",
            "swatch": "box",
            "text": "unchanged",
          },
          {
            "swatch": "none",
            "text": "1 member removed: Shop.Billing.InvoiceService.Archive()",
          },
        ]
      `);
      expect([app.floorTitle(0), app.floorTitle(1)]).toMatchInlineSnapshot(`
        [
          "Issue · public method · 44 lines · new member",
          "Export · public method · 45 lines · unchanged",
        ]
      `);
      expect(app.floors!.changeItems).toEqual(floors.changeItems);
    });

    it("name the kind of each method where they would show visibility, while the switch is on", () => {
      const { app, renderer, events } = opened();
      expect(app.floorKinds).toBe(false);
      const cuts = renderer.cuts;
      events.length = 0;
      app.setFloorKinds(true);
      expect(app.floorKinds).toBe(true);
      expect(events).toEqual([{ type: "changed" }]);
      expect([app.floors?.lens, renderer.cuts - cuts]).toMatchInlineSnapshot(`
        [
          "fact",
          1,
        ]
      `);
      app.setFloorKinds(true);
      expect(events).toHaveLength(1);
      app.setFloorKinds(false);
      expect(app.floors?.lens).toBe("visibility");
    });
  });
});

describe("ViewApp: a component and its template (EcmaScope, Angular)", () => {
  const ng = JSON.parse(readFileSync(new URL("../../core/test/fixtures/ng-shop/ng.model.json", import.meta.url), "utf8")) as Model;
  const COMPONENT = "t:@shop/admin|src/app/orders/order-list.component#OrderListComponent";
  const TEMPLATE = "m:@shop/admin|src/app/orders/order-list.component#OrderListComponent.~template";
  const OPEN = "m:@shop/admin|src/app/orders/order-list.component#OrderListComponent.open";
  const TS = "apps/admin/src/app/orders/order-list.component.ts";
  const HTML = "apps/admin/src/app/orders/order-list.component.html";
  const hit = { kind: "method" as const, access: "public" as const };
  /** The component as the server describes it: the code first, its template second (here also the longer file). */
  const details: TypeDetails = {
    id: COMPONENT,
    qualifiedName: "@shop/admin|src/app/orders/order-list.component#OrderListComponent",
    kind: "class",
    access: "public",
    modifiers: [],
    files: [
      { path: TS, start: 4, end: 14 },
      { path: HTML, start: 1, end: 80 },
    ],
    metrics: { loc: 91, members: 2 },
    members: [
      { ...hit, id: OPEN, name: "open", file: 0, start: 11, end: 13, loc: 3 },
      { ...hit, id: TEMPLATE, name: "~template", nativeKind: "template", file: 1, start: 1, end: 80, loc: 80 },
    ],
    counts: { incoming: 0, outgoing: 0 },
  };
  function ngSetup() {
    const bridge = new FakeBridge();
    const app = new ViewApp(bridge, new FakeRenderer(), { ackWaitMs: 3000 });
    void app.start();
    bridge.receive({ type: "hello", protocol: PROTOCOL, serverVersion: "test", viewId: "v1", generation: 1 });
    bridge.receive({ type: "model.status", status: { state: "ready", solution: "ng-shop" } });
    bridge.receive({ type: "city", city: encodeCity(buildCity(ng).city) });
    bridge.receive({ type: "details", requestId: "d1", details });
    return { bridge, app };
  }

  it("opens the building at its code, the template at its member, the .html as the second file", () => {
    const { bridge, app } = ngSetup();
    expect(app.indexOf(COMPONENT)).toBeGreaterThan(0);
    app.openCode(COMPONENT);
    // The main file is the first: the request names no other.
    expect(bridge.last("source.request")).toMatchObject({ id: COMPONENT });
    expect(bridge.last("source.request")!.file).toBeUndefined();
    // A click on ~template asks for the member: the server answers with its file, the .html, at its lines.
    app.openCode(TEMPLATE);
    expect(bridge.last("source.request")).toMatchObject({ id: TEMPLATE });
    expect(bridge.last("source.request")!.file).toBeUndefined();
    expect(app.scene.open).toEqual({ symbol: TEMPLATE });
    // The tab of the second file.
    app.openCode(COMPONENT, { file: 1 });
    expect(bridge.last("source.request")).toMatchObject({ id: COMPONENT, file: 1 });
  });
});
