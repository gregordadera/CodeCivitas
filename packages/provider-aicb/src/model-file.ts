/**
 * The model file on disk: its head (read in pieces, never the whole file), its stamp, and whether a new export would
 * write the same file. Alone because it reads files only and decides by what it is given.
 */

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { MODEL_SCHEMA, ModelHeadReader, type ExportModelInput, type ExportModelResult, type ModelHead } from "@codecivitas/core";
import { partsKey, solutionKey } from "./keys.js";
import { versionOf } from "./versions.js";

/** How many items AICB's refactorPriority lists when a call does not name `refactorLimit` (0.5.530.213). */
export const DEFAULT_REFACTOR_LIMIT = 50;
/** The size of a piece of the model file read for its head. */
export const HEAD_PIECE_BYTES = 64 * 1024;

/**
 * The head of a model file (`schema` and the scalar fields of `source`), read in pieces of `HEAD_PIECE_BYTES` until
 * `source` ends: on AICB itself about 0.34 MB of a 131 MB file. Null when the file is missing or its head is none.
 */
export function readHeadOf(path: string): ModelHead | null {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return null;
  }
  try {
    const reader = new ModelHeadReader();
    const decoder = new StringDecoder("utf8");
    const buffer = Buffer.alloc(HEAD_PIECE_BYTES);
    for (let at = 0; ; ) {
      const n = readSync(fd, buffer, 0, buffer.length, at);
      if (n === 0) return reader.write(decoder.end()) ? reader.head() : reader.end();
      at += n;
      if (reader.write(decoder.write(buffer.subarray(0, n)))) return reader.head();
    }
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/**
 * The revision of the model file a call writes, when its head shows that a new export would write the same file: a
 * file of this solution by AICB, with the parts of the call (`source.parts`, as a set), the refactor limit the call
 * leaves at its default, a revision and the stamp of the build inputs (`source.buildInputs`). Only AICB 0.5.530.215
 * and later write `source.parts` and `buildInputs`, and only they decide on `unlessRevision` before loading; an AICB
 * of another version than the one that wrote the file is not asked. Undefined otherwise. Reads the head in pieces, never the file.
 */
export function revisionOfHead(call: ExportModelInput, version: string): string | undefined {
  if (!call.include) return undefined;
  const head = readHeadOf(call.outputPath);
  const s = head?.source;
  if (!head || head.schema !== MODEL_SCHEMA || !s || !s.revision || !s.buildInputs || !s.parts) return undefined;
  if (s.provider !== undefined && s.provider !== "aicb") return undefined;
  // A file exported through a solution filter names the filtered solution and the filter (AICB 0.5.530.219).
  const of = s.filter ?? s.solution;
  if (!of || solutionKey(of) !== solutionKey(call.solution)) return undefined;
  if (partsKey([...new Set(s.parts)]) !== partsKey([...new Set(call.include)])) return undefined;
  if (call.include.includes("refactorPriority") && s.refactorLimit !== DEFAULT_REFACTOR_LIMIT) return undefined;
  // Another version of AICB wrote the file: written again, once. A newer AICB may state more for the same sources
  // (the revision covers the sources, not the analyser), and an older one is not asked to vouch for a newer file.
  if (s.providerVersion !== undefined && versionOf(s.providerVersion) !== versionOf(version)) return undefined;
  return s.revision;
}

/** Time of change and size of a file, or null when it is not there. */
export function fileStamp(path: string): { mtimeMs: number; size: number } | null {
  try {
    const s = statSync(path);
    return s.isFile() ? { mtimeMs: s.mtimeMs, size: s.size } : null;
  } catch {
    return null;
  }
}

/** What a provider keeps of its last export of a solution. */
export interface LastExport {
  outputPath: string;
  /** Time of change and size of the file right after the export wrote it. */
  mtimeMs: number;
  size: number;
  /** The parts the call asked for, sorted. */
  parts: string;
  result: ExportModelResult;
}

/** Is the file of an export still as that export left it? */
export function sameFile(last: LastExport): boolean {
  const now = fileStamp(last.outputPath);
  return now !== null && now.mtimeMs === last.mtimeMs && now.size === last.size;
}
