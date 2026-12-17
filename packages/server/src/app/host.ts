/**
 * What the parts of `CodeCivitasServer` (`app/*.ts`) read and call of each other. Every part names the members it
 * needs as a `Pick` of `ServerHost`; `app.ts` holds the one object that implements them, each member handed on to the
 * part that owns it (or to the server itself). So the parts import none of each other, and what a part depends on
 * is written down in one place.
 */

import type {
  CityPlan,
  LotBox,
  LayerPick,
  LayerRulesAnswer,
  Model,
  ModelStatus,
  ExportLeftOut,
  ExportPart,
  ExportParts,
  LayerStyle,
  CityPackage,
  ResolvedScene,
  ResurveyInfo,
  ResurveyState,
  ViewReport,
  StartInfo,
} from "@codecivitas/core";
import type { IdFollow, ModelChanges } from "../changes.js";
import type { OldRulesPlan } from "../plans.js";
import type { FoldSwitch } from "../fold-setting.js";

/** What the parts read of a map of the plan keeper by model path (`app.ts` passes the key of the state shown). */
export type PlanMap<V> = Pick<Map<string, V>, "get" | "set" | "has" | "delete">;
import type { ChronicleKeeper } from "../chronicle.js";
import type { StoredProposal } from "../proposals.js";
import type { ModelWorker } from "../model-worker.js";
import type { LocalEndpoint } from "../http.js";
import type { SolutionSettings } from "../settings.js";
import type { SolutionInfo } from "../solution.js";
import type { ModelStore } from "../store.js";
import type { ZoningStore } from "../zoning.js";
import type { LandPlace } from "../land-files.js";
import type { SourceTracker } from "../source-watch.js";
import type { FreshnessTracker, DueReason } from "../freshness.js";
import type { LiveCalls } from "../live.js";
import type { ChurnTracker } from "../churn.js";
import type { CoverageTracker } from "../coverage.js";
import type { BuildLog } from "../build-log.js";
import type { CityPlanning } from "../planning.js";
import type { StartKeeper } from "../start-check.js";
import type { ServerTrail } from "../trail.js";
import type { TourPlayer } from "../tours.js";
import type { ModelProvider } from "@codecivitas/provider-aicb";
import type {
  Resurveying,
  Resurveyed,
  Watch,
  CityBuild,
  Comparison,
  Basis,
  LoadedFile,
  PendingComparison,
} from "./common.js";

/** The members of the server and its parts that another part reads, sets or calls. */
export interface ServerHost {
  // --- the server (`app.ts`) ---
  /** Set at the start of `close`: work under way then ends early instead of starting timers, watchers or threads again. */
  readonly closed: boolean;
  readonly home: string;
  readonly url: string;
  readonly solution: SolutionInfo | null;
  readonly modelWorker: ModelWorker | null;
  readonly endpoint: LocalEndpoint;
  readonly planning: CityPlanning;
  readonly live: LiveCalls;
  readonly sources: SourceTracker | null;
  readonly freshness: FreshnessTracker | null;
  readonly churn: ChurnTracker | null;
  readonly coverage: CoverageTracker;
  readonly trail: ServerTrail | null;
  readonly tours: TourPlayer;
  readonly chronicle: ChronicleKeeper | null;
  readonly browserOpenedAt: number;
  readonly createdAt: number;
  readonly exportTestedBy: boolean;
  readonly exportDiagnostics: boolean;
  readonly exportInsights: boolean;
  readonly modelSizeLimitBytes: number | null;
  exportDone: Promise<void>;
  lastAcceptance: { ms: number; judged: number; reused: number; missing: number } | null;
  modelPathFor(solutionPath: string): string;
  /**
   * Where the repository files of the land with this key lie (`landPlaceOf`): beside a solution, or in the folder a model
   * file was opened with (`--source`), never one the model names. Null when there is none.
   */
  landPlace(key: string | null): LandPlace | null;
  /**
   * The land with this key is shown: a model file opened with its folder watches and shares its repository files from
   * now on (`ShareDesk.follow`); a solution did so when it opened.
   */
  followLand(key: string | null): void;
  trailEnvFor(solutionPath: string): Record<string, string>;

  // --- loading and showing a city (`city-loader.ts`) ---
  readonly watch: Watch | null;
  readonly building: CityBuild | null;
  readonly loadedFile: LoadedFile | null;
  readonly analysisNo: number;
  relayoutTimer: NodeJS.Timeout | null;
  load(path: string, solutionDir: string | null, same?: ModelStore): Promise<boolean>;
  relayout(): void;
  scheduleRelayout(delayMs?: number): void;

  // --- the comparison of two analyses (`comparisons.ts`) ---
  modelChanges: ModelChanges | null;
  modelChangesFrom: WeakRef<Model> | null;
  modelChangesNo: number;
  followNext: IdFollow | null;
  readonly pendingComparison: PendingComparison | null;
  readonly builtThere: WeakSet<Model>;
  workerFor(types: number): boolean;
  workerTakes(...models: Model[]): boolean;
  comparisonBasis(previous: LoadedFile): Basis;
  compareBefore(run: CityBuild, basis: Basis, model: Model, live: () => boolean): Promise<ModelChanges | null>;
  scheduleComparison(before: Model, after: Model, since: string, lotOf: (id: string) => LotBox | undefined, lots: () => Float32Array, geometry: number): void;
  suspendComparison(): Comparison | null;
  resumeComparison(run: CityBuild): void;
  dropComparison(): void;
  retainModels(): void;
  changesSettled(): Promise<ModelChanges | null>;
  followLists(changes: ModelChanges, store: ModelStore): void;

  // --- the city plans (`plan-keeper.ts`), by model path: the plan of the state of folding shown (`fold-setting.ts`) ---
  readonly plans: PlanMap<CityPlan | null>;
  readonly resurveys: PlanMap<Resurveyed>;
  /** Whether each model file's city folds its data types (`fold-setting.ts`). */
  readonly folds: FoldSwitch;
  planFor(modelPath: string): CityPlan | null;
  readPlanAhead(modelPath: string): Promise<void>;
  keepPlan(modelPath: string, plan: CityPlan, text?: Uint8Array | null): void;
  backupPlan(path: string, plan: CityPlan): Promise<void>;
  readBackupPlan(file: string): Promise<CityPlan | null>;

  // --- surveying anew (`resurvey-desk.ts`) ---
  resurveying: Resurveying | null;
  readonly geometryNo: number;
  failResurvey(run: Resurveying, text: string): void;
  resurveyLeftOver(run: Resurveying): void;
  followResurveyBackup(path: string, changes: ModelChanges): void;
  finishResurvey(run: Resurveying, store: ModelStore, planText: Uint8Array | null, early: ModelChanges | null): ResurveyInfo;
  resurveyState(): ResurveyState | undefined;
  measureFreshIdle(): void;
  resurveyLines(): Promise<string[]>;
  /** The plan file of a model file held a plan of other layout rules and was copied before it was replaced (`plan-keeper.ts`). */
  relaidByNewRules(modelPath: string, kept: OldRulesPlan, arranged: boolean): void;

  // --- the zoning and the build mode (`zoning-desk.ts`) ---
  readonly zoningStore: ZoningStore | null;
  readonly buildLog: BuildLog;
  useZoning(solution: string): ZoningStore;

  // --- settings, parts and asks of the solution (`solution-desk.ts`) ---
  askedUnread: boolean;
  readonly layerStyle: LayerStyle;
  readonly exportParts: Required<ExportParts>;
  readonly partsWay: "agent" | "provider" | undefined;
  settings(): SolutionSettings | null;
  sizePlanNow(withoutChoice?: boolean): ExportLeftOut | null;
  compactsNext(): boolean;
  exportInclude(): ExportPart[];
  noteModelSize(path: string, bytes: number, model: Model): void;
  tooLargeWithMemberEdges(modelPath: string): boolean;
  writeLayerRules(picks: readonly LayerPick[]): Promise<LayerRulesAnswer>;
  domainAskLines(): string[];
  layerAskLines(): string[];

  // --- way 2: the provider and its export (`export-run.ts`) ---
  readonly providerCompacts: boolean | null;
  runningProvider(): Promise<ModelProvider>;
  reanalyse(why: DueReason | "user"): string | null;
  /** Starts the new analysis asked for while one ran or a city was built, if one was (`ExportRunner.startWanted`). */
  startWanted(): void;
  analysisTime(path: string, fileTime: number, model: Model): number;
  analysesItself(path: string): boolean;
  modelNotes(model: Model, path: string | undefined): string[];

  // --- the start check (`start-desk.ts`) ---
  readonly starts: StartKeeper;
  readonly planningAgreed: boolean;
  startInfo(status: ModelStatus): StartInfo | null;
  startChanged(): void;
  confirmAnalysis(by: "export" | "agent", path: string): void;
  modelFileShown(path: string, fileTime: number): void;
  startAskLook(): string[];

  // --- the lens Architecture in the model worker (`architecture-run.ts`) ---
  precomputeArchitecture(store: ModelStore, relaid: boolean): void;
  architectureFor(city: CityPackage | null): Promise<void>;

  // --- proposals and their acceptance (`proposal-desk.ts`) ---
  orderedFrom: { model: Model; keys: Set<string> } | null;
  scheduleAcceptance(model: Model, previous: Model | null, keys: Set<string>, only: ((p: StoredProposal) => boolean) | undefined): void;
  dropAcceptance(): void;
  acceptanceSettled(): Promise<void>;
  proposalLines(): string[];

  // --- the stores of the solution (`solution-lists.ts`) ---
  useBookmarks(solution: string | null): void;
  checkOrders(modelChanged?: boolean): void;
  orderLines(): string[];

  // --- show and look (`show-desk.ts`, `look-desk.ts`) ---
  readonly lastShown: { scene: ResolvedScene; report: ViewReport; at: number } | null;
  notesToldNo: number;

  // --- the jump from the user's editor (`editor-jump.ts`) ---
  /** The line `look` adds when the selection came from the editor (`codecivitas show`), or null. */
  editorJumpLine(select: readonly string[]): string | null;
}
