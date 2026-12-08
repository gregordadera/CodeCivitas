/**
 * The state of the 3D city that more than one of its parts reads or sets: the options, the WebGL context and the
 * camera, the city and its index, what a lens set, the layers, previews and marks, and the flags of the frame loop.
 * What one part alone uses lives in that part. The renderer (`../renderer.ts`) makes one and hands it to every part.
 */

import { Matrix4, Vector2, Vector4, type WebGLRenderer } from "three";
import type { AirportTraffic, AgentCall, AgentPresence } from "../../airport.js";
import type { CityIndex } from "../../city-index.js";
import type { CollisionGrid } from "../../collision.js";
import type { Cutaway } from "../../cutaway.js";
import { DEFAULT_DETAIL, DetailGovernor, isDetailLevel, type DetailLevel, type DetailSetting } from "../../detail.js";
import type { LandScene } from "../../land-scene.js";
import type { DragPicture, GroundLot } from "../../lots.js";
import type { PlanPicture, PlanPreview } from "../../plan.js";
import type { PreviewMark, PreviewPicture } from "../../preview.js";
import type { ConstructionSites, SitePicture } from "../../construction.js";
import { GROWN, GrowthClock } from "../../growth.js";
import type { LodCounts } from "../../lod.js";
import type { Vec3 } from "../../math.js";
import type { ArcLabel, DragPreviewState, RenderArc } from "../../types.js";
import type { SignMark } from "../../labels-layout.js";
import type { AirportLayer } from "../airport.js";
import type { ArcLayer } from "../arcs.js";
import { DaylightState, daylightUniforms } from "../dusk.js";
import type { BuildingLayer, SharedUniforms } from "../buildings.js";
import type { CameraRig } from "../camera-rig.js";
import type { CutawayLayer } from "../cutaway.js";
import type { SiteLayer, SiteMotion } from "../construction.js";
import { RestFrames } from "../../rest-frame.js";
import type { RestCache } from "../rest-cache.js";
import { restUniforms } from "../rest-shaders.js";
import { stillScene } from "../still-scene.js";
import type { TrailLayer } from "../trail.js";
import type { LitMarkLayer } from "../lit-marks.js";
import { type PointerLayer, pointerUniforms } from "../pointer-mark.js";
import type { TrailPicture } from "../../trail.js";
import type { PreviewLayer } from "../drag.js";
import type { FrameMeter, MeterMode } from "../frame-meter.js";
import type { GlyphAtlas } from "../glyph-atlas.js";
import type { DecorLayer, SkyLayer } from "../ground.js";
import type { LabelLayer } from "../labels.js";
import type { LandscapeLayer } from "../landscape.js";
import type { LifeLayer } from "../life.js";
import type { ParkFurnitureLayer } from "../park-furniture.js";
import type { PlateLayer } from "../plates.js";
import type { SpecialPlacesLayer } from "../special-places.js";
import type { StreetLayer } from "../street-furniture.js";
import { rgb, THEME, ThemeColors } from "../theme.js";
import type { ThreeCityRendererOptions, ContextState, Benchmark } from "./common.js";

/** What the renderer and its parts share. */
export class RendererState {
  readonly lodPixelsOption: number | null;
  readonly maxPixelRatio: number;
  readonly antialias: boolean;
  /** Graphics level: what was chosen, the level in force, and the automatic while `auto` is chosen. */
  detailSetting: DetailSetting;
  level: DetailLevel;
  governor: DetailGovernor | null = null;
  /** Measures what a frame costs, for the automatic. */
  meter: FrameMeter | null = null;
  meterForce: MeterMode | undefined;
  /** Milliseconds since the frame before this one, while a movement runs; else undefined. */
  pace: number | undefined;
  readonly costs: number[] = [];
  readonly detailHandlers = new Set<() => void>();

  state: ContextState = "unmounted";
  canvas: HTMLCanvasElement | null = null;
  gl: WebGLRenderer | null = null;
  rig: CameraRig | null = null;
  /** Nothing in it is placed by a transform, so it is not walked before every frame (`still-scene.ts`). */
  readonly scene = stillScene();
  occluder = -1;
  atlas: GlyphAtlas | null = null;
  onScreen = true;
  gpuName = "WebGL 2";

  index: CityIndex | null = null;
  grid: CollisionGrid | null = null;
  states: Uint8Array | null = null;
  colors: Uint16Array | null = null;
  colorPalette: string[] | undefined;
  arcs: ReadonlyArray<RenderArc> = [];
  arcLabels: ReadonlyArray<ArcLabel> = [];
  /** Panels of the window over the canvas (mini map, filter bar): labels keep clear of them. */
  keepOut: { x: number; y: number; width: number; height: number }[] = [];
  /** The opened building as the caller set it; on the map from above it is kept but shown closed. */
  cut: Cutaway | null = null;
  lod = new Uint8Array(0);
  lodDetail = new Uint8Array(0);
  /** Size of the mean building of each tile on screen, in pixels. */
  lodSize = new Float32Array(0);
  lodCounts: LodCounts = { near: 0, far: 0, culled: 0 };

  buildings: BuildingLayer | null = null;
  plates: PlateLayer | null = null;
  labels: LabelLayer | null = null;
  arcLayer: ArcLayer | null = null;
  cutLayer: CutawayLayer | null = null;
  sky: SkyLayer | null = null;
  decor: DecorLayer | null = null;
  life: LifeLayer | null = null;
  furniture: ParkFurnitureLayer | null = null;
  /** What the streets carry from close by (`street-detail.ts`): zebra crossings, lamps, benches, bushes, flower boxes. */
  street: StreetLayer | null = null;
  /**
   * The airport in the land beyond the land: the agents as last set, where their aircraft are (kept across a
   * rebuild of the scene, so a restored context shows the same), and the layer that draws it.
   */
  agents: readonly AgentPresence[] = [];
  agentCalls: readonly AgentCall[] = [];
  /** Wakes the renderer when the airport changes although nothing moves until then (`AirportTraffic.wakeAt`). */
  airportWake: ReturnType<typeof setTimeout> | undefined;
  airportWakeAt = Infinity;
  traffic: AirportTraffic | null = null;
  airport: AirportLayer | null = null;
  trafficVersion = -1;
  trafficStanding = -1;
  /**
   * The landscape between the cities and the land abroad (`land-scene.ts`): what the package says about them, and
   * the layer that draws it. Null for a package that carries neither.
   */
  land: LandScene | null = null;
  landLayer: LandscapeLayer | null = null;
  /** The special places of the city (`special-places.ts`): sports field, circus, market, university, lighthouse. */
  special: SpecialPlacesLayer | null = null;
  /**
   * The preview of a drag in the build mode (`dragPreview`): what was asked for, the picture that follows from it
   * (`lots.ts`), the layer that draws it, and the buildings the picture shows elsewhere as ghosts. `drawnStates`
   * are the states of the lens with those buildings hidden; picking keeps asking the states of the lens.
   */
  drag: { node: number; x: number; z: number; state: DragPreviewState; lots: ReadonlyArray<GroundLot> | undefined } | null = null;
  picture: DragPicture | null = null;
  dragLayer: PreviewLayer | null = null;
  dragHidden: readonly number[] = [];
  /**
   * The preview of a proposal (`planPreview`) and the frames a lens put on lots (`setLotMarks`). They are drawn by
   * the layer of the drag: `shown` is the one picture on screen, that of a drag while one runs, else that of the plan.
   */
  plan: PlanPreview | null = null;
  planPic: PlanPicture | null = null;
  /** A ghost on its way to the place that settled: the plan it comes from, and when it set off. */
  planGlide: { from: PlanPreview; t0: number } | null = null;
  lensMarks: PreviewMark[] = [];
  shown: PreviewPicture | null = null;
  drawnStates: Uint8Array | null = null;
  /** Pointer input does not move the camera (`holdCamera`); kept here so that it holds before the canvas is mounted. */
  cameraHeld = false;
  /**
   * Buildings under construction (`setConstruction`): the sites as last set, their picture at the time it was made,
   * the layer that draws it, and the timer for the next change by itself (a course of a facade, workers that go).
   */
  sites: ConstructionSites | null = null;
  sitePic: SitePicture | null = null;
  siteLayer: SiteLayer | null = null;
  siteMotion: SiteMotion = { moving: false, working: false };
  /**
   * The agent's trail (`setTrail`, `trail.ts`). A fresh footprint pulses at a calm rate while the frame costs little;
   * where drawing the city costs much, the footprint stands still.
   */
  trail: TrailPicture | null = null;
  trailLayer: TrailLayer | null = null;
  slowPulseFrames = 0;
  /** The marks over the few buildings a lens lights (`lit-marks.ts`): found from the overview, gone from close by. */
  litLayer: LitMarkLayer | null = null;
  /** The node another part of the window points at (`setPointer`), as asked; the layer shows it unless it is hidden. */
  pointerNode: number | null = null;
  pointerLayer: PointerLayer | null = null;

  readonly viewport = new Vector2(1, 1);
  /** What the moving figures read in a frame drawn from the kept picture of the city at rest (`rest-cache.ts`). */
  readonly restShared = restUniforms();
  readonly shared: SharedUniforms = {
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
  readonly themeColors = new ThemeColors();
  readonly daylight = new DaylightState(this.shared, this.themeColors);
  /** Build-up: start delays per node while buildings rise, and the clock that drives the shader. */
  growStarts: Float32Array | null = null;
  /** While the buildings of a build-up sink first (`grow` with `sinkSeconds`): for how long, and the starts they rise by after it. */
  growSink: { seconds: number; starts: Float32Array } | null = null;
  readonly growClock: GrowthClock;
  readonly viewProjection = new Matrix4();
  /** Map from above on or off; kept here so that it holds before the canvas is mounted. */
  mapOn = false;
  /** Scratch: the eye for estimates of sizes on screen (`CameraRig.sizeEye`). */
  readonly sizeEye: Vec3 = [0, 0, 0];
  readonly planes = new Float64Array(24);
  readonly inverse = new Float64Array(16);
  dirty = false;
  viewDirty = true;
  /**
   * The kept picture of the city at rest, and the decision when a frame is drawn from it (`rest-frame.ts`): while
   * only people and cars move, a frame is that picture plus the figures, not the whole city again.
   */
  restCache: RestCache | null = null;
  readonly restFrames = new RestFrames();
  labelsStale = true;
  frameTimes: number[] = [];
  drawCalls = 0;
  triangles = 0;
  bench: Benchmark | null = null;
  readonly handlers = new Set<() => void>();

  /** Marks after the names on the signs, kept for a city laid out again with the same nodes. */
  signMarks: ReadonlyMap<number, SignMark> | null = null;

  /** Buildings with part generated code: panels on their top storey. */
  partGenerated: ReadonlySet<number> | null = null;

  constructor(options: ThreeCityRendererOptions, endGrowth: () => void) {
    this.lodPixelsOption = options.lodPixels ?? null;
    this.maxPixelRatio = options.maxPixelRatio ?? Infinity;
    this.antialias = options.antialias ?? true;
    const setting = options.detail ?? DEFAULT_DETAIL;
    this.detailSetting = setting === "auto" || isDetailLevel(setting) ? setting : DEFAULT_DETAIL;
    this.level = this.detailSetting === "auto" ? (isDetailLevel(options.autoLevel) ? options.autoLevel : DEFAULT_DETAIL) : this.detailSetting;
    if (this.detailSetting === "auto") this.governor = new DetailGovernor(this.level);
    this.growClock = new GrowthClock(endGrowth);
  }
}
