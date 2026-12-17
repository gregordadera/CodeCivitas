/**
 * "Share with the team": the user's own bookmarks or zoning written into the repository's files beside the solution
 * (`.codecivitas/bookmarks.json`, `.codecivitas/zoning.json`), as `codecivitas bookmarks export` and
 * `codecivitas zoning export` write them: the same text (`bookmarkFileText`, `zoningFileText`), the same checks and the
 * same writer. Only the file: nothing here runs Git, adds or commits; the user does that.
 *
 * A land whose folder holds the files of another land (`solutionName`) writes its own, `bookmarks.<name>.json` and
 * `zoning.<name>.json` (`land-files.ts`).
 *
 * Besides: how the user finds the two files (`shareFilesOf`, relative to the root of the repository), and the watch of
 * them while a solution is open (`RepositoryFilesWatch`), so a pull is heard without a new analysis.
 */

import { existsSync, lstatSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { Bookmark, ShareFiles, ShareWhat } from "@codecivitas/core";
import { BOOKMARK_FILE, bookmarkFileText, bookmarkFileToWrite, readBookmarkFile, writeBookmarkFile, type BookmarkFileText } from "./bookmark-file.js";
import { landPlaceOf, readZoningFile, writeZoningFile, ZONING_FILE, zoningFileText, zoningFileToWrite, type ZoningFileText } from "./zoning-file.js";
import { landFilePath, landFileThere, namedLandFile, type LandPlace } from "./land-files.js";
import type { ZoningEntry } from "./zoning.js";

/** Why a file could not be written: the system's code (EACCES, ENOSPC, …), else the error's own sentence. */
export type NotWritten = { done: false; why: "not-written"; code?: string; message: string };

const notWritten = (e: unknown): NotWritten => {
  const code = (e as NodeJS.ErrnoException).code;
  return { done: false, why: "not-written", ...(code ? { code } : {}), message: (e as Error).message };
};

/** What sharing bookmarks did: the file written (or as it was), or why not. */
export type BookmarkShare =
  /** `target`: the file written, relative to the folder ("/"-separated). */
  | { done: true; file: BookmarkFileText; changed: boolean; target: string }
  /** No own bookmark to share. */
  | { done: false; why: "nothing" }
  /** The file is there but the reader leaves it aside (`problem`): it is the team's and is not overwritten. */
  | { done: false; why: "unusable"; problem: string; file: string }
  /** The file holds bookmarks this version cannot read; writing it would lose them. */
  | { done: false; why: "unreadable"; skipped: number }
  /** None of the own bookmarks can go into the repository (an absolute path, or a clone would not read it). */
  | { done: false; why: "none-fits"; pathsLeftOut: number }
  /** More than a clone would read. */
  | { done: false; why: "too-large" }
  | NotWritten;

/**
 * Puts the user's own bookmarks (`own`; shared ones in it are passed over) into `.codecivitas/bookmarks.json` of a
 * solution folder, or the land's own file when that one is another land's (`bookmarkFileToWrite`), keeping what the
 * file holds: `bookmarkFileText`, then `writeBookmarkFile`. Never throws.
 */
export function shareBookmarks(own: readonly Bookmark[], solutionDir: string, solutionName: string): BookmarkShare {
  const mine = own.filter((b) => !b.fromRepository);
  if (mine.length === 0) return { done: false, why: "nothing" };
  const read = readBookmarkFile(solutionDir, solutionName);
  // The land's own file names another land (two names of one spelling in a file name): it is not overwritten.
  if (read.other && read.file !== BOOKMARK_FILE) return { done: false, why: "unusable", problem: read.problem!, file: read.file! };
  // The file of the folder names another land: this land writes its own, which is not there yet (it would have been read).
  const target = read.other ? namedLandFile("bookmarks", solutionName) : (read.file ?? BOOKMARK_FILE);
  const existing = read.other ? { bookmarks: null, skipped: 0 } : read;
  // A file the reader leaves aside is the team's: it is not overwritten in passing.
  if (existing.problem) return { done: false, why: "unusable", problem: existing.problem, file: target };
  // Nor is one with bookmarks this version cannot read (written by hand, or by a newer CodeCivitas): they would be lost.
  if (existing.skipped > 0) return { done: false, why: "unreadable", skipped: existing.skipped };
  const file = bookmarkFileText(mine, existing.bookmarks ?? [], solutionName, existing.raw);
  if (file.added.length + file.replaced.length + file.same.length === 0) return { done: false, why: "none-fits", pathsLeftOut: file.pathsLeftOut };
  if (file.tooLarge) return { done: false, why: "too-large" };
  try {
    return { done: true, file, changed: writeBookmarkFile(solutionDir, file.text, target).changed, target };
  } catch (e) {
    return notWritten(e);
  }
}

/** What sharing the zoning did: the file written (or as it was), or why not. */
export type ZoningShare =
  /** `target`: the file written, relative to the folder ("/"-separated). */
  | { done: true; file: ZoningFileText; changed: boolean; target: string }
  /** No zoning of the user's to share (none, or only what a clone would not read). */
  | { done: false; why: "nothing"; file: ZoningFileText }
  /** More than a clone would read. */
  | { done: false; why: "too-large" }
  | NotWritten;

/**
 * Writes the user's zoning (`entries`, as the home keeps it) into `.codecivitas/zoning.json` of a solution folder, or
 * the land's own file when that one is another land's (`zoningFileToWrite`): `zoningFileText`, then `writeZoningFile`.
 * Never throws.
 */
export function shareZoning(entries: readonly ZoningEntry[], solutionDir: string, solutionName: string): ZoningShare {
  const file = zoningFileText(entries, solutionName);
  if (file.districts + file.types === 0) return { done: false, why: "nothing", file };
  if (file.tooLarge) return { done: false, why: "too-large" };
  try {
    const target = zoningFileToWrite({ dir: solutionDir, name: solutionName });
    // The land's own file names another land (two names of one spelling in a file name): it is not overwritten.
    if (target !== ZONING_FILE && landFileThere(solutionDir, target) && readZoningFile(solutionDir, solutionName).other) {
      return { done: false, why: "not-written", message: `${target} holds the zoning of another land of this folder; it is not overwritten.` };
    }
    return { done: true, file, changed: writeZoningFile(solutionDir, file.text, target).changed, target };
  } catch (e) {
    return notWritten(e);
  }
}

/** The folder holding `.git` (a folder, or the file of a worktree) at `dir` or above it; null when there is none. */
export function gitRootOf(dir: string): string | null {
  let at = dir;
  for (let i = 0; i < 128; i++) {
    if (existsSync(join(at, ".git"))) return at;
    const up = dirname(at);
    if (up === at) return null;
    at = up;
  }
  return null;
}

/**
 * The files "Share with the team" writes for a land (`landPlaceOf`), as the user finds them: relative to the root of
 * the Git repository the folder lies in, else to the folder above it, "/"-separated; the land's own file where the
 * folder's names another land (`bookmarkFileToWrite`, `zoningFileToWrite`). Null when the land has no folder the
 * server may write into: a model file opened without its folder, a network share, a folder that is not there. `land`:
 * its place, or the key of a solution.
 */
export function shareFilesOf(land: LandPlace | string | null): ShareFiles | null {
  const place = typeof land === "string" ? landPlaceOf(land) : land;
  if (place === null) return null;
  const { dir } = place;
  try {
    if (!statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  const base = gitRootOf(dir) ?? dirname(dir);
  const rel = relative(base, dir).split(sep).filter((p) => p !== "").join("/");
  const prefix = rel === "" ? "" : `${rel}/`;
  return { bookmarks: `${prefix}${bookmarkFileToWrite(place)}`, zoning: `${prefix}${zoningFileToWrite(place)}` };
}

/** What the shared files of a land are now (`repositoryFileStamp` of both kinds): `shareFilesOf` holds while it stays. */
export function shareFilesStamp(place: LandPlace): string {
  return `${place.dir}|${place.name}|${repositoryFileStamp(place, "bookmarks")}|${repositoryFileStamp(place, "zoning")}`;
}

/** Size, time of change and file ID of a path itself (a link is not followed); "-" when there is none. */
function lstamp(path: string): string {
  try {
    const s = lstatSync(path, { bigint: true });
    return `${s.size}:${s.mtimeNs}:${s.ino}:${s.isSymbolicLink() ? "l" : ""}`;
  } catch {
    return "-";
  }
}

/**
 * What the repository files of a land of one kind are now, the folder's and the land's own (`land-files.ts`): size,
 * time of change and file ID of each ("-" when there is none). The readers check the folder themselves; a folder that
 * comes or goes without a file is no change of it. A folder alone (`string`): its files of the folder only.
 */
export function repositoryFileStamp(land: LandPlace | string, what: ShareWhat): string {
  const dir = typeof land === "string" ? land : land.dir;
  const base = lstamp(landFilePath(dir, what === "bookmarks" ? BOOKMARK_FILE : ZONING_FILE));
  return typeof land === "string" ? base : `${base}|${lstamp(landFilePath(dir, namedLandFile(what, land.name)))}`;
}

export interface RepositoryFilesWatchOptions {
  /** How often the files are looked at. Default 1 s. */
  pollMs?: number;
  /** A change is taken once the file stood still this long (a pull writes in steps). Default 500 ms. */
  quietMs?: number;
}

/** A repository file is looked at this often while a solution is open (`RepositoryFilesWatch`). */
export const REPOSITORY_POLL_MS = 1_000;
/** A changed repository file is taken once it stood still this long. */
export const REPOSITORY_QUIET_MS = 500;

/**
 * Watches the two shared files of a solution folder (`.codecivitas/bookmarks.json` and `zoning.json`) while the
 * solution is open, by their stamp (`repositoryFileStamp`; a file watcher would miss a folder that comes with a pull):
 * a change is heard once the file stood still for `quietMs`, so a pull that writes in steps is heard once. What the
 * server wrote itself (`wrote`) is no news.
 */
export class RepositoryFilesWatch {
  private readonly known = new Map<ShareWhat, string>();
  private readonly pending = new Map<ShareWhat, { stamp: string; since: number }>();
  private timer: NodeJS.Timeout | null = null;
  private readonly pollMs: number;
  private readonly quietMs: number;

  constructor(
    /** The land whose files are watched; a folder alone: its files of the folder only. */
    readonly place: LandPlace | string,
    private readonly heard: (what: ShareWhat) => void,
    options: RepositoryFilesWatchOptions = {},
  ) {
    this.pollMs = options.pollMs ?? REPOSITORY_POLL_MS;
    this.quietMs = options.quietMs ?? REPOSITORY_QUIET_MS;
    for (const what of WHATS) this.known.set(what, repositoryFileStamp(place, what));
  }

  /** The folder watched. */
  get solutionDir(): string {
    return typeof this.place === "string" ? this.place : this.place.dir;
  }

  /** Looks at the files every `pollMs` from now on. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.check(), this.pollMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The server wrote the file itself: the state it is in now is known, not news. */
  wrote(what: ShareWhat): void {
    this.known.set(what, repositoryFileStamp(this.place, what));
    this.pending.delete(what);
  }

  /** One look at both files; `heard` for a file that changed and stood still since. */
  check(now: number = Date.now()): void {
    for (const what of WHATS) {
      const stamp = repositoryFileStamp(this.place, what);
      if (stamp === this.known.get(what)) {
        this.pending.delete(what);
        continue;
      }
      const p = this.pending.get(what);
      if (!p || p.stamp !== stamp) {
        this.pending.set(what, { stamp, since: now });
        continue;
      }
      if (now - p.since < this.quietMs) continue;
      this.known.set(what, stamp);
      this.pending.delete(what);
      this.heard(what);
    }
  }
}

const WHATS: readonly ShareWhat[] = ["bookmarks", "zoning"];
