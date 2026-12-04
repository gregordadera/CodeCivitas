/**
 * Solution filters (.slnf), the way out for a large solution. A filter is a solution of its own
 * (model file, plan, bookmarks, settings and the lock kept under the filter's path, so a filter and its solution never
 * share them) whose folder is the folder of the solution it filters (the sources, the tours, the project paths).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CodeCivitasServer, modelPathIn } from "../src/app.js";
import { lockKeyOf } from "../src/running.js";
import { parseSlnf, readSolution, solutionDirOf } from "../src/solution.js";
import { settingsPathFor } from "../src/settings.js";
import { shopWorkspace } from "./fixtures.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function waitFor(test: () => boolean, timeoutMs = 4000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The shop workspace with a filter that keeps Shop.Core only, in a folder of its own beside the solution. */
function filtered() {
  const ws = shopWorkspace();
  const filter = join(ws.dir, "filters", "Core.slnf");
  mkdirSync(dirname(filter), { recursive: true });
  // As Visual Studio writes it: a byte order mark, backslashes, the solution relative to the filter.
  writeFileSync(filter, `﻿${JSON.stringify({ solution: { path: "..\\Shop.sln", projects: ["src\\Shop.Core\\Shop.Core.csproj"] } }, null, 2)}`);
  return { ws, filter };
}

describe("reading a solution filter", () => {
  it("keeps the projects it names, with the folder of the solution it filters", () => {
    const { ws, filter } = filtered();
    const info = readSolution(filter);
    expect(info.path).toBe(filter);
    expect(info.dir).toBe(ws.dir);
    expect(info.name).toBe("Core");
    expect(info.projects.map((p) => [p.name, p.path])).toEqual([["Shop.Core", "src/Shop.Core/Shop.Core.csproj"]]);
    expect(solutionDirOf(filter)).toBe(ws.dir);
    expect(solutionDirOf(ws.slnPath)).toBe(ws.dir);
  });

  it("names the projects as the filter has them when the solution cannot be read", () => {
    const { ws, filter } = filtered();
    writeFileSync(filter, JSON.stringify({ solution: { path: "..\\Gone.sln", projects: ["src\\A\\A.csproj", "notes.txt"] } }));
    const info = readSolution(filter);
    expect(info.dir).toBe(ws.dir);
    expect(info.projects.map((p) => [p.name, p.path, p.folder])).toEqual([["A", "src/A/A.csproj", null]]);
  });

  it("refuses a file that names no solution", () => {
    expect(() => parseSlnf("{}", "x.slnf")).toThrow(/names no solution/);
    expect(() => parseSlnf("not json", "x.slnf")).toThrow(/not valid JSON/);
  });
});

describe("a solution filter and its solution", () => {
  it("keep their model file, settings and lock apart", () => {
    const { ws, filter } = filtered();
    expect(modelPathIn(ws.home, filter)).not.toBe(modelPathIn(ws.home, ws.slnPath));
    expect(modelPathIn(ws.home, filter)).toMatch(/[\\/]Core-[0-9a-f]{10}\.model\.json$/);
    expect(settingsPathFor(ws.home, filter)).not.toBe(settingsPathFor(ws.home, ws.slnPath));
    expect(lockKeyOf(filter)).not.toBe(lockKeyOf(ws.slnPath));
  });

  it("opens as a city of its own, reading the sources of the solution it filters", async () => {
    const { ws, filter } = filtered();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, ackTimeoutMs: 1500, pollMs: 50 });
    cleanup.push(() => app.close());
    const waiting = await app.open(filter);
    expect(waiting.status.state).toBe("waiting");
    expect(waiting.status.expectedModelPath).toBe(modelPathIn(ws.home, filter));
    // The agent's export names the filter (AICB opens it), written where the server waits for it.
    expect(waiting.nextStep).toContain("Core.slnf");
    mkdirSync(dirname(app.modelPathFor(filter)), { recursive: true });
    writeFileSync(app.modelPathFor(filter), JSON.stringify(ws.model));
    await waitFor(() => app.hub.modelStore !== null);
    const store = app.hub.modelStore!;
    expect(store.solutionDir).toBe(ws.dir);
    expect(store.readLines("src/Shop.Core/Billing/InvoiceService.cs")?.length).toBe(320);
    expect(app.hub.status.solution).toBe(filter);
  });
});
