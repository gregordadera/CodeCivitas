/**
 * Bookmarks of one solution, kept by the server in a file of their own under the CodeCivitas home
 * (`bookmarks/<name>-<hash>.json`), so they outlast the browser, its port and the window. Nothing is written into
 * the solution.
 */

import { createHash } from "node:crypto";
import { withReason } from "./refusal.js";
import { basename, join, resolve } from "node:path";
import { HomeFile } from "./home-file.js";
import {
  BOOKMARK_NAME_MAX,
  BOOKMARKS_MAX,
  EDGE_KINDS,
  HEALTH_VIEWS,
  LENS_METRICS,
  LENSES,
  PATH_MODES,
  type Bookmark,
  type Focus,
  type HealthView,
  type Lens,
  type LensMetric,
  type PathMode,
} from "@codecivitas/core";

export const BOOKMARKS_SCHEMA = "codecivitas.bookmarks/0.1";
const IDS_MAX = 50;
const ID_LENGTH_MAX = 500;

interface BookmarkFile {
  schema: typeof BOOKMARKS_SCHEMA;
  solution: string;
  bookmarks: Bookmark[];
}

export class BookmarkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookmarkError";
  }
}

/** Where the bookmarks of a solution are kept. */
export function bookmarkPathFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "bookmarks", `${name}-${hash}.json`);
}

/** Names compare without regard to case and surrounding spaces. */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export class BookmarkStore {
  private items: Bookmark[] = [];
  /** The file, which another CodeCivitas on the same home may write too (`home-file.ts`). */
  private readonly file: HomeFile;

  private constructor(
    readonly path: string,
    readonly solution: string,
  ) {
    this.file = new HomeFile(path);
  }

  /** The bookmarks of a solution; an unreadable file counts as none and is left untouched until the next save. */
  static open(home: string, solution: string): BookmarkStore {
    const store = new BookmarkStore(bookmarkPathFor(home, solution), solution);
    store.load();
    return store;
  }

  private load(): void {
    const text = this.file.read();
    // There but not readable now: what this process holds stays (`HomeFile.read`).
    if (text === undefined) return;
    this.items = [];
    if (text === null) return;
    try {
      const file = JSON.parse(text) as Partial<BookmarkFile>;
      if (Array.isArray(file.bookmarks)) {
        for (const raw of file.bookmarks) {
          const b = clean(raw);
          if (b && !this.items.some((x) => sameName(x.name, b.name))) this.items.push({ ...b, savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date(0).toISOString() });
        }
      }
    } catch {
      // A broken file shows as no bookmarks; saving writes a fresh one.
    }
  }

  /** What another CodeCivitas wrote since is read first. */
  private fresh(): void {
    if (this.file.changed()) this.load();
  }

  /** A change on the file as it is now, under its lock. */
  private change<T>(apply: () => T): T {
    return this.file.locked(() => {
      this.fresh();
      return apply();
    });
  }

  list(): Bookmark[] {
    this.fresh();
    return this.items.map((b) => ({ ...b, select: [...b.select], frame: [...b.frame] }));
  }

  find(name: string): Bookmark | undefined {
    this.fresh();
    return this.items.find((b) => sameName(b.name, name));
  }

  /** Saves (or replaces one of the same name; `replaces` renames). Throws `BookmarkError` on bad input. */
  save(input: unknown, replaces?: string, now: Date = new Date()): Bookmark {
    return this.change(() => this.saveNow(input, replaces, now));
  }

  private saveNow(input: unknown, replaces: string | undefined, now: Date): Bookmark {
    const b = clean(input);
    if (!b) throw withReason(new BookmarkError(`A bookmark needs a name of 1 to ${BOOKMARK_NAME_MAX} characters, a lens and at most ${IDS_MAX} symbols.`), "bookmark-invalid", { nameMax: BOOKMARK_NAME_MAX, symbolsMax: IDS_MAX });
    const saved: Bookmark = { ...b, savedAt: now.toISOString() };
    const keep = this.items.filter((x) => !sameName(x.name, saved.name) && !(replaces !== undefined && sameName(x.name, replaces)));
    if (keep.length >= BOOKMARKS_MAX) throw withReason(new BookmarkError(`At most ${BOOKMARKS_MAX} bookmarks per solution.`), "bookmark-limit", { max: BOOKMARKS_MAX });
    // A renamed or replaced bookmark keeps its place in the list.
    const at = this.items.findIndex((x) => sameName(x.name, replaces ?? saved.name));
    const before = at < 0 ? keep.length : this.items.slice(0, at).filter((x) => keep.includes(x)).length;
    keep.splice(before, 0, saved);
    this.items = keep;
    this.write();
    return saved;
  }

  /**
   * Replaces the IDs of renamed and moved types in selection and frame after a new analysis: `succession` gives
   * the new ID of an old one (sure matches only, `changes.ts`). Others stay; `show` leaves out what the model no longer
   * has, as before. Returns the number of bookmarks changed; writes the file when there are any.
   */
  follow(succession: (id: string) => string | null | undefined): number {
    return this.change(() => this.followNow(succession));
  }

  private followNow(succession: (id: string) => string | null | undefined): number {
    let changed = 0;
    const map = (ids: string[]): string[] | null => {
      let any = false;
      const out = ids.map((id) => {
        const next = succession(id);
        if (typeof next !== "string" || next === id) return id;
        any = true;
        return next;
      });
      // A selection of an old and a new ID that are now one names it once.
      return any ? [...new Set(out)] : null;
    };
    this.items = this.items.map((b) => {
      const select = map(b.select);
      const frame = map(b.frame);
      if (!select && !frame) return b;
      changed++;
      return { ...b, select: select ?? b.select, frame: frame ?? b.frame };
    });
    if (changed > 0) this.write();
    return changed;
  }

  remove(name: string): boolean {
    return this.change(() => {
      const keep = this.items.filter((b) => !sameName(b.name, name));
      if (keep.length === this.items.length) return false;
      this.items = keep;
      this.write();
      return true;
    });
  }

  private write(): void {
    const file: BookmarkFile = { schema: BOOKMARKS_SCHEMA, solution: this.solution, bookmarks: this.items };
    // Written next to it, then renamed: a crash never leaves half a file.
    this.file.write(JSON.stringify(file, null, 2) + "\n");
  }
}

/** Checks and copies a bookmark from outside (a view, a file). Null if it is not usable. */
function clean(raw: unknown): Omit<Bookmark, "savedAt"> | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.replace(/\s+/g, " ").trim() : "";
  if (name.length === 0 || name.length > BOOKMARK_NAME_MAX) return null;
  if (typeof r.lens !== "string" || !(LENSES as readonly string[]).includes(r.lens)) return null;
  const ids = (v: unknown): string[] | null => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > IDS_MAX) return null;
    return v.every((x) => typeof x === "string" && x.length > 0 && x.length <= ID_LENGTH_MAX) ? [...(v as string[])] : null;
  };
  const select = ids(r.select);
  const frame = ids(r.frame);
  if (!select || !frame) return null;
  const focus = cleanFocus(r.focus);
  if (focus === undefined) return null;
  // What the lens colours by (complexity, layers); an unknown value is dropped, not the bookmark.
  const metric = typeof r.metric === "string" && (LENS_METRICS as readonly string[]).includes(r.metric) ? (r.metric as LensMetric) : undefined;
  // The question of the lens Path, likewise: an unknown value is dropped, not the bookmark.
  const path = typeof r.path === "string" && (PATH_MODES as readonly string[]).includes(r.path) ? (r.path as PathMode) : undefined;
  // The view of the lens Health, likewise.
  const healthView = typeof r.healthView === "string" && (HEALTH_VIEWS as readonly string[]).includes(r.healthView) ? (r.healthView as HealthView) : undefined;
  return { name, select, lens: r.lens as Lens, focus, frame, ...(metric ? { metric } : {}), ...(path ? { path } : {}), ...(healthView ? { healthView } : {}) };
}

function cleanFocus(raw: unknown): Focus | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object") return undefined;
  const f = raw as Record<string, unknown>;
  if (f.direction !== "in" && f.direction !== "out" && f.direction !== "both") return undefined;
  if (typeof f.depth !== "number" || !Number.isInteger(f.depth) || f.depth < 1 || f.depth > 5) return undefined;
  if (f.rest !== "dim" && f.rest !== "isolate") return undefined;
  const focus: Focus = { direction: f.direction, depth: f.depth, rest: f.rest };
  if (f.kinds !== undefined) {
    if (!Array.isArray(f.kinds) || !f.kinds.every((k) => (EDGE_KINDS as readonly unknown[]).includes(k))) return undefined;
    focus.kinds = [...(f.kinds as NonNullable<Focus["kinds"]>)];
  }
  return focus;
}
