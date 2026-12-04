/**
 * The findings of the lens Architecture for the package on screen, computed once per package beside the city.
 *
 * `architectureOf` costs about half a second at 100,000 types (Tarjan, the cuts, the layers). On the main thread
 * that would be a frozen half second the first time the lens is chosen, so a worker computes it
 * (`architecture-worker.ts`): the lens shows "finding cycles …" until the answer comes, and the city keeps moving.
 * Where there is no worker (Node, tests, a page that cannot start one) or the worker fails, it is computed here, on
 * the next turn of the event loop, so the lens still says "finding cycles …" for the frame before.
 *
 * A small package is computed here too (below `WORKER_FROM` relations, a few tens of milliseconds): starting a worker
 * the first time costs more than that (loading and compiling its module, a few hundred milliseconds measured). For a
 * large package the worker is started when the package arrives (`prepare`), so choosing the lens pays only the
 * computation.
 *
 * The worker gets what `architectureOf` reads and nothing else: kinds, parents, flags, layers and roles, and the
 * relations (`CityPackage.relations`), copied, not transferred (the window keeps them for the lens Impact). It builds
 * the graph without IDs. Slim package and computation are those of core (`architectureInput`, `architectureOfInput`),
 * the same the model worker of the server uses. The answer comes back with its arrays transferred, findings and the
 * cycle sizes of types, and is remembered for the package (`rememberArchitecture`): `architectureOf` and
 * `typeCycleSizes` (the lens Impact) give it from then on instead of computing it again on the main thread.
 *
 * No DOM here: the worker is handed in as a factory.
 */

import {
  architectureInput,
  architectureOf,
  rememberArchitecture,
  type ArchitectureInput,
  type ArchitectureOfInput,
  type ArchitectureResult,
  type CityPackage,
  type LayerStyle,
} from "@codecivitas/core";

export { architectureInput, type ArchitectureInput };

/** What the source needs of a worker; a browser `Worker` fits. */
export interface WorkerLike {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  terminate(): void;
}

export interface ArchitectureRequest {
  id: number;
  city: ArchitectureInput;
}

export type ArchitectureAnswer = ({ id: number } & ArchitectureOfInput) | { id: number; error: string };

/** From this many relations on, the findings are computed in the worker. */
export const WORKER_FROM = 30_000;

export class ArchitectureSource {
  private city: CityPackage | null = null;
  /** The layer direction the findings are for (the status of the server). */
  private style: LayerStyle = "auto";
  private result: ArchitectureResult | null = null;
  private pending = false;
  private worker: WorkerLike | null = null;
  private workerFailed = false;
  private request = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private startedAt = 0;
  /** How long the last computation took, in milliseconds from the request to the answer. */
  lastMs: number | null = null;

  constructor(
    /** Called when the findings for the package on screen are there. */
    private readonly ready: () => void,
    /** Starts a worker; null or a throwing factory: compute on the main thread. */
    private readonly spawn: (() => WorkerLike | null) | null = null,
    private readonly clock: () => number = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    /** From this many relations on the worker computes; tests set it lower. */
    private readonly workerFrom = WORKER_FROM,
  ) {}

  private large(city: CityPackage): boolean {
    return (city.relations?.from.length ?? 0) >= this.workerFrom;
  }

  /**
   * The findings for a package: the result, `"pending"` while they are computed (the first call starts it), or null
   * for no package or building land.
   */
  get(city: CityPackage | null, style: LayerStyle = "auto"): ArchitectureResult | "pending" | null {
    if (!city || city.stage !== "full") return null;
    if (city !== this.city || style !== this.style) this.start(city, style);
    return this.result ?? "pending";
  }

  /** A package arrived: a large one gets the worker started now, before the lens is chosen. Computes nothing. */
  prepare(city: CityPackage | null): void {
    if (city && city.stage === "full" && this.large(city)) this.workerOrNull();
  }

  /** The findings if they are there, without starting anything. */
  peek(city: CityPackage | null, style: LayerStyle = "auto"): ArchitectureResult | null {
    return city !== null && city === this.city && style === this.style ? this.result : null;
  }

  private start(city: CityPackage, style: LayerStyle): void {
    this.city = city;
    this.style = style;
    this.result = null;
    this.pending = true;
    const id = ++this.request;
    this.startedAt = this.clock();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    // Without relations there is nothing to compute: the result says so at once.
    if (!city.relations) return this.finish(id, architectureOf(city, undefined, style));
    const worker = this.large(city) ? this.workerOrNull() : null;
    if (worker) {
      try {
        worker.postMessage({ id, city: architectureInput(city, style) } satisfies ArchitectureRequest);
        return;
      } catch {
        this.dropWorker();
      }
    }
    this.later(id, city);
  }

  private later(id: number, city: CityPackage): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      if (id === this.request) this.finish(id, architectureOf(city, undefined, this.style));
    }, 0);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private finish(id: number, result: ArchitectureResult | null): void {
    if (id !== this.request) return;
    this.result = result;
    this.pending = false;
    this.lastMs = Math.round(this.clock() - this.startedAt);
    this.ready();
  }

  /** True while findings are on their way. */
  get busy(): boolean {
    return this.pending;
  }

  private workerOrNull(): WorkerLike | null {
    if (this.worker || this.workerFailed || !this.spawn) return this.worker;
    try {
      const w = this.spawn();
      if (!w) {
        this.workerFailed = true;
        return null;
      }
      w.onmessage = (event) => this.answer(event.data as ArchitectureAnswer);
      w.onerror = () => this.failed();
      this.worker = w;
    } catch {
      this.workerFailed = true;
    }
    return this.worker;
  }

  private answer(a: ArchitectureAnswer): void {
    if (a.id !== this.request || !this.city) return;
    if ("error" in a) return this.failed();
    // Remembered for the package: the lens itself and the lens Impact take it from core without computing again.
    rememberArchitecture(this.city, { result: a.result, cycleSizes: a.cycleSizes });
    this.finish(a.id, architectureOf(this.city, undefined, this.style) ?? a.result);
  }

  /** The worker could not do it: compute here instead, from now on. */
  private failed(): void {
    this.dropWorker();
    if (this.city && this.pending) this.later(this.request, this.city);
  }

  private dropWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.workerFailed = true;
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
  }
}
