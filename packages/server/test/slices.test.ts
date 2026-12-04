/**
 * Work in steps goes on in a process whose event loop has nothing else to do. Node runs an unref'd
 * immediate only when something else wakes the loop, so steps on unref'd immediates took one turn per wake-up: in a
 * server without traffic, a load in steps took seconds. Checked in a process of its own, as a test runner's own
 * messages would wake the loop of its worker.
 */

import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { inSlices, runSteps, StepsStopped } from "../src/slices.js";

const slices = pathToFileURL(fileURLToPath(new URL("../src/slices.ts", import.meta.url))).href;

// A ref'd interval that wakes the loop every 10 s keeps the process alive; 200 turns of each kind must not wait for it.
const script = `
import { inSlices, runSteps } from ${JSON.stringify(slices)};
const keep = setInterval(() => {}, 10_000);
const t0 = performance.now();
function* work() { for (let i = 0; i < 200; i++) yield; return "done"; }
const value = await runSteps(work(), () => true, 0);
let turns = 0;
await inSlices(() => ++turns >= 200, () => true, 0).done;
console.log(JSON.stringify({ value, turns, ms: performance.now() - t0 }));
clearInterval(keep);
`;

describe("work in steps (slices.ts)", () => {
  it("goes on while the event loop has nothing else to do", () => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 8000 });
    expect(run.status, run.stderr).toBe(0);
    const out = JSON.parse(run.stdout.trim().split("\n").at(-1)!) as { value: string; turns: number; ms: number };
    expect(out.value).toBe("done");
    expect(out.turns).toBe(200);
    expect(out.ms).toBeLessThan(2000);
  });

  it("gives what the generator returns, its error, or StepsStopped", async () => {
    function* steps(n: number, fail = false) {
      for (let i = 0; i < n; i++) yield;
      if (fail) throw new Error("broken");
      return n;
    }
    expect(await runSteps(steps(50), () => true, 0)).toBe(50);
    await expect(runSteps(steps(5, true), () => true, 0)).rejects.toThrow("broken");
    let asked = 0;
    await expect(runSteps(steps(50), () => ++asked < 3, 0)).rejects.toBeInstanceOf(StepsStopped);
  });

  it("stops before the next turn", async () => {
    let turns = 0;
    const s = inSlices(() => {
      turns++;
      return false;
    }, () => true, 0);
    await new Promise((r) => setImmediate(r));
    s.stop();
    await s.done;
    const at = turns;
    await new Promise((r) => setTimeout(r, 20));
    expect(turns).toBe(at);
    expect(s.finished).toBe(false);
  });
});
