/**
 * The English side of a text that core writes (for `look` and the agent): the window shows it as it is, and in
 * pseudo (`?lang=pseudo`) inside ⁅ ⁆ like every text of a table, so the check on screen sees it as translated.
 */

import { isPseudo } from "../i18n.js";

/** Core's English text, marked in pseudo. */
export function english(text: string): string {
  return isPseudo() ? `⁅${text}⁆` : text;
}

/**
 * Core's table (or list) of English words, every string in it marked in pseudo; the table itself otherwise. Flags
 * and numbers in it stay as they are.
 */
export function englishTable<T>(table: T): T {
  return isPseudo() ? (mark(table) as T) : table;
}

function mark(v: unknown): unknown {
  if (typeof v === "string") return english(v);
  if (Array.isArray(v)) return v.map(mark);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mark(x)]));
  return v;
}
