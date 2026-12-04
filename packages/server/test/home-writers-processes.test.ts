/**
 * Two CodeCivitas on one home with real processes: two writers change the bookmarks, the to-do
 * list, the local notes and the zoning of one solution at the same moment, each from its own memory. Nothing of either
 * may be lost, and every to-do keeps a number of its own.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BookmarkStore } from "../src/bookmarks.js";
import { NoteStore } from "../src/orders.js";
import { TodoStore } from "../src/todos.js";
import { ZoningStore } from "../src/zoning.js";

const BOOT = fileURLToPath(new URL("../src/model-thread-source.cjs", import.meta.url));
const CHILD = new URL("./home-writer-child.ts", import.meta.url).href;
const CORE = new URL("../../core/src/index.ts", import.meta.url).href;
const COUNT = 25;

function writer(env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", BOOT, CHILD, CORE], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`writer ended with ${code}: ${err}`))));
  });
}

describe("two writers in two processes", () => {
  it("loses nothing of either, and gives no to-do number twice", async () => {
    const home = mkdtempSync(join(tmpdir(), "codecivitas-writers-"));
    const solution = join(tmpdir(), "Shop", "Shop.sln");
    // Both start at the same moment, once both are up (a Node process with the hooks takes a moment).
    const start = String(Date.now() + 1500);
    const base = { CC_HOME: home, CC_SOLUTION: solution, CC_COUNT: String(COUNT), CC_START: start };
    await Promise.all([writer({ ...base, CC_TAG: "a" }), writer({ ...base, CC_TAG: "b" })]);

    const names = BookmarkStore.open(home, solution).list().map((b) => b.name);
    expect(names).toHaveLength(2 * COUNT);
    for (const tag of ["a", "b"]) for (let i = 0; i < COUNT; i++) expect(names).toContain(`${tag}-${i}`);
    const todos = TodoStore.open(home, solution).list();
    expect(todos).toHaveLength(2 * COUNT);
    expect(new Set(todos.map((t) => t.id)).size).toBe(2 * COUNT);
    expect(NoteStore.open(home, solution).localNotes()).toHaveLength(2 * COUNT);
    expect(ZoningStore.open(home, solution).list()).toHaveLength(2 * COUNT);
    // No lock and no temp file stays behind.
    for (const dir of ["bookmarks", "todos", "notes", "zoning"]) {
      const left = readdirSync(join(home, dir)).filter((n) => n.endsWith(".lock") || n.endsWith(".tmp"));
      expect(left, dir).toEqual([]);
    }
  }, 60_000);
});
