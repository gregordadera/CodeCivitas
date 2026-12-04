import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { CodeCivitasServer } from "../src/app.js";
import { DEFAULT_PORT } from "../src/http.js";
import { shopWorkspace } from "./fixtures.js";

const servers: CodeCivitasServer[] = [];
const blockers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  await Promise.all(blockers.splice(0).map((b) => new Promise<void>((ok) => b.close(() => ok()))));
});

/** A port that is free right now: the system hands one out and it is released again. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((ok) => probe.listen(0, "127.0.0.1", () => ok()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((ok) => probe.close(() => ok()));
  return port;
}

async function block(port: number): Promise<void> {
  const blocker = createServer();
  blockers.push(blocker);
  await new Promise<void>((ok) => blocker.listen(port, "127.0.0.1", () => ok()));
}

async function openWith(options: { port?: number; preferredPort?: number }, log?: (line: string) => void) {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ...options, ...(log ? { log } : {}) });
  servers.push(app);
  const { url } = await app.open(ws.modelPath);
  return Number(new URL(url).port);
}

describe("port of the window", () => {
  it("has a fixed default", () => {
    expect(DEFAULT_PORT).toBe(47800);
  });

  it("takes the preferred port when it is free", async () => {
    const port = await freePort();
    expect(await openWith({ preferredPort: port })).toBe(port);
  });

  it("falls back to a random port when the preferred one is taken, and says so", async () => {
    const port = await freePort();
    await block(port);
    const lines: string[] = [];
    const got = await openWith({ preferredPort: port }, (line) => lines.push(line));
    expect(got).not.toBe(port);
    expect(got).toBeGreaterThan(0);
    expect(lines.join("\n")).toContain(`port ${port} is taken`);
  });

  it("fails when a configured port is taken", async () => {
    const port = await freePort();
    await block(port);
    await expect(openWith({ port })).rejects.toThrow(/EADDRINUSE/);
  });
});
