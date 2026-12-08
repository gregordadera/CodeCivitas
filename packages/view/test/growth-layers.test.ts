import { NodeKind } from "@codecivitas/core";
import { Vector2, Vector4, type InstancedBufferAttribute, type Mesh } from "three";
import { describe, expect, it } from "vitest";
import { buildCityIndex, tileInstances } from "../src/render/city-index.js";
import { CageStyle, SCAFFOLD_LIFT, SCAFFOLD_RAIL, sitePicture } from "../src/render/construction.js";
import { bodyHeightOf } from "../src/render/cutaway.js";
import { GROWN, HELD, STANDS, type GrowthShare } from "../src/render/growth.js";
import { TileLod } from "../src/render/lod.js";
import { pointerTarget } from "../src/render/pointer-mark.js";
import { BuildingLayer } from "../src/render/three/buildings.js";
import { SiteLayer } from "../src/render/three/construction.js";
import { CutawayLayer } from "../src/render/three/cutaway.js";
import { LitMarkLayer } from "../src/render/three/lit-marks.js";
import { PointerLayer } from "../src/render/three/pointer-mark.js";
import { ThemeColors } from "../src/render/three/theme.js";
import { TrailLayer } from "../src/render/three/trail.js";
import { NodeState } from "../src/render/types.js";
import { sampleCity } from "./helpers.js";

// The layers of the 3D city as far as a build-up reaches them, without a graphics card: what they would upload.

const city = sampleCity("S", 7);
const index = buildCityIndex(city);
const shared = { uGrowTime: { value: GROWN }, uGrowRise: { value: 1 }, uDusk: { value: 0 }, uPointer: { value: new Vector4() }, uPointerPlate: { value: new Vector4() } };
const viewport = { value: new Vector2(1280, 800) };

/** The first block with at least `least` buildings, with its tile and its nodes. */
function blockWith(least: number, after = -1): { block: number; tile: number; nodes: number[] } {
  for (let t = 0; t < index.tileCount; t++) {
    for (let b = index.tileBlockStart[t]!; b < index.tileBlockStart[t + 1]!; b++) {
      const nodes = Array.from(index.order.subarray(index.blockStart[b]!, index.blockStart[b + 1]!));
      if (b > after && nodes.length >= least) return { block: b, tile: t, nodes };
    }
  }
  throw new Error("no such block");
}

interface TileInside {
  near: Mesh;
  far: Mesh;
  risers: Mesh | null;
}
const inside = (layer: BuildingLayer) => layer as unknown as { tiles: TileInside[]; blockGrow: Float32Array; grow: Float32Array };
const half: GrowthShare = (node) => (city.kind[node] === NodeKind.Building ? 0.5 : 1);
const values = (a: InstancedBufferAttribute, count: number) => Array.from(a.array as Float32Array).slice(0, count);

describe("BuildingLayer: a build-up in which some buildings of a block stand and some rise", () => {
  const mixed = blockWith(3);
  const whole = blockWith(2, mixed.block);
  const starts = new Float32Array(city.nodeCount).fill(STANDS);
  starts[mixed.nodes[1]!] = 0.4;
  for (const node of whole.nodes) starts[node] = 0.6 + node * 1e-4;

  it("leaves the box of such a block out and draws its buildings one by one with the far level of its tile", () => {
    const layer = new BuildingLayer(index, shared, new ThemeColors());
    const forced = Array.from(layer.forceNear);
    const meshes = layer.group.children.length;
    layer.setGrowth(starts);
    const { tiles, blockGrow } = inside(layer);
    expect(blockGrow[mixed.block]).toBe(HELD);
    // A block all of whose buildings rise starts with the first of them, as before; one that stands, stands.
    expect(blockGrow[whole.block]).toBe(Math.fround(Math.min(...whole.nodes.map((n) => starts[n]!))));
    expect(Array.from(blockGrow).filter((s) => s !== STANDS)).toHaveLength(2);
    // No tile is forced to another level for it.
    expect(Array.from(layer.forceNear)).toEqual(forced);
    expect(layer.riserTiles).toBe(1);
    expect(layer.group.children.length).toBe(meshes + 1);
    const risers = tiles[mixed.tile]!.risers!;
    // Its own starts: those of the buildings of the block, every other building of the tile held back for good.
    const [s, e] = tileInstances(index, mixed.tile);
    const own = Array.from((risers.geometry.getAttribute("iGrow") as InstancedBufferAttribute).array as Float32Array);
    expect(own).toHaveLength(e - s);
    for (let j = s; j < e; j++) {
      const node = index.order[j]!;
      expect(own[j - s], `node ${node}`).toBe(mixed.nodes.includes(node) ? starts[node] : HELD);
    }
    // Everything else it draws from is what the near level of the tile draws from, so states and colours follow.
    for (const name of ["iLot", "iHeight", "iSpire", "iMeta", "iColor", "iForm"]) expect(risers.geometry.getAttribute(name), name).toBe(tiles[mixed.tile]!.near.geometry.getAttribute(name));
    // Drawn where the far level of the tile is drawn, and only there.
    const lod = new Uint8Array(index.tileCount).fill(TileLod.Far);
    layer.applyLod(lod);
    expect(risers.visible).toBe(true);
    layer.applyLod(lod.fill(TileLod.Near));
    expect(risers.visible).toBe(false);
    layer.applyLod(lod.fill(TileLod.Culled));
    expect(risers.visible).toBe(false);
    layer.dispose();
  });

  it("puts the box back when the build-up is over, and is then as it was before", () => {
    const layer = new BuildingLayer(index, shared, new ThemeColors());
    const meshes = layer.group.children.length;
    layer.setGrowth(starts);
    layer.endGrowth();
    expect(layer.riserTiles).toBe(0);
    expect(layer.group.children.length).toBe(meshes);
    expect(inside(layer).blockGrow[mixed.block]).toBe(STANDS);
    expect(Array.from(inside(layer).blockGrow).some((s) => s === HELD)).toBe(false);
    // A second build-up replaces what the first one drew; null lets everything stand.
    layer.setGrowth(starts);
    layer.setGrowth(starts);
    expect(layer.riserTiles).toBe(1);
    expect(layer.group.children.length).toBe(meshes + 1);
    layer.setGrowth(null);
    expect(layer.riserTiles).toBe(0);
    expect(Array.from(inside(layer).blockGrow).every((s) => s === STANDS)).toBe(true);
    layer.dispose();
  });

  it("draws nothing one by one where every building rises: the first build-up of a city", () => {
    const layer = new BuildingLayer(index, shared, new ThemeColors());
    const all = new Float32Array(city.nodeCount).fill(STANDS);
    for (let j = 0; j < index.buildingCount; j++) all[index.order[j]!] = (j % 40) * 0.02;
    layer.setGrowth(all);
    expect(layer.riserTiles).toBe(0);
    const { blockGrow, grow } = inside(layer);
    for (let b = 0; b < index.blockCount; b++) expect(blockGrow[b]).toBe(Math.min(...grow.subarray(index.blockStart[b]!, index.blockStart[b + 1]!)));
    layer.dispose();
  });
});

describe("what sits on and at a building follows its height in a build-up", () => {
  const node = blockWith(3).nodes[1]!;
  const top = city.height[node]!;

  it("the scaffold is as high as the walls with its rail on top, and no worker stands above its highest deck", () => {
    const now = performance.now();
    const picture = sitePicture(city, { buildings: [{ node, kind: "new", at: Date.now() - 100 }], districts: [] }, Date.now());
    const scaffold = picture.cages.find((c) => c.node === node && c.style === CageStyle.Scaffold)!;
    const body = scaffold.height - SCAFFOLD_RAIL;
    const layer = new SiteLayer(index, shared, new ThemeColors());
    layer.set(picture, now, false);
    const at = layer as unknown as { cageSpan: InstancedBufferAttribute; workerPos: InstancedBufferAttribute; cageNodes: number[]; workerDeck: number[] };
    const k = picture.cages.indexOf(scaffold);
    const spans = values(at.cageSpan, layer.cages * 4);
    const workers = values(at.workerPos, layer.workers * 4);
    expect(spans[k * 4]).toBe(Math.fround(scaffold.height));

    layer.setGrowth(half);
    expect(at.cageSpan.array[k * 4]).toBe(Math.fround(body * 0.5 + SCAFFOLD_RAIL));
    // Fences and everything of other buildings stand as they are.
    picture.cages.forEach((c, i) => {
      if (i !== k) expect(at.cageSpan.array[i * 4], c.key).toBe(Math.fround(c.height));
    });
    const decks = at.workerDeck.map((_, w) => at.workerPos.array[w * 4 + 1]!);
    expect(decks.length).toBe(layer.workers);
    for (const [w, y] of decks.entries()) {
      expect(y).toBeLessThanOrEqual(at.workerDeck[w]!);
      if (at.workerDeck[w]! > 0) expect(y).toBeLessThanOrEqual(body * 0.5 + 0.2);
      expect(y % SCAFFOLD_LIFT).toBe(0);
    }

    // Not started: only the rail, on the ground. Over: as written for a building that stands.
    layer.setGrowth(() => 0);
    expect(at.cageSpan.array[k * 4]).toBe(SCAFFOLD_RAIL);
    expect(at.workerDeck.every((_, w) => at.workerPos.array[w * 4 + 1] === 0)).toBe(true);
    layer.setGrowth(null);
    expect(values(at.cageSpan, layer.cages * 4)).toEqual(spans);
    expect(values(at.workerPos, layer.workers * 4)).toEqual(workers);
    layer.dispose();
  });

  it("the mark over a lit building stands on its roof", () => {
    const layer = new LitMarkLayer(index, shared, viewport);
    const states = new Uint8Array(city.nodeCount);
    states[node] = NodeState.Highlighted;
    layer.set(states, () => "#ff0000");
    expect(layer.count).toBe(1);
    const at = (layer as unknown as { at: InstancedBufferAttribute }).at;
    expect(at.getY(0)).toBe(Math.fround(top));
    layer.setGrowth(half);
    expect(at.getY(0)).toBe(Math.fround(top * 0.5));
    // Written anew while it runs: still at the height of the moment.
    layer.set(states, () => "#00ff00");
    expect(at.getY(0)).toBe(Math.fround(top * 0.5));
    layer.setGrowth(null);
    expect(at.getY(0)).toBe(Math.fround(top));
    layer.dispose();
  });

  it("the beacon of pointing stands on the roof, and on an area where it stood", () => {
    const layer = new PointerLayer(shared, viewport);
    const anchor = (layer as unknown as { anchor: Vector4 }).anchor;
    const target = pointerTarget(city, null, node)!;
    layer.set(target);
    expect(anchor.y).toBe(target.anchor[1]);
    layer.setGrowth(half);
    expect(anchor.y).toBe(target.anchor[1] * 0.5);
    layer.setGrowth(null);
    expect(anchor.y).toBe(target.anchor[1]);
    const district = Array.from({ length: city.nodeCount }, (_, i) => i).find((i) => city.kind[i] === NodeKind.District)!;
    const area = pointerTarget(city, null, district)!;
    layer.setGrowth(() => 0.25);
    layer.set(area);
    expect(anchor.y).toBe(area.anchor[1]);
    layer.dispose();
  });

  it("the light of a trail reaches as high as the building, and a band on its facade is no higher than its walls", () => {
    const layer = new TrailLayer(index, shared, { value: 800 });
    layer.set({ prints: [], floors: [{ node, from: 0.1, to: 0.4, color: "#e6194b", age: "fresh", stale: false }], glows: [{ node, distance: 0 }] }, null);
    const at = layer as unknown as { glowLight: InstancedBufferAttribute; floorSpan: InstancedBufferAttribute };
    const body = bodyHeightOf(city, node);
    const span = [at.floorSpan.getX(0), at.floorSpan.getY(0)];
    expect(span).toEqual([Math.fround(body * 0.6), Math.fround(body * 0.9)]);
    expect(at.glowLight.getW(0)).toBe(Math.fround(top));
    layer.setGrowth(half);
    expect(at.glowLight.getW(0)).toBe(Math.fround(top * 0.5));
    expect([at.floorSpan.getX(0), at.floorSpan.getY(0)]).toEqual([Math.fround(body * 0.5), Math.fround(body * 0.5)]);
    layer.setGrowth(() => 0.8);
    expect([at.floorSpan.getX(0), at.floorSpan.getY(0)]).toEqual([Math.fround(body * 0.6), Math.fround(body * 0.8)]);
    layer.setGrowth(null);
    expect([at.floorSpan.getX(0), at.floorSpan.getY(0)]).toEqual(span);
    expect(at.glowLight.getW(0)).toBe(Math.fround(top));
    layer.dispose();
  });

  it("the slabs of the opened building end where its walls end", () => {
    const layer = new CutawayLayer(index, shared, new ThemeColors(), () => {});
    const body = bodyHeightOf(city, node);
    const slabs = [
      { bottom: body * 0.6, top: body, color: "#3cb44b" },
      { bottom: 0, top: body * 0.6, color: "#4363d8" },
    ];
    layer.set({ node, slabs, seam: 0.2, mark: null, hover: null }, "#888888", false);
    const slab = (layer as unknown as { slab: InstancedBufferAttribute }).slab.array as Float32Array;
    const ends = () => [slab[0], slab[1], slab[4], slab[5]];
    const full = ends();
    expect(full).toEqual([body * 0.6, body, 0, body * 0.6].map(Math.fround));
    layer.setGrowth(half);
    expect(ends()).toEqual([body * 0.5, body * 0.5, 0, body * 0.5].map(Math.fround));
    layer.setGrowth(null);
    expect(ends()).toEqual(full);
    layer.dispose();
  });
});
