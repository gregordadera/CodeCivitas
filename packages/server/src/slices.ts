/**
 * Work in short turns of the event loop: a few milliseconds of it per turn, then the loop serves what came meanwhile
 * (a window, a tool call of the agent, a timer) before the next turn goes on. For work after a load that nobody waits
 * for yet but the next command needs (the symbol index: 0.25 s in one block at 100,000 types), so it is ready by then
 * without freezing the server in between.
 */

/**
 * Milliseconds of work per turn.
 *
 * The turns are immediates that are not unref'd: Node runs an unref'd immediate only when something else wakes the
 * event loop (a socket, a timer, a message of a worker), so in a server without traffic a load in steps took one turn
 * per wake-up, seconds in all. The work ends or is stopped (`wanted`, `stop`), so the turns keep
 * a process alive only until then.
 */
export const SLICE_MS = 8;

export interface Slices {
  /** Resolves when the work is done or was stopped. */
  readonly done: Promise<void>;
  /** Stops before the next turn; the work keeps what it did so far. */
  stop(): void;
  /** True once the work is done (not when it was stopped). */
  readonly finished: boolean;
}

/** The next turn of the event loop (`setImmediate`): what came meanwhile (I/O, timers) is served first. */
export function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Thrown by `runSteps` when the work was not wanted any more before it ended. */
export class StepsStopped extends Error {
  constructor() {
    super("stopped");
  }
}

/**
 * Runs a generator in turns of about `sliceMs` (`inSlices`) and resolves with what it returns. Rejects with its error,
 * or with `StepsStopped` when `wanted()` says no before it ended. For work the caller waits for, in pieces the event loop
 * can serve between: the copy of a large model, the parts of a city from the model worker.
 */
export function runSteps<T>(work: Generator<void, T, undefined>, wanted: () => boolean = () => true, sliceMs = SLICE_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const turn = (): void => {
      if (!wanted()) return reject(new StepsStopped());
      const until = performance.now() + sliceMs;
      try {
        for (;;) {
          const r = work.next();
          if (r.done) return resolve(r.value);
          if (performance.now() >= until) break;
        }
      } catch (e) {
        return reject(e as Error);
      }
      setImmediate(turn);
    };
    setImmediate(turn);
  });
}

/**
 * Runs `step` in turns of about `sliceMs` (`setImmediate`, so I/O and timers go between two turns) until it returns
 * true, or until `wanted()` says it is not needed any more. `step(more)` works while `more()` is true. The first turn
 * is the next one, never this one. The turns keep the process alive only while the work runs.
 */
export function inSlices(step: (more: () => boolean) => boolean, wanted: () => boolean = () => true, sliceMs = SLICE_MS): Slices {
  let stopped = false;
  let finished = false;
  let end: () => void = () => {};
  const done = new Promise<void>((resolve) => (end = resolve));
  const turn = (): void => {
    if (stopped || !wanted()) return end();
    const until = performance.now() + sliceMs;
    try {
      finished = step(() => performance.now() < until);
    } catch {
      // Work that fails here is done on first use, where its error reaches whoever asked.
      return end();
    }
    if (finished) return end();
    setImmediate(turn);
  };
  setImmediate(turn);
  return {
    done,
    stop: () => {
      stopped = true;
    },
    get finished() {
      return finished;
    },
  };
}
