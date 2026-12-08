/**
 * `CityRenderer` on three.js (WebGL 2).
 *
 *   city package → CityIndex (tiles, blocks) → layers (sky, plates, decor, buildings, life, arcs, labels)
 *   city package → LandScene (landscape, ways, abroad) → LandscapeLayer, and trees and cars of the life layer
 *   camera       → selectLod (per tile)      → visibility of the tile meshes, of trees, people and cars, signs
 *   pointer      → pickRay (tile → block → building)
 *   frame()      → framePose                 → CameraRig.fly
 *   setMapView() → CameraRig.setMap (map from above: the same camera, flattened; see `map-view.ts`)
 *   setCutaway() → CutawayLayer (the opened building as slabs; its body leaves the building layer meanwhile)
 *   setConstruction() → sitePicture → SiteLayer (scaffolds, machines, workers) and the facades of the buildings
 *
 * GPU objects are always rebuilt from the retained package and runtime state, never patched after a
 * context loss; a rebuild takes a few milliseconds and leaves no stale handles behind.
 *
 * The renderer hands each member on to one of its parts under `renderer/`, which share one state (`state.ts`) and call
 * each other through one host (`host.ts`, made in `wiring.ts`): the lifetime of the WebGL context (`lifetime.ts`), the
 * frame loop (`loop.ts`), what follows the camera (`view.ts`), the layers of the scene (`layers.ts`), the city and what
 * a lens sets on it (`city.ts`), the motion of the camera (`motion.ts`), picks (`picks.ts`), previews (`previews.ts`),
 * the trail and the mark of pointing (`marks.ts`), building sites (`sites.ts`), the agents at the airport
 * (`agents.ts`), the graphics level (`detail.ts`), pictures (`postcard.ts`), the benchmark (`bench.ts`) and what the
 * renderer tells about itself (`report.ts`).
 */

import type { CityPackage, Scenery } from "@codecivitas/core";
import type { AgentCall, AgentPresence } from "../airport.js";
import type { Cutaway } from "../cutaway.js";
import type { DetailLevel, DetailSetting } from "../detail.js";
import type { CoverRect } from "../framing.js";
import type { GroundView } from "../ground-view.js";
import type { LandFeature } from "../land-scene.js";
import type { GroundLot } from "../lots.js";
import type { PlanPreview } from "../plan.js";
import type { ConstructionSites } from "../construction.js";
import type {
  ArcLabel,
  CityRenderer,
  AgentCallsHit,
  Daylight,
  DragPreviewState,
  DriveInput,
  CaptureRequest,
  CaptureResult,
  FrameRequest,
  LotHit,
  LotMark,
  OrbitEnd,
  RenderArc,
  RendererStats,
} from "../types.js";
import type { SignMark } from "../labels-layout.js";
import type { TrailPicture } from "../trail.js";
import type { MeterMode } from "./frame-meter.js";
import type { ThreeCityRendererOptions, BenchmarkResult } from "./renderer/common.js";
import { ThreeLifetime } from "./renderer/lifetime.js";
import { ThreeLoop } from "./renderer/loop.js";
import { ThreeView } from "./renderer/view.js";
import { ThreeLayers } from "./renderer/layers.js";
import { ThreeCity } from "./renderer/city.js";
import { ThreeMotion } from "./renderer/motion.js";
import { ThreePicks } from "./renderer/picks.js";
import { ThreePreviews } from "./renderer/previews.js";
import { ThreeMarks } from "./renderer/marks.js";
import { ThreeSites } from "./renderer/sites.js";
import { ThreeAgents } from "./renderer/agents.js";
import { ThreeDetail } from "./renderer/detail.js";
import { ThreePostcard } from "./renderer/postcard.js";
import { ThreeBench } from "./renderer/bench.js";
import { ThreeReport } from "./renderer/report.js";
import { RendererState } from "./renderer/state.js";
import { makeHost, type RendererParts } from "./renderer/wiring.js";

export type { ThreeCityRendererOptions, BenchmarkPhase, BenchmarkResult } from "./renderer/common.js";
export { CROSS_FADE_MS } from "./renderer/motion.js";

export class ThreeCityRenderer implements CityRenderer {
  /** Time of the last build (index plus GPU objects) in milliseconds. */
  buildMs = 0;
  /** Frames drawn since the renderer was created; an idle view does not count up. */
  frameCount = 0;

  /** What the parts share (`renderer/state.ts`). */
  private readonly st: RendererState;
  private readonly lifetime: ThreeLifetime;
  private readonly city: ThreeCity;
  private readonly motion: ThreeMotion;
  private readonly picks: ThreePicks;
  private readonly previews: ThreePreviews;
  private readonly marks: ThreeMarks;
  private readonly sites: ThreeSites;
  private readonly agents: ThreeAgents;
  private readonly detail: ThreeDetail;
  private readonly postcard: ThreePostcard;
  private readonly bench: ThreeBench;
  private readonly report: ThreeReport;

  constructor(options: ThreeCityRendererOptions = {}) {
    const parts = {} as RendererParts;
    const host = makeHost(this, parts);
    this.st = new RendererState(options, () => parts.city.endGrowth());
    this.lifetime = parts.lifetime = new ThreeLifetime(this.st, host);
    parts.loop = new ThreeLoop(this.st, host);
    parts.view = new ThreeView(this.st, host);
    parts.layers = new ThreeLayers(this.st, host);
    this.city = parts.city = new ThreeCity(this.st, host);
    this.motion = parts.motion = new ThreeMotion(this.st, host);
    this.picks = parts.picks = new ThreePicks(this.st, host);
    this.previews = parts.previews = new ThreePreviews(this.st, host);
    this.marks = parts.marks = new ThreeMarks(this.st, host);
    this.sites = parts.sites = new ThreeSites(this.st, host);
    this.agents = parts.agents = new ThreeAgents(this.st, host);
    this.detail = parts.detail = new ThreeDetail(this.st, host);
    this.postcard = parts.postcard = new ThreePostcard(this.st, host);
    this.bench = parts.bench = new ThreeBench(this.st, host);
    this.report = parts.report = new ThreeReport(this.st, host);
  }

  mount(canvas: HTMLCanvasElement): void {
    this.lifetime.mount(canvas);
  }

  load(city: CityPackage): void {
    this.city.load(city);
  }

  setStates(states: Uint8Array): void {
    this.city.setStates(states);
  }

  setColors(colors: Uint16Array | null, palette?: string[]): void {
    this.city.setColors(colors, palette);
  }

  setFrameCover(cover: (() => readonly CoverRect[]) | null): void {
    this.motion.setFrameCover(cover);
  }

  framedShare(nodes: readonly number[]): number {
    return this.motion.framedShare(nodes);
  }

  glideIntoFree(nodes: readonly number[]): Promise<void> {
    return this.motion.glideIntoFree(nodes);
  }

  get flying(): boolean {
    return this.motion.flying;
  }

  setLabelKeepOut(rects: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): void {
    this.city.setLabelKeepOut(rects);
  }

  setArcs(arcs: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []): void {
    this.city.setArcs(arcs, labels);
  }

  setDaylight(daylight: Daylight): void {
    this.city.setDaylight(daylight);
  }

  /**
   * The scenery of the land. The colours of the ground, the water and the sky follow at once; the trees of the belts
   * and the mountains are built anew from the same package (the scene is rebuilt, as after a restored context), so the
   * camera, the states and everything else that was set stay.
   */
  setScenery(scenery: Scenery): void {
    this.city.setScenery(scenery);
  }

  /** The time of day the renderer shows, or is on its way to. */
  get daylightMode(): Daylight {
    return this.city.daylightMode;
  }

  frame(request: FrameRequest): Promise<void> {
    return this.motion.frame(request);
  }

  setMapView(on: boolean, transition: "fly" | "cut" = "fly"): void {
    this.motion.setMapView(on, transition);
  }

  setCutaway(cut: Cutaway | null): void {
    this.previews.setCutaway(cut);
  }

  pickSlab(clientX: number, clientY: number): number | null {
    return this.picks.pickSlab(clientX, clientY);
  }

  groundView(): GroundView | null {
    return this.motion.groundView();
  }

  lookAtGround(x: number, z: number, transition: "fly" | "cut" = "fly"): void {
    this.motion.lookAtGround(x, z, transition);
  }

  grow(starts: Float32Array | null, riseSeconds = 0.8, sinkSeconds = 0): Promise<void> {
    return this.city.grow(starts, riseSeconds, sinkSeconds);
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    return this.motion.orbit(secondsPerTurn);
  }

  drive(input: DriveInput | null): void {
    this.motion.drive(input);
  }

  setNavigation(fov: number, autoTilt: boolean): void {
    this.motion.setNavigation(fov, autoTilt);
  }

  setDetail(setting: DetailSetting, autoLevel?: DetailLevel): void {
    this.detail.setDetail(setting, autoLevel);
  }

  onDetailChange(handler: () => void): () => void {
    return this.detail.onDetailChange(handler);
  }

  /**
   * For measurements: `sync` makes the frame meter read a pixel back even where the graphics card has a timer,
   * so the two ways can be compared on one machine. Without an argument the meter chooses again.
   */
  useMeter(mode?: MeterMode): void {
    this.detail.useMeter(mode);
  }

  setAgents(agents: readonly AgentPresence[], transition: "fly" | "cut" = "fly"): void {
    this.agents.setAgents(agents, transition);
  }

  setAgentCalls(calls: readonly AgentCall[], transition: "fly" | "cut" = "fly"): void {
    this.agents.setAgentCalls(calls, transition);
  }

  pickAgent(clientX: number, clientY: number): string | null {
    return this.picks.pickAgent(clientX, clientY);
  }

  pickAgentCalls(clientX: number, clientY: number): AgentCallsHit | null {
    return this.picks.pickAgentCalls(clientX, clientY);
  }

  pickFeature(clientX: number, clientY: number): LandFeature | null {
    return this.picks.pickFeature(clientX, clientY);
  }

  pickLot(clientX: number, clientY: number): LotHit | null {
    return this.picks.pickLot(clientX, clientY);
  }

  dragPreview(node: number, target: { x: number; z: number } | null, state: DragPreviewState = "ok", lots?: ReadonlyArray<GroundLot>): void {
    this.previews.dragPreview(node, target, state, lots);
  }

  holdCamera(hold: boolean): void {
    this.motion.holdCamera(hold);
  }

  planPreview(plan: PlanPreview | null, options: { glide?: boolean } = {}): void {
    this.previews.planPreview(plan, options);
  }

  setTrail(trail: TrailPicture | null): void {
    this.marks.setTrail(trail);
  }

  setPointer(node: number | null): void {
    this.marks.setPointer(node);
  }

  screenAim(node: number): { x: number; y: number; behind: boolean } | null {
    return this.picks.screenAim(node);
  }

  setLotMarks(marks: ReadonlyArray<LotMark> | null): void {
    this.previews.setLotMarks(marks);
  }

  setPartGenerated(nodes: ReadonlySet<number> | null): void {
    this.city.setPartGenerated(nodes);
  }

  setSignMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    this.city.setSignMarks(marks);
  }

  setConstruction(sites: ConstructionSites | null): void {
    this.sites.setConstruction(sites);
  }

  /**
   * Node under the pointer: a building, the district of a far-view block, or the district, city or region
   * whose ground is hit. Null over empty land or sky.
   */
  pick(clientX: number, clientY: number): number | null {
    return this.picks.pick(clientX, clientY);
  }

  screenPoint(node: number, at?: number): { x: number; y: number } | null {
    return this.picks.screenPoint(node, at);
  }

  onCameraChange(handler: () => void): () => void {
    return this.motion.onCameraChange(handler);
  }

  viewAzimuth(): number {
    return this.motion.viewAzimuth();
  }

  /** Cities and districts inside the view that are large enough on screen to be recognised. */
  inView(): number[] {
    return this.picks.inView();
  }

  stats(): RendererStats {
    return this.report.stats();
  }

  suspend(): void {
    this.lifetime.suspend();
  }

  resume(): void {
    this.lifetime.resume();
  }

  dispose(): void {
    this.lifetime.dispose();
  }

  /**
   * A picture of the city at a size of its own (the postcard): the drawing buffer takes the size of the picture for
   * one frame, then the window's size again, and the frame of the window is drawn at once, so the screen never shows
   * the picture or an empty canvas. Signs, arcs and the level of detail are sized for a window of `width / pixelRatio`
   * pixels; everything is drawn at the highest graphics level, and labels ignore the parts the window keeps clear.
   */
  capture(request: CaptureRequest): CaptureResult | null {
    return this.postcard.capture(request);
  }

  get lodPixels(): number {
    return this.detail.lodPixels;
  }

  /** Human-readable state of the WebGL context. */
  get contextState(): string {
    return this.report.contextState;
  }

  /**
   * Benchmark of the PoC: half the time a circular flight high above the land, half a low pass between the
   * buildings. Every frame is drawn.
   *
   * - `display` (default) runs for `seconds` at the pace of the display and reports the frame rates a user
   *   sees. Browsers throttle this for hidden windows and over remote desktop.
   * - `sync` draws `frames` frames back to back and waits for the GPU after each one. It reports what a
   *   frame costs, independent of display and throttling, so the rates can exceed the refresh rate.
   *
   * On the map from above the same flight is a tour over the map: the first half stands above the middle of the
   * land, the second half circles close to the ground.
   */
  benchmark(options: { mode?: "display" | "sync"; seconds?: number; frames?: number } = {}): Promise<BenchmarkResult> {
    return this.bench.benchmark(options);
  }
}
