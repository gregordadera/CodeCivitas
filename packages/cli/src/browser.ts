/**
 * A browser without a window, for the pictures and the PDF of tours (`tour-shots.ts`): Chrome, Edge or Chromium as
 * installed on this computer, or the one named with `--browser` or `CODECIVITAS_BROWSER`. Started headless with a
 * profile of its own in the temporary folder (gone afterwards) and driven over the DevTools protocol with Node's own
 * WebSocket, on a port the browser picks and names only in that profile. No browser is downloaded and none is bundled.
 *
 * `browserCandidates` and `findBrowser` are pure (the file system is passed in) and tested in Node.
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowsProgram } from "@codecivitas/provider-aicb";

/** The variable that names the browser when `--browser` does not. */
export const BROWSER_VARIABLE = "CODECIVITAS_BROWSER";

/** Where Chrome, Edge and Chromium are installed, in that order of preference, on this platform. */
export function browserCandidates(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): { paths: string[]; commands: string[] } {
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES ?? "C:\\Program Files", env["PROGRAMFILES(X86)"] ?? env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", env.LOCALAPPDATA].filter((r): r is string => !!r);
    const apps = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "Chromium\\Application\\chrome.exe"];
    return { paths: apps.flatMap((app) => roots.map((root) => `${root.replace(/[\\/]+$/, "")}\\${app}`)), commands: [] };
  }
  if (platform === "darwin") {
    const apps = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "Chromium.app/Contents/MacOS/Chromium"];
    const roots = ["/Applications", ...(env.HOME ? [`${env.HOME.replace(/\/+$/, "")}/Applications`] : [])];
    return { paths: apps.flatMap((app) => roots.map((root) => `${root}/${app}`)), commands: [] };
  }
  return { paths: [], commands: ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable"] };
}

export interface BrowserLookup {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  /** Whether a file is there. */
  isFile(path: string): boolean;
  /** A command found on the PATH, or null. */
  onPath(command: string): string | null;
}

/**
 * The browser to use: the one named (`--browser`, else `CODECIVITAS_BROWSER`), a path or a command on the PATH; else the
 * first installed of `browserCandidates`. `named`: what was named and is no program here.
 */
export function findBrowser(typed: string | undefined, lookup: BrowserLookup): { path: string } | { path: null; named: string | null } {
  const named = typed ?? (lookup.env[BROWSER_VARIABLE]?.trim() || undefined);
  if (named !== undefined) {
    const path = /[\\/]/.test(named) ? (lookup.isFile(named) ? named : null) : lookup.onPath(named);
    return path !== null ? { path } : { path: null, named };
  }
  const { paths, commands } = browserCandidates(lookup.platform, lookup.env);
  for (const p of paths) if (lookup.isFile(p)) return { path: p };
  for (const c of commands) {
    const p = lookup.onPath(c);
    if (p !== null) return { path: p };
  }
  return { path: null, named: null };
}

/** Whether a path names a file. */
export function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

/** How a browser is started besides its profile: `headed` with a window of its own (a benchmark that wants the real graphics card and display), `size` of its window in pixels. */
export interface BrowserLook {
  headed?: boolean;
  size?: { width: number; height: number };
  /** More switches, e.g. `--force_high_performance_gpu` on a machine with two graphics adapters. */
  args?: string[];
}

/** The switches of the browser: no window (unless `headed`), no profile of the user, nothing from the network of its own. */
export function browserArguments(profile: string, platform: NodeJS.Platform, root: boolean, userAgent?: string, look: BrowserLook = {}): string[] {
  return [
    ...(look.headed ? [] : ["--headless=new"]),
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-component-extensions-with-background-pages",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-default-apps",
    "--disable-domain-reliability",
    "--disable-client-side-phishing-detection",
    "--no-pings",
    "--metrics-recording-only",
    "--mute-audio",
    "--hide-scrollbars",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    // WebGL also without a graphics card (in software); the page is the city's own.
    "--enable-unsafe-swiftshader",
    `--window-size=${look.size?.width ?? 1600},${look.size?.height ?? 900}`,
    ...(userAgent !== undefined ? [`--user-agent=${userAgent}`] : []),
    ...(look.args ?? []),
    // A container that runs as root has no sandbox for Chrome to start.
    ...(platform === "linux" && root ? ["--no-sandbox"] : []),
    "about:blank",
  ];
}

type Listener = (method: string, params: Record<string, unknown>, sessionId: string | undefined) => void;

/** A page of the browser: commands of the DevTools protocol in its session. */
export interface BrowserPage {
  send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** Evaluates an expression in the page and returns its value (a promise is awaited). */
  evaluate<T>(expression: string): Promise<T>;
  /** Errors the page reported (console errors, uncaught exceptions), the last 20. */
  readonly errors: string[];
  close(): Promise<void>;
}

export interface Browser {
  newPage(): Promise<BrowserPage>;
  close(): Promise<void>;
}

/** Why the browser could not be used. */
export class BrowserError extends Error {}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** How long one command of the protocol may take before the browser counts as stuck (a page that crashed answers never). */
export const COMMAND_TIMEOUT_MS = 180_000;

/** Ends a process and what it started: on Windows the whole tree (the browser's helpers hold the profile's files). */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") spawnSync(windowsProgram("taskkill"), ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else child.kill("SIGKILL");
}

/**
 * Starts the browser at `path` without a window and connects to it. Throws `BrowserError` when it does not start or
 * does not answer within `timeoutMs`. `close()` ends it and removes its profile; so does the end of the process, also
 * by Ctrl+C. `userAgent`: how the browser names itself, also as the creator of a PDF it prints.
 */
export async function launchBrowser(path: string, options: { timeoutMs?: number; userAgent?: string } & BrowserLook = {}): Promise<Browser> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const profile = mkdtempSync(join(tmpdir(), "codecivitas-browser-"));
  const root = typeof process.getuid === "function" && process.getuid() === 0;
  let child: ChildProcess;
  try {
    child = spawn(path, browserArguments(profile, process.platform, root, options.userAgent, { ...(options.headed ? { headed: true } : {}), ...(options.size ? { size: options.size } : {}), ...(options.args ? { args: options.args } : {}) }), { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  } catch (e) {
    rmSync(profile, { recursive: true, force: true });
    throw new BrowserError(`the browser did not start (${(e as Error).message})`);
  }
  let stderr = "";
  child.stderr?.on("data", (d: Buffer) => {
    stderr = (stderr + d.toString("utf8")).slice(-4000);
  });
  let exited = false;
  const gone = new Promise<void>((done) => {
    child.once("exit", () => {
      exited = true;
      done();
    });
    child.once("error", (e) => {
      stderr += `\n${e.message}`;
      exited = true;
      done();
    });
  });
  const removeProfile = () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      return true;
    } catch {
      return false;
    }
  };
  // The helpers of the browser inherit its stderr: without this, Node would wait for the last of them to end.
  const release = () => {
    child.stderr?.destroy();
    child.unref();
  };
  // However the command ends, also by Ctrl+C: no browser left running.
  const onExit = () => {
    if (!exited) killTree(child);
    removeProfile();
  };
  const onSignal = (signal: NodeJS.Signals) => {
    onExit();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  const watch = (on: boolean) => {
    const how = on ? "once" : "removeListener";
    process[how]("exit", onExit);
    process[how]("SIGINT", onSignal);
    process[how]("SIGTERM", onSignal);
  };
  watch(true);
  const giveUp = (error: BrowserError): never => {
    onExit();
    release();
    watch(false);
    throw error;
  };
  const lastLine = () => stderr.trim().split(/\r?\n/).filter((l) => l.trim() !== "").pop() ?? "";

  const end = Date.now() + timeoutMs;
  let endpoint: string | null = null;
  while (endpoint === null) {
    if (exited) giveUp(new BrowserError(`the browser ended at its start${lastLine() ? ` (${lastLine()})` : ""}`));
    if (Date.now() > end) giveUp(new BrowserError("the browser did not answer within its time"));
    try {
      const [port, wsPath] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/);
      if (port && wsPath && /^\d+$/.test(port) && wsPath.startsWith("/devtools/browser/")) endpoint = `ws://127.0.0.1:${port}${wsPath}`;
    } catch {
      // Not written yet.
    }
    if (endpoint === null) await sleep(50);
  }

  const socket = new WebSocket(endpoint);
  const opened = await new Promise<boolean>((done) => {
    socket.addEventListener("open", () => done(true), { once: true });
    socket.addEventListener("error", () => done(false), { once: true });
  });
  if (!opened) giveUp(new BrowserError("the browser refused the connection"));

  let id = 0;
  interface Pending {
    done: (v: Record<string, unknown>) => void;
    failed: (e: Error) => void;
    method: string;
    sessionId: string | undefined;
    timer: ReturnType<typeof setTimeout>;
  }
  const pending = new Map<number, Pending>();
  const listeners = new Set<Listener>();
  /** Sessions whose page is gone (crashed, closed): their commands fail at once instead of waiting for ever. */
  const lost = new Map<string, string>();
  const settle = (key: number, p: Pending) => {
    clearTimeout(p.timer);
    pending.delete(key);
  };
  const failSession = (sessionId: string, why: string) => {
    lost.set(sessionId, why);
    for (const [key, p] of pending) {
      if (p.sessionId !== sessionId) continue;
      settle(key, p);
      p.failed(new BrowserError(why));
    }
  };
  socket.addEventListener("message", (event: MessageEvent) => {
    let msg: { id?: number; result?: Record<string, unknown>; error?: { message?: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
    try {
      msg = JSON.parse(String(event.data)) as typeof msg;
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      if (!p) return;
      settle(msg.id, p);
      if (msg.error) p.failed(new BrowserError(`${p.method}: ${msg.error.message ?? "failed"}`));
      else p.done(msg.result ?? {});
      return;
    }
    if (!msg.method) return;
    if (msg.method === "Inspector.targetCrashed" && msg.sessionId) failSession(msg.sessionId, "the page of the browser crashed (out of memory?)");
    else if (msg.method === "Target.detachedFromTarget" && typeof msg.params?.sessionId === "string") failSession(msg.params.sessionId, "the page of the browser is gone");
    for (const l of listeners) l(msg.method, msg.params ?? {}, msg.sessionId);
  });
  socket.addEventListener("close", () => {
    for (const [key, p] of pending) {
      settle(key, p);
      p.failed(new BrowserError("the browser closed the connection"));
    }
  });
  const send = <T>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> =>
    new Promise<T>((done, failed) => {
      if (socket.readyState !== WebSocket.OPEN) return failed(new BrowserError("the browser closed the connection"));
      const why = sessionId !== undefined ? lost.get(sessionId) : undefined;
      if (why !== undefined) return failed(new BrowserError(why));
      const key = ++id;
      const timer = setTimeout(() => {
        const p = pending.get(key);
        if (!p) return;
        settle(key, p);
        failed(new BrowserError(`the browser did not answer ${method} within ${Math.round(COMMAND_TIMEOUT_MS / 1000)} s`));
      }, COMMAND_TIMEOUT_MS);
      pending.set(key, { done: done as (v: Record<string, unknown>) => void, failed, method, sessionId, timer });
      socket.send(JSON.stringify({ id: key, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  return {
    async newPage() {
      const { targetId } = await send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
      const errors: string[] = [];
      const note = (line: string) => {
        errors.push(line.slice(0, 500));
        if (errors.length > 20) errors.shift();
      };
      const listener: Listener = (method, params, session) => {
        if (session !== sessionId) return;
        if (method === "Runtime.exceptionThrown") {
          const details = params.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
          note(details?.exception?.description ?? details?.text ?? "an exception");
        } else if (method === "Runtime.consoleAPICalled" && params.type === "error") {
          const args = (params.args as { value?: unknown; description?: string }[] | undefined) ?? [];
          note(args.map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? ""))).join(" "));
        }
      };
      listeners.add(listener);
      const page: BrowserPage = {
        errors,
        send: (method, params = {}) => send(method, params, sessionId),
        async evaluate<T>(expression: string) {
          const r = await send<{ result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
          if (r.exceptionDetails) throw new BrowserError(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "the page failed");
          return r.result?.value as T;
        },
        async close() {
          listeners.delete(listener);
          await send("Target.closeTarget", { targetId }).catch(() => {});
        },
      };
      await page.send("Page.enable");
      await page.send("Runtime.enable");
      // A crash is told to the page's session (`Inspector.targetCrashed`).
      await page.send("Inspector.enable").catch(() => {});
      return page;
    },
    async close() {
      await send("Browser.close").catch(() => {});
      socket.close();
      // A wait that keeps the process alive only as long as the browser runs.
      await Promise.race([gone, new Promise((done) => setTimeout(done, 10_000).unref())]);
      if (!exited) killTree(child);
      // The profile goes once the last helper of the browser has let go of its files.
      for (let i = 0; i < 40 && !removeProfile(); i++) await sleep(250);
      release();
      watch(false);
    },
  };
}
