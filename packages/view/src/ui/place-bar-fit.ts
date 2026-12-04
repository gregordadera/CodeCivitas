/**
 * Who gives way in the location bar. When the bar is short of width the status line goes first
 * (its dot stays, by its CSS), then the question in the lens chip (its dot and name stay), then the parts of the path
 * before the current place (down to a few letters each, the "…" menu and their titles name them), and only then is the
 * name of the current place cut.
 *
 * The parts of the path do not shrink by themselves: any shrinking, even by a fraction of a pixel, ends a name in "…",
 * and flex shares it out among all of them at once. So the window takes one step after another (`PLACE_BAR_STEPS`) and
 * measures after each whether the path and the bar fit (`placeBarFits`).
 */

/** Whole pixels, as an element reports them (`scrollWidth`, `clientWidth`). */
export interface Overflow {
  scrollWidth: number;
  clientWidth: number;
}

export interface PlaceBarMeasure {
  /** The path: its parts at their widths may not fit. */
  path: Overflow;
  /** The bar: what does not shrink may push the last controls out of the window. */
  bar: Overflow;
}

/**
 * The steps in order, each one kept with those before it: `question` leaves out the question of the lens chip
 * (`#lens-chip.no-question`), `parts` lets the parts before the current place shrink (`#path.squeeze-parts`), `name`
 * lets the current name shrink as well (`#path.squeeze`).
 */
export const PLACE_BAR_STEPS = ["question", "parts", "name"] as const;
export type PlaceBarStep = (typeof PLACE_BAR_STEPS)[number];

/** The widths are rounded: one pixel more is no cut (the padding of a name takes it). */
const ROUNDING = 1;

const cut = (o: Overflow) => o.scrollWidth > o.clientWidth + ROUNDING;

/** Whether path and bar hold what they show. */
export function placeBarFits(m: PlaceBarMeasure): boolean {
  return !cut(m.path) && !cut(m.bar);
}

/**
 * The steps to take: the first ones until `measure` fits, measured again after each step (`apply` sets it in the
 * page). Returns the steps taken.
 */
export function fitPlaceBar(measure: () => PlaceBarMeasure, apply: (step: PlaceBarStep) => void): PlaceBarStep[] {
  const taken: PlaceBarStep[] = [];
  for (const step of PLACE_BAR_STEPS) {
    if (placeBarFits(measure())) break;
    apply(step);
    taken.push(step);
  }
  return taken;
}
