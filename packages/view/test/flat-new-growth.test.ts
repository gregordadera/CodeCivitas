// "Grown anew" on the 2D map: a build-up in which some buildings stand (`STANDS`) lets only the others rise, one by
// one over the map that stands; they leave their tiles while they rise and come back to them when they stand. A
// build-up of a whole new city still grows tile by tile (`flat-renderer-trace.test.ts` keeps its picture).

import { NodeKind, type CityPackage } from "@codecivitas/core";
import { afterEach, describe, expect, it } from "vitest";
import { STANDS } from "../src/render/growth.js";
import { setMotionSource } from "../src/render/motion-pref.js";
import { FlatCityRenderer } from "../src/render/flat/flat-renderer.js";
import { risingOf } from "../src/render/flat/flat-renderer/city.js";
import type { MapState } from "../src/render/flat/flat-renderer/state.js";
import { NodeState } from "../src/render/types.js";
import { FakePath2D, Kit } from "./flat-trace-kit.js";
import { sampleCity } from "./helpers.js";

const restores: (() => void)[] = [];
afterEach(() => {
  // The setting first: who listens to it still finds the stand-ins of the kit in place.
  setMotionSource(null);
  restores.splice(0).forEach((f) => f());
});
// Each test runs the whole 2D map on recording canvases: under a full run of the suite that takes seconds.

function buildingsOf(city: CityPackage): number[] {
  const out: number[] = [];
  for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) out.push(i);
  return out;
}

/** The lot of a node as the trace writes the arguments of `rect`. */
const lotText = (city: CityPackage, i: number) => [0, 1, 2, 3].map((k) => String(city.lot[i * 4 + k])).join(",");

async function mapWith(city: CityPackage) {
  const kit = new Kit(true);
  restores.push(kit.install());
  const input = kit.doc.createElement("canvas");
  input.layout(960, 640);
  const r = new FlatCityRenderer();
  r.mount(input as unknown as HTMLCanvasElement);
  r.load(city);
  await kit.frames(6);
  r.setStates(new Uint8Array(city.nodeCount));
  await kit.frames(3);
  // Every rectangle put into a path from now on: the tiles of buildings are such paths.
  const rects: string[] = [];
  const rect = FakePath2D.prototype.rect;
  FakePath2D.prototype.rect = function (this: FakePath2D, ...a: number[]) {
    rects.push(a.map(String).join(","));
    return rect.apply(this, a);
  };
  restores.push(() => (FakePath2D.prototype.rect = rect));
  const map = (r as unknown as { map: MapState }).map;
  return { kit, r, rects, map };
}

/** `fillRect` calls of the trace from line `from` on (to `to`), as numbers. */
function fillRects(kit: Kit, from: number, to?: number): number[][] {
  return kit.trace.lines!.slice(from, to).flatMap((l) => {
    const m = /\.fillRect\(([^)]*)\)$/.exec(l);
    return m ? [m[1]!.split(",").map(Number)] : [];
  });
}

describe("some buildings rise while the others stand, on the 2D map", () => {
  it("takes the rising ones out of their tiles, draws them growing from the middle of their lots, then puts them back", async () => {
    const city = sampleCity("S", 7);
    const all = buildingsOf(city);
    const rising = [all[10]!, all[200]!, all[333]!];
    const { kit, r, rects, map } = await mapWith(city);
    const starts = new Float32Array(city.nodeCount).fill(STANDS);
    rising.forEach((i, k) => (starts[i] = 0.1 + 0.1 * k));
    let stood = false;
    let tilesWhileRising = 0;
    const from = kit.trace.lines!.length;
    // The kit's clock runs on with what is drawn: the build-up ends after 0.8 s of it, frames or not.
    void r.grow(starts, 0.5).then(() => {
      stood = true;
      tilesWhileRising = rects.length;
    });
    expect(map.growTiles).toBeNull();
    expect([...map.growNodes!.nodes].sort((a, b) => a - b)).toEqual([...rising].sort((a, b) => a - b));
    for (const i of rising) expect(map.drawnStates![i]! & NodeState.Hidden).toBe(NodeState.Hidden);
    // The others stay as they were drawn.
    expect(map.drawnStates!.filter((s, i) => s !== 0 && !rising.includes(i))).toHaveLength(0);
    for (let k = 0; k < 200 && !stood; k++) await kit.step(16);
    expect(stood).toBe(true);
    const to = kit.trace.lines!.length;
    // While they rose, the tiles were built again without them, with their neighbours.
    expect(tilesWhileRising).toBeGreaterThan(0);
    for (const i of rising) expect(rects.slice(0, tilesWhileRising)).not.toContain(lotText(city, i));
    // Each rose from the middle of its lot: smaller first, at last its whole lot.
    for (const i of rising) {
      const o = i * 4;
      const [x, z, w, d] = [city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!];
      const mine = fillRects(kit, from, to).filter(([fx, fz, fw, fd]) => Math.abs(fx! + fw! / 2 - (x + w / 2)) < 1e-4 && Math.abs(fz! + fd! / 2 - (z + d / 2)) < 1e-4);
      expect(mine.length).toBeGreaterThan(3);
      expect(mine[0]![2]!).toBeLessThan(w * 0.9);
      expect(Math.max(...mine.map((f) => f[2]!))).toBeCloseTo(w, 4);
      expect(Math.max(...mine.map((f) => f[3]!))).toBeCloseTo(d, 4);
    }
    // No other building was drawn on its own: the rest stood in its tiles.
    const centres = new Set(rising.map((i) => `${(city.lot[i * 4]! + city.lot[i * 4 + 2]! / 2).toFixed(3)}|${(city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]! / 2).toFixed(3)}`));
    const others = all.filter((i) => !rising.includes(i)).map((i) => `${(city.lot[i * 4]! + city.lot[i * 4 + 2]! / 2).toFixed(3)}|${(city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]! / 2).toFixed(3)}`);
    const drawnCentres = new Set(fillRects(kit, from, to).map(([fx, fz, fw, fd]) => `${(fx! + fw! / 2).toFixed(3)}|${(fz! + fd! / 2).toFixed(3)}`));
    for (const c of centres) expect(drawnCentres.has(c)).toBe(true);
    expect(others.filter((c) => drawnCentres.has(c) && !centres.has(c))).toEqual([]);
    // The timer ended it; the buildings went back into their tiles.
    expect(map.growNodes).toBeNull();
    for (const i of rising) expect(map.drawnStates![i]! & NodeState.Hidden).toBe(0);
    await kit.frames(3);
    for (const i of rising) expect(rects.slice(tilesWhileRising)).toContain(lotText(city, i));
  }, 60_000);

  it("lets a whole new city grow tile by tile, as before, and ends a running rise on null and on load", async () => {
    const city = sampleCity("S", 7);
    const all = buildingsOf(city);
    const { kit, r, map } = await mapWith(city);
    const starts = new Float32Array(city.nodeCount);
    for (let i = 0; i < starts.length; i++) starts[i] = (i % 10) * 0.05;
    void r.grow(starts, 0.5);
    expect(map.growNodes).toBeNull();
    expect(map.growTiles).not.toBeNull();
    await kit.frames(3);
    const some = new Float32Array(city.nodeCount).fill(STANDS);
    some[all[5]!] = 0;
    let ended = false;
    void r.grow(some, 0.5).then(() => (ended = true));
    expect(map.growTiles).toBeNull();
    expect(map.growNodes).not.toBeNull();
    await r.grow(null);
    expect(ended).toBe(true);
    expect(map.growNodes).toBeNull();
    expect(map.drawnStates![all[5]!]! & NodeState.Hidden).toBe(0);
    void r.grow(some, 0.5);
    r.load(city);
    expect(map.growNodes).toBeNull();
  }, 60_000);

  it("keeps what the lens hides hidden while the others rise", async () => {
    const city = sampleCity("S", 7);
    const all = buildingsOf(city);
    const { kit, r } = await mapWith(city);
    const states = new Uint8Array(city.nodeCount);
    states[all[7]!] = NodeState.Hidden;
    r.setStates(states);
    const starts = new Float32Array(city.nodeCount).fill(STANDS);
    starts[all[7]!] = 0;
    const from = kit.trace.lines!.length;
    void r.grow(starts, 0.3);
    await kit.frames(30);
    const o = all[7]! * 4;
    const cx = city.lot[o]! + city.lot[o + 2]! / 2;
    expect(fillRects(kit, from).filter(([fx, , fw]) => Math.abs(fx! + fw! / 2 - cx) < 1e-4)).toEqual([]);
  }, 60_000);
});

describe("buildings that sink before they rise again, on the 2D map", () => {
  /**
   * Runs a build-up of one building among the others that stand, and gives per frame the time since the call (ms) and
   * the width the building was drawn at on its own (0: not drawn), until the build-up ends.
   */
  async function widths(sinkSeconds: number, reduced = false) {
    const city = sampleCity("S", 7);
    const i = buildingsOf(city)[200]!;
    const { kit, r, map } = await mapWith(city);
    if (reduced) setMotionSource({ reduced: true, subscribe: () => () => {} });
    const starts = new Float32Array(city.nodeCount).fill(STANDS);
    starts[i] = 0.6;
    const o = i * 4;
    const [x, z, w, d] = [city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!];
    const t0 = kit.clock;
    let ended = false;
    void r.grow(starts, 0.5, sinkSeconds).then(() => (ended = true));
    const sink = map.growSink;
    const seen: [ms: number, width: number][] = [];
    for (let k = 0; k < 200 && !ended; k++) {
      const from = kit.trace.lines!.length;
      const at = kit.clock - t0;
      await kit.step(16);
      const mine = fillRects(kit, from).filter(([fx, fz, fw, fd]) => Math.abs(fx! + fw! / 2 - (x + w / 2)) < 1e-4 && Math.abs(fz! + fd! / 2 - (z + d / 2)) < 1e-4);
      seen.push([at + 16, Math.max(0, ...mine.map((f) => f[2]!))]);
    }
    expect(ended).toBe(true);
    return { seen, sink, w, d };
  }

  it("shrinks them into the middle of their lots over the time asked for, then lets them rise at their start", async () => {
    const { seen, sink, w } = await widths(0.35);
    expect(sink).toBeCloseTo(0.35, 6);
    const sinking = seen.filter(([ms]) => ms < 330);
    // Drawn in every frame of the sinking, from about its whole lot, smaller and smaller.
    expect(sinking.length).toBeGreaterThan(5);
    for (const [, width] of sinking) expect(width).toBeGreaterThan(0);
    expect(sinking[0]![1]).toBeGreaterThan(w * 0.9);
    for (let k = 1; k < sinking.length; k++) expect(sinking[k]![1]).toBeLessThanOrEqual(sinking[k - 1]![1] + 1e-9);
    expect(sinking.at(-1)![1]).toBeLessThan(w * 0.5);
    // Gone between the end of the sinking and its start, then it rises to its whole lot.
    for (const [ms, width] of seen) if (ms > 380 && ms < 580) expect(width, `${ms} ms`).toBe(0);
    expect(Math.max(...seen.filter(([ms]) => ms > 600).map(([, width]) => width))).toBeCloseTo(w, 3);
  }, 60_000);

  it("leaves them gone at once without a time to sink, as before", async () => {
    const { seen, sink } = await widths(0);
    expect(sink).toBe(0);
    for (const [ms, width] of seen) if (ms < 580) expect(width, `${ms} ms`).toBe(0);
  }, 60_000);

  it("leaves them gone at once where nothing should move by itself", async () => {
    const { seen, sink } = await widths(0.35, true);
    expect(sink).toBe(0);
    for (const [ms, width] of seen) if (ms < 580) expect(width, `${ms} ms`).toBe(0);
  }, 60_000);

  it("lets a whole city that grows anew fade out tile by tile before it fades in", async () => {
    const city = sampleCity("S", 7);
    const { kit, r, map } = await mapWith(city);
    const starts = new Float32Array(city.nodeCount);
    for (let i = 0; i < starts.length; i++) starts[i] = 0.4 + (i % 10) * 0.02;
    const from = kit.trace.lines!.length;
    void r.grow(starts, 0.3, 0.35);
    expect(map.growTiles).not.toBeNull();
    expect(map.growSink).toBeCloseTo(0.35, 6);
    await kit.frames(8);
    // The tiles were painted, at less than full strength and less with every frame.
    const alphas = kit.trace.lines!.slice(from).flatMap((l) => {
      const m = /\.globalAlpha=([0-9.e-]+)$/.exec(l);
      return m ? [Number(m[1])] : [];
    }).filter((a) => a > 0 && a < 1);
    expect(alphas.length).toBeGreaterThan(3);
    expect(Math.min(...alphas)).toBeLessThan(alphas[0]!);
    await r.grow(null);
    expect(map.growSink).toBe(0);
  }, 60_000);
});

describe("risingOf", () => {
  const order = [3, 1, 2];
  it("names the rising ones only when others stand", () => {
    expect(risingOf(order, 3, Float32Array.from([0, STANDS, 0.2, 0.1]), 0.8)).toEqual({ nodes: Int32Array.from([3, 2]), starts: Float32Array.from([0.1, 0.2]) });
    expect(risingOf(order, 3, Float32Array.from([0, 0, 0.2, 0.1]), 0.8)).toBeNull();
    expect(risingOf(order, 3, Float32Array.from([0, STANDS, STANDS, STANDS]), 0.8)).toBeNull();
    // Half risen already: it rises on, it does not stand.
    expect(risingOf(order, 3, Float32Array.from([0, STANDS, -0.4, STANDS]), 0.8)!.nodes).toEqual(Int32Array.from([2]));
  });
});
