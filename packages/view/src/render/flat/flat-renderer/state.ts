/**
 * The state of the 2D map that more than one place reads or sets (the renderer itself counts as one, for mounting,
 * disposing and `stats()`): the city and its index, the states and colours as drawn, the light, the camera, previews
 * and marks, what was painted last. What one part alone uses lives in that part. The renderer (`../flat-renderer.ts`)
 * makes one and hands it to every part.
 */

import type { AgentCall, AgentPresence, AirportTraffic } from "../../airport.js";
import type { CityIndex } from "../../city-index.js";
import type { ConstructionSites, SitePicture } from "../../construction.js";
import type { Cutaway } from "../../cutaway.js";
import type { CoverRect } from "../../framing.js";
import type { LabelCandidate, SignMark, Spire } from "../../labels-layout.js";
import type { LandScene } from "../../land-scene.js";
import type { DragPicture, GroundLot } from "../../lots.js";
import type { PlanPicture, PlanPreview } from "../../plan.js";
import type { PointerTarget } from "../../pointer-mark.js";
import type { PreviewMark, PreviewPicture } from "../../preview.js";
import type { TrailPicture } from "../../trail.js";
import type { ArcLabel, DragPreviewState } from "../../types.js";
import type { FlatArc } from "../flat-arcs.js";
import { FlatCamera } from "../flat-camera.js";
import type { FlatLight } from "../flat-paint.js";
import { LIT_MIN_PX } from "../flat-scene.js";
import { WORLD_TILE_MS } from "../flat-slice.js";
import type { State, TileCache } from "./common.js";

/** What the renderer and its parts share. */
export class MapState {
  state: State = "unmounted";
  input: HTMLCanvasElement | null = null;
  canvas: HTMLCanvasElement | null = null;
  ctx: CanvasRenderingContext2D | null = null;
  ratio = 1;
  readonly camera = new FlatCamera();
  index: CityIndex | null = null;
  land: LandScene | null = null;
  states: Uint8Array | null = null;
  /** States as drawn: those of the lens with the buildings a preview shows elsewhere hidden. */
  drawnStates: Uint8Array | null = null;
  /** The least size of a lit building for the states drawn (`litMinPx`). */
  litMin = LIT_MIN_PX;
  colors: Uint16Array | null = null;
  palette: string[] | undefined;
  arcLabels: ReadonlyArray<ArcLabel> = [];
  curves: FlatArc[] = [];
  /** How many of them are fine lines: among very many arcs all but the leading ones (`leadingArcs`). */
  fineArcs = 0;
  /** The arcs are shown as a picture while stroking them costs too much for every frame (`flat-arc-layer.ts`). */
  arcLayerOn = false;
  keepOut: { x: number; y: number; width: number; height: number }[] = [];
  /** What the window lays over the canvas, asked for at each framing. */
  frameCover: (() => readonly CoverRect[]) | null = null;
  light: FlatLight = { night: false, dusk: false };
  cut: Cutaway | null = null;
  held = false;
  groundVersion = 0;
  /** Counts up whenever ground or buildings look different, so a picture of them is painted anew. */
  worldVersion = 0;
  /** What ground and buildings took of the frame being drawn: painting them, or painting on at their picture. */
  worldFrameMs = 0;
  /** What a tile of buildings cost in the last picture. */
  worldTileMs = WORLD_TILE_MS;
  /** When the camera last stood at another scale than in the frame before (`performance.now()`). */
  scaledAt = -Infinity;
  tiles: (TileCache | null)[] = [];
  visibleTiles: Uint8Array = new Uint8Array(0);
  own: LabelCandidate[] = [];
  landmarks: number[] = [];
  /** Capped buildings and the heights of their spires (`spireOf`). */
  spires: { node: number; spire: number }[] = [];
  /** The tallest spires (`tallSpires`): the names on the map keep clear of their marks (`flatSpireKeepOut`). */
  tallSpires: Spire[] = [];
  /** Nodes with a frame on top: selected and hovered. */
  marked: number[] = [];
  drag: { node: number; x: number; z: number; state: DragPreviewState; lots: ReadonlyArray<GroundLot> | undefined } | null = null;
  dragPic: DragPicture | null = null;
  plan: PlanPreview | null = null;
  planPic: PlanPicture | null = null;
  shown: PreviewPicture | null = null;
  lensMarks: PreviewMark[] = [];
  sites: ConstructionSites | null = null;
  sitePic: SitePicture | null = null;
  /** The agent's trail (`setTrail`); a fresh footprint pulses while a frame of the map costs little. */
  trail: TrailPicture | null = null;
  pulseTimer: ReturnType<typeof setTimeout> | null = null;
  trailDrawn = { prints: 0, floors: 0, glows: 0 };
  /** The node another part of the window points at (`setPointer`), as asked, and the mark as last painted. */
  pointerNode: number | null = null;
  pointerDrawn: PointerTarget | null = null;
  agents: readonly AgentPresence[] = [];
  agentCalls: readonly AgentCall[] = [];
  /** Asks for the picture in which a small aircraft that stood after its calls is gone (`AirportTraffic.wakeAt`). */
  airportWake: ReturnType<typeof setTimeout> | undefined;
  traffic: AirportTraffic | null = null;
  growStart = 0;
  growTiles: Float32Array | null = null;
  /**
   * Some buildings rise while the others stand (a build-up with standing nodes, "grown anew"): the rising ones with
   * their starts in seconds. They are left out of the tiles and drawn over them as they rise (`FlatWorld`).
   */
  growNodes: { nodes: Int32Array; starts: Float32Array } | null = null;
  growRise = 0.8;
  /**
   * Seconds at the start of a build-up during which what will rise first goes away ("grown anew", `sinkPlan`): a
   * rising building shrinks back to the middle of its lot, a growing tile fades out. 0: gone at once, as before.
   */
  growSink = 0;
  frameTimes: number[] = [];
  fills = 0;
  readonly handlers = new Set<() => void>();
  patterns: { key: string; hatch: CanvasPattern | null; dots: CanvasPattern | null } | null = null;
  /** Marks after the names on the signs: the signs in the code. */
  signMarks: ReadonlyMap<number, SignMark> | null = null;
}
