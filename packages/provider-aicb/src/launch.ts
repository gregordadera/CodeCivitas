/**
 * Starting the AICB process: finding its executable, asking its version without starting the MCP server, the
 * environment it gets, reading its stderr, and the errors for a start that failed. Alone because none of it needs a
 * running provider.
 */

import { execFile, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, extname, isAbsolute, join } from "node:path";
import type { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AicbError, saidLast } from "./errors.js";
import type { AicbLaunch } from "./types.js";
import { versionOfOutput } from "./versions.js";

/** How long `aicb --version` may take before the provider goes on without knowing (measured: 0.3 s). */
export const VERSION_PROBE_MS = 5_000;

/**
 * Asks AICB for its version without starting the MCP server: the launch's arguments without `mcp`, plus `--version`.
 * Null when it does not answer with a version within `VERSION_PROBE_MS`.
 */
export function probeVersion(executable: string, args: readonly string[], timeoutMs: number = VERSION_PROBE_MS, env: Record<string, string> = {}): Promise<string | null> {
  const probeArgs = [...args.filter((a) => a !== "mcp"), "--version"];
  // A .cmd or .bat shim runs only through cmd.exe on Windows; its command line is quoted here (`batchCommandLine`), so a
  // path with spaces works.
  const batch = process.platform === "win32" && /\.(cmd|bat)$/i.test(executable);
  const file = batch ? (process.env.ComSpec ?? "cmd.exe") : executable;
  const fileArgs = batch ? ["/d", "/s", "/c", `"${batchCommandLine(executable, probeArgs)}"`] : probeArgs;
  return new Promise((resolve) => {
    try {
      execFile(file, fileArgs, { timeout: timeoutMs, windowsHide: true, windowsVerbatimArguments: batch, env: { ...inheritedEnvironment(), ...env } }, (error, stdout) => {
        resolve(error && !stdout ? null : versionOfOutput(String(stdout)));
      });
    } catch {
      resolve(null);
    }
  });
}

/** The characters cmd.exe gives a meaning of its own, escaped with `^` outside of quotes. */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/**
 * The command line that runs a .cmd or .bat file through `cmd.exe /d /s /c "<line>"`, each part kept whole whatever it
 * holds (spaces, quotes, `&`, `%`). The path is escaped for cmd.exe; each argument is quoted as a program reads its
 * arguments (backslashes before a quote doubled), then escaped for cmd.exe twice, because the batch file passes its
 * arguments (`%*`) through cmd.exe once more. As cross-spawn does it.
 */
export function batchCommandLine(file: string, args: readonly string[]): string {
  return [file.replace(CMD_META, "^$1"), ...args.map(batchArgument)].join(" ");
}

function batchArgument(arg: string): string {
  const quoted = `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;
  return quoted.replace(CMD_META, "^$1").replace(CMD_META, "^$1");
}

/**
 * How `AicbProvider.start` asks AICB its version: `probeVersion`. The tests of a stand-in AICB answer here what it
 * would print, so which tool set a provider starts with does not hang on how fast a process starts on a busy machine.
 */
export const versionProbe: { ask: typeof probeVersion } = { ask: probeVersion };

export function notFound(launch: AicbLaunch): AicbError {
  return new AicbError(
    "not-found",
    `AICB was not found (command "${launch.command}"). Install it with: dotnet tool install -g aicb-roslyn-mcp `
      + "- or name its executable with --aicb <path> or the environment variable CODECIVITAS_AICB.",
  );
}

/**
 * Keeps the process a transport starts. The SDK forgets it once its output closes, which is just when its exit code
 * tells why the start failed. The transport's child process is not public; without it the exit code stays unknown.
 */
export function keepChild(transport: StdioClientTransport): () => ChildProcess | undefined {
  let child: ChildProcess | undefined;
  const start = transport.start.bind(transport);
  transport.start = () => {
    const started = start();
    // The SDK spawns the process synchronously inside start().
    child = (transport as unknown as { _process?: ChildProcess })._process;
    return started;
  };
  return () => child;
}

/**
 * The exit code of a process, waiting up to `waitMs` for it to end (its output may close before it exits); null when
 * it still runs or is unknown.
 */
export async function exitCodeOf(child: ChildProcess | undefined, waitMs = 1000): Promise<number | null> {
  if (!child) return null;
  if (child.exitCode !== null) return child.exitCode;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(child.exitCode), waitMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

/**
 * Why AICB did not start. A process that ended before it answered (the SDK's "Connection closed", -32000) is said as
 * that, with what it wrote last: a missing .NET runtime, for one, says how to get it there.
 */
export function startError(launch: AicbLaunch, e: Error & { code?: string | number }, lastWords = ""): AicbError {
  if (e.code === "ENOENT") return notFound(launch);
  const why = e.code === -32000 ? "its process ended before it answered." : e.message;
  return new AicbError("start-failed", `AICB did not start (command "${launch.command}"): ${why}${saidLast(lastWords)}`);
}

/**
 * A text with the user's home folder written as "~" (both slash forms; any case on Windows), so an error that quotes
 * AICB's output names no folder of the user. A home of fewer than three characters (such as "/") is left alone.
 */
export function withoutHome(text: string, home: string = homedir()): string {
  if (home.length < 3 || text === "") return text;
  let out = text;
  for (const form of new Set([home, home.replace(/\\/g, "/")])) {
    out = out.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), process.platform === "win32" ? "gi" : "g"), "~");
  }
  return out;
}

/** How many of AICB's last stderr lines an error names, and how long each may be. */
const LAST_LINES = 3;
const LAST_LINE_CHARS = 200;

/** The file a command runs: itself when it is a path, else the first match on PATH (with PATHEXT on Windows). */
export function findExecutable(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const isFile = (p: string) => {
    try {
      return existsSync(p) && statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const extensions = process.platform === "win32" && extname(command) === ""
    ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((e) => e !== "")
    : [""];
  const firstFile = (base: string) => extensions.map((e) => base + e).find(isFile) ?? null;
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) return firstFile(command);
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    const hit = dir.trim() === "" ? null : firstFile(join(dir.replace(/^"|"$/g, ""), command));
    if (hit) return hit;
  }
  return null;
}

/** The head of an entry of AICB's log below a warning ("info: Category[0]"); its text follows on indented lines. */
const LOG_CHATTER = /^(trce|dbug|info): /;

/**
 * Reads AICB's stderr (its log) and hands its lines to `log`. Answers a reader of the last `LAST_LINES` lines that say
 * something went wrong, in one line, each cut at `LAST_LINE_CHARS`: what an error says when AICB ended without an
 * answer. AICB's routine entries (trace, debug, info) are logged but not kept for that: they would name what AICB
 * did last, not why it ended.
 */
export function forwardLines(transport: StdioClientTransport, log: ((line: string) => void) | undefined): () => string {
  // With stderr "pipe" the stream must be read, or AICB blocks once the pipe buffer is full.
  let pending = "";
  let chatter = false;
  const last: string[] = [];
  /** Whether a line belongs to a routine entry: its head, or an indented line after it. */
  const clip = (line: string): string => (line.trim().length > LAST_LINE_CHARS ? `${line.trim().slice(0, LAST_LINE_CHARS)}…` : line.trim());
  const routine = (line: string): boolean => {
    if (LOG_CHATTER.test(line)) return true;
    return chatter && /^\s/.test(line);
  };
  const keep = (line: string) => {
    if (line.trim() === "") return;
    log?.(line);
    chatter = routine(line);
    if (chatter) return;
    last.push(clip(line));
    if (last.length > LAST_LINES) last.shift();
  };
  transport.stderr?.on("data", (chunk: Buffer) => {
    const lines = (pending + chunk.toString("utf8")).split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) keep(line);
  });
  return () => {
    const rest = pending.trim() !== "" && !routine(pending) ? [clip(pending)] : [];
    return [...last, ...rest].slice(-LAST_LINES).join(" | ");
  };
}

/**
 * The whole environment of this process. The SDK default passes only a short safe list, which is not enough for
 * AICB: the .NET SDK it loads solutions with reads more variables than that list holds.
 */
export function inheritedEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") env[k] = v;
  return env;
}
