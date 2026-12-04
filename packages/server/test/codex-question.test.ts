import { execFile } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeCivitasServer } from "../src/app.js";
import { findCodexCli, type CodexCliLookup } from "../src/codex-question.js";
import { createMcpServer } from "../src/mcp.js";
import { shopWorkspace } from "./fixtures.js";

vi.mock("node:child_process", async (original) => ({
  ...await original<typeof import("node:child_process")>(),
  execFile: vi.fn(),
}));

type CliCallback = (error: Error | null) => void;
const runCli = vi.mocked(execFile);
const first = "01a22d2c-0000-7000-8000-000000000001";
const second = "01a22d2c-0000-7000-8000-000000000002";
const cleanup: Array<() => Promise<void>> = [];

// The CLI the server runs: found by findCodexCli (tested below), here one that surely exists.
const cliPath = process.execPath;
beforeEach(() => {
  vi.stubEnv("CODEX_APP_RUNTIME_CLI_PATH", cliPath);
});

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  runCli.mockReset();
  vi.unstubAllEnvs();
});

async function setup(name = "codex-mcp-client") {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name, version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => app.close(), () => client.close());
  const open = async (threadId?: string) => {
    const result = await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath }, _meta: { threadId } });
    expect(result.isError).toBeUndefined();
  };
  const url = () => {
    const endpoint = new URL(app.url);
    endpoint.pathname = "/agent/question";
    return endpoint;
  };
  const submit = (body: string, origin = url().origin) => fetch(url(), { method: "POST", headers: { origin }, body });
  return { client, open, url, submit };
}

it("queues the edited text only for the Codex chat from host metadata, then revokes access on disconnect", async () => {
  const { client, open, url, submit } = await setup();
  await open(first);
  expect((await fetch(url())).status).toBe(204);
  const body = '-Änderung\nCode "x" & $(test)';
  const pending = submit(body);
  await vi.waitFor(() => expect(runCli).toHaveBeenCalledTimes(1));
  const [file, args, options, done] = runCli.mock.calls[0]!;
  expect(file).toBe(cliPath);
  expect(args).toEqual(["queue", "--thread", first, `--message=${body}`]);
  expect(options).toMatchObject({ timeout: 10_000, windowsHide: true });
  expect(await (await submit("duplicate while pending")).text()).toBe("busy");
  (done as CliCallback)(null);
  const response = await pending;
  expect(response.status).toBe(202);
  expect(await response.text()).toBe("queued");
  await client.close();
  expect((await fetch(url())).status).toBe(404);
});

it("rejects unauthenticated, foreign-origin and invalid requests and never redirects an existing tab to a second chat", async () => {
  const { open, url, submit } = await setup();
  await open(first);
  expect((await fetch(new URL("/agent/question", url()), { method: "POST", body: "question" })).status).toBe(401);
  expect((await fetch(url(), { method: "POST", body: "question" })).status).toBe(403);
  expect((await submit("question", "https://example.com")).status).toBe(403);
  expect((await submit(" ")).status).toBe(400);
  expect((await submit("ä".repeat(6200))).status).toBe(413);
  await open(second);
  expect((await fetch(url())).status).toBe(404);
  expect(await (await submit("question")).text()).toBe("unavailable");
  expect(runCli).not.toHaveBeenCalled();
});

it.each([["codex-mcp-client", undefined], ["codex-mcp-client", "not an id"], ["claude-code", first]])(
  "keeps copy-only mode for %s with metadata %s",
  async (name, threadId) => {
    const { open, url } = await setup(name);
    await open(threadId);
    expect((await fetch(url())).status).toBe(404);
    expect(runCli).not.toHaveBeenCalled();
  },
);

it.each([["ENOENT", false, "missing-cli"], [1, false, "rejected"], [null, true, "unknown"]])(
  "reports CLI exit %s (killed %s) as %s",
  async (code, killed, outcome) => {
    const { open, submit } = await setup();
    await open(first);
    const pending = submit("question");
    await vi.waitFor(() => expect(runCli).toHaveBeenCalledTimes(1));
    (runCli.mock.calls[0]![3] as CliCallback)(Object.assign(new Error("private CLI detail"), { code, killed }));
    expect(await (await pending).text()).toBe(outcome);
  },
);

it("reports a missing CLI without running anything when none is found", async () => {
  vi.stubEnv("CODEX_APP_RUNTIME_CLI_PATH", "");
  vi.stubEnv("CODEX_CLI_PATH", "");
  vi.stubEnv("PATH", "");
  vi.stubEnv("Path", "");
  vi.stubEnv("LOCALAPPDATA", "");
  const { open, submit } = await setup();
  await open(first);
  expect(await (await submit("question")).text()).toBe("missing-cli");
  expect(runCli).not.toHaveBeenCalled();
});


describe("findCodexCli", () => {
  /** A stand-in file system: files with their text, folders with their change time. */
  function lookup(platform: string, env: Record<string, string>, files: Record<string, string>, folders: Record<string, number> = {}): CodexCliLookup {
    const key = (p: string) => (platform === "win32" ? p.toLowerCase() : p);
    const known = new Map(Object.entries(files).map(([p, t]) => [key(p), t]));
    return {
      env,
      platform,
      node: String.raw`C:\node\node.exe`,
      isFile: (p) => known.has(key(p)),
      read: (p) => known.get(key(p)) ?? null,
      folders: (p) =>
        Object.entries(folders)
          .filter(([f]) => key(f).startsWith(key(p) + "\\") && !f.slice(p.length + 1).includes("\\"))
          .map(([path, mtimeMs]) => ({ path, mtimeMs })),
    };
  }
  // As npm writes it.
  const npmShim = [
    "@ECHO off",
    "SETLOCAL",
    "CALL :find_dp0",
    String.raw`IF EXIST "%dp0%\node.exe" (SET "_prog=%dp0%\node.exe") ELSE (SET "_prog=node")`,
    String.raw`"%_prog%"  "%dp0%\node_modules\@openai\codex\bin\codex.js" %*`,
  ].join("\r\n");

  it("takes the path the Codex app gives, when it is absolute and there", () => {
    const look = lookup("win32", { CODEX_APP_RUNTIME_CLI_PATH: String.raw`C:\App\codex.exe`, Path: String.raw`C:\Tools` }, { [String.raw`C:\App\codex.exe`]: "", [String.raw`C:\Tools\codex.exe`]: "" });
    expect(findCodexCli(look)).toEqual({ file: String.raw`C:\App\codex.exe`, args: [] });
    const relative = lookup("win32", { CODEX_APP_RUNTIME_CLI_PATH: "codex.exe", Path: String.raw`C:\Tools` }, { "codex.exe": "", [String.raw`C:\Tools\codex.exe`]: "" });
    expect(findCodexCli(relative)).toEqual({ file: String.raw`C:\Tools\codex.exe`, args: [] });
    const cliPath = lookup("win32", { CODEX_CLI_PATH: String.raw`C:\App\codex.exe` }, { [String.raw`C:\App\codex.exe`]: "" });
    expect(findCodexCli(cliPath)).toEqual({ file: String.raw`C:\App\codex.exe`, args: [] });
  });

  it("finds codex.exe on the Path by its full name and never in a relative folder", () => {
    const look = lookup("win32", { Path: String.raw`.;"C:\Program Files\Codex";C:\Other` }, { [String.raw`.\codex.exe`]: "", [String.raw`C:\Program Files\Codex\codex.exe`]: "" });
    expect(findCodexCli(look)).toEqual({ file: String.raw`C:\Program Files\Codex\codex.exe`, args: [] });
    expect(findCodexCli(lookup("win32", { Path: ".;relative" }, { [String.raw`.\codex.exe`]: "", [String.raw`relative\codex.exe`]: "" }))).toBeNull();
  });

  it("runs the entry of an npm shim codex.cmd with node, never through cmd", () => {
    const dir = String.raw`C:\Users\u\AppData\Roaming\npm`;
    const entry = String.raw`${dir}\node_modules\@openai\codex\bin\codex.js`;
    const look = lookup("win32", { PATH: dir }, { [`${dir}\\codex.cmd`]: npmShim, [entry]: "" });
    expect(findCodexCli(look)).toEqual({ file: String.raw`C:\node\node.exe`, args: [entry] });
    // A shim whose target is missing is passed over.
    expect(findCodexCli(lookup("win32", { PATH: dir }, { [`${dir}\\codex.cmd`]: npmShim }))).toBeNull();
  });

  it("falls back to the newest copy of the Codex desktop app", () => {
    const local = String.raw`C:\Users\u\AppData\Local`;
    const bin = String.raw`${local}\OpenAI\Codex\bin`;
    const look = lookup(
      "win32",
      { Path: String.raw`C:\Windows`, LOCALAPPDATA: local },
      { [`${bin}\\aaa\\codex.exe`]: "", [`${bin}\\bbb\\codex.exe`]: "", [`${bin}\\ccc\\rg.exe`]: "" },
      { [`${bin}\\aaa`]: 1, [`${bin}\\bbb`]: 2, [`${bin}\\ccc`]: 3 },
    );
    expect(findCodexCli(look)).toEqual({ file: `${bin}\\bbb\\codex.exe`, args: [] });
  });

  it("finds codex on the PATH elsewhere", () => {
    const look = lookup("linux", { PATH: "relative:/usr/local/bin:/usr/bin" }, { "relative/codex": "", "/usr/bin/codex": "" });
    expect(findCodexCli(look)).toEqual({ file: "/usr/bin/codex", args: [] });
    expect(findCodexCli(lookup("darwin", { PATH: "/usr/bin" }, {}))).toBeNull();
  });
});
