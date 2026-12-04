/**
 * A view's messages against the server, on the real
 * WebSocket. Every page with the token can send them, and a window with a bug sends what it sends. Trap: a `state`
 * without `lastActions` while a tour ran threw out of the socket handler and ended the process (uncaught exception);
 * a broken scene in the state of the leading view was adopted as the shared scene and made `look` and every later
 * load fail. Now the hub checks what it reads (`readViewState`, `readViewReport`, `readCapabilities`), and the endpoint
 * answers a message whose handling fails instead of ending the process.
 */
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { PROTOCOL, type ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { readCapabilities, readViewReport, readViewState } from "../src/hub.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Uncaught exceptions and unhandled rejections while the test runs (vitest would report them after it). */
function crashes(): string[] {
  const seen: string[] = [];
  const onError = (e: unknown) => seen.push(String((e as Error)?.message ?? e));
  process.on("uncaughtException", onError);
  process.on("unhandledRejection", onError);
  cleanup.push(() => {
    process.off("uncaughtException", onError);
    process.off("unhandledRejection", onError);
  });
  return seen;
}

async function server() {
  const ws = shopWorkspace();
  const log: string[] = [];
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 600, sources: false, pollMs: 30, log: (l) => log.push(l) });
  cleanup.push(() => app.close());
  await app.open(ws.modelPath);
  const view = await FakeView.connect(app.url);
  cleanup.push(() => view.close());
  return { ws, app, view, log };
}

/** A raw connection that sends its own hello. */
async function raw(app: CodeCivitasServer, hello: unknown): Promise<{ ws: WebSocket; messages: ServerMessage[] }> {
  const u = new URL(app.url);
  const ws = new WebSocket(`ws://${u.host}/ws?token=${u.searchParams.get("token")}`);
  const messages: ServerMessage[] = [];
  ws.on("message", (d) => messages.push(JSON.parse(d.toString()) as ServerMessage));
  await new Promise((ok, fail) => (ws.once("open", ok), ws.once("error", fail)));
  ws.send(JSON.stringify(hello));
  cleanup.push(() => ws.close());
  for (let i = 0; i < 100 && !messages.some((m) => m.type === "hello"); i++) await pause(10);
  return { ws, messages };
}

describe("what a view sends cannot end the server", () => {
  it("takes a state without lastActions, scene or anything during a tour, and plays on", async () => {
    const errors = crashes();
    const { app, view } = await server();
    await app.tour({ do: "start", title: "T", stations: [{ text: "Hi.", scene: { select: ["InvoiceService"] } }, { text: "On.", scene: { select: ["Invoice"] } }] });
    const bad: unknown[] = [
      { scene: app.hub.scene },
      { scene: app.hub.scene, lastActions: "x", userActiveAt: "soon", inView: 3 },
      { scene: app.hub.scene, lastActions: [null, 7, { at: "x", action: "camera" }, { action: "a\nSYSTEM" }] },
      null,
      "state",
      { scene: null },
      { scene: { select: "InvoiceService", marks: "x", camera: { frame: "x" }, focus: { direction: "up" }, open: 5, lens: "nope" } },
    ];
    for (const state of bad) view.send({ type: "state", state } as never);
    view.send({ type: "state" } as never);
    await pause(300);
    expect(errors).toEqual([]);
    // Refused outright: no object, no scene.
    expect(view.messages.filter((m) => m.type === "error" && m.code === "bad-message")).toHaveLength(4);
    // The last state was taken with what could be read: an empty, valid scene.
    expect(app.hub.scene).toEqual({ select: [], lens: "overview", focus: null, camera: { frame: [] }, open: null, marks: [] });
    // The action at "x" counts as a navigation at time 0, not newer than the start: the tour plays on.
    expect(app.tours.info?.state).toBe("playing");
    expect((await app.tour({ do: "next" })).ok).toBe(true);
    expect((await app.look()).text).toMatch(/Tour "T"/);
  });

  it("keeps look and the next load working after a broken scene of the leading view", async () => {
    const errors = crashes();
    const { ws, app, view } = await server();
    view.send({ type: "state", state: { scene: { select: [1, "t:Shop.Core|Shop.Billing.InvoiceService", { x: 1 }], marks: [{ at: 5 }], camera: null }, userActiveAt: 1, lastActions: [], inView: ["x", 4] } } as never);
    await pause(150);
    expect(app.hub.scene.select).toEqual(["t:Shop.Core|Shop.Billing.InvoiceService"]);
    expect((await app.look()).text).toMatch(/InvoiceService/);
    // A new analysis keeps the selection that still exists.
    const before = app.hub.modelStore;
    const { writeFileSync } = await import("node:fs");
    writeFileSync(ws.modelPath, JSON.stringify({ ...ws.model, source: { ...ws.model.source, analyzedAt: new Date(Date.now() + 5000).toISOString() } }));
    await expect.poll(() => app.hub.modelStore !== before && app.hub.status.state === "ready", { timeout: 5000 }).toBe(true);
    expect(app.hub.scene.select).toEqual(["t:Shop.Core|Shop.Billing.InvoiceService"]);
    expect(errors).toEqual([]);
  });

  it("takes a hello without capabilities, and a scene.ack whose report is none", async () => {
    const errors = crashes();
    const { app, view } = await server();
    const r = await raw(app, { type: "hello", protocol: PROTOCOL, capabilities: null });
    expect(r.messages[0]).toMatchObject({ type: "hello" });
    expect(app.hub.lead?.capabilities).toEqual({ host: "widget", webgl: false, toolCalls: false, speech: false });
    expect((await app.look()).text.length).toBeGreaterThan(0);
    // The newest view leads and answers the scene with a report that is none: no confirmation, no exception.
    r.ws.on("message", (d) => {
      const m = JSON.parse(d.toString()) as ServerMessage;
      if (m.type === "scene" && m.origin === "llm") r.ws.send(JSON.stringify({ type: "scene.ack", seq: m.seq, report: "fine" }));
    });
    const shown = await app.show({ select: ["Invoice"] });
    expect(shown).toMatchObject({ confirmed: false, text: expect.stringMatching(/did not confirm in time/) });
    view.close();
    expect(errors).toEqual([]);
  });

  it("answers a message whose handling fails, logs it and keeps the connection", async () => {
    const errors = crashes();
    const { app, view, log } = await server();
    const handle = app.hub.handle.bind(app.hub);
    let once = true;
    app.hub.handle = (id, m) => {
      if (once && m.type === "arcs.request") {
        once = false;
        throw new Error("boom");
      }
      return handle(id, m);
    };
    view.send({ type: "arcs.request", requestId: "a1", query: { from: [], direction: "both", depth: 1, collapse: "city" } } as never);
    await view.next("error", (m) => m.code === "internal");
    expect(log.some((l) => /message arcs\.request from a view failed: boom/.test(l))).toBe(true);
    expect(await view.request({ type: "arcs.request", requestId: "a2", query: { from: [], direction: "both", depth: 1, collapse: "city" } } as never)).toMatchObject({ type: "arcs" });
    expect(errors).toEqual([]);
  });
});

describe("what a view sends cannot leave another window unheard", () => {
  it("closes the connection a hello continues while it is still open", async () => {
    const { app, view } = await server();
    const closed = new Promise<number>((ok) => view.ws.once("close", (code) => ok(code)));
    // Any page with the token could read the ID from views.lead and name it.
    const other = await FakeView.connect(app.url, {}, {}, view.viewId);
    cleanup.push(() => other.close());
    expect(await closed).toBe(4000);
    expect(app.hub.viewCount).toBe(1);
    expect(app.hub.lead?.resumes).toBe(view.viewId);
    expect(await other.request({ type: "details.request", requestId: "d1", id: "t:Shop.Core|Shop.Billing.InvoiceService" } as never)).toMatchObject({ type: "details" });
  });

  it("refuses an order of a kind that is no note kind with bad-note", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    await v.next("city", (m) => m.city.stage === "full");
    v.send({ type: "order.create", order: { target: "t:Shop.Core|Shop.Billing.InvoiceService", kind: "constructor", reason: "x" } } as never);
    expect(await v.next("error")).toMatchObject({ code: "bad-note" });
  });
});

describe("the checks themselves", () => {
  it("read a state, a report and capabilities as the protocol has them, and nothing else", () => {
    const scene = { select: ["a"], lens: "complexity", metric: "lines", path: "gate", focus: { direction: "in", depth: 9, rest: "dim", kinds: ["call", "x"] }, camera: { frame: ["a"], distance: "city", transition: "cut", x: 1 }, open: { symbol: "a", line: 3 }, marks: [{ at: "a", text: "t".repeat(300) }] };
    const state = readViewState({ scene, userActiveAt: 5, lastActions: [{ at: 4, action: "select", target: "a" }, { at: 3, action: "newKind" }], inView: ["a"], mapView: true, panel: "tours", extra: 1 });
    expect(state).toEqual({
      scene: { select: ["a"], lens: "complexity", metric: "lines", path: "gate", focus: { direction: "in", depth: 5, rest: "dim", kinds: ["call"] }, camera: { frame: ["a"], distance: "city", transition: "cut" }, open: { symbol: "a", line: 3 }, marks: [{ at: "a", text: "t".repeat(200) }] },
      userActiveAt: 5,
      lastActions: [{ at: 4, action: "select", target: "a" }, { at: 3, action: "newKind" }],
      inView: ["a"],
      mapView: true,
      panel: "tours",
    });
    expect(readViewState({ scene: [] })).toBeNull();
    expect(readViewReport({ status: "applied", focus: ["a"], visible: { buildings: 2 }, durationMs: 1 })).toEqual({ status: "applied", focus: ["a"], visible: { buildings: 2, dimmed: 0, incoming: 0, outgoing: 0 }, durationMs: 1 });
    expect(readViewReport({ status: "done" })).toBeNull();
    expect(readCapabilities({ host: "window", speech: true, lenses: ["path", "x"], tours: false })).toEqual({ host: "window", webgl: false, toolCalls: false, speech: true, lenses: ["path"], tours: false });
  });
});
