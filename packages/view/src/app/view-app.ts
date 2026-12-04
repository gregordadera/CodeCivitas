/**
 * ViewApp: the state of one view and the protocol logic between bridge and renderer.
 *
 * - Holds the resolved scene, the selection and the user's recent actions; the server adopts this state.
 * - Applies scenes from the server and answers each with `scene.ack` once the view shows what the report
 *   describes: the camera has arrived and the arcs for a relations focus are there (at most `ackWaitMs`).
 * - The human has priority: an LLM scene less than `USER_PRIORITY_MS` after a user input becomes a suggestion.
 * - Only the leading view keeps its GPU context; the others suspend the renderer.
 * - What the relations lens asks for and how it paints the city is decided in `relations.ts`; this class only
 *   passes the result on to the renderer.
 * - What happens by itself after opening (turning above the building land, growing, first flight) lives in
 *   `first-start.ts`; this class only tells it about cities, scenes and user input.
 * - The map from above (`mapView`) belongs to the view, not to the scene: the user switches it, back and forward
 *   restore it, and a camera request from Claude or the first flight leads back into the city.
 * - The opened building is the type whose code the panel shows (`scene.open`). Its members are drawn as
 *   floors (`floors.ts`); the member in `open.symbol` is the chosen floor. With the relations lens the arcs then
 *   start at that floor and show the relations of the member (`member-arcs.ts`), as long as nothing else is
 *   selected. No field of the scene was added for this: `open.symbol` already names the member.
 *
 * - Buildings under construction (`construction`): the whole state of the last message, handed to the renderer
 *   as sites (`construction.ts`) whenever a city is shown; the opened building marks the floors whose lines changed.
 *
 * - Tours (`tour`, `tours`): the tour as the server holds it is kept and passed on; the scene of a station is
 *   applied like any directed scene, and its confirmation is passed on too (`tourArrived`), so the tour bar
 *   (`tour-player.ts`) starts the text only once the camera has arrived. Tour controls go out with `sendTour` and are
 *   no user input.
 *
 * - The city chronicle (`chronicle`): what the server said last, for the notice, the tab Chronicle and the lens
 *   Changes since the last visit (`ChangesFilter.visit`: the lens paints `report.city` instead of the changes of the last
 *   analysis). A window that comes to the front (focus, visible again) is a sign of the user for the chronicle
 *   (`notePresent`, `ViewState.presentAt`); it is no input, so neither a tour pauses nor a scene of the agent waits.
 *
 * No DOM access here, so the logic runs in Node tests with a fake bridge and a fake renderer. The window shell
 * (`window.ts`) wires pointer and keyboard input to the methods in "user input".
 */

import {
  carParkId,
  carParks,
  cityGraph,
  churnFits,
  specialId,
  specialPlaces,
  type ChronicleInfo,
  type CityChanges,
  type CityChurn,
  type ChurnInfo,
  type CodeSignsOfType,
  type ConstructionInfo,
  decodeChurn,
  decodeCity,
  type EncodedCityChurn,
  DEFAULT_FOCUS,
  EMPTY_SCENE,
  mergeScene,
  NodeKind,
  USER_PRIORITY_MS,
  type Arc,
  type Bookmark,
  type CameraDistance,
  type CityPackage,
  type CodeFacts,
  type Focus,
  type ImpactResult,
  type Lens,
  type LensMetric,
  type Map2dReason,
  type ModelStatus,
  type PathMode,
  type PathResult,
  type NoteOrderKind,
  type OrdersInfo,
  type PanelId,
  type ViewPanelId,
  type ResolvedScene,
  type Scene,
  type MemberHit,
  type MemberRelation,
  type MemberRelations,
  type ServerMessage,
  type ErrorValues,
  type SourceChanges,
  type SourceText,
  type TodoItem,
  type TodoKind,
  stationSceneFromView,
  type Tour,
  type TourEdit,
  type TourFileBroken,
  type TourFileInfo,
  type TourOrigin,
  type TourInfo,
  type TourSymbol,
  type TypeDetails,
  type CoverageInfo,
  type UserAction,
  type ViewMessage,
  type ViewReport,
  type ViewState,
  type TimelineWire,
  type TrailSetupWire,
  type TrailWire,
} from "@codecivitas/core";
import type { Bridge, ServerLost, Unsubscribe } from "../bridge/types.js";
import { bodyHeightOf, type Cutaway } from "../render/cutaway.js";
import { timeOfDay, type Appearance, type LensLight } from "../render/daylight.js";
import { needsReframe } from "../render/framing.js";
import { greensOf } from "../render/greens.js";
import { specialSceneOf } from "../render/special-places.js";
import { NodeState, type CityRenderer, type LotMark, type TrailPicture } from "../render/types.js";
import { memberLabel, memberRows, type Floor } from "../ui/code.js";
import { readableName } from "../ui/generated-names.js";
import {
  floorTarget,
  floorTitle,
  layoutFloors,
  paintFloors,
  slabOfMember,
  type FloorLens,
  type FloorStack,
} from "./floors.js";
import { paintMemberRelations, type MemberPaint } from "./member-arcs.js";
import { RelationsLens, type RelationPaint, type RelationsContext } from "./relations.js";
import { FirstStart, type FirstStartEnv } from "./first-start.js";
import { AgentActivity, presentAgents } from "./agents.js";
import {
  AgentColors,
  trailAgents,
  trailCardText,
  trailPicture,
  type TrailAgentRow,
  type TrailCardText,
} from "./trail.js";
import { airportCalls, timelinePanel, type TimelineFilter, type TimelinePanel } from "./timeline.js";
import { BuildMode, type BuildNote } from "./build-mode.js";
import { Proposals, type ProposalNote } from "./proposals.js";
import { liveFacts, LiveRequests, type LiveNote } from "./live.js";
import { CityActions, type CityActionNote } from "./city-actions.js";
import { LayerStyleRequests, type LayerStyleNote } from "./layer-style.js";
import { layerStyleOf, type LayerStyle } from "./status-fields.js";
import { statusPhase } from "../ui/analysis.js";
import { DEFAULT_UNUSED_FILTER, paintUnused, unusedStage, type UnusedFilter } from "./unused.js";
import { complexityChoice, paintComplexity, shownMetric } from "./complexity.js";
import { layerChoice, paintLayers, shownLayerMetric } from "./layers.js";
import { complexityCarriers, slabComplexity } from "./floors.js";
import { changesOn, DEFAULT_CHANGES_FILTER, paintChanges, type ChangesFilter } from "./changes.js";
import { floorChanges, floorChangesLegend, type FloorChanges } from "./floor-changes.js";
import { floorSigns } from "./floor-signs.js";
import type { LegendItem } from "../ui/panels.js";
import { visitBasis, type VisitBasis } from "./chronicle.js";
import { DEFAULT_IMPACT_FILTER, impactFor, paintImpact, type ImpactFilter } from "./impact.js";
import {
  DEFAULT_ARCHITECTURE_FILTER,
  paintArchitecture,
  type ArchitectureFilter,
  type ArchitectureState,
} from "./architecture.js";
import { ArchitectureSource, type WorkerLike } from "./architecture-source.js";
import {
  DEFAULT_PATH_VIEW,
  paintPath,
  pathFor,
  pathFrameNodes,
  pathWalkTour,
  shownWays,
  type PathView,
} from "./path.js";
import { paintTogether, togetherPartners } from "./together.js";
import { paintUnderstood, Reading, readUnderstood, type Understood, type UnderstoodAction } from "./understood.js";
import { carryChurn, hotspotChoice, paintHotspots, shownHotspotMetric, type HotspotHistory } from "./hotspots.js";
import { LocalTour } from "./local-tour.js";
import { constructionSites, touchedSlabs } from "./construction.js";
import { floorVerdicts, type FloorVerdict } from "./unused-verdict.js";
import { followIds, followScene, keepKnown, probableSuccessors, type FollowIds } from "./follow.js";
import { keptByUserL } from "../i18n/core/usage.js";
import { locale, localeVersion, messages } from "../i18n/i18n.js";
import { ACC_M, moreTextDe, placeGenderDe } from "../i18n/core/more-de.js";
import { areas, lensInfo } from "../ui/cockpit.js";
import { mainFileIndex } from "../ui/type-files.js";
import { signMarksOf, summaryOf } from "./type-facts.js";
import { CodeFactsSource, type CodeFactsNote } from "./code-facts.js";
import { isFactLens, type FactInput } from "./fact-lens.js";
import { paintDomain } from "./domain-lens.js";
import { auditMarks, paintRoutes, paintSecurity, securitySightOf } from "./security-lens.js";
import { effectFilterOf, paintEffects } from "./effects-lens.js";
import { paintWiring } from "./wiring-lens.js";
import { healthViewOf, paintHealth, type HealthView } from "./health-lens.js";
import { analysisCycleArcs } from "./cycles-facts.js";
import { coverageIdentity } from "./coverage-lens.js";
import { factFloorClass, factFloorLegend, FACT_FLOOR_IDLE, hasKinds, type FactFloorMode } from "./floor-facts.js";

/** What a suggestion of the agent names, in the language of the window. */
const t = messages("app", {
  // The object of "wants to show": the accusative, in the gender of the place (a type, a district, a city).
  andMore: { en: "and {count} more", de: moreTextDe("und {count} {weitere}", ACC_M) },
  andMoreN: { en: "and {count} more", de: moreTextDe("und {count} {weitere}", { case: "acc", gender: "n" }) },
  andMoreF: { en: "and {count} more", de: moreTextDe("und {count} {weitere}", { case: "acc", gender: "f" }) },
  lens: { en: "the lens {lens}", de: "die Linse {lens}" },
  panel: { en: "the {panel} panel", de: "das Panel {panel}" },
  otherView: { en: "a different view", de: "eine andere Ansicht" },
});

export type ViewAppEvent =
  | { type: "changed" }
  | { type: "details"; details: TypeDetails | null }
  | { type: "source"; source: SourceText | null }
  /** The changed lines of the source text last shown (idea 3); arrives after its `source`. */
  | { type: "sourceChanges"; changes: SourceChanges }
  /** Answer to `findMembers`; only the answer to the latest query is passed on. */
  | { type: "members"; query: string; hits: MemberHit[]; more: boolean }
  /** Answer to `requestMemberRelations`. */
  | { type: "memberRelations"; relations: MemberRelations }
  | { type: "suggestion"; text: string | null }
  /** A mark of this window was saved (`understood.ts`). */
  | { type: "understood"; id: string; action: UnderstoodAction }
  /** A scene came with a panel of the cockpit to open (beside the scene, see `ServerMessage` "scene"). */
  | { type: "panel"; panel: PanelId }
  /** `request` says which kind of request failed, if the error answers one. */
  /** `reason`, `values`: which sentence `message` is, for the window's own words (protocol `error`). */
  | { type: "error"; code: string; message: string; request?: RequestKind; reason?: string; values?: ErrorValues }
  /** The server answered a change of the build mode: done, undone, redone, or refused with its reason. */
  | { type: "build"; note: BuildNote }
  /** About proposals: an answer to this view, a suggestion of the agent, an acceptance, or a refusal. */
  | { type: "proposal"; note: ProposalNote }
  /** A new analysis or surveying the city anew: done, undone, or refused with its reason. */
  | { type: "city"; note: CityActionNote }
  /** The layer direction: taken, refused, or not answered (an older server). */
  | { type: "layerStyle"; note: LayerStyleNote }
  /** The lens data: a domain map written or refused, a part on request refused or not answered. */
  | { type: "facts"; note: CodeFactsNote }
  /** The provider's runtime calls: their state changed, or an answer to say. */
  | { type: "live"; note?: LiveNote }
  /**
   * A new analysis renamed types, districts or projects (`city.follow`): the view moved its selection and open
   * code along; the shell moves what it holds by ID too (history).
   */
  | { type: "followed"; next: FollowIds; estimate?: [string, string][] }
  /** The tour as the server holds it now (message `tour`); the station's scene follows. */
  | { type: "tour"; tour: TourInfo | null }
  /**
   * The scene of a tour station is confirmed (`scene.ack` sent): the camera has arrived and the arcs are there, or
   * the view gave up waiting after `ackWaitMs` (`fallback`; `camera` says whether the camera had arrived by then).
   * The tour bar starts the station's text now.
   */
  | { type: "tourArrived"; id: number; index: number; durationMs: number; fallback: boolean; camera: boolean }
  /** The server saved the tour this window asked to save (`tour.saved`): the file and the origin it has now. */
  | { type: "tourSaved"; file: string; origin: TourOrigin };

export type RequestKind = "arcs" | "details" | "source" | "members" | "relations";

export interface ViewAppOptions {
  /** Longest wait for camera and arcs before a scene is confirmed anyway. Default 3000 ms (server waits 4000). */
  ackWaitMs?: number;
  /** Wall clock for user priority, default `Date.now`. */
  now?: () => number;
  /** Monotonic clock for durations, default `performance.now`. */
  monotonic?: () => number;
  /** Browser side of the first start (memory, motion preference, visibility); see `browserFirstStartEnv`. */
  firstStart?: FirstStartEnv;
  /** Light or dark mode at the start (`AppearanceControl`). Default: light. */
  appearance?: Appearance;
  /**
   * Starts the worker that finds the cycles of the lens Architecture (`architecture-worker.ts`); without one they are
   * computed on the main thread, a turn of the event loop later.
   */
  architectureWorker?: () => WorkerLike | null;
}

interface PendingAck {
  seq: number;
  t0: number;
  cameraDone: boolean;
  timer: ReturnType<typeof setTimeout>;
  /** The scene of a tour station: its confirmation starts the station's text. */
  tour?: { id: number; index: number };
}

const MAX_REPORTED_IDS = 20;
/** At most this many cities without a car park are named in `state` (the server keeps as many). */
const MAX_REPORTED_CAR_PARKS = 32;
/**
 * A window that comes to the front tells the server at most this often (`notePresent`): the chronicle needs the sign,
 * not every switch between windows.
 */
export const PRESENT_NOTE_MS = 15_000;
/**
 * After a flight the server hears what is in view now, at most this often: `look` answers from it, and a scene
 * of the agent reported its new view only before its flight, with what was in view before.
 */
export const FLIGHT_REPORT_MS = 400;
/** Request IDs start with a letter for their kind (see `nextId`). */
const REQUEST_KINDS: Record<string, RequestKind> = { a: "arcs", d: "details", s: "source", m: "members", r: "relations" };

export class ViewApp {
  private city: CityPackage | null = null;
  private byId = new Map<string, number>();
  private states = new Uint8Array(0);
  private current: ResolvedScene = { ...EMPTY_SCENE };
  private readonly relations: RelationsLens;
  private paint: RelationPaint | null = null;
  /** Latest source and member requests: older answers are dropped. */
  private sourceRequest: string | null = null;
  private memberRequest: string | null = null;
  /** The renderer currently shows colours of the lens instead of the base colours. */
  private coloured = false;
  /** The colours and the palette last handed to the renderer. */
  private shownColors: Uint16Array | null = null;
  private shownPalette: string[] | undefined = undefined;
  /** The main connections are known but wait until the buildings stand (see `repaint`). */
  private arcsHeld = false;
  private acks: PendingAck[] = [];
  /** The report after a flight that waits for its turn (`reportAfterFlight`), and when the last one went out. */
  private flightReport: ReturnType<typeof setTimeout> | null = null;
  private flightReportAt = -Infinity;
  private suggestion: Scene | null = null;
  /** The panel that came with the suggestion; it opens when the user accepts. */
  private suggestedPanel: PanelId | null = null;
  /** The panel of the cockpit that is open, reported to the server (`look`). */
  private openPanel: ViewPanelId | null = null;
  /** What the lens Unused shows; a setting of the view, not of the scene. */
  private unusedShown: UnusedFilter = { ...DEFAULT_UNUSED_FILTER };
  /** The changes since the previous analysis per building (lens "changes"), as the server sent them. */
  private cityChanges: CityChanges | null = null;
  private cityChangesPending = false;
  /** Counts the `changes` messages, so the window rebuilds what depends on them. */
  private cityChangesNo = 0;
  /** What the lens "changes" shows; a setting of the view, not of the scene. */
  private changesShown: ChangesFilter = { ...DEFAULT_CHANGES_FILTER };
  /** The city chronicle as the server sent it last; `chronicleReceived`: a `chronicle` message came at all. */
  private chronicleInfo: ChronicleInfo | null = null;
  private chronicleReceived = false;
  private chronicleNo = 0;
  /** When the window last came to the front (`ViewState.presentAt`); 0 until it did. */
  private presentAt = 0;
  /** What the lenses Impact and Architecture show; settings of the view, not of the scene. */
  private impactShown: ImpactFilter = { ...DEFAULT_IMPACT_FILTER };
  private architectureShown: ArchitectureFilter = { ...DEFAULT_ARCHITECTURE_FILTER };
  /** The findings of the lens Architecture, computed once per package beside the city. */
  private readonly architectureSource: ArchitectureSource;
  /**
   * What the lens Path shows besides the scene: which way is in front (for the answer it was chosen for; another answer
   * starts with the best way) and which station a walk shows. Settings of the view, not of the scene.
   */
  private pathWay: { way: number; for: PathResult | null } = { way: 0, for: null };
  private pathStation: number | null = null;
  /** A walk along a path this window plays itself ("Walk this path"). */
  private readonly local: LocalTour;
  /** What the walk along a path was planned from, so a change of language can say it again. */
  private walk: { answer: PathResult | null; view: PathView; select: readonly string[]; path: Parameters<typeof pathWalkTour>[4]; focus: Focus | null } | null = null;
  /** Buildings under construction as the last `construction` message said, and how many came. */
  private constructionInfo: ConstructionInfo | null = null;
  private constructionNo = 0;
  /**
   * The agent's trail: the last `trail` message, the server's clock minus this
   * window's, how many came, and the picture handed to the renderer (as JSON, to tell a change). Footprints are a
   * setting of this window; the scene does not know them.
   */
  private trailWire: TrailWire | null = null;
  private trailSetupInfo: TrailSetupWire | null = null;
  private trailOffset = 0;
  private trailNo = 0;
  private trailDrawn = "";
  /** The picture handed to the renderer last: the legend reads it, so drawing the window never builds it again. */
  private trailPic: TrailPicture | null = null;
  private trailOn = true;
  private trailTimer: ReturnType<typeof setInterval> | null = null;
  private readonly trailColors = new AgentColors();
  /** The agent's timeline: the last `timeline` message and the server's clock minus this window's at its time. */
  private timelineWire: TimelineWire | null = null;
  private timelineOffset = 0;
  private timelineNo = 0;
  /**
   * The history of the sources for the lens Hotspots (`churn`): what the server said last and for which city
   * (`churnFor`; a new city makes it stale), the columns shown (of this city, or carried over from the city before by
   * ID until its own come: `churnCarried`), and how many messages came.
   */
  private churnInfo: ChurnInfo | null = null;
  private churnFor: CityPackage | null = null;
  private churnShown: CityChurn | null = null;
  private churnCarried = false;
  private churnNo = 0;
  /** The types the user marked as understood, as the server last said; null: it sends none. */
  private understoodData: Understood | null = null;
  /** The switch "What I know" of the overview: a choice of this window (`understood.ts`). */
  private understoodOn = false;
  private readonly reading = new Reading();
  /** Grows with every change of the marks or of what is said about them: a key for the card and the panels. */
  understoodVersion = 0;

  /** The arcs of "changed together" are asked for: they follow the selected building (`together.ts`). */
  private togetherOn = false;
  /** The question the city answered when they were asked for: another one (lens, metric, focus, path) ends them. */
  private togetherFor = "";
  private hovered: number | null = null;
  /** The node another part of the window points at (`point`). */
  private pointed: number | null = null;
  private requestNo = 0;
  private userActiveAt = 0;
  private actions: UserAction[] = [];
  private modelStatus: ModelStatus = { state: "none", solution: null };
  private viewId: string | null = null;
  private generationNo = 0;
  private agentName: string | null = null;
  /** The tour running now and the saved tours of the solution, as the server last sent them. */
  private tourInfo: TourInfo | null = null;
  private tourFileList: TourFileInfo[] = [];
  /** The built-in tours the server can make now (`tours.builtins`). */
  private tourBuiltinList: TourFileInfo[] = [];
  private tourBrokenList: TourFileBroken[] = [];
  /**
   * The agent at the airport (`agents.ts`): whether a `hello` of the server came over the connection that is open,
   * when its last scene arrived, and since when this view has known it (`seenArriving`: it came while the window
   * was open; else it was there before).
   */
  private helloCount = 0;
  private linked = false;
  private readonly activity = new AgentActivity();
  private agentKnown: { name: string; at: number; seenArriving: boolean } | null = null;
  private workTimer: ReturnType<typeof setTimeout> | undefined;
  private leading = true;
  private suspended = false;
  private online = false;
  private lost: ServerLost | null = null;
  /** Grows with every city loaded: which city a request for details was asked for. */
  private cityNo = 0;
  /**
   * Requests for details on their way, by request ID, with the city they were asked for. An answer asked for an older
   * city is dropped: it may describe the model before, and the caches of the window and the
   * panel Structure belong to the city shown. Cleared when the connection drops, since no answer comes then.
   */
  private readonly detailsAsked = new Map<string, number>();
  private readonly listeners = new Set<(event: ViewAppEvent) => void>();
  private readonly unsubscribe: Unsubscribe[] = [];
  private readonly now: () => number;
  private readonly monotonic: () => number;
  /** Building land, build-up and first flight. The shell reads its captions. */
  readonly firstStart: FirstStart;
  private spotlight: number | null = null;
  /** Wall-clock time the current full city arrived, for "loaded 2 min ago". */
  private cityArrivedAt: number | null = null;
  private bookmarkList: Bookmark[] = [];
  private ordersInfo: OrdersInfo = { orders: [], localNotes: [], spelling: {}, notNeeded: [] };
  private todoList: TodoItem[] = [];
  /** The map from above is on. */
  private map = false;
  /**
   * The window shows the 2D map because it cannot draw the 3D city, and why; null while the 3D city shows. The
   * map is on for as long and cannot be left: a camera request frames from above.
   */
  private flat: Map2dReason | null = null;
  /** Light or dark mode: with the lens it gives the time of day. Not part of the scene; the agent does not see it. */
  private look: Appearance;
  /** Counts what the lens paints, so the mini map redraws its areas only when they changed. */
  private paintNo = 0;
  /**
   * The opened building: type and file of the source text the panel shows (as the server named them), the
   * details of that type, and its members as a stack of floors.
   */
  private openType: string | null = null;
  private openFile = 0;
  private openDetails: TypeDetails | null = null;
  private stack: FloorStack | null = null;
  /** A source request is on its way: which type and member the panel shows is not known yet. */
  private sourcePending = false;
  /** Last details answer; it often arrives before the source text says which type is open. */
  private lastDetails: TypeDetails | null = null;
  /** What the details asked for last knew of the coverage (`coverageIdentity`); null before the first message. */
  private coverageShown: string | null = null;
  /** Member being read as the code panel reports it, and the slab under the pointer. */
  private readingId: string | null = null;
  private floorHover: number | null = null;
  /** What the renderer shows as the opened building. */
  private cut: Cutaway | null = null;
  /** Callers and callees per member, as far as asked for; cleared with a new city. */
  private readonly memberRelations = new Map<string, MemberRelations>();
  private readonly memberRequests = new Map<string, string>();
  private memberPaint: MemberPaint | null = null;
  /**
   * The build mode: its requests go out with this view's bridge (IDs starting with "z"), its answers come in
   * through `onMessage`. The window draws it.
   */
  readonly build: BuildMode;
  /** The proposals of the open solution: the list, the requests of this view, what to tell the user. */
  readonly proposals: Proposals;
  /**
   * What the user asks of the whole city: a new analysis and surveying it anew, with its undo.
   * Requests with IDs starting with "v".
   */
  readonly cityActions: CityActions;
  /**
   * The layer direction of the solution: the request of this view, answered by a status that
   * carries the style. Request IDs start with "v", like those of `cityActions`.
   */
  readonly layerStyles: LayerStyleRequests;
  /**
   * The lens data of the model shown (`code-facts.ts`): the lenses Domain, Security and Health,
   * the analysis' cycles in the lens Architecture, the package audit, the domain map of the build plan, the parts on
   * request. Request IDs start with "f", "g" and "x".
   */
  readonly codeFacts: CodeFactsSource;
  /** The provider's runtime calls (`live.ts`). Request IDs start with "l". */
  readonly live: LiveRequests;
  /** The floors show the kind of each method by name where they would show visibility (a setting of the window). */
  private floorKindsOn = false;
  /** While the build plan edits domains: the lens Domain paints its preview. */
  private domainPreviewOn = false;
  /** When the phase of the model status began (`statusPhase`), ms since 1970. */
  private statusSinceAt: number | null = null;
  /** The relations last reported in `state` (JSON), so new arcs report only a change. */
  private relationsReported = "";
  /** The special places last reported in `state` (JSON), so a new city reports only a change. */
  private specialReported = "";
  private specialDrawn: { city: CityPackage; ids: string[] | null } | null = null;
  /** The drawn special places last reported as out of sight with their city (JSON), and whether a check is queued. */
  private specialHiddenReported = "";
  private specialHiddenQueued = false;
  /** The car parks last reported in `state` (JSON), and what this view draws of them for the package. */
  private carParksReported = "";
  private carParksDrawn: { city: CityPackage; parks: ViewState["carParks"] | null } | null = null;

  constructor(
    private readonly bridge: Bridge,
    private readonly renderer: CityRenderer,
    private readonly options: ViewAppOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.monotonic = options.monotonic ?? (() => performance.now());
    this.relations = new RelationsLens(
      (requestId, query) => this.bridge.send({ type: "arcs.request", requestId, query }),
      () => this.nextId("a"),
    );
    this.firstStart = new FirstStart(renderer, { now: this.now, monotonic: this.monotonic, ...options.firstStart });
    this.build = new BuildMode(
      (m) => this.bridge.send(m),
      () => this.nextId("z"),
      (note) => this.emit(note ? { type: "build", note } : { type: "changed" }),
    );
    this.proposals = new Proposals(
      (m) => this.bridge.send(m),
      () => this.nextId("q"),
      (note) => this.emit(note ? { type: "proposal", note } : { type: "changed" }),
    );
    this.cityActions = new CityActions(
      (m) => this.bridge.send(m),
      () => this.nextId("v"),
      (note) => this.emit(note ? { type: "city", note } : { type: "changed" }),
      this.now,
    );
    this.layerStyles = new LayerStyleRequests(
      (m) => this.bridge.send(m),
      () => this.nextId("v"),
      (note) => this.emit(note ? { type: "layerStyle", note } : { type: "changed" }),
    );
    this.codeFacts = new CodeFactsSource(
      (m) => this.bridge.send(m),
      (prefix) => this.nextId(prefix),
      (note) => {
        this.factsChanged();
        this.emit(note ? { type: "facts", note } : { type: "changed" });
      },
    );
    this.live = new LiveRequests(
      (m) => this.bridge.send(m),
      () => this.nextId("l"),
      (note) => {
        this.factsChanged();
        this.emit(note ? { type: "live", note } : { type: "live" });
      },
    );
    this.architectureSource =new ArchitectureSource(() => this.architectureReady(), options.architectureWorker ?? null);
    this.local = new LocalTour({
      publish: (info) => {
        // The station the walk shows carries "▶" in the lens; none once it ended or was taken away.
        const station = info && info.state !== "ended" ? info.index : null;
        if (station !== this.pathStation) {
          this.pathStation = station;
          if (this.current.lens === "path") {
            this.repaint();
            this.updateStates();
          }
        }
        this.emit({ type: "tour", tour: this.tour });
      },
      play: (scene, id, index) => this.playLocal(scene, id, index),
    });
    this.look = options.appearance ?? "light";
    // Before the first frame, so a window that starts in dark mode never shows the day.
    if (this.look === "dark") renderer.setDaylight(timeOfDay(this.look, "day"));
  }

  start(): Promise<void> {
    this.unsubscribe.push(
      this.firstStart.subscribe(() => this.onFirstStart()),
      this.bridge.onMessage((m) => this.onMessage(m)),
      this.bridge.onConnectionChange((connected) => {
        this.online = connected;
        if (!connected) this.detailsAsked.clear();
        // Without the server the agent is out of reach: its aircraft leaves, and lands again with the next `hello`.
        if (!connected && this.linked) {
          this.linked = false;
          this.syncAgents("fly");
        }
        // Nor does anybody say when a call ends: the small aircraft of the calls leave too.
        if (!connected) this.renderer.setAgentCalls?.([], "fly");
        this.emit({ type: "changed" });
      }),
    );
    const lostChange = this.bridge.onLostChange?.((lost) => {
      this.lost = lost;
      this.emit({ type: "changed" });
    });
    if (lostChange) this.unsubscribe.push(lostChange);
    return this.bridge.connect();
  }

  stop(): void {
    if (this.trailTimer !== null) clearInterval(this.trailTimer);
    this.trailTimer = null;
    this.unsubscribe.splice(0).forEach((u) => u());
    this.acks.forEach((a) => clearTimeout(a.timer));
    this.acks = [];
    clearTimeout(this.workTimer);
    if (this.flightReport !== null) clearTimeout(this.flightReport);
    this.flightReport = null;
    this.firstStart.dispose();
    this.bridge.close();
  }

  subscribe(listener: (event: ViewAppEvent) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // --- read access for the shell -----------------------------------------------------------------------------

  /** Footprints of the agents shown in the city (a setting of this window). */
  get footprints(): boolean {
    return this.trailOn;
  }
  setFootprints(on: boolean): void {
    if (on === this.trailOn) return;
    this.trailOn = on;
    this.trailNo++;
    this.applyTrail();
    this.emit({ type: "changed" });
  }
  /** The server's clock, as the ages of the trail are counted. */
  private trailNow(): number {
    return this.now() + this.trailOffset;
  }
  /** The agents with footprints, newest first, each with its colour. */
  get trailAgentRows(): TrailAgentRow[] {
    return trailAgents(this.trailWire, this.trailNow(), this.trailColors, (id) => this.label(id));
  }
  /** Where the trail comes from (the window's guide); null without a solution or from an older server. */
  get trailSetup(): TrailSetupWire | null {
    return this.trailSetupInfo;
  }
  /** Counts the trail messages and switches: a key for what shows the trail. */
  get trailVersion(): number {
    return this.trailNo;
  }
  /** Counts the timeline messages: a key for the panel that shows it. */
  get timelineVersion(): number {
    return this.timelineNo;
  }
  /** Whether the server sends a timeline (an older one does not). */
  get hasTimeline(): boolean {
    return this.timelineWire !== null;
  }
  /** The timeline as the panel shows it now, or null without one; colours are those of the footprints. */
  timelinePanel(filter: TimelineFilter): TimelinePanel | null {
    const offset = this.timelineOffset;
    return timelinePanel(this.timelineWire, this.now() + offset, filter, this.trailColors, (id) => this.label(id), (t) => t - offset);
  }
  /** The card's lines about a building's footprints. */
  trailCard(type: string): TrailCardText | null {
    return trailCardText(this.trailWire, type, this.trailNow(), this.trailColors);
  }
  /** The footprints the city shows now (mini map); none while switched off. */
  get trailPrints(): TrailPicture["prints"] {
    return this.trailPic?.prints ?? [];
  }

  /** What of the trail the city shows now (legend): nothing while switched off. */
  get trailShown(): { prints: number; glows: boolean; stale: boolean } {
    const picture = this.trailPic;
    return { prints: picture?.prints.length ?? 0, glows: (picture?.glows.length ?? 0) > 0, stale: picture?.prints.some((p) => p.stale) ?? false };
  }

  private trailPictureNow(): TrailPicture | null {
    if (!this.city || this.city.stage !== "full") return null;
    // In the opened building the floors are its slabs; elsewhere the place the server gave.
    const slabs = this.cut && this.stack ? { type: this.openType, stack: this.stack } : null;
    const shares = slabs
      ? (member: string): [number, number] | undefined => {
          const i = slabOfMember(slabs.stack, member);
          const slab = i >= 0 ? slabs.stack.slabs[i] : undefined;
          return slab ? [slab.from, slab.to] : undefined;
        }
      : undefined;
    return trailPicture(this.trailWire, this.trailNow(), this.trailColors, (id) => this.byId.get(id), shares);
  }

  /** Hands the renderer the trail as it is now; true when it changed. */
  private applyTrail(): boolean {
    if (!this.renderer.setTrail) return false;
    const picture = (this.trailPic = this.trailOn ? this.trailPictureNow() : null);
    const key = picture ? JSON.stringify(picture) : "";
    if (key === this.trailDrawn) return false;
    this.trailDrawn = key;
    this.renderer.setTrail(picture);
    return true;
  }

  private receiveTrail(m: ServerMessage & { type: "trail" }): void {
    this.trailWire = m.trail ?? null;
    this.trailSetupInfo = m.setup ?? null;
    if (this.trailWire) this.trailOffset = this.trailWire.view.at - this.now();
    this.trailNo++;
    this.applyTrail();
    // Footprints age on without a message: fresh to recent to earlier, and then away.
    const some = (this.trailWire?.view.buildings.length ?? 0) > 0;
    if (some && this.trailTimer === null) {
      this.trailTimer = setInterval(() => {
        if (this.applyTrail()) {
          this.trailNo++;
          this.emit({ type: "changed" });
        }
      }, 5000);
    } else if (!some && this.trailTimer !== null) {
      clearInterval(this.trailTimer);
      this.trailTimer = null;
    }
    this.emit({ type: "changed" });
  }

  get scene(): ResolvedScene {
    return this.current;
  }
  /** Bookmarks of the open solution, as the server keeps them. */
  get bookmarks(): readonly Bookmark[] {
    return this.bookmarkList;
  }
  /** Orders to the agent, local notes, the analyser's spelling of code notes and notes no longer needed. */
  get orders(): OrdersInfo {
    return this.ordersInfo;
  }
  /** The to-do list of the open solution, as the server keeps it. */
  get todos(): readonly TodoItem[] {
    return this.todoList;
  }
  get status(): ModelStatus {
    return this.modelStatus;
  }
  /** The layer direction the server holds for the solution ("auto" when the status does not say). */
  get layerStyle(): LayerStyle {
    return layerStyleOf(this.modelStatus);
  }
  /** When the phase of the status began (waiting for the agent, a relayout …), ms since 1970; null before any. */
  get statusSince(): number | null {
    return this.statusSinceAt;
  }
  get arcs(): readonly Arc[] {
    return this.relations.arcs;
  }
  /** What the relations lens currently shows: mode, collapse level, number of arcs drawn, whether more exist. */
  get relationsInfo(): { mode: string; collapse: string; truncated: boolean; shown: number; pending: boolean; incoming: number; outgoing: number; member: string | null } {
    const mode = this.paint?.mode ?? "off";
    const shown = this.arcsHeld ? 0 : (this.paint?.arcs.length ?? 0);
    const focus = mode === "focus";
    const member = this.memberPaint ? this.memberFocus() : null;
    return {
      mode,
      collapse: member ? "building" : this.relations.collapse,
      truncated: focus && (this.paint?.truncated ?? false),
      shown,
      pending: this.relations.pending || this.memberPending,
      incoming: focus ? (this.paint?.incoming ?? 0) : 0,
      outgoing: focus ? (this.paint?.outgoing ?? 0) : 0,
      // The arcs are those of one member, starting at its floor: its name, e.g. "InvoiceService.Issue".
      member: member ? this.memberName(member.member) : null,
    };
  }
  /**
   * The opened building as floors, for the shell (legend, hover, clicks): null while no building is open or its
   * members are not known yet. `arcs` is true while the arcs start at a floor.
   */
  get floors(): { type: string; node: number; stack: FloorStack; lens: FloorLens; marks?: FloorVerdict[]; complexityUnknown?: boolean; complexityNone?: boolean; changeItems?: LegendItem[]; arcs: boolean; partial: boolean; counts: boolean } | null {
    const cut = this.cut;
    if (!cut || !this.stack || !this.openType || !this.openDetails) return null;
    const lens = this.floorLens();
    const changes = lens === "changes" ? this.floorChangesShown() : null;
    return {
      type: this.openType,
      node: cut.node,
      stack: this.stack,
      lens,
      ...(lens === "unused" ? { marks: [...new Set(this.floorMarks(cut.node)?.values() ?? [])] } : {}),
      ...(lens === "complexity" ? this.floorComplexity(this.stack) : {}),
      ...(changes ? { changeItems: floorChangesLegend(this.stack.slabs, changes) } : {}),
      ...(lens === "fact" ? { factItems: factFloorLegend(this.factFloorMode()!, this.stack.slabs.flatMap((s) => s.members), this.factFloorOptions().factClass ?? null, effectFilterOf(this.current.metric)) } : {}),
      arcs: this.memberPaint !== null,
      partial: this.stack.slabs.some((s) => s.file !== this.openFile),
      counts: this.openDetails.members.some((m) => m.callers !== undefined),
    };
  }
  /**
   * Height in metres at which the anchor line of the code panel ends at the opened building: the middle of the
   * floor being read. Undefined when nothing is read or the floors are not shown (map from above): then the roof.
   */
  get readingHeight(): number | undefined {
    const mark = this.map ? null : (this.cut?.mark ?? null);
    const slab = mark === null ? undefined : this.cut!.slabs[mark];
    return slab ? (slab.bottom + slab.top) / 2 : undefined;
  }
  /** The member being read in the opened building (its floor is marked), with its type; null when none (proposals on floors). */
  get readingFloor(): { type: string; floor: Floor; relations: MemberRelations | null } | null {
    const m = this.readingId && this.openType ? this.openDetails?.members.find((x) => x.id === this.readingId) : undefined;
    return m ? { type: this.openType!, floor: memberRows(this.openDetails).find((f) => f.id === m.id)!, relations: this.memberRelations.get(m.id) ?? null } : null;
  }
  /** Callers and callees of the member the arcs start from, for a list; null without such a member. */
  get memberFocusRelations(): MemberRelations | null {
    const focus = this.memberPaint ? this.memberFocus() : null;
    return focus ? (this.memberRelations.get(focus.member) ?? null) : null;
  }
  /** Wall-clock time (ms) the current full city arrived; null before. */
  get loadedAt(): number | null {
    return this.cityArrivedAt;
  }
  get connected(): boolean {
    return this.online;
  }
  /** The server is gone for more than a moment, and why (`ServerLost`); null while connected or still just retrying. */
  get serverLost(): ServerLost | null {
    return this.online ? null : this.lost;
  }
  get isLeading(): boolean {
    return this.leading;
  }
  /** Display name of the agent the server talks to ("Claude", "OpenCode", "Codex"); null when unknown. */
  get agent(): string | null {
    return this.agentName;
  }
  /**
   * Since when this view has known the agent that is connected (wall clock), or null without one. `seenArriving`
   * is false for an agent that was there when the window opened: it connected some time before.
   */
  get agentSince(): { at: number; seenArriving: boolean } | null {
    return this.agentKnown ? { at: this.agentKnown.at, seenArriving: this.agentKnown.seenArriving } : null;
  }
  /** True while the agent counts as working: a scene of its own arrived a moment ago (`WORKING_MS`). */
  get agentWorking(): boolean {
    return this.agentKnown !== null && this.activity.working(this.monotonic());
  }

  get generation(): number {
    return this.generationNo;
  }
  get cityPackage(): CityPackage | null {
    return this.city;
  }
  /**
   * The tour running now (or ended): a walk along a path this window plays itself ("Walk this path"), else the tour
   * as the server holds it; null before the first tour.
   */
  get tour(): TourInfo | null {
    return this.local.info ?? this.tourInfo;
  }
  /** The tour on screen is a walk this window plays itself: no agent hears a question at its stations. */
  get localTour(): boolean {
    return this.local.active;
  }
  /** The curated tours in `.codecivitas/tours/` of the open solution, read and checked by the server. */
  get tourFiles(): readonly TourFileInfo[] {
    return this.tourFileList;
  }

  /** The built-in tours the server can make now, started like a saved one by their name. */
  get tourBuiltins(): readonly TourFileInfo[] {
    return this.tourBuiltinList;
  }
  /** The files in `.codecivitas/tours/` that cannot play, with the reason (empty from an older server). */
  get tourFilesBroken(): readonly TourFileBroken[] {
    return this.tourBrokenList;
  }
  /**
   * An edit of the tour of the server: the user's own in the editor of the panel Tours. Like the tour bar's
   * controls it is no navigation input; the server pauses a tour that plays for it.
   */
  editTour(edit: TourEdit): void {
    this.bridge.send({ type: "tour.edit", edit });
  }
  /** Saves the tour of the server: to its file (`name` absent) or as a new one; `reviewed` only from the user. */
  saveTour(options: { name?: string; reviewed: boolean; author?: string; overwrite?: boolean }): void {
    this.bridge.send({ type: "tour.save", reviewed: options.reviewed, ...(options.name ? { name: options.name } : {}), ...(options.author ? { author: options.author } : {}), ...(options.overwrite ? { overwrite: true } : {}) });
  }
  /** What this view shows now as the scene of a tour station ("use this view", `stationSceneFromView`). */
  stationSceneNow(): Scene {
    const inView = this.city ? this.renderer.inView().slice(0, MAX_REPORTED_IDS).map((i) => this.idOf(i)) : [];
    return stationSceneFromView(this.current, inView);
  }
  /**
   * A step of the tour bar or a question at a station. Tour controls and questions are no user input (contracts,
   * "Tours"): neither `userActiveAt` nor `lastActions` changes, so the server does not pause the tour for them.
   */
  sendTour(message: Extract<ViewMessage, { type: "tour.control" | "tour.question" }>): void {
    // A walk along a path is this window's own: its controls stay here. A saved tour started from the panel is the
    // server's, and replaces it.
    if (this.local.active && !(message.type === "tour.control" && message.action === "start")) {
      if (message.type === "tour.control") this.local.control(message.action, message.at, message.index, message.auto === true);
      else this.local.pause("question");
      return;
    }
    this.bridge.send(message);
  }

  get pendingSuggestion(): boolean {
    return this.suggestion !== null;
  }
  /** True while the map from above is on (key M), and always on the 2D map. */
  get mapView(): boolean {
    return this.map;
  }

  /** Why the window shows the 2D map instead of the 3D city; null while the 3D city shows. */
  get map2d(): Map2dReason | null {
    return this.flat;
  }

  /**
   * The window shows the 2D map from now on (`reason`), or the 3D city again (null). On the map the map from above is
   * on and stays on; the server learns it with the next state.
   */
  setMap2d(reason: Map2dReason | null): void {
    if (reason === this.flat) return;
    this.flat = reason;
    if (reason) this.switchMap(true, "cut");
    this.reportState();
    this.emit({ type: "changed" });
  }
  /** Light or dark mode. */
  get appearance(): Appearance {
    return this.look;
  }
  /**
   * Switches between light and dark mode. Interface and city change together; the city with a soft transition.
   * The scene stays as it is: the appearance belongs to this screen, not to what is shown.
   */
  setAppearance(appearance: Appearance): void {
    if (appearance === this.look) return;
    this.look = appearance;
    this.paintNo++; // the mini map has night colours as well
    // The main connections of the overview are ink, and ink follows the ground: draw them anew. Everything else
    // the lens shows keeps its colours, so only the time of day changes (and no light pulse runs again).
    if (this.city && this.paint?.mode === "overview") this.repaint();
    else this.renderer.setDaylight(timeOfDay(appearance, this.paint?.daylight ?? "day"));
    this.emit({ type: "changed" });
  }
  /**
   * What the lens paints, for a second picture of the same city (the mini map): daylight, colour per node with its
   * palette, state bits per node as the lens sets them (without selection and hover). `version` changes whenever
   * any of it does, and with the appearance (`night`).
   */
  get lensPaint(): { version: number; daylight: LensLight; night: boolean; colors: Uint16Array | null; palette: readonly string[] | null; states: Uint8Array | null; strongest: boolean } {
    const p = this.paint;
    return { version: this.paintNo, daylight: p?.daylight ?? "day", night: this.look === "dark", colors: p?.colors ?? null, palette: p?.palette ?? null, states: p?.states ?? null, strongest: p?.strongest === true };
  }

  /**
   * The metric the lens on screen shows (`scene.metric`, or the lens's default for this package); null for a lens
   * without metrics. The lenses Complexity and Layers colour by it.
   */
  get metric(): LensMetric | null {
    const lens = this.current.lens;
    if (lens === "complexity") return shownMetric(this.city, this.current.metric);
    if (lens === "layers") return shownLayerMetric(this.current.metric);
    if (lens === "hotspots") return shownHotspotMetric(this.city, this.current.metric);
    return null;
  }

  /**
   * The history of the sources for the lens Hotspots, for the city shown: what the server said last for it, and the
   * columns when they fit it (its own, or those of the city before taken over by ID until its own come).
   */
  get hotspotHistory(): HotspotHistory {
    const info = this.churnFor === this.city ? this.churnInfo : null;
    const churn = this.churnShown && churnFits(this.city, this.churnShown) ? this.churnShown : null;
    const carried = churn !== null && this.churnCarried;
    return { info, churn, carried, updating: churn !== null && (carried || info?.state === "pending") };
  }
  /** Counts the `churn` messages and the cities, so the window rebuilds what depends on the history. */
  get churnVersion(): number {
    return this.churnNo;
  }

  /** The city shows the types often committed with the selected building instead of the arcs of the lens. */
  get togetherShown(): boolean {
    return this.togetherOn && this.paintedTogether;
  }
  private paintedTogether = false;

  /** The history as received, for the card: its columns and pairs are of this city unless `carried`. */
  get togetherHistory(): { churn: CityChurn | null; carried: boolean } {
    return { churn: this.churnShown && churnFits(this.city, this.churnShown) ? this.churnShown : null, carried: this.churnCarried };
  }

  // --- what the user marked as understood --------------------------------------------------------------------------

  get understood(): Understood | null {
    return this.understoodData;
  }

  /** The switch "What I know" is on (always in the overview lens: another lens ends it). */
  get understoodShown(): boolean {
    return this.understoodOn && this.current.lens === "overview" && this.city?.stage === "full";
  }

  /** Lights what is not marked yet; turns the overview on first. Never set by a scene. */
  setUnderstoodShown(on: boolean): void {
    if (on && this.current.lens !== "overview") this.setLens("overview");
    if (on === this.understoodOn) return;
    this.understoodOn = on;
    this.understoodVersion++;
    this.repaint();
    this.updateStates();
    this.userAction("lens");
    this.emit({ type: "changed" });
  }

  /** The code of this type changed with a new analysis while it was selected. */
  understoodMoved(id: string): boolean {
    return this.reading.moved(id);
  }

  /**
   * The user marks a type as understood, takes the mark away, or takes that back. False without a connection: nothing
   * was sent. That it was done comes as an `understood` event.
   */
  changeUnderstood(id: string, action: UnderstoodAction): boolean {
    const data = this.understoodData;
    if (!data || !this.online) return false;
    this.reading.seen(id);
    this.understoodVersion++;
    this.bridge.send(action === "undo" ? { type: "understood.undo", id } : { type: "understood.set", id, on: action === "mark", basis: data.basis });
    return true;
  }

  /** Shows or hides those arcs (the button on the card). A choice of this window: neither scene nor agent knows it. */
  setTogether(on: boolean): void {
    if (on === this.togetherOn) return;
    this.togetherOn = on;
    this.togetherFor = this.togetherQuestion();
    this.repaint();
    this.updateStates();
    this.userAction("camera");
    // The partners may stand far away: the camera takes them all into view, as the button promises to show them.
    const arcs = on ? this.paint?.arcs ?? [] : [];
    if (arcs.length > 0) void this.flyTo([arcs[0]!.from, ...arcs.map((a) => a.to)]);
  }

  private togetherQuestion(): string {
    const { lens, metric, focus, path, healthView } = this.current;
    return JSON.stringify([lens, metric, focus, path, healthView]);
  }

  /** The paint of "changed together" for the one selected building, null when it is off or there is nothing to show. */
  private togetherPaint(): RelationPaint | null {
    const selected = this.selectedIndices();
    const city = this.city;
    if (this.togetherOn && this.togetherQuestion() !== this.togetherFor) this.togetherOn = false;
    if (!this.togetherOn || !city || selected.length !== 1) return null;
    const { churn, carried } = this.togetherHistory;
    const name = (i: number) => city.strings[city.labelRef[i]!] ?? "";
    return paintTogether(city, selected[0]!, togetherPartners(city, churn, carried, selected[0]!), name);
  }

  /**
   * The user chooses what the colours of the lens show (panel Lenses, palette). It goes into the scene
   * (`scene.metric`), so the agent and `look` see it, and only colours and states are written anew.
   */
  setMetric(metric: LensMetric | null): void {
    if ((metric ?? undefined) === this.current.metric) return;
    this.current = mergeScene(this.current, { metric });
    this.rememberMetric();
    this.repaint();
    this.updateStates();
    this.userAction("lens", this.current.lens);
  }

  /** The last metric chosen per lens: switching back to the lens brings it back, though another lens changed it. */
  private readonly metricOf: { complexity?: LensMetric; layers?: LensMetric; hotspots?: LensMetric } = {};
  private rememberMetric(): void {
    const m = this.current.metric;
    // Hotspots weighs some of the metrics of Complexity: a choice made there is remembered for that lens.
    if (this.current.lens === "hotspots" && hotspotChoice(m)) this.metricOf.hotspots = m!;
    else if (complexityChoice(m)) this.metricOf.complexity = m!;
    else if (layerChoice(m)) this.metricOf.layers = m!;
  }

  indexOf(id: string): number | undefined {
    return this.byId.get(id);
  }
  idOf(index: number): string {
    return this.city ? (this.city.strings[this.city.idRef[index]!] ?? "") : "";
  }
  labelOf(index: number): string {
    return this.city ? (this.city.strings[this.city.labelRef[index]!] ?? "") : "";
  }
  /** Label for an ID; the ID itself if the city does not know it. */
  label(id: string): string {
    const i = this.byId.get(id);
    return i === undefined ? id : this.labelOf(i);
  }
  /** Ancestor labels of a node, land first, e.g. ["Shop", "Billing", "Shop.Billing"]. */
  path(index: number): string[] {
    const out: string[] = [];
    if (!this.city) return out;
    for (let i = this.city.parent[index]!; i >= 0; i = this.city.parent[i]!) out.unshift(this.labelOf(i));
    return out;
  }

  // --- user input --------------------------------------------------------------------------------------------

  /**
   * Click: select a node (or clear with null). `fly` also frames it, or moves the current view with `keep-view`. `toggle`
   * adds the node to the selection or takes it out (Ctrl+click). `via` names the action for the server.
   */
  select(index: number | null, options: { fly?: boolean | "keep-view"; toggle?: boolean; via?: "select" | "search" } = {}): void {
    const id = index === null || index === 0 ? null : this.idOf(index);
    let select = id ? [id] : [];
    if (options.toggle && id) select = this.current.select.includes(id) ? this.current.select.filter((s) => s !== id) : [...this.current.select, id];
    this.current = { ...this.current, select };
    this.afterSelectionChange();
    if (options.fly && index !== null) this.flyTo(this.selectedIndices(), undefined, "fly", options.fly === "keep-view");
    this.userAction(options.via ?? "select", id ?? undefined);
  }

  /** Several nodes at once, e.g. a chip removed from the filter bar. Unknown IDs are dropped. */
  setSelection(ids: readonly string[], options: { fly?: boolean } = {}): void {
    this.current = { ...this.current, select: ids.filter((id) => this.byId.has(id)) };
    this.afterSelectionChange();
    if (options.fly) this.flyTo(this.selectedIndices());
    this.userAction("select", this.current.select[0]);
  }

  /**
   * A change in the build mode, for the server's record of what the user did (`look`) and for the priority of
   * the user: a scene of the agent right after it becomes a suggestion.
   */
  noteBuild(target?: string): void {
    this.userAction("build", target);
  }

  /** Direction, depth, kinds and rest of the relations focus (lens settings, filter bar). */
  setFocus(focus: Focus): void {
    this.current = { ...this.current, focus: { ...focus } };
    this.afterSelectionChange(false);
    this.userAction("focus");
  }

  /**
   * Back and forward, bookmarks: selection, lens and focus of an earlier view. The camera frames `frame` if given
   * (a bookmark without selection keeps its place), else the selection. Symbols that are gone are left out.
   */
  restoreView(view: { select: readonly string[]; lens: Lens; metric?: LensMetric; path?: PathMode; healthView?: HealthView; focus: Focus | null; frame?: readonly string[]; map?: boolean; open?: string | null }): void {
    // A view that was seen on the map comes back as a map, one from the city as the city; a bookmark has no
    // say in this and keeps what is on.
    if (view.map !== undefined) this.switchMap(view.map);
    // The same for the code: a view comes back with the member that was open in it (or with the panel closed).
    if (view.open !== undefined) this.restoreOpen(view.open);
    this.togetherOn = false;
    const select = view.select.filter((id) => this.byId.has(id));
    const frame = view.frame ? view.frame.filter((id) => this.byId.has(id)) : select;
    const selectionChanged = select.length !== this.current.select.length || select.some((id, k) => id !== this.current.select[k]);
    const painted = this.paintNo;
    const before = this.current;
    this.current = { ...this.current, select, lens: view.lens, focus: view.focus, camera: { frame: [...frame] } };
    // The metric of a lens that colours by one comes back with the view; a view without one shows the default.
    if (view.metric !== undefined || view.lens === "complexity" || view.lens === "layers" || view.lens === "hotspots") this.current = mergeScene(this.current, { metric: view.metric ?? null });
    // The question of the lens Path the same way: a view of the lens without one asks what its selection implies.
    if (view.path !== undefined || view.lens === "path") this.current = mergeScene(this.current, { path: view.path ?? null });
    // The view of the lens Health: a view that saved one brings it back; one without keeps the window's.
    if (view.healthView !== undefined) this.current = mergeScene(this.current, { healthView: view.healthView });
    this.rememberMetric();
    this.afterSelectionChange(selectionChanged);
    if (this.paintNo === painted && (before.lens !== this.current.lens || before.metric !== this.current.metric || before.path !== this.current.path || before.healthView !== this.current.healthView)) {
      this.repaint();
      this.updateStates();
    }
    if (before.healthView !== this.current.healthView) this.paintCutaway();
    this.flyTo(frame.map((id) => this.byId.get(id)!));
    this.userAction("camera");
  }

  /**
   * Saves the current view under `name` (the server keeps it; one of the same name is replaced). `place` is what
   * the camera should frame when nothing is selected, e.g. the district in the middle of the view.
   */
  saveBookmark(name: string, place: readonly string[] = [], replaces?: string): void {
    const s = this.current;
    // `path` is not in the bookmark contract yet (`Bookmark` in protocol.ts); a server that knows it keeps it, one that
    // does not drops it, and the bookmark shows the question its selection implies.
    const bookmark = { name, select: [...s.select], lens: s.lens, ...(s.metric ? { metric: s.metric } : {}), ...(s.path ? { path: s.path } : {}), ...(s.lens === "health" ? { healthView: this.healthView } : {}), focus: s.focus, frame: s.select.length > 0 ? [...s.select] : [...place] } as Omit<Bookmark, "savedAt">;
    this.bridge.send({ type: "bookmark.save", bookmark, ...(replaces !== undefined ? { replaces } : {}) });
  }

  deleteBookmark(name: string): void {
    this.bridge.send({ type: "bookmark.delete", name });
  }

  /** Makes an order for the agent: add a code note, or remove one that is no longer needed. The server keeps it. */
  sendOrder(action: "add" | "remove", kind: NoteOrderKind, target: string, reason: string): void {
    this.bridge.send({ type: "order.create", order: { action, kind, target, reason } });
  }

  withdrawOrder(id: number): void {
    this.bridge.send({ type: "order.withdraw", id });
  }

  /** The start check: "Later" closes the prompt for this start, in every window. */
  startCheckLater(): void {
    this.bridge.send({ type: "startCheck.later" });
  }

  /** The start check: the user asks the agent to check AICB and analyse (`model`) or agrees that it plans the city (`planning`). */
  startCheckAsk(step: "model" | "planning"): void {
    this.bridge.send({ type: "startCheck.ask", step });
  }

  saveLocalNote(target: string, kind: NoteOrderKind, reason: string): void {
    this.bridge.send({ type: "note.save", note: { target, kind, reason } });
  }

  deleteLocalNote(target: string, kind: NoteOrderKind): void {
    this.bridge.send({ type: "note.delete", target, kind });
  }

  /** Puts a type on the to-do list, or with `id` changes the kind and text of an entry. */
  saveTodo(target: string, kind: TodoKind, text: string, id?: number): void {
    this.bridge.send({ type: "todo.save", todo: { ...(id !== undefined ? { id } : {}), target, kind, text } });
  }

  setTodoDone(id: number, done: boolean): void {
    this.bridge.send({ type: "todo.done", id, done });
  }

  deleteTodo(id: number): void {
    this.bridge.send({ type: "todo.delete", id });
  }

  /** Goes to a bookmark. False if there is none of that name. */
  openBookmark(name: string): boolean {
    const b = this.bookmarkList.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (!b) return false;
    this.restoreView(b);
    return true;
  }

  setLens(lens: Lens): void {
    if (lens === this.current.lens) return;
    this.current = { ...this.current, lens, focus: lens === "relations" ? (this.current.focus ?? { ...DEFAULT_FOCUS }) : this.current.focus };
    // The metric chosen last in this lens comes back, though the other lens with metrics changed the scene's one.
    const remembered = lens === "complexity" ? this.metricOf.complexity : lens === "layers" ? this.metricOf.layers : lens === "hotspots" ? this.metricOf.hotspots : undefined;
    const own = lens === "complexity" ? complexityChoice(this.current.metric) : lens === "layers" ? layerChoice(this.current.metric) : lens === "hotspots" ? hotspotChoice(this.current.metric) : undefined;
    if (remembered && !own) this.current = mergeScene(this.current, { metric: remembered });
    const painted = this.paintNo;
    this.requestArcs();
    // Lenses without arcs (Structure, Unused, Changes) ask the server for the same nothing: paint the new one anyway.
    if (this.paintNo === painted) this.repaint();
    this.updateStates();
    this.userAction("lens", lens);
  }

  /**
   * Click on a collapsed arc end ("12 callers in Web"): opens it, so its buildings appear one by one.
   * Returns false if the node is not a collapsed end; the caller then treats the click as a selection.
   */
  expandRelation(index: number): boolean {
    const id = this.idOf(index);
    if (!this.relations.expand(this.relationsContext(), id)) return false;
    this.userAction("focus", id);
    return true;
  }

  hover(index: number | null): void {
    if (index === this.hovered) return;
    this.hovered = index;
    this.updateStates();
  }

  /**
   * Another part of the window points at a node (the structure tree): the renderer marks it strongly
   * (`CityRenderer.setPointer`), the camera stays. Not a node state, so no buffer of the whole city is written; the
   * quiet hover of the pointer in the city (`hover`) is left alone. A new city ends it.
   */
  point(index: number | null): void {
    const next = index !== null && this.city && Number.isInteger(index) && index >= 0 && index < this.city.nodeCount ? index : null;
    if (next === this.pointed) return;
    this.pointed = next;
    this.renderer.setPointer?.(next);
  }

  /** The node pointed at (`point`), or null. */
  get pointedAt(): number | null {
    return this.pointed;
  }

  // --- the opened building ------------------------------------------------------------------------------------

  /** Slab of the opened building under the pointer (`CityRenderer.pickSlab`), or null. */
  hoverFloor(slab: number | null): void {
    if (slab === this.floorHover) return;
    this.floorHover = slab;
    this.paintCutaway();
  }

  /**
   * The code panel reports the member being read (scrolling, or a jump): the mark at the building moves there at
   * once. The scene follows a moment later with `noteOpen`. No second computation of the reading line here.
   */
  noteReading(memberId: string | null): void {
    if (memberId === this.readingId) return;
    this.readingId = memberId;
    this.paintCutaway();
  }

  /** The member a click on a slab goes to, with its type; null for a slab without a place in the source. */
  floorAt(slab: number): { type: string; floor: Floor } | null {
    const floor = floorTarget(this.stack, slab);
    return floor && this.openType ? { type: this.openType, floor } : null;
  }

  /** What a slab is called under the pointer: "Issue · public method · 24 lines". */
  floorTitle(slab: number): string {
    if (!this.openType || !this.openDetails) return "";
    return floorTitle(this.stack, slab, this.label(this.openType), {
      files: this.openDetails.files.map((f) => f.path),
      shownFile: this.openFile,
      relations: this.memberFocusRelations,
      typeId: this.openType,
      verdicts: this.cut ? this.floorMarks(this.cut.node) : null,
      complexity: this.floorLens() === "complexity",
      changes: this.floorLens() === "changes" ? this.floorChangesShown() : null,
    });
  }

  /**
   * What the user keeps outside the model, for the lens Unused: local notes, and note lines that are in the file but
   * in no analysis yet. The model's own notes are in the city package.
   */
  get keptElsewhere(): Map<string, string> {
    // The words in brackets follow the language of the window: built again after a change of it.
    if (this.keptFor !== this.ordersInfo || this.keptLocale !== localeVersion()) {
      this.keptFor = this.ordersInfo;
      this.keptLocale = localeVersion();
      this.keptMap = keptByUserL(this.ordersInfo.orders, this.ordersInfo.localNotes);
    }
    return this.keptMap;
  }
  private keptFor: OrdersInfo | null = null;
  private keptLocale = -1;
  private keptMap = new Map<string, string>();

  /** How the floors of the opened building are coloured: by relations, by the verdict of the analysis, else by visibility. */
  /** Lens Complexity: whether some floors of the opened building lack a value, and whether some have no code paths. */
  private floorComplexity(stack: FloorStack): { complexityUnknown: boolean; complexityNone: boolean } {
    const carriers = complexityCarriers(stack);
    const shown = stack.slabs.map((s) => slabComplexity(s, carriers));
    return { complexityUnknown: shown.includes("unknown"), complexityNone: shown.includes("none") };
  }

  private floorLens(): FloorLens {
    return this.factFloorMode() !== null ? "fact" : this.baseFloorLens();
  }

  private baseFloorLens(): FloorLens {
    if (this.current.lens === "relations") return "relations";
    if (this.current.lens === "complexity") return "complexity";
    // Lens Changes: the floors say which members are new, changed or stayed, once there is a comparison.
    if (this.current.lens === "changes" && this.changes) return "changes";
    return this.current.lens === "unused" && unusedStage(this.city) === 2 ? "unused" : "visibility";
  }

  /**
   * Lens Changes: what the floors of the opened building show (new, changed and unchanged members, those that went),
   * from the changes shown (since the last analysis or since the last visit). Kept per changes and type.
   */
  private floorChangesShown(): FloorChanges | null {
    const changes = this.changes;
    const type = this.openType;
    if (!changes || !type || !this.city) return null;
    if (this.floorChangesKey?.changes === changes && this.floorChangesKey.type === type && this.floorChangesKey.city === this.city) return this.floorChangesKey.value;
    const node = this.byId.get(type);
    const entry = node === undefined ? undefined : changesOn(this.city, changes)?.byNode.get(node);
    const value = floorChanges(changes, entry, type);
    this.floorChangesKey = { changes, type, city: this.city, value };
    return value;
  }
  private floorChangesKey: { changes: CityChanges; type: string; city: CityPackage; value: FloorChanges } | null = null;

  /** Lens Unused, stage 2: the marks on the members of the opened building; null in every other case. */
  private floorMarks(node: number): Map<string, FloorVerdict> | null {
    if (this.floorLens() !== "unused" || !this.openDetails) return null;
    return floorVerdicts(this.city, node, this.openDetails.members, this.keptElsewhere);
  }

  /**
   * The member to open at a building that is the far end of an arc from a floor (flow C): the one with
   * the most places in the code. Null if the node is no such end.
   */
  relatedAt(index: number): MemberRelation | null {
    return this.memberPaint?.ends.get(index) ?? null;
  }

  /**
   * Brings an opened building close enough to read its floors: the camera frames it alone, from the side. Used
   * when the user opens a building; a scene from Claude brings its own camera request.
   */
  frameOpened(index: number): void {
    if (!this.city || index <= 0 || index >= this.city.nodeCount) return;
    this.current = { ...this.current, camera: { frame: [this.idOf(index)], distance: "close" } };
    // An interrupted flight still counts as done: the user took over.
    void this.renderer.frame({ nodes: [index], distance: "floors", transition: "fly" }).then(
      () => this.reportAfterFlight(),
      () => this.reportAfterFlight(),
    );
    this.userAction("camera");
  }

  /**
   * The camera frames nodes the window chose (a proposal with where it starts and ends, the members of a large
   * cycle) without selecting them. The scene keeps its camera request; the server hears what is in view after the
   * flight.
   */
  frameNodes(nodes: readonly number[]): void {
    void this.flyTo([...nodes]);
  }

  /**
   * How much of the selection is in the free part of the city now (`CityRenderer.framedShare`), with the nodes it
   * was asked for; null without a selection, while a flight is under way or when the renderer cannot tell. The window
   * asks before it changes the room of the city and hands the answer to `keepFramed` afterwards.
   */
  framedNow(): { nodes: number[]; share: number } | null {
    const nodes = this.selectedIndices();
    if (nodes.length === 0 || !this.renderer.framedShare || this.renderer.flying) return null;
    return { nodes, share: this.renderer.framedShare(nodes) };
  }

  /**
   * After the room of the city changed (the code panel or a panel opened or closed): brings the selection back into
   * the free part when it was framed before and is covered now (`needsReframe`), with the gentlest move
   * (`glideIntoFree`). Nothing moves for a selection that is still free, one the user had moved aside, a changed
   * selection, or while a flight is under way. The scene keeps its camera request; the server hears what is in view.
   */
  keepFramed(before: { nodes: number[]; share: number } | null): boolean {
    if (!before || !this.city || !this.renderer.framedShare || !this.renderer.glideIntoFree || this.renderer.flying) return false;
    const now = this.selectedIndices();
    if (now.length !== before.nodes.length || now.some((n, k) => n !== before.nodes[k])) return false;
    if (!needsReframe(before.share, this.renderer.framedShare(now))) return false;
    void this.renderer.glideIntoFree(now).then(
      () => this.reportAfterFlight(),
      () => this.reportAfterFlight(),
    );
    return true;
  }

  /**
   * Map from above on or off (key M): the same city seen straight down, north up. The place in the middle of the
   * view stays the same in both directions.
   */
  setMapView(on: boolean): void {
    if (!this.switchMap(on)) return;
    this.userAction("camera");
  }

  toggleMapView(): void {
    this.setMapView(!this.map);
  }

  private switchMap(on: boolean, transition: "fly" | "cut" = "fly"): boolean {
    // The 2D map has nothing to go back to.
    if (on === this.map || (this.flat && !on)) return false;
    this.map = on;
    this.renderer.setMapView(on, transition);
    return true;
  }

  /** Home key: whole land. */
  frameLand(): void {
    this.current = { ...this.current, camera: { frame: [] } };
    this.flyTo([]);
    this.userAction("camera");
  }

  /**
   * F key: the selection, or the land without one. In the lens Path the way in front with all its stations, when one
   * is shown: the way is what the user looks at, and its far end may lie in another city.
   */
  frameSelection(): void {
    const way = this.current.lens === "path" ? pathFrameNodes(this.pathAnswer, this.pathView) : null;
    const nodes = way ?? this.selectedIndices();
    this.current = { ...this.current, camera: { frame: way ? way.map((v) => this.idOf(v)) : [...this.current.select] } };
    this.flyTo(nodes);
    this.userAction("camera");
  }

  /** The user moved the camera (drag, wheel, keys). Call at most a few times per second. */
  noteCamera(): void {
    this.userAction("camera");
  }

  /** The panel the cockpit shows now (null: none). `byUser`: the user opened or closed it, which is user activity. */
  notePanel(panel: ViewPanelId | null, byUser = true): void {
    if (panel === this.openPanel) return;
    this.openPanel = panel;
    if (byUser) this.userActiveAt = this.now();
    this.reportState();
  }

  get panel(): ViewPanelId | null {
    return this.openPanel;
  }

  /**
   * The window came to the front: it got the focus, or the page became visible again. A sign of the user for the city
   * chronicle, sent as `ViewState.presentAt` by the leading window, at most every `PRESENT_NOTE_MS`. It is no input:
   * `userActiveAt` and `lastActions` stay, so a tour plays on and a scene of the agent is applied, not suggested. A
   * window that does not lead says nothing: it becomes the lead with the user's first real input in it.
   */
  notePresent(): void {
    const now = this.now();
    if (this.presentAt > 0 && now - this.presentAt < PRESENT_NOTE_MS) return;
    this.presentAt = now;
    if (this.leading && this.online && this.viewId !== null) this.reportState();
  }

  /** The city chronicle as the server sent it last; null without one (no solution, or an older server). */
  get chronicle(): ChronicleInfo | null {
    return this.chronicleInfo;
  }
  /** Counts the `chronicle` messages, so the window rebuilds what depends on them. */
  get chronicleVersion(): number {
    return this.chronicleNo;
  }
  /** Whether the lens Changes can show the changes since the last visit, and why not. */
  get visitBasis(): VisitBasis {
    return visitBasis(this.chronicleInfo, this.chronicleReceived);
  }

  get unusedFilter(): UnusedFilter {
    return this.unusedShown;
  }

  /**
   * The changes per building the lens Changes shows: since the previous analysis, or since the user's last visit
   * (`ChangesFilter.visit`, the report of the city chronicle). Null when there is nothing to compare (yet).
   */
  get changes(): CityChanges | null {
    if (this.changesShown.visit) return this.chronicleInfo?.report?.city ?? null;
    return this.cityChanges;
  }
  /** The changes since the previous analysis, whatever the lens shows (the line of the window counts these). */
  get analysisChanges(): CityChanges | null {
    return this.cityChanges;
  }
  /** The server is still comparing: the changes follow in a moment. */
  get changesPending(): boolean {
    if (this.changesShown.visit) return !this.chronicleInfo?.report && this.visitBasis.pending;
    return this.cityChanges === null && this.cityChangesPending;
  }
  get changesVersion(): number {
    return this.cityChangesNo;
  }
  get changesFilter(): ChangesFilter {
    return this.changesShown;
  }

  /** Buildings under construction since the last commit; null without the message (an older server). */
  get construction(): ConstructionInfo | null {
    return this.constructionInfo;
  }
  /** Counts the `construction` messages, so the window rebuilds what depends on them. */
  get constructionVersion(): number {
    return this.constructionNo;
  }

  /** Narrows the lens "changes" (relation-only changes on or off). */
  setChangesFilter(filter: ChangesFilter): void {
    // Another basis is another set of changes: what depends on them is built again.
    if ((filter.visit === true) !== (this.changesShown.visit === true)) this.cityChangesNo++;
    this.togetherOn = false;
    this.changesShown = { ...filter };
    if (this.current.lens === "changes") {
      this.repaint();
      this.updateStates();
    }
    this.emit({ type: "changed" });
  }

  /** Narrows the lens Unused (public types on or off). */
  /** What the lens Impact shows of the dependents (tests, the uncertain ones). */
  get impactFilter(): ImpactFilter {
    return this.impactShown;
  }

  setImpactFilter(filter: ImpactFilter): void {
    this.togetherOn = false;
    this.impactShown = { ...filter };
    if (this.current.lens === "impact") {
      this.repaint();
      this.updateStates();
    }
    this.emit({ type: "changed" });
  }

  /**
   * The impact of the selection in the lens Impact (`impactOf` over the relations of the package), or null without a
   * full city. Computed in the window, kept for the last few selections.
   */
  get impact(): ImpactResult | null {
    return impactFor(this.city, this.current.select, this.current.focus?.kinds);
  }

  /** What the lens Architecture shows: which findings. */
  get architectureFilter(): ArchitectureFilter {
    return this.architectureShown;
  }

  setArchitectureFilter(filter: ArchitectureFilter): void {
    this.togetherOn = false;
    this.architectureShown = { ...filter };
    if (this.current.lens === "architecture") {
      this.repaint();
      this.updateStates();
    }
    this.emit({ type: "changed" });
  }

  /**
   * The findings of the lens Architecture for the city on screen: the result, `"pending"` while they are computed
   * (asking starts it), null without a full city.
   */
  get architecture(): ArchitectureState {
    return this.architectureSource.get(this.city, this.layerStyle);
  }

  /** Milliseconds the last findings of the lens Architecture took, from the request to the answer. */
  get architectureMs(): number | null {
    return this.architectureSource.lastMs;
  }

  /**
   * The answer of the lens Path for the scene (`pathOf` over the relations of the package): the gates without a
   * selection, else the question of `scene.path` or the one the selection implies; null without a full city. Computed
   * in the window, kept for the last few questions.
   */
  get pathAnswer(): PathResult | null {
    return pathFor(this.city, this.current.select, this.current.path, this.current.focus?.kinds);
  }

  /** Which way of the lens Path is in front, and which station a walk shows. */
  get pathView(): PathView {
    const r = this.pathAnswer;
    return { way: r !== null && r === this.pathWay.for ? this.pathWay.way : DEFAULT_PATH_VIEW.way, station: this.pathStation };
  }

  /**
   * The user asks another question of the lens Path (`gate`, `between`, `onward`; null: the one the selection
   * implies). It goes into the scene (`scene.path`), so the agent and `look` see it.
   */
  setPath(mode: PathMode | null): void {
    if ((mode ?? undefined) === this.current.path) return;
    this.current = mergeScene(this.current, { path: mode });
    this.repaint();
    this.updateStates();
    this.userAction("lens", this.current.lens);
  }

  /** Another way of the answer in front (the chips "Way 1 2 3"). A setting of the view. */
  setPathWay(way: number): void {
    const r = this.pathAnswer;
    const n = shownWays(r).length;
    if (n === 0) return;
    this.togetherOn = false;
    this.pathWay = { way: Math.max(0, Math.min(n - 1, Math.floor(way))), for: r };
    if (this.current.lens === "path") {
      this.repaint();
      this.updateStates();
    }
    this.emit({ type: "changed" });
  }

  /**
   * "Walk this path": the way in front as a tour this window plays itself, station by station with the tour bar
   * (`local-tour.ts`). False without a way to walk.
   */
  walkPath(): boolean {
    const walk = { answer: this.pathAnswer, view: this.pathView, select: this.current.select, path: this.current.path, focus: this.current.focus };
    const tour = pathWalkTour(this.city, walk.answer, walk.view, walk.select, walk.path, walk.focus, this.summaryOf);
    if (!tour) return false;
    this.walk = walk;
    this.local.start(tour, this.walkSymbol);
    // The stations whose summaries are not known yet: asked for once, a station says it when it comes.
    this.walkAsked.clear();
    for (const st of tour.stations) {
      const id = st.scene.camera?.frame[0];
      if (id && !this.summaries.has(id) && this.byId.has(id) && this.walkAsked.size < 16) {
        this.walkAsked.add(id);
        this.requestDetails(id);
      }
    }
    return true;
  }

  /**
   * Documentation summaries of the types whose details came, null where a type has none: the walk
   * along a path says them at its stations. Cleared with every new model.
   */
  private readonly summaries = new Map<string, string | null>();
  /** Types a walk asked the details of, for their summaries. */
  private readonly walkAsked = new Set<string>();
  private readonly summaryOf = (id: string): string | null => this.summaries.get(id) ?? null;

  private noteSummary(d: TypeDetails | null | undefined): void {
    if (!d) return;
    const had = this.summaries.get(d.id);
    const now = summaryOf(d);
    this.summaries.set(d.id, now);
    // A walk that asked for it says the summary at its station from now on.
    if (this.walkAsked.delete(d.id) && now !== (had ?? null)) this.relocalizeWalk();
  }

  /**
   * The window speaks another language: a walk it plays itself says its stations in it at once, at the station it
   * is at (the walk is planned again from what it was planned from). A tour of the server keeps its words; the bar
   * picks a text in the language if the tour has one (`TourPlayback.relocalize`).
   */
  relocalizeWalk(): void {
    const w = this.walk;
    if (!w || !this.local.active) return;
    const tour = pathWalkTour(this.city, w.answer, w.view, w.select, w.path, w.focus, this.summaryOf);
    if (tour) this.local.retext(tour, this.walkSymbol);
  }

  /**
   * The walk along the path as it should become the user's own tour: planned again from what it
   * was planned from, in the window's language, with the documentation summaries of its stations. Summaries not known
   * yet are asked for (every station, not only the first 16 a walk asks for) and waited for up to `waitMs`; what has
   * not come by then is left out, as the walk leaves it out. Null without a walk of this window.
   */
  async walkForTour(waitMs = 3000): Promise<Tour | null> {
    const w = this.walk;
    if (!w || !this.local.active) return null;
    const planned = pathWalkTour(this.city, w.answer, w.view, w.select, w.path, w.focus, this.summaryOf);
    if (!planned) return null;
    for (const st of planned.stations) {
      const id = st.scene.camera?.frame[0];
      if (id && !this.summaries.has(id) && !this.walkAsked.has(id) && this.byId.has(id)) {
        this.walkAsked.add(id);
        this.requestDetails(id);
      }
    }
    const until = Date.now() + waitMs;
    const ids = planned.stations.map((st) => st.scene.camera?.frame[0]).filter((id): id is string => !!id);
    while (ids.some((id) => this.walkAsked.has(id)) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    // The walk may have ended meanwhile (a new city, a tour of the server).
    if (this.walk !== w || !this.local.active) return null;
    return pathWalkTour(this.city, w.answer, w.view, w.select, w.path, w.focus, this.summaryOf);
  }

  /**
   * The tour of the server, also while a walk of this window covers it (`tour` gives the walk then): a tour of the
   * user's with unsaved edits must not be replaced unseen.
   */
  get serverTour(): TourInfo | null {
    return this.tourInfo;
  }

  /**
   * A walk of this window is there (playing, paused or ended) and walks the question the lens Path asks now: the same
   * selection, question and way in front. The lens offers to take over only that walk, not one of another question.
   */
  get walkShown(): boolean {
    const w = this.walk;
    if (!w || !this.local.active || this.current.lens !== "path") return false;
    const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
    return same(w.select, this.current.select) && (w.path ?? null) === (this.current.path ?? null) && w.view.way === this.pathView.way;
  }

  /** Ends a walk of this window and takes it away: the tour of the server shows again. */
  endWalk(): void {
    this.local.clear();
  }

  private readonly walkSymbol =(ref: string): TourSymbol | null => {
    const i = this.byId.get(ref);
    return i === undefined ? null : { id: ref, label: this.labelOf(i) };
  };

  /** Flies to a node and leaves the selection as it is (a station in the list of the lens Path). */
  lookAt(index: number): void {
    if (!this.city || index <= 0 || index >= this.city.nodeCount) return;
    void this.flyTo([index], "building");
    this.userAction("camera");
  }

  /** The frames a lens puts on the ground (Architecture: districts and cities in cycles); null for none. */
  get lensMarks(): readonly LotMark[] | null {
    const marks = this.paint?.marks;
    return marks && marks.length > 0 ? marks : null;
  }

  // --- the lens data ---------------------------------------------------------------------------------------------

  /** What the lenses Domain, Security and Health read: the city shown and its lens data. */
  get factInput(): FactInput {
    return { city: this.city, facts: this.facts, state: this.codeFacts.state, indexOf: (id) => this.byId.get(id), coverage: this.codeFacts.coverage, coverageKnown: this.codeFacts.coverageKnown, live: this.live.info, ...(this.bridge.limits?.lacks.has("analyse") ? { hostNote: this.bridge.limits.note("analyse") } : {}) };
  }

  /** The lens data with the diagnostics after a save over the analysis. */
  get facts(): CodeFacts | null {
    return liveFacts(this.codeFacts.facts, this.live.info);
  }

  /**
   * The view of the lens Health shown: the one asked for, else the compiler when it ran, else the refactor list. Asked
   * for by the user (the radios) or the agent (`scene.healthView`): it is part of the scene, so
   * `look` says which view the user sees, and a tour station can show one.
   */
  get healthView(): HealthView {
    return healthViewOf(this.codeFacts.facts, this.current.healthView ?? null, this.codeFacts.coverage);
  }

  setHealthView(view: HealthView): void {
    if (this.current.healthView === view) return;
    this.current = mergeScene(this.current, { healthView: view });
    this.healthViewChanged();
    this.userAction("lens", "health");
  }

  /** The view of the lens Health changed: the city and the floors of an opened building show the new one. */
  private healthViewChanged(): void {
    if (this.current.lens === "health") {
      this.repaint();
      this.updateStates();
    }
    this.paintCutaway();
  }

  /** The details of the building opened (its floors), or null. */
  get openTypeDetails(): TypeDetails | null {
    return this.openDetails;
  }

  /** The floors show the kind of each method by name (where they would show visibility). */
  get floorKinds(): boolean {
    return this.floorKindsOn;
  }

  setFloorKinds(on: boolean): void {
    if (this.floorKindsOn === on) return;
    this.floorKindsOn = on;
    this.paintCutaway();
    this.emit({ type: "changed" });
  }

  /** The preview of the domain map the lens Domain paints while the build plan edits domains; null otherwise. */
  get domainPreview(): Readonly<Record<string, string>> | null {
    return this.domainPreviewOn ? (this.codeFacts.domainPreview?.preview?.byType ?? null) : null;
  }

  /** The build plan edits domains (on) or stopped (off): the lens Domain shows the preview meanwhile. */
  setDomainPreview(on: boolean): void {
    if (this.domainPreviewOn === on) return;
    this.domainPreviewOn = on;
    if (!on) this.codeFacts.preview([]);
    if (this.current.lens === "domain") {
      this.repaint();
      this.updateStates();
    }
    this.emit({ type: "changed" });
  }

  /** The lens data or a preview came: what shows it is drawn again. */
  private factsChanged(): void {
    if (!this.city) return;
    if (isFactLens(this.current.lens) || this.current.lens === "architecture") {
      this.repaint();
      this.updateStates();
    }
    this.paintCutaway();
  }

  /** The mode of the floors from the lens data, or null where the floors show something else. */
  private factFloorMode(): FactFloorMode | null {
    const lens = this.current.lens;
    if (lens === "security" && this.codeFacts.facts?.security) return "security";
    // AICB 0.5.530.215: the effects of each member, the findings of each member.
    if (lens === "effects" && this.codeFacts.facts?.effects) return "effects";
    if (lens === "health") {
      const view = this.healthView;
      if (view === "refactor" && this.codeFacts.facts?.refactor) return "refactor";
      if (view === "compiler" && this.facts?.diagnostics && this.facts.diagnostics.verdict !== "notRun") return "compiler";
      if (view === "coverage" && this.codeFacts.coverage?.state === "ready") return "coverage";
      if (view === "findings" && this.codeFacts.facts?.findings) return "findings";
      return null;
    }
    if (this.floorKindsOn && hasKinds(this.openDetails) && this.baseFloorLens() === "visibility") return "kinds";
    return null;
  }

  private architectureReady(): void {
    if (this.current.lens !== "architecture") return;
    this.repaint();
    this.updateStates();
    this.emit({ type: "changed" });
  }

  setUnusedFilter(filter: UnusedFilter): void {
    this.togetherOn = false;
    this.unusedShown = { ...filter };
    if (this.current.lens === "unused") {
      this.repaint();
      this.updateStates();
    }
    this.emit({ type: "changed" });
  }

  /**
   * Raw input (pointer down, wheel, key press): ends the turning above the building land and the first flight.
   * Says what it ended, so the shell can keep a key or click that only skipped the flight from doing more.
   */
  userInput(): "flight" | "turn" | null {
    const ended = this.firstStart.userInput();
    if (ended) this.userAction("camera"); // taking the controls is a user action like any other
    return ended;
  }

  /** The first flight again (key I). It is a flight through the city, so it leaves the map. */
  replayFirstFlight(): void {
    this.switchMap(false);
    this.userAction("camera");
    this.firstStart.replay();
  }

  /**
   * Opens the code panel at a type or member (ID). `line` is a line in the file, `file` one of the files of a
   * partial type. The answer arrives as a `source` event; an older answer that arrives later is dropped.
   */
  openCode(id: string, where: { line?: number; file?: number } | number = {}): void {
    const { line, file } = typeof where === "number" ? { line: where, file: undefined } : where;
    this.current = { ...this.current, open: line === undefined ? { symbol: id } : { symbol: id, line } };
    this.requestSource(id, line, file);
    this.userAction("open", id);
  }

  /**
   * The code panel moved to another member or line within the text it already has: the scene says so (the LLM
   * sees it in `look`), without asking the server again.
   */
  noteOpen(id: string, line?: number): void {
    const open = this.current.open;
    if (open && open.symbol === id && open.line === line) return;
    const other = open?.symbol !== id;
    this.current = { ...this.current, open: line === undefined ? { symbol: id } : { symbol: id, line } };
    // Another member is the chosen floor now: in the relations lens the arcs start there.
    if (other && this.current.lens === "relations") this.refreshOpened();
    this.userAction("open", id);
  }

  closeCode(): void {
    this.sourceRequest = null;
    this.current = { ...this.current, open: null };
    this.clearOpened();
    this.emit({ type: "source", source: null });
    this.userAction("open");
  }

  /**
   * Details of a type that is not the selection (the code panel needs the members of the type it shows). The panel
   * Structure passes request IDs of its own (`dT…`) to tell its answers and refusals; any ID it passes starts with "d".
   */
  requestDetails(id: string, requestId = this.nextId("d")): void {
    this.askDetails(id, requestId);
  }

  /** Every request for details goes here: the answer counts only for the city it was asked for. */
  private askDetails(id: string, requestId = this.nextId("d")): void {
    this.detailsAsked.set(requestId, this.cityNo);
    this.bridge.send({ type: "details.request", requestId, id });
  }

  /** Members by name for the search; the answer arrives as a `members` event. */
  findMembers(query: string, limit = 20): void {
    const requestId = this.nextId("m");
    this.memberRequest = requestId;
    this.bridge.send({ type: "members.request", requestId, query, limit });
  }

  /**
   * Who calls a member and what it calls, for the code panel and for the arcs from a floor; the answer arrives as
   * a `memberRelations` event. Asked once per member and city: a known answer is handed out again.
   */
  requestMemberRelations(id: string): void {
    const known = this.memberRelations.get(id);
    if (known) {
      queueMicrotask(() => this.emit({ type: "memberRelations", relations: known }));
      return;
    }
    for (const asked of this.memberRequests.values()) if (asked === id) return;
    const requestId = this.nextId("r");
    this.memberRequests.set(requestId, id);
    this.bridge.send({ type: "member.relations.request", requestId, id });
  }

  acceptSuggestion(): void {
    const s = this.suggestion;
    if (!s) return;
    const panel = this.suggestedPanel;
    this.suggestion = null;
    this.suggestedPanel = null;
    this.emit({ type: "suggestion", text: null });
    void this.applyScene(s, true, true);
    if (panel) this.emit({ type: "panel", panel });
    this.userAction("camera");
  }

  dismissSuggestion(): void {
    if (!this.suggestion) return;
    this.suggestion = null;
    this.suggestedPanel = null;
    this.emit({ type: "suggestion", text: null });
  }

  // --- protocol ----------------------------------------------------------------------------------------------

  private onMessage(m: ServerMessage): void {
    // Answers to the build mode, and its refusals, are its own.
    if (this.build.receive(m)) return this.emit({ type: "changed" });
    if (this.proposals.receive(m, this.agentName)) return this.emit({ type: "changed" });
    if (this.cityActions.receive(m)) return this.emit({ type: "changed" });
    if (this.layerStyles.receive(m)) return;
    if (this.live.receive(m)) return;
    if (m.type === "coverage") this.coverageArrived(m.coverage);
    if (this.codeFacts.receive(m)) return;
    switch (m.type) {
      case "hello":
        this.viewId = m.viewId;
        this.generationNo = m.generation;
        this.agentName = m.agent ?? null;
        this.linked = true;
        this.activity.useSignals(m.activity === true);
        // An agent that is there when the window opens stands at its gate; one that comes later lands.
        this.syncAgents(this.helloCount++ === 0 ? "cut" : "fly");
        break;
      case "agent":
        // The agent came or went while this view was open: its aircraft lands or takes off.
        if ((m.agent ?? null) === this.agentName) break;
        this.agentName = m.agent ?? null;
        this.syncAgents("fly");
        break;
      case "agent.activity":
        this.activity.signal(this.monotonic());
        this.syncAgents("fly");
        break;
      case "zoning":
        break;
      case "changes":
        this.cityChanges = m.changes;
        this.cityChangesPending = m.pending === true;
        this.cityChangesNo++;
        this.followProbably();
        if (this.current.lens === "changes" && this.city) {
          this.repaint();
          this.updateStates();
        }
        break;
      case "churn":
        this.receiveChurn(m.churn);
        break;
      case "chronicle":
        this.chronicleInfo = m.chronicle ?? null;
        this.chronicleReceived = true;
        this.chronicleNo++;
        // The lens since the last visit paints the new report; the keys of the window follow the count.
        if (this.changesShown.visit) {
          this.cityChangesNo++;
          if (this.current.lens === "changes" && this.city) {
            this.repaint();
            this.updateStates();
          }
        }
        break;
      case "codeSigns":
        // Signs in the code: marks after the names on the signs of the buildings.
        this.codeSigns = Array.isArray(m.signs) ? m.signs : [];
        this.applySignMarks();
        break;
      case "trail":
        this.receiveTrail(m);
        break;
      case "timeline":
        this.timelineWire = m.timeline ?? null;
        if (this.timelineWire) this.timelineOffset = this.timelineWire.at - this.now();
        // The calls at the airport: what ran when the window opened stands there, what begins later lands.
        this.renderer.setAgentCalls?.(airportCalls(this.timelineWire), this.timelineNo === 0 ? "cut" : "fly");
        this.timelineNo++;
        this.emit({ type: "changed" });
        break;
      case "construction":
        this.constructionInfo = m.construction ?? null;
        this.constructionNo++;
        this.applyConstruction();
        // The floors of the opened building follow the changed lines.
        if (this.cut) this.paintCutaway();
        break;
      case "model.status":
        if (this.statusSinceAt === null || statusPhase(m.status) !== statusPhase(this.modelStatus)) this.statusSinceAt = this.now();
        this.modelStatus = m.status;
        this.cityActions.statusChanged(m.status);
        this.layerStyles.statusChanged(m.status);
        this.codeFacts.statusChanged(m.status);
        this.firstStart.statusChanged(m.status);
        break;
      case "city": {
        const arrivedAt = this.monotonic();
        const city = decodeCity(m.city);
        this.cityArrivedAt = city.stage === "full" ? this.now() : null;
        this.loadCity(city, arrivedAt, followIds(m.follow));
        break;
      }
      case "views.lead":
        this.setLeading(m.viewId === this.viewId);
        break;
      case "scene":
        this.onScene(m.seq, m.scene, m.origin, m.panel ?? null, m.origin === "tour" ? (m.tour ?? null) : null);
        break;
      case "tour":
        // Always before the scene of its station: the bar knows the text when the scene arrives.
        this.tourInfo = m.tour ?? null;
        // A tour of the server takes the place of a walk along a path in this window.
        if (m.tour && m.tour.state !== "ended" && this.local.active) this.local.clear();
        this.emit({ type: "tour", tour: this.tour });
        break;
      case "tours":
        this.tourFileList = m.tours;
        this.tourBuiltinList = Array.isArray(m.builtins) ? m.builtins : [];
        this.tourBrokenList = Array.isArray(m.broken) ? m.broken : [];
        break;
      case "tour.saved":
        this.emit({ type: "tourSaved", file: m.file, origin: m.origin });
        break;
      case "arcs":
        if (this.relations.receive(this.relationsContext(), m.requestId, m.arcs, m.truncated, m.groups)) {
          this.repaint();
          this.updateStates();
          this.flushAcks();
          this.reportRelationsIfChanged();
        }
        break;
      case "understood":
        this.understoodData = readUnderstood(m);
        this.understoodVersion++;
        if (this.understoodShown) {
          this.repaint();
          this.updateStates();
        }
        if (m.done) this.emit({ type: "understood", id: m.done.id, action: m.done.action });
        break;
      case "details": {
        // An answer asked for an older city (a new analysis or solution came meanwhile) is dropped: the selection
        // asked anew with the city, the panel Structure asks again for the types it holds open, and so does the
        // opened building here.
        const askedFor = this.detailsAsked.get(m.requestId);
        this.detailsAsked.delete(m.requestId);
        if (askedFor !== undefined && askedFor !== this.cityNo) {
          const id = m.details?.id;
          if (id !== undefined && id === this.openType && this.byId.has(id)) this.askDetails(id);
          return;
        }
        // The panel Structure asks for the members of types it opens ("dT…"): those answers are not the
        // details of the selection, which a partial type's main file is chosen from (`requestSource`).
        if (!m.requestId.startsWith("dT") || this.lastDetails?.id === m.details?.id) this.lastDetails = m.details;
        if (m.details && this.reading.details(m.details.id, m.details.fingerprint)) this.understoodVersion++;
        this.noteSummary(m.details);
        if (m.details && m.details.id === this.openType) this.setOpenDetails(m.details);
        this.emit({ type: "details", details: m.details });
        break;
      }
      case "bookmarks":
        this.bookmarkList = m.bookmarks;
        break;
      case "orders":
        this.ordersInfo = { orders: m.orders, localNotes: m.localNotes, spelling: m.spelling, notNeeded: m.notNeeded };
        // A local note or a note line found in the file keeps code: the lens Unused shows it at once.
        if (this.current.lens === "unused" && this.city) {
          this.repaint();
          this.updateStates();
        }
        break;
      case "todos":
        this.todoList = m.todos;
        break;
      case "source":
        if (m.requestId !== this.sourceRequest) return;
        this.sourceArrived(m.source);
        this.emit({ type: "source", source: m.source });
        break;
      case "source.changes":
        if (m.requestId === this.sourceRequest) this.emit({ type: "sourceChanges", changes: m.changes });
        return;
      case "members":
        if (m.requestId !== this.memberRequest) return;
        this.emit({ type: "members", query: m.query, hits: m.hits, more: m.more });
        return;
      case "member.relations":
        this.memberRequests.delete(m.requestId);
        this.memberRelations.set(m.relations.id, m.relations);
        this.emit({ type: "memberRelations", relations: m.relations });
        // The arcs from the chosen floor were waiting for this answer.
        if (this.memberFocus()?.member !== m.relations.id) return;
        this.repaint();
        this.updateStates();
        this.flushAcks();
        break;
      case "error":
        if (m.requestId?.startsWith("local-source-")) return;
        if (m.requestId !== undefined) this.detailsAsked.delete(m.requestId);
        if (m.requestId !== undefined && this.relations.fail(m.requestId)) {
          this.repaint();
          this.updateStates();
          this.flushAcks();
        }
        const request = m.requestId === undefined ? undefined : REQUEST_KINDS[m.requestId.charAt(0)];
        if (request === "source" && m.requestId === this.sourceRequest) {
          // No source text, so no opened building: nothing says which type the panel would show.
          this.clearOpened();
          this.flushAcks();
        }
        if (request === "relations" && m.requestId !== undefined) {
          // Nothing is known about this member: the lens shows the relations of the type instead.
          const id = this.memberRequests.get(m.requestId);
          this.memberRequests.delete(m.requestId);
          if (id !== undefined) this.memberRelations.set(id, { id, known: false, callers: [], callees: [], moreCallers: 0, moreCallees: 0 });
          this.flushAcks();
        }
        // A failed request that a newer one replaced says nothing about what is shown now.
        if ((request === "source" && m.requestId !== this.sourceRequest) || (request === "members" && m.requestId !== this.memberRequest)) break;
        this.emit({ type: "error", code: m.code, message: m.message, ...(request ? { request } : {}), ...(m.reason !== undefined ? { reason: m.reason } : {}), ...(m.values !== undefined ? { values: m.values } : {}) });
        break;
    }
    this.emit({ type: "changed" });
  }

  /**
   * The history of the sources for the city shown. Columns of this city replace what is shown; "none" takes it
   * away; "pending" (or a history for another city) keeps the one shown until the new one is there, so a new commit or
   * a new analysis paints anew without passing through daylight. A history that is not followed or refused comes as
   * "none" with its reason (`off`, `refused` with `refused`), said by `churnStateText`. `null`: no model, so no
   * history either; the lens waits for one (an older server sent null for "not followed": the words of waiting
   * name that too).
   */
  private receiveChurn(encoded: EncodedCityChurn | null): void {
    const city = this.city;
    if (!encoded) {
      this.churnNo++;
      this.churnFor = city;
      this.churnInfo = null;
      this.churnShown = null;
      this.churnCarried = false;
      if ((this.current.lens === "hotspots" || this.togetherOn || this.paintedTogether) && city) {
        this.repaint();
        this.updateStates();
      }
      return;
    }
    const churn = decodeChurn(encoded);
    this.churnNo++;
    this.churnFor = city;
    this.churnInfo = churn.info;
    if (churnFits(city, churn)) {
      this.churnShown = churn;
      this.churnCarried = false;
    } else if (churn.info.state === "none") {
      this.churnShown = null;
      this.churnCarried = false;
    } else if (churn.info.state === "ready") {
      // Columns of another length: not of the city shown (it came late). Nothing said for this city then.
      this.churnInfo = null;
    }
    // Hotspots paints from the history; "changed together" too, in whatever lens: before the window hears of it.
    if ((this.current.lens === "hotspots" || this.togetherOn || this.paintedTogether) && city) {
      this.repaint();
      this.updateStates();
    }
  }

  /** Selected types the last city took away, and the selection that stayed (`followProbably`). */
  private dropped: { city: CityPackage; ids: string[]; select: readonly string[] } | null = null;

  /**
   * The changes of the new analysis are there: a selected type that went and has a probable successor (a match on
   * weak evidence, which `city.follow` leaves out) comes back as that successor, unless the user selected something
   * else meanwhile. The window says it is an estimate (`followed` with `estimate`).
   */
  private followProbably(): void {
    const d = this.dropped;
    if (!d || this.cityChangesPending) return;
    this.dropped = null;
    if (d.city !== this.city || this.current.select !== d.select) return;
    const pairs = probableSuccessors(d.ids, this.cityChanges, (id) => this.byId.has(id));
    if (pairs.length === 0) return;
    const map = new Map(pairs);
    // Not an action of the user: the server hears the selection as it heard the one that followed for sure.
    this.current = { ...this.current, select: [...this.current.select, ...pairs.map(([, to]) => to)] };
    this.afterSelectionChange();
    this.reportState();
    this.emit({ type: "followed", next: (id) => map.get(id), estimate: pairs });
    this.emit({ type: "changed" });
  }

  private loadCity(city: CityPackage, arrivedAt: number, follow: FollowIds | null = null): void {
    const previous = this.city;
    const known = this.byId;
    // The history is per node of the city before: a full city takes it over by ID until the server sends its own.
    if (previous && previous !== city && this.churnShown) {
      const carried = carryChurn(previous, this.churnShown, city);
      this.churnShown = carried;
      this.churnCarried = carried !== null;
      this.churnNo++;
    }
    // A walk of the lens Path went along the old city: its way may be gone, so it ends with it.
    if (previous && this.local.active) this.local.clear();
    this.city = city;
    this.cityNo++;
    this.byId = new Map();
    for (let i = 0; i < city.nodeCount; i++) this.byId.set(city.strings[city.idRef[i]!]!, i);
    // Renamed types, districts and projects: what the view holds by ID takes the new ID, and what the new city no
    // longer has leaves the selection, so no empty card stays. Only a full city decides what is gone.
    const scene = this.current;
    let reopen = false;
    if (follow) {
      this.current = followScene(this.current, follow);
      this.reading.follow(follow);
      reopen = this.current.open !== null && this.current.open.symbol !== scene.open?.symbol;
      if (this.openType !== null) this.openType = follow(this.openType) ?? this.openType;
      this.build.follow(follow);
      this.emit({ type: "followed", next: follow });
    }
    // An ID the previous city did not have either (an alias the server resolved) is left to the server.
    if (city.stage === "full") {
      const held = this.current.select;
      this.current = keepKnown(this.current, (id) => this.byId.has(id) || !known.has(id));
      // Selected types that went: the changes of this analysis may name a probable successor (a weak match).
      const dropped = held.filter((id) => !this.current.select.includes(id));
      this.dropped = dropped.length > 0 ? { city, ids: dropped, select: this.current.select } : null;
    }
    const sceneChanged = this.current !== scene;
    this.states = new Uint8Array(city.nodeCount);
    this.hovered = null;
    // The renderer ends the mark with `load`.
    this.pointed = null;
    this.paint = null;
    this.paintNo++;
    this.coloured = false;
    this.shownColors = null;
    this.shownPalette = undefined;
    this.arcsHeld = false;
    this.spotlight = null;
    // Relations between members belong to the model that was replaced. The opened building stays open if its
    // type is still there; the renderer starts without it and gets it again with the first paint.
    this.memberRelations.clear();
    this.memberRequests.clear();
    this.memberPaint = null;
    this.cut = null;
    this.floorHover = null;
    this.lastDetails = null;
    this.summaries.clear();
    this.walkAsked.clear();
    if (this.openType && !this.byId.has(this.openType)) this.clearOpened(false);
    this.build.cityChanged();
    this.renderer.load(city);
    this.architectureSource.prepare(city);
    // The lens data belongs to the model of this city: asked again with every full city.
    this.codeFacts.cityChanged(city.stage === "full");
    // The sites of the last message, in the new city (a new model also brings a new message).
    this.applyConstruction();
    this.trailDrawn = "";
    this.applyTrail();
    this.applySignMarks();
    this.firstStart.cityLoaded(city, previous, arrivedAt);
    // Re-apply what the scene says to the new package: selection, arcs, details, camera.
    this.requestArcs();
    this.updateStates();
    this.requestSelectedDetails();
    if (this.current.camera && this.current.camera.frame.length > 0) {
      this.flyTo(this.indices(this.current.camera.frame), this.current.camera.distance, "cut");
    }
    if (reopen && this.current.open) this.requestSource(this.current.open.symbol, this.current.open.line);
    // The server hears of the selection that followed or went, so the shared scene says the same; and of the special
    // places the new city draws, where they changed (`look` names them).
    const special = this.drawnSpecial();
    const carParks = this.drawnCarParks();
    const drawnChanged = (special ? JSON.stringify(special) : "") !== this.specialReported || (carParks ? JSON.stringify(carParks) : "") !== this.carParksReported;
    if (sceneChanged || (drawnChanged && this.leading && this.online && this.viewId !== null)) this.reportState();
  }

  /**
   * Tells the renderer which agents are connected and whether they work, for the airport. Asks again when the
   * time an agent counts as working runs out.
   */
  private syncAgents(transition: "fly" | "cut"): void {
    const now = this.monotonic();
    const agents = presentAgents(this.agentName, this.linked, this.activity.working(now));
    const name = agents[0]?.name ?? null;
    if (name !== (this.agentKnown?.name ?? null)) {
      this.agentKnown = name === null ? null : { name, at: this.now(), seenArriving: transition === "fly" };
      // What the agent before did says nothing about this one.
      if (name === null) this.activity.clear();
    }
    this.renderer.setAgents?.(agents, transition);
    clearTimeout(this.workTimer);
    const left = this.activity.remaining(now);
    if (agents.length > 0 && left > 0) {
      this.workTimer = setTimeout(() => this.syncAgents("fly"), left + 20);
      // Under Node (tests) a light that is still on must not keep the process alive.
      (this.workTimer as { unref?: () => void }).unref?.();
    }
  }

  private onScene(seq: number, scene: Scene, origin: "llm" | "tour" | "server", panel: PanelId | null = null, tour: { id: number; index: number } | null = null): void {
    const t0 = this.monotonic();
    // A scene of the agent is the sign that it works, whether it is applied or held back as a suggestion.
    if (origin === "llm") {
      this.activity.sceneArrived(t0);
      this.syncAgents("fly");
      // A walk along a path waits for the user while the agent shows something.
      this.local.pause("agent");
    }
    if (origin === "llm" && this.userActiveAt > 0 && this.now() - this.userActiveAt < USER_PRIORITY_MS) {
      this.suggestion = scene;
      this.suggestedPanel = panel;
      this.emit({ type: "suggestion", text: this.describe(scene, panel) });
      this.ack(seq, t0, "suggested", "user-active");
      return;
    }
    // Claude's scenes come before the first flight; the scene the server sends for synchronisation does not count.
    if (origin !== "server") this.firstStart.sceneArrived();
    const entry: PendingAck = { seq, t0, cameraDone: false, timer: setTimeout(() => this.flushAcks(entry, true), this.options.ackWaitMs ?? 3000) };
    if (tour) entry.tour = { id: tour.id, index: tour.index };
    this.acks.push(entry);
    void this.applyScene(scene, origin !== "server", origin !== "server").then(() => {
      entry.cameraDone = true;
      this.flushAcks();
    });
    if (panel) this.emit({ type: "panel", panel });
  }

  /**
   * A station of a walk this window plays itself (`LocalTour`): applied like the scene of a tour of the server and
   * confirmed to the tour bar once the camera has arrived (`tourArrived`), without a scene of the server to answer.
   * The server hears of the new state, so `look` says what is shown.
   */
  private playLocal(scene: Scene, id: number, index: number): void {
    const t0 = this.monotonic();
    const entry: PendingAck = { seq: -1, t0, cameraDone: false, timer: setTimeout(() => this.flushAcks(entry, true), this.options.ackWaitMs ?? 3000), tour: { id, index } };
    this.acks.push(entry);
    void this.applyScene(scene, true, true).then(() => {
      entry.cameraDone = true;
      this.flushAcks();
    });
    this.reportState();
    this.emit({ type: "changed" });
  }

  /**
   * Merges the scene; resolves when the camera has arrived (or nothing had to move). `directed` marks a scene
   * somebody composed (Claude, a tour): its camera request means a view of the city, so it leaves the map. The
   * scene the server sends for synchronisation keeps whatever is on.
   */
  private applyScene(patch: Scene, animate: boolean, directed = false): Promise<void> {
    const before = this.current;
    this.current = mergeScene(this.current, patch);
    this.rememberMetric();
    // A scene with a lens or a selection of its own (the agent, a tour, a bookmark) is to be seen as it says.
    if (directed && (patch.lens !== undefined || patch.select !== undefined)) this.togetherOn = false;
    const knew = this.understoodOn;
    if (directed && (patch.lens !== undefined || patch.select !== undefined)) this.understoodOn = false;
    if (knew && !this.understoodOn) this.understoodVersion++;
    const painted = this.paintNo;
    if (patch.select !== undefined || patch.lens !== undefined || patch.focus !== undefined) this.afterSelectionChange(patch.select !== undefined);
    // A lens without arcs, or another metric or question, asks the server for nothing: paint it here (as `setLens` does).
    if (this.paintNo === painted && ((knew && !this.understoodOn) || before.lens !== this.current.lens || before.metric !== this.current.metric || before.path !== this.current.path)) {
      this.repaint();
      this.updateStates();
    }
    // Another view of the lens Health (the agent's `healthView`): the floors too; the city when the lens stayed.
    if (before.healthView !== this.current.healthView) {
      if (this.current.lens === "health" && before.lens === "health") {
        this.repaint();
        this.updateStates();
      }
      this.paintCutaway();
    }
    if (patch.open !== undefined) {
      if (patch.open) this.requestSource(patch.open.symbol, patch.open.line);
      else {
        this.clearOpened();
        if (before.open) this.emit({ type: "source", source: null });
      }
    }
    if (!patch.camera) return Promise.resolve();
    const transition = !animate ? "cut" : (patch.camera.transition ?? "fly");
    if (directed && this.switchMap(false, transition)) this.reportState();
    return this.flyTo(this.indices(patch.camera.frame), patch.camera.distance, transition);
  }

  private afterSelectionChange(selectionChanged = true): void {
    this.requestArcs();
    this.updateStates();
    if (selectionChanged) {
      this.reading.select(this.current.select.length === 1 ? this.current.select[0]! : null);
      this.requestSelectedDetails();
    }
  }

  /** Asks for the details of the one selected building; with none, the card has no details. */
  private requestSelectedDetails(): void {
    const selected = this.selectedIndices();
    const only = selected.length === 1 ? selected[0]! : null;
    if (only !== null && this.city?.kind[only] === NodeKind.Building) {
      this.askDetails(this.idOf(only));
    } else {
      this.emit({ type: "details", details: null });
    }
  }

  /** Selection, lens or focus changed: let the relations lens ask for what it shows now. */
  private requestArcs(): void {
    const reset = this.relations.request(this.relationsContext());
    this.requestMemberArcs();
    // The lenses Impact, Architecture and Path answer a new selection here, without the server.
    const lens = this.current.lens;
    if (reset || this.togetherOn || this.paintedTogether || lens === "relations" || lens === "impact" ||
      lens === "architecture" || lens === "path" || lens === "effects" || lens === "wiring") this.repaint();
    this.flushAcks();
  }

  // --- opened building: floors and the relations of one member ---------------------------------------------

  /** The source text arrived: it names the type and file the panel shows, and the member that was asked for. */
  private sourceArrived(source: SourceText): void {
    this.sourcePending = false;
    const type = source.type ?? null;
    this.openFile = source.file ?? 0;
    this.readingId = source.member ?? null;
    if (type !== this.openType) {
      this.openType = type;
      this.openDetails = null;
      this.stack = null;
      this.floorHover = null;
      if (type !== null && this.lastDetails?.id === type) this.setOpenDetails(this.lastDetails, false);
      else if (type !== null && this.byId.has(type)) this.askDetails(type);
    }
    this.refreshOpened();
    this.flushAcks();
  }

  /**
   * A coverage message came. The coverage of a type and its members travels with `details`, so
   * once the coverage is another one (another file or measurement, other stale files, or none any more) the details
   * of the opened building and of the selected one are asked for again: its floors and its card follow at once,
   * without opening it again. The same coverage sent once more (every look of the server) asks nothing.
   */
  private coverageArrived(info: CoverageInfo | null): void {
    if (info?.state === "pending") return;
    const identity = coverageIdentity(info);
    if (identity === this.coverageShown) return;
    const first = this.coverageShown === null;
    this.coverageShown = identity;
    // The first one after the start answers nothing yet: details asked for later carry it.
    if (first && info === null) return;
    const ids = new Set<string>();
    if (this.openType !== null && this.byId.has(this.openType)) ids.add(this.openType);
    const selected = this.selectedIndices();
    if (selected.length === 1 && this.city?.kind[selected[0]!] === NodeKind.Building) ids.add(this.idOf(selected[0]!));
    for (const id of ids) this.askDetails(id);
  }

  /** The members of the opened type are known: they become the floors. */
  private setOpenDetails(details: TypeDetails, paint = true): void {
    this.openDetails = details;
    this.stack = layoutFloors(memberRows(details));
    if (paint) this.refreshOpened();
  }

  /** Nothing is open any more. */
  private clearOpened(paint = true): void {
    const was = this.openType !== null || this.sourcePending;
    this.openType = null;
    this.openDetails = null;
    this.stack = null;
    this.readingId = null;
    this.floorHover = null;
    this.sourcePending = false;
    if (paint && was) this.refreshOpened();
  }

  /** Back and forward: the code that was open in a view, or none. */
  private restoreOpen(symbol: string | null): void {
    if (symbol === (this.current.open?.symbol ?? null)) return;
    if (symbol === null) {
      this.sourceRequest = null;
      this.current = { ...this.current, open: null };
      this.clearOpened();
      this.emit({ type: "source", source: null });
    } else {
      this.current = { ...this.current, open: { symbol } };
      this.requestSource(symbol);
    }
  }

  /** What is open or chosen changed: ask for what is missing and paint arcs, states and floors anew. */
  private refreshOpened(): void {
    this.requestMemberArcs();
    this.repaint();
    this.updateStates();
  }

  /**
   * The member whose relations the lens shows instead of those of its type: a member is open, the relations lens
   * is on, and the selection is empty or the opened building itself. With something else selected the lens
   * answers for the selection, as always.
   */
  private memberFocus(): { member: string; node: number; typeId: string } | null {
    const s = this.current;
    const city = this.city;
    if (s.lens !== "relations" || !s.open || this.sourcePending || !this.openType || s.open.symbol === this.openType) return null;
    if (!city || city.stage !== "full") return null;
    const node = this.byId.get(this.openType);
    if (node === undefined || city.kind[node] !== NodeKind.Building) return null;
    if (s.select.length > 1 || (s.select.length === 1 && s.select[0] !== this.openType)) return null;
    return { member: s.open.symbol, node, typeId: this.openType };
  }

  /** True while it is not known yet what the arcs from a floor will be; a scene is confirmed only after. */
  private get memberPending(): boolean {
    const s = this.current;
    if (s.lens !== "relations" || !s.open) return false;
    if (this.sourcePending) return true;
    const focus = this.memberFocus();
    return focus !== null && !this.memberRelations.has(focus.member);
  }

  private requestMemberArcs(): void {
    const focus = this.memberFocus();
    if (focus && !this.memberRelations.has(focus.member)) this.requestMemberRelations(focus.member);
  }

  /** "InvoiceService.Issue" for a member of the opened type. */
  private memberName(id: string): string {
    const type = this.openType ? this.label(this.openType) : "";
    const m = this.openDetails?.members.find((x) => x.id === id);
    return m ? readableName(`${type}.${memberLabel(m.name, m.kind, type)}`) : type;
  }

  /** Hands the renderer the opened building: floors, colours by lens, the mark and the slab under the pointer. */
  private paintCutaway(): void {
    const city = this.city;
    const node = this.openType ? this.byId.get(this.openType) : undefined;
    let cut: Cutaway | null = null;
    if (city && city.stage === "full" && node !== undefined && city.kind[node] === NodeKind.Building &&
        !((this.paint?.states?.[node] ?? 0) & NodeState.Hidden) && this.stack && this.stack.slabs.length > 0) {
      const focus = this.memberPaint ? this.memberFocus() : null;
      cut = paintFloors(this.stack, {
        node,
        height: bodyHeightOf(city, node),
        lens: this.floorLens(),
        verdicts: this.floorMarks(node),
        changes: this.floorLens() === "changes" ? this.floorChangesShown() : null,
        file: this.openFile,
        chosen: focus?.member ?? null,
        reading: this.readingId,
        hover: this.floorHover,
        relations: focus ? (this.memberRelations.get(focus.member) ?? null) : null,
        typeId: this.openType!,
        construction: touchedSlabs(this.stack, this.constructionInfo?.types.find((t) => t.id === this.openType)?.parts),
        signs: floorSigns(this.stack, this.openDetails?.signs),
        ...this.factFloorOptions(),
      });
    }
    if (cut === null && this.cut === null) return;
    this.cut = cut;
    this.renderer.setCutaway(cut);
    // The lit floors of a footprint follow the slabs of the opened building.
    if (this.trailWire) this.applyTrail();
  }

  /** The floors from the lens data: what each member shows. */
  private factFloorOptions(): { factClass?: ReturnType<typeof factFloorClass>; factIdle?: string } {
    const mode = this.factFloorMode();
    if (mode === null || !this.openDetails) return {};
    return { factClass: factFloorClass(mode, this.openDetails, this.facts, effectFilterOf(this.current.metric)), factIdle: FACT_FLOOR_IDLE };
  }

  /** The signs in the code of the last `codeSigns` message; null before one came. */
  private codeSigns: CodeSignsOfType[] | null = null;

  /** Hands the renderer the marks of the signs in the code, in the city shown now. */
  private applySignMarks(): void {
    if (!this.city) return;
    // Part generated code: panels on the top storey of those buildings.
    if (this.renderer.setPartGenerated) {
      const nodes = new Set<number>();
      for (const s of this.codeSigns ?? []) {
        const v = s.generated ? this.byId.get(s.id) : undefined;
        if (v !== undefined) nodes.add(v);
      }
      this.renderer.setPartGenerated(nodes);
    }
    if (!this.renderer.setSignMarks) return;
    this.renderer.setSignMarks(this.codeSigns ? signMarksOf(this.codeSigns, (id) => this.byId.get(id)) : null);
  }

  /** Hands the renderer the sites of the last `construction` message; a renderer without sites leaves them out. */
  private applyConstruction(): void {
    if (!this.renderer.setConstruction || !this.city) return;
    this.renderer.setConstruction(constructionSites(this.city, this.constructionInfo, (id) => this.byId.get(id)));
  }

  private relationsContext(): RelationsContext {
    return { city: this.city, indexOf: (id) => this.byId.get(id), scene: this.current, night: this.look === "dark" };
  }

  /**
   * Hands the renderer what the relations lens shows: daylight, arcs with labels, colours.
   *
   * While the buildings rise, the main connections between cities wait: above empty plates they would connect
   * nothing. They appear when the city stands (`onFirstStart`). Arcs around a selection are shown at once,
   * because somebody asked for them.
   */
  private repaint(): void {
    const ctx = this.relationsContext();
    // A chosen floor takes the place of the type: the arcs are those of the member and start at its floor.
    const focus = this.memberFocus();
    const relations = focus ? this.memberRelations.get(focus.member) : undefined;
    let member: MemberPaint | null = null;
    if (focus && relations && this.city) {
      const slab = this.stack?.slabs[slabOfMember(this.stack, focus.member)];
      const body = bodyHeightOf(this.city, focus.node);
      member = paintMemberRelations(ctx, { node: focus.node, typeId: focus.typeId, label: this.memberName(focus.member), relations, ...(slab ? { height: body * (1 - (slab.from + slab.to) / 2) } : {}) });
    }
    this.memberPaint = member;
    // The lens Unused needs no answer from the server: the city package carries what it shows.
    // The lens Changes neither: the server sent the changes per building with the analysis.
    const lens = this.current.lens;
    let paint = (this.paint =
      member ??
      (lens === "unused"
        ? paintUnused(this.city, this.unusedShown, this.keptElsewhere)
        : lens === "changes"
          ? paintChanges(this.city, this.changes, this.changesShown)
          : lens === "complexity"
            ? paintComplexity(this.city, shownMetric(this.city, this.current.metric))
            : lens === "layers"
              ? paintLayers(this.city, shownLayerMetric(this.current.metric))
              : lens === "impact"
                ? paintImpact(this.city, this.impact, this.impactShown)
                : lens === "architecture"
                  ? paintArchitecture(this.city, this.architecture, cityGraph(this.city), this.architectureShown, this.selectedIndices())
                  : lens === "path"
                    ? paintPath(this.city, this.pathAnswer, this.pathView)
                    : lens === "hotspots"
                      ? paintHotspots(this.city, this.hotspotHistory, shownHotspotMetric(this.city, this.current.metric))
                      : lens === "domain"
                        ? paintDomain(this.factInput, this.domainPreview)
                        : lens === "security"
                          ? securitySightOf(this.current.metric) === "routes"
                            ? paintRoutes(this.factInput)
                            : paintSecurity(this.factInput)
                          : lens === "health"
                            ? paintHealth(this.factInput, this.healthView)
                            : lens === "effects"
                              ? paintEffects(this.factInput, this.current.metric, this.selectedIndices())
                              : lens === "wiring"
                                ? paintWiring(this.factInput, this.current.metric, this.selectedIndices())
                                : this.relations.paint(ctx)));
    // The switch "What I know" colours the overview; any other lens ends it.
    if (this.understoodOn && lens !== "overview") this.understoodOn = false;
    if (this.understoodOn && this.understoodData && !member) paint = this.paint = paintUnderstood(this.city, this.understoodData, (id) => this.byId.get(id));
    // "Changed together" in place of everything drawn, also the relations of a member: never mixed with code relations.
    const together = this.togetherPaint();
    this.paintedTogether = together !== null;
    if (together) paint = this.paint = together;
    // The lens Architecture draws the closed path of the selection's cycle as the analysis states it.
    if (!member && !together && lens === "architecture" && this.city && this.codeFacts.facts) {
      const ring = analysisCycleArcs(this.city, this.codeFacts.facts, this.selectedIndices(), (id) => this.byId.get(id));
      if (ring.length > 0) paint = this.paint = { ...paint, arcs: [...paint.arcs, ...ring] };
    }
    this.paintNo++;
    this.paintCutaway();
    if (!this.city) return;
    this.arcsHeld = paint.mode !== "focus" && together === null && paint.arcs.length > 0 && this.firstStart.phase === "growing";
    this.renderer.setDaylight(timeOfDay(this.look, paint.daylight));
    this.renderer.setArcs(this.arcsHeld ? [] : paint.arcs, this.arcsHeld ? [] : paint.labels);
    // A lens keeps its colours per package and metric (Complexity, Layers): the same arrays again are not written again.
    if ((paint.colors || this.coloured) && (paint.colors !== this.shownColors || paint.palette !== this.shownPalette)) this.renderer.setColors(paint.colors, paint.palette);
    this.coloured = paint.colors !== null;
    this.shownColors = paint.colors;
    this.shownPalette = paint.palette;
  }

  private requestSource(id: string, line?: number, file?: number): void {
    this.sourcePending = true;
    // A partial type opens at its main file (named like the type, else the largest), not at the first by name.
    if (file === undefined && line === undefined && this.lastDetails?.id === id && this.lastDetails.files.length > 1) {
      const main = mainFileIndex(this.lastDetails.files, this.lastDetails.qualifiedName);
      if (main > 0) file = main;
    }
    const requestId = (this.sourceRequest = this.nextId("s"));
    this.bridge.send({ type: "source.request", requestId, id, ...(line !== undefined ? { line } : {}), ...(file !== undefined ? { file } : {}), changes: true });
  }

  private flyTo(nodes: number[], distance?: CameraDistance, transition: "fly" | "cut" = "fly", keepView = false): Promise<void> {
    if (!this.city) return Promise.resolve();
    const request = { nodes, transition, ...(distance ? { distance } : {}), ...(keepView ? { keepView } : {}) };
    // An interrupted flight still counts as done: the user took over, the scene itself was applied. Either way the
    // city shows something else now, and the server hears what.
    return this.renderer.frame(request).then(
      () => this.reportAfterFlight(),
      () => this.reportAfterFlight(),
    );
  }

  /**
   * Tells the server what is in view after a flight: `inView` of a report sent when a scene of the agent
   * arrived still named what was in view before its flight. At most every `FLIGHT_REPORT_MS`; a flight that ends
   * sooner is reported when the time is up, with the view of that moment.
   */
  private reportAfterFlight(): void {
    if (this.flightReport !== null || !this.city) return;
    const wait = Math.max(0, this.flightReportAt + FLIGHT_REPORT_MS - this.monotonic());
    this.flightReport = setTimeout(() => {
      this.flightReport = null;
      this.flightReportAt = this.monotonic();
      if (this.city) this.reportState();
    }, wait);
  }

  // --- states ------------------------------------------------------------------------------------------------

  /** What the relations lens marks (dimmed, hidden, highlighted), plus selected and hovered. */
  private updateStates(): void {
    const city = this.city;
    if (!city) return;
    const states = this.states;
    const lens = this.paint?.states;
    if (lens && lens.length === states.length) states.set(lens);
    else states.fill(0);
    for (const i of this.selectedIndices()) states[i] = states[i]! | NodeState.Selected;
    if (this.spotlight !== null && this.spotlight < states.length) states[this.spotlight] = states[this.spotlight]! | NodeState.Highlighted;
    if (this.hovered !== null && this.hovered < states.length) states[this.hovered] = states[this.hovered]! | NodeState.Hovered;
    this.renderer.setStates(states);
    this.checkSpecialHidden();
  }

  // --- acks and reports --------------------------------------------------------------------------------------

  private flushAcks(only?: PendingAck, force = false): void {
    this.acks = this.acks.filter((entry) => {
      if (only && entry !== only) return true;
      if (!force && (!entry.cameraDone || this.relations.pending || this.memberPending)) return true;
      clearTimeout(entry.timer);
      // A station of a walk this window plays itself has no scene of the server to confirm.
      if (entry.seq >= 0) this.ack(entry.seq, entry.t0, "applied");
      if (entry.tour) {
        const tour = entry.tour;
        // After the filter has run: the bar may react with a step, which must not see this entry as pending.
        queueMicrotask(() => this.emit({ type: "tourArrived", id: tour.id, index: tour.index, durationMs: Math.round(this.monotonic() - entry.t0), fallback: force, camera: entry.cameraDone }));
      }
      return false;
    });
  }

  private ack(seq: number, t0: number, status: ViewReport["status"], reason?: string): void {
    const report: ViewReport = {
      status,
      focus: this.current.select.slice(0, MAX_REPORTED_IDS),
      visible: this.visibleCounts(),
      durationMs: Math.round(this.monotonic() - t0),
    };
    if (reason) report.reason = reason;
    this.bridge.send({ type: "scene.ack", seq, report });
  }

  private visibleCounts(): ViewReport["visible"] {
    let buildings = 0;
    let dimmed = 0;
    const city = this.city;
    if (city) {
      for (let i = 0; i < city.nodeCount; i++) {
        if (city.kind[i] !== NodeKind.Building) continue;
        if (this.states[i]! & NodeState.Hidden) continue;
        buildings++;
        if (this.states[i]! & NodeState.Dimmed) dimmed++;
      }
    }
    const paint = this.paint;
    const focus = paint?.mode === "focus";
    return { buildings, dimmed, incoming: focus ? paint.incoming : 0, outgoing: focus ? paint.outgoing : 0, ...(focus && paint.truncated ? { truncated: true } : {}) };
  }

  private userAction(action: UserAction["action"], target?: string): void {
    // The human leads: navigating pauses a walk along a path, as the server pauses a tour of its own.
    this.local.pause("user");
    this.firstStart.userInput();
    this.userActiveAt = this.now();
    this.actions = [target ? { at: this.userActiveAt, action, target } : { at: this.userActiveAt, action }, ...this.actions].slice(0, 10);
    this.reportState();
    this.emit({ type: "changed" });
  }

  /** Tells the server what this view shows now. */
  private reportState(): void {
    const inView = this.city ? this.renderer.inView().slice(0, MAX_REPORTED_IDS).map((i) => this.idOf(i)) : [];
    const relations = this.reportedRelations();
    this.relationsReported = relations ? JSON.stringify(relations) : "";
    const special = this.drawnSpecial();
    this.specialReported = special ? JSON.stringify(special) : "";
    const specialHidden = this.hiddenSpecial();
    this.specialHiddenReported = JSON.stringify(specialHidden);
    const carParks = this.drawnCarParks();
    this.carParksReported = carParks ? JSON.stringify(carParks) : "";
    const state: ViewState = { scene: this.current, userActiveAt: this.userActiveAt, lastActions: this.actions, inView, ...(this.map ? { mapView: true } : {}), ...(this.flat ? { map2d: this.flat } : {}), ...(this.openPanel ? { panel: this.openPanel } : {}), ...(this.presentAt > 0 ? { presentAt: this.presentAt } : {}), ...(relations ? { relations } : {}), ...(special ? { specialPlaces: special } : {}), ...(specialHidden.length > 0 ? { specialHidden } : {}), ...(carParks ? { carParks } : {}) };
    this.bridge.send({ type: "state", state });
  }

  /**
   * What the lens Relations draws around the selection (`ViewState.relations`), counted as the
   * report of a scene counts it: null outside that lens, without a selection, and while no arcs of the focus are known.
   */
  private reportedRelations(): ViewState["relations"] | null {
    if (this.current.lens !== "relations" || this.current.select.length === 0) return null;
    const paint = this.paint;
    if (paint?.mode !== "focus" || this.relations.pending) return null;
    const collapse = this.memberPaint && this.memberFocus() ? "building" : this.relations.collapse;
    return { incoming: paint.incoming, outgoing: paint.outgoing, ...(paint.truncated ? { truncated: true as const } : {}), collapse };
  }

  /**
   * The special places this view draws (`ViewState.specialPlaces`): those of the rules that found room, in the city
   * and on the 2D map alike. Null where the rules give none, so the field is absent then.
   */
  private drawnSpecial(): string[] | null {
    const city = this.city;
    if (!city) return null;
    // Reckoned once per package: every state names them.
    if (this.specialDrawn?.city !== city) this.specialDrawn = { city, ids: specialPlaces(city).length === 0 ? null : specialSceneOf(city).sites.map((s) => specialId(city, s.place)) };
    return this.specialDrawn.ids;
  }

  /**
   * The drawn special places this view does not show right now (`ViewState.specialHidden`): a place follows its city,
   * and the renderer leaves it out while that city is hidden or dimmed (a lens, a filter, a focus). The lighthouse has
   * no city and always shows.
   */
  private hiddenSpecial(): string[] {
    const city = this.city;
    if (!city || !this.drawnSpecial()) return [];
    const states = this.states;
    return specialSceneOf(city)
      .sites.filter((s) => s.owner >= 0 && ((states[s.owner] ?? 0) & (NodeState.Hidden | NodeState.Dimmed)) !== 0)
      .map((s) => specialId(city, s.place));
  }

  /**
   * After the states changed: tells the server when the special places out of sight changed (`look` names them). Once
   * per turn of the event loop, however often the states change in it, and only from the leading window.
   */
  private checkSpecialHidden(): void {
    if (this.specialHiddenQueued) return;
    this.specialHiddenQueued = true;
    queueMicrotask(() => {
      this.specialHiddenQueued = false;
      if (!this.city || !this.leading || !this.online || this.viewId === null) return;
      if (JSON.stringify(this.hiddenSpecial()) !== this.specialHiddenReported) this.reportState();
    });
  }

  /**
   * The car parks this view draws (`ViewState.carParks`): how many, and the cities the rule gives one that have no
   * free land for it here, the most used first. Null where the rule gives none, so the field is absent then.
   */
  private drawnCarParks(): ViewState["carParks"] | null {
    const city = this.city;
    if (!city) return null;
    if (this.carParksDrawn?.city !== city) {
      const wanted = carParks(city);
      const drawn = new Set((city.stage === "full" ? (greensOf(city).carParks ?? []) : []).map((p) => p.node));
      const missing = wanted.filter((p) => !drawn.has(p.node)).slice(0, MAX_REPORTED_CAR_PARKS).map((p) => carParkId(city, p));
      this.carParksDrawn = { city, parks: wanted.length === 0 ? null : { drawn: drawn.size, missing } };
    }
    return this.carParksDrawn.parks;
  }

  /** The arcs around the selection came or changed: the server hears the new counts (`look` names them). */
  private reportRelationsIfChanged(): void {
    const relations = this.reportedRelations();
    if ((relations ? JSON.stringify(relations) : "") === this.relationsReported) return;
    if (this.leading && this.online && this.viewId !== null) this.reportState();
  }

  // --- helpers -----------------------------------------------------------------------------------------------

  /** The first start changed what it shows: light up the node of its station, tell the shell. */
  private onFirstStart(): void {
    // The first flight shows the city from the side; it does not run on the map.
    if (this.firstStart.phase === "flight") this.switchMap(false);
    if (this.arcsHeld && this.firstStart.phase !== "growing") this.repaint();
    if (this.firstStart.spotlight !== this.spotlight) {
      this.spotlight = this.firstStart.spotlight;
      this.updateStates();
    }
    this.emit({ type: "changed" });
  }

  private setLeading(leading: boolean): void {
    this.leading = leading;
    if (!leading) this.firstStart.cancel();
    if (!leading && !this.suspended) {
      this.renderer.suspend();
      this.suspended = true;
    } else if (leading && this.suspended) {
      this.renderer.resume();
      this.suspended = false;
    }
  }

  private selectedIndices(): number[] {
    return this.indices(this.current.select);
  }

  private indices(ids: readonly string[]): number[] {
    const out: number[] = [];
    for (const id of ids) {
      const i = this.byId.get(id);
      if (i !== undefined) out.push(i);
    }
    return out;
  }

  /** "and 2 more" after three names; German says one more in the gender of that place. */
  private andMore(ids: readonly string[]): string {
    const gender = placeGenderDe(this.city?.kind[this.byId.get(ids[3]!) ?? -1]);
    return t(gender === "n" ? "andMoreN" : gender === "f" ? "andMoreF" : "andMore", { count: ids.length - 3 });
  }

  private describe(scene: Scene, panel: PanelId | null = null): string {
    const ids = scene.select?.length ? scene.select : (scene.camera?.frame ?? []);
    if (ids.length > 0) return ids.slice(0, 3).map((id) => this.label(id)).join(", ") + (ids.length > 3 ? ` ${this.andMore(ids)}` : "");
    if (scene.lens) return t("lens", { lens: lensInfo(scene.lens).name });
    return panel ? t("panel", { panel: locale() === "en" ? (areas(this.agent).find((a) => a.id === panel)?.name ?? panel).toLowerCase() : (areas(this.agent).find((a) => a.id === panel)?.name ?? panel) }) : t("otherView");
  }

  private nextId(prefix: string): string {
    return `${prefix}${++this.requestNo}`;
  }

  private emit(event: ViewAppEvent): void {
    this.listeners.forEach((l) => l(event));
  }
}
