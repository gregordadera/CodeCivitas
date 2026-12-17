/**
 * The model worker, main side: one worker thread
 * (`model-thread.ts`) that holds the analysis shown as a parsed model, compares it with the next one after the load, and
 * lays out the city after the steps of proposals.
 *
 * Before, the server kept the model file as bytes from 20,000 types on (182 MB at 100,000 types) and lent them to a
 * comparison worker that read both models again, and the worker of the lots read the model file once more for the first
 * proposal. Now the server moves the bytes it read the file with to this thread right after the load (`hold`); the
 * thread reads them while the windows get the city, and keeps the model. The comparison after the next load finds both
 * models there, the lots of a proposal find the model there. The main thread keeps no bytes.
 *
 * The models travel once and never as objects (structured cloning of a model of 100,000 types costs the main thread 0.5
 * to 1.5 s); what the model in memory has instead of its file (projects, analyses) goes along, and a fingerprint makes
 * sure the thread holds the analysis the server shows. Small models (below the server's `compareWorker`) are not held:
 * the thread reads their file for the first proposal, as the worker of the lots did, and stops after `idleMs` without a
 * job while it holds no model of a comparison. Any doubt (a model that could not be read, a thread that ended) fails the
 * job, and the server compares in the main thread or the preview keeps its free lots, as before.
 */

import { Worker } from "node:worker_threads";
import type {
  ArchitectureInput,
  ArchitectureOfInput,
  CityPackage,
  CityPlan,
  LayoutZoning,
  Model,
  ModelPrint,
  ProposalPreview,
} from "@codecivitas/core";
import { changesFrom, type ModelChanges } from "./changes.js";
import {
  fingerprintOf,
  layoutModelOf,
  MODEL_WORKER,
  PLAN_GONE,
  type BuildChecked,
  type BuildFile,
  type ChronicleRun,
  type LaidPart,
  type LayTimes,
  type ModelSource,
  type ThreadMessage,
  type ThreadReply,
} from "./model-thread.js";
import { pack } from "./parcel.js";
import { groupBoxesOf, type LotAsk, type LotLayout } from "./proposal-lots.js";

/** The worker stops this long after its last job and frees the model it holds, unless it holds one for a comparison. */
export const MODEL_WORKER_IDLE_MS = 120_000;
/** A model without a file at hand is sent as an object only up to this many types (about 40 ms at 2,000). */
export const LOT_CLONE_TYPES_MAX = 5_000;

export interface LotLayoutInput {
  /** The model shown now; the preview was made on it. */
  model: Model;
  /** The file `model` was read from, when it is that file still (its time of change then). */
  file?: { path: string; mtimeMs: number } | null;
  plan: CityPlan;
  zoning: LayoutZoning | null;
  /** The city now shown: which groups grow or give way. */
  city: CityPackage;
  steps: ProposalPreview["steps"];
  asks: LotAsk[];
}

export interface LotLayoutResult extends LotLayout {
  /** Milliseconds the worker spent reading the model for this job (0 when it held it already). */
  readMs: number;
  /** Milliseconds from the call to the answer. */
  totalMs: number;
}

/** What lays out the city after the steps for `ProposalStore`: the worker, or a stand-in in the tests. */
export interface LotLayouts {
  layout(input: LotLayoutInput): Promise<LotLayoutResult>;
}

export interface WorkerComparisonInput {
  /** Both held by the worker (`hold`). */
  before: Model;
  after: Model;
  since: string;
  /** `typeLots` of the previous city; moved to the worker. */
  lots: Float32Array;
}

export interface WorkerComparison {
  /** The changes, as `compareAnalyses` gives them; rejects when the worker fails or the run was cancelled. */
  done: Promise<ModelChanges & { readMs: number }>;
  /** The result is not wanted any more: the worker leaves the comparison out when it did not start yet; `done` rejects. */
  cancel(): void;
}

export interface WorkerChronicle {
  /** The chronicle and the packed print of the model; rejects when the worker fails or the run was cancelled. */
  done: Promise<ChronicleRun & { totalMs: number }>;
  cancel(): void;
}

export interface WorkerArchitecture {
  /** The findings (null for building land) and the time of the computation; rejects when the worker fails or the run was cancelled. */
  done: Promise<{ computed: ArchitectureOfInput | null; ms: number; totalMs: number }>;
  cancel(): void;
}

export interface WorkerFacts {
  /** The lens data of the model (`codeFactsOf`) as JSON (UTF-8) and the time of their computation; rejects when the worker fails, does not hold the model or the run was cancelled. */
  done: Promise<{ text: Uint8Array; ms: number; totalMs: number }>;
  cancel(): void;
}

export interface WorkerFresh {
  /** The land of the fresh layout (metres) and its times; rejects when the worker fails or the run was cancelled. */
  done: Promise<{ land: { width: number; depth: number }; ms: number; readMs: number; totalMs: number; same?: boolean }>;
  cancel(): void;
}

/** A new analysis read and checked in the thread (`ModelWorker.build`). */
export interface WorkerBuild {
  /** The key the thread holds the model under; `bind` the main thread's copy to it. */
  readonly key: number;
  /** What the thread found besides the model; rejects with the `StoreError` code of a model that cannot be used. */
  readonly checked: Promise<BuildChecked & { ms: number }>;
  /** Not wanted any more: what the thread did not do yet is left out, and the model it read goes. */
  cancel(): void;
}

/** The error of a build whose model cannot be used, with the code of its `StoreError`. */
export class BuildRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** A city laid out in the thread (`ModelWorker.lay`), taken part by part. */
export interface WorkerLayout {
  /** How many parts wait in the thread, and what the layout took. */
  readonly done: Promise<{ parts: number; times: LayTimes; totalMs: number }>;
  /** Part `index`; each in a message of its own, so the main thread takes one at a time. */
  part(index: number): Promise<LaidPart>;
  cancel(): void;
}

export interface ModelWorkerOptions {
  idleMs?: number;
  /** Largest model sent as an object when no file is at hand (default `LOT_CLONE_TYPES_MAX`). */
  cloneTypes?: number;
}

interface Job {
  resolve: (reply: Extract<ThreadReply, { ok: true }>) => void;
  reject: (e: Error) => void;
  start: number;
  /** The models the job reads; they are not dropped while it runs. */
  keys: number[];
}

/** Bytes that can be moved to another thread without taking anything else along. */
function movable(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && !(bytes.buffer instanceof SharedArrayBuffer) ? bytes : bytes.slice();
}

/** Where the tests run the TypeScript source: the thread starts through hooks that read it (see `startThread`). */
const FROM_SOURCE = import.meta.url.endsWith(".ts");
const THREAD_URL = new URL(FROM_SOURCE ? "./model-thread.ts" : "./model-thread.js", import.meta.url);

/**
 * The thread from the TypeScript source, for the tests: `model-thread-source.cjs` registers hooks that find `./x.ts`
 * imported as `./x.js`, transform what type stripping cannot, and take `core` from its source, so the thread runs the
 * code under test and no build of `core` is needed. A file of its own so that the build never
 * carries it; the built server starts `model-thread.js` beside this file.
 */
const SOURCE_BOOT = new URL("./model-thread-source.cjs", import.meta.url);

function startThread(): Worker {
  if (!FROM_SOURCE) return new Worker(THREAD_URL, { workerData: MODEL_WORKER });
  const core = new URL("../../core/src/index.ts", import.meta.url).href;
  return new Worker(SOURCE_BOOT, { workerData: MODEL_WORKER, argv: [THREAD_URL.href, core], execArgv: ["--disable-warning=ExperimentalWarning"] });
}

export class ModelWorker implements LotLayouts {
  private worker: Worker | null = null;
  private readonly jobs = new Map<number, Job>();
  private nextJob = 1;
  private nextKey = 1;
  private readonly keys = new WeakMap<Model, number>();
  /** Plans the thread was sent or laid out, by their token there (`lay`): it keeps the last few (`PLANS_KEPT`). */
  private readonly planTokens = new WeakMap<CityPlan, number>();
  private nextPlanToken = 1;
  /** What the running thread holds, by key: the model (weakly) and whether in full (for comparisons). */
  private readonly held = new Map<number, { model: WeakRef<Model> | null; full: boolean }>();
  /** Keys to drop once no job reads them any more. */
  private readonly doomed = new Set<number>();
  /**
   * The city plan, zoning and city the thread lays out on (sent once per key), and the key of the model they belong to.
   * Let go with that model (`sweep`) and when the thread stops (`reset`), so an old city is not held until the next layout.
   */
  private ground: { plan: CityPlan; zoning: LayoutZoning | null; city: CityPackage; key: number; model: number } | null = null;
  private sentGround = 0;
  private idle: NodeJS.Timeout | null = null;
  private closed = false;
  /** How often a worker thread was started (tests, log). */
  starts = 0;
  /** Comparisons and layouts answered by the thread (tests, measurements). */
  readonly counts = { compared: 0, laidOut: 0, held: 0, chronicles: 0, architectures: 0, fresh: 0, facts: 0, chroniclePlansByToken: 0, chroniclePlansPacked: 0 };

  constructor(private readonly options: ModelWorkerOptions = {}) {}

  private keyOf(model: Model): number {
    let key = this.keys.get(model);
    if (key === undefined) {
      key = this.nextKey++;
      this.keys.set(model, key);
    }
    return key;
  }

  /**
   * Gives the thread the model shown, as the bytes of its file as read for `model` (moved: unusable afterwards). It
   * reads them at once and holds the whole model until `retain` lets it go. False when the thread could not take them.
   */
  hold(model: Model, bytes: Uint8Array): boolean {
    if (this.closed) return false;
    const key = this.keyOf(model);
    const source: ModelSource = { bytes: movable(bytes), projects: model.projects, analyses: model.analyses ?? null, fingerprint: fingerprintOf(model) };
    try {
      const worker = this.start();
      worker.postMessage({ kind: "model", key, source } satisfies ThreadMessage, [source.bytes.buffer as ArrayBuffer]);
    } catch (e) {
      // Nothing was moved when the message could not be sent.
      this.held.delete(key);
      return false;
    }
    this.held.set(key, { model: new WeakRef(model), full: true });
    this.doomed.delete(key);
    this.counts.held++;
    this.rest();
    return true;
  }

  /** True when the thread holds `model` in full, so a comparison of it can run there. */
  holds(model: Model): boolean {
    const key = this.keys.get(model);
    return key !== undefined && this.held.get(key)?.full === true;
  }

  /** The thread keeps these models and drops every other one it holds (once no job reads it any more). */
  retain(models: readonly (Model | null | undefined)[]): void {
    const keep = new Set(models.filter((m): m is Model => !!m));
    for (const [key, h] of this.held) {
      // A model the thread builds and the main thread still reads is bound once read, or let go by its build.
      if (h.model === null) continue;
      const m = h.model.deref();
      if (!m || !keep.has(m)) this.doomed.add(key);
    }
    this.sweep();
    this.rest();
  }

  /** Drops what is doomed and no job reads. */
  private sweep(): void {
    if (this.doomed.size === 0) return;
    const busy = new Set<number>();
    for (const j of this.jobs.values()) for (const k of j.keys) busy.add(k);
    const drop = [...this.doomed].filter((k) => !busy.has(k));
    if (drop.length === 0) return;
    for (const k of drop) {
      this.doomed.delete(k);
      this.held.delete(k);
    }
    // The ground of a model that goes goes with it, in the thread too (its key is one of the keys dropped).
    if (this.ground && drop.includes(this.ground.model)) {
      drop.push(this.ground.key);
      this.ground = null;
      this.sentGround = 0;
    }
    this.worker?.postMessage({ kind: "drop", keys: drop } satisfies ThreadMessage);
  }

  /** `compareAnalyses` of two models the thread holds (`hold`). Rejects at once when it holds one of them not. */
  compare(input: WorkerComparisonInput): WorkerComparison {
    let cancel = (): void => {};
    const done = new Promise<ModelChanges & { readMs: number }>((resolve, reject) => {
      if (this.closed || !this.worker || !this.holds(input.before) || !this.holds(input.after)) return reject(new Error("the worker does not hold both models"));
      const worker = this.worker;
      const before = this.keyOf(input.before);
      const after = this.keyOf(input.after);
      const id = this.nextJob++;
      this.jobs.set(id, {
        resolve: (r) => {
          if (r.kind !== "compare") return reject(new Error("not a comparison"));
          this.counts.compared++;
          resolve({ ...changesFrom(r.comparison, r.city, input.since, r.ms, r.cityMs), readMs: r.readMs });
        },
        reject,
        start: performance.now(),
        keys: [before, after],
      });
      cancel = () => {
        if (!this.jobs.delete(id)) return;
        this.worker?.postMessage({ kind: "cancel", job: id } satisfies ThreadMessage);
        reject(new Error("cancelled"));
        this.sweep();
        this.rest();
      };
      if (this.idle) clearTimeout(this.idle);
      this.idle = null;
      worker.ref();
      try {
        worker.postMessage({ kind: "compare", job: id, before, after, since: input.since, lots: input.lots } satisfies ThreadMessage, [input.lots.buffer as ArrayBuffer]);
      } catch (e) {
        this.jobs.delete(id);
        reject(e as Error);
        this.rest();
      }
    });
    // Nobody may wait for a cancelled run; its rejection is no error.
    done.catch(() => {});
    return { done, cancel: () => cancel() };
  }

  /**
   * The city chronicle (`chronicle.ts`): the print of a model the thread holds (`hold`), of the bytes its file was
   * read with (`bytes`, moved; `of` is the model they were read for), a packed print made before (`packed`, copied), or
   * of a print made in the main thread, compared
   * there with the packed print of the last visit (`before`, copied). Rejects at once for a model it does not hold.
   * `plan`: the city plan of the city shown with the model, for the brownfields built on since the last visit; it goes
   * by its token when the thread keeps it (a city laid out there), else packed (a small model).
   */
  chronicle(input: { model: Model } | { print: ModelPrint } | { bytes: Uint8Array; of: Model } | { packed: Uint8Array }, before: Uint8Array | null, since: string, plan: CityPlan | null = null): WorkerChronicle {
    let cancel = (): void => {};
    const done = new Promise<ChronicleRun & { totalMs: number }>((resolve, reject) => {
      if (this.closed) return reject(new Error("the worker is closed"));
      const held = "model" in input;
      const file = "bytes" in input ? { bytes: movable(input.bytes), projects: input.of.projects, fingerprint: fingerprintOf(input.of) } : undefined;
      if (held && (!this.worker || !this.holds(input.model))) return reject(new Error("the worker does not hold the model"));
      const key = held ? this.keyOf(input.model) : null;
      const start = performance.now();
      // The bytes of a model file are moved: that job cannot be sent twice, so its plan goes packed at once.
      const post = (byToken: boolean): void => {
        const id = this.nextJob++;
        const token = plan && byToken && !file ? this.planTokens.get(plan) : undefined;
        this.jobs.set(id, {
          resolve: (r) => {
            if (r.kind !== "chronicle") return reject(new Error("not a chronicle"));
            this.counts.chronicles++;
            const { job: _job, ok: _ok, kind: _kind, ...run } = r;
            resolve({ ...run, totalMs: performance.now() - start });
          },
          // The thread let the plan go meanwhile: sent again in full.
          reject: (e) => (e instanceof BuildRefused && e.code === PLAN_GONE && token !== undefined ? post(false) : reject(e)),
          start,
          keys: key === null ? [] : [key],
        });
        cancel = () => {
          if (!this.jobs.delete(id)) return;
          this.worker?.postMessage({ kind: "cancel", job: id } satisfies ThreadMessage);
          reject(new Error("cancelled"));
          this.sweep();
          this.rest();
        };
        if (this.idle) clearTimeout(this.idle);
        this.idle = null;
        try {
          const worker = this.start();
          worker.ref();
          const planned = token !== undefined ? { planRef: token } : plan ? { plan: pack(plan) } : {};
          if (token !== undefined) this.counts.chroniclePlansByToken++;
          else if (plan) this.counts.chroniclePlansPacked++;
          const message: ThreadMessage = { kind: "chronicle", job: id, model: key, print: "print" in input ? input.print : null, ...(file ? { file } : {}), ...("packed" in input ? { packed: input.packed } : {}), before, since, ...planned };
          // The bytes of a model file are moved, not copied.
          worker.postMessage(message, file ? [file.bytes.buffer as ArrayBuffer] : []);
        } catch (e) {
          this.jobs.delete(id);
          reject(e as Error);
          this.rest();
        }
      };
      post(true);
    });
    done.catch(() => {});
    return { done, cancel: () => cancel() };
  }

  /**
   * The findings of the lens Architecture for a city (`architectureOfInput`), from what `architectureInput` takes of
   * it (copied: the city keeps its arrays). Needs no held model; starts the thread if none runs. The thread makes a
   * comparison or a layout that waits first.
   */
  architecture(city: ArchitectureInput): WorkerArchitecture {
    let cancel = (): void => {};
    const done = new Promise<{ computed: ArchitectureOfInput | null; ms: number; totalMs: number }>((resolve, reject) => {
      if (this.closed) return reject(new Error("the worker is closed"));
      const id = this.nextJob++;
      const start = performance.now();
      this.jobs.set(id, {
        resolve: (r) => {
          if (r.kind !== "architecture") return reject(new Error("not the findings of the lens Architecture"));
          this.counts.architectures++;
          resolve({ computed: r.computed, ms: r.ms, totalMs: performance.now() - start });
        },
        reject,
        start,
        keys: [],
      });
      cancel = () => {
        if (!this.jobs.delete(id)) return;
        this.worker?.postMessage({ kind: "cancel", job: id } satisfies ThreadMessage);
        reject(new Error("cancelled"));
        this.sweep();
        this.rest();
      };
      if (this.idle) clearTimeout(this.idle);
      this.idle = null;
      try {
        const worker = this.start();
        worker.ref();
        worker.postMessage({ kind: "architecture", job: id, city } satisfies ThreadMessage);
      } catch (e) {
        this.jobs.delete(id);
        reject(e as Error);
        this.rest();
      }
    });
    done.catch(() => {});
    return { done, cancel: () => cancel() };
  }

  /**
   * The lens data of a model the thread holds in full (`codeFactsOf`, message `codeFacts`): 0.3 to
   * 0.5 s in one block at Roslyn's compilers when the main thread made them for the first window. Rejects at once for a
   * model it does not hold. Made in the order asked for, not after a comparison: the first window waits for them.
   */
  facts(model: Model): WorkerFacts {
    let cancel = (): void => {};
    const done = new Promise<{ text: Uint8Array; ms: number; totalMs: number }>((resolve, reject) => {
      if (this.closed || !this.worker || !this.holds(model)) return reject(new Error("the worker does not hold the model"));
      const worker = this.worker;
      const key = this.keyOf(model);
      const id = this.nextJob++;
      const start = performance.now();
      this.jobs.set(id, {
        resolve: (r) => {
          if (r.kind !== "facts") return reject(new Error("not the lens data"));
          this.counts.facts++;
          resolve({ text: r.text, ms: r.ms, totalMs: performance.now() - start });
        },
        reject,
        start,
        keys: [key],
      });
      cancel = () => {
        if (!this.jobs.delete(id)) return;
        this.worker?.postMessage({ kind: "cancel", job: id } satisfies ThreadMessage);
        reject(new Error("cancelled"));
        this.sweep();
        this.rest();
      };
      if (this.idle) clearTimeout(this.idle);
      this.idle = null;
      worker.ref();
      try {
        worker.postMessage({ kind: "facts", job: id, model: key } satisfies ThreadMessage);
      } catch (e) {
        this.jobs.delete(id);
        reject(e as Error);
        this.rest();
      }
    });
    done.catch(() => {});
    return { done, cancel: () => cancel() };
  }

  /**
   * A new analysis for the thread to read from the bytes of its file. The bytes are shared, not
   * moved: the main thread reads its own copy of the model from them meanwhile (`jsonSteps`). The thread checks the
   * model as `ModelStore.fromFile` does, holds it in full under `key` and makes its derived model, ready for `lay`;
   * `bind` gives it the main thread's copy once read. Starts the thread if none runs.
   */
  build(file: BuildFile): WorkerBuild {
    const key = this.nextKey++;
    let cancel = (): void => {};
    const checked = new Promise<BuildChecked & { ms: number }>((resolve, reject) => {
      if (this.closed) return reject(new Error("the worker is closed"));
      const id = this.nextJob++;
      this.jobs.set(id, {
        resolve: (r) => {
          if (r.kind !== "checked") return reject(new Error("not a checked model"));
          resolve({ ...r.checked, ms: r.ms });
        },
        reject: (e) => {
          this.forget(key);
          reject(e);
        },
        start: performance.now(),
        keys: [key],
      });
      cancel = () => {
        // The model goes, read or not; a derived model still to be made is not made.
        this.worker?.postMessage({ kind: "cancel", job: id } satisfies ThreadMessage);
        this.forget(key, true);
        if (this.jobs.delete(id)) reject(new Error("cancelled"));
        this.sweep();
        this.rest();
      };
      if (this.idle) clearTimeout(this.idle);
      this.idle = null;
      try {
        const worker = this.start();
        worker.ref();
        // Held from now on (in full), though not yet bound to the main thread's copy.
        this.held.set(key, { model: null, full: true });
        // Bytes of their own (`readTwice`) are moved, shared ones (tests) shared.
        const buffer = file.bytes.buffer;
        const move = !(buffer instanceof SharedArrayBuffer) && file.bytes.byteOffset === 0 && file.bytes.byteLength === buffer.byteLength;
        worker.postMessage({ kind: "build", job: id, key, file } satisfies ThreadMessage, move ? [buffer as ArrayBuffer] : []);
      } catch (e) {
        this.jobs.delete(id);
        this.held.delete(key);
        reject(e as Error);
        this.rest();
      }
    });
    checked.catch(() => {});
    return { key, checked, cancel: () => cancel() };
  }

  /** The main thread's copy of the model a `build` read under `key`: from now on it is the model the thread holds. */
  bind(model: Model, key: number): boolean {
    const h = this.held.get(key);
    if (!h || this.doomed.has(key)) return false;
    h.model = new WeakRef(model);
    this.keys.set(model, key);
    this.counts.held++;
    return true;
  }

  /**
   * A model of a build that is not wanted: it goes once no job reads it. A failed build lets go a model not yet bound;
   * a cancelled one (a newer analysis, `close`) also the one bound already, which is never shown.
   */
  private forget(key: number, bound = false): void {
    const h = this.held.get(key);
    if (h && (h.model === null || bound)) this.doomed.add(key);
    this.sweep();
  }

  /**
   * Lays out a model the thread holds (`hold`, `build`) with a plan and a zoning (`buildCityOn`); the city comes in parts
   * (`part`), each in a message of its own. `derived`: the derived model is the last part (a new analysis).
   */
  lay(input: { model: Model; plan: CityPlan | null; planOnDisk: boolean; zoning: LayoutZoning | null; fold?: boolean; derived: boolean }): WorkerLayout {
    const key = this.keys.get(input.model);
    const pending = new Set<(e: Error) => void>();
    // The jobs of this layout (the lay, a lay sent again, the pulls), for `cancel`.
    const ids = new Set<number>();
    let layJob = 0;
    const done = new Promise<{ parts: number; times: LayTimes; totalMs: number }>((resolve, reject) => {
      if (this.closed || !this.worker || key === undefined || this.held.get(key)?.full !== true) return reject(new Error("the worker does not hold the model"));
      const worker = this.worker;
      const start = performance.now();
      const fail = (e: Error): void => {
        pending.delete(fail);
        reject(e);
      };
      pending.add(fail);
      if (this.idle) clearTimeout(this.idle);
      this.idle = null;
      worker.ref();
      // A plan the thread has (it laid it out, or was sent it) goes by its token: packing and copying the plan of
      // 100,000 types costs the main thread some 40 ms. Sent in full when the thread let it go meanwhile.
      const post = (byToken: boolean): void => {
        const id = (layJob = this.nextJob++);
        ids.add(id);
        const plan = input.plan;
        const known = plan && byToken ? this.planTokens.get(plan) : undefined;
        const planToken = known ?? this.nextPlanToken++;
        if (plan && known === undefined) this.planTokens.set(plan, planToken);
        const outToken = this.nextPlanToken++;
        this.jobs.set(id, {
          resolve: (r) => {
            pending.delete(fail);
            if (r.kind !== "laid") return reject(new Error("not a city"));
            resolve({ parts: r.parts, times: r.times, totalMs: performance.now() - start });
          },
          reject: (e) => {
            if (e instanceof BuildRefused && e.code === PLAN_GONE && known !== undefined && pending.has(fail)) return post(false);
            fail(e);
          },
          start,
          keys: [key],
        });
        try {
          const sent: ThreadMessage = { kind: "lay", job: id, model: key, plan: known === undefined ? pack(plan) : null, planRef: known ?? null, planToken, outToken, planOnDisk: input.planOnDisk, zoning: pack(input.zoning), fold: input.fold === true, derived: input.derived };
          worker.postMessage(sent);
        } catch (e) {
          this.jobs.delete(id);
          fail(e as Error);
          this.rest();
        }
      };
      post(true);
    });
    done.catch(() => {});
    const part = (index: number): Promise<LaidPart> =>
      new Promise<LaidPart>((resolve, reject) => {
        if (this.closed || !this.worker || key === undefined || layJob === 0) return reject(new Error("the worker does not hold the city"));
        const id = this.nextJob++;
        ids.add(id);
        const fail = (e: Error): void => {
          pending.delete(fail);
          reject(e);
        };
        this.jobs.set(id, {
          resolve: (r) => {
            pending.delete(fail);
            if (r.kind !== "part") return reject(new Error("not a part of a city"));
            resolve(r.part);
          },
          reject: fail,
          start: performance.now(),
          keys: [key],
        });
        pending.add(fail);
        this.worker.ref();
        this.worker.postMessage({ kind: "pull", job: id, of: layJob, index } satisfies ThreadMessage);
      });
    const cancel = (): void => {
      if (layJob !== 0) this.worker?.postMessage({ kind: "cancel", job: layJob } satisfies ThreadMessage);
      const waiting = [...pending];
      pending.clear();
      for (const id of ids) this.jobs.delete(id);
      for (const r of waiting) r(new Error("cancelled"));
      this.sweep();
      this.rest();
    };
    return { done, part, cancel };
  }

  /**
   * The land of a fresh layout of the model shown, no plan and with this zoning: how compact the
   * city would be if the user surveyed it anew. A model the thread does not hold is sent as `layout` sends it (its file
   * when at hand, else as an object up to `cloneTypes`) and kept for layouts. The thread measures after the comparisons
   * and layouts that wait. Starts the thread if none runs.
   */
  fresh(input: { model: Model; file?: { path: string; mtimeMs: number } | null; zoning: LayoutZoning | null; fold?: boolean; shown?: { kind: Uint8Array; lot: Float32Array; ways?: string } }): WorkerFresh {
    let cancel = (): void => {};
    const done = new Promise<{ land: { width: number; depth: number }; ms: number; readMs: number; totalMs: number; same?: boolean }>((resolve, reject) => {
      if (this.closed) return reject(new Error("the worker is closed"));
      if (this.idle) clearTimeout(this.idle);
      this.idle = null;
      const id = this.nextJob++;
      const start = performance.now();
      try {
        const worker = this.start();
        const key = this.sendForLayout(worker, input.model, input.file ?? null);
        this.jobs.set(id, {
          resolve: (r) => {
            if (r.kind !== "fresh") return reject(new Error("not the land of a fresh layout"));
            this.counts.fresh++;
            resolve({ land: r.land, ms: r.ms, readMs: r.readMs, totalMs: performance.now() - start, ...(r.same !== undefined ? { same: r.same } : {}) });
          },
          reject: (e) => {
            if (this.held.get(key)?.full === false) this.doomed.add(key);
            reject(e);
          },
          start,
          keys: [key],
        });
        cancel = () => {
          if (!this.jobs.delete(id)) return;
          this.worker?.postMessage({ kind: "cancel", job: id } satisfies ThreadMessage);
          reject(new Error("cancelled"));
          this.sweep();
          this.rest();
        };
        worker.ref();
        worker.postMessage({ kind: "fresh", job: id, model: key, zoning: pack(input.zoning), fold: input.fold === true, ...(input.shown ? { shown: input.shown } : {}) } satisfies ThreadMessage);
      } catch (e) {
        this.jobs.delete(id);
        reject(e as Error);
        this.rest();
      }
    });
    done.catch(() => {});
    return { done, cancel: () => cancel() };
  }

  /**
   * The key of a model for a job that lays it out: one the thread holds (in full, or for layouts); else it is sent, as its
   * file when at hand or as an object up to `cloneTypes`, and held for layouts only (the one held for layouts before goes).
   */
  private sendForLayout(worker: Worker, model: Model, file: { path: string; mtimeMs: number } | null): number {
    const key = this.keyOf(model);
    if (!this.held.has(key)) {
      let source: ModelSource;
      if (file) source = { file, projects: model.projects, fingerprint: fingerprintOf(model) };
      else if (model.types.length <= (this.options.cloneTypes ?? LOT_CLONE_TYPES_MAX)) source = { model: layoutModelOf(model) };
      else throw new Error("the model file is not at hand, and the model is too large to send");
      // The thread holds one model for layouts only: the one before goes.
      for (const [k, h] of this.held) if (!h.full) this.doomed.add(k);
      this.sweep();
      worker.postMessage({ kind: "model", key, source } satisfies ThreadMessage);
      this.held.set(key, { model: new WeakRef(model), full: false });
    }
    this.doomed.delete(key);
    return key;
  }

  /** The plan of a city the thread laid out (the plan part of `lay`), by the token the thread keeps it under. */
  knowPlan(plan: CityPlan, token: number): void {
    this.planTokens.set(plan, token);
  }

  layout(input: LotLayoutInput): Promise<LotLayoutResult> {
    if (this.closed) return Promise.reject(new Error("the worker is closed"));
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const key = this.keyOf(input.model);
    if (this.ground?.plan !== input.plan || this.ground.zoning !== input.zoning || this.ground.city !== input.city || this.ground.model !== key) {
      this.ground = { plan: input.plan, zoning: input.zoning, city: input.city, key: this.nextKey++, model: key };
    }
    const groundKey = this.ground.key;
    const id = this.nextJob++;
    return new Promise<LotLayoutResult>((resolve, reject) => {
      try {
        const worker = this.start();
        this.sendForLayout(worker, input.model, input.file ?? null);
        if (this.sentGround !== groundKey) {
          this.sentGround = groundKey;
          worker.postMessage({ kind: "ground", key: groundKey, plan: input.plan, zoning: input.zoning, groups: groupBoxesOf(input.city), fold: input.city.folded !== undefined } satisfies ThreadMessage);
        }
        const start = performance.now();
        this.jobs.set(id, {
          resolve: (r) => {
            if (r.kind !== "lots") return reject(new Error("not a layout"));
            this.counts.laidOut++;
            resolve({ ...r.layout, readMs: r.readMs, totalMs: performance.now() - start });
          },
          reject: (e) => {
            // The next job sends model and plan again: a file that could not be read now may be readable then.
            if (this.held.get(key)?.full === false) this.doomed.add(key);
            this.sentGround = 0;
            reject(e);
          },
          start,
          keys: [key],
        });
        worker.ref();
        worker.postMessage({ kind: "lots", job: id, model: key, ground: groundKey, steps: input.steps, asks: input.asks } satisfies ThreadMessage);
      } catch (e) {
        this.jobs.delete(id);
        reject(e as Error);
        this.rest();
      }
    });
  }

  /** Stops the worker thread; jobs waiting for it fail, and the models it held are gone. The next job starts a new one. */
  stop(reason = "the worker stopped"): void {
    const w = this.worker;
    this.reset(new Error(reason));
    void w?.terminate();
  }

  /** Stops for good (the server closes). */
  close(): void {
    this.closed = true;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.stop("the worker is closed");
  }

  /** True while a worker thread runs. */
  get running(): boolean {
    return this.worker !== null;
  }

  /** The heap of the thread (measurements); null while none runs. */
  async heapStatistics(): Promise<{ used_heap_size: number; total_heap_size: number } | null> {
    return (await this.worker?.getHeapStatistics()) ?? null;
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const worker = startThread();
    this.worker = worker;
    this.starts++;
    this.held.clear();
    this.doomed.clear();
    this.sentGround = 0;
    worker.on("message", (reply: ThreadReply) => {
      if (this.worker !== worker) return;
      const job = this.jobs.get(reply.job);
      if (!job) return;
      this.jobs.delete(reply.job);
      if (reply.ok) job.resolve(reply);
      else job.reject(reply.code ? new BuildRefused(reply.code, reply.error) : new Error(reply.error));
      this.sweep();
      this.rest();
    });
    worker.on("error", (e) => {
      if (this.worker === worker) this.reset(e);
    });
    worker.on("exit", (code) => {
      if (this.worker === worker) this.reset(new Error(`the worker ended (${code})`));
    });
    return worker;
  }

  /**
   * No job waits: the thread may end with the process. It stops after `idleMs` unless it holds a model in full, which
   * the next comparison needs (the file of the previous analysis is gone by then).
   */
  private rest(): void {
    if (this.jobs.size > 0 || !this.worker) return;
    this.worker.unref();
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if ([...this.held.values()].some((h) => h.full)) return;
    this.idle = setTimeout(() => {
      this.idle = null;
      if (this.jobs.size === 0 && ![...this.held.values()].some((h) => h.full)) this.stop("idle");
    }, this.options.idleMs ?? MODEL_WORKER_IDLE_MS);
    this.idle.unref();
  }

  private reset(error: Error): void {
    this.worker = null;
    this.ground = null;
    this.held.clear();
    this.doomed.clear();
    this.sentGround = 0;
    const waiting = [...this.jobs.values()];
    this.jobs.clear();
    for (const j of waiting) j.reject(error);
  }
}
