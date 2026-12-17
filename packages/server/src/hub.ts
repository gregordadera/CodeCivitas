/**
 * View hub: connected views, the shared scene, the command log with acknowledgements, and which view leads.
 *
 * Taken from the PoC: every scene gets a running `seq`, the view confirms with a report, unconfirmed scenes
 * time out. The most recently used view leads; scenes go to the lead view only. Which window leads and which
 * confirmation counts for the shared scene: `scene-ledger.ts` (a new user action, the order of `seq`, the same lead).
 *
 * A view that connects again after a drop names its previous connection (`hello.resumeViewId`, within
 * `RESUME_VIEW_MS`): it continues as that view. It keeps its role (a following view does not take the lead), and the
 * tour station it was playing is not sent again, nor the scene for synchronisation, which may lag behind the station
 * (the confirmation of the station's scene may have been lost with the connection). A reload is a new view.
 */

import { randomInt, randomUUID } from "node:crypto";
import { reason, reasonOf, withReason } from "./refusal.js";
import {
  CAMERA_DISTANCES,
  CAMERA_TRANSITIONS,
  CITY_FOLLOW_MAX,
  DEFAULT_ACK_TIMEOUT_MS,
  EDGE_KINDS,
  EMPTY_SCENE,
  FOCUS_DEPTH_MAX,
  FOCUS_DIRECTIONS,
  FOCUS_RESTS,
  LENS_METRICS,
  LENSES,
  mergeScene,
  noteLine,
  PANELS,
  PATH_MODES,
  HEALTH_VIEWS,
  type HealthView,
  PROTOCOL,
  sceneRefs,
  type Camera,
  type CameraDistance,
  type CameraTransition,
  type ChronicleInfo,
  type CityChanges,
  type DomainPick,
  type LayerPick,
  type Focus,
  type KnownEdgeKind,
  type LensMetric,
  type ModelStatus,
  type PanelId,
  type PathMode,
  type ResolvedScene,
  type Scene,
  type ServerMessage,
  type UserAction,
  type ViewCapabilities,
  type ViewMessage,
  type ViewReport,
  type ViewState,
} from "@codecivitas/core";
import { BookmarkError, type BookmarkStore } from "./bookmarks.js";
import { TodoError, type TodoStore } from "./todos.js";
import { judge, UnderstoodError, type UnderstoodStore } from "./understood.js";
import type { UnderstoodMessage } from "@codecivitas/core";
import { NoteError, type NoteStore } from "./orders.js";
import { StoreError, type ModelStore } from "./store.js";
import { loadSourceDraft, openLocalSource, saveSourceDraft } from "./local-source.js";
import { searchMembers } from "./member-search.js";
import type { ProposalStore } from "./proposals.js";
import { proposalEntries } from "./proposal-entries.js";
import type { IdFollow } from "./changes.js";
import type { ConstructionInfo } from "@codecivitas/core";
import { encodeChurn, pathMemberRef, type CityChurn, type CityPackage } from "@codecivitas/core";
import { withMemberComplexity } from "./lens-look.js";
import { codeSignsOf, withTypeFacts, withUncertainReasons } from "./details-facts.js";
import { codeFactsComing, codeFactsOf, codeFactsText } from "./code-facts.js";
import { with215Facts } from "./facts-215.js";
import { fileTreeOf } from "./file-tree.js";
import { withCoverage, type CoverageDetails } from "./coverage-details.js";
import type { CodeFacts, CoverageInfo, LiveInfo, Model, SourceChanges, SourceText } from "@codecivitas/core";

/**
 * The answer to `codeFacts.request`. When the model worker wrote the lens data, its bytes are put into the message as
 * they are: what `JSON.stringify` of the message gives, without writing 8 MB again per window.
 */
export function codeFactsMessage(requestId: string, facts: CodeFacts): ServerMessage {
  const message: ServerMessage = { type: "codeFacts", requestId, facts };
  const text = codeFactsText(facts);
  if (text) {
    const head = JSON.stringify({ type: "codeFacts", requestId }).slice(0, -1);
    shareText(message, Buffer.concat([Buffer.from(`${head},"facts":`, "utf8"), text, Buffer.from("}")]));
  }
  return message;
}

/** The signs in the code of a model for the city (`codeSigns`). */
const codeSignsMessage = (store: ModelStore): ServerMessage => ({ type: "codeSigns", signs: codeSignsOf(store.model) });
import { shareText } from "./http.js";
import { changedFields, newestAction, SceneLedger } from "./scene-ledger.js";

// --- what a view sends, checked -------------------------------------------------------------------------------

/** Limits of a view's state: generous for a real window, small enough that a broken one costs nothing. */
const VIEW_STATE_LIMITS = Object.freeze({ select: 10_000, id: 1000, marks: 100, markText: 200, actions: 20, inView: 50, frame: 10_000, special: 16, carParks: 32 });

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= VIEW_STATE_LIMITS.id;
const ids = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter(isId).slice(0, max) : []);
const finite = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * The scene a view reports, as the hub keeps it (`ResolvedScene`): a field with a wrong value takes the value of an empty
 * scene, a list keeps its well-formed entries. Null when it is no object at all.
 */
export function readViewScene(data: unknown): ResolvedScene | null {
  if (!isPlainObject(data)) return null;
  const scene: ResolvedScene = { ...EMPTY_SCENE, select: ids(data.select, VIEW_STATE_LIMITS.select), marks: [] };
  if ((LENSES as readonly unknown[]).includes(data.lens)) scene.lens = data.lens as ResolvedScene["lens"];
  if ((LENS_METRICS as readonly unknown[]).includes(data.metric)) scene.metric = data.metric as LensMetric;
  if ((PATH_MODES as readonly unknown[]).includes(data.path)) scene.path = data.path as PathMode;
  if ((HEALTH_VIEWS as readonly unknown[]).includes(data.healthView)) scene.healthView = data.healthView as HealthView;
  const f = data.focus;
  if (isPlainObject(f) && (FOCUS_DIRECTIONS as readonly unknown[]).includes(f.direction) && (FOCUS_RESTS as readonly unknown[]).includes(f.rest)) {
    const focus: Focus = { direction: f.direction as Focus["direction"], depth: Number.isInteger(f.depth) ? Math.min(FOCUS_DEPTH_MAX, Math.max(1, f.depth as number)) : 1, rest: f.rest as Focus["rest"] };
    if (Array.isArray(f.kinds)) {
      const kinds = f.kinds.filter((k): k is KnownEdgeKind => (EDGE_KINDS as readonly unknown[]).includes(k));
      if (kinds.length > 0) focus.kinds = [...new Set(kinds)];
    }
    scene.focus = focus;
  }
  const c = data.camera;
  if (isPlainObject(c)) {
    const camera: Camera = { frame: ids(c.frame, VIEW_STATE_LIMITS.frame) };
    if ((CAMERA_DISTANCES as readonly unknown[]).includes(c.distance)) camera.distance = c.distance as CameraDistance;
    if ((CAMERA_TRANSITIONS as readonly unknown[]).includes(c.transition)) camera.transition = c.transition as CameraTransition;
    scene.camera = camera;
  }
  const o = data.open;
  if (isPlainObject(o) && isId(o.symbol)) scene.open = { symbol: o.symbol, ...(Number.isInteger(o.line) && (o.line as number) >= 1 ? { line: o.line as number } : {}) };
  if (Array.isArray(data.marks)) {
    for (const m of data.marks) {
      if (scene.marks.length >= VIEW_STATE_LIMITS.marks) break;
      if (isPlainObject(m) && isId(m.at) && typeof m.text === "string") scene.marks.push({ at: m.at, text: m.text.slice(0, VIEW_STATE_LIMITS.markText) });
    }
  }
  return scene;
}

/**
 * The state a view reports (`state`), checked before the hub, the tour player or `look` read it: a view with a bug, or
 * any page that holds the token, cannot end the server or leave it a state it cannot read. Null when the state or its
 * scene is no object; the message is then refused.
 */
export function readViewState(data: unknown): ViewState | null {
  if (!isPlainObject(data)) return null;
  const scene = readViewScene(data.scene);
  if (!scene) return null;
  const lastActions: UserAction[] = [];
  if (Array.isArray(data.lastActions)) {
    for (const a of data.lastActions) {
      if (lastActions.length >= VIEW_STATE_LIMITS.actions) break;
      // A kind of action a newer view knows counts too (the protocol grows by adding); it is a short word in any case.
      if (!isPlainObject(a) || typeof a.action !== "string" || !ACTION_WORD.test(a.action)) continue;
      lastActions.push({ at: finite(a.at), action: a.action as UserAction["action"], ...(isId(a.target) ? { target: a.target } : {}) });
    }
  }
  const state: ViewState = { scene, userActiveAt: finite(data.userActiveAt), lastActions, inView: ids(data.inView, VIEW_STATE_LIMITS.inView) };
  if (data.mapView === true) state.mapView = true;
  // When the leading window came to the front (focus or shown), at most every 15 s: a sign of the user only.
  if (typeof data.presentAt === "number" && Number.isFinite(data.presentAt) && data.presentAt > 0) state.presentAt = data.presentAt;
  if ((PANELS as readonly unknown[]).includes(data.panel)) state.panel = data.panel as PanelId;
  // Why the window shows the 2D map; a reason a newer view knows is a short word as well.
  if (typeof data.map2d === "string" && ACTION_WORD.test(data.map2d)) state.map2d = data.map2d as NonNullable<ViewState["map2d"]>;
  // The special places the window draws: a few names, bounded; `look` compares them with the rules.
  if (Array.isArray(data.specialPlaces)) state.specialPlaces = ids(data.specialPlaces, VIEW_STATE_LIMITS.special);
  // Of those, the ones the view hides or dims with their city right now (a lens, a filter, a focus).
  if (Array.isArray(data.specialHidden)) {
    const hidden = ids(data.specialHidden, VIEW_STATE_LIMITS.special);
    if (hidden.length > 0) state.specialHidden = hidden;
  }
  // The car parks the window draws: a number, and the few cities it draws none for; `look` compares them with the rule.
  if (isPlainObject(data.carParks)) {
    const drawn = data.carParks.drawn;
    if (typeof drawn === "number" && Number.isInteger(drawn) && drawn >= 0 && drawn <= 1e6) state.carParks = { drawn, missing: ids(data.carParks.missing, VIEW_STATE_LIMITS.carParks) };
  }
  // What the lens Relations draws: counts only, bounded.
  if (isPlainObject(data.relations)) {
    const r = data.relations;
    const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e6 ? v : null);
    const incoming = count(r.incoming);
    const outgoing = count(r.outgoing);
    if (incoming !== null && outgoing !== null) {
      state.relations = { incoming, outgoing };
      if (r.truncated === true) state.relations.truncated = true;
      if (r.collapse === "building" || r.collapse === "district" || r.collapse === "city") state.relations.collapse = r.collapse;
    }
  }
  return state;
}

/** The capabilities a view names in `hello`, checked: what is missing or of the wrong kind counts as not there. */
export function readCapabilities(data: unknown): ViewCapabilities {
  const c = isPlainObject(data) ? data : {};
  const caps: ViewCapabilities = { host: c.host === "window" ? "window" : "widget", webgl: c.webgl === true, toolCalls: c.toolCalls === true, speech: c.speech === true };
  if (Array.isArray(c.lenses)) caps.lenses = c.lenses.filter((l): l is ResolvedScene["lens"] => (LENSES as readonly unknown[]).includes(l));
  if (typeof c.tours === "boolean") caps.tours = c.tours;
  if (typeof c.resurvey === "boolean") caps.resurvey = c.resurvey;
  return caps;
}

/** The kind of a user action (`UserAction.action`, "select", "camera", …): a short word. */
const ACTION_WORD = /^[A-Za-z][A-Za-z.-]{0,31}$/;

/** A view report (`scene.ack`) as the hub hands it on; null when it is not one, which counts as no confirmation. */
export function readViewReport(data: unknown): ViewReport | null {
  if (!isPlainObject(data) || !["applied", "suggested", "rejected"].includes(data.status as string)) return null;
  const v = isPlainObject(data.visible) ? data.visible : {};
  const report: ViewReport = {
    status: data.status as ViewReport["status"],
    focus: ids(data.focus, 20),
    visible: { buildings: finite(v.buildings), dimmed: finite(v.dimmed), incoming: finite(v.incoming), outgoing: finite(v.outgoing), ...(v.truncated === true ? { truncated: true } : {}) },
    durationMs: finite(data.durationMs),
  };
  if (typeof data.reason === "string") report.reason = data.reason.slice(0, 80);
  return report;
}

/** The same station of the same tour, and played as often (when both count). */
function sameStation(a: { id: number; index: number; played?: number }, b: { id: number; index: number; played?: number }): boolean {
  return a.id === b.id && a.index === b.index && (a.played === undefined || b.played === undefined || a.played === b.played);
}

/** As `followScene`, for a partial scene (one sent to a view): only the fields it sets. */
export function followPartialScene(scene: Scene, next: (id: string) => string | undefined): Scene {
  const one = (id: string) => next(id) ?? id;
  return {
    ...scene,
    ...(scene.select ? { select: scene.select.map(one) } : {}),
    ...(scene.marks ? { marks: scene.marks.map((m) => ({ ...m, at: one(m.at) })) } : {}),
    ...(scene.camera ? { camera: { ...scene.camera, frame: scene.camera.frame.map(one) } } : {}),
    ...(scene.open ? { open: { ...scene.open, symbol: one(scene.open.symbol) } } : {}),
  };
}

/** The scene with every ID that `next` knows replaced by its new one: selection, marks, camera, open code. */
export function followScene(scene: ResolvedScene, next: (id: string) => string | undefined): ResolvedScene {
  const one = (id: string) => next(id) ?? id;
  return {
    ...scene,
    select: scene.select.map(one),
    marks: scene.marks.map((m) => ({ ...m, at: one(m.at) })),
    camera: scene.camera ? { ...scene.camera, frame: scene.camera.frame.map(one) } : scene.camera,
    open: scene.open ? { ...scene.open, symbol: one(scene.open.symbol) } : scene.open,
  };
}

export interface ViewConnection {
  /** The socket named the origin of this server's page: a browser. Only such a view marks types as understood. */
  browser?: true;
  id: string;
  generation: number;
  capabilities: ViewCapabilities;
  send(message: ServerMessage): void;
  state?: ViewState;
  /** When `state` arrived (ms). */
  stateAt?: number;
  /** The newest user action the view reported (view clock, ms; `newestAction`): a newer one is a new input. */
  actionsAt?: number;
  connectedAt: number;
  /** The ID of the connection this one continues (`hello.resumeViewId`), when the hub knew it. */
  resumes?: string;
  /** Ends the connection (the endpoint closes its socket): another hello continues it. */
  drop?: () => void;
}

/** Messages of the build mode; the server answers them, the hub only routes them. */
export type BuildMessage = Extract<ViewMessage, { type: "zoning.get" | "zoning.set" | "zoning.reset" | "zoning.origin" | "lots.swap" | "lots.move" | "lots.free" }>;

/** Messages about proposals; the server answers them (it holds the model), the hub only routes them. */
export type ProposalMessage = Extract<ViewMessage, { type: "proposal.create" | "proposal.order" | "proposal.withdraw" | "proposal.remove" | "proposal.refresh" }>;

/** Messages of the tour bar and of the tour editor; the tour player answers them (`tours.ts`), the hub only routes
 * them. */
export type TourMessage = Extract<ViewMessage, { type: "tour.control" | "tour.question" | "tour.edit" | "tour.save" }>;

/**
 * The tour player as the hub sees it (`tours.ts`): what a new view gets after `hello`, the messages of the tour
 * bar, the state of the views (a navigation input pauses the tour) and every new model (outdated stations).
 */
export interface TourHooks {
  messages(): ServerMessage[];
  handle(message: TourMessage, viewId: string, reply: (m: ServerMessage) => void): void;
  viewState(state: ViewState): void;
  modelChanged(): void;
  /**
   * The scene of the station that plays now, with its tour and index; null when no tour plays. A view that attaches
   * meanwhile (a reload, a second window) gets it instead of the scene for synchronisation (`attach`). `played`
   * counts the stations played, so a station played again (back, resume) is told apart from the same one playing on.
   */
  playing?(): { scene: Scene; tour: { id: number; index: number }; played?: number } | null;
  /** Another view leads now (`views.lead`). */
  leadChanged?(viewId: string): void;
}

/** A view that connects again this soon after its connection ended continues as that view (`hello.resumeViewId`). */
export const RESUME_VIEW_MS = 60_000;
/** Views whose end is remembered for a resume, at most. */
const RESUME_VIEWS_MAX = 32;

/** What the hub remembers of a view that went, for its resume. */
interface GoneView {
  at: number;
  lead: boolean;
  /** The tour station playing when it went, as `TourHooks.playing` named it. */
  station: { id: number; index: number; played?: number } | null;
  /** The newest user action it had reported: the history it sends again after the resume is no new input. */
  actionsAt?: number;
}

/**
 * At most one `agent.activity` per second: enough for a light that stays on for seconds, and a burst of calls
 * (a batch of the planning, a row of looks) costs one message per second instead of one per call.
 */
export const ACTIVITY_EVERY_MS = 1000;

export type ShowOutcome =
  | { kind: "error"; message: string; candidates?: string[] }
  | { kind: "no-view"; scene: ResolvedScene }
  | { kind: "timeout"; scene: ResolvedScene }
  | { kind: "ack"; scene: ResolvedScene; report: ViewReport };

export interface HubOptions {
  ackTimeoutMs?: number;
  serverVersion: string;
}

interface Pending {
  resolve: (report: ViewReport | null) => void;
  timer: NodeJS.Timeout;
  viewId: string;
  /** The lead's term when the scene was sent: its confirmation counts for the shared scene only in the same term. */
  term: number;
  /** The scene as sent (resolved, partial): what an applied confirmation adds to the shared scene. */
  scene: Scene;
}

export class ViewHub {
  private readonly views = new Map<string, ViewConnection>();
  /** Views that went a short while ago, by ID, for a resume (`RESUME_VIEW_MS`). */
  private readonly gone = new Map<string, GoneView>();
  private leadId: string | null = null;
  /** Counts the changes of the lead (`makeLead`, the lead going): a term is one window leading without a break. */
  private leadTerm = 0;
  /** The confirmed scenes of this term that a confirmation still open may come before (`scene-ledger.ts`). */
  private readonly ledger = new SceneLedger();
  private generation = 0;
  /** When a view last attached (ms; 0: none yet): whether the window the server started in the browser came. */
  private lastAttachAt = 0;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  /** Callers of `waitForView`, woken by the next view that attaches. */
  private viewWaiters: ((came: boolean) => void)[] = [];
  private closed = false;
  private store: ModelStore | null = null;
  scene: ResolvedScene = { ...EMPTY_SCENE };
  status: ModelStatus = { state: "none", solution: null };
  /** Site city (building land) while no model is loaded. */
  private site: ServerMessage | null = null;
  /**
   * The city of the store shown, one message for every view that attaches: the endpoint turns a message into text once
   * (`LocalEndpoint`), so a reload or a second window does not serialise the city again (L: 20 MB, 60–80 ms).
   */
  private cityMessage: (ServerMessage & { type: "city" }) | null = null;
  /** The changes per building of the analysis shown (lens "changes"); null before the first model. */
  private changesMessage: (ServerMessage & { type: "changes" }) | null = null;
  /** The buildings under construction; null until the sources were asked for. */
  private constructionMessage: (ServerMessage & { type: "construction" }) | null = null;
  /** The history for the lens Hotspots of the city shown; null until the server followed its sources. */
  private churnMessage: (ServerMessage & { type: "churn" }) | null = null;
  private trailMessage: (ServerMessage & { type: "trail" }) | null = null;
  private timelineMessage: (ServerMessage & { type: "timeline" }) | null = null;
  /** Measured test coverage; null until the server looked for a coverage file. */
  private coverageMessage: (ServerMessage & { type: "coverage" }) | null = null;
  /** The runtime calls: the last state, for a view that comes later. */
  private liveMessage: (ServerMessage & { type: "live" }) | null = null;
  /** Answers the window's `live.*` requests. Without it the hub refuses them. */
  liveHandler: ((message: { type: string; requestId: string; id?: string; scope?: string; proposal?: number; kind?: string; on?: boolean }, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Reads the changed lines of a source text sent (`source.request` with `changes`); without it none are sent. */
  sourceChangesHandler: ((source: SourceText, reply: (changes: SourceChanges) => void) => void) | null = null;
  /** Answers the window's `coverage.use`. Without it the hub refuses it. */
  coverageHandler: ((message: { requestId?: string; path?: string | null }, reply: (m: ServerMessage) => void) => void) | null = null;
  /** The measured coverage of a type and its members for `details`; null without a coverage file. */
  coverageDetails: ((model: Model, typeId: string) => CoverageDetails | null) | null = null;
  private bookmarkStore: BookmarkStore | null = null;
  private noteStore: NoteStore | null = null;
  private todoStore: TodoStore | null = null;
  private understoodStore: UnderstoodStore | null = null;
  /** A number per analysis shown, so a mark sent before a new one arrived is told apart (`understood.set`). */
  private readonly analysisBasis = new WeakMap<object, number>();
  /** Starts at random: a window that outlived a restart of the server never names a basis of this run by chance. */
  private lastBasis = randomInt(1, 1_000_000_000);
  private proposalStore: ProposalStore | null = null;
  private agentName: string | null = null;
  /** When the last `agent.activity` went out (ms), and the one held back for the end of a burst. */
  private activitySentAt = -Infinity;
  private activityTimer: NodeJS.Timeout | null = null;
  /**
   * Answers the messages of the build mode (`zoning.get`, `zoning.set`, `zoning.reset`, `lots.swap`). Set by the
   * server, which holds the zoning and the city plan; without it the hub answers that no model is loaded.
   */
  zoningHandler: ((message: BuildMessage, reply: (m: ServerMessage) => void) => void) | null = null;
  /**
   * Answers the messages about proposals (`proposal.create`, `.order`, `.withdraw`, `.remove`, `.refresh`). Set
   * by the server; `reply` goes to the window that asked. Without it the hub answers that no solution is open.
   */
  proposalHandler: ((message: ProposalMessage, reply: (m: ServerMessage) => void, viewId: string) => void | Promise<void>) | null = null;
  /** The tour player, set by the server; without it the hub answers the tour bar that no tour runs. */
  tours: TourHooks | null = null;
  /** Answers the window's `reanalyze`. Set by the server; without it the hub refuses it. */
  reanalyzeHandler: ((message: Extract<ViewMessage, { type: "reanalyze" }>, reply: (m: ServerMessage) => void) => void) | null = null;
  /**
   * Takes the window's start check (`startCheck.later`, `startCheck.ask`) with whether the view is a
   * window in a browser (only the user asks the agent). Set by the server; without it the hub ignores them.
   */
  startCheckHandler: ((message: Extract<ViewMessage, { type: "startCheck.later" | "startCheck.ask" }>, fromUser: boolean, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Answers the window's `resurvey` and `resurveyUndo`. Set by the server; without it the hub refuses them. */
  resurveyHandler: ((message: Extract<ViewMessage, { type: "resurvey" | "resurveyUndo" }>, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Answers the window's `layerStyle`. Set by the server; without it the hub refuses it. */
  layerStyleHandler: ((message: { requestId?: string; style: unknown }, reply: (m: ServerMessage) => void) => void) | null = null;
  /**
   * Answers the window's `share` ("Share with the team": the repository's file of bookmarks or zoning). Set by the
   * server; without it the hub answers that no solution is open. Only a window asks: a widget in the agent's host does
   * not write into the repository.
   */
  shareHandler: ((message: Extract<ViewMessage, { type: "share" }>, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Answers the window's `scenery`. Set by the server; without it the hub refuses it. */
  sceneryHandler: ((message: { requestId?: string; scenery: unknown }, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Answers the window's `fold` (`fold-setting.ts`). Set by the server; without it the hub refuses it. */
  foldHandler: ((message: { requestId?: string; fold: unknown }, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Answers the window's `exportParts`. Set by the server; without it the hub refuses it. */
  exportPartsHandler: ((message: { requestId?: string; testedBy?: boolean; diagnostics?: boolean; memberEdges?: boolean; insights?: boolean }, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Answers the window's `layerRules.preview` and `layerRules.write`. Without it the hub refuses them. */
  layerRulesHandler: ((message: { requestId: string; picks: LayerPick[]; write: boolean }, reply: (m: ServerMessage) => void) => void) | null = null;
  /** Answers the window's `domainRules.preview` and `domainRules.write`. Without it the hub refuses them. */
  domainRulesHandler: ((message: { requestId: string; picks: DomainPick[]; write: boolean }, reply: (m: ServerMessage) => void) => void) | null = null;
  /**
   * Adds what the server knows besides to every status before it goes out (`way`, `layerStyle`, `scenery`),
   * so no status of the many places that make one lacks it.
   */
  statusDecor: ((status: ModelStatus) => ModelStatus) | null = null;
  /**
   * The last scene with a camera that a window confirmed (of the agent or a tour), and the frame it named: what the
   * window shows after it, until the window reports its view again (`ViewConnection.stateAt`).
   */
  cameraShown: { at: number; frame: readonly string[] } | null = null;
  /**
   * Signs that someone is there, for the city chronicle (`chronicle.ts`): `user` when a window connects or its user
   * did something (`ViewState.userActiveAt` moved on), `agent` for every tool call (`agentCalled`). Set by the server.
   */
  signs: ((kind: "user" | "agent", at: number) => void) | null = null;
  /** The city chronicle of the open solution; null without one. */
  private chronicleMessage: (ServerMessage & { type: "chronicle" }) | null = null;

  constructor(private readonly options: HubOptions) {}

  /** Display name of the agent connected over MCP, sent to every view with `hello`. */
  get agent(): string | null {
    return this.agentName;
  }

  /**
   * The agent came, went or was renamed: every open view hears it at once (`agent`), so its aircraft lands or
   * takes off without the view connecting again. The same name again sends nothing.
   */
  set agent(name: string | null) {
    const next = name === "" ? null : name;
    if (next === this.agentName) return;
    this.agentName = next;
    this.broadcast({ type: "agent", agent: next });
  }

  /**
   * The agent called a tool. Views hear it as `agent.activity`, at most one per `ACTIVITY_EVERY_MS`: the first
   * call of a burst at once, the rest bundled into one at the end, so the last call of a burst is never lost.
   */
  agentCalled(now: number = Date.now()): void {
    this.signs?.("agent", now);
    if (now - this.activitySentAt >= ACTIVITY_EVERY_MS) {
      this.sendActivity(now);
      return;
    }
    if (this.activityTimer) return;
    this.activityTimer = setTimeout(() => this.sendActivity(Date.now()), this.activitySentAt + ACTIVITY_EVERY_MS - now);
    this.activityTimer.unref();
  }

  private sendActivity(now: number): void {
    if (this.activityTimer) clearTimeout(this.activityTimer);
    this.activityTimer = null;
    this.activitySentAt = now;
    this.broadcast({ type: "agent.activity" });
  }

  get viewCount(): number {
    return this.views.size;
  }

  /** When a view last attached (ms since 1970; 0: none since the hub began). */
  get lastViewAt(): number {
    return this.lastAttachAt;
  }

  get lead(): ViewConnection | null {
    return this.leadId ? (this.views.get(this.leadId) ?? null) : null;
  }

  get modelStore(): ModelStore | null {
    return this.store;
  }

  get bookmarks(): BookmarkStore | null {
    return this.bookmarkStore;
  }

  /** The bookmarks of the solution now open; every view gets the list. The same file again changes nothing. */
  setBookmarks(store: BookmarkStore | null): void {
    if ((store?.path ?? null) === (this.bookmarkStore?.path ?? null)) return;
    this.bookmarkStore = store;
    this.broadcast(this.bookmarkMessage());
  }

  private bookmarkMessage(): ServerMessage {
    return { type: "bookmarks", bookmarks: this.bookmarkStore?.list() ?? [] };
  }

  get todos(): TodoStore | null {
    return this.todoStore;
  }

  /** The to-do list of the solution now open. The same file again changes nothing. */
  setTodos(store: TodoStore | null): void {
    if ((store?.path ?? null) === (this.todoStore?.path ?? null)) return;
    this.todoStore = store;
    this.broadcast(this.todoMessage());
  }

  /** Sends bookmarks and to-do list to every view again, after the server changed them (renamed types). */
  broadcastLists(): void {
    this.broadcast(this.bookmarkMessage());
    this.broadcast(this.todoMessage());
  }

  private todoMessage(): ServerMessage {
    return { type: "todos", todos: this.todoStore?.list() ?? [] };
  }

  get understood(): UnderstoodStore | null {
    return this.understoodStore;
  }

  /**
   * The types the user marked as understood, of the solution now open. The same file again keeps the store (and what
   * can be taken back). Nothing is sent here: the server calls `broadcastUnderstood` once model and solution belong
   * together, so the marks of one solution are never judged against the model of another.
   */
  setUnderstood(store: UnderstoodStore | null): void {
    if ((store?.path ?? null) !== (this.understoodStore?.path ?? null)) this.understoodStore = store;
  }

  broadcastUnderstood(): void {
    if (this.views.size > 0) this.broadcast(this.understoodMessage());
  }

  private basis(): number {
    const model = this.store?.model;
    if (!model) return 0;
    let n = this.analysisBasis.get(model);
    if (n === undefined) this.analysisBasis.set(model, (n = ++this.lastBasis));
    return n;
  }

  private understoodMessage(): UnderstoodMessage {
    const store = this.understoodStore;
    const { types, missing } = judge(store?.records() ?? [], this.store);
    return { type: "understood", basis: this.basis(), types, missing, undo: store?.undoable() ?? [], ...(store?.readOnly ? { readOnly: true as const } : {}) };
  }

  /**
   * The user marks a type or takes a mark back. Only a window in a browser may: nothing the agent does reaches here
   * (no tool, scene or tour field), and a client that names no origin is refused. A program that holds the token of
   * the window could still pretend to be a browser; the token is what lets anyone act as the user.
   */
  private changeUnderstood(view: ViewConnection, message: Extract<ViewMessage, { type: "understood.set" | "understood.undo" }>): void {
    const refuse = (code: string, text: string) => view.send({ type: "error", code, message: text });
    const marks = this.understoodStore;
    const store = this.store;
    if (!view.browser) return refuse("understood-forbidden", "Only the user marks types as understood, in the CodeCivitas window in a browser.");
    if (!marks || !store) return refuse("understood-refused", "Wait for the model: marking a type needs it.");
    const id = typeof message.id === "string" ? message.id : "";
    try {
      if (message.type === "understood.undo") {
        if (!marks.undo(id)) {
          view.send(this.understoodMessage());
          return refuse("understood-refused", "The mark was changed elsewhere meanwhile: nothing was taken back.");
        }
      } else if (typeof message.on !== "boolean") return refuse("bad-message", "understood.set needs on: true or false.");
      else if (!message.on) marks.remove(id);
      else {
        if (message.basis !== this.basis()) {
          view.send(this.understoodMessage());
          return refuse("understood-outdated", "A new analysis arrived just now: nothing was marked. Look at the type again.");
        }
        const name = store.typeName(id);
        if (name === null) return refuse("understood-refused", "Only a type of the model shown can be marked.");
        marks.mark(id, name, store.typeFingerprint(id));
      }
    } catch (e) {
      return refuse(e instanceof UnderstoodError ? "understood-refused" : "internal", (e as Error).message);
    }
    // The window that asked hears that it was done: only then does it say so.
    const action = message.type === "understood.undo" ? "undo" : message.on ? "mark" : "remove";
    const marked = this.understoodMessage();
    for (const v of this.views.values()) v.send(v === view ? { ...marked, done: { id, action } } : marked);
  }

  get proposals(): ProposalStore | null {
    return this.proposalStore;
  }

  /** The proposals of the solution now open. The same file again changes nothing. */
  setProposals(store: ProposalStore | null): void {
    if ((store?.path ?? null) === (this.proposalStore?.path ?? null)) return;
    this.proposalStore = store;
    this.broadcastProposals();
  }

  /** Sends the proposals to every view, after a change, an acceptance or a new model (`current` depends on it). */
  broadcastProposals(): void {
    if (this.views.size > 0) this.broadcast(this.proposalMessage());
  }

  /** The list for the views; with `requestId` and `id` the answer to the window that asked. */
  proposalMessage(answer?: { requestId: string; id?: number }): ServerMessage {
    const store = this.proposalStore;
    const message: ServerMessage = { type: "proposals", proposals: proposalEntries(store?.list() ?? [], this.store?.model ?? null, (id) => store?.isPlacing(id) ?? false) };
    if (answer) {
      message.requestId = answer.requestId;
      if (answer.id !== undefined) message.id = answer.id;
    }
    return message;
  }

  /** Answers the window that asked with the list and its requestId, and sends the list to every other view. */
  answerProposals(viewId: string, requestId: string, id?: number): void {
    for (const v of this.views.values()) v.send(v.id === viewId ? this.proposalMessage({ requestId, ...(id !== undefined ? { id } : {}) }) : this.proposalMessage());
  }

  get notes(): NoteStore | null {
    return this.noteStore;
  }

  /** Orders and local notes of the solution now open. The same file again changes nothing. */
  setNotes(store: NoteStore | null): void {
    if ((store?.path ?? null) === (this.noteStore?.path ?? null)) return;
    this.noteStore = store;
    this.broadcastOrders();
  }

  /** Sends orders, local notes, the spelling of notes and the notes no longer needed to every view. */
  broadcastOrders(): void {
    this.broadcast(this.ordersMessage());
  }

  private ordersMessage(): ServerMessage {
    const s = this.store;
    return {
      type: "orders",
      orders: this.noteStore?.orders() ?? [],
      localNotes: this.noteStore?.localNotes() ?? [],
      spelling: s?.noteSpelling ?? {},
      notNeeded: s?.notNeeded() ?? [],
    };
  }

  // --- model ---------------------------------------------------------------------------------------

  setStatus(status: ModelStatus): void {
    if (this.statusDecor) status = this.statusDecor(status);
    this.status = status;
    this.broadcast({ type: "model.status", status });
  }

  /**
   * The changes since the previous analysis per building, for the lens "changes": `null` when there is nothing to
   * compare with, `pending` while the server still compares. Every view hears it at once; a view that comes later
   * gets it after the city.
   */
  setChanges(changes: CityChanges | null, pending: boolean): void {
    this.changesMessage = { type: "changes", changes, ...(pending ? { pending: true as const } : {}) };
    this.broadcast(this.changesMessage);
  }

  /** The city chronicle: every view hears it at once; a view that comes later gets it after the city. */
  setChronicle(chronicle: ChronicleInfo | null): void {
    if (chronicle === null && this.chronicleMessage === null) return;
    this.chronicleMessage = { type: "chronicle", chronicle };
    this.broadcast(this.chronicleMessage);
  }

  /** The buildings under construction, the whole state: every view hears it; a view that comes later gets it after the
 * city. */
  setConstruction(construction: ConstructionInfo | null): void {
    this.constructionMessage = { type: "construction", construction };
    this.broadcast(this.constructionMessage);
  }

  /**
   * The history of the sources for the lens Hotspots (`churn.ts`), per node of `city`: every view hears it; a view
   * that comes later gets it after the city. A history for another city than the one shown is dropped (it came late).
   */
  setChurn(churn: CityChurn | null, city: CityPackage | null): void {
    if (churn && city !== (this.store?.city ?? null)) return;
    this.churnMessage = { type: "churn", churn: churn ? encodeChurn(churn) : null };
    this.broadcast(this.churnMessage);
  }

  /** Measured test coverage: every view hears it; a view that comes later gets it after the city. */
  setLive(live: LiveInfo | null): void {
    this.liveMessage = { type: "live", live };
    this.broadcast(this.liveMessage);
  }

  setCoverage(coverage: CoverageInfo | null): void {
    this.coverageMessage = { type: "coverage", coverage };
    this.broadcast(this.coverageMessage);
  }

  /**
   * The agent's trail and its timeline, which the trail reads from the same folder: every view
   * hears them; a view that comes later gets both at its hello.
   */
  setTrail(message: ServerMessage & { type: "trail" | "timeline" }): void {
    if (message.type === "timeline") this.timelineMessage = message;
    else this.trailMessage = message;
    this.broadcast(message);
  }

  setSite(site: ServerMessage & { type: "city" }): void {
    this.site = site;
    if (!this.store) this.broadcast(site);
  }

  /**
   * A new model (or the same one laid out again). With `follow` (a new analysis that renamed types, districts or
   * projects), the shared scene and the scenes the views reported take the new IDs first, and the city goes out
   * with the pairs (`city.follow`), so every window moves its selection, history and code along. Then only selections
   * that still exist are kept.
   */
  setStore(store: ModelStore | null, follow?: IdFollow): void {
    // The history is per node of the city before; the next `churn` follows for the new one.
    if (store?.city !== this.store?.city) this.churnMessage = null;
    if (store !== this.store) {
      this.cityMessage = store ? { type: "city", city: store.encodedCity } : null;
      // Written by the model worker as it laid the city out: the 20 MB are not written again here.
      if (store?.cityText && this.cityMessage) shareText(this.cityMessage, store.cityText);
    }
    this.store = store;
    // Keep only selections that still exist.
    if (store) {
      let pairs: [string, string][] | undefined;
      if (follow && follow.pairs.length > 0) {
        pairs = followPairs(follow, [this.scene, ...[...this.views.values()].flatMap((v) => (v.state ? [v.state.scene] : []))]);
        this.scene = followScene(this.scene, follow.next);
        for (const v of this.views.values()) if (v.state) v.state = { ...v.state, scene: followScene(v.state.scene, follow.next) };
      }
      const keep = (ids: string[]) => ids.filter((id) => store.nodeOf.has(id) || store.index.label(id) !== undefined);
      this.scene = { ...this.scene, select: keep(this.scene.select), marks: this.scene.marks.filter((m) => keep([m.at]).length > 0) };
      // A scene still waiting for its confirmation takes the new IDs too: confirmed late, it must not bring back old ones.
      for (const p of this.pending.values()) {
        const sc = follow && follow.pairs.length > 0 ? followPartialScene(p.scene, follow.next) : p.scene;
        p.scene = { ...sc, ...(sc.select ? { select: keep([...sc.select]) } : {}), ...(sc.marks ? { marks: sc.marks.filter((m) => keep([m.at]).length > 0) } : {}) };
      }
      this.broadcast(pairs ? this.followedCity(store, pairs) : this.cityMessage!);
      // The signs in the code go with the city they belong to.
      this.broadcast(codeSignsMessage(store));
    } else if (this.site) {
      this.broadcast(this.site);
    }
    // Spelling and notes come with the model; whether a preview is current depends on it.
    this.broadcastOrders();
    this.broadcastProposals();
    // A station whose symbols are gone is outdated.
    this.tours?.modelChanged();
  }

  /**
   * The city with the pairs its selections follow (`city.follow`). With the text of the worker, its bytes are that text
   * with the pairs put in before the last brace: what `JSON.stringify` gives for `{ type, city, follow }`.
   */
  private followedCity(store: ModelStore, pairs: [string, string][]): ServerMessage {
    const message: ServerMessage = { type: "city", city: store.encodedCity, follow: pairs };
    const text = store.cityText;
    if (text && text[text.length - 1] === 0x7d) {
      const tail = Buffer.from(`,"follow":${JSON.stringify(pairs)}}`, "utf8");
      const bytes = new Uint8Array(text.length - 1 + tail.length);
      bytes.set(text.subarray(0, text.length - 1), 0);
      bytes.set(tail, text.length - 1);
      shareText(message, bytes);
    }
    return message;
  }

  /** Sends a message to every view (the tour player's `tour` and `tours`). */
  publish(message: ServerMessage): void {
    this.broadcast(message);
  }

  // --- views ---------------------------------------------------------------------------------------

  /**
   * Registers a view after its `hello`. Returns the connection; the hub sends the initial messages. `resumeViewId`:
   * the connection this view had before a drop (`hello.resumeViewId`); ignored when the hub does not know it.
   */
  attach(send: (m: ServerMessage) => void, given: ViewCapabilities, resumeViewId?: string, drop?: () => void, browser = false): ViewConnection {
    const capabilities = readCapabilities(given);
    const resumed = this.resumeOf(resumeViewId);
    const view: ViewConnection = { id: randomUUID(), generation: ++this.generation, capabilities, send, connectedAt: Date.now(), ...(resumed ? { resumes: resumeViewId! } : {}), ...(resumed?.actionsAt ? { actionsAt: resumed.actionsAt } : {}), ...(drop ? { drop } : {}), ...(browser ? { browser: true as const } : {}) };
    this.views.set(view.id, view);
    this.lastAttachAt = view.connectedAt;
    send({
      type: "hello",
      protocol: PROTOCOL,
      serverVersion: this.options.serverVersion,
      viewId: view.id,
      generation: view.generation,
      ...(this.agent ? { agent: this.agent } : {}),
      activity: true,
      // `files.request` is always answered, with `files` or an `error`.
      files: true,
    });
    send({ type: "model.status", status: this.status });
    if (this.store) send(this.cityMessage ?? { type: "city", city: this.store.encodedCity });
    else if (this.site) send(this.site);
    if (this.store) send(codeSignsMessage(this.store));
    if (this.store && this.changesMessage) send(this.changesMessage);
    if (this.store && this.constructionMessage) send(this.constructionMessage);
    if (this.store && this.churnMessage) send(this.churnMessage);
    if (this.store && this.coverageMessage) send(this.coverageMessage);
    if (this.liveMessage) send(this.liveMessage);
    if (this.trailMessage) send(this.trailMessage);
    if (this.timelineMessage) send(this.timelineMessage);
    if (this.chronicleMessage?.chronicle) send(this.chronicleMessage);
    // A tour that plays: the new view gets the scene of its station, after the tour, so its tour bar starts the
    // text once the camera has arrived. It stands in for the scene below: one scene, and the tour stays at its station.
    const station = this.tours?.playing?.() ?? null;
    // A view that comes back plays the station on where it was: neither the station again (its text would start over)
    // nor the scene for synchronisation, which lags behind the station when its confirmation was lost with the drop.
    const playingOn = station !== null && resumed?.station != null && sameStation(resumed.station, { ...station.tour, ...(station.played !== undefined ? { played: station.played } : {}) });
    const replay = station && !playingOn ? this.resolveScene(station.scene) : null;
    // Bring the new view to the current state.
    if (!playingOn && !replay?.ok) send({ type: "scene", seq: this.seq, scene: this.scene, origin: "server", timeoutMs: 0 });
    send(this.bookmarkMessage());
    send(this.ordersMessage());
    send(this.todoMessage());
    send(this.understoodMessage());
    send(this.proposalMessage());
    for (const m of this.tours?.messages() ?? []) send(m);
    if (station && replay?.ok) {
      this.scene = mergeScene(this.scene, replay.scene);
      send({ type: "scene", seq: ++this.seq, scene: this.scene, origin: "tour", timeoutMs: this.options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS, tour: station.tour });
    }
    // A new view leads (the user just opened it); one that comes back keeps the role it had, unless nobody leads.
    const lead = this.lead;
    if (!resumed || resumed.lead || !lead) this.makeLead(view.id);
    else send({ type: "views.lead", viewId: lead.id, generation: lead.generation });
    for (const wake of this.viewWaiters.splice(0)) wake(true);
    this.signs?.("user", view.connectedAt);
    return view;
  }

  /**
   * What the hub knows of the view a `hello` resumes: one that went within `RESUME_VIEW_MS`, or one still connected
   * whose drop the server did not notice yet (its connection is dropped now; what it missed is not known, so its
   * station counts as not seen). Null for an unknown ID: a new view.
   */
  private resumeOf(id: string | undefined): GoneView | null {
    if (typeof id !== "string" || id.length === 0 || id.length > 64) return null;
    const now = Date.now();
    for (const [k, g] of this.gone) if (now - g.at > RESUME_VIEW_MS) this.gone.delete(k);
    const gone = this.gone.get(id);
    if (gone) {
      this.gone.delete(id);
      return gone;
    }
    const live = this.views.get(id);
    if (!live) return null;
    const lead = this.leadId === id;
    const actionsAt = live.actionsAt;
    this.detach(id);
    // Its socket is closed too: left open it would hear nothing and get no answer (any page that read the ID could do it).
    try {
      live.drop?.();
    } catch {
      // Already gone.
    }
    this.gone.delete(id);
    return { at: now, lead, station: null, ...(actionsAt ? { actionsAt } : {}) };
  }

  detach(viewId: string): void {
    const view = this.views.get(viewId);
    if (view) {
      const station = this.tours?.playing?.() ?? null;
      this.gone.set(viewId, { at: Date.now(), lead: this.leadId === viewId, station: station ? { ...station.tour, ...(station.played !== undefined ? { played: station.played } : {}) } : null, ...(view.actionsAt ? { actionsAt: view.actionsAt } : {}) });
      if (this.gone.size > RESUME_VIEWS_MAX) this.gone.delete(this.gone.keys().next().value!);
    }
    this.views.delete(viewId);
    for (const [seq, p] of this.pending) {
      if (p.viewId === viewId) {
        clearTimeout(p.timer);
        this.pending.delete(seq);
        p.resolve(null);
      }
    }
    if (this.leadId === viewId) {
      const newest = [...this.views.values()].sort((a, b) => b.generation - a.generation)[0];
      this.leadId = null;
      this.newTerm();
      if (newest) this.makeLead(newest.id);
    }
  }

  /** Resolves true once a view leads, or false after `ms` or when the hub closes. */
  waitForView(ms: number): Promise<boolean> {
    if (this.lead) return Promise.resolve(true);
    if (this.closed) return Promise.resolve(false);
    return new Promise((resolve) => {
      const wake = (came: boolean) => {
        clearTimeout(timer);
        resolve(came);
      };
      const timer = setTimeout(() => {
        this.viewWaiters = this.viewWaiters.filter((w) => w !== wake);
        resolve(false);
      }, ms);
      this.viewWaiters.push(wake);
    });
  }

  private makeLead(viewId: string): void {
    if (this.leadId === viewId) return;
    this.leadId = viewId;
    this.newTerm();
    const view = this.views.get(viewId)!;
    this.broadcast({ type: "views.lead", viewId, generation: view.generation });
    this.tours?.leadChanged?.(viewId);
  }

  /** Another window leads, or none: confirmations of scenes sent before no longer shape the shared scene. */
  private newTerm(): void {
    this.leadTerm++;
    this.ledger.clear();
  }

  handle(viewId: string, message: ViewMessage): void {
    const view = this.views.get(viewId);
    // While the server closes, nothing a window sends is taken any more (no bookmark, plan or proposal is written).
    if (!view || this.closed) return;
    switch (message.type) {
      case "hello":
        return; // handled by attach
      case "scene.ack": {
        const p = this.pending.get(message.seq);
        if (p && p.viewId === viewId) {
          clearTimeout(p.timer);
          this.pending.delete(message.seq);
          // A report that is none counts as no confirmation (the agent hears that no view confirmed).
          const report = readViewReport(message.report);
          // Taken here, in the order the confirmations come, before the next message: not after the agent's await.
          if (report?.status === "applied") this.confirmed(message.seq, p);
          this.ledger.prune(this.oldestOpen());
          p.resolve(report);
        }
        return;
      }
      case "state": {
        // Checked first: the hub adopts the scene of the leading view, and `look` and the tour player read the state.
        const state = readViewState(message.state);
        if (!state) {
          view.send({ type: "error", code: "bad-message", message: "state needs an object with the scene of the view." });
          return;
        }
        // A user action newer than any the window reported before: a new input (its history comes with every report).
        const newest = newestAction(state.lastActions);
        const before = view.actionsAt ?? 0;
        const acted = newest > before;
        if (acted) view.actionsAt = newest;
        // The user did something in a window since its last state: a sign for the city chronicle.
        const active = state.userActiveAt;
        if (active > (view.state?.userActiveAt ?? 0)) this.signs?.("user", Math.min(active, Date.now()));
        // The window came to the front: the user is there (a visit goes on), though nothing was done in it. Only a sign
        // for the chronicle: it neither pauses a tour nor makes the agent's scenes suggestions (`userActiveAt` does).
        const present = state.presentAt ?? 0;
        if (present > (view.state?.presentAt ?? 0)) this.signs?.("user", Math.min(present, Date.now()));
        if (this.leadId !== viewId) {
          // A follower did not receive the latest scenes, so its scene is stale. When the user turns to it (a new
          // action, not the same history reported again), it becomes the lead and is brought up to date instead of
          // overwriting the shared scene.
          view.state = { ...state, scene: this.scene };
          view.stateAt = Date.now();
          if (acted) {
            this.makeLead(viewId);
            view.send({ type: "scene", seq: this.seq, scene: this.scene, origin: "server", timeoutMs: 0 });
          }
          this.tours?.viewState(state);
          return;
        }
        // A change of the user is newer than the scenes still waiting for their confirmation: a late one must not undo it.
        if (acted) this.userChanged(state.scene, state.lastActions.filter((a) => a.at > before).map((a) => a.action));
        view.state = state;
        view.stateAt = Date.now();
        // The leading view is the source of truth for what the user did; adopt its scene.
        this.scene = state.scene;
        this.tours?.viewState(state);
        return;
      }
      case "reanalyze": {
        const requestId = typeof message.requestId === "string" ? message.requestId.slice(0, 200) : undefined;
        if (!this.reanalyzeHandler) {
          view.send({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "no-provider", message: "No solution is open." });
          return;
        }
        this.reanalyzeHandler(requestId !== undefined ? { type: "reanalyze", requestId } : { type: "reanalyze" }, (m) => view.send(m));
        return;
      }
      case "startCheck.later":
        this.startCheckHandler?.({ type: "startCheck.later" }, view.browser === true && view.capabilities.host === "window", (m) => view.send(m));
        return;
      case "startCheck.ask": {
        const step = (message as { step?: unknown }).step;
        if (step !== "model" && step !== "planning") {
          view.send({ type: "error", code: "bad-message", message: 'startCheck.ask needs step "model" or "planning".' });
          return;
        }
        this.startCheckHandler?.({ type: "startCheck.ask", step }, view.browser === true && view.capabilities.host === "window", (m) => view.send(m));
        return;
      }
      case "resurvey":
      case "resurveyUndo": {
        const requestId = typeof message.requestId === "string" ? message.requestId.slice(0, 200) : undefined;
        if (!this.resurveyHandler) {
          view.send({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "no-model", message: "No model is shown." });
          return;
        }
        this.resurveyHandler({ type: message.type, ...(requestId !== undefined ? { requestId } : {}) }, (m) => view.send(m));
        return;
      }
      case "layerStyle": {
        const requestId = typeof message.requestId === "string" ? message.requestId.slice(0, 200) : undefined;
        if (!this.layerStyleHandler) {
          view.send({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "no-model", message: "No model is shown." });
          return;
        }
        this.layerStyleHandler({ ...(requestId !== undefined ? { requestId } : {}), style: (message as { style?: unknown }).style }, (m) => view.send(m));
        return;
      }
      case "scenery": {
        const requestId = typeof message.requestId === "string" ? message.requestId.slice(0, 200) : undefined;
        if (!this.sceneryHandler) {
          view.send({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "no-model", message: "No model is shown." });
          return;
        }
        this.sceneryHandler({ ...(requestId !== undefined ? { requestId } : {}), scenery: (message as { scenery?: unknown }).scenery }, (m) => view.send(m));
        return;
      }
      case "fold": {
        const requestId = typeof message.requestId === "string" ? message.requestId.slice(0, 200) : undefined;
        if (!this.foldHandler) {
          view.send({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "no-model", message: "No model is shown." });
          return;
        }
        this.foldHandler({ ...(requestId !== undefined ? { requestId } : {}), fold: (message as { fold?: unknown }).fold }, (m) => view.send(m));
        return;
      }
      case "codeFacts.request": {
        // The lens data of the model, built once per model; of a large model in the model worker,
        // which the request waits for, then answered for the model shown by then.
        const requestId = message.requestId;
        const facts = () => this.answer(view, requestId, (s) => codeFactsMessage(requestId, codeFactsOf(s.model)));
        const coming = this.store ? codeFactsComing(this.store.model) : null;
        if (!coming) return facts();
        void coming.then(() => {
          if (this.views.get(view.id) === view) facts();
        });
        return;
      }
      case "exportParts": {
        const raw = message as { requestId?: unknown; testedBy?: unknown; diagnostics?: unknown; memberEdges?: unknown; insights?: unknown };
        const requestId = typeof raw.requestId === "string" ? raw.requestId.slice(0, 200) : undefined;
        if (!this.exportPartsHandler) {
          view.send({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "no-model", message: "No solution is open." });
          return;
        }
        this.exportPartsHandler(
          { ...(requestId !== undefined ? { requestId } : {}), ...(typeof raw.testedBy === "boolean" ? { testedBy: raw.testedBy } : {}), ...(typeof raw.diagnostics === "boolean" ? { diagnostics: raw.diagnostics } : {}), ...(typeof raw.memberEdges === "boolean" ? { memberEdges: raw.memberEdges } : {}), ...(typeof raw.insights === "boolean" ? { insights: raw.insights } : {}) },
          (m) => view.send(m),
        );
        return;
      }
      case "live.explain":
      case "live.usages":
      case "live.review":
      case "live.evaluate":
      case "live.diagnostics":
      case "live.afterSave":
      case "live.cancel": {
        const raw = message as { requestId?: unknown; id?: unknown; scope?: unknown; proposal?: unknown; kind?: unknown; on?: unknown };
        const requestId = typeof raw.requestId === "string" ? raw.requestId.slice(0, 200) : "";
        if (!this.liveHandler) {
          view.send({ type: "error", requestId, code: "no-solution", message: "No solution is open." });
          return;
        }
        this.liveHandler(
          {
            type: message.type,
            requestId,
            ...(typeof raw.id === "string" ? { id: raw.id.slice(0, 2000) } : {}),
            ...(typeof raw.scope === "string" ? { scope: raw.scope.slice(0, 20) } : {}),
            ...(typeof raw.proposal === "number" && Number.isInteger(raw.proposal) ? { proposal: raw.proposal } : {}),
            ...(typeof raw.kind === "string" ? { kind: raw.kind.slice(0, 20) } : {}),
            ...(typeof raw.on === "boolean" ? { on: raw.on } : {}),
          },
          (m) => view.send(m),
        );
        return;
      }
      case "coverage.use": {
        const raw = message as { requestId?: unknown; path?: unknown };
        const requestId = typeof raw.requestId === "string" ? raw.requestId.slice(0, 200) : undefined;
        if (!this.coverageHandler) {
          view.send({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: "no-model", message: "No model is shown." });
          return;
        }
        const path = typeof raw.path === "string" ? raw.path.slice(0, 2000) : raw.path === null ? null : undefined;
        this.coverageHandler({ ...(requestId !== undefined ? { requestId } : {}), ...(path !== undefined ? { path } : {}) }, (m) => view.send(m));
        return;
      }
      case "domainRules.preview":
      case "domainRules.write": {
        const raw = message as { requestId?: unknown; picks?: unknown };
        const requestId = typeof raw.requestId === "string" ? raw.requestId.slice(0, 200) : "";
        const picks = Array.isArray(raw.picks) ? raw.picks.flatMap((p): DomainPick[] => (p && typeof p === "object" && typeof (p as DomainPick).node === "string" ? [{ node: (p as DomainPick).node, domain: typeof (p as DomainPick).domain === "string" ? (p as DomainPick).domain : null }] : [])) : [];
        if (!this.domainRulesHandler) {
          view.send({ type: "error", requestId, code: "no-model", message: "No model is shown." });
          return;
        }
        this.domainRulesHandler({ requestId, picks, write: message.type === "domainRules.write" }, (m) => view.send(m));
        return;
      }
      case "layerRules.preview":
      case "layerRules.write": {
        // Layers per city or district, checked here; the server turns them into rules.
        const raw = message as { requestId?: unknown; picks?: unknown };
        const requestId = typeof raw.requestId === "string" ? raw.requestId.slice(0, 200) : "";
        const picks = Array.isArray(raw.picks)
          ? raw.picks.slice(0, 1000).flatMap((p): LayerPick[] => (p && typeof p === "object" && typeof (p as LayerPick).node === "string" ? [{ node: (p as LayerPick).node.slice(0, 1000), layer: typeof (p as LayerPick).layer === "string" ? (p as LayerPick).layer : null }] : []))
          : [];
        if (!this.layerRulesHandler) {
          view.send({ type: "error", requestId, code: "no-model", message: "No model is shown." });
          return;
        }
        this.layerRulesHandler({ requestId, picks, write: message.type === "layerRules.write" }, (m) => view.send(m));
        return;
      }
      case "tour.control":
      case "tour.question":
      case "tour.edit":
      case "tour.save": {
        if (!this.tours) {
          view.send({ type: "error", ...(typeof message.requestId === "string" ? { requestId: message.requestId } : {}), code: "no-tour", message: "No tour is running.", ...reason("tour-not-running") });
          return;
        }
        try {
          this.tours.handle(message, viewId, (m) => view.send(m));
        } catch (e) {
          view.send({ type: "error", code: "internal", message: (e as Error).message });
        }
        return;
      }
      case "arcs.request":
        return this.answer(view, message.requestId, (s) => {
          const { arcs, truncated, groups } = s.arcs(message.query);
          // Why an uncertain relation between two buildings is uncertain, where the model says.
          return { type: "arcs", requestId: message.requestId, arcs: withUncertainReasons(arcs, s.model), truncated, ...(groups.length > 0 ? { groups } : {}) };
        });
      case "details.request": {
        // With the complexity of each member, for the floors in the lens Complexity (lens-look.ts); with the facts of
        // AICB 0.5.530.215, which wait for the lens data of a large model from the model worker.
        const details = () =>
          this.answer(view, message.requestId, (s) => ({
            type: "details",
            requestId: message.requestId,
            details: withCoverage(with215Facts(withTypeFacts(withMemberComplexity(s.details(message.id), s.model), s.model), s.model, codeFactsOf(s.model), (id) => s.label(id)), this.coverageDetails?.(s.model, message.id) ?? null),
          }));
        const coming = this.store ? codeFactsComing(this.store.model) : null;
        if (!coming) return details();
        void coming.then(() => {
          if (this.views.get(view.id) === view) details();
        });
        return;
      }
      case "source.request": {
        let sent: SourceText | undefined;
        this.answer(view, message.requestId, (s) => {
          sent = s.source(message.id, { line: message.line, file: message.file, fullPath: view.capabilities.host === "window" });
          if (view.browser && sent.fullPath) sent.localTools = true;
          return { type: "source", requestId: message.requestId, source: sent };
        });
        if (message.changes === true && sent) {
          this.sourceChangesHandler?.(sent, (changes) => {
            if (this.views.get(view.id) === view) view.send({ type: "source.changes", requestId: message.requestId, changes });
          });
        }
        return;
      }
      case "source.edit":
      case "source.save":
      case "source.openEditor":
        return this.handleLocalSource(view, message);
      case "members.request":
        return this.answer(view, message.requestId, (s) => {
          const limit = Math.max(1, Math.min(100, message.limit ?? 20));
          const hits = searchMembers((query, most) => s.findMembers(query, most), message.query, limit + 1);
          return { type: "members", requestId: message.requestId, query: message.query, hits: hits.slice(0, limit), more: hits.length > limit };
        });
      case "files.request": {
        // The solution as folders and files, made once per model in short turns. A new model
        // meanwhile: the tree of the new one, the city the window gets next.
        const requestId = typeof message.requestId === "string" ? message.requestId.slice(0, 200) : "";
        const send = (): void => {
          const model = this.store?.model;
          if (!model) return view.send({ type: "error", requestId, code: "no-model", message: "No model is loaded yet" });
          fileTreeOf(model).then(
            (tree) => {
              if (this.views.get(view.id) !== view) return;
              if (this.store?.model !== model) return send();
              view.send({ type: "files", requestId, tree });
            },
            (e: unknown) => {
              if (this.views.get(view.id) === view) view.send({ type: "error", requestId, code: "internal", message: (e as Error).message });
            },
          );
        };
        return send();
      }
      case "member.relations.request":
        return this.answer(view, message.requestId, (s) => ({
          type: "member.relations",
          requestId: message.requestId,
          relations: s.memberRelations(message.id, Math.max(1, Math.min(200, message.limit ?? 30))),
        }));
      case "bookmark.save":
      case "bookmark.delete": {
        const bookmarks = this.bookmarkStore;
        if (!bookmarks) {
          view.send({ type: "error", code: "no-solution", message: "Open a solution to keep bookmarks.", ...reason("bookmark-no-solution") });
          return;
        }
        try {
          if (message.type === "bookmark.save") bookmarks.save(message.bookmark, typeof message.replaces === "string" ? message.replaces : undefined);
          else if (typeof message.name === "string") bookmarks.remove(message.name);
        } catch (e) {
          view.send({ type: "error", code: e instanceof BookmarkError ? "bad-bookmark" : "internal", message: (e as Error).message, ...reasonOf(e) });
          return;
        }
        this.broadcast(this.bookmarkMessage());
        return;
      }
      case "order.create":
      case "order.withdraw":
      case "note.save":
      case "note.delete": {
        const notes = this.noteStore;
        const store = this.store;
        if (!notes) {
          view.send({ type: "error", code: "no-solution", message: "Open a solution to keep notes and orders.", ...reason("note-no-solution") });
          return;
        }
        try {
          if (message.type === "order.withdraw") notes.withdraw(Number(message.id));
          else if (message.type === "note.delete") notes.deleteLocal(String(message.target), message.kind);
          else {
            const input = message.type === "order.create" ? message.order : message.note;
            const target = store && typeof input?.target === "string" ? store.orderTarget(input.target) : null;
            if (!target) throw withReason(new NoteError("No note is possible there: the symbol is unknown, generated, or has no source file."), "note-no-target");
            if (message.type === "note.save") notes.saveLocal(input, target.name);
            else {
              const kind = message.order.kind as unknown;
              const example = typeof kind === "string" && Object.hasOwn(store!.noteSpelling, kind) ? store!.noteSpelling[kind as keyof ModelStore["noteSpelling"]] : undefined;
              if (typeof example !== "string") throw withReason(new NoteError("The analyser of this model names no spelling for code notes. Keep a local note instead."), "note-no-spelling");
              notes.create(message.order, target, noteLine(example, String(message.order.reason ?? "")));
            }
          }
        } catch (e) {
          view.send({ type: "error", code: e instanceof NoteError ? "bad-note" : "internal", message: (e as Error).message, ...reasonOf(e) });
          return;
        }
        this.broadcastOrders();
        return;
      }
      case "understood.set":
      case "understood.undo":
        return this.changeUnderstood(view, message);
      case "todo.save":
      case "todo.done":
      case "todo.delete": {
        const todos = this.todoStore;
        if (!todos) {
          view.send({ type: "error", code: "no-solution", message: "Open a solution to keep a to-do list.", ...reason("todo-no-solution") });
          return;
        }
        try {
          if (message.type === "todo.done") todos.setDone(Number(message.id), message.done === true);
          else if (message.type === "todo.delete") todos.remove(Number(message.id));
          else {
            const input = message.todo ?? {};
            // A new entry needs a type the model knows; a change keeps the name it had.
            const name = input.id === undefined ? (typeof input.target === "string" ? this.store?.typeName(input.target) : null) : "";
            if (name === null || name === undefined) {
              throw this.store ? withReason(new TodoError("Only a type can go on the to-do list."), "todo-not-type") : withReason(new TodoError("Wait for the model: the to-do list needs it."), "todo-no-model");
            }
            todos.save(input, name);
          }
        } catch (e) {
          view.send({ type: "error", code: e instanceof TodoError ? "bad-todo" : "internal", message: (e as Error).message, ...reasonOf(e) });
          return;
        }
        this.broadcast(this.todoMessage());
        return;
      }
      case "share": {
        const requestId = String(message.requestId).slice(0, 200);
        if (!this.shareHandler || view.capabilities.host !== "window") {
          view.send({ type: "error", requestId, code: "no-solution", message: "Only the window of an open solution shares into its repository." });
          return;
        }
        try {
          this.shareHandler({ type: "share", requestId, what: message.what }, (m) => view.send(m));
        } catch (e) {
          view.send({ type: "error", requestId, code: "internal", message: (e as Error).message });
        }
        return;
      }
      case "zoning.get":
      case "zoning.set":
      case "zoning.reset":
      case "zoning.origin":
      case "lots.swap":
      case "lots.move":
      case "lots.free": {
        if (!this.zoningHandler || !this.store) {
          view.send({ type: "error", requestId: String(message.requestId), code: "no-model", message: "No model is loaded yet" });
          return;
        }
        try {
          this.zoningHandler(message, (m) => view.send(m));
        } catch (e) {
          view.send({ type: "error", requestId: String(message.requestId), code: "internal", message: (e as Error).message });
        }
        return;
      }
      case "proposal.create":
      case "proposal.order":
      case "proposal.withdraw":
      case "proposal.remove":
      case "proposal.refresh": {
        const requestId = String(message.requestId);
        if (!this.proposalHandler || !this.proposalStore) {
          view.send({ type: "error", requestId, code: "no-solution", message: "Open a solution to make proposals." });
          return;
        }
        const failed = (e: unknown) => view.send({ type: "error", requestId, code: "internal", message: (e as Error).message });
        try {
          const done = this.proposalHandler(message, (m) => view.send(m), view.id);
          if (done) done.catch(failed);
        } catch (e) {
          failed(e);
        }
        return;
      }
    }
  }

  private handleLocalSource(view: ViewConnection, message: Extract<ViewMessage, { type: "source.edit" | "source.save" | "source.openEditor" }>): void {
    const { requestId, id, file } = message;
    if (typeof requestId !== "string" || requestId.length > 200) return;
    this.answer(view, requestId, (store) => {
      if (!view.browser || view.capabilities.host !== "window") throw new StoreError("forbidden", "This action is only available in the local window");
      if (typeof id !== "string" || !Number.isSafeInteger(file) || file < 0) throw new StoreError("bad-message", "A source ID and file index are required");
      const source = store.localSource(id, file);
      if (message.type === "source.edit") return { type: "source.draft", requestId, draft: loadSourceDraft(source) };
      if (message.type === "source.save") {
        if (typeof message.text !== "string" || typeof message.revision !== "string" || !/^[a-f0-9]{64}$/.test(message.revision)) {
          throw new StoreError("bad-message", "Source text and its revision are required");
        }
        saveSourceDraft(source, message.revision, message.text);
        return { type: "source.saved", requestId };
      }
      if (!Number.isSafeInteger(message.line) || message.line < 1 || message.line > 10_000_000 ||
          (message.editor !== "vscode" && message.editor !== "visualstudio")) {
        throw new StoreError("bad-message", "An editor and a valid line number are required");
      }
      void openLocalSource(source, message.editor, message.line).then(
        () => view.send({ type: "source.opened", requestId }),
        (error: unknown) => view.send({
          type: "error", requestId,
          code: error instanceof StoreError ? error.code : "editor-failed",
          message: error instanceof StoreError ? error.message : "The editor could not be started",
        }),
      );
      return null;
    });
  }

  private answer(view: ViewConnection, requestId: string, produce: (store: ModelStore) => ServerMessage | null): void {
    if (!this.store) {
      view.send({ type: "error", requestId, code: "no-model", message: "No model is loaded yet" });
      return;
    }
    try {
      const result = produce(this.store);
      if (result) view.send(result);
    } catch (e) {
      const code = e instanceof StoreError ? e.code : "internal";
      view.send({ type: "error", requestId, code, message: (e as Error).message });
    }
  }

  private broadcast(message: ServerMessage): void {
    for (const v of this.views.values()) v.send(message);
  }

  // --- scenes from the LLM -----------------------------------------------------------------------

  /** Resolves names to IDs. Returns an error with candidates instead of guessing. */
  resolveScene(scene: Scene): { ok: true; scene: Scene } | { ok: false; message: string; candidates?: string[] } {
    // `open` as a plain string ("InvoiceService.Issue", as the development harness takes JSON as it comes) is its
    // symbol; any other `open` without a symbol is refused instead of failing further down.
    const open = scene.open as unknown;
    if (typeof open === "string") scene = { ...scene, open: { symbol: open } };
    else if (open !== undefined && open !== null && (typeof open !== "object" || typeof (open as { symbol?: unknown }).symbol !== "string")) {
      return { ok: false, message: 'open needs a symbol: { "symbol": "InvoiceService.Issue" }, optionally with "line".' };
    }
    const store = this.store;
    if (sceneRefs(scene).length > 0 && !store) return { ok: false, message: "No model is loaded yet, so symbols cannot be resolved." };
    const one = (ref: string): string[] | { message: string; candidates?: string[] } => {
      const r = store!.index.resolve(ref);
      if (r.ok) return r.ids;
      if (r.reason === "ambiguous") return { message: `"${ref}" is ambiguous.`, candidates: r.candidates };
      // "Type.Member": the member of that type, as the code panel and the tours take it.
      const member = store!.resolveMember(ref);
      if (member) return [member];
      const hits = store!.search(ref, 5).map((h) => h.qualifiedName);
      return hits.length > 0 ? { message: `"${ref}" not found.`, candidates: hits } : { message: `"${ref}" not found.` };
    };
    const many = (refs: string[]) => {
      const ids: string[] = [];
      for (const ref of refs) {
        const r = one(ref);
        if (!Array.isArray(r)) return r;
        ids.push(...r);
      }
      return [...new Set(ids)];
    };

    const out: Scene = { ...scene };
    if (scene.select) {
      const r = many(scene.select);
      if (!Array.isArray(r)) return { ok: false, ...r };
      out.select = r;
    }
    if (scene.camera) {
      const r = many(scene.camera.frame);
      if (!Array.isArray(r)) return { ok: false, ...r };
      out.camera = { ...scene.camera, frame: r };
    }
    if (scene.open) {
      // The code panel also opens at a member: "InvoiceService.Issue" or a member ID.
      const member = store!.resolveMember(scene.open.symbol);
      if (member) out.open = { ...scene.open, symbol: member };
      else {
        const r = one(scene.open.symbol);
        if (!Array.isArray(r)) {
          // "PaymentValidator.SendBatch" with two types of that name: say so, so the LLM names the type more exactly.
          const path = pathMemberRef(scene.open.symbol);
          const dot = scene.open.symbol.lastIndexOf(".");
          const ownerName = path ? path.owner : dot > 0 ? scene.open.symbol.slice(0, dot) : null;
          const owner = ownerName !== null ? store!.index.resolve(ownerName) : null;
          if (owner && !owner.ok && owner.reason === "ambiguous") {
            const name = ownerName!;
            return { ok: false, message: `"${name}" names several types; write more of its name, e.g. its namespace.`, candidates: owner.candidates.map((id) => store!.index.label(id) ?? id) };
          }
          return { ok: false, ...r };
        }
        if (r.length !== 1) return { ok: false, message: `"${scene.open.symbol}" names ${r.length} symbols; open needs exactly one type or member.` };
        out.open = { ...scene.open, symbol: r[0]! };
      }
    }
    if (scene.marks) {
      const marks = [];
      for (const m of scene.marks) {
        const r = one(m.at);
        if (!Array.isArray(r)) return { ok: false, ...r };
        marks.push({ at: r[0]!, text: m.text.slice(0, 200) });
      }
      out.marks = marks;
    }
    return { ok: true, scene: out };
  }

  /**
   * `panel` is a panel of the cockpit the view should open with the scene (beside it, not part of it). `tour` names the
   * tour and station of a scene with origin "tour".
   */
  async show(scene: Scene, origin: "llm" | "tour" = "llm", panel?: PanelId, tour?: { id: number; index: number }): Promise<ShowOutcome> {
    const resolved = this.resolveScene(scene);
    if (!resolved.ok) return { kind: "error", message: resolved.message, ...(resolved.candidates ? { candidates: resolved.candidates } : {}) };
    const target = mergeScene(this.scene, resolved.scene);
    const lead = this.lead;
    if (!lead) return { kind: "no-view", scene: target };

    const seq = ++this.seq;
    const term = this.leadTerm;
    const timeoutMs = this.options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
    const report = await new Promise<ViewReport | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        this.ledger.prune(this.oldestOpen());
        resolve(null);
      }, timeoutMs);
      this.pending.set(seq, { resolve, timer, viewId: lead.id, term, scene: resolved.scene });
      lead.send({ type: "scene", seq, scene: resolved.scene, origin, timeoutMs, ...(panel ? { panel } : {}), ...(tour ? { tour } : {}) });
    });
    if (!report) return { kind: "timeout", scene: target };
    // The shared scene took what the window applied when the confirmation came (`confirmed`). The request gets its own
    // report and the scene it asked for in any case.
    return { kind: "ack", scene: target, report };
  }

  /**
   * The leading window applied the scene `seq`: the shared scene takes it as the window has it now. Only while that
   * window still leads (the same term), and only the fields no scene sent later and confirmed first set
   * (`scene-ledger.ts`).
   */
  private confirmed(seq: number, p: Pending): void {
    if (p.term !== this.leadTerm) return;
    const counts = this.ledger.confirm(seq, p.scene);
    this.scene = mergeScene(this.scene, counts);
    // The window moved its camera for this scene; what it reported in view before is from before the flight.
    if (counts.camera) this.cameraShown = { at: Date.now(), frame: counts.camera.frame.slice(0, 50) };
  }

  /**
   * The leading window reported a new user action and shows `shown`. Where it differs from what the scenes still
   * waiting for their confirmation would leave (the shared scene with them applied in the order sent), the user changed
   * the field after they were sent: their confirmations no longer set it (`SceneLedger.userChanged`). A field the user
   * left alone still counts when its scene is confirmed. A camera the user moved by hand (drag, wheel: the action
   * "camera") leaves the scene's camera as it was, so the action itself says it: the flight's confirmation no longer
   * tells `look` that the camera shows what the agent asked for.
   */
  private userChanged(shown: ResolvedScene, actions: readonly string[]): void {
    const open = [...this.pending].filter(([, p]) => p.term === this.leadTerm).sort(([a], [b]) => a - b);
    if (open.length === 0) return;
    let expected = this.scene;
    const fields = new Set<string>();
    for (const [, p] of open) {
      expected = mergeScene(expected, p.scene);
      for (const [k, v] of Object.entries(p.scene)) if (v !== undefined) fields.add(k);
    }
    const changed = changedFields(expected, shown, fields);
    if (actions.includes("camera") && fields.has("camera") && !changed.includes("camera")) changed.push("camera");
    this.ledger.userChanged(this.seq, changed);
  }

  /** The `seq` of the oldest scene that waits for its confirmation; null when none waits. */
  private oldestOpen(): number | null {
    let oldest: number | null = null;
    for (const seq of this.pending.keys()) if (oldest === null || seq < oldest) oldest = seq;
    return oldest;
  }

  close(): void {
    this.closed = true;
    // Whoever waits for a window (a scene right after open) waits no longer.
    for (const wake of this.viewWaiters.splice(0)) wake(false);
    if (this.activityTimer) clearTimeout(this.activityTimer);
    this.activityTimer = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    this.pending.clear();
  }
}

/**
 * The pairs for `city.follow`: first those for IDs the scenes show (they must arrive), then the rest, at most
 * `CITY_FOLLOW_MAX`. Members of renamed types are listed where a scene shows them.
 */
function followPairs(follow: IdFollow, scenes: readonly ResolvedScene[]): [string, string][] {
  const out = new Map<string, string>();
  for (const scene of scenes) {
    for (const id of sceneRefs(scene)) {
      const to = follow.next(id);
      if (to !== undefined && to !== id) out.set(id, to);
    }
  }
  for (const [from, to] of follow.pairs) {
    if (out.size >= CITY_FOLLOW_MAX) break;
    if (!out.has(from)) out.set(from, to);
  }
  return [...out].slice(0, CITY_FOLLOW_MAX);
}
