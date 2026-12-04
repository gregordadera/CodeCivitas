/**
 * Saying something to a screen reader through a live region, without DOM types: tested in Node.
 *
 * A live region is heard only when it is in the page before its text changes: one that comes with its text, or that
 * is shown at the same moment (`hidden` taken off), is often not said at all. So the window keeps its regions in the
 * page from the start, hidden only to the eye, and changes their text. The same sentence twice in a row would be no
 * change: the region is emptied first and gets the text a moment later.
 */

/** The pause between emptying a region and giving it the text: long enough for screen readers to see two changes. */
export const LIVE_DELAY_MS = 100;

/** The part of a live region `liveSayer` writes to. */
export interface LiveRegion {
  textContent: string | null;
}

/** Returns a function that says a sentence in `region`; a sentence said before the last one was heard replaces it. */
export function liveSayer(
  region: LiveRegion,
  schedule: (f: () => void, ms: number) => unknown = (f, ms) => setTimeout(f, ms),
  cancel: (t: unknown) => void = (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
): (text: string) => void {
  let pending: unknown = null;
  return (text: string) => {
    if (pending !== null) cancel(pending);
    region.textContent = "";
    pending = schedule(() => {
      pending = null;
      region.textContent = text;
    }, LIVE_DELAY_MS);
  };
}

/** Where the connection to the server stands for what is said: never connected yet, connected, or lost. */
export type LinkState = "never" | "on" | "lost";

/**
 * What to say when the connection changes: "lost" when a connection breaks, "back" when it comes again after that,
 * null otherwise (the first connection, or another attempt that failed: the bridge reports each one).
 */
export function linkChange(before: LinkState, connected: boolean): { state: LinkState; say: "lost" | "back" | null } {
  if (connected) return { state: "on", say: before === "lost" ? "back" : null };
  return { state: before === "never" ? "never" : "lost", say: before === "on" ? "lost" : null };
}
