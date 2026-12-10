/**
 * The city of the 3D renderer and what a lens sets on it: the package, states and colours, arcs, the time of day and
 * the landscape, the build-up (`grow`), where labels keep out, and the marks on signs.
 */

import { type CityPackage, type Scenery, DEFAULT_SCENERY } from "@codecivitas/core";
import { AirportTraffic, airportSite, sameSite } from "../../airport.js";
import { buildCityIndex } from "../../city-index.js";
import { buildCollisionGrid } from "../../collision.js";
import { buildLandScene } from "../../land-scene.js";
import { reducedMotion } from "../../motion-pref.js";
import { GROWN, growthSeconds, sinkClock, sinkPlan } from "../../growth.js";
import { TileLod } from "../../lod.js";
import type { ArcLabel, Daylight, RenderArc } from "../../types.js";
import type { SignMark } from "../../labels-layout.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeCityHost = Pick<
  RendererHost,
  | "airportStill"
  | "applyArcLabels"
  | "applyGrowth"
  | "applyStates"
  | "buildMs"
  | "clearSiteTimer"
  | "colorOfNode"
  | "frameCount"
  | "invalidate"
  | "rebuildScene"
  | "resetCamera"
  | "updateWorld"
>;

/** The city and what a lens sets on it. */
export class ThreeCity {
  private scenery: Scenery = DEFAULT_SCENERY;

  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeCityHost,
  ) {}

  load(city: CityPackage): void {
    if (this.st.state === "disposed") return;
    const t0 = performance.now();
    const previous = this.st.index?.city;
    this.st.growClock.stop();
    this.st.index = buildCityIndex(city);
    // The label widths measured so far are of the names of the city before.
    this.st.atlas?.forgetWidths();
    this.st.grid = buildCollisionGrid(this.st.index);
    this.st.states = null;
    this.st.colors = null;
    this.st.colorPalette = undefined;
    this.st.arcs = [];
    this.st.arcLabels = [];
    this.st.cut = null;
    // A preview names nodes of the city before.
    this.st.drag = null;
    this.st.picture = null;
    this.st.plan = null;
    this.st.planPic = null;
    this.st.planGlide = null;
    this.st.lensMarks = [];
    this.st.shown = null;
    this.st.dragHidden = [];
    this.st.drawnStates = null;
    // So do the sites under construction; the view sends them again for the new city.
    this.st.sites = null;
    this.st.sitePic = null;
    this.st.trail = null;
    // Pointing names a node of the city before.
    this.st.pointerNode = null;
    this.host.clearSiteTimer();
    this.st.lod = new Uint8Array(this.st.index.tileCount).fill(TileLod.Near);
    this.st.lodDetail = new Uint8Array(this.st.index.tileCount);
    this.st.lodSize = new Float32Array(this.st.index.tileCount);
    // Trees of the forests are sorted into cells of two tiles: a forest is a band, and few draw calls suffice.
    this.st.land = buildLandScene(city, this.st.index.tileSize * 2, this.scenery);
    // The airport lies at the edge of the land. A land of another size moves it; its aircraft then stand at once.
    const site = airportSite(city.lot);
    if (!this.st.traffic || !sameSite(this.st.traffic.site, site)) {
      this.st.traffic = new AirportTraffic(site);
      this.st.traffic.setStill(this.host.airportStill, performance.now());
      this.st.traffic.set(this.st.agents, performance.now(), false);
      this.st.traffic.setCalls(this.st.agentCalls, performance.now(), false);
    }
    if (this.st.state === "ok") this.host.rebuildScene();
    // Keep the view when the same solution is laid out again and still covers about the same ground.
    const same =
      previous !== undefined &&
      previous.source.solution === city.source.solution &&
      Math.abs(previous.bounds.maxX - previous.bounds.minX - (city.bounds.maxX - city.bounds.minX)) < 1 &&
      Math.abs(previous.bounds.maxZ - previous.bounds.minZ - (city.bounds.maxZ - city.bounds.minZ)) < 1;
    this.host.updateWorld();
    // The city that follows its building land keeps the compass direction, so a turning camera does not snap
    // back to north.
    if (!same) this.host.resetCamera(previous?.stage === "site" && city.stage === "full" ? this.st.rig?.azimuth : 0);
    this.host.buildMs = performance.now() - t0;
  }

  setStates(states: Uint8Array): void {
    const index = this.st.index;
    if (!index) return;
    if (states.length !== index.city.nodeCount) throw new Error(`setStates: expected ${index.city.nodeCount} entries, got ${states.length}`);
    this.st.states = states;
    this.host.applyStates();
    this.st.viewDirty = true; // a selected building pins its tile to the near level
    this.st.labelsStale = true;
    this.host.invalidate();
  }

  setColors(colors: Uint16Array | null, palette?: string[]): void {
    const index = this.st.index;
    if (!index) return;
    if (colors && colors.length !== index.city.nodeCount) throw new Error(`setColors: expected ${index.city.nodeCount} entries, got ${colors.length}`);
    this.st.colors = colors;
    this.st.colorPalette = colors ? palette : undefined;
    this.st.buildings?.setColors(colors, this.st.colorPalette ?? index.city.palette);
    this.st.plates?.setColors(colors, this.st.colorPalette ?? index.city.palette);
    // The mark over a lit building has its colour.
    this.st.litLayer?.set(this.st.drawnStates, (node) => this.host.colorOfNode(node));
    // A ghost keeps the colour of the building it stands for.
    if (this.st.shown) this.st.dragLayer?.set(this.st.shown, this.st.lensMarks, (node) => this.host.colorOfNode(node));
    this.host.invalidate();
  }

  setLabelKeepOut(rects: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): void {
    const next = rects.filter((r) => r.width > 0 && r.height > 0).map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
    if (JSON.stringify(next) === JSON.stringify(this.st.keepOut)) return;
    this.st.keepOut = next;
    this.st.labelsStale = true;
    // A panel that opens over a city at rest (the bar of build mode) clears its labels at once, not with the next move.
    this.host.invalidate();
  }

  setArcs(arcs: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []): void {
    this.st.arcs = arcs;
    this.st.arcLabels = labels;
    // The light pulse shows the direction of new arcs at dusk; by day, arcs that appear where none were fade in.
    // Both are left out where motion is unwanted or unseen.
    const motion = !this.st.bench && !document.hidden && !reducedMotion();
    const dusk = this.st.daylight.asking;
    this.st.arcLayer?.set(arcs, motion && dusk, motion && !dusk && this.st.arcLayer.count === 0);
    this.host.applyArcLabels();
    this.host.invalidate();
  }

  setDaylight(daylight: Daylight): void {
    // Before the first frame there is nothing to change from: a window that starts dark never shows the day.
    const animate = this.host.frameCount > 0 && this.st.state === "ok" && !this.st.bench && !document.hidden && !reducedMotion();
    if (!this.st.daylight.set(daylight, animate)) return;
    this.st.viewDirty = true; // people, cars and signs leave at dusk
    this.host.invalidate();
  }

  setScenery(scenery: Scenery): void {
    if (scenery === this.scenery || this.st.state === "disposed") return;
    this.scenery = scenery;
    this.st.themeColors.scenery = scenery;
    this.st.daylight.setScenery(scenery);
    const city = this.st.index?.city;
    if (city && this.st.index) {
      this.st.land = buildLandScene(city, this.st.index.tileSize * 2, scenery);
      if (this.st.state === "ok") this.host.rebuildScene();
    }
    this.st.restFrames.reset();
    this.st.viewDirty = true;
    this.host.invalidate();
  }

  get daylightMode(): Daylight {
    return this.st.daylight.mode;
  }

  grow(starts: Float32Array | null, riseSeconds = 0.8, sinkSeconds = 0): Promise<void> {
    const index = this.st.index;
    this.st.growClock.stop();
    if (!index || !starts) return Promise.resolve();
    if (starts.length !== index.city.nodeCount) throw new Error(`grow: expected ${index.city.nodeCount} entries, got ${starts.length}`);
    const total = growthSeconds(starts, riseSeconds);
    if (total <= 0) return Promise.resolve();
    const rise = Math.max(1e-3, riseSeconds);
    // What rises stands when the call comes: asked to, it sinks into the ground first (`stepGrowth`).
    const sink = sinkPlan(starts, sinkSeconds);
    this.st.growSink = sink ? { seconds: sink.seconds, starts } : null;
    this.st.growStarts = sink ? sink.starts : starts;
    this.st.buildings?.setGrowth(this.st.growStarts);
    this.st.arcLayer?.hold(true);
    this.st.shared["uGrowRise"]!.value = rise;
    this.st.shared["uGrowTime"]!.value = sink ? rise : 0;
    const done = this.st.growClock.start(total);
    this.host.invalidate();
    return done;
  }

  /**
   * Brings the build-up to the time of its clock, with every frame while it runs. While its buildings sink the clock
   * of the shaders runs back (`sinkClock`); after that they get the starts that were asked for, and it runs on.
   */
  stepGrowth(): void {
    const seconds = this.st.growClock.seconds();
    const sink = this.st.growSink;
    if (sink && seconds < sink.seconds) {
      this.st.shared["uGrowTime"]!.value = sinkClock(seconds, sink.seconds, this.st.shared["uGrowRise"]!.value as number);
      return;
    }
    if (sink) {
      this.st.growSink = null;
      this.st.growStarts = sink.starts;
      this.st.buildings?.setGrowth(sink.starts);
    }
    this.st.shared["uGrowTime"]!.value = seconds;
  }

  /** The clock ran out or was stopped: everything stands. */
  endGrowth(): void {
    this.st.growStarts = null;
    this.st.growSink = null;
    this.st.shared["uGrowTime"]!.value = GROWN;
    this.st.buildings?.endGrowth();
    this.host.applyGrowth();
    this.st.arcLayer?.hold(false);
    this.host.invalidate();
  }

  setPartGenerated(nodes: ReadonlySet<number> | null): void {
    const next = nodes && nodes.size > 0 ? nodes : null;
    if (next === null && this.st.partGenerated === null) return;
    this.st.partGenerated = next;
    this.st.buildings?.setPartGenerated(next);
    this.host.invalidate();
  }

  setSignMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    const next = marks && marks.size > 0 ? marks : null;
    if (next === null && this.st.signMarks === null) return;
    this.st.signMarks = next;
    this.st.labels?.setMarks(next);
    this.st.labelsStale = true;
    this.host.invalidate();
  }
}
