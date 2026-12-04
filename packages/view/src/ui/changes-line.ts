/**
 * The line of the window about the changes since the previous analysis: "3 changes since the last analysis",
 * with the list behind a click, the same list the agent reads with `look`. Nothing before the second analysis of a
 * model, when nothing changed, or when the server does not say. Pure, no DOM.
 *
 * Types whose only change is in their relations are not in that number; the lens "changes" counts them as well. Once
 * the window has the changes per building of the same analysis (`changes` message), the line names them apart:
 * "7 changes since the last analysis, 15 with relations only". The first number does not change when they come.
 *
 * The lines of the list come from the server as `look` reads them (`ModelChangesInfo.lines`): they stay English.
 */

import type { CityChangeCounts, ModelChangesInfo } from "@codecivitas/core";
import { locale, messages } from "../i18n/i18n.js";

const m = messages("changes-line", {
  main: {
    en: { one: "{count} change since the last analysis", other: "{count} changes since the last analysis" },
    de: { one: "{count} Änderung seit der letzten Analyse", other: "{count} Änderungen seit der letzten Analyse" },
  },
  onlyRelations: { en: "{count} with relations only since the last analysis", de: "{count} nur mit Beziehungen seit der letzten Analyse" },
  // "plus": the relation-only changes are not part of the first number (it read as if they were).
  both: {
    en: { one: "{count} change since the last analysis, plus {relations} with relations only", other: "{count} changes since the last analysis, plus {relations} with relations only" },
    de: { one: "{count} Änderung seit der letzten Analyse, dazu {relations} nur mit Beziehungen", other: "{count} Änderungen seit der letzten Analyse, dazu {relations} nur mit Beziehungen" },
  },
  // The short forms, for a line that needs its room for the legend.
  shortMain: {
    en: { one: "{count} change", other: "{count} changes" },
    de: { one: "{count} Änderung", other: "{count} Änderungen" },
  },
  shortOnlyRelations: { en: "{count} with relations only", de: "{count} nur mit Beziehungen" },
  shortBoth: {
    en: { one: "{count} change + {relations} relations only", other: "{count} changes + {relations} relations only" },
    de: { one: "{count} Änderung + {relations} nur Beziehungen", other: "{count} Änderungen + {relations} nur Beziehungen" },
  },
  title: { en: "Types changed, removed or new since the analysis of {when}.", de: "Geänderte, entfernte oder neue Typen seit der Analyse vom {when}." },
  others: {
    en: {
      one: "{count} more type changed only in its relations to other types (lens Changes, key 9).",
      other: "{count} more types changed only in their relations to other types (lens Changes, key 9).",
    },
    de: {
      one: "{count} weiterer Typ hat sich nur in seinen Beziehungen zu anderen Typen geändert (Linse Änderungen, Taste 9).",
      other: "{count} weitere Typen haben sich nur in ihren Beziehungen zu anderen Typen geändert (Linse Änderungen, Taste 9).",
    },
  },
  click: { en: "Click for the list.", de: "Klicke für die Liste." },
  heading: { en: "Since the analysis of {when}:", de: "Seit der Analyse vom {when}:" },
});

export interface ChangesLine {
  text: string;
  /** The same in a few words, when the legend needs the room of the line; `title` says the rest. */
  short: string;
  /** Tooltip: when the previous analysis was made. */
  title: string;
  /** The list for the popup, a heading first. */
  lines: string[];
}

/** "2026-11-26 10:42" in local time ("26.11.2026 10:42" in German); the text as given when it is no time. */
export function localTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n: number) => String(n).padStart(2, "0");
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (locale() === "de") return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${time}`;
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`;
}

/** What the lens knows of an analysis: when the one before it was made, and its counts (`CityChanges`). */
export interface LensChanges {
  since: string;
  counts: Pick<CityChangeCounts, "relations">;
}

/**
 * The line from the status (`ModelStatus.changes`) and, when the window has them, the changes per building of the
 * same analysis (same `since`), for the relation-only ones.
 */
export function changesLine(info: ModelChangesInfo | undefined, lens?: LensChanges | null): ChangesLine | null {
  if (!info) return null;
  // Only the changes per building of the same analysis: those of another one would not fit the number.
  const relations = lens && lens.since === info.since ? lens.counts.relations : 0;
  if (info.types <= 0 && relations <= 0) return null;
  const when = localTime(info.since);
  const text = relations <= 0 ? m("main", { count: info.types }) : info.types <= 0 ? m("onlyRelations", { count: relations }) : m("both", { count: info.types, relations });
  const short = relations <= 0 ? m("shortMain", { count: info.types }) : info.types <= 0 ? m("shortOnlyRelations", { count: relations }) : m("shortBoth", { count: info.types, relations });
  const title = [m("title", { when }), ...(relations > 0 ? [m("others", { count: relations })] : []), m("click")].join(" ");
  return { text, short, title, lines: [m("heading", { when }), ...info.lines] };
}
