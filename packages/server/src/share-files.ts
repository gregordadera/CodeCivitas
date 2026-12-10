/**
 * "Share with the team": the user's own bookmarks or zoning written into the repository's files beside the solution
 * (`.codecivitas/bookmarks.json`, `.codecivitas/zoning.json`), as `codecivitas bookmarks export` and
 * `codecivitas zoning export` write them: the same text (`bookmarkFileText`, `zoningFileText`), the same checks and the
 * same writer. Only the file: nothing here runs Git, adds or commits; the user does that.
 *
 * Besides: how the user finds the two files (`shareFilesOf`, relative to the root of the repository), and the watch of
 * them while a solution is open (`RepositoryFilesWatch`), so a pull is heard without a new analysis.
 */

import { existsSync, lstatSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { Bookmark, ShareFiles, ShareWhat } from "@codecivitas/core";
import { BOOKMARK_FILE, bookmarkFileOf, bookmarkFileText, readBookmarkFile, writeBookmarkFile, type BookmarkFileText } from "./bookmark-file.js";
import { writeZoningFile, ZONING_FILE, zoningFileOf, zoningFileText, zoningFolderOf, type ZoningFileText } from "./zoning-file.js";
import type { ZoningEntry } from "./zoning.js";

/** Why a file could not be written: the system's code (EACCES, ENOSPC, …), else the error's own sentence. */
export type NotWritten = { done: false; why: "not-written"; code?: string; message: string };

const notWritten = (e: unknown): NotWritten => {
  const code = (e as NodeJS.ErrnoException).code;
  return { done: false, why: "not-written", ...(code ? { code } : {}), message: (e as Error).message };
};

/** What sharing bookmarks did: the file written (or as it was), or why not. */
export type BookmarkShare =
  | { done: true; file: BookmarkFileText; changed: boolean }
  /** No own bookmark to share. */
  | { done: false; why: "nothing" }
  /** The file is there but the reader leaves it aside (`problem`): it is the team's and is not overwritten. */
  | { done: false; why: "unusable"; problem: string }
  /** The file holds bookmarks this version cannot read; writing it would lose them. */
  | { done: false; why: "unreadable"; skipped: number }
  /** None of the own bookmarks can go into the repository (an absolute path, or a clone would not read it). */
  | { done: false; why: "none-fits"; pathsLeftOut: number }
  /** More than a clone would read. */
  | { done: false; why: "too-large" }
  | NotWritten;

/**
 * Puts the user's own bookmarks (`own`; shared ones in it are passed over) into `.codecivitas/bookmarks.json` of a
 * solution folder, keeping what the file holds: `bookmarkFileText`, then `writeBookmarkFile`. Never throws.
 */
export function shareBookmarks(own: readonly Bookmark[], solutionDir: string, solutionName: string): BookmarkShare {
  const mine = own.filter((b) => !b.fromRepository);
  if (mine.length === 0) return { done: false, why: "nothing" };
  const existing = readBookmarkFile(solutionDir, solutionName);
  // A file the reader leaves aside is the team's: it is not overwritten in passing.
  if (existing.problem) return { done: false, why: "unusable", problem: existing.problem };
  // Nor is one with bookmarks this version cannot read (written by hand, or by a newer CodeCivitas): they would be lost.
  if (existing.skipped > 0) return { done: false, why: "unreadable", skipped: existing.skipped };
  const file = bookmarkFileText(mine, existing.bookmarks ?? [], solutionName, existing.raw);
  if (file.added.length + file.replaced.length + file.same.length === 0) return { done: false, why: "none-fits", pathsLeftOut: file.pathsLeftOut };
  if (file.tooLarge) return { done: false, why: "too-large" };
  try {
    return { done: true, file, changed: writeBookmarkFile(solutionDir, file.text).changed };
  } catch (e) {
    return notWritten(e);
  }
}

/** What sharing the zoning did: the file written (or as it was), or why not. */
export type ZoningShare =
  | { done: true; file: ZoningFileText; changed: boolean }
  /** No zoning of the user's to share (none, or only what a clone would not read). */
  | { done: false; why: "nothing"; file: ZoningFileText }
  /** More than a clone would read. */
  | { done: false; why: "too-large" }
  | NotWritten;

/**
 * Writes the user's zoning (`entries`, as the home keeps it) into `.codecivitas/zoning.json` of a solution folder:
 * `zoningFileText`, then `writeZoningFile`. Never throws.
 */
export function shareZoning(entries: readonly ZoningEntry[], solutionDir: string, solutionName: string): ZoningShare {
  const file = zoningFileText(entries, solutionName);
  if (file.districts + file.types === 0) return { done: false, why: "nothing", file };
  if (file.tooLarge) return { done: false, why: "too-large" };
  try {
    return { done: true, file, changed: writeZoningFile(solutionDir, file.text).changed };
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
 * The files "Share with the team" writes for a solution, as the user finds them: relative to the root of the Git
 * repository the solution lies in, else to the folder above the solution's, "/"-separated. Null when the solution has
 * no folder the server may write into: a model file opened on its own, a network share, a folder that is not there.
 */
export function shareFilesOf(solutionKey: string): ShareFiles | null {
  const dir = zoningFolderOf(solutionKey);
  if (dir === null) return null;
  try {
    if (!statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  const base = gitRootOf(dir) ?? dirname(dir);
  const rel = relative(base, dir).split(sep).filter((p) => p !== "").join("/");
  const prefix = rel === "" ? "" : `${rel}/`;
  return { bookmarks: `${prefix}${BOOKMARK_FILE}`, zoning: `${prefix}${ZONING_FILE}` };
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
 * What a repository file of a solution folder is now: its size, time of change and file ID ("-" when there is none).
 * The readers check the folder themselves; a folder that comes or goes without the file is no change of it.
 */
export function repositoryFileStamp(solutionDir: string, what: ShareWhat): string {
  return lstamp(what === "bookmarks" ? bookmarkFileOf(solutionDir) : zoningFileOf(solutionDir));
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
    readonly solutionDir: string,
    private readonly heard: (what: ShareWhat) => void,
    options: RepositoryFilesWatchOptions = {},
  ) {
    this.pollMs = options.pollMs ?? REPOSITORY_POLL_MS;
    this.quietMs = options.quietMs ?? REPOSITORY_QUIET_MS;
    for (const what of WHATS) this.known.set(what, repositoryFileStamp(solutionDir, what));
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
    this.known.set(what, repositoryFileStamp(this.solutionDir, what));
    this.pending.delete(what);
  }

  /** One look at both files; `heard` for a file that changed and stood still since. */
  check(now: number = Date.now()): void {
    for (const what of WHATS) {
      const stamp = repositoryFileStamp(this.solutionDir, what);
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
