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
import { changedFields, newestAction, SceneLedger } from "../src/scene-ledger.js";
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
    // The lead comes as its own message after the hello; wait for it rather than read it at once.
    await again.next("views.lead", (m) => m.viewId === b.viewId);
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

describe("a newer change of the user against a late confirmation of the agent", () => {
  /** A state report of the leading window after the user's own change: what it shows, and its history of actions. */
  const shows = (scene: ResolvedScene, actions: { at: number; action: "lens" | "camera" | "select" }[]) => ({ type: "state" as const, state: { scene, userActiveAt: actions[0]?.at ?? 0, lastActions: actions, inView: [] } });

  it("keeps the lens the user chose when the agent's older lens is confirmed late; the request still gets its report", async () => {
    const { app, view } = await setup();
    const v = await view();
    v.autoAck = () => null;
    const pending = app.hub.show({ lens: "relations" });
    const sent = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");

    // The window applied Relations, its flight is not over yet; the user switches to Architecture there.
    const applied = mergeScene(app.hub.scene, sent.scene);
    v.send(shows({ ...applied, lens: "architecture" }, [{ at: Date.now(), action: "lens" }]));
    await settled(v);
    expect(app.hub.scene.lens).toBe("architecture");
    expect((await app.look()).text).toContain("Lens: architecture.");

    // The confirmation of Relations comes late: the user's newer choice stays.
    v.send({ type: "scene.ack", seq: sent.seq, report: report(444) });
    expect(await pending).toMatchObject({ kind: "ack", report: { durationMs: 444 }, scene: { lens: "relations" } });
    expect(app.hub.scene.lens).toBe("architecture");
    expect((await app.look()).text).toContain("Lens: architecture.");
  }, 30_000);

  it("still takes the camera of the same scene when the user changed only the lens", async () => {
    const { app, view } = await setup();
    const v = await view();
    v.autoAck = () => null;
    const pending = app.hub.show({ lens: "relations", camera: { frame: ["Invoice"], distance: "building" } });
    const sent = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");
    expect(sent.scene.camera?.frame).toEqual([INVOICE]);

    // The window holds the scene (camera included, still flying); the user changes the lens only.
    const applied = mergeScene(app.hub.scene, sent.scene);
    v.send(shows({ ...applied, lens: "architecture" }, [{ at: Date.now(), action: "lens" }]));
    await settled(v);

    v.send({ type: "scene.ack", seq: sent.seq, report: report(555) });
    expect(await pending).toMatchObject({ kind: "ack", report: { durationMs: 555 } });
    expect(app.hub.scene.lens).toBe("architecture");
    expect(app.hub.scene.camera).toEqual({ frame: [INVOICE], distance: "building" });
    // The confirmation of the camera counts: the flight is over (`cameraShown`), and `look` reads it.
    expect((app.hub as unknown as { cameraShown: { frame: string[] } | null }).cameraShown?.frame).toEqual([INVOICE]);
    expect((await app.look()).text).toContain("Lens: architecture.");
  }, 30_000);

  it("does not take the camera of a late confirmation as shown when the user moved the camera by hand", async () => {
    const { app, view } = await setup();
    const v = await view();
    v.autoAck = () => null;
    const pending = app.hub.show({ lens: "relations", camera: { frame: ["Invoice"], distance: "building" } });
    const sent = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");
    // A drag or the wheel: the window's scene still names the agent's camera, only the action says the user moved it.
    v.send(shows(mergeScene(app.hub.scene, sent.scene), [{ at: Date.now(), action: "camera" }]));
    await settled(v);
    v.send({ type: "scene.ack", seq: sent.seq, report: report(777) });
    expect(await pending).toMatchObject({ kind: "ack" });
    expect(app.hub.scene.lens).toBe("relations");
    expect((app.hub as unknown as { cameraShown: unknown }).cameraShown).toBeNull();
  }, 30_000);

  it("lets the late confirmation count when the window only sends its unchanged report again", async () => {
    const { app, view } = await setup();
    const v = await view();
    const at = Date.now();
    v.send(shows(app.hub.scene, [{ at, action: "select" }]));
    await settled(v);
    v.autoAck = () => null;
    const pending = app.hub.show({ lens: "relations" });
    const sent = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");

    // The same report again (a timer, a resend): no input of the user, so it holds nothing back.
    v.send(shows(stale, [{ at, action: "select" }]));
    await settled(v);
    v.send({ type: "scene.ack", seq: sent.seq, report: report(666) });
    expect(await pending).toMatchObject({ kind: "ack" });
    expect(app.hub.scene.lens).toBe("relations");
    expect((await app.look()).text).toContain("Lens: relations.");
  }, 30_000);

  it("lets a scene sent after the user's change count again", async () => {
    const { app, view } = await setup();
    const v = await view();
    v.autoAck = () => null;
    const first = app.hub.show({ lens: "relations" });
    const sent = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "relations");
    v.send(shows({ ...mergeScene(app.hub.scene, sent.scene), lens: "architecture" }, [{ at: Date.now(), action: "lens" }]));
    await settled(v);

    // The agent asks again, after the user's change: its scene is the newer one.
    const second = app.hub.show({ lens: "layers" });
    const next = await v.next("scene", (m) => m.origin === "llm" && m.scene.lens === "layers");
    v.send({ type: "scene.ack", seq: sent.seq, report: report(1) });
    v.send({ type: "scene.ack", seq: next.seq, report: report(2) });
    await Promise.all([first, second]);
    expect(app.hub.scene.lens).toBe("layers");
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

  it("holds back only the fields the user changed after a scene was sent, and only for scenes sent before", () => {
    const ledger = new SceneLedger();
    ledger.userChanged(5, ["lens"]);
    ledger.userChanged(5, []);
    expect(ledger.confirm(5, { lens: "relations", camera: { frame: ["a"] } })).toEqual({ camera: { frame: ["a"] } });
    expect(ledger.confirm(4, { lens: "relations", select: ["a"] })).toEqual({ select: ["a"] });
    expect(ledger.confirm(6, { lens: "layers" })).toEqual({ lens: "layers" });
    // No scene up to 5 is open any more: the change is forgotten.
    ledger.prune(7);
    expect(ledger.confirm(5, { lens: "relations" })).toEqual({ lens: "relations" });
    ledger.userChanged(9, ["select"]);
    ledger.clear();
    expect(ledger.confirm(8, { select: ["b"] })).toEqual({ select: ["b"] });
  });

  it("names the fields the window shows other than expected, whatever the order of keys", () => {
    const base: ResolvedScene = { select: ["a"], lens: "relations", focus: null, camera: { frame: ["a"], distance: "building" }, open: null, marks: [] };
    const shown = { ...base, lens: "architecture" as const, camera: { distance: "building" as const, frame: ["a"] } };
    expect(changedFields(base, shown, ["lens", "camera", "select"])).toEqual(["lens"]);
    expect(changedFields(base, { ...base, metric: "lines" } as ResolvedScene, ["metric"])).toEqual(["metric"]);
  });
});
