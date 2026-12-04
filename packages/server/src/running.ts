/**
 * The locks of the command line in `<home>/running/` (`packages/cli/src/lock.ts`, "One CodeCivitas per solution"):
 * which CodeCivitas shows a file. The server only reads them, so `codecivitas_open` can tell the agent that the user
 * has a window of their own on the solution already. The key is the lock's: the file name without
 * its ending, anything outside `[A-Za-z0-9._-]` replaced by `_`, and the first 12 hex of the SHA-256 of the real path
 * (lower-cased on Windows).
 */

import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";

/** The lock key of a file, as the command line names its lock (`lockKey` there). */
export function lockKeyOf(file: string): string {
  let full = resolve(file);
  try {
    full = realpathSync.native(full);
  } catch {
    // A path that does not resolve keeps its resolved spelling.
  }
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 12);
  const name = basename(full).replace(/(\.model)?\.json$/i, "").replace(/\.sln[xf]?$/i, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 60);
  return `${name}-${hash}`;
}

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The window the user started from the command line on this file, when another process holds its lock in the home
 * and runs: its pid and port. Null when there is none, the lock is this process's, or it is the agent's.
 */
export function userWindowOn(home: string, file: string): { pid: number; port: number } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(home, "running", `${lockKeyOf(file)}.json`), "utf8"));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { lock?: unknown; pid?: unknown; port?: unknown; role?: unknown; state?: unknown };
  if (r.lock !== 1 || r.role !== "window" || typeof r.pid !== "number" || r.pid === process.pid || typeof r.port !== "number") return null;
  if (!Number.isInteger(r.port) || r.port <= 0 || r.port > 65535 || !alive(r.pid)) return null;
  return { pid: r.pid, port: r.port };
}
