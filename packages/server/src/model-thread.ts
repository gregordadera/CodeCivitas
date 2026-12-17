/**
 * The thread of the model worker: it holds the analysis
 * shown, and while a comparison waits the one before it, as parsed models, compares two of them after a load, and lays
 * out the city after the steps of proposals. `ModelWorker` in `model-worker.ts` is the main side.
 *
 * A model reaches the thread once, right after the server loaded it: as the bytes of its file as the server read them
 * (moved, not copied), with the projects and analyses of the model in memory (the server may have added the references
 * from the project files) and a fingerprint. The thread reads them at once, while the windows get the new city. The next
 * comparison then reads nothing: the previous model is held already, the new one was read while the server laid it out.
 * The layout of a proposal reads nothing either. Small models, which are not compared here, reach the thread only with
 * the first proposal: as their file (path and time of change; the thread reads it) or, without a file, as an object.
 *
 * Work that is outdated before it starts is left out: a model dropped or replaced before it was read is not read, a
 * comparison cancelled before it started is not made. So a new analysis during the reading or the comparison of the
 * previous one costs the thread the step it is in, not the steps after it. `ModelThread` is the logic, free of the
 * thread around it; the end of this module is the thread's entry. It imports nothing of the server but
 * `proposal-lots.ts` and `chronicle-print.ts`, which import nothing of the server either. It also makes the city
 * chronicle (`chronicle.ts`): the print of the model shown, compared with the print of the last visit.
 *
 * And it computes the findings of the lens Architecture for a city (`architectureOfInput`, 0.4 s at 100,000 types),
 * from what the server sends of the city right after its layout: the first `look` in that lens then finds them made.
 * That job needs no held model, and it waits while a comparison or a layout waits behind it: those answer the agent
 * and the window, the findings only the lens.
 *
 * And it builds the city of a large model, so the main thread never blocks for it: `build` reads
 * a new analysis from the bytes of its file (shared with the main thread, which reads its own copy of the model from the
 * same bytes meanwhile), checks it as `ModelStore.fromFile` does (`prepareModel`), holds it and makes the derived model
 * and the analysis of use; `lay` lays a held model out with the plan and the zoning the server chose (`buildCityOn`)
 * and keeps the answer in parts (city text, city, plan, derived model), which the server takes one at a time (`pull`),
 * each in a turn of its own. The derived model and the analysis of use of the model laid out last are kept, so a
 * re-layout (the build mode, a suggestion of the agent) costs only the layout.
 */

import { readFileSync, statSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import {
  architectureOfInput,
  buildCity,
  buildCityOn,
  chronicleOf,
  cityChanges,
  compareModels,
  deriveModel,
  encodeCity,
  normalizeModel,
  printOf,
  readUsage,
  withPrintLots,
  type ChronicleReport,
  type CityPackage,
  type CityChanges,
  type CityPlan,
  type Derived,
  type LayoutReport,
  type LayoutZoning,
  type LotBox,
  type Model,
  type ModelComparison,
  type ModelPrint,
  type ProposalPreview,
  type ArchitectureInput,
  type ArchitectureOfInput,
  type UsageReading,
} from "@codecivitas/core";
import { decodePrint, encodePrint, type EncodedPrint } from "./chronicle-print.js";
import { codeFactsOf } from "./code-facts.js";
import { buffersOf, pack, unpack } from "./parcel.js";
import { layoutLots, type GroupBoxes, type LotAsk, type LotLayout } from "./proposal-lots.js";
import { samePlan } from "./plans.js";
import { waysPrint } from "./resurvey.js";
import { heldModelOf, modelJsonOf, prepareModel, StoreError, type PreparedModel } from "./store.js";

/** `workerData` of the thread, so that importing this module elsewhere (the main side, a test runner's thread) starts nothing. */
export const MODEL_WORKER = "codecivitas.model";

/** What makes sure a model read from its file is the model in memory. */
export interface ModelFingerprint {
  types: number;
  edges: number;
  members: number;
  analyzedAt: string;
  first: string;
  last: string;
}

export function fingerprintOf(model: Model): ModelFingerprint {
  return {
    types: model.types.length,
    edges: model.edges.length,
    members: model.members?.length ?? 0,
    analyzedAt: model.source.analyzedAt ?? "",
    first: model.types[0]?.id ?? "",
    last: model.types.at(-1)?.id ?? "",
  };
}

/**
 * What differs between two fingerprints, for the log ("edges 50028 here, 48337 there"); null when they agree. A model
 * read twice from one file differs only when one reading made it another model than the other, so
 * the log names what to look for.
 */
export function fingerprintDiff(here: ModelFingerprint, there: ModelFingerprint): string | null {
  const out: string[] = [];
  for (const k of ["types", "edges", "members", "analyzedAt", "first", "last"] as const) {
    if (here[k] !== there[k]) out.push(`${k} ${JSON.stringify(here[k])} here, ${JSON.stringify(there[k])} there`);
  }
  return out.length > 0 ? out.join("; ") : null;
}

/** Throws when the model read here is not the one the fingerprint was made of (`what` says which), naming what differs. */
export function checkFingerprint(model: Model, fingerprint: ModelFingerprint, what: string): void {
  const diff = fingerprintDiff(fingerprintOf(model), fingerprint);
  if (diff !== null) throw new Error(`${what} (${diff})`);
}

/** Only what the layout reads (as `modelAfterSteps` gives it): the members and analyses can go. */
export function layoutModelOf(model: Model): Model {
  return { schema: model.schema, source: model.source, projects: model.projects, types: model.types, edges: model.edges };
}

/** How a model reaches the thread. */
export type ModelSource =
  /** The model file as the server read it, for comparisons and layouts: the whole model is held. */
  | { bytes: Uint8Array; projects: Model["projects"]; analyses: Model["analyses"] | null; fingerprint: ModelFingerprint }
  /** The model file to be read by the thread, for layouts only (small models). */
  | { file: { path: string; mtimeMs: number }; projects: Model["projects"]; fingerprint: ModelFingerprint }
  /** The model itself, as far as the layout reads it (small models without a file at hand). */
  | { model: Model };

/** Messages to the thread, answered in the order they come; jobs once each. */
export type ThreadMessage =
  | { kind: "model"; key: number; source: ModelSource }
  | { kind: "drop"; keys: number[] }
  | { kind: "ground"; key: number; plan: CityPlan; zoning: LayoutZoning | null; groups: GroupBoxes; fold: boolean }
  | { kind: "lots"; job: number; model: number; ground: number; steps: ProposalPreview["steps"]; asks: LotAsk[] }
  /** `lots`: the lot of every type of the previous model in the previous city, by its index in its types (NaN: none). */
  | { kind: "compare"; job: number; before: number; after: number; since: string; lots: Float32Array }
  /**
   * The city chronicle: the print of a held model (`model`), of the bytes of its file (`file`), a packed print
   * made before (`packed`, a new visit on the model shown) or a print made in the main thread (`print`), compared with
   * the packed print of the last visit (`before`; null on a first visit). The city plan of the city shown (brownfields
   * built on, `ModelPrint.lots`) comes packed (`plan`) or as the token of one the thread keeps
   * (`planRef`; refused with `PLAN_GONE` when it let that one go); without either, nothing is said of brownfields built
   * on. A print made in the main thread has its lots already.
   */
  | { kind: "chronicle"; job: number; model: number | null; print: ModelPrint | null; file?: ChronicleBytes; packed?: Uint8Array; before: Uint8Array | null; since: string; plan?: unknown; planRef?: number | null }
  /** The findings of the lens Architecture for a city (`architectureOfInput`); needs no model. */
  | { kind: "architecture"; job: number; city: ArchitectureInput }
  /** The lens data of a held model (`codeFactsOf`). */
  | { kind: "facts"; job: number; model: number }
  /**
   * The land of a fresh layout of a held model (no plan, the zoning given, packed): how compact the city would be if the
   * user surveyed it anew. Nothing of the layout is kept.
   */
  | {
      kind: "fresh";
      job: number;
      model: number;
      zoning: unknown;
      /** `LayoutOptions.fold`, as the city shown. */
      fold: boolean;
      /** The kinds and lots of the city shown: the reply says whether the fresh layout puts every building where it stands.
 * */
      shown?: { kind: Uint8Array; lot: Float32Array; ways?: string };
    }
  /**
   * A new analysis from the bytes of its file: read and checked (`prepareModel`), held under `key` in full, then
   * its derived model and analysis of use are made, ready for `lay`.
   */
  | { kind: "build"; job: number; key: number; file: BuildFile }
  /**
   * Lays out a held model with the plan and the zoning (`buildCityOn`). The answer (`laid`) names how many parts wait;
   * each is taken with a `pull`. `derived`: the derived model is one of them (a new analysis; a re-layout keeps its own).
   * The plan comes packed (`plan`), kept under `planToken`, or as the token of one the thread keeps (`planRef`; refused
   * with `PLAN_GONE` when it let that one go). A new plan is kept under `outToken`. `planOnDisk`: the plan sent is the
   * one in the plan file, so a layout that keeps it needs no text of it.
   */
  | { kind: "lay"; job: number; model: number; plan: unknown; planRef: number | null; planToken: number; outToken: number; planOnDisk: boolean; zoning: unknown; fold: boolean; derived: boolean }
  /** Part `index` of the answer of the `lay` job `of`; the last one ends it. */
  | { kind: "pull"; job: number; of: number; index: number }
  /** The job is not wanted any more: left out when it did not start yet. */
  | { kind: "cancel"; job: number }
  /** Inside the thread, after `build`: the derived model and the analysis of use of the model it read. */
  | { kind: "ready"; key: number; job: number };

/**
 * The bytes of a model file for `build`: a copy of its own, moved here and freed once read, or
 * shared with the main thread (`SharedArrayBuffer`), which reads its own copy of the model meanwhile.
 */
export interface BuildFile {
  bytes: Uint8Array;
  /** The model file: where a solution folder is looked for when none is given (`prepareModel`). */
  path: string;
  solutionDir: string | null;
  modelsDir: string | null;
  projectFiles: boolean;
}

/** What `build` found besides the model, for the store of the main thread (`PreparedModel` without the model). */
export type BuildChecked = Omit<PreparedModel, "model"> & { fingerprint: ModelFingerprint; types: number };

/** What `lay` took, for the log and the measurements (ms). */
export interface LayTimes {
  /** The derived model and the analysis of use, when they were not made before. */
  derive: number;
  layout: number;
  /** `encodeCity`, the text of the city message and the parts. */
  pack: number;
}

/** The parts of the answer of `lay`, in this order. */
export type LaidPart =
  | { kind: "text"; cityText: Uint8Array; encoded: unknown }
  | { kind: "city"; city: unknown }
  /**
   * The plan of the city and the report of its layout. `same`: the plan is the one sent (as JSON) and does not come along,
   * nor its text unless the file holds another one (`planOnDisk` false); else the plan (packed) and its JSON text, as
   * `writePlan` writes it. `token`: the plan in the thread.
   */
  | { kind: "plan"; same: boolean; token: number; plan: unknown; text: Uint8Array | null; report: LayoutReport }
  | { kind: "derived"; derived: unknown };

export type ThreadReply =
  | { job: number; ok: true; kind: "lots"; layout: LotLayout; readMs: number }
  | { job: number; ok: true; kind: "compare"; comparison: ModelComparison; city: CityChanges; ms: number; cityMs: number; readMs: number }
  | ({ job: number; ok: true; kind: "chronicle" } & ChronicleRun)
  /** `computed`: null for building land. `ms`: the computation. */
  | { job: number; ok: true; kind: "architecture"; computed: ArchitectureOfInput | null; ms: number }
  /** The lens data of a held model as the JSON a window gets (UTF-8, moved); `ms`: their computation and writing. */
  | { job: number; ok: true; kind: "facts"; text: Uint8Array; ms: number }
  /** The land of the fresh layout, metres; `ms` the layout, `readMs` the reading of the model when this job read it. */
  | { job: number; ok: true; kind: "fresh"; land: { width: number; depth: number }; ms: number; readMs: number; same?: boolean }
  | { job: number; ok: true; kind: "checked"; checked: BuildChecked; ms: number }
  | { job: number; ok: true; kind: "laid"; parts: number; times: LayTimes }
  | { job: number; ok: true; kind: "part"; part: LaidPart }
  /** `code`: the `StoreError` of a model that cannot be used (`build`), told to the user as the main thread would. */
  | { job: number; ok: false; error: string; code?: string };

/** The error code of a `lay` whose `planRef` the thread does not keep any more: the main thread sends the plan again. */
export const PLAN_GONE = "plan-gone";

/** Plans a thread keeps for `lay` by token: the last ones sent or laid out. */
const PLANS_KEPT = 4;

/** The buffers a reply moves to the main thread instead of copying (`ModelThread.step`'s replies; the thread's entry). */
const moved = new WeakMap<object, ArrayBuffer[]>();

export function transferOf(reply: ThreadReply): ArrayBuffer[] {
  return moved.get(reply) ?? [];
}

/**
 * A model the thread does not hold, for the chronicle: the bytes the server read its file with (moved; the file is not
 * read again, which on Windows could keep the next export from replacing it), with the projects of the model in memory
 * and a fingerprint, as `ModelSource` has them. Read for the job and not held afterwards.
 */
export interface ChronicleBytes {
  bytes: Uint8Array;
  projects: Model["projects"];
  fingerprint: ModelFingerprint;
}

/** What a chronicle job gives back, in the thread or in the main thread (`runChronicle`). */
export interface ChronicleRun {
  /** Null on a first visit, or when the print of the last visit could not be read (`unreadable`). */
  report: ChronicleReport | null;
  unreadable: boolean;
  /** The packed print of the model now: the last visit for the next one. */
  print: EncodedPrint;
  types: number;
  analyzedAt: string;
  /** Milliseconds: making the print of the model, reading the old one and comparing, packing the new one. */
  printMs: number;
  compareMs: number;
  encodeMs: number;
}

/**
 * The chronicle job itself, without the thread around it. `before` is the packed print of the last visit; `plan` the city
 * plan of the city shown with `print`, for the brownfields built on since (the print has its lots already).
 */
export function runChronicle(print: ModelPrint, before: Uint8Array | null, since: string, printMs = 0, plan: CityPlan | null = null): ChronicleRun {
  const start = performance.now();
  const old = before ? decodePrint(before) : null;
  const report = old ? chronicleOf(old, print, { since, plan }) : null;
  const compareMs = performance.now() - start;
  const packed = encodePrint(print);
  return { report, unreadable: before !== null && old === null, print: packed, types: print.types.length, analyzedAt: print.analyzedAt ?? "", printMs, compareMs, encodeMs: performance.now() - start - compareMs };
}

interface Held {
  model: Model | null;
  /** The whole model (members and analyses), as the comparison needs it; else only what the layout reads. */
  full: boolean;
  /** Why it could not be read: "is not the analysis in memory", "changed since it was read", … */
  error: string | null;
  /** Milliseconds it took to read, counted once for the first job that needed it. */
  readMs: number;
}

/** The logic of the thread: holds models and the ground of the layout, runs the jobs in order. */
export class ModelThread {
  private readonly models = new Map<number, Held>();
  private ground: { key: number; plan: CityPlan; zoning: LayoutZoning | null; groups: GroupBoxes; fold: boolean } | null = null;
  private readonly queue: ThreadMessage[] = [];
  /** The derived model and the analysis of use of the model built or laid out last, by its key (one at most). */
  private made: { key: number; derived: Derived; usage: UsageReading } | null = null;
  /** The answers of `lay` jobs, waiting to be pulled part by part, and the buffers they may move. */
  private readonly parcels = new Map<number, LaidPart[]>();
  private readonly parcelBuffers = new Map<number, Set<ArrayBuffer>>();
  /** Builds whose derived model is still to be made (`ready`); a cancel takes the job out. */
  private readonly readyFor = new Set<number>();
  /** Plans sent or laid out last, by token (`PLANS_KEPT`), so the main thread need not send them again. */
  private readonly plans = new Map<number, CityPlan>();
  /** Models read and jobs run or left out (tests). */
  readonly counts = { read: 0, skipped: 0, compared: 0, laidOut: 0, cancelled: 0, chronicles: 0, architectures: 0, facts: 0, deferred: 0, built: 0, cities: 0, derived: 0, fresh: 0 };

  /** `readFile`: a model file as bytes (the thread reads every model through `modelJsonOf`), or as text (tests). */
  constructor(private readonly readFile: (path: string) => ({ bytes: Uint8Array } | { text: string }) & { mtimeMs: number }) {}

  receive(message: ThreadMessage): void {
    this.queue.push(message);
  }

  /** True while messages wait. */
  get waiting(): boolean {
    return this.queue.length > 0;
  }

  /** The keys of the models held (tests). */
  get held(): number[] {
    return [...this.models.keys()];
  }

  /**
   * Takes the light messages at the head of the queue and at most one that costs time (reading a model, a comparison,
   * a layout), and gives the replies. Between two steps the thread receives what came meanwhile, so a cancel or a drop
   * that came while one step ran keeps the next ones from running.
   */
  step(): ThreadReply[] {
    const out: ThreadReply[] = [];
    // The parts of a city are taken first, wherever they wait: the server waits for them to show it.
    for (let i = 0; i < this.queue.length; i++) {
      const m = this.queue[i]!;
      if (m.kind !== "pull") continue;
      this.queue.splice(i--, 1);
      out.push(this.pull(m));
    }
    for (let m = this.queue.shift(); m !== undefined; m = this.queue.shift()) {
      if (m.kind === "drop") {
        for (const k of m.keys) this.models.delete(k);
        // The ground of a model that went is named among the keys (`ModelWorker.sweep`).
        if (this.ground && m.keys.includes(this.ground.key)) this.ground = null;
        if (this.made && m.keys.includes(this.made.key)) this.made = null;
        continue;
      }
      if (m.kind === "cancel") {
        // A city not taken any more; a build that read its model makes nothing more of it.
        this.parcels.delete(m.job);
        this.parcelBuffers.delete(m.job);
        this.readyFor.delete(m.job);
        continue;
      }
      if (m.kind === "pull") {
        out.push(this.pull(m));
        continue;
      }
      if (m.kind === "ready") {
        if (!this.readyFor.delete(m.job) || !this.models.get(m.key)?.model || this.made?.key === m.key) continue;
        this.ready(m.key);
        return out;
      }
      if (m.kind === "build" || m.kind === "lay") {
        const job = m.job;
        if (this.queue.some((x) => x.kind === "cancel" && x.job === job)) {
          this.counts.cancelled++;
          out.push({ job, ok: false, error: "cancelled" });
          continue;
        }
        out.push(m.kind === "build" ? this.build(m) : this.lay(m));
        return out;
      }
      if (m.kind === "ground") {
        this.ground = { key: m.key, plan: m.plan, zoning: m.zoning, groups: m.groups, fold: m.fold };
        continue;
      }
      if (m.kind === "model") {
        const key = m.key;
        // Dropped or sent again before it was read: not read at all.
        if (this.queue.some((x) => (x.kind === "drop" && x.keys.includes(key)) || (x.kind === "model" && x.key === key))) {
          this.counts.skipped++;
          continue;
        }
        this.models.set(key, this.read(m.source));
        this.counts.read++;
        return out;
      }
      if (m.kind === "compare" || m.kind === "chronicle" || m.kind === "architecture" || m.kind === "fresh" || m.kind === "facts") {
        const job = m.job;
        if (this.queue.some((x) => x.kind === "cancel" && x.job === job)) {
          this.counts.cancelled++;
          out.push({ job, ok: false, error: "cancelled" });
          continue;
        }
        // The findings of a lens and the measure of a fresh layout wait for a comparison or a layout behind them: the
        // agent and the window wait for those. The lens data do not: the first window waits for them.
        if ((m.kind === "architecture" || m.kind === "fresh") && this.queue.some((x) => (x.kind === "compare" || x.kind === "lots" || x.kind === "build" || x.kind === "lay") && !this.queue.some((c) => c.kind === "cancel" && c.job === x.job))) {
          this.counts.deferred++;
          this.queue.push(m);
          continue;
        }
        out.push(m.kind === "compare" ? this.compare(m) : m.kind === "chronicle" ? this.chronicle(m) : m.kind === "fresh" ? this.fresh(m) : m.kind === "facts" ? this.facts(m) : this.architecture(m));
        return out;
      }
      out.push(this.lots(m));
      return out;
    }
    return out;
  }

  private read(source: ModelSource): Held {
    const start = performance.now();
    const held: Held = { model: null, full: false, error: null, readMs: 0 };
    try {
      if ("model" in source) held.model = source.model;
      else if ("bytes" in source) {
        // Read as the server reads it (`modelJsonOf`, in pieces beyond 64 MB, and `heldModelOf`): else the fingerprint
        // differs from that of the model in memory.
        const model = heldModelOf(modelJsonOf(source.bytes));
        // The bytes are freed now, not with the next major collection of this thread, which may be minutes away when
        // it waits for the next job (182 MB at 100,000 types).
        (source.bytes.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer }).transfer?.(0);
        model.projects = source.projects;
        if (source.analyses) model.analyses = source.analyses;
        else delete model.analyses;
        checkFingerprint(model, source.fingerprint, "is not the analysis in memory");
        held.model = model;
        held.full = true;
      } else {
        const file = this.readFile(source.file.path);
        if (file.mtimeMs !== source.file.mtimeMs) throw new Error("changed since it was read");
        const model = heldModelOf("bytes" in file ? modelJsonOf(file.bytes) : (JSON.parse(file.text) as Model));
        model.projects = source.projects;
        checkFingerprint(model, source.fingerprint, "is not the analysis in memory");
        held.model = layoutModelOf(model);
      }
    } catch (e) {
      held.error = (e as Error).message;
    }
    held.readMs = performance.now() - start;
    return held;
  }

  /** The held model of a key for a job, or why there is none. */
  private modelOf(key: number, which: string, full: boolean): Held {
    const held = this.models.get(key);
    if (!held) throw new Error(`no ${which} for the job`);
    if (held.error || !held.model) throw new Error(`the ${which} file ${held.error ?? "could not be read"}`);
    if (full && !held.full) throw new Error(`the ${which} is not held in full`);
    return held;
  }

  /** The comparison of two held models, as `compareAnalyses` makes it in the main thread. */
  private compare(m: Extract<ThreadMessage, { kind: "compare" }>): ThreadReply {
    try {
      const before = this.modelOf(m.before, "previous model", true).model!;
      const held = this.modelOf(m.after, "new model", true);
      const after = held.model!;
      const readMs = held.readMs;
      held.readMs = 0;
      const at = new Map<string, number>();
      before.types.forEach((t, k) => at.set(t.id, k));
      const lotOf = (id: string): LotBox | undefined => {
        const k = at.get(id);
        if (k === undefined || Number.isNaN(m.lots[k * 4])) return undefined;
        return [m.lots[k * 4]!, m.lots[k * 4 + 1]!, m.lots[k * 4 + 2]!, m.lots[k * 4 + 3]!];
      };
      const start = performance.now();
      const comparison = compareModels(before, after);
      const ms = performance.now() - start;
      const city = cityChanges(comparison, before, after, { since: m.since, lotOf });
      const cityMs = performance.now() - start - ms;
      this.counts.compared++;
      return { job: m.job, ok: true, kind: "compare", comparison, city, ms, cityMs, readMs };
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message };
    }
  }

  /** The city chronicle of a held model or of a print made in the main thread, against the print of the last visit. */
  private chronicle(m: Extract<ThreadMessage, { kind: "chronicle" }>): ThreadReply {
    try {
      const start = performance.now();
      let plan: CityPlan | null = null;
      if (m.planRef !== undefined && m.planRef !== null) {
        const kept = this.plans.get(m.planRef);
        if (!kept) return { job: m.job, ok: false, error: "the thread does not keep that plan any more", code: PLAN_GONE };
        plan = kept;
      } else if (m.plan) plan = unpack(m.plan) as CityPlan | null;
      // A print made before (a new visit on the model shown) takes the lots of the plan shown now.
      const made = m.packed ? decodePrint(m.packed) : null;
      const print = m.print ?? (made && plan ? withPrintLots(made, plan) : made) ?? printOf(m.file ? this.chronicleModel(m.file) : this.modelOf(m.model ?? -1, "model", true).model!, { plan });
      const run = runChronicle(print, m.before, m.since, m.print ? 0 : performance.now() - start, plan);
      this.counts.chronicles++;
      return { job: m.job, ok: true, kind: "chronicle", ...run };
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message };
    }
  }

  /** The findings of the lens Architecture for a city; nothing of it is kept here. */
  private architecture(m: Extract<ThreadMessage, { kind: "architecture" }>): ThreadReply {
    try {
      const start = performance.now();
      const computed = architectureOfInput(m.city);
      this.counts.architectures++;
      return { job: m.job, ok: true, kind: "architecture", computed, ms: performance.now() - start };
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message };
    }
  }

  /** The lens data of a held model (`codeFactsOf`), made here so the main thread does not block for them. */
  private facts(m: Extract<ThreadMessage, { kind: "facts" }>): ThreadReply {
    try {
      const model = this.modelOf(m.model, "model", true).model!;
      const start = performance.now();
      // Written as JSON here: handed over as objects, reading them back held the main thread 50 to
      // 80 ms in one block (RavenDB: 8.4 MB). As bytes they are moved, read in short turns and sent to windows as they are.
      const text = new TextEncoder().encode(JSON.stringify(codeFactsOf(model)));
      this.counts.facts++;
      const reply: ThreadReply = { job: m.job, ok: true, kind: "facts", text, ms: performance.now() - start };
      moved.set(reply, [text.buffer as ArrayBuffer]);
      return reply;
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message };
    }
  }

  /**
   * The land of a fresh layout of a held model: with its derived model when it is held in full (kept for its layouts, as
   * `lay` keeps it), else laid out from what the layout reads. Nothing of the city is kept.
   */
  private fresh(m: Extract<ThreadMessage, { kind: "fresh" }>): ThreadReply {
    try {
      const held = this.modelOf(m.model, "model", false);
      const readMs = held.readMs;
      held.readMs = 0;
      const zoning = unpack(m.zoning) as LayoutZoning | null;
      const start = performance.now();
      let city: CityPackage;
      if (held.full) {
        const { derived, usage } = this.ready(m.model);
        city = buildCityOn(held.model!, derived, usage, { plan: null, zoning, fold: m.fold }).city;
      } else city = buildCity(held.model!, { plan: null, zoning, fold: m.fold }).city;
      this.counts.fresh++;
      const same = m.shown ? sameLots(m.shown, city) : undefined;
      return { job: m.job, ok: true, kind: "fresh", land: { width: city.lot[2]!, depth: city.lot[3]! }, ms: performance.now() - start, readMs, ...(same !== undefined ? { same } : {}) };
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message };
    }
  }

  /** The model of a chronicle from the bytes of its file; it must be the analysis in memory. Not held afterwards. */
  private chronicleModel(file: ChronicleBytes): Model {
    const model = heldModelOf(modelJsonOf(file.bytes));
    (file.bytes.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer }).transfer?.(0);
    model.projects = file.projects;
    checkFingerprint(model, file.fingerprint, "the model file is not the analysis in memory");
    return model;
  }

  /** A new analysis read from the bytes of its file and checked as `ModelStore.fromFile` checks it; held in full. */
  private build(m: Extract<ThreadMessage, { kind: "build" }>): ThreadReply {
    const start = performance.now();
    try {
      const f = m.file;
      const bytes = Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength);
      let prepared: PreparedModel;
      try {
        prepared = prepareModel(bytes, f.path, f.solutionDir, { ...(f.modelsDir ? { modelsDir: f.modelsDir } : {}), projectFiles: f.projectFiles });
      } finally {
        // Freed now, not with the next major collection of this thread.
        const buffer = f.bytes.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer };
        if (!(buffer instanceof SharedArrayBuffer)) buffer.transfer?.(0);
      }
      const { model, ...rest } = prepared;
      this.models.set(m.key, { model, full: true, error: null, readMs: 0 });
      // The derived model and the analysis of use next, before anything else that waits (the layout needs them).
      this.readyFor.add(m.job);
      this.queue.unshift({ kind: "ready", key: m.key, job: m.job });
      this.counts.built++;
      return { job: m.job, ok: true, kind: "checked", checked: { ...rest, fingerprint: fingerprintOf(model), types: model.types.length }, ms: performance.now() - start };
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message, ...(e instanceof StoreError ? { code: e.code } : {}) };
    }
  }

  /** The derived model and the analysis of use of a held model, kept for its layouts; those of another model go. */
  private ready(key: number): { derived: Derived; usage: UsageReading } {
    if (this.made?.key === key) return this.made;
    const model = this.modelOf(key, "model", true).model!;
    this.made = null;
    const made = { key, derived: deriveModel(normalizeModel(model)), usage: readUsage(model) };
    this.made = made;
    this.counts.derived++;
    return made;
  }

  /** The city of a held model with a plan and a zoning, in parts for the main thread (`pull`). */
  private lay(m: Extract<ThreadMessage, { kind: "lay" }>): ThreadReply {
    try {
      const t0 = performance.now();
      const model = this.modelOf(m.model, "model", true).model!;
      const { derived, usage } = this.ready(m.model);
      const t1 = performance.now();
      // Packed by the main thread (`pack`): the plan travels as a few strings and arrays, or by its token.
      let plan: CityPlan | null;
      if (m.planRef !== null) {
        const kept = this.plans.get(m.planRef);
        if (!kept) return { job: m.job, ok: false, error: "the thread does not keep that plan any more", code: PLAN_GONE };
        plan = kept;
      } else plan = unpack(m.plan) as CityPlan | null;
      if (plan) this.keepPlan(m.planToken, plan);
      const zoning = unpack(m.zoning) as LayoutZoning | null;
      const built = buildCityOn(model, derived, usage, { plan, zoning, fold: m.fold });
      const t2 = performance.now();
      const encoded = encodeCity(built.city);
      // The message the hub sends, as it would write it.
      const cityText = new TextEncoder().encode(JSON.stringify({ type: "city", city: encoded }));
      const transfer = new Set<ArrayBuffer>([cityText.buffer as ArrayBuffer]);
      const city = pack(built.city, transfer);
      // What the thread keeps (the derived model) is copied, never moved: a city that shares an array with it would
      // otherwise take it away.
      for (const b of buffersOf(derived)) transfer.delete(b);
      const parts: LaidPart[] = [
        { kind: "text", cityText, encoded: pack(encoded) },
        { kind: "city", city },
        this.planPart(plan, built.plan, built.report, m, transfer),
      ];
      if (m.derived) parts.push({ kind: "derived", derived: pack(derived) });
      this.parcels.set(m.job, parts);
      this.parcelBuffers.set(m.job, transfer);
      this.counts.cities++;
      const t3 = performance.now();
      return { job: m.job, ok: true, kind: "laid", parts: parts.length, times: { derive: t1 - t0, layout: t2 - t1, pack: t3 - t2 } };
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message };
    }
  }

  /**
   * The plan part of a `lay`: the plan sent when the layout kept it (compared as JSON, `samePlan`), so the main thread
   * keeps its object and writes nothing; else the new plan, kept here, and its JSON text for the file.
   */
  private planPart(sent: CityPlan | null, plan: CityPlan, report: LayoutReport, m: Extract<ThreadMessage, { kind: "lay" }>, transfer: Set<ArrayBuffer>): LaidPart {
    if (sent && samePlan(sent, plan)) {
      const text = m.planOnDisk ? null : new TextEncoder().encode(JSON.stringify(sent));
      if (text) transfer.add(text.buffer as ArrayBuffer);
      return { kind: "plan", same: true, token: m.planToken, plan: null, text, report };
    }
    this.keepPlan(m.outToken, plan);
    const text = new TextEncoder().encode(JSON.stringify(plan));
    transfer.add(text.buffer as ArrayBuffer);
    return { kind: "plan", same: false, token: m.outToken, plan: pack(plan, transfer), text, report };
  }

  /** Keeps a plan under its token, as the last one used; the oldest beyond `PLANS_KEPT` go. */
  private keepPlan(token: number, plan: CityPlan): void {
    this.plans.delete(token);
    this.plans.set(token, plan);
    while (this.plans.size > PLANS_KEPT) this.plans.delete(this.plans.keys().next().value!);
  }

  /** One part of the answer of a `lay`, with the buffers it moves; the last one ends the answer. */
  private pull(m: Extract<ThreadMessage, { kind: "pull" }>): ThreadReply {
    const parts = this.parcels.get(m.of);
    const part = parts?.[m.index];
    if (!parts || !part) return { job: m.job, ok: false, error: "no such part of a city" };
    parts[m.index] = undefined as unknown as LaidPart;
    if (m.index === parts.length - 1) {
      this.parcels.delete(m.of);
    }
    const reply: ThreadReply = { job: m.job, ok: true, kind: "part", part };
    const all = this.parcelBuffers.get(m.of);
    const mine = [...buffersOf(part)].filter((b) => all?.has(b));
    if (m.index === parts.length - 1) this.parcelBuffers.delete(m.of);
    if (mine.length > 0) moved.set(reply, mine);
    return reply;
  }

  /** The lots of a layout after the steps (`layoutLots`) on a held model and the ground sent last. */
  private lots(m: Extract<ThreadMessage, { kind: "lots" }>): ThreadReply {
    try {
      const held = this.modelOf(m.model, "model", false);
      const ground = this.ground;
      if (!ground || ground.key !== m.ground) throw new Error("no city plan for the job");
      const model = held.full ? layoutModelOf(held.model!) : held.model!;
      const layout = layoutLots({ steps: m.steps }, model, ground.plan, m.asks, { zoning: ground.zoning, groups: ground.groups, fold: ground.fold });
      const readMs = held.readMs;
      // The time to read the model counts once, for the first job after it.
      held.readMs = 0;
      this.counts.laidOut++;
      return { job: m.job, ok: true, kind: "lots", layout, readMs };
    } catch (e) {
      return { job: m.job, ok: false, error: (e as Error).message };
    }
  }
}

const port = parentPort;
if (port && workerData === MODEL_WORKER) {
  const thread = new ModelThread((path) => ({ bytes: readFileSync(path), mtimeMs: statSync(path).mtimeMs }));
  let scheduled = false;
  const run = (): void => {
    scheduled = false;
    for (const reply of thread.step()) port.postMessage(reply, transferOf(reply));
    if (thread.waiting) schedule();
  };
  // One step per turn: the messages that came meanwhile are received before the next step.
  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    setImmediate(run);
  };
  port.on("message", (message: ThreadMessage) => {
    thread.receive(message);
    schedule();
  });
}

/**
 * Does a fresh layout put everything where the city shown has it: every lot, the land, regions, cities and districts
 * included, within 5 cm as `cityMoves` counts, and, where the city shown gives them (`waysPrint`), every way (before,
 * the buildings only, so a resurvey that would lay a district or a way anew was refused as `fresh`)?
 * The same model laid out with or without a plan has the same nodes in the same order (the plan moves lots only), so
 * the lots are compared node by node; another node count or kind of node is "not the same".
 */
export function sameLots(shown: { kind: Uint8Array; lot: Float32Array; ways?: string }, fresh: CityPackage): boolean {
  if (shown.kind.length !== fresh.nodeCount || shown.lot.length !== fresh.lot.length) return false;
  for (let i = 0; i < fresh.nodeCount; i++) {
    if (shown.kind[i] !== fresh.kind[i]) return false;
    for (let j = 0; j < 4; j++) if (Math.abs(fresh.lot[i * 4 + j]! - shown.lot[i * 4 + j]!) > 0.05) return false;
  }
  return shown.ways === undefined || shown.ways === waysPrint(fresh);
}
