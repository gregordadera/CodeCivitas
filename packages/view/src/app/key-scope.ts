/**
 * Where a key belongs to what has the focus rather than to the city, without DOM types: tested in Node.
 *
 * Home frames the whole solution and Backspace goes back, from the city and from the bars around it. In the code, a
 * panel, the card, a list, a menu or a dialog Home has a meaning of its own (to the start of the line, the list, the
 * text), so both keys stay there: the window neither acts nor takes the browser's own step away. Fields, the editor
 * and select lists are asked before (`typing`, `choosing` in `window/input.ts`) and keep every key.
 */

/** The places where Home and Backspace are left to what has the focus. */
export const OWN_HOME_SCOPE = [
  "#code",
  "#panel",
  "#card",
  ".menu",
  "[role='dialog']",
  "[role='tree']",
  "[role='treegrid']",
  "[role='grid']",
  "[role='listbox']",
  "[role='list']",
  "[role='menu']",
  "[role='radiogroup']",
  "[role='tablist']",
  "ul",
  "ol",
  "table",
].join(", ");

/** The part of an event target this module looks at (an `Element`). */
export interface ScopedTarget {
  closest(selector: string): unknown;
}

/** True when Home and Backspace belong to the focused place, not to the city. */
export function ownsHomeKeys(target: unknown): boolean {
  if (typeof target !== "object" || target === null || typeof (target as ScopedTarget).closest !== "function") return false;
  return (target as ScopedTarget).closest(OWN_HOME_SCOPE) !== null;
}
