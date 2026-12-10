/**
 * Way 2: the provider (AICB) the server starts itself, the export of the model file with its progress, a new
 * analysis by itself (`freshness.ts`) or on request, and the warnings an export gave. A part of its own because
 * way 1 (the agent exports) never runs it.
 */

import { rmSync } from "node:fs";
import { EXPORT_TOOL, type Model, type ModelStatus, type ServerMessage } from "@codecivitas/core";
import type { ViewHub } from "../hub.js";
import { MODEL_TOO_LARGE } from "../store.js";
import type { DueReason } from "../freshness.js";
import { statusWarnings } from "../freshness-look.js";
import type { ExportProgress, ModelProvider } from "@codecivitas/provider-aicb";
import { mtime } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/**
 * Way 2: the provider counted all its documents and still works (AICB on a large solution: 20 to 30 s for relations,
 * metrics and the file, without any notification). Said instead of a 100 % that stands still.
 */
export const FINISHING_TEXT = "finishing the analysis: relations, metrics and the model file";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type ExportRunnerHost = Pick<
  ServerHost,
  | "building"
  | "chronicle"
  | "closed"
  | "confirmAnalysis"
  | "exportDone"
  | "exportInclude"
  | "freshness"
  | "live"
  | "load"
  | "loadedFile"
  | "modelPathFor"
  | "notesToldNo"
  | "solution"
  | "startChanged"
  | "starts"
  | "tooLargeWithMemberEdges"
  | "trail"
  | "trailEnvFor"
  | "watch"
>;

export class ExportRunner {
  constructor(private readonly host: ExportRunnerHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  provider: Promise<ModelProvider> | null = null;
  /** The provider of way 2 writes the relations between members in the compact form; null: none started yet. */
  providerCompacts: boolean | null = null;
  exportRun: AbortController | null = null;
  /**
   * The export started last (way 2) and when: a model file of that path written after its start comes from it, so the
   * analysis it holds counts from that start (`analysisTime`). Kept after it ended.
   */
  private exportClock: { path: string; startedAt: number } | null = null;
  /** The solution the running export analyses (way 2). */
  exportSolution: string | null = null;
  /** The export of `open` runs while the model on disk is shown: the chronicle waits for its analysis. */
  openExport = false;
  /**
   * A new analysis asked for while one ran or while the city of the last one was built (`reanalyse`), with why: it
   * starts once that ends (`startWanted`). Any export started after the ask has what it was for, so a start clears it.
   */
  private wanted: DueReason | "user" | null = null;
  /** The warnings of the last export per model file: AICB says them only in the export's answer. */
  private readonly exportNotes = new Map<string, { revision?: string; warnings: string[] }>();

  /** The provider of way 2, started once (and again after it ended); its own footprint lines are not the agent's. */
  private startProvider(): Promise<ModelProvider> {
    if (this.provider) return this.provider;
    const since = Date.now();
    const solution = this.host.solution?.path;
    const started = this.options.modelProvider!({ env: solution ? this.host.trailEnvFor(solution) : {} });
    this.provider = started;
    void started.then(
      (p) => {
        this.host.trail?.ownTrack(p.footprints, since);
        this.providerCompacts = p.compactsMemberEdges === true;
        if (this.provider === started) this.host.live.providerReady(p);
        // The start check: AICB runs.
        if (this.host.starts.aicbFailed(null)) this.host.startChanged();
      },
      (e: unknown) => {
        // AICB could not start (not found, too old, no export tool): the start check offers to set it up.
        if (this.provider === started && this.host.starts.aicbFailed((e as Error)?.message ?? String(e))) this.host.startChanged();
      },
    );
    return started;
  }

  /**
   * The provider for a call outside the export: one whose process ended since its start (a crash, an update of AICB, or
   * closed) is replaced by a fresh one, as the export does, so the next call answers again.
   */
  async runningProvider(): Promise<ModelProvider> {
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

  /**
   * Way 2: has the provider write the model file. While no model is shown, the status carries the provider's progress
   * ("waiting", which the view shows as a running analysis); a model already on screen stays as it is until the new
   * file replaces it. A second `open` cancels the export of the first.
   */
  startExport(solution: string, modelPath: string, modelShown: boolean): void {
    this.exportRun?.abort();
    const run = new AbortController();
    this.exportRun = run;
    this.exportSolution = solution;
    this.wanted = null;
    const startedAt = Date.now();
    this.exportClock = { path: modelPath, startedAt };
    this.host.freshness?.started(startedAt);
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
    this.host.exportDone = this.runExport(run, solution, modelPath, modelShown, waiting);
  }

  /**
   * Way 2: lets a started provider free what it holds for a solution the server no longer shows.
   * In the background: it never holds up `open`, and never fails it.
   */
  closeProviderSession(solution: string): void {
    const started = this.provider;
    if (!started) return;
    void started.then((p) => (p.closed ? undefined : p.closeSession?.(solution))).catch(() => {});
  }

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
      const include = this.host.exportInclude();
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
      if (run.signal.aborted || this.host.closed) return this.exportEnded(run, "cancelled");
      const ms = Math.round(performance.now() - exportFrom);
      this.keepExportNotes(modelPath, result);
      // Decided before loading (a restart): the provider holds nothing yet, so it loads in the background.
      if (result.loaded === false) this.host.live.warmSoon();
      // Nothing changed since the provider's last export, whose file is as it was: the analysis shown is current.
      const shownNow = this.host.loadedFile?.path === modelPath && this.host.loadedFile.mtimeMs === mtime(modelPath);
      if (result.unchanged && shownNow) {
        this.options.log?.(`analysis unchanged (${ms} ms): the model shown is current`);
        return this.exportEnded(run, "unchanged");
      }
      this.options.log?.(exportLogLine(result, ms));
      // The watch would load the file on its next poll; loading now spares the wait. When the poll was first, it is
      // shown already (the same file at the same time).
      let shown = shownNow;
      if (!shown && this.host.watch?.path === modelPath) shown = await this.host.load(modelPath, this.host.solution?.dir ?? null);
      if (run.signal.aborted || this.host.closed) return this.exportEnded(run, "cancelled");
      // Too large to read with the relations between members: kept, and analysed again at once without them.
      if (!shown && include.some((p) => p === "memberEdges" || p === "memberEdgesCompact") && this.host.tooLargeWithMemberEdges(modelPath)) {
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
      this.host.chronicle?.analysing(false);
    }
    // An export that brought the model shown, or found it current, vouches for it (the start check).
    const path = this.exportClock?.path;
    if ((how === "shown" || how === "unchanged") && path) this.host.confirmAnalysis("export", path);
    // The freshness sends the status with it; without one, the start check is sent by itself.
    if (this.host.freshness) this.host.freshness.ended(how, message);
    else if (how === "shown" || how === "unchanged") this.host.startChanged();
    // A new analysis asked for while this one ran (layer rules written, a part switched on): it starts now.
    this.startWanted();
  }

  /**
   * Way 2: a new analysis now, because the code changed (`freshness.ts`) or the user asked for it. One at a time: while
   * one runs, or while the city of the last one is built, nothing is started beside it. The running one has every
   * change saved up to its start, but not a file the provider reads that was written after it (layer rules, the domain
   * map) nor a part switched on since, and the freshness follows the source files only: so the ask is kept
   * and one more analysis starts when the running one ends or its city is shown (`startWanted`); the window's button
   * too. Returns why it did not start now, or null when it started.
   */
  reanalyse(why: DueReason | "user"): string | null {
    const asked = this.ask(why);
    return asked.kind === "started" ? null : asked.message;
  }

  /** `reanalyse`, with what became of the ask: started, kept until the running analysis or the city is done, refused. */
  private ask(why: DueReason | "user"): { kind: "started" } | { kind: "queued"; after: "analysis" | "city"; message: string } | { kind: "refused"; code: "busy" | "no-provider"; message: string } {
    if (this.host.closed) return { kind: "refused", code: "busy", message: "The server is closing." };
    const solution = this.host.solution?.path;
    if (!this.options.modelProvider || !solution || this.host.watch?.path !== this.host.modelPathFor(solution)) {
      return { kind: "refused", code: "no-provider", message: `Only the agent can analyse this solution again: it calls ${EXPORT_TOOL} with its provider.` };
    }
    if (this.exportRun) {
      this.wanted = why;
      return { kind: "queued", after: "analysis", message: "An analysis runs already; the solution is analysed again when it ends." };
    }
    if (this.host.building || this.hub.status.state === "loading") {
      this.wanted = why;
      return { kind: "queued", after: "city", message: "The city is still being built from the last analysis; the solution is analysed again once it is shown." };
    }
    this.options.log?.(`analysing again (${whyText(why)})`);
    this.startExport(solution, this.host.modelPathFor(solution), this.hub.modelStore !== null);
    return { kind: "started" };
  }

  /**
   * Starts the analysis asked for while one ran or a city was built (`reanalyse`), if one was: called when
   * an export ends and when a city was built. Still busy then (the city of the export that ended is built): kept again.
   */
  startWanted(): void {
    const why = this.wanted;
    if (why === null) return;
    this.wanted = null;
    if (this.host.closed) return;
    this.options.log?.(`a new analysis was asked for meanwhile (${whyText(why)})`);
    this.reanalyse(why);
  }

  /**
   * When the analysis of a model file was made: the start of this server's export when the file was written after it
   * (way 2; changes saved while it ran may be missing, so they count as newer), else the model's `analyzedAt` (whole
   * seconds, so rounded down), else the time of the file.
   */
  analysisTime(path: string, fileTime: number, model: Model): number {
    const clock = this.exportClock;
    if (clock && clock.path === path && fileTime >= clock.startedAt) return clock.startedAt;
    const at = Date.parse(model.source.analyzedAt ?? "");
    return Number.isFinite(at) && at <= fileTime + 60_000 ? at : fileTime;
  }

  /** Way 2 for this model file: the server analyses its solution again by itself. */
  analysesItself(path: string): boolean {
    return this.options.modelProvider !== undefined && this.host.solution !== null && path === this.host.modelPathFor(this.host.solution.path);
  }

  /**
   * The window's "Analyse again" (`reanalyze`): started (the status says so), kept while one runs or a city is built
   * (`reanalyze.queued`), or refused.
   */
  reanalyzeRequest(requestId: string | undefined, reply: (m: ServerMessage) => void): void {
    const asked = this.ask("user");
    const id = requestId !== undefined ? { requestId } : {};
    if (asked.kind === "queued") reply({ type: "reanalyze.queued", ...id, after: asked.after, message: asked.message });
    else if (asked.kind === "refused") reply({ type: "error", ...id, code: asked.code, message: asked.message });
  }
  /** The warnings of an export, kept for its model file; an `unchanged` answer without any keeps the ones before. */
  private keepExportNotes(modelPath: string, result: { warnings: string[]; revision?: string; unchanged?: true }): void {
    const warnings = (result.warnings ?? []).filter((w) => typeof w === "string" && w !== "").slice(0, 50).map((w) => w.slice(0, 2000));
    if (warnings.length === 0) {
      if (!result.unchanged) this.exportNotes.delete(modelPath);
    } else this.exportNotes.set(modelPath, { ...(result.revision ? { revision: result.revision } : {}), warnings });
    // The watch may have loaded the file before the call answered: the status says the notes now.
    const store = this.hub.modelStore;
    if (!store || this.host.loadedFile?.path !== modelPath || this.hub.status.state !== "ready") return;
    const now = statusWarnings(this.modelNotes(store.model, modelPath));
    if (JSON.stringify(now) === JSON.stringify(this.hub.status.warnings ?? [])) return;
    const status: ModelStatus = { ...this.hub.status };
    if (now.length > 0) status.warnings = now;
    else delete status.warnings;
    this.host.notesToldNo = -1;
    this.hub.setStatus(status);
  }

  /** The notes on an analysis: what its export warned of (part warnings, such as a filter's side file), then its own. */
  modelNotes(model: Model, path: string | undefined): string[] {
    const kept = path ? this.exportNotes.get(path) : undefined;
    const own = model.warnings ?? [];
    if (!kept || (kept.revision !== undefined && model.source.revision !== undefined && kept.revision !== model.source.revision)) return own;
    return [...new Set([...kept.warnings, ...own])];
  }
}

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

/** Why a new analysis starts, for the log. */
function whyText(why: DueReason | "user"): string {
  return why === "commit" ? "after a commit" : why === "quiet" ? "the code changed, then a quiet time" : why === "waited" ? "the code keeps changing" : "asked for in the window";
}

/** "Analyzing documents: 3 / 20" as the provider says it, else a plain statement. */
function progressText(p: ExportProgress): string {
  return p.message?.trim() || "analysing the solution";
}

/** 0..1 when the provider names a total, else unknown (the view then shows no percentage). */
function progressShare(p: ExportProgress): number | undefined {
  return p.total !== undefined && p.total > 0 ? Math.min(1, Math.max(0, p.progress / p.total)) : undefined;
}
