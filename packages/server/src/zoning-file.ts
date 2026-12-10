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
 * keeps two solutions in one folder apart: a file of another solution is left aside. Targets are the provider's IDs (`t:<project>|<type>`,
 * `~n:<project>|<namespace>`): names, not paths, the same on every machine. Whatever is wrong, the file is left aside
 * with one line in the log and the city shows without it.
 */

import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { jsonProblem } from "./inside.js";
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
export const ZONING_FILE = ".codecivitas/zoning.json";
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
 * are allowed.
 */
const ABSOLUTE_PATH =
  /(?<![A-Za-z0-9_.])(?:[A-Za-z]:[\\/]|\\\\[^\\\s]|~[\\/]|file:\/\/)|%[A-Za-z_][\w()]*%[\\/]|%USERPROFILE%|\$(?:HOME|\{HOME\})[\\/]|(?<![A-Za-z0-9_.:/\\])\/\/[A-Za-z0-9][\w.-]*\/[^/\s]|(?<![A-Za-z0-9_.])\/(?:Users|home|root|mnt|media|var|tmp|opt|etc|srv|private|Volumes|workspace|workspaces|builds)\//i;

/** True when the text names an absolute path of a machine (`ABSOLUTE_PATH`). */
export function namesAbsolutePath(text: string): boolean {
  return ABSOLUTE_PATH.test(text);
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
  /** Why the file is not used; absent when it is used or there is none. */
  problem?: string;
  /** Entries left out because they could not be read (a bad target, kind or layer). */
  skipped: number;
}

const NONE: ZoningFileRead = { entries: null, skipped: 0 };

/**
 * Reads and checks the zoning a solution folder brings. `solutionName`: the solution it is read for
 * (`zoningSolutionName`); a file for another one is left aside. Never throws.
 */
export function readZoningFile(solutionDir: string, solutionName?: string): ZoningFileRead {
  const folder = plainFolderState(solutionDir, ZONING_FILE_DIR);
  if (folder === "missing") return NONE;
  if (folder === "link") return { entries: null, skipped: 0, problem: `${ZONING_FILE_DIR} in the solution folder is a link or not a folder; the zoning is read only from a plain folder there.` };
  const path = zoningFileOf(solutionDir);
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
      return no(`It is the zoning of another solution in this folder${named}.`);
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

/** True when a raw entry names an absolute path in a text of its own: target, name, reason or agent. */
function entryNamesPath(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  const texts: unknown[] = [r.target, r.name];
  for (const layer of [r.user, r.agent]) {
    if (layer && typeof layer === "object") texts.push((layer as Record<string, unknown>).reason, (layer as Record<string, unknown>).agent);
  }
  return texts.some((t) => typeof t === "string" && namesAbsolutePath(t));
}

/**
 * The folder whose `.codecivitas/zoning.json` belongs to the zoning of `solutionKey` (the key of the zoning in the home,
 * `zoningPathFor`): the folder of the solution, for a solution filter that of the solution it filters (as the tours).
 * Null when the key is no solution (a model file opened on its own), not absolute, or on a network share.
 */
export function zoningFolderOf(solutionKey: string): string | null {
  if (!/\.sln[xf]?$/i.test(solutionKey) || !isAbsolute(solutionKey) || /^[\\/]{2}/.test(solutionKey)) return null;
  const dir = solutionDirOf(solutionKey);
  return /^[\\/]{2}/.test(dir) ? null : dir;
}

/**
 * The `seed` of `ZoningStore.open` for a solution: the zoning its repository brings, read when the home has none. One
 * line in the log says what was taken or why the file was left aside. Null when the key is no solution.
 */
export function repositoryZoningSeed(solutionKey: string, log?: (line: string) => void): (() => ZoningEntry[] | null) | null {
  const dir = zoningFolderOf(solutionKey);
  if (dir === null) return null;
  return () => {
    const read = readZoningFile(dir, zoningSolutionName(solutionKey));
    if (read.problem) {
      log?.(`zoning: ${ZONING_FILE} of the solution is not used: ${read.problem}`);
      return null;
    }
    if (!read.entries) return null;
    const left = read.skipped > 0 ? ` (${read.skipped} left out: not readable)` : "";
    log?.(`zoning: none of yours for this solution yet; the city follows the ${read.entries.length} entries of ${ZONING_FILE}${left}`);
    return read.entries;
  };
}

/**
 * The `repository` of `ZoningStore.open` for a solution: the entries its repository brings, null when none can be used.
 * Quiet (the seed logs) and read again only when the file or its folder changed (size, time, file ID), so the status
 * may ask often. Null when the key is no solution.
 */
export function repositoryZoningReader(solutionKey: string): (() => ZoningEntry[] | null) | null {
  const dir = zoningFolderOf(solutionKey);
  if (dir === null) return null;
  const name = zoningSolutionName(solutionKey);
  const path = zoningFileOf(dir);
  let known: { stamp: string; entries: ZoningEntry[] | null } | null = null;
  return () => {
    const stamp = `${lstamp(join(dir, ZONING_FILE_DIR))}|${lstamp(path)}`;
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
    if (namesAbsolutePath(e.target) || namesAbsolutePath(e.name)) {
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
 * Writes `.codecivitas/zoning.json` of a solution folder (`codecivitas zoning export`): beside it, then renamed over it,
 * so a link put in its place is replaced, not followed. Refuses a `.codecivitas` that is a link or not a folder, and a
 * zoning.json that is not a plain file. `changed` is false when the file held these bytes already (nothing written).
 */
export function writeZoningFile(solutionDir: string, text: string): { path: string; changed: boolean } {
  const linked = () => new ZoningFileError(`${ZONING_FILE_DIR} in the solution folder is a link or not a folder; the zoning is written only into a plain folder there.`);
  if (plainFolderState(solutionDir, ZONING_FILE_DIR) === "link") throw linked();
  const dir = join(solutionDir, ZONING_FILE_DIR);
  mkdirSync(dir, { recursive: true });
  // Checked again: it could have been put in place as a link meanwhile.
  if (plainFolderState(solutionDir, ZONING_FILE_DIR) !== "ok") throw linked();
  const path = zoningFileOf(solutionDir);
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new ZoningFileError(`${ZONING_FILE} is not a plain file; it is not replaced.`);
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
