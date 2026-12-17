/**
 * `codecivitas bookmarks export`: the words of the export of bookmarks, as pure logic. `main.ts` reads the user's own
 * bookmarks from the home (`BookmarkStore.own`), the file of the repository (`readBookmarkFile`), makes the new file of
 * both (`bookmarkFileText` of the server), writes it (`writeBookmarkFile`) and prints what this module makes of the
 * result.
 */

import { BOOKMARK_FILE } from "@codecivitas/server";

export interface BookmarksExportResult {
  /** How the folder of the solution is named to the user (as typed, or "."). */
  shown: string;
  /** The file written, relative to the folder ("/"-separated); `BOOKMARK_FILE` when absent. */
  file?: string;
  /** All bookmarks in the file now. */
  count: number;
  /** Own bookmarks that were not in the file yet. */
  added: readonly string[];
  /** Own bookmarks that replaced a different one of the same name in the file. */
  replaced: readonly string[];
  /** Own bookmarks the file held as they are already. */
  same: readonly string[];
  /** Bookmarks of the file no own one was put in for. */
  kept: number;
  /** Own bookmarks left out because their name or an ID named an absolute path. */
  pathsLeftOut: number;
  /** Own bookmarks a clone would not read (a control character or a direction mark). */
  unreadable: number;
  /** False when the file held these bytes already. */
  changed: boolean;
}

/** "1 bookmark" / "2 bookmarks". */
const count = (n: number, word = "bookmark") => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
/** Names as the user typed them in the window, quoted; at most ten. */
const names = (list: readonly string[]) => `${list.slice(0, 10).map((n) => JSON.stringify(n)).join(", ")}${list.length > 10 ? ` and ${list.length - 10} more` : ""}`;

/**
 * The file as the user finds it: relative to the folder named, "/"-separated. `file`: the land's own file when the
 * folder's is another land's (`bookmarkFileToWrite`).
 */
export function bookmarkFileShown(shown: string, file: string = BOOKMARK_FILE): string {
  return `${shown === "." ? "" : `${shown.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/`}${file}`;
}

export function bookmarksExportText(r: BookmarksExportResult): string[] {
  const file = bookmarkFileShown(r.shown, r.file);
  const lines = [r.changed ? `Wrote ${file}: ${count(r.count)}.` : `${file} is up to date: ${count(r.count)}.`];
  if (r.added.length > 0) lines.push(`  Added: ${names(r.added)}.`);
  if (r.replaced.length > 0) lines.push(`  Replaced with yours: ${names(r.replaced)}.`);
  if (r.same.length > 0) lines.push(`  In the file as yours already: ${names(r.same)}.`);
  if (r.kept > 0) lines.push(`  Kept from the file: ${count(r.kept)}.`);
  if (r.pathsLeftOut > 0) lines.push(`  Left out: ${count(r.pathsLeftOut)} that named an absolute path of this machine.`);
  if (r.unreadable > 0) lines.push(`  Left out: ${count(r.unreadable)} a clone would not read (a control character in the name or an ID).`);
  lines.push("Commit it: whoever opens the solution then finds them as shared bookmarks, beside their own.");
  lines.push("Your own bookmarks stay in your CodeCivitas home; to take one out of the file, edit the file.");
  return lines;
}

/** Nothing to export: the home holds no bookmark of this solution. `inRepository`: the solution shares a file already. */
export function bookmarksExportNothingText(solution: string, shown: string, inRepository: boolean): string {
  const lines = [
    `There is no bookmark of yours for ${solution} in the CodeCivitas home yet.`,
    "  Save the view you see in the window first (key B), then export.",
    "  Saved under another solution of this folder (a .slnx beside the .sln, or a filter .slnf)? Name that one.",
  ];
  if (inRepository) lines.push(`  ${bookmarkFileShown(shown)} stays as it is.`);
  return lines.join("\n");
}

/** The file holds bookmarks this version cannot read: writing it would lose them. `file`: as `bookmarkFileShown` names it. */
export function bookmarksUnreadableText(file: string, skipped: number): string {
  return [
    `${file} holds ${count(skipped)} this version of CodeCivitas cannot read (written by hand, or by a newer version); writing the file would lose ${skipped === 1 ? "it" : "them"}.`,
    "  Update CodeCivitas, or fix or take out those bookmarks in the file; nothing was written.",
  ].join("\n");
}

/** Bookmarks named with --name that the user does not have. `own`: the names of those there are. */
export function bookmarksMissingText(missing: readonly string[], solution: string, own: readonly string[]): string {
  const which = missing.length === 1 ? `No bookmark of yours is named ${JSON.stringify(missing[0])}` : `No bookmarks of yours are named ${names(missing)}`;
  return `${which} for ${solution}; nothing was written.\n  Yours: ${names(own)}.`;
}
