/**
 * Ending the agent's server: once, however often it is asked for, and never later than
 * its bound, also when the close hangs or fails.
 */
import { describe, expect, it } from "vitest";
import { MCP_CLOSE_MS, stopOnce } from "../src/stop.js";

function setUp(close: () => Promise<unknown>, graceMs = 60) {
  const exits: number[] = [];
  const late: number[] = [];
  let closes = 0;
  let ended!: () => void;
  const done = new Promise<void>((ok) => (ended = ok));
  const stop = stopOnce({
    close: () => {
      closes++;
      return close();
    },
    exit: (code) => {
      exits.push(code);
      ended();
    },
    graceMs,
    late: (ms) => late.push(ms),
  });
  return { stop, exits, late, done, closes: () => closes };
}

describe("the end of the agent's server", () => {
  it("closes once and ends with exit code 0, though stdin closes and a signal comes too", async () => {
    const s = setUp(() => new Promise((r) => setTimeout(r, 10)));
    s.stop();
    s.stop();
    s.stop();
    await s.done;
    expect(s.closes()).toBe(1);
    expect(s.exits).toEqual([0]);
    expect(s.late).toEqual([]);
  });

  it("ends after its bound when the close hangs, and says so", async () => {
    const s = setUp(() => new Promise(() => {}), 50);
    const t = Date.now();
    s.stop();
    await s.done;
    expect(Date.now() - t).toBeGreaterThanOrEqual(40);
    expect(s.exits).toEqual([0]);
    expect(s.late).toEqual([50]);
  });

  it("ends when the close fails, at once or later", async () => {
    for (const close of [() => Promise.reject(new Error("no")), () => { throw new Error("no"); }]) {
      const s = setUp(close as () => Promise<unknown>);
      s.stop();
      await s.done;
      expect(s.exits).toEqual([0]);
      expect(s.late).toEqual([]);
    }
  });

  it("waits a few seconds, not for ever", () => {
    expect(MCP_CLOSE_MS).toBeGreaterThanOrEqual(2000);
    expect(MCP_CLOSE_MS).toBeLessThanOrEqual(10_000);
  });
});
