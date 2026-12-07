/**
 * `CityRenderer` on three.js (WebGL 2).
 *
 * Responsibilities of this class: lifetime of the WebGL context (mount, loss and restore, suspend and
 * resume), the frame loop (draw only on change) and wiring the layers to the pure logic:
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
 */

import {
  BoxGeometry,
  Color,
  EdgesGeometry,
  LineDashedMaterial,
  LineSegments,
  Matrix4,
  Vector2,
  Vector4,
  WebGLRenderer,
} from "three";
import type { CityPackage, Scenery } from "@codecivitas/core";
import { DEFAULT_SCENERY, NodeKind } from "@codecivitas/core";
import { AIRPORT, AirportTraffic, airportSite, pickAircraft, sameSite, type AgentCall, type AgentPresence } from "../airport.js";
import { buildCityIndex, type CityIndex } from "../city-index.js";
import { buildCollisionGrid, type CollisionGrid } from "../collision.js";
import { facadePoint, pickSlab, type Cutaway } from "../cutaway.js";
import {
  DEFAULT_DETAIL,
  DETAIL,
  DetailGovernor,
  isDetailLevel,
  median,
  pixelRatioFor,
  type DetailLevel,
  type DetailSetting,
} from "../detail.js";
import {
  boxOfNodes,
  fitsFree,
  floorsPose,
  frameInsets,
  framePose,
  freeArea,
  panToFree,
  poseForBox,
  screenRectOfBox,
  shareInFree,
  type CameraPose,
  type CoverRect,
  type FreeArea,
} from "../framing.js";
import { groundOutline, type GroundView } from "../ground-view.js";
import { buildLandScene, pickFeature, type LandFeature, type LandScene } from "../land-scene.js";
import { dragPicture, lotHit, type DragPicture, type GroundLot } from "../lots.js";
import { carParkAt } from "../car-parks.js";
import { greensOf } from "../greens.js";
import { lifeStands } from "../life-motion.js";
import { onMotionChange, reducedMotion } from "../motion-pref.js";
import { pickSpecialBeside, specialSceneOf } from "../special-places.js";
import { streetDetailAt } from "../street-detail.js";
import { glidePlan, planPicture, plansGlide, samePlan, type PlanPicture, type PlanPreview } from "../plan.js";
import { GhostLook, lotMarks, pictureOfDrag, type PreviewMark, type PreviewPicture } from "../preview.js";
import { mapFramePose } from "../map-view.js";
import { nextSiteChange, sitePicture, type ConstructionSites, type SitePicture } from "../construction.js";
import { GROWN, GrowthClock, growthSeconds } from "../growth.js";
import { pixelsPerMetre, selectLod, TileLod, type LodCounts } from "../lod.js";
import { boxInFrustum, frustumPlanes, invert, project, unprojectRay, type Ray, type Vec3 } from "../math.js";
import { pickRay } from "../pick.js";
import { OCCLUDER_REACH, outlineOccluder, viewportCoverage } from "../occlusion.js";
import {
  NodeState,
  type ArcLabel,
  type CityRenderer,
  type AgentCallsHit,
  type ConstructionStats,
  type Daylight,
  type DragPreviewState,
  type DriveInput,
  type CaptureRequest,
  type CaptureResult,
  type FrameRequest,
  type LotHit,
  type LotMark,
  type OrbitEnd,
  type RenderArc,
  type RendererStats,
} from "../types.js";
import { arcAnchor } from "../arc-geometry.js";
import { LabelKind, type SignMark } from "../labels-layout.js";
import { AGENT_COLOR } from "../town-colors.js";
import { AirportLayer } from "./airport.js";
import { ArcLayer } from "./arcs.js";
import { DaylightState, daylightUniforms } from "./dusk.js";
import { BuildingLayer, type SharedUniforms } from "./buildings.js";
import { CameraRig } from "./camera-rig.js";
import { CutawayLayer } from "./cutaway.js";
import { SITE_COLORS, SiteLayer, WORK_FRAME_MS, type SiteMotion } from "./construction.js";
import { RestFrames, restPixelsFit } from "../rest-frame.js";
import { RestCache, type RestCount } from "./rest-cache.js";
import { restUniforms } from "./rest-shaders.js";
import { placeOnce, settle, stillScene } from "./still-scene.js";
import { TrailLayer } from "./trail.js";
import { LitMarkLayer } from "./lit-marks.js";
import { PointerLayer, pointerUniforms } from "./pointer-mark.js";
import { pointerPing, pointerTarget, samePointer } from "../pointer-mark.js";
import type { TrailPicture } from "../trail.js";
import { DRAG_COLORS, PreviewLayer } from "./drag.js";
import { FrameMeter, type MeterMode } from "./frame-meter.js";
import { GlyphAtlas } from "./glyph-atlas.js";
import { DecorLayer, SkyLayer } from "./ground.js";
import { LabelLayer, type Tag } from "./labels.js";
import { LandscapeLayer } from "./landscape.js";
import { LifeLayer } from "./life.js";
import { ParkFurnitureLayer } from "./park-furniture.js";
import { PlateLayer } from "./plates.js";
import { SpecialPlacesLayer } from "./special-places.js";
import { StreetLayer } from "./street-furniture.js";
import { rgb, THEME, THEME_NIGHT, ThemeColors } from "./theme.js";

export interface ThreeCityRendererOptions {
  /**
   * Level of detail threshold: a tile is drawn as blocks once its mean building is smaller than this many
   * CSS pixels. 0 disables the far level. Default: what the graphics level says (3 at level 3).
   */
  lodPixels?: number;
  /** Upper bound for the pixels drawn per CSS pixel, on top of what the graphics level allows (2 at level 3). */
  maxPixelRatio?: number;
  antialias?: boolean;
  /**
   * Graphics level 1 to 5, or `auto` (`render/detail.ts`). It holds from the first frame on. Default 3, the look
   * without levels.
   */
  detail?: DetailSetting;
  /** The level `auto` starts from, for example the one it found last time. Default 3. */
  autoLevel?: DetailLevel;
}

export interface BenchmarkPhase {
  frames: number;
  avgFps: number;
  /** Frame rate of the slowest 1 % of frames. */
  low1Fps: number;
  drawCalls: number;
  triangles: number;
  lod: string;
  /**
   * `display` only: what a frame cost by the measurement the automatic of the graphics levels uses (median, in
   * milliseconds), to compare it with `sync`.
   */
  measuredMs?: number;
}

export interface BenchmarkResult {
  /** `display`: frame rates as shown, limited by the display. `sync`: cost per frame, not limited. */
  mode: "display" | "sync";
  buildings: number;
  tiles: number;
  canvas: string;
  /** Time to index the package and build all GPU objects, in milliseconds. */
  buildMs: number;
  overview: BenchmarkPhase;
  near: BenchmarkPhase;
  /** True if the page was hidden at the start; browsers throttle frames then. */
  hidden: boolean;
  gpu: string;
  /** `display` only: how `measuredMs` was measured. */
  meter?: MeterMode;
}

type ContextState = "unmounted" | "ok" | "lost" | "suspended" | "disposed";

interface Benchmark {
  start: number;
  last: number;
  duration: number;
  times: [number[], number[]];
  /** Cost per frame by the frame meter, per phase. */
  costs: [number[], number[]];
  info: [BenchmarkPhase | null, BenchmarkPhase | null];
  restore: [Vec3, Vec3];
  hidden: boolean;
  resolve: (result: BenchmarkResult) => void;
}

const LABEL_INTERVAL_MS = 90;
/** Height above the ground of a label that stands at a ground point (`ArcLabel.at`), in metres. */
const GROUND_LABEL_LIFT = 2;
/** Cities and districts count as "in view" from this size on screen (CSS pixels). */
const IN_VIEW_MIN_PX = 24;

/** How long a ghost glides to the place that settled, in milliseconds. */
const PLAN_GLIDE_MS = 340;

export class ThreeCityRenderer implements CityRenderer {
  /** Time of the last build (index plus GPU objects) in milliseconds. */
  buildMs = 0;

  private readonly lodPixelsOption: number | null;
  private readonly maxPixelRatio: number;
  private readonly antialias: boolean;
  /** Graphics level: what was chosen, the level in force, and the automatic while `auto` is chosen. */
  private detailSetting: DetailSetting;
  private level: DetailLevel;
  private governor: DetailGovernor | null = null;
  /** Measures what a frame costs, for the automatic. */
  private meter: FrameMeter | null = null;
  private meterForce: MeterMode | undefined;
  /** Milliseconds since the frame before this one, while a movement runs; else undefined. */
  private pace: number | undefined;
  private readonly costs: number[] = [];
  private readonly detailHandlers = new Set<() => void>();

  private state: ContextState = "unmounted";
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderer | null = null;
  private rig: CameraRig | null = null;
  /** Nothing in it is placed by a transform, so it is not walked before every frame (`still-scene.ts`). */
  private readonly scene = stillScene();
  private occluder = -1;
  private occluderOutline: LineSegments | null = null;
  private atlas: GlyphAtlas | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private onScreen = true;
  private resuming = false;
  private gpuName = "WebGL 2";

  private index: CityIndex | null = null;
  private grid: CollisionGrid | null = null;
  private states: Uint8Array | null = null;
  private colors: Uint16Array | null = null;
  private colorPalette: string[] | undefined;
  private arcs: ReadonlyArray<RenderArc> = [];
  private arcLabels: ReadonlyArray<ArcLabel> = [];
  /** Panels of the window over the canvas (mini map, filter bar): labels keep clear of them. */
  private keepOut: { x: number; y: number; width: number; height: number }[] = [];
  /** What the window lays over the canvas, asked for at each framing. */
  private frameCover: (() => readonly CoverRect[]) | null = null;
  /** The opened building as the caller set it; on the map from above it is kept but shown closed. */
  private cut: Cutaway | null = null;
  private lod = new Uint8Array(0);
  private lodDetail = new Uint8Array(0);
  /** Size of the mean building of each tile on screen, in pixels. */
  private lodSize = new Float32Array(0);
  private lodCounts: LodCounts = { near: 0, far: 0, culled: 0 };

  private buildings: BuildingLayer | null = null;
  private plates: PlateLayer | null = null;
  private labels: LabelLayer | null = null;
  private arcLayer: ArcLayer | null = null;
  private cutLayer: CutawayLayer | null = null;
  private sky: SkyLayer | null = null;
  private decor: DecorLayer | null = null;
  private life: LifeLayer | null = null;
  private furniture: ParkFurnitureLayer | null = null;
  /** What the streets carry from close by (`street-detail.ts`): zebra crossings, lamps, benches, bushes, flower boxes. */
  private street: StreetLayer | null = null;
  /**
   * The airport in the land beyond the land: the agents as last set, where their aircraft are (kept across a
   * rebuild of the scene, so a restored context shows the same), and the layer that draws it.
   */
  private agents: readonly AgentPresence[] = [];
  private agentCalls: readonly AgentCall[] = [];
  /** Wakes the renderer when the airport changes although nothing moves until then (`AirportTraffic.wakeAt`). */
  private airportWake: ReturnType<typeof setTimeout> | undefined;
  private airportWakeAt = Infinity;
  private traffic: AirportTraffic | null = null;
  private airport: AirportLayer | null = null;
  private trafficVersion = -1;
  /** Ends listening to the setting Motion. */
  private motionOff: (() => void) | null = null;
  /** The picture of the view before a cross-fade, over the canvas while it fades out. */
  private fadeLayer: HTMLCanvasElement | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;
  private trafficStanding = -1;
  /**
   * The landscape between the cities and the land abroad (`land-scene.ts`): what the package says about them, and
   * the layer that draws it. Null for a package that carries neither.
   */
  private land: LandScene | null = null;
  private landLayer: LandscapeLayer | null = null;
  /** The special places of the city (`special-places.ts`): sports field, circus, market, university, lighthouse. */
  private special: SpecialPlacesLayer | null = null;
  /**
   * The preview of a drag in the build mode (`dragPreview`): what was asked for, the picture that follows from it
   * (`lots.ts`), the layer that draws it, and the buildings the picture shows elsewhere as ghosts. `drawnStates`
   * are the states of the lens with those buildings hidden; picking keeps asking the states of the lens.
   */
  private drag: { node: number; x: number; z: number; state: DragPreviewState; lots: ReadonlyArray<GroundLot> | undefined } | null = null;
  private picture: DragPicture | null = null;
  private dragLayer: PreviewLayer | null = null;
  private dragHidden: readonly number[] = [];
  /**
   * The preview of a proposal (`planPreview`) and the frames a lens put on lots (`setLotMarks`). They are drawn by
   * the layer of the drag: `shown` is the one picture on screen, that of a drag while one runs, else that of the plan.
   */
  private plan: PlanPreview | null = null;
  private planPic: PlanPicture | null = null;
  /** A ghost on its way to the place that settled: the plan it comes from, and when it set off. */
  private planGlide: { from: PlanPreview; t0: number } | null = null;
  private lensMarks: PreviewMark[] = [];
  private shown: PreviewPicture | null = null;
  private drawnStates: Uint8Array | null = null;
  /** Pointer input does not move the camera (`holdCamera`); kept here so that it holds before the canvas is mounted. */
  private cameraHeld = false;
  /**
   * Buildings under construction (`setConstruction`): the sites as last set, their picture at the time it was made,
   * the layer that draws it, and the timer for the next change by itself (a course of a facade, workers that go).
   */
  private sites: ConstructionSites | null = null;
  private sitePic: SitePicture | null = null;
  private siteLayer: SiteLayer | null = null;
  private siteTimer: ReturnType<typeof setTimeout> | null = null;
  private siteMotion: SiteMotion = { moving: false, working: false };
  /** When the last frame for walking workers was drawn. */
  private lastWorkFrame = 0;
  /**
   * The agent's trail (`setTrail`, `trail.ts`). A fresh footprint pulses at a calm rate while the frame costs little;
   * where drawing the city costs much, the footprint stands still.
   */
  private trail: TrailPicture | null = null;
  private trailLayer: TrailLayer | null = null;
  private pulseFrame = 0;
  private slowPulseFrames = 0;
  /** The marks over the few buildings a lens lights (`lit-marks.ts`): found from the overview, gone from close by. */
  private litLayer: LitMarkLayer | null = null;
  /** The node another part of the window points at (`setPointer`), as asked; the layer shows it unless it is hidden. */
  private pointerNode: number | null = null;
  private pointerLayer: PointerLayer | null = null;

  private readonly viewport = new Vector2(1, 1);
  /** What the moving figures read in a frame drawn from the kept picture of the city at rest (`rest-cache.ts`). */
  private readonly restShared = restUniforms();
  private readonly shared: SharedUniforms = {
    ...this.restShared,
    uFogColor: { value: rgb(THEME.sky) },
    uFogNear: { value: 1000 },
    uFogFar: { value: 5000 },
    // Time of day: `uDusk`, and the night as colours (`dusk.ts`).
    ...daylightUniforms(),
    uGrowTime: { value: GROWN },
    uGrowRise: { value: 1 },
    // Map from above: 0 = city, 1 = map; the roofs then show their height as brightness, relative to `uHeightRef`.
    uFlat: { value: 0 },
    uHeightRef: { value: 1 },
    // Size of the canvas in CSS pixels: a spire keeps a foot of a pixel or two from afar.
    uViewport: { value: this.viewport },
    // The building or plate another part of the window points at (`setPointer`): read by their shaders for the tint.
    ...pointerUniforms(),
    // Details of street and ground that mean nothing (`street-detail.ts`): 0 on the lowest graphics level.
    uGroundDetail: { value: 1 },
    // The lot of the city next to the eye: the land under it draws no lawn (set by the street layer).
    uLawnHole: { value: new Vector4() },
  };
  /** The colours of the theme as uniforms that follow the appearance. */
  private readonly themeColors = new ThemeColors();
  private scenery: Scenery = DEFAULT_SCENERY;
  private readonly daylight = new DaylightState(this.shared, this.themeColors);
  /** Frames drawn since the renderer was created; an idle view does not count up. */
  frameCount = 0;
  /** Build-up: start delays per node while buildings rise, and the clock that drives the shader. */
  private growStarts: Float32Array | null = null;
  private readonly growClock = new GrowthClock(() => this.endGrowth());
  private readonly viewProjection = new Matrix4();
  /** Map from above on or off; kept here so that it holds before the canvas is mounted. */
  private mapOn = false;
  /** Scratch: the eye for estimates of sizes on screen (`CameraRig.sizeEye`). */
  private readonly sizeEye: Vec3 = [0, 0, 0];
  private readonly planes = new Float64Array(24);
  private readonly inverse = new Float64Array(16);

  private raf = 0;
  private dirty = false;
  private viewDirty = true;
  /**
   * The kept picture of the city at rest, and the decision when a frame is drawn from it (`rest-frame.ts`): while
   * only people and cars move, a frame is that picture plus the figures, not the whole city again.
   */
  private restCache: RestCache | null = null;
  private readonly restFrames = new RestFrames();
  private readonly bufferSize = new Vector2();
  private labelsStale = true;
  private lastLabels = 0;
  private wasMoving = false;
  private wasFading = false;
  private lastTick = 0;
  private frameTimes: number[] = [];
  private drawCalls = 0;
  private triangles = 0;
  private bench: Benchmark | null = null;
  private readonly handlers = new Set<() => void>();

  constructor(options: ThreeCityRendererOptions = {}) {
    this.lodPixelsOption = options.lodPixels ?? null;
    this.maxPixelRatio = options.maxPixelRatio ?? Infinity;
    this.antialias = options.antialias ?? true;
    const setting = options.detail ?? DEFAULT_DETAIL;
    this.detailSetting = setting === "auto" || isDetailLevel(setting) ? setting : DEFAULT_DETAIL;
    this.level = this.detailSetting === "auto" ? (isDetailLevel(options.autoLevel) ? options.autoLevel : DEFAULT_DETAIL) : this.detailSetting;
    if (this.detailSetting === "auto") this.governor = new DetailGovernor(this.level);
  }

  // --- CityRenderer -----------------------------------------------------------------------------------

  mount(canvas: HTMLCanvasElement): void {
    if (this.state !== "unmounted") throw new Error("renderer is already mounted");
    let gl: WebGLRenderer;
    try {
      gl = new WebGLRenderer({ canvas, antialias: this.antialias, powerPreference: "high-performance" });
    } catch (cause) {
      throw new Error("WebGL 2 is not available: no GPU context could be created for the city view", { cause });
    }
    this.canvas = canvas;
    this.gl = gl;
    this.state = "ok";
    gl.setClearColor(new Color(THEME.sky));
    this.gpuName = readGpuName(gl);
    this.meter = new FrameMeter(gl.getContext() as WebGL2RenderingContext, this.meterForce);
    this.atlas = new GlyphAtlas();
    this.rig = new CameraRig(canvas, {
      invalidate: () => this.invalidate(),
      surfaceDistance: (ray) => this.pickHit(ray, false)?.t ?? null,
    });

    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.intersectionObserver = new IntersectionObserver((entries) => {
      this.onScreen = entries[entries.length - 1]?.isIntersecting ?? true;
      if (this.onScreen) this.invalidate();
    });
    this.intersectionObserver.observe(canvas);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.motionOff = onMotionChange(this.onMotion);

    this.resize();
    if (this.mapOn) this.rig?.setMap(true, false);
    if (this.cameraHeld) this.rig?.hold(true);
    if (this.index) {
      this.rebuildScene();
      this.resetCamera();
    }
  }

  load(city: CityPackage): void {
    if (this.state === "disposed") return;
    const t0 = performance.now();
    const previous = this.index?.city;
    this.growClock.stop();
    this.index = buildCityIndex(city);
    this.grid = buildCollisionGrid(this.index);
    this.states = null;
    this.colors = null;
    this.colorPalette = undefined;
    this.arcs = [];
    this.arcLabels = [];
    this.cut = null;
    // A preview names nodes of the city before.
    this.drag = null;
    this.picture = null;
    this.plan = null;
    this.planPic = null;
    this.planGlide = null;
    this.lensMarks = [];
    this.shown = null;
    this.dragHidden = [];
    this.drawnStates = null;
    // So do the sites under construction; the view sends them again for the new city.
    this.sites = null;
    this.sitePic = null;
    this.trail = null;
    // Pointing names a node of the city before.
    this.pointerNode = null;
    this.clearSiteTimer();
    this.lod = new Uint8Array(this.index.tileCount).fill(TileLod.Near);
    this.lodDetail = new Uint8Array(this.index.tileCount);
    this.lodSize = new Float32Array(this.index.tileCount);
    // Trees of the forests are sorted into cells of two tiles: a forest is a band, and few draw calls suffice.
    this.land = buildLandScene(city, this.index.tileSize * 2, this.scenery);
    // The airport lies at the edge of the land. A land of another size moves it; its aircraft then stand at once.
    const site = airportSite(city.lot);
    if (!this.traffic || !sameSite(this.traffic.site, site)) {
      this.traffic = new AirportTraffic(site);
      this.traffic.setStill(this.airportStill, performance.now());
      this.traffic.set(this.agents, performance.now(), false);
      this.traffic.setCalls(this.agentCalls, performance.now(), false);
    }
    if (this.state === "ok") this.rebuildScene();
    // Keep the view when the same solution is laid out again and still covers about the same ground.
    const same =
      previous !== undefined &&
      previous.source.solution === city.source.solution &&
      Math.abs(previous.bounds.maxX - previous.bounds.minX - (city.bounds.maxX - city.bounds.minX)) < 1 &&
      Math.abs(previous.bounds.maxZ - previous.bounds.minZ - (city.bounds.maxZ - city.bounds.minZ)) < 1;
    this.updateWorld();
    // The city that follows its building land keeps the compass direction, so a turning camera does not snap
    // back to north.
    if (!same) this.resetCamera(previous?.stage === "site" && city.stage === "full" ? this.rig?.azimuth : 0);
    this.buildMs = performance.now() - t0;
  }

  setStates(states: Uint8Array): void {
    const index = this.index;
    if (!index) return;
    if (states.length !== index.city.nodeCount) throw new Error(`setStates: expected ${index.city.nodeCount} entries, got ${states.length}`);
    this.states = states;
    this.applyStates();
    this.viewDirty = true; // a selected building pins its tile to the near level
    this.labelsStale = true;
    this.invalidate();
  }

  setColors(colors: Uint16Array | null, palette?: string[]): void {
    const index = this.index;
    if (!index) return;
    if (colors && colors.length !== index.city.nodeCount) throw new Error(`setColors: expected ${index.city.nodeCount} entries, got ${colors.length}`);
    this.colors = colors;
    this.colorPalette = colors ? palette : undefined;
    this.buildings?.setColors(colors, this.colorPalette ?? index.city.palette);
    this.plates?.setColors(colors, this.colorPalette ?? index.city.palette);
    // The mark over a lit building has its colour.
    this.litLayer?.set(this.drawnStates, (node) => this.colorOfNode(node));
    // A ghost keeps the colour of the building it stands for.
    if (this.shown) this.dragLayer?.set(this.shown, this.lensMarks, (node) => this.colorOfNode(node));
    this.invalidate();
  }

  setFrameCover(cover: (() => readonly CoverRect[]) | null): void {
    this.frameCover = cover;
  }

  framedShare(nodes: readonly number[]): number {
    const { rig, index, canvas } = this;
    if (!rig || !index || !canvas || nodes.length === 0 || canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return 0;
    this.updateMatrices();
    return shareInFree(screenRectOfBox(boxOfNodes(index, nodes), this.viewProjection.elements), this.freeNow());
  }

  glideIntoFree(nodes: readonly number[]): Promise<void> {
    const { rig, index } = this;
    if (!rig || !index) return Promise.reject(new Error("glideIntoFree: the renderer is not mounted or has no city"));
    const valid = nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    if (valid.length === 0) return Promise.resolve();
    this.updateMatrices();
    const box = boxOfNodes(index, valid);
    const free = this.freeNow();
    const rect = screenRectOfBox(box, this.viewProjection.elements);
    const fx = free ? (free.x0 + free.x1) / 2 : 0;
    const fy = free ? (free.y0 + free.y1) / 2 : 0;
    const shift = rect && fitsFree(rect, free) ? panToFree(unprojectRay(this.inverse, fx, fy), [(box.minX + box.maxX) / 2, box.height / 2, (box.minZ + box.maxZ) / 2]) : null;
    // Larger than the free part, or seen edge on: framed anew, as a flight to it would.
    if (!shift) return this.frame({ nodes: valid, transition: "fly" });
    const [eye, target] = rig.pose();
    const pose: CameraPose = {
      target: [target[0] + shift[0], 0, target[2] + shift[1]],
      position: [eye[0] + shift[0], eye[1], eye[2] + shift[1]],
      distance: Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]),
      polar: 0,
      azimuth: rig.azimuth,
    };
    return rig.fly(pose, this.canAnimate());
  }

  get flying(): boolean {
    return this.rig?.flying ?? false;
  }

  /** The part of the canvas the panels leave free, for a framing now; undefined when all of it is free. */
  private freeNow(): FreeArea | undefined {
    const canvas = this.canvas;
    if (!this.frameCover || !canvas) return undefined;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    return freeArea(frameInsets(width, height, this.frameCover()), width, height);
  }

  setLabelKeepOut(rects: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): void {
    const next = rects.filter((r) => r.width > 0 && r.height > 0).map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
    if (JSON.stringify(next) === JSON.stringify(this.keepOut)) return;
    this.keepOut = next;
    this.labelsStale = true;
    // A panel that opens over a city at rest (the bar of build mode) clears its labels at once, not with the next move.
    this.invalidate();
  }

  setArcs(arcs: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []): void {
    this.arcs = arcs;
    this.arcLabels = labels;
    // The light pulse shows the direction of new arcs at dusk; by day, arcs that appear where none were fade in.
    // Both are left out where motion is unwanted or unseen.
    const motion = !this.bench && !document.hidden && !reducedMotion();
    const dusk = this.daylight.asking;
    this.arcLayer?.set(arcs, motion && dusk, motion && !dusk && this.arcLayer.count === 0);
    this.applyArcLabels();
    this.invalidate();
  }

  setDaylight(daylight: Daylight): void {
    // Before the first frame there is nothing to change from: a window that starts dark never shows the day.
    const animate = this.frameCount > 0 && this.state === "ok" && !this.bench && !document.hidden && !reducedMotion();
    if (!this.daylight.set(daylight, animate)) return;
    this.viewDirty = true; // people, cars and signs leave at dusk
    this.invalidate();
  }

  /**
   * The scenery of the land. The colours of the ground, the water and the sky follow at once; the trees of the belts
   * and the mountains are built anew from the same package (the scene is rebuilt, as after a restored context), so the
   * camera, the states and everything else that was set stay.
   */
  setScenery(scenery: Scenery): void {
    if (scenery === this.scenery || this.state === "disposed") return;
    this.scenery = scenery;
    this.themeColors.scenery = scenery;
    this.daylight.setScenery(scenery);
    const city = this.index?.city;
    if (city && this.index) {
      this.land = buildLandScene(city, this.index.tileSize * 2, scenery);
      if (this.state === "ok") this.rebuildScene();
    }
    this.restFrames.reset();
    this.viewDirty = true;
    this.invalidate();
  }

  /** The time of day the renderer shows, or is on its way to. */
  get daylightMode(): Daylight {
    return this.daylight.mode;
  }

  frame(request: FrameRequest): Promise<void> {
    const { rig, index } = this;
    if (!rig || !index) return Promise.reject(new Error("frame: the renderer is not mounted or has no city"));
    const nodes = request.nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    const animate = request.transition === "fly" && this.canAnimate();
    // Where motion is reduced a flight becomes a short cross-fade: the place changes, nothing flies or turns.
    if (request.transition === "fade" || (request.transition === "fly" && reducedMotion())) this.crossFade();
    const seconds = request.durationMs === undefined ? undefined : request.durationMs / 1000;
    const longest = request.durationMaxMs === undefined ? undefined : request.durationMaxMs / 1000;
    let arrived: Promise<void>;
    if (request.keepView && !rig.map && nodes.length > 0) {
      const box = boxOfNodes(index, nodes);
      arrived = rig.flyKeepingView((box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2, animate, seconds);
    } else {
      arrived = rig.fly(this.poseFor(nodes, request.distance)!, animate, seconds, false, longest);
    }
    return arrived;
  }

  /**
   * Lays the picture as it stands over the canvas and lets it fade out, for a view that changes at once. The copy is
   * taken from a frame drawn in this very task, while the drawing buffer still holds it. Nothing where no frame can
   * show it: a hidden page, a lost context, a benchmark, a canvas out of sight.
   */
  private crossFade(): void {
    const { canvas, gl, rig } = this;
    if (!canvas || !gl || !rig || this.state !== "ok" || this.bench || document.hidden || !this.onScreen || this.frameCount === 0) return;
    const parent = canvas.parentElement;
    if (!parent || canvas.width === 0 || canvas.height === 0) return;
    this.endCrossFade();
    const layer = canvas.ownerDocument.createElement("canvas");
    layer.width = canvas.width;
    layer.height = canvas.height;
    const ctx = layer.getContext("2d");
    if (!ctx) return;
    gl.render(this.scene, rig.camera);
    ctx.drawImage(canvas, 0, 0);
    // The canvas shows its last frame again with the next one; until then the copy covers it.
    this.dirty = true;
    layer.setAttribute("aria-hidden", "true");
    Object.assign(layer.style, {
      position: "absolute",
      left: `${canvas.offsetLeft}px`,
      top: `${canvas.offsetTop}px`,
      width: `${canvas.clientWidth}px`,
      height: `${canvas.clientHeight}px`,
      pointerEvents: "none",
      opacity: "1",
      transition: `opacity ${CROSS_FADE_MS}ms ease-in-out`,
    });
    canvas.after(layer);
    this.fadeLayer = layer;
    // Two frames: the first paints the copy, the second starts its way out over the new view.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (this.fadeLayer === layer) layer.style.opacity = "0";
    }));
    this.fadeTimer = setTimeout(() => this.endCrossFade(), CROSS_FADE_MS + 120);
  }

  private endCrossFade(): void {
    clearTimeout(this.fadeTimer);
    this.fadeLayer?.remove();
    this.fadeLayer = null;
  }

  /**
   * People walk and cars drive only where motion is wanted: not with reduced motion, not on the map from
   * above, not at dusk (they are gone then), not at the lowest graphics level and not during a benchmark. Whether
   * any of them is large enough on screen to be seen moving, the life layer says itself.
   */
  private lifeMotion(): boolean {
    return !this.bench && !this.daylight.asking && !this.lifeStill();
  }

  /**
   * Nothing moves for as long as the view stays as it is (`lifeStands`): reduced motion, the map from above, the
   * lowest graphics level. The cars then stand far apart instead of in their groups, so only the queue of a real jam
   * reads as a queue.
   */
  private lifeStill(): boolean {
    return lifeStands({ level: this.level, map: this.mapOn || (this.rig?.map ?? false), reducedMotion: reducedMotion() });
  }

  /** Without frames there is no flight: the view is there at once when hidden, when the context is gone or motion is unwanted. */
  private canAnimate(): boolean {
    return this.state === "ok" && !this.bench && !document.hidden && !reducedMotion();
  }

  /** Camera pose that shows the nodes: in the city from the current compass direction, on the map from above. */
  private poseFor(nodes: readonly number[], distance?: FrameRequest["distance"], azimuth?: number): CameraPose | null {
    const { rig, index } = this;
    if (!rig || !index) return null;
    const free = this.freeNow();
    const view = { fovY: rig.camera.fov, aspect: rig.camera.aspect, azimuth: azimuth ?? rig.azimuth, minDistance: rig.minDistance, maxDistance: rig.maxDistance, ...(free ? { free } : {}) };
    if (distance === "floors") {
      // An opened building; on the map, where no floors show, simply the building from close by.
      const node = nodes[0];
      if (!rig.map && nodes.length === 1 && node !== undefined && index.city.kind[node] === NodeKind.Building) return floorsPose(index, node, view);
      distance = "close";
    }
    return rig.map ? mapFramePose(index, nodes, distance, view) : framePose(index, nodes, distance, view);
  }

  setMapView(on: boolean, transition: "fly" | "cut" = "fly"): void {
    this.mapOn = on;
    if (!this.rig || this.bench) return;
    const animate = transition === "fly" && this.canAnimate();
    this.rig.setMap(on, animate);
    // A map shows footprints: the opened building closes for it and opens again on the way back.
    this.applyCutaway(animate);
    this.viewDirty = true;
    this.invalidate();
  }

  setCutaway(cut: Cutaway | null): void {
    const index = this.index;
    const valid = cut !== null && index !== null && Number.isInteger(cut.node) && cut.node > 0 && cut.node < index.city.nodeCount && index.city.kind[cut.node] === NodeKind.Building && cut.slabs.length > 0;
    this.cut = valid ? cut : null;
    this.applyCutaway(this.canAnimate());
    this.invalidate();
  }

  /** Hands the opened building to its layer: as slabs in the city, closed on the map from above. */
  private applyCutaway(animate: boolean): void {
    const { index, cutLayer } = this;
    if (!index || !cutLayer) return;
    const cut = this.mapOn ? null : this.cut;
    let base = "#888888";
    if (cut) {
      const palette = this.colorPalette ?? index.city.palette;
      base = palette[this.colors ? this.colors[cut.node]! : index.city.color[cut.node]!] ?? base;
    }
    cutLayer.set(cut, base, animate);
    // The signs in the code at its floors.
    this.labels?.setFloorSigns(cut);
    this.labelsStale = true;
    // The opened building stands without its scaffold: the floors are what is read.
    this.siteLayer?.setStates(this.drawnStates, this.openedNode);
  }

  pickSlab(clientX: number, clientY: number): number | null {
    const { canvas, rig, index, cut } = this;
    if (!canvas || !rig || !index || !cut || this.mapOn || this.cutLayer?.node !== cut.node) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.updateMatrices();
    const ray = unprojectRay(this.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    const hit = pickSlab(ray, index.city.lot, cut.node * 4, cut.slabs);
    if (!hit) return null;
    // Something else in front of the opened building takes the pointer.
    const first = this.pickHit(ray);
    if (first && first.node !== cut.node && first.t < hit.t - 0.05) return null;
    return hit.slab;
  }

  groundView(): GroundView | null {
    const { rig, index } = this;
    if (!rig || !index) return null;
    this.updateMatrices();
    const [w, d] = [index.city.lot[2] ?? 1, index.city.lot[3] ?? 1];
    // Far enough that the outline always ends outside the land, also when the camera stands at its edge.
    return { outline: groundOutline(this.inverse, 4 * Math.hypot(w, d) + 200), centre: rig.centre() };
  }

  lookAtGround(x: number, z: number, transition: "fly" | "cut" = "fly"): void {
    if (!this.rig || !this.index || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.rig.lookAtGround(x, z, transition === "fly" && this.canAnimate());
  }

  grow(starts: Float32Array | null, riseSeconds = 0.8): Promise<void> {
    const index = this.index;
    this.growClock.stop();
    if (!index || !starts) return Promise.resolve();
    if (starts.length !== index.city.nodeCount) throw new Error(`grow: expected ${index.city.nodeCount} entries, got ${starts.length}`);
    const total = growthSeconds(starts, riseSeconds);
    if (total <= 0) return Promise.resolve();
    this.growStarts = starts;
    this.buildings?.setGrowth(starts);
    this.arcLayer?.hold(true);
    this.shared["uGrowRise"]!.value = Math.max(1e-3, riseSeconds);
    this.shared["uGrowTime"]!.value = 0;
    const done = this.growClock.start(total);
    this.invalidate();
    return done;
  }

  /** The clock ran out or was stopped: everything stands. */
  private endGrowth(): void {
    this.growStarts = null;
    this.shared["uGrowTime"]!.value = GROWN;
    this.arcLayer?.hold(false);
    this.invalidate();
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    return this.rig ? this.rig.orbit(secondsPerTurn) : Promise.resolve("stopped");
  }

  drive(input: DriveInput | null): void {
    if (!this.rig?.drive(input)) return;
    this.invalidate();
  }

  setNavigation(fov: number, autoTilt: boolean): void {
    this.rig?.setNavigation(fov, autoTilt);
    this.viewDirty = true;
    this.invalidate();
  }

  setDetail(setting: DetailSetting, autoLevel?: DetailLevel): void {
    if (setting !== "auto" && !isDetailLevel(setting)) return;
    const level = setting === "auto" ? (isDetailLevel(autoLevel) ? autoLevel : this.level) : setting;
    if (setting === this.detailSetting && level === this.level) return;
    this.detailSetting = setting;
    this.governor = setting === "auto" ? new DetailGovernor(level) : null;
    this.costs.length = 0;
    if (!this.governor) this.meter?.clear();
    if (!this.applyLevel(level)) this.notifyDetail();
  }

  onDetailChange(handler: () => void): () => void {
    this.detailHandlers.add(handler);
    return () => this.detailHandlers.delete(handler);
  }

  /** Puts a level in force. Returns false if it was in force already. */
  private applyLevel(level: DetailLevel): boolean {
    if (level === this.level) return false;
    this.level = level;
    const { gl } = this;
    if (gl && this.state === "ok") {
      if (gl.getPixelRatio() !== this.pixelRatio()) this.resize();
      this.applyDetail();
      this.viewDirty = true;
      this.labelsStale = true;
      this.invalidate();
    }
    this.notifyDetail();
    return true;
  }

  /** Hands the settings of the level to the layers. Thresholds and one uniform: nothing is built anew but the arcs. */
  private applyDetail(): void {
    const detail = DETAIL[this.level];
    this.buildings?.setDetail(detail);
    this.life?.setDetail(detail.lifeScale, this.level > 1);
    this.furniture?.setDetail(this.level, detail.lifeScale);
    this.shared["uGroundDetail"]!.value = streetDetailAt(this.level).ground ? 1 : 0;
    this.street?.setDetail(this.level, detail.lifeScale);
    this.landLayer?.setDetail(this.level === 1);
    this.special?.setDetail(this.level === 1);
    this.siteLayer?.setDetail(this.level, detail.lifeScale);
    this.labels?.setSignLimit(detail.signs);
    this.labels?.setEffects(this.level > 1);
    this.arcLayer?.setSegments(detail.arcSegments);
    this.airport?.setDetail(this.plainAirport);
    this.applyAgentTags();
    // No motion at the lowest level: an aircraft on its way stands at its gate, one that leaves is gone.
    this.traffic?.setStill(this.airportStill, performance.now());
  }

  private notifyDetail(): void {
    for (const handler of this.detailHandlers) handler();
  }

  /** Pixels drawn per CSS pixel at the level in force. */
  private pixelRatio(): number {
    return pixelRatioFor(this.level, window.devicePixelRatio || 1, this.maxPixelRatio);
  }

  /**
   * The cost of a frame as the frame meter gave it: to the benchmark while one runs (it reports it next to the
   * frame rates), else to the automatic, which may ask for a lower level at once.
   */
  private noteCost(cost: number, now: number): void {
    const { bench, governor } = this;
    if (bench) {
      bench.costs[now - bench.start < bench.duration / 2 ? 0 : 1].push(cost);
      return;
    }
    if (!governor) return;
    const next = governor.sample(cost, now, this.pace);
    if (next !== null) this.applyLevel(next);
  }

  /**
   * For measurements: `sync` makes the frame meter read a pixel back even where the graphics card has a timer,
   * so the two ways can be compared on one machine. Without an argument the meter chooses again.
   */
  useMeter(mode?: MeterMode): void {
    this.meterForce = mode;
    this.meter?.clear();
    this.meter = this.gl ? new FrameMeter(this.gl.getContext() as WebGL2RenderingContext, mode) : null;
  }

  setAgents(agents: readonly AgentPresence[], transition: "fly" | "cut" = "fly"): void {
    this.agents = agents.map((a) => ({ name: String(a.name), working: a.working === true }));
    if (!this.traffic) return;
    const now = performance.now();
    this.traffic.setStill(this.airportStill, now);
    // Without frames nothing lands: aircraft then stand at their gates, or are gone, at once.
    this.traffic.set(this.agents, now, transition === "fly" && this.canAnimate() && !this.plainAirport);
    this.invalidate();
  }

  setAgentCalls(calls: readonly AgentCall[], transition: "fly" | "cut" = "fly"): void {
    this.agentCalls = calls.map((c) => ({ id: String(c.id), agent: String(c.agent), name: String(c.name), running: c.running === true }));
    if (!this.traffic) return;
    const now = performance.now();
    this.traffic.setStill(this.airportStill, now);
    this.traffic.setCalls(this.agentCalls, now, transition === "fly" && this.canAnimate());
    this.invalidate();
  }

  pickAgent(clientX: number, clientY: number): string | null {
    const hit = this.pickAtAirport(clientX, clientY, false);
    return hit === null ? null : this.traffic!.aircraft[hit]!.name || null;
  }

  pickAgentCalls(clientX: number, clientY: number): AgentCallsHit | null {
    const hit = this.pickAtAirport(clientX, clientY, true);
    const small = hit === null ? null : this.traffic!.shuttles[hit]!;
    return small && small.name !== "" ? { name: small.name, calls: small.calls, running: small.running } : null;
  }

  /** The stand of the aircraft under the pointer, or with `small` the pad of the small aircraft there; else null. */
  private pickAtAirport(clientX: number, clientY: number, small: boolean): number | null {
    const { canvas, rig, traffic } = this;
    if (!canvas || !rig || !traffic || !this.airport) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.updateMatrices();
    const ray = unprojectRay(this.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    const hit = small ? pickAircraft(ray, traffic.shuttles, AIRPORT.shuttle.scale) : pickAircraft(ray, traffic.aircraft);
    if (!hit) return null;
    // Something of the city in front of the aircraft takes the pointer.
    const first = this.pickHit(ray);
    if (first && first.t < hit.t) return null;
    return hit.stand;
  }

  pickFeature(clientX: number, clientY: number): LandFeature | null {
    const { canvas, rig, land } = this;
    if (!canvas || !rig) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.updateMatrices();
    const ray = unprojectRay(this.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    // A car park lies on the free land of its city: where the ray meets the ground on one.
    const index = this.index;
    const parks = index && index.city.stage === "full" ? (greensOf(index.city).carParks ?? []) : [];
    const parkT = parks.length > 0 && ray.dy < -1e-6 ? -ray.oy / ray.dy : -1;
    const park = parkT >= 0 ? parks[carParkAt(parks, ray.ox + ray.dx * parkT, ray.oz + ray.dz * parkT)] : undefined;
    // A special place lies on the meadow of its city: only a building in front of it takes the pointer. Beside the
    // car park on its meadow it takes it only where the ray meets what stands (`pickSpecialBeside`).
    const place = this.special && index ? pickSpecialBeside(specialSceneOf(index.city), ray, park ? park.node : -1) : null;
    if (place) {
      const site = specialSceneOf(index!.city).sites[place.site]!;
      const first = this.pickHit(ray);
      const hidden = site.owner >= 0 && ((this.states?.[site.owner] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) !== 0;
      if (!hidden && !(first && first.surface !== "ground" && first.t < place.t - 0.05)) return { kind: "special", index: site.index };
    }
    // The car park, where nothing stands before it.
    if (park && ((this.states?.[park.node] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) === 0) {
      const first = this.pickHit(ray);
      if (!(first && first.surface !== "ground" && first.t < parkT - 0.05)) return { kind: "carPark", node: park.node };
    }
    if (!land || !this.landLayer) return null;
    const hit = pickFeature(land, ray);
    if (!hit) return null;
    // A building in front takes the pointer; the ground of land and regions lies under the landscape and does not.
    const first = this.pickHit(ray);
    if (first && first.t < hit.t - 0.05 && (first.surface !== "ground" || (this.index?.city.kind[first.node] ?? 0) > NodeKind.Region)) return null;
    return hit.feature;
  }

  pickLot(clientX: number, clientY: number): LotHit | null {
    const { canvas, rig, index } = this;
    if (!canvas || !rig || !index || index.city.stage !== "full") return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.updateMatrices();
    const ray = unprojectRay(this.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    return lotHit(index, ray, { lod: this.lod, states: this.states });
  }

  dragPreview(node: number, target: { x: number; z: number } | null, state: DragPreviewState = "ok", lots?: ReadonlyArray<GroundLot>): void {
    if (!this.index) return;
    if (target === null) {
      if (!this.drag) return;
      this.drag = null;
      return this.applyDrag();
    }
    const d = this.drag;
    // The pointer moved within the same lot: the picture stands, and no frame is drawn.
    if (d && d.node === node && d.x === target.x && d.z === target.z && d.state === state && d.lots === lots) return;
    this.drag = { node, x: target.x, z: target.z, state, lots };
    this.applyDrag();
  }

  holdCamera(hold: boolean): void {
    this.cameraHeld = hold;
    this.rig?.hold(hold);
  }

  planPreview(plan: PlanPreview | null, options: { glide?: boolean } = {}): void {
    const index = this.index;
    if (!index) return;
    // The same plan again: the picture stands, and no frame is drawn.
    if (samePlan(this.plan, plan)) return;
    // A place that settled: its ghost glides there from where it stands now (also from the middle of a glide).
    const from = this.plan && this.planGlide ? glidePlan(this.planGlide.from, this.plan, this.glideShare(performance.now())) : this.plan;
    this.planGlide = options.glide && from && plan && this.canAnimate() && this.picture === null && plansGlide(from, plan) ? { from, t0: performance.now() } : null;
    this.plan = plan;
    this.planPic = planPicture(index.city, this.planGlide && plan ? glidePlan(this.planGlide.from, plan, 0) : plan);
    if (!this.planPic) {
      this.plan = null;
      this.planGlide = null;
    }
    this.applyPreview();
  }

  /** How far a gliding ghost has come, 0 to 1, eased at both ends. */
  private glideShare(now: number): number {
    const t = this.planGlide ? Math.min(1, Math.max(0, (now - this.planGlide.t0) / PLAN_GLIDE_MS)) : 1;
    return t * t * (3 - 2 * t);
  }

  /** Moves a gliding ghost on. Returns true while it is on its way: the next frame shows it further. */
  private updatePlanGlide(now: number): boolean {
    const { planGlide, plan, index } = this;
    if (!planGlide || !plan || !index) return false;
    const k = this.glideShare(now);
    if (k >= 1) this.planGlide = null;
    this.planPic = planPicture(index.city, glidePlan(planGlide.from, plan, k));
    this.applyPreview();
    return this.planGlide !== null;
  }

  setTrail(trail: TrailPicture | null): void {
    if (trail === null && this.trail === null) return;
    this.trail = trail;
    // A new picture may pulse again, also after frames that were too slow.
    this.slowPulseFrames = 0;
    this.trailLayer?.set(trail, this.drawnStates);
    this.invalidate();
  }

  /** Pulse only where it costs little: seen, motion wanted, above the lowest level, and a city that draws quickly. */
  private get mayPulse(): boolean {
    return (this.trailLayer?.pulsing ?? false) && this.pulseCheap;
  }

  /** The ping of the pointer's mark runs under the same rule as the pulse of the trail; without it the ring stands. */
  private get mayPing(): boolean {
    return (this.pointerLayer?.target ?? null) !== null && this.pulseCheap;
  }

  private get pulseCheap(): boolean {
    return this.onScreen && !this.bench && this.level > 1 && !reducedMotion() && this.slowPulseFrames < PULSE_SLOW_FRAMES && this.triangles < PULSE_MAX_TRIANGLES;
  }

  setPointer(node: number | null): void {
    const next = node !== null && Number.isInteger(node) ? node : null;
    if (next === this.pointerNode) return;
    this.pointerNode = next;
    // A new mark may ping again, also after frames that were too slow.
    this.slowPulseFrames = 0;
    if (this.applyPointer()) this.invalidate();
  }

  /** Hands the target to its layer (a hidden node has none); true when what is drawn changed. Writes uniforms only. */
  private applyPointer(): boolean {
    const layer = this.pointerLayer;
    if (!layer) return false;
    const target = pointerTarget(this.index?.city ?? null, this.drawnStates, this.pointerNode);
    if (samePointer(layer.target, target)) return false;
    layer.set(target);
    return true;
  }

  screenAim(node: number): { x: number; y: number; behind: boolean } | null {
    const { canvas, rig, index } = this;
    if (!canvas || !rig || !index) return null;
    const target = pointerTarget(index.city, this.drawnStates, node);
    if (!target) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.updateMatrices();
    const p = project(this.viewProjection.elements, target.anchor[0], target.anchor[1], target.anchor[2]);
    const w = p[3]!;
    // Behind the camera the division by a negative w turned the point round: turned back, x and y give its direction.
    const behind = w <= 0;
    const nx = behind ? -p[0]! : p[0]!;
    const ny = behind ? -p[1]! : p[1]!;
    return { x: rect.left + ((nx + 1) / 2) * rect.width, y: rect.top + ((1 - ny) / 2) * rect.height, behind };
  }

  setLotMarks(marks: ReadonlyArray<LotMark> | null): void {
    const index = this.index;
    if (!index) return;
    const next = lotMarks(index.city, marks);
    if (next.length === 0 && this.lensMarks.length === 0) return;
    this.lensMarks = next;
    this.dragLayer?.set(this.shown, this.lensMarks, (node) => this.colorOfNode(node));
    this.invalidate();
  }

  /** Marks after the names on the signs, kept for a city laid out again with the same nodes. */
  private signMarks: ReadonlyMap<number, SignMark> | null = null;

  /** Buildings with part generated code: panels on their top storey. */
  private partGenerated: ReadonlySet<number> | null = null;

  setPartGenerated(nodes: ReadonlySet<number> | null): void {
    const next = nodes && nodes.size > 0 ? nodes : null;
    if (next === null && this.partGenerated === null) return;
    this.partGenerated = next;
    this.buildings?.setPartGenerated(next);
    this.invalidate();
  }

  setSignMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    const next = marks && marks.size > 0 ? marks : null;
    if (next === null && this.signMarks === null) return;
    this.signMarks = next;
    this.labels?.setMarks(next);
    this.labelsStale = true;
    this.invalidate();
  }

  setConstruction(sites: ConstructionSites | null): void {
    if (!this.index) return;
    const some = sites !== null && (sites.buildings.length > 0 || sites.districts.length > 0);
    if (!some && !this.sites) return;
    this.sites = some ? sites : null;
    // The first picture stands at once, as everything that was there before the window opened.
    this.applySites(this.frameCount > 0 && this.canAnimate());
  }

  /** Makes the picture of the sites for this moment and hands it to the layers. */
  private applySites(animate: boolean): void {
    const index = this.index;
    if (!index) return;
    const now = Date.now();
    this.sitePic = this.sites ? sitePicture(index.city, this.sites, now) : null;
    this.siteLayer?.set(this.sitePic, performance.now(), animate);
    this.applyFacades();
    this.applyAgentTags();
    this.clearSiteTimer();
    const next = this.sites ? nextSiteChange(index.city, this.sites, now) : null;
    // A course of a facade, or workers that go: the picture changes by itself then, and only then. At most once a
    // second: many young sites at different times would otherwise draw a new picture every few milliseconds.
    if (next !== null) {
      this.siteTimer = setTimeout(() => {
        this.siteTimer = null;
        this.applySites(this.canAnimate());
      }, Math.max(1000, next - now + 20));
    }
    this.viewDirty = true; // summarised districts open by their size on screen
    this.invalidate();
  }

  /** The facades of the buildings under construction; those of a summarised district while it shows its sites. */
  private applyFacades(): void {
    const { buildings, siteLayer } = this;
    if (!buildings) return;
    const codes = new Map<number, number>();
    for (const f of this.sitePic?.facades ?? []) if (f.code > 0 && (!siteLayer || siteLayer.isOpen(f.slot))) codes.set(f.node, f.code);
    buildings.setWork(codes);
  }

  private clearSiteTimer(): void {
    if (this.siteTimer !== null) clearTimeout(this.siteTimer);
    this.siteTimer = null;
  }

  /** The opened building as it is drawn: open in the city, closed on the map. */
  private get openedNode(): number {
    return this.mapOn ? -1 : (this.cut?.node ?? -1);
  }

  /** Builds the picture of the drag anew and shows it; buildings it shows as ghosts leave their places. */
  private applyDrag(): void {
    const { index, drag } = this;
    const picture = index && drag ? dragPicture(index.city, drag.node, drag, drag.state, drag.lots) : null;
    if (!picture) this.drag = null;
    this.picture = picture;
    this.applyPreview();
  }

  /**
   * Hands the layer the one picture on screen: that of a drag while one runs (the user holds a building in the
   * hand), else that of the plan. Buildings a picture shows as ghosts leave their places, and its words go to the
   * labels.
   */
  private applyPreview(): void {
    const shown = this.picture ? pictureOfDrag(this.picture) : this.planPic;
    const words = (this.shown?.labels.length ?? 0) + (shown?.labels.length ?? 0) > 0;
    this.shown = shown;
    const hidden = shown?.hidden ?? [];
    const changed = hidden.length !== this.dragHidden.length || hidden.some((n, k) => n !== this.dragHidden[k]);
    this.dragHidden = hidden;
    if (changed) {
      this.applyStates(true);
      this.viewDirty = true;
      this.labelsStale = true;
    }
    if (words) this.applyArcLabels();
    this.dragLayer?.set(shown, this.lensMarks, (node) => this.colorOfNode(node));
    this.invalidate();
  }

  /** The colour a building has at the moment: that of the lens if one colours it, else that of the package. */
  private colorOfNode(node: number): string {
    const index = this.index;
    if (!index) return "#888888";
    const palette = this.colorPalette ?? index.city.palette;
    return palette[this.colors ? this.colors[node]! : index.city.color[node]!] ?? "#888888";
  }

  /** The lowest graphics level shows the airport without motion: surfaces and plain aircraft at their gates. */
  private get plainAirport(): boolean {
    return this.level === 1;
  }

  /** Nothing moves at the airport by itself: motion is reduced, or the graphics level is the lowest. */
  private get airportStill(): boolean {
    return this.plainAirport || reducedMotion();
  }

  /**
   * Brings the aircraft to the time of this frame and hands what changed to the layers. Returns true while the
   * next frame shows something new: an aircraft moves or a light changes, where it can be seen.
   */
  private updateAirport(now: number): boolean {
    const { traffic, airport } = this;
    if (!traffic || !airport) return false;
    traffic.setStill(this.airportStill, now);
    const busy = traffic.update(now);
    if (traffic.wakeAt !== this.airportWakeAt) {
      // A small aircraft that only stands needs no frames; the one in which it is gone is asked for.
      clearTimeout(this.airportWake);
      this.airportWakeAt = traffic.wakeAt;
      if (Number.isFinite(traffic.wakeAt)) {
        this.airportWake = setTimeout(() => {
          this.airportWakeAt = Infinity;
          this.invalidate();
        }, Math.max(0, traffic.wakeAt - now) + 30);
      }
    }
    if (traffic.version !== this.trafficVersion) {
      this.trafficVersion = traffic.version;
      airport.sync(traffic);
      if (airport.seen) this.dirty = true;
    }
    if (traffic.standing !== this.trafficStanding) {
      this.trafficStanding = traffic.standing;
      this.applyAgentTags();
    }
    return busy && airport.seen;
  }

  /**
   * The names on signs that are not names of nodes: each agent above its aircraft while it stands at its stand, and
   * abroad the neighbour countries and the border crossings (not at the lowest graphics level, where no post stands).
   */
  private applyAgentTags(): void {
    const { traffic, labels } = this;
    if (!labels) return;
    const tags: Tag[] = (traffic?.aircraft ?? [])
      .filter((a) => a.phase === "gate" && a.name !== "")
      .map((a) => ({ text: a.name, anchor: [a.x, AIRPORT.aircraft.height + 1.4, a.z] as Vec3, extent: AIRPORT.aircraft.length, color: AGENT_COLOR.day, colorNight: AGENT_COLOR.night, thin: true }));
    // Small aircraft carry a name only while those of several agents stand there.
    traffic?.padNames().forEach((text, k) => {
      const a = traffic.shuttles[k]!;
      const size = AIRPORT.shuttle.scale;
      if (text !== "") tags.push({ text, anchor: [a.x, AIRPORT.aircraft.height * size + 1.2, a.z] as Vec3, extent: AIRPORT.aircraft.length * size, color: AGENT_COLOR.day, colorNight: AGENT_COLOR.night, thin: true });
    });
    if (this.land && this.level > 1) for (const t of this.land.tags) tags.push({ text: t.text, anchor: t.anchor, extent: t.extent, color: THEME.labelRegion, colorNight: THEME_NIGHT.labelRegion ?? THEME.labelRegion, thin: true });
    // The words of building sites: the sign of a summarised district, a pit of new files.
    for (const t of this.sitePic?.tags ?? []) tags.push({ text: t.text, anchor: t.anchor, extent: t.extent, color: SITE_COLORS.ink, colorNight: SITE_COLORS.inkNight, max: 34 });
    labels.setTags(tags);
    this.labelsStale = true;
    this.dirty = true;
  }

  /**
   * Node under the pointer: a building, the district of a far-view block, or the district, city or region
   * whose ground is hit. Null over empty land or sky.
   */
  pick(clientX: number, clientY: number): number | null {
    const { canvas, rig } = this;
    if (!canvas || !rig || !this.index) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.updateMatrices();
    const ray = unprojectRay(this.inverse, ((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    return this.pickHit(ray)?.node ?? null;
  }

  screenPoint(node: number, at?: number): { x: number; y: number } | null {
    const { canvas, rig, index } = this;
    if (!canvas || !rig || !index || node < 0 || node >= index.city.nodeCount) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.updateMatrices();
    const { lot, height } = index.city;
    const o = node * 4;
    let point: Vec3 = [lot[o]! + lot[o + 2]! / 2, height[node] ?? 0, lot[o + 1]! + lot[o + 3]! / 2];
    if (at !== undefined && Number.isFinite(at) && !this.mapOn) {
      // A floor: the point on the side of the building that faces the eye, so the line ends on what is seen.
      rig.sizeEye(this.sizeEye);
      point = facadePoint(lot, o, Math.min(Math.max(0, at), point[1]), this.sizeEye[0], this.sizeEye[2]);
    }
    const p = project(this.viewProjection.elements, point[0], point[1], point[2]);
    if (p[3]! <= 0) return null;
    return { x: rect.left + ((p[0]! + 1) / 2) * rect.width, y: rect.top + ((1 - p[1]!) / 2) * rect.height };
  }

  onCameraChange(handler: () => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  viewAzimuth(): number {
    return this.rig?.azimuth ?? 0;
  }

  /** Cities and districts inside the view that are large enough on screen to be recognised. */
  inView(): number[] {
    const { index, rig, canvas } = this;
    if (!index || !rig || !canvas) return [];
    this.updateMatrices();
    const { kind, lot } = index.city;
    const eye = this.sizeEye;
    const ppm = pixelsPerMetre(canvas.clientHeight || 1, rig.camera.fov) * rig.sizeEye(eye);
    const out: number[] = [];
    for (const i of index.plates) {
      const k = kind[i];
      if (k !== NodeKind.City && k !== NodeKind.District) continue;
      if (this.states && this.states[i]! & NodeState.Hidden) continue;
      const o = i * 4;
      const x = lot[o]!;
      const z = lot[o + 1]!;
      const w = lot[o + 2]!;
      const d = lot[o + 3]!;
      if (!boxInFrustum(this.planes, x, z, x + w, z + d, index.subtreeHeight[i]!)) continue;
      const distance = Math.hypot(x + w / 2 - eye[0], eye[1], z + d / 2 - eye[2]);
      if ((Math.sqrt(w * d) * ppm) / Math.max(1e-3, distance) >= IN_VIEW_MIN_PX) out.push(i);
    }
    return out;
  }

  stats(): RendererStats {
    const now = performance.now();
    while (this.frameTimes.length > 0 && now - this.frameTimes[0]! > 1000) this.frameTimes.shift();
    const { near, far, culled } = this.lodCounts;
    const [trees, people, cars] = this.life?.shown ?? [0, 0, 0];
    return {
      fps: this.frameTimes.length,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      gpu: this.state === "ok" ? this.gpuName : this.state === "lost" ? "context lost" : this.state,
      detail: { setting: this.detailSetting, level: this.level, costMs: this.governor?.cost ?? null, measure: this.governor && this.meter ? this.meter.mode : null },
      ...(this.traffic
        ? { airport: { aircraft: this.traffic.aircraft.filter((a) => a.phase !== "away").length, moving: this.traffic.moving, small: this.traffic.shuttles.filter((a) => a.phase !== "away").length } }
        : {}),
      ...(this.special ? { special: { places: this.special.count, triangles: this.special.triangles } } : {}),
      ...(this.land ? { landscape: { surfaces: this.land.surfaces.count, ways: this.land.ways.length, triangles: this.land.mesh.index.length / 3, forestTrees: this.land.forest.count } } : {}),
      drag: {
        node: this.drag?.node ?? null,
        state: this.drag?.state ?? null,
        ghosts: this.picture?.ghosts.length ?? 0,
        outline: this.picture ? this.picture.outline !== null : false,
        marks: this.picture?.marks.length ?? 0,
        cameraHeld: this.cameraHeld,
      },
      plan: this.planStats(),
      lotMarks: this.lensMarks.length,
      ...(this.litLayer ? { litMarks: this.litLayer.count } : {}),
      ...(this.trailLayer ? { trail: { prints: this.trailLayer.prints, floors: this.trailLayer.floors, glows: this.trailLayer.glows, rays: this.trailLayer.rays, pulsing: this.mayPulse } } : {}),
      pointer: { node: this.pointerLayer?.target?.node ?? null, kind: this.pointerLayer?.target?.kind ?? null, pinging: this.mayPing },
      construction: this.siteStats(),
      lod: `near ${near} · far ${far} · culled ${culled} of ${near + far + culled} tiles · ${this.labels?.count ?? 0} labels (${this.labels?.placedByKind[LabelKind.Sign] ?? 0} signs) · ${trees} trees · ${people} people · ${cars} cars`,
    };
  }

  suspend(): void {
    if (this.state !== "ok" && this.state !== "lost") return;
    const wasLost = this.state === "lost";
    this.state = "suspended";
    this.cancelFrame();
    this.disposeScene();
    if (!wasLost) this.gl?.forceContextLoss();
  }

  resume(): void {
    if (this.state !== "suspended" || !this.gl) return;
    if (this.gl.getContext().isContextLost()) {
      this.resuming = true;
      this.gl.forceContextRestore(); // continues in onContextRestored
    } else {
      this.state = "ok";
      this.rebuildScene();
    }
  }

  dispose(): void {
    if (this.state === "disposed") return;
    this.state = "disposed";
    this.cancelFrame();
    this.growClock.stop();
    this.clearSiteTimer();
    this.rig?.dispose();
    this.rig = null;
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.motionOff?.();
    this.motionOff = null;
    clearTimeout(this.airportWake);
    this.airportWakeAt = Infinity;
    this.endCrossFade();
    this.canvas?.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas?.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.disposeScene();
    this.restCache?.dispose();
    this.restCache = null;
    this.meter?.clear();
    this.meter = null;
    this.gl?.dispose();
    this.gl = null;
    this.handlers.clear();
    this.detailHandlers.clear();
  }

  /**
   * A picture of the city at a size of its own (the postcard): the drawing buffer takes the size of the picture for
   * one frame, then the window's size again, and the frame of the window is drawn at once, so the screen never shows
   * the picture or an empty canvas. Signs, arcs and the level of detail are sized for a window of `width / pixelRatio`
   * pixels; everything is drawn at the highest graphics level, and labels ignore the parts the window keeps clear.
   */
  capture(request: CaptureRequest): CaptureResult | null {
    const { gl, rig, index, canvas } = this;
    if (this.state !== "ok" || !gl || !rig || !index || !canvas || this.bench) return null;
    const context = gl.getContext();
    const limits = context.getParameter(context.MAX_VIEWPORT_DIMS) as Int32Array | number[] | null;
    const largest = Math.min(gl.capabilities.maxTextureSize, limits?.[0] ?? 4096, limits?.[1] ?? 4096);
    let width = Math.max(16, Math.round(request.width));
    let height = Math.max(16, Math.round(request.height));
    let scaled = false;
    if (width > largest || height > largest) {
      const f = largest / Math.max(width, height);
      width = Math.floor(width * f);
      height = Math.floor(height * f);
      scaled = true;
    }
    const ratio = request.pixelRatio && request.pixelRatio > 0 ? request.pixelRatio : Math.max(1, Math.max(width, height * (16 / 9)) / 1280);
    const pose = rig.pose();
    const keepOut = this.keepOut;
    const level = this.level;
    const draw = () => {
      const now = performance.now();
      rig.update(1 / 60);
      this.updateMatrices();
      this.viewDirty = true;
      this.labelsStale = true;
      this.daylight.update(now, gl);
      this.updateView(now, true);
      gl.render(this.scene, rig.camera);
    };
    try {
      this.keepOut = [];
      if (level !== 5) {
        this.level = 5;
        this.applyDetail();
      }
      gl.setPixelRatio(1);
      gl.setSize(width, height, false);
      // A card that cannot hold the whole buffer gives a smaller one: the picture is then that size.
      if (context.drawingBufferWidth < width || context.drawingBufferHeight < height) {
        const f = Math.min(context.drawingBufferWidth / width, context.drawingBufferHeight / height);
        width = Math.floor(width * f);
        height = Math.floor(height * f);
        scaled = true;
        gl.setSize(width, height, false);
      }
      this.viewport.set(width / ratio, height / ratio);
      rig.resize(width / ratio, height / ratio);
      if (request.view === "city") {
        const p = this.postcardPose(width / height);
        if (p) rig.jump(p.position, p.target);
      }
      draw();
      const out = document.createElement("canvas");
      out.width = width;
      out.height = height;
      out.getContext("2d")?.drawImage(canvas, 0, 0, width, height, 0, 0, width, height);
      return { canvas: out, scaled };
    } finally {
      this.keepOut = keepOut;
      if (this.level !== level) {
        this.level = level;
        this.applyDetail();
      }
      if (request.view === "city") rig.jump(...pose);
      this.resize();
      draw();
      this.dirty = false;
    }
  }

  /**
   * The whole land for a postcard: from the south, where the fronts of the buildings and their doors are, turned a
   * little so the streets run into the picture, and raised enough to look over the tall buildings. From above (the
   * map) the land as the map frames it.
   */
  private postcardPose(aspect: number): CameraPose | null {
    const { rig, index } = this;
    if (!rig || !index) return null;
    const view = { fovY: rig.camera.fov, aspect, azimuth: rig.map ? rig.azimuth : -0.38, minDistance: rig.minDistance, maxDistance: rig.maxDistance };
    if (rig.map) return mapFramePose(index, [], "land", view);
    // The cities, not the whole land: its free building land and the water around would take half the card.
    const { kind, nodeCount } = index.city;
    const cities: number[] = [];
    for (let i = 1; i < nodeCount; i++) if (kind[i] === NodeKind.City) cities.push(i);
    const box = boxOfNodes(index, cities);
    const south = poseForBox(box, "land", view, 0.92, undefined, 0.9);
    // A land much longer than wide on a wide card (or the other way round) is seen from the side, if the city comes
    // clearly larger that way; from the south the fronts face the camera, so the south wins a close call.
    const side = poseForBox(box, "land", { ...view, azimuth: view.azimuth - Math.PI / 2 }, 0.92, undefined, 0.9);
    return side.distance < south.distance * 0.9 ? side : south;
  }

  // --- extras for the development page -------------------------------------------------------------

  get lodPixels(): number {
    return this.lodPixelsOption ?? DETAIL[this.level].lodPixels;
  }

  /** Human-readable state of the WebGL context. */
  get contextState(): string {
    return this.state;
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
    const { rig, index } = this;
    if (!rig || !index || this.state !== "ok") return Promise.reject(new Error("benchmark: the renderer is not ready"));
    if (this.bench || !rig.enabled) return Promise.reject(new Error("benchmark: already running"));
    rig.interrupt("superseded");
    rig.enabled = false;
    rig.controls.enabled = false;
    if (options.mode === "sync") return this.benchmarkSync(options.frames ?? 240);
    return new Promise((resolve) => {
      const now = performance.now();
      this.meter?.clear();
      this.bench = { start: now, last: now, duration: (options.seconds ?? 8) * 1000, times: [[], []], costs: [[], []], info: [null, null], restore: rig.pose(), hidden: document.hidden, resolve };
      this.invalidate();
    });
  }

  // --- context ------------------------------------------------------------------------------------------

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault(); // allows the browser to restore the context
    if (this.state === "ok") this.state = "lost";
    this.cancelFrame();
    // The kept picture is gone with the context.
    this.restFrames.reset();
    this.restCache?.release();
  };

  private readonly onContextRestored = (): void => {
    if (this.state === "disposed" || (this.state === "suspended" && !this.resuming)) return;
    this.resuming = false;
    this.state = "ok";
    // The queries of the lost context are gone with it.
    if (this.gl) this.meter = new FrameMeter(this.gl.getContext() as WebGL2RenderingContext, this.meterForce);
    this.rebuildScene();
  };

  private readonly onVisibility = (): void => {
    if (!document.hidden) this.invalidate();
  };

  /**
   * The setting Motion changed, or the system did while the setting follows it: what stands and what moves is
   * decided anew with the next frame. Turned off, aircraft on their way stand at their stands at once.
   */
  private readonly onMotion = (): void => {
    this.traffic?.setStill(this.airportStill, performance.now());
    this.viewDirty = true;
    this.invalidate();
  };

  private planStats(): NonNullable<RendererStats["plan"]> {
    const p = this.planPic;
    const count = (look: number) => p?.ghosts.filter((g) => g.look === look).length ?? 0;
    return {
      shown: p !== null && this.picture === null,
      // The ghosts of buildings that make room are counted apart (`room`).
      arrivals: count(GhostLook.Arrives) + count(GhostLook.Estimate) + count(GhostLook.Blocked) - (p?.roomGhosts ?? 0),
      leaving: count(GhostLook.Leaves),
      estimates: count(GhostLook.Estimate) - (p?.roomGhosts ?? 0),
      conflicts: count(GhostLook.Blocked),
      gliding: this.planGlide !== null,
      boxes: p?.boxes.length ?? 0,
      marks: p?.marks.length ?? 0,
      labels: p?.labels.length ?? 0,
      omitted: p?.omitted ?? 0,
      room: p?.room ?? 0,
      arrows: p?.arrows?.length ?? 0,
    };
  }

  private siteStats(): ConstructionStats {
    const p = this.sitePic;
    const props = (kind: number) => p?.props.filter((x) => x.kind === kind).length ?? 0;
    return {
      sites: p?.sites ?? 0,
      scaffolds: p?.cages.filter((c) => c.style === 0).length ?? 0,
      barriers: p?.cages.filter((c) => c.style === 1).length ?? 0,
      cranes: props(0),
      excavators: props(1),
      signs: props(2),
      pits: props(3),
      workers: p?.workers.length ?? 0,
      summarised: p?.summaries.length ?? 0,
      open: this.siteLayer?.openSlots ?? 0,
      working: this.siteMotion.working,
      moving: this.siteMotion.moving,
      omitted: p?.omitted ?? 0,
    };
  }

  // --- scene --------------------------------------------------------------------------------------------

  private rebuildScene(): void {
    this.disposeScene();
    const { index, atlas, rig } = this;
    if (!index || !atlas || !rig) return;
    const colors = this.themeColors;
    this.sky = new SkyLayer(this.shared, colors);
    this.plates = new PlateLayer(index, this.shared, colors);
    this.decor = new DecorLayer(index, this.shared, colors);
    this.buildings = new BuildingLayer(index, this.shared, colors);
    this.life = new LifeLayer(index, this.shared, this.daylight.dusk, colors, this.land);
    this.furniture = new ParkFurnitureLayer(index, this.shared, colors);
    this.street = new StreetLayer(index, this.shared, colors, this.land?.ways ?? []);
    this.arcLayer = new ArcLayer(index, this.viewport, this.daylight.dusk);
    this.labels = new LabelLayer(index, atlas, this.daylight.dusk, this.daylight.night, colors);
    if (this.signMarks) this.labels.setMarks(this.signMarks);
    if (this.partGenerated) this.buildings.setPartGenerated(this.partGenerated);
    this.cutLayer = new CutawayLayer(index, this.shared, colors, (node) => this.buildings?.setOpen(node));
    this.scene.add(this.sky.mesh, this.plates.mesh, this.decor.mesh, this.buildings.group, this.life.group, this.furniture.group, this.street.group, this.cutLayer.mesh, this.arcLayer.mesh, this.labels.mesh);
    if (this.land) {
      this.landLayer = new LandscapeLayer(this.land, this.shared, colors);
      this.scene.add(this.landLayer.group);
    }
    const places = specialSceneOf(index.city);
    if (places.sites.length > 0) {
      this.special = new SpecialPlacesLayer(places, this.shared, colors);
      this.scene.add(this.special.group);
    }
    if (this.traffic) {
      this.airport = new AirportLayer(this.traffic.site, this.shared, colors);
      this.scene.add(this.airport.group);
      this.trafficVersion = this.trafficStanding = -1; // written anew with the next frame
    }
    this.dragLayer = new PreviewLayer(index, this.shared, colors);
    this.scene.add(this.dragLayer.group);
    this.siteLayer = new SiteLayer(index, this.shared, colors);
    const viewport = this.viewport;
    this.trailLayer = new TrailLayer(index, this.shared, { get value() { return viewport.y; } });
    this.scene.add(this.trailLayer.group);
    if (this.trail) this.trailLayer.set(this.trail, this.drawnStates);
    this.litLayer = new LitMarkLayer(index, this.shared, this.shared["uViewport"]!);
    this.scene.add(this.litLayer.mesh);
    this.pointerLayer = new PointerLayer(this.shared, this.shared["uViewport"]!);
    this.scene.add(this.pointerLayer.group);
    this.scene.add(this.siteLayer.group);
    settle(this.scene);
    if (this.sitePic) this.siteLayer.set(this.sitePic, performance.now(), false);
    if (this.shown || this.lensMarks.length > 0) this.dragLayer.set(this.shown, this.lensMarks, (node) => this.colorOfNode(node));
    this.applyAgentTags();
    this.applyDetail();
    if (this.states || this.dragHidden.length > 0) this.applyStates();
    this.applyPointer();
    if (this.colors) {
      this.buildings.setColors(this.colors, this.colorPalette ?? index.city.palette);
      this.plates.setColors(this.colors, this.colorPalette ?? index.city.palette);
    }
    if (this.growStarts) this.buildings.setGrowth(this.growStarts);
    this.applyFacades();
    this.arcLayer.hold(this.growClock.running);
    if (this.arcs.length > 0) this.arcLayer.set(this.arcs);
    this.applyCutaway(false);
    this.applyArcLabels();
    this.viewDirty = true;
    this.labelsStale = true;
    this.invalidate();
  }

  /**
   * Hands the node states to every layer that shows them: those of the lens, with the buildings hidden that a
   * preview of a drag shows elsewhere as ghosts. `force` writes them also when the lens set none (a preview ended).
   */
  private applyStates(force = false): void {
    const index = this.index;
    if (!index) return;
    let states = this.states;
    if (this.dragHidden.length > 0) {
      states = states ? states.slice() : new Uint8Array(index.city.nodeCount);
      for (const node of this.dragHidden) states[node] = states[node]! | NodeState.Hidden;
    } else if (!states && force) states = new Uint8Array(index.city.nodeCount);
    this.drawnStates = states;
    this.siteLayer?.setStates(states, this.openedNode);
    if (this.trail) this.trailLayer?.set(this.trail, states);
    this.litLayer?.set(states, (node) => this.colorOfNode(node));
    // A hidden node loses its mark, and gets it back when it shows again.
    this.applyPointer();
    if (!states) return;
    this.buildings?.setStates(states);
    this.plates?.setStates(states);
    this.decor?.setStates(states);
    this.life?.setStates(states);
    this.furniture?.setStates(states);
    this.street?.setStates(states);
    this.landLayer?.setStates(states);
    this.special?.setStates(states);
    if (this.labels) {
      // Selected buildings carry their name at any distance.
      const selected: number[] = [];
      for (let j = 0; j < index.buildingCount && selected.length < 24; j++) {
        const i = index.order[j]!;
        if (states[i]! & NodeState.Selected && !(states[i]! & NodeState.Hidden)) selected.push(i);
      }
      this.labels.setSelected(selected);
    }
  }

  private applyArcLabels(): void {
    const { index, labels } = this;
    if (!index || !labels) return;
    const valid = this.arcLabels.filter((l) => Number.isInteger(l.node) && l.node >= 0 && l.node < index.city.nodeCount);
    // The words of a preview come first: they are what the user asked to see, and few.
    // On a plate with a rim in the accent: they read on meadow, road and roof alike, by day and at night.
    const words = (this.shown?.labels ?? []).map((l) => ({ node: l.node, text: l.text, anchor: l.anchor, color: DRAG_COLORS.ink, colorNight: DRAG_COLORS.inkNight, plate: true }));
    // A label with a ground point (the signs of the gates at the edge of a city) stands just above it.
    const anchor = (l: ArcLabel): [number, number, number] => (l.at && Number.isFinite(l.at.x) && Number.isFinite(l.at.z) ? [l.at.x, GROUND_LABEL_LIFT, l.at.z] : arcAnchor(index, l.node));
    labels.setBadges([...words, ...valid.map((l) => ({ node: l.node, text: l.text, anchor: anchor(l), ...(l.color ? { color: l.color } : {}) }))]);
    this.labelsStale = true;
  }

  private disposeScene(): void {
    this.restFrames.reset();
    this.restCache?.release();
    this.clearOccluderOutline();
    this.occluder = -1;
    this.scene.clear();
    this.buildings?.dispose();
    this.plates?.dispose();
    this.labels?.dispose();
    this.arcLayer?.dispose();
    this.cutLayer?.dispose();
    this.sky?.dispose();
    this.decor?.dispose();
    this.life?.dispose();
    this.furniture?.dispose();
    this.street?.dispose();
    this.street = null;
    this.airport?.dispose();
    this.airport = null;
    this.dragLayer?.dispose();
    this.dragLayer = null;
    this.siteLayer?.dispose();
    this.siteLayer = null;
    this.trailLayer?.dispose();
    this.trailLayer = null;
    this.litLayer?.dispose();
    this.litLayer = null;
    this.pointerLayer?.dispose();
    this.pointerLayer = null;
    this.landLayer?.dispose();
    this.landLayer = null;
    this.special?.dispose();
    this.special = null;
    this.buildings = this.plates = this.labels = this.arcLayer = this.cutLayer = this.sky = this.decor = this.life = this.furniture = null;
  }

  private updateWorld(): void {
    const { index, rig } = this;
    if (!index || !rig) return;
    const [x, z, w, d] = [index.city.lot[0] ?? 0, index.city.lot[1] ?? 0, index.city.lot[2] ?? 1, index.city.lot[3] ?? 1];
    rig.setWorld(x, z, x + w, z + d, this.grid, index.city.bounds.maxHeight, [this.traffic?.site.bounds, this.land?.reach]);
    this.shared["uHeightRef"]!.value = Math.max(1, index.city.bounds.maxHeight);
    const extent = Math.max(100, w, d);
    this.shared["uFogNear"]!.value = extent * 1.5;
    this.shared["uFogFar"]!.value = extent * 5;
  }

  private resetCamera(azimuth = 0): void {
    const { index, rig } = this;
    if (!index || !rig) return;
    this.updateWorld();
    void rig.fly(this.poseFor([], "land", azimuth)!, false);
  }

  private resize(): void {
    const { canvas, gl, rig } = this;
    if (!canvas || !gl || !rig) return;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    gl.setPixelRatio(this.pixelRatio());
    gl.setSize(width, height, false);
    rig.resize(width, height);
    this.viewport.set(width, height);
    this.viewDirty = true;
    this.labelsStale = true;
    this.invalidate();
  }

  // --- frame loop ---------------------------------------------------------------------------------------

  /** Requests one frame. Nothing is drawn while nothing changes. */
  private invalidate(): void {
    this.dirty = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.raf === 0 && this.state === "ok") this.raf = requestAnimationFrame(this.tick);
  }

  private cancelFrame(): void {
    if (this.raf !== 0) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly tick = (now: number): void => {
    this.raf = 0;
    const { gl, rig } = this;
    if (this.state !== "ok" || !gl || !rig) return;
    const started = performance.now();
    // Real time between the frames of a running movement, also when the browser throttles them.
    // The first frame after a pause counts as one ordinary frame.
    const elapsed = now - this.lastTick;
    const dt = !this.wasMoving || elapsed <= 0 ? 1 / 60 : Math.min(0.5, elapsed / 1000);
    this.lastTick = now;
    this.pace = this.wasMoving && elapsed > 0 ? elapsed : undefined;
    // The automatic of the graphics levels measures while the camera moves, and a benchmark compares with it.
    const meter = (this.governor && rig.enabled) || this.bench ? this.meter : null;
    if (meter) {
      for (const cost of meter.collect(this.costs)) this.noteCost(cost, now);
      this.costs.length = 0;
    }

    if (this.bench) this.stepBenchmark(now);
    const growing = this.growClock.running;
    if (growing) {
      this.shared["uGrowTime"]!.value = this.growClock.seconds();
      this.dirty = true;
    }
    const moved = rig.update(dt);
    this.shared["uFlat"]!.value = rig.flatness;
    const settled = this.wasMoving && !moved; // first still frame after a movement
    this.wasMoving = moved;
    if (moved) this.viewDirty = true;
    // The camera came to rest: the moment for a change of the graphics level that the automatic found due, so
    // the picture does not jump in the middle of a movement. The frame of this moment is drawn anyway.
    if (settled && this.governor && !this.bench) {
      const next = this.governor.rest(now);
      if (next !== null) this.applyLevel(next);
    }
    // A change of the time of day, the light pulse on the arcs: both end by themselves after a moment.
    const fading = this.daylight.update(now, gl);
    // The opened building coming apart or closing ends by itself as well.
    const cutting = this.cutLayer?.update(now) ?? false;
    // People walk and cars drive while they are seen, at the calm rate of the workers; from far away, from above
    // and at dusk the clock of the figures stands and the frames stop.
    // Standing for good or not moves the cars to other places: a full frame, never the kept picture of before.
    if (this.life?.setStill(this.lifeStill())) this.dirty = true;
    const living = (this.life?.update(now, this.lifeMotion()) ?? false) && this.onScreen;
    // An aircraft of an agent on its way, or a light that comes on: real movement, and it ends by itself too.
    const flying = this.updateAirport(now);
    // People and cars leave at dusk and come back by day: while the light changes, what shows is chosen anew.
    if (fading || this.wasFading) this.viewDirty = true;
    this.wasFading = fading;
    // A ghost on its way to the place that settled ends by itself too.
    const gliding = this.updatePlanGlide(now);
    // Sites going up or coming down end by themselves; workers walk where they are seen, at a calm rate of frames.
    // They stand where motion is unwanted, at the lowest level, and during a benchmark.
    this.siteMotion = this.siteLayer?.update(now, !this.bench && this.level > 1 && !reducedMotion()) ?? { moving: false, working: false };
    const working = (this.siteMotion.working && this.onScreen) || living;
    const trailPulsing = this.mayPulse;
    const pinging = this.mayPing;
    const pulsing = trailPulsing || pinging;
    const animating = (this.arcLayer?.update(now) ?? false) || fading || cutting || flying || gliding || this.siteMotion.moving;
    if (!moved && !this.dirty && !this.viewDirty && !settled && !animating) {
      if (!working && !pulsing) return;
      if (working ? now - this.lastWorkFrame < WORK_FRAME_MS : now - this.pulseFrame < PULSE_FRAME_MS) {
        this.schedule();
        return;
      }
    }
    // Nothing but the clock of the figures changed since the last frame: it may come from the kept picture.
    const atRest = !moved && !this.dirty && !this.viewDirty && !settled && !animating && !growing && !this.bench;
    if (!this.onScreen && !this.bench) {
      // Off screen: keep the camera state current, skip the GPU work until the canvas is visible again.
      this.dirty = true;
      if (moved || growing) this.schedule();
      return;
    }

    const cameraChanged = this.viewDirty;
    if (this.viewDirty || this.labelsStale) this.updateView(now, !moved);
    const metered = meter !== null && (moved || this.bench !== null);
    if (metered) meter.begin();
    this.trailLayer?.setPulse(trailPulsing ? now : null);
    this.pointerLayer?.setPing(pinging ? pointerPing(now) : null);
    const drawStarted = pulsing ? performance.now() : 0;
    this.special?.beforeRender();
    this.street?.beforeRender();
    const buffer = gl.getDrawingBufferSize(this.bufferSize);
    const step = this.restFrames.next(atRest, restPixelsFit(buffer.x, buffer.y));
    let rest: RestCount | null = null;
    if (step === "full") gl.render(this.scene, rig.camera);
    else rest = (this.restCache ??= new RestCache(this.restShared)).render(gl, this.scene, rig.camera, step === "keep", [this.trailLayer?.group, this.pointerLayer?.group]);
    if (pulsing) {
      this.pulseFrame = now;
      // A city that is slow to draw keeps its footprints still: the pulse may never cost the frame rate.
      this.slowPulseFrames = performance.now() - drawStarted > PULSE_SLOW_MS ? this.slowPulseFrames + 1 : 0;
      // One more frame without the wave, so the footprint does not stand half way through it.
      if (this.slowPulseFrames >= PULSE_SLOW_FRAMES) queueMicrotask(() => this.invalidate());
    }
    if (metered) meter.drawn();
    this.frameCount++;
    this.drawCalls = rest?.calls ?? gl.info.render.calls;
    this.triangles = rest?.triangles ?? gl.info.render.triangles;
    this.frameTimes.push(performance.now());
    if (this.frameTimes.length > 240) this.frameTimes.shift();
    this.dirty = false;

    if (this.bench) this.recordBenchmark(now);
    if (cameraChanged) for (const handler of this.handlers) handler();
    if (metered) {
      const cost = meter.end(performance.now() - started, true, gl.info.render.calls);
      if (cost !== null) this.noteCost(cost, now);
    }
    if (working) this.lastWorkFrame = now;
    if (moved || this.bench || this.labelsStale || animating || growing || working || pulsing) this.schedule();
  };

  /** Camera-dependent work: clip planes, level of detail, labels. */
  private updateView(now: number, still: boolean): void {
    const { rig, index, canvas } = this;
    if (!rig || !index || !canvas) return;
    const camera = rig.camera;
    if (this.viewDirty) {
      const near = Math.min(25, Math.max(0.1, rig.controls.distance * 0.02));
      const far = Math.max(2000, rig.maxDistance * 3);
      if (Math.abs(near - camera.near) > camera.near * 0.05 || far !== camera.far) rig.setClip(near, far);
      this.updateMatrices();
      // On the map sizes on screen do not shrink with the distance; `sizeEye` accounts for that.
      const eye = this.sizeEye;
      const scale = rig.sizeEye(eye);
      this.lodCounts = selectLod(
        index,
        { planes: this.planes, eye, pixelsPerMetre: pixelsPerMetre(this.viewport.y || 1, camera.fov) * scale, lodPixels: this.lodPixels },
        this.lod,
        this.lodDetail,
        this.buildings?.forceNear,
        this.lodSize,
      );
      this.buildings?.applyLod(this.lod, this.lodSize);
      this.updateOccluder();
      // The sky only where it can be seen: looking down, the whole view is ground.
      if (this.sky) this.sky.mesh.visible = !rig.map && Math.asin(Math.max(-1, Math.min(1, camera.matrixWorld.elements[9]! * -1))) * -1 + (camera.fov * Math.PI) / 360 > -0.02;
      this.life?.applyView({ planes: this.planes, eye, pixelsPerMetre: pixelsPerMetre(this.viewport.y || 1, camera.fov) * scale });
      this.furniture?.applyView({ planes: this.planes, eye, pixelsPerMetre: pixelsPerMetre(this.viewport.y || 1, camera.fov) * scale });
      this.street?.applyView({ planes: this.planes, eye, pixelsPerMetre: pixelsPerMetre(this.viewport.y || 1, camera.fov) * scale });
      this.airport?.applyView(this.planes);
      this.landLayer?.applyView(this.planes);
      this.special?.applyView(this.planes);
      // Summarised districts open from close by; their buildings then show their facades.
      if (this.siteLayer?.applyView({ planes: this.planes, eye, pixelsPerMetre: pixelsPerMetre(this.viewport.y || 1, camera.fov) * scale })) this.applyFacades();
      this.viewDirty = false;
      this.labelsStale = true;
    }
    // Labels follow the camera on the GPU; choosing them anew is throttled while moving.
    if (this.labelsStale && this.labels && (still || now - this.lastLabels >= LABEL_INTERVAL_MS)) {
      const eye: Vec3 = [0, 0, 0];
      const scale = rig.sizeEye(eye);
      this.labels.layout(
        {
          viewProjection: this.viewProjection.elements,
          eye,
          width: this.viewport.x,
          height: this.viewport.y,
          pixelsPerMetre: pixelsPerMetre(this.viewport.y || 1, camera.fov) * scale,
          blocked: this.keepOut,
        },
        this.drawnStates,
        // Signs: where single buildings are drawn, and not for roofs hidden behind others. From above nothing hides.
        // At dusk a lens asks a question and names what answers it; signs on everything else would talk over it.
        this.daylight.asking ? null : { lod: this.lod, occlusionEye: rig.map ? null : [camera.position.x, camera.position.y, camera.position.z] },
        // The names of the selection and of a lens over roofs hidden behind a taller building: lifted.
        rig.map ? null : { eye: [camera.position.x, camera.position.y, camera.position.z], lod: this.lod },
      );
      this.lastLabels = now;
      this.labelsStale = false;
    }
  }

  private updateMatrices(): void {
    const camera = this.rig?.camera;
    if (!camera) return;
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustumPlanes(this.viewProjection.elements, this.planes);
    invert(this.viewProjection.elements, this.inverse);
  }

  private pickHit(ray: Ray, throughOutline = true) {
    return this.index ? pickRay(this.index, ray, { lod: this.lod, states: this.drawnStates, ignoreBuilding: throughOutline ? this.occluder : -1 }) : null;
  }

  private updateOccluder(): void {
    const { index, rig } = this;
    if (!index || !rig) return;
    const city = index.city;
    const candidate = rig.flatness === 0 && !rig.map && city.stage === "full" && rig.camera.position.y <= city.bounds.maxHeight + OCCLUDER_REACH
      ? this.pickHit(unprojectRay(this.inverse, 0, 0), false) : null;
    let next = -1;
    if (candidate?.surface === "building" && candidate.t <= OCCLUDER_REACH && candidate.node !== this.openedNode) {
      const lot = city.lot.subarray(candidate.node * 4, candidate.node * 4 + 4);
      const coverage = viewportCoverage(this.inverse, lot, city.height[candidate.node]!);
      if (outlineOccluder(candidate.t, coverage, candidate.node === this.occluder)) next = candidate.node;
    }
    if (next === this.occluder) return;
    this.occluder = next;
    this.buildings?.setOccluder(next, this.drawnStates);
    this.street?.setOccluder(next);
    this.clearOccluderOutline();
    if (next < 0) return;
    const i = next * 4;
    const x = city.lot[i]!, z = city.lot[i + 1]!, w = city.lot[i + 2]!, d = city.lot[i + 3]!;
    const height = city.height[next]!;
    const box = new BoxGeometry(w, height, d);
    const geometry = new EdgesGeometry(box);
    box.dispose();
    const material = new LineDashedMaterial({ color: 0xf6ad53, dashSize: 0.65, gapSize: 0.4, depthWrite: false });
    const line = new LineSegments(geometry, material);
    line.position.set(x + w / 2, height / 2, z + d / 2);
    line.computeLineDistances();
    this.scene.add(line);
    placeOnce(line);
    this.occluderOutline = line;
  }

  private clearOccluderOutline(): void {
    const line = this.occluderOutline;
    if (!line) return;
    line.removeFromParent();
    line.geometry.dispose();
    (line.material as LineDashedMaterial).dispose();
    this.occluderOutline = null;
  }

  // --- benchmark ------------------------------------------------------------------------------------------

  private stepBenchmark(now: number): void {
    if (this.bench) this.benchmarkPose(Math.min(1, (now - this.bench.start) / this.bench.duration));
  }

  /** Camera of the benchmark flight at progress p (0..1): first half overview circle, second half low pass. */
  private benchmarkPose(p: number): void {
    const { rig, index } = this;
    if (!rig || !index) return;
    const [x0, z0, w, d] = [index.city.lot[0] ?? 0, index.city.lot[1] ?? 0, index.city.lot[2] ?? 1, index.city.lot[3] ?? 1];
    const cx = x0 + w / 2;
    const cz = z0 + d / 2;
    const extent = Math.max(w, d);
    const angle = (p % 0.5) * 4 * Math.PI;
    if (p < 0.5) {
      rig.jump([cx + Math.cos(angle) * extent * 0.7, extent * 0.45, cz + Math.sin(angle) * extent * 0.7], [cx, 0, cz]);
    } else {
      const r = Math.max(8, extent * 0.15);
      const y = index.city.bounds.maxHeight * 0.4 + 6;
      rig.jump([cx + Math.cos(angle) * r, y, cz + Math.sin(angle) * r], [cx + Math.cos(angle + 0.5) * r * 1.6, 3, cz + Math.sin(angle + 0.5) * r * 1.6]);
    }
  }

  private recordBenchmark(now: number): void {
    const { bench, rig, index, canvas } = this;
    if (!bench || !rig || !index || !canvas) return;
    const p = (now - bench.start) / bench.duration;
    const phase = p < 0.5 ? 0 : 1;
    bench.times[phase].push(now - bench.last);
    bench.last = now;
    if (bench.times[phase].length === 5) {
      bench.info[phase] = { frames: 0, avgFps: 0, low1Fps: 0, drawCalls: this.drawCalls, triangles: this.triangles, lod: this.stats().lod };
    }
    if (p < 1) return;

    this.bench = null;
    const result = this.finishBenchmark("display", bench.times, bench.info, bench.restore, bench.hidden);
    if (this.meter) {
      result.meter = this.meter.mode;
      if (bench.costs[0].length > 0) result.overview.measuredMs = median(bench.costs[0]);
      if (bench.costs[1].length > 0) result.near.measuredMs = median(bench.costs[1]);
      this.meter.clear();
    }
    bench.resolve(result);
  }

  private async benchmarkSync(frames: number): Promise<BenchmarkResult> {
    const rig = this.rig!;
    const gl = this.gl!;
    const context = gl.getContext();
    const pixel = new Uint8Array(4);
    const restore = rig.pose();
    const hidden = document.hidden;
    const times: [number[], number[]] = [[], []];
    const info: [BenchmarkPhase | null, BenchmarkPhase | null] = [null, null];
    this.cancelFrame();
    for (let i = 0; i < frames && this.state === "ok"; i++) {
      const phase = i < frames / 2 ? 0 : 1;
      const t0 = performance.now();
      this.benchmarkPose(i / frames);
      rig.update(1 / 60);
      this.viewDirty = true;
      this.daylight.update(t0, gl); // sky and night colours, as every frame of the loop writes them
      this.updateView(t0, i % 6 === 0); // labels are chosen anew about every sixth frame, as at 60 FPS
      gl.render(this.scene, rig.camera);
      context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel); // wait for the GPU
      // What follows the camera in the window (mini map, anchor of the code panel) belongs to the cost of a frame.
      for (const handler of this.handlers) handler();
      times[phase].push(performance.now() - t0);
      this.drawCalls = gl.info.render.calls;
      this.triangles = gl.info.render.triangles;
      if (times[phase].length === 5) info[phase] = { frames: 0, avgFps: 0, low1Fps: 0, drawCalls: this.drawCalls, triangles: this.triangles, lod: this.stats().lod };
      if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 0)); // keep the page responsive
    }
    return this.finishBenchmark("sync", times, info, restore, hidden);
  }

  private finishBenchmark(
    mode: "display" | "sync",
    times: [number[], number[]],
    info: [BenchmarkPhase | null, BenchmarkPhase | null],
    restore: [Vec3, Vec3],
    hidden: boolean,
  ): BenchmarkResult {
    const summary = (phase: 0 | 1): BenchmarkPhase => {
      const sorted = times[phase].slice(1).sort((a, b) => a - b);
      const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
      const worst = sorted[Math.floor(sorted.length * 0.99)] ?? avg;
      const base = info[phase] ?? { frames: 0, avgFps: 0, low1Fps: 0, drawCalls: 0, triangles: 0, lod: "" };
      return { ...base, frames: sorted.length, avgFps: avg > 0 ? 1000 / avg : 0, low1Fps: worst > 0 ? 1000 / worst : 0 };
    };
    const { rig, index, canvas } = this;
    if (rig) {
      rig.enabled = true;
      rig.controls.enabled = true;
      rig.jump(...restore);
      // The map was switched while the benchmark held the camera.
      if (rig.map !== this.mapOn) rig.setMap(this.mapOn, false);
    }
    this.viewDirty = true;
    this.invalidate();
    return {
      mode,
      buildings: index?.buildingCount ?? 0,
      tiles: index?.tileCount ?? 0,
      canvas: canvas ? `${canvas.width}×${canvas.height}` : "",
      buildMs: this.buildMs,
      overview: summary(0),
      near: summary(1),
      hidden: hidden || document.hidden,
      gpu: this.gpuName,
    };
  }
}

function readGpuName(gl: WebGLRenderer): string {
  try {
    const context = gl.getContext();
    const info = context.getExtension("WEBGL_debug_renderer_info");
    const name = info ? (context.getParameter(info.UNMASKED_RENDERER_WEBGL) as string) : (context.getParameter(context.RENDERER) as string);
    return name || "WebGL 2";
  } catch {
    return "WebGL 2";
  }
}

/** Frames of a pulse of the agent's trail per 50 ms at most (20 a second). */
const PULSE_FRAME_MS = 50;
/** A view that changes at once where motion is reduced: the picture of before fades out over this time. */
export const CROSS_FADE_MS = 320;
/** A pulse stops after this many frames in a row whose drawing took more than this, and in a city this large. */
const PULSE_SLOW_MS = 10;
const PULSE_SLOW_FRAMES = 3;
const PULSE_MAX_TRIANGLES = 2_500_000;
