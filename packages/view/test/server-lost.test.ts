/**
 * A window whose server is gone for more than a moment (final check before 0.1): it finds out whether another start
 * has its address or nothing runs, says so, and stops trying where no attempt can succeed.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lostWords } from "../src/app/server-lost.js";
import type { ServerLost } from "../src/bridge/types.js";
import { WebSocketBridge, type ServerAnswer, type SocketLike } from "../src/bridge/websocket.js";
import { withLocale } from "../src/i18n/i18n.js";
import { readWindowSource } from "./window-source.js";

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  send() {}
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

/** A bridge at a quick pace, the sockets it made, what it said and how often it asked who answers. */
function bridgeWith(answers: ServerAnswer[] | (() => Promise<ServerAnswer>)) {
  const sockets: FakeSocket[] = [];
  const said: (ServerLost | null)[] = [];
  let asked = 0;
  const bridge = new WebSocketBridge({
    url: "ws://x/ws?token=t",
    capabilities: { host: "window", webgl: true, toolCalls: false, speech: false },
    reconnectMs: 100,
    slowReconnectMs: 1000,
    askTimeoutMs: 400,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    whoAnswers: () => {
      asked++;
      return typeof answers === "function" ? answers() : Promise.resolve(answers[Math.min(asked, answers.length) - 1]!);
    },
  });
  bridge.onLostChange((lost) => said.push(lost));
  /** The newest socket fails, and the time until the next attempt passes. */
  const miss = async (ms = 100) => {
    sockets.at(-1)!.close();
    await vi.advanceTimersByTimeAsync(ms);
  };
  return { bridge, sockets, said, asked: () => asked, miss };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a window that lost its server", () => {
  it("retries a short drop without asking and without a word", async () => {
    const { bridge, sockets, said, asked, miss } = bridgeWith(["other"]);
    void bridge.connect();
    sockets[0]!.open();
    await miss();
    await miss();
    await miss();
    expect(sockets).toHaveLength(4);
    sockets[3]!.open();
    expect(asked()).toBe(0);
    expect(said).toEqual([]);
    // The count starts anew after a connection: three more misses still ask nobody.
    await miss();
    await miss();
    await miss();
    expect(asked()).toBe(0);
    bridge.close();
  });

  it("says restarted when another start answers at its address, and stops trying", async () => {
    const { bridge, sockets, said, asked, miss } = bridgeWith(["other"]);
    void bridge.connect();
    sockets[0]!.open();
    for (let i = 0; i < 4; i++) await miss();
    expect(asked()).toBe(1);
    expect(said).toEqual(["restarted"]);
    const made = sockets.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(made);
    bridge.close();
  });

  it("stops also when the answer arrives while the next attempt is on its way", async () => {
    let answer: (a: ServerAnswer) => void = () => {};
    const { bridge, sockets, said, miss } = bridgeWith(() => new Promise<ServerAnswer>((resolve) => (answer = resolve)));
    void bridge.connect();
    sockets[0]!.open();
    for (let i = 0; i < 4; i++) await miss();
    // The fifth socket is connecting when the answer comes; it fails after it.
    expect(sockets).toHaveLength(5);
    answer("other");
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toEqual(["restarted"]);
    await miss(60_000);
    expect(sockets).toHaveLength(5);
    bridge.close();
  });

  it("says ended when nothing answers, goes on slowly, and notices a new start at the same address", async () => {
    const { bridge, sockets, said, asked, miss } = bridgeWith(["none", "none", "other"]);
    void bridge.connect();
    sockets[0]!.open();
    for (let i = 0; i < 4; i++) await miss();
    expect(said).toEqual(["ended"]);
    const made = sockets.length;
    // The next attempt waits the slow pace, not the quick one.
    await miss(900);
    expect(sockets).toHaveLength(made);
    await vi.advanceTimersByTimeAsync(100);
    expect(sockets).toHaveLength(made + 1);
    expect(asked()).toBe(2);
    await miss(1000);
    expect(said).toEqual(["ended", "restarted"]);
    const then = sockets.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(then);
    bridge.close();
  });

  it("takes the notice back when the connection returns (a computer that slept)", async () => {
    const { bridge, sockets, said, miss } = bridgeWith(["none"]);
    void bridge.connect();
    sockets[0]!.open();
    for (let i = 0; i < 4; i++) await miss();
    expect(said).toEqual(["ended"]);
    await miss(1000);
    sockets.at(-1)!.open();
    expect(said).toEqual(["ended", null]);
    // Back at the quick pace.
    const made = sockets.length;
    await miss();
    expect(sockets).toHaveLength(made + 1);
    bridge.close();
  });

  it("tries at once when its own server answers again after nothing did", async () => {
    const { bridge, sockets, said, miss } = bridgeWith(["none", "mine"]);
    void bridge.connect();
    sockets[0]!.open();
    for (let i = 0; i < 4; i++) await miss();
    expect(said).toEqual(["ended"]);
    const made = sockets.length;
    sockets.at(-1)!.close();
    await vi.advanceTimersByTimeAsync(0);
    // Not after the slow second: the answer "mine" opens the next socket itself.
    expect(sockets).toHaveLength(made + 1);
    expect(said).toEqual(["ended", null]);
    bridge.close();
  });

  it("says nothing while its own server answers, and keeps the pace", async () => {
    const { bridge, sockets, said, asked, miss } = bridgeWith(["mine"]);
    void bridge.connect();
    sockets[0]!.open();
    for (let i = 0; i < 6; i++) await miss();
    expect(asked()).toBe(3);
    expect(said).toEqual([]);
    expect(sockets).toHaveLength(7);
    bridge.close();
  });

  it("counts a question nobody answers as no answer, and one that throws too", async () => {
    const hung = bridgeWith(() => new Promise<ServerAnswer>(() => {}));
    void hung.bridge.connect();
    hung.sockets[0]!.open();
    for (let i = 0; i < 4; i++) await hung.miss();
    expect(hung.said).toEqual([]);
    await vi.advanceTimersByTimeAsync(400);
    expect(hung.said).toEqual(["ended"]);
    hung.bridge.close();

    const thrown = bridgeWith(() => Promise.reject(new Error("no network")));
    void thrown.bridge.connect();
    thrown.sockets[0]!.open();
    for (let i = 0; i < 4; i++) await thrown.miss();
    expect(thrown.said).toEqual(["ended"]);
    thrown.bridge.close();
  });

  it("says nothing after it was closed", async () => {
    let answer: (a: ServerAnswer) => void = () => {};
    const { bridge, sockets, said, miss } = bridgeWith(() => new Promise<ServerAnswer>((resolve) => (answer = resolve)));
    void bridge.connect();
    sockets[0]!.open();
    for (let i = 0; i < 4; i++) await miss();
    bridge.close();
    answer("other");
    await vi.advanceTimersByTimeAsync(1000);
    expect(said).toEqual([]);
  });
});

describe("who answers at the address of the page", () => {
  const ask = (answer: { ok: boolean; body?: unknown } | Error) => {
    const urls: string[] = [];
    const result = WebSocketBridge.whoAnswers({ search: "?token=a b" }, (url) => {
      urls.push(url);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ ok: answer.ok, json: () => Promise.resolve(answer.body) });
    });
    return { urls, result };
  };

  it("asks /health with the token of the page", async () => {
    const { urls, result } = ask({ ok: true, body: { ok: true, app: "codecivitas", instance: "i", protocol: "codecivitas.ws/0.1", views: 1 } });
    expect(await result).toBe("mine");
    expect(urls).toEqual(["/health?token=a%20b"]);
  });

  it("tells another start by the protocol it does not name, and nobody by everything else", async () => {
    expect(await ask({ ok: true, body: { ok: true, app: "codecivitas", instance: "i" } }).result).toBe("other");
    expect(await ask({ ok: true, body: { app: "something else" } }).result).toBe("none");
    expect(await ask({ ok: true, body: null }).result).toBe("none");
    expect(await ask({ ok: false }).result).toBe("none");
    expect(await ask(new TypeError("Failed to fetch")).result).toBe("none");
  });
});

describe("what the window says", () => {
  it("names where the current window is, for a start in a terminal and for one by an agent", () => {
    const en = lostWords("restarted");
    expect(en.title).toBe("This tab belongs to an earlier start of CodeCivitas");
    expect(en.text).toContain('line "Window" in the terminal');
    expect(en.text).toContain("ask your agent to open the city");
    expect(en.short).toBe("tab of an earlier start");
    withLocale("de", () => {
      const de = lostWords("restarted");
      expect(de.title).toBe("Dieser Tab gehört zu einem früheren Start von CodeCivitas");
      expect(de.text).toContain("Zeile „Window“ im Terminal");
      expect(de.text).toContain("bitte deinen Agenten, die Stadt zu öffnen");
    });
  });

  it("says what to do when nothing runs, and that a computer that slept needs nothing", () => {
    const en = lostWords("ended");
    expect(en.title).toBe("CodeCivitas is not running any more");
    expect(en.text).toContain("a new start has a new address");
    expect(en.text).toContain("If the computer only slept, this tab reconnects by itself.");
    withLocale("de", () => {
      expect(lostWords("ended").title).toBe("CodeCivitas läuft nicht mehr");
      expect(lostWords("ended").short).toBe("CodeCivitas läuft nicht");
    });
  });

  // The window's own code needs a browser; as in `ux-polish.test.ts`, the page and the source are read for it.
  const page = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
  const source = readWindowSource();

  it("has a place for it that a screen reader announces, and asks the address of the page", () => {
    expect(page).toMatch(/<div id="lost-notice" class="panel" role="alert" hidden>/);
    expect(source).toContain("whoAnswers: () => WebSocketBridge.whoAnswers(location,");
    expect(source).toContain("lostWords(lost).short : w(\"disconnected\")");
  });
});
