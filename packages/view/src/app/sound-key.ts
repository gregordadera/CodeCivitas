/**
 * The key V of the window: one key for the sound, whatever runs, the first flight, a tour or the
 * interface guide. Plain logic without DOM, tested in Node; `TourSound` asks it for every key.
 *
 * - **What it switches.** The running thing that speaks now, so V always quiets a voice that is heard; else the one in
 *   front: the first flight before the guide before a tour. Nothing runs: V does nothing and goes on to the window
 *   (which has no other use for it).
 * - **Where it does not count.** Never with Ctrl, Alt or the system key, never in a text field (the window's `typing`
 *   test), never in a tree whose letters jump to names (type-ahead in the panel Structure).
 */

/** What can have sound in the window. */
export type SoundOwner = "flight" | "guide" | "tour";

/** One of them as the key sees it. */
export interface SoundState {
  /** It runs now (the flight flies, the guide is open, a tour plays or waits). */
  running: boolean;
  /** Its sound is on. */
  on: boolean;
}

/** In front first: the flight covers everything, the guide's card stands above the tour bar. */
const ORDER: readonly SoundOwner[] = ["flight", "guide", "tour"];

/** The running thing V switches; null when nothing runs. */
export function soundOwner(states: Partial<Record<SoundOwner, SoundState>>): SoundOwner | null {
  const running = ORDER.filter((o) => states[o]?.running === true);
  return running.find((o) => states[o]!.on) ?? running[0] ?? null;
}

/** The parts of a key event the test looks at. */
export interface SoundKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** The key is V (Shift allowed), without Ctrl, Alt or the system key. */
export function isSoundKey(e: SoundKeyEvent): boolean {
  return (e.key === "v" || e.key === "V") && !e.ctrlKey && !e.metaKey && !e.altKey;
}
