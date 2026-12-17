/**
 * Loading and showing a city: the watch of the model file, a load in the main thread (`loadHere`) or a build in the
 * model worker (`buildInWorker`, `relayInWorker`), a re-layout of the model in memory (`relayout`), and `showStore`,
 * the one turn in which a new store reaches the windows, the trackers and the other parts of the server. A part of
 * its own so the path of a load can be read, measured and made cheaper in one place; what it reads and calls
 * elsewhere is listed in `LoaderHost`.
 */

import { join } from "node:path";
import {
  withMemberEdgesSteps,
  type Model,
  type ModelStatus,
  followPlan,
  warmSymbolIndex,
  churnState,
  usageSteps,
} from "@codecivitas/core";
import {
  changesInfo,
  compareAnalyses,
  idFollow,
  sureDistrictSuccessor,
  sureSuccessor,
  idsVanished,
  idsVanishedSteps,
  type ModelChanges,
} from "../changes.js";
import { freeBytes, readTwice, sameLayoutZoning, takeLaid, zoningTypesFit, zoningTypesSteps } from "../city-build.js";
import { precomputeCodeFacts } from "../code-facts.js";
import { codeSignsOf } from "../details-facts.js";
import { jsonSteps } from "../model-text.js";
import { checkFingerprint } from "../model-thread.js";
import { candidateModelSteps, candidateSteps } from "../survey.js";
import { sourceIndexSteps } from "../construction.js";
import { withReferences } from "../project-files.js";
import type { ViewHub } from "../hub.js";
import type { StoredProposal } from "../proposals.js";
import { BuildRefused } from "../model-worker.js";
import {
  checkModelHeap,
  heldModelOf,
  modelJsonOf,
  ModelStore,
  nodeIndexSteps,
  solutionKeyOf,
  StoreError,
  unreadableModel,
} from "../store.js";
import { zoningSnapshot, type ZoningStore, type ZoningSnapshot, type ZoningType } from "../zoning.js";
import { readyMessage, statusWarnings } from "../freshness-look.js";
import { inSlices, nextTurn, runSteps, StepsStopped, type Slices } from "../slices.js";
import {
  RELAYOUT_DELAY_MS,
  BUILD_WORKER_BYTES,
  FRESH_TEXT,
  countFollowed,
  thenFollow,
  mtime,
  fileSize,
  type Watch,
  type CityBuild,
  type Shown,
  type LoadedFile,
} from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What the status says while the model worker builds a city (`ModelStatus.message`). */
const BUILDING_TEXT = "building the city";
const BUILDING_NEXT_TEXT = "building the city of the new analysis; the city shown is the previous analysis until then";
const RELAYING_TEXT = "laying out the city again";
const RESURVEYING_TEXT = "surveying the city anew; the city shown stays until then";
const UNDOING_TEXT = "putting the city back as it was before it was surveyed anew";
/**
 * A build of a new analysis lays its city out at most this often when the plan or the zoning changed while it was laid
 * out (a re-layout of the city shown, when the plan changed); then the city of the last layout is shown, and laid out
 * again with the plan and the zoning of now right after. Changes that come faster than a layout ends (a stream of trades
 * in the build mode) would else hold the new analysis, or every trade, back as long as they come.
 */
export const BUILD_LAYOUTS_MAX = 3;

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type CityLoaderHost = Pick<
  ServerHost,
  | "folds"
  | "analysesItself"
  | "analysisTime"
  | "builtThere"
  | "checkOrders"
  | "chronicle"
  | "churn"
  | "closed"
  | "compareBefore"
  | "comparisonBasis"
  | "coverage"
  | "dropAcceptance"
  | "dropComparison"
  | "failResurvey"
  | "finishResurvey"
  | "followLists"
  | "followNext"
  | "followResurveyBackup"
  | "freshness"
  | "followLand"
  | "home"
  | "keepPlan"
  | "live"
  | "measureFreshIdle"
  | "modelChanges"
  | "modelChangesFrom"
  | "modelChangesNo"
  | "modelFileShown"
  | "modelNotes"
  | "modelWorker"
  | "noteModelSize"
  | "orderedFrom"
  | "planFor"
  | "planning"
  | "plans"
  | "precomputeArchitecture"
  | "readPlanAhead"
  | "resumeComparison"
  | "resurveyLeftOver"
  | "resurveyState"
  | "resurveying"
  | "retainModels"
  | "scheduleAcceptance"
  | "scheduleComparison"
  | "settings"
  | "solution"
  | "sources"
  | "startWanted"
  | "suspendComparison"
  | "trail"
  | "useBookmarks"
  | "useZoning"
  | "workerFor"
  | "workerTakes"
  | "zoningStore"
>;

export class CityLoader {
  constructor(private readonly host: CityLoaderHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  watch: Watch | null = null;
  relayoutTimer: NodeJS.Timeout | null = null;
  /**
   * The model file of the store now shown and its time of change when it was read, so a re-layout can skip reading it;
   * `since` is when that analysis was made (its `analyzedAt`, else when it was read), for "Changes since".
   */
  loadedFile: LoadedFile | null = null;
  /** The city the model worker builds now (one at most); the store shown stays until it is ready. */
  building: CityBuild | null = null;
  /**
   * A new analysis of the model file shown that could not be used (a file still being written, a model the checks
   * refuse), with the time of change of the file then and why. Until the file changes again, a re-layout lays out the
   * city shown instead of reading that file again, and the status keeps saying why.
   */
  refused: { path: string; mtimeMs: number; message: string } | null = null;
  /** Counts the analyses loaded (re-layouts not), so the acceptance knows which comparison of two analyses is its own. */
  analysisNo = 0;
  /**
   * The symbol index of the analysis shown and the lookups of its store, built in short turns right after its load
   * (`warmSymbolIndex`, `ModelStore.warmLookups`).
   */
  indexWarm: Slices | null = null;
  /** The model whose index `indexWarm` builds, and whether its turns still run. */
  indexWarmOf: Model | null = null;
  indexWarming = false;

  startWatch(path: string, solutionDir: string | null): void {
    if (this.watch) clearInterval(this.watch.timer);
    // Another model file: a resurvey of the one before ends where it is (its plan is as before).
    if (this.host.resurveying && this.host.resurveying.path !== path) this.host.failResurvey(this.host.resurveying, "Another model is shown now.");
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
  load(path: string, solutionDir: string | null, same?: ModelStore, asked = false): Promise<boolean> {
    if (this.host.closed) return Promise.resolve(false);
    const running = this.building;
    // `asked`: a re-layout asked for this load (a plan or a zoning changed). Should its new analysis not be shown, the
    // city shown is laid out again with them; so also when it takes over from a build that was asked for.
    let carry = asked;
    if (running) {
      // A re-layout while a city is built: made once it is shown, from what is shown then, with the plan and zoning of then.
      if (same) {
        running.again = true;
        return running.done;
      }
      // The analysis the build reads, asked for again (the poll saw the change the build came for, or a plan or zoning
      // changed): nothing new. Such a build compares plan and zoning with those of now before it shows its city.
      if (!running.same && running.path === path && running.fileTime === mtime(path)) {
        if (asked) running.asked = true;
        return running.done;
      }
      // A newer analysis: the city that is built is outdated, and nothing of it is shown.
      carry ||= running.same !== undefined || running.asked || running.again;
      this.stopBuild(running);
    }
    if (this.inWorker(path, same)) {
      const done = this.startBuild(path, solutionDir, same);
      if (carry && !same) this.building!.asked = true;
      return done;
    }
    const shown = this.loadHere(path, solutionDir, same);
    if (!shown && !same && (carry || this.host.followNext) && this.layShownAfterRefusal(path)) this.relayout();
    return Promise.resolve(shown);
  }

  /**
   * True when the newest analysis of the file shown could not be used and the file did not change since: a re-layout
   * lays out the city shown then (`relayout`), and the status keeps saying why.
   */
  private refusedNow(path: string): boolean {
    const loaded = this.loadedFile;
    return this.refused?.path === path && this.refused.mtimeMs === mtime(path) && loaded?.path === path && loaded.store === this.hub.modelStore;
  }

  /**
   * After a new analysis that could not be used: whether the city shown is laid out again with what changed meanwhile.
   * Not for a resurvey that asked for this load: it ends as failed (`resurveyLeftOver`), with the plan as before.
   */
  private layShownAfterRefusal(path: string): boolean {
    return !this.host.resurveying && this.refusedNow(path);
  }

  /** True when the city of this load is built in the model worker (`BUILD_WORKER_BYTES`). */
  private inWorker(path: string, same?: ModelStore): boolean {
    const from = this.options.buildWorker ?? BUILD_WORKER_BYTES;
    if (!this.host.modelWorker || from === false) return false;
    // A re-layout there when its model was read there (or is held there in full) and is that large.
    if (same) return this.loadedFile?.store === same && this.loadedFile.size >= from && this.host.modelWorker.holds(same.model);
    return fileSize(path) >= from;
  }

  /** Waits until no city is built in the model worker (tests, measurements); resolves at once when none is. */
  async citySettled(): Promise<void> {
    while (this.building) await this.building.done.catch(() => {});
  }

  private startBuild(path: string, solutionDir: string | null, same: ModelStore | undefined): Promise<boolean> {
    const run: CityBuild = { path, solutionDir, same, fileTime: same ? this.loadedFile!.mtimeMs : mtime(path), stopped: false, again: false, asked: false, cancel: () => {}, done: Promise.resolve(false), suspended: null };
    this.building = run;
    run.done = this.buildInWorker(run)
      .catch((e: unknown) => this.buildFailed(run, e))
      .then((shown) => {
        if (!shown) {
          this.host.resumeComparison(run);
          // What changed meanwhile (a re-layout was asked for, a comparison moved plan and zoning for this analysis)
          // reaches the city shown, also when the new analysis cannot be used.
          if (!run.same && (run.asked || this.host.followNext) && this.layShownAfterRefusal(run.path)) run.again = true;
        }
        return shown;
      })
      .finally(() => {
        if (this.building === run) this.building = null;
        // A resurvey whose city was not shown and that no newer build lays out (a newer analysis does, and ends it).
        if (this.host.resurveying?.laid) this.host.resurveyLeftOver(this.host.resurveying);
        // A re-layout asked for meanwhile, from the city shown now (unless a newer analysis took over, which lays out
        // with the plan and the zoning of its time anyway).
        if (run.again && !run.stopped && !this.host.closed) this.relayout();
        // A new analysis asked for while this city was built starts now (way 2), unless another build took over.
        if (!this.building && !this.host.closed) this.host.startWanted();
      });
    return run.done;
  }

  stopBuild(run: CityBuild): void {
    run.stopped = true;
    if (this.building === run) this.building = null;
    run.cancel();
  }


  /** A build that failed: the model cannot be used (the status says why), or the worker failed (loaded here instead). */
  private buildFailed(run: CityBuild, e: unknown): boolean {
    if (run.stopped || this.host.closed || this.building !== run || e instanceof StepsStopped) return false;
    run.cancel();
    if (e instanceof BuildRefused || e instanceof StoreError) {
      // What `ModelStore.fromFile` would have said; the city shown stays, a half written file is read again on its next change.
      this.refused = run.same ? this.refused : { path: run.path, mtimeMs: run.fileTime, message: e.message };
      this.hub.setStatus({ state: "error", solution: this.host.solution?.path ?? null, message: e.message });
      return false;
    }
    this.options.log?.(`the city could not be built in the model worker (${(e as Error).message}); loading in the main thread`);
    this.building = null;
    // The load here compares as it always did: first the comparison of the analysis shown, if it still waits.
    this.host.resumeComparison(run);
    const same = run.same && this.loadedFile?.store === run.same ? run.same : undefined;
    if (run.same && !same) return false;
    return this.loadHere(run.path, run.solutionDir, same);
  }

  /**
   * The status while a city is laid out, in the model worker or here: a re-layout of the city shown (`same`) keeps its
   * counts and says what it is; a resurvey or its undo says so, also in the main thread (there the window read "loading
   * the new analysis" while the city was only surveyed anew).
   */
  private loadingStatus(path: string, same: boolean, newText: string): ModelStatus {
    const solution = this.host.solution?.path ?? null;
    const status = this.hub.status;
    const survey = this.host.resurveying?.laid && this.host.resurveying.path === path ? this.host.resurveying.kind : null;
    return same
      ? { state: "loading", solution, message: survey === "resurvey" ? RESURVEYING_TEXT : survey === "undo" ? UNDOING_TEXT : RELAYING_TEXT, ...(status.counts ? { counts: status.counts } : {}), ...(survey ? { resurvey: { running: survey } } : {}) }
      : { state: "loading", solution, message: newText, ...(survey ? { resurvey: { running: survey } } : {}) };
  }

  /**
   * The city of a large model, built in the model worker. In this order: the file is read into
   * memory both threads share; the worker reads and checks the model (`prepareModel`), while the main thread reads its
   * own copy in short turns (`jsonSteps`) and then what the store reads from the model alone (analysis of use, the part
   * of the planning from the model); the comparison with the previous analysis is made before the layout when a type ID
   * went (in the worker when it holds both); zoning and plan are taken as `loadHere` takes them; the worker lays the city
   * out and the main thread takes it in parts; the candidates of the planning and the source index of the new city are
   * made in short turns; then the store is shown in one turn (`showStore`). A plan or a zoning that changed meanwhile
   * (the build mode swapped two buildings, a zoning was set) lays the city out again, so the city never comes from an
   * older plan or zoning than the one kept.
   */
  private async buildInWorker(run: CityBuild): Promise<boolean> {
    const worker = this.host.modelWorker!;
    const solution = this.host.solution?.path ?? null;
    const live = (): boolean => this.building === run && !run.stopped && !this.host.closed;
    const { path, same } = run;
    this.hub.setStatus(this.loadingStatus(path, !!same, this.hub.modelStore ? BUILDING_NEXT_TEXT : BUILDING_TEXT));
    if (same) return this.relayInWorker(run, same, solution, live);
    // The city plan is read meanwhile, without blocking (`planFor` below then finds it).
    const planAhead = this.host.readPlanAhead(path);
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
    const build = worker.build({ bytes: theirs, path, solutionDir: run.solutionDir, modelsDir: join(this.host.home, "models"), projectFiles: true });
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
    this.host.builtThere.add(model);
    // What the store reads from the model alone, while the worker makes the derived model and lays out the city.
    const usage = runSteps(usageSteps(model), live);
    const part = runSteps(candidateModelSteps(model), live);
    usage.catch(() => {});
    part.catch(() => {});
    // The analysis this one is compared with. From here on no comparison of the analysis shown is made any more.
    const previous = this.loadedFile?.path === path ? this.loadedFile : null;
    const basis = previous ? this.host.comparisonBasis(previous) : null;
    // Set aside, not dropped: it belongs to the analysis shown, which stays when this build is not shown.
    run.suspended = this.host.suspendComparison();
    // Before the layout when a type ID or a solution folder went: then the plan and the zoning follow first.
    let early: ModelChanges | null = null;
    if (basis && basis.model !== model && (await runSteps(idsVanishedSteps(basis.model, model), live))) {
      early = await this.host.compareBefore(run, basis, model, live);
      if (!live()) return false;
      if (early) this.host.followResurveyBackup(path, early);
    }
    const zoningStore = this.host.useZoning(solution ?? solutionKeyOf(model, path, join(this.host.home, "models")));
    // After a comparison before the layout the zoning follows the renamed types only when the city is shown: the city
    // is laid out with the zoning as it will be (`zoningAhead`), while the zoning store stays as the city shown needs it,
    // also when this build is not shown (a newer analysis, `close`).
    for (let layouts = 1; ; layouts++) {
      const ahead = early ? await this.zoningAhead(zoningStore, basis!.model, early, live) : null;
      const taken = ahead ?? (await this.zoningFor(zoningStore, model.types, live));
      const zoning = taken.zoning;
      await planAhead;
      if (!live()) return false;
      // Whether this city folds its data types decides which of its plans it continues (`fold-setting.ts`).
      this.host.folds.note(path, model, solution ?? solutionKeyOf(model, path, join(this.host.home, "models")));
      const kept = this.host.planFor(path);
      let plan = kept;
      if (kept && early) {
        Object.assign(early.followed, countFollowed(kept, early));
        plan = followPlan(kept, early.index);
      }
      // Packing the plan for the worker (some 25 ms at 100,000 types) in a turn of its own, not in the one that read it.
      await nextTurn();
      if (!live()) return false;
      const lay = worker.lay({ model, plan, planOnDisk: plan !== null && plan === kept, zoning: zoning?.layout ?? null, fold: this.host.folds.foldsAt(path), derived: true });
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
        { ...(checked.solutionNote ? { solutionNote: checked.solutionNote } : {}), ...(checked.solutionKey ? { solutionKey: checked.solutionKey } : {}) },
        { prepared: { projectFiles: checked.projectFiles }, zoning, built: { ...city, derived: city.derived!, usage: await usage, nodeOf } },
      );
      await part;
      await this.readyToShow(store, live);
      if (!live()) return false;
      // The types the zoning follows, found in steps; then, in the turn that shows the city, the zoning follows.
      const succession = ahead && early ? sureSuccessor(early.comparison) : null;
      const found = succession ? await runSteps(zoningTypesSteps(zoningStore.list(), model.types, succession), live) : null;
      if (!live()) return false;
      // From here on no turn ends until the city is shown: what changed until now (the build mode swapped two buildings,
      // a zoning was set on the city shown) lays the city out again, so it never shows an older plan or zoning than the
      // one kept. The re-layout such a change asks for meanwhile gets this build (`load`); nothing else lays it out.
      // After `BUILD_LAYOUTS_MAX` layouts the city is shown all the same and laid out again right after (`again`), with
      // the plan kept now; not while a resurvey runs (it ends with the city it lays out) or for a plan it took away.
      const planNow = this.host.plans.get(path);
      const changed = planNow !== kept ? "plan" : JSON.stringify(zoningStore.list()) !== taken.entries ? "zoning" : null;
      let again = false;
      if (changed) {
        if (layouts < BUILD_LAYOUTS_MAX || (changed === "plan" && !planNow) || this.host.resurveying) {
          this.options.log?.(`the ${changed === "plan" ? "city plan" : "zoning"} changed while the city was laid out; laying it out again with the ${changed === "plan" ? "plan" : "zoning"} of now`);
          continue;
        }
        this.options.log?.(`the ${changed === "plan" ? "city plan" : "zoning"} changed in each of ${layouts} layouts; showing the city of the last and laying it out again with the plan and zoning of now`);
        again = true;
      }
      // A plan kept since this city was laid out stays kept, in the IDs of this analysis (`showStore`).
      const newerPlan = planNow && planNow !== kept ? (early ? followPlan(planNow, early.index) : planNow) : undefined;
      if (ahead && early && succession && found) {
        const types = zoningTypesFit(found, zoningStore.list()) ? found.types : model.types;
        early.followed.zoning = zoningStore.follow(types, succession) + zoningStore.followDistricts(sureDistrictSuccessor(early.comparison));
        // What `zoningAhead` foresaw, unless an entry was found by name meanwhile. Then this city is shown, and laid out
        // again with the zoning of now right after: laid out again before it is shown, the zoning store would stand on
        // the IDs of this analysis while the windows still show the previous one, and a zoning set there on a renamed
        // type would stay under its old ID.
        if (!sameLayoutZoning(zoningSnapshot(zoningStore, types)?.layout ?? null, zoning?.layout ?? null)) {
          this.options.log?.("the zoning followed otherwise than foreseen; showing the city and laying it out again with the zoning of now");
          again = true;
        }
      }
      this.options.log?.(`city built in the model worker: read and checked in ${Math.round(checked.ms)} ms, laid out in ${Math.round(laid.times.derive + laid.times.layout)} ms, packed in ${Math.round(laid.times.pack)} ms`);
      const shown = this.showBuilt({ path, solutionDir: run.solutionDir, same: undefined, store, fileTime: run.fileTime, size, previous, basis, early, solution, bytes: null, chronicleBytes: null, inWorker: true, planText: newerPlan ? null : city.planText, ...(newerPlan ? { newerPlan } : {}) });
      if (shown && again) run.again = true;
      return shown;
    }
  }

  /**
   * The zoning a city is laid out with after a comparison before the layout, without changing the zoning store: its
   * snapshot for the analysis shown (`basis`), its entries moved along the sure successors as `ZoningStore.follow` and
   * `followDistricts` will move them when the city is shown (an entry already under a new ID gives way to the one that
   * followed). `entries`: the entries it was made from (JSON), to see whether they changed until then.
   */
  private async zoningAhead(store: ZoningStore, basis: Model, early: ModelChanges, live: () => boolean): Promise<{ zoning: ZoningSnapshot | null; entries: string }> {
    const { zoning: before, entries } = await this.zoningFor(store, basis.types, live);
    const listed = store.list();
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
   * before (`zoningTypesSteps`), so that the snapshot costs a few entries, not a map of every type. `entries`: the
   * entries it was made from (JSON), taken in the same turn, to see whether they changed until the city is shown.
   */
  private async zoningFor(store: ZoningStore, types: readonly ZoningType[], live: () => boolean): Promise<{ zoning: ZoningSnapshot | null; entries: string }> {
    const found = await runSteps(zoningTypesSteps(store.list(), types), live);
    const zoning = zoningSnapshot(store, zoningTypesFit(found, store.list()) ? found.types : types);
    return { zoning, entries: JSON.stringify(store.list()) };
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
    const worker = this.host.modelWorker!;
    const { path } = run;
    const model = same.model;
    for (let layouts = 1; ; layouts++) {
      const { zoning } = await this.zoningFor(this.host.useZoning(solution ?? solutionKeyOf(model, path, join(this.host.home, "models"))), model.types, live);
      // A plan file another CodeCivitas wrote is read without blocking too.
      this.host.folds.note(path, model, solution ?? solutionKeyOf(model, path, join(this.host.home, "models")));
      await this.host.readPlanAhead(path);
      if (!live()) return false;
      const kept = this.host.planFor(path);
      // As for a new analysis: the plan is packed for the worker in a turn of its own (when the worker lacks it).
      await nextTurn();
      if (!live()) return false;
      const lay = worker.lay({ model, plan: kept, planOnDisk: kept !== null, zoning: zoning?.layout ?? null, fold: this.host.folds.foldsAt(path), derived: false });
      run.cancel = () => lay.cancel();
      const laid = await lay.done;
      if (!live()) return false;
      const city = await takeLaid(lay, laid.parts, live, kept);
      worker.knowPlan(city.plan, city.planToken);
      const nodeOf = await runSteps(nodeIndexSteps(city.city), live);
      const store = same.relaidWith({ city: city.city, plan: city.plan, report: city.report, encodedCity: city.encodedCity, cityText: city.cityText, nodeOf }, zoning);
      await this.readyToShow(store, live);
      if (!live() || this.loadedFile?.store !== same) return false;
      // A plan kept meanwhile: laid out again, as for a new analysis at most `BUILD_LAYOUTS_MAX` times; then this city
      // is shown, the plan of now stays kept, and the re-layout right after lays it out.
      const planNow = this.host.plans.get(path);
      const newer = planNow !== kept;
      if (newer && (layouts < BUILD_LAYOUTS_MAX || !planNow || this.host.resurveying)) continue;
      if (newer) this.options.log?.(`the city plan changed in each of ${layouts} layouts; showing the city of the last and laying it out again with the plan of now`);
      this.options.log?.(`city laid out again in the model worker in ${Math.round(laid.times.derive + laid.times.layout)} ms (${Math.round(laid.totalMs)} ms in all)`);
      const shown = this.showBuilt({ path, solutionDir: run.solutionDir, same, store, fileTime: run.fileTime, size: this.loadedFile.size, previous: null, basis: null, early: null, solution, bytes: null, chronicleBytes: null, inWorker: true, planText: newer ? null : city.planText, ...(newer && planNow ? { newerPlan: planNow } : {}) });
      if (shown && newer) run.again = true;
      return shown;
    }
  }

  /**
   * What `showStore` reads of a new store that would cost a block there, made in short turns first; `showStore` then
   * starts in a turn of its own, not at the end of the last of these.
   */
  private async readyToShow(store: ModelStore, live: () => boolean): Promise<void> {
    // The candidates of the planning (the status names them).
    await runSteps(candidateSteps(store), live);
    // The signs in the code the windows get with the city (kept per model) and the key figures of the status (kept per
    // model too), each in a turn of its own: at 100,000 types some 15 and 10 ms.
    await nextTurn();
    if (!live()) return;
    codeSignsOf(store.model);
    await nextTurn();
    if (!live()) return;
    void store.facts;
    // The source index both trackers map files with.
    if (this.host.sources || this.host.churn) await runSteps(sourceIndexSteps(store.model, store.city, store.nodeOf), live);
    await nextTurn();
  }


  /** Loads a model file in the main thread at once (see `load`). */
  private loadHere(path: string, solutionDir: string | null, same?: ModelStore): boolean {
    if (this.host.closed) return false;
    const solution = this.host.solution?.path ?? null;
    this.hub.setStatus(this.loadingStatus(path, !!same, "loading model"));
    // Taken before the file is read: a change while it is read makes the next re-layout read it again.
    const fileTime = same ? this.loadedFile!.mtimeMs : mtime(path);
    // A new analysis of the file now shown is compared with the one before; a re-layout of the same model is not.
    const previous = !same && this.loadedFile?.path === path ? this.loadedFile : null;
    const basis = previous ? this.host.comparisonBasis(previous) : null;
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
      if (this.host.modelWorker && this.host.workerFor(model.types.length)) bytes = read;
      else if (this.host.modelWorker && this.host.chronicle) chronicleBytes = read;
    };
    try {
      const options = {
        plan: (model: Model) => {
          const plan = this.host.planFor(path);
          const changes = compareFirst(model);
          if (changes) this.host.followResurveyBackup(path, changes);
          if (!plan || !changes) return plan;
          Object.assign(changes.followed, countFollowed(plan, changes));
          return followPlan(plan, changes.index);
        },
        // The zoning is read for the solution the model belongs to, the same key as the bookmarks; a model file that may
        // not use the solution it names keeps its own (`solutionKeyOf`).
        zoning: (model: Model) => {
          const key = solution ?? solutionKeyOf(model, path, join(this.host.home, "models"));
          const zoning = this.host.useZoning(key);
          // Before the plan: whether the city folds its data types decides which of its plans it continues.
          this.host.folds.note(path, model, key);
          const changes = compareFirst(model);
          if (changes) changes.followed.zoning = zoning.follow(model.types, sureSuccessor(changes.comparison)) + zoning.followDistricts(sureDistrictSuccessor(changes.comparison));
          return zoningSnapshot(zoning, model.types);
        },
        fold: () => this.host.folds.foldsAt(path),
      };
      // A model file opened on its own names its solution; only the server's own model files may name one anywhere.
      const store = same ? same.relaid(options) : ModelStore.fromFile(path, solutionDir, { ...options, fileBytes, modelsDir: join(this.host.home, "models") });
      const size = same ? (this.loadedFile?.size ?? 0) : fileSize(path);
      this.showStore({ path, solutionDir, same, store, fileTime, size, previous, basis, early: first.changes, solution, bytes, chronicleBytes, inWorker: false });
      return true;
    } catch (e) {
      // A partially written file is retried on the next change.
      if (!same) this.refused = { path, mtimeMs: fileTime, message: (e as Error).message };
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
    this.host.trail?.watch(this.host.solution?.path ?? store.solutionKey);
    this.host.trail?.show(store);
    const since = same ? this.loadedFile!.since : (store.model.source.analyzedAt ?? new Date().toISOString());
    // The city of a resurvey or its undo: every layout of its model file since it began is its.
    const survey = this.host.resurveying?.laid && this.host.resurveying.path === path ? this.host.resurveying : null;
    if (survey) this.host.resurveying = null;
    this.loadedFile = { path, mtimeMs: fileTime, store, since, size: c.size };
    // The city shown laid out again while the newest analysis of its file cannot be used: the status still says why.
    const refused = same && this.refused?.path === path && this.refused.mtimeMs === mtime(path) ? this.refused : null;
    if (!same) this.refused = null;
    if (!same) this.host.noteModelSize(path, c.size, store.model);
    // A model file written while this server ran vouches for an active session (the start check).
    if (!same) this.host.modelFileShown(path, fileTime);
    if (c.newerPlan) this.host.keepPlan(path, c.newerPlan);
    else this.host.keepPlan(path, store.plan, c.planText ?? null);
    if (!same) {
      this.host.dropComparison();
      this.host.dropAcceptance();
      this.analysisNo++;
    }
    // Moved, not copied: the thread reads the model while the windows get the city. What it holds besides the model
    // the next comparison starts from goes first (a comparison dropped above with it), so it never holds three.
    if (bytes) {
      this.host.modelWorker!.retain([basis?.model]);
      this.host.modelWorker!.hold(store.model, bytes);
    } else if (c.inWorker && !same) {
      // Built there: the worker holds the new model already, beside the one the next comparison starts from.
      this.host.modelWorker!.retain([basis?.model, store.model]);
    }
    const early = c.early;
    if (early) {
      this.host.modelChanges = early;
      this.host.modelChangesFrom = new WeakRef(basis!.model);
      this.host.modelChangesNo = this.analysisNo;
      this.options.log?.(`compared with the previous analysis before the layout in ${Math.round(early.ms)} ms`);
    } else if (!same) {
      // What changed before belongs to the model before; a new comparison comes a moment after this load.
      this.host.modelChanges = null;
      this.host.modelChangesFrom = null;
    }
    const changesBefore = this.host.modelChanges;
    const surveyed = survey ? this.host.finishResurvey(survey, store, c.planText ?? null, early) : null;
    // The selection follows renamed types, districts and projects: a comparison made after the last load whose city the
    // windows did not get yet (it asked for this re-layout, or ended while this analysis of the same file was read), then
    // the comparison before the layout.
    const pending = same || previous ? this.host.followNext : null;
    const follow = early ? (pending ? thenFollow(pending, idFollow(early.comparison)) : idFollow(early.comparison)) : pending;
    this.host.followNext = null;
    // The symbol index is left out of the load, so the city goes out sooner (0.25 s at 100,000 types). It is built
    // right after, in turns of a few milliseconds (`inSlices`, the first one after this load), so neither a window nor
    // the agent waits for it in one block, and it is there before the first scene of the agent names a type. A command
    // that comes earlier builds the rest at once (`symbolIndexOf`), the same index. Armed before the store is shown, so
    // what waits for it there (the check of the saved tours, `whenIndexed`) knows it comes.
    if (!same) this.warmIndex(store);
    this.hub.setStore(store, follow && follow.pairs.length > 0 ? follow : undefined);
    this.host.sources?.use(store, fileTime, !same);
    // What of the code the analysis shown does not have yet; on way 2 the next analysis follows from it.
    this.host.freshness?.shown(this.host.sources?.sourceIndex ?? null, this.host.sources?.directory ?? null, this.host.analysisTime(path, fileTime, store.model), this.host.analysesItself(path), !same);
    // Without a tracker the window still hears why there is no history (the lens Hotspots says "not followed").
    if (this.host.churn) this.host.churn.use(store);
    else this.hub.setChurn(churnState(store.city, "none", "off"), store.city);
    // The coverage file named for the solution, or the newest under it, laid onto this model.
    this.host.coverage.use({ model: store.model, solutionDir: store.solutionDir }, this.host.settings()?.coverageFile ?? null, this.host.analysisTime(path, fileTime, store.model));
    // The lens data of a large model for the first window, made in the model worker.
    if (this.host.modelWorker && this.host.workerTakes(store.model)) precomputeCodeFacts(store.model, this.host.modelWorker, this.options.log);
    this.host.precomputeArchitecture(store, same !== undefined);
    // The status says what the city holds; the analyser's notes are a detail beside it, and `look` names them once.
    // A note of CodeCivitas itself (source text is off) is something the user must know, so it stays in the message.
    const message = store.solutionNote ? `${readyMessage(store.counts)} ${store.solutionNote}` : readyMessage(store.counts);
    const status: ModelStatus = { state: "ready", solution: solution ?? store.solutionKey, counts: store.counts, facts: store.facts, message };
    if (store.model.source.revision) status.revision = store.model.source.revision;
    const warnings = statusWarnings(this.host.modelNotes(store.model, path));
    if (warnings.length > 0) status.warnings = warnings;
    const fresh = this.host.freshness?.info();
    if (fresh) status.freshness = fresh;
    status.planning = this.host.planning.state(store, this.host.zoningStore);
    this.host.useBookmarks(status.solution);
    this.host.followLand(status.solution);
    // A new city (a new analysis, or the same one laid out again): the lots of the proposals follow from the worker.
    this.hub.proposals?.place();
    // The diagnostics after a save lie on the new analysis; a review of another one is outdated.
    this.host.live.modelShown(!same);
    if (early) this.host.followLists(early, store);
    // Now model and solution belong together: whether a type marked as understood changed since.
    this.hub.broadcastUnderstood();
    if (this.host.modelChanges) status.changes = changesInfo(this.host.modelChanges);
    const resurvey = this.host.resurveyState();
    if (resurvey) status.resurvey = resurvey;
    this.hub.setStatus(refused ? { state: "error", solution, message: refused.message } : status);
    this.host.measureFreshIdle();
    // The lens "changes": the comparison made before the layout, or a word that one follows (none for a re-layout, unless
    // a resurvey took the lots of the previous city out of it or its undo put them back).
    if (!same) this.hub.setChanges(this.host.modelChanges ? this.host.modelChanges.city : null, !early && previous !== null);
    else if (this.host.modelChanges && this.host.modelChanges !== changesBefore) this.hub.setChanges(this.host.modelChanges.city, false);
    // The city chronicle compares a new analysis with what the user saw at the last visit, a moment later; the plan
    // tells it which brownfields of the last visit new buildings took.
    if (!same) this.host.chronicle?.analysis(store.model, status.solution, chronicleBytes, store.plan);
    this.host.checkOrders(true);
    // The file as it is now was seen, unless it changed since it was read for a build in the worker: then the poll
    // finds the change and loads again.
    if (this.watch && this.watch.path === path && (!c.inWorker || mtime(path) === fileTime)) this.watch.mtimeMs = mtime(path);
    // Counted from the end of the load, which at 100,000 types takes another second after the layout.
    if (basis && !early) this.host.scheduleComparison(basis.model, store.model, basis.since, basis.lotOf, basis.lots, basis.geometry);
    // The model worker keeps the model shown and the one the next comparison starts from, and nothing else.
    this.host.retainModels();
    // A new analysis: the open proposal orders are judged against it a moment later. A re-layout is none.
    // The first load of a file is new to orders older than the file (the server was not running when it came).
    if (!same) {
      const keys = previous && this.host.orderedFrom?.model === previous.store.model ? this.host.orderedFrom.keys : new Set<string>();
      this.host.orderedFrom = null;
      const only = previous ? undefined : (p: StoredProposal) => Date.parse(p.order!.at) < fileTime && (!p.acceptance || Date.parse(p.acceptance.at) < fileTime);
      this.host.scheduleAcceptance(store.model, previous?.store.model ?? null, keys, only);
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

  /**
   * Lays the city out again from the model now shown, with the plan and the zoning as they are now. Only the zoning
   * or the plan changed, so the model in memory is used again (about 2 s less at 20,000 types); the file is
   * read anew only when it changed since it was loaded.
   */
  relayout(): void {
    if (this.relayoutTimer) clearTimeout(this.relayoutTimer);
    this.relayoutTimer = null;
    if (!this.watch || this.host.closed) return;
    const { path, solutionDir } = this.watch;
    const loaded = this.loadedFile;
    // The file as it was read, or as it was when its new analysis could not be used: the city shown is laid out again.
    const same = loaded && loaded.path === path && loaded.store === this.hub.modelStore && (mtime(path) === loaded.mtimeMs || this.refusedNow(path)) ? loaded.store : undefined;
    // Else a new analysis of the file is built or loaded with the plan and the zoning of now; should it not be usable,
    // the city shown is laid out again with them (`load`, `asked`).
    void this.load(path, solutionDir, same, !same);
  }

  /** Lays the city out again a moment after the last call; calls that come close together cost one layout. */
  scheduleRelayout(delayMs: number = RELAYOUT_DELAY_MS): void {
    if (this.host.closed) return;
    if (this.relayoutTimer) clearTimeout(this.relayoutTimer);
    this.relayoutTimer = setTimeout(() => this.relayout(), delayMs);
    this.relayoutTimer.unref();
  }

  /** Runs a layout that is waiting at once. True if there was one. For tests and the development harness. */
  flushRelayout(): boolean {
    if (!this.relayoutTimer) return false;
    this.relayout();
    return true;
  }
}
