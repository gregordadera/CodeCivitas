/**
 * After `close()` nothing starts
 * again. Traps of the old server, which had no mark that it was closed:
 * - `close()` while `open()` still bound its port: the port listened afterwards, the model was loaded and watched.
 * - `close()` waited for the provider (way 2) before it stopped the watch of the model file: a file written meanwhile
 *   was loaded after `close()`.
 * - An acceptance running at `close()` laid the city out again (`followAcceptance` → `relayout` → `load`), which
 *   started a new file watcher: the process did not end.
 * - A scene right after `open` waited up to 15 s for the window, also after `close()`.
 * - A list that could not be written when it followed a new analysis (bookmarks, to-do list) failed the whole load.
 * Found by the attacker of this lane:
 * - A local TCP client that sent half a request, or nothing, kept `close()` waiting for minutes (no token needed).
 * - Messages of a window that came while `close()` ran were still taken (a bookmark saved, a plan written), and the
 *   chronicle was written after `close()` ended.
 * - A tour `wait` asked after `close()` waited its whole time.
 * Open handles are counted with `process.getActiveResourcesInfo()` (what keeps the event loop alive).
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Model, ServerMessage } from "@codecivitas/core";
import type { ModelProvider } from "@codecivitas/provider-aicb";
import { CodeCivitasServer } from "../src/app.js";
import { bookmarkPathFor } from "../src/bookmarks.js";
import { FakeView, shopWorkspace } from "./fixtures.js";
import { renameType } from "./proposal-helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(test: () => boolean, timeoutMs = 8000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await pause(20);
  }
}

/** Resources that keep the process alive and that a server makes: ports, file watchers, ref'd timers, threads. */
function handles(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of process.getActiveResourcesInfo()) if (/TCPServerWrap|FSEventWrap|StatWatcher|Timeout|Worker|Process/.test(r)) out[r] = (out[r] ?? 0) + 1;
  return out;
}

/** No kind of resource more than before (the test runner may end a timer of its own meanwhile). */
function noMoreThan(before: Record<string, number>): void {
  const now = handles();
  expect(Object.entries(now).filter(([k, n]) => n > (before[k] ?? 0))).toEqual([]);
}

describe("after close nothing starts again", () => {
  it("closes the port of an open that was still binding, and loads nothing", async () => {
    const ws = shopWorkspace();
    const before = handles();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false });
    const opening = app.open(ws.modelPath);
    await app.close();
    await expect(opening).rejects.toThrow("The CodeCivitas server is closed.");
    expect(app.endpoint.listening).toBe(false);
    expect(app.hub.modelStore).toBeNull();
    await expect(app.open(ws.modelPath)).rejects.toThrow("closed");
    await pause(50);
    noMoreThan(before);
  });

  it("loads no model file written while the provider ends", async () => {
    const ws = shopWorkspace();
    const states: string[] = [];
    let closing = false;
    const provider = {
      closed: false,
      exportModel: (_i: unknown, o?: { signal?: AbortSignal }) => new Promise((_, fail) => o?.signal?.addEventListener("abort", () => fail(new Error("aborted")))),
      close: () => new Promise<void>((r) => setTimeout(r, 400)),
    } as unknown as ModelProvider;
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false, pollMs: 30, modelProvider: async () => provider });
    const modelPath = app.modelPathFor(ws.slnPath);
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(ws.model));
    await app.open(ws.slnPath);
    await waitFor(() => app.hub.status.state === "ready");
    const setStatus = app.hub.setStatus.bind(app.hub);
    app.hub.setStatus = (s) => {
      if (closing) states.push(s.state);
      setStatus(s);
    };
    closing = true;
    const closed = app.close();
    await pause(100);
    // The analyser writes the new analysis while it is being ended.
    writeFileSync(modelPath, JSON.stringify({ ...ws.model, source: { ...ws.model.source, analyzedAt: new Date().toISOString() } }));
    await closed;
    await pause(200);
    expect(states).toEqual([]);
  });

  it("lays nothing out again when an acceptance ends after close, and leaves no watcher", async () => {
    const ws = shopWorkspace();
    const tmp = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    const modelPath = tmp.modelPathFor(ws.slnPath);
    await tmp.close();
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(ws.model));
    const before = handles();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 30, chronicle: false });
    cleanup.push(() => app.close());
    const r = await app.open(ws.slnPath);
    await waitFor(() => app.hub.modelStore !== null);
    const v = await FakeView.connect(r.url);
    let n = 0;
    const ask = (m: Record<string, unknown> & { type: string }) => v.request({ ...m, requestId: `p${++n}` } as never) as Promise<ServerMessage>;
    const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
    const lotOf = (id: string) => {
      const s = app.hub.modelStore!;
      const i = s.nodeOf.get(id)!;
      return Array.from(s.city.lot.subarray(i * 4, i * 4 + 4));
    };
    const old = lotOf(RATES);
    // An ordered rename whose acceptance hands the lot back by the plan (followAcceptance → relayout).
    await ask({ type: "proposal.create", proposal: { title: "Rename rates", steps: [{ op: "rename", target: RATES, name: "RateTable<TRegion>" }] } });
    await ask({ type: "proposal.order", id: 1 });
    await app.look();
    let after: Model = renameType(app.hub.modelStore!.model, "Shop.Tax.RateProvider<TRegion>", "RateTable<TRegion>");
    after = { ...after, edges: after.edges.filter((e) => !e.to.includes("RateTable")) };
    after.source.analyzedAt = new Date(Date.now() + 1000).toISOString();
    const first = app.hub.modelStore;
    writeFileSync(modelPath, JSON.stringify(after));
    await waitFor(() => app.hub.modelStore !== first && app.hub.modelStore?.model !== first?.model);
    const renamed = app.hub.modelStore!.model.types.find((t) => t.name === "RateTable<TRegion>")!.id;
    void app.changes;
    const free = (await ask({ type: "lots.free", id: renamed })) as Extract<ServerMessage, { type: "lots" }>;
    const target = free.free.lots.find((l) => l.x !== old[0] || l.z !== old[1])!;
    await ask({ type: "lots.move", id: renamed, x: target.x, z: target.z });
    await waitFor(() => !app.flushRelayout() && app.hub.status.state === "ready" && lotOf(renamed)[0] === target.x);
    v.close();
    const atClose = app.hub.modelStore;
    const running = app.acceptanceSettled();
    await app.close();
    await running;
    await pause(300);
    expect(app.hub.modelStore).toBe(atClose);
    noMoreThan(before);
  }, 30_000);

  it("wakes a scene that waits for the window when the server closes", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, sources: false, chronicle: false, launchBrowser: () => {} });
    await app.open(ws.modelPath);
    const t0 = Date.now();
    const shown = app.show({ select: ["InvoiceService"] });
    await pause(100);
    await app.close();
    const r = await shown;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.confirmed).toBe(false);
  });

  it("goes on loading when a list cannot follow a new analysis (its file cannot be written)", { timeout: 15_000 }, async () => {
    const ws = shopWorkspace();
    const log: string[] = [];
    // Without members: the rename below moves only the type.
    const { members: _m, memberEdges: _e, ...plain } = ws.model;
    writeFileSync(ws.modelPath, JSON.stringify(plain));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false, pollMs: 30, log: (l) => log.push(l) });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
    v.send({ type: "bookmark.save", bookmark: { name: "Bill", select: [SERVICE], lens: "overview", focus: null, frame: [SERVICE] } } as never);
    await expect.poll(() => app.hub.bookmarks?.list().length).toBe(1);
    // The file of the bookmarks is a folder now: every write fails (the rename onto it, as onto a file a virus scanner
    // holds), and reading it too: what the server holds stays (`HomeFile.read`).
    const path = app.hub.bookmarks!.path;
    expect(path).toBe(bookmarkPathFor(ws.home, app.hub.modelStore!.solutionKey));
    rmSync(path);
    mkdirSync(path);
    const next = renameType(app.hub.modelStore!.model, "Shop.Billing.InvoiceService", "BillingService", true);
    next.source.analyzedAt = new Date(Date.now() + 2000).toISOString();
    const before = app.hub.modelStore;
    writeFileSync(ws.modelPath, JSON.stringify(next));
    await waitFor(() => app.hub.modelStore !== before && app.hub.status.state !== "loading").catch((e) => {
      throw new Error(`${e.message}: ${JSON.stringify(app.hub.status)} ${log.join(" / ")}`);
    });
    expect(app.hub.status).toMatchObject({ state: "ready" });
    expect(app.hub.status.changes).toBeDefined();
    expect(log.filter((l) => /could not follow/.test(l))).toEqual([expect.stringMatching(/^the bookmarks could not follow the new analysis: E[A-Z]+$/)]);
    // In memory the bookmark follows; the file is written with the next change that can be written.
    expect(app.hub.bookmarks!.find("Bill")!.select).toEqual(["t:Shop.Core|Shop.Billing.BillingService"]);
  });

  it.each([
    ["half a request", (port: number) => `GET /health HTTP/1.1
Host: localhost:${port}
`],
    ["nothing", () => null],
    ["half an upgrade", (port: number) => `GET /ws HTTP/1.1
Host: localhost:${port}
Upgrade: websocket
`],
  ])("does not wait for a local client that sent %s", async (_what, first) => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false });
    await app.open(ws.modelPath);
    const port = Number(new URL(app.url).port);
    const socket = connect(port, "127.0.0.1");
    socket.on("error", () => {});
    cleanup.push(() => socket.destroy());
    await new Promise((ok) => socket.once("connect", ok));
    const text = first(port);
    if (text !== null) socket.write(text);
    await pause(100);
    const t0 = Date.now();
    const closed = await Promise.race([app.close().then(() => "closed"), pause(3000).then(() => "waiting")]);
    expect(closed).toBe("closed");
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("takes no message of a window while it closes, and writes nothing after", { timeout: 15_000 }, async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, ackTimeoutMs: 1000, chronicle: { endWriteMs: 300, seenWriteMs: 300, delayMs: 0 } });
    await app.open(ws.modelPath);
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    await app.chronicle!.settled();
    const files = () => {
      const out = new Map<string, number>();
      const walk = (d: string) => {
        if (!existsSync(d)) return;
        for (const e of readdirSync(d, { withFileTypes: true })) (e.isDirectory() ? walk : (p: string) => out.set(p, statSync(p).mtimeMs))(join(d, e.name));
      };
      walk(ws.home);
      return out;
    };
    // In flight when close starts: signs of the user and changes that would be written.
    for (let i = 0; i < 10; i++) view.send({ type: "state", state: { scene: { select: [] }, userActiveAt: Date.now() + i, lastActions: [], inView: [] } } as never);
    view.send({ type: "bookmark.save", bookmark: { name: "During close", select: [], lens: "overview", focus: null, frame: [] } } as never);
    view.send({ type: "zoning.set", requestId: "z", changes: [{ target: "t:Shop.Core|Shop.Billing.InvoiceService", place: "edge" }] } as never);
    await app.close();
    const atClose = files();
    await pause(1000);
    expect([...files()].filter(([p, m]) => atClose.get(p) !== m)).toEqual([]);
    expect(app.hub.bookmarks?.find("During close")).toBeUndefined();
  });

  it("answers a tour wait asked after close at once", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false, ackTimeoutMs: 500, tourWaitMs: 4000 });
    await app.open(ws.modelPath);
    const v = await FakeView.connect(app.url);
    await app.tour({ do: "start", title: "T", stations: [{ text: "Hi.", scene: { select: ["InvoiceService"] } }] });
    await app.tour({ do: "pause" });
    v.close();
    await app.close();
    const t0 = Date.now();
    await app.tour({ do: "wait" });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it.skipIf(process.platform === "win32")("keeps the home folder to its owner (0700) on Linux and macOS", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: join(ws.home, "fresh"), openBrowser: false, sources: false, chronicle: false });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    expect(statSync(join(ws.home, "fresh")).mode & 0o777).toBe(0o700);
    // A folder that was passed in and exists keeps its rights.
    mkdirSync(join(ws.home, "given"), { recursive: true });
    chmodSync(join(ws.home, "given"), 0o755);
    const other = new CodeCivitasServer({ home: join(ws.home, "given"), openBrowser: false, sources: false, chronicle: false });
    cleanup.push(() => other.close());
    await other.open(ws.modelPath);
    expect(statSync(join(ws.home, "given")).mode & 0o777).toBe(0o755);
  });
});
