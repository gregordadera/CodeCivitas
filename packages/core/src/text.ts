/**
 * Locale-independent text helpers shared by derive and layout.
 *
 * Nothing here uses `Intl` or `localeCompare`: the same model must give the same city on every machine.
 */

/** Plain comparison by UTF-16 code units. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * "Alphabetical" as used for districts and buildings: case-insensitive by code unit, then case-sensitive
 * as tie-break. Callers pass the lower-cased form so it is computed once per item, not once per comparison.
 */
export function compareLabels(aLower: string, a: string, bLower: string, b: string): number {
  if (aLower < bLower) return -1;
  if (aLower > bLower) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** FNV-1a over UTF-16 code units, unsigned 32 bit. Used for stable colours. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Rounds up to two significant digits: 347 → 350, 1234 → 1300, 9 → 9. */
export function ceilTwoDigits(value: number): number {
  if (!(value > 0)) return 0;
  let step = 1;
  while (value / step >= 100) step *= 10;
  return Math.ceil(value / step) * step;
}
