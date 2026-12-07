/**
 * What `look` says of the bookmarks: the user's own by name, and those the repository shares on a line of their own,
 * so the agent knows which are the team's (read-only, changed in the file) and which the user's.
 */

import type { Bookmark } from "@codecivitas/core";
import { BOOKMARK_FILE } from "./bookmark-file.js";

const SHOWN = 20;

/**
 * The names for `show` with a bookmark there is none of: the user's own as they are, those the repository shares
 * quoted, at most `SHOWN`.
 */
export function bookmarkNamesText(bookmarks: readonly Bookmark[]): string {
  const names = bookmarks.slice(0, SHOWN).map((b) => (b.fromRepository ? `${JSON.stringify(b.name)} (shared)` : b.name));
  return `${names.join(", ")}${bookmarks.length > SHOWN ? ` and ${bookmarks.length - SHOWN} more` : ""}`;
}

/** The lines of `look` for the bookmarks listed (`BookmarkStore.list`); none without bookmarks. */
export function bookmarkLookLines(bookmarks: readonly Bookmark[]): string[] {
  const own = bookmarks.filter((b) => !b.fromRepository);
  const shared = bookmarks.filter((b) => b.fromRepository);
  const more = (list: readonly Bookmark[]) => (list.length > SHOWN ? ` and ${list.length - SHOWN} more` : "");
  const lines: string[] = [];
  if (own.length > 0) lines.push(`Bookmarks (show with bookmark): ${own.slice(0, SHOWN).map((b) => b.name).join(", ")}${more(own)}`);
  // Names from a file of the repository: quoted, as foreign text.
  if (shared.length > 0) {
    lines.push(`Bookmarks shared in the repository (${BOOKMARK_FILE}, the team's; show with bookmark, read-only here): ${shared.slice(0, SHOWN).map((b) => JSON.stringify(b.name)).join(", ")}${more(shared)}`);
  }
  return lines;
}
