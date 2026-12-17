/**
 * The bookmarks a repository shares: `.codecivitas/bookmarks.json` in the folder of the solution, beside the curated
 * tours and the zoning. `codecivitas bookmarks export` writes the user's own bookmarks from the home into it; the server
 * reads it when the solution opens and with every new analysis shown, and lists its bookmarks beside the user's own,
 * marked `fromRepository` and read-only (`BookmarkStore`). An own bookmark of the same name wins. The server writes
 * this file only when the user shares from the window ("Share with the team", `share-files.ts`), as the export does.
 *
 * The file is foreign data, read like a tour file: only from a plain `.codecivitas` folder inside the solution folder
 * (no symbolic link, no junction), only a plain file, at most `BOOKMARK_FILE_BYTES`, every bookmark checked as one from
 * a window is (`cleanBookmark`), and stricter: a bookmark whose name or ID holds a control or format character (a
 * direction mark, an invisible tag character) is left out, as is one with more IDs than a window saves. The file holds
 * no time of saving (`savedAt` is read when there, else 1970); the history of the repository says when.
 * It names no machine: a file with the `solution` path of the home's bookmark file, or with an absolute path in a name
 * or ID, is not used at all. `solutionName` keeps two solutions in one folder apart; a second land in the folder keeps
 * its own file, `bookmarks.<name>.json` (`land-files.ts`). IDs are the provider's
 * (`t:<project>|<type>`): names, not paths, the same on every machine. Whatever is wrong, the file is left aside with
 * one line in the log and the user's own bookmarks show as before.
 */

import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { BOOKMARKS_MAX, type Bookmark } from "@codecivitas/core";
import { BOOKMARKS_SCHEMA, cleanBookmark, sameName, type SharedBookmarks } from "./bookmarks.js";
import { jsonProblem } from "./inside.js";
import { plainFolderState } from "./tour-files.js";
import { idNamesAbsolutePath, landPlaceOf, namesAbsolutePath } from "./zoning-file.js";
import { baseLandFile, isLandFile, landFilePath, landFileThere, landFileToRead, namedLandFile, type LandPlace } from "./land-files.js";

/** Where a repository keeps its shared bookmarks, relative to the folder of the solution ("/"-separated). */
export const BOOKMARK_FILE = baseLandFile("bookmarks");
const BOOKMARK_FILE_DIR = ".codecivitas";
/**
 * Larger files are not read. The most a file may hold, `BOOKMARKS_MAX` bookmarks with 50 selected and 50 framed IDs of
 * 500 characters each, is about 10 MB as the export writes it; the export refuses a text larger than this.
 */
export const BOOKMARK_FILE_BYTES = 16 * 1024 * 1024;
/** IDs in a selection or a frame (as `bookmarks.ts` takes them): a longer list is not looked into. */
const IDS_MAX = 50;

/**
 * A control or format character (direction marks, invisible tag characters, soft hyphens, …), a lone surrogate, a
 * private-use character, a line or paragraph separator, or a filler that looks like nothing: never in a shared name or
 * ID, which the window shows and the agent reads.
 */
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0]/u;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export function bookmarkFileOf(solutionDir: string): string {
  return join(solutionDir, ...BOOKMARK_FILE.split("/"));
}

/** What reading the file gave: `bookmarks` null when there is none or it is not used (`problem` says why). */
export interface BookmarkFileRead {
  bookmarks: Bookmark[] | null;
  /** The file read (or looked for), relative to the folder ("/"-separated): `BOOKMARK_FILE` or the land's own. */
  file?: string;
  /** The file names another land of the folder (`solutionName`): it is that land's, and this land writes its own. */
  other?: true;
  /** Why the file is not used; absent when it is used or there is none. */
  problem?: string;
  /** Bookmarks left out because they could not be read (a bad lens, focus, name or ID; a name twice). */
  skipped: number;
  /**
   * The bookmarks taken as the file holds them, one per entry of `bookmarks`, fields this version does not know
   * included: the export writes back what it does not replace as it was.
   */
  raw?: Record<string, unknown>[];
}

const NONE: BookmarkFileRead = { bookmarks: null, skipped: 0 };

/**
 * Reads and checks the bookmarks a solution folder shares. `solutionName`: the land it is read for
 * (`zoningSolutionName`, `entryNameOf`): its own file `bookmarks.<name>.json` when that is there, else `bookmarks.json`,
 * which is left aside when it names another land. Without a name, `bookmarks.json`. Never throws.
 */
export function readBookmarkFile(solutionDir: string, solutionName?: string): BookmarkFileRead {
  if (solutionName === undefined) return readBookmarkAt(solutionDir, BOOKMARK_FILE, undefined);
  const file = landFileToRead("bookmarks", { dir: solutionDir, name: solutionName });
  return { ...readBookmarkAt(solutionDir, file, solutionName), file };
}

/**
 * The file the bookmarks of a land are written into: its own (`bookmarks.<name>.json`) when that is there; else
 * `bookmarks.json` when there is none or it is this land's (or names none, or cannot be used: the writer then refuses
 * it, as always); else, when `bookmarks.json` names another land, its own.
 */
export function bookmarkFileToWrite(place: LandPlace): string {
  const named = namedLandFile("bookmarks", place.name);
  if (landFileThere(place.dir, named)) return named;
  return readBookmarkAt(place.dir, BOOKMARK_FILE, place.name).other ? named : BOOKMARK_FILE;
}

function readBookmarkAt(solutionDir: string, file: string, solutionName: string | undefined): BookmarkFileRead {
  const folder = plainFolderState(solutionDir, BOOKMARK_FILE_DIR);
  if (folder === "missing") return NONE;
  if (folder === "link") return { bookmarks: null, skipped: 0, problem: `${BOOKMARK_FILE_DIR} in the solution folder is a link or not a folder; bookmarks are read only from a plain folder there.` };
  const path = landFilePath(solutionDir, file);
  const tooLarge = { bookmarks: null, skipped: 0, problem: `Larger than ${BOOKMARK_FILE_BYTES / 1024 / 1024} MB.` };
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return NONE;
    if (!stat.isFile()) return { bookmarks: null, skipped: 0, problem: "Not a plain file (links are not followed)." };
    if (stat.size > BOOKMARK_FILE_BYTES) return tooLarge;
    // Read from what was opened, checked again there and never past the limit: a link or a larger file put in its
    // place meanwhile is not read.
    const fd = openSync(path, "r");
    let bytes: Buffer;
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) return { bookmarks: null, skipped: 0, problem: "Not a plain file (links are not followed)." };
      const buffer = Buffer.alloc(Math.min(opened.size, BOOKMARK_FILE_BYTES) + 1);
      let length = 0;
      for (let n = -1; n !== 0 && length < buffer.length; length += n) n = readSync(fd, buffer, length, buffer.length - length, null);
      if (length > BOOKMARK_FILE_BYTES) return tooLarge;
      bytes = buffer.subarray(0, length);
    } finally {
      closeSync(fd);
    }
    return readBookmarkText(bytes.toString("utf8"), solutionName);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { bookmarks: null, skipped: 0, problem: code ? `Cannot be read (${code}).` : "Cannot be read." };
  }
}

/** Checks the text of a bookmark file from a repository (`readBookmarkFile`). Never quotes the file but a plain name. */
export function readBookmarkText(raw: string, solutionName?: string): BookmarkFileRead {
  const text = raw.replace(/^\uFEFF/, "");
  const no = (problem: string): BookmarkFileRead => ({ bookmarks: null, skipped: 0, problem });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return no(`Not valid JSON${jsonProblem(e, text)}.`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return no("Not bookmarks of CodeCivitas.");
  const file = value as Record<string, unknown>;
  if (file.schema !== BOOKMARKS_SCHEMA) {
    // Named by its schema only when that is one of CodeCivitas; never by its own text.
    const named = typeof file.schema === "string" && /^codecivitas\.[a-z]+\/[0-9][0-9.]{0,10}$/.test(file.schema) ? ` (schema "${file.schema}")` : "";
    return no(`Not bookmarks of CodeCivitas${named}.`);
  }
  if ("solution" in file) return no("It names the path of a solution, like the bookmark file in the CodeCivitas home; write it with codecivitas bookmarks export, which leaves paths out.");
  if (file.solutionName !== undefined) {
    if (typeof file.solutionName !== "string") return no("solutionName is not a text.");
    if (solutionName !== undefined && !sameName(file.solutionName, solutionName)) {
      const named = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(file.solutionName) ? ` ("${file.solutionName}")` : "";
      return { bookmarks: null, skipped: 0, other: true, problem: `It holds the bookmarks of another solution in this folder${named}.` };
    }
  }
  if (!Array.isArray(file.bookmarks)) return no("It has no list of bookmarks.");
  if (file.bookmarks.length > BOOKMARKS_MAX) return no(`More than ${BOOKMARKS_MAX} bookmarks.`);
  for (let i = 0; i < file.bookmarks.length; i++) {
    if (bookmarkNamesPath(file.bookmarks[i])) return no(`Bookmark ${i + 1} names an absolute path; bookmarks in the repository name no machine.`);
  }
  const bookmarks: Bookmark[] = [];
  const kept: Record<string, unknown>[] = [];
  let skipped = 0;
  for (const raw of file.bookmarks) {
    const b = sharedBookmarkOf(raw);
    if (!b || bookmarks.some((x) => sameName(x.name, b.name))) {
      skipped++;
      continue;
    }
    bookmarks.push(b);
    kept.push(raw as Record<string, unknown>);
  }
  return { bookmarks, skipped, raw: kept };
}

/** True when a raw bookmark names an absolute path in its name (free text) or an ID (stricter, `idNamesAbsolutePath`). A list longer than any bookmark holds is not looked into (it is skipped later). */
function bookmarkNamesPath(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  if (typeof r.name === "string" && namesAbsolutePath(r.name)) return true;
  const idPath = (t: unknown) => typeof t === "string" && idNamesAbsolutePath(t);
  for (const list of [r.select, r.frame]) {
    if (Array.isArray(list) && list.length <= IDS_MAX && list.some(idPath)) return true;
  }
  return false;
}

/** A bookmark of the file as the window gets it, or null when it is not usable. Unknown fields are dropped. */
function sharedBookmarkOf(raw: unknown): Bookmark | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name === "string" && UNSAFE_TEXT.test(r.name)) return null;
  for (const list of [r.select, r.frame]) {
    if (Array.isArray(list) && (list.length > IDS_MAX || list.some((id) => typeof id === "string" && UNSAFE_TEXT.test(id)))) return null;
  }
  const b = cleanBookmark(raw);
  if (!b) return null;
  const savedAt = typeof r.savedAt === "string" && ISO_TIME.test(r.savedAt) && Number.isFinite(Date.parse(r.savedAt)) ? r.savedAt : new Date(0).toISOString();
  return { ...b, savedAt, fromRepository: true };
}

/**
 * The shared bookmarks of a land for `BookmarkStore.open`: a reader of the repository's file, called when the land
 * opens and with every new analysis. It answers `undefined` while the files (and their folder) are as they were at the
 * last call, so what the store followed since stays. One line in the log says what was taken or why the file was left
 * aside, only when that changed. `land`: its place, or the key of a solution (`landPlaceOf`). Null without a place (a
 * model file opened without its folder, a network share).
 */
export function repositoryBookmarks(land: LandPlace | string | null, log?: (line: string) => void): SharedBookmarks | null {
  const place = typeof land === "string" ? landPlaceOf(land) : land;
  if (place === null) return null;
  const { dir, name } = place;
  let said: string | null = null;
  let stamp: string | null = null;
  return () => {
    const now = `${fileStamp(dir, BOOKMARK_FILE)}|${fileStamp(dir, namedLandFile("bookmarks", name))}`;
    if (now === stamp) return undefined;
    stamp = now;
    const read = readBookmarkFile(dir, name);
    const file = read.file ?? BOOKMARK_FILE;
    const left = read.skipped > 0 ? ` (${read.skipped} left out: not readable)` : "";
    const line = read.problem
      ? `bookmarks: ${file} of the solution is not used: ${read.problem}`
      : read.bookmarks
        ? `bookmarks: ${read.bookmarks.length} shared in ${file}, listed beside your own${left}`
        : null;
    if (line !== null && line !== said) log?.(line);
    said = line;
    return read.bookmarks ?? [];
  };
}

/** What a file is now: the state of its folder, its kind, size and time of change. */
function fileStamp(solutionDir: string, file: string): string {
  const folder = plainFolderState(solutionDir, BOOKMARK_FILE_DIR);
  if (folder !== "ok") return folder;
  try {
    const stat = lstatSync(landFilePath(solutionDir, file), { throwIfNoEntry: false });
    return stat ? `${stat.isFile() ? "file" : "other"}:${stat.size}:${stat.mtimeMs}:${stat.ino}` : "none";
  } catch (e) {
    return `error:${(e as NodeJS.ErrnoException).code ?? ""}`;
  }
}

/** What `bookmarkFileText` made: the text and how it came about. */
export interface BookmarkFileText {
  text: string;
  /** All bookmarks in the text. */
  count: number;
  /** Own bookmarks that were not in the file yet. */
  added: string[];
  /** Own bookmarks that replaced a different one of the same name in the file. */
  replaced: string[];
  /** Own bookmarks the file held as they are already. */
  same: string[];
  /** Bookmarks of the file no own one was put in for: they stay as they were. */
  kept: number;
  /** Own bookmarks left out because their name or an ID named an absolute path. */
  pathsLeftOut: number;
  /** Own bookmarks the reader of a repository would not take (a control character or a direction mark). */
  unreadable: number;
  /** The text is larger than the reader takes (`BOOKMARK_FILE_BYTES`), or holds more than `BOOKMARKS_MAX`. */
  tooLarge: boolean;
}

/**
 * The file a repository keeps: the bookmarks already in it (`existing`, as `readBookmarkFile` read them) with the
 * user's own (`own`) put in, an own one replacing one of the same name where it stood, a new one at the end. No
 * `solution` path, nothing that names an absolute path, nothing the reader would not take, fields in a fixed order, so
 * an export of the same bookmarks gives the same bytes and a change shows as a small diff. `solutionName`
 * (`zoningSolutionName`) names the solution it is for. `raw` (`BookmarkFileRead.raw`): the bookmarks of the file as it
 * holds them; one no own bookmark replaces is written back as it was, with what a newer CodeCivitas put in it.
 */
export function bookmarkFileText(own: readonly Bookmark[], existing: readonly Bookmark[], solutionName: string, raw?: readonly Record<string, unknown>[]): BookmarkFileText {
  const out: (SharedEntry | Record<string, unknown>)[] = existing.map((b, i) => (raw && raw.length === existing.length ? raw[i]! : ordered(b)));
  const names = existing.map((b) => b.name);
  const added: string[] = [];
  const replaced: string[] = [];
  const same: string[] = [];
  let pathsLeftOut = 0;
  let unreadable = 0;
  for (const b of own) {
    // Only the user's own: one listed from the file is in it already.
    if (b.fromRepository) continue;
    if (namesAbsolutePath(b.name) || [...b.select, ...b.frame].some(idNamesAbsolutePath)) {
      pathsLeftOut++;
      continue;
    }
    const shared = sharedBookmarkOf(b);
    if (!shared) {
      unreadable++;
      continue;
    }
    const at = names.findIndex((name) => sameName(name, b.name));
    if (at >= 0) {
      const next = ordered(shared);
      if (JSON.stringify(next) === JSON.stringify(out[at])) same.push(shared.name);
      else replaced.push(shared.name);
      out[at] = next;
      names[at] = shared.name;
    } else {
      out.push(ordered(shared));
      names.push(shared.name);
      added.push(shared.name);
    }
  }
  const text = `${JSON.stringify({ schema: BOOKMARKS_SCHEMA, solutionName, bookmarks: out }, null, 2)}\n`;
  const tooLarge = out.length > BOOKMARKS_MAX || Buffer.byteLength(text, "utf8") > BOOKMARK_FILE_BYTES;
  return { text, count: out.length, added, replaced, same, kept: out.length - added.length - replaced.length - same.length, pathsLeftOut, unreadable, tooLarge };
}

/** A bookmark as the file keeps it. */
type SharedEntry = Omit<Bookmark, "savedAt" | "fromRepository">;

/**
 * A bookmark with its fields in a fixed order, without `fromRepository` (the file is the repository) and without
 * `savedAt`: the history of the repository says when, and saving the same view again changes nothing in the file.
 */
function ordered(b: SharedEntry): SharedEntry {
  const out: Partial<SharedEntry> = { name: b.name, select: [...b.select], lens: b.lens };
  if (b.metric !== undefined) out.metric = b.metric;
  if (b.path !== undefined) out.path = b.path;
  if (b.healthView !== undefined) out.healthView = b.healthView;
  out.focus = b.focus === null ? null : { ...b.focus, ...(b.focus.kinds ? { kinds: [...b.focus.kinds] } : {}) };
  out.frame = [...b.frame];
  return out as SharedEntry;
}

/** Thrown when `.codecivitas` or the file in it is a link or not what it should be. */
export class BookmarkFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookmarkFileError";
  }
}

/**
 * Writes `.codecivitas/bookmarks.json` of a solution folder (`codecivitas bookmarks export`), or the land's own file
 * (`file`, `bookmarkFileToWrite`): beside it, then renamed over it, so a link put in its place is replaced, not
 * followed. Refuses a `.codecivitas` that is a link or not a folder, and a file there that is not a plain file.
 * `changed` is false when the file held these bytes already.
 */
export function writeBookmarkFile(solutionDir: string, text: string, file: string = BOOKMARK_FILE): { path: string; changed: boolean } {
  if (!isLandFile("bookmarks", file)) throw new BookmarkFileError(`${file} is no bookmark file of a repository.`);
  const linked = () => new BookmarkFileError(`${BOOKMARK_FILE_DIR} in the solution folder is a link or not a folder; bookmarks are written only into a plain folder there.`);
  if (plainFolderState(solutionDir, BOOKMARK_FILE_DIR) === "link") throw linked();
  const dir = join(solutionDir, BOOKMARK_FILE_DIR);
  mkdirSync(dir, { recursive: true });
  // Checked again: it could have been put in place as a link meanwhile.
  if (plainFolderState(solutionDir, BOOKMARK_FILE_DIR) !== "ok") throw linked();
  const path = landFilePath(solutionDir, file);
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new BookmarkFileError(`${file} is not a plain file; it is not replaced.`);
  if (existing && existing.size === Buffer.byteLength(text, "utf8") && readFileSync(path, "utf8") === text) return { path, changed: false };
  const temp = join(dir, `.bookmarks.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(temp, "wx");
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(temp, path);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
  return { path, changed: true };
}
