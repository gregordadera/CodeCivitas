/**
 * The files a repository shares for one land (an entry: a solution, or a model file opened with its folder) in the
 * `.codecivitas` folder of the entry: `bookmarks.json` and `zoning.json`. Two lands may lie in one folder (`Shop.sln`
 * beside a TypeScript project), and each file holds the name of its entry (`solutionName`), so the second land keeps its
 * files under its name: `bookmarks.<name>.json`, `zoning.<name>.json`, the name without `.model.json` or `.json`
 * (`bookmarks.shop.json` for `shop.model.json`).
 *
 * - **The name of an entry** (`entryNameOf`): for a solution the file name without its ending (`Shop`; a .sln, its .slnx
 *   twin and their filters share it, `zoningSolutionName`), for any other entry the file name with its ending
 *   (`shop.model.json`, `package.json`), for a folder `.`.
 * - **Reading** for the land N: `<kind>.<N>.json` when it is there, else `<kind>.json` unless it names another land.
 * - **Writing** for the land N: `<kind>.<N>.json` when it is there; else `<kind>.json` when there is none or it is N's
 *   (or names no land); else `<kind>.<N>.json`. Always with `solutionName`.
 *
 * What is read and written depends only on what the folder holds. For a solution alone in its folder nothing changes:
 * its files are `bookmarks.json` and `zoning.json`, as always.
 */

import { lstatSync, statSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";

/** The two kinds of files a land shares in its repository. */
export type LandFileKind = "bookmarks" | "zoning";

/** The folder of the shared files, in the folder of the entry. */
export const LAND_FILE_DIR = ".codecivitas";

/** Where a land's shared files lie and whose they are. */
export interface LandPlace {
  /** The folder holding `.codecivitas`: the folder of the entry (of the solution it filters, for a filter). */
  dir: string;
  /** The name of the entry (`entryNameOf`), written into the files as `solutionName`. */
  name: string;
}

/** The file every land reads first unless its own is there, relative to the folder of the entry ("/"-separated). */
export function baseLandFile(kind: LandFileKind): string {
  return `${LAND_FILE_DIR}/${kind}.json`;
}

/** The file of the land named `name` beside another land's (`bookmarks.<name>.json`), relative ("/"-separated). */
export function namedLandFile(kind: LandFileKind, name: string): string {
  return `${LAND_FILE_DIR}/${kind}.${entryNameSlug(name)}.json`;
}

/**
 * The name of an entry as a file name takes it: without the ending `.model.json` or `.json` (`shop.model.json` and
 * `package.json` give `shop` and `package`), lower case, every character outside `[a-z0-9._-]` as `_`, a folder (`.`)
 * as `_folder`. Never empty, never a name of the folder above. Two names may give one file name (`shop.json`,
 * `shop.model.json`): the file holds its land's name, and the writers never overwrite another land's.
 */
export function entryNameSlug(name: string): string {
  if (name === ".") return "_folder";
  const slug = name.replace(/\.model\.json$|\.json$/i, "").toLowerCase().replace(/[^a-z0-9._-]/g, "_");
  return slug === "" || /^\.+$/.test(slug) ? "_".repeat(Math.max(1, slug.length)) : slug;
}

/**
 * The name of an entry other than a solution (whose name is `zoningSolutionName`): the file name with its ending, `.`
 * for a folder.
 */
export function entryNameOf(entry: string): string {
  try {
    if (statSync(entry).isDirectory()) return ".";
  } catch {
    // An entry that is not there is named by its file name.
  }
  return basename(entry) || ".";
}

/** True for a file a land shares (`baseLandFile`, `namedLandFile`): the only files the writers write. */
export function isLandFile(kind: LandFileKind, file: string): boolean {
  return file === baseLandFile(kind) || new RegExp(`^${LAND_FILE_DIR.replace(".", "\\.")}/${kind}\\.[a-z0-9._-]+\\.json$`).test(file);
}

/** The absolute path of a land file in the folder of an entry. */
export function landFilePath(dir: string, file: string): string {
  return join(dir, ...file.split("/"));
}

/** Is anything at the path (a link counts: the reader refuses it then, it does not fall back to the other file)? */
export function landFileThere(dir: string, file: string): boolean {
  try {
    return lstatSync(landFilePath(dir, file), { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

/** The file the land reads first: its own when it is there, else the file of the folder (`baseLandFile`). */
export function landFileToRead(kind: LandFileKind, place: LandPlace): string {
  const named = namedLandFile(kind, place.name);
  return landFileThere(place.dir, named) ? named : baseLandFile(kind);
}

/** A folder from the call that may hold a land's shared files: an absolute local folder, not on a network share. */
export function usableLandDir(dir: string | null | undefined): dir is string {
  return typeof dir === "string" && isAbsolute(dir) && !/^[\\/]{2}/.test(dir);
}
