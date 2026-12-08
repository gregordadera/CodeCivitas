// The agent's trail with AICB's shared mode: the server's provider and the agent use one AICB
// server, whose footprint files both lie in the trail folder of the solution and both carry the server's process ID in
// their name. Against the fake AICB (provider-aicb/test/fake-aicb.mjs) as mediator and server: the city shows only the
// agent's reading, also when the lines name no client and the files or sessions look alike.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Model, ServerMessage, TypeNode } from "@codecivitas/core";
import { AicbProvider, DEFAULT_AICB_LAUNCH, FOOTPRINT_DIR_VARIABLE, SHARED_VARIABLE } from "@codecivitas/provider-aicb";
import { TrailFolder } from "../src/trail-folder.js";
import { isOwnTrack, ServerTrail, trailFolderFor } from "../src/trail.js";
// `aicb --version` of the stand-in answered without a process (see the module).
import "../../provider-aicb/test/fake-version.js";

const fake = fileURLToPath(new URL("../../provider-aicb/test/fake-aicb.mjs", import.meta.url));
const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});
vi.setConfig({ testTimeout: 40_000 });

const T = (name: string): TypeNode => ({ id: `t:App|App.${name}`, project: "p:App", ns: "App", name, qualifiedName: `App.${name}`, kind: "class", access: "public" }) as TypeNode;
const tinyModel = (solution: string): Model =>
  ({ schema: "codecivitas.model/0.1", source: { provider: "aicb", solution }, projects: [], types: [T("Mixer"), T("Blender")], edges: [{ from: T("Mixer").id, to: T("Blender").id, kind: "call", count: 1 }] }) as unknown as Model;

let pipes = 0;
const pipeName = () => {
  const name = `codecivitas-fake-trail-${process.pid}-${++pipes}-${Date.now()}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
};

/** The server's trail, its provider and the agent on one fake AICB server; each reads one type. */
async function sharedChain(extra: Record<string, string>) {
  const home = mkdtempSync(join(tmpdir(), "codecivitas-trail-shared-"));
  const solution = join(home, "src", "App.sln");
  const sent: (ServerMessage & { type: "trail" })[] = [];
  const trail = new ServerTrail({ home, way: () => "provider", publish: (m) => void (m.type === "trail" && sent.push(m)), pollMs: 40, publishMs: 50 });
  closers.push(() => trail.close());
  trail.watch(solution);
  const env = { FAKE_AICB_VERSION: "0.5.530.230", FAKE_AICB_SHARED_PIPE: pipeName(), FAKE_AICB_SERVER_LINGER_MS: "300", [SHARED_VARIABLE]: "1", ...trail.envFor(solution), ...extra };

  const since = Date.now();
  const provider = await AicbProvider.start({ command: process.execPath, args: [fake], env: { ...DEFAULT_AICB_LAUNCH.env, ...env } });
  closers.push(() => provider.close());
  trail.ownTrack(provider.footprints, since);

  const all: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") all[k] = v;
  const transport = new StdioClientTransport({ command: process.execPath, args: [fake], env: { ...all, AICB_MCP_TOOLS: "model-export-live", ...env }, stderr: "pipe" });
  transport.stderr?.on("data", () => {});
  const agent = new Client({ name: "claude-code", version: "1.0.0" });
  await agent.connect(transport);
  closers.push(() => agent.close());
  const info = (await agent.callTool({ name: "server_info", arguments: {} })).structuredContent as { footprints: { session: string; stem: string } };

  // The window asks for the users of Blender, the agent for those of Mixer.
  await provider.findUsages(solution, T("Blender").id);
  await agent.callTool({ name: "find_usages", arguments: { sessionId: solution, symbol: T("Mixer").id } });
  trail.show({ model: tinyModel(solution), membersOf: () => [] });
  return { trail, solution, provider, agentSession: info.footprints.session, folder: trailFolderFor(home, solution).folder };
}

describe("footprints with AICB's shared mode", () => {
  const cases: [string, Record<string, string>][] = [
    ["each connection its own file and session, lines with the client", {}],
    ["lines without the client name", { FAKE_AICB_SHARED_NO_CLIENT: "1" }],
    ["one stamp for every connection, so both files read as one track", { FAKE_AICB_SHARED_NO_CLIENT: "1", FAKE_AICB_SHARED_STAMP: "same" }],
    ["one session tag for every connection", { FAKE_AICB_SHARED_NO_CLIENT: "1", FAKE_AICB_SHARED_SESSION: "server" }],
  ];
  for (const [what, extra] of cases) {
    it(`shows the agent's reading and leaves the provider's out: ${what}`, async () => {
      const { trail, provider, agentSession } = await sharedChain(extra);
      expect(provider.footprints?.shared).toBe(true);
      await trail.settled();
      const wire = await (async () => {
        for (let i = 0; i < 100; i++) {
          await trail.settled();
          const w = trail.message().trail;
          if (w && w.view.buildings.length > 0) return w;
          await new Promise((r) => setTimeout(r, 40));
        }
        throw new Error("no footprints");
      })();
      expect(wire.view.buildings.map((b) => b.type)).toEqual([T("Mixer").id]);
      expect(wire.view.agents.map((a) => a.session)).toEqual([agentSession]);
    });
  }

  it("would take the agent's lines for the provider's by the process ID, which is why that rule is off in shared mode", async () => {
    const { folder, provider } = await sharedChain({ FAKE_AICB_SHARED_NO_CLIENT: "1" });
    const read = new TrailFolder(folder).read().lines;
    const tracks = new Set(read.map((r) => r.track));
    expect(tracks.size).toBe(2);
    // Both files carry the server's process ID: an own entry by process ID alone would claim them all.
    const byPid = [{ pid: provider.footprints!.pid!, since: Date.parse("2026-01-01T00:00:00Z") }];
    expect(read.every((r) => isOwnTrack(r, byPid))).toBe(true);
    const shared = [{ pid: provider.footprints!.pid!, shared: true as const, since: Date.parse("2026-01-01T00:00:00Z") }];
    expect(read.some((r) => isOwnTrack(r, shared))).toBe(false);
  });
});
