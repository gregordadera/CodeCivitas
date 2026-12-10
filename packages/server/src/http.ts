/**
 * Local HTTP + WebSocket endpoint for the window.
 *
 * - Binds to the loopback interface only (127.0.0.1 and, if available, ::1 on the same port).
 * - Port: a configured `port` or nothing else; otherwise `preferredPort` (the command line uses `DEFAULT_PORT`)
 *   and a random one if that is taken. Random token on every start. The WebSocket, `/agent/question` and the details
 *   of `/health` need `?token=`.
 * - The page at `/` is served without the token: it is the open-source viewer (the same file as `/view/index.html`)
 *   and holds no data. It finds the token itself (`view/src/bridge/access.ts`): from the address, which it cleans at
 *   once, else from the `sessionStorage` of its tab, so a reload works and the token never stays in the address bar
 *   or the browser history. A tab without a valid token says so, in the language of the window.
 * - The browser is started with a one-time code instead of the token (`launchUrl`): the command line of a process is
 *   readable by other processes (on Linux and macOS by every user of the machine), and a browser started by it keeps
 *   that line for its whole life. The code works once, for `LAUNCH_CODE_MS`; the page exchanges it for the token with
 *   a request of its own (`POST /launch`), never by a redirect: an address the browser is sent to is history.
 * - Inline scripts of the page are allowed by their hash, not by 'unsafe-inline' (`pagePolicy`).
 * - Host header must name the loopback interface (protection against DNS rebinding).
 * - WebSocket Origin must be the server's own origin (or absent for non-browser clients with a valid token).
 * - Static view assets under /view/ need no token: they are the open-source viewer, not data.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { PROTOCOL, type ServerMessage, type ViewMessage } from "@codecivitas/core";
import type { ViewHub } from "./hub.js";
import { STUB_VIEW_HTML } from "./stub-view.js";
import { CodexQuestionTarget, MAX_QUESTION_BYTES } from "./codex-question.js";

/**
 * Port of the window unless one is configured. A fixed port keeps what the browser stores per origin (width of the
 * code panel) across starts; a second server at the same time takes a random port.
 */
export const DEFAULT_PORT = 47800;

export interface HttpOptions {
  /** This port or failure. */
  port?: number;
  /** This port if it is free, else a random one. Ignored when `port` is set. */
  preferredPort?: number;
  token?: string;
  /**
   * Who this CodeCivitas is, said by `/health` to anyone (not a secret): the command line passes the
   * `instance` of its lock, so a start finds at once whether the port is the holder of the lock or another
   * CodeCivitas. Default: random per server.
   */
  instance?: string;
  /** Directory with a built view (index.html + assets). Falls back to the stub view. */
  viewDir?: string | null;
  log?: (line: string) => void;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_MESSAGE_BYTES = 1024 * 1024;

/**
 * How long the one-time code of `launchUrl` works when nobody uses it. The browser asks for the page a moment after it
 * was started; a cold start on a slow machine takes some seconds, never minutes.
 */
export const LAUNCH_CODE_MS = 2 * 60_000;
/** At most this many codes wait at once; a new one drops the oldest. */
const LAUNCH_CODES_MAX = 8;

/** The longest one-time code `POST /launch` reads: a code is 24 characters. */
const MAX_LAUNCH_CODE_BYTES = 128;

/** Equal strings, in time independent of where they differ. */
function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The CSP sources of the inline scripts of a page: `'sha256-…'` per `<script>` without `src`. The hash is taken over
 * the text as the browser parses it (line ends as LF), so a page saved with CRLF still matches.
 */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/i.test(m[1]!)) continue;
    const text = m[2]!.replace(/\r\n?/g, "\n");
    out.push(`'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`);
  }
  return out;
}

/**
 * The request target as a URL, or null when it is not an origin-form path. `new URL("//", base)` throws (an empty
 * host), and so would any target starting with "//": parsed against the base, such a target is a host, not a path.
 */
function requestUrl(req: IncomingMessage): URL | null {
  const target = req.url ?? "/";
  if (!target.startsWith("/")) return null;
  try {
    return new URL(`http://localhost${target}`);
  } catch {
    return null;
  }
}

/**
 * The large messages the hub keeps and sends to every view that attaches: the city (about 20 MB at 100,000 types), the
 * history of the lens Hotspots (about 0.8 MB), the lens data (`codeFacts`, 8.4 MB at RavenDB; written by the model
 * worker), the changes since the previous analysis (`CityChanges`, at most 10,000
 * types: 1.3 MB, 4–5 ms) and the city chronicle (its `report.city` at most 5,000: 0.6 MB, 2 ms). Each is turned into
 * bytes once, not once per view and attach (60–80 ms for the city at L); the bytes live as long as the hub holds the
 * message, which it replaces with the next one, and the hub never changes a message it has sent.
 */
const SHARED_MESSAGES: ReadonlySet<string> = new Set(["city", "churn", "changes", "chronicle", "codeFacts"]);
const sharedTexts = new WeakMap<object, Buffer>();

function sharedText(m: ServerMessage): Buffer {
  let text = sharedTexts.get(m);
  if (!text) {
    text = Buffer.from(JSON.stringify(m), "utf8");
    sharedTexts.set(m, text);
  }
  return text;
}

/**
 * The bytes of a shared message written elsewhere: the model worker writes the city message when
 * it lays the city out, so the main thread never writes the 20 MB. They are what `JSON.stringify(m)` gives, in UTF-8.
 */
export function shareText(m: ServerMessage, bytes: Uint8Array): void {
  sharedTexts.set(m, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

export class LocalEndpoint {
  readonly codexQuestion = new CodexQuestionTarget();
  readonly token: string;
  /** Said by `/health` (`HttpOptions.instance`). */
  readonly instance: string;
  private servers: Server[] = [];
  private wss: WebSocketServer;
  private port = 0;
  private readonly sockets = new Set<WebSocket>();
  /** One-time codes of `launchUrl` and until when each works (ms). */
  private readonly launchCodes = new Map<string, number>();
  /** The `start` that still binds its port. */
  private starting: Promise<void> | null = null;

  constructor(
    private readonly hub: ViewHub,
    private readonly options: HttpOptions = {},
  ) {
    this.token = options.token ?? randomBytes(18).toString("base64url");
    this.instance = typeof options.instance === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(options.instance) ? options.instance : randomBytes(9).toString("base64url");
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  }

  get url(): string {
    return `http://localhost:${this.port}/?token=${this.token}`;
  }

  /**
   * The address to start a browser with: a fresh one-time code instead of the token. The page opened with it exchanges
   * the code for the token (`POST /launch`), keeps the token in the `sessionStorage` of its tab and takes the code out
   * of the address; the code is gone then, and one nobody used stops working after `LAUNCH_CODE_MS`. `url` stays the
   * address for the agent and the terminal, which no other process can read; a page opened with it cleans its address
   * the same way.
   */
  launchUrl(now = Date.now()): string {
    for (const [code, until] of this.launchCodes) if (until <= now) this.launchCodes.delete(code);
    while (this.launchCodes.size >= LAUNCH_CODES_MAX) this.launchCodes.delete(this.launchCodes.keys().next().value!);
    const code = randomBytes(18).toString("base64url");
    this.launchCodes.set(code, now + LAUNCH_CODE_MS);
    return `http://localhost:${this.port}/?launch=${code}`;
  }

  /** Uses up a one-time code: true when it was waiting and had not expired. */
  private redeem(given: string): boolean {
    const now = Date.now();
    for (const [code, until] of this.launchCodes) {
      if (!sameSecret(given, code)) continue;
      this.launchCodes.delete(code);
      return until > now;
    }
    return false;
  }

  get listening(): boolean {
    return this.port !== 0;
  }

  /**
   * Listens on the loopback interface. A second call while the first one still binds waits for it; a `stop` that comes
   * meanwhile waits for it too and then closes what it opened, so no port stays open after `stop`.
   */
  start(): Promise<void> {
    if (this.listening) return Promise.resolve();
    this.starting ??= this.listen().finally(() => (this.starting = null));
    return this.starting;
  }

  private async listen(): Promise<void> {
    const { port, preferredPort } = this.options;
    let first = this.createHttp();
    const listen = (server: Server, at: number) =>
      new Promise<void>((ok, fail) => {
        server.once("error", fail);
        server.listen(at, "127.0.0.1", () => ok());
      });
    if (port === undefined && preferredPort !== undefined && preferredPort > 0) {
      try {
        await listen(first, preferredPort);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== "EADDRINUSE" && code !== "EACCES") throw e;
        this.options.log?.(`port ${preferredPort} is taken, using a random port`);
        first = this.createHttp();
        await listen(first, 0);
      }
    } else await listen(first, port ?? 0);
    this.port = (first.address() as AddressInfo).port;
    this.servers.push(first);
    // Browsers may resolve "localhost" to ::1 first; listen there too when possible.
    const second = this.createHttp();
    await new Promise<void>((ok) => {
      second.once("error", () => ok());
      second.listen(this.port, "::1", () => {
        this.servers.push(second);
        ok();
      });
    });
  }

  async stop(): Promise<void> {
    await this.starting?.catch(() => {});
    for (const s of this.sockets) s.terminate();
    this.wss.close();
    // Connections that are still open (one that sent half a request, or nothing) would keep `close` waiting for minutes.
    await Promise.all(
      this.servers.map(
        (s) =>
          new Promise<void>((ok) => {
            s.close(() => ok());
            s.closeAllConnections();
          }),
      ),
    );
    this.servers = [];
    this.port = 0;
  }

  private createHttp(): Server {
    const server = createServer(async (req, res) => {
      // A request no handler expects (a malformed target, say) answers 400; it must never end the process.
      try {
        await this.onRequest(req, res);
      } catch {
        if (!res.headersSent) res.writeHead(400, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        res.end("Bad request");
      }
    });
    server.on("upgrade", (req, socket, head) => {
      try {
        const problem = this.checkHost(req) ?? this.checkToken(req) ?? this.checkOrigin(req);
        if (problem || requestUrl(req)?.pathname !== "/ws") {
          socket.write(`HTTP/1.1 ${problem ?? "404 Not Found"}\r\nConnection: close\r\n\r\n`);
          socket.destroy();
          return;
        }
        // Browsers always name the origin of the page on a WebSocket; it was checked to be this server's own.
        this.wss.handleUpgrade(req, socket, head, (ws) => this.onSocket(ws, req.headers.origin !== undefined));
      } catch {
        socket.destroy();
      }
    });
    return server;
  }

  // --- checks ------------------------------------------------------------------------------------

  private checkHost(req: IncomingMessage): string | null {
    const host = req.headers.host ?? "";
    const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!;
    const port = Number(host.slice(name.length + 1));
    return LOOPBACK_HOSTS.has(name.toLowerCase()) && port === this.port ? null : "403 Forbidden";
  }

  private checkToken(req: IncomingMessage): string | null {
    const given = requestUrl(req)?.searchParams.get("token") ?? "";
    return sameSecret(given, this.token) ? null : "401 Unauthorized";
  }

  private checkOrigin(req: IncomingMessage): string | null {
    const origin = req.headers.origin;
    if (origin === undefined) return null; // non-browser client; token already checked
    try {
      const u = new URL(origin);
      // WHATWG URL keeps the brackets of IPv6 hosts ("[::1]").
      return u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname) && Number(u.port) === this.port ? null : "403 Forbidden";
    } catch {
      return "403 Forbidden";
    }
  }

  // --- HTTP --------------------------------------------------------------------------------------

  /** What guards every answer: the type as sent (no sniffing) and no referrer. */
  private static readonly PLAIN_GUARD = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } as const;

  /**
   * What guards a page of this server (the window at `/`, the practice tab under `/view/`) and every answer of `send`:
   * `PLAIN_GUARD` and the content security policy with the hashes of the page's inline scripts (`inlineScriptHashes`).
   */
  private pageGuard(scripts: string[]): Record<string, string> {
    return {
      ...LocalEndpoint.PLAIN_GUARD,
      // The view loads nothing from outside and talks only to this server's own port. Inline scripts run by
      // their hash only, so markup that slipped into the page (a name from a model, say) cannot run script; styles
      // stay 'unsafe-inline': the page sets style attributes, and CSS cannot reach the token or the socket. The socket
      // is the page's own host and port: 'self' covers ws: there (CSP 3), also for http://[::1]:port, which no source
      // expression can name (browsers refuse IPv6 literals in sources and report them in the console). The two
      // names stay for browsers that read 'self' as http: only.
      "content-security-policy":
        `default-src 'self'; script-src 'self'${scripts.map((s) => ` ${s}`).join("")}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://localhost:${this.port} ws://127.0.0.1:${this.port}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    };
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: string, type = "text/plain; charset=utf-8", scripts: string[] = []) => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...this.pageGuard(scripts) });
      res.end(body);
    };
    const hostProblem = this.checkHost(req);
    if (hostProblem) return send(403, "Forbidden host");
    const url = requestUrl(req);
    if (!url) return send(400, "Bad request");
    if (url.pathname === "/agent/question") {
      if (this.checkToken(req)) return send(401, "Unauthorized");
      if (req.method === "GET") return send(this.codexQuestion.available ? 204 : 404, "");
      if (req.method !== "POST") return send(405, "Method not allowed");
      if (req.headers.origin !== `http://${req.headers.host}`) return send(403, "Forbidden origin");
      if (!this.codexQuestion.available) return send(409, "unavailable");
      if (req.headers["content-type"] !== "text/plain;charset=UTF-8") return send(415, "Unsupported media type");
      const length = Number(req.headers["content-length"]);
      if (!Number.isInteger(length) || length < 1 || length > MAX_QUESTION_BYTES) return send(413, "invalid");
      const chunks: Buffer[] = [];
      for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim() || text.includes("\0")) return send(400, "invalid");
      const outcome = await this.codexQuestion.submit(text);
      const status = { queued: 202, unavailable: 409, busy: 409, "missing-cli": 503, rejected: 502, unknown: 504 }[outcome];
      return send(status, outcome);
    }
    if (url.pathname === "/launch") {
      // The page opened with a one-time code (`launchUrl`) asks for the token, once, from its own origin. The answer is
      // a body, never an address: nothing of it reaches the address bar or the history.
      if (req.method !== "POST") return send(405, "Method not allowed");
      if (req.headers.origin !== `http://${req.headers.host}`) return send(403, "Forbidden origin");
      if (req.headers["content-type"] !== "text/plain;charset=UTF-8") return send(415, "Unsupported media type");
      const length = Number(req.headers["content-length"]);
      if (!Number.isInteger(length) || length < 1 || length > MAX_LAUNCH_CODE_BYTES) return send(413, "invalid");
      const chunks: Buffer[] = [];
      for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
      if (!this.redeem(Buffer.concat(chunks).toString("utf8"))) return send(401, "used or expired");
      return send(200, JSON.stringify({ token: this.token }), MIME[".json"]);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "Method not allowed");

    if (url.pathname === "/" || url.pathname === "/index.html") {
      // The page itself, with or without a token: it holds no data and finds its token itself (see the top of the file).
      // A tab of an earlier session (each start has a new token, on the same port) says so itself, in its language.
      const built = this.options.viewDir ? join(this.options.viewDir, "index.html") : null;
      const html = built && existsSync(built) ? readFileSync(built, "utf8") : STUB_VIEW_HTML;
      return send(200, html, MIME[".html"], inlineScriptHashes(html));
    }

    if (url.pathname.startsWith("/view/") && this.options.viewDir) {
      const root = resolve(this.options.viewDir);
      let name: string;
      try {
        name = decodeURIComponent(url.pathname.slice("/view/".length));
      } catch {
        return send(400, "Bad request"); // "%zz" and broken UTF-8 do not decode
      }
      const file = resolve(root, normalize(name));
      if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return send(404, "Not found");
      const body = readFileSync(file);
      const type = MIME[extname(file)] ?? "application/octet-stream";
      // A page here (the practice tab of the guide) is guarded as the window at / is; its inline scripts run by their
      // hash. Other files only as `PLAIN_GUARD`: a policy sent with a script would bind the worker it starts.
      const guard = type === MIME[".html"] ? this.pageGuard(inlineScriptHashes(body.toString("utf8"))) : LocalEndpoint.PLAIN_GUARD;
      res.writeHead(200, { "content-type": type, "cache-control": "no-cache", ...guard });
      res.end(body);
      return;
    }

    // Alive for anyone (a tool that checks the port), with who it is (a start of the command line tells the holder of its
    // lock from another CodeCivitas at once); the protocol and the number of open windows only with the token.
    if (url.pathname === "/health") {
      const who = { ok: true, app: "codecivitas", instance: this.instance };
      return send(200, JSON.stringify(this.checkToken(req) ? who : { ...who, protocol: PROTOCOL, views: this.hub.viewCount }), MIME[".json"]);
    }
    return send(404, "Not found");
  }

  // --- WebSocket ---------------------------------------------------------------------------------

  private onSocket(ws: WebSocket, browser: boolean): void {
    this.sockets.add(ws);
    let viewId: string | null = null;
    const send = (m: ServerMessage) => {
      if (ws.readyState !== ws.OPEN) return;
      const text = SHARED_MESSAGES.has(m.type) ? sharedText(m) : null;
      if (text) ws.send(text, { binary: false });
      else ws.send(JSON.stringify(m));
    };

    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      let message: ViewMessage;
      try {
        message = JSON.parse(data.toString()) as ViewMessage;
      } catch {
        send({ type: "error", code: "bad-message", message: "Messages must be JSON" });
        return;
      }
      if (typeof message !== "object" || message === null || typeof message.type !== "string") return;
      if (message.type === "hello") {
        if (viewId) return;
        if (message.protocol !== PROTOCOL) {
          send({ type: "error", code: "protocol", message: `Server speaks ${PROTOCOL}, view sent ${String(message.protocol)}` });
          ws.close(1002, "protocol mismatch");
          return;
        }
        // A view that connects again after a drop names its previous connection; the hub continues it if it knows it.
        // A hello that continues a connection still open here ends that one (`drop`): it cannot stay connected unheard.
        const view = this.hub.attach(send, message.capabilities, typeof message.resumeViewId === "string" ? message.resumeViewId : undefined, () => ws.close(4000, "continued elsewhere"), browser);
        viewId = view.id;
        this.options.log?.(view.resumes ? `view connected again (${viewId}, was ${view.resumes})` : `view connected (${viewId})`);
        return;
      }
      if (!viewId) {
        send({ type: "error", code: "no-hello", message: "Send hello first" });
        return;
      }
      // A message the hub cannot handle (a view with a bug) is answered and logged; it never ends the process, and the
      // connection stays.
      try {
        this.hub.handle(viewId, message);
      } catch (e) {
        this.options.log?.(`message ${message.type.slice(0, 40).replace(/[^\w.-]/g, "?")} from a view failed: ${(e as Error).message}`);
        send({ type: "error", code: "internal", message: "The server could not handle this message." });
      }
    });

    // A frame the socket refuses (larger than `maxPayload`, no valid text) is an `error` event; without a listener it
    // would end the process. The socket closes that connection itself, and `close` below detaches the view.
    ws.on("error", (e) => this.options.log?.(`view socket error: ${e.message.slice(0, 200)}`));

    ws.on("close", () => {
      this.sockets.delete(ws);
      if (viewId) {
        this.hub.detach(viewId);
        this.options.log?.(`view disconnected (${viewId})`);
      }
    });
  }
}
