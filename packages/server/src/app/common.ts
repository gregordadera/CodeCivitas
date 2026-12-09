/**
 * What the parts of `CodeCivitasServer` share besides the host: the times and sizes that steer loads, comparisons and
 * the model worker, small helpers, and the shapes of a load, a build, a comparison and a resurvey under way. A module
 * of its own so the parts (`app/*.ts`) and `app.ts` import it without importing each other.
 */

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { CityPlan, LotBox, Model, ServerMessage, CityPackage, ResurveyInfo } from "@codecivitas/core";
import type { IdFollow, ModelChanges } from "../changes.js";
import type { WorkerComparison } from "../model-worker.js";
import type { ModelStore } from "../store.js";

export const SERVER_VERSION = "0.2.1";

/**
 * Where the model of a solution is expected in a CodeCivitas home (`<home>/models/<name>-<hash>.model.json`, way 1):
 * what `CodeCivitasServer.modelPathFor` gives, for a command without a server (`codecivitas tours check`).
 */
export function modelPathIn(home: string, solutionPath: string): string {
  const full = resolve(solutionPath);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.sln[xf]?$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "models", `${name}-${hash}.model.json`);
}
/** How long a scene waits for the window the server has just opened in the browser. */
export const WINDOW_START_MS = 15_000;
/**
 * The city is laid out again this long after the last suggestion of the agent: the answer goes out first, and
 * suggestions that come close together cost one layout.
 */
export const RELAYOUT_DELAY_MS = 300;
/**
 * After a change in the build mode of the window the city is laid out again this soon: the user waits for it,
 * and clicks that come together (undo pressed twice) still cost one layout.
 */
export const USER_RELAYOUT_DELAY_MS = 50;
/**
 * A comparison with the previous analysis that no lot depends on (no type ID went) is made this long after the load:
 * the new city goes out to the windows first, then the comparison runs (about 0.4 s at 20,000 types, 2 s at
 * 100,000), from `COMPARE_WORKER_TYPES` on in a worker thread. `look` starts it at once if it comes earlier.
 */
export const COMPARE_DELAY_MS = 1000;
/**
 * The acceptance of open proposal orders starts this long after a new analysis was loaded, in a turn of its own:
 * the city goes out first. It uses the comparison of the two analyses when the order was made from the previous analysis (then it
 * costs little), else it reads the snapshot of the order and compares (about 0.7 s at 20,000 types). `look` starts it
 * at once and waits for it.
 */
export const ACCEPT_DELAY_MS = COMPARE_DELAY_MS;
/**
 * From this many types on, the comparison after the load runs in the model worker (`model-worker.ts`), which holds the
 * model shown from its load on, so the windows and the agent get their answers meanwhile. Below it the worker costs
 * more than it saves (holding the model and starting the thread; the comparison itself takes a few ms at 2,000 types).
 */
export const COMPARE_WORKER_TYPES = 20_000;
/**
 * The findings of the lens Architecture (`architectureOf`, 0.4 s at 100,000 types) are computed in the model worker for
 * every city of a model it holds (from `compareWorker` types on): at once for a new analysis, this long after a
 * re-layout (the build mode lays out again with every change of the user, and each would cost the worker the whole
 * computation). Smaller models compute them in the main thread on first use, as before (7 ms at 2,000 types).
 */
export const ARCHITECTURE_RELAYOUT_DELAY_MS = 1000;
/**
 * `look` and `show` in the lens Architecture wait this long at most for the findings of the worker (it makes a
 * comparison or a layout that waits first); then the main thread computes them.
 */
export const ARCHITECTURE_WAIT_MS = 5000;
/**
 * From a model file of this many bytes on, a new analysis is read, checked and laid out in the model worker, and so is
 * every re-layout of it: the main thread reads its own copy of the model in short turns meanwhile
 * and takes the city in parts, so the windows, the agent and the timers are answered throughout, and the city shown
 * stays until the new one is ready. Below it the main thread loads at once, as before. Measured (2026-11): in the main
 * thread a new analysis blocks the event loop 34 ms at 0.45 MB, 56 ms at 1.3 MB, 200 ms at 3.5 MB (2,000 types), 4 s at
 * 184 MB (100,000 types); in the worker about 15 to 50 ms at any size, but the load takes some 50 ms longer (the first one
 * some 160 ms: the thread starts) and the thread holds another copy of the model. So small models (a sample, a test, a
 * small solution) stay in the main thread, where nothing they cost reaches 50 ms in one block.
 */
export const BUILD_WORKER_BYTES = 512 * 1024;
/** The refusal of a resurvey that would move nothing. */
export const FRESH_TEXT = "The city is laid out fresh already: a fresh layout puts every building where it stands, so nothing would move.";

/** A resurvey or its undo under way, until its city is shown. */
export interface Resurveying {
  kind: "resurvey" | "undo";
  path: string;
  /** The plan the city stood on when it began: the backup of a resurvey (followed by a new analysis meanwhile). */
  before: CityPlan;
  /** The city shown when it began, to count the buildings that move. */
  city: CityPackage;
  requestId: string | undefined;
  reply: ((m: ServerMessage) => void) | null;
  /** The city is being laid out for it (the backup is kept): the next city of its model file shown is its. */
  laid: boolean;
  /** Undo: the resurvey it takes back, put back if the undo fails. */
  undone?: Resurveyed;
  /** Resurvey: `before` followed the renames of a new analysis after the backup was written (it is written again). */
  followed?: true;
}

/** The last resurvey of a model file while it can be undone (`ResurveyState.undo`). */
export interface Resurveyed {
  /** The plan before it; null when it is in the backup file only (after a restart), read at undo. */
  before: CityPlan | null;
  /** The plan it made: undo is possible while the plan is this one. */
  after: CityPlan;
  info: ResurveyInfo;
}

export type Refusal = { code: string; text: string };

/** A comparison in a worker, and its end: the stores have followed, or the main thread took over. */
export interface CompareRun {
  run: WorkerComparison | null;
  settled: Promise<void>;
}

export interface Watch {
  path: string;
  solutionDir: string | null;
  mtimeMs: number;
  timer: NodeJS.Timeout;
}

/** A city built in the model worker: a new analysis or a re-layout, until its store is shown. */
export interface CityBuild {
  path: string;
  solutionDir: string | null;
  /** The store laid out again; undefined for a new analysis. */
  same: ModelStore | undefined;
  /** The time of change of the model file when the build began. */
  fileTime: number;
  /** Not wanted any more (a newer analysis, `close`): nothing of it is shown. */
  stopped: boolean;
  /** A re-layout was asked for meanwhile: made from the city shown once this one ends. */
  again: boolean;
  /**
   * A re-layout was asked for while a new analysis was built (a plan or a zoning changed): the build lays its city out
   * with them; when it is not shown, the city shown is laid out again with them (`again`).
   */
  asked: boolean;
  /** Stops what runs for it in the worker. */
  cancel: () => void;
  /** True when its store was shown. */
  done: Promise<boolean>;
  /**
   * The comparison of the analysis shown that still waited when the build began: set aside, and scheduled again when
   * the build is not shown (a newer analysis that cannot be read, `close`), so the analysis shown keeps its changes.
   */
  suspended: Comparison | null;
}

/** A comparison of two analyses still to be made (`scheduleComparison`). */
export interface Comparison {
  before: Model;
  after: Model;
  since: string;
  lotOf: (id: string) => LotBox | undefined;
  lots: () => Float32Array;
  /** `geometryNo` when the lots were taken: a resurvey since puts them in another city. */
  geometry: number;
}

/** What a new analysis is compared with (`comparisonBasis`): the analysis the stores stand on. */
export interface Basis {
  model: Model;
  since: string;
  lotOf: (id: string) => LotBox | undefined;
  /** The lots of its city by type, for the worker (`typeLots`). */
  lots: () => Float32Array;
  /** `geometryNo` when its city was shown. */
  geometry: number;
}

/** What `showStore` needs to show a store a load made. */
export interface Shown {
  path: string;
  solutionDir: string | null;
  same: ModelStore | undefined;
  store: ModelStore;
  fileTime: number;
  /** The size of the model file as it was read. */
  size: number;
  previous: { store: ModelStore } | null;
  basis: Basis | null;
  /** The comparison made before the layout (a type ID went), else null. */
  early: ModelChanges | null;
  solution: string | null;
  /** The file as read, for the model worker to hold the model (the load in the main thread). */
  bytes: Uint8Array | null;
  chronicleBytes: Uint8Array | null;
  /** Built in the model worker, which holds the model already. */
  inWorker: boolean;
  /** The JSON text of the plan, made by the model worker: the plan file is written from it without blocking. */
  planText?: Uint8Array | null;
  /**
   * A plan kept since this city was laid out (trades meanwhile), in the IDs of its analysis: it stays the plan kept, not
   * the plan of this city, and the re-layout that follows lays it out.
   */
  newerPlan?: CityPlan;
}

/** Buildings, districts, cities and regions of a plan whose ID `followPlan` changes with this comparison. */
export function countFollowed(plan: CityPlan, changes: Pick<ModelChanges, "index">): { plan: number; districts: number; cities: number; regions: number } {
  const out = { plan: 0, districts: 0, cities: 0, regions: 0 };
  for (let i = 0; i < plan.ids.length; i++) {
    const id = plan.ids[i]!;
    const p = plan.parents[i]!;
    if (p < 0) continue;
    const building = !id.startsWith("~") && plan.ids[p]!.startsWith("~n:");
    const after = building ? changes.index.afterOf(id) : changes.index.groupAfterOf(id);
    if (after === undefined || after === id) continue;
    if (building) out.plan++;
    else if (id.startsWith("~n:")) out.districts++;
    // Regions are solution folders (`~r:…`), not cities.
    else if (id.startsWith("~r:")) out.regions++;
    else out.cities++;
  }
  return out;
}

export function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

export function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** The model file of the store now shown (`CityLoader.loadedFile`). */
export interface LoadedFile {
  path: string;
  mtimeMs: number;
  store: ModelStore;
  since: string;
  /** The size of the file when it was read (bytes): whether its re-layouts run in the model worker. */
  size: number;
}

/** A comparison still to be made: the previous model and the one now shown (`Comparisons.pendingComparison`). */
export interface PendingComparison {
  before: Model;
  after: Model;
  since: string;
  lotOf: (id: string) => LotBox | undefined;
  /** The lots of the previous city by type, for the worker (`typeLots`). */
  lots: () => Float32Array;
  /** `geometryNo` of the city the lots were taken from. */
  geometry: number;
  timer: NodeJS.Timeout | null;
  /** The comparison running in a worker, and its end (the stores have followed, or the main thread took over). */
  worker: CompareRun | null;
}

/**
 * Two follows one after the other: an ID moves along `first`, then along `second` (a selection on the analysis before
 * `first` reaches the analysis after `second`). Pairs that lead back to their own ID are left out.
 */
export function thenFollow(first: IdFollow, second: IdFollow): IdFollow {
  const next = (id: string): string | undefined => {
    const mid = first.next(id);
    if (mid === undefined) return second.next(id);
    const to = second.next(mid) ?? mid;
    return to === id ? undefined : to;
  };
  const map = new Map<string, string>();
  for (const [from, to] of first.pairs) map.set(from, second.next(to) ?? to);
  for (const [from, to] of second.pairs) if (!map.has(from)) map.set(from, to);
  for (const [from, to] of map) if (from === to) map.delete(from);
  return { pairs: [...map], next };
}
