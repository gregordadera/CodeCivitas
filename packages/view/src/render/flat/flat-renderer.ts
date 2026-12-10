/**
 * `CityRenderer` on a plain 2D canvas: the same city as a map from above, for windows without a graphics card
 * (remote desktop, a virtual machine, WebGL switched off or lost). North up, no height, no tilt and no turning; what
 * the 3D city shows as height the map shows as brightness. Everything a lens tells (colours, states, hatching and
 * dots, arcs, frames on lots, previews of plans and drags, building sites) is drawn flat, so every lens, the card, the
 * search, the list and the agent work as in the city.
 *
 *   city package → CityIndex (tiles) → `flat-scene.ts` (rectangles grouped by colour) → one path per group
 *   camera       → `flat-camera.ts` (pan, zoom at the pointer, flights that zoom out on long ways)
 *   pointer      → `pickRay` straight down (the same tile → block → building walk as the 3D city)
 *   labels       → `placeLabels` on an orthographic view (`FlatCamera.labelView`)
 *
 * It draws on a canvas of its own, laid over the canvas it is mounted on, which keeps all input: so a window can
 * switch from a lost 3D context to the map without moving a listener, and back. Drawing only on change, as the 3D
 * city does.
 *
 * The renderer hands each member on to one of its parts under `flat-renderer/`, which share one state (`state.ts`)
 * and call each other through one host (`host.ts`, made in `wiring.ts`): frames (`loop.ts`), the city and what a
 * lens sets on it (`city.ts`), ground and buildings (`world.ts`), pictures of them and the postcard (`pictures.ts`),
 * arcs (`arcs.ts`), what lies over the ground (`overlay.ts`), names (`labels.ts`), the motion of the camera and the
 * input (`motion.ts`), picks (`picks.ts`), previews and marks (`marks.ts`).
 */

import type { CityPackage, Scenery } from "@codecivitas/core";
import type { AgentCall, AgentPresence } from "../airport.js";
import type { ConstructionSites } from "../construction.js";
import type { Cutaway } from "../cutaway.js";
import type { DetailLevel, DetailSetting } from "../detail.js";
import type { DriveInput } from "../drive.js";
import type { CoverRect } from "../framing.js";
import type { GroundView } from "../ground-view.js";
import type { SignMark } from "../labels-layout.js";
import type { LandFeature } from "../land-scene.js";
import type { GroundLot } from "../lots.js";
import { onMotionChange } from "../motion-pref.js";
import type { PlanPreview } from "../plan.js";
import { GhostLook } from "../preview.js";
import { trailPulses, type TrailPicture } from "../trail.js";
import type {
  AgentCallsHit,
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
  RendererStats,
} from "../types.js";
import { FlatArcs } from "./flat-renderer/arcs.js";
import { FlatCity } from "./flat-renderer/city.js";
import { FlatLabels } from "./flat-renderer/labels.js";
import { FlatLoop } from "./flat-renderer/loop.js";
import { FlatMarks } from "./flat-renderer/marks.js";
import { FlatMotion } from "./flat-renderer/motion.js";
import { FlatOverlay } from "./flat-renderer/overlay.js";
import { FlatPicks } from "./flat-renderer/picks.js";
import { FlatPictures } from "./flat-renderer/pictures.js";
import { MapState } from "./flat-renderer/state.js";
import { makeHost, type FlatParts } from "./flat-renderer/wiring.js";
import { FlatWorld } from "./flat-renderer/world.js";

export interface FlatCityRendererOptions {
  /** Why the map is shown instead of the 3D city, in a few words; `stats().gpu` names it. */
  reason?: string;
}

export class FlatCityRenderer implements CityRenderer {
  /** Frames drawn since the renderer was created; an idle view does not count up. */
  frameCount = 0;
  /** Time of the last build (index, ground and buildings) in milliseconds. */
  buildMs = 0;
  /** Time the last frame took to draw, in milliseconds. */
  lastFrameMs = 0;
  readonly reason: string;

  /** What the parts share (`flat-renderer/state.ts`). */
  private readonly map = new MapState();
  private readonly loop: FlatLoop;
  private readonly city: FlatCity;
  private readonly world: FlatWorld;
  private readonly pictures: FlatPictures;
  private readonly arcs: FlatArcs;
  private readonly overlay: FlatOverlay;
  private readonly labels: FlatLabels;
  private readonly motion: FlatMotion;
  private readonly picks: FlatPicks;
  private readonly marks: FlatMarks;
  private resizeObserver: ResizeObserver | null = null;
  private mapOn = true;
  /** Ends listening to the setting Motion. */
  private motionOff: (() => void) | null = null;

  constructor(options: FlatCityRendererOptions = {}) {
    this.reason = options.reason ?? "";
    const parts = {} as FlatParts;
    const host = makeHost(this, parts);
    this.loop = parts.loop = new FlatLoop(this.map, host);
    this.city = parts.city = new FlatCity(this.map, host);
    this.world = parts.world = new FlatWorld(this.map);
    this.pictures = parts.pictures = new FlatPictures(this.map, host);
    this.arcs = parts.arcs = new FlatArcs(this.map, host);
    this.overlay = parts.overlay = new FlatOverlay(this.map, host);
    this.labels = parts.labels = new FlatLabels(this.map);
    this.motion = parts.motion = new FlatMotion(this.map, host);
    this.picks = parts.picks = new FlatPicks(this.map);
    this.marks = parts.marks = new FlatMarks(this.map, host);
  }

  mount(input: HTMLCanvasElement): void {
    if (this.map.state !== "unmounted") throw new Error("renderer is already mounted");
    const doc = input.ownerDocument;
    const canvas = doc.createElement("canvas");
    canvas.className = "city-flat";
    canvas.setAttribute("aria-hidden", "true");
    // Over the canvas that keeps the input, under every panel that follows it in the page.
    canvas.style.cssText = "position:absolute;pointer-events:none;display:block;";
    input.insertAdjacentElement("afterend", canvas);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      canvas.remove();
      throw new Error("the 2D canvas is not available");
    }
    this.map.input = input;
    this.map.canvas = canvas;
    this.map.ctx = ctx;
    this.map.state = "ok";
    input.addEventListener("pointerdown", this.motion.onPointerDown);
    input.addEventListener("pointermove", this.motion.onPointerMove);
    input.addEventListener("pointerup", this.motion.onPointerUp);
    input.addEventListener("pointercancel", this.motion.onPointerUp);
    input.addEventListener("wheel", this.motion.onWheel, { passive: false });
    input.addEventListener("contextmenu", this.motion.onContextMenu);
    this.resizeObserver = new ResizeObserver(() => this.loop.resize());
    this.resizeObserver.observe(input);
    doc.addEventListener("visibilitychange", this.loop.onVisibility);
    // The setting Motion: a pulse that may run now, or must stop, shows with the next frame.
    this.motionOff = onMotionChange(() => this.loop.invalidate());
    this.loop.resize();
    if (this.map.index) this.motion.resetCamera();
    this.loop.invalidate();
  }

  load(city: CityPackage): void {
    this.city.load(city);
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

  setStates(states: Uint8Array): void {
    this.city.setStates(states);
  }

  setColors(colors: Uint16Array | null, palette?: string[]): void {
    this.city.setColors(colors, palette);
  }

  setArcs(arcs: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []): void {
    this.city.setArcs(arcs, labels);
  }

  setFrameCover(cover: (() => readonly CoverRect[]) | null): void {
    this.map.frameCover = cover;
  }

  setLabelKeepOut(rects: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): void {
    const next = rects.filter((r) => r.width > 0 && r.height > 0).map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
    if (JSON.stringify(next) === JSON.stringify(this.map.keepOut)) return;
    this.map.keepOut = next;
    this.loop.invalidate();
  }

  setDaylight(daylight: Daylight): void {
    this.city.setDaylight(daylight);
  }

  setScenery(scenery: Scenery): void {
    this.city.setScenery(scenery);
  }

  frame(request: FrameRequest): Promise<void> {
    return this.motion.frame(request);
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

  grow(starts: Float32Array | null, riseSeconds = 0.8, sinkSeconds = 0): Promise<void> {
    return this.city.grow(starts, riseSeconds, sinkSeconds);
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    return this.motion.orbit(secondsPerTurn);
  }

  drive(input: DriveInput | null): void {
    this.motion.drive(input);
  }

  setDetail(_setting: DetailSetting, _autoLevel?: DetailLevel): void {
    // The map has no graphics levels: `stats().detail` is missing, so the window offers none.
  }

  onDetailChange(_handler: () => void): () => void {
    return () => {};
  }

  setMapView(on: boolean): void {
    // Always a map; the state is kept so it can be handed back to the 3D city.
    this.mapOn = on;
  }

  get mapView(): boolean {
    return this.mapOn;
  }

  groundView(): GroundView | null {
    if (!this.map.index) return null;
    const p = this.map.camera.pose;
    return { outline: this.map.camera.outline(), centre: [p.x, p.z] };
  }

  lookAtGround(x: number, z: number, transition: "fly" | "cut" = "fly"): void {
    this.motion.lookAtGround(x, z, transition);
  }

  showGround(outline: ArrayLike<number>): void {
    this.motion.showGround(outline);
  }

  setCutaway(cut: Cutaway | null): void {
    // The map shows footprints: an opened building stays closed and carries the frame of the selection.
    this.map.cut = cut;
    this.loop.invalidate();
  }

  pickSlab(): number | null {
    return null;
  }

  pick(clientX: number, clientY: number): number | null {
    return this.picks.pick(clientX, clientY);
  }

  setAgents(agents: readonly AgentPresence[]): void {
    this.marks.setAgents(agents);
  }

  pickAgent(clientX: number, clientY: number): string | null {
    return this.picks.pickAgent(clientX, clientY);
  }

  setAgentCalls(calls: readonly AgentCall[]): void {
    this.marks.setAgentCalls(calls);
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
    this.marks.dragPreview(node, target, state, lots);
  }

  holdCamera(hold: boolean): void {
    this.motion.holdCamera(hold);
  }

  planPreview(plan: PlanPreview | null): void {
    this.marks.planPreview(plan);
  }

  setLotMarks(marks: ReadonlyArray<LotMark> | null): void {
    this.marks.setLotMarks(marks);
  }

  setSignMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    this.marks.setSignMarks(marks);
  }

  setConstruction(sites: ConstructionSites | null): void {
    this.marks.setConstruction(sites);
  }

  onCameraChange(handler: () => void): () => void {
    this.map.handlers.add(handler);
    return () => this.map.handlers.delete(handler);
  }

  viewAzimuth(): number {
    return 0;
  }

  inView(): number[] {
    return this.picks.inView();
  }

  screenPoint(node: number): { x: number; y: number } | null {
    return this.picks.screenPoint(node);
  }

  stats(): RendererStats {
    const now = performance.now();
    while (this.map.frameTimes.length > 0 && now - this.map.frameTimes[0]! > 1000) this.map.frameTimes.shift();
    const visible = this.map.visibleTiles.reduce((n, v) => n + v, 0);
    const p = this.map.planPic;
    const count = (look: number) => p?.ghosts.filter((g) => g.look === look).length ?? 0;
    return {
      fps: this.map.frameTimes.length,
      drawCalls: this.map.fills,
      triangles: 0,
      gpu: this.map.state === "ok" ? `2D canvas${this.reason ? ` (${this.reason})` : ""}` : this.map.state,
      lod: `2D map · ${visible} of ${this.map.index?.tileCount ?? 0} tiles in view · ${this.map.camera.pose.scale.toFixed(2)} px/m · ${this.lastFrameMs.toFixed(1)} ms${this.map.curves.length > 0 ? ` · ${this.map.curves.length} arcs${this.map.fineArcs > 0 ? ` (${this.map.fineArcs} fine)` : ""}${this.map.arcLayerOn ? " as a picture" : ""}` : ""}`,
      arcs: { shown: this.map.curves.length, fine: this.map.fineArcs },
      ...(this.map.traffic && this.map.index
        ? { airport: { aircraft: this.map.traffic.aircraft.filter((a) => a.phase !== "away").length, moving: false, small: this.map.traffic.shuttles.filter((a) => a.phase !== "away").length } }
        : {}),
      ...(this.map.land ? { landscape: { surfaces: this.map.land.surfaces.count, ways: this.map.land.ways.length, triangles: 0, forestTrees: 0 } } : {}),
      drag: {
        node: this.map.drag?.node ?? null,
        state: this.map.drag?.state ?? null,
        ghosts: this.map.dragPic?.ghosts.length ?? 0,
        outline: this.map.dragPic ? this.map.dragPic.outline !== null : false,
        marks: this.map.dragPic?.marks.length ?? 0,
        cameraHeld: this.map.held,
      },
      plan: {
        shown: p !== null && this.map.dragPic === null,
        arrivals: count(GhostLook.Arrives) + count(GhostLook.Estimate) + count(GhostLook.Blocked) - (p?.roomGhosts ?? 0),
        leaving: count(GhostLook.Leaves),
        estimates: count(GhostLook.Estimate) - (p?.roomGhosts ?? 0),
        conflicts: count(GhostLook.Blocked),
        gliding: false,
        boxes: p?.boxes.length ?? 0,
        marks: p?.marks.length ?? 0,
        labels: p?.labels.length ?? 0,
        omitted: p?.omitted ?? 0,
        room: p?.room ?? 0,
        arrows: p?.arrows?.length ?? 0,
      },
      lotMarks: this.map.lensMarks.length,
      trail: { ...this.map.trailDrawn, pulsing: trailPulses(this.map.trail) && this.marks.mayPulse },
      pointer: { node: this.map.pointerDrawn?.node ?? null, kind: this.map.pointerDrawn?.kind ?? null, pinging: this.map.pointerDrawn !== null && this.marks.mayPing },
      construction: this.overlay.siteStats(),
    };
  }

  suspend(): void {
    if (this.map.state !== "ok") return;
    this.map.state = "suspended";
    this.loop.cancelFrame();
    // What is cached is rebuilt on resume; a suspended view holds no paths and no picture.
    this.world.dropGround();
    this.map.tiles.fill(null);
    this.pictures.dropSnapshot();
    this.arcs.dropArcLayer();
  }

  resume(): void {
    if (this.map.state !== "suspended") return;
    this.map.state = "ok";
    this.loop.invalidate();
  }

  dispose(): void {
    if (this.map.state === "disposed") return;
    this.map.state = "disposed";
    this.loop.cancelFrame();
    if (this.map.pulseTimer !== null) clearTimeout(this.map.pulseTimer);
    this.map.pulseTimer = null;
    this.city.endGrowth();
    this.motion.endFlight(true);
    this.motion.endOrbit("stopped");
    this.resizeObserver?.disconnect();
    const input = this.map.input;
    if (input) {
      input.removeEventListener("pointerdown", this.motion.onPointerDown);
      input.removeEventListener("pointermove", this.motion.onPointerMove);
      input.removeEventListener("pointerup", this.motion.onPointerUp);
      input.removeEventListener("pointercancel", this.motion.onPointerUp);
      input.removeEventListener("wheel", this.motion.onWheel);
      input.removeEventListener("contextmenu", this.motion.onContextMenu);
      input.ownerDocument.removeEventListener("visibilitychange", this.loop.onVisibility);
    }
    this.motionOff?.();
    this.motionOff = null;
    clearTimeout(this.map.airportWake);
    this.map.canvas?.remove();
    this.map.canvas = null;
    this.map.ctx = null;
    this.world.dropGround();
    this.map.tiles = [];
    this.pictures.dropSnapshot();
    this.arcs.dropArcLayer();
    this.map.handlers.clear();
  }

  capture(request: CaptureRequest): CaptureResult | null {
    return this.pictures.capture(request);
  }
}
