/**
 * The panel Structure: the city as a tree, the way a solution explorer shows it. Land (solution)
 * › region (solution folder) › city (project) › district (namespace) › building (type). A click in the tree selects
 * and flies there; a selection in the city opens the tree down to its entry.
 *
 * This file decides without DOM (tested in Node): the entries and their order, which rows are visible (expanded
 * nodes, the filter), keyboard navigation in the ARIA tree pattern, type-ahead, the window of rows a virtual list
 * draws, and counts per folder. `ui/structure-panel.ts` draws it; `app/window/structure.ts` feeds it.
 *
 * Built for a second source of entries: a source is anything that answers `TreeSource`. The namespace view reads the
 * city package; a later view by project folders and files (and members as the last level) may load its children
 * asynchronously (`children` returns null until they are there, `load` asks for them). Entries have keys of their
 * own and point at a place of the city by its model ID (`target`), never by a node index: keys and expanded state
 * survive a new analysis as long as the IDs stay.
 */

import { NodeKind, type Access, type CityPackage, type MemberKind } from "@codecivitas/core";
import type { MemberIcon } from "./structure-look.js";

/** What an entry is. The namespace view uses the five kinds of the city; the others are for a view by files. */
export type EntryKind = "land" | "region" | "city" | "district" | "building" | "folder" | "file" | "member";

export interface TreeEntry {
  /** Unique within its source. */
  key: string;
  /** The name: what the filter and type-ahead look at. */
  label: string;
  /** What the row shows instead of the name, when it differs: a member as `Mix(ColorMixRequest) : ColorMixResult`. */
  display?: string;
  kind: EntryKind;
  /** Model ID of the place in the city the entry stands for; null: none (a folder of files, a member). */
  target: string | null;
  /** Whether the entry can have children (they may not be loaded yet). */
  branch: boolean;
  /** A member: the model ID of its type (its building), which a pick selects and the pointer lights up. */
  owner?: string;
  /** A type in one of its files, or a member: index into the files of the type (`source.request`); -1 for none. */
  file?: number;
  /** A type declared in several files (partial): this row is file `at` (from 1) of `of`; every row of it is marked. */
  parts?: { at: number; of: number };
  /** A file: `FileTreeFlag` bits (generated, markup, no types). */
  flags?: number;
  /** A group of the view by folders: types without a file, files outside the project folder, other files. */
  group?: "noFile" | "outside" | "loose";
  /** A member: what it is, who may use it, and its symbol (a field of an enum is a value, a const a constant). */
  member?: { kind: MemberKind; access: Access; icon?: MemberIcon };
}

/** A source of entries: one view of the tree. */
export interface TreeSource {
  /** Name of the view, e.g. "namespace". */
  readonly id: string;
  roots(): readonly string[];
  entry(key: string): TreeEntry | undefined;
  /** Children in the order shown; null while they are still loading (`load` asks for them). */
  children(key: string): readonly string[] | null;
  /** Asks for the children of `key`; the source calls `StructureTree.invalidate` once they are there. */
  load?(key: string): void;
  parent(key: string): string | null;
  /** The entries that stand for the place with this model ID (a partial type may stand in several files). */
  entriesOf(target: string): readonly string[];
  /** Every entry known now, for the filter. A source that loads lazily filters what it knows. */
  all(): Iterable<string>;
}

const KIND_OF: Record<NodeKind, EntryKind> = {
  [NodeKind.Land]: "land",
  [NodeKind.Region]: "region",
  [NodeKind.City]: "city",
  [NodeKind.District]: "district",
  [NodeKind.Building]: "building",
};

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/**
 * The tree as the city orders it, from the city package. Keys are the model IDs of the nodes. Within a node, places
 * (regions, cities, districts) come before buildings, each by name, as folders come before files in an explorer.
 *
 * A district named like the place above it (the root namespace "Shop.Web" of the project "Shop.Web") is folded into
 * it, as the path bar leaves it out: its children stand under the project, and its ID leads to the project's entry.
 */
export function namespaceSource(city: CityPackage): TreeSource & { indexOf(key: string): number | undefined } {
  const n = city.nodeCount;
  const ids: string[] = new Array(n);
  const byKey = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const id = city.strings[city.idRef[i]!] ?? `#${i}`;
    ids[i] = id;
    byKey.set(id, i);
  }
  const label = (i: number) => city.strings[city.labelRef[i]!] ?? "";
  const folded = (i: number) => {
    const p = city.parent[i]!;
    return p >= 0 && city.kind[i] === NodeKind.District && label(i) === label(p);
  };
  /** The node an entry of `i` stands for: `i`, or the place a folded district went into. */
  const shownAs = (i: number) => {
    let k = i;
    while (folded(k)) k = city.parent[k]!;
    return k;
  };
  const sorted = new Map<number, string[]>();
  const entries = new Map<number, TreeEntry>();
  const kidsOf = (i: number, out: number[]) => {
    for (let c = i + 1; c < city.subtreeEnd[i]!; c = city.subtreeEnd[c]!) {
      if (folded(c)) kidsOf(c, out);
      else out.push(c);
    }
    return out;
  };
  return {
    id: "namespace",
    indexOf: (key) => byKey.get(key),
    roots: () => (n > 0 ? [ids[0]!] : []),
    entry(key) {
      const i = byKey.get(key);
      if (i === undefined || folded(i)) return undefined;
      let e = entries.get(i);
      if (!e) {
        e = { key, label: label(i), kind: KIND_OF[city.kind[i] as NodeKind] ?? "building", target: key, branch: city.subtreeEnd[i]! > i + 1 };
        entries.set(i, e);
      }
      return e;
    },
    children(key) {
      const i = byKey.get(key);
      if (i === undefined || folded(i)) return [];
      let list = sorted.get(i);
      if (!list) {
        const kids = kidsOf(i, []);
        kids.sort((a, b) => {
          const fa = city.kind[a] === NodeKind.Building ? 1 : 0;
          const fb = city.kind[b] === NodeKind.Building ? 1 : 0;
          return fa - fb || collator.compare(label(a), label(b)) || a - b;
        });
        list = kids.map((c) => ids[c]!);
        sorted.set(i, list);
      }
      return list;
    },
    parent(key) {
      const i = byKey.get(key);
      if (i === undefined) return null;
      const p = city.parent[i]!;
      return p >= 0 ? ids[shownAs(p)]! : null;
    },
    entriesOf(target) {
      const i = byKey.get(target);
      return i === undefined ? [] : [ids[shownAs(i)]!];
    },
    all: () => ids.filter((_, i) => !folded(i)),
  };
}

// --- visible rows -----------------------------------------------------------------------------------------------

export interface TreeRow {
  key: string;
  entry: TreeEntry;
  /** `aria-level`, from 1. */
  level: number;
  /** `aria-posinset` and `aria-setsize` among the visible siblings. */
  posinset: number;
  setsize: number;
  /** `aria-expanded`: null for a leaf. */
  open: boolean | null;
  /** Expanded, but its children are still loading. */
  loading: boolean;
  /** The entry itself matches the filter (not only an ancestor of a match). */
  match: boolean;
}

export interface TreeFilter {
  /** Part of the name, any case; "" for none. */
  text: string;
  /** Which entries count (only changed, only what the lens shows); null for all. Folders usually return false. */
  keep: ((entry: TreeEntry) => boolean) | null;
  /** Changes whenever `keep` would answer differently (a new lens paint): the tree computes anew. */
  version?: string | number;
}

/**
 * State of the tree: the source, the expanded entries, the filter and the rows that follow from them. Rows are
 * computed when something of these changes, never on a move of the camera.
 */
export class StructureTree {
  private src: TreeSource | null = null;
  /** Expanded by the user, by key; kept across a new source (a new analysis) as far as the keys stay. */
  readonly expanded = new Set<string>();
  /** While a filter is set every shown folder is open; these the user closed under the filter. */
  private closedUnderFilter = new Set<string>();
  private filterText = "";
  private keep: TreeFilter["keep"] = null;
  private filterVersion: string | number | undefined;
  /** Shown entries under the filter (matches and their ancestors), and the matches themselves. */
  private shown: Set<string> | null = null;
  private matches: Set<string> | null = null;
  private cache: TreeRow[] | null = null;
  private rowOf: Map<string, number> | null = null;
  /** Grows with every change of the rows. */
  version = 0;

  get source(): TreeSource | null {
    return this.src;
  }

  /** Views shown so far (`TreeSource.id`). */
  private readonly seen = new Set<string>();

  /**
   * A new source (a new analysis, another view). The top of a view stays open the first time it shows, unless an
   * entry of it is open already (kept from before a reload).
   */
  setSource(source: TreeSource | null): void {
    if (source === this.src) return;
    this.src = source;
    if (source && !this.seen.has(source.id)) {
      this.seen.add(source.id);
      const roots = source.roots();
      if (!roots.some((r) => this.expanded.has(r))) for (const r of roots) this.expanded.add(r);
    }
    this.shown = null;
    this.invalidate();
  }

  /** Called whenever the user's expanded entries change (opened, closed, revealed): the window keeps them. */
  onExpandedChange: (() => void) | null = null;

  /**
   * Something of the source changed (children loaded): rows are computed anew. `content`: entries came or went (the
   * members of a type arrived), so the filter looks at them again too.
   */
  invalidate(content = false): void {
    if (content) this.shown = null;
    this.cache = null;
    this.rowOf = null;
    this.version++;
  }

  get filtering(): boolean {
    return this.filterText !== "" || this.keep !== null;
  }

  get filter(): string {
    return this.filterText;
  }

  /** Sets the filter. Returns true when the rows change. */
  setFilter(filter: TreeFilter): boolean {
    const text = filter.text.trim().toLowerCase();
    // `keep` is a new function with every update of the window: the version says whether it answers differently.
    const sameKeep = (filter.keep === null) === (this.keep === null) && filter.version === this.filterVersion;
    if (text === this.filterText && sameKeep) return false;
    if (text !== this.filterText) this.closedUnderFilter.clear();
    this.filterText = text;
    this.keep = filter.keep;
    this.filterVersion = filter.version;
    this.shown = null;
    this.invalidate();
    return true;
  }

  /** Whether an entry is open now. */
  isOpen(key: string): boolean {
    return this.filtering ? !this.closedUnderFilter.has(key) : this.expanded.has(key);
  }

  /** Opens or closes an entry; returns whether it is open now. A source that loads lazily is asked for children. */
  setOpen(key: string, open: boolean): boolean {
    const e = this.src?.entry(key);
    if (!e || !e.branch) return false;
    if (this.filtering) {
      if (open) this.closedUnderFilter.delete(key);
      else this.closedUnderFilter.add(key);
    } else {
      if (open) this.expanded.add(key);
      else this.expanded.delete(key);
      this.onExpandedChange?.();
    }
    if (open && this.src?.children(key) === null) this.src.load?.(key);
    this.invalidate();
    return open;
  }

  toggle(key: string): boolean {
    return this.setOpen(key, !this.isOpen(key));
  }

  /** `*`: opens every sibling of the entry (ARIA tree pattern). */
  expandSiblings(key: string): void {
    const src = this.src;
    if (!src) return;
    const parent = src.parent(key);
    const siblings = parent === null ? src.roots() : (src.children(parent) ?? []);
    for (const s of siblings) if (src.entry(s)?.branch && !this.isOpen(s)) this.setOpen(s, true);
  }

  /**
   * "Collapse all", as an explorer does it: every entry closes but the top ones, so the solution shows its projects
   * (and solution folders). Under a filter the shown entries close for as long as the filter stays.
   */
  collapseAll(): void {
    const src = this.src;
    if (!src) return;
    const roots = new Set(src.roots());
    if (this.filtering) {
      if (!this.shown) this.computeShown(src);
      for (const k of this.shown!) if (!roots.has(k)) this.closedUnderFilter.add(k);
      for (const r of roots) this.closedUnderFilter.delete(r);
    } else {
      this.expanded.clear();
      for (const r of roots) this.expanded.add(r);
      this.onExpandedChange?.();
    }
    this.invalidate();
  }

  /** The rows shown now, top to bottom. */
  rows(): readonly TreeRow[] {
    if (this.cache) return this.cache;
    const src = this.src;
    const out: TreeRow[] = [];
    if (src) {
      if (this.filtering && !this.shown) this.computeShown(src);
      const shown = this.filtering ? this.shown : null;
      const visible = (keys: readonly string[]) => (shown ? keys.filter((k) => shown.has(k)) : keys);
      // Depth first without recursion: a stack of sibling lists and where we are in each.
      const stack: { keys: readonly string[]; at: number; level: number }[] = [{ keys: visible(src.roots()), at: 0, level: 1 }];
      while (stack.length > 0) {
        const top = stack[stack.length - 1]!;
        if (top.at >= top.keys.length) {
          stack.pop();
          continue;
        }
        const key = top.keys[top.at]!;
        const posinset = ++top.at;
        const entry = src.entry(key);
        if (!entry) continue;
        const kids = entry.branch ? src.children(key) : [];
        const shownKids = kids === null ? null : visible(kids);
        // Under a filter a folder without shown children is a leaf: there is nothing to open.
        const branch = entry.branch && (shown === null || shownKids === null || shownKids.length > 0);
        const open = branch ? this.isOpen(key) : null;
        // Open but not loaded (kept open from before a reload, or after a new analysis): asked for now; a source asks once.
        if (open && kids === null) src.load?.(key);
        out.push({ key, entry, level: top.level, posinset, setsize: top.keys.length, open, loading: open === true && kids === null, match: this.matches?.has(key) ?? false });
        if (open && shownKids && shownKids.length > 0) stack.push({ keys: shownKids, at: 0, level: top.level + 1 });
      }
    }
    this.cache = out;
    return out;
  }

  /** Row of an entry among the rows shown, or -1. */
  indexOf(key: string): number {
    if (!this.rowOf) {
      this.rowOf = new Map();
      this.rows().forEach((r, k) => this.rowOf!.set(r.key, k));
    }
    return this.rowOf.get(key) ?? -1;
  }

  /**
   * Opens the tree down to the entry of a place of the city (its model ID) and returns its row, or -1 when the
   * source has no entry for it or the filter hides it. Ancestors are opened for good, as a user would.
   */
  reveal(target: string, parts = 1): number {
    const src = this.src;
    if (!src) return -1;
    const keys = src.entriesOf(target);
    const key = keys[0];
    if (key === undefined) return -1;
    if (this.filtering) {
      if (!this.shown) this.computeShown(src);
      if (!this.shown!.has(key)) return -1;
    }
    let changed = false;
    // `parts`: a partial type opens down to its other files too (up to that many entries), so all of them show.
    for (const k of keys.slice(0, Math.max(1, parts))) {
      if (this.filtering && !this.shown!.has(k)) continue;
      for (let p = src.parent(k); p !== null; p = src.parent(p)) {
        if (!this.isOpen(p)) {
          this.setOpen(p, true);
          changed = true;
        }
      }
    }
    if (changed) this.invalidate();
    return this.indexOf(key);
  }

  private computeShown(src: TreeSource): void {
    const shown = new Set<string>();
    const matches = new Set<string>();
    const text = this.filterText;
    const keep = this.keep;
    for (const key of src.all()) {
      const e = src.entry(key);
      if (!e) continue;
      if (text !== "" && !e.label.toLowerCase().includes(text)) continue;
      if (keep && !keep(e)) continue;
      matches.add(key);
      for (let k: string | null = key; k !== null && !shown.has(k); k = src.parent(k)) shown.add(k);
    }
    this.shown = shown;
    this.matches = matches;
  }

  /** Entries that match the filter now (0 without a filter). */
  get matchCount(): number {
    if (!this.filtering || !this.src) return 0;
    if (!this.shown) this.computeShown(this.src);
    return this.matches?.size ?? 0;
  }
}

// --- counts per folder ------------------------------------------------------------------------------------------

/**
 * How many of the given places lie below each entry ("3 changed" at a namespace): every target counts once at each
 * ancestor of its entries. A partial type stands under each of its files (the view by folders): every file and folder
 * above one of its entries counts it, and a folder above two of them still counts it once. Leaves get no count of
 * their own.
 */
export function countBelow(source: TreeSource, targets: Iterable<string>): Map<string, number> {
  const out = new Map<string, number>();
  const seen = new Set<string>();
  for (const t of targets) {
    const keys = source.entriesOf(t);
    if (keys.length === 0) continue;
    seen.clear();
    for (const key of keys) {
      // Up to where an earlier entry of the same target went: the ancestors above are counted already.
      for (let p = source.parent(key); p !== null && !seen.has(p); p = source.parent(p)) {
        seen.add(p);
        out.set(p, (out.get(p) ?? 0) + 1);
      }
    }
  }
  return out;
}

// --- keyboard ---------------------------------------------------------------------------------------------------

export type TreeCommand =
  | { focus: number }
  | { open: string; value: boolean }
  | { select: string; fly: boolean; toggle: boolean }
  | { expandSiblings: string }
  | { type: string }
  | { menu: string };

export interface KeyInput {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/**
 * What a key does in the tree (ARIA tree pattern), for the row `at` among `rows`; null when the key is not the tree's
 * (Tab, F6, Esc and shortcuts with Ctrl or Alt go on to the window). `page`: rows a page key moves.
 */
export function treeKey(input: KeyInput, rows: readonly TreeRow[], at: number, page = 10): TreeCommand | null {
  const { key } = input;
  if (input.alt) return null;
  if (key === "F10" && input.shift) return at >= 0 && rows[at] ? { menu: rows[at]!.key } : null;
  if (input.ctrl && key !== " ") return null;
  if (rows.length === 0) return null;
  const last = rows.length - 1;
  const here = Math.max(0, Math.min(last, at));
  const row = rows[here]!;
  switch (key) {
    case "ArrowDown":
      return { focus: at < 0 ? 0 : Math.min(last, here + 1) };
    case "ArrowUp":
      return { focus: at < 0 ? 0 : Math.max(0, here - 1) };
    case "Home":
      return { focus: 0 };
    case "End":
      return { focus: last };
    case "PageDown":
      return { focus: Math.min(last, here + page) };
    case "PageUp":
      return { focus: Math.max(0, here - page) };
    case "ArrowRight":
      if (row.open === false) return { open: row.key, value: true };
      // Open: to the first child; a leaf keeps the focus where it is.
      if (row.open === true && rows[here + 1] && rows[here + 1]!.level > row.level) return { focus: here + 1 };
      return { focus: here };
    case "ArrowLeft": {
      if (row.open === true) return { open: row.key, value: false };
      for (let k = here - 1; k >= 0; k--) if (rows[k]!.level < row.level) return { focus: k };
      return { focus: here };
    }
    case "Enter":
      return { select: row.key, fly: true, toggle: false };
    case " ":
    case "Spacebar":
      return { select: row.key, fly: false, toggle: input.ctrl === true };
    case "*":
      return { expandSiblings: row.key };
    case "ContextMenu":
      return { menu: row.key };
  }
  // A printable character: type-ahead.
  if (key.length === 1 && key.trim() !== "") return { type: key };
  return null;
}

/** Type-ahead: letters typed in quick succession form a prefix; a pause starts a new one. */
export class TypeAhead {
  private buffer = "";
  private at = 0;
  constructor(private readonly pauseMs = 700) {}

  /** The prefix after this character, typed at `now` (ms). */
  feed(char: string, now: number): string {
    if (now - this.at > this.pauseMs) this.buffer = "";
    this.at = now;
    // The same letter again walks through the entries with that letter (as in an explorer).
    this.buffer = this.buffer === char.toLowerCase() ? this.buffer : this.buffer + char.toLowerCase();
    return this.buffer;
  }
}

/**
 * The next row whose name starts with `prefix`, after `at` for a single letter (so the same letter walks on), from
 * `at` itself for a longer prefix; wraps around. -1 when none.
 */
export function findByPrefix(rows: readonly TreeRow[], prefix: string, at: number): number {
  if (rows.length === 0 || prefix === "") return -1;
  const p = prefix.toLowerCase();
  const start = prefix.length === 1 ? at + 1 : Math.max(0, at);
  for (let k = 0; k < rows.length; k++) {
    const i = (((start + k) % rows.length) + rows.length) % rows.length;
    if (rows[i]!.entry.label.toLowerCase().startsWith(p)) return i;
  }
  return -1;
}

// --- virtual list -----------------------------------------------------------------------------------------------

/** Rows a virtual list draws for this scroll position: `[start, end)`, with `overscan` rows beyond either edge. */
export function virtualWindow(scrollTop: number, viewport: number, rowHeight: number, count: number, overscan = 6): { start: number; end: number } {
  if (count === 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const visible = Math.ceil(Math.max(0, viewport) / rowHeight) + 1;
  const start = Math.max(0, Math.min(count - 1, first) - overscan);
  const end = Math.min(count, first + visible + overscan);
  return { start, end: Math.max(start, end) };
}

/** The scroll position that shows row `index` whole, moving as little as possible; null when it is in view. */
export function scrollToShow(index: number, scrollTop: number, viewport: number, rowHeight: number): number | null {
  const top = index * rowHeight;
  const bottom = top + rowHeight;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewport) return Math.max(0, bottom - viewport);
  return null;
}
