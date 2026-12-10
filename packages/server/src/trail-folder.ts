/**
 * The files of one trail folder: what each gained since it was read last, through
 * core's `TrailReader`, and the folder's size kept in bounds. The folder is CodeCivitas' own, under its home
 * (`<home>/trails/<name>-<hash>`); only AICB writes into it, as its `AICB_FOOTPRINT_DIR` says. The files are foreign
 * data all the same: only regular files with a trail file's name are opened, a large one is read from near its end, and
 * one read takes a bounded number of bytes.
 *
 * Decisions:
 *
 * - **Old files are deleted.** AICB writes one file per process and never removes one, so the folder would grow without
 *   end. CodeCivitas shows footprints up to two hours old; a file unchanged for a day is removed, and above 64 MB in all
 *   the oldest go (never one changed in the last ten minutes). Only in this folder, only files named like trail files
 *   or like the timeline's event files (`*.events.ndjson`, written into the same folder), counted together.
 * - **Event files** are read by a second instance with their own kind (`TrailFolderKind`): the timeline's reader, and
 *   a first read that reaches as far back as the timeline does.
 * - **At most 200 files are read**, those changed last. A file left out keeps its offset: only one gone from the folder
 *   is finished and forgotten.
 * - **The first read** skips a file unchanged for longer than a footprint is shown, and of a large file reads the last
 *   2 MB from the next line on.
 * - **A folder that disappears** is made again: AICB keeps writing to the path, and a watch on the old folder would
 *   stay silent.
 */

import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import {
  readTimelineFileName,
  readTrailFileName,
  sortTrailFiles,
  TRAIL_AGE_LIMITS_MS,
  TrailReader,
  type TrailReadLine,
} from "@codecivitas/core";

/** A file unchanged this long is deleted. */
export const TRAIL_KEEP_MS = 24 * 60 * 60_000;
/** Above this many bytes in the folder, the oldest files go. */
export const TRAIL_KEEP_BYTES = 64 * 1024 * 1024;
/** Never deleted for the size: changed this recently (its writer may be at work). */
export const TRAIL_BUSY_MS = 10 * 60_000;
/** Of a file seen first, at most this much is read (its end). */
export const TRAIL_FIRST_BYTES = 2 * 1024 * 1024;
/** One read takes at most this many bytes; what is left comes with the next. */
export const TRAIL_READ_BYTES = 1024 * 1024;
/** Files read, those changed last. */
export const TRAIL_FILES_MAX = 200;

interface FileState {
  offset: number;
  ino: number;
  /** Bytes up to the next line break are the rest of a line from before the offset: skipped. */
  skipPartial: boolean;
}

export interface TrailFolderRead<L = TrailReadLine> {
  lines: L[];
  /** More bytes wait: read again soon. */
  more: boolean;
  /** The folder was not there and was made again: a watch on it is to be set anew. */
  recreated: boolean;
}

/** What reads the bytes of the files (core's `TrailReader`, `TimelineReader`). */
export interface FolderLineReader<L> {
  read(file: string, chunk: Uint8Array): L[];
  finish(file: string): L[];
  forget(file: string): void;
}

/** Another kind of file in the same folder (the timeline's event files): which, how read, and how far back at first. */
export interface TrailFolderKind<L> {
  /** The files of this kind among the folder's names, in reading order. */
  list: (names: readonly string[]) => string[];
  reader: FolderLineReader<L>;
  /** The first read skips a file unchanged for longer than this. */
  firstWithinMs: number;
}

/** Whether a name is a file of the folder that cleaning may delete: a footprint or an event file. */
const cleanable = (name: string): boolean => readTrailFileName(name) !== null || readTimelineFileName(name) !== null;

export class TrailFolder<L = TrailReadLine> {
  private reader: FolderLineReader<L>;
  private readonly files = new Map<string, FileState>();
  private readonly list: (names: readonly string[]) => string[];
  private readonly firstWithinMs: number;

  /**
   * Without `kind`: the footprint files, as always. `make: false` for another copy's folder (`trail-siblings.ts`): read
   * while it is there, never made.
   */
  constructor(
    readonly path: string,
    kind?: TrailFolderKind<L>,
    private readonly make = true,
  ) {
    this.reader = kind?.reader ?? (new TrailReader() as unknown as FolderLineReader<L>);
    this.list = kind?.list ?? sortTrailFiles;
    this.firstWithinMs = kind?.firstWithinMs ?? TRAIL_AGE_LIMITS_MS.earlier;
  }

  /** Makes the folder; false when it cannot be made. */
  ensure(): boolean {
    try {
      mkdirSync(this.path, { recursive: true });
      return true;
    } catch {
      return false;
    }
  }

  /** The folder's identity, to tell a folder made anew from the one watched; null when it is not there. */
  identity(): string | null {
    try {
      const s = statSync(this.path);
      return s.isDirectory() ? `${s.ino}:${s.birthtimeMs}` : null;
    } catch {
      return null;
    }
  }

  /** The files of this kind in the folder, all and those read now (in reading order); null when it is not there. */
  private names(): { all: string[]; read: string[] } | null {
    let names: string[];
    try {
      names = readdirSync(this.path);
    } catch {
      return null;
    }
    const all = this.list(names);
    return { all, read: all.length > TRAIL_FILES_MAX ? this.newest(all) : all };
  }

  /**
   * Of more files than are read, the `TRAIL_FILES_MAX` changed last, in reading order. Not the last by that order: event
   * files are in the order of their names, and a process that is still writing may have an early one.
   */
  private newest(all: readonly string[]): string[] {
    const files = all.map((name, at) => {
      let mtime = -Infinity;
      try {
        mtime = lstatSync(join(this.path, name)).mtimeMs;
      } catch {
        // Gone meanwhile.
      }
      return { name, at, mtime };
    });
    files.sort((x, y) => y.mtime - x.mtime || y.at - x.at);
    return files
      .slice(0, TRAIL_FILES_MAX)
      .sort((x, y) => x.at - y.at)
      .map((f) => f.name);
  }

  /** True when the folder holds no file of this kind. */
  isEmpty(): boolean {
    return (this.names()?.all.length ?? 0) === 0;
  }

  /** Reads what the files gained. Never throws. */
  read(now = Date.now()): TrailFolderRead<L> {
    const lines: L[] = [];
    const listed = this.names();
    let recreated = false;
    if (listed === null) recreated = this.make && this.ensure();
    const names = listed?.read ?? [];
    let budget = TRAIL_READ_BYTES;
    let more = false;
    const seen = new Set(listed?.all ?? []);
    // A file that is gone is finished: its last line may have had no line break. One only left out of the files read
    // now keeps its offset, or it would be read again from its start when it comes back.
    for (const name of [...this.files.keys()]) {
      if (seen.has(name)) continue;
      lines.push(...this.reader.finish(name));
      this.reader.forget(name);
      this.files.delete(name);
    }
    for (const name of names) {
      if (budget <= 0) {
        more = true;
        break;
      }
      const full = join(this.path, name);
      let size: number;
      let ino: number;
      let mtime: number;
      try {
        const s = lstatSync(full);
        if (!s.isFile()) continue;
        size = s.size;
        ino = s.ino;
        mtime = s.mtimeMs;
      } catch {
        continue;
      }
      let state = this.files.get(name);
      if (state && (size < state.offset || (state.ino !== 0 && ino !== 0 && state.ino !== ino))) {
        // Cut short or replaced: read as a new file.
        this.reader.forget(name);
        state = undefined;
      }
      if (!state) {
        state = { offset: 0, ino, skipPartial: false };
        if (now - mtime > this.firstWithinMs) state.offset = size;
        else if (size > TRAIL_FIRST_BYTES) {
          state.offset = size - TRAIL_FIRST_BYTES;
          state.skipPartial = true;
        }
        this.files.set(name, state);
      }
      if (size <= state.offset) continue;
      const bytes = readAt(full, state.offset, Math.min(budget, size - state.offset));
      if (bytes === null || bytes.length === 0) continue;
      state.offset += bytes.length;
      budget -= bytes.length;
      if (state.offset < size) more = true;
      let chunk = bytes;
      if (state.skipPartial) {
        const nl = chunk.indexOf(10);
        if (nl < 0) continue;
        chunk = chunk.subarray(nl + 1);
        state.skipPartial = false;
      }
      lines.push(...this.reader.read(name, chunk));
      // The rest of this file comes first next time: a later part would finish it with bytes still to read.
      if (state.offset < size) break;
    }
    return { lines, more, recreated };
  }

  /**
   * Deletes what is old or over the size, among the footprint and event files of this folder (whatever kind this
   * instance reads: the folder is one, and so are its bounds). Returns how many.
   */
  clean(now = Date.now()): number {
    let names: string[];
    try {
      names = readdirSync(this.path);
    } catch {
      return 0;
    }
    const files: { full: string; mtime: number; size: number }[] = [];
    for (const name of names) {
      if (!cleanable(name)) continue;
      const full = join(this.path, name);
      try {
        const s = lstatSync(full);
        if (s.isFile()) files.push({ full, mtime: s.mtimeMs, size: s.size });
      } catch {
        // Gone meanwhile.
      }
    }
    files.sort((a, b) => a.mtime - b.mtime);
    let total = files.reduce((n, f) => n + f.size, 0);
    let removed = 0;
    for (const f of files) {
      const old = now - f.mtime > TRAIL_KEEP_MS;
      const over = total > TRAIL_KEEP_BYTES && now - f.mtime > TRAIL_BUSY_MS;
      if (!old && !over) continue;
      try {
        unlinkSync(f.full);
        total -= f.size;
        removed++;
      } catch {
        // Held open by its writer: next time.
      }
    }
    return removed;
  }
}

function readAt(path: string, offset: number, length: number): Buffer | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    if (!fstatSync(fd).isFile()) return null;
    const buffer = Buffer.alloc(length);
    const n = readSync(fd, buffer, 0, length, offset);
    return buffer.subarray(0, n);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}
