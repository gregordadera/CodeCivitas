/**
 * One CodeCivitas per solution. A second start on the same solution would run a second server and
 * a second AICB (a large solution takes 2.4 to 3.5 GB) and both would write the same plans, chronicle and zoning in the
 * home. So each start claims a lock file in `<home>/running/`, and a second start finds it and asks the first one to
 * bring its window up, instead of starting another.
 *
 * The files (all in `<home>/running/`, which only the user can read on Linux and macOS, like the rest of the home):
 *
 *   <key>.json                 the lock: pid, port, state, role, instance (random), start time, version, the folder
 *                              of the solution shown (once known); no token
 *   <key>.ask-<id>.json        a second start asks the instance named in it for its window; `codecivitas show`
 *                              asks it to fly to a file and line of the user's editor (`show`)
 *   <key>.answer-<id>.json     the instance answers: it opened the browser, or (asked without a browser) a launch URL;
 *                              to a `show`, what it selected (`jump`)
 *
 *   <key>.takeover            held for a moment while a stale lock is replaced, so that two starts never both win
 *
 * The answer carries at most a one-time launch code (`LocalEndpoint.launchUrl`: works once, for two minutes), which is
 * what the command line of the browser carries anyway; the token itself is never written. On Linux and macOS an ask is
 * answered only when the user who owns the process wrote it; on Windows a launch code is written only inside the
 * user's profile (`addressMayBeWritten`).
 *
 * A `show` ask names an absolute path and a line. The path and line are checked when the ask is read (length, no
 * control characters, a line number) and again by the server, which selects only inside the folder of the solution it
 * shows (`server/src/app/editor-jump.ts`). The folder in the lock only helps `codecivitas show` find the instance to
 * ask; it is no more than the model files in the home name anyway.
 *
 * A lock never blocks a start for good: its process no longer running, a port that does not answer as CodeCivitas
 * (`/health`), a start that never bound its port, or an instance that does not answer within `askWaitMs` make it
 * stale, and the new start takes over. Only a CodeCivitas that is alive, answers on its port and is still starting is
 * waited for, at most `startWaitMs`.
 */

import { createHash, randomBytes } from "node:crypto";
import { get } from "node:http";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, posix, resolve, win32 } from "node:path";

/** The format of the lock file; a lock of another format is left alone by older and newer versions alike. */
export const LOCK_FORMAT = 1;

/** Who holds the lock: a window started from the terminal (way 2), or the MCP server of an agent (way 1). */
export type LockRole = "window" | "agent";

export interface LockRecord {
  lock: typeof LOCK_FORMAT;
  pid: number;
  /** The port of the window; null until it is bound. */
  port: number | null;
  /** `starting` until the window is open and asks are answered. */
  state: "starting" | "ready";
  role: LockRole;
  /** Random, per start: an ask names it, so a lock left by a process whose pid came back is never taken for it. */
  instance: string;
  startedAt: string;
  version: string;
  /**
   * The folder of the solution shown, as its real path, for `codecivitas show` to find the instance whose solution holds
   * a file. Absent until it is known, and in locks of versions before 0.2 (which cannot show a place either).
   */
  folder?: string;
}

/** The longest path a `show` ask takes, and the highest line (the server takes the same). */
export const SHOW_PATH_MAX = 4096;
export const SHOW_LINE_MAX = 10_000_000;

/** A place of the user's editor: an absolute path, a line from 1 (absent: the file). */
export interface ShowPlace {
  path: string;
  line?: number;
}

export interface Ask {
  instance: string;
  /** Open the browser (true), or hand back a launch URL to print (false: the asker runs with --no-browser). */
  browser: boolean;
  /** `codecivitas show`: fly to this place and select what is there. Older versions ignore it and bring the window up. */
  show?: ShowPlace;
}

/**
 * What became of a `show` (`server/src/app/editor-jump.ts`, `EditorJumpResult`), as the asker reads it back: the
 * statuses and fields it knows, strings of bounded length without control characters.
 */
export interface JumpAnswer {
  status: "refused" | "outside" | "no-city" | "unknown-file" | "no-type" | "shown";
  file?: string;
  line?: number;
  type?: string;
  member?: string;
  how?: "member" | "type" | "nearest" | "file";
  window?: "flown" | "opening" | "timeout" | "rejected";
  durationMs?: number;
  reason?: string;
}

export interface Answer {
  instance: string;
  port: number;
  /** The instance opened its window in the browser. */
  opened: boolean;
  /** With `browser: false`: a one-time address of the window. */
  launchUrl?: string;
  /** To a `show`: what was selected. Absent from an instance that does not know `show` (before 0.2). */
  jump?: JumpAnswer;
}

/** What the holder answers to an ask (`port` and `instance` are added). */
export interface AskReply {
  opened: boolean;
  launchUrl?: string;
  jump?: JumpAnswer;
}

/**
 * What the instance that holds the lock does for an ask. `mayGiveAddress`: a launch URL may go into the answer file
 * (see `addressMayBeWritten`); otherwise one given is left out. A `show` may take a moment (the window flies): the
 * reply may come as a promise, and the answer is written once it is there.
 */
export type AskHandler = (ask: Ask, mayGiveAddress: boolean) => AskReply | Promise<AskReply>;

/** What the lock needs from the machine; tests replace it. */
export interface LockProbe {
  /** Whether a process with this pid runs (of any user). */
  alive(pid: number): boolean;
  /**
   * Whether the port answers `/health` as CodeCivitas. With `instance` (the holder's): "confirmed" when it names that
   * very instance, false when it names another (a CodeCivitas that is not the holder), true when it
   * names none (an older CodeCivitas).
   */
  answers(port: number, instance?: string): Promise<boolean | "confirmed">;
  sleep(ms: number): Promise<void>;
}

export interface AcquireOptions {
  /** The lock folder, `<home>/running`. */
  dir: string;
  key: string;
  role: LockRole;
  version: string;
  /** Ask a live holder for its window (true), or only claim when free (false: --new-window, and an agent's server). */
  handOff: boolean;
  /** For the ask: whether the holder opens the browser. */
  browser: boolean;
  /**
   * The instance to write into the lock; default a random one. The agent's server passes the one its `/health` says,
   * so a start finds it there.
   */
  instance?: string;
  /** The port, when known already (an agent's server claims after its window is open). */
  port?: number;
  /** The state to claim in; default `starting`. */
  state?: LockRecord["state"];
  /** The folder of the solution, when known at the claim (`LockRecord.folder`). */
  folder?: string;
  /** Called once when a live holder is still starting and the start waits for it. */
  onWait?: (holder: LockRecord) => void;
  /** Called once when a ready holder has not answered the ask after a second. */
  onSlowAnswer?: (holder: LockRecord) => void;
  probe?: LockProbe;
  /** The pid written into the lock; default this process (tests hold locks for other processes). */
  pid?: number;
  /** Whether answers may carry a launch URL; default `addressMayBeWritten(dir)` (tests set it). */
  mayGiveAddress?: boolean;
  /** How long a holder that is still starting is waited for. Default 60 s. */
  startWaitMs?: number;
  /** How long a ready holder has to answer an ask. Default 5 s. */
  askWaitMs?: number;
  pollMs?: number;
}

/**
 * Why a lock was stale: its process no longer runs (`gone`); it runs but its port does not answer as CodeCivitas
 * (`unreachable`: a pid that came back after a reboot, or a process frozen, as by a machine asleep); its port answers
 * but the ask is not (`silent`: an older CodeCivitas on the same port, or a hung one).
 */
export type StaleWhy = "gone" | "unreachable" | "silent";

export type Acquired =
  /** This start holds the lock. `replaced`: a stale lock was taken over. */
  | { kind: "held"; lock: HeldLock; replaced?: { holder: LockRecord; why: StaleWhy } }
  /** A live CodeCivitas shows the target and answered. */
  | { kind: "shown"; holder: LockRecord; answer: Answer }
  /** Runs without a lock: the folder cannot be written, or (without hand-off) a live holder has it. */
  | { kind: "unlocked"; why: "unwritable" | "taken"; holder?: LockRecord; error?: string }
  /** A live CodeCivitas is starting for the target and was not ready in time. */
  | { kind: "stuck"; holder: LockRecord }
  /**
   * The holder answers on its port as itself (`/health` names its instance) but not the ask: slow, not gone. It is
   * not replaced; the start ends and says so.
   */
  | { kind: "busy"; holder: LockRecord };

const START_WAIT_MS = 60_000;
const ASK_WAIT_MS = 5_000;
const POLL_MS = 150;
/** A lock file that cannot be read for this long after it was written is a start that died while writing it. */
const UNREADABLE_STALE_MS = 5_000;
/** Asks and answers nobody collected are removed after this long (a launch code is dead by then). */
const LEFTOVER_MS = 2 * 60_000;
/** How often the holder looks for asks. */
const SERVE_POLL_MS = 250;
/** A start binds its port a moment after its claim; a lock without a port for longer is a start that died. */
const PORTLESS_STALE_MS = 15_000;
/** How often the port of a holder that is still starting is checked. */
const STARTING_PROBE_MS = 1_000;
/** The takeover mutex is held for microseconds; one this old was left by a process that died holding it. */
const MUTEX_STALE_MS = 10_000;
/** The longest a `/health` check takes, body included. */
const HEALTH_MS = 2_500;

/**
 * The lock key of a file: its name and a hash of its real path (case-folded on Windows), as the model files are named.
 * The real path makes a solution reached through a link or another spelling the same one.
 */
export function lockKey(file: string): string {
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

export const defaultProbe: LockProbe = {
  alive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      // EPERM: it runs, as another user.
      return (e as NodeJS.ErrnoException).code === "EPERM";
    }
  },
  answers(port, instance) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean | "confirmed") => {
        if (settled) return;
        settled = true;
        clearTimeout(limit);
        req.destroy();
        resolve(ok);
      };
      // `agent: false`: no socket stays open that would keep this process alive. The limit covers the whole answer,
      // also a body that trickles in.
      const req = get({ host: "127.0.0.1", port, path: "/health", agent: false }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > 4096) done(false);
        });
        res.on("end", () => {
          try {
            const h = JSON.parse(body) as { ok?: unknown; app?: unknown; instance?: unknown };
            if (res.statusCode !== 200 || h.ok !== true) return done(false);
            // A CodeCivitas that names who it is: the holder, or another one on its port.
            if (h.app === "codecivitas" && typeof h.instance === "string" && instance !== undefined) return done(h.instance === instance ? "confirmed" : false);
            done(true);
          } catch {
            done(false);
          }
        });
        res.on("error", () => done(false));
        res.on("close", () => done(false));
      });
      const limit = setTimeout(() => done(false), HEALTH_MS);
      req.on("error", () => done(false));
    });
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/** Claims the lock of `key`, or finds the CodeCivitas that holds it and asks it for its window. */
export async function acquireLock(options: AcquireOptions): Promise<Acquired> {
  const probe = options.probe ?? defaultProbe;
  const { dir, key } = options;
  const path = join(dir, `${key}.json`);
  const record: LockRecord = {
    lock: LOCK_FORMAT,
    pid: options.pid ?? process.pid,
    port: options.port ?? null,
    state: options.state ?? "starting",
    role: options.role,
    instance: options.instance && /^[A-Za-z0-9_-]{1,64}$/.test(options.instance) ? options.instance : randomBytes(9).toString("base64url"),
    startedAt: new Date().toISOString(),
    version: options.version,
    ...(cleanText(options.folder, SHOW_PATH_MAX) ? { folder: options.folder } : {}),
  };
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (e) {
    return { kind: "unlocked", why: "unwritable", error: (e as NodeJS.ErrnoException).code ?? (e as Error).message };
  }

  // Deadlines on the monotonic clock: a wall clock set back while waiting does not stretch them.
  const startDeadline = performance.now() + (options.startWaitMs ?? START_WAIT_MS);
  const pollMs = options.pollMs ?? POLL_MS;
  const mayGiveAddress = options.mayGiveAddress ?? addressMayBeWritten(dir);
  let waitedSaid = false;
  /** Port checks of a holder that is still starting: when last, how many in a row failed, for which instance. */
  let probed = { instance: "", at: -Infinity, misses: 0 };
  const cannotRemove: Acquired = { kind: "unlocked", why: "unwritable", error: "a stale lock cannot be removed" };
  /** Takes the stale lock of `holder` (null: a file that cannot be read) over; null when the round goes on. */
  const replace = async (holder: LockRecord | null, why: StaleWhy): Promise<Acquired | null> => {
    const outcome = takeOver(dir, key, holder?.instance ?? null, record);
    if (outcome === "held") return { kind: "held", lock: new HeldLock(dir, key, record, mayGiveAddress), ...(holder ? { replaced: { holder, why } } : {}) };
    if (outcome === "unwritable") return cannotRemove;
    if (outcome === "busy") await probe.sleep(pollMs); // another start takes a lock over this moment
    return null;
  };
  // Each round claims, ends, takes a stale lock over or waits for a start; a race with other starts costs a round. The
  // bound only guards against a file system that misreports.
  for (let round = 0; round < 10_000; round++) {
    try {
      writeFileSync(path, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      return { kind: "held", lock: new HeldLock(dir, key, record, mayGiveAddress) };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") return { kind: "unlocked", why: "unwritable", error: code ?? (e as Error).message };
    }

    const holder = await readHolder(path, probe);
    if (holder === "gone") continue; // removed meanwhile: claim again
    if (holder === "unreadable") {
      const done = await replace(null, "gone");
      if (done) return done;
      continue;
    }
    if (holder === "leave") return { kind: "unlocked", why: "taken" };
    if (holder.pid === process.pid || !probe.alive(holder.pid)) {
      // Its process ended (a crash, a hard kill, a reboot) or the pid is ours now: stale.
      const done = await replace(holder, "gone");
      if (done) return done;
      continue;
    }
    if (!options.handOff) return { kind: "unlocked", why: "taken", holder };
    if (holder.state === "starting" || holder.port === null) {
      // A live start binds its port within a moment of its claim and answers on it from then on. A lock without a port
      // for long, or whose port does not answer twice in a row, is a start that died (its pid taken by another process
      // since) or is frozen: it would otherwise hold every start off until that process ends.
      if (probed.instance !== holder.instance) probed = { instance: holder.instance, at: -Infinity, misses: 0 };
      let stale = false;
      if (holder.port === null) stale = lockAge(path) > PORTLESS_STALE_MS;
      else if (performance.now() - probed.at >= STARTING_PROBE_MS) {
        probed.at = performance.now();
        probed.misses = (await probe.answers(holder.port, holder.instance)) ? 0 : probed.misses + 1;
        stale = probed.misses >= 2;
      }
      if (stale) {
        const done = await replace(holder, "unreachable");
        if (done) return done;
        continue;
      }
      if (performance.now() > startDeadline) return { kind: "stuck", holder };
      if (!waitedSaid) options.onWait?.(holder);
      waitedSaid = true;
      await probe.sleep(pollMs);
      continue;
    }
    const health = await probe.answers(holder.port, holder.instance);
    if (!health) {
      // The pid runs (another program got it after a reboot), or the process is frozen (a machine asleep, a debugger),
      // but nothing answers as CodeCivitas on the port, or another CodeCivitas does (it names another instance).
      const done = await replace(holder, "unreachable");
      if (done) return done;
      continue;
    }
    const slow = () => options.onSlowAnswer?.(holder);
    const answer = await ask(dir, key, holder, { instance: holder.instance, browser: options.browser }, probe, options.askWaitMs ?? ASK_WAIT_MS, pollMs, slow);
    if (answer) return { kind: "shown", holder, answer };
    if (readRecord(path)?.instance !== holder.instance) continue; // it went (or changed) while asked
    // The holder itself answers on its port: slow, not gone. Replacing it would run two.
    if (health === "confirmed" && probe.alive(holder.pid)) return { kind: "busy", holder };
    // Alive, a CodeCivitas on the port, but it does not answer: not the one that wrote the lock (an older version on
    // the same port, a pid that came back), or hung. Taking over never leaves the user without a start. A holder that
    // ended while asked is simply gone.
    const done = await replace(holder, probe.alive(holder.pid) ? "silent" : "gone");
    if (done) return done;
  }
  return { kind: "unlocked", why: "taken" };
}

/**
 * Takes a stale lock over in one step, under the takeover mutex `<key>.takeover`: when the lock is still the stale one
 * (`instance`; null: still unreadable), it is removed and this start's lock created. Without the mutex two starts that
 * both judged the same lock stale could each remove what the other just created, and both would run. A mutex left by a
 * process that died inside the step (microseconds) is removed when older than `MUTEX_STALE_MS`.
 */
function takeOver(dir: string, key: string, instance: string | null, record: LockRecord): "held" | "changed" | "busy" | "unwritable" {
  const path = join(dir, `${key}.json`);
  const mutex = join(dir, `${key}.takeover`);
  const got = takeMutex(mutex);
  if (got !== "taken") return got;
  try {
    const current = readRecord(path);
    if (instance !== null ? current?.instance !== instance : current !== null) return "changed";
    if (!remove(path)) return "unwritable";
    try {
      writeFileSync(path, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      return "held";
    } catch (e) {
      // A plain claim came between (it needs no mutex: the file was free): that start holds it now.
      return (e as NodeJS.ErrnoException).code === "EEXIST" ? "changed" : "unwritable";
    }
  } finally {
    remove(mutex);
  }
}

function takeMutex(mutex: string): "taken" | "busy" | "unwritable" {
  try {
    writeFileSync(mutex, String(process.pid), { flag: "wx", mode: 0o600 });
    return "taken";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") return "unwritable";
    if (lockAge(mutex) > MUTEX_STALE_MS) remove(mutex);
    return "busy";
  }
}

/** How long ago a file was last written (ms); 0 when it cannot be read. */
function lockAge(path: string): number {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

/** The lock this process holds. */
export class HeldLock {
  private timer: NodeJS.Timeout | null = null;
  private released = false;

  constructor(
    readonly dir: string,
    readonly key: string,
    private record: LockRecord,
    /** A launch URL may go into an answer file (`addressMayBeWritten`). */
    private readonly mayGiveAddress = addressMayBeWritten(dir),
  ) {}

  get path(): string {
    return join(this.dir, `${this.key}.json`);
  }

  get instance(): string {
    return this.record.instance;
  }

  /** Whether the lock file is still this one (not released, not taken over by a start that judged it stale). */
  get ours(): boolean {
    return !this.released && readRecord(this.path)?.instance === this.record.instance;
  }

  /**
   * Writes the port (when bound) or the state; replaces the file in one step, so a reader never sees half of it. Never
   * throws: a lock that cannot be written (a virus scanner holding the file) only makes a second start wait or take
   * over, and is no reason to end this one.
   */
  update(patch: Partial<Pick<LockRecord, "port" | "state" | "folder">>): void {
    if (this.released) return;
    this.record = { ...this.record, ...patch };
    if (this.record.folder !== undefined && !cleanText(this.record.folder, SHOW_PATH_MAX)) delete this.record.folder;
    if (!this.ours) return; // taken over meanwhile (see `acquireLock`)
    const text = JSON.stringify(this.record, null, 2) + "\n";
    try {
      writeAtomic(this.path, text);
    } catch {
      try {
        // In place: a reader that sees it half written reads again.
        writeFileSync(this.path, text, { mode: 0o600 });
      } catch {
        // Left as it was.
      }
    }
  }

  /** Ready: writes the port and answers asks from now on, until `release`. */
  serve(port: number, handler: AskHandler): void {
    this.update({ port, state: "ready" });
    if (this.timer || this.released) return;
    this.timer = setInterval(() => this.answerAsks(port, handler), SERVE_POLL_MS);
    this.timer.unref();
  }

  /** Removes the lock (when it is still ours) and stops answering. Synchronous, for the `exit` event. */
  release(): void {
    if (this.released) return;
    this.released = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // Under the takeover mutex, so that a start taking the lock over this moment never loses its fresh one; a mutex
    // that stays busy is not waited for long: the release goes on without it.
    const mutex = join(this.dir, `${this.key}.takeover`);
    let got = false;
    for (let i = 0; i < 20 && !got; i++) {
      const outcome = takeMutex(mutex);
      if (outcome === "unwritable") break;
      got = outcome === "taken";
      if (!got) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    removeLock(this.path, this.record.instance);
    if (got) remove(mutex);
  }

  private answerAsks(port: number, handler: AskHandler): void {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    const now = Date.now();
    for (const name of names) {
      if (!name.startsWith(`${this.key}.`)) continue;
      const file = join(this.dir, name);
      const asked = /^(.+)\.ask-([A-Za-z0-9_-]+)\.json$/.exec(name);
      if (!asked || asked[1] !== this.key) {
        // Leftovers of this key: answers nobody collected, files of a writer that died.
        if (/\.(answer|tmp)-[A-Za-z0-9_-]+(\.json)?$/.test(name)) removeIfOlder(file, now - LEFTOVER_MS);
        continue;
      }
      const ask = readAsk(file);
      if (!ask || ask.instance !== this.record.instance) {
        // For a holder before this one: its asker gives up by itself; removed only when old.
        removeIfOlder(file, now - LEFTOVER_MS);
        continue;
      }
      remove(file);
      if (!writtenByUs(ask.stat)) continue;
      const mayGiveAddress = this.mayGiveAddress;
      const answerFile = join(this.dir, `${this.key}.answer-${asked[2]}.json`);
      const write = (reply: AskReply) => {
        if (this.released) return;
        const launchUrl = mayGiveAddress ? reply.launchUrl : undefined;
        const answer: Answer = { instance: this.record.instance, port, opened: reply.opened, ...(launchUrl ? { launchUrl } : {}), ...(reply.jump ? { jump: reply.jump } : {}) };
        try {
          writeAtomic(answerFile, JSON.stringify(answer) + "\n");
        } catch {
          // The asker takes the silence as an answer it does not get, and says so.
        }
      };
      let reply: AskReply | Promise<AskReply>;
      try {
        reply = handler({ instance: ask.instance, browser: ask.browser, ...(ask.show ? { show: ask.show } : {}) }, mayGiveAddress);
      } catch {
        continue;
      }
      // A `show` answers once the window flew; the next asks are not held up meanwhile.
      if (reply instanceof Promise) reply.then(write, () => {});
      else write(reply);
    }
  }
}

// --- files ------------------------------------------------------------------------------------------

function readRecord(path: string): LockRecord | null {
  try {
    const r = JSON.parse(readFileSync(path, "utf8")) as Partial<LockRecord>;
    if (r.lock !== LOCK_FORMAT || typeof r.pid !== "number" || typeof r.instance !== "string") return null;
    if (r.port !== null && typeof r.port !== "number") return null;
    if (r.state !== "starting" && r.state !== "ready") return null;
    if (r.role !== "window" && r.role !== "agent") return null;
    // A folder that is no clean path is left out: the lock still counts, `show` only does not find it by its folder.
    if (r.folder !== undefined && !cleanText(r.folder, SHOW_PATH_MAX)) delete r.folder;
    return r as LockRecord;
  } catch {
    return null;
  }
}

/**
 * The holder of a lock file that exists: its record; `gone` when it was removed meanwhile; `unreadable` when it stays
 * half written (a start that died while writing it); `leave` for a file of another format, or one this user may not
 * read (written by another user, as with `sudo`), which is left alone.
 */
async function readHolder(path: string, probe: LockProbe): Promise<LockRecord | "gone" | "unreadable" | "leave"> {
  for (let i = 0; ; i++) {
    let text: string;
    let mtimeMs: number;
    try {
      mtimeMs = statSync(path).mtimeMs;
      text = readFileSync(path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return "gone";
      // Held for a moment (a scanner on Windows), or not ours to read.
      if (i >= 20) return "leave";
      await probe.sleep(50);
      continue;
    }
    const record = readRecord(path);
    if (record) return record;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // half written, or empty
    }
    if (parsed !== null && typeof parsed === "object" && (parsed as { lock?: unknown }).lock !== LOCK_FORMAT) return "leave";
    if (Date.now() - mtimeMs > UNREADABLE_STALE_MS || i >= 120) return "unreadable";
    await probe.sleep(50);
  }
}

/**
 * Removes the lock when it is (still) the one of `instance`; `null`: whatever it holds (it cannot be read). False only
 * when it should go and stays (a folder that cannot be written).
 */
function removeLock(path: string, instance: string | null): boolean {
  if (instance !== null && readRecord(path)?.instance !== instance) return true;
  return remove(path);
}

function remove(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
}

function removeIfOlder(path: string, before: number): void {
  try {
    if (statSync(path).mtimeMs < before) unlinkSync(path);
  } catch {
    // gone already
  }
}

/** Writes beside the target and renames over it; on Windows a reader holding the file open may delay the rename. */
function writeAtomic(path: string, text: string): void {
  const tmp = `${path.replace(/\.json$/, "")}.tmp-${randomBytes(6).toString("base64url")}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, path);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 20 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) {
        remove(tmp);
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

/** The longest ask file read: a path of `SHOW_PATH_MAX` and the rest, with room for escapes. */
const ASK_BYTES = 64 * 1024;

function readAsk(file: string): (Ask & { stat: { uid: number } }) | null {
  try {
    const stat = statSync(file);
    if (stat.size > ASK_BYTES) return null;
    const a = JSON.parse(readFileSync(file, "utf8")) as Partial<Ask>;
    if (typeof a.instance !== "string" || typeof a.browser !== "boolean") return null;
    if (a.show === undefined) return { instance: a.instance, browser: a.browser, stat };
    // A place that is not clean is no ask at all: nothing is opened or shown for it.
    const show = showPlaceOf(a.show);
    return show ? { instance: a.instance, browser: a.browser, show, stat } : null;
  } catch {
    return null;
  }
}

/** A place of a `show` ask as written by another process: an absolute path and a line number, or null. */
export function showPlaceOf(raw: unknown): ShowPlace | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { path, line } = raw as { path?: unknown; line?: unknown };
  if (typeof path !== "string" || !cleanText(path, SHOW_PATH_MAX)) return null;
  if (!posix.isAbsolute(path) && !win32.isAbsolute(path)) return null;
  if (line === undefined) return { path };
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1 || line > SHOW_LINE_MAX) return null;
  return { path, line };
}

/** A string of 1 to `max` characters without control characters (also C1, line and paragraph separators). */
function cleanText(text: unknown, max: number): text is string {
  // eslint-disable-next-line no-control-regex
  return typeof text === "string" && text.length > 0 && text.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text);
}

/** On Linux and macOS: the file belongs to the user of this process. Windows has no uid; the home's rights decide. */
function writtenByUs(stat: { uid: number }): boolean {
  return typeof process.getuid !== "function" || stat.uid === process.getuid();
}

/**
 * Whether a launch URL may go into an answer file in `dir`. On Linux and macOS the files are the user's alone (0600,
 * and asks of other users are not answered). On Windows only inside the user's profile, which only the user (and
 * administrators) may read; a home set elsewhere (`CODECIVITAS_HOME`, say under C:\, where every signed-in user may
 * write) gets no address in the answer: the asker then points to the address in the holder's terminal.
 */
export function addressMayBeWritten(dir: string, platform: string = process.platform, profile: string = homedir()): boolean {
  if (platform !== "win32") return true;
  // win32 compares without case, as the file system does.
  const inside = win32.relative(win32.resolve(profile), win32.resolve(dir));
  return inside !== "" && !inside.startsWith("..") && !win32.isAbsolute(inside);
}

/** Asks the holder for its window and waits for the answer; null when none comes in time or the holder went. */
async function ask(
  dir: string,
  key: string,
  holder: LockRecord,
  question: Ask,
  probe: LockProbe,
  waitMs: number,
  pollMs: number,
  onSlow: () => void,
): Promise<Answer | null> {
  const id = randomBytes(9).toString("base64url");
  const askFile = join(dir, `${key}.ask-${id}.json`);
  const answerFile = join(dir, `${key}.answer-${id}.json`);
  try {
    writeFileSync(askFile, JSON.stringify(question) + "\n", { flag: "wx", mode: 0o600 });
  } catch {
    return null;
  }
  const started = performance.now();
  const deadline = started + waitMs;
  let slowSaid = false;
  try {
    while (performance.now() < deadline) {
      await probe.sleep(pollMs);
      const answer = readAnswer(answerFile, holder);
      if (answer) return answer;
      if (!probe.alive(holder.pid)) return null;
      if (!slowSaid && performance.now() - started >= 1000) {
        slowSaid = true;
        onSlow();
      }
    }
    return null;
  } finally {
    remove(askFile);
    remove(answerFile);
  }
}

function readAnswer(file: string, holder: LockRecord): Answer | null {
  let a: Partial<Answer>;
  try {
    a = JSON.parse(readFileSync(file, "utf8")) as Partial<Answer>;
  } catch {
    return null;
  }
  if (a.instance !== holder.instance || a.port !== holder.port || typeof a.opened !== "boolean") return null;
  // Only an address of the holder's own window is passed on.
  const launch = typeof a.launchUrl === "string" && a.launchUrl.startsWith(`http://localhost:${a.port}/?launch=`) ? a.launchUrl : undefined;
  const jump = a.jump !== undefined ? jumpAnswerOf(a.jump) : undefined;
  return { instance: a.instance, port: a.port, opened: a.opened, ...(launch ? { launchUrl: launch } : {}), ...(jump ? { jump } : {}) };
}

const JUMP_STATUSES: readonly JumpAnswer["status"][] = ["refused", "outside", "no-city", "unknown-file", "no-type", "shown"];
const JUMP_HOWS: readonly NonNullable<JumpAnswer["how"]>[] = ["member", "type", "nearest", "file"];
const JUMP_WINDOWS: readonly NonNullable<JumpAnswer["window"]>[] = ["flown", "opening", "timeout", "rejected"];

/**
 * The answer to a `show` as the asker prints it: known statuses and fields only, names of bounded length without
 * control characters (the terminal shows them), numbers in range; null when the status is unknown.
 */
export function jumpAnswerOf(raw: unknown): JumpAnswer | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const j = raw as Record<string, unknown>;
  if (!JUMP_STATUSES.includes(j.status as JumpAnswer["status"])) return undefined;
  const out: JumpAnswer = { status: j.status as JumpAnswer["status"] };
  for (const key of ["file", "type", "member", "reason"] as const) {
    const text = j[key];
    if (cleanText(text, 1000)) out[key] = text;
  }
  if (typeof j.line === "number" && Number.isInteger(j.line) && j.line >= 1 && j.line <= SHOW_LINE_MAX) out.line = j.line;
  if (JUMP_HOWS.includes(j.how as NonNullable<JumpAnswer["how"]>)) out.how = j.how as NonNullable<JumpAnswer["how"]>;
  if (JUMP_WINDOWS.includes(j.window as NonNullable<JumpAnswer["window"]>)) out.window = j.window as NonNullable<JumpAnswer["window"]>;
  if (typeof j.durationMs === "number" && Number.isFinite(j.durationMs) && j.durationMs >= 0 && j.durationMs < 600_000) out.durationMs = Math.round(j.durationMs);
  return out;
}

// --- codecivitas show ---------------------------------------------------------------------------------

/** A lock of `<home>/running` and its record. */
export interface RunningLock {
  key: string;
  record: LockRecord;
}

/** The locks in `dir` whose process runs (of any format this version reads). */
export function runningLocks(dir: string, probe: Pick<LockProbe, "alive"> = defaultProbe): RunningLock[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: RunningLock[] = [];
  for (const name of names) {
    // `<key>.json` only: asks, answers and temporary files carry a second dot-part.
    const m = /^([A-Za-z0-9._-]+)\.json$/.exec(name);
    if (!m || /\.(ask|answer)-/.test(name)) continue;
    const record = readRecord(join(dir, name));
    if (!record || record.pid === process.pid || !probe.alive(record.pid)) continue;
    out.push({ key: m[1]!, record });
  }
  return out;
}

/** The record of the lock `key` as it is now; null when it is gone or cannot be read. */
export function lockRecordOf(dir: string, key: string): LockRecord | null {
  return readRecord(join(dir, `${key}.json`));
}

/** Asks the holder of `key` to show a place of the editor; its answer, or null when none came in time. */
export function askToShow(dir: string, key: string, holder: LockRecord, place: ShowPlace, browser: boolean, options: { probe?: LockProbe; waitMs?: number; pollMs?: number } = {}): Promise<Answer | null> {
  const probe = options.probe ?? defaultProbe;
  const show = showPlaceOf(place);
  if (!show) return Promise.resolve(null);
  return ask(dir, key, holder, { instance: holder.instance, browser, show }, probe, options.waitMs ?? SHOW_WAIT_MS, options.pollMs ?? POLL_MS, () => {});
}

/** How long `show` waits for the answer: the window flies first (the server waits up to 4 s for it to confirm). */
const SHOW_WAIT_MS = 9_000;
