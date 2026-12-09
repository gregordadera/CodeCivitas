/**
 * Which window leads and which confirmed scene counts, through the real server and its WebSocket messages
 * (`scene-ledger.ts`, `ViewHub`):
 * - a follower takes the lead with a new user action only, not with the same history reported again, also after a
 *   reconnect, and it does not overwrite the shared scene with its stale one when it takes the lead;
 * - overlapping scenes of the agent count in the order sent, however their confirmations come back, and only from the
 *   window that led throughout; every request gets its own report, and `look` reads what the window shows.
 */

import { afterEach, describe, expect, it } from "vitest";
import { mergeScene, type ResolvedScene, type ServerMessage, type ViewReport } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { newestAction, SceneLedger } from "../src/scene-ledger.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

const servers: CodeCivitasServer[] = [];
const views: FakeView[] = [];
afterEach(async () => {
  views.splice(0).forEach((v) => v.close());
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function setup(ackTimeoutMs = 3000) {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs, pollMs: 50 });
  servers.push(app);
  const { url } = await app.open(ws.modelPath);
  const view = async (resumeViewId?: string) => {
    const v = await FakeView.connect(url, {}, {}, resumeViewId);
    views.push(v);
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    return v;
  };
  return { app, view };
}

const stale: ResolvedScene = { select: [], lens: "overview", focus: null, camera: null, open: null, marks: [] };
/** A state report of a window: its (stale) scene and its history of actions, newest first. */
const state = (actions: { at: number; action: "select" | "camera" }[], scene: ResolvedScene = stale) => ({ type: "state" as const, state: { scene, userActiveAt: actions[0]?.at ?? 0, lastActions: actions, inView: [] } });
/** Waits until the server has handled everything the view sent before (one request and its answer on the same socket). */
const settled = async (v: FakeView) => {
  await v.request({ type: "details.request", requestId: `sync-${Math.random()}`, id: INVOICE });
};
const leads = (v: FakeView) => v.messages.filter((m): m is Extract<ServerMessage, { type: "views.lead" }> => m.type === "views.lead").at(-1)?.viewId;
const report = (durationMs: number): ViewReport => ({ status: "applied", focus: [], visible: { buildings: 1, dimmed: 0, incoming: 0, outgoing: 0 }, durationMs });

describe("the lead: a new user action, not the same report again", () => {
  it("lets B lead when A sends its unchanged history again, and gives A the lead for a new action", async () => {
    const { app, view } = await setup();
    const a = await view();
    const at = Date.now();
    a.send(state([{ at, action: "select" }]));
    await settled(a);

    // B opens and leads; the agent shows a scene there.
    const b = await view();
    await a.next("views.lead", (m) => m.viewId === b.viewId);
    await app.show({ select: ["Invoice"] });
    expect(app.hub.scene.select).toEqual([INVOICE]);

    // A reports the same state again (a timer, a resend): B keeps the lead, the shared scene stays.
    a.send(state([{ at, action: "select" }]));
    await settled(a);
    expect(app.hub.lead?.id).toBe(b.viewId);
    expect(leads(a)).toBe(b.viewId);
    expect(leads(b)).toBe(b.viewId);
    expect(app.hub.scene.select).toEqual([INVOICE]);

    // A new action in A: A leads and is brought up to date instead of overwriting the shared scene with its old one.
    a.send(state([{ at: at + 5, action: "camera" }, { at, action: "select" }]));
    await a.next("views.lead", (m) => m.viewId === a.viewId);
    const update = await a.next("scene", (m) => m.origin === "server" && (m.scene.select ?? []).includes(INVOICE));
    expect(update.scene.select).toEqual([INVOICE]);
    expect(app.hub.lead?.id).toBe(a.viewId);
    expect(app.hub.scene.select).toEqual([INVOICE]);
  }, 30_000);

  it("keeps the lead with B when A reconnects and reports its old history, until A gets a new action", async () => {
    const { app, view } = await setup();
    const a = await view();
    const at = Date.now();
    a.send(state([{ at, action: "select" }]));
    await settled(a);
    const b = await view();
    await a.next("views.lead", (m) => m.viewId === b.viewId);

    // A's connection drops; the window comes back as the same view and sends the history it kept.
    a.close();
    const again = await view(a.viewId);
    expect(leads(again)).toBe(b.viewId);
    again.send(state([{ at, action: "select" }]));
    await settled(again);
    expect(app.hub.lead?.id).toBe(b.viewId);

    again.send(state([{ at: at + 1, action: "select" }, { at, action: "select" }]));
    await again.next("views.lead", (m) => m.viewId === again.viewId);
    expect(app.hub.lead?.id).toBe(again.viewId);
  }, 30_000);
});

describe("overlapping scenes of the agent: in the order sent, from the window that led throughout", () => {
  it("keeps the newer lens when the older scene is confirmed last, and each request gets its own report", async () => {
    const { app, view } = await setup();
    const v = await view();
    v.autoAck = () => null;
    const relations = app.hub.show({ lens: "relations" });
    const architecture = app.hub.show({ lens: "architecture" });
    const first = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");
    const second = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "architecture");
    expect(second.seq).toBeGreaterThan(first.seq);

    // The window applied both in order and shows Architecture; the second flight was shorter, so it confirms first.
    v.send({ type: "scene.ack", seq: second.seq, report: report(222) });
    v.send({ type: "scene.ack", seq: first.seq, report: report(111) });
    const [r1, r2] = await Promise.all([relations, architecture]);
    expect(r1).toMatchObject({ kind: "ack", report: { durationMs: 111 }, scene: { lens: "relations" } });
    expect(r2).toMatchObject({ kind: "ack", report: { durationMs: 222 }, scene: { lens: "architecture" } });
    expect(app.hub.scene.lens).toBe("architecture");
    expect((await app.look()).text).toContain("Lens: architecture.");
  }, 30_000);

  it.each(["in order", "reversed"] as const)("keeps both scenes when they change different fields, confirmed %s", async (order) => {
    {
      const { app, view } = await setup();
      const v = await view();
      v.autoAck = () => null;
      const base = app.hub.scene;
      const lens = app.hub.show({ lens: "relations" });
      const select = app.hub.show({ select: ["InvoiceService"] });
      const first = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");
      const second = await v.next("scene", (m) => m.origin === "llm" && (m.scene.select ?? []).includes(SERVICE));
      const acks = [first, second];
      if (order === "reversed") acks.reverse();
      for (const m of acks) v.send({ type: "scene.ack", seq: m.seq, report: report(m.seq) });
      await Promise.all([lens, select]);
      // What the window shows: the scenes applied one after the other, in the order sent.
      const shown = mergeScene(mergeScene(base, first.scene), second.scene);
      expect(app.hub.scene, order).toEqual(shown);
      expect(app.hub.scene).toMatchObject({ lens: "relations", select: [SERVICE] });
    }
  }, 30_000);

  it("does not let a window that lost the lead meanwhile shape the shared scene; its request still gets its report", async () => {
    const { app, view } = await setup();
    const a = await view();
    a.autoAck = () => null;
    const pending = app.hub.show({ lens: "relations" });
    const sent = await a.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");

    // The user opens B while A's scene waits for its confirmation: B leads with the shared scene as it was.
    const b = await view();
    await a.next("views.lead", (m) => m.viewId === b.viewId);
    a.send({ type: "scene.ack", seq: sent.seq, report: report(333) });
    expect(await pending).toMatchObject({ kind: "ack", report: { durationMs: 333 } });
    expect(app.hub.scene.lens).toBe("overview");
    expect((await app.look()).text).toContain("Lens: overview.");

    // The agent's next scene goes to B, and B's confirmation counts.
    const next = await app.show({ lens: "architecture" });
    expect(next.confirmed).toBe(true);
    expect(app.hub.scene.lens).toBe("architecture");
  }, 30_000);
});

describe("scene-ledger: the rules alone", () => {
  it("reads the newest action of a history, whatever its order", () => {
    expect(newestAction([])).toBe(0);
    expect(newestAction(undefined)).toBe(0);
    expect(newestAction([{ at: 5 }, { at: 9 }, { at: 7 }])).toBe(9);
    expect(newestAction([{ at: Number.NaN }, { at: 3 }])).toBe(3);
  });

  it("gives a late confirmation only the fields no later confirmed scene set, and forgets what no open scene needs", () => {
    const ledger = new SceneLedger();
    expect(ledger.confirm(3, { lens: "architecture", camera: null })).toEqual({ lens: "architecture", camera: null });
    expect(ledger.confirm(2, { lens: "relations", select: ["a"], camera: { frame: ["a"] } })).toEqual({ select: ["a"] });
    expect(ledger.confirm(4, { lens: "layers" })).toEqual({ lens: "layers" });
    // The oldest open scene is 4: what was confirmed before it is forgotten, 4 itself still counts against earlier ones.
    ledger.prune(4);
    expect(ledger.confirm(1, { lens: "overview", marks: [] })).toEqual({ marks: [] });
    ledger.prune(null);
    expect(ledger.confirm(1, { lens: "overview" })).toEqual({ lens: "overview" });
  });
});
