/**
 * Bookmarks (B, ★): the form that names one, going to one; and the search box, which finds bookmarks among the rest.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import type { MemberHit } from "@codecivitas/core";
import { describeBookmark, matchBookmarks, placeOf, suggestBookmarkName } from "../../ui/bookmarks.js";
import { memberKindShort, memberLabel } from "../../ui/code.js";
import { searchDomains } from "../domain-lens.js";
import { SearchBox } from "../../ui/search-box.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupBookmarks(ctx: WindowContext): void {
  const {
    doc, $, canvas, renderer, lacks, unavailable, app, city, single, whereOf, say, typeSimpleName, openBuilding,
    commands, runCommand,
  } = ctx;
  share(ctx, {
    get labelOfId() { return labelOfId; },
    get openBookmarkForm() { return openBookmarkForm; },
    get goBookmark() { return goBookmark; },
    get search() { return search; },
  });

  // --- bookmarks (B, ★): the server keeps them per solution -------------------------------------------------

  const bookmarkForm = $<HTMLFormElement>("bookmark-form");
  const bookmarkName = $<HTMLInputElement>("bookmark-name");
  let bookmarkReturn: HTMLElement | null = null;
  const labelOfId = (id: string) => (app.indexOf(id) !== undefined ? app.label(id) : null);
  /** The district or city in the middle of the view: the place of a bookmark without selection. */
  const placeInView = (): string[] => {
    const c = city();
    if (!c) return [];
    const r = canvas.getBoundingClientRect();
    const node = placeOf(c, renderer.pick(r.left + r.width / 2, r.top + r.height / 2));
    return node === null ? [] : [app.idOf(node)];
  };
  const closeBookmarkForm = () => {
    if (bookmarkForm.hidden) return;
    bookmarkForm.hidden = true;
    bookmarkReturn?.focus();
  };
  function openBookmarkForm() {
    if (lacks("save")) return unavailable("save");
    if (city()?.stage !== "full") return say(w("bookmarkNeedsCity"));
    const i = single();
    const place = placeInView()[0];
    const n = app.scene.select.length;
    const base = i !== null ? app.labelOf(i) : n > 1 ? w("bookmarkSeveral", { count: n }) : place !== undefined ? app.label(place) : w("bookmarkWhole");
    bookmarkName.value = suggestBookmarkName(app.scene.lens === "relations" ? w("bookmarkRelations", { name: base }) : base, app.bookmarks);
    bookmarkReturn = doc.activeElement as HTMLElement | null;
    bookmarkForm.hidden = false;
    bookmarkName.focus();
    bookmarkName.select();
  }
  bookmarkForm.onsubmit = (e) => {
    e.preventDefault();
    const name = bookmarkName.value.replace(/\s+/g, " ").trim();
    if (name === "") return;
    const same = app.bookmarks.find((b) => b.name.toLowerCase() === name.toLowerCase());
    app.saveBookmark(name, placeInView());
    closeBookmarkForm();
    // One the repository shares is not replaced: the own one shows in its place, the file stays as it is.
    say(!same ? w("bookmarkSaved", { name }) : same.fromRepository ? w("bookmarkOverShared", { name }) : w("bookmarkReplaced", { name }));
  };
  $("bookmark-cancel").onclick = closeBookmarkForm;
  bookmarkForm.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    // From Save or Cancel too, and without the window's Escape (it would clear the selection or close a panel).
    e.stopPropagation();
    closeBookmarkForm();
  });
  const goBookmark = (name: string) => {
    if (!app.openBookmark(name)) say(w("bookmarkMissing", { name }));
  };

  const search = new SearchBox(doc, $("palette"), $("palette-back"), $<HTMLInputElement>("palette-input"), $<HTMLUListElement>("palette-list"), {
    city,
    bookmarks: (query) => matchBookmarks(app.bookmarks, query).map((b) => ({ name: b.name, where: [describeBookmark(b, labelOfId), b.fromRepository ? w("bookmarkShared") : ""].filter((t) => t).join(" · ") })),
    pickBookmark: goBookmark,
    // Search by business domain: picking one shows the lens Domain with all its buildings selected.
    domains: (query) => searchDomains(app.codeFacts.facts, query, (id) => app.indexOf(id)).map((d) => ({ value: d.value, label: d.label, count: d.nodes.length })),
    pickDomain: (value) => {
      const hit = searchDomains(app.codeFacts.facts, value, (id) => app.indexOf(id), 50).find((d) => d.value === value);
      if (!hit) return;
      if (app.scene.lens !== "domain") app.setLens("domain");
      const c = city();
      app.setSelection(c ? hit.nodes.map((n) => c.strings[c.idRef[n]!]!) : [], { fly: true });
    },
    commands,
    // A folded type is selected by its own ID: the card shows it, the city its building.
    pickNode: (index, hit) => (hit.folded ? app.setSelection([hit.folded.id], { fly: true }) : app.select(index, { fly: true, via: "search" })),
    pickCommand: runCommand,
    findMembers: (query) => app.findMembers(query, 20),
    describeMember: (hit: MemberHit) => {
      const i = app.indexOf(hit.type);
      const type = typeSimpleName(hit.type);
      return { label: memberLabel(hit.name, hit.kind, type), where: i === undefined ? hit.type : [type, whereOf(i)].filter((t) => t).join(" · "), kind: memberKindShort(hit) };
    },
    pickMember: (hit: MemberHit) => {
      const i = app.indexOf(hit.type);
      if (i === undefined) return app.openCode(hit.id);
      app.select(i, { via: "search" });
      openBuilding(i, hit.id);
    },
  });
  $("search-open").onclick = () => search.open();
}
