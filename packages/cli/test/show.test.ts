/**
 * `codecivitas show <file>[:line]` (`show.ts`, `lock.ts`): the command line, the place as editors hand it over, the
 * choice of the running CodeCivitas by its solution folder, the ask and answer through the lock folder, and what is
 * printed with which exit code. The answer of a real server is tested in `server/test/editor-jump.test.ts`; the whole
 * way through two processes in the example's end-to-end run.
 */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseArgs } from "../src/args.js";
import { acquireLock, defaultProbe, jumpAnswerOf, runningLocks, showPlaceOf, type Ask, type AskReply, type HeldLock, type LockProbe, type LockRecord, type RunningLock } from "../src/lock.js";
import { holdersFor, parsePlace, SHOW_EXIT, showInRunning, showRunText, type ShowRun } from "../src/show.js";

const terminal = { interactive: true };

describe("codecivitas show: the command line", () => {
  it("takes a file with a line, or the line as a word of its own, and --no-browser", () => {
    expect(parseArgs(["show", "src/Cart.cs:42"], terminal)).toEqual({ kind: "show", place: "src/Cart.cs:42", browser: true });
    expect(parseArgs(["show", "C:\\src\\Cart.cs", "42"], terminal)).toEqual({ kind: "show", place: "C:\\src\\Cart.cs", line: "42", browser: true });
    expect(parseArgs(["show", "src/Cart.cs:42", "--no-browser"], terminal)).toMatchObject({ kind: "show", browser: false });
    expect(parseArgs(["show", "src/Cart.cs"], { ...terminal, env: { CODECIVITAS_NO_BROWSER: "1" } })).toMatchObject({ kind: "show", browser: false });
  });

  it("refuses what does not go with it, and says how to open a folder named show", () => {
    expect(parseArgs(["show"], terminal)).toMatchObject({ kind: "error", folder: "show" });
    expect(parseArgs(["show", "a.cs", "1", "2"], terminal)).toMatchObject({ kind: "error", message: expect.stringContaining("quote a path with spaces") });
    expect(parseArgs(["show", "a.cs", "--port", "4831"], terminal)).toMatchObject({ kind: "error", message: expect.stringContaining("--port does not go with") });
    expect(parseArgs(["show", "a.cs", "--sample"], terminal)).toMatchObject({ kind: "error" });
    // A solution or folder named anything else still opens as before.
    expect(parseArgs(["./show"], terminal)).toMatchObject({ kind: "open", target: "./show" });
    expect(parseArgs(["show.sln"], terminal)).toMatchObject({ kind: "open", target: "show.sln" });
  });
});

describe("parsePlace: a place as editors hand it over", () => {
  it("reads a line and a column after the path, also after a drive", () => {
    expect(parsePlace("src/Cart.cs:42", undefined, "linux")).toEqual({ path: "src/Cart.cs", line: 42, whole: "src/Cart.cs:42" });
    expect(parsePlace("C:\\src\\Cart.cs:42:7", undefined, "win32")).toEqual({ path: "C:\\src\\Cart.cs", line: 42, column: 7, whole: "C:\\src\\Cart.cs:42:7" });
    expect(parsePlace("C:\\src\\Cart.cs", undefined, "win32")).toEqual({ path: "C:\\src\\Cart.cs", whole: "C:\\src\\Cart.cs" });
    expect(parsePlace("C:\\src\\Cart.cs(42,7)", undefined, "win32")).toMatchObject({ path: "C:\\src\\Cart.cs", line: 42, column: 7 });
    expect(parsePlace("Cart.cs(42)", undefined, "win32")).toMatchObject({ path: "Cart.cs", line: 42 });
    expect(parsePlace("C:\\Program Files (x86)\\Cart.cs:3", undefined, "win32")).toMatchObject({ path: "C:\\Program Files (x86)\\Cart.cs", line: 3 });
    // A drive and a number is no file with a line.
    expect(parsePlace("C:42", undefined, "win32")).toMatchObject({ path: "C:42" });
  });

  it("takes the line as a word of its own, but not twice", () => {
    expect(parsePlace("src/Cart.cs", "42", "linux")).toMatchObject({ path: "src/Cart.cs", line: 42 });
    expect(parsePlace("src/Cart.cs:41", "42", "linux")).toMatchObject({ error: expect.stringContaining("given twice") });
    expect(parsePlace("src/Cart.cs", "x", "linux")).toMatchObject({ error: expect.stringContaining("no line number") });
  });

  it("reads file URLs, also with the colon of the drive encoded", () => {
    expect(parsePlace("file:///c%3A/src/Cart.cs:42", undefined, "win32")).toMatchObject({ path: "c:\\src\\Cart.cs", line: 42 });
    expect(parsePlace("file:///C:/src/My%20Cart.cs", undefined, "win32")).toMatchObject({ path: "C:\\src\\My Cart.cs" });
    expect(parsePlace("file:///home/u/src/Cart.cs:9", undefined, "linux")).toMatchObject({ path: "/home/u/src/Cart.cs", line: 9 });
    expect(parsePlace("file://server/share/Cart.cs", undefined, "linux")).toMatchObject({ error: expect.any(String) });
  });

  it("drops a pair of quotes and refuses control characters, line 0 and lines beyond any file", () => {
    expect(parsePlace('"C:\\src\\Cart.cs:5"', undefined, "win32")).toMatchObject({ path: "C:\\src\\Cart.cs", line: 5 });
    expect(parsePlace("src/Cart\u001b[2J.cs:5", undefined, "linux")).toMatchObject({ error: expect.any(String) });
    expect(parsePlace("  ", undefined, "linux")).toMatchObject({ error: expect.any(String) });
    expect(parsePlace("src/Cart.cs:0", undefined, "linux")).toMatchObject({ error: expect.stringContaining("from 1") });
    expect(parsePlace("src/Cart.cs:99999999", undefined, "linux")).toMatchObject({ error: expect.stringContaining("from 1") });
  });
});

function lock(key: string, folder: string | undefined, over: Partial<LockRecord> = {}): RunningLock {
  return { key, record: { lock: 1, pid: 1, port: 1, state: "ready", role: "window", instance: key, startedAt: "2026-12-08T10:00:00.000Z", version: "0.2.0", ...(folder !== undefined ? { folder } : {}), ...over } };
}

describe("holdersFor: which running CodeCivitas to ask", () => {
  it("takes those whose solution folder holds the file, the narrowest first", () => {
    const locks = [lock("outer", "C:\\work"), lock("inner", "c:\\WORK\\shop"), lock("other", "C:\\work\\shop2"), lock("old", undefined)];
    const { candidates, withoutFolder } = holdersFor(locks, "C:\\Work\\Shop\\src\\Cart.cs", "win32");
    expect(candidates.map((c) => c.key)).toEqual(["inner", "outer"]);
    expect(withoutFolder.map((c) => c.key)).toEqual(["old"]);
  });

  it("of two in the same folder, a ready one first, then the newer", () => {
    const locks = [lock("a", "/w/shop", { startedAt: "2026-12-08T09:00:00.000Z" }), lock("b", "/w/shop", { startedAt: "2026-12-08T11:00:00.000Z" }), lock("c", "/w/shop", { state: "starting", startedAt: "2026-12-08T12:00:00.000Z" })];
    expect(holdersFor(locks, "/w/shop/Cart.cs", "linux").candidates.map((c) => c.key)).toEqual(["b", "a", "c"]);
  });

  it("never takes one whose folder does not hold the file", () => {
    expect(holdersFor([lock("x", "/w/shop")], "/w/shop-old/Cart.cs", "linux").candidates).toEqual([]);
    expect(holdersFor([lock("x", "/w/shop")], "/w/Shop/Cart.cs", "linux").candidates).toEqual([]);
  });
});

describe("what show prints, and its exit code", () => {
  const holder = lock("k", "/w/shop").record;
  const answered = (jump: object, more: object = {}): ShowRun => ({ kind: "answered", holder, answer: { instance: "k", port: 47800, opened: false, jump: jump as never, ...more } });

  it("says what was selected and how long the flight took", () => {
    const t = showRunText(answered({ status: "shown", file: "src/Cart.cs", line: 42, type: "Shop.Cart", member: "Add", how: "member", window: "flown", durationMs: 1234 }), "src/Cart.cs:42");
    expect(t).toEqual({ lines: ["Selected Shop.Cart, in Add (src/Cart.cs:42).", "  The window flew there in 1.2 s."], code: SHOW_EXIT.shown });
    expect(showRunText(answered({ status: "shown", file: "src/Order.cs", line: 1, type: "Shop.Order", how: "nearest", window: "flown" }), "x").lines[0]).toBe("Line 1 of src/Order.cs lies outside every type; selected the nearest: Shop.Order.");
    expect(showRunText(answered({ status: "shown", file: "src/Order.cs", type: "Shop.Order", how: "file", window: "flown" }), "x").lines[0]).toBe("Selected Shop.Order, the first type of src/Order.cs.");
  });

  it("says how the window comes when none was open", () => {
    const jump = { status: "shown", file: "a.cs", type: "A", how: "type", window: "opening" };
    expect(showRunText(answered(jump, { opened: true }), "a.cs").lines[1]).toContain("opened one in your browser");
    expect(showRunText(answered(jump, { launchUrl: "http://localhost:47800/?launch=abc" }), "a.cs").lines[1]).toContain("http://localhost:47800/?launch=abc");
    expect(showRunText(answered(jump), "a.cs").lines[1]).toContain("Window line in the terminal");
    expect(showRunText(answered(jump), "a.cs").code).toBe(SHOW_EXIT.shown);
  });

  it("gives each failure its exit code", () => {
    expect(showRunText({ kind: "none", running: 0, older: 0 }, "a.cs")).toMatchObject({ code: SHOW_EXIT.noneRuns, error: true, lines: [expect.stringContaining("No CodeCivitas runs"), expect.any(String), expect.any(String)] });
    expect(showRunText({ kind: "none", running: 2, older: 1 }, "a.cs").lines.join("\n")).toMatch(/2 run for other solutions[\s\S]*One of them is older than 0\.2/);
    expect(showRunText(answered({ status: "unknown-file", file: "src/New.cs" }), "a.cs")).toMatchObject({ code: SHOW_EXIT.notShown, lines: [expect.stringContaining("does not know it")] });
    expect(showRunText(answered({ status: "no-type", file: "AssemblyInfo.cs" }), "a.cs")).toMatchObject({ code: SHOW_EXIT.notShown, lines: [expect.stringContaining("declares no type")] });
    expect(showRunText(answered({ status: "no-city" }), "a.cs").code).toBe(SHOW_EXIT.notShown);
    expect(showRunText(answered({ status: "shown", type: "A", window: "rejected" }), "a.cs").code).toBe(SHOW_EXIT.notShown);
    expect(showRunText(answered({ status: "outside" }), "a.cs").code).toBe(SHOW_EXIT.noneRuns);
    expect(showRunText(answered({ status: "refused", reason: "no path" }), "a.cs").code).toBe(SHOW_EXIT.usage);
    expect(showRunText({ kind: "silent", holder }, "a.cs").code).toBe(SHOW_EXIT.noAnswer);
    expect(showRunText({ kind: "starting", holder }, "a.cs").code).toBe(SHOW_EXIT.noAnswer);
    // An instance before 0.2 answers the ask as a second start: it cannot show a place.
    expect(showRunText({ kind: "answered", holder, answer: { instance: "k", port: 1, opened: true } }, "a.cs")).toMatchObject({ code: SHOW_EXIT.noAnswer, lines: [expect.stringContaining("cannot show a place yet")] });
  });
});

describe("the ask files of show", () => {
  it("take only a clean absolute path and a line number", () => {
    expect(showPlaceOf({ path: "C:\\a\\b.cs", line: 3 })).toEqual({ path: "C:\\a\\b.cs", line: 3 });
    expect(showPlaceOf({ path: "/a/b.cs" })).toEqual({ path: "/a/b.cs" });
    for (const bad of [null, [], "x", { path: "a/b.cs" }, { path: "/a\nb" }, { path: "/a", line: 0 }, { path: "/a", line: "3" }, { path: "/a", line: 2.5 }, { path: `/${"x".repeat(5000)}` }]) {
      expect(showPlaceOf(bad), JSON.stringify(bad)?.slice(0, 40)).toBeNull();
    }
  });

  it("pass on only known fields of an answer, without control characters", () => {
    expect(jumpAnswerOf({ status: "shown", type: "A\u001b[31m", file: "a.cs", line: 3, how: "member", window: "flown", durationMs: 12.4, extra: 1 })).toEqual({ status: "shown", file: "a.cs", line: 3, how: "member", window: "flown", durationMs: 12 });
    expect(jumpAnswerOf({ status: "deleted" })).toBeUndefined();
    expect(jumpAnswerOf({ status: "shown", how: "guess", window: "now", line: -1 })).toEqual({ status: "shown" });
  });
});

describe("showInRunning: through the lock folder", () => {
  let dir: string;
  const held: HeldLock[] = [];
  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), "cc-show-")), "running");
  });
  afterEach(() => {
    for (const l of held.splice(0)) l.release();
    rmSync(join(dir, ".."), { recursive: true, force: true });
  });

  const probe: LockProbe = { alive: defaultProbe.alive, answers: async () => "confirmed", sleep: defaultProbe.sleep };

  /** A holder in this process for another pid (this one's own locks are not listed), answering with `reply`. */
  async function holder(key: string, folder: string | undefined, reply: (ask: Ask) => AskReply | Promise<AskReply>, port = 47800): Promise<{ lock: HeldLock; asks: Ask[] }> {
    const asks: Ask[] = [];
    const acquired = await acquireLock({ dir, key, role: "window", version: "0.2.0", handOff: false, browser: false, probe, mayGiveAddress: true, pid: process.ppid, ...(folder !== undefined ? { folder } : {}) });
    if (acquired.kind !== "held") throw new Error(acquired.kind);
    held.push(acquired.lock);
    acquired.lock.serve(port, (ask) => {
      asks.push(ask);
      return reply(ask);
    });
    return { lock: acquired.lock, asks };
  }

  const base = process.platform === "win32" ? "C:\\work" : "/work";
  const sep = process.platform === "win32" ? "\\" : "/";
  const file = [base, "shop", "src", "Cart.cs"].join(sep);

  it("asks the CodeCivitas of the narrowest folder, which answers once its window flew", async () => {
    const shown = { status: "shown" as const, file: "src/Cart.cs", line: 42, type: "Shop.Cart", how: "member" as const, window: "flown" as const, durationMs: 900 };
    const outer = await holder("Outer-000000000001", base, () => ({ opened: false, jump: { status: "outside" } }));
    // The answer comes later: the window flies first.
    const inner = await holder("Shop-000000000002", [base, "shop"].join(sep), () => new Promise((r) => setTimeout(() => r({ opened: false, jump: shown }), 300)));
    const run = await showInRunning({ dir, place: { path: file, line: 42 }, browser: true, probe, pollMs: 20 });
    expect(run).toMatchObject({ kind: "answered", answer: { port: 47800, opened: false, jump: shown } });
    expect(inner.asks).toEqual([{ instance: inner.lock.instance, browser: true, show: { path: file, line: 42 } }]);
    expect(outer.asks).toEqual([]);
    // Nothing is left behind in the folder but the locks.
    expect(readdirSync(dir).sort()).toEqual(["Outer-000000000001.json", "Shop-000000000002.json"]);
  });

  it("asks the next folder when the narrowest one does not know the file", async () => {
    await holder("Shop-000000000002", [base, "shop"].join(sep), () => ({ opened: false, jump: { status: "outside" } }));
    await holder("Work-000000000003", base, () => ({ opened: false, jump: { status: "unknown-file", file: "shop/src/Cart.cs" } }));
    const run = await showInRunning({ dir, place: { path: file }, browser: false, probe, pollMs: 20 });
    expect(run).toMatchObject({ kind: "answered", answer: { jump: { status: "unknown-file" } } });
  });

  it("finds none when no folder holds the file, and counts those too old to say theirs", async () => {
    await holder("Other-000000000004", [base, "other"].join(sep), () => ({ opened: false }));
    await holder("Old-000000000005", undefined, () => ({ opened: false }));
    expect(runningLocks(dir).length).toBe(2);
    expect(await showInRunning({ dir, place: { path: file }, browser: true, probe, pollMs: 20 })).toEqual({ kind: "none", running: 2, older: 1 });
  });

  it("says when the one that runs does not answer", async () => {
    await holder("Shop-000000000002", [base, "shop"].join(sep), () => new Promise(() => {}));
    const run = await showInRunning({ dir, place: { path: file }, browser: true, probe, pollMs: 20, waitMs: 400 });
    expect(run).toMatchObject({ kind: "silent" });
  });

  it("never answers an ask whose place is not clean", async () => {
    const { lock, asks } = await holder("Shop-000000000002", [base, "shop"].join(sep), () => ({ opened: true }));
    writeFileSync(join(dir, "Shop-000000000002.ask-bad.json"), JSON.stringify({ instance: lock.instance, browser: true, show: { path: "relative/Cart.cs", line: 3 } }));
    writeFileSync(join(dir, "Shop-000000000002.ask-bad2.json"), JSON.stringify({ instance: lock.instance, browser: true, show: { path: file, line: -3 } }));
    await new Promise((r) => setTimeout(r, 700));
    expect(asks).toEqual([]);
    expect(readdirSync(dir).filter((n) => n.includes("answer"))).toEqual([]);
  });
});
