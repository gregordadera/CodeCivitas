// The start check in the server: the facts of a start in `ModelStatus.start`, which
// session vouched for the model shown (never a model file alone), "Later" for every window of one start, the asks of
// the user that reach the agent once, and nothing for a model file opened on its own.
import { afterEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  startCheck,
  type ExportModelInput,
  type ExportModelResult,
  type ModelStatus,
  type ServerMessage,
} from "@codecivitas/core";
import type { ExportOptions, ModelProvider } from "@codecivitas/provider-aicb";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { StartKeeper, startAskHint } from "../src/start-check.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

class ScriptedProvider implements ModelProvider {
  closed = false;
  constructor(private readonly script: (input: ExportModelInput, options: ExportOptions) => Promise<void>) {}
  async exportModel(input: ExportModelInput, options: ExportOptions = {}): Promise<ExportModelResult> {
    await this.script(input, options);
    return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: 2, types: 1, members: 0, edges: 0 }, warnings: [] };
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

function server(home: string, options: ConstructorParameters<typeof CodeCivitasServer>[0] = {}) {
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 50, ackTimeoutMs: 1500, ...options });
  cleanup.push(() => app.close());
  return app;
}

/** An agent over MCP (way 1), as `codecivitas mcp` serves it. */
async function agentServer(home: string) {
  const app = server(home);
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "claude-code", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return (r.content as { text: string }[])[0]!.text;
  };
  return { app, call };
}

async function view(url: string, browser: boolean): Promise<FakeView> {
  const v = await FakeView.connect(url, browser ? { origin: new URL(url).origin } : {});
  cleanup.push(() => v.close());
  return v;
}

/** A model file written an hour ago: before this server ran. */
function oldModel(path: string, from: string): void {
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(from, path);
  const past = new Date(Date.now() - 3600_000);
  utimesSync(path, past, past);
}

const statusOf = (v: FakeView, test: (s: ModelStatus) => boolean) => v.next("model.status", (m) => test(m.status), 6000).then((m) => m.status);

async function until(test: () => boolean, ms = 6000): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("the facts of a start", () => {
  it("way 2: the export of this start vouches for the model; the next start counts the same file, not a newer one", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home, { modelProvider: async () => new ScriptedProvider(async (input) => writeFileSync(input.outputPath, JSON.stringify(ws.model))) });
    await app.open(ws.slnPath);
    await app.exportDone;
    await until(() => app.hub.status.state === "ready" && app.hub.status.start?.confirmed?.now === true);
    const s = app.hub.status;
    expect(s.start).toMatchObject({ aicb: "own", confirmed: { by: "export", now: true } });
    expect(startCheck(s, Date.now())?.model.finding).toBe("done");
    await app.close();

    // A new start whose export does not end: the very file of the last start is shown, and counts as confirmed.
    const again = server(ws.home, { modelProvider: async () => new ScriptedProvider(() => new Promise(() => {})) });
    await again.open(ws.slnPath);
    await until(() => again.hub.status.state === "ready");
    expect(again.hub.status.start?.confirmed).toMatchObject({ by: "export" });
    expect(again.hub.status.start?.confirmed?.now).toBeUndefined();
  });

  it("way 2: AICB that cannot start is said, so the window offers to set it up", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home, { modelProvider: () => Promise.reject(new Error("AICB 0.5.100 is too old: CodeCivitas needs 0.5.530.155 or later.")) });
    await app.open(ws.slnPath);
    await app.exportDone;
    await until(() => app.hub.status.start?.aicbFailed !== undefined);
    expect(app.hub.status.start?.aicbFailed).toContain("too old");
    expect(startCheck(app.hub.status, Date.now())?.model).toMatchObject({ finding: "setup", action: "setup" });
  });

  it("way 1: a model file from before the start proves no session; one the agent writes while the server runs does", async () => {
    const ws = shopWorkspace();
    const { app, call } = await agentServer(ws.home);
    const modelPath = app.modelPathFor(ws.slnPath);
    oldModel(modelPath, ws.modelPath);
    await call("codecivitas_open", { path: ws.slnPath });
    await until(() => app.hub.status.state === "ready");
    expect(app.hub.status.start).toMatchObject({ aicb: "agent" });
    expect(app.hub.status.start?.confirmed).toBeUndefined();
    expect(startCheck(app.hub.status, Date.now())?.model).toMatchObject({ finding: "unconfirmed", action: "askAgent" });
    // The agent analyses (as its export_model would): a new file while the server runs.
    writeFileSync(modelPath, JSON.stringify(ws.model));
    await until(() => app.hub.status.start?.confirmed?.now === true);
    expect(app.hub.status.start?.confirmed?.by).toBe("agent");
  });

  it("a model file opened on its own has no start check", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    await app.open(ws.modelPath);
    await until(() => app.hub.status.state === "ready");
    expect(app.hub.status.start).toBeUndefined();
    expect(startCheck(app.hub.status, Date.now())).toBeNull();
  });

  it("a window started without AICB says why: not found, or left out on purpose", async () => {
    const ws = shopWorkspace();
    const missing = server(ws.home, { aicbAbsent: "missing" });
    await missing.open(ws.slnPath);
    expect(missing.hub.status.start?.aicb).toBe("missing");
    const off = server(`${ws.home}2`);
    await off.open(ws.slnPath);
    expect(off.hub.status.start?.aicb).toBe("off");
  });
});

describe("Later and the asks of the user", () => {
  it("Later holds for this start in every window; a new start offers it again", async () => {
    const ws = shopWorkspace();
    const app = server(ws.home);
    oldModel(app.modelPathFor(ws.slnPath), ws.modelPath);
    const opened = await app.open(ws.slnPath);
    const a = await view(opened.url, true);
    const b = await view(opened.url, true);
    a.send({ type: "startCheck.later" });
    expect((await statusOf(b, (s) => s.start?.later === true)).start?.later).toBe(true);
    expect((await statusOf(a, (s) => s.start?.later === true)).start?.later).toBe(true);
    await app.close();
    const next = server(ws.home);
    await next.open(ws.slnPath);
    expect(next.hub.status.start?.later).toBeUndefined();
  });

  it("only the user asks, once per step for two windows; the agent hears it with every tool result until look", async () => {
    const ws = shopWorkspace();
    const { app, call } = await agentServer(ws.home);
    oldModel(app.modelPathFor(ws.slnPath), ws.modelPath);
    await call("codecivitas_open", { path: ws.slnPath });
    await until(() => app.hub.status.state === "ready");
    const url = app.url;
    // A view without the page's origin is no browser window: refused.
    const other = await view(url, false);
    other.send({ type: "startCheck.ask", step: "model" });
    const refused = (await other.next("error", (m) => m.code === "forbidden")) as Extract<ServerMessage, { type: "error" }>;
    expect(refused.message).toContain("Only the user");
    expect(app.hub.status.start?.asked).toBeUndefined();

    const a = await view(url, true);
    const b = await view(url, true);
    a.send({ type: "startCheck.ask", step: "model" });
    const asked = (await statusOf(b, (s) => s.start?.asked?.model !== undefined)).start!.asked!.model!;
    // The second window asks too: nothing new.
    b.send({ type: "startCheck.ask", step: "model" });
    b.send({ type: "startCheck.ask", step: "planning" });
    await new Promise((r) => setTimeout(r, 150));
    expect(app.hub.status.start?.asked?.model).toBe(asked);

    // Every tool result names it until look gave it; look says what to do, with the call.
    const shown = await call("codecivitas_show", { lens: "overview" });
    expect(shown).toContain("The user asked in the window that you check AICB for this solution and analyse it");
    const look = await call("codecivitas_look");
    expect(look).toContain("The user asked in the window that you check AICB for this solution and analyse it: call export_model");
    expect(look).toContain("aicb mcp");
    // Plain `aicb mcp` does not list export_model.
    expect(look).toContain("AICB_MCP_TOOLS=lean,model-export in the environment of that entry");
    expect(await call("codecivitas_show", { lens: "overview" })).not.toContain("The user asked in the window that you check AICB");
  });

  it("an agreement to plan: look tells the agent to start without asking again", async () => {
    const ws = shopWorkspace();
    const { app, call } = await agentServer(ws.home);
    const modelPath = app.modelPathFor(ws.slnPath);
    await call("codecivitas_open", { path: ws.slnPath });
    // The agent analyses: confirmed, so the model step is done and planning is what is left.
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(ws.model));
    await until(() => app.hub.status.state === "ready" && app.hub.status.start?.confirmed?.now === true);
    expect(startCheck(app.hub.status, Date.now())?.planning?.action).toBe("plan");
    const before = await call("codecivitas_look");
    expect(before).toContain("Ask the user before you start (codecivitas_survey).");
    const v = await view(app.url, true);
    v.send({ type: "startCheck.ask", step: "planning" });
    await statusOf(v, (s) => s.start?.asked?.planning !== undefined);
    const look = await call("codecivitas_look");
    expect(look).toContain("The user agreed in the window that you plan the city now");
    expect(look).toContain("The user agreed in the window: start now (codecivitas_survey).");
    expect(look).not.toContain("Ask the user before you start");
  });
});

describe("the keeper", () => {
  it("keeps Later and the asks per solution for this process, the confirmation by the file's time", () => {
    let now = 1000;
    const k = new StartKeeper(() => now);
    k.opened("C:/a/A.sln");
    k.later();
    k.ask("model");
    expect(startAskHint(k.unread, "codecivitas_look")).toBe("The user asked in the window that you check AICB for this solution and analyse it: call codecivitas_look.");
    k.opened("C:/b/B.sln");
    expect(k.info("agent", 5, null)).toEqual({ aicb: "agent", openedAt: 1000 });
    now = 2000;
    k.opened("C:/a/A.sln");
    expect(k.info("agent", 5, null)).toMatchObject({ openedAt: 1000, later: true, asked: { model: 1000 } });
    expect(k.confirm("agent", 7)).toMatchObject({ by: "agent", modelTime: 7 });
    // Another file is shown than the one confirmed: not confirmed.
    expect(k.info("agent", 8, null)?.confirmed).toBeUndefined();
    expect(k.info("agent", 7, null)?.confirmed).toMatchObject({ now: true });
    expect(k.info("agent", 9, { by: "export", at: "x", modelTime: 9 })?.confirmed).toEqual({ by: "export", at: "x" });
    k.opened(null);
    expect(k.info("agent", 7, null)).toBeNull();
  });
});
