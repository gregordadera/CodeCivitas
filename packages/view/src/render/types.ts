/**
 * Renderer interface. Three.js lives only behind it (render/), so the renderer stays replaceable
 * (WebGPU later, 2D fallback map in 1.0).
 *
 * Rules:
 * - A lens change only rewrites per-instance attributes (colour, state), never geometry.
 * - Draw only on change; continuously only during flights, tours or pulse animations.
 * - Handle WebGL context loss and restore; release the context when the view is no longer leading.
 */

import type { Arc, CameraDistance, CityPackage, Scenery } from "@codecivitas/core";
import type { AgentCall, AgentPresence } from "./airport.js";
import type { Cutaway } from "./cutaway.js";
import type { CoverRect } from "./framing.js";
import type { DetailLevel, DetailSetting } from "./detail.js";
import type { DriveInput } from "./drive.js";
import type { GroundView } from "./ground-view.js";
import type { LandFeature } from "./abroad-view.js";
import type { PlanPreview } from "./plan.js";
import type { ConstructionSites } from "./construction.js";
import type { SignMark } from "./labels-layout.js";
import type { TrailPicture } from "./trail.js";

export type { AgentCall, AgentPresence } from "./airport.js";

/** What `CityRenderer.pickAgentCalls` answers: a small aircraft at the airport and the calls it carries. */
export interface AgentCallsHit {
  /** Display name of the agent. */
  name: string;
  calls: number;
  running: number;
}
export type { LandFeature } from "./abroad-view.js";
export type { CutSlab, Cutaway } from "./cutaway.js";
export type { DetailLevel, DetailSetting } from "./detail.js";
export type { DriveInput } from "./drive.js";
export type { GroundView } from "./ground-view.js";
export type { PlanArrival, PlanFloor, PlanLabel, PlanOutline, PlanPreview } from "./plan.js";
export type { BuildingSite, ConstructionSites, DistrictSite, SiteKind } from "./construction.js";
export type { TrailFloorMark, TrailGlow, TrailPicture, TrailPrint } from "./trail.js";

/**
 * What `pickLot` found under the pointer: a lot of the building land, as far as the city package describes it.
 * World metres, `x` and `z` are the corner as in `CityPackage.lot`.
 */
export interface LotHit {
  /**
   * Node index of the district: the one the building on the lot stands in, else the innermost district whose
   * ground the pointer is on; -1 on ground that belongs to no district (a city, a region, the land).
   */
  district: number;
  /**
   * The lot: the footprint of the building under the pointer, or the brownfield there. On ground the package
   * describes no lot for (free building land is known to the city plan only), `w` and `d` are 0 and `x`, `z` are the
   * ground point itself.
   */
  x: number;
  z: number;
  w: number;
  d: number;
  /** Node index of the building that stands on the lot; null for a brownfield and for free ground. */
  occupant: number | null;
  /** The ground point under the pointer; for a building the point where the pointer meets it, seen from above. */
  at: { x: number; z: number };
}

/**
 * What a drag would do at its target (`dragPreview`): `ok` the building moves to a free lot, `swap` it trades lots
 * with the building that stands there, `blocked` nothing (the lot is taken, too close or outside the building land),
 * `other-district` it would leave its district, which is a proposal for the agent and not a move.
 */
export type DragPreviewState = "ok" | "swap" | "blocked" | "other-district";

/** What the renderer shows of a drag (`stats().drag`). */
export interface DragStats {
  /** The building being dragged, or null while there is no preview. */
  node: number | null;
  state: DragPreviewState | null;
  /** Ghost buildings drawn: 0, 1, or 2 with the partner of a swap. */
  ghosts: number;
  /** The dashed outline of a move across a district border is drawn. */
  outline: boolean;
  /** Frames on the ground: the lot it left, the target, the free lots and the buildings it could swap with. */
  marks: number;
  /** Pointer input does not move the camera (`holdCamera`). */
  cameraHeld: boolean;
}

/** What the renderer shows of a proposal (`stats().plan`). */
export interface PlanStats {
  /** A preview of a proposal is drawn. A drag of the build mode takes its place while it runs. */
  shown: boolean;
  /** Ghosts of buildings that would stand elsewhere, of those that go away, and those of them that are estimates. */
  arrivals: number;
  leaving: number;
  estimates: number;
  /** Ghosts that cannot stand as planned (a name clash at the target); counted among `arrivals`. */
  conflicts: number;
  /** A ghost is on its way to the place that settled (`planPreview` with `glide`). */
  gliding: boolean;
  /** Dashed boxes: volumes without a lot, floors, and the outlines of what goes away. */
  boxes: number;
  /** Frames on the ground and words at buildings. */
  marks: number;
  labels: number;
  /** Buildings that go away and got no ghost: more than the layer holds. */
  omitted: number;
  /** Buildings that make room (`PlanPreview.room`), as drawn, and the arrows on the ground from their lot to the new one. */
  room?: number;
  arrows?: number;
}

/** What the renderer shows of the buildings under construction (`stats().construction`). */
export interface ConstructionStats {
  /** Buildings under construction, as drawn; beyond the most the layer holds they are `omitted`. */
  sites: number;
  /** Scaffolds and barriers (of demolitions and pits), cranes, excavators, signs, pits, workers: with what is coming down. */
  scaffolds: number;
  barriers: number;
  cranes: number;
  excavators: number;
  signs: number;
  pits: number;
  workers: number;
  /** Summarised districts, and how many of them show their scaffolds now (from close by, or selected). */
  summarised: number;
  open: number;
  /** Workers walk where they can be seen: the renderer draws frames for them. */
  working: boolean;
  /** Something goes up or comes down. */
  moving: boolean;
  omitted: number;
}

/**
 * A frame a lens puts on a lot (`setLotMarks`): corner and size in world metres, as in `CityPackage.brownfields`.
 * Drawn as a frame with a dashed frame inside it, so it differs from every frame of a preview by form.
 */
export interface LotMark {
  x: number;
  z: number;
  w: number;
  d: number;
  /** "#rrggbb"; default: the accent of previews. */
  color?: string;
}

/** Runtime state per node, bit flags. */
export const NodeState = {
  Dimmed: 1 << 0,
  Hidden: 1 << 1,
  Highlighted: 1 << 2,
  Selected: 1 << 3,
  Hovered: 1 << 4,
  Scaffold: 1 << 5,
  /**
   * Drawn with diagonal hatching over its colour: a building whose state carries a doubt (lens Unused: public, so
   * code outside may use it, or only a possible candidate). Colour is never the only sign. Any lens may
   * set it; the pattern is in `hatch.ts`, the legend shows it as `swatch: "hatch"`.
   */
  Hatched: 1 << 6,
  /**
   * Drawn with small dots over its colour: a weaker kind of doubt than `Hatched`, for a state that rests on a rule
   * of CodeCivitas rather than on the provider (lens Layers: a layer derived from names). A pattern of its own, so
   * the two doubts differ by form and not by colour alone. Same anchoring and coarsening as the hatching; the
   * legend shows it as `swatch: "dots"`. A renderer that does not know the bit ignores it.
   */
  Dotted: 1 << 7,
} as const;

/**
 * The time of day the city is shown at. In light mode: `day` for orientation, `dusk` while a lens asks a
 * question (the city turns dark and the data glows). In dark mode the same pair is `night` (dark but readable,
 * nothing glows; the windows of buildings that other types refer to are lit) and `deep-dusk`. `timeOfDay` in
 * `daylight.ts` combines appearance and lens.
 */
export type Daylight = "day" | "dusk" | "night" | "deep-dusk";

/** One arc for the renderer: node indices plus the aggregated relation. */
export interface RenderArc {
  from: number;
  to: number;
  arc: Arc;
  /** "#rrggbb"; default: the colour of the kind. */
  color?: string;
  /** Width at the source in CSS pixels; default: by `arc.count`. */
  width?: number;
  /** 0..1; default: by `arc.distance`. */
  opacity?: number;
  /**
   * Metres above the ground at which the arc attaches to the building at this end, on the side that faces the
   * other end, instead of at its roof. For the relations of one member of an opened building: the arc starts at
   * its floor. Ignored at ends that are not buildings.
   */
  fromHeight?: number;
  toHeight?: number;
  /**
   * `dotted`: short dots instead of a solid or dashed line, a pattern of its own (lens Path: a dispatch step from an
   * interface or base type to a type that implements it). Missing: solid, or dashed for `arc.uncertain`.
   */
  pattern?: "dotted";
  /**
   * As wide at its end as at its start: the arc says no direction ("changed together", `app/together.ts`). Missing:
   * the arc narrows towards what is used. A renderer that does not know it narrows the arc.
   */
  even?: boolean;
}

/** Text at an arc end that stands for several types, e.g. "12 callers in Web". */
export interface ArcLabel {
  node: number;
  text: string;
  /** "#rrggbb" */
  color?: string;
  /**
   * A point on the ground (world metres) the label stands at instead of above its node: the signs of the gates at the
   * southern edge of their city (lens Path). The node still decides whether the label is dimmed or hidden.
   */
  at?: { x: number; z: number };
}

/** A picture of the city at a size of its own (`CityRenderer.capture`, the postcard). */
export interface CaptureRequest {
  /** Size of the picture in pixels. */
  width: number;
  height: number;
  /** `current`: the camera on screen (its field of view, at the aspect of the picture); `city`: the whole land. */
  view: "current" | "city";
  /**
   * Pixels of the picture per pixel of a window: signs, arcs and the level of detail are sized as a window of
   * `width / pixelRatio` pixels shows them. Default: the picture looks like a window 1600 pixels wide.
   */
  pixelRatio?: number;
}

export interface CaptureResult {
  /** The picture; smaller than asked when the graphics card cannot draw that size (then `scaled` is true). */
  canvas: HTMLCanvasElement;
  scaled: boolean;
}

export interface FrameRequest {
  /** Node indices into the city package. Empty = whole land. */
  nodes: number[];
  /**
   * `floors` frames one building the way an opened building is read: alone, from the side, about half
   * the view tall. The scene has no word for it; the view asks for it when the user opens a building.
   */
  distance?: CameraDistance | "floors";
  /** In the 3D city, move the current view horizontally to the nodes at its present angle, scale and height. */
  keepView?: boolean;
  /**
   * `fly`: the camera flies there along one soft line, over the roofs (`render/flight-path.ts`). `cut`: the view is
   * there at once. `fade`: the view is there at once and the picture of before fades out over it for a moment: no
   * flight and no turn. Where motion is reduced (`render/motion-pref.ts`) a `fly` becomes a `fade`; where no frame
   * can show it (a hidden page) both become a cut.
   */
  transition: "fly" | "cut" | "fade";
  /**
   * Length of a flight in milliseconds, for unhurried flights such as the first flight. Default: as long as its way,
   * from half a second for a short hop to a little over two for a way across the land.
   */
  durationMs?: number;
  /** With `durationMs`: a long way may take up to this many milliseconds, so it is flown at the pace of a short one. */
  durationMaxMs?: number;
}

/** What ended a slow turn of the camera (`CityRenderer.orbit`). */
export type OrbitEnd = "user" | "superseded" | "stopped";

/** The graphics level in force (`render/detail.ts`). */
export interface DetailStats {
  /** What was chosen: a fixed level or the automatic. */
  setting: DetailSetting;
  /** The level that applies now. */
  level: DetailLevel;
  /**
   * With `auto`: what a frame cost when last measured, in milliseconds (over the middle half of the last 30
   * moving frames); null before the first measurement and with a fixed level.
   */
  costMs: number | null;
  /** With `auto`: how the cost is measured, by a timer of the graphics card or by reading a pixel back. */
  measure: "gpu" | "sync" | null;
}

export interface RendererStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  gpu: string;
  lod: string;
  /**
   * The arcs on screen: how many are drawn (`shown`, without those to hidden ends), and how many of them only as
   * fine lines (`fine`) because there are very many. The 2D map draws the 200 that lead in full (most code locations
   * first, then nearest to the focus; `leadingArcs` in `flat-arcs.ts`) and the others fine, under them; the legend
   * then says how many more there are. Missing from a renderer that draws every arc in full: then no legend says so.
   */
  arcs?: { shown: number; fine: number };
  /** Missing from a renderer without graphics levels. */
  detail?: DetailStats;
  /**
   * The airport in the land beyond the land: how many aircraft stand or move there, and whether one is on its way.
   * Missing from a renderer that draws no airport, and before a city is loaded: then no legend names one.
   */
  airport?: {
    aircraft: number;
    moving: boolean;
    /** The small aircraft of tool calls that stand or move there (`setAgentCalls`); missing from a renderer without them. */
    small?: number;
  };
  /**
   * The landscape between the cities and the land abroad, as far as the package carries them: how many flat
   * surfaces and ways there are, the triangles of everything that stands, the trees of all forests. Missing from a
   * renderer that draws no landscape and for a package without one: then no legend explains one.
   */
  landscape?: { surfaces: number; ways: number; triangles: number; forestTrees: number };
  /**
   * The special places the renderer draws (`render/special-places.ts`): how many, and the triangles of their paint
   * and of what stands at the level in force. Missing from a renderer that draws none and for a city without one.
   */
  special?: { places: number; triangles: number };
  /**
   * The preview of a drag in the build mode (`dragPreview`). Missing from a renderer that draws none: then a window
   * offers no dragging.
   */
  drag?: DragStats;
  /** The preview of a proposal (`planPreview`). Missing from a renderer that draws none. */
  plan?: PlanStats;
  /** Frames a lens put on lots (`setLotMarks`): how many are drawn. Missing from a renderer that draws none. */
  lotMarks?: number;
  /** Buildings under construction (`setConstruction`). Missing from a renderer that draws none. */
  construction?: ConstructionStats;
  /**
   * Marks over the few buildings a lens lights (`lit-marks.ts`): how many buildings carry one. A mark shows while its
   * building is small on screen. 0 while many buildings glow, or none. Missing from a renderer that marks none (the 2D
   * map keeps such buildings a least size instead).
   */
  litMarks?: number;
  /**
   * The agent's trail as drawn (`setTrail`), and whether fresh footprints pulse. `rays`: the rays of light on the
   * ground from what was read to what its light reaches (`TrailGlow.from`); missing from a renderer that draws none.
   * The whole entry is missing from a renderer that draws no trail.
   */
  trail?: { prints: number; floors: number; glows: number; pulsing: boolean; rays?: number };
  /**
   * The mark of `setPointer` as drawn: its node and whether it is a building or an area (null while none shows, also
   * for a hidden node), and whether its ping runs. Missing from a renderer without `setPointer`.
   */
  pointer?: { node: number | null; kind: "building" | "area" | null; pinging: boolean };
}

export interface CityRenderer {
  mount(canvas: HTMLCanvasElement): void;
  /** Replaces the city. A `site` package shows building land; `full` adds buildings (they stand at once; `grow` animates). */
  load(city: CityPackage): void;
  /** Runtime state per node (`NodeState` bits), length = nodeCount. */
  setStates(states: Uint8Array): void;
  /**
   * Colour override per node as palette index, or null to restore base colours. Applies to buildings and to the
   * plates of districts and cities.
   */
  setColors(colors: Uint16Array | null, palette?: string[]): void;
  /** Replaces all arcs and the labels at their ends. */
  setArcs(arcs: ReadonlyArray<RenderArc>, labels?: ReadonlyArray<ArcLabel>): void;
  /**
   * The parts of the view the window covers with panels of its own (mini map, filter bar), in CSS pixels from the top
   * left of the canvas: labels keep clear of them. Optional: a renderer without labels ignores it.
   */
  setLabelKeepOut?(rects: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): void;
  /**
   * What the window lays over the canvas when the camera frames something (the selection card, the buttons of the
   * mini map), asked for at the moment of each `frame`: a card that opened with the selection a moment before
   * counts. Framed nodes keep clear of it (`frameInsets` in `framing.ts`). Optional: without it the whole canvas is
   * free.
   */
  setFrameCover?(cover: (() => readonly CoverRect[]) | null): void;
  /**
   * Share (0 to 1) of the box of the nodes on screen (spires included) that lies in the part of the canvas the panels
   * leave free (`setFrameCover`), with the canvas, the camera and the panels as they are now; 0 when it cannot tell.
   * The window asks before and after it changes the room of the city (the code panel, a panel) to decide whether the
   * selection needs to come back into view (`needsReframe` in `framing.ts`). Optional.
   */
  framedShare?(nodes: readonly number[]): number;
  /**
   * Glides the view so that the nodes stand in the middle of the free part of the canvas, keeping distance, tilt and
   * compass direction: the gentlest move that shows them again. A box larger than the free part is framed anew, as
   * `frame` would. A cut where motion is unwanted. Resolves on arrival; rejects like `frame`. Optional.
   */
  glideIntoFree?(nodes: readonly number[]): Promise<void>;
  /** True while a flight of `frame` (or `glideIntoFree`) is under way. Optional; without it the window assumes none. */
  readonly flying?: boolean;
  /**
   * A picture of the city at a size of its own (the postcard): drawn once into a drawing buffer of `width` ×
   * `height` pixels, not a copy of the canvas on screen. Lens, time of day, selection and marks are those on screen;
   * the panels of the window are not in it, and labels ignore what `setLabelKeepOut` keeps clear. The picture is
   * drawn at the highest graphics level. `view: "city"` frames the whole land from a raised angle that shows the
   * fronts of the buildings; the camera on screen stays where it is. Returns null while there is nothing to draw (no
   * city, a lost context). Optional: a renderer without it offers no postcard.
   */
  capture?(request: CaptureRequest): CaptureResult | null;
  /**
   * The time of day, with a soft transition (a cut where motion is unwanted or unseen, and before the first frame,
   * so a window that starts dark never shows the day). Colours only: no geometry changes, and a frame costs the
   * same at every time of day.
   */
  setDaylight(daylight: Daylight): void;
  /**
   * The scenery: which landscape the land between the cities is shown as (`Scenery` of core). A picture of the same
   * city: colours of the ground, the water and the sky, what the trees of the belts are, the colours of the mountains.
   * No lot, way or surface changes, the camera and everything that was set stay, and a frame costs the same in every
   * scenery. A cut, not a transition. Outlasts `load`. Optional: a renderer without it shows the default scenery.
   */
  setScenery?(scenery: Scenery): void;
  /** Resolves when the camera has arrived; rejects if a user input interrupts the flight. */
  frame(request: FrameRequest): Promise<void>;
  /**
   * Build-up: lets buildings rise from the ground. `starts[i]` is the delay in seconds for node i, each
   * building then rises for `riseSeconds`; see `planGrowth` in `growth.ts`. Runs in the shader from per-instance
   * attributes. Resolves when everything stands, on a timer, so also in a hidden tab that draws no frames.
   * `null` ends a running build-up at once.
   * `sinkSeconds` (default 0) is for buildings that stand when the call comes ("grown anew"): those that will rise
   * go into the ground first, all at once, within `sinkSeconds` and at the latest until the first of them starts to
   * rise; the starts count from the call as before. A renderer may ignore it; its buildings are then gone at once.
   */
  grow(starts: Float32Array | null, riseSeconds?: number, sinkSeconds?: number): Promise<void>;
  /**
   * Turns the camera slowly around the centre of the view (`secondsPerTurn` for a full turn) until a flight, a
   * user input or `orbit(null)` ends it. Resolves with what ended it.
   */
  orbit(secondsPerTurn: number | null): Promise<OrbitEnd>;
  /**
   * Moves the camera from the keyboard while keys are held (`W A S D`, arrows, `Q`/`E` to turn,
   * `PageUp`/`PageDown` to tilt, see `drive.ts`); null when no key is held any more, the camera then glides out.
   * Ends a flight or a slow turn like any user input.
   */
  drive(input: DriveInput | null): void;
  /** Local 3D lens and whether zoom chooses the pitch. */
  setNavigation?(fov: number, autoTilt: boolean): void;
  /**
   * The graphics level (`render/detail.ts`): 1 (least detail) to 5, or `auto`, which chooses by what a frame
   * costs while the camera moves. Level 3 is the default. A matter of this screen: nothing in the scene or the
   * protocol depends on it, and no level takes away anything the legend names. `autoLevel` is the level `auto`
   * starts from.
   */
  setDetail(setting: DetailSetting, autoLevel?: DetailLevel): void;
  /** Calls back when the graphics level or its setting changed (`stats().detail`); returns a function that ends it. */
  onDetailChange(handler: () => void): () => void;
  /**
   * Map from above: the same city with everything the lens shows, seen straight down with north up and
   * without perspective. Moving, zooming, picking and `frame` work as before; turning and tilting are off. The
   * ground point in the centre of the screen stays where it is, in both directions. A state of the renderer
   * rather than a camera request, because it changes what the input does and outlasts `load`.
   */
  setMapView(on: boolean, transition?: "fly" | "cut"): void;
  /**
   * The ground the view shows, as an outline, and the ground point in its centre; null without a city. The mini
   * map draws it as the field of view, so it needs neither the camera nor its projection.
   */
  groundView(): GroundView | null;
  /**
   * Moves the view so that the ground point is in the centre of the screen; distance and direction stay. The mini
   * map uses it for a click (`fly`) and while its field of view is dragged (`cut`). Counts as a user input for a
   * running flight.
   */
  lookAtGround(x: number, z: number, transition?: "fly" | "cut"): void;
  /**
   * Opens one building as a stack of slabs, or closes it with null. Every slab is a member or a few thin
   * ones; the caller decides places and colours, the renderer draws them, takes the body of the building away
   * while it is open and animates the change. All other buildings stay as they are. Not a node state, because it
   * replaces geometry of one building and carries data per slab. On the map from above the building is shown
   * closed and opens again in the city.
   */
  setCutaway(cut: Cutaway | null): void;
  /**
   * Slab of the opened building under the pointer (index into `Cutaway.slabs`), or null if the pointer is not on
   * it, something stands in front of it, or the building is shown closed. `pick` still answers with the building.
   */
  pickSlab(clientX: number, clientY: number): number | null;
  /** Node index under the pointer, or null. */
  pick(clientX: number, clientY: number): number | null;
  /**
   * The agents that are connected, for the airport in the land beyond the land: every agent has an aircraft that
   * stands at a gate while the agent is connected, and tower and gate light glow while it is `working`. An agent
   * that is new lands, one that is missing takes off; `cut` (and wherever motion is unwanted or unseen, and at the
   * lowest graphics level) puts aircraft at their gates or takes them away at once, as for agents that were there
   * before the window opened. Agents are told apart by their name. Not part of the city package and not a node:
   * `frame`, `pick`, states and colours never meet the airport. Optional: a renderer without an airport leaves
   * it out.
   */
  setAgents?(agents: readonly AgentPresence[], transition?: "fly" | "cut"): void;
  /**
   * Name of the agent whose aircraft is under the pointer, or null (also if something of the city stands in front
   * of it). `pick` answers null there: an aircraft is not a node.
   */
  pickAgent?(clientX: number, clientY: number): string | null;
  /**
   * The tool calls of the agents, for the traffic at the airport: every call that runs, and those that ended a
   * moment ago. A small aircraft lands when an agent begins to call tools, stands lit on its pad across the runway
   * while one of its calls runs, and takes off when they have ended; calls that begin while it is on its way in ride
   * with it, so the busier the agents, the denser the traffic, and never more than the pads hold. Positions follow
   * the times at which the calls were named here, not the frames drawn. A call that is no longer named has ended.
   * `cut`, and wherever motion is unwanted or unseen, at the lowest graphics level and on the map: small aircraft
   * stand on their pads or are gone at once, and one stays a while after the last call of its agent. Optional: a
   * renderer without an airport leaves it out.
   */
  setAgentCalls?(calls: readonly AgentCall[], transition?: "fly" | "cut"): void;
  /**
   * The small aircraft of tool calls under the pointer: whose calls it carries, how many, and how many of them
   * still run; null elsewhere (also if something of the city stands in front of it).
   */
  pickAgentCalls?(clientX: number, clientY: number): AgentCallsHit | null;
  /**
   * What of the landscape or of the land abroad is under the pointer: a road, bridge, ferry or footbridge
   * (`crossing`, index into `cityCrossings`), a package in the harbour, a border crossing with its city in fog
   * (`gate`), a road to the border, a neighbour country, the harbour; or null (also if a building stands in front).
   * None of these is a node: `pick`, `pickSlab`, hover, selection, search and the mini map never return them, so
   * everything that works on nodes is unchanged. Optional: a renderer without a landscape leaves it out.
   */
  pickFeature?(clientX: number, clientY: number): LandFeature | null;
  /**
   * The lot under the pointer, for dragging a building in the build mode: the footprint of the building
   * the pointer is on (`occupant`), a brownfield, or else the ground point with the district it lies in (`w` and
   * `d` 0). Null over the sky and outside the land. The package knows the lots of buildings and the brownfields;
   * free building land is known to the city plan only, so a window asks the server for it (`lots.free`) and snaps
   * to those squares itself. A building counts where single buildings are drawn; `pick` is unchanged. Optional.
   */
  pickLot?(clientX: number, clientY: number): LotHit | null;
  /**
   * Preview of a drag: where the building `node` would stand. `target` is the corner of the lot in world
   * metres; null ends the preview. What is not yet looks different from what is:
   *
   * - `ok`: a ghost of the building on the target, see-through, in its form and colour. The building's own lot as
   *   the target shows no ghost: nothing would change.
   * - `swap`: the same, and the building that stands on the target is shown as a ghost on the lot of `node`. Both
   *   buildings leave their places for it, so the picture is the city after the swap.
   * - `blocked`: the ghost hatched in the warning colour, with a crossed frame on the ground. Where the target is
   *   the lot of another building of its district, that building is the one hatched: it is what stands in the way.
   * - `other-district`: no ghost but the dashed outline of its volume and a dashed frame on the ground. The outline
   *   shows through what stands there.
   *
   * While a preview runs, frames on the ground show the lot the building left and the target. With `lots` given
   * (the free lots as the server listed them, or an empty list while it has not answered) they also show where the
   * building could go: those lots and the buildings of its district with the same footprint. Without `lots` the
   * picture is the quiet one of a move that waits for its answer. A preview is not a node: `pick`, hover, selection, `frame` and the mini map never meet it. Nothing
   * moves by itself: a call that changes nothing draws no frame, and a preview that stands costs none. `load` ends
   * it. Visible at every graphics level and time of day; under a lens the ghost is a quiet shape and the frames keep
   * their colour. Optional.
   */
  dragPreview?(node: number, target: { x: number; z: number } | null, state?: DragPreviewState, lots?: ReadonlyArray<{ x: number; z: number; w: number; d: number }>): void;
  /**
   * While held, pointer input (mouse, pen, finger) does not move the camera: the user drags something of the city
   * instead. Keys, the wheel, flights and `frame` work as before. A pan or a turn under way ends at once. `load`
   * does not release it; the caller does. Optional.
   */
  holdCamera?(hold: boolean): void;
  /**
   * Preview of a proposal: what the city would look like after the planned change; null ends it. The city
   * itself does not change. What is not yet looks different from what is, by form as well as by colour:
   *
   * - `arrivals`: a see-through ghost of the building on the lot the preview names, with a strong frame. Where the
   *   lot is an estimate the ghost is hatched and paler and its frame dashed. Where the building cannot stand
   *   as planned (`conflict`: the target has a type of its name) it is hatched in the warning colour on a crossed
   *   frame, as a blocked drag is.
   * - `leaving`: the building itself pale and thin, with the dashed outline of its volume and corners on its lot.
   *   Not in a warning colour: going away is no error.
   * - `touched`: a thin frame around the foot of a building that refers to what goes.
   * - `outlines`: no lot is known; the dashed outline of the volume in the middle of the target district and a thin
   *   dashed line around that district.
   * - `areas`: the lot a district would have after the steps, as a thin dashed line (an estimate).
   * - `floors`: a floor of a building that goes, or one that would come on top of it, as a dashed box.
   * - `labels`: a few words at a building ("Old → New").
   *
   * A preview is not a node: `pick`, hover, selection, `frame` and the mini map never meet it, and picking still
   * finds a building that goes away. Nothing moves by itself: the picture appears and disappears, a call that
   * changes nothing draws no frame, and a picture that stands costs none. The one exception is asked for: with
   * `glide`, a ghost whose building has one in the plan shown before glides to its new place in a third of a second
   * (the server settled the lot of a proposal, `ProposalEntry.placing`); without motion (reduced motion, a hidden
   * window) it stands there at once. `load` ends it. While a drag of the build mode shows its preview
   * (`dragPreview`), that one is drawn instead. Visible at every graphics level and time of day and under every
   * lens. Optional.
   */
  planPreview?(plan: PlanPreview | null, options?: { glide?: boolean }): void;
  /**
   * Frames on lots for a lens, all of them on every call; null or an empty list takes them away. The lens Changes
   * marks the brownfields its analysis left. Not nodes: `pick` never returns them; `pickLot` answers with the
   * brownfield under the pointer as before. They stay through `setStates`, `setColors` and a preview; `load` ends
   * them. Optional.
   */
  setLotMarks?(marks: ReadonlyArray<LotMark> | null): void;
  /**
   * Buildings under construction: files changed since the last commit, as the server
   * follows them; null or empty lists take everything down. All of it on every call: the renderer compares with
   * what it shows, puts up what is new and takes down what is gone, each in about half a second (a cut where motion
   * is unwanted or unseen). No lens is needed and every lens keeps it, quietly:
   *
   * - `renovation`: a scaffold around the body, fine and see-through; the new facade goes up behind it in courses
   *   while the change is young (`YOUNG_MS`, about two minutes) and is complete once `analysed`.
   * - `new`: the same and a tower crane.
   * - `demolition`: a barrier round the lot and an excavator; the facade grey with empty windows.
   * - Young changes have a few workers on the scaffold. They are the one thing that moves by itself, and only
   *   while they can be seen, at about 30 frames per second; never with reduced motion or at the lowest level.
   * - `districts`: with `summary` one sign with `text` instead of the scaffolds of the district, which show again
   *   from close by or while something in it is selected; `newFiles` a pit with `pitText` on free land of the district.
   *
   * Every graphics level shows every site; the lowest only the outline of a scaffold and its rim on the roof. Not
   * nodes: `pick`, hover and `frame` find the building behind a scaffold as before. A hidden building takes its
   * site along, a dimmed one makes it quieter, the opened building stands without its scaffold. `load` ends it.
   * Optional: a window works without it.
   */
  setConstruction?(sites: ConstructionSites | null): void;
  /**
   * The agent's trail (`trail.ts`): footprints at the foot of buildings, lit bands
   * at members, the light cone under what is likely read next; null takes it away. All of it on every call. Fresh
   * footprints pulse while that costs little (never with reduced motion or at the lowest level). Not nodes: `pick`
   * finds the building as before. A hidden building takes its marks along. `load` ends it. Optional.
   */
  setTrail?(trail: TrailPicture | null): void;
  /**
   * Marks after the names on the signs of some buildings, by node: the signs in their code,
   * "[Obsolete]", "TODO ×2" (`SignMark`). A sign shows only once its building is large on screen, so the marks are read
   * near and stay out of the far overview. Null or empty takes them away. Optional: a renderer without signs ignores it.
   */
  setSignMarks?(marks: ReadonlyMap<number, SignMark> | null): void;
  /**
   * Buildings part of whose code is machine-written while the type is not (`CodeSignsOfType.generated`): prefabricated
   * panels on their top storey only. Null or empty: none. Optional.
   */
  setPartGenerated?(nodes: ReadonlySet<number> | null): void;
  /** Compass direction of the view in radians; 0 has north at the top. A flat renderer returns 0. */
  viewAzimuth?(): number;
  onCameraChange(handler: () => void): () => void;
  /** Node indices of cities and districts currently in view. */
  inView(): number[];
  /**
   * Where the top centre of a node is on the screen, in client pixels (as `pick` takes them); null if the point
   * is behind the camera or no city is loaded. The code panel draws its anchor line to it. With `height` (metres
   * above the ground) the point lies on the side of the building that faces the eye, at that height: the anchor
   * then ends at the floor being read instead of at the roof.
   */
  screenPoint(node: number, height?: number): { x: number; y: number } | null;
  /**
   * Points at one node from another part of the window (the structure tree; `pointer-mark.ts`);
   * null takes the mark away. Much stronger than `NodeState.Hovered`, which stays the quiet hover of the pointer in
   * the city: a building takes a strong tint and a beacon over its roof (a beam, an arrowhead and a ring of a least
   * size on screen) that shows through what stands in front of it; an area (land, region, city, district) takes a tint
   * on its plate and a thick outline, and a beacon while it is small on screen. Form carries it, not colour alone. A
   * ping runs from the ring only where motion is wanted. Not a node state: a change writes a few numbers, never a
   * buffer of the whole city. The camera never moves for it. A hidden node shows no mark (and comes back with it when
   * it shows again); `load` ends it. Visible at every time of day, graphics level and lens. Optional: a renderer
   * without it shows nothing for pointing.
   */
  setPointer?(node: number | null): void;
  /**
   * Where a node lies on the screen in client pixels (as `screenPoint`: the top of a building, the middle of a plate),
   * also when it is outside the canvas; behind the camera `behind` is true and x and y only give its direction from
   * the middle. Null without a city, for a node out of range and for a hidden one. The window draws the arrow at the
   * edge with it (`app/pointer-edge.ts`). Optional.
   */
  screenAim?(node: number): { x: number; y: number; behind: boolean } | null;
  stats(): RendererStats;
  /** Release GPU resources (used when another view leads). */
  suspend(): void;
  resume(): void;
  dispose(): void;
}
