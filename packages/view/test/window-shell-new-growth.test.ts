// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://127.0.0.1:4893/?token=test" }
//
// "Grown anew" in the window shell (`window-shell-kit.ts` has the bridge and the page), against a server with the
// city chronicle: the sample city was seen on a visit before, then analysed again with new, renamed, moved and changed
// types, and once more while the window is open. The search (Ctrl+K) offers both periods with their counts, and the tab
// Chronicle a button; a run hands the renderer starts in which exactly the new buildings rise and every other node
// stands; with reduced motion nothing rises and the new buildings are lit for a moment instead.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NodeKind, type Model, type TypeNode } from "@codecivitas/core";
import { ensureSample } from "../../cli/src/sample.js";
import { CodeCivitasServer } from "../../server/src/app.js";
import { STANDS } from "../src/render/growth.js";
import { FlatCityRenderer } from "../src/render/flat/flat-renderer.js";
import { NodeState } from "../src/render/types.js";
import type { ViewApp } from "../src/app/view-app.js";
import { $, buttonIn, press, settle, shell, startShell, stopShell, toast, until } from "./window-shell-kit.js";

let app: ViewApp;
const FAST = { delayMs: 0, seenWriteMs: 10, endWriteMs: 10 };
const grows: (Float32Array | null)[] = [];
const statesSet: Uint8Array[] = [];
let modelPath = "";
/** IDs of the types of each kind of change, by the analysis that made them. */
const ids = { visitNew: [] as string[], analysisNew: [] as string[], renamed: "", moved: "", changed: "" };

/** A copy of `t` under a new simple name in its namespace: a new type, with a file of its own and no relations. */
function newType(t: TypeNode, name: string): TypeNode {
  const qualifiedName = t.ns === "" ? name : `${t.ns}.${name}`;
  return { ...structuredClone(t), id: t.id.replace(`|${t.qualifiedName}`, `|${qualifiedName}`), name, qualifiedName, files: [{ path: `src/New/${name}.cs`, start: 1, end: 40 }], outer: null } as TypeNode;
}

/** Gives `t` a new place or name, with everything that names it. */
function reidentify(m: Model, t: TypeNode, ns: string, name: string): string {
  const from = t.id;
  const qualifiedName = ns === "" ? name : `${ns}.${name}`;
  const to = t.id.replace(`|${t.qualifiedName}`, `|${qualifiedName}`);
  for (const e of m.edges) {
    if (e.from === from) e.from = to;
    if (e.to === from) e.to = to;
  }
  for (const x of m.members ?? []) if (x.type === from) Object.assign(x, { type: to, id: x.id.replace(`|${t.qualifiedName}.`, `|${qualifiedName}.`) });
  for (const x of m.memberEdges ?? []) {
    x.from = x.from.replace(`|${t.qualifiedName}.`, `|${qualifiedName}.`);
    x.to = x.to.replace(`|${t.qualifiedName}.`, `|${qualifiedName}.`);
  }
  for (const x of m.types) if (x.outer === from) x.outer = to;
  Object.assign(t, { id: to, name, qualifiedName, ns });
  return to;
}

/** The sample of the next analysis: three new classes, one renamed, one moved to another district, one grown. */
function nextAnalysis(model: Model): Model {
  const m = structuredClone(model);
  const classes = m.types.filter((t) => t.kind === "class" && t.outer === null && !t.generated && (m.members ?? []).some((x) => x.type === t.id));
  const [a, b, c, d, e] = [classes[11]!, classes[57]!, classes[140]!, classes[230]!, classes[333]!];
  for (const [k, t] of [a, b, c].entries()) {
    const fresh = newType(t, `${t.name}Successor${k}`);
    m.types.push(fresh);
    ids.visitNew.push(fresh.id);
  }
  ids.renamed = reidentify(m, d, d.ns, `${d.name}Renamed`);
  const other = m.types.find((t) => t.project === e.project && t.ns !== e.ns && t.ns !== "")!.ns;
  ids.moved = reidentify(m, e, other, e.name);
  const grown = classes[400]!;
  grown.metrics = { ...grown.metrics, loc: grown.metrics.loc + 60 };
  ids.changed = grown.id;
  return m;
}

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), "window-shell-grow-"));
  modelPath = ensureSample(home, "window-test").model;
  // The visit before: the server shows the sample and keeps its print.
  const before = new CodeCivitasServer({ home, port: 0, openBrowser: false, sources: false, trail: false, chronicle: FAST, buildWorker: false, compareWorker: false, lotWorker: false });
  await before.open(modelPath);
  await until(() => before.hub.status.state === "ready", "the first visit", 120_000);
  await before.chronicle!.settled();
  await before.close();
  // Then an analysis while nobody looked.
  const model = JSON.parse(readFileSync(modelPath, "utf8")) as Model;
  writeFileSync(modelPath, JSON.stringify(nextAnalysis(model)));

  const grow = FlatCityRenderer.prototype.grow;
  vi.spyOn(FlatCityRenderer.prototype, "grow").mockImplementation(function (this: FlatCityRenderer, starts, rise) {
    grows.push(starts ? new Float32Array(starts) : null);
    return grow.call(this, starts, rise);
  });
  const setStates = FlatCityRenderer.prototype.setStates;
  vi.spyOn(FlatCityRenderer.prototype, "setStates").mockImplementation(function (this: FlatCityRenderer, states) {
    statesSet.push(new Uint8Array(states));
    return setStates.call(this, states);
  });
  ({ app } = await startShell(undefined, { home, open: (server) => server.open(modelPath) }, { chronicle: FAST }));
  await until(() => app.chronicle?.report && !app.chronicle.pending, "the report since the last visit", 60_000);
}, 240_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await stopShell();
});

/** Opens the search and types `words` as a command; returns the commands listed, Enter runs the first. */
const palette = async (words: string, run = true) => {
  press("k", { ctrlKey: true });
  await settle();
  const input = $("palette-input") as HTMLInputElement;
  input.value = `>${words}`;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  const listed = [...$("palette-list").querySelectorAll("[role=option]")].map((o) => o.textContent ?? "");
  input.dispatchEvent(new KeyboardEvent("keydown", { key: run ? "Enter" : "Escape", bubbles: true, cancelable: true }));
  await settle();
  return listed;
};

const nodeOf = (id: string) => app.indexOf(id)!;
/** The nodes that rise in a build-up: every start that is not `STANDS`. */
const risingIn = (starts: Float32Array) => [...starts.keys()].filter((i) => starts[i] !== STANDS).sort((a, b) => a - b);

describe("grown anew in the window", () => {
  it("offers the last visit in the search, with its count, and lets exactly the new buildings rise", async () => {
    // Not while the first start shows the city: it frames and turns the camera itself.
    await until(() => app.firstStart.phase === "flight" || app.firstStart.phase === "done", "the first flight");
    if (app.firstStart.phase === "flight") {
      expect(app.newGrowthBlocked).toBe("The first flight is still under way: any key ends it.");
      // A click ends it (a modifier or Ctrl+K does not).
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    }
    await until(() => app.newGrowthBlocked === null, "the end of the first start");
    const choices = app.newGrowthChoices;
    expect(choices[0]).toMatchObject({ period: "visit", available: true, count: 3 });
    // No analysis before this one while the window is open: the previous analysis is not offered.
    const listed = await palette("grow again", false);
    expect(listed.some((l) => /^Let the new buildings grow again: since your last visit \(.+\) \(3\)/.test(l))).toBe(true);
    expect(listed.some((l) => /since the analysis of/.test(l))).toBe(choices[1]!.available);

    grows.length = 0;
    await palette("grow again: since your last visit");
    expect(toast()).toMatch(/^Since your last visit \(.+\): 3 new buildings grow again\.$/);
    await until(() => grows.length > 0, "the build-up");
    const starts = grows[0]!;
    const city = app.cityPackage!;
    expect(starts.length).toBe(city.nodeCount);
    expect(risingIn(starts)).toEqual(ids.visitNew.map(nodeOf).sort((a, b) => a - b));
    // Renamed, moved and changed types stand, as does everything else.
    for (const id of [ids.renamed, ids.moved, ids.changed]) expect(starts[nodeOf(id)]).toBe(STANDS);
    let standing = 0;
    for (let i = 0; i < city.nodeCount; i++) if (starts[i] === STANDS) standing++;
    expect(standing).toBe(city.nodeCount - 3);
    // Lit while they rise, over whatever the lens dims.
    const lit = statesSet[statesSet.length - 1]!;
    for (const id of ids.visitNew) expect(lit[nodeOf(id)]! & NodeState.Highlighted).toBe(NodeState.Highlighted);
    expect(app.newGrowth.running).toBe(true);
    // It ends on its timers, without a frame: standing after the rise, unlit a moment later.
    await until(() => !app.newGrowth.running, "the end of the run", 10_000);
    const after = statesSet[statesSet.length - 1]!;
    for (const id of ids.visitNew) expect(after[nodeOf(id)]! & NodeState.Highlighted).toBe(0);
  }, 30_000);

  it("offers the previous analysis once there is one, counting only what it brought", async () => {
    const model = JSON.parse(readFileSync(modelPath, "utf8")) as Model;
    const base = model.types.find((t) => t.kind === "class" && t.outer === null && t.id !== ids.changed)!;
    const fresh = newType(base, `${base.name}Latest`);
    model.types.push(fresh);
    ids.analysisNew.push(fresh.id);
    writeFileSync(modelPath, JSON.stringify(model));
    await until(() => app.indexOf(fresh.id) !== undefined && app.analysisChanges && !app.changesPending, "the next analysis", 60_000);
    await until(() => app.chronicle?.report && !app.chronicle.pending && app.newGrowthChoices[0]!.count === 4, "the report of the next analysis", 60_000);
    const [visit, previous] = app.newGrowthChoices;
    expect(previous).toMatchObject({ period: "analysis", available: true, count: 1 });
    expect(visit).toMatchObject({ available: true, count: 4 });
    grows.length = 0;
    await palette("grow again: since the analysis of");
    expect(toast()).toMatch(/^Since the analysis of .+: 1 new building grows again\.$/);
    await until(() => grows.length > 0, "the build-up");
    expect(risingIn(grows[0]!)).toEqual([nodeOf(fresh.id)]);
    await until(() => !app.newGrowth.running, "the end of the run", 10_000);
  }, 120_000);

  it("has a button in the tab Chronicle", async () => {
    await palette("What changed since your last visit");
    await until(() => $("panel-body").textContent?.includes("Let the new buildings grow"), "the tab Chronicle");
    // The line under a name wraps to two lines at most in the narrow panel; its whole text is its tip.
    const subs = [...$("panel-body").querySelectorAll<HTMLElement>(".item.chronicle-row .t span")];
    expect(subs.length).toBeGreaterThan(0);
    for (const s of subs) expect(s.title).toBe(s.textContent);
    const b = buttonIn($("panel-body"), "Let the new buildings grow");
    expect(b.title).toMatch(/^The 4 buildings that are new since your last visit \(.+\) sink and grow again; the others stand$/);
    grows.length = 0;
    b.click();
    await until(() => grows.length > 0, "the build-up");
    expect(risingIn(grows[0]!)).toEqual([...ids.visitNew, ...ids.analysisNew].map(nodeOf).sort((a, b) => a - b));
    await until(() => !app.newGrowth.running, "the end of the run", 10_000);
  }, 30_000);

  it("with reduced motion lights the new buildings for a moment and lets nothing rise", async () => {
    await palette("Motion: Off");
    expect(app.newGrowth.still).toBe(true);
    const listed = await palette("Light up the new buildings", false);
    expect(listed.some((l) => /^Light up the new buildings: since your last visit/.test(l))).toBe(true);
    grows.length = 0;
    statesSet.length = 0;
    await palette("Light up the new buildings: since the analysis");
    expect(toast()).toMatch(/: 1 new building lights up\.$/);
    await until(() => statesSet.some((s) => (s[nodeOf(ids.analysisNew[0]!)]! & NodeState.Highlighted) !== 0), "the light");
    expect(grows).toEqual([]);
    await until(() => !app.newGrowth.running, "the light to go", 10_000);
    expect(statesSet[statesSet.length - 1]![nodeOf(ids.analysisNew[0]!)]! & NodeState.Highlighted).toBe(0);
    await palette("Motion: On");
  }, 30_000);

  it("says so and moves nothing when nothing is new, and refuses in the build mode", async () => {
    const model = JSON.parse(readFileSync(modelPath, "utf8")) as Model;
    model.types.find((t) => t.id === ids.changed)!.metrics.loc += 5;
    writeFileSync(modelPath, JSON.stringify(model));
    await until(() => app.newGrowthChoices[1]!.available && app.newGrowthChoices[1]!.count === 0, "an analysis without new types", 60_000);
    grows.length = 0;
    await palette("grow again: since the analysis of");
    expect(toast()).toMatch(/^Since the analysis of .+: no new building, so nothing grows\.$/);
    await settle(20);
    expect(grows).toEqual([]);
    press("z");
    await until(() => app.build.on, "the build mode");
    expect(await palette("grow again", false)).toEqual(expect.not.arrayContaining([expect.stringMatching(/grow again/)]));
    expect(app.growNew("visit")).toEqual({ refused: "Not in the build mode: leave it first (Z)." });
    press("z");
    await until(() => !app.build.on, "the build mode to end");
    const listedAfter = await palette("grow again", false);
    expect(listedAfter.some((l) => /since your last visit/.test(l))).toBe(true);
    expect(app.cityPackage!.kind[nodeOf(ids.visitNew[0]!)]).toBe(NodeKind.Building);
    expect(shell.warnings.filter((w) => /grow/i.test(w))).toEqual([]);
  }, 120_000);
});
