import { spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireLock,
  addressMayBeWritten,
  defaultProbe,
  lockKey,
  type AcquireOptions,
  type Acquired,
  type HeldLock,
  type LockProbe,
} from "../src/lock.js";

let dir: string;
const children: ChildProcess[] = [];
const held: HeldLock[] = [];

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "cc-lock-")), "running");
});

afterEach(() => {
  for (const l of held.splice(0)) l.release();
  for (const c of children.splice(0)) c.kill();
  rmSync(join(dir, ".."), { recursive: true, force: true });
});

/** A real process that lives until it is killed. */
function liveProcess(): ChildProcess {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  children.push(child);
  return child;
}

/** Ends a process the hard way (SIGKILL; TerminateProcess on Windows) and waits until it is gone. */
async function killHard(child: ChildProcess): Promise<void> {
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGKILL");
  await gone;
}

/** The probe of the machine, with a port check that says what the test needs. */
function probe(answers: (port: number) => boolean = () => true): LockProbe {
  return { alive: defaultProbe.alive, answers: async (port) => answers(port), sleep: defaultProbe.sleep };
}

function options(over: Partial<AcquireOptions> = {}): AcquireOptions {
  return { dir, key: "Shop-0123456789ab", role: "window", version: "9.9.9", handOff: true, browser: true, probe: probe(), mayGiveAddress: true, pollMs: 20, askWaitMs: 400, startWaitMs: 2000, ...over };
}

function hold(result: Acquired): HeldLock {
  if (result.kind !== "held") throw new Error(`expected held, got ${result.kind}`);
  held.push(result.lock);
  return result.lock;
}

const lockFile = () => join(dir, "Shop-0123456789ab.json");
const record = () => JSON.parse(readFileSync(lockFile(), "utf8")) as Record<string, unknown>;

describe("the lock of a solution", () => {
  it("is claimed when free: pid, state, role and instance, never a token; release removes it", async () => {
    const lock = hold(await acquireLock(options()));
    const r = record();
    expect(r).toMatchObject({ lock: 1, pid: process.pid, port: null, state: "starting", role: "window", version: "9.9.9" });
    expect(typeof r.instance).toBe("string");
    expect(Object.keys(r).sort()).toEqual(["instance", "lock", "pid", "port", "role", "startedAt", "state", "version"]);
    lock.update({ port: 4791 });
    expect(record()).toMatchObject({ port: 4791, state: "starting" });
    lock.release();
    expect(readdirSync(dir)).toEqual([]);
  });

  it("hands a second start over to the running window, which opens the browser or gives a one-time address", async () => {
    const holderProcess = liveProcess();
    const lock = hold(await acquireLock(options({ pid: holderProcess.pid! })));
    const asks: boolean[] = [];
    lock.serve(4791, (ask) => {
      asks.push(ask.browser);
      return ask.browser ? { opened: true } : { opened: false, launchUrl: "http://localhost:4791/?launch=abc" };
    });

    const first = await acquireLock(options());
    expect(first).toMatchObject({ kind: "shown", holder: { pid: holderProcess.pid, port: 4791, role: "window" }, answer: { port: 4791, opened: true } });
    const second = await acquireLock(options({ browser: false }));
    expect(second).toMatchObject({ kind: "shown", answer: { opened: false, launchUrl: "http://localhost:4791/?launch=abc" } });
    expect(asks).toEqual([true, false]);
    // Asks and answers are gone; the lock stays the holder's.
    expect(readdirSync(dir)).toEqual(["Shop-0123456789ab.json"]);
  });

  it("passes on no address but the holder's own window", async () => {
    const holderProcess = liveProcess();
    const lock = hold(await acquireLock(options({ pid: holderProcess.pid! })));
    lock.serve(4791, () => ({ opened: false, launchUrl: "https://elsewhere.example/?launch=abc" }));
    const result = await acquireLock(options({ browser: false }));
    expect(result.kind).toBe("shown");
    if (result.kind === "shown") expect(result.answer.launchUrl).toBeUndefined();
  });

  it("takes over the lock of a process that was killed hard", async () => {
    const victim = liveProcess();
    hold(await acquireLock(options({ pid: victim.pid! }))).serve(4791, () => ({ opened: true }));
    held.length = 0; // its owner dies without releasing
    await killHard(victim);
    const result = await acquireLock(options());
    expect(result).toMatchObject({ kind: "held", replaced: { why: "gone", holder: { pid: victim.pid } } });
    hold(result);
    expect(record()).toMatchObject({ pid: process.pid });
  });

  it("takes over when the pid runs but nothing answers as CodeCivitas on the port (a pid that came back)", async () => {
    const stranger = liveProcess();
    mkdirSync(dir, { recursive: true });
    writeFileSync(lockFile(), JSON.stringify({ lock: 1, pid: stranger.pid, port: 4792, state: "ready", role: "window", instance: "old", startedAt: "2026-01-01T00:00:00Z", version: "0.1.0" }));
    const result = await acquireLock(options({ probe: probe(() => false) }));
    expect(result).toMatchObject({ kind: "held", replaced: { why: "unreachable" } });
    hold(result);
  });

  it("takes over a CodeCivitas that runs and answers /health but not the ask, and says so", async () => {
    const stranger = liveProcess();
    hold(await acquireLock(options({ pid: stranger.pid!, state: "ready", port: 4793 })));
    held.length = 0; // never serves
    const started = Date.now();
    let slow = 0;
    const result = await acquireLock(options({ askWaitMs: 1300, onSlowAnswer: () => slow++ }));
    expect(result).toMatchObject({ kind: "held", replaced: { why: "silent", holder: { pid: stranger.pid } } });
    hold(result);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1250);
    expect(slow).toBe(1);
    expect(readdirSync(dir)).toEqual(["Shop-0123456789ab.json"]);
  });

  it("takes over at once when another CodeCivitas answers on the holder's port, without asking", async () => {
    const stranger = liveProcess();
    hold(await acquireLock(options({ pid: stranger.pid!, state: "ready", port: 4795 })));
    held.length = 0; // never serves
    const started = Date.now();
    const foreign: LockProbe = { ...probe(), answers: async (_port, instance) => (instance === undefined ? true : false) };
    const result = await acquireLock(options({ askWaitMs: 5000, probe: foreign }));
    expect(result).toMatchObject({ kind: "held", replaced: { why: "unreachable", holder: { pid: stranger.pid } } });
    hold(result);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("does not replace a holder that answers as itself but not the ask: it is slow, not gone", async () => {
    const stranger = liveProcess();
    const lock = hold(await acquireLock(options({ pid: stranger.pid!, state: "ready", port: 4796, instance: "slow-holder" })));
    held.length = 0; // never serves
    expect(lock.instance).toBe("slow-holder");
    const confirmed: LockProbe = { ...probe(), answers: async (_port, instance) => (instance === "slow-holder" ? "confirmed" : false) };
    const result = await acquireLock(options({ askWaitMs: 300, probe: confirmed }));
    expect(result).toMatchObject({ kind: "busy", holder: { pid: stranger.pid, instance: "slow-holder" } });
    expect(record()).toMatchObject({ instance: "slow-holder" });
  });

  it("waits for a holder that is still starting, then asks it", async () => {
    const holderProcess = liveProcess();
    const lock = hold(await acquireLock(options({ pid: holderProcess.pid! })));
    let waits = 0;
    setTimeout(() => lock.serve(4794, () => ({ opened: true })), 300);
    const result = await acquireLock(options({ onWait: () => waits++ }));
    expect(result).toMatchObject({ kind: "shown", answer: { port: 4794 } });
    expect(waits).toBe(1);
  });

  it("gives up on a holder that stays starting, and never on one that died while starting", async () => {
    const slow = liveProcess();
    hold(await acquireLock(options({ pid: slow.pid! })));
    expect(await acquireLock(options({ startWaitMs: 300 }))).toMatchObject({ kind: "stuck", holder: { pid: slow.pid } });

    held.length = 0;
    setTimeout(() => void killHard(slow), 200);
    const result = await acquireLock(options({ startWaitMs: 5000 }));
    expect(result).toMatchObject({ kind: "held", replaced: { why: "gone" } });
    hold(result);
  });

  it("lets exactly one of three starts at the same moment claim; the others get its window once it is ready", async () => {
    // Three starts as three processes (their pids in the lock): the losers see a live holder that is still starting.
    const starts = [liveProcess(), liveProcess(), liveProcess()].map((p) => acquireLock(options({ pid: p.pid! })));
    const lock = hold(await Promise.race(starts));
    lock.serve(4795, () => ({ opened: true }));
    const results = await Promise.all(starts);
    expect(results.filter((r) => r.kind === "held")).toHaveLength(1);
    expect(results.filter((r) => r.kind === "shown")).toHaveLength(2);
    for (const r of results) if (r.kind === "shown") expect(r.answer.port).toBe(4795);
  });

  it("without hand-off (--new-window, an agent's server) only claims when free", async () => {
    const other = liveProcess();
    hold(await acquireLock(options({ pid: other.pid!, state: "ready", port: 4796 })));
    expect(await acquireLock(options({ handOff: false }))).toMatchObject({ kind: "unlocked", why: "taken", holder: { pid: other.pid } });
  });

  it("removes a lock that stays half written, and waits for one that is being written", async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(lockFile(), "");
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(lockFile(), old, old);
    hold(await acquireLock(options()));
    expect(record()).toMatchObject({ pid: process.pid });
    held.splice(0).forEach((l) => l.release());

    const writer = liveProcess();
    writeFileSync(lockFile(), '{"lock": 1, "pid": ');
    setTimeout(
      () => writeFileSync(lockFile(), JSON.stringify({ lock: 1, pid: writer.pid, port: null, state: "starting", role: "window", instance: "w", startedAt: "", version: "" })),
      150,
    );
    expect(await acquireLock(options({ startWaitMs: 300 }))).toMatchObject({ kind: "stuck", holder: { pid: writer.pid } });
  });

  it("leaves a lock of another format alone and runs without one", async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(lockFile(), JSON.stringify({ lock: 2, pid: 1 }));
    expect(await acquireLock(options())).toMatchObject({ kind: "unlocked", why: "taken" });
    expect(JSON.parse(readFileSync(lockFile(), "utf8"))).toEqual({ lock: 2, pid: 1 });
  });

  it("runs without a lock when the folder cannot be made", async () => {
    const file = join(dir, "..", "not-a-folder");
    writeFileSync(file, "x");
    expect(await acquireLock(options({ dir: join(file, "running") }))).toMatchObject({ kind: "unlocked", why: "unwritable" });
  });

  it("removes only its own lock, and answers only asks for its own instance", async () => {
    const lock = hold(await acquireLock(options()));
    // Taken over meanwhile (the owner was thought hung): its release leaves the new lock alone.
    const theirs = { lock: 1, pid: 1, port: 4797, state: "ready", role: "window", instance: "theirs", startedAt: "", version: "" };
    writeFileSync(lockFile(), JSON.stringify(theirs));
    lock.update({ port: 4791 });
    lock.release();
    expect(record()).toEqual(theirs);
    rmSync(lockFile());

    const holderProcess = liveProcess();
    const mine = hold(await acquireLock(options({ pid: holderProcess.pid! })));
    let answered = 0;
    mine.serve(4791, () => (answered++, { opened: true }));
    writeFileSync(join(dir, "Shop-0123456789ab.ask-stale.json"), JSON.stringify({ instance: "someone-before", browser: true }));
    await new Promise((r) => setTimeout(r, 600));
    expect(answered).toBe(0);
    expect(readdirSync(dir)).toContain("Shop-0123456789ab.ask-stale.json");
  });

  it("gives no address where the answer file may be read by others", async () => {
    const holderProcess = liveProcess();
    const lock = hold(await acquireLock(options({ pid: holderProcess.pid!, mayGiveAddress: false })));
    const allowed: boolean[] = [];
    lock.serve(4791, (_, may) => (allowed.push(may), { opened: false, launchUrl: "http://localhost:4791/?launch=abc" }));
    const result = await acquireLock(options({ browser: false }));
    expect(result).toMatchObject({ kind: "shown", answer: { opened: false } });
    if (result.kind === "shown") expect(result.answer.launchUrl).toBeUndefined();
    expect(allowed).toEqual([false]);

    expect(addressMayBeWritten("C:\\Users\\Pat\\.codecivitas\\running", "win32", "C:\\Users\\Pat")).toBe(true);
    expect(addressMayBeWritten("c:\\users\\pat\\.codecivitas\\running", "win32", "C:\\Users\\Pat")).toBe(true);
    expect(addressMayBeWritten("D:\\cc-home\\running", "win32", "C:\\Users\\Pat")).toBe(false);
    expect(addressMayBeWritten("C:\\Users\\Patrick\\running", "win32", "C:\\Users\\Pat")).toBe(false);
    expect(addressMayBeWritten("/srv/cc/running", "linux", "/home/pat")).toBe(true);
  });

  it("takes over a start that never bound its port, and one whose port stays silent while it starts", async () => {
    // A start killed before it bound its port, whose pid another process has since.
    const stranger = liveProcess();
    mkdirSync(dir, { recursive: true });
    writeFileSync(lockFile(), JSON.stringify({ lock: 1, pid: stranger.pid, port: null, state: "starting", role: "window", instance: "dead", startedAt: "", version: "" }));
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(lockFile(), old, old);
    let result = await acquireLock(options({ startWaitMs: 5000 }));
    expect(result).toMatchObject({ kind: "held", replaced: { why: "unreachable", holder: { instance: "dead" } } });
    hold(result).release();

    // With a port that does not answer (twice, a second apart): taken over before the start wait ends.
    writeFileSync(lockFile(), JSON.stringify({ lock: 1, pid: stranger.pid, port: 4798, state: "starting", role: "window", instance: "frozen", startedAt: "", version: "" }));
    const started = performance.now();
    result = await acquireLock(options({ startWaitMs: 10_000, probe: probe(() => false) }));
    expect(result).toMatchObject({ kind: "held", replaced: { why: "unreachable", holder: { instance: "frozen" } } });
    hold(result);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("keeps waiting for a start that answers on its port, up to the start wait", async () => {
    const slow = liveProcess();
    hold(await acquireLock(options({ pid: slow.pid!, port: 4799 })));
    expect(await acquireLock(options({ startWaitMs: 1500 }))).toMatchObject({ kind: "stuck", holder: { pid: slow.pid } });
  });

  it("never lets two takeovers of the same stale lock both win", async () => {
    // A takeover in progress (its mutex) makes another start wait a round instead of removing what it creates.
    const victim = liveProcess();
    hold(await acquireLock(options({ pid: victim.pid! })));
    held.length = 0;
    await killHard(victim);
    writeFileSync(join(dir, "Shop-0123456789ab.takeover"), "1");
    let settled = false;
    const result = acquireLock(options()).finally(() => (settled = true));
    await new Promise((r) => setTimeout(r, 200));
    expect(settled).toBe(false);
    rmSync(join(dir, "Shop-0123456789ab.takeover"));
    expect(await result).toMatchObject({ kind: "held", replaced: { why: "gone" } });
    hold(await result);

    // A mutex left by a process that died inside the step is cleared once old.
    const holder = held.splice(0)[0]!;
    holder.release();
    const dead = liveProcess();
    hold(await acquireLock(options({ pid: dead.pid! })));
    held.length = 0;
    await killHard(dead);
    writeFileSync(join(dir, "Shop-0123456789ab.takeover"), "1");
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(join(dir, "Shop-0123456789ab.takeover"), old, old);
    hold(await acquireLock(options()));
  });
});

const built = fileURLToPath(new URL("../build/lock.js", import.meta.url));

describe.skipIf(!existsSync(built))("takeovers by several processes at once (after tsc -b)", () => {
  it("leaves exactly one holder of a stale lock, round after round", async () => {
    const script = join(dir, "..", "start.mjs");
    writeFileSync(
      script,
      [
        `import { acquireLock } from ${JSON.stringify(pathToFileURL(built).href)};`,
        "const [dir, at] = process.argv.slice(2);",
        "while (Date.now() < Number(at)) {}",
        `const r = await acquireLock({ dir, key: "Shop-0123456789ab", role: "window", version: "t", handOff: true, browser: false, pollMs: 20, askWaitMs: 300, startWaitMs: 1200 });`,
        "process.stdout.write(r.kind);",
        // The holder holds until the test lets go (its stdin ends): a start that comes late under load must find it.
        "if (r.kind === 'held') process.stdin.on('data', () => {}).on('end', () => r.lock.release());",
        "else process.stdin.destroy();",
      ].join("\n"),
    );
    for (let round = 0; round < 4; round++) {
      // The stale lock: its process was killed.
      const victim = liveProcess();
      mkdirSync(dir, { recursive: true });
      writeFileSync(lockFile(), JSON.stringify({ lock: 1, pid: victim.pid, port: 4791, state: "ready", role: "window", instance: `stale-${round}`, startedAt: "", version: "" }));
      await killHard(victim);
      const at = Date.now() + 700;
      const starts = Array.from({ length: 5 }, () => spawn(process.execPath, [script, dir, String(at)], { stdio: ["pipe", "pipe", "inherit"] }));
      // Each start's result as soon as it is printed; the holder goes on running until the end of the round.
      const outs = await Promise.all(
        starts.map((child) => new Promise<string>((r) => {
          let out = "";
          child.stdout!.on("data", (d) => (out += d));
          child.stdout!.on("data", () => r(out));
          child.on("exit", () => r(out));
        })),
      );
      expect(outs.filter((o) => o === "held"), `round ${round}: ${outs.join(", ")}`).toHaveLength(1);
      await Promise.all(starts.map((child) => new Promise((r) => (child.exitCode !== null ? r(null) : (child.on("exit", r), child.stdin!.end())))));
      expect(existsSync(lockFile())).toBe(false);
    }
  }, 60_000);
});

describe("lockKey", () => {
  it("names the file and hashes its full path", () => {
    expect(lockKey("Shop.sln")).toMatch(/^Shop-[0-9a-f]{12}$/);
    expect(lockKey("Shop.slnx")).toMatch(/^Shop-[0-9a-f]{12}$/);
    // A solution filter: a start of its own, apart from the solution it filters.
    expect(lockKey("Shop.slnf")).toMatch(/^Shop-[0-9a-f]{12}$/);
    expect(lockKey("Shop.slnf")).not.toBe(lockKey("Shop.sln"));
    expect(lockKey("Shop-1a.model.json")).toMatch(/^Shop-1a-[0-9a-f]{12}$/);
    expect(lockKey("My Shop (old).sln")).toMatch(/^My_Shop__old_-[0-9a-f]{12}$/);
  });

  it("is the same for the same file however it is written, and differs for another", () => {
    const folder = mkdtempSync(join(tmpdir(), "cc-key-"));
    try {
      const sln = join(folder, "Shop.sln");
      writeFileSync(sln, "");
      expect(lockKey(sln)).toBe(lockKey(join(folder, ".", "x", "..", "Shop.sln")));
      if (process.platform === "win32") expect(lockKey(sln.toUpperCase())).toBe(lockKey(sln));
      expect(lockKey(join(folder, "Other.sln"))).not.toBe(lockKey(sln));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("the default probe", () => {
  let server: Server | null = null;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  async function serve(body: string, status = 200): Promise<number> {
    server = createServer((_, res) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body);
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    return (server.address() as AddressInfo).port;
  }

  it("knows this process alive and a killed one gone", async () => {
    expect(defaultProbe.alive(process.pid)).toBe(true);
    const child = liveProcess();
    expect(defaultProbe.alive(child.pid!)).toBe(true);
    await killHard(child);
    expect(defaultProbe.alive(child.pid!)).toBe(false);
    expect(defaultProbe.alive(0)).toBe(false);
    expect(defaultProbe.alive(-5)).toBe(false);
  });

  it("tells the holder from another CodeCivitas by the instance /health names", async () => {
    const port = await serve('{"ok":true,"app":"codecivitas","instance":"abc"}');
    expect(await defaultProbe.answers(port, "abc")).toBe("confirmed");
    expect(await defaultProbe.answers(port, "other")).toBe(false);
    expect(await defaultProbe.answers(port)).toBe(true);
    server!.close();
    // An older CodeCivitas names none: it answers, as before.
    expect(await defaultProbe.answers(await serve('{"ok":true}'), "abc")).toBe(true);
  });

  it("takes only a /health that says ok as CodeCivitas", async () => {
    expect(await defaultProbe.answers(await serve('{"ok":true}'))).toBe(true);
    server!.close();
    expect(await defaultProbe.answers(await serve('{"ok":true,"protocol":"x"}', 404))).toBe(false);
    server!.close();
    expect(await defaultProbe.answers(await serve("<html>"))).toBe(false);
    const port = (server!.address() as AddressInfo).port;
    await new Promise<void>((r) => server!.close(() => r()));
    server = null;
    expect(await defaultProbe.answers(port)).toBe(false);
  });
});
