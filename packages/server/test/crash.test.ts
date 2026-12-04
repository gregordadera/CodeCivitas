/**
 * The last net under the command: one sentence instead of a stack trace, the details only
 * where they belong (--verbose, or the agent's log under MCP), and always the end of the process after a bounded
 * tidy-up. The process itself is tested in the CLI package (`crash-process.test.ts`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { crashText, errorKind, installCrashNet, type CrashNet } from "../src/crash.js";

const nets: CrashNet[] = [];
afterEach(() => {
  for (const n of nets.splice(0)) n.remove();
});

function boom(): Error {
  const e = new TypeError("Cannot read properties of undefined (reading 'x') in C:\\Users\\someone\\secret\\file.ts");
  e.stack = `${e.name}: ${e.message}\n    at thing (C:\\Users\\someone\\secret\\file.ts:1:2)`;
  return e;
}

describe("the sentence of the net", () => {
  it("names the error by its code or class, never by a message that may hold a path", () => {
    expect(errorKind(boom())).toBe("TypeError");
    expect(errorKind(Object.assign(new Error("open 'C:\\x'"), { code: "ENOENT" }))).toBe("ENOENT");
    expect(errorKind(Object.assign(new Error("x"), { code: "not a code: C:\\x" }))).toBe("Error");
    expect(errorKind(Object.assign(new Error("x"), { name: "Bad name with C:\\path" }))).toBe("Error");
    expect(errorKind("text")).toBe("string");
    expect(errorKind(undefined)).toBe("undefined");
    expect(errorKind(null)).toBe("null");
  });

  it("is one sentence in a terminal: what happened, that it ends, what to do, and how to see more", () => {
    const text = crashText(boom(), "exception", { mcp: false, verbose: false }, "https://example.org/issues");
    expect(text).toBe("CodeCivitas stopped after an unexpected error (TypeError): start it again, and should it happen again, add --verbose to see the details.");
    expect(text).not.toContain("\n");
    expect(text).not.toContain("secret");
  });

  it("adds the details and where to report them with --verbose", () => {
    const text = crashText(boom(), "rejection", { mcp: false, verbose: true }, "https://example.org/issues");
    const lines = text.split("\n");
    expect(lines[0]).toBe("CodeCivitas stopped after an unexpected error (TypeError): start it again; the details follow.");
    expect(lines[1]).toMatch(/^Unhandled promise rejection: TypeError: Cannot read/);
    expect(text).toContain("    at thing (");
    expect(lines.at(-1)).toBe("Please report it, with these lines: https://example.org/issues");
  });

  it("under MCP says how the agent gets it back, and always gives the details (stderr is the host's log)", () => {
    const text = crashText("plain value", "exception", { mcp: true, verbose: false });
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^CodeCivitas stopped after an unexpected error \(string\): your agent starts it again .*; the details follow\.$/);
    expect(lines[1]).toBe("Uncaught exception: plain value");
    expect(lines).toHaveLength(2);
  });
});

describe("the net", () => {
  function setUp(options: { graceMs?: number; known?: (e: unknown) => string | null } = {}) {
    const written: string[] = [];
    const exits: number[] = [];
    let exited!: () => void;
    const ended = new Promise<void>((ok) => (exited = ok));
    const net = installCrashNet({
      write: (t) => written.push(t),
      exit: (code) => {
        exits.push(code);
        exited();
      },
      ...options,
    });
    nets.push(net);
    return { net, written, exits, ended };
  }

  it("says it once, tidies up, then ends with exit code 1", async () => {
    const { net, written, exits, ended } = setUp();
    const order: string[] = [];
    net.onCrash(() => order.push("locks"));
    net.onCrash(async () => {
      await new Promise((r) => setTimeout(r, 30));
      order.push("server closed");
    });
    net.crash(boom());
    // A second error while it ends (the tidy-up failing, say) is not said again.
    net.crash(new Error("again"));
    await ended;
    expect(written).toHaveLength(1);
    expect(written[0]).toMatch(/^CodeCivitas stopped after an unexpected error \(TypeError\)/);
    expect(order).toEqual(["locks", "server closed"]);
    expect(exits).toEqual([1]);
  });

  it("ends anyway when a tidy-up hangs or fails", async () => {
    const { net, exits, ended } = setUp({ graceMs: 80 });
    net.onCrash(() => {
      throw new Error("fails at once");
    });
    net.onCrash(() => Promise.reject(new Error("fails later")));
    net.onCrash(() => new Promise(() => {}));
    const t = Date.now();
    net.crash(boom());
    await ended;
    expect(Date.now() - t).toBeGreaterThanOrEqual(60);
    expect(exits).toEqual([1]);
  });

  it("keeps the message of its own of an error the command knows (a folder it may not write)", async () => {
    const { net, written, exits, ended } = setUp({ known: (e) => ((e as NodeJS.ErrnoException).code === "EACCES" ? "Cannot write the home." : null) });
    net.crash(Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }));
    await ended;
    expect(written).toEqual(["Cannot write the home."]);
    expect(exits).toEqual([1]);
  });

  it("writes the details of a second error only where details belong", async () => {
    const { net, written, ended } = setUp({ graceMs: 50 });
    net.mode = { mcp: true, verbose: false };
    net.onCrash(() => new Promise(() => {}));
    net.crash(boom());
    net.crash(new RangeError("during the tidy-up"), "rejection");
    await ended;
    expect(written).toHaveLength(2);
    expect(written[1]).toMatch(/^While ending: Unhandled promise rejection: RangeError: during the tidy-up/);
  });

  it("drops its own hush without a word: a failure its tidy-up caused (an open cut short) is not said", async () => {
    const { net, written, exits, ended } = setUp({ graceMs: 50 });
    net.mode = { mcp: false, verbose: true };
    expect(net.ending).toBe(false);
    net.onCrash(() => new Promise(() => {}));
    net.crash(boom());
    expect(net.ending).toBe(true);
    net.crash(net.hush, "rejection");
    await ended;
    expect(written).toHaveLength(1);
    expect(exits).toEqual([1]);
  });

  it("hears uncaught exceptions and unhandled rejections of the process", async () => {
    const { net, written, ended } = setUp();
    const listening = process.listenerCount("uncaughtException");
    net.remove();
    expect(process.listenerCount("uncaughtException")).toBe(listening - 1);
    const again = setUp();
    process.emit("unhandledRejection", new SyntaxError("x"), Promise.resolve());
    await again.ended;
    expect(again.written[0]).toContain("(SyntaxError)");
    expect(written).toEqual([]);
    void ended;
  });
});
