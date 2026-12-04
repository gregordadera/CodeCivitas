import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, win32 } from "node:path";

export const MAX_QUESTION_BYTES = 12 * 1024;
const THREAD_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

type QueueResult = "queued" | "missing-cli" | "rejected" | "unknown";

/** How to run the Codex CLI without a shell: a program and the words before the command's own. */
export interface CodexCli {
  file: string;
  args: string[];
}

/** What the search may look at; the real file system and environment by default, a stand-in in tests. */
export interface CodexCliLookup {
  env: Readonly<Record<string, string | undefined>>;
  platform: string;
  /** The program that runs a JavaScript entry (an npm shim's target). */
  node: string;
  isFile(path: string): boolean;
  /** The folders in a folder with their change time; [] when it cannot be read. */
  folders(path: string): { path: string; mtimeMs: number }[];
  /** A small text file, or null. */
  read(path: string): string | null;
}

const realLookup = (): CodexCliLookup => ({
  env: process.env,
  platform: process.platform,
  node: process.execPath,
  isFile: (p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  },
  folders: (p) => {
    try {
      return readdirSync(p, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const path = join(p, d.name);
          return { path, mtimeMs: statSync(path).mtimeMs };
        });
    } catch {
      return [];
    }
  },
  read: (p) => {
    try {
      return statSync(p).size < 64 * 1024 ? readFileSync(p, "utf8") : null;
    } catch {
      return null;
    }
  },
});

/** The value of an environment variable, on Windows in any case (Path, PATH). */
function envValue(env: CodexCliLookup["env"], name: string, platform: string): string | undefined {
  if (platform !== "win32") return env[name];
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

/**
 * The entry an npm or pnpm shim (`codex.cmd`) starts: `"%dp0%\node_modules\@openai\codex\bin\codex.js" %*` or the like.
 * Run directly (an .exe) or by node (a .js), so no shell ever sees the question.
 */
function shimTarget(shim: string, look: CodexCliLookup): CodexCli | null {
  const text = look.read(shim);
  if (text === null) return null;
  const dir = win32.dirname(shim);
  for (const m of text.matchAll(/"%~?dp0%?\\?([^"%]+?\.(?:js|mjs|cjs|exe))"/gi)) {
    const target = win32.resolve(dir, m[1]!);
    if (!/codex/i.test(target) || !look.isFile(target)) continue;
    return /\.exe$/i.test(target) ? { file: target, args: [] } : { file: look.node, args: [target] };
  }
  // The npm layout, should the shim read otherwise.
  const entry = win32.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
  return look.isFile(entry) ? { file: look.node, args: [entry] } : null;
}

/**
 * Finds the Codex CLI that `codex queue` needs, as an absolute path, so neither a shell nor the current folder (the
 * solution's, which a stranger's repository may fill) decides what runs:
 * 1. `CODEX_APP_RUNTIME_CLI_PATH` or `CODEX_CLI_PATH`, which the Codex app may give an MCP server (Codex passes only
 *    a few variables of its own environment on, plus those the server's entry names);
 * 2. the PATH: `codex.exe` on Windows, or the target of an npm shim `codex.cmd`; `codex` elsewhere;
 * 3. on Windows the Codex desktop app's own copy, `%LOCALAPPDATA%\OpenAI\Codex\bin\<version>\codex.exe` (newest).
 * Null when none is found: the window then offers Copy only.
 */
export function findCodexCli(look: CodexCliLookup = realLookup()): CodexCli | null {
  const win = look.platform === "win32";
  const path = win ? win32 : posix;
  for (const name of ["CODEX_APP_RUNTIME_CLI_PATH", "CODEX_CLI_PATH"]) {
    const given = envValue(look.env, name, look.platform);
    if (given && path.isAbsolute(given) && look.isFile(given)) return { file: given, args: [] };
  }

  // Only absolute folders: a relative entry (".") would make the current folder decide.
  const dirs = (envValue(look.env, "PATH", look.platform) ?? "")
    .split(win ? ";" : ":")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter((d) => d !== "" && path.isAbsolute(d));
  for (const dir of dirs) {
    if (!win) {
      const file = posix.join(dir, "codex");
      if (look.isFile(file)) return { file, args: [] };
      continue;
    }
    for (const name of ["codex.exe", "codex.com"]) {
      const file = win32.join(dir, name);
      if (look.isFile(file)) return { file, args: [] };
    }
    const shim = win32.join(dir, "codex.cmd");
    if (look.isFile(shim)) {
      const target = shimTarget(shim, look);
      if (target) return target;
    }
  }

  const local = win ? envValue(look.env, "LOCALAPPDATA", look.platform) : undefined;
  if (local && win32.isAbsolute(local)) {
    const versions = look.folders(win32.join(local, "OpenAI", "Codex", "bin")).sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const v of versions) {
      const file = win32.join(v.path, "codex.exe");
      if (look.isFile(file)) return { file, args: [] };
    }
  }
  return null;
}

function queueQuestion(threadId: string, text: string): Promise<QueueResult> {
  const cli = findCodexCli();
  if (!cli) return Promise.resolve("missing-cli");
  return new Promise((done) => {
    execFile(cli.file, [...cli.args, "queue", "--thread", threadId, `--message=${text}`], {
      timeout: 10_000,
      windowsHide: true,
    }, (error) => {
      if (!error) done("queued");
      else if (error.code === "ENOENT") done("missing-cli");
      else if (typeof error.code === "number" && !error.killed) done("rejected");
      else done("unknown");
    });
  });
}

/** One local window address belongs to at most one Codex chat for its lifetime. */
export class CodexQuestionTarget {
  private threadId: string | null = null;
  private closed = false;
  private pending = false;

  bind(value: unknown): void {
    if (this.closed || typeof value !== "string" || !THREAD_ID.test(value)) return;
    const id = value.toLowerCase();
    if (this.threadId !== null && this.threadId !== id) this.close();
    else this.threadId = id;
  }

  get available(): boolean {
    return this.threadId !== null;
  }

  close(): void {
    this.closed = true;
    this.threadId = null;
  }

  async submit(text: string): Promise<QueueResult | "unavailable" | "busy"> {
    if (this.threadId === null) return "unavailable";
    if (this.pending) return "busy";
    this.pending = true;
    try {
      return await queueQuestion(this.threadId, text);
    } finally {
      this.pending = false;
    }
  }
}
