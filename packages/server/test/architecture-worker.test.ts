/**
 * After a load the server prepares what the agent's next commands need without blocking:
 * - the findings of the lens Architecture are computed in the model worker for a model it holds, node for node the
 *   findings of the main thread (`architectureOfInput` against `architectureOf`), and `look` and `show` take them;
 * - the symbol index is built in short turns right after the load (`warmSymbolIndex`), not a second later in one block.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  architectureInput,
  architectureKnown,
  architectureOf,
  architectureOfInput,
  symbolIndexOf,
  typeCycleSizes,
  type Model,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { ModelStore } from "../src/store.js";
import { FakeView } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function waitFor(test: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 10));
  }
}

function modelFile(model: Model): string {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-arch-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  model.source.solution = join(dir, "Sample.sln");
  const path = join(dir, "sample.model.json");
  writeFileSync(path, JSON.stringify(model));
  return path;
}

describe("the findings of the lens Architecture computed elsewhere", () => {
  it("are those of the main thread, node for node, for a slim copy of the city", () => {
    for (const shape of ["layered", "tangled"] as const) {
      for (const seed of [1, 2]) {
        const store = new ModelStore(generateModel({ ...PRESETS.S, shape, seed }), null);
        const city = store.city;
        // What a worker gets: a structured clone of the slim package.
        const elsewhere = architectureOfInput(structuredClone(architectureInput(city)));
        expect(elsewhere).not.toBeNull();
        expect(elsewhere!.result).toEqual(architectureOf(city));
        expect(elsewhere!.cycleSizes).toEqual(typeCycleSizes(city));
        expect(elsewhere!.result.types.cycles.length + elsewhere!.result.viaTests.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("after a load", () => {
  it("the model worker computes the findings of the lens Architecture, and look gives the same lines as the main thread", { timeout: 60_000 }, async () => {
    const path = modelFile(generateModel({ ...PRESETS.S, shape: "tangled", seed: 3 }));
    const lines: string[][] = [];
    for (const compareWorker of [0, false] as const) {
      const logs: string[] = [];
      const app = new CodeCivitasServer({ home: join(path, "..", `.home-${compareWorker}`), openBrowser: false, sources: false, chronicle: false, compareWorker, log: (l) => logs.push(l) });
      cleanup.push(() => app.close());
      await app.open(path);
      const view = await FakeView.connect(app.url);
      cleanup.push(() => view.close());
      const city = app.hub.modelStore!.city;
      if (compareWorker === 0) {
        await waitFor(() => architectureKnown(city));
        expect(logs.some((l) => /^findings of the lens Architecture in the model worker in \d+ ms/.test(l))).toBe(true);
      } else {
        expect(architectureKnown(city)).toBe(false);
      }
      const shown = await app.show({ lens: "architecture" });
      expect(shown.text).toMatch(/Architecture: \d+ cycles? of types/);
      const look = await app.look();
      lines.push(look.text.split("\n").filter((l) => /^(Architecture|Cycles|Counted apart|Against)/.test(l)));
      await app.close();
    }
    expect(lines[0]!.length).toBeGreaterThan(2);
    expect(lines[0]).toEqual(lines[1]);
  });

  it("look in the lens waits for the worker instead of computing in the main thread", { timeout: 60_000 }, async () => {
    const path = modelFile(generateModel({ ...PRESETS.S, seed: 4 }));
    const logs: string[] = [];
    const app = new CodeCivitasServer({ home: join(path, "..", ".home"), openBrowser: false, sources: false, chronicle: false, compareWorker: 0, log: (l) => logs.push(l) });
    cleanup.push(() => app.close());
    const view = await FakeView.connect((await app.endpoint.start(), app.url));
    cleanup.push(() => view.close());
    await app.open(path);
    // Asked at once: the worker still reads the model; show and look wait for its answer.
    expect(architectureKnown(app.hub.modelStore!.city)).toBe(false);
    const shown = await app.show({ lens: "architecture" });
    expect(shown.text).toMatch(/Architecture: \d+ cycles? of types/);
    expect(logs.some((l) => l.startsWith("findings of the lens Architecture in the model worker"))).toBe(true);
    expect((await app.look()).text).toMatch(/Architecture: \d+ cycles? of types/);
  });

  it("builds the symbol index in short turns right after the load, and a command before the end finishes it", { timeout: 60_000 }, async () => {
    const path = modelFile(generateModel({ ...PRESETS.S, seed: 5 }));
    const app = new CodeCivitasServer({ home: join(path, "..", ".home"), openBrowser: false, sources: false, chronicle: false, compareWorker: false, lotWorker: false });
    cleanup.push(() => app.close());
    await app.open(path);
    const model = app.hub.modelStore!.model;
    // Not a second later in one block (before: 1 s after the load): within a few turns.
    const t0 = Date.now();
    await waitFor(() => (app as unknown as { loader: { indexWarm: { finished: boolean } } }).loader.indexWarm.finished, 900);
    expect(Date.now() - t0).toBeLessThan(900);
    expect(app.hub.modelStore!.index).toBe(symbolIndexOf(model));

    // A new analysis: its warm-up replaces the old one; a command at once gets the index the warm-up would have built.
    const next = generateModel({ ...PRESETS.S, seed: 6 });
    next.source.solution = model.source.solution;
    writeFileSync(path, JSON.stringify(next));
    await waitFor(() => app.hub.modelStore!.model !== model);
    const store = app.hub.modelStore!;
    const name = store.model.types[17]!.qualifiedName;
    expect(store.index.resolve(name)).toEqual({ ok: true, ids: [store.model.types[17]!.id] });
    expect(symbolIndexOf(store.model)).toBe(store.index);
  });
});
