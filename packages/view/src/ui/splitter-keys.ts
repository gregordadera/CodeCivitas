/**
 * The keys of a width grip (V9d), after the WAI-ARIA pattern "Window Splitter": the grip is a separator with a value,
 * the width of the pane it sizes. ← and → move the grip by a small step, with Shift by a large one; Home gives the
 * pane its least width, End its greatest.
 *
 * Pure logic, no DOM: `splitter.ts` puts it on a grip of the window.
 */

export interface SplitterKeyInput {
  key: string;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
}

/** The width of the pane now and what it may be, in CSS pixels. */
export interface SplitterRange {
  now: number;
  min: number;
  max: number;
}

/** The small step of an arrow and the large one with Shift, in CSS pixels. */
export const SPLITTER_STEP = 10;
export const SPLITTER_BIG_STEP = 50;

/**
 * The width after a key; null when the key is not the grip's. `pane`: where the pane lies from the grip, "before" (the
 * panel, left of its grip: → makes it wider) or "after" (the code, right of its grip: ← makes it wider), so the grip
 * always moves the way the arrow points.
 */
export function splitterKey(input: SplitterKeyInput, range: SplitterRange, pane: "before" | "after"): number | null {
  if (input.ctrl || input.alt || input.meta) return null;
  const min = Math.min(range.min, range.max);
  const max = Math.max(range.min, range.max);
  const clamp = (w: number) => Math.round(Math.max(min, Math.min(max, w)));
  const step = input.shift ? SPLITTER_BIG_STEP : SPLITTER_STEP;
  const wider = pane === "before" ? "ArrowRight" : "ArrowLeft";
  const narrower = pane === "before" ? "ArrowLeft" : "ArrowRight";
  switch (input.key) {
    case wider:
      return clamp(range.now + step);
    case narrower:
      return clamp(range.now - step);
    case "Home":
      return clamp(min);
    case "End":
      return clamp(max);
  }
  return null;
}
