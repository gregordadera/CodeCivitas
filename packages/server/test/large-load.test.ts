/**
 * Large solutions: each thread reads its own copy of a model file and frees it once read
 * (`readTwice`, `freeBytes`; one shared buffer stayed until both threads collected their garbage), and the lens data of
 * a large model is made in the model worker (`precomputeCodeFacts`), which a window that asks first waits for.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CodeFacts, Model } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { freeBytes, readTwice } from "../src/city-build.js";
import { codeFactsComing, codeFactsOf, codeFactsText, precomputeCodeFacts } from "../src/code-facts.js";
import { codeFactsMessage } from "../src/hub.js";
import { ModelWorker } from "../src/model-worker.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

describe("a model file read for two threads", () => {
  it("gives two copies of their own, each freed at once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-twice-"));
    const path = join(dir, "m.model.json");
    const text = "x".repeat(20 * 1024 * 1024 + 7);
    writeFileSync(path, text);
    const [mine, theirs] = await readTwice(path);
    expect(mine.buffer).not.toBe(theirs.buffer);
    expect(mine.buffer instanceof SharedArrayBuffer).toBe(false);
    expect(Buffer.from(mine).equals(Buffer.from(text))).toBe(true);
    expect(Buffer.from(theirs).equals(Buffer.from(text))).toBe(true);
    freeBytes(mine);
    expect(mine.byteLength).toBe(0);
    expect(theirs.byteLength).toBe(text.length);
    // Twice is harmless, and shared memory is left alone.
    freeBytes(mine);
    const shared = new Uint8Array(new SharedArrayBuffer(4));
    freeBytes(shared);
    expect(shared.byteLength).toBe(4);
  });
});

describe("the lens data of a large model in the model worker", () => {
  it("are those of the main thread, moved bytes are freed, and a request waits for them", { timeout: 60_000 }, async () => {
    const worker = new ModelWorker();
    cleanup.push(() => worker.close());
    const model = generateModel({ ...PRESETS.S, types: 300, seed: 72 });
    const text = JSON.stringify(model);
    const bytes = new Uint8Array(Buffer.from(text, "utf8"));
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-facts-"));
    const build = worker.build({ bytes, path: join(dir, "m.model.json"), solutionDir: null, modelsDir: null, projectFiles: false });
    // Moved to the thread: nothing of them stays here.
    expect(bytes.byteLength).toBe(0);
    await build.checked;
    const mine = JSON.parse(text) as Model;
    expect(worker.bind(mine, build.key)).toBe(true);

    const lines: string[] = [];
    precomputeCodeFacts(mine, worker, (l) => lines.push(l));
    const coming = codeFactsComing(mine);
    expect(coming).not.toBeNull();
    await coming;
    expect(codeFactsComing(mine)).toBeNull();
    expect(lines.some((l) => l.startsWith("lens data in the model worker in "))).toBe(true);
    const there = codeFactsOf(mine);
    // Made here from a copy, as the main thread made them before.
    const here = codeFactsOf(JSON.parse(text) as Model);
    expect(JSON.parse(JSON.stringify(there))).toEqual(JSON.parse(JSON.stringify(here)));
    // Read from JSON: the same value as made here, and the window gets the bytes as written.
    expect(there).toEqual(here);
    expect(codeFactsText(there)!.toString("utf8")).toBe(JSON.stringify(there));
    expect(codeFactsText(here)).toBeUndefined();
    expect(codeFactsMessage("r-1", there)).toEqual({ type: "codeFacts", requestId: "r-1", facts: there });
    expect(worker.counts.facts).toBe(1);
  });

  it("are made in the main thread as before when the worker fails", async () => {
    const model = generateModel({ ...PRESETS.S, types: 50, seed: 73 });
    const failing = { facts: () => ({ done: Promise.reject(new Error("the worker does not hold the model")) as Promise<{ text: Uint8Array; ms: number; totalMs: number }> }) };
    precomputeCodeFacts(model, failing);
    await codeFactsComing(model);
    expect(codeFactsComing(model)).toBeNull();
    expect(codeFactsOf(model).cycles).toBeDefined();
  });
});
