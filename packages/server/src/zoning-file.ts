/**
 * The zoning a repository brings: `.codecivitas/zoning.json` in the folder of the solution, beside the
 * curated tours. `codecivitas zoning export` writes it from the user's zoning in the home; the server reads it while
 * the home has no zoning of that solution (`ZoningStore.open` with `seed`). The home wins as soon as it has one: the
 * first change of the user or an agent writes the whole zoning there. The server writes this file only when the user
 * shares from the window ("Share with the team", `share-files.ts`), as the export does.
 *
 * The file is foreign data, read like a tour file: only from a plain `.codecivitas` folder inside the solution
 * folder (no symbolic link, no junction), only a plain file, at most `ZONING_FILE_BYTES`, every entry checked
 * (`zoningEntriesOf`, strict). It names no machine: a file with the `solution` path of the home's zoning file, or with
 * an absolute path in any entry, is not used at all. `solutionName` (the file name of the solution without its ending)
 * keeps two solutions in one folder apart: a file of another solution is left aside. A second land in the folder (a
 * TypeScript project beside the solution) keeps its own file, `zoning.<name>.json` (`land-files.ts`), which no reader
 * before it opens. Targets are the provider's IDs (`t:<project>|<type>`,
 * `~n:<project>|<namespace>`): names, not paths, the same on every machine. Whatever is wrong, the file is left aside
 * with one line in the log and the city shows without it.
 */

import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { jsonProblem } from "./inside.js";
import { baseLandFile, entryNameOf, isLandFile, landFilePath, landFileThere, landFileToRead, namedLandFile, usableLandDir, type LandPlace } from "./land-files.js";
import { parseSlnf, solutionDirOf } from "./solution.js";
import { plainFolderState } from "./tour-files.js";
import {
  ZONING_MAX,
  ZONING_SCHEMA,
  zoningEntriesOf,
  type ZoningEntry,
  type ZoningLayer,
  type AgentLayer,
} from "./zoning.js";

/** Where a repository keeps its zoning, relative to the folder of the solution ("/"-separated). */
export const ZONING_FILE = baseLandFile("zoning");
const ZONING_FILE_DIR = ".codecivitas";
/**
 * Larger files are not read: about 50,000 entries with reasons (`ZONING_MAX`). Only uncertain types and districts are
 * planned, so a solution of 5,000 types needs about 1 MB; the export refuses a zoning larger than this.
 */
export const ZONING_FILE_BYTES = 16 * 1024 * 1024;

/**
 * An absolute path in a text: a drive (`C:\`, `C:/`), a network share (`\\server`, `//server/share`), a home folder
 * (`~/`, `$HOME/`, `${HOME}/`), a Windows folder variable (`%USERPROFILE%`, `%APPDATA%\`), a file URL or a POSIX path
 * from the root of the usual places (`/home/`, `/Users/`, `/builds/` of a build server, …). Relative paths
 * (`src/Shop/Order.cs`) and web addresses (`https://host/x`: the `//` follows a `:`) are the same on every machine and
 * are allowed. So are IDs whose module path has such a folder after a folder of a web framework: `app/(admin)/users/page`,
 * `app/[locale]/home/page`, `app/@modal/users/page` (Next.js route groups, parameters, slots). A POSIX path from the
 * root starts the text or follows a space, a quote, `=`, `(`, `:` or `,`; a folder of a relative path follows a name.
 * Chains of `..` (`../../x`, `..\..\x`) are relative and allowed: C# names linked files outside the project folder
 * that way. No reader takes a file from a shared file by such a path: sources are opened through the model's files and
 * only inside the solution folder (`inside.ts`). This rule holds for every text; IDs are checked stricter
 * (`idNamesAbsolutePath`).
 */
const ABSOLUTE_PATH =
  /(?<![A-Za-z0-9_.])(?:[A-Za-z]:[\\/]|\\\\[^\\\s]|~[\\/]|file:\/\/)|%[A-Za-z_][\w()]*%[\\/]|%USERPROFILE%|\$(?:HOME|\{HOME\})[\\/]|(?<![A-Za-z0-9_.:/\\])\/\/[A-Za-z0-9][\w.-]*\/[^/\s]|(?<![A-Za-z0-9_.)\]}@$%+~-])\/(?:Users|home|root|mnt|media|var|tmp|opt|etc|srv|private|Volumes|workspace|workspaces|builds)\//i;

/** True when the text names an absolute path of a machine (`ABSOLUTE_PATH`). */
export function namesAbsolutePath(text: string): boolean {
  return ABSOLUTE_PATH.test(text);
}

/**
 * A leading `\` (`\Users\ann`: the root of the current drive on Windows): the text starts with it or it follows a
 * character that is not part of a name, such as a space, a quote, `(` or `|`. Not after a name or a dot, so a `\`
 * inside a relative path (`src\Shop`, `.\src`, `..\..\x`) is none, and not as the second of `\\` (UNC is
 * `ABSOLUTE_PATH`'s).
 */
const LEADING_BACKSLASH = /(?<![A-Za-z0-9_.)\]}@$%+~\\/-])\\(?=[A-Za-z0-9_.$%~{])/;

/**
 * True when an ID or target (a bookmark's `select` and `frame`, a zoning entry's `target`) names an absolute path: what
 * `namesAbsolutePath` finds, and since 0.3.0 a leading `\` too. Only for IDs: in a free text (a name, a reason, an
 * agent's name) `\n` or `\d+` is an escape, not a path, so free texts keep the rule of `namesAbsolutePath` alone.
 */
export function idNamesAbsolutePath(id: string): boolean {
  return ABSOLUTE_PATH.test(id) || LEADING_BACKSLASH.test(id);
}

/**
 * The name a zoning file of a repository is for (`solutionName`): the file name of the solution without its ending; for
 * a solution filter, that of the solution it filters. A .sln, its .slnx twin and their filters share one zoning.
 */
export function zoningSolutionName(solutionPath: string): string {
  let path = resolve(solutionPath);
  if (extname(path).toLowerCase() === ".slnf") {
    try {
      path = parseSlnf(readFileSync(path, "utf8"), path).solution;
    } catch {
      // A filter that cannot be read keeps its own name.
    }
  }
  return basename(path).replace(/\.sln[xf]?$/i, "");
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function zoningFileOf(solutionDir: string): string {
  return join(solutionDir, ...ZONING_FILE.split("/"));
}

/** What reading the file gave: `entries` null when there is none or it is not used (`problem` says why). */
export interface ZoningFileRead {
  entries: ZoningEntry[] | null;
  /** The file read (or looked for), relative to the folder ("/"-separated): `ZONING_FILE` or the land's own. */
  file?: string;
  /** The file names another land of the folder (`solutionName`): it is that land's, and this land writes its own. */
  other?: true;
  /** Why the file is not used; absent when it is used or there is none. */
  problem?: string;
  /** Entries left out because they could not be read (a bad target, kind or layer). */
  skipped: number;
}

const NONE: ZoningFileRead = { entries: null, skipped: 0 };

/**
 * Reads and checks the zoning a solution folder brings. `solutionName`: the land it is read for (`zoningSolutionName`,
 * `entryNameOf`): its own file `zoning.<name>.json` when that is there, else `zoning.json`, which is left aside when it
 * names another land. Without a name, `zoning.json`. Never throws.
 */
export function readZoningFile(solutionDir: string, solutionName?: string): ZoningFileRead {
  if (solutionName === undefined) return readZoningAt(solutionDir, ZONING_FILE, undefined);
  const file = landFileToRead("zoning", { dir: solutionDir, name: solutionName });
  return { ...readZoningAt(solutionDir, file, solutionName), file };
}

function readZoningAt(solutionDir: string, file: string, solutionName: string | undefined): ZoningFileRead {
  const folder = plainFolderState(solutionDir, ZONING_FILE_DIR);
  if (folder === "missing") return NONE;
  if (folder === "link") return { entries: null, skipped: 0, problem: `${ZONING_FILE_DIR} in the solution folder is a link or not a folder; the zoning is read only from a plain folder there.` };
  const path = landFilePath(solutionDir, file);
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return NONE;
    if (!stat.isFile()) return { entries: null, skipped: 0, problem: "Not a plain file (links are not followed)." };
    if (stat.size > ZONING_FILE_BYTES) return { entries: null, skipped: 0, problem: `Larger than ${ZONING_FILE_BYTES / 1024 / 1024} MB.` };
    return readZoningText(readFileSync(path, "utf8"), solutionName);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { entries: null, skipped: 0, problem: code ? `Cannot be read (${code}).` : "Cannot be read." };
  }
}

/**
 * The file the zoning of a land is written into: its own (`zoning.<name>.json`) when that is there; else `zoning.json`
 * when there is none or it is this land's (or names none, or cannot be read: it is not taken from the folder in
 * passing); else, when `zoning.json` names another land, its own.
 */
export function zoningFileToWrite(place: LandPlace): string {
  const named = namedLandFile("zoning", place.name);
  if (landFileThere(place.dir, named)) return named;
  return readZoningAt(place.dir, ZONING_FILE, place.name).other ? named : ZONING_FILE;
}

/** Checks the text of a zoning file from a repository (`readZoningFile`). Never quotes the file but a plain name. */
export function readZoningText(raw: string, solutionName?: string): ZoningFileRead {
  const text = raw.replace(/^\uFEFF/, "");
  const no = (problem: string): ZoningFileRead => ({ entries: null, skipped: 0, problem });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return no(`Not valid JSON${jsonProblem(e, text)}.`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return no("Not a zoning of CodeCivitas.");
  const file = value as Record<string, unknown>;
  if (file.schema !== ZONING_SCHEMA) {
    // Named by its schema only when that is one of CodeCivitas; never by its own text.
    const named = typeof file.schema === "string" && /^codecivitas\.[a-z]+\/[0-9][0-9.]{0,10}$/.test(file.schema) ? ` (schema "${file.schema}")` : "";
    return no(`Not a zoning of CodeCivitas${named}.`);
  }
  if ("solution" in file) return no("It names the path of a solution, like the zoning file in the CodeCivitas home; write it with codecivitas zoning export, which leaves paths out.");
  if (file.solutionName !== undefined) {
    if (typeof file.solutionName !== "string") return no("solutionName is not a text.");
    if (solutionName !== undefined && !sameName(file.solutionName, solutionName)) {
      const named = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(file.solutionName) ? ` ("${file.solutionName}")` : "";
      return { entries: null, skipped: 0, other: true, problem: `It is the zoning of another solution in this folder${named}.` };
    }
  }
  if (!Array.isArray(file.entries)) return no("It has no list of entries.");
  if (file.entries.length > ZONING_MAX) return no(`More than ${ZONING_MAX.toLocaleString("en-US")} entries.`);
  for (let i = 0; i < file.entries.length; i++) {
    if (entryNamesPath(file.entries[i])) return no(`Entry ${i + 1} names an absolute path; a zoning in the repository names no machine.`);
  }
  const { entries, skipped } = zoningEntriesOf(file.entries, true);
  return { entries, skipped };
}

/** True when a raw entry names an absolute path: its target as an ID, its name, reason or agent as free text. */
function entryNamesPath(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  if (typeof r.target === "string" && idNamesAbsolutePath(r.target)) return true;
  const texts: unknown[] = [r.name];
  for (const layer of [r.user, r.agent]) {
    if (layer && typeof layer === "object") texts.push((layer as Record<string, unknown>).reason, (layer as Record<string, unknown>).agent);
  }
  return texts.some((t) => typeof t === "string" && namesAbsolutePath(t));
}

/**
 * The folder whose `.codecivitas/zoning.json` belongs to the zoning of `solutionKey` (the key of the zoning in the home,
 * `zoningPathFor`): the folder of the solution, for a solution filter that of the solution it filters (as the tours).
 * Null when the key is no solution (a model file opened on its own), not absolute, or on a network share; a model file
 * has its folder from the call (`landPlaceOf`).
 */
export function zoningFolderOf(solutionKey: string): string | null {
  if (!/\.sln[xf]?$/i.test(solutionKey) || !isAbsolute(solutionKey) || /^[\\/]{2}/.test(solutionKey)) return null;
  const dir = solutionDirOf(solutionKey);
  return /^[\\/]{2}/.test(dir) ? null : dir;
}

/**
 * Where the shared files of a land lie (`land-files.ts`): for a solution (the key of its lists, `zoningPathFor`) its
 * folder and its name, as always (`zoningFolderOf`, `zoningSolutionName`); for a model file opened on its own the folder
 * given with it (`codecivitas <model> --source <folder>`), never one the model names, and the model file's name. Null
 * when there is none: a model file without a folder, a key or folder that is not absolute or lies on a network share.
 */
export function landPlaceOf(key: string, sourceDir?: string | null): LandPlace | null {
  if (/\.sln[xf]?$/i.test(key)) {
    const dir = zoningFolderOf(key);
    return dir === null ? null : { dir, name: zoningSolutionName(key) };
  }
  if (!usableLandDir(sourceDir) || !isAbsolute(key)) return null;
  return { dir: resolve(sourceDir), name: entryNameOf(key) };
}

/**
 * The name of the entry of the land with this key, as its files and tours name it (`solutionName`): a solution's file
 * name without its ending (`zoningSolutionName`), any other entry's file name with it (`entryNameOf`).
 */
export function landNameOf(key: string): string {
  return /\.sln[xf]?$/i.test(key) ? zoningSolutionName(key) : entryNameOf(key);
}

/**
 * The `seed` of `ZoningStore.open` for a land: the zoning its repository brings, read when the home has none. One line
 * in the log says what was taken or why the file was left aside. `land`: its place, or the key of a solution
 * (`landPlaceOf`). Null without a place.
 */
export function repositoryZoningSeed(land: LandPlace | string | null, log?: (line: string) => void): (() => ZoningEntry[] | null) | null {
  const place = typeof land === "string" ? landPlaceOf(land) : land;
  if (place === null) return null;
  return () => {
    const read = readZoningFile(place.dir, place.name);
    const file = read.file ?? ZONING_FILE;
    if (read.problem) {
      log?.(`zoning: ${file} of the solution is not used: ${read.problem}`);
      return null;
    }
    if (!read.entries) return null;
    const left = read.skipped > 0 ? ` (${read.skipped} left out: not readable)` : "";
    log?.(`zoning: none of yours for this solution yet; the city follows the ${read.entries.length} entries of ${file}${left}`);
    return read.entries;
  };
}

/**
 * The `repository` of `ZoningStore.open` for a land: the entries its repository brings, null when none can be used.
 * Quiet (the seed logs) and read again only when a file or their folder changed (size, time, file ID), so the status
 * may ask often. `land`: its place, or the key of a solution (`landPlaceOf`). Null without a place.
 */
export function repositoryZoningReader(land: LandPlace | string | null): (() => ZoningEntry[] | null) | null {
  const place = typeof land === "string" ? landPlaceOf(land) : land;
  if (place === null) return null;
  const { dir, name } = place;
  const base = zoningFileOf(dir);
  const named = landFilePath(dir, namedLandFile("zoning", name));
  let known: { stamp: string; entries: ZoningEntry[] | null } | null = null;
  return () => {
    const stamp = `${lstamp(join(dir, ZONING_FILE_DIR))}|${lstamp(base)}|${lstamp(named)}`;
    if (known?.stamp !== stamp) {
      const read = readZoningFile(dir, name);
      known = { stamp, entries: read.problem === undefined && read.entries && read.entries.length > 0 ? read.entries : null };
    }
    return known.entries;
  };
}

/** Size, modification time and file ID of a path itself (a link is not followed); "-" when there is none. */
function lstamp(path: string): string {
  try {
    const s = lstatSync(path, { bigint: true });
    return `${s.size}:${s.mtimeNs}:${s.ino}:${s.isSymbolicLink() ? "l" : ""}`;
  } catch {
    return "-";
  }
}

/** What `zoningFileText` made: the text and what it holds. */
export interface ZoningFileText {
  text: string;
  districts: number;
  types: number;
  /** Entries whose type the comparison of two analyses saw go (`lost`): not exported. */
  lost: number;
  /** Reasons and agent names left out because they named an absolute path, and entries left out for their target. */
  pathsLeftOut: number;
  /** Entries the reader of a repository would not take (a target too long or with control characters). */
  unreadable: number;
  /** The text is larger than the reader takes (`ZONING_FILE_BYTES`): it must not be written. */
  tooLarge: boolean;
}

/**
 * The zoning of the home as a repository keeps it: no `solution` path, no `lost` entries, nothing that names an
 * absolute path, nothing the strict reader would not take; districts first, then types, each sorted by target, fields in
 * a fixed order, so an export of the same zoning gives the same bytes and a change shows as a small diff. `solutionName`
 * (`zoningSolutionName`) names the solution it is for.
 */
export function zoningFileText(entries: readonly ZoningEntry[], solutionName: string): ZoningFileText {
  let lost = 0;
  let pathsLeftOut = 0;
  const kept: ZoningEntry[] = [];
  for (const e of entries) {
    if (e.lost) {
      lost++;
      continue;
    }
    if (idNamesAbsolutePath(e.target) || namesAbsolutePath(e.name)) {
      pathsLeftOut++;
      continue;
    }
    const out: ZoningEntry = { target: e.target, name: e.name, kind: e.kind };
    for (const key of ["user", "agent"] as const) {
      const layer = e[key];
      if (!layer) continue;
      const clean = orderedLayer(layer, key === "agent");
      if (clean.reason !== undefined && namesAbsolutePath(clean.reason)) {
        delete clean.reason;
        pathsLeftOut++;
      }
      const named = clean as AgentLayer;
      if (named.agent !== undefined && namesAbsolutePath(named.agent)) {
        delete named.agent;
        pathsLeftOut++;
      }
      out[key] = clean;
    }
    kept.push(out);
  }
  const order = (a: ZoningEntry, b: ZoningEntry) => {
    const da = a.kind === "district" ? 0 : 1;
    const db = b.kind === "district" ? 0 : 1;
    return da !== db ? da - db : a.target < b.target ? -1 : a.target > b.target ? 1 : 0;
  };
  // Only what the reader of a repository takes, as it takes it.
  const readable = zoningEntriesOf(kept, true).entries.map((e) => {
    const out: ZoningEntry = { target: e.target, name: e.name, kind: e.kind };
    if (e.user) out.user = orderedLayer(e.user, false);
    if (e.agent) out.agent = orderedLayer(e.agent, true);
    return out;
  });
  const unreadable = kept.length - readable.length;
  readable.sort(order);
  const districts = readable.filter((e) => e.kind === "district").length;
  const text = `${JSON.stringify({ schema: ZONING_SCHEMA, solutionName, entries: readable }, null, 2)}\n`;
  return { text, districts, types: readable.length - districts, lost, pathsLeftOut, unreadable, tooLarge: Buffer.byteLength(text, "utf8") > ZONING_FILE_BYTES };
}

/** A layer with its fields in a fixed order; `agent` keeps the agent's name. */
function orderedLayer(layer: ZoningLayer | AgentLayer, agent: boolean): ZoningLayer {
  const out: Partial<AgentLayer> = {};
  if (layer.form !== undefined) out.form = layer.form;
  if (layer.place !== undefined) out.place = layer.place;
  if (layer.ring !== undefined) out.ring = layer.ring;
  if (layer.keep) out.keep = true;
  if (layer.reason !== undefined) out.reason = layer.reason;
  const name = (layer as AgentLayer).agent;
  if (agent && name !== undefined) out.agent = name;
  out.at = layer.at;
  return out as ZoningLayer;
}

/** Thrown when `.codecivitas` or the file in it is a link or not what it should be. */
export class ZoningFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZoningFileError";
  }
}

/**
 * Writes `.codecivitas/zoning.json` of a solution folder (`codecivitas zoning export`), or the land's own file
 * (`file`, `zoningFileToWrite`): beside it, then renamed over it, so a link put in its place is replaced, not followed.
 * Refuses a `.codecivitas` that is a link or not a folder, and a file there that is not a plain file. `changed` is false
 * when the file held these bytes already (nothing written).
 */
export function writeZoningFile(solutionDir: string, text: string, file: string = ZONING_FILE): { path: string; changed: boolean } {
  if (!isLandFile("zoning", file)) throw new ZoningFileError(`${file} is no zoning file of a repository.`);
  const linked = () => new ZoningFileError(`${ZONING_FILE_DIR} in the solution folder is a link or not a folder; the zoning is written only into a plain folder there.`);
  if (plainFolderState(solutionDir, ZONING_FILE_DIR) === "link") throw linked();
  const dir = join(solutionDir, ZONING_FILE_DIR);
  mkdirSync(dir, { recursive: true });
  // Checked again: it could have been put in place as a link meanwhile.
  if (plainFolderState(solutionDir, ZONING_FILE_DIR) !== "ok") throw linked();
  const path = landFilePath(solutionDir, file);
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new ZoningFileError(`${file} is not a plain file; it is not replaced.`);
  if (existing && existing.size === Buffer.byteLength(text, "utf8") && readFileSync(path, "utf8") === text) return { path, changed: false };
  const temp = join(dir, `.zoning.${randomBytes(6).toString("hex")}.tmp`);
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
