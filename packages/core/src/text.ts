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

/** Spaces and ASCII punctuation in the order `localeCompare` gives them (English and German alike), all before digits. */
const PUNCTUATION = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

/** The order of a character in `compareCollated`: spaces and punctuation, then digits, then letters. */
function charClass(c: string): number {
  if (c >= "0" && c <= "9") return 1;
  return c.toLowerCase() !== c.toUpperCase() ? 2 : 0;
}

/** A letter without its accents ("ä" → "a"), by canonical decomposition; any other character as it is. */
function baseOf(c: string): string {
  const d = c.normalize("NFD");
  return d.length > 1 && /^[̀-ͯ]+$/.test(d.slice(1)) ? d[0]! : c;
}

/**
 * "Alphabetical" as a reader expects it, the same on every machine: what `localeCompare` gives under English or
 * German for names in Latin letters, without `Intl`. Three passes, as a collation does: first the letters without
 * accents and case, with spaces and punctuation before digits and digits before letters ("alpha" before "Beta"); at a
 * tie the first letter without an accent goes first ("apfel" before "äpfel"); at a tie in that lower case goes first
 * ("domain" before "Domain"); then code units. Measured against `localeCompare` (de, en) on every name of a large
 * solution and on all ASCII characters: the same order. Not covered: letters that collate as two ("ß" as "ss").
 */
export function compareCollated(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    const cx = charClass(x);
    const cy = charClass(y);
    if (cx !== cy) return cx - cy;
    if (cx === 0) {
      // Punctuation by its place in PUNCTUATION; other symbols after it, by code unit.
      const px = PUNCTUATION.indexOf(x);
      const py = PUNCTUATION.indexOf(y);
      if (px !== py) return px < 0 ? 1 : py < 0 ? -1 : px - py;
      return x < y ? -1 : 1;
    }
    const lx = baseOf(x).toLowerCase();
    const ly = baseOf(y).toLowerCase();
    if (lx !== ly) return lx < ly ? -1 : 1;
  }
  if (a.length !== b.length) return a.length - b.length;
  // Equal but for accents and case: the first letter without an accent goes first.
  for (let i = 0; i < n; i++) {
    const ax = baseOf(a[i]!) !== a[i];
    const ay = baseOf(b[i]!) !== b[i];
    if (ax !== ay) return ax ? 1 : -1;
  }
  for (let i = 0; i < n; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    // Equal but for case here: lower case first.
    if (x === x.toLowerCase() && y !== y.toLowerCase()) return -1;
    if (y === y.toLowerCase() && x !== x.toLowerCase()) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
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
