/**
 * Final check before 0.1: things from outside the server that must not end it. Each of them reached Node as an event
 * or a throw nobody listened to (an uncaught exception): a browser that cannot be started, a frame the socket
 * refuses, a list in the home that cannot be written from a timer.
 */
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { PROTOCOL } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { launchDetached } from "../src/detached.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Uncaught exceptions and unhandled rejections while the test runs (vitest would report them after it). */
function crashes(): string[] {
  const seen: string[] = [];
  const onError = (e: unknown) => seen.push(String((e as Error)?.message ?? e));
  process.on("uncaughtException", onError);
  process.on("unhandledRejection", onError);
  cleanup.push(() => {
    process.off("uncaughtException", onError);
    process.off("unhandledRejection", onError);
  });
  return seen;
}

describe("the server stays up", () => {
  it("when the program that opens the browser is not there (a machine without a desktop)", async () => {
    const errors = crashes();
    const failed: string[] = [];
    // As `xdg-open` in a container: Node says so later, as an `error` event of the child.
    launchDetached("codecivitas-no-such-program-to-open-a-browser", ["http://localhost:1/"], (e) => failed.push((e as NodeJS.ErrnoException).code ?? e.message));
    launchDetached("codecivitas-no-such-program-to-open-a-browser", []);
    await pause(400);
    expect(errors).toEqual([]);
    expect(failed).toEqual(["ENOENT"]);
  });

  it("when a view sends a frame larger than the socket reads", async () => {
    const errors = crashes();
    const ws = shopWorkspace();
    const log: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 600, sources: false, pollMs: 30, log: (l) => log.push(l) });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const u = new URL(app.url);
    const socket = new WebSocket(`ws://${u.host}/ws?token=${u.searchParams.get("token")}`);
    await new Promise((ok, fail) => (socket.once("open", ok), socket.once("error", fail)));
    const closed = new Promise<number>((ok) => socket.once("close", (code) => ok(code)));
    socket.on("error", () => {});
    socket.send(JSON.stringify({ type: "hello", protocol: PROTOCOL, capabilities: {} }));
    socket.send("x".repeat(2 * 1024 * 1024));
    // The socket closes that connection with "message too big"; the server goes on.
    expect(await closed).toBe(1009);
    await pause(100);
    expect(errors).toEqual([]);
    expect(log.some((l) => l.startsWith("view socket error: "))).toBe(true);
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    expect((await view.next("city", (m) => m.city.stage === "full")).type).toBe("city");
  });

  it("when the orders cannot be checked from the timer (the home cannot be written now)", async () => {
    const errors = crashes();
    const ws = shopWorkspace();
    const log: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 600, sources: false, pollMs: 30, orderPollMs: 20, log: (l) => log.push(l) });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    let calls = 0;
    // The timer calls the check of the part that keeps the orders (`app/solution-lists.ts`), not the server's method.
    (app as unknown as { lists: { checkOrders: () => void } }).lists.checkOrders = () => {
      calls++;
      throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    };
    for (let i = 0; i < 100 && calls < 3; i++) await pause(20);
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(errors).toEqual([]);
    // Said once, not at every beat.
    expect(log.filter((l) => l === "the orders could not be checked: EACCES")).toHaveLength(1);
  });
});
