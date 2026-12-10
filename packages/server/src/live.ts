/**
 * The provider's runtime calls in the server (way 2): diagnostics after a save, the
 * explanation of a symbol, the changed places of the branch ordered by risk, the callers of a symbol and the
 * check of a proposal. The provider calls (`provider-aicb`), core reads the answers onto the model
 * (`live-answers.ts`) and holds what goes to the windows (`live.ts`).
 *
 * Decisions:
 *
 * - **Only on way 2**, and only the calls the started provider lists. Way 1 has no provider of its own: the window then
 *   offers none of them (the agent has its own tools).
 * - **One call at a time, after the analysis.** A call waits for a running export and for the call before it (shown as
 *   waiting); the export never waits for a call. Every call can be cancelled, while waiting too.
 * - **Warm-up**: a restart whose export AICB answers without loading (`loaded: false`) leaves the
 *   session empty, and the first question would wait for the load (AICB itself: about 45 s). So the session is loaded in
 *   the background `WARMUP_DELAY_MS` after such an export, once the city is there. Nothing waits for it here: a call
 *   that comes meanwhile is sent and AICB answers it after the load; the window says that AICB loads the solution first.
 * - **Diagnostics after a save** start `LIVE_DEBOUNCE_MS` after the last change of a source file. A save while a call
 *   runs marks its answer outdated and starts another one; an answer of an older state is never shown as current.
 * - **The user can turn that off**, per solution: a save then only marks the answer outdated, and
 *   "compile now" still asks. Turned on again, a save that was missed is compiled.
 * - **Everything else only on request.** A review, an explanation, the callers and a check cost seconds to minutes.
 * - **Nothing is written.** Source files are read inside the solution directory only (for the change set of a check);
 *   Git is only read (`review-git.ts`).
 */

import { realpathSync } from "node:fs";
import {
  changedSymbols,
  diagnosticsOnModel,
  liveBuildings,
  LIVE_EVALUATIONS_MAX,
  LIVE_USAGES_MAX,
  liveBuildFailures,
  orderReview,
  overlayLine,
  parseUnifiedDiff,
  PlaceIndex,
  plainLine,
  proposalChangeSet,
  readChangeSetAnswer,
  readReviewAnswer,
  readUsagesAnswer,
  reviewRequestFor,
  REVIEW_BATCH,
  REVIEW_ROWS_MAX,
  callersTour,
  SymbolNames,
  EXPLAIN_VIEW_BYTES,
  type CityPackage,
  type DiagnosticsOnModel,
  type FileChange,
  type FileHunks,
  type LiveAicbInfo,
  type LiveAnswerInfo,
  type LiveCallKind,
  type LiveDiagnosticsAnswer,
  type LiveDiagnosticsInfo,
  type LiveEvaluation,
  type LiveInfo,
  type LiveReviewInfo,
  type LiveRun,
  type LiveUsages,
  type Member,
  type Model,
  type ReviewEntry,
  type ReviewRow,
  type ServerMessage,
  type Tour,
} from "@codecivitas/core";
import type { ModelProvider } from "@codecivitas/provider-aicb";
import { readInside } from "./inside.js";
import { reviewDiff, ReviewGitError, type ReviewScope } from "./review-git.js";
import type { StoredProposal } from "./proposals.js";

/** Diagnostics start this long after the last change of a source file. */
export const LIVE_DEBOUNCE_MS = 1000;
/** The warm-up starts this long after the export: the window draws the city first. */
export const WARMUP_DELAY_MS = 3000;
/** A file of a change set larger than this is not read. */
const FILE_BYTES = 4 * 1024 * 1024;

export interface LiveStore {
  readonly model: Model;
  readonly city: CityPackage;
  readonly nodeOf: ReadonlyMap<string, number>;
  readonly solutionDir: string | null;
  label(id: string): string;
}

export interface LiveHost {
  /** Way 2: the started provider; null on way 1. */
  provider: (() => Promise<ModelProvider>) | null;
  /** The solution open now, or null. */
  solution(): string | null;
  store(): LiveStore | null;
  /** Resolves when the export running now ends; null when none runs. */
  exportRunning(): Promise<void> | null;
  /** Source files changed since the analysis shown (relative to the solution directory). */
  changedSinceAnalysis(): string[];
  proposal(id: number): StoredProposal | undefined;
  /** The Git binary, or false. */
  git: string | false;
  publish(info: LiveInfo | null): void;
  startTour(tour: Tour): void;
  /** The user's switch "diagnostics after a save" of the solution open; absent: kept in this process, on. */
  afterSave?: { read(): boolean; write(on: boolean): void };
  /** The review changed: the list of built-in tours is made again. */
  reviewChanged(): void;
  log?: (line: string) => void;
  debounceMs?: number;
  /** The warm-up after an export that did not load the solution; false: none. Default `WARMUP_DELAY_MS`. */
  warmUpDelayMs?: number | false;
  now?: () => number;
}

type Reply = (m: ServerMessage) => void;
interface Running {
  run: LiveRun;
  abort: AbortController;
}

class LiveError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** For the window's own words (`not-found`): the name asked and AICB's nearest suggestion. */
    readonly about?: { name: string; nearest?: string },
  ) {
    super(message);
  }
}

const TOOL_OF: Record<LiveCallKind, string> = { diagnostics: "get_diagnostics", explain: "explain_symbol", review: "review_context", usages: "find_usages", evaluate: "evaluate_change_set" };
const fail = (e: unknown): { code: string; message: string; name?: string; nearest?: string } => ({
  code: (e as { code?: string }).code ?? "failed",
  message: (e as Error).message,
  ...(e instanceof LiveError && e.about ? { name: e.about.name, ...(e.about.nearest ? { nearest: e.about.nearest } : {}) } : {}),
});

/** Per model: the names and places, built once. */
const namesCache = new WeakMap<Model, SymbolNames>();
const notFound = (value: unknown): boolean => (value as { resolvedKind?: unknown } | null)?.resolvedKind === "not_found";

export function namesOf(model: Model): SymbolNames {
  let n = namesCache.get(model);
  if (!n) namesCache.set(model, (n = new SymbolNames(model)));
  return n;
}

export class LiveCalls {
  private calls: LiveCallKind[] = [];
  private compileCheck = false;
  /** The provider runs in AICB's shared mode (`processInfo.shared`), with the shared server's process ID when known. */
  private aicb: LiveAicbInfo | null = null;
  private solution: string | null = null;
  private diagnostics: LiveDiagnosticsInfo | null = null;
  /** The last diagnostics answer as read, to lay it onto a new analysis again. */
  private lastAnswer: LiveDiagnosticsAnswer | null = null;
  private review: LiveReviewInfo | null = null;
  private reviewModel: string | null = null;
  private evaluations = new Map<number, LiveEvaluation>();
  private usages: LiveUsages[] = [];
  private readonly running = new Map<LiveCallKind, Running>();
  private chain: Promise<void> = Promise.resolve();
  /** Counts the changes of source files; a call that saw an older count answers for an older state. */
  private saves = 0;
  private seen = new Map<string, number>();
  private watchSince: number;
  private timer: NodeJS.Timeout | null = null;
  /** The switch without a host that keeps it. */
  private afterSaveHere = true;
  /** A save that no compile has seen. */
  private unchecked = false;
  private warmTimer: NodeJS.Timeout | null = null;
  /** The warm-up under way. */
  private warming: { startedAt: number } | null = null;
  private published = "";
  private closed = false;

  constructor(private readonly host: LiveHost) {
    this.watchSince = this.now();
  }

  private now(): number {
    return this.host.now?.() ?? Date.now();
  }

  /** Another solution (or none): everything of the one before goes. */
  reset(solution: string | null): void {
    if (solution === this.solution) return;
    for (const r of this.running.values()) r.abort.abort();
    this.running.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.warmTimer = null;
    this.warming = null;
    this.solution = solution;
    this.diagnostics = null;
    this.lastAnswer = null;
    this.review = null;
    this.evaluations.clear();
    this.usages = [];
    this.seen.clear();
    this.saves = 0;
    this.unchecked = false;
    this.afterSaveHere = true;
    this.watchSince = this.now();
    this.publish();
    this.host.reviewChanged();
  }

  /** The provider of way 2 started: which calls it can make. */
  providerReady(p: ModelProvider): void {
    const listed = p.runtimeCalls ?? [];
    this.calls = (Object.keys(TOOL_OF) as LiveCallKind[]).filter((k) => (listed as readonly string[]).includes(TOOL_OF[k]));
    this.compileCheck = p.compilesChanges === true;
    // A provider started anew (after AICB's shared server ended) may run alone or with another server: read each time.
    const behind = p.processInfo;
    const pid = behind?.pid;
    this.aicb = behind?.shared === true ? { shared: true, ...(Number.isSafeInteger(pid) && pid! > 0 ? { pid: pid! } : {}) } : null;
    this.publish();
  }

  /** What the windows get; null without an open solution. */
  info(): LiveInfo | null {
    if (this.solution === null) return null;
    const way = this.host.provider ? "provider" : "agent";
    const out: LiveInfo = {
      way,
      calls: way === "provider" ? [...this.calls] : [],
      running: [...this.running.values()].map((r) => ({ ...r.run })),
      evaluations: [...this.evaluations.values()],
      usages: [...this.usages],
    };
    if (this.compileCheck) out.compileCheck = true;
    if (way === "provider" && this.calls.includes("diagnostics")) out.afterSave = this.compilesAfterSave();
    if (this.warming) out.warming = { ...this.warming };
    if (this.diagnostics) out.diagnostics = this.diagnostics;
    if (this.review) out.review = this.review;
    if (way === "provider" && this.aicb) out.aicb = { ...this.aicb };
    return out;
  }

  get reviewInfo(): LiveReviewInfo | null {
    return this.review;
  }

  can(kind: LiveCallKind): boolean {
    return this.host.provider !== null && this.solution !== null && this.calls.includes(kind);
  }

  private publish(): void {
    if (this.closed) return;
    const info = this.info();
    const json = JSON.stringify(info);
    if (json === this.published) return;
    this.published = json;
    this.host.publish(info);
  }

  // --- the warm-up -----------------------------------------------------------------------------------------------

  /** After an export: loads the solution in the background, when the provider does not hold it (way 2). */
  warmSoon(): void {
    const delay = this.host.warmUpDelayMs ?? WARMUP_DELAY_MS;
    if (this.closed || delay === false || !this.host.provider || this.solution === null || this.warming) return;
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.warmTimer = setTimeout(() => {
      this.warmTimer = null;
      void this.warm().catch((e: unknown) => this.host.log?.(`warm-up failed: ${(e as Error).message}`));
    }, delay);
    this.warmTimer.unref?.();
  }

  private async warm(): Promise<void> {
    const solution = this.solution;
    if (this.closed || !this.host.provider || !solution || this.warming) return;
    const provider = await this.host.provider();
    if (this.closed || this.solution !== solution || this.warming || !provider.warmUp || provider.holds?.(solution) !== false) return;
    const warming = { startedAt: this.now() };
    this.warming = warming;
    this.publish();
    let held = false;
    try {
      held = await provider.warmUp(solution);
    } finally {
      if (this.warming === warming) {
        this.warming = null;
        // The calls that waited for the load run now.
        if (held) for (const r of this.running.values()) delete r.run.loads;
        this.publish();
      }
    }
    this.host.log?.(`warm-up ${held ? "done: the analysis provider holds the solution" : "did not load the solution"} after ${((this.now() - warming.startedAt) / 1000).toFixed(1)} s`);
  }

  // --- the source watch ------------------------------------------------------------------------------------------

  /**
   * The changed source files as the watch knows them (`SourceTracker.changes`). A new or newer change since the watch
   * began (or one that went) is a save: what was answered before is outdated, and the diagnostics run again.
   */
  sources(changes: Iterable<{ path: string; at?: number | null }>): void {
    if (this.closed || this.solution === null) return;
    const now = new Map<string, number>();
    for (const c of changes) if (/\.(cs|csproj|props|targets|razor|cshtml)$/i.test(c.path)) now.set(c.path, c.at ?? 0);
    let saved = false;
    for (const [path, at] of now) {
      const was = this.seen.get(path);
      if (was === undefined ? at > this.watchSince - 1000 : at !== was) saved = true;
    }
    for (const path of this.seen.keys()) if (!now.has(path) && this.saves > 0) saved = true;
    this.seen = now;
    if (!saved) return;
    this.saves++;
    this.unchecked = true;
    let changed = false;
    if (this.diagnostics && !this.diagnostics.outdated) {
      this.diagnostics = { ...this.diagnostics, outdated: true };
      changed = true;
    }
    if (this.markOld()) changed = true;
    if (changed) this.publish();
    this.schedule();
  }

  /** A review and the checks answer for the code as it was: marked so. */
  private markOld(): boolean {
    const review = this.markReviewOld();
    return this.markChecksOld() || review;
  }

  private markReviewOld(): boolean {
    if (!this.review || this.review.outdated) return false;
    this.review = { ...this.review, outdated: true };
    this.host.reviewChanged();
    return true;
  }

  private markChecksOld(): boolean {
    let changed = false;
    for (const [id, e] of this.evaluations) {
      if (e.outdated) continue;
      this.evaluations.set(id, { ...e, outdated: true });
      changed = true;
    }
    return changed;
  }

  private compilesAfterSave(): boolean {
    return this.host.afterSave?.read() ?? this.afterSaveHere;
  }

  /** The user's switch. Off: a waiting compile is dropped; on: a save that was missed is compiled. */
  setAfterSave(on: boolean): void {
    if (this.host.afterSave) this.host.afterSave.write(on);
    else this.afterSaveHere = on;
    if (!on && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (on && this.unchecked) this.schedule();
    this.publish();
  }

  private schedule(): void {
    if (!this.can("diagnostics") || !this.compilesAfterSave()) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      // One runs already: it ends, sees the newer save and starts the next.
      // A failure is published and logged inside; without this catch it ended the whole server (unhandled rejection).
      if (!this.running.has("diagnostics")) void this.runDiagnostics("save").catch(() => {});
    }, this.host.debounceMs ?? LIVE_DEBOUNCE_MS);
    this.timer.unref?.();
  }

  /** A new analysis (or the same one laid out again): answers are laid onto it. */
  modelShown(newAnalysis: boolean): void {
    const store = this.host.store();
    if (!store) return;
    if (this.diagnostics && this.lastAnswer) this.diagnostics = { ...this.diagnostics, ...this.placeDiagnostics(this.lastAnswer, store) };
    // A check answers for the code and the model it was made on: a new analysis makes it outdated in any case. A review
    // of the same revision still names the same changed places.
    if (newAnalysis) {
      this.markChecksOld();
      if (this.reviewModel !== (store.model.source.revision ?? "")) this.markReviewOld();
    }
    this.publish();
  }

  /** Another model is shown than the one a call took its names from (a new analysis came while it waited or ran). */
  private modelChanged(store: LiveStore): boolean {
    return this.host.store()?.model !== store.model;
  }

  // --- running a call --------------------------------------------------------------------------------------------

  /** The provider, checked for the call. */
  private async providerFor(kind: LiveCallKind, r: Running): Promise<{ provider: ModelProvider; solution: string; store: LiveStore }> {
    if (!this.host.provider) throw new LiveError("no-provider", "Only a CodeCivitas that analyses the solution itself can ask the provider this.");
    const solution = this.solution;
    if (!solution) throw new LiveError("no-solution", "No solution is open.");
    const provider = await this.host.provider();
    this.providerReady(provider);
    if (!this.calls.includes(kind)) throw new LiveError("no-tool", `This analysis provider cannot do this (it lacks ${TOOL_OF[kind]}). Update AICB: dotnet tool update -g aicb-roslyn-mcp`);
    const store = this.host.store();
    if (!store) throw new LiveError("no-model", "No model is shown yet.");
    // The provider loads the solution first: the window says so instead of a bare wait.
    if (provider.holds?.(solution) === false) this.progress(r, { loads: true });
    return { provider, solution, store };
  }

  /** Starts a call of a kind; one of the kind that runs already is cancelled first. */
  private begin(kind: LiveCallKind, label?: string): Running {
    this.running.get(kind)?.abort.abort();
    const r: Running = { run: { kind, startedAt: this.now(), ...(label ? { label } : {}) }, abort: new AbortController() };
    this.running.set(kind, r);
    this.publish();
    return r;
  }

  private end(r: Running): void {
    if (this.running.get(r.run.kind) === r) this.running.delete(r.run.kind);
    this.publish();
  }

  private progress(r: Running, patch: Partial<LiveRun>): void {
    Object.assign(r.run, patch);
    this.publish();
  }

  /** Runs `fn` alone among the calls and after a running export. Rejects at once when cancelled. */
  private async exclusive<T>(r: Running, fn: () => Promise<T>): Promise<T> {
    const before = this.chain;
    let release!: () => void;
    const mine = new Promise<void>((done) => (release = done));
    this.chain = before.then(() => mine);
    const signal = r.abort.signal;
    const aborted = new Promise<never>((_, reject) => {
      const stop = () => reject(new LiveError("cancelled", "Cancelled."));
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    });
    aborted.catch(() => {});
    try {
      if (this.running.size > 1 || this.host.exportRunning()) this.progress(r, { waiting: true });
      await Promise.race([before, aborted]);
      for (let e = this.host.exportRunning(); e; e = this.host.exportRunning()) {
        this.progress(r, { waiting: true });
        await Promise.race([e, aborted]);
      }
      if (signal.aborted) throw new LiveError("cancelled", "Cancelled.");
      if (r.run.waiting) {
        delete r.run.waiting;
        this.publish();
      }
      return await Promise.race([fn(), aborted]);
    } finally {
      release();
    }
  }

  cancel(kind: LiveCallKind): void {
    const r = this.running.get(kind);
    if (!r) return;
    r.abort.abort();
    this.running.delete(kind);
    this.publish();
  }

  /** A `live.*` request of a window. */
  handle(message: { type: string; requestId: string; id?: string; scope?: string; proposal?: number; kind?: string; on?: boolean }, reply: Reply): void {
    const answer = (a: LiveAnswerInfo) => reply({ type: "live.answer", requestId: message.requestId, answer: a });
    const run = (what: LiveCallKind, p: Promise<LiveAnswerInfo>) =>
      void p.then(answer, (e: unknown) => answer({ kind: "failed", what, ...fail(e) }));
    switch (message.type) {
      case "live.explain":
        return run("explain", this.explain(String(message.id ?? "")));
      case "live.usages":
        return run("usages", this.findUsages(String(message.id ?? "")));
      case "live.review":
        return run("review", this.runReview(message.scope === "uncommitted" ? "uncommitted" : "branch"));
      case "live.evaluate":
        return run("evaluate", this.evaluate(Number(message.proposal)));
      case "live.diagnostics":
        return run("diagnostics", this.runDiagnostics("asked"));
      case "live.afterSave":
        if (this.solution === null || typeof message.on !== "boolean") return;
        try {
          this.setAfterSave(message.on);
        } catch (e) {
          reply({ type: "error", requestId: message.requestId, code: "failed", message: `The setting could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).` });
        }
        return;
      case "live.cancel":
        this.cancel(message.kind as LiveCallKind);
        return;
    }
  }

  // --- diagnostics ------------------------------------------------------------------------------------------------

  private placeDiagnostics(answer: LiveDiagnosticsAnswer, store: LiveStore): Partial<LiveDiagnosticsInfo> {
    const model = store.model;
    const onModel: DiagnosticsOnModel = diagnosticsOnModel(answer, model, { ...(store.solutionDir ? { solutionDir: store.solutionDir } : {}), changedFiles: this.host.changedSinceAnalysis() });
    const names = new Map((model.members ?? []).map((m) => [m.id, m.name] as const));
    const city = store.city;
    const buildingOf = (typeId: string) => {
      const node = store.nodeOf.get(typeId);
      return node === undefined ? null : city.strings[city.idRef[node]!]!;
    };
    const { byBuilding, unplaced } = liveBuildings({ onModel, answer, buildingOf, memberName: (id) => names.get(id) ?? null });
    return { counts: onModel.counts, complete: onModel.complete, byBuilding, unplaced };
  }

  private async runDiagnostics(after: "save" | "asked"): Promise<LiveAnswerInfo> {
    if (after === "save" && !this.can("diagnostics")) return { kind: "done", what: "diagnostics" };
    const r = this.begin("diagnostics");
    const saved = this.saves;
    const at = this.now();
    try {
      const { provider, solution } = await this.providerFor("diagnostics", r);
      const result = await this.exclusive(r, () => provider.diagnostics!(solution, { signal: r.abort.signal }));
      const store = this.host.store();
      if (this.solution !== solution || !store) return { kind: "done", what: "diagnostics" };
      const a = result.answer;
      this.lastAnswer = a;
      const info: LiveDiagnosticsInfo = { state: "ready", at, ms: result.ms.refresh + result.ms.diagnostics, after, byBuilding: {}, unplaced: 0, ...this.placeDiagnostics(a, store) };
      if (a.verdict) info.verdict = a.verdict;
      if (a.reliable !== undefined) info.reliable = a.reliable;
      if (a.truncated) info.truncated = true;
      if (a.incompleteProjects.length > 0) info.incompleteProjects = a.incompleteProjects.slice(0, 50);
      if (a.staleRestore) info.staleRestore = { ...(a.staleRestore.note ? { note: a.staleRestore.note.slice(0, 500) } : {}), projects: a.staleRestore.projects.slice(0, 20).map((p) => p.project) };
      if (a.buildFailures) info.buildFailures = liveBuildFailures(a.buildFailures);
      if (saved !== this.saves) info.outdated = true;
      else this.unchecked = false;
      this.diagnostics = info;
      this.host.log?.(`live diagnostics: ${a.counts.errors} errors, ${a.counts.warnings} warnings${info.complete ? "" : " (incomplete)"}${info.buildFailures ? `, design-time build failures in ${info.buildFailures.projects.join(", ") || "?"}` : ""} in ${info.ms} ms`);
      return { kind: "done", what: "diagnostics" };
    } catch (e) {
      const f = fail(e);
      if (f.code !== "cancelled") {
        this.diagnostics = { state: "failed", at, after, byBuilding: {}, unplaced: 0, message: f.message.slice(0, 500) };
        this.lastAnswer = null;
        this.host.log?.(`live diagnostics failed: ${f.message}`);
      }
      throw e;
    } finally {
      this.end(r);
      if (!r.abort.signal.aborted && saved !== this.saves) this.schedule();
    }
  }

  // --- explain ----------------------------------------------------------------------------------------------------

  private async explain(id: string): Promise<LiveAnswerInfo> {
    const store0 = this.host.store();
    const r = this.begin("explain", store0?.label(id));
    try {
      const { provider, solution, store } = await this.providerFor("explain", r);
      const ask = namesOf(store.model).askName(id);
      if (!ask) throw new LiveError("no-name", "The analysis provider cannot be asked for this symbol by name (compiler-made code).");
      const result = await this.exclusive(r, () => provider.explainSymbol!(solution, ask.name, { signal: r.abort.signal, maxBytes: EXPLAIN_VIEW_BYTES }));
      return {
        kind: "explain",
        id,
        name: ask.name,
        markdown: result.markdown,
        clipped: result.clipped,
        ms: result.ms,
        ...(ask.union ? { union: ask.union, covers: ask.covers.length } : {}),
      };
    } finally {
      this.end(r);
    }
  }

  // --- callers -----------------------------------------------------------------------------------------------------

  private async findUsages(id: string): Promise<LiveAnswerInfo> {
    const store0 = this.host.store();
    const r = this.begin("usages", store0?.label(id));
    try {
      const { provider, solution, store } = await this.providerFor("usages", r);
      const names = namesOf(store.model);
      let ask = names.askName(id, { signatures: provider.selectsOverloads === true, declarations: provider.selectsDeclarations === true });
      if (!ask) throw new LiveError("no-name", "The analysis provider cannot be asked for this symbol by name (compiler-made code).");
      const usagesOf = (name: string) => this.exclusive(r, () => provider.findUsages!(solution, name, { signal: r.abort.signal }));
      let answer = await usagesOf(ask.name);
      // A parameter list the code no longer spells (the analysis is older): all overloads, as before.
      if (ask.signature && notFound(answer.value)) {
        ask = names.askName(id, { declarations: provider.selectsDeclarations === true })!;
        answer = await usagesOf(ask.name);
      }
      // A new analysis was shown while the call waited or ran: names, places and IDs below are of the old one.
      if (this.modelChanged(store)) throw new LiveError("outdated", "A new analysis was shown while the analysis provider answered: ask again.");
      const index = new PlaceIndex(store.model, store.solutionDir ? { solutionDir: store.solutionDir } : {});
      const read = readUsagesAnswer(answer.value, names, index);
      if (!read) throw new LiveError("call-failed", "The answer of find_usages could not be read.");
      // A name AICB does not know (still, by the plain name too) has no users to count: never "nobody uses it".
      if (!read.found) {
        const about = { name: plainLine(ask.name, 160), ...(read.nearest ? { nearest: plainLine(read.nearest, 160) } : {}) };
        const nearest = about.nearest ? ` (the nearest it knows: ${about.nearest})` : "";
        throw new LiveError("not-found", `The analysis provider does not know ${about.name}${nearest}, so it cannot say who uses it. A new analysis may help.`, about);
      }
      const member = names.members.byId.get(id);
      const typeId = member ? member.type : id;
      const label = (t: string, m?: string) => {
        const mm = m ? names.members.byId.get(m) : undefined;
        return mm ? `${store.label(t)}.${memberName(names.typeById.get(t)?.name, mm)}` : store.label(t);
      };
      const callers: { typeId: string; memberId?: string; label: string }[] = [];
      const seen = new Set<string>();
      for (const u of read.users) {
        if (!u.typeId || !store.nodeOf.has(u.typeId) || u.memberId === id) continue;
        const key = u.memberId ?? u.typeId;
        if (seen.has(key)) continue;
        seen.add(key);
        callers.push({ typeId: u.typeId, ...(u.memberId ? { memberId: u.memberId } : {}), label: label(u.typeId, u.memberId) });
      }
      const ambiguous = new Set(read.typeIds.length > 0 ? read.typeIds : read.memberIds.map((m) => names.members.byId.get(m)?.type)).size > 1;
      const name = label(typeId, member ? id : undefined);
      const tour = callers.length > 0 ? callersTour({ typeId, ...(member ? { memberId: id } : {}), label: name, callers, total: read.total, truncated: read.truncated, ambiguous }) : null;
      this.usages = [{ typeId, ...(member ? { memberId: id } : {}), at: this.now(), total: read.total, shown: callers.length, ...(ambiguous ? { ambiguous: true as const } : {}) }, ...this.usages.filter((u) => (u.memberId ?? u.typeId) !== id)].slice(0, LIVE_USAGES_MAX);
      if (tour && !r.abort.signal.aborted) this.host.startTour(tour);
      return { kind: "usages", id, name, total: read.total, shown: callers.length, truncated: read.truncated, ...(ambiguous ? { ambiguous: true as const } : {}), tour: tour !== null };
    } finally {
      this.end(r);
    }
  }

  // --- review ------------------------------------------------------------------------------------------------------

  /** The review on request (a window, or the agent's `codecivitas_tour start builtin:changed-by-risk`). */
  async runReview(scope: ReviewScope): Promise<LiveAnswerInfo> {
    if (this.running.has("review")) return { kind: "done", what: "review", message: "running" };
    const r = this.begin("review");
    const saved = this.saves;
    const at = this.now();
    try {
      const { provider, solution, store } = await this.providerFor("review", r);
      if (this.host.git === false) throw new LiveError("no-git", "Git is turned off: there is nothing to compare with.");
      const dir = store.solutionDir;
      if (!dir) throw new LiveError("no-source", "The solution folder is not known: there is nothing to compare with.");
      let diff;
      try {
        diff = await reviewDiff(this.host.git, dir, scope);
      } catch (e) {
        if (e instanceof ReviewGitError) throw new LiveError("git", e.message);
        throw e;
      }
      const { review, ids } = this.changedOf(store, diff);
      review.at = at;
      if (diff.truncated) review.message = "The diff is very large: only its first part was read.";
      const names = namesOf(store.model);
      const asking = { signatures: provider.selectsOverloads === true, declarations: provider.selectsDeclarations === true };
      const request = reviewRequestFor(names, ids, REVIEW_ROWS_MAX, asking);
      // Type rows asked for one declaration among namesakes: their tests are only those referring to it.
      for (const row of review.rows) if (!row.memberId && names.askName(row.typeId, asking)?.declaration) row.testsOfDeclaration = true;
      review.cut = request.cut.length;
      const places = new Map(review.rows.map((row) => [row.memberId ?? row.typeId, row] as const));
      const done = new Set<string>();
      const batches: string[][] = [];
      for (let k = 0; k < request.names.length; k += REVIEW_BATCH) batches.push(request.names.slice(k, k + REVIEW_BATCH));
      this.progress(r, { done: 0, total: request.names.length });
      let cancelled = false;
      // A parameter list the code no longer spells is asked again by the plain name, in a later batch.
      const plain = new Set<string>();
      for (const batch of batches) {
        let answer;
        try {
          answer = await this.exclusive(r, () => provider.reviewContext!(solution, batch, { signal: r.abort.signal }));
        } catch (e) {
          if (fail(e).code === "cancelled" && done.size > 0) {
            cancelled = true;
            break;
          }
          throw e;
        }
        const entries = readReviewAnswer(answer.value, names, asking);
        if (!entries) throw new LiveError("call-failed", "The answer of review_context could not be read.");
        for (const name of batch) {
          const asked = request.idsByName[name]!;
          const entry = entries.find((e) => e.symbol === name) ?? entries.find((e) => asked.some((id) => e.memberIds.includes(id) || e.typeIds.includes(id)));
          const missed = !entry || entry.resolvedKind === "not_found";
          for (const id of asked) {
            const row = places.get(id);
            if (!row) continue;
            const fallback = missed && !plain.has(name) && name.includes("(") ? names.askName(id, { declarations: asking.declarations }) : null;
            if (fallback) {
              // Not done yet: only the answer to the plain name answers the row (a cancel before it leaves it unanswered).
              let list = request.idsByName[fallback.name];
              if (!list || !plain.has(fallback.name)) {
                plain.add(fallback.name);
                list = request.idsByName[fallback.name] = [];
                const last = batches[batches.length - 1]!;
                if (last !== batch && last.length < REVIEW_BATCH && last.every((n) => plain.has(n))) last.push(fallback.name);
                else batches.push([fallback.name]);
              }
              list.push(id);
              continue;
            }
            done.add(id);
            if (missed) row.notAnswered = true;
            else {
              delete row.notAnswered;
              applyEntry(row, entry!, store);
            }
          }
        }
        this.progress(r, { done: Math.min(request.names.length, (r.run.done ?? 0) + batch.length) });
      }
      // Rows not asked about (cut, not askable, cancelled) are named but not answered.
      for (const row of review.rows) if (!done.has(row.memberId ?? row.typeId)) row.notAnswered = true;
      if (cancelled) review.partial = true;
      review.rows = orderReview(review.rows).slice(0, REVIEW_ROWS_MAX);
      // A save, or a new analysis shown while it ran (the rows name places of the model it started with).
      if (saved !== this.saves || this.modelChanged(store)) review.outdated = true;
      if (this.solution !== solution) return { kind: "done", what: "review" };
      this.review = review;
      this.reviewModel = store.model.source.revision ?? "";
      this.host.reviewChanged();
      this.host.log?.(`review of ${review.rows.length} changed places in ${this.now() - at} ms`);
      return { kind: "done", what: "review", ...(review.rows.length === 0 ? { message: "nothing" } : {}) };
    } catch (e) {
      const f = fail(e);
      if (f.code !== "cancelled") {
        this.review = { state: "failed", at, rows: [], changed: { members: 0, types: 0, testMembers: 0, files: 0, unplacedFiles: 0, outsideLines: 0 }, cut: 0, message: f.message.slice(0, 500) };
        this.host.reviewChanged();
      }
      throw e;
    } finally {
      this.end(r);
    }
  }

  /** The changed members and types of the model, as rows to ask about (test code and generated code apart). */
  private changedOf(store: LiveStore, diff: Awaited<ReturnType<typeof reviewDiff>>): { review: LiveReviewInfo; ids: string[] } {
    const model = store.model;
    const parsed = parseUnifiedDiff(diff.text);
    const hunks: FileHunks[] = parsed.files.filter((f) => /\.cs$/i.test(f.path));
    const members = new Map((model.members ?? []).map((m) => [m.id, m] as const));
    const types = new Map(model.types.map((t) => [t.id, t] as const));
    const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
    // A file Git does not track yet: all of it is new.
    for (const path of diff.untracked) hunks.push({ path, added: true, ranges: [{ start: 1, end: 100_000 }] });
    const staleSet = this.host.changedSinceAnalysis();
    const index = new PlaceIndex(model, { ...(store.solutionDir ? { solutionDir: store.solutionDir } : {}), changedFiles: staleSet });
    const changed = changedSymbols(index, model, hunks, parsed.truncated);
    let testMembers = 0;
    const rows: ReviewRow[] = [];
    const inTypes = new Set<string>();
    const implicit = new Map<string, number>();
    for (const c of changed.members) {
      const m = members.get(c.memberId);
      const t = m ? types.get(m.type) : undefined;
      if (!m || !t || !store.nodeOf.has(t.id)) continue;
      if (tests.has(t.project)) {
        testMembers++;
        continue;
      }
      if (t.generated) continue;
      if (m.implicit) {
        implicit.set(t.id, Math.max(implicit.get(t.id) ?? 0, c.lines));
        continue;
      }
      inTypes.add(t.id);
      const file = m.file !== null ? t.files[m.file]?.path : undefined;
      rows.push({ typeId: t.id, memberId: m.id, label: `${store.label(t.id)}.${memberName(t.name, m)}`, ...(file ? { file, line: m.start } : {}), lines: c.lines, fanIn: 0, transitive: 0, tests: 0 });
    }
    for (const c of changed.types) {
      const t = types.get(c.typeId);
      if (!t || !store.nodeOf.has(t.id) || tests.has(t.project) || t.generated) continue;
      // A type whose members changed already stands with them; its own lines (fields, the declaration) count with those.
      if (inTypes.has(t.id)) continue;
      const span = t.files[0];
      rows.push({ typeId: t.id, label: store.label(t.id), ...(span ? { file: span.path, line: span.start } : {}), lines: c.lines, fanIn: 0, transitive: 0, tests: 0 });
    }
    // Only an implicit constructor was touched there: the type itself.
    for (const [typeId, lines] of implicit) {
      if (inTypes.has(typeId) || rows.some((r) => r.typeId === typeId)) continue;
      const span = types.get(typeId)!.files[0];
      rows.push({ typeId, label: store.label(typeId), ...(span ? { file: span.path, line: span.start } : {}), lines, fanIn: 0, transitive: 0, tests: 0 });
    }
    const review: LiveReviewInfo = {
      state: "ready",
      at: 0,
      base: { kind: diff.base.kind, ...(diff.base.ref ? { ref: diff.base.ref } : {}), commit: diff.base.commit },
      rows,
      changed: { members: changed.members.length - testMembers, types: changed.types.length, testMembers, files: hunks.length, unplacedFiles: changed.unplacedFiles.length, outsideLines: changed.outsideLines },
      cut: 0,
    };
    if (changed.staleFiles.length > 0) review.staleFiles = changed.staleFiles.length;
    return { review, ids: rows.map((r) => r.memberId ?? r.typeId) };
  }

  // --- check a proposal --------------------------------------------------------------------------------------------

  private async evaluate(proposalId: number): Promise<LiveAnswerInfo> {
    const stored = this.host.proposal(proposalId);
    const title = stored?.proposal.title ?? `#${proposalId}`;
    const r = this.begin("evaluate", title);
    const saved = this.saves;
    const at = this.now();
    const keep = (e: LiveEvaluation) => {
      this.evaluations.delete(proposalId);
      this.evaluations.set(proposalId, e);
      while (this.evaluations.size > LIVE_EVALUATIONS_MAX) this.evaluations.delete(this.evaluations.keys().next().value!);
    };
    try {
      if (!stored) throw new LiveError("no-proposal", "This proposal is not there any more.");
      const { provider, solution, store } = await this.providerFor("evaluate", r);
      const dir = store.solutionDir;
      if (!dir) throw new LiveError("no-source", "The solution folder is not known: the change cannot be made.");
      const root = realRoot(dir);
      if (!root) throw new LiveError("no-source", "The solution folder cannot be found any more.");
      const base = `${dir.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/`;
      // Only files under the solution directory (`readInside` checks the real path too); the text without its BOM, as
      // the provider reads it.
      const read = (absolutePath: string): string | null => {
        const full = absolutePath.replace(/\\/g, "/");
        if (!full.startsWith(base)) return null;
        const r = readInside(root, full.slice(base.length), { maxBytes: FILE_BYTES });
        return r.ok ? r.text.replace(/^﻿/, "") : null;
      };
      const texts = new Map<string, string>();
      const readFile = (absolutePath: string): string | null => {
        const text = read(absolutePath);
        if (text !== null) texts.set(slash(absolutePath), text);
        return text;
      };
      const set = proposalChangeSet(stored.proposal, store.model, { solutionDir: dir, readFile });
      const declarationOnly = set.declarationOnly.length > 0;
      if (!set.ok) {
        const message = set.problems.length > 0 ? set.problems.slice(0, 5).map((p) => p.message).join(" ") : "This proposal changes no code (notes only): there is nothing to check.";
        const notes = set.problems.length > 0 ? set.problems.slice(0, 5).flatMap((p) => (p.note ? [p.note] : [])) : [{ key: "set.noCode" }];
        // Only when every problem has its words: else the window shows the English message whole.
        const complete = notes.length === Math.max(1, Math.min(5, set.problems.length));
        keep({ proposal: proposalId, title, state: "failed", at, findings: [], declarationOnly, message: message.slice(0, 1000), ...(complete ? { notes } : {}) });
        throw new LiveError("no-changes", message);
      }
      const compile = provider.compilesChanges === true;
      const answer = await this.exclusive(r, () => provider.evaluateChangeSet!(solution, set.changes, { signal: r.abort.signal, ...(compile ? { compile: true } : {}) }));
      const names = namesOf(store.model);
      const verdict = readChangeSetAnswer(answer.value, names, set.newTypes, set.declarationOnlyNames);
      if (!verdict) throw new LiveError("call-failed", "The answer of evaluate_change_set could not be read.");
      const out: LiveEvaluation = {
        proposal: proposalId,
        title,
        state: "ready",
        at,
        ms: answer.ms,
        result: verdict.result,
        resultText: verdict.resultText.slice(0, 40),
        compiled: verdict.compile !== undefined,
        findings: verdict.introduced.slice(0, 50).map((f) => ({
          rule: f.rule.slice(0, 100),
          detail: f.detail.slice(0, 400),
          severity: f.severity.slice(0, 40),
          ...(f.typeId && store.nodeOf.has(f.typeId) ? { typeId: f.typeId } : {}),
          ...(f.typeName ? { label: (f.memberName ? `${f.typeName}.${f.memberName}` : f.typeName).slice(0, 200) } : {}),
          ...(f.declarationOnly ? { declarationOnly: true as const } : {}),
        })),
        declarationOnly,
      };
      if (verdict.reason) out.reason = verdict.reason.slice(0, 500);
      if (verdict.compile) {
        const index = new PlaceIndex(store.model, { solutionDir: dir });
        const changes = new Map(set.changes.map((c) => [slash(c.filePath), c] as const));
        out.compile = {
          projects: verdict.compile.projectsCompiled,
          errorsBefore: verdict.compile.errorsBefore,
          introducedCount: verdict.compile.introducedCount,
          introduced: verdict.compile.introduced.slice(0, 30).map((e) => {
            const item: NonNullable<LiveEvaluation["compile"]>["introduced"][number] = { id: e.id.slice(0, 40), message: e.message.slice(0, 400) };
            if (!e.file) return item;
            const full = slash(e.file);
            item.file = full.slice(full.lastIndexOf("/") + 1).slice(0, 200);
            if (e.line === undefined) return item;
            const change: FileChange | undefined = changes.get(full);
            let line: number | null = e.line;
            let exact = true;
            if (change) {
              const now = overlayLine(change, texts.get(full) ?? "", e.line);
              line = now?.line ?? null;
              exact = now?.exact ?? false;
            }
            if (line === null) return item;
            item.line = line;
            item.exact = exact;
            const place = index.placeOf(e.file, line);
            // AICB writes the paths of compile errors in lower case: the model knows the file as it is named.
            if (place.file) item.file = place.file.slice(place.file.lastIndexOf("/") + 1).slice(0, 200);
            if (place.typeId && store.nodeOf.has(place.typeId)) {
              item.typeId = place.typeId;
              const m = place.memberId ? names.members.byId.get(place.memberId) : undefined;
              if (m) item.memberId = m.id;
              item.label = m ? `${store.label(place.typeId)}.${memberName(names.typeById.get(place.typeId)?.name, m)}` : store.label(place.typeId);
            }
            return item;
          }),
        };
      }
      // A file of the change set saved while the call ran: the verdict is about the text read before.
      const changedNow = set.changes.some((c) => texts.has(slash(c.filePath)) && read(c.filePath) !== texts.get(slash(c.filePath)));
      if (saved !== this.saves || changedNow || this.modelChanged(store)) out.outdated = true;
      keep(out);
      this.host.log?.(`proposal #${proposalId} checked: ${out.resultText}${out.compile ? `, ${out.compile.introducedCount} new compile errors` : ""} in ${answer.ms} ms`);
      return { kind: "done", what: "evaluate" };
    } catch (e) {
      const f = fail(e);
      if (f.code !== "cancelled" && f.code !== "no-changes" && stored) keep({ proposal: proposalId, title, state: "failed", at, findings: [], declarationOnly: false, message: f.message.slice(0, 1000) });
      throw e;
    } finally {
      this.end(r);
    }
  }

  /** A proposal changed or went: its check is not about it any more. */
  proposalChanged(id: number, removed: boolean): void {
    const e = this.evaluations.get(id);
    if (!e) return;
    if (removed) this.evaluations.delete(id);
    else this.evaluations.set(id, { ...e, outdated: true });
    this.publish();
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.warmTimer = null;
    for (const r of this.running.values()) r.abort.abort();
    this.running.clear();
  }
}

function applyEntry(row: ReviewRow, e: ReviewEntry, store: LiveStore): void {
  if (e.risk) row.risk = e.risk.slice(0, 40);
  row.fanIn = e.directUsages;
  row.transitive = e.transitiveImpact;
  row.tests = e.testsTotal;
  if (e.testsTruncated) row.testsTruncated = true;
  if (e.countsUnion) row.countsUnion = true;
  if (e.ambiguous) {
    row.ambiguous = true;
    row.candidates = [...new Set([...e.typeIds, ...e.memberIds.map((id) => id)])].slice(0, 5).map((id) => store.label(id));
  }
}

/** "Get", "Store" for a constructor, "this[]" as the model names it. */
function memberName(typeName: string | undefined, m: Member): string {
  if (m.kind === "constructor") return (typeName ?? m.name).replace(/<.*$/, "");
  return m.name;
}

const slash = (p: string) => p.replace(/\\/g, "/").toLowerCase();

function realRoot(dir: string): string | null {
  try {
    return realpathSync(dir);
  } catch {
    return null;
  }
}
