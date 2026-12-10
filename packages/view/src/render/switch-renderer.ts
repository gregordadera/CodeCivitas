/**
 * The renderer of a window that can change its kind while it runs: the 3D city, or the 2D map where there is no
 * graphics card. It is one `CityRenderer` to everything else of the window, keeps what it was told and hands it to the
 * renderer that takes over, so a lens, a selection, the arcs, the previews and the building sites stay when the 3D
 * city gives way to the map.
 *
 * - **At the start** the map is shown at once when it is chosen, or when WebGL cannot start (no GPU context: a remote
 *   desktop, a virtual machine, WebGL switched off); before the city is loaded, so it never has to be built twice.
 * - **In `auto`** the 3D city gives way when the graphics card draws in software (SwiftShader and the like).
 * - **A lost context** that does not come back in time, or is lost again and again (`ContextWatch`), turns the window
 *   to the map, with the camera over the same ground.
 *
 * Both renderers draw on canvases of their own over the one canvas that takes the input (the 3D city on that canvas
 * itself, the map on one laid over it), so no listener of the window has to move.
 */

import type { CityPackage, Scenery } from "@codecivitas/core";
import type { AgentCall, AgentPresence } from "./airport.js";
import type { ConstructionSites } from "./construction.js";
import type { Cutaway } from "./cutaway.js";
import type { DetailLevel, DetailSetting } from "./detail.js";
import type { DriveInput } from "./drive.js";
import type { CoverRect } from "./framing.js";
import { FlatCityRenderer } from "./flat/flat-renderer.js";
import type { GroundView } from "./ground-view.js";
import type { LandFeature } from "./land-scene.js";
import type { GroundLot } from "./lots.js";
import type { SignMark } from "./labels-layout.js";
import type { PlanPreview } from "./plan.js";
import type { TrailPicture } from "./trail.js";
import type {
  ArcLabel,
  CaptureRequest,
  CaptureResult,
  CityRenderer,
  Daylight,
  DragPreviewState,
  FrameRequest,
  LotHit,
  LotMark,
  OrbitEnd,
  RenderArc,
  AgentCallsHit,
  RendererStats,
} from "./types.js";
import { ContextWatch, givesWayToSoftware, startsFlat, type FlatReason, type ViewSetting } from "./view-choice.js";

/** A renderer as the switch holds it: the interface, and the frames it drew (for waiting until the view settles). */
export type CountingRenderer = CityRenderer & { frameCount: number };

export interface SwitchOptions {
  setting: ViewSetting;
  /** Makes the 3D city; its `mount` throws where WebGL cannot start. */
  create3d: () => CountingRenderer;
  /** Makes the map; by default the 2D renderer of `flat/`. */
  create2d?: (reason: FlatReason) => CountingRenderer;
  /**
   * Whether the browser can make a WebGL 2 context at all, asked before the 3D city mounts: where it cannot, the map
   * starts without the 3D renderer trying (and logging its failure). Without it, the failed mount tells.
   */
  webgl?: () => boolean;
}

/** What the window learns when the kind changes. */
export interface ViewMode {
  mode: "3d" | "2d";
  /** Why the map shows; null for the 3D city. */
  reason: FlatReason | null;
  /** What the browser said, when WebGL could not start (its error message); else empty. */
  detail: string;
}

export class SwitchingRenderer implements CityRenderer {
  private current: CountingRenderer;
  private kind: ViewMode = { mode: "3d", reason: null, detail: "" };
  private canvas: HTMLCanvasElement | null = null;
  private readonly watch = new ContextWatch();
  private watchTimer: ReturnType<typeof setTimeout> | null = null;
  private suspended = false;
  private readonly modeHandlers = new Set<(mode: ViewMode) => void>();
  private readonly cameraHandlers = new Set<() => void>();
  private readonly detailHandlers = new Set<() => void>();
  private unsubscribe: (() => void)[] = [];

  // What the renderer was told, to hand it on.
  private city: CityPackage | null = null;
  private states: Uint8Array | null = null;
  private colors: { colors: Uint16Array | null; palette: string[] | undefined } | null = null;
  private arcs: { arcs: ReadonlyArray<RenderArc>; labels: ReadonlyArray<ArcLabel> } | null = null;
  private keepOut: ReadonlyArray<{ x: number; y: number; width: number; height: number }> = [];
  private frameCover: (() => readonly CoverRect[]) | null = null;
  private daylight: Daylight | null = null;
  private scenery: Scenery | null = null;
  private map = false;
  private cut: Cutaway | null = null;
  private agents: readonly AgentPresence[] | null = null;
  private agentCalls: readonly AgentCall[] | null = null;
  private trail: TrailPicture | null = null;
  private sites: ConstructionSites | null = null;
  private marks: ReadonlyArray<LotMark> | null = null;
  private plan: PlanPreview | null = null;
  private held = false;
  private detail: { setting: DetailSetting; autoLevel?: DetailLevel } | null = null;

  constructor(private readonly options: SwitchOptions) {
    this.current = startsFlat(options.setting) ? this.make2d("chosen") : options.create3d();
    if (startsFlat(options.setting)) this.kind = { mode: "2d", reason: "chosen", detail: "" };
  }

  /** The renderer that draws now (for measurements and tools). */
  get active(): CountingRenderer {
    return this.current;
  }

  get mode(): ViewMode {
    return this.kind;
  }

  get frameCount(): number {
    return this.current.frameCount;
  }

  /** Calls back when the window turns from the 3D city to the map (or back); returns a function that ends it. */
  onModeChange(handler: (mode: ViewMode) => void): () => void {
    this.modeHandlers.add(handler);
    return () => this.modeHandlers.delete(handler);
  }

  /** Shows the map from now on, for a reason; the camera stays over the same ground. Nothing happens if it shows already. */
  showFlat(reason: FlatReason, detail = ""): void {
    if (this.kind.mode === "2d") return;
    const view = this.safely(() => this.current.groundView(), null);
    this.replace(this.make2d(reason), { mode: "2d", reason, detail });
    if (view && this.current instanceof FlatCityRenderer) this.current.showGround(view.outline);
  }

  // --- CityRenderer -------------------------------------------------------------------------------------------

  mount(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    if (this.kind.mode === "3d" && this.options.webgl && !this.safely(this.options.webgl, true)) {
      this.safely(() => this.current.dispose(), undefined);
      this.current = this.make2d("no-webgl");
      // Nothing was tried, so the browser said nothing: no detail.
      this.kind = { mode: "2d", reason: "no-webgl", detail: "" };
    }
    try {
      this.current.mount(canvas);
    } catch (error) {
      if (this.kind.mode === "2d") throw error;
      // No GPU context: the map, before anything is loaded.
      const detail = error instanceof Error ? error.message : String(error);
      this.safely(() => this.current.dispose(), undefined);
      this.current = this.make2d("no-webgl");
      this.kind = { mode: "2d", reason: "no-webgl", detail };
      this.current.mount(canvas);
    }
    this.subscribe();
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
    if (this.kind.mode === "3d" && givesWayToSoftware(this.options.setting, this.current.stats().gpu)) this.showFlat("software", this.current.stats().gpu);
  }

  load(city: CityPackage): void {
    this.city = city;
    this.states = null;
    this.colors = null;
    this.arcs = null;
    this.cut = null;
    this.sites = null;
    this.trail = null;
    this.marks = null;
    this.plan = null;
    this.pointer = null;
    this.current.load(city);
  }

  setStates(states: Uint8Array): void {
    this.states = states;
    this.current.setStates(states);
  }

  setColors(colors: Uint16Array | null, palette?: string[]): void {
    this.colors = { colors, palette };
    this.current.setColors(colors, palette);
  }

  setArcs(arcs: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []): void {
    this.arcs = { arcs, labels };
    this.current.setArcs(arcs, labels);
  }

  setLabelKeepOut(rects: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): void {
    this.keepOut = rects;
    this.current.setLabelKeepOut?.(rects);
  }

  setFrameCover(cover: (() => readonly CoverRect[]) | null): void {
    this.frameCover = cover;
    this.current.setFrameCover?.(cover);
  }

  capture(request: CaptureRequest): CaptureResult | null {
    return this.current.capture?.(request) ?? null;
  }

  setDaylight(daylight: Daylight): void {
    this.daylight = daylight;
    this.current.setDaylight(daylight);
  }

  setScenery(scenery: Scenery): void {
    this.scenery = scenery;
    this.current.setScenery?.(scenery);
  }

  frame(request: FrameRequest): Promise<void> {
    return this.current.frame(request);
  }

  framedShare(nodes: readonly number[]): number {
    return this.current.framedShare?.(nodes) ?? 0;
  }

  glideIntoFree(nodes: readonly number[]): Promise<void> {
    return this.current.glideIntoFree?.(nodes) ?? Promise.resolve();
  }

  get flying(): boolean {
    return this.current.flying ?? false;
  }

  grow(starts: Float32Array | null, riseSeconds?: number): Promise<void> {
    return this.current.grow(starts, riseSeconds);
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    return this.current.orbit(secondsPerTurn);
  }

  drive(input: DriveInput | null): void {
    this.current.drive(input);
  }

  setNavigation(fov: number, autoTilt: boolean): void {
    this.current.setNavigation?.(fov, autoTilt);
  }

  setDetail(setting: DetailSetting, autoLevel?: DetailLevel): void {
    this.detail = autoLevel === undefined ? { setting } : { setting, autoLevel };
    this.current.setDetail(setting, autoLevel);
  }

  onDetailChange(handler: () => void): () => void {
    this.detailHandlers.add(handler);
    return () => this.detailHandlers.delete(handler);
  }

  setMapView(on: boolean, transition?: "fly" | "cut"): void {
    this.map = on;
    this.current.setMapView(on, transition);
  }

  groundView(): GroundView | null {
    return this.current.groundView();
  }

  lookAtGround(x: number, z: number, transition?: "fly" | "cut"): void {
    this.current.lookAtGround(x, z, transition);
  }

  setCutaway(cut: Cutaway | null): void {
    this.cut = cut;
    this.current.setCutaway(cut);
  }

  pickSlab(clientX: number, clientY: number): number | null {
    return this.current.pickSlab(clientX, clientY);
  }

  pick(clientX: number, clientY: number): number | null {
    return this.current.pick(clientX, clientY);
  }

  setAgents(agents: readonly AgentPresence[], transition?: "fly" | "cut"): void {
    this.agents = agents;
    this.current.setAgents?.(agents, transition);
  }

  pickAgent(clientX: number, clientY: number): string | null {
    return this.current.pickAgent?.(clientX, clientY) ?? null;
  }

  setAgentCalls(calls: readonly AgentCall[], transition?: "fly" | "cut"): void {
    this.agentCalls = calls;
    this.current.setAgentCalls?.(calls, transition);
  }

  pickAgentCalls(clientX: number, clientY: number): AgentCallsHit | null {
    return this.current.pickAgentCalls?.(clientX, clientY) ?? null;
  }

  pickFeature(clientX: number, clientY: number): LandFeature | null {
    return this.current.pickFeature?.(clientX, clientY) ?? null;
  }

  pickLot(clientX: number, clientY: number): LotHit | null {
    return this.current.pickLot?.(clientX, clientY) ?? null;
  }

  dragPreview(node: number, target: { x: number; z: number } | null, state?: DragPreviewState, lots?: ReadonlyArray<GroundLot>): void {
    this.current.dragPreview?.(node, target, state, lots);
  }

  holdCamera(hold: boolean): void {
    this.held = hold;
    this.current.holdCamera?.(hold);
  }

  planPreview(plan: PlanPreview | null, options?: { glide?: boolean }): void {
    this.plan = plan;
    this.current.planPreview?.(plan, options);
  }

  setLotMarks(marks: ReadonlyArray<LotMark> | null): void {
    this.marks = marks;
    this.current.setLotMarks?.(marks);
  }

  setTrail(trail: TrailPicture | null): void {
    this.trail = trail;
    this.current.setTrail?.(trail);
  }

  setConstruction(sites: ConstructionSites | null): void {
    this.sites = sites;
    this.current.setConstruction?.(sites);
  }

  private signMarks: ReadonlyMap<number, SignMark> | null = null;

  setSignMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    this.signMarks = marks;
    this.current.setSignMarks?.(marks);
  }

  private partGenerated: ReadonlySet<number> | null = null;

  setPartGenerated(nodes: ReadonlySet<number> | null): void {
    this.partGenerated = nodes;
    this.current.setPartGenerated?.(nodes);
  }

  onCameraChange(handler: () => void): () => void {
    this.cameraHandlers.add(handler);
    return () => this.cameraHandlers.delete(handler);
  }

  viewAzimuth(): number {
    return this.current.viewAzimuth?.() ?? 0;
  }

  inView(): number[] {
    return this.current.inView();
  }

  screenPoint(node: number, height?: number): { x: number; y: number } | null {
    return this.current.screenPoint(node, height);
  }

  private pointer: number | null = null;

  setPointer(node: number | null): void {
    this.pointer = node;
    this.current.setPointer?.(node);
  }

  screenAim(node: number): { x: number; y: number; behind: boolean } | null {
    return this.current.screenAim?.(node) ?? null;
  }

  stats(): RendererStats {
    return this.current.stats();
  }

  suspend(): void {
    this.suspended = true;
    this.current.suspend();
  }

  resume(): void {
    this.suspended = false;
    this.current.resume();
  }

  dispose(): void {
    this.clearWatch();
    this.canvas?.removeEventListener("webglcontextlost", this.onLost);
    this.canvas?.removeEventListener("webglcontextrestored", this.onRestored);
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.current.dispose();
    this.modeHandlers.clear();
    this.cameraHandlers.clear();
    this.detailHandlers.clear();
  }

  // --- switching ----------------------------------------------------------------------------------------------

  private make2d(reason: FlatReason): CountingRenderer {
    return this.options.create2d ? this.options.create2d(reason) : new FlatCityRenderer({ reason });
  }

  /** Hands everything that was told to a new renderer and lets it draw instead of the old one. */
  private replace(next: CountingRenderer, kind: ViewMode): void {
    const canvas = this.canvas;
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    // The mode first: the 3D city gives its context back as it goes (`dispose`), and the loss the canvas then
    // reports, at once or a moment later, is no reason to watch for its return (`onLost`).
    this.kind = kind;
    this.clearWatch();
    this.safely(() => this.current.dispose(), undefined);
    this.current = next;
    if (canvas) next.mount(canvas);
    this.subscribe();
    if (this.detail) next.setDetail(this.detail.setting, this.detail.autoLevel);
    if (this.daylight) next.setDaylight(this.daylight);
    if (this.scenery) next.setScenery?.(this.scenery);
    next.setMapView(this.map, "cut");
    next.setLabelKeepOut?.(this.keepOut);
    next.setFrameCover?.(this.frameCover);
    if (this.agents) next.setAgents?.(this.agents, "cut");
    if (this.agentCalls) next.setAgentCalls?.(this.agentCalls, "cut");
    next.holdCamera?.(this.held);
    if (this.city) {
      next.load(this.city);
      if (this.states) next.setStates(this.states);
      if (this.colors) next.setColors(this.colors.colors, this.colors.palette);
      if (this.arcs) next.setArcs(this.arcs.arcs, this.arcs.labels);
      if (this.cut) next.setCutaway(this.cut);
      if (this.sites) next.setConstruction?.(this.sites);
      if (this.trail) next.setTrail?.(this.trail);
      if (this.signMarks) next.setSignMarks?.(this.signMarks);
      if (this.partGenerated) next.setPartGenerated?.(this.partGenerated);
      if (this.marks) next.setLotMarks?.(this.marks);
      if (this.plan) next.planPreview?.(this.plan);
      if (this.pointer !== null) next.setPointer?.(this.pointer);
    }
    if (this.suspended) next.suspend();
    for (const h of this.modeHandlers) h(kind);
    for (const h of this.cameraHandlers) h();
    for (const h of this.detailHandlers) h();
  }

  private subscribe(): void {
    this.unsubscribe.push(this.current.onCameraChange(() => this.cameraHandlers.forEach((h) => h())));
    this.unsubscribe.push(this.current.onDetailChange(() => this.detailHandlers.forEach((h) => h())));
  }

  private readonly onLost = (): void => {
    // A view that does not lead releases its context on purpose; that is no loss.
    if (this.suspended || this.kind.mode === "2d") return;
    this.watch.lost(performance.now());
    this.check();
  };

  private readonly onRestored = (): void => {
    this.watch.restored();
    this.clearWatch();
  };

  private check(): void {
    this.clearWatch();
    if (this.kind.mode === "2d") return;
    const now = performance.now();
    if (this.watch.failed(now)) {
      this.showFlat("context-lost");
      return;
    }
    const due = this.watch.due();
    if (due !== null) this.watchTimer = setTimeout(() => this.check(), Math.max(50, due - now + 20));
  }

  private clearWatch(): void {
    if (this.watchTimer !== null) clearTimeout(this.watchTimer);
    this.watchTimer = null;
  }

  private safely<T>(fn: () => T, fallback: T): T {
    try {
      return fn();
    } catch {
      return fallback;
    }
  }
}
