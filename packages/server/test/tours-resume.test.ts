/**
 * Resuming a tour:
 * - A window that connects again after a short drop (`hello.resumeViewId`) continues: the station it was playing is not
 *   sent again (its text would start over), nor the scene for synchronisation (it may lag behind the station), and it
 *   keeps its role. A reload (no ID, or one the server does not know) is a new view and gets the station.
 * - The step a window takes at the end of a station (`auto`) counts from the leading view; a following view's step is
 *   held until the leading view has not stepped on a while later, the following view leads, or the leading view plays no
 *   tours. Traps: a second window must not cut the leading one short, and a tour must not hang on a view without a bar.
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

async function setup(followerStepMs = 600) {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, tourWaitMs: 3000, tourFollowerStepMs: followerStepMs });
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
  const connect = async (capabilities: Partial<ViewCapabilities> = {}, resumeViewId?: string) => {
    const v = await FakeView.connect(url, {}, capabilities, resumeViewId);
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
const leads = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "views.lead" } => m.type === "views.lead").map((m) => m.viewId);

const STATIONS = [
  { text: "Four projects make up the shop.", scene: { camera: { frame: [], distance: "land" } }, symbols: ["Shop.Core", "Shop.Web"] },
  { text: "Billing is the heart of the core.", scene: { select: ["Shop.Billing"] }, symbols: ["InvoiceService"] },
  { text: "The controller calls the service.", scene: { select: ["InvoiceService"], lens: "relations" }, symbols: ["InvoiceController"] },
];

describe("a window that connects again after a drop (resumeViewId)", () => {
  it("plays its station on: no station again, no scene for synchronisation, the tour stays", async () => {
    const { app, call, connect, v } = await setup();
    await call("codecivitas_tour", { do: "start", title: "Drop", stations: STATIONS });
    await call("codecivitas_tour", { do: "next" });
    await expect.poll(() => lastTour(v)).toMatchObject({ index: 1, state: "playing" });
    const id = lastTour(v)!.id;
    const before = v.viewId;

    v.close();
    await waitFor(() => app.hub.viewCount === 0);
    const w = await connect({}, before);
    await pause(150);
    // The connection is new, the view is the same: no scene at all; the tour as it is, so the bar knows where it is.
    expect(w.viewId).not.toBe(before);
    expect(scenes(w)).toHaveLength(0);
    expect(lastTour(w)).toMatchObject({ id, index: 1, state: "playing" });
    expect(app.hub.lead?.id).toBe(w.viewId);
    expect(app.hub.lead?.resumes).toBe(before);

    // It finishes the station: the next one comes to it.
    w.send({ type: "tour.control", action: "next", at: 1, auto: true });
    await waitFor(() => tourScenes(w).length === 1);
    expect(tourScenes(w)[0]).toMatchObject({ tour: { id, index: 2 } });

    // A second drop: it names the ID of its second connection.
    const second = w.viewId;
    w.close();
    await waitFor(() => app.hub.viewCount === 0);
    const x = await connect({}, second);
    await pause(100);
    expect(scenes(x)).toHaveLength(0);
    expect(app.hub.lead?.resumes).toBe(second);
  });

  it("gets the station when the tour moved on meanwhile, and when the ID is not known (a reload, another server)", async () => {
    const { app, call, connect, v } = await setup();
    const other = await connect();
    await call("codecivitas_tour", { do: "start", title: "Moved", stations: STATIONS });
    await expect.poll(() => lastTour(other)?.state).toBe("playing");
    // v leads before the drop: it was used last.
    v.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [{ action: "hover", at: 1 } as never], inView: [] } });
    await waitFor(() => app.hub.lead?.id === v.viewId);
    await call("codecivitas_tour", { do: "resume" });
    await expect.poll(() => lastTour(v)?.state).toBe("playing");
    const before = v.viewId;
    v.close();
    await waitFor(() => app.hub.viewCount === 1);
    // The other window leads now and plays the next station.
    await call("codecivitas_tour", { do: "next" });
    await expect.poll(() => lastTour(other)).toMatchObject({ index: 1, state: "playing" });

    const w = await connect({}, before);
    await pause(150);
    expect(scenes(w).map((s) => s.origin)).toEqual(["tour"]);
    expect(scenes(w)[0]!.tour).toMatchObject({ index: 1 });
    // It led when it went, so it leads again.
    expect(app.hub.lead?.id).toBe(w.viewId);

    const u = await connect({}, "not-a-known-id");
    await pause(150);
    expect(scenes(u).map((s) => s.origin)).toEqual(["tour"]);
    expect(app.hub.lead?.id).toBe(u.viewId);
    expect(app.hub.lead?.resumes).toBeUndefined();
  });

  it("keeps a following window following", async () => {
    const { app, connect, v } = await setup();
    const lead = await connect();
    expect(app.hub.lead?.id).toBe(lead.viewId);
    const before = v.viewId;
    v.close();
    await waitFor(() => app.hub.viewCount === 1);
    const w = await connect({}, before);
    await pause(100);
    expect(app.hub.lead?.id).toBe(lead.viewId);
    // It hears who leads, and gets the scene for synchronisation (no tour plays).
    expect(leads(w)).toEqual([lead.viewId]);
    expect(scenes(w).map((s) => s.origin)).toEqual(["server"]);
  });

  it("replaces a connection the server did not see end, and its late end changes nothing", async () => {
    const { app, connect, v } = await setup();
    const before = v.viewId;
    const w = await connect({}, before);
    expect(app.hub.viewCount).toBe(1);
    expect(app.hub.lead?.id).toBe(w.viewId);
    v.close();
    await pause(150);
    expect(app.hub.viewCount).toBe(1);
    expect(app.hub.lead?.id).toBe(w.viewId);
  });
});

describe("the step at the end of a station (auto)", () => {
  it("from a following window waits for the leading one, which steps on", async () => {
    const { call, connect, v } = await setup(2000);
    const lead = await connect();
    await call("codecivitas_tour", { do: "start", title: "Two", stations: STATIONS });
    await expect.poll(() => lastTour(lead)?.state).toBe("playing");
    // The following window was quicker (it spoke faster): its step waits.
    v.send({ type: "tour.control", action: "next", at: 0, auto: true });
    await pause(250);
    expect(lastTour(lead)?.index).toBe(0);
    // The leading window finishes: one step, and the held one does not come on top.
    lead.send({ type: "tour.control", action: "next", at: 0, auto: true });
    await expect.poll(() => lastTour(lead)?.index).toBe(1);
    await pause(150);
    expect(tourScenes(lead).map((s) => s.tour?.index)).toEqual([0, 1]);
  });

  it("from a following window counts when the leading one did not step on in time, or went", async () => {
    const { app, call, connect, v } = await setup(400);
    const lead = await connect();
    await call("codecivitas_tour", { do: "start", title: "Late", stations: STATIONS });
    await expect.poll(() => lastTour(lead)?.state).toBe("playing");
    v.send({ type: "tour.control", action: "next", at: 0, auto: true });
    await pause(150);
    expect(lastTour(v)?.index).toBe(0);
    await expect.poll(() => lastTour(v)?.index, { timeout: 3000 }).toBe(1);

    // The leading window closes while the following one waits for it: its step counts at once.
    v.send({ type: "tour.control", action: "next", at: 1, auto: true });
    await pause(100);
    expect(lastTour(v)?.index).toBe(1);
    lead.close();
    await waitFor(() => app.hub.lead?.id === v.viewId);
    await expect.poll(() => lastTour(v)?.index, { timeout: 300 }).toBe(2);
  });

  it("from a following window counts at once when the leading view plays no tours (the stub, a widget)", async () => {
    const { call, connect, v } = await setup(5000);
    const stub = await connect({ tours: false });
    await call("codecivitas_tour", { do: "start", title: "Stub", stations: STATIONS });
    await expect.poll(() => lastTour(stub)?.state).toBe("playing");
    v.send({ type: "tour.control", action: "next", at: 0, auto: true });
    await expect.poll(() => lastTour(v)?.index, { timeout: 1000 }).toBe(1);
  });

  it("does not step on under a navigation input that makes the following window lead", async () => {
    const { app, call, connect, v } = await setup(5000);
    const lead = await connect();
    await call("codecivitas_tour", { do: "start", title: "Click", stations: STATIONS });
    await expect.poll(() => lastTour(lead)?.state).toBe("playing");
    v.send({ type: "tour.control", action: "next", at: 0, auto: true });
    await pause(100);
    // The user clicks in the following window: it leads, and the tour pauses at its station.
    v.send({ type: "state", state: { scene: app.hub.scene, userActiveAt: Date.now(), lastActions: [{ action: "select", target: "p:Shop.Core", at: Date.now() } as never], inView: [] } });
    await expect.poll(() => lastTour(v)?.state).toBe("paused");
    await pause(100);
    expect(lastTour(v)).toMatchObject({ index: 0, pausedBy: "user" });
    expect(app.hub.lead?.id).toBe(v.viewId);
  });
});
