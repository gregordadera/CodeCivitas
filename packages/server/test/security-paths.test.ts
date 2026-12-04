/**
 * Paths outside the solution folder, against the running server: source text the window asks
 * for by ID (the paths come from the model file, foreign data), tour files the agent reads and writes over MCP, and
 * the Git calls of the buildings under construction. Every case goes through the real endpoint, not only through the
 * path function behind it.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { createMcpServer } from "../src/mcp.js";
import { runGit } from "../src/source-git.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const SECRET = "TOP-SECRET-OUTSIDE-THE-SOLUTION";
const WIN = process.platform === "win32";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

/** A folder beside the solution whose name starts with the solution's name (the classic prefix slip). */
function outsideOf(dir: string): string {
  const outside = `${dir}-outside`;
  mkdirSync(join(outside, "tours"), { recursive: true });
  writeFileSync(join(outside, "secret.txt"), SECRET);
  writeFileSync(join(outside, "tours", "stolen.tour.json"), JSON.stringify({ schema: "codecivitas.tour/0.1", title: SECRET, lang: "en", level: "developer", origin: "agent", stations: [{ text: SECRET, scene: {} }] }));
  cleanup.push(() => rmSync(outside, { recursive: true, force: true }));
  return outside;
}

/** A directory link that any user may make: a junction on Windows, a symbolic link elsewhere. */
function dirLink(target: string, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path, WIN ? "junction" : "dir");
}

/** A file link, or false where the user may not make one (Windows without developer mode). */
function fileLink(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, "file");
    return true;
  } catch {
    return false;
  }
}

async function waitFor(test: () => boolean, timeoutMs = 10_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const leaked = (messages: ServerMessage[]) => JSON.stringify(messages).includes(SECRET);

describe("source text stays inside the solution folder", () => {
  it("refuses relative climbs, absolute, rooted, network and device paths and links, over the WebSocket", async () => {
    const ws = shopWorkspace();
    const outside = outsideOf(ws.dir);
    const far = basename(outside);
    const secretFile = join(outside, "secret.txt");
    dirLink(outside, join(ws.dir, "link"));
    const canFileLink = fileLink(secretFile, join(ws.dir, "leak.cs"));

    // Each type of the model names one attack as its file; the window asks for the source of each by ID.
    const attacks: [string, string][] = [
      ["climb", `../${far}/secret.txt`],
      ["climb inside a folder", `src/../../${far}/secret.txt`],
      ["climb with backslashes", `src\\..\\..\\${far}\\secret.txt`],
      ["absolute", secretFile],
      ["through a directory link", "link/secret.txt"],
      ["rooted without drive", secretFile.replace(/^[A-Za-z]:/, "").replaceAll("\\", "/")],
      ["device path", `\\\\?\\${secretFile}`],
      ["network path", "\\\\203.0.113.7\\share\\secret.txt"],
      ["through a file link", canFileLink ? "leak.cs" : `../${far}/secret.txt`],
    ];
    const typed = ws.model.types.filter((t) => t.files.length > 0);
    expect(typed.length).toBeGreaterThanOrEqual(attacks.length);
    // Every file of the type (members point to them by index) names the attack.
    attacks.forEach(([, path], i) => (typed[i]!.files = typed[i]!.files.map((f) => ({ ...f, path }))));
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));

    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    cleanup.push(() => app.close());
    const { url } = await app.open(ws.modelPath);
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);

    for (const [i, [what, path]] of attacks.entries()) {
      const answer = await v.request({ type: "source.request", requestId: `s${i}`, id: typed[i]!.id });
      expect(answer.type, `${what}: ${path}`).toBe("error");
      if (answer.type !== "error") continue;
      // Where the path exists on this platform it is refused as outside; never served.
      if (WIN || !path.includes("\\")) expect(answer.code, `${what}: ${path}`).toBe("forbidden-path");
      else expect(["forbidden-path", "missing-file"], `${what}: ${path}`).toContain(answer.code);
      expect((await v.request({ type: "details.request", requestId: `d${i}`, id: typed[i]!.id })).type).toBe("details");
    }
    expect(leaked(v.messages)).toBe(false);
  });

  it("keeps serving files inside, also through a link that stays inside", async () => {
    const ws = shopWorkspace();
    dirLink(join(ws.dir, "src"), join(ws.dir, "inner"));
    const service = ws.model.types.find((t) => t.id === "t:Shop.Core|Shop.Billing.InvoiceService")!;
    service.files[0]!.path = "inner/Shop.Core/Billing/InvoiceService.cs";
    writeFileSync(ws.modelPath, JSON.stringify(ws.model));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    cleanup.push(() => app.close());
    const { url } = await app.open(ws.modelPath);
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    const answer = await v.request({ type: "source.request", requestId: "in", id: service.id });
    expect(answer.type).toBe("source");
  });
});

/** The shop opened from its .sln, one window, and an agent over MCP (in memory), as in tours.test.ts. */
async function withAgent(prepare: (dir: string) => void) {
  const ws = shopWorkspace();
  prepare(ws.dir);
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, tourWaitMs: 3000 });
  cleanup.push(() => app.close());
  const modelPath = app.modelPathFor(ws.slnPath);
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(ws.model));
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: "security-test", version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0]!.text, error: r.isError === true };
  };
  const opened = await call("codecivitas_open", { path: ws.slnPath });
  await waitFor(() => app.hub.modelStore !== null);
  const v = await FakeView.connect(/Window: (\S+)/.exec(opened.text)![1]!);
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full", 15_000);
  return { ws, app, v, call };
}

const ONE = [{ text: "The service bills.", scene: { select: ["Shop.Billing.InvoiceService"] } }];

describe("tour files stay inside the solution folder", () => {
  for (const [what, link] of [
    [".codecivitas is a link", (dir: string, outside: string) => dirLink(outside, join(dir, ".codecivitas"))],
    [".codecivitas/tours is a link", (dir: string, outside: string) => dirLink(join(outside, "tours"), join(dir, ".codecivitas", "tours"))],
  ] as const) {
    it(`neither lists, plays nor writes through a link (${what})`, async () => {
      let outside = "";
      const { v, call } = await withAgent((dir) => {
        outside = outsideOf(dir);
        link(dir, outside);
      });
      const before = readdirSync(join(outside, "tours")).sort();

      // The tour beside the solution is not listed, not played, and its text reaches neither the agent nor the window.
      expect((await call("codecivitas_tour", { do: "start", name: "stolen" })).text).toMatch(/No saved tour "stolen"/);
      expect((await call("codecivitas_look", {})).text).not.toContain(SECRET);
      expect(await v.request({ type: "tour.control", action: "start", file: "stolen", requestId: "t1" })).toMatchObject({ type: "error" });

      // Saving refuses, and nothing new appears beside the solution.
      await call("codecivitas_tour", { do: "start", title: "Mine", stations: ONE });
      const saved = await call("codecivitas_tour", { do: "save", name: "pwned" });
      expect(saved.error).toBe(true);
      expect(saved.text).toMatch(/link or not a folder/);
      expect(readdirSync(join(outside, "tours")).sort()).toEqual(before);
      expect(existsSync(join(outside, "tours", "pwned.tour.json"))).toBe(false);
      expect(leaked(v.messages)).toBe(false);
    });
  }

  it("does not follow a file link put in place of a tour it saved before", async () => {
    const { ws, call } = await withAgent(() => undefined);
    const outside = outsideOf(ws.dir);
    await call("codecivitas_tour", { do: "start", title: "Mine", stations: ONE });
    expect((await call("codecivitas_tour", { do: "save", name: "mine" })).error).toBe(false);
    const file = join(ws.dir, ".codecivitas", "tours", "mine.tour.json");
    const target = join(outside, "victim.txt");
    writeFileSync(target, "untouched");
    rmSync(file);
    if (!fileLink(target, file)) return; // no file links on this machine: nothing to follow
    const again = await call("codecivitas_tour", { do: "save", name: "mine" });
    expect(again.error).toBe(true);
    expect(readdirSync(outside)).toContain("victim.txt");
    expect(readFileSync(target, "utf8")).toBe("untouched");
  });
});

describe("Git calls of the buildings under construction", () => {
  it("never run the program a repository's own config names as file system monitor", async () => {
    try {
      execFileSync("git", ["--version"], { stdio: "ignore" });
    } catch {
      return; // no Git on this machine: the server follows by file time alone
    }
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-git-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    const marker = join(dir, "monitor-ran.txt");
    const hook = join(dir, "monitor.sh");
    writeFileSync(hook, `#!/bin/sh\necho ran > "${marker.replaceAll("\\", "/")}"\n`, { mode: 0o755 });
    execFileSync("git", ["config", "core.fsmonitor", hook.replaceAll("\\", "/")], { cwd: dir });
    writeFileSync(join(dir, "a.cs"), "class A {}\n");
    const run = await runGit("git", dir, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], 30_000);
    expect(run.code).toBe(0);
    expect(existsSync(marker)).toBe(false);
  }, 60_000);
});
