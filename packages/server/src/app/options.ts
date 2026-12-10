/** The options of `CodeCivitasServer`; a module of its own so its parts (`app/*.ts`) read them without `app.ts`. */

import type { ChronicleKeeperOptions } from "../chronicle.js";
import type { HttpOptions } from "../http.js";
import type { SourceTrackerOptions } from "../source-watch.js";
import type { FreshnessOptions } from "../freshness.js";
import type { ChurnOptions } from "../churn.js";
import type { CoverageOptions } from "../coverage.js";
import type { ServerTrailOptions } from "../trail.js";
import type { RepositoryFilesWatchOptions } from "../share-files.js";
import type { ModelProvider } from "@codecivitas/provider-aicb";

export interface ServerOptions extends HttpOptions {
  /** Base directory for model files (default ~/.codecivitas). */
  home?: string;
  /** The city chronicle (`chronicle.ts`): its times (tests), or false for none. */
  chronicle?: Pick<ChronicleKeeperOptions, "gapMs" | "delayMs" | "seenWriteMs" | "endWriteMs" | "mainTypes"> | false;
  ackTimeoutMs?: number;
  /** Open the default browser on the first `open`. Default true. */
  openBrowser?: boolean;
  /** Opens a URL in the browser; tests replace it. Default: the system's default browser. */
  launchBrowser?: (url: string) => void;
  /** Poll interval for the model file. Default 500 ms. */
  pollMs?: number;
  /**
   * Way 2: starts the provider that writes the model file (e.g. AICB). Called once, on the first `open` of a
   * solution; the provider lives until `close`. Without it the server waits for the file (way 1). `env` holds the
   * variables for its process (`AICB_FOOTPRINT_DIR` of the solution).
   */
  modelProvider?: (context?: { env: Record<string, string> }) => Promise<ModelProvider>;
  /** The agent's trail (`trail.ts`): its times (tests), or false for none. */
  trail?: Pick<ServerTrailOptions, "pollMs" | "publishMs" | "now"> | false;
  /** How long an order waits for its line in the file before it counts as not seen. Default 10 minutes. */
  orderWaitMs?: number;
  /** How often the files of open orders are looked at. Default 1 s. */
  orderPollMs?: number;
  /**
   * The watch of the repository's shared files (`.codecivitas/bookmarks.json`, `zoning.json`) while a solution is open
   * (`RepositoryFilesWatch`): its times (tests), or false for none.
   */
  repositoryWatch?: RepositoryFilesWatchOptions | false;
  /**
   * The smallest model (types, the larger of the two) whose comparison after the load runs in the model worker, which
   * then holds every model of this size from its load on; false: always in the main thread. Default
   * `COMPARE_WORKER_TYPES`. A worker that fails leaves the comparison to the main thread.
   */
  compareWorker?: number | false;
  /**
   * Lays out the city after the steps of every proposal with moves or splits in the model worker (`ModelWorker`), at any
   * size, and sends the lots of that layout a moment after the preview. Default true; false: the preview estimates in
   * the main thread where no lot is free, up to `ESTIMATE_TYPES_MAX` types, as before.
   */
  lotWorker?: boolean;
  /**
   * The smallest model file (bytes) whose city is built in the model worker (`BUILD_WORKER_BYTES`, the default); false:
   * always in the main thread. Needs the model worker (not both `compareWorker` and `lotWorker` false).
   */
  buildWorker?: number | false;
  /** Following the source files for the buildings under construction (`source-watch.ts`); false: not at all. */
  sources?: SourceTrackerOptions | false;
  /**
   * Whether the analysis shown is older than the code (`freshness.ts`), and on way 2 when the server
   * analyses again by itself; false: neither. Needs the sources followed. Default: on, with its own times.
   */
  freshness?: FreshnessOptions | false;
  /** The Git history for the lens Hotspots (`churn.ts`); false: none. Default: on when the sources are followed. */
  churn?: ChurnOptions | false;
  /** Measured test coverage (`coverage.ts`): how often the files are checked, the size read. */
  coverage?: CoverageOptions;
  /** The quiet time after a saved source file before the diagnostics run (ms; tests). Default `LIVE_DEBOUNCE_MS`. */
  liveDebounceMs?: number;
  /**
   * Way 2: after an export that did not load the solution, it is loaded in the background after this long (ms), so the
   * first runtime call and the next export do not wait for it. False: never. Default `WARMUP_DELAY_MS`; the
   * environment variable `CODECIVITAS_WARMUP=0` turns it off.
   */
  warmUpDelayMs?: number | false;
  /** The longest `wait` of `codecivitas_tour` (ms). Default `TOUR_WAIT_MS` (50 s). */
  tourWaitMs?: number;
  /** How long the step of a following view waits for the leading one (ms; tests). Default `FOLLOWER_STEP_MS` (8 s). */
  tourFollowerStepMs?: number;
  /**
   * Started from the terminal without a provider (way 1 without an agent of its own): `missing`
   * when AICB was not found (the last analysis is shown, nothing analyses it again), `off` when the user started
   * without AICB on purpose (`--no-aicb`). The start check says so (`StartInfo.aicb`). Ignored with `modelProvider` and
   * for a server of an agent (`servesAgent`). Default `off`.
   */
  aicbAbsent?: "missing" | "off";
}
