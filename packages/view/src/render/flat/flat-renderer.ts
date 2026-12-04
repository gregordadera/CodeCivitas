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
 */

import { Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import {
  AIRPORT,
  AirportTraffic,
  airportSite,
  pickAircraft,
  sameSite,
  Surface,
  type AgentCall,
  type AgentPresence,
  type AircraftPose,
} from "../airport.js";
import { buildCityIndex, tileOfInstance, type CityIndex } from "../city-index.js";
import type { Cutaway } from "../cutaway.js";
import type { DetailLevel, DetailSetting } from "../detail.js";
import { Drive, type DriveInput } from "../drive.js";
import {
  ancestorAtLevel,
  boxOfNodes,
  defaultDistance,
  fitsFree,
  frameInsets,
  freeArea,
  shareInFree,
  type CoverRect,
  type FrameInsets,
  type ScreenRect,
} from "../framing.js";
import type { GroundView } from "../ground-view.js";
import { onMotionChange, reducedMotion } from "../motion-pref.js";
import { buildLandScene, groundFeature, type LandFeature, type LandScene } from "../land-scene.js";
import { BOARD_RADIUS_PX, SHADOW_DROP_PX, SHADOW_REACH_PX } from "../label-frame.js";
import {
  LABEL_LINE_HEIGHT,
  LABEL_STYLES,
  labelCandidates,
  LabelKind,
  placeLabels,
  PLATE_PAD_X,
  PLATE_PAD_Y,
  selectedCandidates,
  signCandidates,
  signText,
  SITE_LABEL_STYLES,
  tallSpires,
  type LabelCandidate,
  type LabelView,
  type SignMark,
  type Spire,
} from "../labels-layout.js";
import { dragPicture, lotHit, MarkStyle, type DragPicture, type GroundLot } from "../lots.js";
import { TileLod } from "../lod.js";
import type { Ray } from "../math.js";
import { pickRay } from "../pick.js";
import { carParkAt } from "../car-parks.js";
import { greensOf } from "../greens.js";
import { specialAt, specialSceneOf } from "../special-places.js";
import { planPicture, samePlan, type PlanPicture, type PlanPreview } from "../plan.js";
import {
  BoxLook,
  DRAG_COLORS,
  GhostLook,
  lotMarks,
  pictureOfDrag,
  type PreviewMark,
  type PreviewPicture,
} from "../preview.js";
import {
  CageStyle,
  OPEN_FROM_PX,
  PropKind,
  SITE_COLORS,
  sitePicture,
  type ConstructionSites,
  type SitePicture,
} from "../construction.js";
import { trailPulses, type TrailPicture } from "../trail.js";
import { glowSprite, paintTrail } from "./flat-trail.js";
import { paintPointer } from "./flat-pointer.js";
import { pointerPing, pointerTarget, samePointer, type PointerTarget } from "../pointer-mark.js";
import { growthSeconds } from "../growth.js";
import { AGENT_COLOR, townColor, townRgb } from "../town-colors.js";
import {
  NodeState,
  type ArcLabel,
  type CaptureRequest,
  type CaptureResult,
  type CityRenderer,
  type ConstructionStats,
  type Daylight,
  type DragPreviewState,
  type FrameRequest,
  type LotHit,
  type LotMark,
  type OrbitEnd,
  type RenderArc,
  type AgentCallsHit,
  type RendererStats,
} from "../types.js";
import { THEME, type ThemeColor } from "../theme-data.js";
import {
  arcChunk,
  arcLayerSize,
  arcLayerState,
  arcLayerWanted,
  arcSliceMs,
  arcSlicePart,
  ARC_CURVE_MS,
  ARC_FINE_MS,
  ARC_LAYER_LEAD,
  ARC_LEAD_MS,
  ARC_LAYER_MARGIN,
  ARC_LAYER_PAINT_MS,
  ARC_LAYER_ZOOM_MARGIN,
  draftWidth,
  thinRunWidth,
  type ArcLayerSize,
} from "./flat-arc-layer.js";
import { arcLabelPoint, fineArcCount, flatArcs, isThinRun, sameFlatArcs, type FlatArc } from "./flat-arcs.js";
import {
  coveringAim,
  FlatCamera,
  flatFlight,
  flightMs,
  poseEquals,
  snapshotSize,
  snapshotSpans,
  snapshotTransform,
  snapshotWorn,
  type FlatFlight,
  type FlatPose,
  type FlatSnapshot,
} from "./flat-camera.js";
import {
  flatLabelPaint,
  flatLight,
  INK_OF_KIND,
  labelInk,
  landColor,
  outsideColor,
  patternInk,
  plateColor,
  selectionHalo,
  selectionInk,
  type FlatLight,
} from "./flat-paint.js";
import { sliceChunk, WORLD_LEAD, WORLD_PAINT_MS, WORLD_PATH_MS, WORLD_TILE_MS, worldSliceMs } from "./flat-slice.js";
import {
  changedTiles,
  groundPicture,
  groundScale,
  flatSpireKeepOut,
  LIT_MIN_PX,
  litMinPx,
  litRects,
  PaletteCache,
  platesChanged,
  spireMark,
  tilePicture,
  tilesInView,
  type GroundPicture,
  type TilePicture,
} from "./flat-scene.js";
import { spireOf } from "../building-shape.js";

export interface FlatCityRendererOptions {
  /** Why the map is shown instead of the 3D city, in a few words; `stats().gpu` names it. */
  reason?: string;
}

const FONT = 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
/** A change of the time of day fades over this long, as in the city. */
const FADE_MS = 260;
/** The wheel: how much one pixel of scrolling zooms, and how fast the view follows. */
const WHEEL_ZOOM = 0.0018;
const ZOOM_EASE_MS = 70;
/** A press must move this far before it moves the map, so a click does not nudge it. */
const PAN_SLOP_PX = 3;
/** Gliding out after a fling: the speed halves in about this long. */
const GLIDE_HALF_MS = 110;
/** Cities and districts count as "in view" from this size on screen (CSS pixels), as in the city. */
const IN_VIEW_MIN_PX = 24;
/** A building shows its pattern (hatching, dots) from this size on screen; smaller, its colour speaks alone. */
const PATTERN_MIN_PX = 5;
/** A landmark shows its gold mark from this size on screen. */
const LANDMARK_MIN_PX = 7;
/**
 * Ground and buildings that take longer than this to paint (milliseconds, with the pixels set) are painted into a
 * picture that the moving map shifts and scales (`FlatSnapshot`); below, every frame paints them anew. A large city at
 * its overview takes 30 to 80 ms without a graphics card, a quarter of it 5 to 10. A frame has 16 ms, and names, frames
 * and arcs want their share of it.
 */
const SNAPSHOT_FROM_MS = 9;
/** Back to painting every frame below this cost, so the map does not flip between the two at the threshold. */
const SNAPSHOT_UNTIL_MS = 5.5;
/** The map rests when it has not moved for this long: then its pictures are painted sharp at the pose. */
const SNAPSHOT_SETTLE_MS = 140;
/** A pulse of the agent's trail draws a frame this often, only while a frame of the map takes less than this. */
const PULSE_FRAME_MS = 50;
const PULSE_FROM_MS = 8;
/** Grounds kept beside the one in use (`groundScale`: one per doubling of the scale). */
const GROUNDS_KEPT = 5;
/** The map is seen from above: no board stands on legs there. */
const noLegs = (styles: typeof LABEL_STYLES): typeof LABEL_STYLES => Object.fromEntries(Object.entries(styles).map(([kind, style]) => [kind, { ...style, legs: 0 }])) as typeof LABEL_STYLES;
const FLAT_STYLES = noLegs(LABEL_STYLES);
const FLAT_SITE_STYLES = noLegs(SITE_LABEL_STYLES);
const SIGN_SHADOW = townRgb(THEME.signShadow);

interface TileCache {
  picture: TilePicture;
  paths: { color: string; path: Path2D }[];
  hatch: Path2D | null;
  dots: Path2D | null;
  /** The lit buildings at their least size (`litRects`), for one scale in steps of two and that least size. */
  lit: { scale: number; minPx: number; paths: { color: string; path: Path2D }[] } | null;
}

interface GroundCache {
  key: string;
  picture: GroundPicture;
  paths: { color: string; path: Path2D }[];
}

interface Snapshot extends FlatSnapshot {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  ratio: number;
  version: number;
}

/** Where a painting of ground and buildings stands (`paintWorldOn`). */
interface WorldPass {
  ctx: CanvasRenderingContext2D;
  camera: FlatCamera;
  ratio: number;
  capture: boolean;
  /** The tiles in view of the camera, set with the ground. */
  visible: Uint8Array;
  /** What comes next: `WORLD_LAND`, the ground from `path` on, the buildings from `tile` on, what stands on them, nothing. */
  stage: number;
  ground: GroundCache | null;
  path: number;
  tile: number;
  /** Tiles painted so far and what they took; what all of it took so far: milliseconds with the pixels set. */
  painted: number;
  tilesMs: number;
  ms: number;
}
const WORLD_LAND = 0;
const WORLD_GROUND = 1;
const WORLD_TILES = 2;
const WORLD_TOP = 3;
const WORLD_DONE = 4;

/** A picture of ground and buildings that is being painted behind the one on screen. */
interface SnapshotPass {
  snap: Snapshot;
  pass: WorldPass;
  /** When its first part was painted (`performance.now()`). */
  started: number;
}

/**
 * Whether a picture shown at `scale` pixels of the screen per pixel of its own is smoothed. Shrunk, yes: without, thin
 * lines break up. Enlarged, no: its pixels are repeated, which costs a quarter of the time without a graphics card
 * (1 instead of 4 ms for a screen), and the next picture is on its way.
 */
function smoothScaled(scale: number): boolean {
  return scale < 1;
}

/** A canvas of no size gives its memory back at once. */
function releaseCanvas(canvas: HTMLCanvasElement): null {
  canvas.width = 0;
  canvas.height = 0;
  return null;
}

/** The arcs as a picture with a margin around the screen (`flat-arc-layer.ts`). */
interface ArcPicture extends FlatSnapshot {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Pixels of the picture per CSS pixel. */
  ratio: number;
  /** The arcs it shows (`arcVersion`). */
  version: number;
  /** Curves stroked so far: all of them when it is finished. */
  next: number;
  /** What stroking them took so far, milliseconds with the pixels set. */
  ms: number;
  /** The part of that spent on the fine arcs, which come first (`arcSlicePart`). */
  fineMs: number;
  /** When its first stroke was made (`performance.now()`). */
  started: number;
  /** Painted while the scale changed, to be replaced soon: a small margin, and a draft among very many arcs. */
  passing: boolean;
  /** Width of every stroke of a draft, CSS pixels; 0: the arcs as they are. */
  draft: number;
}

interface Flight {
  flight: FlatFlight;
  start: number;
  ms: number;
  resolve: () => void;
  reject: (error: Error) => void;
}

type State = "unmounted" | "ok" | "suspended" | "disposed";

function rectPath(rects: readonly number[]): Path2D {
  const p = new Path2D();
  for (let k = 0; k + 3 < rects.length; k += 4) p.rect(rects[k]!, rects[k + 1]!, rects[k + 2]!, rects[k + 3]!);
  return p;
}

/**
 * Strokes the curves `from` to `to` (without `to`) in CSS pixels: a point of the ground lies at scale · x + ox,
 * scale · z + oy. `thin` is the width of the fine arcs among very many (`thinRunWidth`), 0 for the width they have.
 * `draft` > 0: every arc in one stroke of that width (`draftWidth`).
 */
function strokeArcs(ctx: CanvasRenderingContext2D, curves: ReadonlyArray<FlatArc>, from: number, to: number, scale: number, ox: number, oy: number, thin: number, draft = 0): void {
  ctx.lineCap = "round";
  let color = "";
  let alpha = -1;
  let pattern = "";
  for (let i = from; i < to; i++) {
    const c = curves[i]!;
    if (c.color !== color) ctx.strokeStyle = color = c.color;
    if (c.opacity !== alpha) ctx.globalAlpha = alpha = c.opacity;
    if (c.pattern !== pattern) {
      pattern = c.pattern;
      ctx.setLineDash(pattern === "dashed" ? [7, 5] : pattern === "dotted" ? [0.1, 5] : []);
    }
    // The arc narrows towards what it points at: strokes of falling width. A dashed arc is few strokes, so its
    // dashes run on. The dots of a dotted one are as wide as its line and keep it.
    const { points, runs } = c;
    if (draft > 0 && pattern !== "dotted") {
      ctx.lineWidth = draft;
      ctx.beginPath();
      ctx.moveTo(points[0]! * scale + ox, points[1]! * scale + oy);
      for (let k = 2; k < points.length; k += 2) ctx.lineTo(points[k]! * scale + ox, points[k + 1]! * scale + oy);
      ctx.stroke();
      continue;
    }
    const thinned = thin > 0 && c.fine && pattern !== "dotted";
    for (let r = 0; r < runs.length; r += 3) {
      const first = runs[r]!;
      const last = runs[r + 1]!;
      const width = runs[r + 2]!;
      ctx.lineWidth = thinned && isThinRun(width) ? thin : width;
      ctx.beginPath();
      ctx.moveTo(points[first * 2]! * scale + ox, points[first * 2 + 1]! * scale + oy);
      for (let k = first + 1; k <= last; k++) ctx.lineTo(points[k * 2]! * scale + ox, points[k * 2 + 1]! * scale + oy);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
}

const css = (c: readonly number[], alpha = 1) => `rgba(${Math.round(c[0]!)},${Math.round(c[1]!)},${Math.round(c[2]!)},${alpha})`;

export class FlatCityRenderer implements CityRenderer {
  /** Frames drawn since the renderer was created; an idle view does not count up. */
  frameCount = 0;
  /** Time of the last build (index, ground and buildings) in milliseconds. */
  buildMs = 0;
  /** Time the last frame took to draw, in milliseconds. */
  lastFrameMs = 0;
  readonly reason: string;

  private state: State = "unmounted";
  private input: HTMLCanvasElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private ratio = 1;
  private readonly camera = new FlatCamera();
  private resizeObserver: ResizeObserver | null = null;
  private placed = { left: -1, top: -1, width: -1, height: -1 };

  private index: CityIndex | null = null;
  private land: LandScene | null = null;
  private states: Uint8Array | null = null;
  /** States as drawn: those of the lens with the buildings a preview shows elsewhere hidden. */
  private drawnStates: Uint8Array | null = null;
  /** The least size of a lit building for the states drawn (`litMinPx`). */
  private litMin = LIT_MIN_PX;
  private colors: Uint16Array | null = null;
  private palette: string[] | undefined;
  private arcs: ReadonlyArray<RenderArc> = [];
  private arcLabels: ReadonlyArray<ArcLabel> = [];
  private curves: FlatArc[] = [];
  /** How many of them are fine lines: among very many arcs all but the leading ones (`leadingArcs`). */
  private fineArcs = 0;
  /** Counts up whenever the arcs look different, so a picture of them is painted anew. */
  private arcVersion = 0;
  /** The arcs are shown as a picture while stroking them costs too much for every frame (`flat-arc-layer.ts`). */
  private arcLayerOn = false;
  /** What stroking the arcs on the screen cost the last time, milliseconds with the pixels set, and for which arcs. */
  private arcsMs = 0;
  private arcsMeasured = -1;
  /** What one curve cost then: the guess for arcs not measured yet. */
  private arcCurveMs = ARC_CURVE_MS;
  /** The same for the two kinds among very many arcs, from the last picture that was no draft (`arcSlicePart`). */
  private arcFineMs = ARC_FINE_MS;
  private arcLeadMs = ARC_LEAD_MS;
  /** How long the last picture of the arcs took from its first stroke to its last, over several frames. */
  private arcPaintMs = ARC_LAYER_PAINT_MS;
  /** The picture on screen, the one being painted behind it, and a canvas for the next. */
  private arcFront: ArcPicture | null = null;
  private arcBack: ArcPicture | null = null;
  private arcSpare: HTMLCanvasElement | null = null;
  private keepOut: { x: number; y: number; width: number; height: number }[] = [];
  /** What the window lays over the canvas, asked for at each framing. */
  private frameCover: (() => readonly CoverRect[]) | null = null;
  private daylight: Daylight = "day";
  private light: FlatLight = { night: false, dusk: false };
  private cut: Cutaway | null = null;
  private mapOn = true;
  private held = false;

  private ground: GroundCache | null = null;
  /** The grounds of the scales shown before this one: a zoom there and back builds each of them once. */
  private groundKept: GroundCache[] = [];
  private groundVersion = 0;
  /** Counts up whenever ground or buildings look different, so a picture of them is painted anew. */
  private worldVersion = 0;
  /** Ground and buildings as a picture, while they cost too much to paint in every frame of a moving map. */
  private snapshot: Snapshot | null = null;
  private snapshotOn = false;
  /** The next picture, painted behind the one on screen, and a canvas for the one after. */
  private snapshotBack: SnapshotPass | null = null;
  private snapshotSpare: HTMLCanvasElement | null = null;
  /** What painting ground and buildings cost the last time, milliseconds with the pixels set. */
  private worldMs = 0;
  /** What they took of the frame being drawn: painting them, or painting on at their picture. */
  private worldFrameMs = 0;
  /** What a tile of buildings cost in the last picture, and how long that picture took from its first part to its last. */
  private worldTileMs = WORLD_TILE_MS;
  private worldPathMs = WORLD_PATH_MS;
  private worldPaintMs = WORLD_PAINT_MS;
  private drawnPose: FlatPose | null = null;
  /** When the camera last stood elsewhere than in the frame before (`performance.now()`), and at another scale. */
  private movedAt = -Infinity;
  private scaledAt = -Infinity;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private tiles: (TileCache | null)[] = [];
  private visibleTiles: Uint8Array = new Uint8Array(0);
  private readonly paletteCache = new PaletteCache();
  private own: LabelCandidate[] = [];
  private landmarks: number[] = [];
  /** Capped buildings and the heights of their spires (`spireOf`). */
  private spires: { node: number; spire: number }[] = [];
  /** The tallest spires (`tallSpires`): the names on the map keep clear of their marks (`flatSpireKeepOut`). */
  private tallSpires: Spire[] = [];
  /** Nodes with a frame on top: selected and hovered. */
  private marked: number[] = [];

  // Previews and marks.
  private drag: { node: number; x: number; z: number; state: DragPreviewState; lots: ReadonlyArray<GroundLot> | undefined } | null = null;
  private dragPic: DragPicture | null = null;
  private plan: PlanPreview | null = null;
  private planPic: PlanPicture | null = null;
  private shown: PreviewPicture | null = null;
  private lensMarks: PreviewMark[] = [];
  private sites: ConstructionSites | null = null;
  private sitePic: SitePicture | null = null;
  /** The agent's trail (`setTrail`); a fresh footprint pulses while a frame of the map costs little. */
  private trail: TrailPicture | null = null;
  private trailGlow: CanvasImageSource | null = null;
  private pulseTimer: ReturnType<typeof setTimeout> | null = null;
  private trailDrawn = { prints: 0, floors: 0, glows: 0 };
  /** The node another part of the window points at (`setPointer`), as asked, and the mark as last painted. */
  private pointerNode: number | null = null;
  private pointerDrawn: PointerTarget | null = null;
  private agents: readonly AgentPresence[] = [];
  private agentCalls: readonly AgentCall[] = [];
  /** Asks for the picture in which a small aircraft that stood after its calls is gone (`AirportTraffic.wakeAt`). */
  private airportWake: ReturnType<typeof setTimeout> | undefined;
  private traffic: AirportTraffic | null = null;
  /** Ends listening to the setting Motion. */
  private motionOff: (() => void) | null = null;

  // Motion.
  private flight: Flight | null = null;
  private zoomTarget: FlatPose | null = null;
  private glide: { vx: number; vy: number; last: number } | null = null;
  private readonly drive_ = new Drive();
  private lastTick = 0;
  private orbitEnd: ((end: OrbitEnd) => void) | null = null;
  private growStart = 0;
  private growTotal = 0;
  private growTiles: Float32Array | null = null;
  private growRise = 0.8;
  private growDone: (() => void) | null = null;
  private growTimer: ReturnType<typeof setTimeout> | null = null;
  private fade: { picture: HTMLCanvasElement; start: number } | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; panning: boolean } | null = null;
  private pinch: { distance: number; x: number; y: number } | null = null;
  private velocity = { vx: 0, vy: 0, at: 0 };

  private raf = 0;
  private dirty = false;
  private frameTimes: number[] = [];
  private fills = 0;
  private readonly handlers = new Set<() => void>();
  private readonly measured = new Map<string, number>();
  private measureCtx: CanvasRenderingContext2D | null = null;
  private patterns: { key: string; hatch: CanvasPattern | null; dots: CanvasPattern | null } | null = null;

  constructor(options: FlatCityRendererOptions = {}) {
    this.reason = options.reason ?? "";
  }

  // --- CityRenderer ----------------------------------------------------------------------------------------

  mount(input: HTMLCanvasElement): void {
    if (this.state !== "unmounted") throw new Error("renderer is already mounted");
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
    this.input = input;
    this.canvas = canvas;
    this.ctx = ctx;
    this.state = "ok";
    input.addEventListener("pointerdown", this.onPointerDown);
    input.addEventListener("pointermove", this.onPointerMove);
    input.addEventListener("pointerup", this.onPointerUp);
    input.addEventListener("pointercancel", this.onPointerUp);
    input.addEventListener("wheel", this.onWheel, { passive: false });
    input.addEventListener("contextmenu", this.onContextMenu);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(input);
    doc.addEventListener("visibilitychange", this.onVisibility);
    // The setting Motion: a pulse that may run now, or must stop, shows with the next frame.
    this.motionOff = onMotionChange(() => this.invalidate());
    this.resize();
    if (this.index) this.resetCamera();
    this.invalidate();
  }

  load(city: CityPackage): void {
    if (this.state === "disposed") return;
    const t0 = performance.now();
    const previous = this.index?.city;
    this.endGrowth();
    this.index = buildCityIndex(city);
    this.land = buildLandScene(city, this.index.tileSize * 2);
    this.states = null;
    this.drawnStates = null;
    this.colors = null;
    this.palette = undefined;
    this.arcs = [];
    this.arcLabels = [];
    this.setCurves([]);
    this.dropArcLayer();
    this.cut = null;
    this.drag = null;
    this.dragPic = null;
    this.plan = null;
    this.planPic = null;
    this.shown = null;
    this.lensMarks = [];
    this.sites = null;
    this.sitePic = null;
    this.trail = null;
    this.trailDrawn = { prints: 0, floors: 0, glows: 0 };
    this.pointerNode = null;
    this.pointerDrawn = null;
    this.marked = [];
    this.dropGround();
    this.worldVersion++;
    this.tiles = new Array<TileCache | null>(this.index.tileCount).fill(null);
    this.visibleTiles = new Uint8Array(this.index.tileCount);
    this.own = labelCandidates(this.index).map((c) => (c.kind === LabelKind.Region ? { ...c, text: c.text.toUpperCase() } : c));
    this.landmarks = [];
    for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.flags[i]! & Flag.Landmark) this.landmarks.push(i);
    this.spires = [];
    for (let i = 1; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      const spire = spireOf(city, i);
      if (spire > 0) this.spires.push({ node: i, spire });
    }
    this.tallSpires = tallSpires(this.index);
    const site = airportSite(city.lot);
    if (!this.traffic || !sameSite(this.traffic.site, site)) {
      this.traffic = new AirportTraffic(site);
      // On the map nothing moves by itself.
      this.traffic.setStill(true, performance.now());
      this.traffic.set(this.agents, performance.now(), false);
      this.traffic.setCalls(this.agentCalls, performance.now(), false);
      this.watchAirport();
    }
    this.camera.setBounds(this.reach());
    const same =
      previous !== undefined &&
      previous.source.solution === city.source.solution &&
      Math.abs(previous.bounds.maxX - previous.bounds.minX - (city.bounds.maxX - city.bounds.minX)) < 1 &&
      Math.abs(previous.bounds.maxZ - previous.bounds.minZ - (city.bounds.maxZ - city.bounds.minZ)) < 1;
    if (!same) this.resetCamera();
    this.buildMs = performance.now() - t0;
    this.invalidate();
  }

  setTrail(trail: TrailPicture | null): void {
    if (trail === null && this.trail === null) return;
    this.trail = trail;
    if (trail === null) this.trailDrawn = { prints: 0, floors: 0, glows: 0 };
    this.invalidate();
  }

  /** Pulse only where it costs little: motion wanted, the window seen, and a frame of the map that is quick. */
  private get mayPulse(): boolean {
    return (trailPulses(this.trail) || this.pointerTarget() !== null) && this.canAnimate() && this.lastFrameMs < PULSE_FROM_MS;
  }

  /** The ping of the pointer's mark, under the rule of the trail's pulse. */
  private get mayPing(): boolean {
    return this.pointerTarget() !== null && this.canAnimate() && this.lastFrameMs < PULSE_FROM_MS;
  }

  /** What the mark of `setPointer` stands on now: nothing for a hidden node. */
  private pointerTarget(): PointerTarget | null {
    return pointerTarget(this.index?.city ?? null, this.drawnStates, this.pointerNode);
  }

  setPointer(node: number | null): void {
    const next = node !== null && Number.isInteger(node) ? node : null;
    if (next === this.pointerNode) return;
    this.pointerNode = next;
    // Painted over the map: no picture of the city is painted anew, one frame shows it.
    if (!samePointer(this.pointerDrawn, this.pointerTarget())) this.invalidate();
  }

  screenAim(node: number): { x: number; y: number; behind: boolean } | null {
    const target = pointerTarget(this.index?.city ?? null, this.drawnStates, node);
    const input = this.input;
    if (!target || !input) return null;
    const rect = input.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const [x, y] = this.camera.toScreen(target.anchor[0], target.anchor[2]);
    return { x: rect.left + x, y: rect.top + y, behind: false };
  }

  setStates(states: Uint8Array): void {
    const index = this.index;
    if (!index) return;
    if (states.length !== index.city.nodeCount) throw new Error(`setStates: expected ${index.city.nodeCount} entries, got ${states.length}`);
    const before = this.drawnStates;
    this.states = states;
    this.applyStates(before);
  }

  setColors(colors: Uint16Array | null, palette?: string[]): void {
    const index = this.index;
    if (!index) return;
    if (colors && colors.length !== index.city.nodeCount) throw new Error(`setColors: expected ${index.city.nodeCount} entries, got ${colors.length}`);
    this.colors = colors;
    this.palette = colors ? palette : undefined;
    this.repaintAll();
  }

  setArcs(arcs: ReadonlyArray<RenderArc>, labels: ReadonlyArray<ArcLabel> = []): void {
    this.arcs = arcs;
    this.arcLabels = labels;
    this.setCurves(this.index ? flatArcs(this.index, arcs, this.drawnStates) : []);
    this.invalidate();
  }

  /**
   * The curves to draw. The window sets its arcs with every state it applies and the states hide some: the same
   * curves again keep what is known of them (their picture, what they cost).
   */
  private setCurves(curves: FlatArc[]): void {
    if (sameFlatArcs(this.curves, curves)) return;
    this.curves = curves;
    this.fineArcs = fineArcCount(curves);
    this.arcVersion++;
  }

  setFrameCover(cover: (() => readonly CoverRect[]) | null): void {
    this.frameCover = cover;
  }

  /** The insets of the free part of the canvas, for a framing now. */
  private insetsNow(): FrameInsets | undefined {
    if (!this.frameCover) return undefined;
    return frameInsets(this.camera.width, this.camera.height, this.frameCover());
  }

  setLabelKeepOut(rects: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): void {
    const next = rects.filter((r) => r.width > 0 && r.height > 0).map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }));
    if (JSON.stringify(next) === JSON.stringify(this.keepOut)) return;
    this.keepOut = next;
    this.invalidate();
  }

  setDaylight(daylight: Daylight): void {
    if (daylight === this.daylight) return;
    // The picture as it was fades out over the new one; a cut where motion is unwanted or unseen, and before the
    // first frame, so a window that starts dark never shows the day.
    if (this.canAnimate()) this.startFade();
    this.daylight = daylight;
    this.light = flatLight(daylight);
    this.patterns = null;
    this.repaintAll();
  }

  frame(request: FrameRequest): Promise<void> {
    const index = this.index;
    if (!index || this.state === "unmounted" || this.state === "disposed") return Promise.reject(new Error("frame: the renderer is not mounted or has no city"));
    const nodes = request.nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    let level = request.distance === "floors" ? "close" : (request.distance ?? defaultDistance(index, nodes));
    // An opened building: on the map, where no floors show, the building from close by.
    if (request.distance === "floors") level = "close";
    const framed = nodes.length === 0 || level === "land" ? [0] : nodes.map((i) => ancestorAtLevel(index, i, level));
    const to = this.camera.framing(boxOfNodes(index, framed), level, this.insetsNow());
    // Where motion is reduced a flight becomes a short cross-fade: the place changes, nothing flies.
    const fade = request.transition === "fade" || (request.transition === "fly" && reducedMotion());
    return this.flyTo(to, request.transition !== "fly", request.durationMs, request.durationMaxMs, fade);
  }

  private flyTo(to: FlatPose, cut: boolean, durationMs?: number, durationMaxMs?: number, fade = false): Promise<void> {
    this.endOrbit("superseded");
    this.zoomTarget = null;
    this.glide = null;
    this.endFlight(false);
    if (cut || !this.canAnimate()) {
      if (fade && this.state === "ok" && !document.hidden) this.startFade();
      this.setPose(to);
      return Promise.resolve();
    }
    const flight = flatFlight(this.camera.pose, to, this.camera.width);
    return new Promise<void>((resolve, reject) => {
      this.flight = { flight, start: performance.now(), ms: flightMs(flight, durationMs, durationMaxMs), resolve, reject };
      this.invalidate();
    });
  }

  /** Keeps the picture as it stands, to fade out over what is drawn next. Not before the first frame. */
  private startFade(): void {
    if (this.frameCount === 0 || !this.canvas) return;
    const copy = this.canvas.ownerDocument.createElement("canvas");
    copy.width = this.canvas.width;
    copy.height = this.canvas.height;
    copy.getContext("2d")?.drawImage(this.canvas, 0, 0);
    this.fade = { picture: copy, start: performance.now() };
  }

  /** The box of the nodes on screen, in normalised device coordinates. */
  private screenRect(nodes: readonly number[]): ScreenRect | null {
    const index = this.index;
    if (!index || nodes.length === 0) return null;
    const { camera } = this;
    const box = boxOfNodes(index, nodes);
    const [x0, y0] = camera.toScreen(box.minX, box.minZ);
    const [x1, y1] = camera.toScreen(box.maxX, box.maxZ);
    return { x0: (x0 / camera.width) * 2 - 1, x1: (x1 / camera.width) * 2 - 1, y0: 1 - (y1 / camera.height) * 2, y1: 1 - (y0 / camera.height) * 2 };
  }

  framedShare(nodes: readonly number[]): number {
    const insets = this.insetsNow();
    return shareInFree(this.screenRect(nodes), insets ? freeArea(insets, this.camera.width, this.camera.height) : undefined);
  }

  glideIntoFree(nodes: readonly number[]): Promise<void> {
    const index = this.index;
    if (!index || this.state === "unmounted" || this.state === "disposed") return Promise.reject(new Error("glideIntoFree: the renderer is not mounted or has no city"));
    const valid = nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    if (valid.length === 0) return Promise.resolve();
    const { camera } = this;
    const insets = this.insetsNow();
    const free = insets ? freeArea(insets, camera.width, camera.height) : undefined;
    const rect = this.screenRect(valid);
    // Larger than the free part: framed anew, as a flight to it would.
    if (!rect || !fitsFree(rect, free)) return this.frame({ nodes: valid, transition: "fly" });
    const box = boxOfNodes(index, valid);
    const pose = camera.pose;
    const i = insets ?? { left: 0, top: 0, right: 0, bottom: 0 };
    // The middle of the box to the middle of the free part, at the same scale.
    const to = camera.clamp({ x: (box.minX + box.maxX) / 2 - (i.left - i.right) / 2 / pose.scale, z: (box.minZ + box.maxZ) / 2 - (i.top - i.bottom) / 2 / pose.scale, scale: pose.scale });
    return this.flyTo(to, false);
  }

  get flying(): boolean {
    return this.flight !== null;
  }

  grow(starts: Float32Array | null, riseSeconds = 0.8): Promise<void> {
    const index = this.index;
    this.endGrowth();
    if (!index || !starts) return Promise.resolve();
    if (starts.length !== index.city.nodeCount) throw new Error(`grow: expected ${index.city.nodeCount} entries, got ${starts.length}`);
    const total = growthSeconds(starts, riseSeconds);
    if (total <= 0) return Promise.resolve();
    // The map grows tile by tile: a tile fades in when its first building would rise in the city.
    const tiles = new Float32Array(index.tileCount).fill(Infinity);
    for (let j = 0; j < index.buildingCount; j++) {
      const i = index.order[j]!;
      const t = tileOfInstance(index, j);
      if (starts[i]! < tiles[t]!) tiles[t] = starts[i]!;
    }
    for (let t = 0; t < tiles.length; t++) if (!Number.isFinite(tiles[t]!)) tiles[t] = 0;
    this.growTiles = tiles;
    this.growRise = Math.max(0.05, riseSeconds);
    this.growStart = performance.now();
    this.growTotal = total;
    return new Promise<void>((resolve) => {
      this.growDone = resolve;
      // On a timer, so it also ends in a hidden tab that draws no frames.
      this.growTimer = setTimeout(() => this.endGrowth(), total * 1000);
      this.invalidate();
    });
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    // The map does not turn. It waits for what would have ended a turn: the user, a flight, or a call to stop.
    this.endOrbit("superseded");
    if (secondsPerTurn === null) return Promise.resolve("stopped");
    return new Promise<OrbitEnd>((resolve) => (this.orbitEnd = resolve));
  }

  drive(input: DriveInput | null): void {
    if (input) this.userMoved();
    this.drive_.set(input);
    this.invalidate();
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
    if (!this.index) return null;
    const p = this.camera.pose;
    return { outline: this.camera.outline(), centre: [p.x, p.z] };
  }

  lookAtGround(x: number, z: number, transition: "fly" | "cut" = "fly"): void {
    if (!this.index || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.userMoved();
    const to = this.camera.clamp({ ...this.camera.pose, x, z });
    if (transition === "cut" || !this.canAnimate()) return this.setPose(to);
    const flight = flatFlight(this.camera.pose, to, this.camera.width);
    this.flight = { flight, start: performance.now(), ms: Math.min(600, flightMs(flight)), resolve: () => {}, reject: () => {} };
    this.invalidate();
  }

  /**
   * Shows the ground a view of the 3D city showed (`GroundView.outline`, x and z pairs), as far as it lies on the land:
   * the map takes over from the city over the same place.
   */
  showGround(outline: ArrayLike<number>): void {
    if (!this.index || outline.length < 6) return;
    const r = this.reach();
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k + 1 < outline.length; k += 2) {
      const x = Math.min(r.maxX, Math.max(r.minX, outline[k]!));
      const z = Math.min(r.maxZ, Math.max(r.minZ, outline[k + 1]!));
      minX = Math.min(minX, x);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxZ = Math.max(maxZ, z);
    }
    if (!(maxX > minX) || !(maxZ > minZ)) return;
    this.setPose(this.camera.framing({ minX, minZ, maxX, maxZ }, "land", this.insetsNow()));
  }

  setCutaway(cut: Cutaway | null): void {
    // The map shows footprints: an opened building stays closed and carries the frame of the selection.
    this.cut = cut;
    this.invalidate();
  }

  pickSlab(): number | null {
    return null;
  }

  pick(clientX: number, clientY: number): number | null {
    const ray = this.rayAt(clientX, clientY);
    if (!ray || !this.index) return null;
    return pickRay(this.index, ray, { states: this.states })?.node ?? null;
  }

  setAgents(agents: readonly AgentPresence[]): void {
    this.agents = agents.map((a) => ({ name: String(a.name), working: a.working === true }));
    // On the map aircraft stand at their gates or are gone at once: nothing moves by itself.
    this.traffic?.set(this.agents, performance.now(), false);
    this.watchAirport();
    this.invalidate();
  }

  pickAgent(clientX: number, clientY: number): string | null {
    const ray = this.rayAt(clientX, clientY);
    const traffic = this.traffic;
    if (!ray || !traffic || !this.index) return null;
    const hit = pickAircraft(ray, traffic.aircraft);
    if (!hit) return null;
    return traffic.aircraft[hit.stand]!.name || null;
  }

  setAgentCalls(calls: readonly AgentCall[]): void {
    this.agentCalls = calls.map((c) => ({ id: String(c.id), agent: String(c.agent), name: String(c.name), running: c.running === true }));
    // On the map a small aircraft stands on its pad while its agent calls tools, and a while after: nothing flies.
    this.traffic?.setCalls(this.agentCalls, performance.now(), false);
    this.watchAirport();
    this.invalidate();
  }

  pickAgentCalls(clientX: number, clientY: number): AgentCallsHit | null {
    const ray = this.rayAt(clientX, clientY);
    const traffic = this.traffic;
    if (!ray || !traffic || !this.index) return null;
    const hit = pickAircraft(ray, traffic.shuttles, AIRPORT.shuttle.scale);
    const small = hit ? traffic.shuttles[hit.stand]! : null;
    return small && small.name !== "" ? { name: small.name, calls: small.calls, running: small.running } : null;
  }

  /** Draws again at the time the airport changes by itself: a small aircraft that stood after its calls is gone. */
  private watchAirport(): void {
    clearTimeout(this.airportWake);
    const at = this.traffic?.wakeAt ?? Infinity;
    if (!Number.isFinite(at)) return;
    this.airportWake = setTimeout(() => {
      this.traffic?.update(performance.now());
      this.watchAirport();
      this.invalidate();
    }, Math.max(0, at - performance.now()) + 30);
  }

  pickFeature(clientX: number, clientY: number): LandFeature | null {
    const ray = this.rayAt(clientX, clientY);
    const { land, index } = this;
    if (!ray || !index) return null;
    const node = pickRay(index, ray, { states: this.states });
    // The sign of a special place lies on the meadow of its city: only a building on it takes the pointer.
    const sites = specialSceneOf(index.city).sites;
    const site = sites[specialAt(sites, ray.ox, ray.oz)];
    if (site && (!node || node.surface === "ground")) {
      const away = site.owner >= 0 && ((this.states?.[site.owner] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) !== 0;
      if (!away) return { kind: "special", index: site.index };
    }
    // A car park lies on the free land of its city.
    const parks = index.city.stage === "full" ? (greensOf(index.city).carParks ?? []) : [];
    const park = parks[carParkAt(parks, ray.ox, ray.oz)];
    if (park && (!node || node.surface === "ground") && ((this.states?.[park.node] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) === 0) return { kind: "carPark", node: park.node };
    if (!land) return null;
    // A city, a district or a building on top takes the pointer; the ground of land and regions lies under the landscape.
    if (node && (node.surface !== "ground" || index.city.kind[node.node]! > NodeKind.Region)) return null;
    return groundFeature(land, ray.ox, ray.oz);
  }

  pickLot(clientX: number, clientY: number): LotHit | null {
    const ray = this.rayAt(clientX, clientY);
    const index = this.index;
    if (!ray || !index || index.city.stage !== "full") return null;
    return lotHit(index, ray, { states: this.states });
  }

  dragPreview(node: number, target: { x: number; z: number } | null, state: DragPreviewState = "ok", lots?: ReadonlyArray<GroundLot>): void {
    const index = this.index;
    if (!index) return;
    if (target === null) {
      if (!this.drag) return;
      this.drag = null;
      this.dragPic = null;
      return this.applyPreview();
    }
    const d = this.drag;
    if (d && d.node === node && d.x === target.x && d.z === target.z && d.state === state && d.lots === lots) return;
    this.drag = { node, x: target.x, z: target.z, state, lots };
    this.dragPic = dragPicture(index.city, node, target, state, lots);
    if (!this.dragPic) this.drag = null;
    this.applyPreview();
  }

  holdCamera(hold: boolean): void {
    this.held = hold;
    if (hold) {
      this.press = null;
      this.pinch = null;
      this.glide = null;
    }
  }

  planPreview(plan: PlanPreview | null): void {
    const index = this.index;
    if (!index || samePlan(this.plan, plan)) return;
    this.plan = plan;
    this.planPic = planPicture(index.city, plan);
    if (!this.planPic) this.plan = null;
    this.applyPreview();
  }

  setLotMarks(marks: ReadonlyArray<LotMark> | null): void {
    const index = this.index;
    if (!index) return;
    const next = lotMarks(index.city, marks);
    if (next.length === 0 && this.lensMarks.length === 0) return;
    this.lensMarks = next;
    this.invalidate();
  }

  /** Marks after the names on the signs: the signs in the code. */
  private signMarks: ReadonlyMap<number, SignMark> | null = null;

  setSignMarks(marks: ReadonlyMap<number, SignMark> | null): void {
    const next = marks && marks.size > 0 ? marks : null;
    if (next === null && this.signMarks === null) return;
    this.signMarks = next;
    this.invalidate();
  }

  setConstruction(sites: ConstructionSites | null): void {
    const index = this.index;
    if (!index) return;
    const some = sites !== null && (sites.buildings.length > 0 || sites.districts.length > 0);
    if (!some && !this.sites) return;
    this.sites = some ? sites : null;
    // The map shows where work goes on, not how far it has come: one picture, no courses, no workers.
    this.sitePic = this.sites ? sitePicture(index.city, this.sites, Date.now()) : null;
    this.invalidate();
  }

  onCameraChange(handler: () => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  viewAzimuth(): number {
    return 0;
  }

  inView(): number[] {
    const index = this.index;
    if (!index) return [];
    const v = this.camera.visible();
    const { kind, lot } = index.city;
    const scale = this.camera.pose.scale;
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
      if (x > v.maxX || x + w < v.minX || z > v.maxZ || z + d < v.minZ) continue;
      if (Math.sqrt(w * d) * scale >= IN_VIEW_MIN_PX) out.push(i);
    }
    return out;
  }

  screenPoint(node: number): { x: number; y: number } | null {
    const { input, index } = this;
    if (!input || !index || node < 0 || node >= index.city.nodeCount) return null;
    const rect = input.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const o = node * 4;
    const lot = index.city.lot;
    const [x, y] = this.camera.toScreen(lot[o]! + lot[o + 2]! / 2, lot[o + 1]! + lot[o + 3]! / 2);
    return { x: rect.left + x, y: rect.top + y };
  }

  stats(): RendererStats {
    const now = performance.now();
    while (this.frameTimes.length > 0 && now - this.frameTimes[0]! > 1000) this.frameTimes.shift();
    const visible = this.visibleTiles.reduce((n, v) => n + v, 0);
    const p = this.planPic;
    const count = (look: number) => p?.ghosts.filter((g) => g.look === look).length ?? 0;
    return {
      fps: this.frameTimes.length,
      drawCalls: this.fills,
      triangles: 0,
      gpu: this.state === "ok" ? `2D canvas${this.reason ? ` (${this.reason})` : ""}` : this.state,
      lod: `2D map · ${visible} of ${this.index?.tileCount ?? 0} tiles in view · ${this.camera.pose.scale.toFixed(2)} px/m · ${this.lastFrameMs.toFixed(1)} ms${this.curves.length > 0 ? ` · ${this.curves.length} arcs${this.fineArcs > 0 ? ` (${this.fineArcs} fine)` : ""}${this.arcLayerOn ? " as a picture" : ""}` : ""}`,
      arcs: { shown: this.curves.length, fine: this.fineArcs },
      ...(this.traffic && this.index
        ? { airport: { aircraft: this.traffic.aircraft.filter((a) => a.phase !== "away").length, moving: false, small: this.traffic.shuttles.filter((a) => a.phase !== "away").length } }
        : {}),
      ...(this.land ? { landscape: { surfaces: this.land.surfaces.count, ways: this.land.ways.length, triangles: 0, forestTrees: 0 } } : {}),
      drag: {
        node: this.drag?.node ?? null,
        state: this.drag?.state ?? null,
        ghosts: this.dragPic?.ghosts.length ?? 0,
        outline: this.dragPic ? this.dragPic.outline !== null : false,
        marks: this.dragPic?.marks.length ?? 0,
        cameraHeld: this.held,
      },
      plan: {
        shown: p !== null && this.dragPic === null,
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
      lotMarks: this.lensMarks.length,
      trail: { ...this.trailDrawn, pulsing: trailPulses(this.trail) && this.mayPulse },
      pointer: { node: this.pointerDrawn?.node ?? null, kind: this.pointerDrawn?.kind ?? null, pinging: this.pointerDrawn !== null && this.mayPing },
      construction: this.siteStats(),
    };
  }

  suspend(): void {
    if (this.state !== "ok") return;
    this.state = "suspended";
    this.cancelFrame();
    // What is cached is rebuilt on resume; a suspended view holds no paths and no picture.
    this.dropGround();
    this.tiles.fill(null);
    this.dropSnapshot();
    this.dropArcLayer();
  }

  resume(): void {
    if (this.state !== "suspended") return;
    this.state = "ok";
    this.invalidate();
  }

  dispose(): void {
    if (this.state === "disposed") return;
    this.state = "disposed";
    this.cancelFrame();
    if (this.pulseTimer !== null) clearTimeout(this.pulseTimer);
    this.pulseTimer = null;
    this.endGrowth();
    this.endFlight(true);
    this.endOrbit("stopped");
    this.resizeObserver?.disconnect();
    const input = this.input;
    if (input) {
      input.removeEventListener("pointerdown", this.onPointerDown);
      input.removeEventListener("pointermove", this.onPointerMove);
      input.removeEventListener("pointerup", this.onPointerUp);
      input.removeEventListener("pointercancel", this.onPointerUp);
      input.removeEventListener("wheel", this.onWheel);
      input.removeEventListener("contextmenu", this.onContextMenu);
      input.ownerDocument.removeEventListener("visibilitychange", this.onVisibility);
    }
    this.motionOff?.();
    this.motionOff = null;
    clearTimeout(this.airportWake);
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
    this.dropGround();
    this.tiles = [];
    this.dropSnapshot();
    this.dropArcLayer();
    this.handlers.clear();
  }

  capture(request: CaptureRequest): CaptureResult | null {
    const { index, canvas } = this;
    if (this.state !== "ok" || !index || !canvas) return null;
    const largest = 8192;
    let width = Math.max(16, Math.round(request.width));
    let height = Math.max(16, Math.round(request.height));
    let scaled = false;
    if (width > largest || height > largest) {
      const f = largest / Math.max(width, height);
      width = Math.floor(width * f);
      height = Math.floor(height * f);
      scaled = true;
    }
    const ratio = request.pixelRatio ?? Math.max(1, width / 1600);
    const out = canvas.ownerDocument.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d", { alpha: false });
    if (!ctx) return null;
    const camera = new FlatCamera();
    camera.resize(width / ratio, height / ratio);
    camera.setBounds(this.reach());
    if (request.view === "city") camera.pose = camera.framing(boxOfNodes(index, [0]), "land");
    else {
      // The field of view on screen at the aspect of the picture: what the window shows stays in it.
      const own = this.camera;
      camera.pose = camera.clamp({ x: own.pose.x, z: own.pose.z, scale: own.pose.scale * Math.min(camera.width / own.width, camera.height / own.height) });
    }
    this.paintScene(ctx, camera, ratio, true);
    return { canvas: out, scaled };
  }

  // --- states and paint ------------------------------------------------------------------------------------

  /** The states as drawn, and what has to be painted anew because of them. */
  private applyStates(before: Uint8Array | null): void {
    const index = this.index;
    if (!index) return;
    const drawn = this.states ? new Uint8Array(this.states) : null;
    if (drawn) for (const n of this.shown?.hidden ?? []) if (n >= 0 && n < drawn.length) drawn[n]! |= NodeState.Hidden;
    this.drawnStates = drawn;
    const litMin = litMinPx(drawn, index.city.kind);
    if (litMin !== this.litMin) this.worldVersion++;
    this.litMin = litMin;
    for (const t of changedTiles(index, before, drawn)) {
      this.tiles[t] = null;
      this.worldVersion++;
    }
    if (platesChanged(index.city, before, drawn)) {
      this.dropGround();
      this.worldVersion++;
    }
    this.marked = [];
    if (drawn) for (let i = 1; i < drawn.length; i++) if (drawn[i]! & (NodeState.Selected | NodeState.Hovered) && !(drawn[i]! & NodeState.Hidden)) this.marked.push(i);
    this.setCurves(flatArcs(index, this.arcs, drawn));
    this.invalidate();
  }

  /** Lens colours or time of day changed: everything is painted anew. */
  private repaintAll(): void {
    this.dropGround();
    this.groundVersion++;
    this.worldVersion++;
    this.tiles.fill(null);
    this.invalidate();
  }

  private applyPreview(): void {
    this.shown = this.dragPic ? pictureOfDrag(this.dragPic) : this.planPic;
    this.applyStates(this.drawnStates);
  }

  /** Ground the camera may go to: the land, and the harbour and the countries abroad. */
  private reach(): { minX: number; minZ: number; maxX: number; maxZ: number } {
    const lot = this.index?.city.lot;
    const land = { minX: lot?.[0] ?? 0, minZ: lot?.[1] ?? 0, maxX: (lot?.[0] ?? 0) + (lot?.[2] ?? 100), maxZ: (lot?.[1] ?? 0) + (lot?.[3] ?? 100) };
    const r = this.land?.reach;
    const out = r ? { minX: Math.min(land.minX, r.minX), minZ: Math.min(land.minZ, r.minZ), maxX: Math.max(land.maxX, r.maxX), maxZ: Math.max(land.maxZ, r.maxZ) } : land;
    const site = this.traffic?.site.bounds;
    if (site && Number.isFinite(site.minX)) {
      out.minX = Math.min(out.minX, site.minX);
      out.minZ = Math.min(out.minZ, site.minZ);
      out.maxX = Math.max(out.maxX, site.maxX);
      out.maxZ = Math.max(out.maxZ, site.maxZ);
    }
    return out;
  }

  private groundFor(scale: number): GroundCache | null {
    const index = this.index;
    if (!index) return null;
    const bucket = groundScale(scale);
    const key = `${this.groundVersion}|${bucket}`;
    if (this.ground && this.ground.key === key) return this.ground;
    const kept = this.groundKept.findIndex((g) => g.key === key);
    let cache = kept >= 0 ? this.groundKept.splice(kept, 1)[0] : undefined;
    if (!cache) {
      const picture = groundPicture({ city: index.city, land: this.land, colors: this.colors, palette: this.palette ?? null, states: this.drawnStates, light: this.light, scale: bucket });
      cache = { key, picture, paths: picture.groups.map((g) => ({ color: g.color, path: rectPath(g.rects) })) };
    }
    if (this.ground) {
      this.groundKept.unshift(this.ground);
      this.groundKept.length = Math.min(this.groundKept.length, GROUNDS_KEPT);
    }
    this.ground = cache;
    return cache;
  }

  /** The ground looks different (states, colours, another city): every scale is built anew. */
  private dropGround(): void {
    this.ground = null;
    this.groundKept.length = 0;
  }

  private tile(t: number): TileCache {
    let c = this.tiles[t];
    if (c) return c;
    const index = this.index!;
    const picture = tilePicture(index, t, { colors: this.colors, palette: this.palette ?? null, states: this.drawnStates, light: this.light }, this.paletteCache);
    c = {
      picture,
      paths: picture.groups.map((g) => ({ color: g.color, path: rectPath(g.rects) })),
      hatch: picture.hatched.length > 0 ? rectPath(picture.hatched) : null,
      dots: picture.dotted.length > 0 ? rectPath(picture.dotted) : null,
      lit: null,
    };
    this.tiles[t] = c;
    return c;
  }

  /** The lit buildings of a tile at their least size for this scale; built once per step of two of the scale. */
  private litOf(c: TileCache, scale: number): { color: string; path: Path2D }[] {
    if (c.picture.lit.length === 0) return [];
    const bucket = groundScale(scale);
    if (c.lit?.scale !== bucket || c.lit.minPx !== this.litMin) {
      const paths: { color: string; path: Path2D }[] = [];
      for (const g of c.picture.lit) {
        const rects = litRects(g.marks, bucket, this.litMin);
        if (rects.length > 0) paths.push({ color: g.color, path: rectPath(rects) });
      }
      c.lit = { scale: bucket, minPx: this.litMin, paths };
    }
    return c.lit.paths;
  }

  private colorOfNode(node: number): string {
    const index = this.index;
    if (!index) return "#888888";
    const palette = this.palette ?? index.city.palette;
    return palette[this.colors ? this.colors[node]! : index.city.color[node]!] ?? "#888888";
  }

  // --- the frame -------------------------------------------------------------------------------------------

  private invalidate(): void {
    this.dirty = true;
    if (this.raf || this.state !== "ok") return;
    this.raf = requestAnimationFrame(this.tick);
  }

  private cancelFrame(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly tick = (now: number): void => {
    this.raf = 0;
    if (this.state !== "ok") return;
    const dt = this.lastTick > 0 ? Math.min(0.1, (now - this.lastTick) / 1000) : 1 / 60;
    this.lastTick = now;
    const before = this.camera.pose;
    let moving = this.advance(now, dt);
    if (!poseEquals(before, this.camera.pose)) for (const h of this.handlers) h();
    if (this.growTiles) moving = true;
    if (this.fade) {
      if (now - this.fade.start >= FADE_MS) this.fade = null;
      else moving = true;
    }
    if (this.dirty || moving) {
      this.dirty = false;
      this.draw();
    }
    if (moving) this.invalidate();
    else this.lastTick = 0;
  };

  /** Moves the camera on: a flight, the wheel, a glide, the keys. Returns true while something still moves. */
  private advance(now: number, dt: number): boolean {
    let moving = false;
    const f = this.flight;
    if (f) {
      const t = Math.min(1, (now - f.start) / f.ms);
      this.camera.pose = this.camera.clamp(f.flight.at(t));
      if (t >= 1) {
        this.flight = null;
        f.resolve();
      } else moving = true;
    }
    if (this.zoomTarget) {
      const k = 1 - Math.exp(-(dt * 1000) / ZOOM_EASE_MS);
      const p = this.camera.pose;
      const q = this.zoomTarget;
      const scale = Math.exp(Math.log(p.scale) + (Math.log(q.scale) - Math.log(p.scale)) * k);
      const next = { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k, scale };
      if (Math.abs(Math.log(q.scale / scale)) < 1e-3 && Math.abs(q.x - next.x) * scale < 0.3 && Math.abs(q.z - next.z) * scale < 0.3) {
        this.camera.pose = q;
        this.zoomTarget = null;
      } else {
        this.camera.pose = next;
        moving = true;
      }
    }
    if (this.glide) {
      const g = this.glide;
      const decay = Math.pow(0.5, (dt * 1000) / GLIDE_HALF_MS);
      g.vx *= decay;
      g.vy *= decay;
      this.camera.pose = this.camera.panned(g.vx * dt, g.vy * dt);
      if (Math.hypot(g.vx, g.vy) < 20) this.glide = null;
      else moving = true;
    }
    if (this.drive_.active) {
      // Keys move over the ground at a share of what the screen shows per second, as in the city.
      const distance = this.camera.height / this.camera.pose.scale;
      const step = this.drive_.step(dt, distance);
      if (step) this.camera.pose = this.camera.clamp({ ...this.camera.pose, x: this.camera.pose.x + step.right, z: this.camera.pose.z - step.forward });
      moving = this.drive_.active;
    }
    return moving;
  }

  /**
   * Where the camera will be in `ms` milliseconds, as far as the map knows: along a flight, at the pose the wheel
   * zooms to, where a glide carries it. A drag and the keys go where the user takes them: the pose now.
   */
  private poseAhead(ms: number): FlatPose {
    const f = this.flight;
    if (f) return this.camera.clamp(f.flight.at(Math.min(1, Math.max(0, (performance.now() + ms - f.start) / f.ms))));
    if (this.zoomTarget) return this.zoomTarget;
    const g = this.glide;
    if (g) {
      // The speed halves every `GLIDE_HALF_MS`: the way in `ms` is its integral.
      const way = (GLIDE_HALF_MS / 1000 / Math.LN2) * (1 - Math.pow(0.5, ms / GLIDE_HALF_MS));
      return this.camera.panned(g.vx * way, g.vy * way);
    }
    return this.camera.pose;
  }

  private draw(): void {
    const { ctx, canvas, input } = this;
    if (!ctx || !canvas || !input) return;
    const t0 = performance.now();
    this.place();
    this.paintFrame(ctx);
    if (this.fade) {
      const a = 1 - Math.min(1, (performance.now() - this.fade.start) / FADE_MS);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = a * a * (3 - 2 * a);
      ctx.drawImage(this.fade.picture, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }
    this.frameCount++;
    this.frameTimes.push(performance.now());
    this.lastFrameMs = performance.now() - t0;
    if (this.pulseTimer === null && this.mayPulse) {
      this.pulseTimer = setTimeout(() => {
        this.pulseTimer = null;
        this.invalidate();
      }, PULSE_FRAME_MS);
    }
  }

  /** Lays the drawing canvas over the canvas that keeps the input. */
  private place(): void {
    const { input, canvas } = this;
    if (!input || !canvas) return;
    const p = { left: input.offsetLeft, top: input.offsetTop, width: input.offsetWidth, height: input.offsetHeight };
    const q = this.placed;
    if (p.left === q.left && p.top === q.top && p.width === q.width && p.height === q.height) return;
    this.placed = p;
    canvas.style.left = `${p.left}px`;
    canvas.style.top = `${p.top}px`;
    canvas.style.width = `${p.width}px`;
    canvas.style.height = `${p.height}px`;
  }

  private resize(): void {
    const { input, canvas } = this;
    if (!input || !canvas) return;
    const width = Math.max(1, input.clientWidth);
    const height = Math.max(1, input.clientHeight);
    this.ratio = Math.min(2, (input.ownerDocument.defaultView?.devicePixelRatio ?? 1) || 1);
    canvas.width = Math.round(width * this.ratio);
    canvas.height = Math.round(height * this.ratio);
    const before = this.camera.pose;
    this.camera.resize(width, height);
    if (!poseEquals(before, this.camera.pose)) for (const h of this.handlers) h();
    this.place();
    this.invalidate();
  }

  /**
   * Paints the whole map with a camera into a context: the window (`capture` false) or a picture of its own (the
   * postcard: labels ignore what the window keeps clear).
   */
  private paintScene(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean): void {
    this.paintWorld(ctx, camera, ratio, capture);
    this.paintOver(ctx, camera, ratio, capture, false);
  }

  /**
   * A frame of the window. Ground and buildings are painted in every frame while that is quick; in a large city they
   * are a picture, which the moving map shifts and scales. Before the picture is worn the next one is painted behind
   * it, a few milliseconds per frame, for the pose the camera is going to; at rest the picture is painted at the pose.
   */
  private paintFrame(ctx: CanvasRenderingContext2D): void {
    const camera = this.camera;
    const pose = camera.pose;
    const { width, height } = camera;
    const moved = !this.drawnPose || !poseEquals(this.drawnPose, pose);
    const now = performance.now();
    if (moved) this.movedAt = now;
    if (this.drawnPose && this.drawnPose.scale !== pose.scale) this.scaledAt = now;
    this.drawnPose = pose;
    // The map rests when it has not moved for a moment. A frame without a move in between is no rest yet: a pointer
    // that pauses in a drag, or a frame that only paints on at a picture.
    const resting = now - this.movedAt >= SNAPSHOT_SETTLE_MS;
    if (this.snapshotOn && this.worldMs < SNAPSHOT_UNTIL_MS) this.snapshotOn = false;
    else if (!this.snapshotOn && this.worldMs > SNAPSHOT_FROM_MS) this.snapshotOn = true;
    const same = (s: Snapshot | null | undefined): s is Snapshot => !!s && s.version === this.worldVersion && s.ratio === this.ratio && s.width === width && s.height === height;
    if (this.snapshotBack && !same(this.snapshotBack.snap)) this.dropSnapshotBack();
    if (!this.snapshotOn || this.growTiles || !this.index) {
      // The cost is taken with the pixels set (one read back), at rest and now and then while moving; often while
      // the scale changes, which changes the cost.
      const scaling = now - this.scaledAt < SNAPSHOT_SETTLE_MS;
      const measure = !moved || this.frameCount % (scaling ? 2 : 8) === 0;
      const t0 = performance.now();
      this.paintWorld(ctx, camera, this.ratio, false);
      if (measure) {
        ctx.getImageData(0, 0, 1, 1);
        this.worldMs = performance.now() - t0;
      }
      this.worldFrameMs = this.worldMs;
      if (resting || this.growTiles || !this.index) this.dropSnapshot();
      else this.paintSnapshotAhead(pose, same);
      this.paintOver(ctx, camera, this.ratio, false, !resting);
      if (this.snapshotBack) this.invalidate();
      return;
    }
    let snap = this.snapshot;
    const t0 = performance.now();
    const ahead = this.snapshotBack;
    if (!same(snap) && ahead && snapshotSpans(ahead.snap, pose, width, height)) {
      // The picture painted ahead while zooming out is needed before it is finished: the rest of it at once.
      this.paintWorldOn(ahead.pass, Infinity);
      ahead.snap.ctx.getImageData(0, 0, 1, 1);
      ahead.pass.ms += performance.now() - t0;
      snap = this.finishSnapshot(ahead);
    } else if (!same(snap)) {
      // Another city, other colours or another screen: the picture it has shows none of it, so this one is painted at
      // once.
      this.dropSnapshotBack();
      snap = this.paintSnapshot();
    } else {
      let back = this.snapshotBack;
      if (!back && (snapshotWorn(snap, pose, width, height) || (resting && !poseEquals(snap.pose, pose)))) {
        // Aimed at where the camera is going, as far as the picture still covers the screen until it gets there.
        const aim = coveringAim(pose, this.poseAhead(this.worldPaintMs * WORLD_LEAD), width, height, snap.marginX, snap.marginY);
        if (!poseEquals(aim, snap.pose)) back = this.snapshotBack = this.startSnapshot(aim);
      }
      if (back) {
        this.paintWorldOn(back.pass, worldSliceMs(!resting, 0, this.arcsBusy()));
        if (back.pass.stage === WORLD_DONE) snap = this.finishSnapshot(back);
      }
    }
    this.worldFrameMs = performance.now() - t0;
    if (moved) this.settleSoon();
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    if (!snap) return;
    const { a, e, f } = snapshotTransform(snap, pose, width, height);
    if (a !== 1 || e !== Math.round(e) || f !== Math.round(f)) {
      ctx.fillStyle = outsideColor(this.light);
      ctx.fillRect(0, 0, width, height);
    }
    ctx.imageSmoothingEnabled = smoothScaled(a);
    ctx.drawImage(snap.canvas, e, f, (snap.canvas.width / snap.ratio) * a, (snap.canvas.height / snap.ratio) * a);
    ctx.imageSmoothingEnabled = true;
    this.paintOver(ctx, camera, this.ratio, false, !resting);
    // On with the next picture in the next frame. At rest with nothing to paint the canvas kept for it is given back.
    if (this.snapshotBack) this.invalidate();
    else if (resting && this.snapshotSpare) this.snapshotSpare = releaseCanvas(this.snapshotSpare);
  }

  /**
   * While ground and buildings are painted in every frame: zooming out, that gets slower with every step, and the
   * map would stutter until it changes to the picture, and once more for painting it. So the picture for where the
   * camera is going is painted ahead, a few milliseconds per frame, from the cost at which the map would not change
   * back; it is there when the map changes over.
   */
  private paintSnapshotAhead(pose: FlatPose, same: (s: Snapshot | null | undefined) => s is Snapshot): void {
    const { width, height } = this.camera;
    let back = this.snapshotBack;
    if (!back) {
      const lead = this.poseAhead(this.worldPaintMs * WORLD_LEAD);
      if (!(this.worldMs > SNAPSHOT_UNTIL_MS && lead.scale < pose.scale)) return;
      const { marginX, marginY } = snapshotSize(width, height, this.ratio);
      const aim = coveringAim(pose, lead, width, height, marginX, marginY);
      // One that serves where the camera is going is there already.
      if (same(this.snapshot) && !snapshotWorn(this.snapshot, aim, width, height)) return;
      back = this.snapshotBack = this.startSnapshot(aim);
      if (!back) return;
    }
    const t0 = performance.now();
    this.paintWorldOn(back.pass, worldSliceMs(true, this.worldMs, this.arcsBusy()));
    this.worldFrameMs += performance.now() - t0;
    if (back.pass.stage === WORLD_DONE) this.finishSnapshot(back);
  }

  /** An empty picture of ground and buildings for a pose, with a margin around the screen, and the pass that paints it. */
  private startSnapshot(pose: FlatPose): SnapshotPass | null {
    const doc = this.canvas?.ownerDocument;
    if (!doc) return null;
    const { width, height } = this.camera;
    const ratio = this.ratio;
    const { marginX, marginY, pixelWidth, pixelHeight } = snapshotSize(width, height, ratio);
    const canvas = this.snapshotSpare ?? doc.createElement("canvas");
    this.snapshotSpare = null;
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return null;
    const camera = new FlatCamera();
    camera.resize(width + 2 * marginX, height + 2 * marginY);
    camera.pose = pose;
    const snap: Snapshot = { canvas, ctx, ratio, version: this.worldVersion, pose, width, height, marginX, marginY };
    return { snap, pass: this.worldPass(ctx, camera, ratio, false, new Uint8Array(this.index?.tileCount ?? 0)), started: performance.now() };
  }

  /** The finished picture takes the place of the one on screen. */
  private finishSnapshot(done: SnapshotPass): Snapshot {
    const { snap, pass } = done;
    const { width, height, marginX, marginY } = snap;
    // What the screen alone would cost, about: the picture is larger by its margin.
    this.worldMs = (pass.ms * width * height) / ((width + 2 * marginX) * (height + 2 * marginY));
    if (pass.painted > 0 && pass.tilesMs > 0) this.worldTileMs = pass.tilesMs / pass.painted;
    this.worldPaintMs = Math.min(1000, performance.now() - done.started);
    if (this.snapshot && this.snapshot !== snap) {
      if (this.snapshotSpare) releaseCanvas(this.snapshot.canvas);
      else this.snapshotSpare = this.snapshot.canvas;
    }
    this.snapshot = snap;
    this.snapshotBack = null;
    this.visibleTiles = pass.visible;
    return snap;
  }

  /** Paints ground and buildings at the pose of the camera into the picture at once: there is none to show meanwhile. */
  private paintSnapshot(): Snapshot | null {
    if (this.snapshot) {
      if (this.snapshotSpare) releaseCanvas(this.snapshot.canvas);
      else this.snapshotSpare = this.snapshot.canvas;
      this.snapshot = null;
    }
    const start = this.startSnapshot(this.camera.pose);
    if (!start) return null;
    const t0 = performance.now();
    this.paintWorldOn(start.pass, Infinity);
    start.snap.ctx.getImageData(0, 0, 1, 1);
    start.pass.ms = performance.now() - t0;
    return this.finishSnapshot(start);
  }

  private settleSoon(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      this.invalidate();
    }, SNAPSHOT_SETTLE_MS);
  }

  private dropSnapshotBack(): void {
    const back = this.snapshotBack;
    if (!back) return;
    this.snapshotBack = null;
    if (this.snapshotSpare) releaseCanvas(back.snap.canvas);
    else this.snapshotSpare = back.snap.canvas;
  }

  private dropSnapshot(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = null;
    for (const canvas of [this.snapshot?.canvas, this.snapshotBack?.snap.canvas, this.snapshotSpare]) if (canvas) releaseCanvas(canvas);
    this.snapshot = null;
    this.snapshotBack = null;
    this.snapshotSpare = null;
  }

  /** The land, the landscape or water, plates, airport and buildings: what lies on the ground, in world metres. */
  private paintWorld(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean): void {
    const visible = capture ? new Uint8Array(this.index?.tileCount ?? 0) : this.visibleTiles;
    this.paintWorldOn(this.worldPass(ctx, camera, ratio, capture, visible), Infinity);
  }

  private worldPass(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, visible: Uint8Array): WorldPass {
    return { ctx, camera, ratio, capture, visible, stage: WORLD_LAND, ground: null, path: 0, tile: 0, painted: 0, tilesMs: 0, ms: 0 };
  }

  /**
   * Paints on at ground and buildings from where the pass stands: the land, the ground group by group, the buildings
   * tile by tile, then what stands on them. Without a limit (`Infinity`) all of it at once. With one, for about
   * `budgetMs`: the pixels are set after every part (`flat-slice.ts`), and the pass says where it stopped. Building
   * the ground of a scale not shown lately is one part that cannot be cut (7 to 13 ms in a city of 100,000 types).
   */
  private paintWorldOn(p: WorldPass, budgetMs: number): void {
    const { ctx, camera, ratio, capture, visible } = p;
    const index = this.index;
    const light = this.light;
    const pose = camera.pose;
    const sliced = Number.isFinite(budgetMs);
    const t0 = performance.now();
    let now = t0;
    let first = true;
    const set = (): void => {
      if (!sliced) return;
      ctx.getImageData(0, 0, 1, 1);
      now = performance.now();
      first = false;
    };
    const a = ratio * pose.scale;
    const e = ratio * (camera.width / 2 - pose.x * pose.scale);
    const f = ratio * (camera.height / 2 - pose.z * pose.scale);
    if (p.stage === WORLD_LAND) {
      this.fills = 0;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = outsideColor(light);
      ctx.fillRect(0, 0, camera.width, camera.height);
      if (!index) {
        p.stage = WORLD_DONE;
        return;
      }
      ctx.setTransform(a, 0, 0, a, e, f);
      const lot = index.city.lot;
      ctx.fillStyle = landColor(light);
      ctx.fillRect(lot[0]!, lot[1]!, lot[2]!, lot[3]!);
      p.ground = capture && this.ground && this.ground.picture.scale !== groundScale(pose.scale) ? this.groundAt(pose.scale) : this.groundFor(pose.scale);
      const v = camera.visible(pose);
      tilesInView(index, v.minX, v.minZ, v.maxX, v.maxZ, visible);
      p.stage = WORLD_GROUND;
      set();
    }
    if (!index) return;

    // The landscape or the water, the plates and their green.
    if (p.stage === WORLD_GROUND) {
      ctx.setTransform(a, 0, 0, a, e, f);
      const ground = p.ground;
      const paths = ground?.paths ?? [];
      while (p.path < paths.length) {
        const most = sliced ? sliceChunk(this.worldPathMs, budgetMs - (now - t0), first, 8, 4096, WORLD_PATH_MS) : Infinity;
        if (most === 0) break;
        const started = now;
        const from = p.path;
        for (const end = Math.min(paths.length, p.path + most); p.path < end; p.path++) {
          const g = paths[p.path]!;
          ctx.fillStyle = g.color;
          ctx.fill(g.path);
          this.fills++;
        }
        set();
        if (sliced && now > started) this.worldPathMs = (now - started) / (p.path - from);
      }
      if (p.path >= paths.length && (!sliced || first || budgetMs - (now - t0) > 0)) {
        for (const line of ground?.picture.lines ?? []) {
          ctx.strokeStyle = line.color;
          ctx.lineWidth = Math.max(line.width, 1.2 / pose.scale);
          ctx.setLineDash([4 / Math.min(1, pose.scale) , 3 / Math.min(1, pose.scale)]);
          ctx.beginPath();
          ctx.moveTo(line.points[0]!, line.points[1]!);
          for (let k = 2; k < line.points.length; k += 2) ctx.lineTo(line.points[k]!, line.points[k + 1]!);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        this.paintAirport(ctx);
        p.ground = null;
        p.stage = WORLD_TILES;
        set();
      }
    }

    // Buildings, tile by tile, where they are in view.
    if (p.stage === WORLD_TILES) {
      ctx.setTransform(a, 0, 0, a, e, f);
      const growing = this.growTiles;
      const grownFor = growing ? (performance.now() - this.growStart) / 1000 : Infinity;
      const patterns = this.patternsFor(ctx, ratio);
      while (p.stage === WORLD_TILES) {
        let most = Infinity;
        if (sliced) {
          most = sliceChunk(p.painted > 0 ? p.tilesMs / p.painted : this.worldTileMs, budgetMs - (now - t0), first, 1, 4096, WORLD_TILE_MS);
          if (most === 0) break;
        }
        const started = now;
        let did = 0;
        while (p.tile < index.tileCount && did < most) {
          const t = p.tile++;
          if (!visible[t]) continue;
          let alpha = 1;
          if (growing) {
            alpha = Math.min(1, Math.max(0, (grownFor - growing[t]!) / this.growRise));
            if (alpha <= 0) continue;
          }
          did++;
          ctx.globalAlpha = alpha;
          const c = this.tile(t);
          for (const g of c.paths) {
            ctx.fillStyle = g.color;
            ctx.fill(g.path);
            this.fills++;
          }
          // What a lens lights keeps a least size, over its dimmed neighbours (`litRects`).
          for (const g of this.litOf(c, pose.scale)) {
            ctx.fillStyle = g.color;
            ctx.fill(g.path);
            this.fills++;
          }
          if (pose.scale * 3 >= PATTERN_MIN_PX && (c.hatch || c.dots)) {
            // The pattern lies on the screen, not on the ground: stripes keep their spacing at every scale.
            const inverse = new DOMMatrix([1 / a, 0, 0, 1 / a, -e / a, -f / a]);
            if (c.hatch && patterns.hatch) {
              patterns.hatch.setTransform(inverse);
              ctx.fillStyle = patterns.hatch;
              ctx.fill(c.hatch);
            }
            if (c.dots && patterns.dots) {
              patterns.dots.setTransform(inverse);
              ctx.fillStyle = patterns.dots;
              ctx.fill(c.dots);
            }
          }
        }
        if (p.tile >= index.tileCount) p.stage = WORLD_TOP;
        set();
        p.tilesMs += now - started;
        p.painted += did;
      }
      ctx.globalAlpha = 1;
    }
    // What stands on the buildings, when there is time left for it in this frame (or nothing else was painted in it).
    if (p.stage === WORLD_TOP && (!sliced || first || budgetMs - (now - t0) > 0)) {
      ctx.setTransform(a, 0, 0, a, e, f);
      this.paintLandmarks(ctx, pose.scale);
      this.paintSpires(ctx, pose.scale);
      p.stage = WORLD_DONE;
      set();
    }
    p.ms += now - t0;
  }

  /**
   * The spire of a capped building, seen from above as in the map from above of the city: a small pyramid, lit from
   * the north-west, whose foot grows with the spire (`spireMark`). The map has no height; the spire is how it tells a
   * type of twenty times the lines of the cap from one just above it.
   */
  private paintSpires(ctx: CanvasRenderingContext2D, scale: number): void {
    const index = this.index;
    if (!index || this.spires.length === 0) return;
    const states = this.drawnStates;
    const { lot } = index.city;
    const lightFace = this.light.night || this.light.dusk ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.5)";
    const darkFace = "rgba(0,0,0,0.34)";
    for (const { node, spire } of this.spires) {
      if (states && states[node]! & NodeState.Hidden) continue;
      const o = node * 4;
      const mark = spireMark(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!, spire, scale, index.city.height[node]!);
      if (!mark) continue;
      const { x, z, r, shadow } = mark;
      // Its shadow first, towards the south-east: the taller the spire, the longer.
      const reach = shadow * Math.SQRT1_2;
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.beginPath();
      ctx.moveTo(x + r, z - r);
      ctx.lineTo(x + reach, z + reach);
      ctx.lineTo(x - r, z + r);
      ctx.closePath();
      ctx.fill();
      // Four faces: north and west towards the light, south and east away from it.
      const faces: [number, number, number, number, string][] = [
        [-r, -r, r, -r, lightFace],
        [-r, -r, -r, r, lightFace],
        [-r, r, r, r, darkFace],
        [r, -r, r, r, darkFace],
      ];
      for (const [ax, az, bx, bz, fill] of faces) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.moveTo(x + ax, z + az);
        ctx.lineTo(x + bx, z + bz);
        ctx.lineTo(x, z);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  /**
   * What lies over the ground, in pixels of the screen: sites, previews, frames, arcs, aircraft, words. `moving`:
   * the camera moved a moment ago, so the frame has to be short.
   */
  private paintOver(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, moving: boolean): void {
    const pose = camera.pose;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const toScreen = (x: number, z: number) => camera.toScreen(x, z, pose);
    this.paintAgentTrail(ctx, toScreen, pose.scale, capture);
    this.paintSites(ctx, toScreen, pose.scale);
    this.paintPreview(ctx, toScreen, pose.scale);
    this.paintMarks(ctx, toScreen, pose.scale);
    this.paintArcs(ctx, camera, ratio, capture, moving);
    this.paintAircraft(ctx, toScreen, pose.scale);
    this.paintLabels(ctx, camera, capture);
    // The mark of pointing is a matter of the moment on screen: the postcard leaves it out.
    if (!capture) {
      const target = this.pointerTarget();
      this.pointerDrawn = target;
      if (target) paintPointer(ctx, target, toScreen, pose.scale, this.mayPing ? pointerPing(performance.now()) : null);
    }
  }

  /** A ground picture for a scale the window does not show at the moment (the postcard), not kept. */
  private groundAt(scale: number): GroundCache | null {
    const index = this.index;
    if (!index) return null;
    const bucket = groundScale(scale);
    const picture = groundPicture({ city: index.city, land: this.land, colors: this.colors, palette: this.palette ?? null, states: this.drawnStates, light: this.light, scale: bucket });
    return { key: "", picture, paths: picture.groups.map((g) => ({ color: g.color, path: rectPath(g.rects) })) };
  }

  /** Stripes and dots, small tiles of the screen's pixels, in the ink of the time of day. */
  private patternsFor(ctx: CanvasRenderingContext2D, ratio: number): { hatch: CanvasPattern | null; dots: CanvasPattern | null } {
    const key = `${ratio}|${this.light.night}|${this.light.dusk}`;
    if (this.patterns?.key === key) return this.patterns;
    const doc = this.canvas?.ownerDocument ?? document;
    const ink = patternInk(this.light);
    const size = Math.max(4, Math.round(6 * ratio));
    const stripes = doc.createElement("canvas");
    stripes.width = stripes.height = size;
    const s = stripes.getContext("2d");
    if (s) {
      s.strokeStyle = ink;
      s.lineWidth = Math.max(1, 1.6 * ratio);
      s.beginPath();
      // Diagonals from the upper left to the lower right, as the hatching of the city and of the legend.
      for (const k of [-size, 0, size]) {
        s.moveTo(k, 0);
        s.lineTo(k + size, size);
      }
      s.stroke();
    }
    const dotsTile = doc.createElement("canvas");
    dotsTile.width = dotsTile.height = size;
    const d = dotsTile.getContext("2d");
    if (d) {
      d.fillStyle = ink;
      d.beginPath();
      d.arc(size / 2, size / 2, Math.max(0.8, 1.1 * ratio), 0, Math.PI * 2);
      d.fill();
    }
    this.patterns = { key, hatch: ctx.createPattern(stripes, "repeat"), dots: ctx.createPattern(dotsTile, "repeat") };
    return this.patterns;
  }

  private paintLandmarks(ctx: CanvasRenderingContext2D, scale: number): void {
    const index = this.index;
    if (!index || this.landmarks.length === 0) return;
    const { lot } = index.city;
    const states = this.drawnStates;
    ctx.fillStyle = this.light.dusk ? "rgba(224,173,58,0.55)" : THEME.landmark;
    for (const i of this.landmarks) {
      if (states && states[i]! & NodeState.Hidden) continue;
      const o = i * 4;
      const w = lot[o + 2]!;
      const d = lot[o + 3]!;
      if (Math.min(w, d) * scale < LANDMARK_MIN_PX) continue;
      // A band of gold along the northern edge of the roof, as the band of a landmark in the city.
      const band = Math.max(0.35, Math.min(w, d) * 0.14);
      ctx.fillRect(lot[o]!, lot[o + 1]!, w, band);
    }
  }

  private paintAirport(ctx: CanvasRenderingContext2D): void {
    const site = this.traffic?.site;
    if (!site) return;
    const n = this.light.night;
    const color = (kind: number) => {
      const key = kind === Surface.Runway ? "runway" : kind === Surface.Taxiway ? "taxiway" : "apron";
      const hex = townColor(key, n);
      return this.light.dusk ? dim(hex, 0.32) : hex;
    };
    for (const s of site.surfaces) {
      if (s.kind === Surface.Stand || s.kind === Surface.Pad) continue;
      ctx.fillStyle = color(s.kind);
      ctx.fillRect(s.rect[0], s.rect[1], s.rect[2], s.rect[3]);
    }
    // What is built, seen from above: the terminal, the tower, the bridges.
    ctx.fillStyle = this.light.dusk ? "#2a313c" : n ? "#4a525d" : "#c9ced4";
    for (const b of site.boxes) {
      if (b.part === 7 || b.part === 6) continue;
      ctx.fillRect(b.box[0], b.box[2], b.box[3] - b.box[0], b.box[5] - b.box[2]);
    }
  }

  private paintAircraft(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const traffic = this.traffic;
    if (!traffic) return;
    const A = AIRPORT.aircraft;
    const accent = this.light.night || this.light.dusk ? AGENT_COLOR.night : AGENT_COLOR.day;
    // The small aircraft of tool calls after those of the agents: half their size, with a ring while a call runs.
    const all: [AircraftPose, number, boolean][] = traffic.aircraft.map((a) => [a, 1, false]);
    for (const a of traffic.shuttles) all.push([a, AIRPORT.shuttle.scale, a.running > 0]);
    for (const [a, size, lit] of all) {
      if (a.phase === "away" || a.fade < 0.5) continue;
      const [x, y] = toScreen(a.x, a.z);
      const len = Math.max(size < 1 ? 4 : 6, A.length * size * scale);
      const span = Math.max(size < 1 ? 3.5 : 5, A.span * size * scale);
      ctx.save();
      ctx.translate(x, y);
      if (lit) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, len * 0.72 + 2, 0, 2 * Math.PI);
        ctx.stroke();
      }
      // Heading 0 faces +z, which is down on the map.
      ctx.rotate(-a.heading);
      ctx.fillStyle = this.light.dusk ? "#c8ccd4" : "#f3f3ef";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.beginPath();
      // Fuselage along +y, wings across, tail at the back.
      ctx.moveTo(0, len / 2);
      ctx.lineTo(len * 0.06, len * 0.1);
      ctx.lineTo(span / 2, -len * 0.02);
      ctx.lineTo(span / 2, -len * 0.1);
      ctx.lineTo(len * 0.06, -len * 0.06);
      ctx.lineTo(len * 0.05, -len * 0.38);
      ctx.lineTo(span * 0.18, -len * 0.48);
      ctx.lineTo(-span * 0.18, -len * 0.48);
      ctx.lineTo(-len * 0.05, -len * 0.38);
      ctx.lineTo(-len * 0.06, -len * 0.06);
      ctx.lineTo(-span / 2, -len * 0.1);
      ctx.lineTo(-span / 2, -len * 0.02);
      ctx.lineTo(-len * 0.06, len * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  /** The agent's trail over the map; a postcard shows it standing still. */
  private paintAgentTrail(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number, capture: boolean): void {
    const index = this.index;
    if (!index || !this.trail || !this.canvas) return;
    this.trailGlow ??= glowSprite(this.canvas.ownerDocument);
    const drawn = paintTrail(ctx, this.trail, index.city.lot, this.drawnStates, toScreen, scale, this.trailGlow, !capture && this.mayPulse ? performance.now() : null);
    if (!capture) this.trailDrawn = drawn;
  }

  private paintSites(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const pic = this.sitePic;
    const index = this.index;
    if (!pic || !index) return;
    const states = this.drawnStates;
    const open = this.openSlots(scale);
    const dusk = this.light.dusk;
    for (const c of pic.cages) {
      if (c.slot > 0 && !open.has(c.slot)) continue;
      if (states && c.node > 0 && c.node < states.length && states[c.node]! & NodeState.Hidden) continue;
      const [x0, y0] = toScreen(c.x, c.z);
      const [x1, y1] = toScreen(c.x + c.w, c.z + c.d);
      const w = Math.max(3, x1 - x0);
      const h = Math.max(3, y1 - y0);
      const dimmed = states && c.node > 0 && c.node < states.length && states[c.node]! & NodeState.Dimmed;
      ctx.globalAlpha = dimmed ? 0.45 : 1;
      if (c.style === CageStyle.Fence) {
        // A barrier: red and white.
        ctx.lineWidth = 2;
        ctx.strokeStyle = SITE_COLORS.barrierWhite;
        ctx.setLineDash([]);
        ctx.strokeRect(x0, y0, w, h);
        ctx.strokeStyle = SITE_COLORS.barrierRed;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(x0, y0, w, h);
      } else {
        // A scaffold: a frame of tubes around the body, with its bays.
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = dusk ? SITE_COLORS.tubeDusk : THEME.scaffold;
        ctx.setLineDash([Math.max(2, 2.4 * scale * 0.6), 2]);
        ctx.strokeRect(x0 - 1.5, y0 - 1.5, w + 3, h + 3);
      }
    }
    ctx.setLineDash([]);
    for (const p of pic.props) {
      if (p.slot > 0 && !open.has(p.slot)) continue;
      const [x, y] = toScreen(p.x, p.z);
      if (p.kind === PropKind.Crane) {
        // The jib of a tower crane, seen from above, with its mast at the foot.
        const len = Math.max(10, p.b * scale);
        const cos = Math.cos(p.heading);
        const sin = Math.sin(p.heading);
        ctx.strokeStyle = dusk ? SITE_COLORS.tubeDusk : SITE_COLORS.machine;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - cos * len * 0.25, y - sin * len * 0.25);
        ctx.lineTo(x + cos * len, y + sin * len);
        ctx.stroke();
        ctx.fillStyle = dusk ? SITE_COLORS.tubeDusk : SITE_COLORS.machine;
        ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
      } else if (p.kind === PropKind.Excavator) {
        const s = Math.max(5, 3 * p.a * scale);
        ctx.fillStyle = dusk ? SITE_COLORS.tubeDusk : SITE_COLORS.machine;
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
      } else if (p.kind === PropKind.Pit) {
        const w = Math.max(4, p.a * scale);
        const h = Math.max(4, p.b * scale);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.heading);
        ctx.fillStyle = dusk ? "#2b2620" : SITE_COLORS.earth;
        ctx.fillRect(-w / 2, -h / 2, w, h);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Summarised districts whose sites show: those large on screen, as in the city. */
  private openSlots(scale: number): Set<number> {
    const out = new Set<number>();
    for (const s of this.sitePic?.summaries ?? []) if (Math.sqrt(s.w * s.d) * scale >= OPEN_FROM_PX) out.add(s.slot);
    return out;
  }

  private paintPreview(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const pic = this.shown;
    const index = this.index;
    if (!pic || !index) return;
    const { lot } = index.city;
    const night = this.light.night || this.light.dusk;
    const rectOf = (x: number, z: number, w: number, d: number): [number, number, number, number] => {
      const [x0, y0] = toScreen(x, z);
      return [x0, y0, Math.max(2, w * scale), Math.max(2, d * scale)];
    };
    const patterns = this.patternsFor(ctx, this.ratio);
    for (const g of pic.ghosts) {
      const o = g.node * 4;
      const [x, y, w, h] = rectOf(g.x, g.z, g.w ?? lot[o + 2]!, g.d ?? lot[o + 3]!);
      if (g.look === GhostLook.Leaves) {
        // It stands here and would go: pale, with the dashed outline of its lot.
        ctx.fillStyle = night ? "rgba(20,26,34,0.6)" : "rgba(255,255,255,0.62)";
        ctx.fillRect(x, y, w, h);
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = night ? "#9aa4b2" : "#5b6673";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
        continue;
      }
      const blocked = g.look === GhostLook.Blocked;
      const estimate = g.look === GhostLook.Estimate;
      ctx.globalAlpha = estimate ? 0.45 : 0.62;
      ctx.fillStyle = blocked ? DRAG_COLORS.warn : this.colorOfNode(g.node);
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
      if ((blocked || estimate) && patterns.hatch) {
        patterns.hatch.setTransform(new DOMMatrix([1 / this.ratio, 0, 0, 1 / this.ratio, 0, 0]));
        ctx.fillStyle = patterns.hatch;
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeStyle = blocked ? DRAG_COLORS.warn : DRAG_COLORS.accent;
      ctx.lineWidth = 2;
      if (estimate) ctx.setLineDash([4, 3]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
    }
    for (const b of pic.boxes) {
      const [x, y, w, h] = rectOf(b.x, b.z, b.w, b.d);
      ctx.strokeStyle = b.look === BoxLook.Leaves ? (night ? "#9aa4b2" : "#5b6673") : DRAG_COLORS.accent;
      ctx.globalAlpha = b.look === BoxLook.Estimate ? 0.7 : 1;
      ctx.lineWidth = 1.6;
      ctx.setLineDash(b.look === BoxLook.Estimate ? [2, 3] : [5, 3]);
      if (b.look === BoxLook.Floor) {
        ctx.fillStyle = "rgba(255,138,31,0.16)";
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeRect(x, y, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    this.paintMarkList(ctx, pic.marks, rectOf);
    for (const arrow of pic.arrows ?? []) {
      const [x0, y0] = toScreen(arrow.x0, arrow.z0);
      const [x1, y1] = toScreen(arrow.x1, arrow.z1);
      ctx.strokeStyle = DRAG_COLORS.accent;
      ctx.fillStyle = DRAG_COLORS.accent;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      const angle = Math.atan2(y1 - y0, x1 - x0);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - 8 * Math.cos(angle - 0.4), y1 - 8 * Math.sin(angle - 0.4));
      ctx.lineTo(x1 - 8 * Math.cos(angle + 0.4), y1 - 8 * Math.sin(angle + 0.4));
      ctx.closePath();
      ctx.fill();
    }
  }

  private paintMarks(ctx: CanvasRenderingContext2D, toScreen: (x: number, z: number) => [number, number], scale: number): void {
    const index = this.index;
    if (!index) return;
    const rectOf = (x: number, z: number, w: number, d: number): [number, number, number, number] => {
      const [x0, y0] = toScreen(x, z);
      return [x0, y0, Math.max(2, w * scale), Math.max(2, d * scale)];
    };
    // Frames of a lens on lots (lens Changes), under the selection.
    this.paintMarkList(ctx, this.lensMarks, rectOf);
    // The selection and what the pointer is on: a frame with a halo, so it reads on every ground.
    const { lot, kind } = index.city;
    const states = this.drawnStates;
    const ink = selectionInk(this.light);
    const halo = selectionHalo(this.light);
    for (const i of this.marked) {
      const s = states ? states[i]! : 0;
      const o = i * 4;
      const [x, y, w, h] = rectOf(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!);
      const selected = (s & NodeState.Selected) !== 0;
      const building = kind[i] === NodeKind.Building;
      const width = selected ? (building ? 2 : 2.5) : 1.4;
      ctx.lineWidth = width + 2.5;
      ctx.strokeStyle = halo;
      ctx.strokeRect(x - width / 2, y - width / 2, w + width, h + width);
      ctx.lineWidth = width;
      ctx.strokeStyle = selected ? ink : this.light.dusk || this.light.night ? "rgba(255,255,255,0.85)" : "rgba(28,38,48,0.8)";
      ctx.strokeRect(x - width / 2, y - width / 2, w + width, h + width);
    }
    // The building whose code is open carries the mark of the floor being read.
    if (this.cut && this.cut.node > 0 && this.cut.node < index.city.nodeCount) {
      const o = this.cut.node * 4;
      const [x, y, w, h] = rectOf(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.strokeStyle = THEME.floorMark;
      ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);
      ctx.setLineDash([]);
    }
  }

  private paintMarkList(ctx: CanvasRenderingContext2D, marks: readonly PreviewMark[], rectOf: (x: number, z: number, w: number, d: number) => [number, number, number, number]): void {
    for (const m of marks) {
      const [x, y, w, h] = rectOf(m.x, m.z, m.w, m.d);
      const color = m.color ?? (m.style === MarkStyle.Blocked ? DRAG_COLORS.warn : DRAG_COLORS.accent);
      ctx.strokeStyle = color;
      ctx.setLineDash([]);
      switch (m.style) {
        case MarkStyle.Free:
        case MarkStyle.Partner:
          ctx.lineWidth = 1;
          ctx.globalAlpha = 0.85;
          ctx.strokeRect(x, y, w, h);
          ctx.globalAlpha = 1;
          break;
        case MarkStyle.Home: {
          // Corners only.
          const c = Math.max(3, Math.min(w, h) * 0.3);
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]] as const) {
            ctx.moveTo(cx + sx * c, cy);
            ctx.lineTo(cx, cy);
            ctx.lineTo(cx, cy + sy * c);
          }
          ctx.stroke();
          break;
        }
        case MarkStyle.Target:
          ctx.lineWidth = 2.5;
          ctx.strokeRect(x, y, w, h);
          break;
        case MarkStyle.Blocked:
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, w, h);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + w, y + h);
          ctx.moveTo(x + w, y);
          ctx.lineTo(x, y + h);
          ctx.stroke();
          break;
        case MarkStyle.Dashed:
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 3]);
          ctx.strokeRect(x, y, w, h);
          break;
        case MarkStyle.Area:
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(x, y, w, h);
          break;
        case MarkStyle.Brownfield:
          ctx.lineWidth = 1.8;
          ctx.strokeRect(x - 2, y - 2, w + 4, h + 4);
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 2]);
          ctx.strokeRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2));
          break;
        default:
          break;
      }
    }
    ctx.setLineDash([]);
  }

  /**
   * The arcs: stroked in every frame while that is quick, as a picture of their own when it is not
   * (`flat-arc-layer.ts`). A postcard strokes them at its own size.
   */
  private paintArcs(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, moving: boolean): void {
    const curves = this.curves;
    if (capture) {
      if (curves.length > 0 && !this.growTiles) this.strokeAllArcs(ctx, camera, ratio);
      return;
    }
    if (curves.length === 0 || this.growTiles) {
      this.dropArcLayer();
      return;
    }
    const guess = this.arcsMeasured === this.arcVersion ? this.arcsMs : curves.length * this.arcCurveMs;
    this.arcLayerOn = arcLayerWanted(this.arcLayerOn, guess);
    if (this.arcLayerOn && this.paintArcLayer(ctx, camera, ratio, moving)) return;
    this.dropArcLayer();
    // The cost is taken with the pixels set (a read back before and after), at rest and now and then while moving.
    const measure = !moving || this.frameCount % 8 === 0;
    if (measure) ctx.getImageData(0, 0, 1, 1);
    const t0 = performance.now();
    this.strokeAllArcs(ctx, camera, ratio);
    if (measure) {
      ctx.getImageData(0, 0, 1, 1);
      this.noteArcCost(performance.now() - t0);
    }
  }

  /** A picture of the arcs is being painted, or will be in this frame: the scale changes. */
  private arcsBusy(): boolean {
    return this.arcLayerOn && this.curves.length > 0 && !this.growTiles && (this.arcBack !== null || performance.now() - this.scaledAt < SNAPSHOT_SETTLE_MS);
  }

  private strokeAllArcs(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number): void {
    const { scale, x, z } = camera.pose;
    strokeArcs(ctx, this.curves, 0, this.curves.length, scale, camera.width / 2 - x * scale, camera.height / 2 - z * scale, this.thinArcWidth(ratio));
  }

  /** The fine arcs among very many are one pixel of the screen wide (`thinRunWidth`). */
  private thinArcWidth(ratio: number): number {
    return this.fineArcs > 0 ? thinRunWidth(ratio) : 0;
  }

  private noteArcCost(ms: number): void {
    this.arcsMs = ms;
    this.arcsMeasured = this.arcVersion;
    if (this.curves.length > 0) this.arcCurveMs = Math.min(1, Math.max(0.001, ms / this.curves.length));
  }

  /**
   * The arcs as a picture: shows the one it has, shifted and scaled to the pose of the camera, and paints the next
   * behind it while that one does not serve the pose (`arcLayerState`), a few milliseconds per frame. New arcs have
   * no picture yet: theirs is shown while it fills. False when the picture cannot be made.
   */
  private paintArcLayer(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, moving: boolean): boolean {
    const { width, height, pose } = camera;
    const serves = (p: ArcPicture | null): boolean => p !== null && p.version === this.arcVersion && p.width === width && p.height === height;
    if (!serves(this.arcFront)) this.arcFront = this.retireArcPicture(this.arcFront);
    if (!serves(this.arcBack)) this.arcBack = this.retireArcPicture(this.arcBack);
    let front = this.arcFront;
    let back = this.arcBack;
    // Where the camera is going: a picture aimed there is the one to show when it arrives.
    const aim = this.poseAhead(this.arcPaintMs * ARC_LAYER_LEAD);
    const zooming = aim.scale !== pose.scale || performance.now() - this.scaledAt < SNAPSHOT_SETTLE_MS;
    const lasting = (p: ArcPicture): boolean => !p.passing && arcLayerState(p, pose, width, height).fresh;
    if (!back && !(front && (lasting(front) || (zooming && poseEquals(front.pose, aim))))) {
      back = this.arcBack = this.newArcPicture(aim, width, height, ratio, zooming);
      if (!back) return false;
    }
    if (back) {
      this.strokeArcSlice(back, arcSliceMs(moving, this.worldFrameMs));
      if (back.next >= this.curves.length) {
        // What stroking them on the screen alone would cost, about: arcs run through the picture, so by its length,
        // not its area. A draft says nothing about that.
        if (back.draft === 0) {
          this.noteArcCost(back.ms * Math.sqrt((width * height) / ((width + 2 * back.marginX) * (height + 2 * back.marginY))));
          const fine = this.fineArcs;
          if (fine > 0 && back.fineMs > 0) this.arcFineMs = back.fineMs / fine;
          if (fine > 0 && fine < this.curves.length && back.ms > back.fineMs) this.arcLeadMs = (back.ms - back.fineMs) / (this.curves.length - fine);
        }
        this.arcPaintMs = Math.min(1000, performance.now() - back.started);
        this.retireArcPicture(front);
        front = this.arcFront = back;
        back = this.arcBack = null;
      }
    }
    const shown = front ?? back;
    if (shown) {
      const { a, e, f, sharp } = arcLayerState(shown, pose, width, height);
      const w = shown.canvas.width / shown.ratio;
      const h = shown.canvas.height / shown.ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (sharp && shown.ratio === ratio) {
        // Pixel on pixel: the picture is what stroking at this pose would give.
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(shown.canvas, Math.round(e * ratio) / ratio, Math.round(f * ratio) / ratio, w, h);
        ctx.imageSmoothingEnabled = true;
      } else {
        ctx.imageSmoothingEnabled = smoothScaled((a * ratio) / shown.ratio);
        ctx.drawImage(shown.canvas, e, f, w * a, h * a);
        ctx.imageSmoothingEnabled = true;
      }
    }
    // On with the next picture in the next frame; and a finished one may already be behind the camera. At rest with
    // nothing to paint the canvas kept for the next one is given back.
    if (back || (front && !lasting(front))) this.invalidate();
    else if (!moving && this.arcSpare) this.arcSpare = releaseCanvas(this.arcSpare);
    return true;
  }

  /** Strokes the next curves into a picture until the time is used up; the pixels are set after every part. */
  private strokeArcSlice(pic: ArcPicture, budgetMs: number): void {
    const curves = this.curves;
    const { ctx } = pic;
    const scale = pic.pose.scale;
    const ox = pic.width / 2 + pic.marginX - pic.pose.x * scale;
    const oy = pic.height / 2 + pic.marginY - pic.pose.z * scale;
    const thin = this.thinArcWidth(pic.ratio);
    ctx.setTransform(pic.ratio, 0, 0, pic.ratio, 0, 0);
    // Among very many arcs the fine ones come first and those drawn in full last, at many times the cost each: a
    // part ends where the kinds change. In a draft every arc is one thin stroke, whatever its kind.
    const fine = this.fineArcs;
    const guessLead = fine === 0 ? this.arcCurveMs : pic.draft > 0 ? this.arcFineMs : this.arcLeadMs;
    const t0 = performance.now();
    let now = t0;
    for (let first = true; pic.next < curves.length; first = false) {
      const part = arcSlicePart(pic.next, fine, curves.length, pic.fineMs, pic.ms - pic.fineMs, this.arcFineMs, guessLead);
      const n = arcChunk(part.curveMs, budgetMs - (now - t0), first);
      if (n === 0) break;
      const end = Math.min(part.limit, pic.next + n);
      strokeArcs(ctx, curves, pic.next, end, scale, ox, oy, thin, pic.draft);
      ctx.getImageData(0, 0, 1, 1);
      const then = performance.now();
      if (pic.next < fine) pic.fineMs += then - now;
      pic.ms += then - now;
      pic.next = end;
      now = then;
    }
  }

  /**
   * An empty picture of the arcs for a pose, on the canvas kept for it or a new one. `passing`: the scale is
   * changing, the picture has to be quick (`flat-arc-layer.ts`).
   */
  private newArcPicture(pose: FlatPose, width: number, height: number, ratio: number, passing: boolean): ArcPicture | null {
    const doc = this.canvas?.ownerDocument;
    if (!doc) return null;
    const size: ArcLayerSize = arcLayerSize(width, height, ratio, passing ? ARC_LAYER_ZOOM_MARGIN : ARC_LAYER_MARGIN);
    const draft = passing && this.fineArcs > 0 ? draftWidth(size.ratio) : 0;
    const canvas = this.arcSpare ?? doc.createElement("canvas");
    this.arcSpare = null;
    // Its pixels are read after every part painted (the clock), so it is kept where reading is quick.
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    if (canvas.width !== size.pixelWidth || canvas.height !== size.pixelHeight) {
      canvas.width = size.pixelWidth;
      canvas.height = size.pixelHeight;
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    return { canvas, ctx, ratio: size.ratio, version: this.arcVersion, next: 0, ms: 0, fineMs: 0, started: performance.now(), passing, draft, pose, width, height, marginX: size.marginX, marginY: size.marginY };
  }

  /** Puts the canvas of a picture no longer shown aside for the next one; a second one gives its memory back. */
  private retireArcPicture(pic: ArcPicture | null): null {
    if (!pic) return null;
    if (this.arcSpare) releaseCanvas(pic.canvas);
    else this.arcSpare = pic.canvas;
    return null;
  }

  private dropArcLayer(): void {
    for (const canvas of [this.arcFront?.canvas, this.arcBack?.canvas, this.arcSpare]) if (canvas) releaseCanvas(canvas);
    this.arcFront = null;
    this.arcBack = null;
    this.arcSpare = null;
  }

  // --- labels ----------------------------------------------------------------------------------------------

  private measure = (text: string): number => {
    let w = this.measured.get(text);
    if (w !== undefined) return w;
    if (!this.measureCtx) {
      const c = (this.canvas?.ownerDocument ?? document).createElement("canvas").getContext("2d");
      if (!c) return text.length * 0.55;
      c.font = `600 100px ${FONT}`;
      this.measureCtx = c;
    }
    w = this.measureCtx.measureText(text).width / 100;
    this.measured.set(text, w);
    return w;
  };

  private paintLabels(ctx: CanvasRenderingContext2D, camera: FlatCamera, capture: boolean): void {
    const index = this.index;
    if (!index) return;
    const city = index.city;
    const states = this.drawnStates;
    const styles = city.stage === "site" ? FLAT_SITE_STYLES : FLAT_STYLES;
    const lens = camera.labelView();
    const view: LabelView = { viewProjection: lens.viewProjection, eye: lens.eye, pixelsPerMetre: lens.pixelsPerMetre, width: camera.width, height: camera.height, ...(capture ? {} : { blocked: this.keepOut }) };
    // The names keep clear of the tallest spires as drawn at this scale, as in the city.
    const keepOut = flatSpireKeepOut(this.tallSpires, city, camera.pose.scale, states);
    if (keepOut.length > 0) view.spires = keepOut;
    const night = this.light.night;
    const asking = this.light.dusk;
    const badges: LabelCandidate[] = [];
    for (const l of this.arcLabels) {
      if (!Number.isInteger(l.node) || l.node < 0 || l.node >= city.nodeCount) continue;
      const [x, z] = arcLabelPoint(index, l.node, l.at);
      badges.push({ node: l.node, kind: LabelKind.Badge, text: l.text, anchor: [x, 0, z], extent: 0, ...(l.color ? { color: townRgb(l.color) } : {}) });
    }
    for (const l of this.shown?.labels ?? []) badges.push({ node: l.node, kind: LabelKind.Selected, text: l.text, anchor: l.anchor, extent: 0, color: townRgb(DRAG_COLORS.ink), colorNight: townRgb(DRAG_COLORS.inkNight) });
    const selected = city.stage === "full" ? selectedCandidates(index, this.marked.filter((i) => states && states[i]! & NodeState.Selected), this.signMarks) : [];
    // Names abroad, of agents at their aircraft and of building sites are signs: gone while a lens asks.
    const tags: LabelCandidate[] = [];
    if (!asking) {
      for (const t of this.land?.tags ?? []) tags.push({ node: 0, kind: LabelKind.Landmark, thin: true, text: signText(t.text), anchor: t.anchor, extent: t.extent, color: townRgb(THEME.labelRegion), colorNight: townRgb("#8e9cae") });
      for (const a of this.traffic?.aircraft ?? []) if (a.phase === "gate" && a.name !== "") tags.push({ node: 0, kind: LabelKind.Landmark, thin: true, text: signText(a.name), anchor: [a.x, 0, a.z - AIRPORT.aircraft.length * 0.7], extent: AIRPORT.aircraft.length, color: townRgb(AGENT_COLOR.day), colorNight: townRgb(AGENT_COLOR.night) });
      // Small aircraft carry a name only while those of several agents stand there.
      this.traffic?.padNames().forEach((text, k) => {
        const a = this.traffic!.shuttles[k]!;
        const extent = AIRPORT.aircraft.length * AIRPORT.shuttle.scale;
        if (text !== "") tags.push({ node: 0, kind: LabelKind.Landmark, thin: true, text: signText(text), anchor: [a.x, 0, a.z - extent * 0.9], extent, color: townRgb(AGENT_COLOR.day), colorNight: townRgb(AGENT_COLOR.night) });
      });
      for (const t of this.sitePic?.tags ?? []) tags.push({ node: t.node, kind: LabelKind.Landmark, text: signText(t.text, 34), anchor: t.anchor, extent: t.extent, color: townRgb(SITE_COLORS.ink), colorNight: townRgb(SITE_COLORS.inkNight) });
    }
    // Signs of buildings large on screen: only in the tiles in view, and not while a lens asks.
    let named: LabelCandidate[] = [];
    if (city.stage === "full" && !asking) {
      const lod = new Uint8Array(index.tileCount);
      const visible = capture ? new Uint8Array(index.tileCount) : this.visibleTiles;
      if (capture) {
        const v = camera.visible();
        tilesInView(index, v.minX, v.minZ, v.maxX, v.maxZ, visible);
      }
      for (let t = 0; t < lod.length; t++) lod[t] = visible[t] ? TileLod.Near : TileLod.Culled;
      named = signCandidates(index, view, { lod, states, limit: (styles[LabelKind.Sign].max ?? 36) * 3, marks: this.signMarks });
    }
    const candidates = [...badges, ...this.own, ...selected, ...tags, ...named];
    const placed = placeLabels(candidates, view, this.measure, states, undefined, styles);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const dark = night || asking;
    for (const label of placed) {
      const cand = candidates[label.candidate]!;
      const alpha = states && states[cand.node]! & NodeState.Dimmed ? 0.45 : 1;
      const own = dark ? (cand.colorNight ?? cand.color) : cand.color;
      // The same dress as in the city (`flatLabelPaint`): a board with a frame in its tube and a shadow by day, lit
      // letters and a light around the board at night.
      const hex = cand.kind === LabelKind.Sign || cand.kind === LabelKind.City ? city.palette[city.color[cand.node] ?? -1] : undefined;
      const paint = flatLabelPaint(cand.kind, label.plate === true, this.light, own, hex ? townRgb(hex) : null, cand.thin === true);
      ctx.font = `600 ${label.size}px ${FONT}`;
      ctx.globalAlpha = alpha;
      const lines = label.lines ?? [{ text: cand.text, width: label.width }];
      const stack = ((lines.length - 1) * label.size * LABEL_LINE_HEIGHT) / 2;
      if (label.plate) {
        const w = label.width + 2 * PLATE_PAD_X;
        const h = label.size * 1.1 + 2 * PLATE_PAD_Y + stack * 2;
        const width = paint.rimWidth;
        ctx.beginPath();
        ctx.roundRect(label.x - w / 2, label.y - h / 2, w, h, BOARD_RADIUS_PX);
        ctx.fillStyle = plateColor(this.light);
        if (paint.shadow) {
          ctx.shadowColor = css(SIGN_SHADOW, 0.3);
          ctx.shadowBlur = SHADOW_REACH_PX;
          ctx.shadowOffsetY = SHADOW_DROP_PX;
        }
        ctx.fill();
        ctx.shadowOffsetY = 0;
        ctx.shadowBlur = 0;
        if (paint.glow) {
          ctx.shadowColor = paint.glow.color;
          ctx.shadowBlur = paint.glow.reach;
        }
        ctx.strokeStyle = paint.rim;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.roundRect(label.x - w / 2 - width / 2, label.y - h / 2 - width / 2, w + width, h + width, BOARD_RADIUS_PX + width / 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      // Wide capitals (`LabelStyle.tracking`); a canvas without letter spacing draws them a little narrower.
      const tracking = label.tracking ?? 0;
      const spaced = tracking > 0 && "letterSpacing" in ctx;
      if (spaced) ctx.letterSpacing = `${tracking}px`;
      for (let k = 0; k < lines.length; k++) {
        const y = label.y - stack + k * label.size * LABEL_LINE_HEIGHT;
        // The room after the last letter is not part of the word.
        const x = label.x + (spaced ? tracking / 2 : 0);
        if (!label.plate) {
          // A word in a colour of its own (a badge of the relations) needs a wider halo to stand off the lit ground.
          ctx.strokeStyle = labelInk(INK_OF_KIND[cand.kind], this.light).halo;
          ctx.lineWidth = own ? 4.5 : 3;
          ctx.lineJoin = "round";
          ctx.strokeText(lines[k]!.text, x, y);
        }
        ctx.fillStyle = paint.ink;
        if (paint.light) {
          ctx.shadowColor = paint.light;
          ctx.shadowBlur = 3;
        }
        ctx.fillText(lines[k]!.text, x, y);
        ctx.shadowBlur = 0;
      }
      if (spaced) ctx.letterSpacing = "0px";
    }
    ctx.shadowColor = "transparent";
    ctx.globalAlpha = 1;
  }

  // --- input -----------------------------------------------------------------------------------------------

  private rayAt(clientX: number, clientY: number): Ray | null {
    const input = this.input;
    if (!input || !this.index) return null;
    const rect = input.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const [x, z] = this.camera.toWorld(clientX - rect.left, clientY - rect.top);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    // Straight down from above everything: the first thing met is what the map shows on top.
    return { ox: x, oy: 1e4, oz: z, dx: 0, dy: -1, dz: 0 };
  }

  private local(e: { clientX: number; clientY: number }): [number, number] {
    const rect = this.input!.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  private setPose(pose: FlatPose): void {
    const before = this.camera.pose;
    this.camera.pose = this.camera.clamp(pose);
    if (!poseEquals(before, this.camera.pose)) for (const h of this.handlers) h();
    this.invalidate();
  }

  /** A user input moves the camera: a flight ends where it is (rejected), a slow turn hears it was the user. */
  private userMoved(): void {
    this.endFlight(true);
    this.endOrbit("user");
  }

  private endFlight(interrupted: boolean): void {
    const f = this.flight;
    if (!f) return;
    this.flight = null;
    if (interrupted) f.reject(new Error("the flight was interrupted"));
    else f.resolve();
  }

  private endOrbit(end: OrbitEnd): void {
    const done = this.orbitEnd;
    this.orbitEnd = null;
    done?.(end);
  }

  private endGrowth(): void {
    if (this.growTimer !== null) clearTimeout(this.growTimer);
    this.growTimer = null;
    const was = this.growTiles !== null;
    this.growTiles = null;
    const done = this.growDone;
    this.growDone = null;
    done?.();
    if (was) this.invalidate();
  }

  private canAnimate(): boolean {
    return this.state === "ok" && !document.hidden && !reducedMotion();
  }

  private resetCamera(): void {
    const index = this.index;
    if (!index) return;
    this.setPose(this.camera.framing(boxOfNodes(index, [0]), "land", this.insetsNow()));
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.held || !this.index) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.glide = null;
    if (this.pointers.size === 1) {
      this.press = { x: e.clientX, y: e.clientY, panning: false };
      this.velocity = { vx: 0, vy: 0, at: performance.now() };
    } else if (this.pointers.size === 2) this.startPinch();
  };

  private startPinch(): void {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return;
    this.pinch = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.press = null;
    this.userMoved();
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    const last = this.pointers.get(e.pointerId);
    if (!last || this.held) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    last.x = e.clientX;
    last.y = e.clientY;
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      if (!a || !b) return;
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const [lx, ly] = this.local({ clientX: cx, clientY: cy });
      let pose = this.camera.zoomedAt(distance / this.pinch.distance, lx, ly);
      pose = this.camera.panned(cx - this.pinch.x, cy - this.pinch.y, pose);
      this.pinch = { distance, x: cx, y: cy };
      this.zoomTarget = null;
      this.setPose(pose);
      return;
    }
    const press = this.press;
    if (!press) return;
    if (!press.panning) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < PAN_SLOP_PX) return;
      press.panning = true;
      this.userMoved();
      this.zoomTarget = null;
      // The slop counts: the ground under the pointer is where it was pressed.
      this.setPose(this.camera.panned(e.clientX - press.x - dx, e.clientY - press.y - dy));
    }
    const now = performance.now();
    const dt = Math.max(1, now - this.velocity.at);
    // Speed of the last moves, smoothed: what a fling carries on with.
    const k = Math.min(1, dt / 50);
    this.velocity = { vx: this.velocity.vx * (1 - k) + (dx / dt) * 1000 * k, vy: this.velocity.vy * (1 - k) + (dy / dt) * 1000 * k, at: now };
    this.setPose(this.camera.panned(dx, dy));
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pointers.size === 1) {
      // One finger of a pinch stays: it pans on from where it is.
      const [rest] = [...this.pointers.values()];
      this.pinch = null;
      if (rest) this.press = { x: rest.x, y: rest.y, panning: true };
      return;
    }
    if (this.pointers.size > 0) return;
    const press = this.press;
    this.press = null;
    this.pinch = null;
    if (press?.panning && this.canAnimate() && performance.now() - this.velocity.at < 60) {
      const speed = Math.hypot(this.velocity.vx, this.velocity.vy);
      if (speed > 200) {
        this.glide = { vx: this.velocity.vx, vy: this.velocity.vy, last: performance.now() };
        this.invalidate();
      }
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.index) return;
    e.preventDefault();
    this.userMoved();
    this.glide = null;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.camera.height : 1;
    const factor = Math.exp(-e.deltaY * unit * WHEEL_ZOOM);
    const [x, y] = this.local(e);
    const from = this.zoomTarget ?? this.camera.pose;
    const to = this.camera.zoomedAt(factor, x, y, from);
    if (!this.canAnimate()) return this.setPose(to);
    this.zoomTarget = to;
    this.invalidate();
  };

  private readonly onContextMenu = (e: Event): void => {
    // The right button pans like the left one; no menu of the browser over the city.
    e.preventDefault();
  };

  private readonly onVisibility = (): void => {
    if (!document.hidden) this.invalidate();
  };

  private siteStats(): ConstructionStats {
    const pic = this.sitePic;
    const props = (kind: number) => pic?.props.filter((p) => p.kind === kind).length ?? 0;
    return {
      sites: pic?.sites ?? 0,
      scaffolds: pic?.cages.filter((c) => c.style === CageStyle.Scaffold).length ?? 0,
      barriers: pic?.cages.filter((c) => c.style === CageStyle.Fence).length ?? 0,
      cranes: props(PropKind.Crane),
      excavators: props(PropKind.Excavator),
      signs: props(PropKind.Sign),
      pits: props(PropKind.Pit),
      // No workers walk on the map: nothing moves by itself there.
      workers: 0,
      summarised: pic?.summaries.length ?? 0,
      open: pic ? this.openSlots(this.camera.pose.scale).size : 0,
      working: false,
      moving: false,
      omitted: pic?.omitted ?? 0,
    };
  }
}

function dim(hex: string, k: number): string {
  const [r, g, b] = townRgb(hex);
  return css([r * k, g * k, b * k]);
}
