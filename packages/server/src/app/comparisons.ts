/**
 * The comparison of a new analysis with the previous one: before the layout when a type ID went, else a moment after
 * the load, in the model worker for large models (`workerFor`, `workerTakes` also decide that for the other work of
 * the worker). The plan, the zoning and the lists of the user follow the renames it finds. A part of its own because
 * its timing (when it runs, who waits for it) is a matter by itself.
 */

import { type LotBox, type Model, followPlan } from "@codecivitas/core";
import {
  changesInfo,
  compareAnalyses,
  idFollow,
  lotsOf,
  sureDistrictSuccessor,
  sureSuccessor,
  typeLots,
  type IdFollow,
  type ModelChanges,
} from "../changes.js";
import type { ViewHub } from "../hub.js";
import type { WorkerComparison } from "../model-worker.js";
import { hasLots, withoutLots } from "../resurvey.js";
import type { ModelStore } from "../store.js";
import {
  COMPARE_DELAY_MS,
  COMPARE_WORKER_TYPES,
  countFollowed,
  thenFollow,
  type CompareRun,
  type CityBuild,
  type Comparison,
  type Basis,
  type LoadedFile,
  type PendingComparison,
} from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type ComparisonsHost = Pick<
  ServerHost,
  | "analysisNo"
  | "closed"
  | "geometryNo"
  | "keepPlan"
  | "loadedFile"
  | "modelWorker"
  | "planFor"
  | "relayout"
  | "zoningStore"
>;

export class Comparisons {
  constructor(private readonly host: ComparisonsHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** What changed since the previous analysis of the model file now shown; null before its second analysis. */
  modelChanges: ModelChanges | null = null;
  /**
   * The model `modelChanges` compared the one shown with: the previous analysis, or the one before it. Only
   * told apart, never read: held weakly, so it does not keep an analysis in memory that nothing else needs.
   */
  modelChangesFrom: WeakRef<Model> | null = null;
  /**
   * A comparison still to be made: the previous model and the one now shown. It runs `COMPARE_DELAY_MS` after the load,
   * or at once when `look` asks first, and lets the previous model go.
   */
  pendingComparison: PendingComparison | null = null;
  /** Models whose city was built in the model worker (`buildWorker`): it holds them, so it also compares them. */
  readonly builtThere = new WeakSet<Model>();
  /** IDs the selection follows with the next re-layout: a comparison after the load changed the plan or the zoning. */
  followNext: IdFollow | null = null;
  /** The analysis whose comparison with its previous one `modelChanges` holds. */
  modelChangesNo = -1;
  /** The comparison a build set aside (`CityBuild.suspended`), scheduled again for the analysis shown when that is its. */
  resumeComparison(run: CityBuild): void {
    const s = run.suspended;
    run.suspended = null;
    if (!s || this.host.closed || this.pendingComparison || this.host.loadedFile?.store.model !== s.after) return;
    this.scheduleComparison(s.before, s.after, s.since, s.lotOf, s.lots, s.geometry);
  }

  /** Takes the comparison that waits out without making it (`resumeComparison` schedules it again). */
  suspendComparison(): Comparison | null {
    const p = this.pendingComparison;
    if (!p) return null;
    this.dropComparison();
    return { before: p.before, after: p.after, since: p.since, lotOf: p.lotOf, lots: p.lots, geometry: p.geometry };
  }
  /**
   * The comparison before the layout of a build in the worker: there when it holds both models (as the comparison
   * after the load), else here, as `loadHere` makes it.
   */
  async compareBefore(run: CityBuild, basis: Basis, model: Model, live: () => boolean): Promise<ModelChanges | null> {
    const worker = this.host.modelWorker;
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

  // --- changes since the previous analysis ---------------------------------------------------------------

  /**
   * What a new analysis of the file shown is compared with: the analysis shown, whose stores are followed. While the
   * comparison of that one with its own previous analysis still waits or runs in the model worker, the stores still
   * stand on the older one; then the waiting comparison is dropped and the new analysis is compared with the older one,
   * in the worker as well (the main thread no longer compares for it). Otherwise the waiting
   * comparison is made first, in the main thread, as before (small models, or the worker does not hold the older one).
   */
  comparisonBasis(previous: LoadedFile): Basis {
    const waiting = this.pendingComparison;
    if (waiting && (this.workerFor(Math.max(waiting.before.types.length, waiting.after.types.length)) || (this.options.compareWorker !== false && this.builtThere.has(waiting.after))) && this.host.modelWorker?.holds(waiting.before)) {
      this.options.log?.("a new analysis came before the comparison with the previous one was made: comparing it with the analysis before that");
      return { model: waiting.before, since: waiting.since, lotOf: waiting.lotOf, lots: waiting.lots, geometry: waiting.geometry };
    }
    // No re-layout for it: this load lays the city out with what followed.
    if (waiting) this.runComparison(false);
    // Only what the comparison needs of the previous store is held until it is made.
    const { model, city, nodeOf } = previous.store;
    return { model, since: previous.since, lotOf: lotsOf(city, nodeOf), lots: () => typeLots(model, city, nodeOf), geometry: this.host.geometryNo };
  }

  /** The model worker keeps the model shown and the one the next comparison starts from, and nothing else. */
  retainModels(): void {
    this.host.modelWorker?.retain([this.host.loadedFile?.store.model, this.pendingComparison?.before]);
  }

  /** The comparison of the previous analysis with the one now shown, made a moment after the load. */
  scheduleComparison(before: Model, after: Model, since: string, lotOf: (id: string) => LotBox | undefined, lots: () => Float32Array, geometry: number): void {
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

  dropComparison(): void {
    const p = this.pendingComparison;
    if (p?.timer) clearTimeout(p.timer);
    // A run in the worker that nobody waits for any more is left out there if it did not start yet; the main thread
    // has compared, or a new analysis came.
    p?.worker?.run?.cancel();
    this.pendingComparison = null;
  }

  /** True when a comparison of models of this many types (the larger of the two) runs in a worker. */
  workerFor(types: number): boolean {
    const from = this.options.compareWorker ?? COMPARE_WORKER_TYPES;
    return from !== false && types >= from;
  }

  /**
   * True when the model worker takes the work on these models (comparison, findings of the lens Architecture): it
   * holds them all, and they are large (`compareWorker`) or one of them had its city built there (`buildWorker`), which
   * smaller models have too. Not when `compareWorker` is false.
   */
  workerTakes(...models: Model[]): boolean {
    const worker = this.host.modelWorker;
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
    const loaded = this.host.loadedFile;
    const worker = this.host.modelWorker;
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
        const now = this.host.loadedFile;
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
  async changesSettled(): Promise<ModelChanges | null> {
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
    const loaded = this.host.loadedFile;
    if (p && loaded && loaded.store.model === p.after) this.finishComparison(compareAnalyses(p.before, p.after, p.since, p.lotOf), loaded, p, relayout, "");
    this.retainModels();
  }

  /** What follows a comparison after the load, wherever it was made: the stores follow, the windows hear of it. */
  private finishComparison(
    changes: ModelChanges,
    loaded: LoadedFile,
    p: NonNullable<typeof this.pendingComparison>,
    relayout: boolean,
    how: string,
  ): void {
    // The lots of the previous city lie in another city once the city was surveyed anew since they were taken.
    if (p.geometry !== this.host.geometryNo && hasLots(changes)) changes = withoutLots(changes);
    this.modelChanges = changes;
    this.modelChangesFrom = new WeakRef(p.before);
    this.modelChangesNo = this.host.analysisNo;
    this.options.log?.(`compared with the previous analysis in ${Math.round(changes.ms)} ms${how}`);
    // The IDs are those of the city shown, which a re-layout keeps: the windows hear of it at once.
    this.hub.setChanges(changes.city, false);
    const zoning = this.host.zoningStore;
    if (zoning) {
      // As for the lists below: a zoning file that cannot be written now keeps its old IDs, and the load goes on.
      try {
        changes.followed.zoning = zoning.follow(p.after.types, sureSuccessor(changes.comparison)) + zoning.followDistricts(sureDistrictSuccessor(changes.comparison));
      } catch (e) {
        this.options.log?.(`the zoning could not follow the new analysis: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
      }
    }
    const plan = this.host.planFor(loaded.path);
    const followed = plan ? followPlan(plan, changes.index) : plan;
    if (plan && followed && followed !== plan) {
      Object.assign(changes.followed, countFollowed(plan, changes));
      this.host.keepPlan(loaded.path, followed);
    }
    this.followLists(changes, loaded.store);
    const f = changes.followed;
    const moved = f.zoning > 0 || f.plan > 0 || (f.districts ?? 0) > 0 || (f.cities ?? 0) > 0 || (f.regions ?? 0) > 0;
    // The selection follows with the next city: the re-layout asked for here, or the new analysis that comes next (also
    // when it is laid out without this re-layout, or comes before it).
    if (moved) this.followNext = this.followNext ? thenFollow(this.followNext, idFollow(changes.comparison)) : idFollow(changes.comparison);
    // A re-layout sends the status with the changes itself; otherwise the windows hear of them now.
    if (!relayout) return;
    if (moved) this.host.relayout();
    else if (this.hub.status.state === "ready") this.hub.setStatus({ ...this.hub.status, changes: changesInfo(changes) });
  }

  /** To-do list, bookmarks and local notes follow the sure matches of the comparison; the windows hear of it. */
  followLists(changes: ModelChanges, store: ModelStore): void {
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
}
