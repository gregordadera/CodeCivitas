/**
 * The city on the 2D map and what a lens sets on it: a new city (`load`), the states as drawn (with what a preview
 * shows elsewhere hidden), lens colours, arcs, the time of day and the landscape, the ground the camera may reach, and
 * the growing of a new city tile by tile, and of a few buildings one by one while the others stand.
 */

import { DEFAULT_SCENERY, Flag, NodeKind, type CityPackage, type Scenery } from "@codecivitas/core";
import { airportSite, AirportTraffic, sameSite } from "../../airport.js";
import { spireOf } from "../../building-shape.js";
import { buildCityIndex, tileOfInstance } from "../../city-index.js";
import { growthSeconds, sinkPlan } from "../../growth.js";
import { labelCandidates, LabelKind, tallSpires } from "../../labels-layout.js";
import { buildLandScene } from "../../land-scene.js";
import { pictureOfDrag } from "../../preview.js";
import { NodeState, type ArcLabel, type Daylight, type RenderArc } from "../../types.js";
import { flatArcs } from "../flat-arcs.js";
import { flatLight } from "../flat-paint.js";
import { changedTiles, litMinPx, platesChanged } from "../flat-scene.js";
import type { TileCache } from "./common.js";
import type { FlatHost } from "./host.js";
import type { MapState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type FlatCityHost = Pick<
  FlatHost,
  | "buildMs"
  | "canAnimate"
  | "dropArcLayer"
  | "dropGround"
  | "invalidate"
  | "resetCamera"
  | "setCurves"
  | "startFade"
  | "watchAirport"
>;

/**
 * The buildings that rise when some others stand from the first frame (a start so early that the building has risen
 * before the clock starts, `STANDS`); null when all of them rise (a new city, which grows tile by tile) or none.
 */
export function risingOf(order: ArrayLike<number>, buildings: number, starts: Float32Array, riseSeconds: number): { nodes: Int32Array; starts: Float32Array } | null {
  const nodes: number[] = [];
  const own: number[] = [];
  let standing = false;
  for (let j = 0; j < buildings; j++) {
    const i = order[j]!;
    const s = starts[i]!;
    if (s + riseSeconds <= 0) standing = true;
    else {
      nodes.push(i);
      own.push(s);
    }
  }
  return standing && nodes.length > 0 ? { nodes: Int32Array.from(nodes), starts: Float32Array.from(own) } : null;
}

/** The city and what a lens sets on it. */
export class FlatCity {
  private arcs: ReadonlyArray<RenderArc> = [];
  private daylight: Daylight = "day";
  private scenery: Scenery = DEFAULT_SCENERY;
  private growDone: (() => void) | null = null;
  private growTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly map: MapState,
    private readonly host: FlatCityHost,
  ) {}

  load(city: CityPackage): void {
    if (this.map.state === "disposed") return;
    const t0 = performance.now();
    const previous = this.map.index?.city;
    this.endGrowth();
    this.map.index = buildCityIndex(city);
    this.map.land = buildLandScene(city, this.map.index.tileSize * 2);
    this.map.states = null;
    this.map.drawnStates = null;
    this.map.colors = null;
    this.map.palette = undefined;
    this.arcs = [];
    this.map.arcLabels = [];
    this.host.setCurves([]);
    this.host.dropArcLayer();
    this.map.cut = null;
    this.map.drag = null;
    this.map.dragPic = null;
    this.map.plan = null;
    this.map.planPic = null;
    this.map.shown = null;
    this.map.lensMarks = [];
    this.map.sites = null;
    this.map.sitePic = null;
    this.map.trail = null;
    this.map.trailDrawn = { prints: 0, floors: 0, glows: 0 };
    this.map.pointerNode = null;
    this.map.pointerDrawn = null;
    this.map.marked = [];
    this.host.dropGround();
    this.map.worldVersion++;
    this.map.tiles = new Array<TileCache | null>(this.map.index.tileCount).fill(null);
    this.map.visibleTiles = new Uint8Array(this.map.index.tileCount);
    this.map.own = labelCandidates(this.map.index).map((c) => (c.kind === LabelKind.Region ? { ...c, text: c.text.toUpperCase() } : c));
    this.map.landmarks = [];
    for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.flags[i]! & Flag.Landmark) this.map.landmarks.push(i);
    this.map.spires = [];
    for (let i = 1; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      const spire = spireOf(city, i);
      if (spire > 0) this.map.spires.push({ node: i, spire });
    }
    this.map.tallSpires = tallSpires(this.map.index);
    const site = airportSite(city.lot);
    if (!this.map.traffic || !sameSite(this.map.traffic.site, site)) {
      this.map.traffic = new AirportTraffic(site);
      // On the map nothing moves by itself.
      this.map.traffic.setStill(true, performance.now());
      this.map.traffic.set(this.map.agents, performance.now(), false);
      this.map.traffic.setCalls(this.map.agentCalls, performance.now(), false);
      this.host.watchAirport();
    }
    this.map.camera.setBounds(this.reach());
    const same =
      previous !== undefined &&
      previous.source.solution === city.source.solution &&
      Math.abs(previous.bounds.maxX - previous.bounds.minX - (city.bounds.maxX - city.bounds.minX)) < 1 &&
      Math.abs(previous.bounds.maxZ - previous.bounds.minZ - (city.bounds.maxZ - city.bounds.minZ)) < 1;
    if (!same) this.host.resetCamera();
    this.host.buildMs = performance.now() - t0;
    this.host.invalidate();
  }

  setStates(states: Uint8Array): void {
    const index = this.map.index;
    if (!index) return;
    if (states.length !== index.city.nodeCount) throw new Error(`setStates: expected ${index.city.nodeCount} entries, got ${states.length}`);
    const before = this.map.drawnStates;
    this.map.states = states;
    this.applyStates(before);
  }

  setColors(colors: Uint16Array | null, palette?: string[]): void {
    const index = this.map.index;
    if (!index) return;
    if (colors && colors.length !== index.city.nodeCount) throw new Error(`setColors: expected ${index.city.nodeCount} entries, got ${colors.length}`);
    this.map.colors = colors;
    this.map.palette = colors ? palette : undefined;
    this.repaintAll();
  }

  setArcs(arcs: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []): void {
    this.arcs = arcs;
    this.map.arcLabels = labels;
    this.host.setCurves(this.map.index ? flatArcs(this.map.index, arcs, this.map.drawnStates) : []);
    this.host.invalidate();
  }

  setDaylight(daylight: Daylight): void {
    if (daylight === this.daylight) return;
    // The picture as it was fades out over the new one; a cut where motion is unwanted or unseen, and before the
    // first frame, so a window that starts dark never shows the day.
    if (this.host.canAnimate()) this.host.startFade();
    this.daylight = daylight;
    this.map.light = flatLight(daylight, this.scenery);
    this.map.patterns = null;
    this.repaintAll();
  }

  /** The scenery of the land: other colours for the same ground, so the map is painted anew and nothing else. */
  setScenery(scenery: Scenery): void {
    if (scenery === this.scenery) return;
    if (this.host.canAnimate()) this.host.startFade();
    this.scenery = scenery;
    this.map.light = flatLight(this.daylight, scenery);
    this.repaintAll();
  }

  /**
   * With `sinkSeconds` what will rise goes away first, as the city lets it sink (`sinkPlan`): over that time a rising
   * building shrinks to the middle of its lot along the curve it rises by, a growing tile fades out. Where the map may
   * not move by itself (reduced motion) it is gone at once, as without it.
   */
  grow(starts: Float32Array | null, riseSeconds = 0.8, sinkSeconds = 0): Promise<void> {
    const index = this.map.index;
    this.endGrowth();
    if (!index || !starts) return Promise.resolve();
    if (starts.length !== index.city.nodeCount) throw new Error(`grow: expected ${index.city.nodeCount} entries, got ${starts.length}`);
    const total = growthSeconds(starts, riseSeconds);
    if (total <= 0) return Promise.resolve();
    this.map.growSink = sinkSeconds > 0 && this.host.canAnimate() ? (sinkPlan(starts, sinkSeconds)?.seconds ?? 0) : 0;
    // Some stand from the first frame (`STANDS`), some rise: only those rise, one by one, over the map that stands.
    const rising = risingOf(index.order, index.buildingCount, starts, riseSeconds);
    if (rising) {
      this.map.growNodes = rising;
      this.map.growRise = Math.max(0.05, riseSeconds);
      this.map.growStart = performance.now();
      this.applyStates(this.map.drawnStates);
      return new Promise<void>((resolve) => {
        this.growDone = resolve;
        this.growTimer = setTimeout(() => this.endGrowth(), total * 1000);
        this.host.invalidate();
      });
    }
    // The map grows tile by tile: a tile fades in when its first building would rise in the city.
    const tiles = new Float32Array(index.tileCount).fill(Infinity);
    for (let j = 0; j < index.buildingCount; j++) {
      const i = index.order[j]!;
      const t = tileOfInstance(index, j);
      if (starts[i]! < tiles[t]!) tiles[t] = starts[i]!;
    }
    for (let t = 0; t < tiles.length; t++) if (!Number.isFinite(tiles[t]!)) tiles[t] = 0;
    this.map.growTiles = tiles;
    this.map.growRise = Math.max(0.05, riseSeconds);
    this.map.growStart = performance.now();
    return new Promise<void>((resolve) => {
      this.growDone = resolve;
      // On a timer, so it also ends in a hidden tab that draws no frames.
      this.growTimer = setTimeout(() => this.endGrowth(), total * 1000);
      this.host.invalidate();
    });
  }

  /** The states as drawn, and what has to be painted anew because of them. */
  private applyStates(before: Uint8Array | null): void {
    const index = this.map.index;
    if (!index) return;
    let drawn = this.map.states ? new Uint8Array(this.map.states) : null;
    if (drawn) for (const n of this.map.shown?.hidden ?? []) if (n >= 0 && n < drawn.length) drawn[n]! |= NodeState.Hidden;
    // Buildings that rise are not in the tiles: they are drawn over them as they rise.
    const rising = this.map.growNodes;
    if (rising) {
      drawn ??= new Uint8Array(index.city.nodeCount);
      for (const n of rising.nodes) if (n < drawn.length) drawn[n]! |= NodeState.Hidden;
    }
    this.map.drawnStates = drawn;
    const litMin = litMinPx(drawn, index.city.kind);
    if (litMin !== this.map.litMin) this.map.worldVersion++;
    this.map.litMin = litMin;
    for (const t of changedTiles(index, before, drawn)) {
      this.map.tiles[t] = null;
      this.map.worldVersion++;
    }
    if (platesChanged(index.city, before, drawn)) {
      this.host.dropGround();
      this.map.worldVersion++;
    }
    this.map.marked = [];
    if (drawn) for (let i = 1; i < drawn.length; i++) if (drawn[i]! & (NodeState.Selected | NodeState.Hovered) && !(drawn[i]! & NodeState.Hidden)) this.map.marked.push(i);
    this.host.setCurves(flatArcs(index, this.arcs, drawn));
    this.host.invalidate();
  }

  /** Lens colours or time of day changed: everything is painted anew. */
  private repaintAll(): void {
    this.host.dropGround();
    this.map.groundVersion++;
    this.map.worldVersion++;
    this.map.tiles.fill(null);
    this.host.invalidate();
  }

  applyPreview(): void {
    this.map.shown = this.map.dragPic ? pictureOfDrag(this.map.dragPic) : this.map.planPic;
    this.applyStates(this.map.drawnStates);
  }

  /** Ground the camera may go to: the land, and the harbour and the countries abroad. */
  reach(): { minX: number; minZ: number; maxX: number; maxZ: number } {
    const lot = this.map.index?.city.lot;
    const land = { minX: lot?.[0] ?? 0, minZ: lot?.[1] ?? 0, maxX: (lot?.[0] ?? 0) + (lot?.[2] ?? 100), maxZ: (lot?.[1] ?? 0) + (lot?.[3] ?? 100) };
    const r = this.map.land?.reach;
    const out = r ? { minX: Math.min(land.minX, r.minX), minZ: Math.min(land.minZ, r.minZ), maxX: Math.max(land.maxX, r.maxX), maxZ: Math.max(land.maxZ, r.maxZ) } : land;
    const site = this.map.traffic?.site.bounds;
    if (site && Number.isFinite(site.minX)) {
      out.minX = Math.min(out.minX, site.minX);
      out.minZ = Math.min(out.minZ, site.minZ);
      out.maxX = Math.max(out.maxX, site.maxX);
      out.maxZ = Math.max(out.maxZ, site.maxZ);
    }
    return out;
  }

  endGrowth(): void {
    if (this.growTimer !== null) clearTimeout(this.growTimer);
    this.growTimer = null;
    const was = this.map.growTiles !== null || this.map.growNodes !== null;
    const rose = this.map.growNodes !== null;
    this.map.growTiles = null;
    this.map.growNodes = null;
    this.map.growSink = 0;
    // The risen buildings go back into their tiles.
    if (rose && this.map.state !== "disposed") this.applyStates(this.map.drawnStates);
    const done = this.growDone;
    this.growDone = null;
    done?.();
    if (was) this.host.invalidate();
  }
}
