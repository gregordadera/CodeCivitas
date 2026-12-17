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

import { chmodSync, existsSync, mkdirSync, statSync } from "node:fs";
import { hardenProgramStarts, programPath, windowsProgram } from "@codecivitas/provider-aicb";
import { launchDetached } from "./detached.js";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import {
  encodeCity,
  layoutSite,
  type DomainPick,
  type LayerPick,
  type LayerRulesAnswer,
  type ModelStatus,
  type PanelId,
  type Scene,
  type ServerMessage,
  type ExportParts,
  type LayerStyle,
  refactorList,
  REPAIR_TOUR_NAME,
  REVIEW_TOUR_NAME,
  type StartStep,
} from "@codecivitas/core";
import type { ModelChanges } from "./changes.js";
import { ViewHub } from "./hub.js";
import { ChronicleKeeper } from "./chronicle.js";
import { ModelWorker } from "./model-worker.js";
import { LocalEndpoint } from "./http.js";
import { userWindowOn } from "./running.js";
import { readSolution, siteModel, type SolutionInfo } from "./solution.js";
import { MODEL_TOO_LARGE, StoreError } from "./store.js";
import type { ZoningStore, ZoningAuthor, ZoningChange } from "./zoning.js";
import { landNameOf, landPlaceOf } from "./zoning-file.js";
import { SourceTracker } from "./source-watch.js";
import { FreshnessTracker, type DueReason } from "./freshness.js";
import { exportCall } from "./freshness-look.js";
import { type DomainRulesWrite } from "./domain-rules.js";
import { LiveCalls } from "./live.js";
import { ChurnTracker } from "./churn.js";
import { CoverageTracker } from "./coverage.js";
import { changesOfSource } from "./source-changes.js";
import { CityPlanning, type Proposal } from "./planning.js";
import { ServerTrail } from "./trail.js";
import { TourPlayer, type TourInput, type TourResult } from "./tours.js";
import type { OpenResult, ShowResult, LookInput, LookResult } from "./tools.js";
import { SERVER_VERSION, modelPathIn, WINDOW_START_MS, type Refusal } from "./app/common.js";
import type { ServerOptions } from "./app/options.js";
import type { ServerHost } from "./app/host.js";
import { PlanKeeper } from "./app/plan-keeper.js";
import { CityLoader } from "./app/city-loader.js";
import { Comparisons } from "./app/comparisons.js";
import { ArchitectureRun } from "./app/architecture-run.js";
import { ProposalDesk } from "./app/proposal-desk.js";
import { ExportRunner } from "./app/export-run.js";
import { SolutionDesk } from "./app/solution-desk.js";
import { StartDesk } from "./app/start-desk.js";
import { ResurveyDesk } from "./app/resurvey-desk.js";
import { ZoningDesk } from "./app/zoning-desk.js";
import { ShareDesk } from "./app/share-desk.js";
import { SolutionLists } from "./app/solution-lists.js";
import { ShowDesk } from "./app/show-desk.js";
import { LookDesk } from "./app/look-desk.js";
import { EditorJumpDesk, type EditorJumpInput, type EditorJumpResult } from "./app/editor-jump.js";
import { FoldSwitch, foldRequest } from "./fold-setting.js";
import type { PlanMap } from "./app/host.js";

export {
  ACCEPT_DELAY_MS,
  ARCHITECTURE_RELAYOUT_DELAY_MS,
  ARCHITECTURE_WAIT_MS,
  BUILD_WORKER_BYTES,
  COMPARE_DELAY_MS,
  COMPARE_WORKER_TYPES,
  countFollowed,
  modelPathIn,
  RELAYOUT_DELAY_MS,
  SERVER_VERSION,
  USER_RELAYOUT_DELAY_MS,
} from "./app/common.js";
export { exportLogLine, FINISHING_TEXT } from "./app/export-run.js";
export { CITY_PICTURE_SAME } from "./app/look-desk.js";
export { bookmarkMetric } from "./app/show-desk.js";
export type { ServerOptions } from "./app/options.js";

export class CodeCivitasServer {
  readonly hub: ViewHub;
  readonly endpoint: LocalEndpoint;
  /** What the parts of the server read and call of each other (`app/host.ts`), handed on to the part that owns it. */
  private readonly host: ServerHost = this.makeHost();
  // The parts of the server (`app/*.ts`): each owns its state and reads the others through `host`.
  private readonly planKeeper: PlanKeeper;
  /** Whether each model file's city folds its pure data types (`fold-setting.ts`); its plans are kept by that key. */
  private readonly folds: FoldSwitch;
  private readonly loader: CityLoader;
  private readonly comparisons: Comparisons;
  private readonly architectureRun: ArchitectureRun;
  private readonly proposalDesk: ProposalDesk;
  private readonly exporter: ExportRunner;
  private readonly solutionDesk: SolutionDesk;
  private readonly startDesk: StartDesk;
  private readonly resurveyDesk: ResurveyDesk;
  private readonly zoningDesk: ZoningDesk;
  private readonly shareDesk: ShareDesk;
  private readonly lists: SolutionLists;
  private readonly showDesk: ShowDesk;
  private readonly lookDesk: LookDesk;
  private readonly editorJumpDesk: EditorJumpDesk;
  /**
   * Set at the start of `close`. Work that was under way then (a load from the watch or an export, a re-layout after a
   * comparison or an acceptance, an `open` still binding its port) ends early instead of starting timers, watchers or
   * threads again.
   */
  private closed = false;
  /** When the server last opened the window in the browser (ms), so a scene right after `open` can wait for it. */
  private browserOpenedAt = 0;
  private solution: SolutionInfo | null = null;
  /** Way 2 asks for the tests per building (`testedBy`, about a fifth of a large model) only once a view wants them. */
  exportTestedBy = false;
  /** Way 2 asks for the compiler diagnostics (an in-memory compilation, about 11 s on a large solution) only on request. */
  exportDiagnostics = false;
  /** Way 2 asks for the findings of the insight producers (about 2.7 s more on a large solution) only on request. */
  exportInsights = false;
  /** Above this size a model file leaves out the relations between members (`export-size.ts`); null: `modelSizeLimit()`. For tests. */
  modelSizeLimitBytes: number | null = null;
  /** The planning of the city by the agent: offer, batches, suggestions. */
  readonly planning = new CityPlanning();
  /**
   * Holds the model shown from `compareWorker` types on and compares it with the next analysis; lays out the city after
   * the steps of proposals (for small models started with the first one, stopping when idle).
   */
  private readonly modelWorker: ModelWorker | null;
  /** The last acceptance that judged something: how long it took and what it reused. For the log, tests and the report. */
  lastAcceptance: { ms: number; judged: number; reused: number; missing: number } | null = null;
  /** The source files of the solution shown: what is under construction since the last commit. */
  readonly sources: SourceTracker | null;
  /** Whether the analysis shown is older than the code, and on way 2 when the next one starts by itself. */
  readonly freshness: FreshnessTracker | null;
  /** When this server was made: a model file written after it was written while it ran (ms since 1970). */
  private readonly createdAt = Date.now();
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

  /** The provider's runtime calls. */
  private live!: LiveCalls;

  constructor(private readonly options: ServerOptions = {}) {
    // A program started by name (Git, the browser) is never looked up in the current folder (Windows).
    hardenProgramStarts();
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
        this.lists.checkOrdersKept();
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
      this.freshness.onDue = (why) => this.exporter.reanalyse(why);
    }
    this.hub = new ViewHub({ serverVersion: SERVER_VERSION, ...(options.ackTimeoutMs !== undefined ? { ackTimeoutMs: options.ackTimeoutMs } : {}) });
    // The parts of the server, made before anything below can call them.
    this.folds = new FoldSwitch(this.home);
    this.planKeeper = new PlanKeeper(this.host, options);
    this.loader = new CityLoader(this.host, this.hub, options);
    this.comparisons = new Comparisons(this.host, this.hub, options);
    this.architectureRun = new ArchitectureRun(this.host, options);
    this.proposalDesk = new ProposalDesk(this.host, this.hub, options);
    this.exporter = new ExportRunner(this.host, this.hub, options);
    this.solutionDesk = new SolutionDesk(this.host, this.hub, options);
    this.startDesk = new StartDesk(this.host, this.hub, options);
    this.resurveyDesk = new ResurveyDesk(this.host, this.hub, options);
    this.zoningDesk = new ZoningDesk(this.host, this.hub, options);
    this.shareDesk = new ShareDesk(this.host, this.hub, options, () => this.zoningDesk.repositoryFileChanged());
    this.lists = new SolutionLists(this.host, this.hub, options);
    this.showDesk = new ShowDesk(this.host, this.hub, options);
    this.lookDesk = new LookDesk(this.host, this.hub, options);
    this.editorJumpDesk = new EditorJumpDesk(this.host, this.hub);
    const churn = options.churn ?? (options.sources === false ? false : {});
    this.churn = churn === false ? null : new ChurnTracker({ ...(options.log ? { log: options.log } : {}), ...churn });
    if (this.churn) this.churn.onChange = (c, city) => this.hub.setChurn(c, city);
    this.coverage = new CoverageTracker({ ...(options.log ? { log: options.log } : {}), listed: (model) => refactorList(model)?.entries.map((e) => e.member) ?? [], ...options.coverage });
    this.coverage.onChange = (info) => {
      this.hub.setCoverage(info);
      // The tour "Where to repair first?" weighs the coverage: the list of tours says what it can make now.
      if (info?.state !== "pending") this.tours?.builtinsChanged();
    };
    this.hub.coverageHandler = (message, reply) => this.solutionDesk.coverageRequest(message, reply);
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
    this.hub.zoningHandler = (message, reply) => this.zoningDesk.build(message, reply);
    this.hub.reanalyzeHandler = (message, reply) => this.exporter.reanalyzeRequest(message.requestId, reply);
    this.hub.startCheckHandler = (message, fromUser, reply) => this.startDesk.startCheckRequest(message, fromUser, reply);
    this.hub.resurveyHandler = (message, reply) => this.resurveyDesk.resurveyRequest(message, reply);
    this.hub.layerStyleHandler = (message, reply) => this.solutionDesk.layerStyleRequest(message, reply);
    this.hub.sceneryHandler = (message, reply) => this.solutionDesk.sceneryRequest(message, reply);
    this.hub.foldHandler = (message, reply) =>
      foldRequest(
        {
          shownPath: () => (this.hub.modelStore && !this.closed ? (this.loader.loadedFile?.path ?? null) : null),
          folds: this.folds,
          relayout: () => this.loader.relayout(),
          publish: () => this.hub.setStatus({ ...this.hub.status }),
          ...(options.log ? { log: options.log } : {}),
        },
        message,
        reply,
      );
    this.hub.exportPartsHandler = (message, reply) => this.solutionDesk.exportPartsRequest(message, reply);
    this.hub.domainRulesHandler = (message, reply) => void this.solutionDesk.domainRulesRequest(message, reply);
    this.hub.layerRulesHandler = (message, reply) => void this.solutionDesk.layerRulesRequest(message, reply);
    this.hub.statusDecor = (status) => this.decorateFold(this.shareDesk.decorateStatus(this.zoningDesk.decorateStatus(this.solutionDesk.decorateStatus(status))));
    this.hub.shareHandler = (message, reply) => this.shareDesk.shareRequest(message, reply);
    this.hub.proposalHandler = (message, reply, viewId) => this.proposalDesk.proposalRequest(message, reply, viewId);
    this.tours = new TourPlayer({
      hub: this.hub,
      solutionDir: () => this.solution?.dir ?? this.hub.modelStore?.solutionDir ?? null,
      landName: () => {
        const key = this.solution?.path ?? this.hub.modelStore?.solutionKey ?? null;
        return key === null ? null : landNameOf(key);
      },
      report: (o) => this.showDesk.reportText(o),
      windowStarting: () => this.showDesk.windowStarting(),
      agent: () => this.hub.agent,
      // The warm-up of the model shown while it still runs; null once it ended, however it ended (built, stopped by
      // close, failed): then the check builds what is left, as any command does.
      whenIndexed: () => (this.loader.indexWarming && this.loader.indexWarmOf === this.hub.modelStore?.model ? this.loader.indexWarm!.done : null),
      builtinTours: () => [
        { name: REPAIR_TOUR_NAME, make: () => this.showDesk.repairTour() },
        { name: REVIEW_TOUR_NAME, make: () => this.showDesk.changedByRiskTour(), prepare: () => this.showDesk.startReviewForTour() },
      ],
      ...(options.tourWaitMs !== undefined ? { waitMs: options.tourWaitMs } : {}),
      ...(options.tourFollowerStepMs !== undefined ? { followerStepMs: options.tourFollowerStepMs } : {}),
    });
    this.hub.tours = this.tours.hooks;
    // The provider's runtime calls: way 2 only.
    this.live = new LiveCalls({
      provider: options.modelProvider ? () => this.exporter.runningProvider() : null,
      solution: () => this.solution?.path ?? null,
      store: () => this.hub.modelStore,
      exportRunning: () => (this.exporter.exportRun ? this.exportDone : null),
      changedSinceAnalysis: () => this.freshness?.changedPaths() ?? [],
      proposal: (id) => this.hub.proposals?.get(id),
      git: options.sources === false ? "git" : (options.sources?.git ?? "git"),
      afterSave: {
        read: () => this.solutionDesk.settings()?.diagnosticsAfterSave ?? true,
        write: (on) => {
          const settings = this.solutionDesk.settings();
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
   * The data types of the model shown that its city can fold, and whether it does (`ModelStatus.dataTypes`); nothing
   * for a model without any, every C# model among them.
   */
  private decorateFold(status: ModelStatus): ModelStatus {
    const next: ModelStatus = { ...status };
    delete next.dataTypes;
    const store = this.hub.modelStore;
    const path = this.loader.loadedFile?.path;
    if (status.state !== "ready" || !store || !path || this.loader.loadedFile?.store !== store || !this.folds.offers(path)) return next;
    const count = store.foldableTypes;
    if (count > 0) next.dataTypes = { count, folded: this.folds.foldsAt(path) };
    return next;
  }

  /** The variables an AICB this server starts for a solution gets (way 2): where its footprint lines go. */
  trailEnvFor(solutionPath: string): Record<string, string> {
    if (!this.trail) return {};
    this.ensureHome();
    return this.trail.envFor(solutionPath);
  }

  /**
   * The home folder holds what the server keeps of the user's solutions (bookmarks, notes, plans, snapshots of models,
   * the chronicle): on Linux and macOS only its owner may open it (0700), as a folder the server makes and as the
   * default folder made by an earlier version (0755 under the usual umask). A folder passed in `home` keeps its rights
   * once it exists. Windows keeps the rights of the user's profile.
   */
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

  // --- open --------------------------------------------------------------------------------------

  /**
   * Opens a solution, a model file or a coverage file. `sourceDir` (`codecivitas <model> --source <folder>`): the folder
   * the paths of a model file are relative to, for a model that names no solution file. Only who starts the command
   * gives it: never the model, which is foreign data, and not `codecivitas_open`.
   */
  async open(path: string, options: { sourceDir?: string } = {}): Promise<OpenResult> {
    if (this.closed) throw new Error(CLOSED_TEXT);
    this.ensureHome();
    await this.endpoint.start();
    // Closed while the port was bound: `close` closes it again, and nothing is loaded or watched.
    if (this.closed) throw new Error(CLOSED_TEXT);
    // Opening the city is a sign of the user for the chronicle: a visit after a long pause begins.
    this.chronicle?.opened();
    // A coverage file for the solution shown: read, not opened as a city. Checked before any stat.
    if (/\.xml$/i.test(path.trim())) return this.solutionDesk.openCoverage(path.trim());
    const full = resolve(path);
    if (!existsSync(full)) throw new StoreError("not-found", `${full} does not exist`);
    const ext = extname(full).toLowerCase();
    const sourceDir = options.sourceDir === undefined ? null : resolve(options.sourceDir);
    if (sourceDir !== null) {
      if (ext !== ".json") throw new StoreError("unsupported-file", "A source folder goes with a model file only; a solution has its own");
      if (!statSync(sourceDir, { throwIfNoEntry: false })?.isDirectory()) throw new StoreError("not-found", `${sourceDir} is no folder`);
    }
    // Another solution than before: the provider frees what it holds for the one before (AICB: close_session).
    const before = this.solution?.path;
    const samePath = (a: string, b: string) => (process.platform === "win32" || process.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b);
    if (before !== undefined && !samePath(resolve(before), full)) this.exporter.closeProviderSession(before);

    let result: OpenResult;
    if (ext === ".json") {
      this.solution = null;
      this.shareDesk.follow(null);
      this.live.reset(null);
      // A model file opened on its own keeps its own way in: no start check.
      this.startDesk.starts.opened(null);
      this.loader.startWatch(full, sourceDir);
      const loaded = await this.loader.load(full, sourceDir);
      // Closed while the model worker built the city: nothing was shown.
      if (this.closed) throw new Error(CLOSED_TEXT);
      result = { url: this.url, status: this.hub.status };
      if (!loaded) result.nextStep = "Fix the model file; the window reloads it when it changes.";
    } else if (ext === ".sln" || ext === ".slnx" || ext === ".slnf") {
      this.solution = readSolution(full);
      // The repository's shared files: a pull is heard without an analysis.
      this.shareDesk.follow(full);
      this.live.reset(this.solution.path);
      // The first open of this solution in this process is its start.
      this.startDesk.starts.opened(full);
      this.lists.useBookmarks(full);
      // The agent's trail of this solution: read from now on, laid onto the model once there is one.
      this.trail?.watch(full);
      const modelPath = this.modelPathFor(full);
      const { source, projects } = siteModel(this.solution);
      const site = layoutSite({ source, projects }, { plan: this.planKeeper.planFor(this.folds.planKey(modelPath)) });
      this.hub.setStore(null);
      this.hub.broadcastUnderstood();
      this.hub.setSite({ type: "city", city: encodeCity(site) });
      mkdirSync(dirname(modelPath), { recursive: true });
      this.loader.startWatch(modelPath, this.solution.dir);
      const loaded = existsSync(modelPath) && (await this.loader.load(modelPath, this.solution.dir));
      if (this.closed) throw new Error(CLOSED_TEXT);
      // The export of this very solution that runs already is kept: it is never stacked, nor started over.
      if (this.options.modelProvider && !(this.exporter.exportRun && this.exporter.exportSolution === full)) {
        this.exporter.startExport(full, modelPath, loaded);
        // The model from disk is shown while the new analysis runs: what changed since the last visit waits for it.
        this.exporter.openExport = loaded;
        this.chronicle?.analysing(loaded);
      }
      // A model too large to read stays an error: the same export would write the same file again.
      const tooLarge = !loaded && this.hub.status.state === "error" && (this.hub.status.message ?? "").startsWith(MODEL_TOO_LARGE);
      if (!loaded && !this.options.modelProvider && !tooLarge) {
        this.hub.setStatus({ state: "waiting", solution: full, expectedModelPath: modelPath, message: "waiting for the model file" });
      }
      result = { url: this.url, status: this.hub.status };
      if (tooLarge) result.nextStep = "Write a smaller model file (see the status); the window reloads it when it changes.";
      else if (!loaded && !this.options.modelProvider) result.nextStep = exportCall(full, modelPath, { include: this.solutionDesk.exportInclude() });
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

  /** The export started by the last `open` (way 2); resolves when it ended, however it ended. For tests and `close`. */
  exportDone: Promise<void> = Promise.resolve();

  // --- tour --------------------------------------------------------------------------------------

  /** `codecivitas_tour`: start, add, branch, step, pause, resume, stop, status, wait, save (`tours.ts`). */
  tour(input: TourInput): Promise<TourResult> {
    return this.tours.tool(input);
  }

  // --- what the parts of the server offer outside (each described where it is made) -------------------------

  /** Waits until every plan kept is in its file (tests, `close`): `PlanKeeper.plansWritten`. */
  plansWritten(): Promise<void> {
    return this.planKeeper.plansWritten();
  }

  /** Waits until no city is built in the model worker (tests, measurements): `CityLoader.citySettled`. */
  citySettled(): Promise<void> {
    return this.loader.citySettled();
  }

  /** Runs a layout that is waiting at once; true if there was one (tests, the development harness): `CityLoader.flushRelayout`. */
  flushRelayout(): boolean {
    return this.loader.flushRelayout();
  }

  /** The changes since the previous analysis: `Comparisons.changes`. */
  get changes(): ModelChanges | null {
    return this.comparisons.changes;
  }

  /** The zoning of the solution now open, or null before a model was loaded: `ZoningDesk.zoning`. */
  get zoning(): ZoningStore | null {
    return this.zoningDesk.zoning;
  }

  /** Writes zoning by ID or name and lays the city out again (`llm-sim.mjs`, tests): `ZoningDesk.zone`. */
  zone(changes: readonly (ZoningChange & { target?: unknown })[], author: ZoningAuthor): { text: string; changed: number } {
    return this.zoningDesk.zone(changes, author);
  }

  /** `codecivitas_survey`: one batch of what is still open to plan: `ZoningDesk.survey`. */
  survey(input: { after?: string | undefined; district?: string | undefined } = {}): string {
    return this.zoningDesk.survey(input);
  }

  /** `codecivitas_zone`: the suggestions of the agent: `ZoningDesk.planCity`. */
  planCity(proposals: readonly Proposal[]): string {
    return this.zoningDesk.planCity(proposals);
  }

  /** `codecivitas_zone` with layers: `ZoningDesk.planCityAndLayers`. */
  planCityAndLayers(plans: readonly (Proposal & { id: string; layer?: string | undefined })[]): Promise<string> {
    return this.zoningDesk.planCityAndLayers(plans);
  }

  /** The layer direction of the solution: `SolutionDesk.layerStyle`. */
  get layerStyle(): LayerStyle {
    return this.solutionDesk.layerStyle;
  }

  /** The parts of the analysis written only on request: `SolutionDesk.exportParts`. */
  get exportParts(): Required<ExportParts> {
    return this.solutionDesk.exportParts;
  }

  /** Writes the solution's layer rules, then analyses again: `SolutionDesk.writeLayerRules`. */
  writeLayerRules(picks: readonly LayerPick[]): Promise<LayerRulesAnswer> {
    return this.solutionDesk.writeLayerRules(picks);
  }

  /** Writes the solution's domain map, then analyses again: `SolutionDesk.writeDomainRules`. */
  writeDomainRules(picks: readonly DomainPick[]): Promise<DomainRulesWrite> {
    return this.solutionDesk.writeDomainRules(picks);
  }

  /** Way 1: the user asked in the window for what only the agent can bring: `SolutionDesk.agentAskedUnread`. */
  get agentAskedUnread(): boolean {
    return this.solutionDesk.agentAskedUnread;
  }

  /** Follows the orders (done is what the city shows): `SolutionLists.checkOrders`. */
  checkOrders(modelChanged = false): void {
    this.lists.checkOrders(modelChanged);
  }

  /** Orders that still wait for the agent: `SolutionLists.openOrders`. */
  get openOrders(): number {
    return this.lists.openOrders;
  }

  /** Way 2: a new analysis now; why not, or null when it started: `ExportRunner.reanalyse`. */
  reanalyse(why: DueReason | "user"): string | null {
    return this.exporter.reanalyse(why);
  }

  /** An agent started this server over MCP: `StartDesk.servesAgent`. */
  servesAgent(): void {
    this.startDesk.servesAgent();
  }

  /** The asks of the user in the start check that no `look` gave the agent yet: `StartDesk.startAsksUnread`. */
  get startAsksUnread(): ReadonlySet<StartStep> {
    return this.startDesk.startAsksUnread;
  }

  /** The window's "Survey anew": `ResurveyDesk.resurvey`. */
  resurvey(requestId?: string, reply: ((m: ServerMessage) => void) | null = null): Promise<Refusal | null> {
    return this.resurveyDesk.resurvey(requestId, reply);
  }

  /** Its undo: `ResurveyDesk.resurveyUndo`. */
  resurveyUndo(requestId?: string, reply: ((m: ServerMessage) => void) | null = null): Promise<Refusal | null> {
    return this.resurveyDesk.resurveyUndo(requestId, reply);
  }

  /** Waits for the acceptance of the analysis now shown (look, tests): `ProposalDesk.acceptanceSettled`. */
  acceptanceSettled(): Promise<void> {
    return this.proposalDesk.acceptanceSettled();
  }

  /** Proposal orders of the user that no agent has read yet: `ProposalDesk.unreadProposalOrders`. */
  get unreadProposalOrders(): number {
    return this.proposalDesk.unreadProposalOrders;
  }

  /** `codecivitas_propose`: a proposal of the agent, kept as a draft: `ProposalDesk.propose`. */
  propose(input: { title?: unknown; reason?: unknown; steps?: unknown }): { text: string; ok: boolean } {
    return this.proposalDesk.propose(input);
  }

  /** `codecivitas_show`: `ShowDesk.show`. */
  show(scene: Scene, bookmark?: string, panel?: PanelId): Promise<ShowResult> {
    return this.showDesk.show(scene, bookmark, panel);
  }

  /** `codecivitas show file:line` from the user's editor: `EditorJumpDesk.jump`. */
  editorJump(input: EditorJumpInput): Promise<EditorJumpResult> {
    return this.editorJumpDesk.jump(input);
  }

  /** The folder of the solution shown (paths of its model are relative to it), or null before one is known. */
  get solutionFolder(): string | null {
    return this.solution?.dir ?? this.hub.modelStore?.solutionDir ?? null;
  }

  /** `codecivitas_look`: `LookDesk.look`. */
  look(search?: string, options: Omit<LookInput, "search"> = {}): Promise<LookResult> {
    return this.lookDesk.look(search, options);
  }

  /** The lines `codecivitas_open` adds once the city stands: `LookDesk.openLines`. */
  openLines(): Promise<string[]> {
    return this.lookDesk.openLines();
  }

  /**
   * The one object the parts read and call each other through (`ServerHost`): every member handed on to the part
   * that owns it, read when it is used (a getter), so a part always sees the state of now.
   */
  private makeHost(): ServerHost {
    const self = this;
    return {
      // the server
      get browserOpenedAt() { return self.browserOpenedAt; },
      get chronicle() { return self.chronicle; },
      get churn() { return self.churn; },
      get closed() { return self.closed; },
      get coverage() { return self.coverage; },
      get createdAt() { return self.createdAt; },
      get endpoint() { return self.endpoint; },
      get exportDiagnostics() { return self.exportDiagnostics; },
      get exportDone() { return self.exportDone; },
      set exportDone(v) { self.exportDone = v; },
      get exportInsights() { return self.exportInsights; },
      get exportTestedBy() { return self.exportTestedBy; },
      get freshness() { return self.freshness; },
      get home() { return self.home; },
      get lastAcceptance() { return self.lastAcceptance; },
      set lastAcceptance(v) { self.lastAcceptance = v; },
      get live() { return self.live; },
      modelPathFor: (...a) => self.modelPathFor(...a),
      // A model file opened with its folder shares into that folder's repository, as a solution does into its own.
      followLand: (key) => {
        if (self.solution === null) self.shareDesk.follow(self.loader.watch?.solutionDir ? key : null);
      },
      landPlace: (key) => (key === null ? null : landPlaceOf(key, self.solution === null ? (self.loader.watch?.solutionDir ?? null) : null)),
      get modelSizeLimitBytes() { return self.modelSizeLimitBytes; },
      get modelWorker() { return self.modelWorker; },
      get planning() { return self.planning; },
      get solution() { return self.solution; },
      get sources() { return self.sources; },
      get tours() { return self.tours; },
      get trail() { return self.trail; },
      trailEnvFor: (...a) => self.trailEnvFor(...a),
      get url() { return self.url; },
      // city-loader.ts
      get analysisNo() { return self.loader.analysisNo; },
      get building() { return self.loader.building; },
      load: (...a) => self.loader.load(...a),
      get loadedFile() { return self.loader.loadedFile; },
      relayout: (...a) => self.loader.relayout(...a),
      get relayoutTimer() { return self.loader.relayoutTimer; },
      set relayoutTimer(v) { self.loader.relayoutTimer = v; },
      scheduleRelayout: (...a) => self.loader.scheduleRelayout(...a),
      get watch() { return self.loader.watch; },
      // comparisons.ts
      get builtThere() { return self.comparisons.builtThere; },
      changesSettled: (...a) => self.comparisons.changesSettled(...a),
      compareBefore: (...a) => self.comparisons.compareBefore(...a),
      comparisonBasis: (...a) => self.comparisons.comparisonBasis(...a),
      dropComparison: (...a) => self.comparisons.dropComparison(...a),
      followLists: (...a) => self.comparisons.followLists(...a),
      get followNext() { return self.comparisons.followNext; },
      set followNext(v) { self.comparisons.followNext = v; },
      get modelChanges() { return self.comparisons.modelChanges; },
      set modelChanges(v) { self.comparisons.modelChanges = v; },
      get modelChangesFrom() { return self.comparisons.modelChangesFrom; },
      set modelChangesFrom(v) { self.comparisons.modelChangesFrom = v; },
      get modelChangesNo() { return self.comparisons.modelChangesNo; },
      set modelChangesNo(v) { self.comparisons.modelChangesNo = v; },
      get pendingComparison() { return self.comparisons.pendingComparison; },
      resumeComparison: (...a) => self.comparisons.resumeComparison(...a),
      retainModels: (...a) => self.comparisons.retainModels(...a),
      scheduleComparison: (...a) => self.comparisons.scheduleComparison(...a),
      suspendComparison: (...a) => self.comparisons.suspendComparison(...a),
      workerFor: (...a) => self.comparisons.workerFor(...a),
      workerTakes: (...a) => self.comparisons.workerTakes(...a),
      // plan-keeper.ts
      // By model path; the plan keeper keeps them by the key of the state of folding shown (`fold-setting.ts`).
      backupPlan: (path, plan) => self.planKeeper.backupPlan(self.folds.planKey(path), plan),
      keepPlan: (path, ...a) => self.planKeeper.keepPlan(self.folds.planKey(path), ...a),
      planFor: (path) => self.planKeeper.planFor(self.folds.planKey(path)),
      readPlanAhead: (path) => self.planKeeper.readAhead(self.folds.planKey(path)),
      get plans() { return byPlanKey(self.planKeeper.plans, (path) => self.folds.planKey(path)); },
      readBackupPlan: (...a) => self.planKeeper.readBackupPlan(...a),
      get resurveys() { return byPlanKey(self.planKeeper.resurveys, (path) => self.folds.planKey(path)); },
      get folds() { return self.folds; },
      // resurvey-desk.ts
      failResurvey: (...a) => self.resurveyDesk.failResurvey(...a),
      finishResurvey: (...a) => self.resurveyDesk.finishResurvey(...a),
      followResurveyBackup: (...a) => self.resurveyDesk.followResurveyBackup(...a),
      get geometryNo() { return self.resurveyDesk.geometryNo; },
      measureFreshIdle: (...a) => self.resurveyDesk.measureFreshIdle(...a),
      get resurveying() { return self.resurveyDesk.resurveying; },
      set resurveying(v) { self.resurveyDesk.resurveying = v; },
      resurveyLeftOver: (...a) => self.resurveyDesk.resurveyLeftOver(...a),
      resurveyLines: (...a) => self.resurveyDesk.resurveyLines(...a),
      relaidByNewRules: (...a) => self.resurveyDesk.relaidByNewRules(...a),
      resurveyState: (...a) => self.resurveyDesk.resurveyState(...a),
      // zoning-desk.ts
      get buildLog() { return self.zoningDesk.buildLog; },
      useZoning: (...a) => self.zoningDesk.useZoning(...a),
      get zoningStore() { return self.zoningDesk.zoningStore; },
      // solution-desk.ts
      get askedUnread() { return self.solutionDesk.askedUnread; },
      set askedUnread(v) { self.solutionDesk.askedUnread = v; },
      compactsNext: (...a) => self.solutionDesk.compactsNext(...a),
      domainAskLines: (...a) => self.solutionDesk.domainAskLines(...a),
      exportInclude: (...a) => self.solutionDesk.exportInclude(...a),
      get exportParts() { return self.solutionDesk.exportParts; },
      layerAskLines: (...a) => self.solutionDesk.layerAskLines(...a),
      get layerStyle() { return self.solutionDesk.layerStyle; },
      noteModelSize: (...a) => self.solutionDesk.noteModelSize(...a),
      get partsWay() { return self.solutionDesk.partsWay; },
      settings: (...a) => self.solutionDesk.settings(...a),
      sizePlanNow: (...a) => self.solutionDesk.sizePlanNow(...a),
      tooLargeWithMemberEdges: (...a) => self.solutionDesk.tooLargeWithMemberEdges(...a),
      writeLayerRules: (...a) => self.solutionDesk.writeLayerRules(...a),
      // export-run.ts
      analysesItself: (...a) => self.exporter.analysesItself(...a),
      analysisTime: (...a) => self.exporter.analysisTime(...a),
      modelNotes: (...a) => self.exporter.modelNotes(...a),
      get providerCompacts() { return self.exporter.providerCompacts; },
      reanalyse: (...a) => self.exporter.reanalyse(...a),
      runningProvider: (...a) => self.exporter.runningProvider(...a),
      startWanted: () => self.exporter.startWanted(),
      // start-desk.ts
      confirmAnalysis: (...a) => self.startDesk.confirmAnalysis(...a),
      modelFileShown: (...a) => self.startDesk.modelFileShown(...a),
      get planningAgreed() { return self.startDesk.planningAgreed; },
      startAskLook: (...a) => self.startDesk.startAskLook(...a),
      startChanged: (...a) => self.startDesk.startChanged(...a),
      startInfo: (...a) => self.startDesk.startInfo(...a),
      get starts() { return self.startDesk.starts; },
      // architecture-run.ts
      architectureFor: (...a) => self.architectureRun.architectureFor(...a),
      precomputeArchitecture: (...a) => self.architectureRun.precomputeArchitecture(...a),
      // proposal-desk.ts
      acceptanceSettled: (...a) => self.proposalDesk.acceptanceSettled(...a),
      dropAcceptance: (...a) => self.proposalDesk.dropAcceptance(...a),
      get orderedFrom() { return self.proposalDesk.orderedFrom; },
      set orderedFrom(v) { self.proposalDesk.orderedFrom = v; },
      proposalLines: (...a) => self.proposalDesk.proposalLines(...a),
      scheduleAcceptance: (...a) => self.proposalDesk.scheduleAcceptance(...a),
      // solution-lists.ts
      checkOrders: (...a) => self.lists.checkOrders(...a),
      orderLines: (...a) => self.lists.orderLines(...a),
      useBookmarks: (...a) => self.lists.useBookmarks(...a),
      // show-desk.ts
      get lastShown() { return self.showDesk.lastShown; },
      // look-desk.ts
      editorJumpLine: (...a) => self.editorJumpDesk.lookLine(...a),
      get notesToldNo() { return self.lookDesk.notesToldNo; },
      set notesToldNo(v) { self.lookDesk.notesToldNo = v; },
    };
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
    if (this.loader.watch) clearInterval(this.loader.watch.timer);
    if (this.lists.orderTimer) clearInterval(this.lists.orderTimer);
    this.shareDesk.stop();
    if (this.loader.relayoutTimer) clearTimeout(this.loader.relayoutTimer);
    if (this.zoningDesk.planningTimer) clearTimeout(this.zoningDesk.planningTimer);
    if (this.resurveyDesk.freshIdle) clearTimeout(this.resurveyDesk.freshIdle);
    this.loader.relayoutTimer = this.zoningDesk.planningTimer = this.resurveyDesk.freshIdle = null;
    // A city the model worker builds is not shown: what it did not do yet is left out there.
    if (this.loader.building) this.loader.stopBuild(this.loader.building);
    this.comparisons.dropComparison();
    this.proposalDesk.dropAcceptance();
    this.loader.indexWarm?.stop();
    this.architectureRun.dropArchitecture();
    // A resurvey not shown leaves the plan file as it was (its backup copy stays beside it); a measure is not wanted.
    this.resurveyDesk.resurveying = null;
    this.resurveyDesk.freshLand?.run?.cancel();
    this.hub.proposals?.stop();
    this.live.close();
    this.tours.close();
    // Scenes that wait for a window or its answer end now ("no view").
    this.hub.close();
    this.freshness?.close();
    this.exporter.exportRun?.abort();
    this.sources?.close();
    this.churn?.close();
    this.coverage.close();
    this.trail?.close();
    // The windows go first: nothing they send is taken any more (the hub is closed), and the port is free.
    await this.endpoint.stop();
    // The city chronicle writes what the user saw last while the worker is still there.
    await this.chronicle?.close();
    await this.planKeeper.plansWritten();
    this.modelWorker?.close();
    const provider = this.exporter.provider;
    this.exporter.provider = null;
    if (provider) await (await provider.catch(() => null))?.close();
  }
}

function openInBrowser(url: string): void {
  // The URL is built by us (localhost, port, base64url one-time code); no user input reaches the shell.
  const [cmd, args] =
    process.platform === "win32" ? [windowsProgram("rundll32"), ["url.dll,FileProtocolHandler", url]] : [programPath(process.platform === "darwin" ? "open" : "xdg-open"), [url]];
  // Not fatal when it cannot start: the URL is part of the tool result.
  launchDetached(cmd, args);
}

const CLOSED_TEXT = "The CodeCivitas server is closed.";

/** A map of the plan keeper read and written by model path, through the key of the state of folding (`planKey`). */
function byPlanKey<V>(map: Map<string, V>, key: (path: string) => string): PlanMap<V> {
  return {
    get: (path) => map.get(key(path)),
    set(path, value) {
      map.set(key(path), value);
      return map;
    },
    has: (path) => map.has(key(path)),
    delete: (path) => map.delete(key(path)),
  };
}
