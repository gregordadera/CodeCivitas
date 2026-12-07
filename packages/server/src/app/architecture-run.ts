/**
 * The findings of the lens Architecture computed in the model worker for the city shown, and the short wait of
 * `look` and `show` for them. A part of its own: it only needs to know the city, the layer direction and the worker.
 */

import {
  architectureInput,
  architectureKnown,
  rememberArchitecture,
  type LayerStyle,
  type CityPackage,
} from "@codecivitas/core";
import type { WorkerArchitecture } from "../model-worker.js";
import type { ModelStore } from "../store.js";
import { ARCHITECTURE_RELAYOUT_DELAY_MS, ARCHITECTURE_WAIT_MS } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type ArchitectureRunHost = Pick<ServerHost, "layerStyle" | "modelWorker" | "workerTakes">;

export class ArchitectureRun {
  constructor(private readonly host: ArchitectureRunHost, private readonly options: ServerOptions) {}

  /** The findings of the lens Architecture for the city shown, on their way from the model worker. */
  private architecture: { city: CityPackage; style: LayerStyle; timer: NodeJS.Timeout | null; run: WorkerArchitecture | null; settled: Promise<void>; start: () => void; end: () => void } | null = null;

  // --- the findings of the lens Architecture in the model worker ---------------------------------------------

  /**
   * Has the model worker compute the findings of the lens Architecture for the city of a store it holds the model of
   * (`ARCHITECTURE_RELAYOUT_DELAY_MS`). The answer goes to the city (`rememberArchitecture`), where `look` and `show`
   * find it; a worker that fails leaves them to the main thread on first use, as before.
   */
  precomputeArchitecture(store: ModelStore, relaid: boolean): void {
    this.dropArchitecture();
    const city = store.city;
    const worker = this.host.modelWorker;
    const style = this.host.layerStyle;
    if (!worker || !this.host.workerTakes(store.model) || city.stage !== "full" || !city.relations || architectureKnown(city, style)) return;
    let resolveSettled: () => void = () => {};
    const settled = new Promise<void>((resolve) => (resolveSettled = resolve));
    const entry: NonNullable<typeof this.architecture> = {
      city,
      style,
      timer: null,
      run: null,
      settled,
      end: resolveSettled,
      start: () => {
        if (entry.run || this.architecture !== entry) return;
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = null;
        const run = worker.architecture(architectureInput(city, style));
        entry.run = run;
        run.done.then(
          (r) => {
            if (r.computed) rememberArchitecture(city, r.computed);
            this.options.log?.(`findings of the lens Architecture in the model worker in ${Math.round(r.ms)} ms (${Math.round(r.totalMs)} ms in all)`);
          },
          () => {},
        ).finally(resolveSettled);
      },
    };
    this.architecture = entry;
    if (!relaid) return entry.start();
    entry.timer = setTimeout(entry.start, ARCHITECTURE_RELAYOUT_DELAY_MS);
    entry.timer.unref();
  }

  dropArchitecture(): void {
    const a = this.architecture;
    this.architecture = null;
    if (!a) return;
    if (a.timer) clearTimeout(a.timer);
    a.run?.cancel();
    // Whoever waits for the findings of a city that is gone waits no longer.
    a.end();
  }

  /** Waits for the findings of the worker for this city, at most `ARCHITECTURE_WAIT_MS`; at once when they are known. */
  async architectureFor(city: CityPackage | null): Promise<void> {
    const a = this.architecture;
    if (!city || !a || a.city !== city || a.style !== this.host.layerStyle || architectureKnown(city, a.style)) return;
    a.start();
    let timer: NodeJS.Timeout | null = null;
    await Promise.race([a.settled, new Promise<void>((resolve) => (timer = setTimeout(resolve, ARCHITECTURE_WAIT_MS)))]);
    if (timer) clearTimeout(timer);
  }
}
