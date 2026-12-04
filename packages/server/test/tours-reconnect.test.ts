/**
 * Open points of the tour player: the title of an overview station, a view that attaches while a
 * tour plays, the pause button and what `look` says about speech. Traps: a new view must get the station's scene
 * once (not a scene for synchronisation and the station on top), with its tour and index so the tour bar starts the
 * text, and the tour must stay at its station (no step on, no new tour); a paused tour sends no station.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ServerMessage, TourInfo, ViewCapabilities } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function waitFor(test: () => boolean, timeoutMs = 6000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 15));
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, tourWaitMs: 3000 });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0]!.text, error: r.isError === true };
  };
  const opened = await call("codecivitas_open", { path: ws.slnPath });
  await waitFor(() => app.hub.modelStore !== null);
  const url = /Window: (\S+)/.exec(opened.text)![1]!;
  const connect = async (capabilities: Partial<ViewCapabilities> = {}) => {
    const v = await FakeView.connect(url, {}, capabilities);
    cleanup.push(() => v.close());
    await v.next("city", (m) => m.city.stage === "full");
    return v;
  };
  return { app, call, connect, v: await connect() };
}

const scenes = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "scene" } => m.type === "scene");
const tourScenes = (v: FakeView) => scenes(v).filter((m) => m.origin === "tour");
const lastTour = (v: FakeView): TourInfo | null => {
  const all = v.messages.filter((m): m is ServerMessage & { type: "tour" } => m.type === "tour");
  return all[all.length - 1]?.tour ?? null;
};

const BILLING = "~n:p:Shop.Core|Shop.Billing";
const STATIONS = [
  { text: "Four projects make up the shop.", scene: { camera: { frame: [], distance: "land" } }, symbols: ["Shop.Core", "Shop.Web"] },
  { text: "Billing is the heart of the core.", scene: { select: ["Shop.Billing"] }, symbols: ["InvoiceService"] },
  { text: "The controller calls the service.", scene: { select: ["InvoiceService"], lens: "relations" }, symbols: ["InvoiceController"] },
];

describe("the title of an overview station", () => {
  it("is the overview of the solution, not its first piece of evidence; a selection or a frame still names the station", async () => {
    const { v, call } = await setup();
    await call("codecivitas_tour", {
      do: "start",
      title: "Titles",
      stations: [
        STATIONS[0],
        // An empty frame with a selection: the selection names it.
        { text: "Billing from afar.", scene: { select: ["Shop.Billing"], camera: { frame: [] } }, symbols: ["InvoiceService"] },
        // No camera at all: the camera frames the evidence, so the evidence names it (as before).
        { text: "The service.", scene: {}, symbols: ["InvoiceService"] },
        // The whole city with the code of one type open: the code names it.
        { text: "Issue in the code.", scene: { camera: { frame: [] }, open: { symbol: "InvoiceService.Issue" } }, symbols: ["Shop.Core"] },
      ],
    });
    await expect.poll(() => lastTour(v)?.stations.map((s) => s.title)).toEqual(["Overview of Shop", "Billing", "InvoiceService", "InvoiceService.Issue"]);
    expect((await call("codecivitas_look", {})).text).toContain('station 1/4 "Overview of Shop"');
  });
});

describe("a view that attaches while a tour plays", () => {
  it("gets the scene of the station once, after the tour, and the tour plays on from there in the new view", async () => {
    const { app, call, connect, v } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Reload", stations: STATIONS });
    await call("codecivitas_tour", { do: "next" });
    await expect.poll(() => lastTour(v)).toMatchObject({ index: 1, state: "playing" });
    const id = lastTour(v)!.id;
    const sent = tourScenes(v).length;

    // The window reloads: the old connection goes, a new one comes.
    v.close();
    await waitFor(() => app.hub.viewCount === 0);
    const w = await connect();
    await pause(150);
    // One scene: the station's, with its tour and index; no scene for synchronisation besides it.
    expect(scenes(w)).toHaveLength(1);
    expect(scenes(w)[0]).toMatchObject({ origin: "tour", tour: { id, index: 1 } });
    expect(scenes(w)[0]!.scene.select).toEqual([BILLING]);
    // The tour comes first, so the bar knows the text when the scene arrives.
    const order = w.messages.map((m) => m.type);
    expect(order.indexOf("tour")).toBeLessThan(order.indexOf("scene"));
    expect(lastTour(w)).toMatchObject({ id, index: 1, state: "playing" });
    // The tour did not move on, and the shared scene is the station's.
    expect(tourScenes(v)).toHaveLength(sent);
    expect(app.hub.scene.select).toEqual([BILLING]);
    expect(w.messages.filter((m) => m.type === "tour").map((m) => (m as { tour: TourInfo }).tour.index)).toEqual([1]);

    // The new view finishes the station: the next one comes to it.
    w.send({ type: "tour.control", action: "next", at: 1, auto: true });
    await waitFor(() => tourScenes(w).length === 2);
    expect(tourScenes(w)[1]).toMatchObject({ tour: { id, index: 2 } });
    await expect.poll(() => lastTour(w)).toMatchObject({ index: 2, state: "playing" });
  });

  it("gives a second window the station too, and the first one nothing more", async () => {
    const { call, connect, v } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Two windows", stations: STATIONS });
    await expect.poll(() => lastTour(v)?.state).toBe("playing");
    const before = scenes(v).length;
    const w = await connect();
    await pause(150);
    expect(scenes(w).map((s) => s.origin)).toEqual(["tour"]);
    expect(scenes(w)[0]!.tour).toEqual({ id: lastTour(v)!.id, index: 0 });
    expect(scenes(v)).toHaveLength(before);
  });

  it("sends the scene for synchronisation, not a station, while the tour is paused, waits or has ended", async () => {
    const { call, connect, v } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Paused", total: 4, stations: STATIONS });
    v.send({ type: "tour.control", action: "pause" });
    await expect.poll(() => lastTour(v)?.state).toBe("paused");
    const a = await connect();
    await pause(100);
    expect(scenes(a).map((s) => s.origin)).toEqual(["server"]);

    // At the end of the stations planned so far the tour waits for the agent: nothing plays.
    await call("codecivitas_tour", { do: "go", n: 3 });
    a.send({ type: "tour.control", action: "next", at: 2, auto: true });
    await expect.poll(() => lastTour(a)?.state).toBe("waiting");
    const b = await connect();
    await pause(100);
    expect(scenes(b).map((s) => s.origin)).toEqual(["server"]);

    await call("codecivitas_tour", { do: "stop" });
    const c = await connect();
    await pause(100);
    expect(scenes(c).map((s) => s.origin)).toEqual(["server"]);
  });

  it("sends the scene for synchronisation when no tour ran", async () => {
    const { connect } = await setup();
    const w = await connect();
    await pause(100);
    expect(scenes(w).map((s) => s.origin)).toEqual(["server"]);
  });
});

describe("the pause button and speech", () => {
  it("tells a pause by the button from looking around, and says whether the leading window can speak", async () => {
    const { call, connect, v } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Button", stations: STATIONS });
    expect((await call("codecivitas_look", {})).text).toContain("The window cannot speak: the text shows as subtitles only");
    v.send({ type: "tour.control", action: "pause" });
    await expect.poll(() => lastTour(v)).toMatchObject({ state: "paused", pausedBy: "button" });
    const look = (await call("codecivitas_look", {})).text;
    expect(look).toContain("paused by the user with the pause button; resume plays this station again");
    // A window that can speak leads now.
    await connect({ speech: true });
    expect((await call("codecivitas_tour", { do: "status" })).text).toContain("The window can speak the text once the user turns sound on");
    await call("codecivitas_tour", { do: "stop" });
    expect((await call("codecivitas_look", {})).text).not.toMatch(/The window can(not)? speak/);
  });
});
