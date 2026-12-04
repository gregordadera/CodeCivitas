/**
 * The CodeCivitas server without transport: open, show and look as plain async methods.
 * The MCP layer (mcp.ts) and the tests call these.
 *
 * Way 1: `open` on a solution shows the building land at once and names the path where it expects the
 * model. The LLM asks its own AICB to `export_model` there. The server polls that path and loads the model as soon
 * as it appears or changes; no further call is needed.
 *
 * Way 2: with a `modelProvider` (a standalone start, no agent) the server asks the provider for the same file itself
 * and shows the progress it reports while the building land waits.
 */

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { launchDetached } from "./detached.js";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  buildCity,
  buildingFormWord,
  encodeCity,
  exportIncludeFor,
  MEMBER_EDGES_COMPACT_SINCE,
  relationsAs,
  withMemberEdgesSteps,
  formOfKey,
  NodeKind,
  EXPORT_TOOL,
  isOpenOrder,
  keptByUser,
  layoutSite,
  orderConfirmed,
  orderDoneInFile,
  orderText,
  PROPOSAL_SCHEMA,
  proposalProblemText,
  proposalStepSentence,
  proposalSummary,
  type CityPlan,
  type LotBox,
  type DomainPick,
  type LayerPick,
  type LayerRulesAnswer,
  type Model,
  type ModelComparison,
  type TypeHint,
  type ModelStatus,
  type OrderState,
  type PanelId,
  type Scene,
  type ServerMessage,
  followPlan,
  freeLots,
  moveLot,
  swapLots,
  warmSymbolIndex,
  architectureInput,
  architectureKnown,
  isLayerStyle,
  LAYER_STYLES,
  rememberArchitecture,
  type ExportLeftOut,
  type ExportPart,
  type ExportParts,
  type LayerStyle,
  churnState,
  lensMetricOf,
  refactorList,
  usageSteps,
  type CityChanges,
  type CityPackage,
  type LandSize,
  type Lens,
  type LensMetric,
  type HealthView,
  type RepairCandidate,
  type RepairTourInput,
  type Tour,
  churnFits,
  churnWindowText,
  REPAIR_TOUR_NAME,
  plainLine,
  repairTour,
  reviewTour,
  REVIEW_TOUR_NAME,
  type ResolvedScene,
  type ResurveyInfo,
  type ResurveyState,
  type ViewReport,
  solutionPathOf,
} from "@codecivitas/core";
import {
  changesInfo,
  changesLensLook,
  changesLook,
  compareAnalyses,
  idFollow,
  lotsOf,
  sureDistrictSuccessor,
  sureSuccessor,
  typeLots,
  idsVanished,
  idsVanishedSteps,
  type IdFollow,
  type ModelChanges,
} from "./changes.js";
import { freeBytes, readTwice, sameLayoutZoning, takeLaid, zoningTypesFit, zoningTypesSteps } from "./city-build.js";
import { codeFactsOf, codeFactsReady, precomputeCodeFacts } from "./code-facts.js";
import { findingsLensLines } from "./facts-215.js";
import {
  compactFileOf,
  leftOutLine,
  memberEdgesBytes,
  memberEdgesCompactBytes,
  modelSizeLimit,
  sizePlan,
  withoutLeftOut,
  type ShownFile,
} from "./export-size.js";
import { jsonSteps } from "./model-text.js";
import { checkFingerprint, sameLots } from "./model-thread.js";
import { candidateModelSteps, candidateSteps } from "./survey.js";
import { sourceIndexSteps } from "./construction.js";
import { withReferences } from "./project-files.js";
import { ViewHub, type BuildMessage, type ProposalMessage, type ShowOutcome } from "./hub.js";
import {
  moveRefusalText,
  placesAfterSwap,
  resetUserZoning,
  setUserZoning,
  swapPrecheck,
  swapRefusalText,
  zoningInfo,
} from "./build-mode.js";
import { BookmarkStore, bookmarkPathFor } from "./bookmarks.js";
import { ChronicleKeeper, type ChronicleKeeperOptions, type StaleAnalysis } from "./chronicle.js";
import { NoteStore, notesPathFor } from "./orders.js";
import { TodoStore, todoLines, todosPathFor } from "./todos.js";
import { understoodLines, understoodPathFor, UnderstoodStore } from "./understood.js";
import { ProposalError, ProposalStore, proposalsPathFor, type StoredProposal } from "./proposals.js";
import {
  BuildRefused,
  ModelWorker,
  type WorkerArchitecture,
  type WorkerComparison,
  type WorkerFresh,
} from "./model-worker.js";
import { proposalLook } from "./proposal-look.js";
import { followAcceptanceHints, goneLots } from "./acceptance-plan.js";
import { LocalEndpoint, type HttpOptions } from "./http.js";
import { adoptLegacyPlan, isPlan, planPathFor, readPlan, samePlan, writePlan, writePlanText } from "./plans.js";
import { fileStamp } from "./home-file.js";
import { SolutionSettings, settingsPathFor } from "./settings.js";
import { userWindowOn } from "./running.js";
import {
  backupPathsFor,
  compactLine,
  commitBackup,
  compactness,
  copyPlanToBackup,
  dropBackup,
  dropPendingBackup,
  FRESH_IDLE_MS,
  FRESH_MAIN_TYPES,
  FRESH_VIEW_WAIT_MS,
  FRESH_WAIT_MS,
  hasLots,
  landOf,
  cityMoves,
  movedAnything,
  planHash,
  type CityMoves,
  waysPrint,
  readMeta,
  RESURVEY_SCHEMA,
  resurveyLine,
  shortTime as resurveyTime,
  withoutLots,
  worthResurvey,
  writeBackupPlan,
  writeMeta,
} from "./resurvey.js";
import { readSolution, siteModel, type SolutionInfo } from "./solution.js";
import {
  checkModelHeap,
  heldModelOf,
  MODEL_TOO_LARGE,
  modelJsonOf,
  ModelStore,
  nodeIndexSteps,
  solutionKeyOf,
  StoreError,
  unreadableModel,
} from "./store.js";
import { unusedLook } from "./unused-look.js";
import { lensLook, lensShowLine, metricMismatch } from "./lens-look.js";
import { abroadLook } from "./abroad-look.js";
import { abroadLayoutLook } from "./abroad-layout-look.js";
import { landscapeLook } from "./landscape-look.js";
import { carParkLook } from "./car-park-look.js";
import { specialLook } from "./special-look.js";
import {
  simpleName,
  ZoningError,
  zoningPathFor,
  zoningSnapshot,
  ZoningStore,
  type ZoningAuthor,
  type ZoningChange,
  type ZoningSnapshot,
  type ZoningTarget,
  type ZoningType,
} from "./zoning.js";
import { zoningLook } from "./zoning-look.js";
import { repositoryZoningSeed } from "./zoning-file.js";
import { SourceTracker, type SourceTrackerOptions } from "./source-watch.js";
import { FreshnessTracker, type DueReason, type FreshnessOptions } from "./freshness.js";
import {
  agentExport,
  analysisNotesLines,
  exportCall,
  freshnessLook,
  readyMessage,
  statusWarnings,
} from "./freshness-look.js";
import { evidenceLines, whyUsedLines } from "./evidence-look.js";
import { FACT_LENSES, factLensLines, healthViewShown, selectionFactLines } from "./facts-look.js";
import {
  domainAskArrived,
  domainAskLine,
  previewDomainRules,
  writeDomainRules,
  type DomainRulesAsk,
  type DomainRulesWrite,
} from "./domain-rules.js";
import { LiveCalls } from "./live.js";
import { liveLookLines, sharedAicbLines } from "./live-look.js";
import {
  layerAskArrived,
  layerAskLine,
  layerPicksOf,
  layerRulesAgentText,
  previewLayerRules,
  writeLayerRules,
  type LayerRulesAsk,
  type LayerRulesContext,
} from "./layer-rules.js";
import { codePanelLook, inViewLine, mapLine, relationsLook, sameShownScene } from "./view-look.js";
import { ChurnTracker, type ChurnOptions } from "./churn.js";
import { togetherLook } from "./together-look.js";
import { CoverageTracker, refusalText, type CoverageOptions } from "./coverage.js";
import { constructionLook } from "./construction-look.js";
import { changesOfSource } from "./source-changes.js";
import { BuildLog } from "./build-log.js";
import { CityPlanning, type Proposal } from "./planning.js";
import { canAsk, startCheck, type StartInfo, type StartStep } from "@codecivitas/core";
import { StartKeeper, startAskLines } from "./start-check.js";
import { ServerTrail, type ServerTrailOptions } from "./trail.js";
import { TourPlayer, type TourInput, type TourResult } from "./tours.js";
import { inSlices, runSteps, StepsStopped, type Slices } from "./slices.js";
import type { OpenResult, ShowResult, LookResult } from "./tools.js";
import { isAtLeast, type ExportProgress, type ModelProvider } from "@codecivitas/provider-aicb";

export const SERVER_VERSION = "0.1.0";

/**
 * Where the model of a solution is expected in a CodeCivitas home (`<home>/models/<name>-<hash>.model.json`, way 1):
 * what `CodeCivitasServer.modelPathFor` gives, for a command without a server (`codecivitas tours check`).
 */
export function modelPathIn(home: string, solutionPath: string): string {
  const full = resolve(solutionPath);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.sln[xf]?$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "models", `${name}-${hash}.model.json`);
}
/** How long a scene waits for the window the server has just opened in the browser. */
const WINDOW_START_MS = 15_000;
/**
 * The city is laid out again this long after the last suggestion of the agent: the answer goes out first, and
 * suggestions that come close together cost one layout.
 */
export const RELAYOUT_DELAY_MS = 300;
/**
 * After a change in the build mode of the window the city is laid out again this soon: the user waits for it,
 * and clicks that come together (undo pressed twice) still cost one layout.
 */
export const USER_RELAYOUT_DELAY_MS = 50;
/**
 * A comparison with the previous analysis that no lot depends on (no type ID went) is made this long after the load:
 * the new city goes out to the windows first, then the comparison runs (about 0.4 s at 20,000 types, 2 s at
 * 100,000), from `COMPARE_WORKER_TYPES` on in a worker thread. `look` starts it at once if it comes earlier.
 */
export const COMPARE_DELAY_MS = 1000;
/**
 * The log line of an export. On a second start AICB 0.5.530.215 may answer before it loads the
 * solution (`unchanged`, `loaded: false`) without counts (`countsUnknown`, read as zeros): that is said as such, never
 * "0 types". From AICB 0.5.530.217 on such an answer brings the counts of the file; then they are named.
 */
export function exportLogLine(result: { counts: { types: number; edges: number }; unchanged?: true; loaded?: boolean; countsUnknown?: true }, ms: number): string {
  if (result.unchanged && result.loaded === false) {
    const counts = result.countsUnknown ? "" : `: ${result.counts.types} types, ${result.counts.edges} relations`;
    return `model file current, AICB has not loaded the solution (${ms} ms)${counts}`;
  }
  if (result.countsUnknown) return `model exported (${ms} ms), counts not given`;
  if (result.unchanged) return `model file current: ${result.counts.types} types, ${result.counts.edges} relations (${ms} ms)`;
  return `model exported: ${result.counts.types} types, ${result.counts.edges} relations (${ms} ms)`;
}

/**
 * The acceptance of open proposal orders starts this long after a new analysis was loaded, in a turn of its own:
 * the city goes out first. It uses the comparison of the two analyses when the order was made from the previous analysis (then it
 * costs little), else it reads the snapshot of the order and compares (about 0.7 s at 20,000 types). `look` starts it
 * at once and waits for it.
 */
export const ACCEPT_DELAY_MS = COMPARE_DELAY_MS;
/**
 * From this many types on, the comparison after the load runs in the model worker (`model-worker.ts`), which holds the
 * model shown from its load on, so the windows and the agent get their answers meanwhile. Below it the worker costs
 * more than it saves (holding the model and starting the thread; the comparison itself takes a few ms at 2,000 types).
 */
export const COMPARE_WORKER_TYPES = 20_000;
/**
 * The findings of the lens Architecture (`architectureOf`, 0.4 s at 100,000 types) are computed in the model worker for
 * every city of a model it holds (from `compareWorker` types on): at once for a new analysis, this long after a
 * re-layout (the build mode lays out again with every change of the user, and each would cost the worker the whole
 * computation). Smaller models compute them in the main thread on first use, as before (7 ms at 2,000 types).
 */
export const ARCHITECTURE_RELAYOUT_DELAY_MS = 1000;
/**
 * `look` and `show` in the lens Architecture wait this long at most for the findings of the worker (it makes a
 * comparison or a layout that waits first); then the main thread computes them.
 */
export const ARCHITECTURE_WAIT_MS = 5000;
/**
 * From a model file of this many bytes on, a new analysis is read, checked and laid out in the model worker, and so is
 * every re-layout of it: the main thread reads its own copy of the model in short turns meanwhile
 * and takes the city in parts, so the windows, the agent and the timers are answered throughout, and the city shown
 * stays until the new one is ready. Below it the main thread loads at once, as before. Measured (2026-11): in the main
 * thread a new analysis blocks the event loop 34 ms at 0.45 MB, 56 ms at 1.3 MB, 200 ms at 3.5 MB (2,000 types), 4 s at
 * 184 MB (100,000 types); in the worker about 15 to 50 ms at any size, but the load takes some 50 ms longer (the first one
 * some 160 ms: the thread starts) and the thread holds another copy of the model. So small models (a sample, a test, a
 * small solution) stay in the main thread, where nothing they cost reaches 50 ms in one block.
 */
export const BUILD_WORKER_BYTES = 512 * 1024;
/** What the status says while the model worker builds a city (`ModelStatus.message`). */
const BUILDING_TEXT = "building the city";
/**
 * Way 2: the provider counted all its documents and still works (AICB on a large solution: 20 to 30 s for relations,
 * metrics and the file, without any notification). Said instead of a 100 % that stands still.
 */
export const FINISHING_TEXT = "finishing the analysis: relations, metrics and the model file";
const BUILDING_NEXT_TEXT = "building the city of the new analysis; the city shown is the previous analysis until then";
const RELAYING_TEXT = "laying out the city again";
const RESURVEYING_TEXT = "surveying the city anew; the city shown stays until then";
/** The refusal of a resurvey that would move nothing. */
const FRESH_TEXT = "The city is laid out fresh already: a fresh layout puts every building where it stands, so nothing would move.";
const UNDOING_TEXT = "putting the city back as it was before it was surveyed anew";

/** A resurvey or its undo under way, until its city is shown. */
interface Resurveying {
  kind: "resurvey" | "undo";
  path: string;
  /** The plan the city stood on when it began: the backup of a resurvey (followed by a new analysis meanwhile). */
  before: CityPlan;
  /** The city shown when it began, to count the buildings that move. */
  city: CityPackage;
  requestId: string | undefined;
  reply: ((m: ServerMessage) => void) | null;
  /** The city is being laid out for it (the backup is kept): the next city of its model file shown is its. */
  laid: boolean;
  /** Undo: the resurvey it takes back, put back if the undo fails. */
  undone?: Resurveyed;
  /** Resurvey: `before` followed the renames of a new analysis after the backup was written (it is written again). */
  followed?: true;
}

/** The last resurvey of a model file while it can be undone (`ResurveyState.undo`). */
interface Resurveyed {
  /** The plan before it; null when it is in the backup file only (after a restart), read at undo. */
  before: CityPlan | null;
  /** The plan it made: undo is possible while the plan is this one. */
  after: CityPlan;
  info: ResurveyInfo;
}

type Refusal = { code: string; text: string };

export interface ServerOptions extends HttpOptions {
  /** Base directory for model files (default ~/.codecivitas). */
  home?: string;
  /** The city chronicle (`chronicle.ts`): its times (tests), or false for none. */
  chronicle?: Pick<ChronicleKeeperOptions, "gapMs" | "delayMs" | "seenWriteMs" | "endWriteMs" | "mainTypes"> | false;
  ackTimeoutMs?: number;
  /** Open the default browser on the first `open`. Default true. */
  openBrowser?: boolean;
  /** Opens a URL in the browser; tests replace it. Default: the system's default browser. */
  launchBrowser?: (url: string) => void;
  /** Poll interval for the model file. Default 500 ms. */
  pollMs?: number;
  /**
   * Way 2: starts the provider that writes the model file (e.g. AICB). Called once, on the first `open` of a
   * solution; the provider lives until `close`. Without it the server waits for the file (way 1). `env` holds the
   * variables for its process (`AICB_FOOTPRINT_DIR` of the solution).
   */
  modelProvider?: (context?: { env: Record<string, string> }) => Promise<ModelProvider>;
  /** The agent's trail (`trail.ts`): its times (tests), or false for none. */
  trail?: Pick<ServerTrailOptions, "pollMs" | "publishMs" | "now"> | false;
  /** How long an order waits for its line in the file before it counts as not seen. Default 10 minutes. */
  orderWaitMs?: number;
  /** How often the files of open orders are looked at. Default 1 s. */
  orderPollMs?: number;
  /**
   * The smallest model (types, the larger of the two) whose comparison after the load runs in the model worker, which
   * then holds every model of this size from its load on; false: always in the main thread. Default
   * `COMPARE_WORKER_TYPES`. A worker that fails leaves the comparison to the main thread.
   */
  compareWorker?: number | false;
  /**
   * Lays out the city after the steps of every proposal with moves or splits in the model worker (`ModelWorker`), at any
   * size, and sends the lots of that layout a moment after the preview. Default true; false: the preview estimates in
   * the main thread where no lot is free, up to `ESTIMATE_TYPES_MAX` types, as before.
   */
  lotWorker?: boolean;
  /**
   * The smallest model file (bytes) whose city is built in the model worker (`BUILD_WORKER_BYTES`, the default); false:
   * always in the main thread. Needs the model worker (not both `compareWorker` and `lotWorker` false).
   */
  buildWorker?: number | false;
  /** Following the source files for the buildings under construction (`source-watch.ts`); false: not at all. */
  sources?: SourceTrackerOptions | false;
  /**
   * Whether the analysis shown is older than the code (`freshness.ts`), and on way 2 when the server
   * analyses again by itself; false: neither. Needs the sources followed. Default: on, with its own times.
   */
  freshness?: FreshnessOptions | false;
  /** The Git history for the lens Hotspots (`churn.ts`); false: none. Default: on when the sources are followed. */
  churn?: ChurnOptions | false;
  /** Measured test coverage (`coverage.ts`): how often the files are checked, the size read. */
  coverage?: CoverageOptions;
  /** The quiet time after a saved source file before the diagnostics run (ms; tests). Default `LIVE_DEBOUNCE_MS`. */
  liveDebounceMs?: number;
  /**
   * Way 2: after an export that did not load the solution, it is loaded in the background after this long (ms), so the
   * first runtime call and the next export do not wait for it. False: never. Default `WARMUP_DELAY_MS`; the
   * environment variable `CODECIVITAS_WARMUP=0` turns it off.
   */
  warmUpDelayMs?: number | false;
  /** The longest `wait` of `codecivitas_tour` (ms). Default `TOUR_WAIT_MS` (50 s). */
  tourWaitMs?: number;
  /** How long the step of a following view waits for the leading one (ms; tests). Default `FOLLOWER_STEP_MS` (8 s). */
  tourFollowerStepMs?: number;
  /**
   * Started from the terminal without a provider (way 1 without an agent of its own): `missing`
   * when AICB was not found (the last analysis is shown, nothing analyses it again), `off` when the user started
   * without AICB on purpose (`--no-aicb`). The start check says so (`StartInfo.aicb`). Ignored with `modelProvider` and
   * for a server of an agent (`servesAgent`). Default `off`.
   */
  aicbAbsent?: "missing" | "off";
}

/** A comparison in a worker, and its end: the stores have followed, or the main thread took over. */
interface CompareRun {
  run: WorkerComparison | null;
  settled: Promise<void>;
}

interface Watch {
  path: string;
  solutionDir: string | null;
  mtimeMs: number;
  timer: NodeJS.Timeout;
}

/** A city built in the model worker: a new analysis or a re-layout, until its store is shown. */
interface CityBuild {
  path: string;
  solutionDir: string | null;
  /** The store laid out again; undefined for a new analysis. */
  same: ModelStore | undefined;
  /** The time of change of the model file when the build began. */
  fileTime: number;
  /** Not wanted any more (a newer analysis, `close`): nothing of it is shown. */
  stopped: boolean;
  /** A re-layout was asked for meanwhile: made from the city shown once this one ends. */
  again: boolean;
  /** Stops what runs for it in the worker. */
  cancel: () => void;
  /** True when its store was shown. */
  done: Promise<boolean>;
  /**
   * The comparison of the analysis shown that still waited when the build began: set aside, and scheduled again when
   * the build is not shown (a newer analysis that cannot be read, `close`), so the analysis shown keeps its changes.
   */
  suspended: Comparison | null;
}

/** A comparison of two analyses still to be made (`scheduleComparison`). */
interface Comparison {
  before: Model;
  after: Model;
  since: string;
  lotOf: (id: string) => LotBox | undefined;
  lots: () => Float32Array;
  /** `geometryNo` when the lots were taken: a resurvey since puts them in another city. */
  geometry: number;
}

/** What a new analysis is compared with (`comparisonBasis`): the analysis the stores stand on. */
interface Basis {
  model: Model;
  since: string;
  lotOf: (id: string) => LotBox | undefined;
  /** The lots of its city by type, for the worker (`typeLots`). */
  lots: () => Float32Array;
  /** `geometryNo` when its city was shown. */
  geometry: number;
}

/** What `showStore` needs to show a store a load made. */
interface Shown {
  path: string;
  solutionDir: string | null;
  same: ModelStore | undefined;
  store: ModelStore;
  fileTime: number;
  /** The size of the model file as it was read. */
  size: number;
  previous: { store: ModelStore } | null;
  basis: Basis | null;
  /** The comparison made before the layout (a type ID went), else null. */
  early: ModelChanges | null;
  solution: string | null;
  /** The file as read, for the model worker to hold the model (the load in the main thread). */
  bytes: Uint8Array | null;
  chronicleBytes: Uint8Array | null;
  /** Built in the model worker, which holds the model already. */
  inWorker: boolean;
  /** The JSON text of the plan, made by the model worker: the plan file is written from it without blocking. */
  planText?: Uint8Array | null;
}

export class CodeCivitasServer {
  readonly hub: ViewHub;
  readonly endpoint: LocalEndpoint;
  /**
   * Set at the start of `close`. Work that was under way then (a load from the watch or an export, a re-layout after a
   * comparison or an acceptance, an `open` still binding its port) ends early instead of starting timers, watchers or
   * threads again.
   */
  private closed = false;
  private watch: Watch | null = null;
  /** When the server last opened the window in the browser (ms), so a scene right after `open` can wait for it. */
  private browserOpenedAt = 0;
  private solution: SolutionInfo | null = null;
  /**
   * City plan of the last layout per model file. A reload of the same file continues that plan, so the city does
   * not rearrange itself when the model changes; the plan is also written to disk (`plans.ts`), so the next start
   * of the server continues it too.
   */
  private readonly plans = new Map<string, CityPlan | null>();
  private provider: Promise<ModelProvider> | null = null;
  /** The provider of way 2 writes the relations between members in the compact form; null: none started yet. */
  private providerCompacts: boolean | null = null;
  /** Way 2 asks for the tests per building (`testedBy`, about a fifth of a large model) only once a view wants them. */
  exportTestedBy = false;
  /** Way 2 asks for the compiler diagnostics (an in-memory compilation, about 11 s on a large solution) only on request. */
  exportDiagnostics = false;
  /** Way 2 asks for the findings of the insight producers (about 2.7 s more on a large solution) only on request. */
  exportInsights = false;
  /** Above this size a model file leaves out the relations between members (`export-size.ts`); null: `modelSizeLimit()`. For tests. */
  modelSizeLimitBytes: number | null = null;
  /** Follows the files of orders while a solution is open. */
  private orderTimer: NodeJS.Timeout | null = null;
  /** Time of change of the order's file when it was last read, per order. */
  private readonly orderFileTimes = new Map<number, number>();
  private exportRun: AbortController | null = null;
  /** The zoning of the solution now open; an input of every layout of its models. */
  private zoningStore: ZoningStore | null = null;
  /** The settings of the solution shown (the layer direction), opened with the zoning's key. */
  private settingsStore: SolutionSettings | null = null;
  /** The planning of the city by the agent: offer, batches, suggestions. */
  readonly planning = new CityPlanning();
  private relayoutTimer: NodeJS.Timeout | null = null;
  /** Swaps, moves and resets of the build mode since the last `look`. */
  private readonly buildLog = new BuildLog();
  /**
   * The model file of the store now shown and its time of change when it was read, so a re-layout can skip reading it;
   * `since` is when that analysis was made (its `analyzedAt`, else when it was read), for "Changes since".
   */
  private loadedFile: {
    path: string;
    mtimeMs: number;
    store: ModelStore;
    since: string;
    /** The size of the file when it was read (bytes): whether its re-layouts run in the model worker. */
    size: number;
  } | null = null;
  /** The city the model worker builds now (one at most); the store shown stays until it is ready. */
  private building: CityBuild | null = null;
  /** What changed since the previous analysis of the model file now shown; null before its second analysis. */
  private modelChanges: ModelChanges | null = null;
  /**
   * The model `modelChanges` compared the one shown with: the previous analysis, or the one before it. Only
   * told apart, never read: held weakly, so it does not keep an analysis in memory that nothing else needs.
   */
  private modelChangesFrom: WeakRef<Model> | null = null;
  /**
   * A comparison still to be made: the previous model and the one now shown. It runs `COMPARE_DELAY_MS` after the load,
   * or at once when `look` asks first, and lets the previous model go.
   */
  private pendingComparison: {
    before: Model;
    after: Model;
    since: string;
    lotOf: (id: string) => LotBox | undefined;
    /** The lots of the previous city by type, for the worker (`typeLots`). */
    lots: () => Float32Array;
    /** `geometryNo` of the city the lots were taken from. */
    geometry: number;
    timer: NodeJS.Timeout | null;
    /** The comparison running in a worker, and its end (the stores have followed, or the main thread took over). */
    worker: CompareRun | null;
  } | null = null;
  /**
   * Holds the model shown from `compareWorker` types on and compares it with the next analysis; lays out the city after
   * the steps of proposals (for small models started with the first one, stopping when idle).
   */
  private readonly modelWorker: ModelWorker | null;
  /** Models whose city was built in the model worker (`buildWorker`): it holds them, so it also compares them. */
  private readonly builtThere = new WeakSet<Model>();
  /** Plan files being written without blocking (`writePlanLater`), and the plan to write next. */
  private readonly planWrites = new Map<string, { next: { plan: CityPlan; text: Uint8Array | null } | null; done: Promise<void> }>();
  /** IDs the selection follows with the next re-layout: a comparison after the load changed the plan or the zoning. */
  private followNext: IdFollow | null = null;
  /** Tells the window when the agent stops counting as planning. */
  private planningTimer: NodeJS.Timeout | null = null;
  /** Counts the analyses loaded (re-layouts not), so the acceptance knows which comparison of two analyses is its own. */
  private analysisNo = 0;
  /** The analysis whose comparison with its previous one `modelChanges` holds. */
  private modelChangesNo = -1;
  /**
   * Orders made from the model now shown, by snapshot key. With the next analysis this model is the previous
   * one, which is compared with the new one anyway: the acceptance of these orders takes that comparison and the model
   * in memory instead of reading the snapshot and comparing again. Only the model now shown is held, never older ones.
   */
  private orderedFrom: { model: Model; keys: Set<string> } | null = null;
  /** The acceptance still to be made for the analysis now shown (`ACCEPT_DELAY_MS` after its load, or when look asks). */
  private pendingAcceptance: {
    no: number;
    model: Model;
    previous: Model | null;
    keys: Set<string>;
    only: ((p: StoredProposal) => boolean) | undefined;
    timer: NodeJS.Timeout | null;
  } | null = null;
  /** The acceptance running now. */
  private acceptanceRun: Promise<void> | null = null;
  /** The last acceptance that judged something: how long it took and what it reused. For the log, tests and the report. */
  lastAcceptance: { ms: number; judged: number; reused: number; missing: number } | null = null;
  /** The source files of the solution shown: what is under construction since the last commit. */
  readonly sources: SourceTracker | null;
  /** Whether the analysis shown is older than the code, and on way 2 when the next one starts by itself. */
  readonly freshness: FreshnessTracker | null;
  /**
   * The export started last (way 2) and when: a model file of that path written after its start comes from it, so the
   * analysis it holds counts from that start (`analysisTime`). Kept after it ended.
   */
  private exportClock: { path: string; startedAt: number } | null = null;
  /** The solution the running export analyses (way 2). */
  private exportSolution: string | null = null;
  /** The export of `open` runs while the model on disk is shown: the chronicle waits for its analysis. */
  private openExport = false;
  /** The analysis (`analysisNo`) whose notes of the analyser `look` named last; they are named once per analysis. */
  private notesToldNo = -1;
  /** Way 1: the domain map the user saved for the agent to write, until the analysis carries it. */
  private domainAsk: DomainRulesAsk | null = null;
  /** Way 1: layer rules the user saved in the window, until the solution's file holds them. */
  private layerAsk: LayerRulesAsk | null = null;
  /** Way 1: a domain map saved or a part turned on in the window since the last look (the hint of every tool result). */
  private askedUnread = false;
  /** The start check: the facts of this start per solution, "Later" and the asks of the user. */
  private readonly starts = new StartKeeper();
  /** An agent started this server over MCP (`servesAgent`): way 1 with the agent's own AICB. */
  private agentHost = false;
  /** When this server was made: a model file written after it was written while it ran (ms since 1970). */
  private readonly createdAt = Date.now();
  /** The last scene of the agent the window confirmed, with what it said it shows (for `look` in the lens Relations). */
  private lastShown: { scene: ResolvedScene; report: ViewReport; at: number } | null = null;
  /** The history of the sources for the lens Hotspots: read from Git after each load, kept per HEAD. */
  readonly churn: ChurnTracker | null;
  /** Measured test coverage: the coverage file named or found, laid onto the model shown. */
  readonly coverage: CoverageTracker;
  /** The agent's trail: footprints and light cone, or null when switched off. */
  readonly trail: ServerTrail | null;
  /** The tour player: the running tour, its stations in the window, questions of the user, saved tours. */
  readonly tours: TourPlayer;
  /** The city chronicle: what changed since the user's last visit, kept per solution in the home directory. */
  readonly chronicle: ChronicleKeeper | null;
  /**
   * The symbol index of the analysis shown and the lookups of its store, built in short turns right after its load
   * (`warmSymbolIndex`, `ModelStore.warmLookups`).
   */
  private indexWarm: Slices | null = null;
  /** The model whose index `indexWarm` builds, and whether its turns still run. */
  private indexWarmOf: Model | null = null;
  private indexWarming = false;
  /** The findings of the lens Architecture for the city shown, on their way from the model worker. */
  private architecture: { city: CityPackage; style: LayerStyle; timer: NodeJS.Timeout | null; run: WorkerArchitecture | null; settled: Promise<void>; start: () => void; end: () => void } | null = null;
  /** A resurvey or its undo under way: the city shown stays until its city is shown. */
  private resurveying: Resurveying | null = null;
  /** The last resurvey per model file while it can be undone: the plan it made is still the plan. */
  private readonly resurveys = new Map<string, Resurveyed>();
  /** What the user did last, a resurvey or its undo, for `look` once. */
  private resurveyNews: { info: ResurveyInfo; moves: CityMoves } | null = null;
  /** Counts the resurveys and undos shown: the lots of a comparison made before the last one lie in another city. */
  private geometryNo = 0;
  /** The lots of the lens Changes a resurvey took away, for its undo, while `modelChanges` is still `of`. */
  private lotsKept: { of: ModelChanges; city: CityChanges } | null = null;
  /** The land of a fresh layout of the analysis shown (`analysisNo`) with the zoning of then (its entries as JSON). */
  private freshLand: { no: number; zoning: string; land: LandSize | null; done: Promise<void>; run: WorkerFresh | null; city: CityPackage; same: boolean | null } | null = null;
  /** The measure of a fresh layout a moment after a city is shown (`measureFreshIdle`). */
  private freshIdle: NodeJS.Timeout | null = null;
  /** The analysis for which `look` measured whether a fresh layout would be more compact (once per analysis). */
  private compactToldNo = -1;
  /** The model file whose resurvey the user undid in this run: `look` suggests no resurvey of it again (the user chose). */
  private compactDeclined: string | null = null;
  /** The plan each plan file holds as far as this run knows (read or written), so a backup can copy the file. */
  private readonly diskPlans = new Map<string, CityPlan>();
  /** The stamp of each plan file as this run last read or wrote it (`fileStamp`), to see what another CodeCivitas wrote. */
  private readonly planStamps = new Map<string, string | null>();

  /** The provider's runtime calls. */
  private live!: LiveCalls;
  /** The warnings of the last export per model file: AICB says them only in the export's answer. */
  private readonly exportNotes = new Map<string, { revision?: string; warnings: string[] }>();

  constructor(private readonly options: ServerOptions = {}) {
    // The first `toLocaleString` of a process loads the locale data (16 to 20 ms): here, not in the turn that shows
    // the first city.
    (0).toLocaleString("en-US");
    this.sources = options.sources === false ? null : new SourceTracker({ ...(options.log ? { log: options.log } : {}), ...options.sources });
    this.freshness = this.sources && options.freshness !== false ? new FreshnessTracker(options.freshness ?? {}) : null;
    if (this.sources) {
      const sources = this.sources;
      this.sources.onChange = (info) => this.hub.setConstruction(info);
      // An order's line shows as soon as its file is saved, not at the next poll; so does an analysis older than the code.
      this.sources.onFiles = () => {
        this.live?.sources(sources.changes());
        this.checkOrdersKept();
        this.freshness?.heard(sources.changes());
        // A file saved after the measurement makes its buildings' coverage possibly out of date.
        this.coverage.restale();
      };
      this.sources.onHead = () => this.freshness?.headMoved();
    }
    if (this.freshness) {
      this.freshness.onChange = (info) => {
        const s = this.hub.status;
        if (s.state !== "ready") return;
        const next: ModelStatus = { ...s };
        if (info) next.freshness = info;
        else delete next.freshness;
        this.hub.setStatus(next);
      };
      this.freshness.onDue = (why) => this.reanalyse(why);
    }
    this.hub = new ViewHub({ serverVersion: SERVER_VERSION, ...(options.ackTimeoutMs !== undefined ? { ackTimeoutMs: options.ackTimeoutMs } : {}) });
    const churn = options.churn ?? (options.sources === false ? false : {});
    this.churn = churn === false ? null : new ChurnTracker({ ...(options.log ? { log: options.log } : {}), ...churn });
    if (this.churn) this.churn.onChange = (c, city) => this.hub.setChurn(c, city);
    this.coverage = new CoverageTracker({ ...(options.log ? { log: options.log } : {}), listed: (model) => refactorList(model)?.entries.map((e) => e.member) ?? [], ...options.coverage });
    this.coverage.onChange = (info) => {
      this.hub.setCoverage(info);
      // The tour "Where to repair first?" weighs the coverage: the list of tours says what it can make now.
      if (info?.state !== "pending") this.tours?.builtinsChanged();
    };
    this.hub.coverageHandler = (message, reply) => this.coverageRequest(message, reply);
    this.hub.coverageDetails = (model, typeId) => this.coverage.detailsOf(model, typeId);
    this.trail =
      options.trail === false
        ? null
        : new ServerTrail({
            home: this.home,
            way: () => (this.options.modelProvider ? "provider" : "agent"),
            publish: (message) => this.hub.setTrail(message),
            ...(options.log ? { log: options.log } : {}),
            ...options.trail,
          });
    this.hub.zoningHandler = (message, reply) => this.build(message, reply);
    this.hub.reanalyzeHandler = (message, reply) => this.reanalyzeRequest(message.requestId, reply);
    this.hub.startCheckHandler = (message, fromUser, reply) => this.startCheckRequest(message, fromUser, reply);
    this.hub.resurveyHandler = (message, reply) => this.resurveyRequest(message, reply);
    this.hub.layerStyleHandler = (message, reply) => this.layerStyleRequest(message, reply);
    this.hub.exportPartsHandler = (message, reply) => this.exportPartsRequest(message, reply);
    this.hub.domainRulesHandler = (message, reply) => void this.domainRulesRequest(message, reply);
    this.hub.layerRulesHandler = (message, reply) => void this.layerRulesRequest(message, reply);
    this.hub.statusDecor = (status) => this.decorateStatus(status);
    this.hub.proposalHandler = (message, reply, viewId) => this.proposalRequest(message, reply, viewId);
    this.tours = new TourPlayer({
      hub: this.hub,
      solutionDir: () => this.solution?.dir ?? this.hub.modelStore?.solutionDir ?? null,
      report: (o) => this.reportText(o),
      windowStarting: () => this.windowStarting(),
      agent: () => this.hub.agent,
      // The warm-up of the model shown while it still runs; null once it ended, however it ended (built, stopped by
      // close, failed): then the check builds what is left, as any command does.
      whenIndexed: () => (this.indexWarming && this.indexWarmOf === this.hub.modelStore?.model ? this.indexWarm!.done : null),
      builtinTours: () => [
        { name: REPAIR_TOUR_NAME, make: () => this.repairTour() },
        { name: REVIEW_TOUR_NAME, make: () => this.changedByRiskTour(), prepare: () => this.startReviewForTour() },
      ],
      ...(options.tourWaitMs !== undefined ? { waitMs: options.tourWaitMs } : {}),
      ...(options.tourFollowerStepMs !== undefined ? { followerStepMs: options.tourFollowerStepMs } : {}),
    });
    this.hub.tours = this.tours.hooks;
    // The provider's runtime calls: way 2 only.
    this.live = new LiveCalls({
      provider: options.modelProvider ? () => this.runningProvider() : null,
      solution: () => this.solution?.path ?? null,
      store: () => this.hub.modelStore,
      exportRunning: () => (this.exportRun ? this.exportDone : null),
      changedSinceAnalysis: () => this.freshness?.changedPaths() ?? [],
      proposal: (id) => this.hub.proposals?.get(id),
      git: options.sources === false ? "git" : (options.sources?.git ?? "git"),
      afterSave: {
        read: () => this.settings()?.diagnosticsAfterSave ?? true,
        write: (on) => {
          const settings = this.settings();
          if (!settings) throw new Error("no solution is open");
          if (settings.setDiagnosticsAfterSave(on)) this.options.log?.(`diagnostics after a save: ${on ? "on" : "off"}`);
        },
      },
      publish: (info) => this.hub.setLive(info),
      startTour: (tour) => this.tours.playMade(tour),
      reviewChanged: () => this.tours?.builtinsChanged(),
      ...(options.log ? { log: options.log } : {}),
      ...(options.liveDebounceMs !== undefined ? { debounceMs: options.liveDebounceMs } : {}),
      ...(options.warmUpDelayMs !== undefined ? { warmUpDelayMs: options.warmUpDelayMs } : process.env.CODECIVITAS_WARMUP === "0" ? { warmUpDelayMs: false as const } : {}),
    });
    this.hub.liveHandler = (message, reply) => this.live.handle(message, reply);
    // The changed lines in the code panel (idea 3): Git as for the buildings under construction and the review.
    this.hub.sourceChangesHandler = (source, reply) =>
      void changesOfSource({
        git: options.sources === false ? "git" : (options.sources?.git ?? "git"),
        store: this.hub.modelStore,
        source,
        review: this.live.reviewInfo,
        savedSince: this.freshness?.changedPaths() ?? [],
      })
        .then((changes) => changes && reply(changes))
        .catch((e: unknown) => this.options.log?.(`changed lines failed: ${(e as Error).message}`));
    this.endpoint = new LocalEndpoint(this.hub, options);
    this.modelWorker = options.lotWorker === false && options.compareWorker === false ? null : new ModelWorker();
    this.chronicle = options.chronicle === false ? null : new ChronicleKeeper({ home: this.home, publish: (info) => this.hub.setChronicle(info), worker: this.modelWorker, ...(options.log ? { log: options.log } : {}), ...options.chronicle });
    this.hub.signs = (kind, at) => this.chronicle?.sign(kind, at);
  }

  get url(): string {
    return this.endpoint.url;
  }

  /** Who this server is, as `/health` says it (not a secret): the command line names it in its lock. */
  get instance(): string {
    return this.endpoint.instance;
  }

  /**
   * For `codecivitas_open`: a sentence when the user has a window of their own on this file, started
   * from the command line (its lock in the home names another process that runs), else null.
   */
  userWindowLine(path: string): string | null {
    const other = userWindowOn(this.home, path);
    if (!other) return null;
    return `The user already has a CodeCivitas window on this solution, started from the command line (http://localhost:${other.port}, process ${other.pid}); you steer only the window above, so ask the user to look there (both keep the same plans and notes).`;
  }

  private get home(): string {
    return this.options.home ?? join(homedir(), ".codecivitas");
  }

  /**
   * The home folder holds what the server keeps of the user's solutions (bookmarks, notes, plans, snapshots of models,
   * the chronicle): on Linux and macOS only its owner may open it (0700), as a folder the server makes and as the
   * default folder made by an earlier version (0755 under the usual umask). A folder passed in `home` keeps its rights
   * once it exists. Windows keeps the rights of the user's profile.
   */
  /** The variables an AICB this server starts for a solution gets (way 2): where its footprint lines go. */
  trailEnvFor(solutionPath: string): Record<string, string> {
    if (!this.trail) return {};
    this.ensureHome();
    return this.trail.envFor(solutionPath);
  }

  /** The provider of way 2, started once (and again after it ended); its own footprint lines are not the agent's. */
  private startProvider(): Promise<ModelProvider> {
    if (this.provider) return this.provider;
    const since = Date.now();
    const solution = this.solution?.path;
    const started = this.options.modelProvider!({ env: solution ? this.trailEnvFor(solution) : {} });
    this.provider = started;
    void started.then(
      (p) => {
        this.trail?.ownTrack(p.footprints, since);
        this.providerCompacts = p.compactsMemberEdges === true;
        if (this.provider === started) this.live.providerReady(p);
        // The start check: AICB runs.
        if (this.starts.aicbFailed(null)) this.startChanged();
      },
      (e: unknown) => {
        // AICB could not start (not found, too old, no export tool): the start check offers to set it up.
        if (this.provider === started && this.starts.aicbFailed((e as Error)?.message ?? String(e))) this.startChanged();
      },
    );
    return started;
  }

  /**
   * The provider for a call outside the export: one whose process ended since its start (a crash, an update of AICB, or
   * closed) is replaced by a fresh one, as the export does, so the next call answers again.
   */
  private async runningProvider(): Promise<ModelProvider> {
    let started = this.startProvider();
    try {
      let provider = await started;
      if (!provider.closed) return provider;
      if (this.provider === started) this.provider = null;
      started = this.startProvider();
      provider = await started;
      return provider;
    } catch (e) {
      if (this.provider === started) this.provider = null;
      throw e;
    }
  }

  private ensureHome(): void {
    if (process.platform === "win32") return;
    const home = this.home;
    try {
      if (!existsSync(home)) mkdirSync(home, { recursive: true, mode: 0o700 });
      else if (this.options.home === undefined && (statSync(home).mode & 0o077) !== 0) chmodSync(home, 0o700);
    } catch (e) {
      this.options.log?.(`home folder: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
    }
  }

  /** Where the model for a solution is expected (way 1). */
  modelPathFor(solutionPath: string): string {
    return modelPathIn(this.home, solutionPath);
  }

  /** The plan for a model file: from this run, else from disk, else none (the layout starts fresh). */
  private planFor(modelPath: string): CityPlan | null {
    if (this.plans.has(modelPath)) this.planFromOther(modelPath);
    else {
      const file = planPathFor(this.home, modelPath);
      // A plan of the earlier naming (named after where the home stood) is taken over once.
      if (!existsSync(file)) adoptLegacyPlan(this.home, modelPath, this.options.log);
      this.planStamps.set(file, fileStamp(file));
      const plan = readPlan(file);
      this.plans.set(modelPath, plan);
      if (plan) {
        this.diskPlans.set(file, plan);
        this.resumeResurvey(modelPath, file, plan);
      }
    }
    return this.plans.get(modelPath) ?? null;
  }

  /**
   * Two CodeCivitas on one home (a window started from the command line beside the agent's MCP server): a plan the
   * other one wrote since this run last read or wrote the file is the basis of the next layout here, so
   * what was moved there is continued, not undone. Not while a resurvey of that file runs here or a plan of it is being
   * written. Two plans are not merged: each is a whole layout, and the later one is the newer intent.
   */
  private planFromOther(modelPath: string): void {
    const file = planPathFor(this.home, modelPath);
    if (!this.planStamps.has(file) || this.planWrites.has(file) || this.resurveying?.path === modelPath) return;
    const stamp = fileStamp(file);
    if (stamp === null || stamp === this.planStamps.get(file)) return;
    this.planStamps.set(file, stamp);
    const plan = readPlan(file);
    if (!plan) return;
    this.plans.set(modelPath, plan);
    this.diskPlans.set(file, plan);
    this.options.log?.(`city plan: another CodeCivitas wrote ${basename(file)}; the next layout continues from it`);
  }

  /** Before a plan is written: one another CodeCivitas wrote meanwhile is replaced, and the log says so. */
  private noteOtherPlan(file: string): void {
    const known = this.planStamps.get(file);
    if (known === undefined) return;
    const stamp = fileStamp(file);
    if (stamp !== null && stamp !== known) this.options.log?.(`city plan: another CodeCivitas wrote ${basename(file)} during this layout; this layout replaces it`);
  }

  /** Keeps the plan of a layout; writes it only when it changed. A plan that cannot be written lasts for this run. */
  private keepPlan(modelPath: string, plan: CityPlan, text: Uint8Array | null = null): void {
    const before = this.plans.get(modelPath);
    this.plans.set(modelPath, plan);
    // The undo of a resurvey lapses once the plan is another than the one it made; its backup stays.
    const last = this.resurveys.get(modelPath);
    if (last && plan !== last.after && !samePlan(plan, last.after)) this.resurveys.delete(modelPath);
    if (before === plan) return;
    const file = planPathFor(this.home, modelPath);
    // The text of a plan the model worker laid out is written without blocking, and so is every plan of that file while
    // one is written, so that they reach the file in their order.
    if (text || this.planWrites.has(file)) return this.writePlanLater(file, plan, text);
    // Compared without serializing (L: 44 → 6 ms); the plan is serialized once, and only when it is written.
    if (before && samePlan(before, plan)) {
      if (this.diskPlans.get(file) === before) this.diskPlans.set(file, plan);
      return;
    }
    try {
      this.noteOtherPlan(file);
      writePlan(file, plan);
      this.planStamps.set(file, fileStamp(file));
      this.diskPlans.set(file, plan);
    } catch (e) {
      this.diskPlans.delete(file);
      this.options.log?.(`could not keep the city plan: ${(e as Error).message}`);
    }
  }

  /** Writes plans of one file one after the other without blocking; of those that wait, only the last is written. */
  private writePlanLater(file: string, plan: CityPlan, text: Uint8Array | null): void {
    const waiting = this.planWrites.get(file);
    if (waiting) {
      waiting.next = { plan, text };
      return;
    }
    const entry: { next: { plan: CityPlan; text: Uint8Array | null } | null; done: Promise<void> } = { next: { plan, text }, done: Promise.resolve() };
    this.planWrites.set(file, entry);
    entry.done = (async () => {
      while (entry.next) {
        const n = entry.next;
        entry.next = null;
        try {
          this.noteOtherPlan(file);
          await writePlanText(file, n.text ?? new TextEncoder().encode(JSON.stringify(n.plan)));
          this.planStamps.set(file, fileStamp(file));
          this.diskPlans.set(file, n.plan);
        } catch (e) {
          this.diskPlans.delete(file);
          this.options.log?.(`could not keep the city plan: ${(e as Error).message}`);
        }
      }
      this.planWrites.delete(file);
    })();
  }

  /** Waits until every plan kept is in its file (tests, `close`). */
  async plansWritten(): Promise<void> {
    while (this.planWrites.size > 0) await Promise.all([...this.planWrites.values()].map((w) => w.done));
  }

  /** The bookmarks belong to the solution; a model file opened on its own uses the solution it names. */
  private useBookmarks(solution: string | null): void {
    this.useNotes(solution);
    this.useTodos(solution);
    this.useUnderstood(solution);
    this.useProposals(solution);
    if (!solution) return this.hub.setBookmarks(null);
    if (this.hub.bookmarks?.path === bookmarkPathFor(this.home, solution)) return;
    this.hub.setBookmarks(BookmarkStore.open(this.home, solution));
  }

  /** So does the to-do list. */
  private useTodos(solution: string | null): void {
    if (!solution) return this.hub.setTodos(null);
    if (this.hub.todos?.path === todosPathFor(this.home, solution)) return;
    this.hub.setTodos(TodoStore.open(this.home, solution));
  }

  /** So do the types the user marked as understood; their states are judged again with every call. */
  private useUnderstood(solution: string | null): void {
    if (!solution) return this.hub.setUnderstood(null);
    const same = this.hub.understood?.path === understoodPathFor(this.home, solution);
    this.hub.setUnderstood(same ? this.hub.understood : UnderstoodStore.open(this.home, solution, this.options.log));
  }

  /** So do the proposals. */
  private useProposals(solution: string | null): void {
    if (!solution) {
      this.orderedFrom = null;
      this.hub.proposals?.stop();
      return this.hub.setProposals(null);
    }
    if (this.hub.proposals?.path === proposalsPathFor(this.home, solution)) return;
    this.orderedFrom = null;
    this.dropAcceptance();
    this.hub.proposals?.stop();
    // The city plan places moves and splits of a preview (lots for the ghosts of the window).
    this.hub.setProposals(
      ProposalStore.open(this.home, solution, {
        plan: () => this.hub.modelStore?.plan,
        // The preview lays the city out after the steps with the zoning of the city now shown: in the worker for every
        // move and split (the worker reads the model file while it is the model shown), else where no lot is free.
        ground: () => {
          const store = this.hub.modelStore;
          if (!store) return null;
          const loaded = this.loadedFile;
          const file = loaded && loaded.store.model === store.model ? { path: loaded.path, mtimeMs: loaded.mtimeMs } : null;
          return { city: store.city, zoning: store.zoning?.layout ?? null, model: store.model, file };
        },
        layouts: this.options.lotWorker === false ? null : this.modelWorker,
        placed: () => this.hub.broadcastProposals(),
        ...(this.options.log ? { log: this.options.log } : {}),
      }),
    );
  }

  /**
   * The zoning belongs to the solution too. While the home has none, the one the repository brings in
   * `.codecivitas/zoning.json` is shown (`zoning-file.ts`).
   */
  private useZoning(solution: string): ZoningStore {
    if (this.zoningStore?.path !== zoningPathFor(this.home, solution)) {
      this.zoningStore = ZoningStore.open(this.home, solution, { seed: repositoryZoningSeed(solution, this.options.log) });
      // What the user did in the build mode belongs to the solution it was done in.
      this.buildLog.clear();
    }
    return this.zoningStore;
  }

  /** The zoning of the solution now open, or null before a model was loaded. */
  get zoning(): ZoningStore | null {
    return this.zoningStore;
  }

  // --- the layer direction of the solution -------------------------------------------------------------------

  /** The settings of the solution of the model shown (the zoning's key), or null while none is shown. */
  private settings(): SolutionSettings | null {
    const store = this.hub.modelStore;
    const key = this.solution?.path ?? store?.solutionKey;
    if (!key) return null;
    if (this.settingsStore?.path !== settingsPathFor(this.home, key)) this.settingsStore = SolutionSettings.open(this.home, key);
    return this.settingsStore;
  }

  /** The layer direction the lenses Architecture and Layers judge with: the user's setting for the solution, else auto. */
  get layerStyle(): LayerStyle {
    return this.settings()?.layerStyle ?? "auto";
  }

  /**
   * The window's `layerStyle`: keeps the direction for the solution, has the model worker judge the city with it and
   * sends the status with it. Refused with `invalid` (not one of the three) or `no-model`.
   */
  private layerStyleRequest(message: { requestId?: string; style: unknown }, reply: (m: ServerMessage) => void): void {
    const requestId = message.requestId;
    const fail = (code: string, text: string) => reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code, message: text });
    if (!isLayerStyle(message.style)) return fail("invalid", `The layer direction is one of: ${LAYER_STYLES.join(", ")}.`);
    const store = this.hub.modelStore;
    const settings = this.settings();
    if (!store || !settings || this.closed) return fail("no-model", "No model is shown yet.");
    try {
      if (settings.setLayerStyle(message.style)) this.options.log?.(`layer direction of the solution: ${message.style}`);
    } catch (e) {
      return fail("failed", `The layer direction could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
    }
    // The findings for the new direction, in the model worker where it holds the model; else the main thread on first use.
    this.precomputeArchitecture(store, false);
    this.hub.setStatus({ ...this.hub.status });
  }

  /** What every status carries besides (`ViewHub.statusDecor`): the way the analysis comes, the layer direction with `ready`. */
  private decorateStatus(status: ModelStatus): ModelStatus {
    const next: ModelStatus = { ...status };
    delete next.way;
    delete next.layerStyle;
    delete next.exportParts;
    delete next.leftOut;
    delete next.start;
    const solution = this.solution;
    if (solution && (status.solution === null || resolve(status.solution) === resolve(solution.path))) {
      next.way = this.options.modelProvider ? "provider" : "agent";
      // The facts of this start for the window's start check.
      const start = this.startInfo(status);
      if (start) next.start = start;
    }
    if (status.state === "ready") next.layerStyle = this.layerStyle;
    // The parts on request, while a solution is open.
    if (status.state === "ready" && this.settings()) {
      const parts = this.exportParts;
      // What the size leaves out of the analysis shown, and the user's choice about it while it matters.
      const plan = this.sizePlanNow();
      const model = this.hub.modelStore?.model;
      if (plan && model && !Array.isArray(model.memberEdges)) next.leftOut = plan;
      // The choice matters when the size would leave them out without it, or the user made it.
      const { memberEdges: _memberEdges, ...rest } = parts;
      next.exportParts = parts.memberEdges || this.sizePlanNow(true) ? parts : rest;
    }
    return next;
  }

  /**
   * What the next analysis of the solution open leaves out because of its size (`export-size.ts`):
   * foreseen from the model file of the solution (the one shown, else the one on disk, which then counts as one with
   * every part: one too large to read) and the size kept with the settings. Null when nothing is left out.
   * `withoutChoice`: as if the user had not asked for the relations anyway.
   */
  private sizePlanNow(withoutChoice = false): ExportLeftOut | null {
    const settings = this.settings();
    if (!this.solution || !settings) return null;
    const modelPath = this.modelPathFor(this.solution.path);
    const loaded = this.loadedFile;
    let shown: ShownFile | null = null;
    if (loaded && loaded.path === modelPath) shown = { bytes: loaded.size, memberEdges: Array.isArray(loaded.store.model.memberEdges), compact: compactFileOf(loaded.store.model) };
    else {
      const bytes = fileSize(modelPath);
      if (bytes > 0) shown = { bytes, memberEdges: true };
    }
    return sizePlan(shown, settings.modelSize, !withoutChoice && settings.exportParts.memberEdges, this.modelSizeLimitBytes ?? modelSizeLimit(), this.compactsNext());
  }

  /**
   * The next analysis writes the relations between members in the compact form (AICB 0.5.530.230): way 2 by the
   * provider started, else (way 1, or before its start) by the AICB that wrote the model shown. Unknown: the long form,
   * which every AICB knows.
   */
  private compactsNext(): boolean {
    if (this.options.modelProvider && this.providerCompacts !== null) return this.providerCompacts;
    const source = this.hub.modelStore?.model.source;
    return source?.provider === "aicb" && typeof source.providerVersion === "string" && isAtLeast(source.providerVersion, MEMBER_EDGES_COMPACT_SINCE);
  }

  /**
   * The parts of the next export: those the user turned on, without what its size leaves out (`sizePlanNow`), the
   * relations between members in the form the analyser knows (`compactsNext`).
   */
  private exportInclude(): ExportPart[] {
    return relationsAs(withoutLeftOut(exportIncludeFor(this.exportParts), this.sizePlanNow()), this.compactsNext());
  }

  /**
   * Keeps the size of a model file shown with the relations between members when it is large (above half the limit),
   * so the next analysis can be foreseen when they are left out (`ModelSize`).
   */
  private noteModelSize(path: string, bytes: number, model: Model): void {
    const settings = this.solution && path === this.modelPathFor(this.solution.path) ? this.settings() : null;
    const limit = this.modelSizeLimitBytes ?? modelSizeLimit();
    // A compact file is far smaller than the long one would be: measured from an eighth of the limit on.
    if (!settings || !Array.isArray(model.memberEdges) || bytes <= limit / 8) return;
    try {
      const long = memberEdgesBytes(model)!;
      const compact = memberEdgesCompactBytes(model)!;
      const compactFile = compactFileOf(model);
      if ((compactFile ? bytes - compact + long : bytes) <= limit / 2) return;
      settings.setModelSize({ bytes, memberEdgesBytes: long, compactBytes: compact, ...(compactFile ? { compactFile } : {}), at: new Date().toISOString() });
    } catch (e) {
      this.options.log?.(`the size of the model could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
    }
  }

  /** The model file of the solution could not be read for its size (`model-too-large`): kept so, as one with every part. */
  private tooLargeWithMemberEdges(modelPath: string): boolean {
    const settings = this.settings();
    if (!settings || !(this.hub.status.message ?? "").startsWith(MODEL_TOO_LARGE)) return false;
    try {
      settings.setModelSize({ bytes: fileSize(modelPath), memberEdgesBytes: null, ...(this.compactsNext() ? { compactFile: true as const } : {}), at: new Date().toISOString() });
    } catch {
      return false;
    }
    return this.sizePlanNow() !== null;
  }

  /**
   * The parts of the analysis written only on request: the user's setting for the solution, or
   * the server's own (`exportTestedBy`, `exportDiagnostics`, for a test or a start option) when that asks for more.
   */
  get exportParts(): Required<ExportParts> {
    const set = this.settings()?.exportParts ?? { testedBy: false, diagnostics: false, memberEdges: false, insights: false };
    return { testedBy: set.testedBy || this.exportTestedBy, diagnostics: set.diagnostics || this.exportDiagnostics, memberEdges: set.memberEdges, insights: set.insights || this.exportInsights };
  }

  /**
   * The window's `exportParts`: keeps the parts for the solution and, when one was turned on and the server analyses
   * the solution itself (way 2), analyses again so the part comes. A part turned off stays in the model shown until the
   * next analysis. On way 1 the setting is kept and the agent asks for the parts (`look`).
   */
  /**
   * The window's `coverage.use`: a path names the coverage file (kept for the solution), null goes
   * back to looking under the solution directory, none looks again. A refused path is answered and changes nothing.
   */
  private coverageRequest(message: { requestId?: string; path?: string | null }, reply: (m: ServerMessage) => void): void {
    const requestId = message.requestId !== undefined ? { requestId: message.requestId } : {};
    if (!this.hub.modelStore) return reply({ type: "error", ...requestId, code: "no-model", message: "No model is shown." });
    if (message.path === undefined) return this.coverage.refresh();
    const path = message.path === null ? null : message.path.trim();
    const refusal = this.coverage.name(path);
    if (refusal) return reply({ type: "error", ...requestId, code: "coverage-refused", message: `Not read: ${refusalText(refusal, path ?? "")}.` });
    this.keepCoverageFile(path);
  }

  private keepCoverageFile(path: string | null): void {
    try {
      if (this.settings()?.setCoverageFile(path === null ? null : resolve(path))) this.options.log?.(`coverage file of the solution: ${path ?? "the newest under the solution"}`);
    } catch (e) {
      this.options.log?.(`coverage file not kept: ${(e as Error).message}`);
    }
  }

  /** `codecivitas_open` with a coverage file: reads it for the model shown, and says what it found. */
  private async openCoverage(path: string): Promise<OpenResult> {
    const store = this.hub.modelStore;
    if (!store) throw new StoreError("no-model", "Open the solution first (.sln or .slnx), then name its coverage file.");
    const refusal = this.coverage.name(path);
    if (refusal) throw new StoreError("coverage-refused", `Not read: ${refusalText(refusal, path)}.`);
    this.keepCoverageFile(path);
    await this.coverage.settled();
    const label = (id: string) => store.label(id);
    return { url: this.url, status: this.hub.status, note: this.coverage.lookLines(label, []).join("\n") };
  }

  private exportPartsRequest(message: { requestId?: string; testedBy?: boolean; diagnostics?: boolean; memberEdges?: boolean; insights?: boolean }, reply: (m: ServerMessage) => void): void {
    const requestId = message.requestId;
    const fail = (code: string, text: string) => reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code, message: text });
    const settings = this.settings();
    if (!settings || this.closed) return fail("no-model", "No solution is open.");
    const before = this.exportParts;
    const leftOut = this.sizePlanNow() !== null;
    try {
      const parts: Partial<ExportParts> = {};
      if (message.testedBy !== undefined) parts.testedBy = message.testedBy;
      if (message.diagnostics !== undefined) parts.diagnostics = message.diagnostics;
      if (message.memberEdges !== undefined) parts.memberEdges = message.memberEdges;
      if (message.insights !== undefined) parts.insights = message.insights;
      if (settings.setExportParts(parts)) this.options.log?.(`parts on request for the solution: tests per building ${settings.exportParts.testedBy ? "on" : "off"}, compiler diagnostics ${settings.exportParts.diagnostics ? "on" : "off"}, findings ${settings.exportParts.insights ? "on" : "off"}, relations between members also when large ${settings.exportParts.memberEdges ? "on" : "off"}`);
    } catch (e) {
      return fail("failed", `The setting could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
    }
    const after = this.exportParts;
    // The relations between members turned on bring more only when the size left them out.
    const more = (after.testedBy && !before.testedBy) || (after.diagnostics && !before.diagnostics) || (after.insights && !before.insights) || (after.memberEdges && !before.memberEdges && leftOut);
    if (more && this.options.modelProvider && this.solution) {
      const refused = this.reanalyse("user");
      if (refused !== null) this.options.log?.(`not analysed again for the parts: ${refused}`);
    }
    // Way 1: the agent brings the part; its next look names the export with it.
    if (more && !this.options.modelProvider) this.askedUnread = true;
    this.hub.setStatus({ ...this.hub.status });
  }

  /** The window's `domainRules.preview` and `domainRules.write`. */
  private async domainRulesRequest(message: { requestId: string; picks: DomainPick[]; write: boolean }, reply: (m: ServerMessage) => void): Promise<void> {
    const { requestId } = message;
    if (!this.hub.modelStore) return reply({ type: "error", requestId, code: "no-model", message: "No model is shown." });
    try {
      const answer = message.write ? await this.writeDomainRules(message.picks) : previewDomainRules(this.hub.modelStore.model, message.picks);
      if (message.write) this.options.log?.(`domain map: ${answer.message}`);
      reply({ type: "domainRules", requestId, answer });
    } catch (e) {
      reply({ type: "error", requestId, code: "failed", message: (e as Error).message });
    }
  }

  /** The window's `layerRules.preview` and `layerRules.write`. */
  private async layerRulesRequest(message: { requestId: string; picks: LayerPick[]; write: boolean }, reply: (m: ServerMessage) => void): Promise<void> {
    const { requestId } = message;
    if (!this.hub.modelStore) return reply({ type: "error", requestId, code: "no-model", message: "No model is shown." });
    try {
      const answer = message.write ? await this.writeLayerRules(message.picks) : await previewLayerRules(this.layerRulesContext(), message.picks);
      // Without the call in the log: it is long and the answer holds it.
      if (message.write) this.options.log?.(answer.call ? `layer rules: the agent writes them (${answer.rules.length} rules)` : `layer rules: ${answer.message}`);
      reply({ type: "layerRules", requestId, answer });
    } catch (e) {
      reply({ type: "error", requestId, code: "failed", message: (e as Error).message });
    }
  }

  private layerRulesContext(): LayerRulesContext {
    const store = this.hub.modelStore;
    return {
      solution: this.solution?.path ?? null,
      model: store?.model ?? null,
      provider: this.options.modelProvider ? () => this.runningProvider() : null,
      reanalyse: () => this.reanalyse("user"),
      nameOf: (id) => store?.label(id) ?? id,
    };
  }

  /**
   * Writes the solution's layer rules from layers per city or district (`layer-rules.ts`), then analyses again;
   * on way 1 the agent's next look names the call until the file holds the rules.
   */
  async writeLayerRules(picks: readonly LayerPick[]): Promise<LayerRulesAnswer> {
    const answer = await writeLayerRules(this.layerRulesContext(), picks);
    const solution = this.solution?.path;
    if (answer.call && solution) {
      this.layerAsk = { solution, json: answer.json, call: answer.call, rules: answer.rules.length };
      this.askedUnread = true;
    }
    return answer;
  }

  /** The line of `look` for layer rules the user saved on way 1 that the solution's file does not hold yet. */
  private layerAskLines(): string[] {
    const ask = this.layerAsk;
    if (!ask) return [];
    if (!this.solution || resolve(this.solution.path) !== resolve(ask.solution) || layerAskArrived(ask)) {
      this.layerAsk = null;
      return [];
    }
    return [layerAskLine(ask, exportCall(ask.solution, this.modelPathFor(ask.solution), { include: this.exportInclude() }))];
  }

  /**
   * The agent's `codecivitas_zone` with layers: the entries with `layer` become layer rules and are written (way
   * 2) or named as the call for the agent (way 1); the rest is planned as before.
   */
  async planCityAndLayers(plans: readonly (Proposal & { id: string; layer?: string | undefined })[]): Promise<string> {
    const picks = layerPicksOf(plans);
    const rest = plans.filter((p) => p.layer === undefined || p.ring !== undefined || p.form !== undefined || p.keep !== undefined || p.place !== undefined).map(({ layer: _layer, ...p }) => p);
    const out: string[] = [];
    if (rest.length > 0) out.push(this.planCity(rest));
    if (picks.length > 0) {
      const store = this.hub.modelStore;
      if (!store) out.push("No model loaded yet.");
      else out.push(layerRulesAgentText(await this.writeLayerRules(picks), (id) => store.label(id)));
    }
    return out.join("\n");
  }

  /** Orders and local notes belong to the solution too. */
  private useNotes(solution: string | null): void {
    if (!solution) return this.hub.setNotes(null);
    if (this.hub.notes?.path === notesPathFor(this.home, solution)) return;
    this.hub.setNotes(NoteStore.open(this.home, solution));
    this.orderFileTimes.clear();
    if (!this.orderTimer) {
      this.orderTimer = setInterval(() => this.checkOrdersKept(), this.options.orderPollMs ?? 1000);
      this.orderTimer.unref();
    }
  }

  /**
   * Follows the orders: done is what the city shows, not what the agent says. A file that changed is read
   * for the line; a new model confirms it; an order that waits too long counts as not seen. `modelChanged` re-reads
   * every file and asks the new model.
   */
  /**
   * `checkOrders` from a timer or the file watcher: a state that cannot be written now (the home is full or locked)
   * is said in the log and tried again at the next beat, instead of ending the server as an uncaught exception.
   */
  private checkOrdersKept(): void {
    try {
      this.checkOrders();
      this.ordersFailed = null;
    } catch (e) {
      const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
      if (why !== this.ordersFailed) this.options.log?.(`the orders could not be checked: ${why}`);
      this.ordersFailed = why;
    }
  }
  /** Why the last timed check of the orders failed, so the log says it once and not every second. */
  private ordersFailed: string | null = null;

  checkOrders(modelChanged = false): void {
    const notes = this.hub.notes;
    const store = this.hub.modelStore;
    if (!notes || !store) return;
    const now = Date.now();
    const changes = new Map<number, OrderState>();
    for (const o of notes.orders()) {
      if (o.state === "confirmed") continue;
      if (modelChanged && orderConfirmed(o, store.notesOf(o.target), store.notesAnalysed) === true) {
        changes.set(o.id, "confirmed");
        continue;
      }
      const full = store.fullPath(o.file);
      const m = full ? mtime(full) : 0;
      if (m !== 0 && (modelChanged || this.orderFileTimes.get(o.id) !== m)) {
        this.orderFileTimes.set(o.id, m);
        const lines = store.readLines(o.file);
        const done = lines !== null && orderDoneInFile(o, lines, store.model.analyses?.notes);
        if (done && o.state !== "found") {
          changes.set(o.id, "found");
          continue;
        }
        // The line was taken out again: the order waits once more.
        if (!done && o.state === "found") {
          changes.set(o.id, "waiting");
          continue;
        }
      }
      if ((o.state === "waiting" || o.state === "read") && now - Date.parse(o.createdAt) > (this.options.orderWaitMs ?? 600_000)) changes.set(o.id, "notSeen");
    }
    if (notes.setStates(changes)) this.hub.broadcastOrders();
  }

  /** Orders that still wait for the agent; every tool result names their number. */
  get openOrders(): number {
    return this.hub.notes?.orders().filter(isOpenOrder).length ?? 0;
  }

  // --- open --------------------------------------------------------------------------------------

  async open(path: string): Promise<OpenResult> {
    if (this.closed) throw new Error(CLOSED_TEXT);
    this.ensureHome();
    await this.endpoint.start();
    // Closed while the port was bound: `close` closes it again, and nothing is loaded or watched.
    if (this.closed) throw new Error(CLOSED_TEXT);
    // Opening the city is a sign of the user for the chronicle: a visit after a long pause begins.
    this.chronicle?.opened();
    // A coverage file for the solution shown: read, not opened as a city. Checked before any stat.
    if (/\.xml$/i.test(path.trim())) return this.openCoverage(path.trim());
    const full = resolve(path);
    if (!existsSync(full)) throw new StoreError("not-found", `${full} does not exist`);
    const ext = extname(full).toLowerCase();
    // Another solution than before: the provider frees what it holds for the one before (AICB: close_session).
    const before = this.solution?.path;
    const samePath = (a: string, b: string) => (process.platform === "win32" || process.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b);
    if (before !== undefined && !samePath(resolve(before), full)) this.closeProviderSession(before);

    let result: OpenResult;
    if (ext === ".json") {
      this.solution = null;
      this.live.reset(null);
      // A model file opened on its own keeps its own way in: no start check.
      this.starts.opened(null);
      this.startWatch(full, null);
      const loaded = await this.load(full, null);
      // Closed while the model worker built the city: nothing was shown.
      if (this.closed) throw new Error(CLOSED_TEXT);
      result = { url: this.url, status: this.hub.status };
      if (!loaded) result.nextStep = "Fix the model file; the window reloads it when it changes.";
    } else if (ext === ".sln" || ext === ".slnx" || ext === ".slnf") {
      this.solution = readSolution(full);
      this.live.reset(this.solution.path);
      // The first open of this solution in this process is its start.
      this.starts.opened(full);
      this.useBookmarks(full);
      // The agent's trail of this solution: read from now on, laid onto the model once there is one.
      this.trail?.watch(full);
      const modelPath = this.modelPathFor(full);
      const { source, projects } = siteModel(this.solution);
      const site = layoutSite({ source, projects }, { plan: this.planFor(modelPath) });
      this.hub.setStore(null);
      this.hub.broadcastUnderstood();
      this.hub.setSite({ type: "city", city: encodeCity(site) });
      mkdirSync(dirname(modelPath), { recursive: true });
      this.startWatch(modelPath, this.solution.dir);
      const loaded = existsSync(modelPath) && (await this.load(modelPath, this.solution.dir));
      if (this.closed) throw new Error(CLOSED_TEXT);
      // The export of this very solution that runs already is kept: it is never stacked, nor started over.
      if (this.options.modelProvider && !(this.exportRun && this.exportSolution === full)) {
        this.startExport(full, modelPath, loaded);
        // The model from disk is shown while the new analysis runs: what changed since the last visit waits for it.
        this.openExport = loaded;
        this.chronicle?.analysing(loaded);
      }
      // A model too large to read stays an error: the same export would write the same file again.
      const tooLarge = !loaded && this.hub.status.state === "error" && (this.hub.status.message ?? "").startsWith(MODEL_TOO_LARGE);
      if (!loaded && !this.options.modelProvider && !tooLarge) {
        this.hub.setStatus({ state: "waiting", solution: full, expectedModelPath: modelPath, message: "waiting for the model file" });
      }
      result = { url: this.url, status: this.hub.status };
      if (tooLarge) result.nextStep = "Write a smaller model file (see the status); the window reloads it when it changes.";
      else if (!loaded && !this.options.modelProvider) result.nextStep = exportCall(full, modelPath, { include: this.exportInclude() });
    } else {
      throw new StoreError("unsupported-file", "Open a .sln, .slnx, .slnf or .model.json file");
    }

    // The browser opens whenever an open finds no window connected: the first time, and again
    // after the user closed the tab. A window started a moment ago that has not connected yet is waited for instead of
    // started twice. A machine without a browser program loses nothing: the address is in the answer (`launchDetached`).
    if (this.options.openBrowser !== false && this.hub.viewCount === 0 && !this.browserOnItsWay()) {
      this.browserOpenedAt = Date.now();
      // A one-time code, not the token: other processes can read the command line of the browser (`launchUrl`).
      (this.options.launchBrowser ?? openInBrowser)(this.endpoint.launchUrl());
    }
    return result;
  }

  /** A window this server started in the browser is still on its way: not connected yet, and started only just. */
  private browserOnItsWay(now = Date.now()): boolean {
    return this.browserOpenedAt > 0 && this.hub.lastViewAt < this.browserOpenedAt && now - this.browserOpenedAt < WINDOW_START_MS;
  }

  /**
   * Way 2: has the provider write the model file. While no model is shown, the status carries the provider's progress
   * ("waiting", which the view shows as a running analysis); a model already on screen stays as it is until the new
   * file replaces it. A second `open` cancels the export of the first.
   */
  private startExport(solution: string, modelPath: string, modelShown: boolean): void {
    this.exportRun?.abort();
    const run = new AbortController();
    this.exportRun = run;
    this.exportSolution = solution;
    const startedAt = Date.now();
    this.exportClock = { path: modelPath, startedAt };
    this.freshness?.started(startedAt);
    const waiting = (message: string, progress?: number) => {
      if (modelShown || run.signal.aborted) return;
      this.hub.setStatus({
        state: "waiting",
        solution,
        expectedModelPath: modelPath,
        message,
        ...(progress !== undefined ? { progress } : {}),
      });
    };
    waiting("starting the analysis");
    this.exportDone = this.runExport(run, solution, modelPath, modelShown, waiting);
  }

  /**
   * Way 2: lets a started provider free what it holds for a solution the server no longer shows.
   * In the background: it never holds up `open`, and never fails it.
   */
  private closeProviderSession(solution: string): void {
    const started = this.provider;
    if (!started) return;
    void started.then((p) => (p.closed ? undefined : p.closeSession?.(solution))).catch(() => {});
  }

  /** The export started by the last `open` (way 2); resolves when it ended, however it ended. For tests and `close`. */
  exportDone: Promise<void> = Promise.resolve();

  private async runExport(
    run: AbortController,
    solution: string,
    modelPath: string,
    modelShown: boolean,
    waiting: (message: string, progress?: number) => void,
    again = true,
  ): Promise<void> {
    try {
      let started = this.startProvider();
      let provider: ModelProvider;
      try {
        provider = await started;
        // A provider whose process ended since its start (a crash, or closed) is replaced by a fresh one.
        if (provider.closed) {
          if (this.provider === started) this.provider = null;
          started = this.startProvider();
          provider = await started;
        }
      } catch (e) {
        // A provider that failed to start is tried again on the next export.
        if (this.provider === started) this.provider = null;
        throw e;
      }
      const exportFrom = performance.now();
      this.providerCompacts = provider.compactsMemberEdges === true;
      // Without the relations between members when the file would be too large with them.
      const include = this.exportInclude();
      const result = await provider.exportModel(
        { solution, outputPath: modelPath, include },
        {
          onProgress: (p) => {
            const share = progressShare(p);
            waiting(share === 1 ? FINISHING_TEXT : progressText(p), share === 1 ? undefined : share);
          },
          signal: run.signal,
        },
      );
      if (run.signal.aborted || this.closed) return this.exportEnded(run, "cancelled");
      const ms = Math.round(performance.now() - exportFrom);
      this.keepExportNotes(modelPath, result);
      // Decided before loading (a restart): the provider holds nothing yet, so it loads in the background.
      if (result.loaded === false) this.live.warmSoon();
      // Nothing changed since the provider's last export, whose file is as it was: the analysis shown is current.
      const shownNow = this.loadedFile?.path === modelPath && this.loadedFile.mtimeMs === mtime(modelPath);
      if (result.unchanged && shownNow) {
        this.options.log?.(`analysis unchanged (${ms} ms): the model shown is current`);
        return this.exportEnded(run, "unchanged");
      }
      this.options.log?.(exportLogLine(result, ms));
      // The watch would load the file on its next poll; loading now spares the wait. When the poll was first, it is
      // shown already (the same file at the same time).
      let shown = shownNow;
      if (!shown && this.watch?.path === modelPath) shown = await this.load(modelPath, this.solution?.dir ?? null);
      if (run.signal.aborted || this.closed) return this.exportEnded(run, "cancelled");
      // Too large to read with the relations between members: kept, and analysed again at once without them.
      if (!shown && include.some((p) => p === "memberEdges" || p === "memberEdgesCompact") && this.tooLargeWithMemberEdges(modelPath)) {
        this.exportEnded(run, "failed", this.hub.status.message ?? MODEL_TOO_LARGE);
        if (this.exportRun === null) this.startExport(solution, modelPath, this.hub.modelStore !== null);
        return;
      }
      // The provider wrote nothing, because the file there vouched for itself (its head names this revision), and that
      // file cannot be read: cut short, or no model any more. It would be vouched for again on every start while the
      // sources stay as they are. The server's own file: removed, and analysed once more.
      if (!shown && result.unchanged && again) {
        this.options.log?.(`the model file the analysis left as it was cannot be read (${this.hub.status.message ?? "unknown reason"}): removing it and analysing again`);
        try {
          rmSync(modelPath, { force: true });
        } catch {
          // The export replaces it.
        }
        waiting("analysing again: the last model file cannot be read");
        return await this.runExport(run, solution, modelPath, modelShown, waiting, false);
      }
      this.exportEnded(run, shown ? "shown" : "failed", shown ? undefined : this.hub.status.message ?? "the new model could not be read");
    } catch (e) {
      if (run.signal.aborted) return this.exportEnded(run, "cancelled");
      // AICB's shared server ended under the export: once more, with a fresh AICB that starts a new one.
      if (again && (e as { code?: unknown }).code === "server-gone") {
        waiting("AICB's shared server ended; starting AICB again");
        return await this.runExport(run, solution, modelPath, modelShown, waiting, false);
      }
      const message = (e as Error).message;
      this.options.log?.(`export failed: ${message}`);
      if (!modelShown) this.hub.setStatus({ state: "error", solution, expectedModelPath: modelPath, message });
      this.exportEnded(run, "failed", message);
    } finally {
      if (this.exportRun === run) {
        this.exportRun = null;
        this.exportSolution = null;
      }
    }
  }

  /** The end of an export of this server (way 2), for the freshness and the chronicle. Only the last export counts. */
  private exportEnded(run: AbortController, how: "shown" | "unchanged" | "failed" | "cancelled", message?: string): void {
    if (this.exportRun !== run) return;
    this.exportRun = null;
    this.exportSolution = null;
    // The chronicle waited for the analysis of `open`; it tells the report of what is shown now.
    if (this.openExport) {
      this.openExport = false;
      this.chronicle?.analysing(false);
    }
    // An export that brought the model shown, or found it current, vouches for it (the start check).
    const path = this.exportClock?.path;
    if ((how === "shown" || how === "unchanged") && path) this.confirmAnalysis("export", path);
    // The freshness sends the status with it; without one, the start check is sent by itself.
    if (this.freshness) this.freshness.ended(how, message);
    else if (how === "shown" || how === "unchanged") this.startChanged();
  }

  /**
   * Way 2: a new analysis now, because the code changed (`freshness.ts`) or the user asked for it. One at a time: while
   * one runs, nothing is started (it has every change up to its start; what comes after plans the next one).
   * Returns why not, or null when it started.
   */
  reanalyse(why: DueReason | "user"): string | null {
    if (this.closed) return "The server is closing.";
    const solution = this.solution?.path;
    if (!this.options.modelProvider || !solution || this.watch?.path !== this.modelPathFor(solution)) {
      return `Only the agent can analyse this solution again: it calls ${EXPORT_TOOL} with its provider.`;
    }
    if (this.exportRun) return "A new analysis runs already; it has every change saved before it started.";
    if (this.building || this.hub.status.state === "loading") return "The city is still being built from the last analysis.";
    this.options.log?.(`analysing again (${why === "commit" ? "after a commit" : why === "quiet" ? "the code changed, then a quiet time" : why === "waited" ? "the code keeps changing" : "asked for in the window"})`);
    this.startExport(solution, this.modelPathFor(solution), this.hub.modelStore !== null);
    return null;
  }

  /**
   * When the analysis of a model file was made: the start of this server's export when the file was written after it
   * (way 2; changes saved while it ran may be missing, so they count as newer), else the model's `analyzedAt` (whole
   * seconds, so rounded down), else the time of the file.
   */
  private analysisTime(path: string, fileTime: number, model: Model): number {
    const clock = this.exportClock;
    if (clock && clock.path === path && fileTime >= clock.startedAt) return clock.startedAt;
    const at = Date.parse(model.source.analyzedAt ?? "");
    return Number.isFinite(at) && at <= fileTime + 60_000 ? at : fileTime;
  }

  /** Way 2 for this model file: the server analyses its solution again by itself. */
  private analysesItself(path: string): boolean {
    return this.options.modelProvider !== undefined && this.solution !== null && path === this.modelPathFor(this.solution.path);
  }

  /** Writes the solution's domain map from domains per district or city (`domain-rules.ts`), then analyses again. */
  async writeDomainRules(picks: readonly DomainPick[]): Promise<DomainRulesWrite> {
    // A provider that ended since its start (AICB crashed) is replaced, as for the layer rules.
    const provider = this.options.modelProvider ? () => this.runningProvider() : null;
    const solution = this.solution?.path ?? null;
    const answer = await writeDomainRules({ solution, model: this.hub.modelStore?.model ?? null, provider, reanalyse: () => this.reanalyse("user") }, picks);
    // Way 1: the agent writes it; its next look names the call until the analysis carries the map.
    if (answer.call && solution) {
      this.domainAsk = { solution, json: answer.json, call: answer.call, rules: answer.rules.length };
      this.askedUnread = true;
    }
    return answer;
  }

  /** Who brings a part turned on in the window: the agent's export (way 1) or the server's (way 2); unknown without a solution. */
  private get partsWay(): "agent" | "provider" | undefined {
    return !this.solution ? undefined : this.options.modelProvider ? "provider" : "agent";
  }

  /** Way 1: the user asked in the window for what only the agent can bring (a domain map, parts of the analysis), and no look gave it yet. */
  get agentAskedUnread(): boolean {
    return this.askedUnread;
  }

  // --- start check ----------------------------------------------------------------------------------------

  /**
   * An agent started this server over MCP (`createMcpServer`): the agent writes the model with its own AICB, which
   * CodeCivitas cannot see, so the start check offers to ask the agent.
   */
  servesAgent(): void {
    if (this.agentHost) return;
    this.agentHost = true;
    if (this.solution) this.hub.setStatus({ ...this.hub.status });
  }

  /** The asks of the user in the start check that no `look` gave the agent yet (for the line of every tool result). */
  get startAsksUnread(): ReadonlySet<StartStep> {
    return this.starts.unread;
  }

  /** Who brings the analysis of the solution open (`StartInfo.aicb`). */
  private get aicbWay(): StartInfo["aicb"] {
    if (this.options.modelProvider) return "own";
    if (this.agentHost) return "agent";
    return this.options.aicbAbsent ?? "off";
  }

  /** The facts of this start for `ModelStatus.start`: null without a solution. */
  private startInfo(status: ModelStatus): StartInfo | null {
    const solution = this.solution;
    if (!solution) return null;
    const loaded = this.loadedFile;
    // Only the solution's own model file counts, and only while it is shown.
    const shown = status.state === "ready" && loaded && loaded.path === this.modelPathFor(solution.path) ? loaded.mtimeMs : null;
    let kept = null;
    try {
      kept = shown !== null ? (this.settings()?.analysisConfirmed ?? null) : null;
    } catch {
      // Settings that cannot be read vouch for nothing.
    }
    return this.starts.info(this.aicbWay, shown, kept);
  }

  /** The status again, with the facts of the start as they are now. */
  private startChanged(): void {
    if (this.solution && !this.closed) this.hub.setStatus({ ...this.hub.status });
  }

  /**
   * A session vouched for the solution's model file shown now: kept for this start and with the solution's settings
   * (while that very file stays, the next start counts it too).
   */
  private confirmAnalysis(by: "export" | "agent", path: string): void {
    const solution = this.solution;
    const loaded = this.loadedFile;
    if (!solution || !loaded || loaded.path !== path || path !== this.modelPathFor(solution.path)) return;
    const kept = this.starts.confirm(by, loaded.mtimeMs);
    if (!kept) return;
    try {
      this.settings()?.setAnalysisConfirmed(kept);
    } catch (e) {
      this.options.log?.(`the confirmed analysis could not be kept: ${(e as Error).message}`);
    }
  }

  /**
   * Way 1 or a window without AICB: a model file of the solution shown for the first time. Written while this server
   * ran, an active session wrote it (the agent's AICB, as asked at the open); an older file proves no session.
   */
  private modelFileShown(path: string, fileTime: number): void {
    if (this.options.modelProvider || !this.solution || path !== this.modelPathFor(this.solution.path)) return;
    // File times may be rounded to seconds (and two seconds on FAT).
    if (fileTime >= this.createdAt - 2000) this.confirmAnalysis("agent", path);
  }

  /** The window's "Later" and "Ask the agent" of the start check. */
  private startCheckRequest(message: { type: "startCheck.later" } | { type: "startCheck.ask"; step: StartStep }, fromUser: boolean, reply: (m: ServerMessage) => void): void {
    if (!this.solution || this.closed) return;
    if (message.type === "startCheck.later") {
      if (this.starts.later()) {
        this.options.log?.("start check: later, for this start");
        this.startChanged();
      }
      return;
    }
    if (!fromUser) {
      reply({ type: "error", code: "forbidden", message: "Only the user asks the agent, in the CodeCivitas window in a browser." });
      return;
    }
    // One ask per step while it waits: a second window, or a second click, sends nothing more.
    if (!canAsk(startCheck(this.hub.status, Date.now()), message.step)) return;
    this.starts.ask(message.step);
    this.options.log?.(`start check: the user asked the agent ${message.step === "model" ? "to check AICB and analyse" : "to plan the city"}`);
    this.startChanged();
  }

  /** The lines of `look` for what the user asked the agent in the start check; then the asks count as read. */
  private startAskLook(): string[] {
    const solution = this.solution;
    if (!solution) return [];
    const check = startCheck(this.hub.status, Date.now());
    const modelAt = check?.model.finding === "asked" ? this.starts.askedAt("model") : undefined;
    const planningAt = check?.planning?.finding === "asked" ? this.starts.askedAt("planning") : undefined;
    const lines = startAskLines({
      model: modelAt !== undefined ? { askedAt: modelAt, call: this.agentHost ? exportCall(solution.path, this.modelPathFor(solution.path), { include: this.exportInclude() }) : null } : null,
      planning: planningAt !== undefined ? { askedAt: planningAt, state: this.hub.status.planning } : null,
    });
    this.starts.read();
    return lines;
  }

  /** The user agreed in the start check that the agent plans now, and it has not begun. */
  private get planningAgreed(): boolean {
    return startCheck(this.hub.status, Date.now())?.planning?.finding === "asked";
  }

  /** The line of `look` for a domain map the user saved on way 1 that the analysis shown does not carry yet. */
  private domainAskLines(): string[] {
    const ask = this.domainAsk;
    if (!ask) return [];
    const model = this.hub.modelStore?.model ?? null;
    if (!this.solution || resolve(this.solution.path) !== resolve(ask.solution) || domainAskArrived(ask, model)) {
      this.domainAsk = null;
      return [];
    }
    const outputPath = this.modelPathFor(ask.solution);
    return [domainAskLine(ask, exportCall(ask.solution, outputPath, { include: this.exportInclude() }))];
  }

  /** The window's "Analyse again" (`reanalyze`). */
  private reanalyzeRequest(requestId: string | undefined, reply: (m: ServerMessage) => void): void {
    const refused = this.reanalyse("user");
    if (refused === null) return;
    const code = !this.options.modelProvider || !this.solution ? "no-provider" : "busy";
    reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code, message: refused });
  }

  // --- surveying the city anew -------------------------------------------------------------------------

  /** The window's "Survey anew" and its undo: only the user's, never the agent's. A refusal is `error` with the requestId. */
  private resurveyRequest(message: { type: "resurvey" | "resurveyUndo"; requestId?: string }, reply: (m: ServerMessage) => void): void {
    const requestId = message.requestId;
    const fail = (r: Refusal) => reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code: r.code, message: r.text });
    const run = message.type === "resurvey" ? this.resurvey(requestId, reply) : this.resurveyUndo(requestId, reply);
    void run.then(
      (r) => {
        if (r) fail(r);
      },
      (e: unknown) => fail({ code: "internal", text: (e as Error).message }),
    );
  }

  /** Why a resurvey or its undo cannot start now; null when it can. */
  private resurveyRefused(): Refusal | null {
    if (this.closed) return { code: "busy", text: "The server is closing." };
    const store = this.hub.modelStore;
    const loaded = this.loadedFile;
    if (!store || !loaded || loaded.store !== store || store.city.stage !== "full" || !this.watch || this.watch.path !== loaded.path) return { code: "no-model", text: "No city is shown yet." };
    if (this.resurveying) return { code: "busy", text: this.resurveying.kind === "undo" ? "The city is being put back already." : "The city is being surveyed anew already." };
    if (this.building || this.hub.status.state !== "ready") return { code: "busy", text: "The city is still being built or laid out; try again in a moment." };
    return null;
  }

  /**
   * Surveys the city of the model shown anew: keeps its plan as the backup (a copy of the plan file, without blocking),
   * sets the plan aside and lays the city out fresh, as for its first analysis, with the zoning as it is. The city
   * shown stays until the new one is ready; a new analysis that comes meanwhile is laid out fresh instead and ends it
   * (its comparison moves the backup along). The answer (`resurveyed`) and the status follow when the city is shown
   * (`finishResurvey`). Resolves with the refusal, or null when it started. Exported for the window only: the agent has
   * no tool for it.
   */
  async resurvey(requestId?: string, reply: ((m: ServerMessage) => void) | null = null): Promise<Refusal | null> {
    const refused = this.resurveyRefused();
    if (refused) return refused;
    const loaded = this.loadedFile!;
    const path = loaded.path;
    const before = this.planFor(path);
    if (!before) return { code: "no-model", text: "The city has no plan yet; wait for the model." };
    const last = this.resurveys.get(path);
    if (last && samePlan(before, last.after)) {
      return { code: "fresh", text: `The city is laid out fresh already: it was surveyed anew at ${resurveyTime(last.info.at)} and nothing changed it since, so nothing would move. Undo brings the plan before it back.` };
    }
    // Nothing would move either when the city was laid out without a plan, or a fresh layout measured for it puts every
    // building where it stands: "nothing would move" is always `fresh`.
    const f = this.freshLand;
    if (!loaded.store.layout.planUsed || (f?.same === true && f.city === loaded.store.city && f.no === this.analysisNo)) return { code: "fresh", text: FRESH_TEXT };
    const run: Resurveying = { kind: "resurvey", path, before, city: loaded.store.city, requestId, reply, laid: false };
    this.resurveying = run;
    this.publishResurvey();
    try {
      await this.backupPlan(path, before);
    } catch (e) {
      dropPendingBackup(planPathFor(this.home, path));
      this.endResurvey(run);
      return { code: "failed", text: `The plan could not be kept as a backup (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); nothing changed.` };
    }
    const file = planPathFor(this.home, path);
    if (this.resurveying !== run) {
      dropPendingBackup(file);
      return null;
    }
    // A new analysis was shown meanwhile with another plan, or another model file is shown: asked again, it starts anew.
    if (this.plans.get(path) !== before || this.loadedFile?.path !== path) {
      dropPendingBackup(file);
      this.endResurvey(run);
      return { code: "busy", text: "The city changed while its plan was kept; try again." };
    }
    if (this.relayoutTimer) clearTimeout(this.relayoutTimer);
    this.relayoutTimer = null;
    run.laid = true;
    // Without a plan the layout starts fresh; every layout until this one is shown takes none (`planFor`).
    this.plans.set(path, null);
    this.relayout();
    this.resurveyLeftOver(run);
    return null;
  }

  /**
   * Puts the plan before the last resurvey back while the plan is still the one it made (`ResurveyState.undo`), writes
   * it to the plan file and lays the city out with it. Resolves with the refusal, or null when it started.
   */
  async resurveyUndo(requestId?: string, reply: ((m: ServerMessage) => void) | null = null): Promise<Refusal | null> {
    const refused = this.resurveyRefused();
    if (refused) return refused;
    const loaded = this.loadedFile!;
    const path = loaded.path;
    const last = this.resurveys.get(path);
    if (!last) return { code: "nothing-to-undo", text: "There is no resurvey of this city to undo." };
    const now = this.planFor(path);
    if (!now || !samePlan(now, last.after)) {
      this.resurveys.delete(path);
      this.publishResurvey();
      return { code: "stale", text: "The city changed since it was surveyed anew (a new analysis, the build mode or the zoning moved a building), so undo would lose that. The plan before it stays as a backup beside the plan." };
    }
    const run: Resurveying = { kind: "undo", path, before: now, city: loaded.store.city, requestId, reply, laid: false, undone: last };
    this.resurveying = run;
    this.publishResurvey();
    const plan = last.before ?? (await this.readBackupPlan(planPathFor(this.home, path)));
    if (this.resurveying !== run) return null;
    if (!plan) {
      this.resurveys.delete(path);
      this.endResurvey(run);
      return { code: "nothing-to-undo", text: "The backup of the plan before the resurvey cannot be read any more; the city stays as it is." };
    }
    if (this.plans.get(path) !== now || this.loadedFile?.path !== path) {
      this.endResurvey(run);
      return { code: "busy", text: "The city changed meanwhile; try again." };
    }
    if (this.relayoutTimer) clearTimeout(this.relayoutTimer);
    this.relayoutTimer = null;
    run.laid = true;
    this.resurveys.delete(path);
    // Written now: the layout takes the plan from its file's place, and a layout that keeps it writes nothing.
    this.keepPlan(path, plan);
    this.relayout();
    this.resurveyLeftOver(run);
    return null;
  }

  /**
   * Writes the plan before a resurvey beside its backup (`finishResurvey` puts it in place when something moved): a copy
   * of the plan file once it holds that plan, else its text.
   */
  private async backupPlan(path: string, plan: CityPlan): Promise<void> {
    const file = planPathFor(this.home, path);
    while (this.planWrites.has(file)) await this.planWrites.get(file)!.done;
    if (this.diskPlans.get(file) === plan && existsSync(file)) await copyPlanToBackup(file);
    else writeBackupPlan(file, JSON.stringify(plan));
  }

  /** The plan in the backup of a plan file, read in short turns (it is a plan file of the whole city); null when it is none. */
  private async readBackupPlan(file: string): Promise<CityPlan | null> {
    try {
      const bytes = await readFile(backupPathsFor(file).plan);
      const value = (await runSteps(jsonSteps(bytes), () => !this.closed)) as Partial<CityPlan>;
      return isPlan(value) ? value : null;
    } catch {
      return null;
    }
  }

  /**
   * After a restart: the last resurvey of a plan file can still be undone when its backup is there and the plan file
   * holds the plan it made (its SHA-256 in the meta file).
   */
  private resumeResurvey(path: string, file: string, plan: CityPlan): void {
    const meta = readMeta(file);
    if (!meta || !existsSync(backupPathsFor(file).plan)) return;
    try {
      if (planHash(readFileSync(file)) !== meta.after) return;
    } catch {
      return;
    }
    this.resurveys.set(path, { before: null, after: plan, info: meta.resurvey });
  }

  /** A resurvey or undo whose layout was not started or not shown, and that nothing else lays out: it ends here. */
  private resurveyLeftOver(run: Resurveying): void {
    if (this.resurveying !== run || this.building || this.closed) return;
    const status = this.hub.status;
    this.failResurvey(run, status.state === "error" && status.message ? `The city could not be laid out: ${status.message}` : "The city could not be laid out anew.");
  }

  /** Ends a resurvey or undo that did not reach the window: the plan and the undo are as before it, the window hears why. */
  private failResurvey(run: Resurveying, text: string): void {
    if (this.resurveying !== run) return;
    if (run.kind === "resurvey") {
      if (this.plans.get(run.path) === null) this.plans.set(run.path, run.before);
      dropPendingBackup(planPathFor(this.home, run.path));
    }
    if (run.kind === "undo" && run.undone) {
      this.keepPlan(run.path, run.before);
      this.resurveys.set(run.path, run.undone);
    }
    this.options.log?.(`${run.kind === "undo" ? "the undo of the resurvey" : "the resurvey"} failed: ${text}`);
    run.reply?.({ type: "error", ...(run.requestId !== undefined ? { requestId: run.requestId } : {}), code: "failed", message: text });
    this.endResurvey(run);
  }

  private endResurvey(run: Resurveying): void {
    if (this.resurveying !== run) return;
    this.resurveying = null;
    this.publishResurvey();
  }

  /** A new analysis compared before its layout while a resurvey runs: the backup follows its renamed types too. */
  private followResurveyBackup(path: string, changes: ModelChanges): void {
    const r = this.resurveying;
    if (!r || r.kind !== "resurvey" || r.path !== path) return;
    const followed = followPlan(r.before, changes.index);
    if (followed !== r.before) r.followed = true;
    r.before = followed;
  }

  /**
   * The city of a resurvey or its undo is shown (`showStore`, before the status is made): counts what moved, keeps the
   * meta of the backup (resurvey) or lets the backup go (undo), takes the lots of the previous city out of the lens
   * Changes (they lie in another city now) or puts them back (undo), and clears what the build mode did since the last
   * `look` (laid out anew too). Returns what it did, for the answer to the window.
   */
  private finishResurvey(run: Resurveying, store: ModelStore, planText: Uint8Array | null, early: ModelChanges | null): ResurveyInfo {
    // Besides the buildings, the districts and ways it moved: one that moved only those is undoable too.
    const moves = cityMoves(run.city, store.city);
    const { moved, buildings } = moves;
    const changed = movedAnything(moves);
    const info: ResurveyInfo = { kind: run.kind, at: new Date().toISOString(), moved, buildings, before: landOf(run.city), after: landOf(store.city), groups: moves.groups, ways: moves.ways };
    const file = planPathFor(this.home, run.path);
    try {
      if (run.kind === "undo") dropBackup(file);
      else if (changed) {
        // The copy holds the plan in the IDs of the analysis before; it followed the renames of a new analysis since.
        if (run.followed) writeBackupPlan(file, JSON.stringify(run.before));
        commitBackup(file);
        writeMeta(file, { schema: RESURVEY_SCHEMA, after: planHash(planText ?? JSON.stringify(store.plan)), resurvey: info });
        this.resurveys.set(run.path, { before: run.before, after: store.plan, info });
      } else dropPendingBackup(file);
    } catch (e) {
      this.options.log?.(`the backup of the resurvey could not be kept: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
    }
    if (moved > 0) {
      this.geometryNo++;
      this.buildLog.clear();
      const mc = this.modelChanges;
      if (mc) {
        if (early) this.modelChanges = withoutLots(mc);
        else if (run.kind === "undo" && this.lotsKept?.of === mc) this.modelChanges = { ...mc, city: this.lotsKept.city };
        else if (hasLots(mc)) {
          const stripped = withoutLots(mc);
          this.lotsKept = { of: stripped, city: mc.city };
          this.modelChanges = stripped;
        }
      }
    }
    // A resurvey that moved nothing is no news for `look` (the window hears `fresh`).
    this.resurveyNews = run.kind === "resurvey" && !changed ? null : { info, moves };
    this.compactDeclined = run.kind === "undo" ? run.path : null;
    const c = compactness(info.before, info.after);
    this.options.log?.(`${run.kind === "undo" ? "resurvey undone" : "city surveyed anew"}: ${moved} of ${buildings} buildings moved, ${moves.groups} groups and ${moves.ways} ways, land ${info.before.width} × ${info.before.depth} → ${info.after.width} × ${info.after.depth} m (area ${c.share >= 1 ? "+" : "−"}${Math.abs(Math.round((c.share - 1) * 100))} %)`);
    return info;
  }

  /** What the status says about surveying anew: one running, the last one while it can be undone, a more compact fresh layout. */
  private resurveyState(): ResurveyState | undefined {
    const path = this.loadedFile?.path;
    const out: ResurveyState = {};
    if (this.resurveying && this.resurveying.path === path) out.running = this.resurveying.kind;
    const last = path !== undefined ? this.resurveys.get(path) : undefined;
    if (last) out.undo = last.info;
    const f = this.freshLand;
    const store = this.hub.modelStore;
    if (!out.running && f?.land && f.no === this.analysisNo && store) {
      const shown = landOf(store.city);
      if (worthResurvey(shown, f.land)) out.compact = { land: f.land, share: Math.round(compactness(shown, f.land).share * 1000) / 1000 };
      // Nothing would move: measured for the city shown; a city laid out since is not measured.
      else if (f.same === true && f.city === store.city) out.fresh = true;
    }
    return out.running || out.undo || out.compact || out.fresh ? out : undefined;
  }

  /** Sends the status with what it says about surveying anew, when that changed. */
  private publishResurvey(): void {
    if (this.closed) return;
    const s = this.hub.status;
    const r = this.resurveyState();
    if (JSON.stringify(r ?? null) === JSON.stringify(s.resurvey ?? null)) return;
    const next: ModelStatus = { ...s };
    if (r) next.resurvey = r;
    else delete next.resurvey;
    this.hub.setStatus(next);
  }

  /**
   * Measures the land of a fresh layout of the analysis shown with the zoning of now, on demand (`look`) and once per
   * analysis and zoning: in the model worker, which lays it out behind the comparisons and layouts that wait; without
   * the worker in the main thread only for a small model (`FRESH_MAIN_TYPES`). A city laid out without a plan is its own
   * fresh layout. Resolves when it is known (or failed); null when there is nothing to measure.
   */
  private measureFresh(): Promise<void> | null {
    const store = this.hub.modelStore;
    const loaded = this.loadedFile;
    if (!store || !loaded || loaded.store !== store || store.city.stage !== "full" || this.hub.status.state !== "ready") return null;
    const zoning = JSON.stringify(this.zoningStore?.list() ?? []);
    const known = this.freshLand;
    if (known && known.no === this.analysisNo && known.zoning === zoning) return known.done;
    known?.run?.cancel();
    const entry: NonNullable<typeof this.freshLand> = { no: this.analysisNo, zoning, land: null, done: Promise.resolve(), run: null, city: store.city, same: null };
    this.freshLand = entry;
    if (!store.layout.planUsed) {
      entry.land = landOf(store.city);
      entry.same = true;
      this.publishResurvey();
      return entry.done;
    }
    const layoutZoning = store.zoning?.layout ?? null;
    const worker = this.modelWorker;
    if (worker) {
      const run = worker.fresh({ model: store.model, file: { path: loaded.path, mtimeMs: loaded.mtimeMs }, zoning: layoutZoning, shown: { kind: store.city.kind, lot: store.city.lot, ways: waysPrint(store.city) } });
      entry.run = run;
      entry.done = run.done.then(
        (r) => {
          if (this.freshLand !== entry) return;
          entry.land = { width: Math.round(r.land.width), depth: Math.round(r.land.depth) };
          entry.same = r.same ?? null;
          this.options.log?.(`fresh layout measured in the model worker in ${Math.round(r.ms)} ms (${Math.round(r.totalMs)} ms in all): ${entry.land.width} × ${entry.land.depth} m`);
          this.publishResurvey();
        },
        (e: unknown) => {
          if (this.freshLand === entry) this.options.log?.(`the fresh layout could not be measured: ${(e as Error).message}`);
        },
      );
    } else if (store.model.types.length <= FRESH_MAIN_TYPES) {
      const fresh = buildCity(store.model, { plan: null, zoning: layoutZoning }).city;
      entry.land = landOf(fresh);
      entry.same = sameLots({ kind: store.city.kind, lot: store.city.lot, ways: waysPrint(store.city) }, fresh);
      this.publishResurvey();
    }
    return entry.done;
  }

  /**
   * Measures, a moment after a city is shown and only for a window that offers "survey anew", whether a fresh layout
   * would be markedly more compact: `status.resurvey.compact` then reaches a
   * window that no agent looks for. Once per analysis and zoning (`measureFresh` keeps it); in the model worker, behind
   * what waits there, never in the main thread for a large model. A window that comes later is waited for.
   */
  private measureFreshIdle(): void {
    if (this.freshIdle) clearTimeout(this.freshIdle);
    const no = this.analysisNo;
    const measure = () => {
      this.freshIdle = null;
      if (this.closed || no !== this.analysisNo || this.resurveying || this.hub.status.state !== "ready") return;
      if (this.compactDeclined !== null && this.compactDeclined === this.loadedFile?.path) return;
      const lead = this.hub.lead;
      if (!lead) {
        void this.hub.waitForView(FRESH_VIEW_WAIT_MS).then((came) => {
          if (came && !this.freshIdle && no === this.analysisNo) this.freshIdle = setTimeout(measure, FRESH_IDLE_MS).unref();
        });
        return;
      }
      if (lead.capabilities.resurvey !== true) return;
      void this.measureFresh();
    };
    this.freshIdle = setTimeout(measure, FRESH_IDLE_MS).unref();
  }

  /**
   * What `look` says about surveying anew: what the user did (once), one that runs, and once per analysis whether the
   * city stands on an older plan whose fresh layout would be markedly more compact. Only where the window offers the
   * button (or no window is there yet): the agent can only suggest it to the user.
   */
  private async resurveyLines(): Promise<string[]> {
    const out: string[] = [];
    const news = this.resurveyNews;
    if (news) {
      this.resurveyNews = null;
      out.push(resurveyLine(news.info, news.moves));
    }
    if (this.resurveying) {
      out.push(this.resurveying.kind === "undo" ? "The user is putting the city back as it was before it was surveyed anew; the city shown stays until then." : "The user is surveying the city anew; the city shown stays until then.");
      return out;
    }
    const lead = this.hub.lead;
    if (this.compactToldNo === this.analysisNo || (lead && lead.capabilities.resurvey !== true)) return out;
    if (this.compactDeclined !== null && this.compactDeclined === this.loadedFile?.path) return out;
    const measured = this.measureFresh();
    if (!measured) return out;
    let timer: NodeJS.Timeout | null = null;
    await Promise.race([measured, new Promise<void>((resolve) => (timer = setTimeout(resolve, FRESH_WAIT_MS)))]);
    if (timer) clearTimeout(timer);
    const f = this.freshLand;
    const store = this.hub.modelStore;
    if (!f?.land || f.no !== this.analysisNo || !store) return out;
    this.compactToldNo = this.analysisNo;
    const shown = landOf(store.city);
    if (worthResurvey(shown, f.land)) out.push(compactLine(shown, f.land));
    return out;
  }

  private startWatch(path: string, solutionDir: string | null): void {
    if (this.watch) clearInterval(this.watch.timer);
    // Another model file: a resurvey of the one before ends where it is (its plan is as before).
    if (this.resurveying && this.resurveying.path !== path) this.failResurvey(this.resurveying, "Another model is shown now.");
    const watch: Watch = {
      path,
      solutionDir,
      mtimeMs: mtime(path),
      timer: setInterval(() => {
        const m = mtime(path);
        if (m !== 0 && m !== watch.mtimeMs) {
          watch.mtimeMs = m;
          void this.load(path, solutionDir);
        }
      }, this.options.pollMs ?? 500),
    };
    watch.timer.unref();
    this.watch = watch;
  }

  /**
   * Loads a model file, or with `same` (the store of this very file as it is now) lays the model in memory out again
   * (`ModelStore.relaid`). Resolves false (and reports the error in the status) if it cannot be used, or when a newer
   * load or `close` took over. A large model file (`buildWorker`) is read, checked and laid out in the model worker while
   * the main thread reads its own copy in short turns (`buildInWorker`); the city shown stays until the new one is ready,
   * and one build runs at a time. A smaller one is loaded here at once, as before (`loadHere`): then the promise is
   * settled when this returns, and the store is shown.
   */
  private load(path: string, solutionDir: string | null, same?: ModelStore): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    const running = this.building;
    if (running) {
      // A re-layout while a city is built: made once it is shown, from what is shown then, with the plan and zoning of then.
      if (same) {
        running.again = true;
        return running.done;
      }
      // The analysis the build reads, asked for again (the poll saw the change the build came for): nothing new.
      if (!running.same && running.path === path && running.fileTime === mtime(path)) return running.done;
      // A newer analysis: the city that is built is outdated, and nothing of it is shown.
      this.stopBuild(running);
    }
    if (this.inWorker(path, same)) return this.startBuild(path, solutionDir, same);
    return Promise.resolve(this.loadHere(path, solutionDir, same));
  }

  /** True when the city of this load is built in the model worker (`BUILD_WORKER_BYTES`). */
  private inWorker(path: string, same?: ModelStore): boolean {
    const from = this.options.buildWorker ?? BUILD_WORKER_BYTES;
    if (!this.modelWorker || from === false) return false;
    // A re-layout there when its model was read there (or is held there in full) and is that large.
    if (same) return this.loadedFile?.store === same && this.loadedFile.size >= from && this.modelWorker.holds(same.model);
    return fileSize(path) >= from;
  }

  /** Waits until no city is built in the model worker (tests, measurements); resolves at once when none is. */
  async citySettled(): Promise<void> {
    while (this.building) await this.building.done.catch(() => {});
  }

  private startBuild(path: string, solutionDir: string | null, same: ModelStore | undefined): Promise<boolean> {
    const run: CityBuild = { path, solutionDir, same, fileTime: same ? this.loadedFile!.mtimeMs : mtime(path), stopped: false, again: false, cancel: () => {}, done: Promise.resolve(false), suspended: null };
    this.building = run;
    run.done = this.buildInWorker(run)
      .catch((e: unknown) => this.buildFailed(run, e))
      .then((shown) => {
        if (!shown) this.resumeComparison(run);
        return shown;
      })
      .finally(() => {
        if (this.building === run) this.building = null;
        // A resurvey whose city was not shown and that no newer build lays out (a newer analysis does, and ends it).
        if (this.resurveying?.laid) this.resurveyLeftOver(this.resurveying);
        // A re-layout asked for meanwhile, from the city shown now (unless a newer analysis took over, which lays out
        // with the plan and the zoning of its time anyway).
        if (run.again && !run.stopped && !this.closed) this.relayout();
      });
    return run.done;
  }

  private stopBuild(run: CityBuild): void {
    run.stopped = true;
    if (this.building === run) this.building = null;
    run.cancel();
  }

  /** The comparison a build set aside (`CityBuild.suspended`), scheduled again for the analysis shown when that is its. */
  private resumeComparison(run: CityBuild): void {
    const s = run.suspended;
    run.suspended = null;
    if (!s || this.closed || this.pendingComparison || this.loadedFile?.store.model !== s.after) return;
    this.scheduleComparison(s.before, s.after, s.since, s.lotOf, s.lots, s.geometry);
  }

  /** Takes the comparison that waits out without making it (`resumeComparison` schedules it again). */
  private suspendComparison(): Comparison | null {
    const p = this.pendingComparison;
    if (!p) return null;
    this.dropComparison();
    return { before: p.before, after: p.after, since: p.since, lotOf: p.lotOf, lots: p.lots, geometry: p.geometry };
  }

  /** A build that failed: the model cannot be used (the status says why), or the worker failed (loaded here instead). */
  private buildFailed(run: CityBuild, e: unknown): boolean {
    if (run.stopped || this.closed || this.building !== run || e instanceof StepsStopped) return false;
    run.cancel();
    if (e instanceof BuildRefused || e instanceof StoreError) {
      // What `ModelStore.fromFile` would have said; the city shown stays, a half written file is read again on its next change.
      this.hub.setStatus({ state: "error", solution: this.solution?.path ?? null, message: e.message });
      return false;
    }
    this.options.log?.(`the city could not be built in the model worker (${(e as Error).message}); loading in the main thread`);
    this.building = null;
    // The load here compares as it always did: first the comparison of the analysis shown, if it still waits.
    this.resumeComparison(run);
    const same = run.same && this.loadedFile?.store === run.same ? run.same : undefined;
    if (run.same && !same) return false;
    return this.loadHere(run.path, run.solutionDir, same);
  }

  /**
   * The city of a large model, built in the model worker. In this order: the file is read into
   * memory both threads share; the worker reads and checks the model (`prepareModel`), while the main thread reads its
   * own copy in short turns (`jsonSteps`) and then what the store reads from the model alone (analysis of use, the part
   * of the planning from the model); the comparison with the previous analysis is made before the layout when a type ID
   * went (in the worker when it holds both); zoning and plan are taken as `loadHere` takes them; the worker lays the city
   * out and the main thread takes it in parts; the candidates of the planning and the source index of the new city are
   * made in short turns; then the store is shown in one turn (`showStore`). A plan that changed meanwhile (the build mode
   * swapped two buildings) lays the city out again, so the city never comes from an older plan than the one kept.
   */
  /**
   * The status while a city is laid out, in the model worker or here: a re-layout of the city shown (`same`) keeps its
   * counts and says what it is; a resurvey or its undo says so, also in the main thread (there the window read "loading
   * the new analysis" while the city was only surveyed anew).
   */
  private loadingStatus(path: string, same: boolean, newText: string): ModelStatus {
    const solution = this.solution?.path ?? null;
    const status = this.hub.status;
    const survey = this.resurveying?.laid && this.resurveying.path === path ? this.resurveying.kind : null;
    return same
      ? { state: "loading", solution, message: survey === "resurvey" ? RESURVEYING_TEXT : survey === "undo" ? UNDOING_TEXT : RELAYING_TEXT, ...(status.counts ? { counts: status.counts } : {}), ...(survey ? { resurvey: { running: survey } } : {}) }
      : { state: "loading", solution, message: newText, ...(survey ? { resurvey: { running: survey } } : {}) };
  }

  private async buildInWorker(run: CityBuild): Promise<boolean> {
    const worker = this.modelWorker!;
    const solution = this.solution?.path ?? null;
    const live = (): boolean => this.building === run && !run.stopped && !this.closed;
    const { path, same } = run;
    this.hub.setStatus(this.loadingStatus(path, !!same, this.hub.modelStore ? BUILDING_NEXT_TEXT : BUILDING_TEXT));
    if (same) return this.relayInWorker(run, same, solution, live);
    // One copy of the file for each thread (shared, the bytes stayed until both threads collected
    // their garbage, at Roslyn's compilers 452 MB for 11 s after the city was shown); each frees its own once read.
    let bytes: Uint8Array;
    let theirs: Uint8Array;
    try {
      [bytes, theirs] = await readTwice(path);
    } catch (e) {
      throw unreadableModel(e, fileSize(path) || undefined);
    }
    const size = bytes.byteLength;
    if (!live()) return false;
    // This thread reads its own copy too: refused before either reads when it lacks the memory.
    checkModelHeap(size);
    const build = worker.build({ bytes: theirs, path, solutionDir: run.solutionDir, modelsDir: join(this.home, "models"), projectFiles: true });
    run.cancel = () => build.cancel();
    const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const copy = runSteps(jsonSteps(text), live);
    copy.catch(() => {});
    let model: Model;
    let checked: Awaited<typeof build.checked>;
    try {
      checked = await build.checked;
      if (!live()) return false;
      try {
        model = (await copy) as Model;
      } catch (e) {
        if (e instanceof StepsStopped || !live()) return false;
        // The worker read these bytes as a model; only the reading in steps failed. Read at once, as before.
        this.options.log?.(`reading the model in steps failed (${(e as Error).message}); reading it at once`);
        model = modelJsonOf(text);
      }
    } finally {
      freeBytes(bytes);
    }
    // The compact relations between members first, in steps (AICB 0.5.530.230).
    try {
      model = await runSteps(withMemberEdgesSteps(model), live);
    } catch (e) {
      if (e instanceof StepsStopped || !live()) return false;
      throw e;
    }
    // Held as the worker holds it (`heldModelOf`): else the worker's city is refused.
    model = heldModelOf(model);
    if (checked.references) model = withReferences(model, checked.references.projects, checked.references.analysis);
    checkFingerprint(model, checked.fingerprint, "the model read here is not the one the worker read");
    worker.bind(model, build.key);
    this.builtThere.add(model);
    // What the store reads from the model alone, while the worker makes the derived model and lays out the city.
    const usage = runSteps(usageSteps(model), live);
    const part = runSteps(candidateModelSteps(model), live);
    usage.catch(() => {});
    part.catch(() => {});
    // The analysis this one is compared with. From here on no comparison of the analysis shown is made any more.
    const previous = this.loadedFile?.path === path ? this.loadedFile : null;
    const basis = previous ? this.comparisonBasis(previous) : null;
    // Set aside, not dropped: it belongs to the analysis shown, which stays when this build is not shown.
    run.suspended = this.suspendComparison();
    // Before the layout when a type ID or a solution folder went: then the plan and the zoning follow first.
    let early: ModelChanges | null = null;
    if (basis && basis.model !== model && (await runSteps(idsVanishedSteps(basis.model, model), live))) {
      early = await this.compareBefore(run, basis, model, live);
      if (!live()) return false;
      if (early) this.followResurveyBackup(path, early);
    }
    const zoningStore = this.useZoning(solution ?? solutionKeyOf(model, path, join(this.home, "models")));
    // After a comparison before the layout the zoning follows the renamed types only when the city is shown: the city
    // is laid out with the zoning as it will be (`zoningAhead`), while the zoning store stays as the city shown needs it,
    // also when this build is not shown (a newer analysis, `close`).
    let followed = !early;
    for (;;) {
      const ahead = followed ? null : await this.zoningAhead(zoningStore, basis!.model, early!, live);
      const zoning = ahead ? ahead.zoning : await this.zoningFor(zoningStore, model.types, live);
      if (!live()) return false;
      const kept = this.planFor(path);
      let plan = kept;
      if (kept && early) {
        Object.assign(early.followed, countFollowed(kept, early));
        plan = followPlan(kept, early.index);
      }
      const lay = worker.lay({ model, plan, planOnDisk: plan !== null && plan === kept, zoning: zoning?.layout ?? null, derived: true });
      run.cancel = () => {
        lay.cancel();
        build.cancel();
      };
      const laid = await lay.done;
      if (!live()) return false;
      const city = await takeLaid(lay, laid.parts, live, plan);
      worker.knowPlan(city.plan, city.planToken);
      const nodeOf = await runSteps(nodeIndexSteps(city.city), live);
      const store = new ModelStore(
        model,
        checked.solutionDir,
        checked.solutionNote ? { solutionNote: checked.solutionNote, ...(checked.solutionKey ? { solutionKey: checked.solutionKey } : {}) } : {},
        { prepared: { projectFiles: checked.projectFiles }, zoning, built: { ...city, derived: city.derived!, usage: await usage, nodeOf } },
      );
      await part;
      await this.readyToShow(store, live);
      if (!live()) return false;
      if (this.plans.get(path) !== kept) {
        this.options.log?.("the city plan changed while the city was laid out; laying it out again with the plan of now");
        continue;
      }
      if (ahead && early) {
        // The types the zoning follows, found in steps; then, in the turn that shows the city, the zoning follows, unless it
        // changed meanwhile (a zoning set on the city shown): then the city is laid out again with that one too.
        const succession = sureSuccessor(early.comparison);
        const found = await runSteps(zoningTypesSteps(zoningStore.list(), model.types, succession), live);
        if (!live()) return false;
        if (JSON.stringify(zoningStore.list()) !== ahead.entries) {
          this.options.log?.("the zoning changed while the city was laid out; laying it out again with the zoning of now");
          continue;
        }
        const types = zoningTypesFit(found, zoningStore.list()) ? found.types : model.types;
        early.followed.zoning = zoningStore.follow(types, succession) + zoningStore.followDistricts(sureDistrictSuccessor(early.comparison));
        followed = true;
        // What `zoningAhead` foresaw, unless an entry was found by name meanwhile: then laid out with the zoning as it is.
        if (!sameLayoutZoning(zoningSnapshot(zoningStore, types)?.layout ?? null, zoning?.layout ?? null)) {
          this.options.log?.("the zoning followed otherwise than foreseen; laying the city out again with the zoning of now");
          continue;
        }
      }
      this.options.log?.(`city built in the model worker: read and checked in ${Math.round(checked.ms)} ms, laid out in ${Math.round(laid.times.derive + laid.times.layout)} ms, packed in ${Math.round(laid.times.pack)} ms`);
      return this.showBuilt({ path, solutionDir: run.solutionDir, same: undefined, store, fileTime: run.fileTime, size, previous, basis, early, solution, bytes: null, chronicleBytes: null, inWorker: true, planText: city.planText });
    }
  }

  /**
   * The zoning a city is laid out with after a comparison before the layout, without changing the zoning store: its
   * snapshot for the analysis shown (`basis`), its entries moved along the sure successors as `ZoningStore.follow` and
   * `followDistricts` will move them when the city is shown (an entry already under a new ID gives way to the one that
   * followed). `entries`: the entries it was made from (JSON), to see whether they changed until then.
   */
  private async zoningAhead(store: ZoningStore, basis: Model, early: ModelChanges, live: () => boolean): Promise<{ zoning: ZoningSnapshot | null; entries: string }> {
    const before = await this.zoningFor(store, basis.types, live);
    const listed = store.list();
    const entries = JSON.stringify(listed);
    if (!before) return { zoning: null, entries };
    const move = <T>(from: ReadonlyMap<string, T>, district: boolean, next: (id: string) => string | null | undefined): { to: Map<string, T>; back: Map<string, string>; gone: Set<string> } => {
      // Every entry moves, also one without a form or place (it takes the lot of an entry under its new ID all the same).
      const moves = new Map<string, string>();
      for (const id of listed.filter((e) => (e.kind === "district") === district).map((e) => e.target)) {
        const n = next(id);
        if (typeof n === "string" && n !== id) moves.set(id, n);
      }
      const taken = new Set(moves.values());
      const to = new Map<string, T>();
      const gone = new Set<string>();
      for (const [id, value] of from) {
        const n = moves.get(id);
        if (n !== undefined) to.set(n, value);
        else if (taken.has(id)) gone.add(id);
        else to.set(id, value);
      }
      // Nothing stands under an old ID that moved any more, unless another entry moved there.
      for (const id of moves.keys()) if (!taken.has(id)) gone.add(id);
      return { to, back: new Map([...moves].map(([a, b]) => [b, a])), gone };
    };
    const types = move(before.layout.types ?? new Map(), false, sureSuccessor(early.comparison));
    const districts = move(before.layout.districts ?? new Map(), true, sureDistrictSuccessor(early.comparison));
    return {
      entries,
      zoning: {
        layout: { ...before.layout, types: types.to, districts: districts.to },
        details: (id, formShown) => {
          const from = types.back.get(id);
          if (from !== undefined) return before.details(from, formShown);
          return types.gone.has(id) ? undefined : before.details(id, formShown);
        },
      },
    };
  }

  /**
   * `zoningSnapshot` of a zoning store for the types of a model, with what its `follow` looks at found in short turns
   * before (`zoningTypesSteps`), so that the snapshot costs a few entries, not a map of every type.
   */
  private async zoningFor(store: ZoningStore, types: readonly ZoningType[], live: () => boolean): Promise<ZoningSnapshot | null> {
    const found = await runSteps(zoningTypesSteps(store.list(), types), live);
    return zoningSnapshot(store, zoningTypesFit(found, store.list()) ? found.types : types);
  }

  /** `showStore` for a city of the worker; what fails there is told in the status, as a load here tells it. */
  private showBuilt(c: Shown): boolean {
    try {
      this.showStore(c);
      return true;
    } catch (e) {
      this.hub.setStatus({ state: "error", solution: c.solution, message: (e as Error).message });
      return false;
    }
  }

  /** A re-layout of a model the model worker holds: only the city is new (`ModelStore.relaidWith`). */
  private async relayInWorker(run: CityBuild, same: ModelStore, solution: string | null, live: () => boolean): Promise<boolean> {
    const worker = this.modelWorker!;
    const { path } = run;
    const model = same.model;
    for (;;) {
      const zoning = await this.zoningFor(this.useZoning(solution ?? solutionKeyOf(model, path, join(this.home, "models"))), model.types, live);
      if (!live()) return false;
      const kept = this.planFor(path);
      const lay = worker.lay({ model, plan: kept, planOnDisk: kept !== null, zoning: zoning?.layout ?? null, derived: false });
      run.cancel = () => lay.cancel();
      const laid = await lay.done;
      if (!live()) return false;
      const city = await takeLaid(lay, laid.parts, live, kept);
      worker.knowPlan(city.plan, city.planToken);
      const nodeOf = await runSteps(nodeIndexSteps(city.city), live);
      const store = same.relaidWith({ city: city.city, plan: city.plan, report: city.report, encodedCity: city.encodedCity, cityText: city.cityText, nodeOf }, zoning);
      await this.readyToShow(store, live);
      if (!live() || this.loadedFile?.store !== same) return false;
      if (this.plans.get(path) !== kept) continue;
      this.options.log?.(`city laid out again in the model worker in ${Math.round(laid.times.derive + laid.times.layout)} ms (${Math.round(laid.totalMs)} ms in all)`);
      return this.showBuilt({ path, solutionDir: run.solutionDir, same, store, fileTime: run.fileTime, size: this.loadedFile.size, previous: null, basis: null, early: null, solution, bytes: null, chronicleBytes: null, inWorker: true, planText: city.planText });
    }
  }

  /** What `showStore` reads of a new store that would cost a block there, made in short turns first. */
  private async readyToShow(store: ModelStore, live: () => boolean): Promise<void> {
    // The candidates of the planning (the status names them).
    await runSteps(candidateSteps(store), live);
    // The source index both trackers map files with.
    if (this.sources || this.churn) await runSteps(sourceIndexSteps(store.model, store.city, store.nodeOf), live);
  }

  /**
   * The comparison before the layout of a build in the worker: there when it holds both models (as the comparison
   * after the load), else here, as `loadHere` makes it.
   */
  private async compareBefore(run: CityBuild, basis: Basis, model: Model, live: () => boolean): Promise<ModelChanges | null> {
    const worker = this.modelWorker;
    if (worker && this.workerTakes(basis.model, model)) {
      const start = performance.now();
      const compare = worker.compare({ before: basis.model, after: model, since: basis.since, lots: basis.lots() });
      const cancel = run.cancel;
      run.cancel = () => {
        compare.cancel();
        cancel();
      };
      try {
        const changes = await compare.done;
        this.options.log?.(`compared with the previous analysis before the layout in a worker (${Math.round(performance.now() - start)} ms in all)`);
        return changes;
      } catch (e) {
        if (!live()) return null;
        this.options.log?.(`the comparison before the layout in a worker failed (${(e as Error).message}); comparing in the main thread`);
      } finally {
        run.cancel = cancel;
      }
    }
    return compareAnalyses(basis.model, model, basis.since, basis.lotOf);
  }

  /** Loads a model file in the main thread at once (see `load`). */
  private loadHere(path: string, solutionDir: string | null, same?: ModelStore): boolean {
    if (this.closed) return false;
    const solution = this.solution?.path ?? null;
    this.hub.setStatus(this.loadingStatus(path, !!same, "loading model"));
    // Taken before the file is read: a change while it is read makes the next re-layout read it again.
    const fileTime = same ? this.loadedFile!.mtimeMs : mtime(path);
    // A new analysis of the file now shown is compared with the one before; a re-layout of the same model is not.
    const previous = !same && this.loadedFile?.path === path ? this.loadedFile : null;
    const basis = previous ? this.comparisonBasis(previous) : null;
    // Made before the layout only when a type ID or a solution folder went: then the plan and the zoning follow first.
    const first: { changes: ModelChanges | null } = { changes: null };
    const compareFirst = (model: Model): ModelChanges | null => {
      if (!first.changes && basis && basis.model !== model && idsVanished(basis.model, model)) first.changes = compareAnalyses(basis.model, model, basis.since, basis.lotOf);
      return first.changes;
    };
    // The model file as read, for the model worker: from the size of a comparison there on, it holds the model.
    let bytes: Uint8Array | null = null;
    // Below that size the bytes go to the city chronicle, which prints the model from them in the worker.
    let chronicleBytes: Uint8Array | null = null;
    const fileBytes = (read: Uint8Array, model: Model): void => {
      if (this.modelWorker && this.workerFor(model.types.length)) bytes = read;
      else if (this.modelWorker && this.chronicle) chronicleBytes = read;
    };
    try {
      const options = {
        plan: (model: Model) => {
          const plan = this.planFor(path);
          const changes = compareFirst(model);
          if (changes) this.followResurveyBackup(path, changes);
          if (!plan || !changes) return plan;
          Object.assign(changes.followed, countFollowed(plan, changes));
          return followPlan(plan, changes.index);
        },
        // The zoning is read for the solution the model belongs to, the same key as the bookmarks; a model file that may
        // not use the solution it names keeps its own (`solutionKeyOf`).
        zoning: (model: Model) => {
          const zoning = this.useZoning(solution ?? solutionKeyOf(model, path, join(this.home, "models")));
          const changes = compareFirst(model);
          if (changes) changes.followed.zoning = zoning.follow(model.types, sureSuccessor(changes.comparison)) + zoning.followDistricts(sureDistrictSuccessor(changes.comparison));
          return zoningSnapshot(zoning, model.types);
        },
      };
      // A model file opened on its own names its solution; only the server's own model files may name one anywhere.
      const store = same ? same.relaid(options) : ModelStore.fromFile(path, solutionDir, { ...options, fileBytes, modelsDir: join(this.home, "models") });
      const size = same ? (this.loadedFile?.size ?? 0) : fileSize(path);
      this.showStore({ path, solutionDir, same, store, fileTime, size, previous, basis, early: first.changes, solution, bytes, chronicleBytes, inWorker: false });
      return true;
    } catch (e) {
      // A partially written file is retried on the next change.
      this.hub.setStatus({ state: "error", solution, message: (e as Error).message });
      return false;
    }
  }

  /**
   * Shows the store a load made, here or in the model worker, in one turn: the comparisons, lists, trackers, windows and
   * the acceptance follow as they always did. What would cost a block here was made before (`readyToShow`).
   */
  private showStore(c: Shown): void {
    const { path, same, store, fileTime, previous, basis, solution, bytes, chronicleBytes } = c;
    // A model file opened on its own uses the solution it names, as for the bookmarks.
    this.trail?.watch(this.solution?.path ?? store.solutionKey);
    this.trail?.show(store);
    const since = same ? this.loadedFile!.since : (store.model.source.analyzedAt ?? new Date().toISOString());
    // The city of a resurvey or its undo: every layout of its model file since it began is its.
    const survey = this.resurveying?.laid && this.resurveying.path === path ? this.resurveying : null;
    if (survey) this.resurveying = null;
    this.loadedFile = { path, mtimeMs: fileTime, store, since, size: c.size };
    if (!same) this.noteModelSize(path, c.size, store.model);
    // A model file written while this server ran vouches for an active session (the start check).
    if (!same) this.modelFileShown(path, fileTime);
    this.keepPlan(path, store.plan, c.planText ?? null);
    if (!same) {
      this.dropComparison();
      this.dropAcceptance();
      this.analysisNo++;
    }
    // Moved, not copied: the thread reads the model while the windows get the city. What it holds besides the model
    // the next comparison starts from goes first (a comparison dropped above with it), so it never holds three.
    if (bytes) {
      this.modelWorker!.retain([basis?.model]);
      this.modelWorker!.hold(store.model, bytes);
    } else if (c.inWorker && !same) {
      // Built there: the worker holds the new model already, beside the one the next comparison starts from.
      this.modelWorker!.retain([basis?.model, store.model]);
    }
    const early = c.early;
    if (early) {
      this.modelChanges = early;
      this.modelChangesFrom = new WeakRef(basis!.model);
      this.modelChangesNo = this.analysisNo;
      this.options.log?.(`compared with the previous analysis before the layout in ${Math.round(early.ms)} ms`);
    } else if (!same) {
      // What changed before belongs to the model before; a new comparison comes a moment after this load.
      this.modelChanges = null;
      this.modelChangesFrom = null;
    }
    const changesBefore = this.modelChanges;
    const surveyed = survey ? this.finishResurvey(survey, store, c.planText ?? null, early) : null;
    // The selection follows renamed types, districts and projects: the comparison before the layout, or one made
    // after the last load that asked for this re-layout.
    const follow = early ? idFollow(early.comparison) : same ? this.followNext : null;
    this.followNext = null;
    // The symbol index is left out of the load, so the city goes out sooner (0.25 s at 100,000 types). It is built
    // right after, in turns of a few milliseconds (`inSlices`, the first one after this load), so neither a window nor
    // the agent waits for it in one block, and it is there before the first scene of the agent names a type. A command
    // that comes earlier builds the rest at once (`symbolIndexOf`), the same index. Armed before the store is shown, so
    // what waits for it there (the check of the saved tours, `whenIndexed`) knows it comes.
    if (!same) this.warmIndex(store);
    this.hub.setStore(store, follow && follow.pairs.length > 0 ? follow : undefined);
    this.sources?.use(store, fileTime, !same);
    // What of the code the analysis shown does not have yet; on way 2 the next analysis follows from it.
    this.freshness?.shown(this.sources?.sourceIndex ?? null, this.sources?.directory ?? null, this.analysisTime(path, fileTime, store.model), this.analysesItself(path), !same);
    // Without a tracker the window still hears why there is no history (the lens Hotspots says "not followed").
    if (this.churn) this.churn.use(store);
    else this.hub.setChurn(churnState(store.city, "none", "off"), store.city);
    // The coverage file named for the solution, or the newest under it, laid onto this model.
    this.coverage.use({ model: store.model, solutionDir: store.solutionDir }, this.settings()?.coverageFile ?? null, this.analysisTime(path, fileTime, store.model));
    // The lens data of a large model for the first window, made in the model worker.
    if (this.modelWorker && this.workerTakes(store.model)) precomputeCodeFacts(store.model, this.modelWorker, this.options.log);
    this.precomputeArchitecture(store, same !== undefined);
    // The status says what the city holds; the analyser's notes are a detail beside it, and `look` names them once.
    // A note of CodeCivitas itself (source text is off) is something the user must know, so it stays in the message.
    const message = store.solutionNote ? `${readyMessage(store.counts)} ${store.solutionNote}` : readyMessage(store.counts);
    const status: ModelStatus = { state: "ready", solution: solution ?? store.solutionKey, counts: store.counts, facts: store.facts, message };
    if (store.model.source.revision) status.revision = store.model.source.revision;
    const warnings = statusWarnings(this.modelNotes(store.model, path));
    if (warnings.length > 0) status.warnings = warnings;
    const fresh = this.freshness?.info();
    if (fresh) status.freshness = fresh;
    status.planning = this.planning.state(store, this.zoningStore);
    this.useBookmarks(status.solution);
    // A new city (a new analysis, or the same one laid out again): the lots of the proposals follow from the worker.
    this.hub.proposals?.place();
    // The diagnostics after a save lie on the new analysis; a review of another one is outdated.
    this.live.modelShown(!same);
    if (early) this.followLists(early, store);
    // Now model and solution belong together: whether a type marked as understood changed since.
    this.hub.broadcastUnderstood();
    if (this.modelChanges) status.changes = changesInfo(this.modelChanges);
    const resurvey = this.resurveyState();
    if (resurvey) status.resurvey = resurvey;
    this.hub.setStatus(status);
    this.measureFreshIdle();
    // The lens "changes": the comparison made before the layout, or a word that one follows (none for a re-layout, unless
    // a resurvey took the lots of the previous city out of it or its undo put them back).
    if (!same) this.hub.setChanges(this.modelChanges ? this.modelChanges.city : null, !early && previous !== null);
    else if (this.modelChanges && this.modelChanges !== changesBefore) this.hub.setChanges(this.modelChanges.city, false);
    // The city chronicle compares a new analysis with what the user saw at the last visit, a moment later; the plan
    // tells it which brownfields of the last visit new buildings took.
    if (!same) this.chronicle?.analysis(store.model, status.solution, chronicleBytes, store.plan);
    this.checkOrders(true);
    // The file as it is now was seen, unless it changed since it was read for a build in the worker: then the poll
    // finds the change and loads again.
    if (this.watch && this.watch.path === path && (!c.inWorker || mtime(path) === fileTime)) this.watch.mtimeMs = mtime(path);
    // Counted from the end of the load, which at 100,000 types takes another second after the layout.
    if (basis && !early) this.scheduleComparison(basis.model, store.model, basis.since, basis.lotOf, basis.lots, basis.geometry);
    // The model worker keeps the model shown and the one the next comparison starts from, and nothing else.
    this.retainModels();
    // A new analysis: the open proposal orders are judged against it a moment later. A re-layout is none.
    // The first load of a file is new to orders older than the file (the server was not running when it came).
    if (!same) {
      const keys = previous && this.orderedFrom?.model === previous.store.model ? this.orderedFrom.keys : new Set<string>();
      this.orderedFrom = null;
      const only = previous ? undefined : (p: StoredProposal) => Date.parse(p.order!.at) < fileTime && (!p.acceptance || Date.parse(p.acceptance.at) < fileTime);
      this.scheduleAcceptance(store.model, previous?.store.model ?? null, keys, only);
    }
    // The window that asked hears what the resurvey or its undo did, after the city and the status.
    if (survey && surveyed) {
      const requestId = survey.requestId !== undefined ? { requestId: survey.requestId } : {};
      // A resurvey that moved nothing is refused as `fresh` after all: the city is as it was.
      if (surveyed.kind === "resurvey" && surveyed.moved === 0) survey.reply?.({ type: "error", ...requestId, code: "fresh", message: FRESH_TEXT });
      else survey.reply?.({ type: "resurveyed", ...requestId, resurvey: surveyed });
    }
  }

  /**
   * Builds the symbol index of a new analysis in short turns (`warmSymbolIndex`, `inSlices`), then the lookups of its
   * store (`warmLookups`: the first `open` of a type or member needs them), until both are built or another analysis is
   * shown. A method of its own: a closure made in `load` would share its scope, which holds the previous analysis, and
   * keep that alive as long as the turns are held.
   */
  private warmIndex(store: ModelStore): void {
    this.indexWarm?.stop();
    const model = store.model;
    this.indexWarmOf = model;
    const steps = warmSymbolIndex(model);
    const lookups = store.lookupWarmer();
    const warm = inSlices((more) => steps.step(more) !== null && lookups(more), () => this.hub.modelStore?.model === model);
    this.indexWarm = warm;
    this.indexWarming = true;
    void warm.done.then(() => {
      if (this.indexWarm === warm) this.indexWarming = false;
    });
  }

  // --- the findings of the lens Architecture in the model worker ---------------------------------------------

  /**
   * Has the model worker compute the findings of the lens Architecture for the city of a store it holds the model of
   * (`ARCHITECTURE_RELAYOUT_DELAY_MS`). The answer goes to the city (`rememberArchitecture`), where `look` and `show`
   * find it; a worker that fails leaves them to the main thread on first use, as before.
   */
  private precomputeArchitecture(store: ModelStore, relaid: boolean): void {
    this.dropArchitecture();
    const city = store.city;
    const worker = this.modelWorker;
    const style = this.layerStyle;
    if (!worker || !this.workerTakes(store.model) || city.stage !== "full" || !city.relations || architectureKnown(city, style)) return;
    let resolveSettled: () => void = () => {};
    const settled = new Promise<void>((resolve) => (resolveSettled = resolve));
    const entry: NonNullable<typeof this.architecture> = {
      city,
      style,
      timer: null,
      run: null,
      settled,
      end: resolveSettled,
      start: () => {
        if (entry.run || this.architecture !== entry) return;
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = null;
        const run = worker.architecture(architectureInput(city, style));
        entry.run = run;
        run.done.then(
          (r) => {
            if (r.computed) rememberArchitecture(city, r.computed);
            this.options.log?.(`findings of the lens Architecture in the model worker in ${Math.round(r.ms)} ms (${Math.round(r.totalMs)} ms in all)`);
          },
          () => {},
        ).finally(resolveSettled);
      },
    };
    this.architecture = entry;
    if (!relaid) return entry.start();
    entry.timer = setTimeout(entry.start, ARCHITECTURE_RELAYOUT_DELAY_MS);
    entry.timer.unref();
  }

  private dropArchitecture(): void {
    const a = this.architecture;
    this.architecture = null;
    if (!a) return;
    if (a.timer) clearTimeout(a.timer);
    a.run?.cancel();
    // Whoever waits for the findings of a city that is gone waits no longer.
    a.end();
  }

  /** Waits for the findings of the worker for this city, at most `ARCHITECTURE_WAIT_MS`; at once when they are known. */
  private async architectureFor(city: CityPackage | null): Promise<void> {
    const a = this.architecture;
    if (!city || !a || a.city !== city || a.style !== this.layerStyle || architectureKnown(city, a.style)) return;
    a.start();
    let timer: NodeJS.Timeout | null = null;
    await Promise.race([a.settled, new Promise<void>((resolve) => (timer = setTimeout(resolve, ARCHITECTURE_WAIT_MS)))]);
    if (timer) clearTimeout(timer);
  }

  // --- changes since the previous analysis ---------------------------------------------------------------

  /**
   * What a new analysis of the file shown is compared with: the analysis shown, whose stores are followed. While the
   * comparison of that one with its own previous analysis still waits or runs in the model worker, the stores still
   * stand on the older one; then the waiting comparison is dropped and the new analysis is compared with the older one,
   * in the worker as well (the main thread no longer compares for it). Otherwise the waiting
   * comparison is made first, in the main thread, as before (small models, or the worker does not hold the older one).
   */
  private comparisonBasis(previous: NonNullable<typeof this.loadedFile>): Basis {
    const waiting = this.pendingComparison;
    if (waiting && (this.workerFor(Math.max(waiting.before.types.length, waiting.after.types.length)) || (this.options.compareWorker !== false && this.builtThere.has(waiting.after))) && this.modelWorker?.holds(waiting.before)) {
      this.options.log?.("a new analysis came before the comparison with the previous one was made: comparing it with the analysis before that");
      return { model: waiting.before, since: waiting.since, lotOf: waiting.lotOf, lots: waiting.lots, geometry: waiting.geometry };
    }
    // No re-layout for it: this load lays the city out with what followed.
    if (waiting) this.runComparison(false);
    // Only what the comparison needs of the previous store is held until it is made.
    const { model, city, nodeOf } = previous.store;
    return { model, since: previous.since, lotOf: lotsOf(city, nodeOf), lots: () => typeLots(model, city, nodeOf), geometry: this.geometryNo };
  }

  /** The model worker keeps the model shown and the one the next comparison starts from, and nothing else. */
  private retainModels(): void {
    this.modelWorker?.retain([this.loadedFile?.store.model, this.pendingComparison?.before]);
  }

  /** The comparison of the previous analysis with the one now shown, made a moment after the load. */
  private scheduleComparison(before: Model, after: Model, since: string, lotOf: (id: string) => LotBox | undefined, lots: () => Float32Array, geometry: number): void {
    this.dropComparison();
    const pending: NonNullable<typeof this.pendingComparison> = { before, after, since, lotOf, lots, geometry, timer: null, worker: null };
    this.pendingComparison = pending;
    // A timer counts from the time the event loop read at the start of its turn, which at 100,000 types is seconds
    // before the load ended. So every wait starts in a fresh turn (setImmediate), and the time left is measured. The
    // immediates are not unref'd: Node runs an unref'd one only when something else wakes the event loop, which in a
    // server without traffic can be seconds later (`runSteps`). Each is one turn, so none keeps the process alive.
    const at = performance.now() + COMPARE_DELAY_MS;
    const arm = (): void => {
      if (this.pendingComparison !== pending) return;
      const left = at - performance.now();
      if (left <= 5) return void this.startComparison();
      pending.timer = setTimeout(() => setImmediate(arm), left);
      pending.timer.unref();
    };
    setImmediate(arm);
  }

  private dropComparison(): void {
    const p = this.pendingComparison;
    if (p?.timer) clearTimeout(p.timer);
    // A run in the worker that nobody waits for any more is left out there if it did not start yet; the main thread
    // has compared, or a new analysis came.
    p?.worker?.run?.cancel();
    this.pendingComparison = null;
  }

  /** True when a comparison of models of this many types (the larger of the two) runs in a worker. */
  private workerFor(types: number): boolean {
    const from = this.options.compareWorker ?? COMPARE_WORKER_TYPES;
    return from !== false && types >= from;
  }

  /**
   * True when the model worker takes the work on these models (comparison, findings of the lens Architecture): it
   * holds them all, and they are large (`compareWorker`) or one of them had its city built there (`buildWorker`), which
   * smaller models have too. Not when `compareWorker` is false.
   */
  private workerTakes(...models: Model[]): boolean {
    const worker = this.modelWorker;
    if (!worker || this.options.compareWorker === false || !models.every((m) => worker.holds(m))) return false;
    return this.workerFor(Math.max(...models.map((m) => m.types.length))) || models.some((m) => this.builtThere.has(m));
  }

  /**
   * Starts a comparison that waits: in the model worker when the models are large and it holds both, else at once in
   * the main thread (`runComparison`). Resolves when the stores have followed. The windows and the agent are answered
   * while the worker compares; `look` and the acceptance wait for it, the getter `changes` takes over at once.
   */
  private startComparison(): Promise<void> {
    const p = this.pendingComparison;
    if (!p) return Promise.resolve();
    if (p.worker) return p.worker.settled;
    if (p.timer) clearTimeout(p.timer);
    p.timer = null;
    const loaded = this.loadedFile;
    const worker = this.modelWorker;
    const large = this.workerFor(Math.max(p.before.types.length, p.after.types.length));
    if (!loaded || loaded.store.model !== p.after || !worker || !this.workerTakes(p.before, p.after)) {
      if (large && worker && loaded?.store.model === p.after) this.options.log?.(`the model worker does not hold the ${worker.holds(p.before) ? "new" : "previous"} model; comparing in the main thread`);
      this.runComparison();
      return Promise.resolve();
    }
    const start = performance.now();
    const run: WorkerComparison = worker.compare({ before: p.before, after: p.after, since: p.since, lots: p.lots() });
    const compare: CompareRun = { run, settled: Promise.resolve() };
    p.worker = compare;
    compare.settled = run.done.then(
      (changes) => {
        if (this.pendingComparison !== p) return;
        // A re-layout meanwhile keeps the model but makes a new record of the file shown.
        const now = this.loadedFile;
        if (!now || now.store.model !== p.after) return this.runComparison();
        this.pendingComparison = null;
        this.finishComparison(changes, now, p, true, ` in a worker (read in ${Math.round(changes.readMs)} ms, ${Math.round(performance.now() - start)} ms in all)`);
        this.retainModels();
      },
      (e: unknown) => {
        // Cancelled: the main thread compared meanwhile, or a new analysis came. Failed: the main thread compares now.
        if (this.pendingComparison !== p) return;
        this.options.log?.(`the comparison in a worker failed (${(e as Error).message}); comparing in the main thread`);
        p.worker = null;
        this.runComparison();
      },
    );
    return compare.settled;
  }

  /** The changes since the previous analysis; one that still waits starts now (in a worker if it may) and is waited for. */
  private async changesSettled(): Promise<ModelChanges | null> {
    // A new analysis while waiting brings a comparison of its own, which is waited for too.
    while (this.pendingComparison) await this.startComparison();
    return this.modelChanges;
  }

  /**
   * Makes a comparison that is still waiting, in the main thread (a run in a worker is dropped). No type ID went (else
   * it would have been made before the layout), so only a type that took over the ID of a renamed one (`reusesId`) can
   * change the plan or the zoning; then the city is laid out again from the model in memory, unless `relayout` is false
   * (a load that comes next does it).
   */
  private runComparison(relayout = true): void {
    const p = this.pendingComparison;
    this.dropComparison();
    const loaded = this.loadedFile;
    if (p && loaded && loaded.store.model === p.after) this.finishComparison(compareAnalyses(p.before, p.after, p.since, p.lotOf), loaded, p, relayout, "");
    this.retainModels();
  }

  /** What follows a comparison after the load, wherever it was made: the stores follow, the windows hear of it. */
  private finishComparison(
    changes: ModelChanges,
    loaded: NonNullable<typeof this.loadedFile>,
    p: NonNullable<typeof this.pendingComparison>,
    relayout: boolean,
    how: string,
  ): void {
    // The lots of the previous city lie in another city once the city was surveyed anew since they were taken.
    if (p.geometry !== this.geometryNo && hasLots(changes)) changes = withoutLots(changes);
    this.modelChanges = changes;
    this.modelChangesFrom = new WeakRef(p.before);
    this.modelChangesNo = this.analysisNo;
    this.options.log?.(`compared with the previous analysis in ${Math.round(changes.ms)} ms${how}`);
    // The IDs are those of the city shown, which a re-layout keeps: the windows hear of it at once.
    this.hub.setChanges(changes.city, false);
    const zoning = this.zoningStore;
    if (zoning) {
      // As for the lists below: a zoning file that cannot be written now keeps its old IDs, and the load goes on.
      try {
        changes.followed.zoning = zoning.follow(p.after.types, sureSuccessor(changes.comparison)) + zoning.followDistricts(sureDistrictSuccessor(changes.comparison));
      } catch (e) {
        this.options.log?.(`the zoning could not follow the new analysis: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
      }
    }
    const plan = this.planFor(loaded.path);
    const followed = plan ? followPlan(plan, changes.index) : plan;
    if (plan && followed && followed !== plan) {
      Object.assign(changes.followed, countFollowed(plan, changes));
      this.keepPlan(loaded.path, followed);
    }
    this.followLists(changes, loaded.store);
    // A re-layout sends the status with the changes itself; otherwise the windows hear of them now.
    if (!relayout) return;
    const f = changes.followed;
    if (f.zoning > 0 || f.plan > 0 || (f.districts ?? 0) > 0 || (f.cities ?? 0) > 0 || (f.regions ?? 0) > 0) {
      this.followNext = idFollow(changes.comparison);
      this.relayout();
    }
    else if (this.hub.status.state === "ready") this.hub.setStatus({ ...this.hub.status, changes: changesInfo(changes) });
  }

  /** To-do list, bookmarks and local notes follow the sure matches of the comparison; the windows hear of it. */
  private followLists(changes: ModelChanges, store: ModelStore): void {
    const next = sureSuccessor(changes.comparison);
    const f = changes.followed;
    // A list whose file cannot be written now (locked, full disk) keeps its old IDs in the file; the load goes on, and the
    // windows still hear the IDs it holds in memory.
    const kept = (what: string, follow: () => number): number => {
      try {
        return follow();
      } catch (e) {
        this.options.log?.(`the ${what} could not follow the new analysis: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
        return 0;
      }
    };
    f.todos = kept("to-do list", () => this.hub.todos?.follow(next, (id) => store.typeName(id)) ?? 0);
    f.bookmarks = kept("bookmarks", () => this.hub.bookmarks?.follow(next) ?? 0);
    const notes = this.hub.notes;
    f.notes = 0;
    for (const n of notes?.localNotes() ?? []) {
      const to = next(n.target);
      const name = typeof to === "string" ? store.typeName(to) : null;
      if (!notes || typeof to !== "string" || name === null) continue;
      const saved = Date.parse(n.savedAt);
      try {
        notes.deleteLocal(n.target, n.kind);
        notes.saveLocal({ target: to, kind: n.kind, reason: n.reason }, name, Number.isNaN(saved) ? new Date() : new Date(saved));
        f.notes++;
      } catch {
        // A note that its own store now refuses stays gone from the old ID; that cannot happen with a note it took.
      }
    }
    if (f.todos + f.bookmarks > 0) this.hub.broadcastLists();
    const analysis = `${store.model.source.revision ?? ""}|${store.model.source.analyzedAt ?? ""}`;
    const understood = kept("understood types", () => this.hub.understood?.follow(next, (id) => store.typeName(id), analysis === "|" ? undefined : analysis) ?? 0);
    if (understood > 0) this.hub.broadcastUnderstood();
    if (f.notes > 0) this.hub.broadcastOrders();
  }

  /**
   * The changes since the previous analysis, made now in the main thread if they are still waiting (a run in a worker
   * stops); null without a previous analysis. `look` and the acceptance wait for a worker instead (`changesSettled`).
   */
  get changes(): ModelChanges | null {
    if (this.pendingComparison) this.runComparison();
    return this.modelChanges;
  }

  // --- proposals ------------------------------------------------------------------------------------

  /** The acceptance of the analysis now shown, a moment after its load; nothing when no order waits. */
  private scheduleAcceptance(model: Model, previous: Model | null, keys: Set<string>, only: ((p: StoredProposal) => boolean) | undefined): void {
    this.dropAcceptance();
    if (!this.hub.proposals?.hasPendingOrders(only)) return;
    const pending: NonNullable<typeof this.pendingAcceptance> = { no: this.analysisNo, model, previous, keys, only, timer: null };
    this.pendingAcceptance = pending;
    // As for the comparison: every wait starts in a fresh turn, and the time left is measured.
    const at = performance.now() + ACCEPT_DELAY_MS;
    const arm = (): void => {
      if (this.pendingAcceptance !== pending) return;
      const left = at - performance.now();
      if (left <= 5) return void this.runAcceptance();
      pending.timer = setTimeout(() => setImmediate(arm), left);
      pending.timer.unref();
    };
    setImmediate(arm);
  }

  private dropAcceptance(): void {
    if (this.pendingAcceptance?.timer) clearTimeout(this.pendingAcceptance.timer);
    this.pendingAcceptance = null;
  }

  /**
   * Judges the open orders against the analysis now shown (`ProposalStore.accept`). Orders made from the previous
   * analysis take the comparison made of the two (made now if it still waits) and the previous model in memory;
   * the others read their snapshot. The windows hear the result.
   */
  private runAcceptance(): Promise<void> {
    const p = this.pendingAcceptance;
    this.dropAcceptance();
    const proposals = this.hub.proposals;
    if (!p || !proposals || this.loadedFile?.store.model !== p.model) return this.acceptanceRun ?? Promise.resolve();
    const reuse = p.previous !== null && p.keys.size > 0;
    // The comparison of the two analyses: one that still waits starts now; one in a worker is waited for.
    const compared = reuse && this.pendingComparison ? this.changesSettled() : Promise.resolve(reuse ? this.modelChanges : null);
    const run = compared
      .then((changes) => {
        // A newer analysis came meanwhile: its own acceptance judges the orders.
        if (this.loadedFile?.store.model !== p.model) return null;
        // Only a comparison of the previous analysis itself (not of the one before it) stands for these orders.
        const comparison: ModelComparison | undefined = changes && this.modelChangesNo === p.no && p.previous !== null && this.modelChangesFrom?.deref() === p.previous ? changes.comparison : undefined;
        const known = reuse ? { keys: p.keys, before: p.previous!, ...(comparison ? { comparison } : {}) } : undefined;
        const start = performance.now();
        return proposals.accept(p.model, { ...(p.only ? { only: p.only } : {}), ...(known ? { known } : {}) }).then((r) => ({ r, ms: performance.now() - start }));
      })
      .then(
        (done) => {
          if (!done) return;
          const { r, ms } = done;
          if (r.runs.length > 0 || r.missing.length > 0) this.lastAcceptance = { ms, judged: r.runs.length, reused: r.reused.length, missing: r.missing.length };
          if (r.runs.length > 0) {
            this.options.log?.(`accepted ${r.runs.length} proposal ${r.runs.length === 1 ? "order" : "orders"} in ${Math.round(ms)} ms${r.reused.length > 0 ? " (comparison of the previous analysis reused)" : ""}`);
            this.hub.broadcastProposals();
            this.followAcceptance(r.runs.flatMap((x) => x.proposal.acceptance?.hints ?? []), p.no);
          }
          if (r.missing.length > 0) this.options.log?.(`no snapshot for the proposal orders ${r.missing.join(", ")}: they cannot be accepted`);
        },
        (e: unknown) => this.options.log?.(`the acceptance of the proposals failed: ${(e as Error).message}`),
      );
    const settled: Promise<void> = run.finally(() => {
      if (this.acceptanceRun === settled) this.acceptanceRun = null;
    });
    this.acceptanceRun = settled;
    return settled;
  }

  /**
   * The city plan follows the pairs an acceptance took from the plan of a proposal (`acceptance-plan.ts`):
   * the new type takes the lot of the old one back, and the city is laid out again. Only for the analysis now shown,
   * with the comparison of the two analyses that saw the old type go.
   */
  private followAcceptance(hints: TypeHint[], no: number): void {
    const loaded = this.loadedFile;
    const changes = this.modelChanges;
    if (this.closed || hints.length === 0 || !loaded || !changes || this.modelChangesNo !== no || this.analysisNo !== no) return;
    const plan = this.planFor(loaded.path);
    if (!plan) return;
    const r = followAcceptanceHints(plan, hints, goneLots(changes.city), new Set(changes.comparison.types.added.map((t) => t.id)));
    if (r.moved.length === 0) return;
    this.keepPlan(loaded.path, r.plan);
    this.options.log?.(`${r.moved.length} ${r.moved.length === 1 ? "type takes" : "types take"} the lot of the old type back, by the plan of the acceptance`);
    this.relayout();
  }

  /** Waits for the acceptance of the analysis now shown, and starts it at once if it still waits (look, tests). */
  async acceptanceSettled(): Promise<void> {
    if (this.pendingAcceptance) await this.runAcceptance();
    else if (this.acceptanceRun) await this.acceptanceRun;
  }

  /** Proposal orders of the user that no agent has read yet; every tool result names their number. */
  get unreadProposalOrders(): number {
    return this.hub.proposals?.unreadOrders() ?? 0;
  }

  /**
   * A proposal of the agent (`codecivitas_propose`): checked, previewed and kept as a draft that the user sees in the
   * window. Never an order: only the user orders, by a click in the window. `ok` false: the proposal was refused.
   */
  propose(input: { title?: unknown; reason?: unknown; steps?: unknown }): { text: string; ok: boolean } {
    const store = this.hub.modelStore;
    if (!store) return { text: "No model loaded yet.", ok: false };
    const proposals = this.hub.proposals;
    if (!proposals) return { text: "Open a solution first: proposals belong to it.", ok: false };
    const value: Record<string, unknown> = { schema: PROPOSAL_SCHEMA, title: input.title, steps: input.steps };
    if (typeof input.reason === "string" && input.reason.trim() !== "") value.reason = input.reason;
    let stored: StoredProposal;
    try {
      stored = proposals.create(value, store.model, { by: "agent", agent: this.hub.agent });
    } catch (e) {
      if (e instanceof ProposalError) return { text: e.message, ok: false };
      throw e;
    }
    this.hub.broadcastProposals();
    const preview = stored.preview;
    const lines = [`Proposal ${stored.id}: ${proposalSummary(preview)}`];
    preview.steps.forEach((s, i) => lines.push(`${i + 1}. ${proposalStepSentence(s)}`));
    const warnings = preview.problems.filter((w) => w.severity === "warning");
    if (warnings.length > 0) lines.push(`Worth knowing: ${warnings.slice(0, 5).map(proposalProblemText).join(" ")}${warnings.length > 5 ? ` And ${warnings.length - 5} more.` : ""}`);
    if (preview.assumptions.length > 0) lines.push(preview.assumptions.join(" "));
    lines.push("The user decides in the window whether to order it.");
    return { text: lines.join("\n"), ok: true };
  }

  /**
   * Answers the window about proposals: a draft of the user, the order (the user's click), withdraw, remove,
   * preview again. The window that asked gets the list with its requestId, the others the list; a refusal is `error`
   * with the requestId and `bad-proposal`.
   */
  private async proposalRequest(message: ProposalMessage, reply: (m: ServerMessage) => void, viewId: string): Promise<void> {
    const requestId = String(message.requestId);
    const fail = (text: string, code = "bad-proposal") => reply({ type: "error", requestId, code, message: text });
    const proposals = this.hub.proposals;
    if (!proposals) return fail("Open a solution to make proposals.", "no-solution");
    const store = this.hub.modelStore;
    try {
      switch (message.type) {
        case "proposal.create": {
          if (!store) return fail("No model is loaded yet", "no-model");
          const input = (typeof message.proposal === "object" && message.proposal !== null ? message.proposal : {}) as unknown as Record<string, unknown>;
          const stored = proposals.create({ ...input, schema: PROPOSAL_SCHEMA }, store.model, { by: "user" });
          return this.hub.answerProposals(viewId, requestId, stored.id);
        }
        case "proposal.order": {
          if (!store) return fail("No model is loaded yet", "no-model");
          const id = Number(message.id);
          const wasDraft = proposals.get(id)?.state === "draft";
          const model = store.model;
          const stored = await proposals.order(id, model);
          // A new order from the model now shown: after the next analysis the comparison of the two serves its acceptance.
          if (wasDraft && stored.order && this.loadedFile?.store.model === model) {
            if (this.orderedFrom?.model !== model) this.orderedFrom = { model, keys: new Set() };
            this.orderedFrom.keys.add(stored.order.snapshot);
          }
          return this.hub.answerProposals(viewId, requestId, id);
        }
        case "proposal.withdraw": {
          const id = Number(message.id);
          if (!proposals.withdraw(id)) return fail(`Proposal ${id} is not open: only a draft or an order before its acceptance can be withdrawn.`);
          this.live.proposalChanged(id, false);
          return this.hub.answerProposals(viewId, requestId, id);
        }
        case "proposal.remove": {
          const id = Number(message.id);
          if (!proposals.remove(id)) return fail(`There is no proposal ${id}.`);
          this.live.proposalChanged(id, true);
          return this.hub.answerProposals(viewId, requestId, id);
        }
        case "proposal.refresh": {
          if (!store) return fail("No model is loaded yet", "no-model");
          proposals.refresh(store.model);
          return this.hub.answerProposals(viewId, requestId);
        }
      }
    } catch (e) {
      if (e instanceof ProposalError) return fail(e.message);
      throw e;
    }
  }

  /** What `look` says about proposals: open orders in full the first time (they count as read then), drafts, the last acceptance. */
  private proposalLines(): string[] {
    const proposals = this.hub.proposals;
    if (!proposals) return [];
    const r = proposalLook(proposals.list(), { agent: this.hub.agent });
    if (r.delivered.length > 0 && proposals.markRead(r.delivered)) this.hub.broadcastProposals();
    return r.lines;
  }

  // --- zoning ------------------------------------------------------------------------------------

  /**
   * Writes the zoning of targets in the model now shown, then lays the city out again with it, as for a new
   * model: buildings change form and place, the city grows into the new layout and the city plan stays valid. An
   * agent writes only its own suggestions; what the user set stays. `target` is an ID or a name the model knows
   * once. Used by the development harness (`llm-sim.mjs`, `POST /zone`) and tests; the window writes through the
   * build mode (`build`) and the agent through `survey` and `planCity`, both with IDs only.
   */
  zone(changes: readonly (ZoningChange & { target?: unknown })[], author: ZoningAuthor): { text: string; changed: number } {
    const store = this.hub.modelStore;
    if (!store) return { text: "No model loaded yet.", changed: 0 };
    const zoning = this.useZoning(this.solution?.path ?? store.solutionKey);
    const types = new Map(store.model.types.map((t) => [t.id, t]));
    const who: ZoningAuthor = author.by === "agent" ? { by: "agent", agent: author.agent ?? this.hub.agent } : author;
    const lines: string[] = [];
    let changed = 0;
    for (const change of changes) {
      const target = this.zoningTarget(change.target, types, change);
      if (typeof target === "string") {
        lines.push(target);
        continue;
      }
      const shown = target.kind === "district" ? target.name : simpleName(target.name);
      try {
        const { entry, heldByUser } = zoning.set(target, who, change);
        changed++;
        const layer = who.by === "user" ? entry.user : entry.agent;
        const parts: string[] = [];
        if (layer?.form !== undefined) parts.push(buildingFormWord(formOfKey(layer.form)!));
        if (layer?.place !== undefined) parts.push(`place ${layer.place}`);
        if (layer?.ring !== undefined) parts.push(`ring ${layer.ring}`);
        if (layer?.keep) parts.push("the form of the rules");
        const what = parts.length > 0 ? parts.join(", ") : "back to the rules";
        let line = `${shown}: ${what} (${who.by === "user" ? "set by the user" : "suggested"}).`;
        if (heldByUser.length > 0) line += ` The user chose ${heldByUser.map((f) => (f === "form" ? buildingFormWord(formOfKey(entry.user!.form!)!) : `${f} ${entry.user![f]}`)).join(", ")}; that stays.`;
        lines.push(line);
      } catch (e) {
        if (!(e instanceof ZoningError)) throw e;
        lines.push(`${shown}: ${e.message}`);
      }
    }
    if (changed > 0) this.relayout();
    return { text: lines.join("\n"), changed };
  }

  /**
   * A type or district of the model by ID or name, or the reason why not. A name is read for what the change can
   * apply to: a ring only to a district, a form, a place or `keep` only to a type. So a namespace named like its
   * project (or like a type) is the district for a ring, and the type for a form; where the name stays ambiguous for
   * that kind (a namespace in two projects, two types of that name), the agent is asked for the ID. Only when no
   * district or type of that name is there does the symbol index decide, as before.
   */
  private zoningTarget(ref: unknown, types: ReadonlyMap<string, { qualifiedName: string; kind: ZoningTarget["kind"] }>, change: ZoningChange = {}): ZoningTarget | string {
    const store = this.hub.modelStore!;
    if (typeof ref !== "string" || ref.trim() === "") return "A change needs a target: the ID or name of a type or namespace.";
    if (!store.nodeOf.has(ref) && !types.has(ref)) {
      const byName = this.zoningByName(ref, types, change);
      if (byName) return byName;
    }
    let id = ref;
    if (!store.nodeOf.has(id)) {
      const found = store.index.resolve(ref);
      if (!found.ok) return found.reason === "ambiguous" ? `"${ref}" names several: ${found.candidates.slice(0, 5).join(", ")}. Use the ID.` : `"${ref}" is not in the model.`;
      if (found.ids.length !== 1) return `"${ref}" names ${found.ids.length} places. Use the ID.`;
      id = found.ids[0]!;
    }
    const type = types.get(id);
    if (type) return { id, name: type.qualifiedName, kind: type.kind };
    const node = store.nodeOf.get(id);
    if (node !== undefined && store.city.kind[node] === NodeKind.District) return { id, name: store.label(id), kind: "district" };
    return `"${ref}" is neither a type nor a namespace.`;
  }

  /**
   * `zoningTarget` by name: the districts whose namespace is `ref` and the types whose qualified name is `ref`, the
   * kind the change applies to first (`ring`: districts; `form`, `place`, `keep`: types; `clear` alone: both). One of
   * them: it; several: a question for the ID; none of the wanted kind: the one of the other kind, whose check then says
   * what fits it. Null when neither is there (the symbol index decides).
   */
  private zoningByName(ref: string, types: ReadonlyMap<string, { qualifiedName: string; kind: ZoningTarget["kind"] }>, change: ZoningChange): ZoningTarget | string | null {
    const store = this.hub.modelStore!;
    const city = store.city;
    const districts: ZoningTarget[] = [];
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.District) continue;
      const id = city.strings[city.idRef[i]!]!;
      // The namespace as the index names it (the city's label of a district may be its last part only).
      if (store.index.label(id) === ref) districts.push({ id, name: store.label(id), kind: "district" });
    }
    const typed: ZoningTarget[] = [];
    for (const [id, t] of types) if (t.qualifiedName === ref) typed.push({ id, name: t.qualifiedName, kind: t.kind });
    if (districts.length === 0 && typed.length === 0) return null;
    const ring = change.ring !== undefined;
    const forType = change.form !== undefined || change.place !== undefined || change.keep !== undefined;
    const wanted = ring && !forType ? districts : forType && !ring ? typed : [...districts, ...typed];
    const pick = wanted.length > 0 ? wanted : districts.length > 0 ? districts : typed;
    if (pick.length === 1) return pick[0]!;
    const ids = `${pick.slice(0, 5).map((t) => t.id).join(", ")}${pick.length > 5 ? ", …" : ""}`;
    if (pick.every((t) => t.kind === "district")) return `"${ref}" names ${pick.length} namespaces (one per project): ${ids}. Use the ID.`;
    if (pick.every((t) => t.kind !== "district")) return `"${ref}" names ${pick.length} types: ${ids}. Use the ID.`;
    return `"${ref}" names both a namespace and a type: ${ids}. Use the ID (a ring is for the namespace, a form or place for the type).`;
  }

  /**
   * Lays the city out again from the model now shown, with the plan and the zoning as they are now. Only the zoning
   * or the plan changed, so the model in memory is used again (about 2 s less at 20,000 types); the file is
   * read anew only when it changed since it was loaded.
   */
  private relayout(): void {
    if (this.relayoutTimer) clearTimeout(this.relayoutTimer);
    this.relayoutTimer = null;
    if (!this.watch || this.closed) return;
    const { path, solutionDir } = this.watch;
    const loaded = this.loadedFile;
    const same = loaded && loaded.path === path && loaded.store === this.hub.modelStore && mtime(path) === loaded.mtimeMs ? loaded.store : undefined;
    void this.load(path, solutionDir, same);
  }

  /** Lays the city out again a moment after the last call; calls that come close together cost one layout. */
  private scheduleRelayout(delayMs: number = RELAYOUT_DELAY_MS): void {
    if (this.closed) return;
    if (this.relayoutTimer) clearTimeout(this.relayoutTimer);
    this.relayoutTimer = setTimeout(() => this.relayout(), delayMs);
    this.relayoutTimer.unref();
  }

  // --- build mode of the window ------------------------------------------------------------------------

  /**
   * Answers the build mode: the zoning of one target, changes of the user's layer, "reset to rules", and two buildings
   * that trade lots in the city plan. The answer goes out first, the city a moment later (`USER_RELAYOUT_DELAY_MS`).
   * What the user sets is checked like the suggestions of an agent: IDs only, known forms, no form where the kind or
   * the test project decides. A bad request gets `error` with its requestId and changes nothing.
   */
  private build(message: BuildMessage, reply: (m: ServerMessage) => void): void {
    const store = this.hub.modelStore;
    const requestId = String(message.requestId);
    const fail = (text: string, code = "bad-zoning") => reply({ type: "error", requestId, code, message: text });
    if (!store) return fail("No model is loaded yet", "no-model");
    // While the city is surveyed anew, it has no plan to trade or move lots in; its zoning may change (laid out after it).
    if (this.resurveying && (message.type === "lots.swap" || message.type === "lots.move" || message.type === "lots.free")) {
      return fail(this.resurveying.kind === "undo" ? "The city is being put back as it was; try again in a moment." : "The city is being surveyed anew; try again in a moment.", "busy");
    }
    const zoning = this.useZoning(this.solution?.path ?? store.solutionKey);
    try {
      switch (message.type) {
        case "zoning.get": {
          const info = typeof message.id === "string" ? zoningInfo(store, zoning, message.id) : null;
          if (!info) return fail(`"${String(message.id)}" is neither a type nor a district of the model.`);
          return reply({ type: "zoning", requestId, entries: [info] });
        }
        case "zoning.set": {
          const r = setUserZoning(store, zoning, message.changes, message.restore === true, message.agents);
          // Undo and redo of a reset are restores: what they put back no longer counts as taken away.
          if (message.restore === true) this.buildLog.restored(r.after);
          reply({ type: "zoning", requestId, entries: r.after, before: r.before });
          return this.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
        }
        case "zoning.reset": {
          const r = resetUserZoning(store, zoning, { agent: message.agent === true });
          this.buildLog.reset(r.before, message.agent === true);
          reply({ type: "zoning", requestId, entries: r.after, before: r.before });
          if (r.before.length > 0) this.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
          return;
        }
        case "lots.swap": {
          const refused = swapPrecheck(store, message.a, message.b);
          if (refused) return fail(refused, "bad-swap");
          const path = this.loadedFile?.path;
          // The plan kept last, not the one of the store: a second swap before the city is laid out keeps the first.
          const plan = path ? this.planFor(path) : null;
          if (!path || !plan) return fail("The city has no plan yet; wait for the model.", "bad-swap");
          const swapped = swapLots(plan, message.a, message.b);
          if (typeof swapped === "string") return fail(swapRefusalText(store, message.a, message.b, swapped), swapped === "other-district" ? "other-district" : "bad-swap");
          // A building at the square or the edge becomes normal in the same step (or undo puts its place back).
          const places = placesAfterSwap(store, zoning, [message.a, message.b], message.restore);
          this.keepPlan(path, swapped);
          this.buildLog.swapped(message.a, message.b);
          reply({ type: "zoning", requestId, entries: places.after, before: places.before, swapped: [message.a, message.b] });
          return this.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
        }
        case "lots.move": {
          const id = message.id;
          const refused = swapPrecheck(store, id, id);
          if (refused) return fail(refused, "bad-move");
          if (typeof message.x !== "number" || typeof message.z !== "number" || !Number.isFinite(message.x) || !Number.isFinite(message.z)) {
            return fail("A move needs the corner of the new lot: x and z in metres.", "bad-move");
          }
          const path = this.loadedFile?.path;
          const plan = path ? this.planFor(path) : null;
          if (!path || !plan) return fail("The city has no plan yet; wait for the model.", "bad-move");
          const moved = moveLot(plan, id, message.x, message.z);
          if (typeof moved === "string") return fail(moveRefusalText(store, id, moved), moved === "other-district" ? "other-district" : "bad-move");
          // Onto a building of the same footprint it is a swap; that one must be a building of the model too.
          if (moved.swapped) {
            const other = swapPrecheck(store, id, moved.swapped);
            if (other) return fail(other, "bad-move");
          }
          const places = placesAfterSwap(store, zoning, moved.swapped ? [id, moved.swapped] : [id], message.restore);
          this.keepPlan(path, moved.plan);
          if (moved.swapped) this.buildLog.swapped(id, moved.swapped);
          else this.buildLog.moved(id, moved.from, moved.to);
          if (moved.swapped) reply({ type: "zoning", requestId, entries: places.after, before: places.before, swapped: [id, moved.swapped] });
          else reply({ type: "zoning", requestId, entries: places.after, before: places.before, moved: { id, x: moved.to.x, z: moved.to.z, from: moved.from } });
          return this.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
        }
        case "lots.free": {
          const path = this.loadedFile?.path;
          const plan = path ? this.planFor(path) : null;
          if (!plan) return fail("The city has no plan yet; wait for the model.", "bad-move");
          const free = typeof message.id === "string" ? freeLots(plan, message.id) : null;
          if (!free) return fail(`"${String(message.id)}" is not a building of the city.`, "bad-move");
          return reply({ type: "lots", requestId, free: { id: message.id, ...free } });
        }
      }
    } catch (e) {
      if (!(e instanceof ZoningError)) throw e;
      fail(e.message);
    }
  }

  /** Runs a layout that is waiting at once. True if there was one. For tests and the development harness. */
  flushRelayout(): boolean {
    if (!this.relayoutTimer) return false;
    this.relayout();
    return true;
  }

  // --- planning by the agent -----------------------------------------------------------------------

  /**
   * One batch of what is still open to plan (`codecivitas_survey`): districts first, then the uncertain types.
   * `after` continues after the last ID of the previous batch; `district` keeps to what lies inside one district.
   */
  survey(input: { after?: string | undefined; district?: string | undefined } = {}): string {
    const store = this.hub.modelStore;
    if (!store) return "No model loaded yet.";
    const zoning = this.useZoning(this.solution?.path ?? store.solutionKey);
    const text = this.planning.survey(store, zoning, input);
    this.publishPlanning();
    return text;
  }

  /**
   * Writes the suggestions of the agent (`codecivitas_zone`) into its own layer of the zoning and lays the city out
   * again a moment later. What the user set stays.
   */
  planCity(proposals: readonly Proposal[]): string {
    const store = this.hub.modelStore;
    if (!store) return "No model loaded yet.";
    const zoning = this.useZoning(this.solution?.path ?? store.solutionKey);
    const r = this.planning.propose(store, zoning, this.hub.agent, proposals);
    this.publishPlanning();
    if (r.written > 0) this.scheduleRelayout();
    return r.text;
  }

  /** Sends the planning state to the windows now, and again when the agent stops counting as planning. */
  private publishPlanning(): void {
    if (this.closed) return;
    const store = this.hub.modelStore;
    if (!store || this.hub.status.state !== "ready") return;
    this.hub.setStatus({ ...this.hub.status, planning: this.planning.state(store, this.zoningStore) });
    if (this.planningTimer) clearTimeout(this.planningTimer);
    const wait = this.planning.activeFor;
    if (wait > 0) {
      this.planningTimer = setTimeout(() => this.publishPlanning(), wait + 50);
      this.planningTimer.unref();
    }
  }

  // --- show --------------------------------------------------------------------------------------

  /**
   * `bookmark` names a saved view; the fields of `scene` apply on top of it. `panel` is a panel of the cockpit to
   * open with it, a hint beside the scene: with a suggestion it opens only when the user accepts.
   */
  async show(scene: Scene, bookmark?: string, panel?: PanelId): Promise<ShowResult> {
    let bookmarkNote = "";
    // The metric the agent gave itself; one a bookmark brings is checked there (`bookmarkMetric`).
    const ownMetric = scene.metric;
    if (bookmark !== undefined) {
      const bookmarks = this.hub.bookmarks;
      const b = bookmarks?.find(bookmark);
      if (!b) {
        const names = bookmarks?.list().map((x) => x.name) ?? [];
        return { text: names.length > 0 ? `No bookmark "${bookmark}". Bookmarks: ${names.join(", ")}` : `No bookmark "${bookmark}"; this solution has none yet.`, confirmed: false };
      }
      // Symbols that are gone since the bookmark was saved are left out instead of failing the whole view.
      const store = this.hub.modelStore;
      const known = (id: string) => store !== null && (store.nodeOf.has(id) || store.index.label(id) !== undefined);
      // The bookmark's metric comes back as the window keeps it, also in a lens without metrics (it stays for the lens it
      // belongs to). In a lens with metrics of its own it applies only when it is one of them; otherwise the lens shows
      // its default, and the agent hears so: a bookmark never makes show fail.
      const lens: Lens = scene.lens ?? b.lens;
      const metric = bookmarkMetric(lens, b.metric, scene.metric);
      if (metric.note) bookmarkNote = metric.note;
      scene = { select: b.select.filter(known), lens: b.lens, focus: b.focus, camera: { frame: b.frame.filter(known) }, ...(metric.value !== undefined ? { metric: metric.value } : {}), ...(b.path ? { path: b.path } : {}), ...(b.healthView ? { healthView: b.healthView } : {}), ...scene };
    }
    // An agent usually calls show right after open, while the browser is still starting and loading the window.
    // Instead of losing that scene, wait for the window the server just opened.
    const sinceOpened = Date.now() - this.browserOpenedAt;
    if (this.hub.viewCount === 0 && this.browserOpenedAt > 0 && sinceOpened < WINDOW_START_MS) {
      await this.hub.waitForView(WINDOW_START_MS - sinceOpened);
    }
    // A metric of another lens would have no effect; the agent hears it instead of a silent default (lens-look.ts).
    const mismatch = metricMismatch(scene.lens ?? this.hub.scene.lens, ownMetric);
    if (mismatch) return { text: mismatch, confirmed: false };
    // A scene of the agent's own during a tour is a detour: the tour pauses instead of moving on under it. Notes
    // alone change nothing the tour shows, so the tour plays on (found with OpenCode and Codex).
    const notesOnly = Object.keys(scene).every((k) => k === "marks");
    if (!notesOnly) this.tours.agentShowed();
    const outcome = await this.hub.show(scene, "llm", panel);
    const applied = outcome.kind === "ack" && outcome.report.status === "applied";
    // What the window said it shows for this scene, for `look` while the scene stays (the lens Relations).
    if (outcome.kind === "ack" && applied) this.lastShown = { scene: outcome.scene, report: outcome.report, at: Date.now() };
    // One sentence with what the lens shows, when the scene set the lens or its metric; in the lenses Impact and Path
    // also when it changed what they are asked about (the selection, the focus or the question of the path).
    const lensNow = outcome.kind === "ack" ? outcome.scene.lens : undefined;
    const asks = (lensNow === "impact" || lensNow === "path") &&(scene.select !== undefined || scene.focus !== undefined || scene.path !== undefined);
    const city = this.hub.modelStore?.city ?? null;
    const lensAsked = applied && (scene.lens !== undefined || scene.metric !== undefined || scene.healthView !== undefined || asks);
    // The findings of the lens Architecture may be on their way from the model worker.
    if (lensAsked && lensNow === "architecture") await this.architectureFor(city);
    const store = this.hub.modelStore;
    if (lensAsked && store && lensNow !== undefined && FACT_LENSES.includes(lensNow)) await codeFactsReady(store.model);
    const lensLine = !lensAsked ? null : lensNow === "health" ? (store ? await this.healthShowLine(store, outcome.kind === "ack" ? outcome.scene.healthView : undefined) : null) : lensNow !== undefined && FACT_LENSES.includes(lensNow) ? (store ? factLensLines(store.model, lensNow, this.partsWay, outcome.kind === "ack" ? outcome.scene.metric : undefined).join(" ") || null : null) : lensShowLine(city, outcome.scene, this.hub.lead?.capabilities.lenses, this.churn?.forCity(city) ?? null, this.layerStyle);
    // A view of the lens Health asked for in another lens is kept for it (as a metric is), and said.
    const healthNote = applied && scene.healthView !== undefined && lensNow !== "health" ? ` The sight ${scene.healthView} shows once the lens is health.` : "";
    const text = this.reportText(outcome) + (panel && applied ? ` Panel: ${panel}.` : "") + (lensLine ? ` ${lensLine}` : "") + healthNote + (bookmarkNote ? ` ${bookmarkNote}` : "");
    return { text, confirmed: applied };
  }

  /**
   * What `show` says of the lens Health: the view shown first, then its lines; the view coverage
   * by the coverage file (or why there is none), the others by the lens data.
   */
  private async healthShowLine(store: ModelStore, asked: HealthView | undefined): Promise<string | null> {
    const view = healthViewShown(store.model, asked, this.coverage.info?.state === "ready");
    if (view === "coverage") {
      await this.coverage.lookFresh();
      const [line] = this.coverage.lookLines((id) => store.label(id), []);
      return `Sight coverage. ${line ?? "Coverage: not read yet."}`;
    }
    if (view === "findings") return `Sight findings. ${findingsLensLines(codeFactsOf(store.model)).join(" ")}`;
    const lines = factLensLines(store.model, "health", this.partsWay);
    return `Sight ${view === "refactor" ? "refactor list" : "compiler"}. ${lines.join(" ")}`;
  }

  /**
   * The built-in tour "Where to repair first?" (`core/src/tour-repair.ts`): the refactor list of
   * the model shown, each method with its measured coverage and the changes of its type from Git. Why it cannot be
   * made, when it cannot.
   */
  private repairTour(): Tour | string {
    const store = this.hub.modelStore;
    if (!store) return "No model is shown, so there is no refactor list to tour.";
    const list = refactorList(store.model);
    if (!list) return "The tour needs the refactor list of the analysis (the part refactorPriority, AICB 0.5.530.212 or later).";
    const entries = list.entries.filter((e) => e.type !== null && store.nodeOf.has(e.type));
    if (entries.length === 0) return "The refactor list names no method of the model shown: nothing to repair first.";
    const churn = this.churn?.forCity(store.city) ?? null;
    const fits = churnFits(store.city, churn);
    const candidates = entries.map((e): RepairCandidate => {
      const type = e.type!;
      const c: RepairCandidate = { member: e.member, type, name: `${store.label(type)}.${e.name ?? e.member}`, rank: e.rank, complexity: e.complexity, testState: e.testState };
      if (e.depth !== undefined) c.depth = e.depth;
      const measured = this.coverage.measuredOf(e.member);
      if (measured !== undefined) c.measured = measured;
      if (fits) c.changes = churn.changes[store.nodeOf.get(type)!] ?? 0;
      return c;
    });
    const history: RepairTourInput["history"] = fits ? { known: true, window: churnWindowText(churn.info) } : { known: false, ...(churn?.info.state === "pending" ? { why: "it is still being read" } : {}) };
    return repairTour({ candidates, listed: list.candidates, coverage: this.coverage.repairBasis(), history }) ?? "The refactor list names no method of the model shown: nothing to repair first.";
  }

  /** The built-in tour over the changed places by risk, from the last review. */
  private changedByRiskTour(): Tour | string {
    const review = this.live?.reviewInfo;
    if (!review) return "No review of the changed places yet: the window's button \"Check changed places\" asks the provider (way 2).";
    if (review.state !== "ready") return `The review of the changed places failed: ${plainLine(review.message ?? "", 200)}`;
    return reviewTour(review) ?? "The review found no changed member of the code outside tests.";
  }

  /** The agent asks for that tour before a review ran: it starts one, if the provider can. */
  private startReviewForTour(): string | null {
    if (!this.live.can("review")) return null;
    if (this.live.info()?.running.some((r) => r.kind === "review")) return "The review of the changed places runs; look says when it is done, then start the tour again.";
    if (this.live.reviewInfo) return null;
    void this.live.runReview("branch").catch((e: unknown) => this.options.log?.(`review failed: ${(e as Error).message}`));
    return `Asking the provider about the changed places now (it may take a while). look says when it is done; then start ${REVIEW_TOUR_NAME} again.`;
  }

  /** The warnings of an export, kept for its model file; an `unchanged` answer without any keeps the ones before. */
  private keepExportNotes(modelPath: string, result: { warnings: string[]; revision?: string; unchanged?: true }): void {
    const warnings = (result.warnings ?? []).filter((w) => typeof w === "string" && w !== "").slice(0, 50).map((w) => w.slice(0, 2000));
    if (warnings.length === 0) {
      if (!result.unchanged) this.exportNotes.delete(modelPath);
    } else this.exportNotes.set(modelPath, { ...(result.revision ? { revision: result.revision } : {}), warnings });
    // The watch may have loaded the file before the call answered: the status says the notes now.
    const store = this.hub.modelStore;
    if (!store || this.loadedFile?.path !== modelPath || this.hub.status.state !== "ready") return;
    const now = statusWarnings(this.modelNotes(store.model, modelPath));
    if (JSON.stringify(now) === JSON.stringify(this.hub.status.warnings ?? [])) return;
    const status: ModelStatus = { ...this.hub.status };
    if (now.length > 0) status.warnings = now;
    else delete status.warnings;
    this.notesToldNo = -1;
    this.hub.setStatus(status);
  }

  /** The notes on an analysis: what its export warned of (part warnings, such as a filter's side file), then its own. */
  private modelNotes(model: Model, path: string | undefined): string[] {
    const kept = path ? this.exportNotes.get(path) : undefined;
    const own = model.warnings ?? [];
    if (!kept || (kept.revision !== undefined && model.source.revision !== undefined && kept.revision !== model.source.revision)) return own;
    return [...new Set([...kept.warnings, ...own])];
  }

  /** Waits for the window the server has just opened (as `show` does), so a tour started right after `open` is seen. */
  private async windowStarting(): Promise<void> {
    const sinceOpened = Date.now() - this.browserOpenedAt;
    if (this.hub.viewCount === 0 && this.browserOpenedAt > 0 && sinceOpened < WINDOW_START_MS) await this.hub.waitForView(WINDOW_START_MS - sinceOpened);
  }

  // --- tour --------------------------------------------------------------------------------------

  /** `codecivitas_tour`: start, add, branch, step, pause, resume, stop, status, wait, save (`tours.ts`). */
  tour(input: TourInput): Promise<TourResult> {
    return this.tours.tool(input);
  }

  private reportText(o: ShowOutcome): string {
    const store = this.hub.modelStore;
    const name = (id: string) => {
      if (!store) return id;
      const where = store.location(id);
      return where ? `${store.label(id)} (${where})` : store.label(id);
    };
    switch (o.kind) {
      case "error":
        return o.candidates && o.candidates.length > 0 ? `${o.message} Candidates: ${o.candidates.join(", ")}` : o.message;
      case "no-view":
        return `No view is open. Ask the user to open ${this.url}`;
      case "timeout":
        return "The view did not confirm in time (window hidden or busy?). The scene may not be visible.";
      case "ack": {
        const r = o.report;
        if (r.status === "suggested") {
          return "The user is working in the view, so this was shown as a suggestion. Nothing moved; the user decides.";
        }
        if (r.status === "rejected") return `The view rejected the scene${r.reason ? ` (${r.reason})` : ""}.`;
        const parts: string[] = [];
        const focus = r.focus.slice(0, 3).map(name);
        if (focus.length > 0) parts.push(`Focus: ${focus.join(", ")}${r.focus.length > 3 ? ` and ${r.focus.length - 3} more` : ""}.`);
        if (o.scene.lens !== "overview") parts.push(`Lens: ${o.scene.lens}.`);
        if (r.visible.incoming + r.visible.outgoing > 0) parts.push(`Visible: ${r.visible.incoming} incoming, ${r.visible.outgoing} outgoing relations.`);
        if (r.visible.truncated) parts.push("There are more relations than the view draws; it shows the nearest and strongest.");
        if (r.visible.dimmed > 0) parts.push(`${r.visible.dimmed.toLocaleString("en")} buildings dimmed.`);
        // A file that is gone since the analysis: the panel shows no source, and the confirmation says so.
        const panel = o.scene.open && store ? codePanelLook(store, o.scene.open) : null;
        if (o.scene.open) parts.push(`Code panel: ${panel ? panel.text : o.scene.open.symbol}.`);
        // The notes pinned to buildings, so a call that only marks hears that it did (found with OpenCode).
        const marks = o.scene.marks ?? [];
        if (marks.length > 0) {
          const at = [...new Set(marks.map((k) => k.at))];
          parts.push(`Your notes: ${marks.length} on ${at.slice(0, 3).map((id) => store?.label(id) ?? id).join(", ")}${at.length > 3 ? ` and ${at.length - 3} more` : ""}.`);
        }
        parts.push(panel?.missing ? `Confirmed after ${(r.durationMs / 1000).toFixed(1)} s, except the code panel: it shows no source.` : `Confirmed after ${(r.durationMs / 1000).toFixed(1)} s.`);
        return parts.join(" ");
      }
    }
  }

  // --- look --------------------------------------------------------------------------------------

  /**
   * `abroad`: the full lines about packages and references beside the solution instead of the short one. `changes`: the
   * full list of what changed since the previous analysis instead of its first line.
   */
  async look(search?: string, options: { abroad?: boolean; changes?: boolean } = {}): Promise<LookResult> {
    if (search !== undefined && search.trim() !== "") {
      const store = this.hub.modelStore;
      if (!store) return { text: "No model loaded yet." };
      const hits = store.search(search, 10);
      return { text: hits.length === 0 ? `No type matches "${search}".` : hits.map((h) => `${h.qualifiedName} [${h.kind}]`).join("\n") };
    }
    // An acceptance that waits is made now: the agent reads the result of its work, not the state before it.
    await this.acceptanceSettled();
    // A comparison that runs in a worker is waited for (the windows are answered meanwhile); then the store is read.
    const known = this.hub.modelStore ? await this.changesSettled() : null;
    const store = this.hub.modelStore;
    const changes = store ? known : null;
    const s = this.hub.status;
    const lines: string[] = [];
    // With `ready` the message only repeats the counts (and a note of CodeCivitas); the analyser's notes come once below.
    const note = s.state === "ready" ? (store?.solutionNote ?? null) : (s.message ?? null);
    lines.push(`Model: ${s.state}${s.counts ? ` (${s.counts.projects} projects, ${s.counts.types} types)` : ""}${note ? `; ${note.replace(/\.$/, "")}` : ""}.`);
    if (s.state === "waiting" && s.expectedModelPath) lines.push(`Expected model file: ${s.expectedModelPath}`);
    // Whether the analysis shown is older than the code, and what comes next.
    lines.push(...(await this.freshnessLines()));
    // AICB's shared mode on way 2: other sessions see the same analysis; also before the city stands.
    lines.push(...sharedAicbLines(this.live.info()));
    // Way 1: a domain map the user saved for the agent to write; with the parts above, what the user asked for.
    lines.push(...this.domainAskLines());
    lines.push(...this.layerAskLines());
    this.askedUnread = false;
    // What the user asked in the start check: to check AICB and analyse, to plan the city now.
    lines.push(...this.startAskLook());
    // The lens data of a large model come from the model worker: waited for, so look never makes them here.
    if (store) await codeFactsReady(store.model);
    if (store && s.state === "ready" && this.notesToldNo !== this.analysisNo) {
      this.notesToldNo = this.analysisNo;
      lines.push(...analysisNotesLines(this.modelNotes(store.model, this.loadedFile?.path)));
      // What the analysis knows beyond structure (why used, test reach, fingerprints, signs), once per analysis.
      lines.push(...evidenceLines(store.model));
    }
    // What changed since the user's last visit: once when the city opens, in full with `changes`.
    if (store && this.chronicle) lines.push(...(await this.chronicle.lookLines(options.changes === true, this.staleAnalysis())));
    if (changes) lines.push(...changesLook(changes, { full: options.changes === true, ...(store ? { names: (name: string, id: string) => resolvesTo(store, name, id), taken: (name: string) => answers(store, name) } : {}) }));
    else if (options.changes === true) lines.push("No earlier analysis of this model to compare with: changes show from the next analysis on.");
    // Files changed since the last commit: a save just before this call is in it.
    if (store && this.sources) lines.push(...constructionLook(await this.sources.settled(), (id) => store.label(id)));
    // What the agents read last: the footprints in the city.
    if (this.trail) lines.push(...(await this.trail.lookLines()));
    lines.push(...this.orderLines());
    // The provider's runtime calls: diagnostics after a save, checks, the review.
    if (store) lines.push(...liveLookLines(this.live.info(), (id) => store.label(id), this.sources?.info?.files ?? 0));
    lines.push(...this.proposalLines());
    lines.push(...todoLines(this.hub.todos?.list() ?? [], (id) => store?.typeName(id) != null));
    // What the user marked as understood, and whether it changed since. Read only.
    lines.push(...understoodLines(this.hub.understood?.records() ?? [], store, this.hub.lead ? this.hub.scene.select : []));
    if (store && this.zoningStore) lines.push(...zoningLook(this.zoningStore.list(), (id) => store.nodeOf.has(id)));
    // Surveying the city anew: what the user did, and whether a fresh layout would be more compact.
    if (store) lines.push(...(await this.resurveyLines()));
    // What the user changed in the build mode since the last look, one line per kind; then it counts as read.
    if (store) lines.push(...this.buildLog.take((id) => store.label(id), this.hub.agent));
    if (store && s.state === "ready") lines.push(...this.planning.lookLines(store, this.zoningStore, { agreed: this.planningAgreed }));
    if (store) lines.push(...abroadLook(store.model, store.projectFiles, { full: options.abroad === true }));
    // What the window draws around the land and beyond it, in the same words as its key.
    if (store) lines.push(...landscapeLook(store.city));
    if (store) lines.push(...abroadLayoutLook(store.city));
    // The special places: which city carries one, and why. The same rules as the window.
    if (store) lines.push(...specialLook(store.city, this.hub.lead?.state?.specialPlaces, this.hub.lead?.state?.specialHidden));
    // The car parks: how many projects depend on each city, as the parked cars show it.
    if (store) lines.push(...carParkLook(store.city, this.hub.lead?.state?.carParks));
    // The running tour, a question of the user at a station (then read), the saved tours.
    lines.push(...this.tours.lookLines());
    const lead = this.hub.lead;
    if (!lead) {
      lines.push(this.endpoint.listening ? `No view connected. Window: ${this.url}` : "Not opened yet; call codecivitas_open.");
      return { text: lines.join("\n") };
    }
    const scene = this.hub.scene;
    const label = (id: string) => (store ? `${store.label(id)} = ${id}` : id);
    lines.push(scene.select.length > 0 ? `Selected: ${scene.select.slice(0, 5).map(label).join("; ")}` : "Nothing selected.");
    // Why the selection is used, as the analysis of use reached it (`reachedVia`), where the model says.
    if (store) lines.push(...whyUsedLines(store.model, scene.select, (id) => store.label(id)));
    if (store) lines.push(...selectionFactLines(store.model, scene.select, (id) => store.label(id)));
    // Types often committed with the selected ones without a code relation, from the same history as Hotspots.
    if (store && this.churn && scene.select.some((id) => store.typeName(id) != null)) {
      await this.churn.settled();
      lines.push(...togetherLook(store.city, this.churn.forCity(store.city), store.nodeOf, scene.select, (id) => store.label(id)));
    }
    // Measured test coverage: the file, its age, what it gives and what it could not map.
    if (store) {
      await this.coverage.lookFresh();
      lines.push(...this.coverage.lookLines((id) => store.label(id), scene.select));
    }
    // The view of the lens Health the user sees, as the window chooses it.
    const healthView = scene.lens === "health" && store ? `, sight ${healthViewShown(store.model, scene.healthView, this.coverage.info?.state === "ready")}` : "";
    // The sight of the lenses Effects, Wiring and Security: the filter or sight the user sees.
    const sight = scene.lens === "effects" || scene.lens === "wiring" || scene.lens === "security" ? `, metric ${lensMetricOf(scene.lens, scene.metric)}` : "";
    lines.push(`Lens: ${scene.lens}${healthView}${sight}${scene.focus ? `, focus ${scene.focus.direction} depth ${scene.focus.depth}` : ""}.`);
    if (scene.lens === "changes" && store) lines.push(...changesLensLook(changes, (id) => store.label(id)));
    // What the user keeps on purpose outside the model, for the lines of Unused and the sentence on the selection.
    const kept = scene.lens === "unused" ? keptByUser(this.hub.notes?.orders() ?? [], this.hub.notes?.localNotes() ?? []) : undefined;
    if (scene.lens === "unused" && store) lines.push(...unusedLook(store.city, (id) => store.label(id), kept));
    // The lens Hotspots waits a moment for a reading of the history that runs now (at most 3 s).
    const churn = scene.lens === "hotspots" && store && this.churn ? (await this.churn.settled(), this.churn.forCity(store.city)) : null;
    // The findings of the lens Architecture may be on their way from the model worker. The lens Impact does not wait:
    // the cycles among the dependents it names cost the main thread 40 to 60 ms at 100,000 types, once per city.
    if (store && scene.lens === "architecture") await this.architectureFor(store.city);
    if (store) lines.push(...lensLook(store.city, scene, lead.capabilities.lenses, (id) => store.label(id), churn, this.layerStyle, kept));
    // The lenses Domain, Security and Health, from the lens data of the model.
    if (store) lines.push(...factLensLines(store.model, scene.lens, this.partsWay, scene.metric));
    if (store && scene.lens === "health" && healthViewShown(store.model, scene.healthView, this.coverage.info?.state === "ready") === "findings") lines.push(...findingsLensLines(codeFactsOf(store.model)));
    if (store && scene.lens === "health") {
      const measured = this.coverage.refactorLine(refactorList(store.model)?.entries.map((e) => e.member) ?? []);
      if (measured) lines.push(measured);
    }
    // The lens Relations: what is related to the selection, and what the window draws (its own report, else its answer
    // to the agent's last scene while that is still the scene).
    if (store && scene.lens === "relations") {
      const shown = this.lastShown && sameShownScene(this.lastShown.scene, scene) && (lead.stateAt ?? 0) <= this.lastShown.at ? this.lastShown.report.visible : null;
      const own = lead.state?.relations;
      const drawn = own ? { ...own, from: "state" as const } : shown ? { incoming: shown.incoming, outgoing: shown.outgoing, ...(shown.truncated ? { truncated: true } : {}), from: "scene" as const } : null;
      lines.push(...relationsLook(store, scene, drawn));
    }
    if (scene.open) lines.push(`Code panel: ${store ? codePanelLook(store, scene.open).text : scene.open.symbol}`);
    const bookmarks = this.hub.bookmarks?.list() ?? [];
    if (bookmarks.length > 0) lines.push(`Bookmarks (show with bookmark): ${bookmarks.slice(0, 20).map((b) => b.name).join(", ")}${bookmarks.length > 20 ? ` and ${bookmarks.length - 20} more` : ""}`);
    const state = lead.state;
    if (state) {
      const map = mapLine(state);
      if (map) lines.push(map);
      if (state.panel) lines.push(`Panel: ${state.panel} (open on the left of the window).`);
      const inView = inViewLine(store, state, lead.stateAt ?? 0, this.hub.cameraShown);
      if (inView) lines.push(inView);
      const recent = state.lastActions.slice(0, 5).map((a) => {
        const ago = Math.max(0, Math.round((Date.now() - a.at) / 1000));
        return `${a.action}${a.target ? ` ${store?.label(a.target) ?? a.target}` : ""} (${ago}s ago)`;
      });
      if (recent.length > 0) lines.push(`User recently: ${recent.join(", ")}`);
    }
    return { text: lines.join("\n") };
  }

  /**
   * What `look` and `open` say about the analysis shown: a new one running, one that failed, or that the code is newer
   * (with the call to make on way 1). Waits a moment for the first look at the files of a new analysis.
   */
  /**
   * Whether the analysis shown is older than the code (and no new one runs): the chronicle then says that it compared
   * that analysis (on way 1). Read after `freshnessLines`, which waits for the count.
   */
  private staleAnalysis(): StaleAnalysis | null {
    const f = this.hub.status.state === "ready" ? this.freshness?.info() : null;
    if (!f || f.running || f.changedFiles === 0) return null;
    return { auto: f.auto };
  }

  private async freshnessLines(): Promise<string[]> {
    const f = this.freshness;
    if (this.hub.status.state !== "ready") return [];
    if (f) await f.settled(2000);
    const shown = this.hub.modelStore?.model.source;
    const solution = this.solution?.path ?? (shown ? solutionPathOf(shown) : null);
    const outputPath = this.solution ? this.modelPathFor(this.solution.path) : (this.watch?.path ?? null);
    // Way 1: the call names the parts the user turned on in the window, and those the analysis shown lacks.
    const parts = this.options.modelProvider ? {} : agentExport(this.hub.modelStore?.model ?? null, this.exportParts, outputPath !== null && this.watch?.path === outputPath, this.exportInclude());
    // What the analysis leaves out because of its size, and how to get it anyway.
    const plan = this.solution ? this.sizePlanNow() : null;
    const model = this.hub.modelStore?.model;
    const size = plan ? [leftOutLine(plan, this.options.modelProvider ? "provider" : "agent", model !== undefined && !Array.isArray(model.memberEdges), this.compactsNext())] : [];
    return [...freshnessLook(f?.info() ?? null, { solution, outputPath, ...parts }), ...size];
  }

  /**
   * The lines `codecivitas_open` adds once the city stands: the state of the analysis, the analyser's notes (once per
   * analysis) and what changed since the user's last visit, or that it follows (never "nothing changed" about an
   * analysis older than the code while the new one runs).
   */
  async openLines(): Promise<string[]> {
    const store = this.hub.modelStore;
    if (!store || this.hub.status.state !== "ready") return [];
    const out = await this.freshnessLines();
    await codeFactsReady(store.model);
    if (this.notesToldNo !== this.analysisNo) {
      this.notesToldNo = this.analysisNo;
      out.push(...analysisNotesLines(this.modelNotes(store.model, this.loadedFile?.path)));
      out.push(...evidenceLines(store.model));
    }
    const chronicle = await this.chronicle?.openLine(undefined, this.staleAnalysis());
    if (chronicle) out.push(chronicle);
    return out;
  }

  /**
   * What `look` says about orders and notes: open orders in full (they count as read from now on), the local notes of
   * the user and the notes that are no longer needed.
   */
  private orderLines(): string[] {
    const notes = this.hub.notes;
    if (!notes) return [];
    const out: string[] = [];
    const open = notes.orders().filter(isOpenOrder);
    if (open.length > 0) {
      out.push(`Open orders from the user (${open.length}). Carry them out with your file tools; the user confirms each edit in your host. CodeCivitas sees the line in the file by itself, no need to report back.`);
      for (const o of open) out.push(orderText(o));
      const read = new Map<number, OrderState>(open.filter((o) => o.state === "waiting").map((o) => [o.id, "read"]));
      if (notes.setStates(read)) this.hub.broadcastOrders();
    }
    const local = notes.localNotes();
    if (local.length > 0) {
      out.push(`Local notes of the user, not in the code (${local.length}): ${local.slice(0, 10).map((n) => `${n.name} ${n.kind}: "${n.reason}"`).join("; ")}${local.length > 10 ? ` and ${local.length - 10} more` : ""}`);
    }
    const stale = this.hub.modelStore?.notNeeded() ?? [];
    if (stale.length > 0) out.push(`Keep notes no longer needed, the code is used again (${stale.length}): ${stale.slice(0, 5).map((n) => `${n.name} = ${n.target}`).join("; ")}`);
    return out;
  }

  async close(): Promise<void> {
    if (this.closed) return this.closing ?? Promise.resolve();
    this.closed = true;
    this.closing = this.shutDown();
    return this.closing;
  }

  private closing: Promise<void> | null = null;

  /**
   * Stops what could start new work first (the watch of the model file, timers, the export, the sources, the windows:
   * their messages and their signs for the chronicle), then writes the chronicle while the model worker is still there,
   * then ends the worker and the provider.
   */
  private async shutDown(): Promise<void> {
    // No sign of the user or the agent after this: a sign would plan another write of the chronicle.
    this.hub.signs = null;
    if (this.watch) clearInterval(this.watch.timer);
    if (this.orderTimer) clearInterval(this.orderTimer);
    if (this.relayoutTimer) clearTimeout(this.relayoutTimer);
    if (this.planningTimer) clearTimeout(this.planningTimer);
    if (this.freshIdle) clearTimeout(this.freshIdle);
    this.relayoutTimer = this.planningTimer = this.freshIdle = null;
    // A city the model worker builds is not shown: what it did not do yet is left out there.
    if (this.building) this.stopBuild(this.building);
    this.dropComparison();
    this.dropAcceptance();
    this.indexWarm?.stop();
    this.dropArchitecture();
    // A resurvey not shown leaves the plan file as it was (its backup copy stays beside it); a measure is not wanted.
    this.resurveying = null;
    this.freshLand?.run?.cancel();
    this.hub.proposals?.stop();
    this.live.close();
    this.tours.close();
    // Scenes that wait for a window or its answer end now ("no view").
    this.hub.close();
    this.freshness?.close();
    this.exportRun?.abort();
    this.sources?.close();
    this.churn?.close();
    this.coverage.close();
    this.trail?.close();
    // The windows go first: nothing they send is taken any more (the hub is closed), and the port is free.
    await this.endpoint.stop();
    // The city chronicle writes what the user saw last while the worker is still there.
    await this.chronicle?.close();
    await this.plansWritten();
    this.modelWorker?.close();
    const provider = this.provider;
    this.provider = null;
    if (provider) await (await provider.catch(() => null))?.close();
  }
}

/** "Analyzing documents: 3 / 20" as the provider says it, else a plain statement. */
function progressText(p: ExportProgress): string {
  return p.message?.trim() || "analysing the solution";
}

/** 0..1 when the provider names a total, else unknown (the view then shows no percentage). */
function progressShare(p: ExportProgress): number | undefined {
  return p.total !== undefined && p.total > 0 ? Math.min(1, Math.max(0, p.progress / p.total)) : undefined;
}

/** Buildings, districts, cities and regions of a plan whose ID `followPlan` changes with this comparison. */
export function countFollowed(plan: CityPlan, changes: Pick<ModelChanges, "index">): { plan: number; districts: number; cities: number; regions: number } {
  const out = { plan: 0, districts: 0, cities: 0, regions: 0 };
  for (let i = 0; i < plan.ids.length; i++) {
    const id = plan.ids[i]!;
    const p = plan.parents[i]!;
    if (p < 0) continue;
    const building = !id.startsWith("~") && plan.ids[p]!.startsWith("~n:");
    const after = building ? changes.index.afterOf(id) : changes.index.groupAfterOf(id);
    if (after === undefined || after === id) continue;
    if (building) out.plan++;
    else if (id.startsWith("~n:")) out.districts++;
    // Regions are solution folders (`~r:…`), not cities.
    else if (id.startsWith("~r:")) out.regions++;
    else out.cities++;
  }
  return out;
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function openInBrowser(url: string): void {
  // The URL is built by us (localhost, port, base64url one-time code); no user input reaches the shell.
  const [cmd, args] =
    process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  // Not fatal when it cannot start: the URL is part of the tool result.
  launchDetached(cmd, args);
}

const CLOSED_TEXT = "The CodeCivitas server is closed.";

/** Does a name lead to this type alone in the model shown, as `show` and `look` read names? */
function resolvesTo(store: ModelStore, name: string, id: string): boolean {
  const r = store.index.resolve(name);
  return r.ok && r.ids.length === 1 && r.ids[0] === id;
}

/** Whether a name leads to anything in the model shown, one type or several (`look changes` names the gone apart). */
function answers(store: ModelStore, name: string): boolean {
  const r = store.index.resolve(name);
  return r.ok ? r.ids.length > 0 : r.reason === "ambiguous";
}

/**
 * The metric a bookmark brings to `show`: the agent's own wins (it is checked as given); the bookmark's when the lens
 * shown has no metrics (it is kept for the lens it belongs to, as the window keeps it) or when it is one of the lens's.
 * In a lens with other metrics the lens's default instead (`null`), with a sentence for the agent.
 */
export function bookmarkMetric(lens: Lens, saved: LensMetric | undefined, own: LensMetric | null | undefined): { value?: LensMetric | null; note?: string } {
  if (own !== undefined || !saved) return {};
  const shown = lensMetricOf(lens, saved);
  if (shown === null || shown === saved) return { value: saved };
  return { value: null, note: `The bookmark's metric "${saved}" is not one of the lens ${lens}; it shows ${shown}.` };
}
