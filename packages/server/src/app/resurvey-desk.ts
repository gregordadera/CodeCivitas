/**
 * Surveying the city anew and its undo (only the user's, in the window), and the measure of whether a fresh layout
 * would be markedly more compact. A part of its own: a resurvey runs across a layout, and its state is read by the
 * load that shows its city (`CityLoader.showStore` calls `finishResurvey`).
 */

import { basename } from "node:path";
import {
  buildCity,
  type ModelStatus,
  type ServerMessage,
  followPlan,
  type CityChanges,
  type CityPackage,
  type LandSize,
  type NewRulesInfo,
  type ResurveyInfo,
  type ResurveyState,
} from "@codecivitas/core";
import type { ModelChanges } from "../changes.js";
import { sameLots } from "../model-thread.js";
import type { ViewHub } from "../hub.js";
import type { WorkerFresh } from "../model-worker.js";
import { planPathFor, samePlan, type OldRulesPlan } from "../plans.js";
import {
  compactLine,
  commitBackup,
  compactness,
  dropBackup,
  dropPendingBackup,
  FRESH_IDLE_MS,
  FRESH_MAIN_TYPES,
  FRESH_VIEW_WAIT_MS,
  FRESH_WAIT_MS,
  hasLots,
  landOf,
  newRulesLine,
  cityMoves,
  movedAnything,
  planHash,
  type CityMoves,
  waysPrint,
  RESURVEY_SCHEMA,
  resurveyLine,
  shortTime as resurveyTime,
  withoutLots,
  worthResurvey,
  writeBackupPlan,
  writeMeta,
} from "../resurvey.js";
import type { ModelStore } from "../store.js";
import { FRESH_TEXT, type Resurveying, type Refusal } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type ResurveyDeskHost = Pick<
  ServerHost,
  | "folds"
  | "analysisNo"
  | "backupPlan"
  | "buildLog"
  | "building"
  | "closed"
  | "home"
  | "keepPlan"
  | "loadedFile"
  | "modelChanges"
  | "modelWorker"
  | "planFor"
  | "plans"
  | "readBackupPlan"
  | "relayout"
  | "relayoutTimer"
  | "resurveys"
  | "watch"
  | "zoningStore"
>;

export class ResurveyDesk {
  constructor(private readonly host: ResurveyDeskHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** A resurvey or its undo under way: the city shown stays until its city is shown. */
  resurveying: Resurveying | null = null;
  /** What the user did last, a resurvey or its undo, for `look` once. */
  private resurveyNews: { info: ResurveyInfo; moves: CityMoves } | null = null;
  /** Counts the resurveys and undos shown: the lots of a comparison made before the last one lie in another city. */
  geometryNo = 0;
  /** The lots of the lens Changes a resurvey took away, for its undo, while `modelChanges` is still `of`. */
  private lotsKept: { of: ModelChanges; city: CityChanges } | null = null;
  /** The land of a fresh layout of the analysis shown (`analysisNo`) with the zoning of then (its entries as JSON). */
  freshLand: { no: number; zoning: string; land: LandSize | null; done: Promise<void>; run: WorkerFresh | null; city: CityPackage; same: boolean | null } | null = null;
  /** The measure of a fresh layout a moment after a city is shown (`measureFreshIdle`). */
  freshIdle: NodeJS.Timeout | null = null;
  /** The analysis for which `look` measured whether a fresh layout would be more compact (once per analysis). */
  private compactToldNo = -1;
  /** The model file whose resurvey the user undid in this run: `look` suggests no resurvey of it again (the user chose). */
  private compactDeclined: string | null = null;
  /**
   * Per model file, the city laid out anew in this run because its plan was of other layout rules
   * (`relaidByNewRules`): what the status says (`ResurveyState.newRules`), and whether `look` said it already.
   */
  private readonly newRules = new Map<string, { info: NewRulesInfo; path: string; metric?: string; told: boolean }>();

  /**
   * The plan file of a model file held a plan of other layout rules (an older or newer CodeCivitas) and was copied before
   * this layout replaced it: every window says once that the city was laid out anew, what stayed and where the copy lies
   * (`status.resurvey.newRules`), and so does the next `look`. `arranged`: the layout carried the arrangement of the
   * buildings from that plan.
   */
  relaidByNewRules(modelPath: string, kept: OldRulesPlan, arranged: boolean): void {
    const info: NewRulesInfo = { at: kept.at, backup: basename(kept.path) };
    if (arranged) info.arranged = true;
    this.newRules.set(modelPath, { info, path: kept.path, ...(kept.metric !== undefined ? { metric: kept.metric } : {}), told: false });
    // A city still being shown gets it with its `ready` (`CityLoader.showStore`).
    if (this.hub.status.state === "ready" && this.host.loadedFile?.path === modelPath) this.publishResurvey();
  }

  // --- surveying the city anew -------------------------------------------------------------------------

  /** The window's "Survey anew" and its undo: only the user's, never the agent's. A refusal is `error` with the requestId. */
  resurveyRequest(message: { type: "resurvey" | "resurveyUndo"; requestId?: string }, reply: (m: ServerMessage) => void): void {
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
    if (this.host.closed) return { code: "busy", text: "The server is closing." };
    const store = this.hub.modelStore;
    const loaded = this.host.loadedFile;
    if (!store || !loaded || loaded.store !== store || store.city.stage !== "full" || !this.host.watch || this.host.watch.path !== loaded.path) return { code: "no-model", text: "No city is shown yet." };
    if (this.resurveying) return { code: "busy", text: this.resurveying.kind === "undo" ? "The city is being put back already." : "The city is being surveyed anew already." };
    if (this.host.building || this.hub.status.state !== "ready") return { code: "busy", text: "The city is still being built or laid out; try again in a moment." };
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
    const loaded = this.host.loadedFile!;
    const path = loaded.path;
    const before = this.host.planFor(path);
    if (!before) return { code: "no-model", text: "The city has no plan yet; wait for the model." };
    const last = this.host.resurveys.get(path);
    if (last && samePlan(before, last.after)) {
      return { code: "fresh", text: `The city is laid out fresh already: it was surveyed anew at ${resurveyTime(last.info.at)} and nothing changed it since, so nothing would move. Undo brings the plan before it back.` };
    }
    // Nothing would move either when the city was laid out without a plan, or a fresh layout measured for it puts every
    // building where it stands: "nothing would move" is always `fresh`.
    const f = this.freshLand;
    if (!loaded.store.layout.planUsed || (f?.same === true && f.city === loaded.store.city && f.no === this.host.analysisNo)) return { code: "fresh", text: FRESH_TEXT };
    const run: Resurveying = { kind: "resurvey", path, before, city: loaded.store.city, requestId, reply, laid: false };
    this.resurveying = run;
    this.publishResurvey();
    try {
      await this.host.backupPlan(path, before);
    } catch (e) {
      dropPendingBackup(planPathFor(this.host.home, this.host.folds.planKey(path)));
      this.endResurvey(run);
      return { code: "failed", text: `The plan could not be kept as a backup (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}); nothing changed.` };
    }
    const file = planPathFor(this.host.home, this.host.folds.planKey(path));
    if (this.resurveying !== run) {
      dropPendingBackup(file);
      return null;
    }
    // A new analysis was shown meanwhile with another plan, or another model file is shown: asked again, it starts anew.
    if (this.host.plans.get(path) !== before || this.host.loadedFile?.path !== path) {
      dropPendingBackup(file);
      this.endResurvey(run);
      return { code: "busy", text: "The city changed while its plan was kept; try again." };
    }
    if (this.host.relayoutTimer) clearTimeout(this.host.relayoutTimer);
    this.host.relayoutTimer = null;
    run.laid = true;
    // Without a plan the layout starts fresh; every layout until this one is shown takes none (`planFor`).
    this.host.plans.set(path, null);
    this.host.relayout();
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
    const loaded = this.host.loadedFile!;
    const path = loaded.path;
    const last = this.host.resurveys.get(path);
    if (!last) return { code: "nothing-to-undo", text: "There is no resurvey of this city to undo." };
    const now = this.host.planFor(path);
    if (!now || !samePlan(now, last.after)) {
      this.host.resurveys.delete(path);
      this.publishResurvey();
      return { code: "stale", text: "The city changed since it was surveyed anew (a new analysis, the build mode or the zoning moved a building), so undo would lose that. The plan before it stays as a backup beside the plan." };
    }
    const run: Resurveying = { kind: "undo", path, before: now, city: loaded.store.city, requestId, reply, laid: false, undone: last };
    this.resurveying = run;
    this.publishResurvey();
    const plan = last.before ?? (await this.host.readBackupPlan(planPathFor(this.host.home, this.host.folds.planKey(path))));
    if (this.resurveying !== run) return null;
    if (!plan) {
      this.host.resurveys.delete(path);
      this.endResurvey(run);
      return { code: "nothing-to-undo", text: "The backup of the plan before the resurvey cannot be read any more; the city stays as it is." };
    }
    if (this.host.plans.get(path) !== now || this.host.loadedFile?.path !== path) {
      this.endResurvey(run);
      return { code: "busy", text: "The city changed meanwhile; try again." };
    }
    if (this.host.relayoutTimer) clearTimeout(this.host.relayoutTimer);
    this.host.relayoutTimer = null;
    run.laid = true;
    this.host.resurveys.delete(path);
    // Written now: the layout takes the plan from its file's place, and a layout that keeps it writes nothing.
    this.host.keepPlan(path, plan);
    this.host.relayout();
    this.resurveyLeftOver(run);
    return null;
  }


  /** A resurvey or undo whose layout was not started or not shown, and that nothing else lays out: it ends here. */
  resurveyLeftOver(run: Resurveying): void {
    if (this.resurveying !== run || this.host.building || this.host.closed) return;
    const status = this.hub.status;
    this.failResurvey(run, status.state === "error" && status.message ? `The city could not be laid out: ${status.message}` : "The city could not be laid out anew.");
  }

  /** Ends a resurvey or undo that did not reach the window: the plan and the undo are as before it, the window hears why. */
  failResurvey(run: Resurveying, text: string): void {
    if (this.resurveying !== run) return;
    if (run.kind === "resurvey") {
      if (this.host.plans.get(run.path) === null) this.host.plans.set(run.path, run.before);
      dropPendingBackup(planPathFor(this.host.home, this.host.folds.planKey(run.path)));
    }
    if (run.kind === "undo" && run.undone) {
      this.host.keepPlan(run.path, run.before);
      this.host.resurveys.set(run.path, run.undone);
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
  followResurveyBackup(path: string, changes: ModelChanges): void {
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
  finishResurvey(run: Resurveying, store: ModelStore, planText: Uint8Array | null, early: ModelChanges | null): ResurveyInfo {
    // Besides the buildings, the districts and ways it moved: one that moved only those is undoable too.
    const moves = cityMoves(run.city, store.city);
    const { moved, buildings } = moves;
    const changed = movedAnything(moves);
    const info: ResurveyInfo = { kind: run.kind, at: new Date().toISOString(), moved, buildings, before: landOf(run.city), after: landOf(store.city), groups: moves.groups, ways: moves.ways };
    const file = planPathFor(this.host.home, this.host.folds.planKey(run.path));
    try {
      if (run.kind === "undo") dropBackup(file);
      else if (changed) {
        // The copy holds the plan in the IDs of the analysis before; it followed the renames of a new analysis since.
        if (run.followed) writeBackupPlan(file, JSON.stringify(run.before));
        commitBackup(file);
        writeMeta(file, { schema: RESURVEY_SCHEMA, after: planHash(planText ?? JSON.stringify(store.plan)), resurvey: info });
        this.host.resurveys.set(run.path, { before: run.before, after: store.plan, info });
      } else dropPendingBackup(file);
    } catch (e) {
      this.options.log?.(`the backup of the resurvey could not be kept: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
    }
    if (moved > 0) {
      this.geometryNo++;
      this.host.buildLog.clear();
      const mc = this.host.modelChanges;
      if (mc) {
        if (early) this.host.modelChanges = withoutLots(mc);
        else if (run.kind === "undo" && this.lotsKept?.of === mc) this.host.modelChanges = { ...mc, city: this.lotsKept.city };
        else if (hasLots(mc)) {
          const stripped = withoutLots(mc);
          this.lotsKept = { of: stripped, city: mc.city };
          this.host.modelChanges = stripped;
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
  resurveyState(): ResurveyState | undefined {
    const path = this.host.loadedFile?.path;
    const out: ResurveyState = {};
    if (this.resurveying && this.resurveying.path === path) out.running = this.resurveying.kind;
    const last = path !== undefined ? this.host.resurveys.get(path) : undefined;
    if (last) out.undo = last.info;
    const relaid = path !== undefined ? this.newRules.get(path) : undefined;
    if (relaid) out.newRules = relaid.info;
    const f = this.freshLand;
    const store = this.hub.modelStore;
    if (!out.running && f?.land && f.no === this.host.analysisNo && store) {
      const shown = landOf(store.city);
      if (worthResurvey(shown, f.land)) out.compact = { land: f.land, share: Math.round(compactness(shown, f.land).share * 1000) / 1000 };
      // Nothing would move: measured for the city shown; a city laid out since is not measured.
      else if (f.same === true && f.city === store.city) out.fresh = true;
    }
    return out.running || out.undo || out.compact || out.fresh || out.newRules ? out : undefined;
  }

  /** Sends the status with what it says about surveying anew, when that changed. */
  private publishResurvey(): void {
    if (this.host.closed) return;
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
    const loaded = this.host.loadedFile;
    if (!store || !loaded || loaded.store !== store || store.city.stage !== "full" || this.hub.status.state !== "ready") return null;
    const zoning = JSON.stringify(this.host.zoningStore?.list() ?? []);
    const known = this.freshLand;
    if (known && known.no === this.host.analysisNo && known.zoning === zoning) return known.done;
    known?.run?.cancel();
    const entry: NonNullable<typeof this.freshLand> = { no: this.host.analysisNo, zoning, land: null, done: Promise.resolve(), run: null, city: store.city, same: null };
    this.freshLand = entry;
    if (!store.layout.planUsed) {
      entry.land = landOf(store.city);
      entry.same = true;
      this.publishResurvey();
      return entry.done;
    }
    const layoutZoning = store.zoning?.layout ?? null;
    // Folded as the city shown: a fresh layout of the other state would not be this city surveyed anew.
    const fold = store.city.folded !== undefined;
    const worker = this.host.modelWorker;
    if (worker) {
      const run = worker.fresh({ model: store.model, file: { path: loaded.path, mtimeMs: loaded.mtimeMs }, zoning: layoutZoning, fold, shown: { kind: store.city.kind, lot: store.city.lot, ways: waysPrint(store.city) } });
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
      const fresh = buildCity(store.model, { plan: null, zoning: layoutZoning, fold }).city;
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
  measureFreshIdle(): void {
    if (this.freshIdle) clearTimeout(this.freshIdle);
    const no = this.host.analysisNo;
    const measure = () => {
      this.freshIdle = null;
      if (this.host.closed || no !== this.host.analysisNo || this.resurveying || this.hub.status.state !== "ready") return;
      if (this.compactDeclined !== null && this.compactDeclined === this.host.loadedFile?.path) return;
      const lead = this.hub.lead;
      if (!lead) {
        void this.hub.waitForView(FRESH_VIEW_WAIT_MS).then((came) => {
          if (came && !this.freshIdle && no === this.host.analysisNo) this.freshIdle = setTimeout(measure, FRESH_IDLE_MS).unref();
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
  async resurveyLines(): Promise<string[]> {
    const out: string[] = [];
    const path = this.host.loadedFile?.path;
    const relaid = path !== undefined ? this.newRules.get(path) : undefined;
    if (relaid && !relaid.told) {
      relaid.told = true;
      out.push(newRulesLine(relaid.info.arranged === true, relaid.path, relaid.metric));
    }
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
    if (this.compactToldNo === this.host.analysisNo || (lead && lead.capabilities.resurvey !== true)) return out;
    if (this.compactDeclined !== null && this.compactDeclined === this.host.loadedFile?.path) return out;
    const measured = this.measureFresh();
    if (!measured) return out;
    let timer: NodeJS.Timeout | null = null;
    await Promise.race([measured, new Promise<void>((resolve) => (timer = setTimeout(resolve, FRESH_WAIT_MS)))]);
    if (timer) clearTimeout(timer);
    const f = this.freshLand;
    const store = this.hub.modelStore;
    if (!f?.land || f.no !== this.host.analysisNo || !store) return out;
    this.compactToldNo = this.host.analysisNo;
    const shown = landOf(store.city);
    if (worthResurvey(shown, f.land)) out.push(compactLine(shown, f.land));
    return out;
  }
}
