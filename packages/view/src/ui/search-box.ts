/**
 * The search and command palette (Ctrl+K or /). Draws hits from `SearchIndex` and commands from `matchCommands`;
 * what a pick does is decided by the caller.
 */

import type { CityPackage, MemberHit } from "@codecivitas/core";
import { h } from "./dom.js";
import { KIND_NAMES } from "./places.js";
import { typeKindWord } from "../app/window-text.js";
import { matchCommands, SearchIndex, type Command, type SearchHit } from "./search.js";
import { messages } from "../i18n/i18n.js";

const t = messages("search.box", {
  bookmarks: { en: "Bookmarks", de: "Lesezeichen" },
  places: { en: "Places and types", de: "Orte und Typen" },
  commands: { en: "Commands", de: "Befehle" },
  membersFirst: { en: "Members (first {count})", de: "Member (die ersten {count})" },
  members: { en: "Members", de: "Member" },
  lookingForMembers: { en: "Looking for members …", de: "Suche Member …" },
  nothingCalled: { en: "Nothing called “{query}”", de: "Nichts mit dem Namen „{query}“" },
  noSolution: { en: "No solution open", de: "Keine Solution geöffnet" },
  bookmarkKind: { en: "bookmark", de: "Lesezeichen" },
  domains: { en: "Business domains", de: "Fachbereiche" },
  domainKind: { en: "domain", de: "Fachbereich" },
  domainTypes: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
});

export interface SearchBoxOptions {
  city(): CityPackage | null;
  commands(): Command[];
  pickNode(index: number, hit: SearchHit): void;
  pickCommand(id: string): void;
  /**
   * Asks for members matching the query (they are not in the city package, the server knows them). The answer
   * comes back through `showMembers`. Not called for commands or queries shorter than two characters.
   */
  findMembers?(query: string): void;
  /** How a member hit reads: its name and where it is (type, place). */
  describeMember?(hit: MemberHit): { label: string; where: string; kind: string };
  pickMember?(hit: MemberHit): void;
  /** Bookmarks matching the query, with a short description; shown first. */
  bookmarks?(query: string): { name: string; where: string }[];
  pickBookmark?(name: string): void;
  /** Business domains matching the query, with the number of their types; shown after bookmarks. */
  domains?(query: string): { value: string; label: string; count: number }[];
  pickDomain?(value: string): void;
  /** Called with the time one query took, for the measurement in the console. */
  measured?(ms: number): void;
}

type Entry =
  | { type: "node"; hit: SearchHit }
  | { type: "member"; hit: MemberHit }
  | { type: "bookmark"; name: string; where: string }
  | { type: "domain"; value: string; label: string; count: number }
  | { type: "command"; command: Command }
  | { type: "group"; text: string };

const NODE_HITS = 30;
const COMMAND_HITS = 6;
const MEMBER_HITS = 12;
const MEMBER_DELAY_MS = 120;
const BOOKMARK_HITS = 8;

export class SearchBox {
  private index: SearchIndex | null = null;
  private indexedCity: CityPackage | null = null;
  private entries: Entry[] = [];
  private active = -1;
  private returnFocus: HTMLElement | null = null;
  /** Query the member hits belong to, and the hits; shown while they match what is typed. */
  private members: { query: string; hits: MemberHit[]; more: boolean } | null = null;
  private memberTimer: ReturnType<typeof setTimeout> | undefined;
  /** Member hits for the current query are still on their way. */
  private waiting = false;
  lastQueryMs = 0;

  constructor(
    private readonly doc: Document,
    private readonly root: HTMLElement,
    private readonly backdrop: HTMLElement,
    private readonly input: HTMLInputElement,
    private readonly list: HTMLUListElement,
    private readonly options: SearchBoxOptions,
  ) {
    input.addEventListener("input", () => this.update());
    input.addEventListener("keydown", (e) => this.onKey(e));
    backdrop.addEventListener("pointerdown", () => this.close());
    list.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the focus in the input
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(text = ""): void {
    if (!this.isOpen) this.returnFocus = this.doc.activeElement as HTMLElement | null;
    this.root.hidden = false;
    this.backdrop.hidden = false;
    this.input.value = text;
    this.input.focus();
    this.update();
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.backdrop.hidden = true;
    this.returnFocus?.focus();
  }

  /** Builds the index for the current city if it is not there yet (also ahead of time, when the browser is idle). */
  prepare(): SearchIndex | null {
    const city = this.options.city();
    if (!city) return null;
    if (this.indexedCity !== city) {
      this.index = new SearchIndex(city);
      this.indexedCity = city;
    }
    return this.index;
  }

  private update(): void {
    const t0 = performance.now();
    const { query, commandsOnly } = this.current();
    const entries: Entry[] = [];
    const marks = commandsOnly ? [] : (this.options.bookmarks?.(query) ?? []).slice(0, BOOKMARK_HITS);
    if (marks.length > 0) {
      entries.push({ type: "group", text: t("bookmarks") });
      for (const b of marks) entries.push({ type: "bookmark", name: b.name, where: b.where });
    }
    const domains = commandsOnly || query.length < 2 ? [] : (this.options.domains?.(query) ?? []);
    if (domains.length > 0) {
      entries.push({ type: "group", text: t("domains") });
      for (const d of domains) entries.push({ type: "domain", ...d });
    }
    const index = commandsOnly || query === "" ? null : this.prepare();
    const hits = index ? index.query(query, NODE_HITS) : [];
    if (marks.length + domains.length > 0 && hits.length > 0) entries.push({ type: "group", text: t("places") });
    for (const hit of hits) entries.push({ type: "node", hit });
    const wantsMembers = !commandsOnly && query.length >= 2 && this.options.findMembers !== undefined;
    if (wantsMembers && this.members?.query === query) this.pushMembers(entries);
    const commands = matchCommands(this.options.commands(), query);
    const shown = commandsOnly || query === "" ? commands : commands.slice(0, COMMAND_HITS);
    if (shown.length > 0) {
      if (entries.length > 0) entries.push({ type: "group", text: t("commands") });
      for (const command of shown) entries.push({ type: "command", command });
    }
    this.entries = entries;
    this.waiting = wantsMembers && this.members?.query !== query;
    this.lastQueryMs = performance.now() - t0;
    this.options.measured?.(this.lastQueryMs);
    this.render(query);
    this.setActive(entries.findIndex((e) => e.type !== "group"));
    clearTimeout(this.memberTimer);
    if (wantsMembers && this.members?.query !== query) this.memberTimer = setTimeout(() => this.options.findMembers!(query), MEMBER_DELAY_MS);
  }

  /** Member hits from the server for `query`; ignored if something else is typed by now. Keeps the active row. */
  showMembers(query: string, hits: MemberHit[], more: boolean): void {
    this.members = { query, hits, more };
    if (!this.isOpen || this.current().query !== query) return;
    const key = keyOf(this.entries[this.active]);
    this.update();
    const k = key === null ? -1 : this.entries.findIndex((e) => keyOf(e) === key);
    if (k >= 0) this.setActive(k);
  }

  /** The language changed (the window calls this): an open palette draws its hits again, keeping the active row. */
  refresh(): void {
    if (!this.isOpen) return;
    const key = keyOf(this.entries[this.active]);
    this.update();
    const k = key === null ? -1 : this.entries.findIndex((e) => keyOf(e) === key);
    if (k >= 0) this.setActive(k);
  }

  private current(): { query: string; commandsOnly: boolean } {
    const text = this.input.value.trim();
    const commandsOnly = text.startsWith(">");
    return { query: commandsOnly ? text.slice(1).trim() : text, commandsOnly };
  }

  private pushMembers(entries: Entry[]): void {
    const heading = entries.length > 0;
    const m = this.members;
    if (!m || m.hits.length === 0) return;
    const shown = m.hits.slice(0, MEMBER_HITS);
    if (heading) entries.push({ type: "group", text: m.more || m.hits.length > shown.length ? t("membersFirst", { count: shown.length }) : t("members") });
    for (const hit of shown) entries.push({ type: "member", hit });
  }

  private render(query: string): void {
    const doc = this.doc;
    this.list.textContent = "";
    this.active = -1;
    this.input.removeAttribute("aria-activedescendant");
    if (this.entries.length === 0) {
      this.list.append(h(doc, "li", { cls: "group nothing", text: this.waiting ? t("lookingForMembers") : query ? t("nothingCalled", { query }) : t("noSolution") }));
      return;
    }
    this.entries.forEach((entry, k) => {
      if (entry.type === "group") {
        this.list.append(h(doc, "li", { cls: "group", text: entry.text, attrs: { role: "presentation" } }));
        return;
      }
      const member = entry.type === "member" ? (this.options.describeMember?.(entry.hit) ?? { label: entry.hit.name, where: "", kind: entry.hit.kind }) : null;
      const li =
        entry.type === "node"
          ? h(doc, "li", { attrs: { role: "option", id: `hit-${k}` } }, h(doc, "span", { cls: "name", text: entry.hit.label }), h(doc, "span", { cls: "where", text: entry.hit.where }), h(doc, "span", { cls: "kind", text: entry.hit.folded ? foldedKindName(entry.hit.folded.what) : KIND_NAMES[entry.hit.kind] }))
          : member
            ? h(doc, "li", { attrs: { role: "option", id: `hit-${k}` } }, h(doc, "span", { cls: "name", text: member.label }), h(doc, "span", { cls: "where", text: member.where }), h(doc, "span", { cls: "kind", text: member.kind }))
            : entry.type === "command"
              ? h(doc, "li", { attrs: { role: "option", id: `hit-${k}` } }, h(doc, "span", { cls: "name", text: entry.command.label }), h(doc, "span", { cls: "where" }), h(doc, "span", { cls: "kind", text: entry.command.keys ?? "" }))
              : entry.type === "bookmark"
                ? h(doc, "li", { attrs: { role: "option", id: `hit-${k}` } }, h(doc, "span", { cls: "name", text: `★ ${entry.name}` }), h(doc, "span", { cls: "where", text: entry.where }), h(doc, "span", { cls: "kind", text: t("bookmarkKind") }))
                : entry.type === "domain"
                  ? h(doc, "li", { attrs: { role: "option", id: `hit-${k}` } }, h(doc, "span", { cls: "name", text: entry.label }), h(doc, "span", { cls: "where", text: t("domainTypes", { count: entry.count }) }), h(doc, "span", { cls: "kind", text: t("domainKind") }))
                  : null;
      if (!li) return;
      li.addEventListener("click", () => this.pick(k));
      li.addEventListener("pointermove", () => this.setActive(k));
      this.list.append(li);
    });
  }

  private setActive(k: number): void {
    if (this.active === k) return;
    const items = this.list.children;
    for (const li of items) li.removeAttribute("aria-selected");
    this.active = k;
    const li = k >= 0 ? this.doc.getElementById(`hit-${k}`) : null;
    if (li) {
      li.setAttribute("aria-selected", "true");
      li.scrollIntoView({ block: "nearest" });
      this.input.setAttribute("aria-activedescendant", li.id);
    } else this.input.removeAttribute("aria-activedescendant");
  }

  private move(step: number): void {
    if (this.entries.length === 0) return;
    let k = this.active;
    for (let n = 0; n < this.entries.length; n++) {
      k = (k + step + this.entries.length) % this.entries.length;
      if (this.entries[k]!.type !== "group") break;
    }
    this.active = -1;
    this.setActive(k);
  }

  private pick(k: number): void {
    const entry = this.entries[k];
    if (!entry || entry.type === "group") return;
    this.close();
    if (entry.type === "node") this.options.pickNode(entry.hit.index, entry.hit);
    else if (entry.type === "member") this.options.pickMember?.(entry.hit);
    else if (entry.type === "bookmark") this.options.pickBookmark?.(entry.name);
    else if (entry.type === "domain") this.options.pickDomain?.(entry.value);
    else this.options.pickCommand(entry.command.id);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "ArrowDown") this.move(1);
    else if (e.key === "ArrowUp") this.move(-1);
    else if (e.key === "Enter") this.pick(this.active);
    else if (e.key === "Escape") this.close();
    // The field is the one stop of the search: Tab would move the focus under its veil, where no key closes it.
    else if (e.key === "Tab") void 0;
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}

/** What a folded type is, as the card says it: "type alias" as written, a known kind in the words of the window. */
function foldedKindName(what: string): string {
  return typeKindWord(what);
}

function keyOf(entry: Entry | undefined): string | null {
  if (!entry) return null;
  switch (entry.type) {
    case "node":
      return entry.hit.folded ? `f${entry.hit.folded.id}` : `n${entry.hit.index}`;
    case "member":
      return `m${entry.hit.id}`;
    case "command":
      return `c${entry.command.id}`;
    case "bookmark":
      return `b${entry.name}`;
    case "domain":
      return `d${entry.value}`;
    default:
      return null;
  }
}
