/**
 * Buildings under construction: types whose source files changed
 * since the last commit. The server takes this from the file system and Git, not from the analysis, so it shows at once
 * (currency from the file system, accuracy from the analysis). Sent to the view as `construction`.
 *
 * Paths are relative to the solution directory with forward slashes, like every path of the model.
 */

/** What happened to a file: changed, new since the last commit (or not yet committed at all), or deleted. */
export type ConstructionChange = "modified" | "added" | "deleted";

/** One changed file of a type (a partial type has a part per file; every changed part counts). */
export interface ConstructionPart {
  /** Index into `TypeNode.files` of the type. */
  file: number;
  change: ConstructionChange;
  /**
   * The changed lines inside the type's span in that file (1-based, inclusive, in the lines of the model), when Git
   * gave a diff and the change lies in the type. Absent: the whole part counts (a new or deleted file, no Git, a
   * binary file, or a change outside every type of the file).
   */
  lines?: [number, number][];
  /**
   * Lines inserted where the model has none (a hunk with no old lines), in the lines of the model: `[after, count]`,
   * "9 lines inserted after line 42". Such a place is not in `lines`: there is no old line to name. Absent when none.
   */
  inserted?: [number, number][];
}

/**
 * The changed lines of a type's parts in words, for `look` and the card: "lines 12–14, 9 lines inserted after line 42"
 * (at most `max` places, then "…"); "" when no part names lines (the whole part counts).
 */
export function constructionLinesText(parts: readonly ConstructionPart[], max = 3): string {
  const fmt = (n: number) => n.toLocaleString("en-US");
  const places: { at: number; range: boolean; single: boolean; text: string }[] = [];
  for (const p of parts) {
    for (const [a, b] of p.lines ?? []) places.push({ at: a, range: true, single: a === b, text: a === b ? fmt(a) : `${fmt(a)}–${fmt(b)}` });
    for (const [after, count] of p.inserted ?? []) {
      places.push({ at: after + 0.5, range: false, single: false, text: `${fmt(count)} ${count === 1 ? "line" : "lines"} inserted after line ${fmt(after)}` });
    }
  }
  if (places.length === 0) return "";
  places.sort((x, y) => x.at - y.at);
  const shown = places.slice(0, max);
  // The ranges first ("lines 12–14, 30"), then the insertions, which speak for themselves.
  const ranges = shown.filter((x) => x.range);
  const head = ranges.length === 1 && ranges[0]!.single ? "line " : "lines ";
  const words = [ranges.length > 0 ? head + ranges.map((x) => x.text).join(", ") : "", ...shown.filter((x) => !x.range).map((x) => x.text)];
  return words.filter(Boolean).join(", ") + (places.length > max ? ", …" : "");
}

export interface ConstructionType {
  /** Type ID of the model; always a building of the city (a nested type without a building counts for its outer type). */
  id: string;
  /** `added` when every changed part is new, `deleted` when every one is gone, else `modified`. */
  change: ConstructionChange;
  parts: ConstructionPart[];
  /** Time of the latest change of its files on disk (ms since 1970); for a deleted file when the server noticed it. */
  at: number;
  /**
   * The analysis shown already contains the change (every changed file is older than the model file). It stays under
   * construction until it is committed; a view may show the work as done (the new facade) but keeps the scaffold.
   */
  analysed?: true;
}

/** Construction per district (only districts with something under construction). */
export interface ConstructionDistrict {
  /** District node ID of the city. */
  id: string;
  /** Types under construction in it. */
  types: number;
  /** New source files the folder places in it, not analysed yet. */
  newFiles: number;
  /** Buildings of the district. */
  buildings: number;
  /**
   * `types + newFiles >= CONSTRUCTION_SUMMARY_FROM`: the server suggests one sign for the whole district instead of a
   * scaffold per building (a rename, a format run or a branch with many changes would turn half the city into a
   * building site otherwise). The types stay listed; a view decides how it draws them.
   */
  summary: boolean;
}

/** A source file no type of the model lives in (new since the analysis): "new file, not analysed yet". */
export interface ConstructionNewFile {
  path: string;
  /** District the file's folder belongs to (the district most types of the nearest folder with types are in). */
  district?: string;
  at: number;
}

/**
 * Why the server calls no Git in a repository (`server/src/git-trust.ts`): the repository's own files name a program
 * Git could start (`program`), a network path Git would read (`network`), or cannot be read with certainty
 * (`unreadable`). `setting` says which: "filter.x.clean", "include.path", ".git (gitdir)".
 */
export interface GitRefusal {
  kind: "program" | "network" | "unreadable";
  setting: string;
}

export interface ConstructionInfo {
  /**
   * `commit`: changes since the last commit (Git: modified, new, deleted, staged or not). `load`: the solution is not in
   * a Git repository (or Git is missing), so only changes since the model was loaded count, by file time.
   */
  since: "commit" | "load";
  /** With `since: "load"`: when the model was loaded (ms since 1970). */
  baseline?: number;
  /** With `since: "load"`: a repository is there, but its own configuration keeps Git from being called. */
  refused?: GitRefusal;
  /** Changed source files of the solution, with and without types of the model. */
  files: number;
  /** The types under construction, the most recent first, at most `CONSTRUCTION_TYPES_MAX`. */
  types: ConstructionType[];
  /** Types under construction beyond the list. */
  more?: number;
  districts: ConstructionDistrict[];
  /** At most `CONSTRUCTION_NEW_FILES_MAX`, the most recent first. */
  newFiles: ConstructionNewFile[];
  moreNewFiles?: number;
  /** The rule of `ConstructionDistrict.summary`, so a view and `look` say the same. */
  summaryFrom: number;
}

/** From this many types (and new files) under construction in one district on, it is summarized. */
export const CONSTRUCTION_SUMMARY_FROM = 10;
/** At most this many types travel in one `construction` message. */
export const CONSTRUCTION_TYPES_MAX = 5000;
/** At most this many new files travel in one `construction` message. */
export const CONSTRUCTION_NEW_FILES_MAX = 200;
/** At most this many line ranges per part; beyond, the part counts as a whole. */
export const CONSTRUCTION_RANGES_MAX = 20;
