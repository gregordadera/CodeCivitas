/**
 * The changed lines in the code panel, without DOM (idea 3: the diff at the station of the review tour): which row of
 * the text shown carries which mark, and what the line above the text says. A mark is a sign beside the line number
 * ("+" added, "~" changed, "−3" lines removed above) with its words for a screen reader, never a colour alone.
 */

import type { SourceChanges, SourceChangesBase } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";

const m = messages("code.changes", {
  sinceCommit: { en: "since the last commit ({commit})", de: "seit dem letzten Commit ({commit})" },
  sinceBranch: { en: "since the branch left {ref} ({commit})", de: "seit dem Abzweig von {ref} ({commit})" },
  sinceBase: { en: "since the base of the branch ({commit})", de: "seit der Basis des Zweigs ({commit})" },
  changedCount: { en: "~ {count} changed", de: "~ {count} geändert" },
  addedCount: { en: "+ {count} added", de: "+ {count} neu" },
  removedCount: { en: "− {count} removed", de: "− {count} gelöscht" },
  counts: { en: "Changes {since}: {list}", de: "Änderungen {since}: {list}" },
  elsewhere: { en: "This file changed {since}, but not in the lines shown.", de: "Diese Datei wurde {since} geändert, aber nicht in den gezeigten Zeilen." },
  unchanged: { en: "No changed lines in this file {since}.", de: "Keine geänderten Zeilen in dieser Datei {since}." },
  newFile: { en: "New file {since}: every line is new.", de: "Neue Datei {since}: Jede Zeile ist neu." },
  untracked: {
    en: "Git does not compare this file (ignored, in a submodule, or set to be assumed unchanged): no change marks.",
    de: "Git vergleicht diese Datei nicht (ignoriert, in einem Submodul oder als unverändert angenommen): keine Änderungsmarken.",
  },
  binary: { en: "Git treats this file as binary: no change marks.", de: "Git behandelt diese Datei als binär: keine Änderungsmarken." },
  tooLarge: { en: "Too much changed to mark it line by line.", de: "Zu viel geändert, um es Zeile für Zeile zu markieren." },
  unmatched: {
    en: "No lines are marked: the file was saved meanwhile, or Git reads it differently. Open it again.",
    de: "Keine Zeile ist markiert: Die Datei wurde inzwischen gespeichert, oder Git liest sie anders. Bitte neu öffnen.",
  },
  unavailable: { en: "Git did not answer: no change marks.", de: "Git hat nicht geantwortet: keine Änderungsmarken." },
  outside: {
    en: { one: "{count} more changed place outside the lines shown.", other: "{count} more changed places outside the lines shown." },
    de: { one: "{count} weitere geänderte Stelle außerhalb der gezeigten Zeilen.", other: "{count} weitere geänderte Stellen außerhalb der gezeigten Zeilen." },
  },
  renamed: { en: "Renamed or moved from {path}.", de: "Umbenannt oder verschoben von {path}." },
  stale: {
    en: "Saved after the analysis: the marks fit this text; the members and the highlighted lines come from the analysis and may be off.",
    de: "Nach der Analyse gespeichert: Die Marken passen zu diesem Text; Member und hervorgehobene Zeilen stammen aus der Analyse und können verrutscht sein.",
  },
  spokenAdded: { en: "added line", de: "neue Zeile" },
  spokenChanged: { en: "changed line", de: "geänderte Zeile" },
  spokenAbove: { en: { one: "{count} line removed above", other: "{count} lines removed above" }, de: { one: "darüber {count} Zeile gelöscht", other: "darüber {count} Zeilen gelöscht" } },
  spokenBelow: { en: { one: "{count} line removed below", other: "{count} lines removed below" }, de: { one: "darunter {count} Zeile gelöscht", other: "darunter {count} Zeilen gelöscht" } },
});

/** The mark of one row of the text shown. */
export interface RowMark {
  kind?: "added" | "changed";
  /** Lines removed right above this row. */
  removedAbove?: number;
  /** Lines removed after the last line of the file. */
  removedBelow?: number;
}

export interface ChangeRows {
  /** Row index into the lines shown → its mark. */
  rows: Map<number, RowMark>;
  /** First row of every changed place shown, in order: what "next change" steps through. */
  places: number[];
  /** Changed places outside the lines shown. */
  outside: number;
  added: number;
  changed: number;
  removed: number;
}

/**
 * The changes laid onto the rows of a text that starts at `startLine` and has `count` rows, of a file of `total` lines.
 */
export function changeRows(changes: SourceChanges, startLine: number, count: number, total: number): ChangeRows {
  const out: ChangeRows = { rows: new Map(), places: [], outside: 0, added: 0, changed: 0, removed: 0 };
  const places = new Set<number>();
  const markOf = (row: number) => {
    let mark = out.rows.get(row);
    if (!mark) out.rows.set(row, (mark = {}));
    return mark;
  };
  for (const kind of ["added", "changed"] as const) {
    for (const [first, last] of changes[kind]) {
      const from = Math.max(0, first - startLine);
      const to = Math.min(count - 1, last - startLine);
      if (to < from) {
        out.outside++;
        continue;
      }
      for (let row = from; row <= to; row++) markOf(row).kind = kind;
      out[kind] += to - from + 1;
      places.add(from);
    }
  }
  for (const [line, removed] of changes.removed) {
    const row = line - startLine;
    if (count === 0 && row === 0) {
      // An emptied file (or a single blank line) shows no row: still counted, so it is said.
      out.removed += removed;
      continue;
    }
    if (row >= 0 && row < count) {
      markOf(row).removedAbove = removed;
      places.add(row);
    } else if (row === count && count > 0 && line === total + 1) {
      markOf(count - 1).removedBelow = removed;
      places.add(count - 1);
    } else {
      out.outside++;
      continue;
    }
    out.removed += removed;
  }
  out.places = [...places].sort((a, b) => a - b);
  return out;
}

/** The sign beside the line number and its words: "~" "changed line"; "−3" "3 lines removed above". */
export function rowMarkText(mark: RowMark): { sign: string; words: string } {
  const signs: string[] = [];
  const words: string[] = [];
  if (mark.removedAbove) {
    signs.push(`−${mark.removedAbove}`);
    words.push(m("spokenAbove", { count: mark.removedAbove }));
  }
  if (mark.kind) {
    signs.push(mark.kind === "added" ? "+" : "~");
    words.push(m(mark.kind === "added" ? "spokenAdded" : "spokenChanged"));
  }
  if (mark.removedBelow) {
    signs.push(`−${mark.removedBelow}`);
    words.push(m("spokenBelow", { count: mark.removedBelow }));
  }
  return { sign: signs.join(" "), words: words.join(", ") };
}

/** "since the last commit (1a2b3c4d5e)" */
export function sinceText(base: SourceChangesBase): string {
  if (base.kind === "uncommitted") return m("sinceCommit", { commit: base.commit });
  return base.ref ? m("sinceBranch", { ref: base.ref, commit: base.commit }) : m("sinceBase", { commit: base.commit });
}

/**
 * What the line above the text says: the sentence and the notes below it; null when there is nothing worth saying
 * (an unchanged or unfollowed file outside a review).
 */
export function changeNote(changes: SourceChanges, rows: ChangeRows): { text: string; notes: string[] } | null {
  const since = sinceText(changes.base);
  const elsewhere = (changes.otherFiles?.length ?? 0) > 0;
  const quiet = changes.base.kind === "uncommitted" && !elsewhere && !changes.stale && changes.renamedFrom === undefined;
  if (quiet && (changes.state === "unchanged" || changes.state === "untracked")) return null;
  let text: string;
  switch (changes.state) {
    case "changed": {
      const list: string[] = [];
      if (rows.changed > 0) list.push(m("changedCount", { count: rows.changed }));
      if (rows.added > 0) list.push(m("addedCount", { count: rows.added }));
      if (rows.removed > 0) list.push(m("removedCount", { count: rows.removed }));
      text = list.length > 0 ? m("counts", { since, list: list.join(" · ") }) : m("elsewhere", { since });
      break;
    }
    case "unchanged":
      text = m("unchanged", { since });
      break;
    case "new":
      text = m("newFile", { since });
      break;
    case "untracked":
      text = m("untracked");
      break;
    case "binary":
      text = m("binary");
      break;
    case "too-large":
      text = m("tooLarge");
      break;
    case "unmatched":
      text = m("unmatched");
      break;
    default:
      text = m("unavailable");
  }
  const notes: string[] = [];
  // "Not in the lines shown" already says it for places outside.
  if (rows.outside > 0 && rows.places.length > 0) notes.push(m("outside", { count: rows.outside }));
  if (changes.renamedFrom !== undefined) notes.push(m("renamed", { path: changes.renamedFrom }));
  if (changes.stale) notes.push(m("stale"));
  return { text, notes };
}

/**
 * The place "next" or "previous" goes to from the row at the reading position: the first one after (before) it,
 * around at the ends; -1 without places.
 */
export function stepPlace(places: readonly number[], row: number, direction: 1 | -1): number {
  if (places.length === 0) return -1;
  if (direction === 1) return places.find((p) => p > row) ?? places[0]!;
  for (let k = places.length - 1; k >= 0; k--) if (places[k]! < row) return places[k]!;
  return places[places.length - 1]!;
}

/**
 * The row to bring into view when the marks arrive and the user has not moved the text: the first marked one of the
 * highlighted member (of the whole text with `anywhere`) when none of those is in view; else -1, the text stays.
 */
export function rowToShow(rows: ChangeRows, highlight: { from: number; to: number } | null, view: { first: number; last: number }, anywhere: boolean): number {
  const marked = [...rows.rows.keys()].filter((r) => (highlight ? r >= highlight.from && r <= highlight.to : anywhere)).sort((a, b) => a - b);
  if (marked.length === 0 || marked.some((r) => r >= view.first && r <= view.last)) return -1;
  return marked[0]!;
}
