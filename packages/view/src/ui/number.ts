/**
 * Numbers in the words of the window: "12,345" in English (en-US grouping), "12.345" in German. One formatter per
 * language for all of them (`i18n.ts`): Chrome builds a new formatter for every `toLocaleString` call, and the list
 * of a lens at L formats hundreds of thousands of numbers (3.6 s for the list of Hotspots before they
 * shared one). Small integers need no grouping at all.
 */

import { formatNumberIn } from "../i18n/i18n.js";

/** The number in the language of the window; in English the same text as `n.toLocaleString("en-US")`. */
export function formatNumber(n: number): string {
  return formatNumberIn(n);
}
