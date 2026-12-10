/**
 * The address the server starts the browser with. The command line of a process can be read by
 * other processes, on Linux and macOS by every user of the machine, and a browser started cold keeps it for its whole
 * life: the token must not be in it. The browser gets a one-time code instead, which the page exchanges for the token
 * with a request of its own (`POST /launch`): the token is never an address the browser is sent to, so it stays out
 * of the address bar and the history. The page is served without it, so a reload works (the tab keeps the token).
 */

import { afterEach, describe, expect, it } from "vitest";
import { CodeCivitasServer } from "../src/app.js";
import { LAUNCH_CODE_MS } from "../src/http.js";
import { FakeView, redeemLaunch, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

/** The shop opened from its model file, with the address the browser would have been started with. */
async function opened() {
  const ws = shopWorkspace();
  const started: string[] = [];
  const app = new CodeCivitasServer({ home: ws.home, launchBrowser: (url) => started.push(url) });
  cleanup.push(() => app.close());
  const result = await app.open(ws.modelPath);
  expect(started).toHaveLength(1);
  return { app, result, launch: started[0]!, token: app.endpoint.token };
}

const get = (url: string, method = "GET") => fetch(url, { method, redirect: "manual" });
/** The page opened with the address, and the token its code gives (null: refused), as the window does it. */
const open = async (url: string) => ({ page: await get(url), token: await redeemLaunch(url) });

describe("the browser the server starts", () => {
  it("gets no token on its command line, only a one-time code", async () => {
    const { result, launch, token } = await opened();
    expect(launch).not.toContain(token);
    expect(launch).not.toContain("token=");
    expect(launch).toMatch(/^http:\/\/localhost:\d+\/\?launch=[A-Za-z0-9_-]{24}$/);
    // The agent and the terminal still get the address with the token: no other process reads a tool result.
    expect(result.url).toContain(`token=${token}`);
  });

  it("opens the window with the code once, never sends the browser to an address with the token, and serves a reload", async () => {
    const { app, launch, token } = await opened();
    // The page itself: no redirect, no token in it.
    const first = await get(launch);
    expect(first.status).toBe(200);
    expect(first.headers.get("location")).toBeNull();
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(first.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await first.text()).not.toContain(token);
    // The page exchanges the code for the token, once.
    expect(await redeemLaunch(launch)).toBe(token);

    // The page reloads at its cleaned address (the tab keeps the token), and its WebSocket connects, also from a second tab.
    const base = new URL(launch).origin;
    for (let i = 0; i < 2; i++) expect((await get(`${base}/`)).status).toBe(200);
    const v1 = await FakeView.connect(`${base}/?token=${token}`);
    cleanup.push(() => v1.close());
    const v2 = await FakeView.connect(app.url);
    cleanup.push(() => v2.close());
    await expect.poll(() => app.hub.viewCount).toBe(2);
    await v1.next("model.status", (m) => m.status.state === "ready", 15_000);

    // The code is used up: whoever reads it from the command line later gets the page, which then says so, never the token.
    const again = await open(launch);
    expect(again.page.status).toBe(200);
    expect(again.page.headers.get("location")).toBeNull();
    expect(await again.page.text()).not.toContain(token);
    expect(again.token).toBeNull();
  });

  it("connects the way the window does: the token the code gives", async () => {
    const { app, launch } = await opened();
    const v = await FakeView.connect(launch);
    cleanup.push(() => v.close());
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    expect(app.hub.viewCount).toBe(1);
  });

  it("uses up the code neither by GET nor by HEAD of the page, and refuses codes it never gave or that expired", async () => {
    const { app, launch, token } = await opened();
    expect((await get(launch, "HEAD")).status).toBe(200);
    expect((await get(launch)).status).toBe(200);
    expect((await get(launch)).status).toBe(200);
    expect(await redeemLaunch(launch)).toBe(token);

    const base = new URL(launch);
    for (const code of ["", "x", token, `${base.searchParams.get("launch")}x`]) {
      expect(await redeemLaunch(`${base.origin}/?launch=${encodeURIComponent(code)}`), code).toBeNull();
    }

    const stale = app.endpoint.launchUrl(Date.now() - LAUNCH_CODE_MS);
    expect(await redeemLaunch(stale)).toBeNull();
    const fresh = app.endpoint.launchUrl();
    expect(await redeemLaunch(fresh)).toBe(token);
  });

  it("keeps at most eight codes waiting", async () => {
    const { app, token } = await opened();
    const codes = Array.from({ length: 9 }, () => app.endpoint.launchUrl());
    expect(await redeemLaunch(codes[0]!)).toBeNull();
    for (const c of codes.slice(1)) expect(await redeemLaunch(c)).toBe(token);
  });

  it("starts the browser once while its window is on the way, never with the token", async () => {
    const ws = shopWorkspace();
    const started: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, launchBrowser: (url) => started.push(url) });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    await app.open(ws.slnPath);
    // The second open finds the window it started a moment ago still coming: not a second tab.
    expect(started).toHaveLength(1);
    expect(started.join(" ")).not.toContain(app.endpoint.token);
  });

  it("starts the browser again on an open after the user closed the window, not while one is connected", async () => {
    const ws = shopWorkspace();
    const started: string[] = [];
    const app = new CodeCivitasServer({ home: ws.home, launchBrowser: (url) => started.push(url) });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    expect(started).toHaveLength(1);
    // The window comes; an open while it is there starts no browser.
    const view = await FakeView.connect(started[0]!);
    await expect.poll(() => app.hub.viewCount).toBe(1);
    await app.open(ws.modelPath);
    expect(started).toHaveLength(1);
    // The user closes the tab: the next open of the agent brings the window back, with a new one-time code.
    await view.close();
    await expect.poll(() => app.hub.viewCount).toBe(0);
    await app.open(ws.modelPath);
    expect(started).toHaveLength(2);
    expect(started[1]).not.toBe(started[0]);
    expect(started[1]).not.toContain(app.endpoint.token);
    // And not twice while that one is on its way.
    await app.open(ws.modelPath);
    expect(started).toHaveLength(2);
  });
});
