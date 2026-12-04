/**
 * A file of the CodeCivitas home that two processes may write: a window started from the command
 * line and the agent's MCP server, or `--new-window`, on the same solution. Each keeps the file in memory; without care
 * the later write overwrites what the other wrote since it read the file, and nobody notices.
 *
 * - **Stamp:** what this process last read or wrote (size, modification time and file ID, exact). A file that differs
 *   was written by someone else since (or went); a store reads it again before it answers (`changed`).
 * - **Lock:** a change runs under `<file>.lock` (made with O_EXCL, the pid and a random part inside): read again when another wrote, change,
 *   write, let go (`locked`). Nobody waits for long: a lock whose process is gone or that is older than
 *   `LOCK_STALE_MS` is taken over, and after `LOCK_WAIT_MS` the change goes ahead without it (still read first, still
 *   atomic). A home that cannot hold a lock (read-only) writes without one, as before.
 * - **Atomic:** written beside it under a name of its own (pid and random part, so two writers never share a temp file),
 *   then renamed over it; a rename Windows refuses for a moment (a reader, a virus scanner) is tried again.
 *
 * Everything is synchronous: a change is one turn of the event loop, so nothing of this process comes between reading
 * again and writing. Waiting for a lock blocks for at most `LOCK_WAIT_MS`, only while another process holds it.
 */

import { randomBytes } from "node:crypto";
import {
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

/** A lock older than this is taken over: no change takes this long. */
export const LOCK_STALE_MS = 10_000;
/** At most this long a change waits for the lock of another process; then it goes ahead without it. */
export const LOCK_WAIT_MS = 3_000;
const RENAME_TRIES = 14;

const sleeper = new Int32Array(new SharedArrayBuffer(4));
/** Blocks this thread for `ms` (a short wait for the lock of another process). */
function sleep(ms: number): void {
  Atomics.wait(sleeper, 0, 0, ms);
}

/** Size, modification time (ns) and file ID of a file, or null when there is none. */
export function fileStamp(path: string): string | null {
  try {
    const s = statSync(path, { bigint: true });
    return `${s.size}:${s.mtimeNs}:${s.ino}`;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: it runs, under another user.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export class HomeFile {
  /** The stamp of the file as this process last read or wrote it; undefined: never looked. */
  private stamp: string | null | undefined = undefined;
  private depth = 0;
  /** Changes that went ahead without the lock (another process held it too long), for tests and the log. */
  unlocked = 0;
  /** The home holds no lock (read-only): changes go ahead without one, without waiting again. */
  private lockless = false;

  constructor(
    readonly path: string,
    private readonly log?: (line: string) => void,
  ) {}

  /**
   * The text of the file, or null when there is none (and was none when last looked); remembers its stamp. Read again when it was replaced while
   * reading, so text and stamp belong together. Undefined when it is there but cannot be read now (a virus scanner
   * holds it, a folder of that name): the caller keeps what it has, and the stamp stays, so the next look tries again.
   */
  read(): string | null | undefined {
    for (let i = 0; i < 3; i++) {
      const before = fileStamp(this.path);
      if (before === null) {
        // Gone since this process read or wrote it (deleted by hand, a cleaner): what it holds stays, and the next
        // change writes it again, as before two writers shared a home.
        const known = typeof this.stamp === "string";
        this.stamp = null;
        return known ? undefined : null;
      }
      let text: string;
      try {
        text = readFileSync(this.path, "utf8");
      } catch {
        continue;
      }
      const after = fileStamp(this.path);
      if (after === before) {
        this.stamp = after;
        return text;
      }
    }
    const stamp = fileStamp(this.path);
    try {
      const text = readFileSync(this.path, "utf8");
      this.stamp = stamp;
      return text;
    } catch {
      if (fileStamp(this.path) !== null) return undefined;
      this.stamp = null;
      return null;
    }
  }

  /** True when the file is no longer as this process last read or wrote it: another process wrote it, or it went. */
  changed(): boolean {
    return this.stamp === undefined || fileStamp(this.path) !== this.stamp;
  }

  /**
   * Runs `change` under the lock of the file. The caller reads the file again inside when `changed()` says so, then
   * writes (`write`). Nested calls take the lock once.
   */
  locked<T>(change: () => T): T {
    if (this.depth > 0) return change();
    const held = this.acquire();
    this.depth++;
    try {
      return change();
    } finally {
      this.depth--;
      if (held) this.release(held);
    }
  }

  /** Writes the text atomically and remembers the stamp of what it wrote. Throws when it cannot be written. */
  write(text: string | Uint8Array): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const temp = `${this.path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(temp, text);
    try {
      renameWithRetries(temp, this.path);
    } catch (e) {
      rmSync(temp, { force: true });
      throw e;
    }
    this.stamp = fileStamp(this.path);
  }

  /** The lock this change holds (its file and the content that names it), or null when it goes ahead without one. */
  private acquire(): { lock: string; mine: string } | null {
    if (this.lockless) return null;
    const lock = `${this.path}.lock`;
    // The pid, and a random part that says which change of this process holds it (release and takeover check it).
    const mine = `${process.pid} ${randomBytes(6).toString("hex")} ${new Date().toISOString()}\n`;
    const end = Date.now() + LOCK_WAIT_MS;
    let held = false;
    for (let wait = 2; ; wait = Math.min(wait * 2, 50)) {
      try {
        const fd = openSync(lock, "wx", 0o600);
        try {
          writeSync(fd, mine);
        } finally {
          closeSync(fd);
        }
        return { lock, mine };
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          try {
            mkdirSync(dirname(lock), { recursive: true });
            continue;
          } catch {
            return null;
          }
        }
        if (code === "EEXIST") held = true;
        // Windows answers EPERM (also EACCES, EBUSY) for a lock that is being deleted, which is a busy lock, not a home
        // without rights: tried again until the deadline. Elsewhere it is a home that holds no lock.
        else if (process.platform !== "win32" || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) return null;
      }
      const stale = this.stale(lock);
      if (stale !== null) {
        this.takeOver(lock, stale);
        continue;
      }
      if (Date.now() >= end) {
        this.unlocked++;
        // Never a lock in all that time, only refusals: a home that holds none (read-only). Not waited for again.
        if (!held) this.lockless = true;
        this.log?.(held ? `${lock} is held by another CodeCivitas for more than ${LOCK_WAIT_MS / 1000} s; changed without it` : `${lock} cannot be made; changed without it`);
        return null;
      }
      sleep(wait);
    }
  }

  /** Lets the lock go, only while it is still the one this change made (a lock taken over as stale is another's now). */
  private release(held: { lock: string; mine: string }): void {
    try {
      if (readFileSync(held.lock, "utf8") === held.mine) unlinkSync(held.lock);
    } catch {
      // Gone already: nothing to let go.
    }
  }

  /**
   * Takes a stale lock away: renamed aside first, and removed only when it is still the stale one (`seen`). Without
   * that, two processes that judged the same lock stale could each remove what the other just made, and both would
   * hold it. A lock that is another's by then is put back (a link fails instead of overwriting a newer one).
   */
  private takeOver(lock: string, seen: string): void {
    const aside = `${lock}.${process.pid}.${randomBytes(4).toString("hex")}.stale`;
    try {
      renameSync(lock, aside);
    } catch {
      // Gone or moved by another process meanwhile: claim again.
      return;
    }
    try {
      if (readFileSync(aside, "utf8") !== seen) linkSync(aside, lock);
    } catch {
      // A newer lock is in place already, or the file went: nothing to put back.
    }
    rmSync(aside, { force: true });
  }

  /** The content of a lock whose process is gone or that is older than `LOCK_STALE_MS`; null when it is live (or gone). */
  private stale(lock: string): string | null {
    try {
      const age = Date.now() - statSync(lock).mtimeMs;
      const text = readFileSync(lock, "utf8");
      if (age > LOCK_STALE_MS) return text;
      const pid = Number.parseInt(text.split(" ")[0] ?? "", 10);
      // Made but not yet filled (a moment after O_EXCL): live for a short while.
      if (Number.isNaN(pid)) return age > 1000 ? text : null;
      return alive(pid) ? null : text;
    } catch {
      // Gone meanwhile: free.
      return null;
    }
  }
}

/** Renames over a file, tried again for about 1.5 s while Windows refuses it for a moment (a reader, a virus scanner). */
export function renameWithRetries(from: string, to: string): void {
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i + 1 >= RENAME_TRIES || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw e;
      sleep(Math.min(20 * (i + 1), 200));
    }
  }
}
