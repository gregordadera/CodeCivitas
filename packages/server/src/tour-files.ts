/**
 * Curated tours on disk: `.codecivitas/tours/<name>.tour.json` in the folder of the solution.
 *
 * A tour file is foreign data: it is read only from that folder, never through a link, at most
 * `TOUR_FILE_BYTES` large, and checked by `readTour`. Its name comes from the directory listing, never from what a
 * caller passes: a name asked for is looked up among the files listed. Nothing in a file names a path.
 * Writing (the agent's `save`) makes a new file and never replaces one it did not write itself in this run.
 *
 * "Never through a link" holds for the folders too: `.codecivitas` and `tours` must be plain folders inside the
 * solution folder. A repository could commit either as a symbolic link (or a junction be placed there), and reading
 * or writing through it would leave the solution folder.
 */

import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { basename, join, sep } from "node:path";
import {
  checkTourFile,
  orderedTour,
  readTour,
  TOUR_FILE_SUFFIX,
  TOUR_SCHEMA,
  TOURS_DIR,
  type SymbolRef,
  type Tour,
  type TourFileCheck,
  type TourRefFound,
} from "@codecivitas/core";
import { jsonProblem } from "./inside.js";

/** Larger files are not read: 30 stations of 1,000 characters in six languages stay far below. */
export const TOUR_FILE_BYTES = 512 * 1024;
/** At most this many tour files are listed. */
export const TOUR_FILES_MAX = 100;

/** A file name of a tour as the listing takes it (without the ending): plain letters, digits, `.`, `_`, `-`. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export function toursDirOf(solutionDir: string): string {
  return join(solutionDir, ...TOURS_DIR.split("/"));
}

/** Thrown when the tours folder is not a plain folder inside the solution folder. */
export class TourFolderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TourFolderError";
  }
}

/**
 * Is the tours folder (as far as it exists) made of plain folders inside the solution folder? "missing" when a part
 * of it does not exist yet; "link" when a part is a link, a junction or a file, or lies outside after resolving.
 */
function toursDirState(solutionDir: string): "ok" | "missing" | "link" {
  return plainFolderState(solutionDir, TOURS_DIR);
}

/**
 * Is the folder `relDir` ("/"-separated, below `solutionDir`) made of plain folders inside the solution folder, as far
 * as it exists? "missing" when a part of it does not exist yet; "link" when a part is a link, a junction or a file, or
 * lies outside after resolving. The tours and the zoning a repository brings (`zoning-file.ts`) are read only from such
 * a folder.
 */
export function plainFolderState(solutionDir: string, relDir: string): "ok" | "missing" | "link" {
  let at = solutionDir;
  for (const part of relDir.split("/")) {
    at = join(at, part);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return "missing";
    // Node reports a Windows junction as a symbolic link too.
    if (stat.isSymbolicLink() || !stat.isDirectory()) return "link";
  }
  try {
    const root = realpathSync.native(solutionDir);
    const real = realpathSync.native(at);
    const rootWithSep = root.endsWith(sep) ? root : root + sep;
    const inside = process.platform === "win32" ? real.toLowerCase().startsWith(rootWithSep.toLowerCase()) : real.startsWith(rootWithSep);
    return inside ? "ok" : "link";
  } catch {
    return "link";
  }
}

export const LINK_MESSAGE = `${TOURS_DIR} in the solution folder is a link or not a folder; tours are kept only in a plain folder there.`;

export interface TourFile {
  name: string;
  path: string;
}

/** The tour files of a solution folder, sorted by name; [] when the folder does not exist or is a link. */
export function listTourFiles(solutionDir: string): TourFile[] {
  if (toursDirState(solutionDir) !== "ok") return [];
  const dir = toursDirOf(solutionDir);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((f) => f.toLowerCase().endsWith(TOUR_FILE_SUFFIX))
    .map((f) => ({ name: f.slice(0, -TOUR_FILE_SUFFIX.length), path: join(dir, f) }))
    .filter((f) => NAME.test(f.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, TOUR_FILES_MAX);
}

/**
 * Files in the tours folder that end in `.tour.json` but are not listed: a name the listing does not take (a space, an
 * umlaut, a leading dot), or beyond `TOUR_FILES_MAX`. `codecivitas tours check` names them, so a team does not wonder
 * why a tour is missing from the window.
 */
export function unlistedTourFiles(solutionDir: string): string[] {
  if (toursDirState(solutionDir) !== "ok") return [];
  let names: string[];
  try {
    names = readdirSync(toursDirOf(solutionDir));
  } catch {
    return [];
  }
  const listed = new Set(listTourFiles(solutionDir).map((f) => basename(f.path)));
  return names.filter((f) => f.toLowerCase().endsWith(TOUR_FILE_SUFFIX) && !listed.has(f)).sort();
}

/** What a check of the tours folder found (`checkTourFolder`). */
export interface TourFolderCheck {
  /** The folder is a link or not a folder: nothing in it is read. */
  link: boolean;
  files: TourFileCheck[];
  /** Files ending in `.tour.json` the listing does not take (`unlistedTourFiles`). */
  unlisted: string[];
}

/**
 * Reads every curated tour of a solution with the reader of the window (`readTourFile`) and checks it (`checkTourFile`):
 * the format always, the symbols when `exists` is given (null: no model).
 */
export function checkTourFolder(solutionDir: string, exists: ((ref: SymbolRef) => TourRefFound) | null): TourFolderCheck {
  const link = toursDirState(solutionDir) === "link";
  const files = link ? [] : listTourFiles(solutionDir).map((f) => checkTourFile(f.name, readTourFile(f.path), exists));
  return { link, files, unlisted: link ? [] : unlistedTourFiles(solutionDir) };
}

/** The file of that name (case does not matter), looked up among the files listed. */
export function findTourFile(solutionDir: string, name: string): TourFile | null {
  const want = name.trim().toLowerCase().replace(/\.tour\.json$/, "");
  return listTourFiles(solutionDir).find((f) => f.name.toLowerCase() === want) ?? null;
}

/**
 * What a tour file holds, as one value: the SHA-256 of its bytes (hex). The server keeps it for the file a tour was
 * read from or saved to, and tells a change on disk by it (`TourInfo.fileChanged`). The content, not the time:
 * `git pull`, a checkout or a copy set times as they like, and a pull that brings the same bytes changes nothing.
 */
export function tourBytesHash(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The hash of a tour file as it is on disk now (`tourBytesHash`); null when it is gone or no plain file. */
export function tourFileHash(path: string): string | null {
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat || !stat.isFile()) return null;
    return tourBytesHash(readFileSync(path));
  } catch {
    return null;
  }
}

/**
 * Reads and checks one tour file. `tour` is null when it cannot play; `problems` says why or what was changed. `hash`:
 * the hash of the bytes read (`tourBytesHash`), when the file could be read.
 */
export function readTourFile(path: string): { tour: Tour | null; problems: string[]; hash?: string } {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile()) return { tour: null, problems: ["Not a plain file (links are not followed)."] };
    if (stat.size > TOUR_FILE_BYTES) return { tour: null, problems: [`Larger than ${TOUR_FILE_BYTES / 1024} KB.`] };
    const bytes = readFileSync(path);
    const hash = tourBytesHash(bytes);
    return { ...readTourText(bytes.toString("utf8")), hash };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { tour: null, problems: [code ? `Cannot be read (${code}).` : (e as Error).message] };
  }
}

/** Checks the text of a tour file (`readTourFile`). */
function readTourText(raw: string): { tour: Tour | null; problems: string[] } {
  const text = raw.replace(/^﻿/, "");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    // Where it broke, never a piece of the file: the problems reach the agent.
    return { tour: null, problems: [`Not valid JSON${jsonProblem(e, text)}.`] };
  }
  // A file of another kind is named by its schema only when that is one of CodeCivitas; never by its own text.
  const schema = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as { schema?: unknown }).schema : undefined;
  if (schema !== TOUR_SCHEMA) {
    const named = typeof schema === "string" && /^codecivitas\.[a-z]+\/[0-9][0-9.]{0,10}$/.test(schema) ? ` (schema "${schema}")` : "";
    return { tour: null, problems: [`Not a tour of CodeCivitas${named}.`] };
  }
  return readTour(value);
}

/**
 * Writes a tour as a new file `<name>.tour.json`. `replace` allows replacing a file of that name (the server passes it
 * only for a file it wrote itself for the same tour). Throws when the file exists and may not be replaced (code
 * `EEXIST`), and `TourFolderError` when the tours folder is a link. A replacement is written beside the file and
 * renamed over it, so a link put in its place is replaced, not followed. Returns the path and the hash of the bytes
 * written (`tourBytesHash`).
 */
export function writeTourFile(solutionDir: string, name: string, tour: Tour, replace = false): { path: string; hash: string } {
  const dir = toursDirOf(solutionDir);
  if (toursDirState(solutionDir) === "link") throw new TourFolderError(LINK_MESSAGE);
  mkdirSync(dir, { recursive: true });
  // Checked again: a part could have been put in place as a link meanwhile.
  if (toursDirState(solutionDir) !== "ok") throw new TourFolderError(LINK_MESSAGE);
  const path = join(dir, `${name}${TOUR_FILE_SUFFIX}`);
  const text = `${JSON.stringify(orderedTour(tour), null, 2)}\n`;
  const hash = tourBytesHash(Buffer.from(text, "utf8"));
  if (!replace) {
    // "wx" (O_EXCL) also refuses a link at that name, even one that points nowhere.
    writeNew(path, text);
    return { path, hash };
  }
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new TourFolderError(`${name}${TOUR_FILE_SUFFIX} is not a plain file; it is not replaced.`);
  const temp = join(dir, `.${name}.${randomBytes(6).toString("hex")}.tmp`);
  writeNew(temp, text);
  try {
    renameSync(temp, path);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
  return { path, hash };
}

function writeNew(path: string, text: string): void {
  const fd = openSync(path, "wx");
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}
