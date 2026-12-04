/**
 * Ending the agent's server: the host closes stdin, sends a signal, or both. The server
 * closes (the chronicle and the plans written, AICB ended), but never waits longer than a bound: a close that hangs
 * (a provider that does not end) must not leave a process behind that the host thinks is gone.
 */

export interface StopOptions {
  /** Closes what runs; may take a while. */
  close: () => Promise<unknown>;
  /** Ends the process (tests replace it). */
  exit: (code: number) => void;
  /** How long `close` may take. */
  graceMs: number;
  /** Hears that the bound ran out, before the end. */
  late?: (graceMs: number) => void;
}

/** How long the agent's server may take to close before it ends anyway. */
export const MCP_CLOSE_MS = 5000;

/**
 * A stop for every way the end is asked for: the first call closes and then ends (exit code 0), at the latest after
 * `graceMs`; further calls (stdin closed and a signal, as hosts do) change nothing.
 */
export function stopOnce(options: StopOptions): () => void {
  let stopping = false;
  return () => {
    if (stopping) return;
    stopping = true;
    const timer = setTimeout(() => {
      options.late?.(options.graceMs);
      options.exit(0);
    }, options.graceMs);
    // Unref'd: when nothing else holds the process, it ends by itself; when something does, the bound still fires.
    timer.unref?.();
    let closing: Promise<unknown>;
    try {
      closing = Promise.resolve(options.close());
    } catch (e) {
      closing = Promise.reject(e);
    }
    void closing
      .catch(() => {})
      .then(() => {
        clearTimeout(timer);
        options.exit(0);
      });
  };
}
