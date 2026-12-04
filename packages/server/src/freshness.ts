/**
 * Whether the analysis shown still matches the code. The buildings under construction say what
 * differs from the last commit; this says what the analysis does not have yet: every source file saved after the
 * analysis was made, committed or not. After a commit the scaffolds go, but the city still stands on the analysis of
 * before; that is what this counts.
 *
 * A file counts when its time of change is later than the analysis: a changed file of the model, a file of the model
 * that is gone, and a new source file the watcher heard of (or that Git lists as new). A deleted file the model never
 * had does not count. A file time in the future (a clock that differs) counts from when it was first seen, so it does
 * not count forever. Committed new files that came before the server started are not seen (no Git call looks for
 * them); every file of the model is looked at once per analysis and after HEAD moved.
 *
 * On way 2 (`auto`) it also says when the server analyses again by itself: soon after a commit (HEAD moved after the
 * last change), else after a quiet time without a save (`quietMs`: three times the last export, 10 s to 2 min), at the
 * latest `longestWaitMs` after the first change it misses, and never right after another analysis from waiting alone.
 * One analysis at a time: while one runs nothing is planned; when it ends, what changed since its start plans the next.
 * After a failed analysis only a new change or a commit plans another.
 */

import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { AnalysisFreshness } from "@codecivitas/core";
import { pathKey, type FileChange, type SourceIndex } from "./construction.js";

export interface FreshnessOptions {
  /** The quiet time after the last saved change is at least this long (ms). Default 10 s. */
  quietMinMs?: number;
  /** And at most this long (ms). Default 2 min. */
  quietMaxMs?: number;
  /** The quiet time is this many times the last export (an analysis of 37 s waits for 111 s of quiet). Default 3. */
  quietFactor?: number;
  /** After HEAD moved: the next analysis this long after the last move (a rebase moves it many times). Default 2 s. */
  commitSettleMs?: number;
  /** With changes going on all the time: at the latest this many quiet times after the first change missed. Default 6. */
  longestWaitQuiets?: number;
}

export const FRESHNESS_QUIET_MIN_MS = 10_000;
export const FRESHNESS_QUIET_MAX_MS = 120_000;
export const FRESHNESS_QUIET_FACTOR = 3;
export const FRESHNESS_COMMIT_SETTLE_MS = 2_000;
export const FRESHNESS_LONGEST_WAIT_QUIETS = 6;
/** Files of the model looked at in one go when the analysis is new or HEAD moved. */
const SURVEY_BATCH = 256;
/** A file time this far ahead of the clock is a clock that differs, not a change to come. */
const FUTURE_MS = 2_000;

/** Why the server analyses again by itself. */
export type DueReason = "commit" | "quiet" | "waited";

interface Changed {
  path: string;
  /** When it changed: its file time, or when it was first seen (a deletion, a file time in the future). */
  at: number;
}

export class FreshnessTracker {
  /** Called with the new state whenever it changed; null while no analysis is followed. */
  onChange: (info: AnalysisFreshness | null) => void = () => {};
  /** Way 2: the time for a new analysis came. The server starts one (it is told when with `started`). */
  onDue: ((why: DueReason) => void) | null = null;

  private index: SourceIndex | null = null;
  private dir: string | null = null;
  /** When the analysis shown was made (ms), and the same as ISO. */
  private at = 0;
  private iso = "";
  /** Way 2: the server analyses again by itself. */
  private auto = false;
  /** Source files changed after the analysis, by path key. */
  private readonly changed = new Map<string, Changed>();
  /** Per path key the file time seen first and when: a time in the future or a deletion keeps its first sight. */
  private readonly seen = new Map<string, { time: number; at: number }>();
  private runningSince = 0;
  private endedAt = 0;
  private lastExportMs = 0;
  private failed: string | null = null;
  private failedAt = 0;
  private headAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private dueAt = 0;
  private dueWhy: DueReason = "quiet";
  private survey: Promise<void> | null = null;
  private generation = 0;
  private published = "";
  private closed = false;

  constructor(private readonly options: FreshnessOptions = {}) {}

  /**
   * A new analysis is shown, or the same one in a new city (`newAnalysis` false: a re-layout keeps what was counted).
   * `madeAt`: when it was made (ms). `index` and `dir` come from the source tracker; null: nothing is followed.
   */
  shown(index: SourceIndex | null, dir: string | null, madeAt: number, auto: boolean, newAnalysis: boolean): void {
    if (this.closed) return;
    const otherDir = dir !== this.dir;
    this.index = index;
    this.dir = dir;
    this.auto = auto;
    if (!index || !dir) {
      this.generation++;
      this.changed.clear();
      this.seen.clear();
      this.stopTimer();
      this.publish();
      return;
    }
    if (newAnalysis || otherDir) {
      this.generation++;
      this.at = madeAt;
      this.iso = new Date(madeAt).toISOString();
      if (otherDir) {
        this.changed.clear();
        this.seen.clear();
        this.failed = null;
      }
      // What changed while the analysis ran stays; what came before it is in it.
      for (const [key, c] of this.changed) if (c.at <= madeAt) this.changed.delete(key);
      // A deletion counts from when it was first seen, which may be after the analysis started although the file went
      // before (the server started later): it is looked at again against the new analysis (`lookAtAll` finds a file of
      // the model that is gone; one the new analysis does not have is not missing from it). A file time in the future
      // keeps its first sight, so it does not count again after every analysis.
      for (const [key, s] of this.seen) {
        if (s.time !== -1) continue;
        this.seen.delete(key);
        if (this.changed.get(key)?.at === s.at) this.changed.delete(key);
      }
      this.failed = null;
      this.lookAtAll();
    }
    this.plan();
    this.publish();
  }

  /** The files the source tracker knows as changed now (after each of its batches). */
  heard(files: Iterable<FileChange>): void {
    if (!this.index || this.closed) return;
    const now = Date.now();
    let more = false;
    for (const f of files) {
      const key = pathKey(f.path);
      if (!this.index.isSource(f.path)) continue;
      // A deletion counts only for a file the analysis has; a file it never had is not missing from it.
      if (f.change === "deleted" && !this.index.spans.has(key)) continue;
      const at = this.sightOf(key, f.change === "deleted" ? null : f.at, now);
      if (at <= this.at) continue;
      const was = this.changed.get(key);
      if (!was || was.at < at) {
        this.changed.set(key, { path: f.path, at });
        more = true;
      }
    }
    if (more) {
      this.plan();
      this.publish();
    }
  }

  /** HEAD moved (a commit, checkout, reset): every file of the model is looked at again, and a commit plans soon. */
  headMoved(): void {
    if (!this.index || this.closed) return;
    this.headAt = Date.now();
    this.lookAtAll();
    this.plan();
    this.publish();
  }

  /** Waits until every file of the model was looked at (at most `maxMs`); for `look`, `open` and tests. */
  async settled(maxMs = 3000): Promise<void> {
    const deadline = Date.now() + maxMs;
    while (this.survey && Date.now() < deadline) {
      const s = this.survey;
      await Promise.race([s, new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now())).unref())]);
      if (this.survey === s) break;
    }
  }

  /** A new analysis started now (way 2): nothing is planned while it runs. */
  started(at: number = Date.now()): void {
    this.runningSince = at;
    this.stopTimer();
    this.publish();
  }

  /**
   * The analysis that started ended. `shown`: its model is shown (`shown` was called for it). `unchanged`: the provider
   * found nothing new, so the analysis shown holds everything up to its start. `failed`: with the message.
   */
  ended(how: "shown" | "unchanged" | "failed" | "cancelled", message?: string): void {
    const now = Date.now();
    const since = this.runningSince;
    this.runningSince = 0;
    if (since > 0 && how !== "cancelled" && how !== "failed") this.lastExportMs = now - since;
    this.endedAt = now;
    if (how === "failed") {
      this.failed = message ?? "the analysis failed";
      this.failedAt = now;
    } else if (how !== "cancelled") this.failed = null;
    if (how === "unchanged" && since > this.at) {
      this.at = since;
      this.iso = new Date(since).toISOString();
      for (const [key, c] of this.changed) if (c.at <= since) this.changed.delete(key);
    }
    this.plan();
    this.publish();
  }

  get running(): boolean {
    return this.runningSince > 0;
  }

  /** The source files changed since the analysis shown, relative to the solution directory. */
  changedPaths(): string[] {
    return [...this.changed.values()].map((c) => c.path);
  }

  /** The number of source files changed since the analysis shown. */
  get count(): number {
    return this.changed.size;
  }

  /** The state for the status and `look`; null while no analysis is followed. */
  info(): AnalysisFreshness | null {
    if (!this.index || !this.dir || this.at === 0) return null;
    const recent = [...this.changed.values()].sort((a, b) => b.at - a.at || (a.path < b.path ? -1 : 1));
    const out: AnalysisFreshness = { analyzedAt: this.iso, changedFiles: recent.length, examples: recent.slice(0, 3).map((c) => c.path), auto: this.auto };
    if (this.runningSince > 0) {
      out.running = true;
      out.runningSince = this.runningSince;
    }
    if (this.dueAt > 0) out.dueAt = this.dueAt;
    if (this.failed) out.failed = this.failed;
    return out;
  }

  /** The quiet time the next analysis waits for (ms). */
  quietMs(): number {
    const min = this.options.quietMinMs ?? FRESHNESS_QUIET_MIN_MS;
    const max = Math.max(min, this.options.quietMaxMs ?? FRESHNESS_QUIET_MAX_MS);
    return Math.min(max, Math.max(min, (this.options.quietFactor ?? FRESHNESS_QUIET_FACTOR) * this.lastExportMs));
  }

  close(): void {
    this.closed = true;
    this.generation++;
    this.stopTimer();
    this.onDue = null;
  }

  // --- inside -----------------------------------------------------------------------------------

  /** When a file counts as changed: its time, unless that lies in the future or it is gone; then its first sight. */
  private sightOf(key: string, time: number | null, now: number): number {
    if (time !== null && time <= now + FUTURE_MS) return time;
    const mark = time ?? -1;
    const first = this.seen.get(key);
    if (first && first.time === mark) return first.at;
    this.seen.set(key, { time: mark, at: now });
    return now;
  }

  /** Every file of the model, its time against the analysis (asynchronously, a batch at a time). */
  private lookAtAll(): void {
    const index = this.index;
    const dir = this.dir;
    if (!index || !dir) return;
    const generation = this.generation;
    const madeAt = this.at;
    const run = (async () => {
      const paths = [...index.paths.values()];
      const found: { key: string; path: string; time: number | null }[] = [];
      for (let k = 0; k < paths.length; k += SURVEY_BATCH) {
        const batch = paths.slice(k, k + SURVEY_BATCH);
        const times = await Promise.all(batch.map((p) => stat(join(dir, p)).then((s) => (s.isFile() ? s.mtimeMs : null), () => null)));
        if (generation !== this.generation || this.closed) return;
        batch.forEach((p, i) => found.push({ key: pathKey(p), path: p, time: times[i]! }));
      }
      // Not one file of the model is there: the folder is not where the model says (another machine, a moved copy),
      // which is no change of the code.
      const gone = found.filter((f) => f.time === null).length;
      const now = Date.now();
      let more = false;
      for (const f of found) {
        if (f.time === null && gone === found.length) continue;
        const at = this.sightOf(f.key, f.time, now);
        if (at <= madeAt) continue;
        const was = this.changed.get(f.key);
        if (!was || was.at < at) {
          this.changed.set(f.key, { path: f.path, at });
          more = true;
        }
      }
      if (more) {
        this.plan();
        this.publish();
      }
    })();
    this.survey = run;
    void run.finally(() => {
      if (this.survey === run) this.survey = null;
    });
  }

  /** Way 2: when the next analysis starts by itself, from what changed; nothing while one runs. */
  private plan(): void {
    if (!this.auto || this.runningSince > 0 || this.closed || !this.onDue) return this.stopTimer();
    // After a failure only what came after it plans the next one: the same files would fail the same way.
    const after = this.failed ? this.failedAt : 0;
    let first = Infinity;
    let last = 0;
    for (const c of this.changed.values()) {
      if (c.at <= after) continue;
      first = Math.min(first, c.at);
      last = Math.max(last, c.at);
    }
    const head = this.headAt > this.at && this.headAt > after && this.changed.size > 0 ? this.headAt : 0;
    if (last === 0 && head === 0) return this.stopTimer();
    const quiet = this.quietMs();
    const settle = this.options.commitSettleMs ?? FRESHNESS_COMMIT_SETTLE_MS;
    let due = Infinity;
    let why: DueReason = "quiet";
    if (last > 0) {
      due = Math.min(last + quiet, first + quiet * (this.options.longestWaitQuiets ?? FRESHNESS_LONGEST_WAIT_QUIETS));
      why = due === last + quiet ? "quiet" : "waited";
      // Never back to back from waiting alone: a quiet time after the analysis before.
      due = Math.max(due, this.endedAt + quiet);
    }
    // A commit after the last change: the work of a step is done, the analysis follows soon.
    if (head > 0 && head >= last) {
      const soon = Math.max(head + settle, this.endedAt + settle);
      if (soon < due) {
        due = soon;
        why = "commit";
      }
    }
    if (this.timer && this.dueAt === due) return;
    this.stopTimer();
    this.dueAt = due;
    this.dueWhy = why;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.dueAt = 0;
      if (this.closed || this.runningSince > 0) return;
      this.onDue?.(this.dueWhy);
    }, Math.max(0, due - Date.now()));
    this.timer.unref();
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.dueAt = 0;
  }

  private publish(): void {
    const info = this.info();
    const json = JSON.stringify(info);
    if (json === this.published) return;
    this.published = json;
    this.onChange(info);
  }
}
