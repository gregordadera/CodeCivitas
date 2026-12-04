/**
 * The last net in the real command: an error nothing catches, set off from outside by a
 * module loaded before the bundle (`node --import`), so the product has no switch for it. One sentence on stderr, no
 * stack trace without --verbose, exit code 1, nothing on stdout under MCP, and the messages the command has for
 * expected errors (a port in use) stay as they are. Needs `pnpm build`; without the bundle it is skipped.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const pkgDir = fileURLToPath(new URL("..", import.meta.url));
const bin = join(pkgDir, "bin", "codecivitas.mjs");
const built = existsSync(join(pkgDir, "dist", "cli.js"));

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cc-crash-"));
  // An error thrown from a timer, and a promise rejected that nobody awaits: what the net is for.
  writeFileSync(join(dir, "throw.mjs"), `setTimeout(() => { throw new TypeError("boom from the test in " + process.cwd()); }, Number(process.env.CC_TEST_AFTER_MS));\n`);
  writeFileSync(join(dir, "reject.mjs"), `setTimeout(() => { Promise.reject(new RangeError("rejected by the test")); }, Number(process.env.CC_TEST_AFTER_MS));\n`);
});
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

/** Runs the command with `--import` of a module of the test; stdin stays open (under MCP its end would stop it). */
function run(args: string[], imported: string | null, afterMs = 1500): Promise<Run> {
  const home = mkdtempSync(join(dir, "home-"));
  const started = Date.now();
  const child = spawn(process.execPath, [...(imported ? ["--import", pathToFileURL(join(dir, imported)).href] : []), bin, ...args], {
    cwd: dir,
    env: { ...process.env, CODECIVITAS_HOME: home, CODECIVITAS_NO_BROWSER: "1", CC_TEST_AFTER_MS: String(afterMs), NO_COLOR: "1", FORCE_COLOR: "0" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
  child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
  const guard = setTimeout(() => child.kill(), 20_000);
  return new Promise((ok) =>
    child.on("close", (code) => {
      clearTimeout(guard);
      ok({ code, stdout, stderr, ms: Date.now() - started });
    }),
  );
}

describe.skipIf(!built)("the command after an error nothing caught", () => {
  // Early (the server still opening the sample: the tidy-up cuts that short) and late (the city on screen).
  it.each([150, 1500])("says one sentence and ends with exit code 1, without a stack trace (after %i ms)", async (afterMs) => {
    const r = await run(["--sample", "--no-browser"], "throw.mjs", afterMs);
    expect(r.code).toBe(1);
    const lines = r.stderr.trim().split("\n");
    expect(lines.at(-1)).toBe("CodeCivitas stopped after an unexpected error (TypeError): start it again, and should it happen again, add --verbose to see the details.");
    expect(r.stderr).not.toContain("boom from the test");
    expect(r.stderr).not.toMatch(/^\s+at /m);
    // Ended after the tidy-up, not after the 20 s guard.
    expect(r.ms).toBeLessThan(15_000);
  }, 25_000);

  it("gives the details with --verbose, also for a promise nobody awaited", async () => {
    const r = await run(["--sample", "--no-browser", "--verbose"], "reject.mjs");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("CodeCivitas stopped after an unexpected error (RangeError): start it again; the details follow.");
    expect(r.stderr).toContain("Unhandled promise rejection: RangeError: rejected by the test");
    expect(r.stderr).toMatch(/^\s+at /m);
    expect(r.stderr).toContain("Please report it, with these lines: https://github.com/gregordadera/CodeCivitas/issues");
  }, 25_000);

  it("writes nothing to stdout under MCP: the sentence and the details go to the log", async () => {
    const r = await run(["mcp"], "throw.mjs", 800);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/\[codecivitas\] CodeCivitas stopped after an unexpected error \(TypeError\): your agent starts it again/);
    expect(r.stderr).toContain("[codecivitas] Uncaught exception: TypeError: boom from the test");
  }, 25_000);

  describe("keeps the messages it has for expected errors", () => {
    let blocker: Server;
    let port = 0;
    beforeAll(async () => {
      blocker = createServer();
      await new Promise<void>((ok) => blocker.listen(0, "127.0.0.1", ok));
      port = (blocker.address() as { port: number }).port;
    });
    afterAll(() => new Promise<void>((ok) => blocker.close(() => ok())));

    it("a port in use", async () => {
      const r = await run(["--sample", "--no-browser", "--port", String(port)], null);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(`Port ${port} is in use`);
      expect(r.stderr).not.toContain("unexpected error");
    }, 25_000);

    it("an option that would do nothing (exit code 2)", async () => {
      const r = await run(["mcp", "--verbose"], null);
      expect(r.code).toBe(2);
      expect(r.stdout).toBe("");
      expect(r.stderr).toContain("--verbose is for a window started here");
      expect(r.stderr).not.toContain("unexpected error");
    }, 25_000);
  });
});
