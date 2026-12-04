/**
 * Language of the window: English and German. Every text the interface shows comes from a message table
 * here; nothing the user reads is written into the code of the interface any more.
 *
 * - **Tables live next to the code that uses them.** A module declares its texts once with `messages(area, table)`:
 *   each key has an English and a German text side by side, so the compiler refuses a key without both. The table
 *   registers itself under its area ("card", "lens.complexity"), so tests can walk all of them (`allMessages`).
 * - **Placeholders** are `{name}`. A number is formatted for the language ("12,345", "12.345"); a string is put in
 *   as it is. Names from the model (types, namespaces) and texts of the agent always come in as placeholders and
 *   are never translated.
 * - **Plurals**: a text may be `{ one, other }`; the number `count` picks the form (`Intl.PluralRules`).
 * - **The language is a setting of this screen** (`language.ts`): from the browser, changeable in the panel
 *   Settings, kept in a cookie. Neither the scene nor the agent knows it. What the agent reads (`look`, the
 *   sentences of `show`) stays English; it is written in core and the server.
 * - **Pseudo** (`?lang=pseudo`, for checks only) shows the English texts inside ⁅ ⁆, so a text that is not
 *   in a table stands out on screen.
 *
 * No DOM here, tested in Node. The default is English, so tests that read English texts keep working.
 */

export type Locale = "en" | "de";

export const LOCALES: readonly Locale[] = ["en", "de"];

/** A text, or the two forms of a plural: `one` for 1, `other` for everything else. */
export type Text = string | PluralText;
export interface PluralText {
  one: string;
  other: string;
}

/** One message: the same thing said in both languages. */
export interface Entry {
  en: Text;
  de: Text;
}

export type Params = Readonly<Record<string, string | number>>;

/** Looks up a message of one table: `m("waiting")`, `m("types", { count: 3 })`. */
export type Translate<K extends string> = (key: K, params?: Params) => string;

// --- the current language ----------------------------------------------------------------------------------------

let current: Locale = "en";
let pseudo = false;
let version = 0;
const listeners = new Set<(locale: Locale) => void>();

/** The language the window speaks now. */
export function locale(): Locale {
  return current;
}

/** BCP 47 tag for `Intl`: "en-US" (the window always grouped numbers this way), "de-DE". */
export function localeTag(l: Locale = current): string {
  return l === "de" ? "de-DE" : "en-US";
}

/** Grows by one with every change of the language (also of pseudo): a key for caches of texts. */
export function localeVersion(): number {
  return version;
}

/** True while pseudo marks every text (`?lang=pseudo`). */
export function isPseudo(): boolean {
  return pseudo;
}

/** Changes the language; listeners hear it once, after the change. */
export function setLocale(l: Locale, options: { pseudo?: boolean } = {}): void {
  const p = options.pseudo ?? false;
  if (l === current && p === pseudo) return;
  current = l;
  pseudo = p;
  version++;
  formatters.clear();
  for (const listener of [...listeners]) listener(l);
}

export function onLocaleChange(listener: (locale: Locale) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// --- hints of single keys ----------------------------------------------------------------------------------------

let keyHints = true;

/**
 * Whether the texts name single keys (" (Z)", " (2)", "or /"). Off while the single-key shortcuts are switched off
 * (`single-keys.ts`): a hint at a key that does nothing misleads. Hints with Ctrl, Alt or Shift+Enter stay. A change
 * counts as a change of the language: caches of texts and listeners redraw.
 */
export function setKeyHints(on: boolean): void {
  if (on === keyHints) return;
  keyHints = on;
  version++;
  for (const listener of [...listeners]) listener(current);
}

export function keyHintsShown(): boolean {
  return keyHints;
}

/** A hint at one key in a fixed text: " (Z)", " (2)", " (L) shows" (a letter, digit or slash in brackets; not an arrow). */
const SINGLE_KEY_HINT = / \([\p{L}\p{N}/]\)/gu;
/** A single key as the alternative of a combination: "(Ctrl+K or /)", "(Strg+K oder /)". */
const SINGLE_KEY_ALTERNATIVE = / (?:or|oder) [\p{L}\p{N}/]\)/gu;

/** The text without its hints at single keys; applied to the fixed text before its placeholders are filled. */
export function withoutSingleKeyHints(text: string): string {
  return text.replace(SINGLE_KEY_HINT, "").replace(SINGLE_KEY_ALTERNATIVE, ")");
}

/** Runs `fn` in a language and goes back to the one before; for tests. */
export function withLocale<T>(l: Locale, fn: () => T): T {
  const before = current;
  const beforePseudo = pseudo;
  setLocale(l);
  try {
    return fn();
  } finally {
    setLocale(before, { pseudo: beforePseudo });
  }
}

// --- tables --------------------------------------------------------------------------------------------------

const registry = new Map<string, Readonly<Record<string, Entry>>>();

/**
 * Declares the texts of one area and returns the function that looks them up. Each area is declared once; a
 * second table under the same name is a mistake and throws.
 */
export function messages<const T extends Record<string, Entry>>(area: string, table: T): Translate<keyof T & string> {
  if (registry.has(area)) throw new Error(`i18n: the area "${area}" has two tables`);
  registry.set(area, table);
  return (key, params) => {
    const entry = table[key];
    if (!entry) return key;
    return render(entry, params);
  };
}

/** Every table declared so far, by area; for tests. */
export function allMessages(): ReadonlyMap<string, Readonly<Record<string, Entry>>> {
  return registry;
}

/** The text of an entry in the current language, with its placeholders filled. */
export function render(entry: Entry, params?: Params, l: Locale = current): string {
  const text = pseudo ? entry.en : entry[l];
  const picked = pick(text, params, pseudo ? "en" : l);
  // Hints come off the fixed text only, never off a name or number put into it.
  const out = fill(keyHints ? picked : withoutSingleKeyHints(picked), params, pseudo ? "en" : l);
  return pseudo ? `⁅${out}⁆` : out;
}

/** The form of a text for the number `count` of its parameters. */
function pick(text: Text, params: Params | undefined, l: Locale): string {
  if (typeof text === "string") return text;
  const n = params?.count;
  const count = typeof n === "number" ? n : Number(n);
  return pluralRules(l).select(Number.isFinite(count) ? count : 0) === "one" ? text.one : text.other;
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** Fills `{name}`: numbers formatted for the language, strings as they are; an unknown name stays visible. */
export function fill(text: string, params: Params | undefined, l: Locale = current): string {
  if (!params) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const v = params[name];
    if (v === undefined) return whole;
    return typeof v === "number" ? formatNumberIn(v, l) : v;
  });
}

/** The placeholders of a text, both forms of a plural included; for tests. */
export function placeholders(text: Text): string[] {
  const all = typeof text === "string" ? [text] : [text.one, text.other];
  const names = new Set<string>();
  for (const t of all) for (const m of t.matchAll(PLACEHOLDER)) names.add(m[1]!);
  return [...names].sort();
}

// --- tables that change with the language -----------------------------------------------------------------------

/**
 * A table of words by key that follows the language: `KIND_NAMES[kind]` reads the word of the language in force,
 * so code that indexes the table needs no change. Built once per language.
 */
export function localTable<K extends string | number, V>(make: () => Readonly<Record<K, V>>): Readonly<Record<K, V>> {
  let built: Readonly<Record<K, V>> | null = null;
  let builtAt = -1;
  const table = () => {
    if (builtAt !== version || !built) {
      built = make();
      builtAt = version;
    }
    return built as Record<PropertyKey, unknown>;
  };
  return new Proxy({} as Record<K, V>, {
    get: (_t, key) => table()[key],
    has: (_t, key) => key in table(),
    ownKeys: () => Reflect.ownKeys(table()),
    getOwnPropertyDescriptor: (_t, key) => {
      const t = table();
      return key in t ? { value: t[key], enumerable: true, configurable: true, writable: false } : undefined;
    },
  });
}

/** A list of entries that follows the language, like `localTable`. */
export function localList<V>(make: () => readonly V[]): () => readonly V[] {
  let built: readonly V[] | null = null;
  let builtAt = -1;
  return () => {
    if (builtAt !== version || !built) {
      built = make();
      builtAt = version;
    }
    return built;
  };
}

// --- numbers, lists, times -------------------------------------------------------------------------------------

const formatters = new Map<string, Intl.NumberFormat | Intl.PluralRules | Intl.DateTimeFormat>();

function cached<T extends Intl.NumberFormat | Intl.PluralRules | Intl.DateTimeFormat>(key: string, make: () => T): T {
  let f = formatters.get(key) as T | undefined;
  if (!f) formatters.set(key, (f = make()));
  return f;
}

function pluralRules(l: Locale): Intl.PluralRules {
  return cached(`plural:${l}`, () => new Intl.PluralRules(localeTag(l)));
}

/**
 * A whole number or a decimal in the words of the window: "12,345" in English, "12.345" in German. One formatter
 * per language: Chrome builds a new one for every `toLocaleString` call, and the list of a lens at L formats
 * hundreds of thousands of numbers. Small integers need no grouping at all.
 */
export function formatNumberIn(n: number, l: Locale = current): string {
  if (Number.isInteger(n) && n > -1000 && n < 1000) return String(n);
  return cached(`number:${l}`, () => new Intl.NumberFormat(localeTag(l), { maximumFractionDigits: 3 })).format(n);
}

/** A number with a fixed number of decimals: "0.4" and "0,4". */
export function formatDecimal(n: number, digits: number, l: Locale = current): string {
  return cached(`decimal:${l}:${digits}`, () => new Intl.NumberFormat(localeTag(l), { minimumFractionDigits: digits, maximumFractionDigits: digits })).format(n);
}

/** "a, b and c" / "a, b und c" (without the comma before "and" that `Intl` puts in English, as core writes it). */
export function formatList(items: readonly string[], type: "conjunction" | "disjunction" = "conjunction", l: Locale = current): string {
  if (items.length < 2) return items[0] ?? "";
  const word = type === "conjunction" ? (l === "de" ? "und" : "and") : l === "de" ? "oder" : "or";
  return `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`;
}

/** The time of day, "14:05" or "2:05 PM". */
export function formatTime(at: number | Date, l: Locale = current): string {
  return cached(`time:${l}`, () => new Intl.DateTimeFormat(localeTag(l), { hour: "2-digit", minute: "2-digit" })).format(at);
}

/** The time of day with seconds, "14:05:09" or "02:05:09 PM". */
export function formatClock(at: number | Date, l: Locale = current): string {
  return cached(`clock:${l}`, () => new Intl.DateTimeFormat(localeTag(l), { hour: "2-digit", minute: "2-digit", second: "2-digit" })).format(at);
}

/** A date: "Nov 27, 2026" / "27. Nov. 2026". */
export function formatDate(at: number | Date, l: Locale = current): string {
  return cached(`date:${l}`, () => new Intl.DateTimeFormat(localeTag(l), { year: "numeric", month: "short", day: "numeric" })).format(at);
}

/** A date with its time: "Nov 27, 2026, 2:05 PM" / "27. Nov. 2026, 14:05". */
export function formatDateTime(at: number | Date, l: Locale = current): string {
  return cached(`datetime:${l}`, () => new Intl.DateTimeFormat(localeTag(l), { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })).format(at);
}

/** First letter upper case: German nouns at the start of a sentence, English words on a button. */
export function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
