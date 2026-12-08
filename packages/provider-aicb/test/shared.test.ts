// AICB's shared mode, against the fake AICB, which acts as `aicb mcp` with AICB_SHARED=1: a
// mediator to one fake server per pipe. CodeCivitas' provider and an agent (an MCP client of its own name) share that
// server: one server process, a connection, session and footprint file each, `otherConnections` on close_session, exit
// code 2 when the server ends. What the fake answers is an assumption about AICB (see fake-aicb.mjs).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AicbError,
  AicbProvider,
  asksShared,
  closeAnswerOf,
  DEFAULT_AICB_LAUNCH,
  footprintsOf,
  FOOTPRINT_DIR_VARIABLE,
  processOf,
  SHARED_VARIABLE,
} from "../src/index.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "./fake-version.js";

const fake = fileURLToPath(new URL("./fake-aicb.mjs", import.meta.url));
const providers: AicbProvider[] = [];
const agents: Client[] = [];
afterEach(async () => {
  await Promise.all([...providers.splice(0).map((p) => p.close()), ...agents.splice(0).map((c) => c.close())]);
});
// Each test starts the fake server and two or three fake processes, one after the other.
vi.setConfig({ testTimeout: 40_000 });

let pipes = 0;
/** A pipe of its own per test, so tests do not share a server. */
function pipeName(): string {
  const name = `codecivitas-fake-aicb-${process.pid}-${++pipes}-${Date.now()}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
}
const temp = () => mkdtempSync(join(tmpdir(), "codecivitas-shared-"));

function sharedEnv(pipe: string, dir: string, extra: Record<string, string> = {}): Record<string, string> {
  return { FAKE_AICB_VERSION: "0.5.530.230", FAKE_AICB_SHARED_PIPE: pipe, FAKE_AICB_SERVER_LINGER_MS: "300", [FOOTPRINT_DIR_VARIABLE]: dir, ...extra };
}

async function start(env: Record<string, string>, log?: (line: string) => void): Promise<AicbProvider> {
  const p = await AicbProvider.start({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env } }, log ? { log } : {});
  providers.push(p);
  return p;
}

/** The agent: an MCP client of another name on its own `aicb mcp` (the fake), with the live tool set. */
async function agent(env: Record<string, string>): Promise<{ client: Client; info: Record<string, unknown> }> {
  const all: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") all[k] = v;
  const transport = new StdioClientTransport({ command: process.execPath, args: [fake], env: { ...all, AICB_MCP_TOOLS: "model-export-live", ...env }, stderr: "pipe" });
  transport.stderr?.on("data", () => {});
  const client = new Client({ name: "claude-code", version: "1.0.0" });
  await client.connect(transport);
  agents.push(client);
  const r = await client.callTool({ name: "server_info", arguments: {} });
  return { client, info: (r.structuredContent ?? {}) as Record<string, unknown> };
}

describe("AICB's shared mode", () => {
  it("is asked for by AICB_SHARED (1 or true) only, and never by an argument", () => {
    expect([asksShared({ [SHARED_VARIABLE]: "1" }), asksShared({ [SHARED_VARIABLE]: " TRUE " }), asksShared({ [SHARED_VARIABLE]: "0" }), asksShared({})]).toEqual([true, true, false, false]);
    expect(DEFAULT_AICB_LAUNCH.args).toEqual(["mcp"]);
  });

  it("gives the provider and the agent one server, each a connection, session and footprint file of its own", async () => {
    const pipe = pipeName();
    const dir = temp();
    const p = await start(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }));
    const a = await agent(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }));

    expect(p.processInfo).toMatchObject({ shared: true, sharedAsked: true, pid: a.info.serverPid, connection: "1" });
    // The process started is the mediator, not the server.
    expect(p.processInfo.started).not.toBe(p.processInfo.pid);
    expect(a.info).toMatchObject({ shared: true, connection: 2 });
    const mine = p.footprints!;
    const theirs = a.info.footprints as { stem: string; session: string; pid: number };
    expect(mine.shared).toBe(true);
    expect(mine.stem).not.toBe(theirs.stem);
    expect(mine.session).not.toBe(theirs.session);
    // Both files carry the server's process ID: it tells nobody's track.
    expect(mine.pid).toBe(theirs.pid);
  });

  it("reads server_info from its text when it has no structured content", async () => {
    const p = await start(sharedEnv(pipeName(), temp(), { [SHARED_VARIABLE]: "true", FAKE_AICB_INFO_TEXT_ONLY: "1" }));
    expect(p.processInfo).toMatchObject({ shared: true, connection: "1" });
    expect(p.footprints).toMatchObject({ shared: true, stem: expect.stringMatching(/-20260101T000001Z$/) });
  });

  it("says on close_session that AICB keeps the solution loaded for the agent, and that nobody uses it after the agent", async () => {
    const pipe = pipeName();
    const dir = temp();
    const lines: string[] = [];
    const p = await start(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }), (l) => lines.push(l));
    const a = await agent(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }));
    const sln = join(dir, "Shop.sln");
    await p.exportModel({ solution: sln, outputPath: join(dir, "out", "Shop.model.json") });
    await a.client.callTool({ name: "refresh_session", arguments: { sessionId: sln } });

    expect(await p.closeSession(sln)).toEqual({ otherConnections: 1 });
    expect(lines.at(-1)).toBe("closed Shop.sln for CodeCivitas; AICB keeps it loaded for 1 other client of its shared server");
    const second = await a.client.callTool({ name: "close_session", arguments: { sessionId: sln } });
    expect(closeAnswerOf(second as never)).toEqual({ otherConnections: 0 });
  });

  it("ends the provider with the server (exit code 2): a running export fails as server-gone, and a fresh provider starts a new server", async () => {
    const pipe = pipeName();
    const dir = temp();
    const lines: string[] = [];
    const p = await start(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }), (l) => lines.push(l));
    const a = await agent(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }));
    const serverPid = p.processInfo.pid!;
    let progressed!: () => void;
    const progress = new Promise<void>((r) => (progressed = r));
    const running = p.exportModel({ solution: join(dir, "Shop.sln"), outputPath: join(dir, "hang.model.json") }, { onProgress: () => progressed() }).catch((e: unknown) => e);
    await progress;

    process.kill(serverPid);
    const failed = await running;
    expect(failed).toBeInstanceOf(AicbError);
    expect((failed as AicbError).code).toBe("server-gone");
    expect(p.closed).toBe(true);
    expect(p.serverGone).toBe(true);
    expect(lines).toContain("AICB's shared server ended (the mediator's exit code 2); the next call starts AICB again");
    // The agent's mediator ended with it; its client sees the connection closed.
    await expect(a.client.callTool({ name: "server_info", arguments: {} })).rejects.toThrow();

    const again = await start(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }));
    expect(again.processInfo.shared).toBe(true);
    expect(again.processInfo.pid).not.toBe(serverPid);
    const done = await again.exportModel({ solution: join(dir, "Shop.sln"), outputPath: join(dir, "Shop.model.json") });
    expect(done.counts?.types).toBe(2);
  });

  it("works alone when the server runs another version, and says so", async () => {
    const pipe = pipeName();
    const dir = temp();
    await agent(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1", FAKE_AICB_VERSION: "0.5.530.229" }));
    const lines: string[] = [];
    const p = await start(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }), (l) => lines.push(l));
    expect(p.processInfo).toEqual({ pid: p.processInfo.started, started: expect.any(Number), sharedAsked: true });
    expect(lines.some((l) => /working alone/.test(l))).toBe(true);
    expect(lines).toContain("AICB_SHARED is set, but this AICB works alone (it does not say shared in server_info)");
  });

  it("leaves an AICB without shared mode as it was, with the process-ID fallback off while shared was asked for", async () => {
    const asked = await start({ FAKE_AICB_VERSION: "0.5.530.230", [SHARED_VARIABLE]: "1", [FOOTPRINT_DIR_VARIABLE]: temp() });
    expect(asked.processInfo).toMatchObject({ sharedAsked: true });
    expect(asked.processInfo.shared).toBeUndefined();
    expect(asked.footprints).toMatchObject({ shared: true, stem: expect.any(String), session: "00000000000000aa" });
    const plain = await start({ FAKE_AICB_VERSION: "0.5.530.230", [SHARED_VARIABLE]: "0", [FOOTPRINT_DIR_VARIABLE]: temp() });
    expect(plain.processInfo).toEqual({ pid: plain.processInfo.started, started: expect.any(Number) });
    expect(plain.footprints?.shared).toBeUndefined();
  });
});

describe("reading AICB's answers on the shared mode", () => {
  it("takes serverPid and connection only with shared: true, and keeps the process started", () => {
    expect(processOf({ shared: true, serverPid: 900, connection: 3 }, 100, true)).toEqual({ pid: 900, started: 100, shared: true, connection: "3", sharedAsked: true });
    expect(processOf({ serverPid: 900, connection: 3 }, 100, false)).toEqual({ pid: 100, started: 100 });
    expect(processOf({ shared: true, serverPid: "900", connection: "" }, null, true)).toEqual({ shared: true, sharedAsked: true });
    expect(processOf(null, 100, true)).toEqual({ pid: 100, started: 100, sharedAsked: true });
  });

  it("marks the footprints shared, and takes stem, session and pid as said", () => {
    expect(footprintsOf({ footprints: { stem: "9-20261202T100000Z", session: "01", pid: 9 } }, 5, true)).toEqual({ pid: 9, shared: true, stem: "9-20261202T100000Z", session: "01" });
    expect(footprintsOf(null, 5, false)).toEqual({ pid: 5 });
  });

  it("finds otherConnections at the top, beside the closed sessions, or nowhere", () => {
    const text = (o: unknown) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
    expect(closeAnswerOf(text({ otherConnections: 2 }))).toEqual({ otherConnections: 2 });
    expect(closeAnswerOf({ structuredContent: { otherConnections: 0 } })).toEqual({ otherConnections: 0 });
    expect(closeAnswerOf(text({ closed: [{ otherConnections: 1 }, { otherConnections: 3 }] }))).toEqual({ otherConnections: 3 });
    expect(closeAnswerOf(text({ closed: [], heldAfter: 0 }))).toEqual({});
    expect(closeAnswerOf({ ...text({ otherConnections: 2 }), isError: true })).toEqual({});
    expect(closeAnswerOf({ content: [{ type: "text", text: "Closed." }] })).toEqual({});
    expect(closeAnswerOf(text({ otherConnections: -1 }))).toEqual({});
  });
});

describe("AICB's shared server ending while AICB starts", () => {
  it("is server-gone, which the next start heals, not a start that failed", async () => {
    const dir = temp();
    const pipe = pipeName();
    const gone = await start(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1", FAKE_AICB_GONE_AT_START: "1" })).catch((e: unknown) => e);
    expect(gone).toBeInstanceOf(AicbError);
    expect((gone as AicbError).code).toBe("server-gone");
    expect((gone as AicbError).message).toBe("AICB's shared server ended while AICB started; it is started again with the next call.");
    // Without shared mode the same exit code is AICB's own: a start that failed.
    const alone = await start({ FAKE_AICB_VERSION: "0.5.530.230", FAKE_AICB_SHARED_PIPE: pipe, FAKE_AICB_GONE_AT_START: "always" }).then(() => null, (e: unknown) => e);
    expect((alone as AicbError).code).toBe("start-failed");
    // The next start, with the server able to come up, works.
    const again = await start(sharedEnv(pipe, dir, { [SHARED_VARIABLE]: "1" }));
    expect(again.processInfo.shared).toBe(true);
  });
});
