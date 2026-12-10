/**
 * WebSocketBridge: the bridge for the window. Connects to `/ws?token=<token>` on the server that served the page (the
 * token of the window, `access.ts`), sends `hello` on every (re)connect and reconnects after a drop.
 *
 * A drop that lasts (final check before 0.1): the page cannot see why a socket fails, so after a few attempts in a
 * row the bridge asks who answers at the address of the page (`whoAnswers`) and says what it learned (`ServerLost`).
 * - Another start of CodeCivitas answers: every start has a new token, so this window can never connect again. The
 *   bridge says `restarted` and stops trying, instead of trying every 1.5 s for as long as the tab lives.
 * - Nothing answers: `ended`. The bridge goes on at a slower pace, because a computer that only slept comes back,
 *   and asks again each time, so a new start at the same address is noticed.
 * - This window's own server answers: a short trouble of the socket; nothing is said, the pace stays.
 */

import { PROTOCOL, type ServerMessage, type ViewCapabilities, type ViewMessage } from "@codecivitas/core";
import type { Bridge, ServerLost, Unsubscribe } from "./types.js";

/** The parts of the browser WebSocket the bridge uses, so tests can pass a fake. */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** Who answers at the address of the page: this window's server, another start of CodeCivitas, or nobody. */
export type ServerAnswer = "mine" | "other" | "none";

export interface WebSocketBridgeOptions {
  /** Full address, e.g. `ws://127.0.0.1:4711/ws?token=…`. */
  url: string;
  capabilities: ViewCapabilities;
  /** Delay before a reconnect attempt. Default 1500 ms. */
  reconnectMs?: number;
  /** Who answers at the address of the page (`WebSocketBridge.whoAnswers`). Without it the bridge only retries. */
  whoAnswers?: () => Promise<ServerAnswer>;
  /** Closes in a row after which the bridge asks `whoAnswers`. Default 4: about five seconds without the server. */
  askAfter?: number;
  /** Delay before an attempt while nothing answers (`ended`). Default 10 000 ms. */
  slowReconnectMs?: number;
  /** How long `whoAnswers` may take before it counts as no answer. Default 5000 ms. */
  askTimeoutMs?: number;
  createSocket?: (url: string) => SocketLike;
}

const OPEN = 1;

export class WebSocketBridge implements Bridge {
  readonly capabilities: ViewCapabilities;
  private socket: SocketLike | null = null;
  private closed = false;
  private viewId: string | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  /** Closes since the socket was last open: the drop itself and every attempt that failed after it. */
  private misses = 0;
  private lost: ServerLost | null = null;
  private asking = false;
  private opened: () => void = () => {};
  private readonly messageHandlers = new Set<(message: ServerMessage) => void>();
  private readonly connectionHandlers = new Set<(connected: boolean) => void>();
  private readonly lostHandlers = new Set<(lost: ServerLost | null) => void>();

  constructor(private readonly options: WebSocketBridgeOptions) {
    this.capabilities = options.capabilities;
  }

  /**
   * Address of the socket on the server that served the page, with the token of the window (`access.ts`: never from
   * the page address, which no longer holds it).
   */
  static urlFromLocation(location: { protocol: string; host: string }, token: string): string {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    return `${scheme}//${location.host}/ws?token=${encodeURIComponent(token)}`;
  }

  /**
   * Asks `/health` at the address of the page, with the token of the window (for `WebSocketBridgeOptions.whoAnswers`,
   * and for `access.ts` before the window starts). The server names its protocol only to the holder of its token: that
   * tells this window's server from another start. Another program at the address, or none, is `none`: this window's
   * server is not there.
   */
  static async whoAnswers(token: string, get: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>): Promise<ServerAnswer> {
    try {
      const answer = await get(`/health?token=${encodeURIComponent(token)}`);
      const body = answer.ok ? ((await answer.json()) as { app?: unknown; protocol?: unknown } | null) : null;
      if (body?.app !== "codecivitas") return "none";
      return typeof body.protocol === "string" ? "mine" : "other";
    } catch {
      return "none";
    }
  }

  connect(): Promise<void> {
    this.closed = false;
    return new Promise((resolve) => {
      let first = true;
      this.opened = () => {
        if (first) resolve();
        first = false;
      };
      this.open();
    });
  }

  send(message: ViewMessage): void {
    if (this.socket?.readyState === OPEN) this.socket.send(JSON.stringify(message));
  }

  onMessage(handler: (message: ServerMessage) => void): Unsubscribe {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onConnectionChange(handler: (connected: boolean) => void): Unsubscribe {
    this.connectionHandlers.add(handler);
    return () => this.connectionHandlers.delete(handler);
  }

  onLostChange(handler: (lost: ServerLost | null) => void): Unsubscribe {
    this.lostHandlers.add(handler);
    return () => this.lostHandlers.delete(handler);
  }

  close(): void {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.socket?.close(1000, "view closed");
    this.socket = null;
  }

  private open(): void {
    const create = this.options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
    const socket = create(this.options.url);
    this.socket = socket;
    socket.onopen = () => {
      this.misses = 0;
      this.setLost(null);
      const hello: ViewMessage = { type: "hello", protocol: PROTOCOL, capabilities: this.capabilities };
      if (this.viewId) hello.resumeViewId = this.viewId;
      this.send(hello);
      this.connectionHandlers.forEach((h) => h(true));
      this.opened();
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      if (typeof message !== "object" || message === null || typeof message.type !== "string") return;
      if (message.type === "hello") this.viewId = message.viewId;
      this.messageHandlers.forEach((h) => h(message));
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.connectionHandlers.forEach((h) => h(false));
      // Another start has the address: no attempt can succeed (the last one was still on its way when that was learned).
      if (this.closed || this.lost === "restarted") return;
      this.misses++;
      this.retry = setTimeout(() => this.open(), this.lost === "ended" ? (this.options.slowReconnectMs ?? 10_000) : (this.options.reconnectMs ?? 1500));
      if (this.misses >= (this.options.askAfter ?? 4)) this.ask();
    };
  }

  /** Asks who answers at the address; one question at a time, and one that takes too long counts as no answer. */
  private ask(): void {
    const whoAnswers = this.options.whoAnswers;
    if (!whoAnswers || this.asking) return;
    this.asking = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const late = new Promise<ServerAnswer>((resolve) => {
      timer = setTimeout(() => resolve("none"), this.options.askTimeoutMs ?? 5000);
    });
    void Promise.race([whoAnswers().catch((): ServerAnswer => "none"), late]).then((answer) => {
      if (timer) clearTimeout(timer);
      this.asking = false;
      // An answer that arrives after the connection is back, or after `close()`, says nothing any more.
      if (this.closed || this.misses === 0) return;
      if (answer === "other") {
        if (this.retry) clearTimeout(this.retry);
        this.retry = null;
        this.setLost("restarted");
      } else if (answer === "none") {
        this.setLost("ended");
      } else {
        // This window's server is there (again: the computer woke up): no reason to wait for the slow pace.
        const waited = this.lost === "ended";
        this.setLost(null);
        if (waited && this.socket === null) {
          if (this.retry) clearTimeout(this.retry);
          this.retry = null;
          this.open();
        }
      }
    });
  }

  private setLost(lost: ServerLost | null): void {
    if (this.lost === lost) return;
    this.lost = lost;
    this.lostHandlers.forEach((h) => h(lost));
  }
}
