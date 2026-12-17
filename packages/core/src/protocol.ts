/**
 * Messages between the CodeCivitas server and a view, protocol `codecivitas.ws/0.1`.
 *
 * Transport: WebSocket on the loopback interface for the window (`/ws?token=<token>`), resource polling for the
 * inline widget. Both sit behind the same bridge interface in the view, so the messages are the same.
 * Every message is one JSON object with a `type` field.
 *
 * Synchronisation (taken from the PoC):
 * - The server sends scenes with a running `seq`. The view answers every scene with `scene.ack`.
 *   Without an answer within `timeoutMs` the server reports "no view confirmed" to the LLM.
 * - The human has priority: if the last user input is less than `USER_PRIORITY_MS` ago, the view shows an LLM
 *   scene as a suggestion instead of applying it, and says so in the ack.
 * - Several views: the server assigns a `generation`. The most recently used view leads; others dim themselves
 *   and release their GPU context when they receive `views.lead` naming another view.
 */

import type { EncodedCityPackage } from "./city.js";
import type { TrailView } from "./agent-trail.js";
import type { UncheckedReason, UnderstandingState } from "./understanding.js";
import type { LightCone } from "./agent-trail-cone.js";
import type { TrailSetupSnippet } from "./agent-trail-setup.js";
import type { TimelineView } from "./agent-timeline.js";
import type {
  KnownEdgeKind,
  TypeKind,
  Access,
  Classified,
  TypeMetrics,
  MemberKind,
  MemberTestReach,
  TypeTestReach,
  UsageEntry,
} from "./model.js";
import type { Direction, Focus, HealthView, Lens, LensMetric, PathMode, ResolvedScene, Scene } from "./scene.js";
import type { ProposalOrigin, ProposalStep, ProposalNotice, ProposalProblemCode, SentenceNote } from "./proposal.js";
import type { PreviewGroundChange, StepPreview } from "./proposal-preview.js";
import type { CityChanges } from "./changes-city.js";
import type { ChronicleInfo } from "./chronicle.js";
import type { ConstructionInfo } from "./construction.js";
import type { SourceChanges } from "./line-changes.js";
import type { EncodedCityChurn } from "./lens-hotspots.js";
import type { TourAction, TourFileBroken, TourFileInfo, TourInfo, TourOrigin } from "./tour.js";
import type { TourEdit } from "./tour-edit.js";
import type { DomainRule, Insight } from "./model.js";
import type { LayerPick, LayerPickRefusal, LayerRule, KeptRuleStatus } from "./layer-rules.js";
import type { EffectsFacts } from "./lens-effects.js";
import type { FindingsFacts } from "./lens-insights.js";
import type { RoutesFacts } from "./lens-routes.js";
import type { WiringWire } from "./lens-facts-215.js";
import type { CoverageCounts, CoverageFormat, CoverageMapping } from "./coverage.js";
import type { TypeCycle, TypeCycles } from "./lens-cycles.js";
import type { DomainLens, DomainPick, DomainPickRefusal } from "./lens-domain.js";
import type { MethodKinds } from "./lens-method-kind.js";
import type { SecurityLens } from "./lens-security.js";
import type { RefactorList } from "./lens-refactor.js";
import type { DiagnosticsLens } from "./lens-diagnostics.js";
import type { Scenery } from "./scenery.js";
import type { AuditLens } from "./lens-audit.js";
import type { LiveAnswerInfo, LiveCallKind, LiveInfo } from "./live.js";
import type { FileTree } from "./file-tree.js";

export const PROTOCOL = "codecivitas.ws/0.1" as const;

/**
 * Areas of the cockpit: a bar at the window's edge with one panel at a time. A panel is state of the view,
 * not of the scene: bookmarks and history never open or close one. The agent may name one beside a scene (`panel`
 * of the `scene` message), and `look` says which one is open.
 */
export const PANELS = ["lenses", "places", "list", "tours", "agent", "settings"] as const;
export type PanelId = (typeof PANELS)[number];
/**
 * Every area a window may show (`ViewState.panel`): those of `PANELS` and `upkeep` (the tab Chronicle of
 * the city chronicle). A scene cannot open `upkeep`; the agent reads what changed since the last visit in `look`.
 */
export const VIEW_PANELS = [...PANELS, "upkeep", "structure"] as const;
export type ViewPanelId = (typeof VIEW_PANELS)[number];
export const USER_PRIORITY_MS = 3000;
export const DEFAULT_ACK_TIMEOUT_MS = 4000;

// ---------------------------------------------------------------------------------------------
// Shared payloads

export type ModelState = "none" | "waiting" | "loading" | "ready" | "error";

/**
 * Key figures of the loaded model that the city package does not carry. The view uses them for the captions of
 * the first flight: the package has heights and footprints, but neither the exact line counts nor the
 * order of the landmarks.
 */
export interface ModelFacts {
  /** Lines of code, summed over all types. */
  lines: number;
  /**
   * The most central type (first landmark, see `derive.ts`) and the number of distinct types that depend on it.
   * `summary`: the first sentence of its documentation, when it has one.
   */
  central?: { id: string; dependents: number; summary?: string };
}

export interface ModelStatus {
  state: ModelState;
  solution: string | null;
  /** Where the server expects the model file (way 1: the LLM asks its provider to write it there). */
  expectedModelPath?: string;
  revision?: string;
  /** 0..1 while loading, if known. */
  progress?: number;
  message?: string;
  counts?: { projects: number; types: number; members: number; edges: number };
  /** Set with `ready`. Optional: views must work without it. */
  facts?: ModelFacts;
  /** How far the agent has planned the city. Set with `ready`; optional, views must work without it. */
  planning?: PlanningState;
  /**
   * What changed since the previous analysis of the same model file. Set with `ready` once the server compared
   * the two, which may be a moment after the city came; optional, views must work without it.
   */
  changes?: ModelChangesInfo;
  /**
   * Whether the analysis shown still matches the code. Set with `ready` when the server follows the
   * source files of the solution; optional, views must work without it.
   */
  freshness?: AnalysisFreshness;
  /**
   * What the analyser noted about the analysis shown (the model's `warnings`, at most `STATUS_WARNINGS_MAX`, each at
   * most `STATUS_WARNING_CHARS` characters), for a detail of the window. Never the status line: with `ready`,
   * `message` says only what the city holds. Set with `ready`; absent when there are none.
   */
  warnings?: string[];
  /**
   * Surveying the city anew: one running, the last one while it can be undone, and
   * whether a fresh layout would be markedly more compact. Set with `ready`; absent when there is nothing to say;
   * optional, views must work without it.
   */
  resurvey?: ResurveyState;
  /**
   * The layer direction the user set for this solution, which the lenses Architecture and Layers
   * judge with; absent means "auto". Set with `ready`; views must work without it.
   */
  layerStyle?: LayerStyle;
  /**
   * The scenery the user chose for this solution (`Scenery`): which landscape the land between the cities is shown
   * as. Absent while nobody chose one: views then show `DEFAULT_SCENERY` and may offer the choice. Never part of the
   * layout: a change moves nothing. Set with `ready`; views must work without it.
   */
  scenery?: Scenery;
  /**
   * Pure data types of a land of modules (`fold.ts`, `konzept/19`): how many the city can fold into the building of
   * their file, and whether it does (the user's choice for the solution, folded while nobody chose). Absent when the
   * model has none (every C# solution): then there is nothing to choose. Set with `ready`; views must work without it.
   */
  dataTypes?: { count: number; folded: boolean };
  /**
   * Where the zoning plan of the solution comes from (`ZoningOrigin`): the repository's `.codecivitas/zoning.json` or
   * the user's own in the CodeCivitas home, whether the repository brings another one, and the own plan an adoption set
   * aside. Set with `ready` while a solution is open and there is something to say: absent when the plan is the user's,
   * the repository brings none and nothing is set aside. Views must work without it (older servers).
   */
  zoningOrigin?: ZoningOrigin;
  /**
   * How the analysis reaches the server: "agent" (way 1: the agent exports it with its provider,
   * the server waits for the file), "provider" (way 2: the server started the provider and analyses by itself). Absent
   * for a model file or sample opened on its own; views must work without it.
   */
  way?: "agent" | "provider";
  /**
   * The parts of the analysis the provider writes only on request, as the user set them for this
   * solution: `testedBy` (the tests per building, about a fifth of a large model) and `diagnostics` (an in-memory
   * compilation, about 11 s on a large solution). `exportParts` turns them on or off and analyses again. Set with
   * `ready` while a solution is open; absent from older servers. On way 1 the setting is kept, but the agent's export
   * decides (`look` names the parts to ask for).
   */
  exportParts?: ExportParts;
  /**
   * Parts the analysis shown lacks because the model file would be too large with them: the
   * server asks for them no more (way 2), or names the call without them (way 1, `look`). Set with `ready`; absent
   * when nothing was left out. `ExportParts.memberEdges` brings them anyway.
   */
  leftOut?: ExportLeftOut;
  /**
   * The facts of this start of the solution open, for the window's start check (`start-check.ts`). Set while a solution
   * is open, in every state; absent for a model file or the sample opened on its
   * own (they keep their own way in) and from older servers.
   */
  start?: StartInfo;
  /**
   * The files "Share with the team" writes (`share`), as the user finds them: relative to the root of the Git
   * repository the solution lies in, else to the folder above the solution's, "/"-separated. Set while a solution is
   * open whose folder the server may write into; absent for a model file opened on its own, a solution on a network
   * share, the demo and older servers: the window then offers no button.
   */
  shareFiles?: ShareFiles;
}

/** What "Share with the team" writes: the user's own bookmarks or zoning. */
export type ShareWhat = "bookmarks" | "zoning";

/** The repository's files of a solution, as the user finds them (`ModelStatus.shareFiles`). */
export interface ShareFiles {
  bookmarks: string;
  zoning: string;
}

/**
 * What the server knows about this start of a solution (`ModelStatus.start`). A start is the first
 * `open` of the solution in this server process; "Later" and the asks hold for it, in every window.
 */
export interface StartInfo {
  /**
   * Who brings the analysis: `own` (way 2: CodeCivitas starts AICB itself), `agent` (way 1: an agent started this
   * server over MCP and writes the model file with its own AICB, which CodeCivitas cannot see), `missing` (started from
   * the terminal, AICB was not found: the last analysis is shown and does not follow the code), `off` (started from the
   * terminal without AICB on purpose: the window waits for a model file an agent writes).
   */
  aicb: "own" | "agent" | "missing" | "off";
  /** `own`: AICB could not start, with its message (not installed, too old, no export tool). Cleared when it starts. */
  aicbFailed?: string;
  /** When this start opened the solution (ms since 1970). */
  openedAt: number;
  /**
   * An active AICB session vouched for the model shown: `now` in this start (an export of this server, or a model file
   * that appeared while this server ran), else an earlier start that showed this very file (kept per solution, by the
   * time of the file). `by`: `export` (this server's AICB) or `agent` (a file written while the server ran); `at` (ISO)
   * when. Absent while no model is shown or none vouched for it: a model file alone proves no session.
   */
  confirmed?: { by: "export" | "agent"; at: string; now?: true };
  /** The user chose "Later": the prompt stays closed for this start, in every window. */
  later?: true;
  /**
   * When the user asked the agent in this start (ms since 1970): to check AICB and analyse (`model`), to plan the city
   * (`planning`, the user's agreement to its cost). One ask per step at a time, whichever window asked.
   */
  asked?: { model?: number; planning?: number };
}

/** The parts of the analysis the provider writes only on request (`ModelStatus.exportParts`). */
export interface ExportParts {
  testedBy: boolean;
  diagnostics: boolean;
  /**
   * The findings of the provider's insight producers (AICB 0.5.530.215): they run on every export
   * (about 2.7 s more on a large solution). Absent from older servers.
   */
  insights?: boolean;
  /**
   * The relations between members also when the model file would be too large with them (they
   * are part of every analysis, and left out by themselves only then, `ModelStatus.leftOut`). Sent while the choice
   * matters: when something was left out, or the user turned it on. Absent from older servers.
   */
  memberEdges?: boolean;
}

/** What an analysis left out because of its size (`ModelStatus.leftOut`). */
export interface ExportLeftOut {
  /** The parts left out, as `export_model` names them: today `memberEdges`. */
  parts: string[];
  /** The size the model file would have with them (bytes, estimated from the last analysis that had them). */
  bytes: number;
  /** Above this size a model file is too large for the server (bytes, `MODEL_SIZE_LIMIT_BYTES` or less on a small heap). */
  limitBytes: number;
}

/**
 * The direction between Infrastructure and Application or Domain, set per solution by the user:
 * "auto" (the default) gives none, "clean" puts Infrastructure outside (onion: Application or Domain → Infrastructure is
 * against the layers), "classic" below (layered: Infrastructure → Application or Domain is against the layers).
 * Presentation above Application above Domain holds in all three.
 */
export type LayerStyle = "auto" | "clean" | "classic";

/** The land of a city in metres: width west to east, depth north to south (the lot of the land in the package). */
export interface LandSize {
  width: number;
  depth: number;
}

/**
 * What surveying the city anew did (`resurvey`), or its undo (`resurveyUndo`): the answer to the window that asked, and
 * `ResurveyState.undo` while it can be undone.
 */
export interface ResurveyInfo {
  /** `resurvey`: the city was laid out fresh, without its plan; `undo`: the plan before it is back. */
  kind: "resurvey" | "undo";
  /** When it was done (ISO). */
  at: string;
  /** Buildings whose lot changed (place or size), of `buildings` in the city now. */
  moved: number;
  buildings: number;
  /** The land before and after, metres. */
  before: LandSize;
  after: LandSize;
  /**
   * Districts, cities and regions whose lot changed. Absent from
   * older servers; a resurvey that moved no building may still have moved these.
   */
  groups?: number;
  /** Ways laid out otherwise. Absent from older servers. */
  ways?: number;
}

export interface ResurveyState {
  /** The city is being laid out fresh (`resurvey`) or back (`undo`) now; the city shown stays until then. */
  running?: "resurvey" | "undo";
  /**
   * The last resurvey of this model file while `resurveyUndo` can take it back: nothing changed the city plan since (no
   * new analysis that placed or moved a building, no lot moved in the build mode, no zoning that moved one).
   */
  undo?: ResurveyInfo;
  /**
   * A fresh layout measured on demand: present only when it would be markedly more compact than the city shown, which
   * then stands on an older plan. `share`: its land area to that of the city shown (below 1).
   */
  compact?: { land: LandSize; share: number };
  /**
   * Measured with `compact`: a resurvey now would move nothing (the city stands on the plan a
   * fresh layout makes), so `resurvey` would be refused with `fresh`. Absent when it would move something or was not
   * measured.
   */
  fresh?: true;
  /**
   * The city plan was made by another CodeCivitas under other layout rules (another `metric` or schema), so the city was
   * laid out anew in this run, and the old plan was copied beside the new one first. Absent otherwise; views must work
   * without it (older servers).
   */
  newRules?: NewRulesInfo;
}

/** The city laid out anew because its plan was made under other layout rules (`ResurveyState.newRules`). */
export interface NewRulesInfo {
  /** When the old plan was replaced (ISO). */
  at: string;
  /** File name of the copy of the old plan, in the folder `plans` of the CodeCivitas home. */
  backup: string;
  /**
   * The buildings stand in their districts in the order the old plan had them (trades by hand included), as far as the
   * new lots allow. Absent when this CodeCivitas could not read the old plan (another schema): then only what is kept
   * outside the plan stays (zoning, bookmarks, tours, to-dos, notes).
   */
  arranged?: true;
}

export const STATUS_WARNINGS_MAX = 5;
export const STATUS_WARNING_CHARS = 200;

/**
 * Whether the analysis shown is older than the code. The server counts the source files that
 * changed after the analysis was made, saved or committed: changed files of the model, files of the model that are gone,
 * and new source files it heard of. On way 2 (the server started the provider) it analyses again by itself, after a
 * commit and after a quiet time; on way 1 the agent has to call `export_model` again.
 */
export interface AnalysisFreshness {
  /** When the analysis shown was made (ISO): when its export started on way 2, else `analyzedAt`, else the file time. */
  analyzedAt: string;
  /** Source files changed since then, as far as the server can tell. 0: the analysis has every saved change. */
  changedFiles: number;
  /** Up to three of them, relative to the solution folder, the most recent first. */
  examples: string[];
  /** The server analyses again by itself (way 2); false: only the agent's `export_model` (way 1) brings a new one. */
  auto: boolean;
  /** A new analysis runs now (way 2); the city stays as it is until it is done. */
  running?: true;
  /** When the running analysis started (ms since 1970). */
  runningSince?: number;
  /** When the server starts the next analysis by itself (ms since 1970), when one is planned. */
  dueAt?: number;
  /** The last new analysis failed with this message; the city shows the one before. Cleared by the next one that works. */
  failed?: string;
}

/** The changes since the previous analysis, for one line of the window and the list behind it. */
export interface ModelChangesInfo {
  /** When the previous analysis was made (ISO). */
  since: string;
  /**
   * Types changed, removed, new or without a sure successor, counted like the lens "changes" (`CityChanges.counts`)
   * without the types whose only change is in their relations (`counts.relations`). 0: the analysis found the
   * same types, or only other relations.
   */
  types: number;
  /** The list in plain sentences, as `look` gives it to the agent, without IDs; at most `CHANGES_LINES_MAX`. */
  lines: string[];
}

export const CHANGES_LINES_MAX = 60;

/**
 * The planning of the city by the agent: districts and types the agent may plan, how many of them have
 * no zoning entry yet, and whether an agent is at it now. Planned means an entry of the user or an agent; the server
 * only counts what an agent can change (districts that have siblings; types whose form the rules only guessed or
 * left at the office, not those whose kind, test project or stated role decides).
 */
export interface PlanningState {
  districts: number;
  openDistricts: number;
  types: number;
  openTypes: number;
  /** Rough cost of planning what is open, in tokens of the agent (60 to 80 per type, there and back). */
  tokens: number;
  /** True while an agent plans: it asked for a batch or sent suggestions in the last minutes and something is open. */
  active: boolean;
}

/** What the view reports after a scene: the basis for the text the LLM receives ("view report"). */
export interface ViewReport {
  status: "applied" | "suggested" | "rejected";
  /** Why a scene was only suggested or rejected, e.g. "user-active", "unknown-symbol", "hidden". */
  reason?: string;
  /** Node IDs in focus or selected, at most 20. */
  focus: string[];
  visible: {
    buildings: number;
    dimmed: number;
    incoming: number;
    outgoing: number;
    /** `true` if the server cut the relations at its limit: only the nearest and strongest are shown. */
    truncated?: boolean;
  };
  /** Time from receiving the scene to the camera arriving. */
  durationMs: number;
}

export interface UserAction {
  at: number;
  /** `build`: a change in the build mode of the window, with the type or district as target. */
  action: "select" | "lens" | "focus" | "camera" | "open" | "search" | "build";
  target?: string;
}

/** Why a window shows the 2D map instead of the 3D city (`ViewState.map2d`). */
export type Map2dReason = "no-webgl" | "context-lost" | "software" | "chosen";

/** Current state of a view, sent on every user change. */
export interface ViewState {
  scene: ResolvedScene;
  /** Timestamp (ms since epoch) of the last user input, 0 if none. */
  userActiveAt: number;
  /**
   * Timestamp (ms since epoch) when the window last came to the front (focus, or the page became visible again); absent
   * until it did. A sign of the user for the city chronicle, like an advancing `userActiveAt`, but no input: it
   * neither pauses a tour nor turns a scene of the agent into a suggestion. Absent from older views.
   */
  presentAt?: number;
  /** Most recent first, at most 10. */
  lastActions: UserAction[];
  /** Cities and districts currently in view, at most 20 IDs. */
  inView: string[];
  /** `true` while the view shows the map from above (2D, north up) instead of the city in perspective. */
  mapView?: boolean;
  /**
   * The window shows the 2D map instead of the 3D city because it cannot draw the city, and why: WebGL could not
   * start (`no-webgl`: no GPU context, a remote desktop, a virtual machine, WebGL switched off), the graphics context
   * was lost and did not come back (`context-lost`), the graphics card draws in software (`software`), or the user
   * chose the map (`chosen`). `mapView` is `true` with it; a camera request frames from above and cannot leave the
   * map. `ViewCapabilities.webgl` says the same at `hello`; this field also covers a change after it. Absent while
   * the 3D city shows, and from older views.
   */
  map2d?: Map2dReason;
  /** The panel of the cockpit that is open; absent when none is. `upkeep` from windows with the city chronicle. */
  panel?: ViewPanelId;
  /**
   * What the lens Relations draws around the selection now, as `ViewReport.visible` counts it for a
   * scene of the agent: arcs that end at the selection and arcs that start there, whether only the nearest and
   * strongest are drawn, and how far the far ends are grouped. Absent outside that lens, without a selection, and from
   * older views; `look` then gives the counts of the model alone.
   */
  relations?: { incoming: number; outgoing: number; truncated?: true; collapse?: "building" | "district" | "city" };
  /**
   * The special places the window draws, each as `specialId` names it. The rules of core say which city
   * may carry a place; the window leaves one out whose city has no meadow large enough. `look` names those apart.
   * An empty list: the rules give places, the window draws none. Absent where the rules give none, without a city,
   * and from older views; `look` then names the places of the rules.
   */
  specialPlaces?: string[];
  /**
   * Of the special places the window draws, those it does not show right now because the view hides or dims their
   * city (a lens, a filter, a focus), each as `specialId` names it; a place follows its city. Absent while every drawn
   * place shows, and from older views. `look` names them apart, so the agent does not point at a place the user cannot
   * see at the moment.
   */
  specialHidden?: string[];
  /**
   * The car parks the window draws (`carParks` of core: one for every city other cities depend on): how many, and the
   * cities the rules give one and the window draws none for, each by its ID (`carParkId`), a bounded number of them.
   * The window leaves a car park out where its city has no free land for it. `look` names those apart. Absent without
   * a city, where the rules give none, and from older views; `look` then names the car parks of the rules.
   */
  carParks?: { drawn: number; missing: string[] };
}

export interface ArcQuery {
  /**
   * Node IDs: buildings, districts or cities. Empty = no focus: the answer holds the main connections between
   * cities (`overviewArcs`), with `distance` 0; `direction`, `depth` and `collapse` are ignored then.
   */
  from: string[];
  direction: Direction;
  depth: number;
  kinds?: KnownEdgeKind[];
  /**
   * Aggregation level for far ends: arcs to targets outside the focus collapse to their district or city
   * ("12 callers in city Web"). `building` disables collapsing.
   */
  collapse: "building" | "district" | "city";
  /** Districts or cities the user opened: types below them are never collapsed. */
  expand?: string[];
}

/** A collapsed arc end: how many types stand behind a district or city that far ends were aggregated to. */
export interface ArcGroup {
  /** Node ID of the district or city. */
  id: string;
  /** Distinct types in it at the start of a reported arc (they depend on something shown). */
  dependents: number;
  /** Distinct types in it at the end of a reported arc (something shown depends on them). */
  dependencies: number;
}

export interface Arc {
  /** Node IDs after aggregation. */
  from: string;
  to: string;
  kind: KnownEdgeKind;
  /** Sum of underlying code locations. */
  count: number;
  /** Number of underlying type edges. */
  edges: number;
  uncertain: boolean;
  /**
   * Why an uncertain arc between two types is uncertain, as the provider names it (`edges[].uncertainReason`, e.g.
   * `implementedOutside`), when its relation says; absent otherwise and for collapsed arcs.
   */
  uncertainReason?: string;
  /** Hops from the focus (1 = direct). */
  distance: number;
}

export interface TypeDetails {
  id: string;
  qualifiedName: string;
  /** "<version>:<hash>" of the provider's fingerprint of the type, absent without one: a window tells by it that the code of the type it shows moved. */
  fingerprint?: string;
  kind: TypeKind;
  /**
   * The language's own word for the type as the provider wrote it (`model.types[].nativeKind`: `module`, `type alias`,
   * `namespace` …), beside `kind`, which is the nearest word of the format. Absent when the model has none (AICB writes
   * none). Optional, added later.
   */
  nativeKind?: string;
  access: Access;
  modifiers: string[];
  files: { path: string; start: number; end: number }[];
  metrics: TypeMetrics;
  role?: Classified;
  layer?: Classified;
  /**
   * Which namespace rule gave `layer`, or that its project's name did (`layerRuleOrigin`, AICB 0.5.530.219). Absent
   * when the model carries no rules or the layer is not of origin `rule`.
   */
  layerFrom?: { by: "rule"; index: number; matchType?: string; pattern?: string; project?: string } | { by: "projectName"; rules: number };
  /**
   * `callers` and `callees`: how many members call or use this one, and how many it calls or uses. Present only if
   * the model has relations between members (`memberEdges`); an opened building shows with them which floors take
   * part in relations, without one request per member. `complexity`: cyclomatic complexity of the member, when the
   * model gives it; the lens Complexity colours the floors by it (`memberComplexityTier`). Absent means not known.
   */
  members: ({ id: string; name: string; kind: MemberKind; nativeKind?: string; access: Access; file: number | null; start: number; end: number; loc: number; callers?: number; callees?: number; complexity?: number } & MemberDetailFacts)[];
  /**
   * `incoming` and `outgoing`: relations of the model (one per other type and kind), tests included. `dependents`
   * (optional): the distinct buildings that refer to this one, counted as the lens Impact counts its
   * direct stage (buildings of the city, relations of a building to itself left out), those in test projects apart:
   * "used by 262 types (+18 in tests), 1,066 relations". Absent from older servers and without relations in the city.
   * `dependents.nested` (optional): of `types` and `tests`, the type's own nested types (their
   * outermost type is this one); they refer to it from inside, and `look` names them apart ("used by 52 types …,
   * besides its own 51 nested types"). Absent when there are none. The lenses Relations and Impact count the same.
   */
  counts: { incoming: number; outgoing: number; dependents?: { types: number; tests: number; nested?: { types: number; tests: number } } };
  /** Code notes the analyser found on the type, as the model lists them. Absent when there are none. */
  notes?: { kind: string; form: string; text?: string; via?: string }[];
  /**
   * "Why is it alive?", for a type the analysis of use counts as used: the shortest way along the type
   * relations from the nearest root to it, both included (`alive.ts`). `root` is the kind of that root (`test` when
   * only tests reach the type), absent for a kind the reader does not know. A step with `inherits` lives because
   * the step before, its base type or interface, is used. Absent without an analysis of use, for candidates, and
   * when the type relations show no way.
   */
  alive?: { root?: string; path: { id: string; name: string; inherits?: boolean }[] };
  /**
   * The zoning of the type: which form and place the user chose or the agent suggested. Absent when the
   * zoning of the solution has no entry for it.
   */
  zoning?: TypeZoning;
  // --- facts of AICB up to 0.5.530.209 for the card. Each is absent when the model does not
  // carry it, so the card of an older model stays as it was.
  /** The first sentence of the documentation summary of the type, one plain line (`readSummary`). Never made up. */
  summary?: string;
  /** Domain, responsibility and context as an author stated them; "none" where the author stated none on purpose. */
  semantics?: { domain?: Classified | "none"; responsibility?: Classified | "none"; context?: Classified | "none" };
  /** The author stated on purpose that the type has no role (`roleExplicitlyNone`); `role` is absent then. */
  roleNone?: true;
  /** Why the type is used: the provider's chain of `reachedVia` from the type to the nearest root (`witnessChain`). */
  whyUsed?: WhyUsed;
  /**
   * How tests reach the methods of the type (`testReach`): judged methods per state, and `notJudged`, the methods with a
   * body the analysis did not judge (it says nothing about their tests). Absent when the model says nothing about tests,
   * for test and generated types, and for a type without methods with a body.
   */
  testReach?: TypeTestReach & { notJudged?: number };
  /** `[Obsolete]` and TODO, HACK, FIXME, UNDONE on the type and its members, type first, then in source order. */
  signs?: CodeSignEntry[];
  /** Machine-written code: the whole type (`generated`), some of its files (indexes into `files`), or generated parts. */
  generated?: { whole?: true; files?: number[]; parts?: string[] };
  /** The markup file whose class the type is (XAML, Razor), relative to the solution directory. */
  markupFile?: string;
  /** The kind of entry when the type is a root that names one (`usage.entry`). */
  entry?: UsageEntry;
  // --- facts of AICB 0.5.530.211 and .212 for the card, each absent when the model does not say.
  /**
   * The tests that reach the type (`testedBy`, strongest reason first, at most the provider's cap) and how many reach it
   * in all. Absent when no test is listed for it, and when the model does not carry the part (then `testsKnown` is
   * absent too: nothing is known, which is not "no test").
   */
  tests?: NodeTestsInfo;
  /** The model carries the tests per building (`analyses.testedBy`): a type without `tests` is reached by none listed. */
  testsKnown?: true;
  /**
   * Measured coverage of the type's own lines (without its nested types) from the coverage file.
   * Absent without a coverage file and when none of its files is in it (not measured, which is not 0 %).
   */
  coverage?: CoverageTuple;
  /** A file of the type was saved after the measurement: the numbers may be out of date. */
  coverageStale?: true;
  // --- facts of AICB 0.5.530.215 for the card, each absent when the model does not carry it.
  /**
   * Who makes the type (`types[].lifecycle`): per bucket the listed IDs with their simple names (at most the provider's
   * cap) and the total; `total` absent with nothing listed is not known, 0 is measured none.
   */
  lifecycle?: Record<"createdBy" | "providedBy" | "injectedInto" | "referencedBy", { ids: { id: string; name: string }[]; total?: number }>;
  /** The findings of the insight producers on the type itself (not its members), open first; with `insightsTotal` beyond. */
  findings?: FindingLines;
  /**
   * How each token that reaches the type only through calls gets there: up to three shortest chains of calls to the
   * type that causes it (`effectTrail`), as IDs and simple names. Absent when no token arrives only through calls.
   */
  effectTrails?: { token: string; chains: { id: string; name: string; unit?: true }[][] }[];
}

/** The findings of one node for a card: its listed lines per standing, and how many are not listed. */
export interface FindingLines {
  open: Insight[];
  tolerated: Insight[];
  resolved: Insight[];
  /** Lines in a state the reader does not know: never read as open or tolerated. */
  other: Insight[];
  /** Lines beyond the provider's list (their state is not listed). */
  beyond: number;
}

/** Tests that reach a type or a member (`testedBy`), as the card lists them. */
export interface NodeTestsInfo {
  /** Strongest reason first, as the provider ranked them; at most its cap. */
  tests: { testType: string; testMethod: string; reason: string }[];
  /** All tests that reach it; more than listed when the list is capped. */
  total: number;
  /**
   * The test classes among all its tests, with how many of their methods reach it (AICB testedBy version 2); absent
   * from an older model. Complete unless `typesTotal` is there.
   */
  types?: { testType: string; methods: number }[];
  /** How many test classes reach it in all, where `types` is capped. */
  typesTotal?: number;
}

/** An entrance from outside on a member (`lens-security.ts`): whether a caller must sign in. */
export interface EntranceInfo {
  /** `unknown` is never open: a base class, a global filter or a fallback policy may still require it. */
  access: "required" | "anonymous" | "unknown";
  /** Where the deciding attribute stands. */
  from?: "member" | "type";
  /** Why it is an entrance: routing attributes and entry kind, as written ("HttpGet", "action"). */
  by: string[];
  verbs: string[];
  route?: string;
  /**
   * With the HTTP routes read (AICB 0.5.530.215): the access is stated at the Map call (`route`)
   * or its route group (`group`), where no attribute stands; `from` is absent then.
   */
  statedAt?: "route" | "group";
  /** With the HTTP routes read: every route that leads to it, one line each ("GET /api/orders/{id}"). */
  routes?: string[];
}

/**
 * Why a type is used, as `witnessChain` follows `reachedVia`. `steps[0]` is the type itself; each
 * step's `via` is the kind of the step it was reached by from the next one (or from the user at `end: "user"`). How it
 * ends: `root` at a root (`rootKind`, and `entry` when the root names its kind of entry), `user` at a user that is no
 * node (`user`, as the provider names it: a file of top-level statements, generated code), `unknown` where nothing more
 * is known, `broken` where a step names no node of the model, `cycle` where it comes back, `limit` after many steps.
 */
export interface WhyUsed {
  end: "root" | "user" | "unknown" | "broken" | "cycle" | "limit";
  rootKind?: string;
  entry?: UsageEntry;
  user?: string;
  /** The type that stands for a user of top-level statements (the root of entry `topLevel` in that file), when one does. */
  userType?: { id: string; name: string };
  steps: WhyUsedStep[];
}

export interface WhyUsedStep {
  /** Type or member ID. */
  id: string;
  /** Simple name: "InvoiceService", for a member "InvoiceService.Issue". */
  name: string;
  /** ID of the type: the step itself, or the type that declares the member. */
  type: string;
  /** The step is a member. */
  member?: true;
  /** `reachedVia.kind` of the step (call, use, inject, member, user, …); absent at the root. */
  via?: string;
}

/** A sign in the code: an `[Obsolete]` (`error`: its use is a compile error) or a task comment. */
export interface CodeSignEntry {
  kind: "obsolete" | "task";
  /** `Obsolete`, or the keyword of the task comment (TODO, HACK, FIXME, UNDONE). */
  via?: string;
  /** The message, or what the comment says after its keyword. */
  text?: string;
  error?: true;
  /** Member ID and name when the sign stands on a member. */
  member?: string;
  memberName?: string;
  /** Index into `files` of the type, and the line. */
  file?: number;
  line?: number;
}

/** Signs of one type and its members for the city (`codeSigns`): the strongest obsolete, and how many task comments. */
export interface CodeSignsOfType {
  id: string;
  obsolete?: "warning" | "error";
  tasks?: number;
  /** The keyword of most of the task comments (TODO, HACK, FIXME, UNDONE). */
  task?: string;
  /**
   * Part of the type is machine-written while the type itself is not: some of its files
   * (`files[].generated`) or generated parts (`generatedParts`). The window draws prefabricated panels on the top storey
   * only; a wholly generated type is a building of panels from the city package (`Flag.Generated`).
   */
  generated?: "parts" | "files";
}

/**
 * The lens data of a model, from the pure functions in core (`lens-*.ts`), keyed by model IDs and
 * district IDs, for the lenses Domain, Security and Health, the type cycles in the lens Architecture, the harbour lots
 * of the package audit and the cards. Each part is null when the model does not carry it: the lens then says why
 * instead of showing an empty city. The answer to `codeFacts.request`, built once per model.
 */
export interface CodeFacts {
  /** The model's revision, when it has one. */
  revision?: string;
  /** Type cycles (always known: computed from the relations when the provider gives none); without the edges. */
  cycles: CodeFactsCycles;
  domain: DomainLens | null;
  /** Methods per building by kind (by name, never a reading of the body); the kind per member is in `details`. */
  methodKinds: Omit<MethodKinds, "byMember"> | null;
  security: SecurityLens | null;
  refactor: RefactorList | null;
  diagnostics: DiagnosticsLens | null;
  audit: AuditLens | null;
  /** The model carries the tests per building: how many test methods reach something, and the provider's cap. */
  testedBy: { cap: number | null; tests: number | null; types: number; members: number } | null;
  // --- the lens data of AICB 0.5.530.215 (`lensFacts215`), each null when the model does not carry
  // its part and absent from older servers (the window then says the server is older).
  /** The lens Effects: per analysed type its own and propagated tokens, the legend rows, ways and sources. */
  effects?: EffectsFacts | null;
  /** The lens Wiring: lifecycle counts, container stage, registrations, inject ways and the sure hints. */
  wiring?: WiringWire | null;
  /** The view Findings of the lens Health: per type its stage and the lines, open, tolerated, resolved. */
  findings?: FindingsFacts | null;
  /** The view Routes of the lens Security: the HTTP routes as gates, per type and member, lambda handlers per project. */
  routes?: RoutesFacts | null;
}

/**
 * What layer rules from layers per city or district would do or did (`layerRules.preview`, `layerRules.write`;
 * `layerRulesFor` in core). The rules of the solution's file stay unless a new rule takes the
 * place of one (`replaced`) or a pick without a layer removes its place (`removed`); the answer says what each kept
 * rule does then. Nothing is written when the file holds entries the provider would refuse (`foreign`).
 */
export interface LayerRulesAnswer {
  /** The provider wrote the rules (never with a preview). */
  written: boolean;
  /** The rules as they would be given to the provider (a JSON array, `layerRulesJson`). */
  json: string;
  /** What to write, in order: the new rules, then the kept ones of the file. */
  rules: LayerRule[];
  generated: LayerRule[];
  kept: { rule: LayerRule; index: number; status: KeptRuleStatus }[];
  replaced: { rule: LayerRule; index: number }[];
  removed: { rule: LayerRule; index: number }[];
  spills: { project: string; namespace: string; types: number; layer: string }[];
  conflicts: { namespace: string; layers: string[] }[];
  refused: LayerPickRefusal[];
  unreachable: number;
  unranked: string[];
  /** Types whose layer would change. */
  changed: number;
  /** The plan in sentences (`layerRulesPlanLines`). */
  lines: string[];
  /** One sentence for the window. */
  message: string;
  /** The file the rules are read from and written to (`<Solution>.aicb.json`), by its name. */
  file?: string;
  /** Rules the file holds now, as the provider counted them. */
  count?: number;
  /** Way 1: the call an agent makes with its provider. */
  call?: string;
  /** Per type the layer the rules give (preview only; types no rule reaches are absent). */
  preview?: { byType: Record<string, string> };
  /**
   * Nothing can be written: `foreign` (the file holds entries the provider would refuse), `unreadable` (the file cannot
   * be read), `tooOld` (the provider writes no layer rules: AICB 0.5.530.216 or later), `noSolution`, `unknown`
   * (neither the analysis nor the file says which rules there are), `needsProjectRules` (a write of rules limited to a
   * project by a provider that would not keep `project`).
   */
  blocked?: "foreign" | "unreadable" | "tooOld" | "noSolution" | "unknown" | "needsProjectRules";
  /** Types a new rule matches that keep the layer of their `<ai layer>` tag. */
  tagged?: number;
  /**
   * Types that lose the rule that gave their layer: `projectName` take the layer of their project's name (`layers`),
   * `open` are known only after the next analysis.
   */
  fallbacks?: { projectName: number; layers: string[]; open: number };
  /** Rules limited to a project among `rules` that the provider would not keep: they cannot be written. */
  needsProjectRules?: true;
  /** Where the base rules come from needs saying: one English sentence (`layerRulesBase`). */
  note?: string;
  /** With `note`: the base (`file` holds other rules than the analysis, or a profile other than the file). */
  base?: { from: "model" | "file"; differs: boolean; profile?: string };
}

/**
 * The agent's trail as the window draws it: what the agents read (`TrailView`,
 * its ages as of `view.at`, the server's clock; the window ages it on) and the light cone of what they read last
 * (`LightCone`). With the words the window cannot derive itself.
 */
export interface TrailWire {
  view: TrailView;
  cone: LightCone;
  /** Short names ("Type.Member") of the members among the floors and of what the agents read last. */
  names: Record<string, string>;
  /** Per building (type ID) the tools that read it most, at most 3. */
  tools: Record<string, string[]>;
  /** Per member with a footprint where it stands in its building: shares of the height from the top, [from, to]. */
  floors: Record<string, [number, number]>;
  /** Buildings left out of `view`, the oldest. */
  more?: number;
}

/**
 * The agent's timeline as a window shows it: every tool call of the agents, newest first, with what runs now
 * (`TimelineView`, its states as of `at`, the server's clock; the window counts a running call's time on). With the
 * short names of the symbols and buildings the entries name.
 */
export interface TimelineWire extends TimelineView {
  /** Short names ("Type", "Type.Member") of the entries' `ids` and of the types of their `paths`. */
  names: Record<string, string>;
}

/** Where the trail comes from, for the window's guide. */
export interface TrailSetupWire {
  /** The folder of the solution shown: the value of `AICB_FOOTPRINT_DIR`. */
  folder: string;
  /** "provider": CodeCivitas sets the variable for the AICB it starts; an agent's own AICB needs the snippet too. */
  way: "agent" | "provider";
  snippets: TrailSetupSnippet[];
}

export interface CodeFactsCycles {
  source: TypeCycles["source"];
  /** Largest first, each without its listed relations. */
  cycles: Omit<TypeCycle, "edges">[];
  typesInCycles: number;
  largest: number;
}

/** What a domain map would do or did (`domainRules.preview`, `domainRules.write`). */
export interface DomainRulesAnswer {
  /** The provider wrote the map (never with `preview`). */
  written: boolean;
  /** The map as it would be given to the provider (a JSON array). */
  json: string;
  rules: DomainRule[];
  /** Picks that gave no rule: not a district or city of the model, the global namespace, too long. */
  refused: DomainPickRefusal[];
  /** Rules the map holds now, as the provider counted them. */
  count?: number;
  /** The file the provider wrote, to be committed with the solution (`<Solution>.aicb.json`). */
  sidecarPath?: string;
  /** Way 1: the call an agent makes with its provider. */
  call?: string;
  /** One sentence for the window. */
  message: string;
  /**
   * With `preview`: the domain the map gives each type it reaches (an author's tag wins and is left out), and how many
   * types change their domain against the model shown.
   */
  preview?: { byType: Record<string, string>; changed: number };
  /** The base map is not known (a model without the map): nothing can be written. */
  blocked?: true;
}

/** A member another one names (overrides, implements): enough to go there and to say it. */
export interface MemberRef {
  id: string;
  type: string;
  /** Simple name of the declaring type. */
  owner: string;
  name: string;
  kind: MemberKind;
  /** The language's own word for the member as the provider wrote it (`function`, `constant`); absent from C#. */
  nativeKind?: string;
}

/**
 * Facts of a member of `TypeDetails.members` beside place and size, each absent when not known:
 * the declaration as written, the summary, cognitive complexity, how tests reach it, what it overrides or implements and
 * what overrides or implements it (at most `MEMBER_KIN_MAX` per list, `kinMore` beyond), its signs, and whether its use
 * is its type's (an enum member, an implicit or primary constructor).
 */
export interface MemberDetailFacts {
  signature?: string;
  summary?: string;
  cognitive?: number;
  testReach?: MemberTestReach;
  overrides?: MemberRef[];
  implements?: MemberRef[];
  overriddenBy?: MemberRef[];
  implementedBy?: MemberRef[];
  kinMore?: number;
  signs?: { obsolete?: "warning" | "error"; tasks?: number };
  livesWithType?: true;
  /** What kind of method it is by its name and return type (`returnsSemantic`, inferred). */
  returnsSemantic?: string;
  /** The tests that reach the member (`testedBy`). */
  tests?: NodeTestsInfo;
  /** The member is an entrance from outside. */
  entrance?: EntranceInfo;
  /**
   * The effects of the member (AICB 0.5.530.215): tokens its own code causes and those that reach
   * it only through calls; `[]` both is verified pure. Absent: not analysed (a field, an auto-property, a member without
   * a body; then `effectsNotAnalysed` with a model that carries effects at all).
   */
  effects?: { direct: string[]; through: string[] };
  effectsNotAnalysed?: true;
  /** The findings of the insight producers on the member. */
  findings?: FindingLines;
  /**
   * Measured coverage of the member's lines from the coverage file: absent without a coverage
   * file, and when the file lists no line of it (then the member is not measured, which is not 0 %).
   */
  coverage?: CoverageTuple;
}

/** Measured coverage of a node: lines that ran, lines of code the report lists, branches that ran, branches. */
export type CoverageTuple = [covered: number, lines: number, branchesCovered: number, branches: number];

/** A coverage file the server read. */
export interface CoverageFileInfo {
  /** Absolute path on the user's machine (the window and the agent run there). */
  path: string;
  /** The path relative to the solution directory where it lies inside it, else the absolute path. */
  shown: string;
  /** `named` by the user or the agent, or `found` under the solution directory. */
  source: "named" | "found";
  format: CoverageFormat;
  /** When the file was written (its modification time, ISO): the time of the measurement. */
  measuredAt: string;
  size: number;
}

/**
 * Measured test coverage for the lens Health (`core/src/coverage.ts`): a Cobertura or OpenCover
 * file the user or the agent named, or the newest found under the solution directory (one per test project, merged),
 * laid onto the model's types and members. The server never runs the tests.
 *
 * `state`: `none` (no file: `reason` says why), `pending` (being read), `ready`, `failed` (`reason`, `message`).
 * `byType` holds every type of a file the report has lines of (a type without lines of code has zeros); a type that is
 * not in it is not measured, which is not 0 %. `staleTypes`: types with a file saved after the measurement (by
 * modification time): their numbers may be out of date. `members`: the members of the refactor list, so its rows can
 * say what was measured; every other member comes with `details`.
 */
export interface CoverageInfo {
  state: "none" | "pending" | "ready" | "failed";
  reason?: "no-solution" | "no-file" | "not-found" | "not-xml" | "network-path" | "too-large" | "unreadable" | "not-coverage" | "malformed" | "no-model";
  message?: string;
  /** The file the user or the agent named, as given; absent: the server looks under the solution directory. */
  named?: string;
  /** The files read, newest first (several: one per test project, merged). */
  files: CoverageFileInfo[];
  /** Further coverage files found but left out (older runs of the same test project). */
  olderFound?: number;
  /** When the analysis shown was made (ISO), for the age beside the coverage's age. */
  analyzedAt?: string;
  totals?: CoverageCounts;
  mapping?: CoverageMapping;
  byType?: Record<string, CoverageTuple>;
  staleTypes?: string[];
  /** Model files saved after the measurement. */
  staleFiles?: number;
  /**
   * Types with code of their own (methods), outside test projects and not generated, that the coverage file does not
   * have: not measured (their assembly was not loaded by a test run, or the file is of another state of the code).
   */
  notMeasured?: string[];
  members?: Record<string, CoverageTuple>;
}

/** Members a list of `MemberDetailFacts` names at most (`overriddenBy`, `implementedBy`). */
export const MEMBER_KIN_MAX = 12;

/** Who made a choice of the zoning: the user, or an agent with its name and its reason (words of the AI). */
export interface ZoningChoice {
  by: "user" | "agent";
  /** Name of the agent ("Claude", "Codex"); absent when it did not name itself. */
  agent?: string;
  /** Why, in a few words: the agent's reason, or the user's own note. */
  reason?: string;
  /** ISO time of the choice. */
  at: string;
}

/** The zoning of one type as the card shows it. */
export interface TypeZoning {
  /**
   * The form in force by the zoning: its key (`BUILDING_FORMS`, "post"). `overruled` when a fact of the model keeps
   * its own form (an interface stays a framework, a test a school; a role stated by the model beats the agent).
   */
  form?: ZoningChoice & { value: string; overruled?: boolean };
  /** Where in its district: "square", "normal" or "edge" (`ZONE_PLACES`). */
  place?: ZoningChoice & { value: string };
}

/**
 * Source text for the code panel. The server sends the whole span of the type in one file (with the lines above
 * it when the type starts near the top of the file), up to a limit, so the view can move between the members of
 * that file without asking again.
 */
export interface SourceText {
  path: string;
  /** Shiki language id, e.g. "csharp". */
  language: string;
  /** First line number of `text`. */
  startLine: number;
  text: string;
  /** Lines to highlight, inclusive: the requested member or line. */
  highlight?: { start: number; end: number };
  /** ID of the type the text belongs to (also when a member was asked for). */
  type?: string;
  /** Index into the files of the type, and how many files it has (partial classes have several). */
  file?: number;
  files?: number;
  /** ID of the member that was asked for. */
  member?: string;
  /** Line to bring into view. */
  focus?: number;
  /** Lines of the whole file; more than `text` holds if the span was cut at the limit. */
  totalLines?: number;
  /** Absolute path on this machine, for "open in the editor". Only the window gets it, it runs on the same machine. */
  fullPath?: string;
  /** The local window can request an editor or the editable whole file. */
  localTools?: true;
}

export type LocalEditor = "vscode" | "visualstudio";

export interface SourceDraft {
  path: string;
  text: string;
  revision: string;
}

/** A member found by `members.request`. */
export interface MemberHit {
  id: string;
  /** ID of the declaring type. */
  type: string;
  name: string;
  kind: MemberKind;
  /** The language's own word for the member as the provider wrote it (`function`, `constant`); absent from C#. */
  nativeKind?: string;
  access: Access;
  /** Index into the files of the type, `null` if unknown. */
  file: number | null;
  line: number;
}

/** A member related to another (`member.relations`): one that calls or uses it, or one it calls or uses. */
export interface MemberRelation extends MemberHit {
  /** Simple name of the declaring type, e.g. "InvoiceService". */
  owner: string;
  /** Kind of the relation: call, use (field or property), event. */
  edge: KnownEdgeKind;
  count: number;
  uncertain?: boolean;
  /** Why it is uncertain, as the provider names it (`edges[].uncertainReason`, e.g. `implementedOutside`). */
  uncertainReason?: string;
}

/**
 * The groups member relations are told apart by, in the order they are shown: calls, uses (a field or property, and
 * any other kind) and event subscriptions. "Calls 4" never counts a use.
 */
export const MEMBER_RELATION_GROUPS = ["call", "use", "event"] as const;
export type MemberRelationGroup = (typeof MEMBER_RELATION_GROUPS)[number];

/** The group of a member relation by its edge kind: any kind but call and event counts as a use. */
export function memberRelationGroup(edge: string): MemberRelationGroup {
  return edge === "call" ? "call" : edge === "event" ? "event" : "use";
}

/** How many relations of each group lie beyond the limit; a group without any is absent. */
export type MemberRelationsMore = Partial<Record<MemberRelationGroup, number>>;

/**
 * Who calls or uses a member, and what it calls or uses, most frequent first. The limit applies to each group of each
 * side (`MEMBER_RELATION_GROUPS`), so many uses never crowd out the calls. `known` is false when the model has no
 * relations between members (a provider without `memberEdges`); the lists are empty then.
 */
export interface MemberRelations {
  id: string;
  known: boolean;
  callers: MemberRelation[];
  callees: MemberRelation[];
  /** How many more there are beyond the limit, all groups together. */
  moreCallers: number;
  moreCallees: number;
  /** How many more there are beyond the limit, per group. */
  moreByGroup: { callers: MemberRelationsMore; callees: MemberRelationsMore };
}

/**
 * Cuts relations sorted most frequent first to at most `limit` per group, keeping their order, and counts the rest
 * per group. The server and the demo answer `member.relations.request` with it.
 */
export function limitMemberRelations(sorted: readonly MemberRelation[], limit: number): { shown: MemberRelation[]; more: number; byGroup: MemberRelationsMore } {
  const taken: Record<MemberRelationGroup, number> = { call: 0, use: 0, event: 0 };
  const shown: MemberRelation[] = [];
  const byGroup: MemberRelationsMore = {};
  let more = 0;
  for (const r of sorted) {
    const g = memberRelationGroup(r.edge);
    if (taken[g] < limit) {
      taken[g]++;
      shown.push(r);
    } else {
      byGroup[g] = (byGroup[g] ?? 0) + 1;
      more++;
    }
  }
  return { shown, more, byGroup };
}

/**
 * A named view of one solution: selection, lens, focus and what the camera frames. IDs only. The server
 * keeps the bookmarks of a solution in a file of its own; every view gets them with `bookmarks`.
 */
export interface Bookmark {
  /** 1 to 80 characters; unique per solution, compared without regard to case. */
  name: string;
  select: string[];
  lens: Lens;
  /** What the colours of the lens show (`scene.metric`); absent: the lens's default. Optional, added later. */
  metric?: LensMetric;
  /** The question of the lens Path (`scene.path`); absent: the one the selection implies. Optional, added later. */
  path?: PathMode;
  /** The view of the lens Health (`scene.healthView`); absent: the window's own choice. Optional, added later. */
  healthView?: HealthView;
  focus: Focus | null;
  /** What the camera frames: the selection, or the place in view when nothing is selected; [] = whole solution. */
  frame: string[];
  /** ISO time of saving, set by the server. */
  savedAt: string;
  /**
   * Shared in the repository (`.codecivitas/bookmarks.json` beside the solution), not the user's own: read-only in the
   * window, changed in the file. Absent for the user's own. Optional, added later.
   */
  fromRepository?: true;
}

export const BOOKMARK_NAME_MAX = 80;
export const BOOKMARKS_MAX = 200;

// ---------------------------------------------------------------------------------------------
// "What do I know already?": types the user marked as understood. Only the user sets a mark, in a window; there is no
// tool, scene field or tour field for it. The server keeps them per solution in a file of their own.

/** At most this many marks per solution; a further one is refused. */
export const UNDERSTOOD_MAX = 20_000;

/** One mark as the server judges it against the model shown (`understanding.ts`). */
export interface UnderstoodType {
  /** Type ID in the model shown. */
  id: string;
  state: UnderstandingState;
  /** Why it cannot be checked (`state: "unchecked"`). */
  why?: UncheckedReason;
  /** ISO time the user marked it. */
  at: string;
}

/**
 * The marks of the solution shown, all of them on every change and with every new analysis. `basis` names the analysis
 * the states were judged against: a window sends it back with a change, so a mark never lands on code that arrived
 * after the user pressed the button.
 */
export interface UnderstoodMessage {
  type: "understood";
  basis: number;
  types: UnderstoodType[];
  /** Marks whose type is not in this analysis (removed, renamed while nobody compared, another branch). They are kept. */
  missing: number;
  /** IDs whose last change of this server run can be taken back (`understood.undo`). */
  undo: string[];
  /** The file of the marks was written by a newer CodeCivitas: they are shown but cannot be changed here. */
  readOnly?: true;
  /** Only to the window that asked: its `understood.set` or `.undo` was done and saved. */
  done?: { id: string; action: "mark" | "remove" | "undo" };
}

// ---------------------------------------------------------------------------------------------
// Code notes and orders: the user decides, the agent writes, the city shows it.

/** The kinds of code notes CodeCivitas asks an agent to write. Their spelling comes from the model. */
export const NOTE_ORDER_KINDS = ["keep", "caution"] as const;
export type NoteOrderKind = (typeof NOTE_ORDER_KINDS)[number];
/** A reason is one sentence: who or what uses the code, or what to watch out for. */
export const NOTE_REASON_MAX = 200;

/**
 * Where an order stands. Done is what the city shows, not what the agent reports:
 * - `waiting`: made by the user, no agent has read it yet;
 * - `read`: an agent got it through `codecivitas_look`;
 * - `found`: the line is in the file (or gone from it, for `remove`), not yet analysed;
 * - `confirmed`: the analysis of a newer model shows it;
 * - `notSeen`: nothing in the file after the waiting time; the user may withdraw it.
 */
export type OrderState = "waiting" | "read" | "found" | "confirmed" | "notSeen";

/** An order of the user to the agent: add a code note above a declaration, or remove one that is no longer needed. */
export interface CodeOrder {
  /** Counts up per solution. */
  id: number;
  action: "add" | "remove";
  kind: NoteOrderKind;
  /** Type or member ID. */
  target: string;
  /** Qualified name of the type, `Type.Member` for a member. */
  name: string;
  /** Path of the file, relative to the solution, as in the model. */
  file: string;
  /** Line of the declaration in the model the order was made from. */
  line: number;
  reason: string;
  /** The exact line to add or remove, without indentation. */
  comment: string;
  state: OrderState;
  /** ISO times, set by the server. */
  createdAt: string;
  changedAt: string;
}

/**
 * A decision kept by the server instead of in the code: for code that cannot be changed. It is
 * for this user only and hangs on the ID, so a rename loses it.
 */
export interface LocalNote {
  target: string;
  name: string;
  kind: NoteOrderKind;
  reason: string;
  savedAt: string;
}

/** A `keep` note on code that is used again: the note may go. */
export interface NoteNotNeeded {
  target: string;
  name: string;
  text?: string;
}

/** What the view needs to offer, show and follow code notes. */
export interface OrdersInfo {
  orders: CodeOrder[];
  localNotes: LocalNote[];
  /**
   * Per kind the example line of the model's analyser, with `<reason>` where the reason goes. Empty when the model
   * names no spelling: then the view offers only local notes.
   */
  spelling: Partial<Record<NoteOrderKind, string>>;
  notNeeded: NoteNotNeeded[];
}

/** What the user means to do later with a building on the to-do list. */
export const TODO_KINDS = ["refactor", "review", "test", "later"] as const;
export type TodoKind = (typeof TODO_KINDS)[number];
/** Length of the text of a to-do in characters. */
export const TODO_TEXT_MAX = 300;

/**
 * One entry of the to-do list of the user: a type remembered for later, with what to do and an optional text. The
 * server keeps the list per solution, outside the code; only the user sees it, and the agent through `look`.
 */
export interface TodoItem {
  id: number;
  /** Type ID. An entry whose type is gone after a new analysis stays, and says so. */
  target: string;
  /** Full name of the type when the entry was made, to recognise it when it is gone. */
  name: string;
  kind: TodoKind;
  /** May be empty: the kind alone says enough. */
  text: string;
  done: boolean;
  createdAt: string;
  changedAt: string;
}

/**
 * Where the zoning plan comes from (`ModelStatus.zoningOrigin`). A repository may bring one in `.codecivitas/zoning.json`
 * beside the solution; the CodeCivitas home keeps the user's own, which wins once it is there. `zoning.origin` adopts
 * the repository's plan (the own one is set aside in the home) or brings the set-aside plan back.
 */
/** Own plans the home keeps set aside per solution (`ZoningOrigin.setAside` and `earlier`); the oldest goes. */
export const ZONING_SET_ASIDE_MAX = 5;

export interface ZoningOrigin {
  /**
   * "repository": the city is laid out with the plan the repository brings, and the home has none of its own (a clone,
   * or after an adoption); the first change of the user or an agent makes it the user's own. "own": the user's plan in
   * the home.
   */
  plan: "repository" | "own";
  /** The repository brings a plan the server uses: its number of entries. Absent when it brings none or one left aside. */
  repositoryEntries?: number;
  /**
   * The repository's plan differs from the one the city follows: with "own", from the own one; with "repository", the
   * repository's file changed since the city took its plan (then `repositoryEntries` counts the file's entries). Compared by what decides the city: per target its
   * kind and, for the user and for agents, the form, place, ring and "keep the rule"; reasons, times and agent names do not
   * count, nor entries of types the comparison of two analyses saw go. The window offers to adopt it.
   */
  differs?: true;
  /** The own plan the last adoption set aside, while the home keeps it: when (ISO) and how many entries it holds. */
  setAside?: { at: string; entries: number };
  /**
   * The own plans set aside before `setAside`, newest first: the home keeps the last `ZONING_SET_ASIDE_MAX` (5) in all,
   * and the oldest goes. `zoning.origin` with `back` and `at` brings one of them back. Absent while there is one or none.
   */
  earlier?: { at: string; entries: number }[];
  /**
   * The repository's plan changed on disk while the solution was open (a pull, another branch) and decides the city
   * otherwise than the plan it follows now: when (ISO) the server noticed it. The window asks whether to apply it; the
   * change is never applied on its own. `zoning.origin` with `adopt` applies it, with `later` the question goes until
   * the file changes again. Absent from older servers.
   */
  repositoryChanged?: string;
  /**
   * When a window of this server last adopted the repository's plan or brought the set-aside one back (ISO): the steps
   * of the build mode taken before cannot be undone any more. Absent while nobody did.
   */
  switchedAt?: string;
}

/**
 * The zoning of one type or district as the build mode reads it: both layers as they are stored, so the window
 * can show what is in force, offer "back to the suggestion" and undo a change exactly.
 */
export interface ZoningInfo {
  /** Type ID or district ID (`~…`). */
  id: string;
  kind: TypeKind | "district";
  /** What the user chose. Absent when the user chose nothing. */
  user?: ZoningUserLayer;
  /** What an agent suggested; `keep` says it looked and the form of the rules stays. Words of the AI. */
  agent?: ZoningUserLayer & { keep?: boolean; agent?: string };
  /**
   * Why no form can be chosen for this type: its kind or its test project decides ("an interface stays a framework").
   * Absent when a form can be chosen, and for districts.
   */
  fixed?: string;
  /** Key of the form the rules give the type (`BUILDING_FORMS`), for the palette. Types only. */
  rule?: string;
}

/** One layer of a zoning entry: a form and a place for a type, a ring for a district, and an optional reason. */
export interface ZoningUserLayer {
  form?: string;
  place?: "square" | "normal" | "edge";
  ring?: "core" | "middle" | "edge";
  reason?: string;
}

/**
 * A change of the user's own layer from the build mode: the fields given are set, those in `clear` taken away. IDs
 * only. `reason` replaces the reason of the layer; left out, a change of a field drops it.
 */
export interface ZoningUserChange {
  target: string;
  form?: string;
  place?: "square" | "normal" | "edge";
  ring?: "core" | "middle" | "edge";
  reason?: string;
  clear?: ("form" | "place" | "ring")[];
}

/**
 * The agents' layer of one zoning entry as an earlier answer named it (`ZoningInfo.agent`), for undo and redo of a
 * reset that took the suggestions too (`zoning.set` with `restore` and `agents`). Without `layer` the target has no
 * suggestion afterwards.
 */
export interface ZoningAgentRestore {
  target: string;
  layer?: ZoningUserLayer & { keep?: boolean; agent?: string };
}

/** A building that moved to a free lot (`lots.move`): corners in world metres, as `lot` in the city package. */
export interface MovedLot {
  id: string;
  x: number;
  z: number;
  /** The corner of the lot it left: undo moves it back there. */
  from: { x: number; z: number };
}

/** A square in world metres. */
export interface LotRect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/**
 * Where a building could move in its district (`lots.free`; `freeLots` in `layout/plan.ts`). `lots` are free
 * squares of its footprint on the building field of its district, each keeping the street to every building and to
 * each other: brownfields first, then free land by distance. The city package carries only the brownfields; the rest
 * of the building field is known to the plan, so the server answers.
 */
export interface FreeLotsInfo {
  /** The building asked about. */
  id: string;
  district: string;
  /** The building field of the district: where a building of it may stand. */
  field: LotRect;
  /** The building's own lot. */
  lot: LotRect;
  lots: (LotRect & { brownfield: boolean })[];
  /** More free lots than listed. */
  more: boolean;
}

/** At most this many pairs travel in `city.follow`. */
export const CITY_FOLLOW_MAX = 5000;

/** States of a proposal as the server keeps it: see `ProposalEntry.state`. */
export const PROPOSAL_STATES = ["draft", "ordered", "accepted", "deviates", "withdrawn"] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

/**
 * One proposal as the window lists it: a planned change to the code, as data. `draft` waits for the
 * user (made by a click, or suggested by an agent); `ordered` is the user's click, the agent reads the order with
 * `look`; `accepted` or `deviates` after a newer analysis; `withdrawn` before that. Only the user orders.
 * Titles, reasons and names are data; the window shows them as text only.
 */
export interface ProposalEntry {
  id: number;
  title: string;
  reason?: string;
  origin: ProposalOrigin;
  /** The agent that suggested it, when it named itself. */
  agent?: string;
  state: ProposalState;
  /** ISO times. */
  createdAt: string;
  changedAt: string;
  steps: ProposalStep[];
  /**
   * The preview per step as the user saw it (`previewProposal`), without the scope of the acceptance: facts and
   * estimates (`estimate`, `notices`) apart. Sentences come from `proposalStepSentence`.
   */
  preview: StepPreview[];
  /** One line for the whole proposal (`proposalSummary`). */
  summary: string;
  /** What the preview assumes, one sentence each ("estimate from the model"). */
  assumptions: string[];
  /** Where the chain of a removal comes from. */
  basis: "analysis" | "approximation";
  /** Warnings of the check, as sentences (`proposalProblemText`). */
  warnings: string[];
  /** `warnings` as keys and values, in the same order (for a window in another language). */
  warningNotes?: { step?: number; note?: ProposalNotice }[];
  /** False when the preview was made on an earlier analysis than the one shown: `proposal.refresh` previews it again. */
  current: boolean;
  /** Errors on the model now shown (a target is gone): it cannot be ordered so. */
  stale?: string[];
  /** `stale` as codes and steps, in the same order. */
  staleProblems?: { code: ProposalProblemCode; step?: number }[];
  /** For an order: when the user sent it, whether an agent read it (`look`), how often it was sent. */
  order?: { at: string; read: boolean; sent: number };
  /**
   * The last acceptance: verdict and short English sentences, the verdict first. `notes`: the sentences as keys and
   * values, in the same order (absent in acceptances made before).
   */
  acceptance?: { at: string; verdict: "asPlanned" | "deviates" | "notStarted" | "notChecked"; sentences: string[]; notes?: SentenceNote[] };
  /**
   * What the layout after the steps grows or moves around the lots of its moves and splits (`ProposalPreview.ground`):
   * present when a lot carries `estimate`. Absent from older servers.
   */
  ground?: PreviewGroundChange;
  /**
   * Present (always `true`) while the server lays out the city after the steps for this proposal (in a worker thread,
   * a second or two at 100,000 types): the lots of its moves and splits (`lot`, also where none is given yet) and
   * `ground` follow in a later `proposals` message, marked `settled`, and replace the provisional ones once. Absent
   * when the lots are settled, when none will come (no worker, it failed) or from older servers.
   */
  placing?: true;
}

/** A proposal from the window: the server sets `schema` and `origin: "user"`. */
export interface ProposalInput {
  title: string;
  reason?: string;
  steps: ProposalStep[];
}

// ---------------------------------------------------------------------------------------------
// Server → view

export type ServerMessage =
  | {
      type: "hello";
      protocol: typeof PROTOCOL;
      serverVersion: string;
      viewId: string;
      generation: number;
      /** Display name of the agent connected over MCP ("Claude", "OpenCode", "Codex"); absent when unknown or none. */
      agent?: string;
      /**
       * True when the server sends `agent.activity` on every tool call of the agent: the view then takes the
       * signal for "working" instead of its own rule about scenes. Absent from older servers.
       */
      activity?: boolean;
      /**
       * Whether the server answers `files.request`: true when it sends `files` (or an `error`)
       * for every request, false when it never does. The view by folders then waits for the answer, or falls back to
       * namespaces without asking. Absent from older servers: the view asks and waits a time that grows with the city.
       */
      files?: boolean;
    }
  /**
   * The agent connected over MCP changed: its display name, or null when it went or is not known. Sent to every
   * open view at once, so the aircraft lands or takes off without a new `hello`.
   */
  | { type: "agent"; agent: string | null }
  /**
   * The agent called a tool, reading or writing: a short sign of work. Bundled: at most about one per second,
   * the last call of a burst always sends one.
   */
  | { type: "agent.activity" }
  /**
   * Answer to `zoning.get`, `zoning.set`, `zoning.reset` and `lots.swap`. `entries` is the zoning of the
   * targets as it is now; `before` as it was, for undo (absent for `zoning.get`). `swapped` names the two buildings
   * that traded lots. The city follows as a `city` message.
   *
   * Also the answer to `lots.move`: `moved` names the building, the corner of its new lot and of the lot it left
   * (world metres), so undo is `lots.move` back to `from`. A move onto a building of the same footprint is a swap and
   * answers with `swapped` instead.
   */
  | { type: "zoning"; requestId: string; entries: ZoningInfo[]; before?: ZoningInfo[]; swapped?: [string, string]; moved?: MovedLot }
  /** Answer to `lots.free`: where a building could move in its district. */
  | { type: "lots"; requestId: string; free: FreeLotsInfo }
  /**
   * Answer to `zoning.origin`: the plan was switched. `entries`: the entries of the plan the city follows now. The city
   * comes a moment later as a `city` message; every view gets the new `ModelStatus.zoningOrigin`. With `later` nothing
   * was switched: the question about a changed plan of the repository is gone.
   */
  | { type: "zoning.switched"; requestId: string; action: "adopt" | "back" | "later"; entries: number; origin: ZoningOrigin }
  /**
   * Answer to `share`: the file of the repository was written (`changed`), or it held these bytes already. `file`: as the
   * user finds it (`ShareFiles`). `count`: the bookmarks, or the entries of the zoning, the file holds now.
   * `pathsLeftOut`: own bookmarks, entries or texts (reasons, agent names) left out because they named an absolute path
   * of this machine; `unreadable`: those a clone would not read; `lost` (zoning): entries of types gone from the code.
   * Never added to Git or committed: the user does that. Refused with `error`, code `share-refused` and a reason
   * `share-*`, or code `no-solution`.
   */
  | {
      type: "shared";
      requestId: string;
      what: ShareWhat;
      file: string;
      changed: boolean;
      count: number;
      pathsLeftOut: number;
      unreadable: number;
      lost?: number;
    }
  | { type: "model.status"; status: ModelStatus }
  /**
   * `follow`: IDs of the previous city and the IDs they have in this one, for a new analysis in which types,
   * districts or projects were renamed or moved: sure matches of types, districts that followed most of their types,
   * matched projects. The view moves its selection, open code, history and steps of the build mode along; an ID that
   * is neither listed nor in the new city is gone and leaves the selection. Absent when nothing was renamed; at most
   * `CITY_FOLLOW_MAX` pairs, the IDs the views show first.
   */
  | { type: "city"; city: EncodedCityPackage; follow?: [string, string][] }
  /**
   * `panel` stands beside the scene, not in it: a panel the sender would like open with it. The view opens it when
   * it applies the scene; with a suggestion it opens when the user accepts.
   * `tour`: with origin "tour", the tour and the station (0-based) this scene belongs to. The view applies it at
   * once, starts the station's text when the camera has arrived, and sends `tour.control` with `auto` when it is done.
   */
  | { type: "scene"; seq: number; scene: Scene; origin: "llm" | "tour" | "server"; timeoutMs: number; panel?: PanelId; tour?: { id: number; index: number } }
  /**
   * The tour running now: stations with text and evidence, the current station and the state. After
   * `hello` and on every change: a step, a pause, stations the agent added, a question, a new model (outdated
   * stations). `null` when no tour was started. The scene of a station follows as `scene` with origin "tour".
   */
  | { type: "tour"; tour: TourInfo | null }
  /**
   * The curated tours in `.codecivitas/tours/` of the open solution (read and checked), after `hello` and on change.
   * `broken`: the files there that cannot play, with the reason; absent when there are none and from older servers.
   * `builtins`: tours CodeCivitas makes from the model shown when they start (`REPAIR_TOUR_NAME`),
   * started like a saved one by their `name`; listed only when they can be made. Absent: none, or an older server.
   */
  | { type: "tours"; tours: TourFileInfo[]; broken?: TourFileBroken[]; builtins?: TourFileInfo[] }
  /**
   * The answer to `tour.save` of this window: the file the tour was written to (name without `.tour.json`) and
   * the origin it was saved with. The `tour` and `tours` messages to every view follow.
   */
  | { type: "tour.saved"; requestId?: string; file: string; origin: TourOrigin }
  | { type: "views.lead"; viewId: string; generation: number }
  | { type: "arcs"; requestId: string; arcs: Arc[]; truncated: boolean; groups?: ArcGroup[] }
  | { type: "details"; requestId: string; details: TypeDetails }
  | { type: "source"; requestId: string; source: SourceText }
  | { type: "source.draft"; requestId: string; draft: SourceDraft }
  | { type: "source.saved" | "source.opened"; requestId: string }
  /**
   * The changed lines of that text (idea 3: the diff in the review tour), after `source` and with its `requestId`, to a
   * request with `changes`. A message of its own, so the text never waits for Git; none without Git to compare with.
   */
  | { type: "source.changes"; requestId: string; changes: SourceChanges }
  | { type: "members"; requestId: string; query: string; hits: MemberHit[]; more: boolean }
  /**
   * Answer to `files.request`: the solution as folders and files, each type under every file it is
   * declared in (`file-tree.ts`). Made from the model the city of this view was built from; a view asks again after a
   * new `city`. A type row names its model ID, the building's ID; its members come with `details.request`.
   */
  | { type: "files"; requestId: string; tree: FileTree }
  | { type: "member.relations"; requestId: string; relations: MemberRelations }
  /** All bookmarks of the open solution, after `hello` and whenever they change; [] without a solution. */
  | { type: "bookmarks"; bookmarks: Bookmark[] }
  /** Orders, local notes and the spelling of code notes for the open solution, after `hello` and whenever they change. */
  | ({ type: "orders" } & OrdersInfo)
  /** The to-do list of the open solution, after `hello` and whenever it changes; [] without a solution. */
  | { type: "todos"; todos: TodoItem[] }
  // After `hello`, with every new analysis and after every change of a mark.
  | UnderstoodMessage
  /**
   * The proposals of the open solution, after `hello` and whenever they change; [] without a solution. The
   * answer to a `proposal.*` request goes to the window that asked with its `requestId` and the `id` of the proposal it
   * made or changed; the other windows get the same list without them.
   */
  | { type: "proposals"; proposals: ProposalEntry[]; requestId?: string; id?: number }
  /**
   * The changes since the previous analysis per building (lens "changes", `CityChanges`): after `hello` when a model is
   * shown, and with every new analysis. `null` when there is nothing to compare with; then `pending: true` says the
   * server is still comparing (about a second after the city) and another `changes` follows. A re-layout of the same
   * analysis sends none: the IDs stay. Absent from older servers; a view must work without it.
   */
  | { type: "changes"; changes: CityChanges | null; pending?: true }
  /**
   * Buildings under construction: types whose files changed since the last commit, from the file system and Git,
   * not from the analysis (`construction.ts`). The whole state every time, after `hello` once a model is shown (after
   * the city), on every change of a source file and with every new model. `null`: the sources are not followed (no
   * solution directory). Absent from older servers; a view must work without it.
   */
  | { type: "construction"; construction: ConstructionInfo | null }
  /**
   * Signs in the code per type: `[Obsolete]` and task comments on a type or its members, for the
   * small marks on the signs of the buildings. After the city, with every new model; only types that carry any, an
   * empty list when none does. Absent from older servers; a view must work without it.
   */
  | { type: "codeSigns"; signs: CodeSignsOfType[] }
  /**
   * The history of the sources for the lens Hotspots (`lens-hotspots.ts`): per building how often its files changed
   * in the window before the last commit, by how many authors (a count, never names) and when last, read from Git by the
   * server. Per node in the order of the city it follows; a `city` message makes it stale until the next `churn`. After
   * `hello` once known (after the city), when the reading starts (`info.state` "pending"), when it is done, after every
   * new commit and with every new city. `null`: the sources are not followed. Absent from older servers.
   */
  | { type: "churn"; churn: EncodedCityChurn | null }
  /**
   * The city chronicle (`chronicle.ts`): what changed since the user's last visit of the solution, the visits before
   * and the report per building for the lens Changes. After `hello` once the server knows the visit (after the city),
   * when it starts the report of a new analysis (`pending`), when the report is made and when a visit begins after a
   * long pause. `null` without a solution. Absent from older servers; a view must work without it.
   */
  | { type: "chronicle"; chronicle: ChronicleInfo | null }
  /**
   * The answer to `resurvey` and `resurveyUndo`, to the window that asked, after the new city went
   * out (`city`) and with the status (`ModelStatus.resurvey`) that every window gets. `moved` 0: nothing moved, and
   * there is nothing to undo.
   */
  | { type: "resurveyed"; requestId?: string; resurvey: ResurveyInfo }
  /**
   * The answer to `reanalyze`, to the window that asked, when the analysis cannot start at once: kept, it starts when
   * the running analysis ends (`after: "analysis"`) or once the city being built is shown (`"city"`). `message` says
   * so in English. Absent from older servers, which refuse with `error` code `busy` instead.
   */
  | { type: "reanalyze.queued"; requestId?: string; after: "analysis" | "city"; message: string }
  /**
   * The lens data of the model shown, the answer to `codeFacts.request`. `facts` is null without a
   * model. Older servers drop the request; a view must work without it (the lenses Domain, Security and Health then
   * say that the server does not send their data).
   */
  | { type: "codeFacts"; requestId: string; facts: CodeFacts | null }
  /** The answer to `domainRules.preview` and `domainRules.write`, to the view that asked. */
  | { type: "domainRules"; requestId: string; answer: DomainRulesAnswer }
  /** The answer to `layerRules.preview` and `layerRules.write`, to the view that asked. */
  | { type: "layerRules"; requestId: string; answer: LayerRulesAnswer }
  /**
   * The runtime calls of the provider (`live.ts`): what can be asked, what runs, and what came last.
   * The whole state, after `hello` and with every change; `null` without an open solution. Absent from older servers;
   * a view must work without it.
   */
  | { type: "live"; live: LiveInfo | null }
  /** The answer to a `live.*` request, to the view that asked. */
  | { type: "live.answer"; requestId: string; answer: LiveAnswerInfo }
  /**
   * Measured test coverage (`CoverageInfo`): after `hello` and every city once known, whenever the
   * file changes, another is named or found, and after `coverage.use`. `null`: no model. Absent from older servers.
   */
  | { type: "coverage"; coverage: CoverageInfo | null }
  /**
   * The agent's trail: after `hello`, whenever it changes (at most 4 a second) and when a footprint
   * ages into another stage. `trail: null`: no solution shown; `setup` is present while one is. Absent from older
   * servers; a view must work without it.
   */
  | { type: "trail"; trail: TrailWire | null; setup?: TrailSetupWire }
  /**
   * The agent's timeline: after `hello`, whenever it changes (at most 4 a second), also when a call stops running (its
   * process ended, or it ran longer than a call is shown running). `null`: no solution shown. Absent from older
   * servers; a view must work without it. `trail` stays as it is.
   */
  | { type: "timeline"; timeline: TimelineWire | null }
  /**
   * A refusal or failure. `code` is its kind (`no-model`, `bad-tour` …), `message` an English sentence for people.
   * `reason` and `values` (absent from older servers, optional for every sender): which sentence
   * `message` is (one of `ERROR_REASONS`) and the parts that vary in it, so a view says it in its own language. A
   * view shows `message` when it does not know the reason or a value it needs; `code` keeps its meaning.
   */
  | { type: "error"; requestId?: string; code: string; message: string; candidates?: string[]; reason?: string; values?: ErrorValues };

/** The parts of an error's sentence that vary (a name, a number), by the placeholder a view puts them in. */
export type ErrorValues = Record<string, string | number>;

/**
 * Which sentence an `error` says (`reason`), for the refusals a person can meet in the window: bookmarks, notes,
 * the to-do list, tours, the origin of the zoning. Stable: a reason keeps its sentence and its values; a new sentence gets a new reason. Values
 * by reason: `bookmark-invalid` nameMax, symbolsMax; `bookmark-limit`, `note-reason-long`, `note-limit`,
 * `todo-full` max; `bookmark-shared`, `tour-name-taken` name; `todo-unknown` id; `tour-no-station` station (from 1), total;
 * `tour-unknown` name, and saved (the saved tours, as a list) when there are any; `tour-disk-changed`,
 * `tour-disk-removed` file; `zoning-no-repository-plan`, `zoning-nothing-set-aside` none; `share-no-folder` none;
 * `share-nothing`, `share-none-fits`, `share-too-large` what ("bookmarks" or "zoning"); `share-unusable` file (as the
 * user finds it); `share-unreadable` file and count; `share-not-written` file.
 */
export const ERROR_REASONS = [
  "bookmark-invalid",
  "bookmark-limit",
  "bookmark-no-solution",
  "bookmark-shared",
  "note-no-target",
  "note-no-spelling",
  "note-reason-empty",
  "note-reason-long",
  "note-limit",
  "note-no-solution",
  "todo-not-type",
  "todo-no-model",
  "todo-unknown",
  "todo-full",
  "todo-no-solution",
  "tour-not-running",
  "tour-question-empty",
  "tour-edit-none",
  "tour-save-none",
  "tour-save-no-folder",
  "tour-list-no-folder",
  "tour-name-empty",
  "tour-no-file",
  "tour-no-stations",
  "tour-name-taken",
  "tour-no-station",
  "tour-unknown",
  "tour-disk-changed",
  "tour-disk-removed",
  "zoning-no-repository-plan",
  "zoning-nothing-set-aside",
  "share-no-folder",
  "share-nothing",
  "share-unusable",
  "share-unreadable",
  "share-none-fits",
  "share-too-large",
  "share-not-written",
] as const;
export type ErrorReason = (typeof ERROR_REASONS)[number];

// ---------------------------------------------------------------------------------------------
// View → server

export interface ViewCapabilities {
  host: "window" | "widget";
  webgl: boolean;
  /** Can the view call server tools directly (widget hosts that allow `tools/call`)? */
  toolCalls: boolean;
  speech: boolean;
  /**
   * The lenses the view draws. Absent: `PREVIEW_LENSES`. The server tells the agent when a scene asks for a lens the
   * leading view does not draw (its data is still in `look`).
   */
  lenses?: Lens[];
  /**
   * The view plays tours: a tour bar that starts a station's text and steps on by itself (`tour.control` with
   * `auto`). Absent: true for a window, false for a widget. While the leading view plays tours, the server takes the
   * step of a following view only when the leading one has not stepped on a while later (`FOLLOWER_STEP_MS`).
   */
  tours?: boolean;
  /**
   * The view offers "Survey anew" and its undo (`resurvey`, `resurveyUndo`). Absent: false; `look`
   * then tells the agent that the window does not offer it yet.
   */
  resurvey?: boolean;
}

export type ViewMessage =
  /**
   * `resumeViewId`: the `viewId` of this view's previous connection when it connects again after a drop (not after a
   * reload). The server then continues that view: a tour station it was playing is not sent again (its text would
   * start over), and a view that did not lead does not take the lead. An ID the server does not know is a new view.
   */
  | { type: "hello"; protocol: typeof PROTOCOL; capabilities: ViewCapabilities; resumeViewId?: string }
  | { type: "scene.ack"; seq: number; report: ViewReport }
  | { type: "state"; state: ViewState }
  | { type: "arcs.request"; requestId: string; query: ArcQuery }
  | { type: "details.request"; requestId: string; id: string }
  /** `id` is a type or member ID; `file` picks one file of a partial type (default: the member's, else the first). */
  | {
      type: "source.request";
      requestId: string;
      id: string;
      line?: number;
      file?: number;
      /** Also send `source.changes`. Only on request, so a client that shows no marks costs no Git call. */
      changes?: true;
    }
  /** Local browser window actions, addressed by type and file index in the current model. */
  | ({ requestId: string; id: string; file: number } & (
      | { type: "source.edit" }
      | { type: "source.save"; revision: string; text: string }
      | { type: "source.openEditor"; editor: LocalEditor; line: number }
    ))
  /** Members by name: "Issue", "InvoiceService.Issue". At most `limit` hits (default 20). */
  | { type: "members.request"; requestId: string; query: string; limit?: number }
  /** The solution as folders and files; answered with `files`. */
  | { type: "files.request"; requestId: string }
  /** Callers and callees of a member, at most `limit` of each (default 30, at most 200). */
  | { type: "member.relations.request"; requestId: string; id: string; limit?: number }
  /** Saves a bookmark; one of the same name is replaced. `replaces` renames: that one is removed. */
  | { type: "bookmark.save"; bookmark: Omit<Bookmark, "savedAt">; replaces?: string }
  | { type: "bookmark.delete"; name: string }
  /** Makes an order for the agent. `remove` asks to delete a note that is no longer needed. */
  | { type: "order.create"; order: { action: "add" | "remove"; kind: NoteOrderKind; target: string; reason: string } }
  | { type: "order.withdraw"; id: number }
  /** Keeps a local note; one of the same target and kind is replaced. */
  | { type: "note.save"; note: { target: string; kind: NoteOrderKind; reason: string } }
  | { type: "note.delete"; target: string; kind: NoteOrderKind }
  /** Puts a type on the to-do list, or with `id` changes kind and text of an entry. */
  | { type: "todo.save"; todo: { id?: number; target: string; kind: TodoKind; text: string } }
  /** Ticks an entry off, or takes the tick back. */
  | { type: "todo.done"; id: number; done: boolean }
  | { type: "todo.delete"; id: number }
  // The user marks a type as understood or takes the mark away (`on`), or takes the last such change back. Accepted
  // only from a window in a browser (the socket names its own origin): no agent path sends them.
  | { type: "understood.set"; id: string; on: boolean; basis: number }
  | { type: "understood.undo"; id: string }
  /** The zoning of one type or district for the build mode; answered with `zoning`. */
  | { type: "zoning.get"; requestId: string; id: string }
  /**
   * Changes of the user's layer from the build mode, all or none: one bad change and nothing is written (`error`
   * with the requestId). `restore` puts back a state the answer of an earlier change named (undo, redo): a form the
   * kind decides is then let through, as it was stored.
   */
  | {
      type: "zoning.set";
      requestId: string;
      changes: ZoningUserChange[];
      restore?: boolean;
      /**
       * With `restore` only: the agents' layers of these targets as an earlier answer named them, put back in the same
       * step (undo and redo of a reset that took the suggestions too). `changes` may then be empty.
       */
      agents?: ZoningAgentRestore[];
    }
  /**
   * Takes away everything the user set in the zoning ("reset to rules"); the suggestions of agents stay. With
   * `agent: true` the suggestions of agents go too, and the rules decide everywhere. Only entries of types and
   * districts the model has; the answer names both layers before, so undo brings both back.
   */
  | { type: "zoning.reset"; requestId: string; agent?: true }
  /**
   * Two buildings of the same footprint in the same district trade lots in the city plan. Across a district
   * border it is refused: that moves a class to another namespace, a work order for the agent. A building
   * the zoning puts at the square or the edge is set to normal in the same step (the user's layer), so it stays where
   * the swap puts it; the answer names it in `before` and `entries`. `restore` (undo, redo) instead puts the user's
   * layer of these targets back as an earlier answer named it, in the same step, and sets nothing to normal.
   */
  | { type: "lots.swap"; requestId: string; a: string; b: string; restore?: ZoningUserChange[] }
  /**
   * Moves a building to a lot of its own district: `x`, `z` the corner of the new lot in world metres (as `lot`
   * in the city package); the footprint stays. Onto a building of the same footprint it is `lots.swap`. Answered with
   * `zoning` (`moved` or `swapped`); refused with `error` and code `other-district` (the lot lies in another district:
   * a proposal for the agent) or `bad-move` (outside the building field, too close to another building, another
   * footprint there). A building the zoning puts at the square or the edge is set to normal in the same step, as with
   * `lots.swap`; `restore` as there.
   */
  | { type: "lots.move"; requestId: string; id: string; x: number; z: number; restore?: ZoningUserChange[] }
  /** Where a building could move in its district: answered with `lots`, refused with `error` and `bad-move`. */
  | { type: "lots.free"; requestId: string; id: string }
  /**
   * The origin of the zoning plan (`ZoningOrigin`). `adopt`: the city follows the plan the repository brings; the user's
   * own plan is set aside in the home (replacing one set aside before), and the first change makes the plan the user's
   * again. `back`: the set-aside plan is the user's own again; an own plan made since is set aside in its place.
   * Answered with `zoning.switched`; refused with `error`, code `bad-zoning` and reason `zoning-no-repository-plan`
   * (the repository brings no usable plan, or the city follows it already) or `zoning-nothing-set-aside`, or code
   * `no-model`. `back` with `at` (`ZoningOrigin.setAside.at` or one of `earlier`) brings that plan back; without it,
   * the newest. `adopt` also applies a changed plan of the repository while the city follows the repository's
   * (`ZoningOrigin.repositoryChanged`); `later` drops that question until the file changes again.
   */
  | { type: "zoning.origin"; requestId: string; action: "adopt" | "back" | "later"; at?: string }
  /**
   * "Share with the team": writes the user's own bookmarks (`bookmarks`) or zoning (`zoning`) into the repository's file
   * beside the solution (`ModelStatus.shareFiles`), with the checks of `codecivitas bookmarks export` and
   * `codecivitas zoning export`. Only the file: nothing is added to Git or committed. Answered with `shared`.
   */
  | { type: "share"; requestId: string; what: ShareWhat }
  /**
   * Proposals from the window. `create` makes a draft of the user (checked and previewed by the server);
   * `order` is the user's click that turns a draft into an order for the agent (or sends an open order again); only the
   * window orders, never an agent. `withdraw` takes a draft or an order back, `remove` clears one from the list,
   * `refresh` previews the drafts again on the model now shown. Answered with `proposals`; a refusal is `error`
   * with the requestId and code `bad-proposal` (or `no-solution`, `no-model`).
   */
  | { type: "proposal.create"; requestId: string; proposal: ProposalInput }
  | { type: "proposal.order"; requestId: string; id: number }
  | { type: "proposal.withdraw"; requestId: string; id: number }
  | { type: "proposal.remove"; requestId: string; id: number }
  | { type: "proposal.refresh"; requestId: string }
  /**
   * The tour bar. `at`: the station the view shows, so a step that crossed another one is not taken twice.
   * `auto`: the view's own step when a station's text is done; taken only while the tour plays at `at`. `index` for
   * `go` (0-based), `file` for `start` (a name from `tours`). Answered with `tour`; a refusal is `error` with code
   * `no-tour` or `bad-tour` (and the requestId when one was given). A tour control is no user input: it does not
   * pause the tour and does not count for the priority of the human.
   */
  | { type: "tour.control"; action: TourAction; at?: number; index?: number; auto?: true; file?: string; requestId?: string }
  /** A question of the user at the current station: the tour pauses, `look` gives it to the agent. */
  | { type: "tour.question"; text: string; at?: number; requestId?: string }
  /**
   * The user edits the current tour in the window (`TourEdit`): a station's text or title, its scene ("use this
   * view"), a new station, the order, the title and level of the tour; `open` makes a saved tour the current one to edit
   * it, `show` shows a station without playing it. An edit pauses a tour that plays (`pausedBy` "user") and is answered
   * with `tour` to every view (`edited` "unsaved"); a refusal is `error` with code `no-tour` or `bad-tour` (and the
   * requestId when one was given). Only a window sends it; the agent edits with `codecivitas_tour`.
   */
  | { type: "tour.edit"; edit: TourEdit; requestId?: string }
  /**
   * The user saves the current tour. `name` absent: to the file it came from or was saved as (replacing that
   * file); given: as a new file `tourFileName(name)`, never replacing another one. `reviewed`: the user marks the
   * wording as checked by a person (origin "reviewed", `author` the name the user gave, else "user"); only this message
   * sets "reviewed", never the agent. Detours of the agent are left out, type IDs become qualified names. Answered with
   * `tour.saved`, then `tour` and `tours`; a refusal is `error` with `no-tour`, `bad-tour` (a name taken, no name and no
   * file) or `no-solution` (no solution folder known).
   * The tour's own file changed on disk since it was read or saved here (`TourInfo.fileChanged`): refused with
   * `bad-tour` unless `overwrite` is true (an older server ignores the field).
   */
  | { type: "tour.save"; name?: string; reviewed: boolean; author?: string; overwrite?: boolean; requestId?: string }
  /**
   * The user asks for a new analysis now (the window's "Analyse again"). On way 2 the server starts
   * one; the answer is the next `model.status` with `freshness.running`. While an analysis runs already (it is never
   * stacked and not restarted) or a model is still being loaded or built, the ask is kept and the answer is
   * `reanalyze.queued`: one more analysis starts when that ends. Refused with `error`: code `no-provider` on way 1
   * (only the agent can analyse; the message says so), code `busy` while the server closes. Older servers refuse
   * with `busy` where newer ones answer `reanalyze.queued`.
   */
  | { type: "reanalyze"; requestId?: string }
  /**
   * The start check: "Later" closes the prompt for this start in every window (`StartInfo.later`);
   * the next start checks again. Answered with the next `model.status`; ignored without a solution.
   */
  | { type: "startCheck.later" }
  /**
   * The start check: the user asks the agent, from a window in a browser only. `model`: check AICB for this solution
   * and analyse it (way 1); `planning`: plan the city now, the user agrees to its cost. The server keeps one ask
   * per step for this start (`StartInfo.asked`), names it at the end of every tool result until `look` gave it, and
   * `look` says what to do. An ask while one still waits, or one the start check does not offer, is ignored. Answered
   * with the next `model.status`; refused with `error`, code `forbidden`, from another view.
   */
  | { type: "startCheck.ask"; step: "model" | "planning" }
  /**
   * "Survey anew", only ever the user's: the server sets the city plan of the model
   * shown aside and lays the city out fresh, as for the first analysis. Every building moves once; zoning, bookmarks,
   * to-do list, notes and tours stay (they hang on IDs); brownfields and the lots of removed types in the lens Changes
   * go. The old plan is kept as a backup in the home directory. Answered with `resurveyed`; refused with `error`: `busy`
   * (a city is being built or laid out, or a resurvey runs), `no-model`, `fresh` (the plan is the one the last resurvey
   * made: nothing would move, and the backup stays for its undo).
   */
  | { type: "resurvey"; requestId?: string }
  /**
   * Puts the plan before the last resurvey back, while nothing changed the plan since (`ModelStatus.resurvey.undo`).
   * Answered with `resurveyed` (`kind` "undo"); refused with `error`: `busy`, `no-model`, `nothing-to-undo`, `stale`
   * (the plan changed since: a new analysis, the build mode or the zoning moved a building; the backup is let go).
   */
  | { type: "resurveyUndo"; requestId?: string }
  /**
   * The user sets the layer direction of the solution (`LayerStyle`). The server keeps it in the
   * home per solution and answers with a `model.status` carrying `layerStyle`; the lenses Architecture and Layers judge
   * with it from then on. Refused with `error`: `invalid` (not one of the three), `no-model`.
   */
  | { type: "layerStyle"; requestId?: string; style: LayerStyle }
  /**
   * The user picks the scenery of the solution (`Scenery`). The server keeps it in the home per solution and answers
   * with a `model.status` carrying `scenery`; every view of the solution shows it from then on. The city is not laid
   * out again. Refused with `error`: `invalid` (not a scenery), `no-model`.
   */
  | { type: "scenery"; requestId?: string; scenery: Scenery }
  /**
   * The user chooses whether the city folds its pure data types into the building of their file (`ModelStatus.dataTypes`).
   * The server keeps it per solution, lays the city out again (each state with its own plan) and answers with a
   * `model.status`. Refused with `error`: `invalid`, `no-model`, `nothing` (no data types to fold), `failed`.
   */
  | { type: "fold"; requestId?: string; fold: boolean }
  /** Asks for the lens data of the model shown (`codeFacts`); the answer carries the same ID. */
  | { type: "codeFacts.request"; requestId: string }
  /**
   * What domains per district or city (`DomainPick`: a district ID or a project ID, `domain` null or "" removes its rule)
   * would give as the solution's domain map, without writing it (`domainRules` with `preview`).
   */
  | { type: "domainRules.preview"; requestId: string; picks: DomainPick[] }
  /**
   * Writes the domain map from those picks (way 2: the provider writes `<Solution>.aicb.json` and the solution is
   * analysed again; way 1: the answer names the call for the agent). Errors: `no-model`.
   */
  | { type: "domainRules.write"; requestId: string; picks: DomainPick[] }
  /**
   * Turns the parts written only on request on or off for the solution (`ModelStatus.exportParts`) and analyses again
   * when one was turned on and the server analyses itself. A field left out stays. Answered by a
   * status with the parts; errors `no-model`, `failed`. `memberEdges`: the relations between
   * members also for a model file too large with them (`ModelStatus.leftOut`).
   */
  | { type: "exportParts"; requestId?: string; testedBy?: boolean; diagnostics?: boolean; memberEdges?: boolean; insights?: boolean }
  /**
   * What layers per city or district (`LayerPick`: a project ID or a district ID, `layer` null or "" removes the rules
   * of its place) would give as the solution's layer rules, without writing them (`layerRules`).
   */
  | { type: "layerRules.preview"; requestId: string; picks: LayerPick[] }
  /**
   * Writes the layer rules from those picks (way 2: the provider writes `<Solution>.aicb.json` and the solution is
   * analysed again; way 1: the answer names the call for the agent). At most 500 picks. Errors: `no-model`.
   */
  | { type: "layerRules.write"; requestId: string; picks: LayerPick[] }
  /**
   * The coverage file: `path` names one (an `.xml` file, kept per solution), `null` goes back to
   * looking under the solution directory, absent looks again. The answer is the next `coverage` message; a path that
   * is refused (not absolute, no `.xml`, a network path) is answered with `error` code `coverage-refused`, and nothing changes.
   */
  | { type: "coverage.use"; requestId?: string; path?: string | null }
  /**
   * The runtime calls, only on the user's click; answered with `live.answer` and the state with
   * `live`. `explain` and `usages` name a type or member ID (`usages` also starts a short tour over the callers),
   * `review` asks about the changed members (`scope` absent: since the branch left its base), `evaluate` checks a
   * proposal by its id, `diagnostics` compiles now. `cancel` ends the call of that kind.
   */
  | { type: "live.explain"; requestId: string; id: string }
  | { type: "live.usages"; requestId: string; id: string }
  | { type: "live.review"; requestId: string; scope?: "branch" | "uncommitted" }
  | { type: "live.evaluate"; requestId: string; proposal: number }
  | { type: "live.diagnostics"; requestId: string }
  /** Turns the diagnostics after a saved file on or off for the solution; answered with the `live` state. */
  | { type: "live.afterSave"; requestId: string; on: boolean }
  | { type: "live.cancel"; requestId: string; kind: LiveCallKind };

export type ServerMessageType = ServerMessage["type"];
export type ViewMessageType = ViewMessage["type"];

/** Narrowing helper: `msg is Extract<ServerMessage, { type: T }>`. */
export function isMessage<M extends { type: string }, T extends M["type"]>(msg: M, type: T): msg is Extract<M, { type: T }> {
  return msg.type === type;
}

