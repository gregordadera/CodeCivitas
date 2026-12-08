// Way 2 with AICB's shared mode, the whole chain against the fake AICB: the server's provider is
// a mediator to the fake's server; the server ends under the first export (its mediator ends with exit code 2), and
// the server analyses again at once with a fresh AICB, which starts a new server. Also: the agent keeps the solution
// loaded when the server opens another one.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AicbProvider, DEFAULT_AICB_LAUNCH, SHARED_VARIABLE } from "@codecivitas/provider-aicb";
import { CodeCivitasServer } from "../src/app.js";
import { shopWorkspace } from "./fixtures.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "../../provider-aicb/test/fake-version.js";

const fake = fileURLToPath(new URL("../../provider-aicb/test/fake-aicb.mjs", import.meta.url));
const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});
vi.setConfig({ testTimeout: 60_000 });

let pipes = 0;
const pipeName = () => {
  const name = `codecivitas-fake-way2-${process.pid}-${++pipes}-${Date.now()}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
};

async function until<V>(get: () => V | undefined | false, ms = 20_000): Promise<V> {
  const end = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v) return v;
    if (Date.now() > end) throw new Error("not in time");
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("way 2 with AICB's shared mode", () => {
  it("analyses again with a fresh AICB when the shared server ends under the export", async () => {
    const ws = shopWorkspace();
    const modelFile = join(mkdtempSync(join(tmpdir(), "codecivitas-way2-shared-")), "shop.model.json");
    writeFileSync(modelFile, JSON.stringify(ws.model));
    const marker = join(ws.home, "first-export-hangs");
    const env = { FAKE_AICB_VERSION: "0.5.530.230", FAKE_AICB_SHARED_PIPE: pipeName(), FAKE_AICB_SERVER_LINGER_MS: "300", FAKE_AICB_HANG_FIRST: marker, FAKE_AICB_MODEL_FILE: modelFile, FAKE_AICB_PARTS: "members,memberEdges,notes,usage", [SHARED_VARIABLE]: "1" };
    const providers: AicbProvider[] = [];
    const logs: string[] = [];
    const app = new CodeCivitasServer({
      home: ws.home,
      openBrowser: false,
      pollMs: 50,
      log: (l) => logs.push(l),
      modelProvider: async (context) => {
        const p = await AicbProvider.start({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env, ...context?.env } });
        providers.push(p);
        return p;
      },
    });
    closers.push(() => app.close());

    await app.open(ws.slnPath);
    await until(() => existsSync(marker) && providers.length === 1);
    const first = providers[0]!;
    expect(first.processInfo).toMatchObject({ shared: true });
    process.kill(first.processInfo.pid!);
    await app.exportDone;

    expect(first.serverGone).toBe(true);
    expect(providers).toHaveLength(2);
    expect(providers[1]!.processInfo.shared).toBe(true);
    expect(providers[1]!.processInfo.pid).not.toBe(first.processInfo.pid);
    expect(app.hub.status.state).toBe("ready");
    expect(logs.some((l) => /export failed/.test(l))).toBe(false);
  });

  // Look tells the agent that AICB is shared, only when it is.
  const SHARED_LINE = /AICB is shared with the user's other sessions/;
  const lookWith = async (env: Record<string, string>, provider = true) => {
    const ws = shopWorkspace();
    const modelFile = join(mkdtempSync(join(tmpdir(), "codecivitas-way2-shared-")), "shop.model.json");
    writeFileSync(modelFile, JSON.stringify(ws.model));
    const app = new CodeCivitasServer({
      home: ws.home,
      openBrowser: false,
      pollMs: 50,
      sources: false,
      chronicle: false,
      ...(provider
        ? { modelProvider: (context?: { env: Record<string, string> }) => AicbProvider.start({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, FAKE_AICB_VERSION: "0.5.530.230", FAKE_AICB_MODEL_FILE: modelFile, FAKE_AICB_PARTS: "members,memberEdges,notes,usage", ...env, ...context?.env } }) }
        : {}),
    });
    closers.push(() => app.close());
    if (!provider) {
      // Way 1: the agent's export lies where the server expects it, even with AICB_SHARED in this process's environment.
      const path = app.modelPathFor(ws.slnPath);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(ws.model));
    }
    await app.open(ws.slnPath);
    if (provider) await app.exportDone;
    await until(() => app.hub.status.state === "ready");
    return (await app.look()).text;
  };

  it("look names the shared AICB in one line when AICB runs shared", async () => {
    const text = await lookWith({ FAKE_AICB_SHARED_PIPE: pipeName(), FAKE_AICB_SERVER_LINGER_MS: "300", [SHARED_VARIABLE]: "1" });
    expect(text.split("\n").filter((l) => SHARED_LINE.test(l))).toHaveLength(1);
  });

  it("look says nothing of a shared AICB when it was asked for but AICB works alone, nor when AICB is not asked", async () => {
    // An AICB without shared mode ignores AICB_SHARED: asked for, but alone.
    expect(await lookWith({ [SHARED_VARIABLE]: "1" })).not.toMatch(SHARED_LINE);
    expect(await lookWith({})).not.toMatch(SHARED_LINE);
  });

  it("look says nothing of a shared AICB on way 1, where the agent brings its own AICB", async () => {
    const before = process.env[SHARED_VARIABLE];
    process.env[SHARED_VARIABLE] = "1";
    try {
      expect(await lookWith({}, false)).not.toMatch(SHARED_LINE);
    } finally {
      if (before === undefined) delete process.env[SHARED_VARIABLE];
      else process.env[SHARED_VARIABLE] = before;
    }
  });

  it("closes only its own use of a solution when it opens another one; the agent keeps it loaded", async () => {
    const ws = shopWorkspace();
    const other = shopWorkspace();
    const modelFile = join(mkdtempSync(join(tmpdir(), "codecivitas-way2-shared-")), "shop.model.json");
    writeFileSync(modelFile, JSON.stringify(ws.model));
    const env = { FAKE_AICB_VERSION: "0.5.530.230", FAKE_AICB_SHARED_PIPE: pipeName(), FAKE_AICB_SERVER_LINGER_MS: "300", FAKE_AICB_MODEL_FILE: modelFile, FAKE_AICB_PARTS: "members,memberEdges,notes,usage", [SHARED_VARIABLE]: "1" };
    const lines: string[] = [];
    const app = new CodeCivitasServer({
      home: ws.home,
      openBrowser: false,
      pollMs: 50,
      modelProvider: (context) => AicbProvider.start({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env, ...context?.env } }, { log: (l) => lines.push(l) }),
    });
    closers.push(() => app.close());
    await app.open(ws.slnPath);
    await app.exportDone;

    // The agent uses the same solution on the same server.
    const all: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") all[k] = v;
    const transport = new StdioClientTransport({ command: process.execPath, args: [fake], env: { ...all, AICB_MCP_TOOLS: "model-export-live", ...env }, stderr: "pipe" });
    transport.stderr?.on("data", () => {});
    const agent = new Client({ name: "claude-code", version: "1.0.0" });
    await agent.connect(transport);
    closers.push(() => agent.close());
    await agent.callTool({ name: "refresh_session", arguments: { sessionId: ws.slnPath } });

    await app.open(other.slnPath);
    await until(() => lines.find((l) => l.startsWith("closed Shop.sln")));
    expect(lines).toContain("closed Shop.sln for CodeCivitas; AICB keeps it loaded for 1 other client of its shared server");
  });
});
