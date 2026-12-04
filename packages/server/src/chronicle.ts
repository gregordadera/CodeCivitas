/**
 * The city chronicle in the server (09 panel Upkeep, tab Chronicle): what
 * changed since the user's last visit of a solution, said once when the city opens and kept for the window.
 *
 * ## What a visit is
 *
 * A visit is the time someone is there: it ends with the last sign of the user, and the model shown at that sign is
 * what the user saw. Signs of the user: a window connects, the user does something in a window
 * (`ViewState.userActiveAt`), `codecivitas_open`. Every other tool call of the agent counts too, but only while the
 * user's last sign is less than `VISIT_GAP_MS` old: an agent that works on alone at night does not keep the visit going,
 * so in the morning the chronicle says what it did. A new analysis is no sign (nobody may be looking). A new visit
 * begins with a new server process (or another solution), or with a sign of the user after `VISIT_GAP_MS` without any.
 *
 * So the chronicle never reports "everything changed" for the analyses during the work (that is what the lens Changes
 * shows, per analysis), and it never moves the visit on so often that tomorrow says "nothing changed": the last visit
 * stays fixed for the whole visit, held in memory, and only the state the user saw becomes the next one.
 *
 * ## What is kept
 *
 * Per solution a folder `<home>/chronicle/<name>-<hash>/` (the same key as the bookmarks) with `chronicle.json`
 * (schema `codecivitas.chronicle/0.1`: the print seen last and the visits, at most `CHRONICLE_VISITS_MAX`) and the
 * print of the model the user saw last (`<hash>.print.json.gz`, `chronicle-print.ts`; 4.8 MB at L). One print per
 * solution, however many visits: the file does not grow with them. A broken or foreign file is no chronicle (the
 * next visit starts it again) and is never trusted: sizes are bounded, names are checked, every field of the print is.
 *
 * With the print goes the part of the city plan the next visit needs to say which brownfields new buildings took
 * (`ModelPrint.lots`): the server passes the plan of the city shown with each analysis
 * (`analysis`). A re-layout without a new analysis (zoning, a resurvey) does not renew it: a district it laid out anew
 * no longer matches its lots at the next visit, which then says nothing about it.
 *
 * ## Where it runs
 *
 * A model the model worker holds (from `COMPARE_WORKER_TYPES` on) is printed and compared there; a smaller one is
 * printed here (S 17 ms, 20,000 types about 130 ms) and compared in the worker, or here without one. A large model
 * without the worker has no chronicle (it would block the main thread for seconds).
 */

import { createHash, randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  CHRONICLE_VISITS_MAX,
  chronicleCountsText,
  chronicleLines,
  chronicleSummary,
  printOf,
  type ChronicleCounts,
  type ChronicleInfo,
  type ChronicleReport,
  type ChronicleVisit,
  type CityPlan,
  type Model,
} from "@codecivitas/core";
import { PRINT_FILE_MAX, type EncodedPrint } from "./chronicle-print.js";
import { HomeFile } from "./home-file.js";
import { shortTime } from "./changes.js";
import { runChronicle, type ChronicleRun } from "./model-thread.js";
import type { ModelWorker, WorkerChronicle } from "./model-worker.js";
import { TOOL_LOOK } from "./tools.js";

export const CHRONICLE_SCHEMA = "codecivitas.chronicle/0.1";
/** Without a sign for this long a visit is over; the agent alone keeps it going no longer than this after the user. */
export const VISIT_GAP_MS = 2 * 60 * 60 * 1000;
/** The chronicle of a new analysis is made this long after its load, after the comparison with the previous one. */
export const CHRONICLE_DELAY_MS = 1500;
/** The print the user saw is written this long after it became the one (later ones in the meantime replace it). */
export const SEEN_WRITE_MS = 30_000;
/** The end of the visit (a sign without a new print) is written at most this often. */
export const END_WRITE_MS = 60_000;
/** Up to this many types a model the worker does not hold is printed in the main thread. */
export const CHRONICLE_MAIN_TYPES = 20_000;
/** A sign this shortly before a new analysis counts for it (`open`, then the model file is read). */
const SIGN_GRACE_MS = 5000;
/** `look` waits at most this long for a chronicle being made (at L about 4 s after the comparison of the two analyses). */
const LOOK_WAIT_MS = 10_000;
/** `chronicle.json` larger than this is not read. */
const META_MAX = 1024 * 1024;
/** A print file not named by `chronicle.json` is deleted once it is this old (another server may be writing it). */
const STRAY_PRINT_MS = 60_000;
const PRINT_NAME = /^([0-9a-f]{16})\.print\.json\.gz$/;

/** The print the user saw last: the start of the next visit's chronicle. */
interface SeenRecord {
  /** The last sign (ISO). */
  at: string;
  /** `id` of the visit it belongs to. */
  visit: string;
  analyzedAt: string;
  types: number;
  /** Hash of the print: the file `<print>.print.json.gz`. */
  print: string;
  bytes: number;
}

interface StoredVisit extends ChronicleVisit {
  id: string;
}

interface ChronicleFile {
  schema: typeof CHRONICLE_SCHEMA;
  solution: string;
  seen: SeenRecord | null;
  /** The latest first. */
  visits: StoredVisit[];
}

/** Where the chronicle of a solution is kept: a folder of its own, keyed like the bookmarks. */
export function chronicleDirFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "chronicle", `${name}-${hash}`);
}

/**
 * The analysis shown is older than the code (`ModelStatus.freshness` with changed files, no new analysis running):
 * the chronicle then says what it compared. `auto`: the server analyses again by itself (way 2).
 */
export interface StaleAnalysis {
  auto: boolean;
}

export interface ChronicleKeeperOptions {
  home: string;
  /** The windows hear the chronicle (`chronicle` message). */
  publish: (info: ChronicleInfo | null) => void;
  worker: ModelWorker | null;
  log?: (line: string) => void;
  gapMs?: number;
  delayMs?: number;
  seenWriteMs?: number;
  endWriteMs?: number;
  /** Up to this many types a model the worker does not hold is printed here (default `CHRONICLE_MAIN_TYPES`). */
  mainTypes?: number;
}

/** Measurements of the last chronicle (tests, the simulator, the bench). */
export interface ChronicleStats {
  where: "worker" | "worker, from the file bytes" | "worker, from the print made before" | "worker, printed here" | "here";
  printMs: number;
  compareMs: number;
  encodeMs: number;
  totalMs: number;
  /** The longest the main thread was busy with it in one go. */
  mainMs: number;
  printBytes: number;
}

interface Run {
  model: Model;
  /** The city plan of the city shown with it: the print keeps its brownfields, the report says which were built on. */
  plan: CityPlan | null;
  /** The bytes the model file was read with (small models), moved to the worker for the print. */
  bytes: Uint8Array | null;
  /** The number of the analysis in this visit (1 = the first). */
  no: number;
  loadedAt: number;
  timer: NodeJS.Timeout | null;
  job: WorkerChronicle | null;
  settled: Promise<void>;
  wake: () => void;
  done: boolean;
}

/** What tells one analysis from another without reading it: when it was made, its revision and its sizes. "" without a time. */
function fingerprintOf(model: Model): string {
  const s = model.source;
  if (!s.analyzedAt) return "";
  return [s.analyzedAt, s.revision ?? "", model.types.length, model.edges.length, model.members?.length ?? 0, model.types[0]?.id ?? "", model.types.at(-1)?.id ?? ""].join("|");
}

const iso = (ms: number) => new Date(ms).toISOString();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref());
const ok = <T>(v: T | null | undefined): v is T => v !== null && v !== undefined;

export class ChronicleKeeper {
  private sol: { key: string; dir: string; solution: string } | null = null;
  private ready: Promise<void> = Promise.resolve();
  /** The print of the end of the last visit, packed, as read at the start of this visit. */
  private base: { bytes: Uint8Array; seen: SeenRecord } | null = null;
  private missing: ChronicleInfo["missing"] = undefined;
  private visit: StoredVisit = { id: "", start: "", end: "", analyzedAt: "", types: 0 };
  private earlier: StoredVisit[] = [];
  private shown: WeakRef<Model> | null = null;
  /** The city plan the model shown was laid out with (`analysis`). */
  private shownPlan: WeakRef<CityPlan> | null = null;
  /** `fingerprintOf` the model shown: the same analysis read again is no new one. */
  private shownPrint = "";
  private openedAt = -Infinity;
  private analyses = 0;
  private run: Run | null = null;
  /** The report of the model shown, and the print of it. */
  private current: { model: WeakRef<Model>; report: ChronicleReport | null; print: EncodedPrint; analyzedAt: string; types: number; no: number } | null = null;
  /** The print of the model shown, kept over a new visit: the worker compares it again without printing anew. */
  private made: { model: WeakRef<Model>; print: EncodedPrint } | null = null;
  /** The print the user saw last in this visit, not written yet when `dirty`. */
  private seen: { print: EncodedPrint; analyzedAt: string; types: number; report: ChronicleReport | null; at: number } | null = null;
  private dirty = false;
  private userAt = -Infinity;
  private signAt = -Infinity;
  /** Model shown at the last sign that counted. */
  private signModel: WeakRef<Model> | null = null;
  private seenTimer: NodeJS.Timeout | null = null;
  private endTimer: NodeJS.Timeout | null = null;
  private writes: Promise<void> = Promise.resolve();
  private told: { report: ChronicleReport | null; summary: string; count: number } = { report: null, summary: "", count: 0 };
  private closed = false;
  /** The last chronicle made (tests, the simulator). */
  stats: ChronicleStats | null = null;
  /** Writes made (tests). */
  readonly counts = { prints: 0, metas: 0, runs: 0 };

  constructor(private readonly options: ChronicleKeeperOptions) {}

  private get gap(): number {
    return this.options.gapMs ?? VISIT_GAP_MS;
  }

  /** The folder of the solution now open; null before a model was shown. */
  get dir(): string | null {
    return this.sol?.dir ?? null;
  }

  // --- what the server tells it -----------------------------------------------------------------

  /**
   * A new analysis is shown (not a re-layout). `solution` keys the chronicle like the bookmarks. `bytes`: what the
   * model file was read with, when the model worker does not hold the model; the worker prints it from them, so the
   * main thread does not (taken over: the caller must not use them any more). `plan`: the city plan of the city shown:
   * the print keeps its brownfields, and the report says which ones of the last visit new
   * buildings stand on; without it nothing is said of that.
   */
  analysis(model: Model, solution: string | null, bytes: Uint8Array | null = null, plan: CityPlan | null = null): void {
    if (this.closed || !solution) return;
    const key = resolve(solution);
    if (this.sol?.key !== (process.platform === "win32" ? key.toLowerCase() : key)) this.begin(solution);
    // The same analysis read again (`open` once more) counts once for what is told (`untold`); it is compared all the
    // same, since a provider may keep its time of analysis.
    const fp = fingerprintOf(model);
    if (fp === "" || fp !== this.shownPrint) this.analyses++;
    this.shown = new WeakRef(model);
    this.shownPlan = plan ? new WeakRef(plan) : null;
    this.shownPrint = fp;
    // `open` just before: the user asked for this city and sees it come (once, the analysis `open` reads).
    const opened = Date.now() - this.openedAt < SIGN_GRACE_MS;
    this.openedAt = -Infinity;
    if (opened) this.signModel = new WeakRef(model);
    this.schedule(model, undefined, bytes, plan);
  }

  /**
   * A new analysis of the solution runs while an older one is shown (way 2: `open` shows the model on disk and analyses
   * again). Meanwhile the report of the model shown is not told: it would say what changed up to an
   * analysis that is older than the code ("nothing changed"). The windows hear it as pending. False when it ended.
   */
  analysing(on: boolean): void {
    if (this.waitingForAnalysis === on) return;
    this.waitingForAnalysis = on;
    if (this.sol) this.publish(this.run !== null);
  }

  private waitingForAnalysis = false;

  /** `codecivitas_open` (or the start of the server with a solution): a sign of the user, who sees the city that loads now. */
  opened(at: number = Date.now()): void {
    this.openedAt = at;
    this.sign("user", at);
  }

  /** A sign of the user or the agent (`ViewHub.signs`, `open`). */
  sign(kind: "user" | "agent", at: number = Date.now()): void {
    if (this.closed || !this.sol) {
      if (kind === "user") this.userAt = Math.max(this.userAt, at);
      return;
    }
    if (kind === "agent" && at - this.userAt >= this.gap) return;
    // A sign of the user after a long pause: the visit before is over, this is a new one.
    if (kind === "user" && this.signAt > -Infinity && at - this.signAt >= this.gap) this.nextVisit(at);
    if (kind === "user") this.userAt = Math.max(this.userAt, at);
    if (at <= this.signAt) return;
    this.signAt = at;
    this.visit.end = iso(at);
    if (!this.visit.start) this.visit.start = iso(at);
    const shown = this.shown?.deref() ?? null;
    this.signModel = shown ? new WeakRef(shown) : null;
    const c = this.current;
    if (c && shown && c.model.deref() === shown) this.see(c, at);
    else if (this.seen) this.seen.at = at;
    this.scheduleEnd();
  }

  /** Starts a new visit now, as a sign of the user after a long pause does (tests, the simulator's `/visit`). */
  async newVisit(at: number = Date.now()): Promise<void> {
    if (!this.sol) return;
    this.nextVisit(at);
    this.sign("user", at);
    await this.settled();
  }

  // --- the visit --------------------------------------------------------------------------------

  private begin(solution: string): void {
    if (this.sol) void this.flush();
    const full = resolve(solution);
    this.sol = { key: process.platform === "win32" ? full.toLowerCase() : full, dir: chronicleDirFor(this.options.home, solution), solution: full };
    this.base = null;
    this.missing = undefined;
    this.earlier = [];
    this.current = null;
    this.made = null;
    this.seen = null;
    this.dirty = false;
    this.analyses = 0;
    this.told = { report: null, summary: "", count: 0 };
    this.signAt = -Infinity;
    this.visit = { id: randomUUID(), start: "", end: "", analyzedAt: "", types: 0 };
    const dir = this.sol.dir;
    this.ready = this.writes.then(() => this.load(dir));
    // A sign of the user that came before the first model (the window, `open`) counts for this visit.
    if (this.userAt > -Infinity && Date.now() - this.userAt < this.gap) {
      this.signAt = this.userAt;
      this.visit.start = this.visit.end = iso(this.userAt);
    }
  }

  /** Reads the record of the last visit: the visits and the print the user saw last. */
  private async load(dir: string): Promise<void> {
    const file = await readMeta(join(dir, "chronicle.json"));
    if (this.sol?.dir !== dir) return;
    if (file === "none") return void (this.missing = "first");
    if (file === "broken") return void (this.missing = "unreadable");
    this.earlier = file.visits.filter((v) => v.id !== this.visit.id).slice(0, CHRONICLE_VISITS_MAX);
    if (!file.seen) return void (this.missing = "first");
    const bytes = await readPrint(join(dir, `${file.seen.print}.print.json.gz`));
    if (this.sol?.dir !== dir) return;
    if (!bytes) return void (this.missing = "unreadable");
    this.base = { bytes, seen: file.seen };
  }

  /** The visit now ends; the next begins at `at`, from what the user saw last. */
  private nextVisit(at: number): void {
    void this.flush();
    const seen = this.seen;
    if (seen) {
      this.base = { bytes: seen.print.bytes, seen: { at: iso(seen.at), visit: this.visit.id, analyzedAt: seen.analyzedAt, types: seen.types, print: seen.print.hash, bytes: seen.print.bytes.byteLength } };
      this.missing = undefined;
    }
    if (this.visit.end) this.earlier = [this.visit, ...this.earlier.filter((v) => v.id !== this.visit.id)].slice(0, CHRONICLE_VISITS_MAX);
    this.visit = { id: randomUUID(), start: iso(at), end: "", analyzedAt: "", types: 0 };
    this.analyses = 0;
    this.told = { report: null, summary: "", count: 0 };
    this.seen = null;
    this.current = null;
    // The sign that began it counts next (`sign`).
    this.signAt = -Infinity;
    this.signModel = null;
    // The model shown gets the report from the new start.
    const shown = this.shown?.deref();
    if (shown) {
      this.analyses = 1;
      this.schedule(shown, 0, null, this.shownPlan?.deref() ?? null);
    }
  }

  /** `c` (the report of the model shown) is what the user saw at `at`. */
  private see(c: NonNullable<typeof this.current>, at: number): void {
    const before = this.seen?.print.hash;
    this.seen = { print: c.print, analyzedAt: c.analyzedAt, types: c.types, report: c.report, at };
    this.visit.analyzedAt = c.analyzedAt;
    this.visit.types = c.types;
    if (this.base) this.visit.since = this.base.seen.at;
    if (c.report) {
      this.visit.counts = c.report.counts;
      this.visit.summary = chronicleSummary(c.report);
    } else {
      delete this.visit.counts;
      delete this.visit.summary;
    }
    if (before !== c.print.hash) {
      this.dirty = true;
      this.scheduleSeen();
    }
  }

  // --- making the chronicle ---------------------------------------------------------------------

  private schedule(model: Model, delay = this.options.delayMs ?? CHRONICLE_DELAY_MS, bytes: Uint8Array | null = null, plan: CityPlan | null = null): void {
    this.cancelRun();
    let wake = () => {};
    const run: Run = { model, plan, bytes, no: this.analyses, loadedAt: Date.now(), timer: null, job: null, settled: Promise.resolve(), wake: () => wake(), done: false };
    run.settled = new Promise<void>((r) => (wake = r));
    this.run = run;
    run.timer = setTimeout(() => void this.start(run), delay);
    run.timer.unref();
    this.publish(true);
  }

  private cancelRun(): void {
    const r = this.run;
    if (!r) return;
    if (r.timer) clearTimeout(r.timer);
    r.job?.cancel();
    r.bytes = null;
    r.plan = null;
    this.run = null;
    r.done = true;
    r.wake();
  }

  /** The chronicle of the model shown is made (or given up); a run that waits starts now. */
  async settled(): Promise<void> {
    for (let r = this.run; r && !r.done; r = this.run) {
      if (r.timer) {
        clearTimeout(r.timer);
        r.timer = null;
        void this.start(r);
      }
      await r.settled;
    }
  }

  private async start(run: Run): Promise<void> {
    run.timer = null;
    if (run.job || run.done) return;
    // A placeholder until the job is made, so a second start does not make another.
    run.job = { done: new Promise(() => {}), cancel: () => {} };
    await this.ready;
    if (this.run !== run || this.closed) return;
    const since = this.base?.seen.at ?? iso(run.loadedAt);
    const before = this.base?.bytes ?? null;
    const worker = this.options.worker;
    const model = run.model;
    const plan = run.plan;
    const started = performance.now();
    let result: (ChronicleRun & { totalMs?: number }) | null = null;
    let where: ChronicleStats["where"] = "here";
    let mainMs = 0;
    try {
      const bytes = run.bytes;
      run.bytes = null;
      // The model shown already has a print (a new visit on it): the worker compares that one again.
      const made = this.made && this.made.model.deref() === model ? this.made.print.bytes : null;
      if (worker && made) {
        where = "worker, from the print made before";
        run.job = worker.chronicle({ packed: made }, before, since, plan);
        result = await run.job.done;
      } else if (worker?.holds(model)) {
        where = "worker";
        run.job = worker.chronicle({ model }, before, since, plan);
        result = await run.job.done;
      } else if (worker && bytes) {
        where = "worker, from the file bytes";
        run.job = worker.chronicle({ bytes, of: model }, before, since, plan);
        try {
          result = await run.job.done;
        } catch (e) {
          if (this.run !== run || (e as Error).message === "cancelled") throw e;
          this.options.log?.(`the chronicle in a worker failed (${(e as Error).message}); printing in the main thread`);
        }
      }
      if (result || this.run !== run) {
        // Made in the worker (or no longer wanted).
      } else if (model.types.length <= (this.options.mainTypes ?? CHRONICLE_MAIN_TYPES)) {
        const t0 = performance.now();
        const print = printOf(model, { plan });
        mainMs = performance.now() - t0;
        if (worker) {
          where = "worker, printed here";
          run.job = worker.chronicle({ print }, before, since, plan);
          try {
            result = await run.job.done;
          } catch (e) {
            if (this.run !== run) throw e;
            // The worker failed: a small model is compared here.
            this.options.log?.(`the chronicle in a worker failed (${(e as Error).message}); comparing in the main thread`);
            where = "here";
            const t1 = performance.now();
            result = runChronicle(print, before, since, mainMs, plan);
            mainMs += performance.now() - t1;
          }
        } else {
          const t1 = performance.now();
          result = runChronicle(print, before, since, mainMs, plan);
          mainMs += performance.now() - t1;
        }
      } else {
        this.options.log?.(`no chronicle: the model (${model.types.length} types) is too large to compare without the model worker`);
      }
    } catch (e) {
      if (this.run === run && (e as Error).message !== "cancelled") this.options.log?.(`the chronicle failed: ${(e as Error).message}`);
      result = null;
    }
    if (this.run !== run) return;
    this.run = null;
    run.done = true;
    this.counts.runs++;
    if (result) {
      this.stats = { where, printMs: result.printMs, compareMs: result.compareMs, encodeMs: result.encodeMs, totalMs: performance.now() - started, mainMs, printBytes: result.print.bytes.byteLength };
      if (result.unreadable) {
        this.missing = "unreadable";
        this.base = null;
      }
      if (result.print.bytes.byteLength > PRINT_FILE_MAX) {
        this.options.log?.(`the print of this model is too large to keep (${result.print.bytes.byteLength} bytes); no chronicle for the next visit`);
      }
      this.current = { model: new WeakRef(model), report: result.report, print: result.print, analyzedAt: result.analyzedAt, types: result.types, no: run.no };
      this.made = { model: this.current.model, print: result.print };
      const r = result.report;
      this.options.log?.(
        `chronicle ${r ? `since ${shortTime(since)}: ${chronicleSummary(r)}` : this.missing === "unreadable" ? "starts again (the record of the last visit could not be read)" : "starts with this visit"} (${where}, ${Math.round(this.stats.totalMs)} ms)`,
      );
      // Shown at the last sign: the user saw it (a sign that came while the chronicle was made).
      if (this.signModel?.deref() === model) this.see(this.current, this.signAt);
    } else if (!this.current || this.current.model.deref() !== model) {
      if (model.types.length > (this.options.mainTypes ?? CHRONICLE_MAIN_TYPES) && !worker?.holds(model)) this.missing = this.missing ?? "unavailable";
      this.current = null;
    }
    this.publish(false);
    run.wake();
  }

  // --- what it says -----------------------------------------------------------------------------

  /** The chronicle for the windows; null before a model of a solution was shown. */
  info(pending = this.run !== null): ChronicleInfo | null {
    if (!this.sol) return null;
    const out: ChronicleInfo = { visit: this.visit.start || iso(this.run?.loadedAt ?? Date.now()), visits: this.earlier.map(({ id: _id, ...v }) => v) };
    if (this.base) out.since = this.base.seen.at;
    const c = this.current;
    // While a newer analysis runs, the report of the older one shown is left out: the windows say "pending".
    if (c && c.model.deref() === this.shown?.deref() && c.report && !this.waitingForAnalysis) {
      out.report = c.report;
      out.summary = chronicleSummary(c.report);
    }
    if (pending || this.waitingForAnalysis) out.pending = true;
    const missing = this.missing ?? (!this.base && c && !c.report ? "first" : undefined);
    if (missing && !out.report) out.missing = missing;
    return out;
  }

  private publish(pending: boolean): void {
    this.options.publish(this.info(pending));
  }

  /** "Since your last visit (2026-11-26 17:40): 3 types changed, 1 new; most in Shop.Billing." */
  private sentence(report: ChronicleReport, stale: StaleAnalysis | null = null): string {
    const since = `Since your last visit (${shortTime(this.base?.seen.at ?? "")})`;
    if (!stale) return `${since}: ${chronicleSummary(report)}.`;
    // The analysis shown is older than the code: what the chronicle compares is that analysis, not
    // the code, so "nothing changed" would be read as a fact about the code.
    const next = stale.auto ? "it follows with the next analysis, which starts by itself" : "it follows once the model is exported again (the call above)";
    const summary = chronicleSummary(report);
    if (summary === "nothing changed") return `${since}: the analysis shown has not changed, but it is older than the code; what changed in the code ${next}.`;
    return `${since}, in the analysis shown: ${summary}. It is older than the code; what changed after it ${next}.`;
  }

  /**
   * Whether the report of the model shown is still to be told without being asked: the first of the visit, and once
   * more for the first new analysis of it (the city from the model file, then the analysis of today).
   */
  private untold(): ChronicleReport | null {
    const c = this.current;
    if (!c || !c.report || c.model.deref() !== this.shown?.deref() || this.told.report === c.report) return null;
    // The same news again (the same analysis read once more) is not told again.
    if (this.told.count > 0 && this.told.summary === chronicleSummary(c.report)) return null;
    if (this.told.count === 0 || (this.told.count === 1 && c.no <= 2)) return c.report;
    return null;
  }

  private tell(report: ChronicleReport): void {
    this.told = { report, summary: chronicleSummary(report), count: this.told.count + 1 };
  }

  /**
   * The line for the result of `codecivitas_open`: the chronicle of the first analysis when it is made within
   * `waitMs` (small models), else a word that `look` will say it. Null on a first visit and when it was told.
   */
  async openLine(waitMs = 1500, stale: StaleAnalysis | null = null): Promise<string | null> {
    if (!this.sol) return null;
    // A newer analysis runs: the report of the model on screen would be about an analysis older than the code.
    if (this.waitingForAnalysis) {
      await this.ready;
      return this.base ? `Since your last visit (${shortTime(this.base.seen.at)}): a new analysis is running; what changed follows in ${TOOL_LOOK} once it is done.` : null;
    }
    // Only a small model is waited for: `open` should not wait seconds for a large one; `look` says it then.
    if (this.run && this.run.model.types.length <= (this.options.mainTypes ?? CHRONICLE_MAIN_TYPES)) await Promise.race([this.settled(), sleep(waitMs)]);
    const report = this.untold();
    if (report) {
      this.tell(report);
      return this.sentence(report, stale);
    }
    if (this.run && this.base) return `What changed since your last visit (${shortTime(this.base.seen.at)}) follows in ${TOOL_LOOK}.`;
    return null;
  }

  /**
   * The lines of `look`: the sentence when it was not told yet (the first of the visit and the first new analysis),
   * nothing else unless asked. `full` (look with changes): everything, the visits before included.
   */
  async lookLines(full = false, stale: StaleAnalysis | null = null): Promise<string[]> {
    if (!this.sol) return [];
    if (this.waitingForAnalysis) {
      await this.ready;
      return this.base ? [`Since your last visit (${shortTime(this.base.seen.at)}): a new analysis is running; what changed follows once it is done (look again then).`] : [];
    }
    await Promise.race([this.settled(), sleep(LOOK_WAIT_MS)]);
    if (this.run && this.base && !full) return [`What changed since your last visit (${shortTime(this.base.seen.at)}) is still being compared; look again in a moment.`];
    const c = this.current && this.current.model.deref() === this.shown?.deref() ? this.current : null;
    const out: string[] = [];
    if (!full) {
      const report = this.untold();
      if (report) {
        this.tell(report);
        const more = chronicleLines(report, { types: 0 }).length > 0 || report.types.length > 0;
        out.push(`${this.sentence(report, stale)}${more ? ` Details: ${TOOL_LOOK} with changes.` : ""}`);
      } else if (this.missing === "unreadable" && this.told.count === 0) {
        this.told = { report: null, summary: "", count: 1 };
        out.push("The record of your last visit could not be read; the chronicle starts again with this visit.");
      }
      return out;
    }
    if (c?.report) {
      this.tell(c.report);
      const r = c.report;
      out.push(`${this.sentence(r)} Compared: the analysis of ${shortTime(r.before.analyzedAt || this.base!.seen.at)} (${r.before.types.toLocaleString("en-US")} types) with the one shown (${shortTime(r.after.analyzedAt || iso(Date.now()))}, ${r.after.types.toLocaleString("en-US")} types).`);
      out.push(...chronicleLines(r));
    } else if (this.missing === "unreadable") out.push("Chronicle: the record of your last visit could not be read; it starts again with this visit.");
    else if (this.missing === "unavailable") out.push("Chronicle: this model is too large to compare without the model worker; no chronicle.");
    else if (!this.base) out.push("Chronicle: this is the first visit recorded for this solution; the next one will say what changed since.");
    const visits = this.earlier.filter((v) => v.end).slice(0, 5);
    if (visits.length > 0) out.push(`Earlier visits: ${visits.map(visitText).join("; ")}.`);
    return out;
  }

  // --- the files --------------------------------------------------------------------------------

  private scheduleSeen(): void {
    if (this.seenTimer || this.closed) return;
    this.seenTimer = setTimeout(() => {
      this.seenTimer = null;
      void this.flush();
    }, this.options.seenWriteMs ?? SEEN_WRITE_MS);
    this.seenTimer.unref();
  }

  private scheduleEnd(): void {
    if (this.endTimer || this.closed) return;
    this.endTimer = setTimeout(() => {
      this.endTimer = null;
      void this.flush();
    }, this.options.endWriteMs ?? END_WRITE_MS);
    this.endTimer.unref();
  }

  /** Writes what is not written yet: the print the user saw last and the visits. Resolves when it is on disk. */
  flush(): Promise<void> {
    if (this.seenTimer) clearTimeout(this.seenTimer);
    if (this.endTimer) clearTimeout(this.endTimer);
    this.seenTimer = this.endTimer = null;
    const sol = this.sol;
    if (!sol || !this.visit.end) return this.writes;
    const seen = this.seen;
    const print = this.dirty && seen ? seen.print : null;
    this.dirty = false;
    const record: SeenRecord | null = seen ? { at: iso(seen.at), visit: this.visit.id, analyzedAt: seen.analyzedAt, types: seen.types, print: seen.print.hash, bytes: seen.print.bytes.byteLength } : null;
    const visit: StoredVisit = { ...this.visit };
    this.writes = this.writes
      .then(() => this.write(sol, record, print, visit))
      .catch((e: unknown) => {
        // The print is written again with the next write.
        if (print && this.seen?.print === print) this.dirty = true;
        this.options.log?.(`could not keep the chronicle: ${(e as Error).message}`);
      });
    return this.writes;
  }

  private async write(sol: NonNullable<typeof this.sol>, seen: SeenRecord | null, print: EncodedPrint | null, visit: StoredVisit): Promise<void> {
    await mkdir(sol.dir, { recursive: true });
    if (print && print.bytes.byteLength <= PRINT_FILE_MAX) {
      const path = join(sol.dir, `${print.hash}.print.json.gz`);
      await atomicWrite(path, print.bytes);
      this.counts.prints++;
    } else if (print) seen = null;
    // Another server on the same solution may have written since: its visits stay, the later print wins. Read and
    // written in one turn under the record's lock (`home-file.ts`), so neither loses a visit of the other.
    const meta = new HomeFile(join(sol.dir, "chronicle.json"));
    const keep = meta.locked(() => {
      const text = meta.read();
      const theirs = text === null ? "none" : text === undefined ? "broken" : parseMeta(text);
      const other = typeof theirs === "object" ? theirs : null;
      const visits = new Map<string, StoredVisit>();
      for (const v of other?.visits ?? []) visits.set(v.id, v);
      visits.set(visit.id, visit);
      const list = [...visits.values()].sort((x, y) => (x.start < y.start ? 1 : x.start > y.start ? -1 : 0)).slice(0, CHRONICLE_VISITS_MAX + 1);
      let kept = seen ?? other?.seen ?? null;
      if (seen && other?.seen && other.seen.at > seen.at && other.seen.visit !== seen.visit) kept = other.seen;
      const file: ChronicleFile = { schema: CHRONICLE_SCHEMA, solution: sol.solution, seen: kept, visits: list };
      meta.write(JSON.stringify(file, null, 1) + "\n");
      return kept;
    });
    this.counts.metas++;
    await pruneStray(sol.dir, keep?.print ?? null);
  }

  /** Writes what is left and stops (the server closes). */
  async close(): Promise<void> {
    this.cancelRun();
    await this.flush();
    this.closed = true;
  }
}

function visitText(v: ChronicleVisit): string {
  const end = shortTime(v.end);
  const start = shortTime(v.start || v.end);
  const span = start.slice(0, 10) === end.slice(0, 10) ? `${start}–${end.slice(11)}` : `${start} – ${end}`;
  const what = v.counts ? chronicleCountsText(v.counts) || "nothing changed" : v.since ? "nothing compared" : "first visit";
  return `${span} (${what})`;
}

async function atomicWrite(path: string, data: string | Uint8Array): Promise<void> {
  // Next to it, then renamed: a crash never leaves half a file.
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, data);
  await rename(temp, path);
}

/** Deletes print files the record does not name, once they are old enough not to be another server's write in progress. */
async function pruneStray(dir: string, keep: string | null): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  const now = Date.now();
  for (const name of names) {
    const m = PRINT_NAME.exec(name) ?? /^[0-9a-f]{16}\.print\.json\.gz\.\d+\.tmp$/.exec(name);
    if (!m || m[1] === keep) continue;
    try {
      const s = await stat(join(dir, name));
      if (now - s.mtimeMs >= STRAY_PRINT_MS) await unlink(join(dir, name));
    } catch {
      // Gone already, or in use: the next write tries again.
    }
  }
}

/**
 * Reads `chronicle.json`: "none" when there is none, "broken" when it cannot be used; every field is checked. Read at
 * once (it is small): a read of this process left open would hold the file while the write of another keeper in this
 * process waits for its rename (Windows), and that wait blocks this process (`home-file.ts`).
 */
async function readMeta(path: string): Promise<ChronicleFile | "none" | "broken"> {
  let text: string;
  try {
    const s = statSync(path);
    if (!s.isFile() || s.size > META_MAX) return "broken";
    text = readFileSync(path, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? "none" : "broken";
  }
  return parseMeta(text);
}

/** The record in the text of `chronicle.json`, every field checked; "broken" when it cannot be used. */
function parseMeta(text: string): ChronicleFile | "broken" {
  if (text.length > META_MAX) return "broken";
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (raw.schema !== CHRONICLE_SCHEMA || !Array.isArray(raw.visits)) return "broken";
    const visits = raw.visits.map(cleanVisit).filter(ok).slice(0, CHRONICLE_VISITS_MAX + 1);
    return { schema: CHRONICLE_SCHEMA, solution: typeof raw.solution === "string" ? raw.solution.slice(0, 1000) : "", seen: cleanSeen(raw.seen), visits };
  } catch {
    return "broken";
  }
}

/** Reads a print file within its limit; null when it is missing, not a file or too large. */
async function readPrint(path: string): Promise<Uint8Array | null> {
  try {
    const s = await stat(path);
    if (!s.isFile() || s.size > PRINT_FILE_MAX) return null;
    return new Uint8Array(await readFile(path));
  } catch {
    return null;
  }
}

const isTime = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e9;

function cleanSeen(raw: unknown): SeenRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  // The print is named by its hash: nothing else may reach the path.
  if (typeof r.print !== "string" || !/^[0-9a-f]{16}$/.test(r.print)) return null;
  if (!isTime(r.at) || typeof r.visit !== "string" || r.visit.length > 100 || !isCount(r.types) || !isCount(r.bytes)) return null;
  const analyzedAt = typeof r.analyzedAt === "string" && (r.analyzedAt === "" || isTime(r.analyzedAt)) ? r.analyzedAt : "";
  return { at: r.at, visit: r.visit, analyzedAt, types: r.types, print: r.print, bytes: r.bytes };
}

const COUNT_KEYS = ["added", "removed", "ambiguous", "renamed", "moved", "regrouped", "reidentified", "changed", "grown", "shrunk", "relations", "weak"] as const;

function cleanVisit(raw: unknown): StoredVisit | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > 100 || !isTime(r.start) || !isTime(r.end) || !isCount(r.types)) return null;
  const v: StoredVisit = { id: r.id, start: r.start, end: r.end, analyzedAt: typeof r.analyzedAt === "string" && isTime(r.analyzedAt) ? r.analyzedAt : "", types: r.types };
  if (isTime(r.since)) v.since = r.since;
  if (r.counts && typeof r.counts === "object") {
    const c = r.counts as Record<string, unknown>;
    if (COUNT_KEYS.every((k) => isCount(c[k]))) v.counts = Object.fromEntries(COUNT_KEYS.map((k) => [k, c[k]])) as unknown as ChronicleCounts;
  }
  if (typeof r.summary === "string" && r.summary.length <= 2000) v.summary = r.summary;
  return v;
}
