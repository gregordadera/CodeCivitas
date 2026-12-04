/**
 * One source index per model and city: the buildings under construction (`SourceTracker`) and the
 * history of the lens Hotspots (`ChurnTracker`) read the same index instead of building one each. Traps: an index that
 * one of them changes while the other reads it (so the test maps with both and checks that nothing in the index
 * moved), and an index that lives as long as a tracker instead of as long as its model and city (so a new layout and
 * a copy of the model get their own, and the trackers follow the store, not the other way round).
 */
import { afterEach, describe, expect, it } from "vitest";
import { buildCity, type CityPackage, type Model } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { CodeCivitasServer } from "../src/app.js";
import { churnOf, LogReader, PathTable, TreeReader, type GitHistory } from "../src/churn.js";
import { mapConstruction, SourceIndex, sourceIndexOf, type FileChange } from "../src/construction.js";
import { shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const nodeOf = (city: CityPackage) => {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
};

/** A history as Git prints it (`LOG_FORMAT`): one commit per day, each changing `per` of the files, newest first. */
function historyOf(paths: string[], commits: number, per: number): GitHistory {
  const headAt = 1_800_000_000;
  let text = "";
  for (let k = 0; k < commits; k++) {
    text += `\x1e${k.toString(16).padStart(40, "0")}\x1f${headAt - k * 86_400}\x1f${k === commits - 1 ? "" : "e".repeat(40)}\x1f dev${k % 4}@example.invalid\0\n`;
    for (let f = 0; f < per; f++) text += `M\0${paths[(k * 7 + f * 13) % paths.length]}\0`;
  }
  const table = new PathTable();
  const reader = new LogReader(table);
  reader.push(text);
  const tree = new TreeReader(table);
  tree.push(paths.join("\0") + "\0");
  return { head: "f".repeat(40), headAt, windowDays: 365, since: headAt - 365 * 86_400, table, tracked: tree.end(), commits: reader.end(), authors: reader.authors, shallow: false, maxCommits: 10_000, ms: 0 };
}

/** Everything an index holds, as plain data, to tell whether reading it changed it. */
function snapshot(index: SourceIndex): string {
  const buildings = Array.from({ length: index.ids.length }, (_, t) => index.buildingOf(t));
  return JSON.stringify({ spans: [...index.spans], paths: [...index.paths], extensions: [...index.extensions], ids: index.ids, buildings });
}

describe("the source index shared per model and city", () => {
  it("is built once for a model and a city, and anew for another city or another model object", () => {
    const model: Model = generateModel({ types: 800, seed: 5 });
    const first = buildCity(model);
    const a = sourceIndexOf(model, first.city, nodeOf(first.city));
    expect(sourceIndexOf(model, first.city, nodeOf(first.city))).toBe(a);
    // A new layout of the same model: its own index, with the lists of the model shared (as before).
    const second = buildCity(model, { plan: first.plan });
    const b = sourceIndexOf(model, second.city, nodeOf(second.city));
    expect(b).not.toBe(a);
    expect(b.spans).toBe(a.spans);
    // A copy of the model (a new analysis with the same content): nothing shared.
    const copy: Model = structuredClone(model);
    const c = sourceIndexOf(copy, first.city, nodeOf(first.city));
    expect(c).not.toBe(a);
    expect(c.spans).not.toBe(a.spans);
    // The shared index is what a fresh one is.
    expect(snapshot(a)).toBe(snapshot(new SourceIndex(structuredClone(model), first.city, nodeOf(first.city))));
  });

  it("is read by the construction mapping and the history alike without changing", () => {
    const model: Model = generateModel({ types: 800, seed: 9 });
    const { city } = buildCity(model);
    const index = sourceIndexOf(model, city, nodeOf(city));
    const before = snapshot(index);
    const paths = [...index.paths.values()];
    const changes: FileChange[] = paths.filter((_, i) => i % 13 === 0).map((path, i): FileChange => ({ path, change: i % 4 === 0 ? "deleted" : "modified", at: 1000 + i }));
    const construction = mapConstruction(index, changes, { since: "load", baseline: 0, modelTime: 500 });
    const history = historyOf(paths, 60, 5);
    // The time it took aside, which is no result.
    const timeless = (c: ReturnType<typeof churnOf>) => ({ ...c, info: { ...c.info, ms: 0 } });
    const churn = timeless(churnOf(index, history, ""));
    expect(churn.info.counted).toBeGreaterThan(0);
    expect(construction.types.length).toBeGreaterThan(0);
    expect(snapshot(index)).toBe(before);
    // Mapped once more on the same index, in the other order: the same answers.
    expect(timeless(churnOf(index, history, ""))).toEqual(churn);
    expect(mapConstruction(index, changes, { since: "load", baseline: 0, modelTime: 500 })).toEqual(construction);
    // And the same as on an index of their own.
    const own = new SourceIndex(structuredClone(model), city, nodeOf(city));
    expect(timeless(churnOf(own, history, ""))).toEqual(churn);
    expect(mapConstruction(own, changes, { since: "load", baseline: 0, modelTime: 500 })).toEqual(construction);
  });

  it("is the one both trackers of the server use, and follows the store shown", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: { git: false }, churn: { git: false } });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const store = app.hub.modelStore!;
    const ofSources = (app.sources as unknown as { index: SourceIndex | null }).index;
    const ofChurn = (app.churn as unknown as { index: SourceIndex | null }).index;
    expect(ofSources).not.toBeNull();
    expect(ofSources).toBe(ofChurn);
    expect(ofSources).toBe(sourceIndexOf(store.model, store.city, store.nodeOf));
  });
});
