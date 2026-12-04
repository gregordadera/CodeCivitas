/**
 * Bookmarks in the window: name suggestions, matching in the search, the place a bookmark keeps when
 * nothing is selected, and a short description. No DOM; the server keeps the bookmarks themselves.
 */

import { BOOKMARK_NAME_MAX, NodeKind, type Bookmark, type CityPackage } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { lensWord, selectionWords } from "./cockpit.js";

const m = messages("bookmarks", {
  bookmark: { en: "Bookmark", de: "Lesezeichen" },
});

/** `base`, or `base 2`, `base 3` … if that name is taken (names compare without regard to case). */
export function suggestBookmarkName(base: string, existing: readonly Pick<Bookmark, "name">[]): string {
  const clean = base.replace(/\s+/g, " ").trim().slice(0, BOOKMARK_NAME_MAX - 4) || m("bookmark");
  const taken = new Set(existing.map((b) => b.name.trim().toLowerCase()));
  if (!taken.has(clean.toLowerCase())) return clean;
  for (let n = 2; ; n++) {
    const name = `${clean} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** Bookmarks whose name contains every word of the query, those starting with it first; all for an empty query. */
export function matchBookmarks<B extends Pick<Bookmark, "name">>(bookmarks: readonly B[], query: string): B[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return [...bookmarks];
  const hits = bookmarks.filter((b) => {
    const name = b.name.toLowerCase();
    return words.every((w) => name.includes(w));
  });
  const q = query.trim().toLowerCase();
  return hits.sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)));
}

/**
 * What a bookmark without selection keeps as its place: the district (or city) of the node in the middle of the
 * view. A building counts for its district; land and regions keep no place (the bookmark shows the whole land).
 */
export function placeOf(city: CityPackage, node: number | null): number | null {
  let i = node;
  while (i !== null && i >= 0) {
    const kind = city.kind[i] as NodeKind;
    if (kind === NodeKind.District || kind === NodeKind.City) return i;
    if (kind !== NodeKind.Building) return null;
    const parent = city.parent[i]!;
    i = parent >= 0 && parent !== i ? parent : null;
  }
  return null;
}

/** "PaymentCache · relations", "3 selected", "Shipping" — what the search shows next to the name. */
export function describeBookmark(b: Bookmark, label: (id: string) => string | null): string {
  const parts: string[] = [];
  const first = b.select[0] ?? b.frame[0];
  const name = first !== undefined ? label(first) : null;
  if (b.select.length > 1) parts.push(selectionWords(b.select.length));
  else if (name) parts.push(name);
  else if (first === undefined) parts.push(selectionWords(0));
  if (b.lens !== "overview") parts.push(lensWord(b.lens));
  return parts.join(" · ");
}
