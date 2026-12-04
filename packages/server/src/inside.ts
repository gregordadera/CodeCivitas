/**
 * Files that are foreign data: paths from a model file, and messages about files the agent named.
 *
 * `readInside` reads a file of the solution folder through one open handle. The path is checked (`realpath` inside the
 * folder) before the file is opened and again after: the open file must still be the file the checked path names (device
 * and file ID). On Linux the system names the file the handle holds (`/proc/self/fd`), which closes the race of a folder
 * on the path swapped for a link between check and read (TOCTOU). Elsewhere Node has no such call: a process that may
 * write in the solution folder would have to swap the folder three times at the right microseconds (before the open,
 * after it, and between the second check and its `stat`) instead of once, and what it wins goes only to the window of
 * the user, never to the agent. The file is opened without blocking, so a FIFO cannot hold the server, and read only
 * when it is a file.
 *
 * `jsonProblem` says where a text stopped being JSON without quoting it: the message of `JSON.parse` cites a few
 * characters of the text, and a message reaches the agent.
 */

import { closeSync, constants, fstatSync, openSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";

export type InsideProblem = "forbidden-path" | "missing-file" | "too-large";

export type InsideRead = { ok: true; text: string; full: string } | { ok: false; code: InsideProblem; message: string };
type InsideFailure = Extract<InsideRead, { ok: false }>;

export interface InsideOptions {
  /** Larger files are not read. */
  maxBytes: number;
  /** For tests only: runs between the first check and the open. */
  between?: () => void;
  /** For tests only: runs between the open and the second check. */
  afterOpen?: () => void;
}

const startsWithin = process.platform === "win32" ? (a: string, b: string) => a.toLowerCase().startsWith(b.toLowerCase()) : (a: string, b: string) => a.startsWith(b);

/** A path from a model or the disk for a message or `look`: control characters (a NUL, a line break) as "?". */
export const shown =(path: string) => path.replace(/[\u0000-\u001f\u007f]/g, "?");

/**
 * The real path of `relative` in `root` when it lies inside; else why not. `root` is a real path. Absolute paths are
 * refused before anything is looked up (a network path would connect, on Windows with the user's credentials).
 */
export function resolveInside(root: string, relative: string): { ok: true; full: string } | { ok: false; code: InsideProblem; message: string } {
  if (isAbsolute(relative) || /^[\\/]{2}/.test(relative)) return { ok: false, code: "forbidden-path", message: "Absolute source paths are not served" };
  let full: string;
  try {
    full = realpathSync(resolve(root, relative));
  } catch {
    return { ok: false, code: "missing-file", message: `${shown(relative)} does not exist` };
  }
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  if (!startsWithin(full, rootWithSep)) return { ok: false, code: "forbidden-path", message: `${shown(relative)} is outside the solution directory` };
  return { ok: true, full };
}

/** Reads `relative` from the folder `root` (a real path), see above. Never throws for a path. */
export function readInside(root: string, relative: string, options: InsideOptions): InsideRead {
  return withInsideFile(root, relative, options, (fd, full) => ({ ok: true, text: readFileSync(fd, "utf8"), full }));
}

/** Passes only a checked, open ordinary file to the reader. */
export function withInsideFile<T>(root: string, relative: string, options: InsideOptions, read: (fd: number, full: string, stat: import("node:fs").BigIntStats) => T): T | InsideFailure {
  const checked = resolveInside(root, relative);
  if (!checked.ok) return checked;
  options.between?.();
  let fd: number;
  try {
    fd = openSync(checked.full, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch {
    return { ok: false, code: "missing-file", message: `${shown(relative)} does not exist` };
  }
  try {
    const opened = fstatSync(fd, { bigint: true });
    options.afterOpen?.();
    // Linux names the file a handle has open: that settles it, whatever the folders do meanwhile.
    const held = openedPath(fd);
    if (held !== null && !startsWithin(held, root.endsWith(sep) ? root : root + sep)) {
      return { ok: false, code: "forbidden-path", message: `${shown(relative)} is outside the solution directory` };
    }
    const again = resolveInside(root, relative);
    if (!again.ok) return again;
    let named;
    try {
      named = statSync(again.full, { bigint: true });
    } catch {
      return { ok: false, code: "missing-file", message: `${shown(relative)} does not exist` };
    }
    // Another file than the one checked: a link was swapped in on the way.
    if (again.full !== checked.full || named.dev !== opened.dev || named.ino !== opened.ino) {
      return { ok: false, code: "forbidden-path", message: `${shown(relative)} is outside the solution directory` };
    }
    if (!opened.isFile()) return { ok: false, code: "missing-file", message: `${shown(relative)} is not a file` };
    if (opened.size > BigInt(options.maxBytes)) return { ok: false, code: "too-large", message: `${shown(relative)} is larger than ${Math.round(options.maxBytes / 1024 / 1024)} MB` };
    return read(fd, checked.full, opened);
  } finally {
    closeSync(fd);
  }
}

/** The path of the file a handle has open, where the system tells it (Linux, `/proc/self/fd`); else null. */
function openedPath(fd: number): string | null {
  if (process.platform !== "linux") return null;
  try {
    return readlinkSync(`/proc/self/fd/${fd}`);
  } catch {
    return null;
  }
}

/**
 * Where `text` stopped being JSON, for a message: " at line 3, column 13", " (it ends early: still being written?)" or
 * "". Never a character of the text itself.
 */
export function jsonProblem(error: unknown, text: string): string {
  const message = error instanceof Error ? error.message : "";
  if (/Unexpected end of JSON input/i.test(message)) return " (it ends early: still being written?)";
  const position = /at position (\d+)/.exec(message);
  if (position) return at(text, Number(position[1]));
  // "Unexpected token 'x', ..."…snippet…"... is not valid JSON": V8 cites the text from 10 characters before the error
  // on. The snippet is looked up in the text; only where it lies is told.
  const cited = /^Unexpected token '([\s\S])', (\.\.\.)?"([\s\S]*)"(?:\.\.\.)? is not valid JSON$/.exec(message);
  if (cited && cited[3]!.length > 0) {
    const k = text.indexOf(cited[3]!);
    if (k < 0) return "";
    const exact = cited[2] ? k + 10 : -1;
    if (exact >= 0 && text[exact] === cited[1]) return at(text, exact);
    // Without "..." the snippet starts at the text: the character named lies in it, after any leading blank lines.
    const inSnippet = cited[3]!.indexOf(cited[1]!, cited[3]!.length - cited[3]!.trimStart().length);
    return ` near line ${lineOf(text, k + Math.max(0, inSnippet))}`;
  }
  return "";
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function at(text: string, offset: number): string {
  const line = lineOf(text, offset);
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  return ` at line ${line}, column ${offset - start + 1}`;
}

/**
 * `jsonProblem` for a JSON text read in pieces from its bytes (`jsonSteps`), which never becomes
 * one string: the line from the byte position the reader names (its positions count bytes, so a column after non-ASCII
 * characters on the line is the byte's).
 */
export function jsonProblemInBytes(error: unknown, bytes: Uint8Array): string {
  const message = error instanceof Error ? error.message : "";
  if (/Unexpected end of JSON input/i.test(message)) return " (it ends early: still being written?)";
  const position = /at position (\d+)/.exec(message);
  if (!position) return "";
  const offset = Math.min(Number(position[1]), bytes.length);
  let line = 1;
  let start = 0;
  for (let i = bytes.indexOf(10); i >= 0 && i < offset; i = bytes.indexOf(10, i + 1)) {
    line++;
    start = i + 1;
  }
  return ` at line ${line}, column ${offset - start + 1}`;
}
