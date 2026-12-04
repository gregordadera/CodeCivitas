/**
 * The headless test of the PoC, carried over: a simulated LLM (an MCP client in
 * memory) steers a simulated view (a WebSocket client) through the real server. Covered: confirmation, time limit,
 * a late or foreign confirmation, the change of generation when another view takes the lead, and the user's
 * priority. The view's own side of the priority (three seconds after an input) is tested in view/test/view-app.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ServerMessage, ViewReport } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const applied = (focus: string[]): ViewReport => ({ status: "applied", focus, visible: { buildings: 4, dimmed: 6, incoming: 1, outgoing: 2 }, durationMs: 120 });
const llmScenes = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "scene" } => m.type === "scene" && m.origin === "llm");

/** The shop, one simulated LLM over MCP and a way to open simulated views. `ackTimeoutMs` short so timeouts are quick. */
async function setup(ackTimeoutMs = 600) {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs, pollMs: 30 });
  cleanup.push(() => app.close());
  const { url } = await app.open(ws.modelPath);
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const llm = new Client({ name: "simulated-llm", version: "0" });
  await llm.connect(clientSide);
  cleanup.push(() => llm.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await llm.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0]!.text, error: r.isError === true };
  };
  const show = (args: Record<string, unknown>) => call("codecivitas_show", args);
  const view = async () => {
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    return v;
  };
  return { app, call, show, view };
}

describe("LLM and view in step (headless test of the PoC)", () => {
  it("confirms a scene with the view's report and adopts it", async () => {
    const { app, show, view } = await setup(5000);
    const v = await view();
    v.autoAck = (m) => applied(m.scene.select ?? []);
    const t0 = performance.now();
    const r = await show({ select: ["Shop.Billing.Invoice"] });
    const ms = performance.now() - t0;
    expect(r.error).toBe(false);
    expect(r.text).not.toMatch(/did not confirm|suggestion/);
    const sent = llmScenes(v);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.timeoutMs).toBe(5000);
    expect(app.hub.scene.select).toEqual([INVOICE]);
    // The server's part of "command of the LLM to visible effect" (under 1 s in the window); generous under load.
    expect(ms).toBeLessThan(3000);
  });

  it("answers after the time limit when the view does not confirm, and leaves the scene", async () => {
    const { app, show, view } = await setup(400);
    const v = await view();
    v.autoAck = () => null;
    const t0 = performance.now();
    const r = await show({ select: ["Shop.Billing.Invoice"] });
    expect(performance.now() - t0).toBeGreaterThanOrEqual(380);
    expect(r.text).toContain("did not confirm");
    expect(app.hub.scene.select).toEqual([]);
  });

  it("does not let a late confirmation count for the scene after it, nor change the scene", async () => {
    const { app, show, view } = await setup(400);
    const v = await view();
    v.autoAck = () => null;
    expect((await show({ select: ["Shop.Billing.Invoice"] })).text).toContain("did not confirm");
    const late = llmScenes(v).at(-1)!;

    // The next scene waits for its own confirmation; the late one for the first arrives meanwhile.
    const second = show({ select: ["Shop.Billing.InvoiceService"] });
    await v.next("scene", (m) => m.origin === "llm" && m.seq !== late.seq);
    v.send({ type: "scene.ack", seq: late.seq, report: applied([INVOICE]) });
    expect((await second).text).toContain("did not confirm");
    expect(app.hub.scene.select).toEqual([]);
  });

  it("ignores confirmations with an unknown number and from a view that does not lead", async () => {
    const { app, show, view } = await setup(500);
    const follower = await view();
    const lead = await view();
    await follower.next("views.lead", (m) => m.viewId === lead.viewId);
    lead.autoAck = () => null;
    const pending = show({ select: ["Shop.Billing.Invoice"] });
    const sent = await lead.next("scene", (m) => m.origin === "llm");
    expect(llmScenes(follower)).toHaveLength(0); // only the leading view gets it
    lead.send({ type: "scene.ack", seq: sent.seq + 1000, report: applied([INVOICE]) });
    follower.send({ type: "scene.ack", seq: sent.seq, report: applied([INVOICE]) });
    expect((await pending).text).toContain("did not confirm");
    expect(app.hub.scene.select).toEqual([]);
  });

  it("changes generation when another view opens: it leads, the next scene goes there", async () => {
    const { app, show, view } = await setup(3000);
    const first = await view();
    first.autoAck = (m) => applied(m.scene.select ?? []);
    const hello1 = first.messages.find((m) => m.type === "hello");
    await show({ select: ["Shop.Billing.Invoice"] });
    expect(llmScenes(first)).toHaveLength(1);

    const second = await view();
    second.autoAck = (m) => applied(m.scene.select ?? []);
    const hello2 = second.messages.find((m) => m.type === "hello");
    if (hello1?.type !== "hello" || hello2?.type !== "hello") throw new Error("no hello");
    expect(hello2.generation).toBeGreaterThan(hello1.generation);
    const lead = await first.next("views.lead", (m) => m.viewId === second.viewId);
    expect(lead.generation).toBe(hello2.generation);
    // The new view is brought to the shared scene at once.
    expect(second.messages.some((m) => m.type === "scene" && m.origin === "server" && (m.scene.select ?? []).includes(INVOICE))).toBe(true);

    const r = await show({ select: ["Shop.Billing.InvoiceService"] });
    expect(r.text).not.toContain("did not confirm");
    expect(llmScenes(second)).toHaveLength(1);
    expect(llmScenes(first)).toHaveLength(1);
    expect(app.hub.scene.select).toEqual([SERVICE]);
  });

  it("answers at once when the leading view goes away while a scene waits, and the other view leads again", async () => {
    const { app, show, view } = await setup(20_000);
    const older = await view();
    older.autoAck = (m) => applied(m.scene.select ?? []);
    const lead = await view();
    lead.autoAck = () => null;
    await older.next("views.lead", (m) => m.viewId === lead.viewId);
    const t0 = performance.now();
    const pending = show({ select: ["Shop.Billing.Invoice"] });
    await lead.next("scene", (m) => m.origin === "llm");
    lead.close();
    const r = await pending;
    expect(performance.now() - t0).toBeLessThan(10_000); // far below the 20 s limit
    expect(r.text).toContain("did not confirm");
    await older.next("views.lead", (m) => m.viewId === older.viewId, 10_000);
    expect((await show({ select: ["Shop.Billing.Invoice"] })).text).not.toContain("did not confirm");
    expect(app.hub.scene.select).toEqual([INVOICE]);
  });

  it("gives the user priority: a scene the view turns into a suggestion changes nothing, the user's state is adopted", async () => {
    const { app, call, show, view } = await setup(3000);
    const v = await view();
    v.autoAck = () => ({ status: "suggested", reason: "user-active", focus: [SERVICE], visible: { buildings: 1, dimmed: 0, incoming: 0, outgoing: 0 }, durationMs: 3 });
    // The user selected the service just now.
    const at = Date.now();
    v.send({ type: "state", state: { scene: { select: [SERVICE], lens: "overview", focus: null, camera: null, open: null, marks: [] }, userActiveAt: at, lastActions: [{ at, action: "select", target: SERVICE }], inView: [] } });
    await expect.poll(() => app.hub.scene.select).toEqual([SERVICE]);

    const r = await show({ select: ["Shop.Billing.Invoice"] });
    expect(r.text).toContain("suggestion");
    expect(app.hub.scene.select).toEqual([SERVICE]);
    // The agent learns what the user has selected.
    expect((await call("codecivitas_look", {})).text).toContain("InvoiceService");
  });
});
