/**
 * The size of the next analysis: an analysis whose model file would be larger than the server
 * works with comfortably leaves out the relations between members (`memberEdges`), by far the largest part of a large
 * model (RavenDB: 539,265 relations, 149 MB of its 297 MB; Roslyn's compilers: 704,967 relations, 271 MB of 453 MB),
 * unless the user asked for them anyway (`ExportParts.memberEdges`, the window's choice wins).
 *
 * The size is foreseen from the last model file: its size when it has the relations, else its size plus what they took
 * of the last file that had them (`ModelSize`, kept with the solution's settings). Without a file nothing is foreseen,
 * and the first analysis asks for everything; the one after it leaves the relations out when the first came out too
 * large. Once left out, they come back when the file with them would be below nine tenths of the limit, so that an
 * analysis near the limit does not switch every time.
 *
 * Since AICB 0.5.530.230 the relations can be written in their compact form (`memberEdgesCompact`), about a twentieth
 * of the long one (AICB itself: 3.1 MB instead of 61 MB): the size is foreseen in the form the next analysis takes, so
 * that they are left out of next to no solution any more.
 *
 * The limit: `MODEL_SIZE_LIMIT_BYTES`, or a sixth of the heap limit of this process when that is less (a model holds
 * about 1.2 to 1.4 bytes of memory per byte of its file in each of the two threads that read it, and the city, the
 * lookups and the previous analysis need room beside it).
 */

import { getHeapStatistics } from "node:v8";
import { relationsAs, type ExportLeftOut, type ExportPart, type Model } from "@codecivitas/core";

/**
 * Above this many bytes a model file is too large to work with comfortably: at 588 MB (RavenDB twice) the city came
 * after 8.9 s, the server held 3.1 GB of memory at its peak and the window got 14 MB at its first connection.
 */
export const MODEL_SIZE_LIMIT_BYTES = 512_000_000;

/** Relations left out come back below this share of the limit. */
const BACK_IN = 0.9;

/** The size of the last model file of a solution that had the relations between members (bytes). */
export interface ModelSize {
  bytes: number;
  /** What the relations take of a file in the long form; null when it is not known (a file too large to read). */
  memberEdgesBytes: number | null;
  /** What they take of a file in the compact form, estimated; absent in a size kept before there was one. */
  compactBytes?: number;
  /** The file measured had them in the compact form. */
  compactFile?: true;
  /** When it was measured (ISO). */
  at: string;
}

/** The limit for this process: `MODEL_SIZE_LIMIT_BYTES`, or a sixth of the heap limit when that is less. */
export function modelSizeLimit(heapLimit: number = getHeapStatistics().heap_size_limit): number {
  return Math.min(MODEL_SIZE_LIMIT_BYTES, Math.floor(heapLimit / 6));
}

/**
 * What the relations between members take of a model file, estimated: their number times the mean length of the
 * text of up to 2,000 of them, spread over the list (a few milliseconds at 700,000 relations); null without them.
 */
export function memberEdgesBytes(model: Model): number | null {
  const edges = model.memberEdges;
  if (!Array.isArray(edges)) return null;
  const n = edges.length;
  if (n === 0) return 2;
  const take = Math.min(n, 2000);
  let text = 0;
  for (let k = 0; k < take; k++) text += JSON.stringify(edges[Math.floor((k * n) / take)]).length + 1;
  return Math.round((text / take) * n) + 16;
}

/** Characters of a whole number of this size, on average over 0 to `count` - 1. */
function meanDigits(count: number): number {
  let digits = 1;
  for (let from = 10; from < count; from *= 10) digits += (count - from) / count;
  return digits;
}

/**
 * What the relations between members take of a model file in the compact form, estimated: a row is two positions in
 * `members`, the kind and the count (`[12,34,0,1],`), with the generated count in some; null without them.
 */
export function memberEdgesCompactBytes(model: Model): number | null {
  const edges = model.memberEdges;
  if (!Array.isArray(edges)) return null;
  const n = edges.length;
  const take = Math.min(n, 2000);
  let counts = 0;
  for (let k = 0; k < take; k++) {
    const e = edges[Math.floor((k * n) / take)]!;
    counts += String(e.count).length + (e.generatedCount ? String(e.generatedCount).length + 1 : 0);
  }
  const row = 2 * meanDigits(model.members?.length ?? 0) + 1 + 6 + (take > 0 ? counts / take : 0);
  return Math.round(row * n) + 64;
}

/** The file of this model had the relations in the compact form only, as its `source.parts` say (AICB writes them). */
export function compactFileOf(model: Model): boolean {
  const parts = model.source?.parts;
  return Array.isArray(parts) && parts.includes("memberEdgesCompact") && !parts.includes("memberEdges");
}

/** What a size kept says the relations take in one form; the long form was measured, the compact one may be missing. */
function keptRelations(kept: ModelSize, compact: boolean): number {
  const long = kept.memberEdgesBytes ?? 0;
  // A size kept before the compact form: about an eighth of the long one at the most (AICB itself: a twentieth).
  return compact ? kept.compactBytes ?? Math.round(long / 8) : long;
}

/** The model file shown, as far as the plan reads it. */
export interface ShownFile {
  bytes: number;
  /** It has the relations between members. */
  memberEdges: boolean;
  /** They are in the compact form; absent when the file was not read. */
  compact?: boolean;
}

/**
 * The parts to leave out of the next analysis of a solution and why; null when nothing is left out. `shown`: the model
 * file of the solution shown now (null: none); `kept`: the size kept from the last file with the relations; `always`:
 * the user asked for the relations anyway; `compact`: the next analysis writes them in the compact form. The part is
 * named "memberEdges" for either form.
 */
export function sizePlan(shown: ShownFile | null, kept: ModelSize | null, always: boolean, limit: number, compact = false): ExportLeftOut | null {
  if (always || !shown) return null;
  const measured = kept !== null && kept.memberEdgesBytes !== null ? kept : null;
  // The last file with the relations was too large to read, in a form at least as small as the next one.
  const tooLarge = kept !== null && kept.memberEdgesBytes === null && (!compact || kept.compactFile === true) ? Math.max(kept.bytes, shown.bytes) : null;
  /** The shown file with its relations in one form exchanged for the other. */
  const reformed = (size: ModelSize) => Math.max(0, shown.bytes - keptRelations(size, !compact)) + keptRelations(size, compact);
  let full: number | null;
  if (!shown.memberEdges) full = measured ? shown.bytes + keptRelations(measured, compact) : tooLarge;
  // A long or unread file before the first compact one says little: without a measure the compact one is asked for
  // (and the relations are left out if it is too large to read).
  else if (compact && shown.compact !== true) full = shown.compact === false && measured ? reformed(measured) : tooLarge;
  // The long form after a compact file: an older AICB than before.
  else if (!compact && shown.compact === true && measured) full = reformed(measured);
  else full = shown.bytes;
  if (full === null) return null;
  // Left out already: back in only well below the limit.
  const over = shown.memberEdges ? full > limit : full > limit * BACK_IN;
  return over ? { parts: ["memberEdges"], bytes: full, limitBytes: limit } : null;
}

/** The parts of an export without those a plan leaves out (the relations in either form). */
export function withoutLeftOut(include: readonly ExportPart[], plan: ExportLeftOut | null): ExportPart[] {
  return plan ? relationsAs(include, false).filter((p) => !plan.parts.includes(p)) : [...include];
}

/** Megabytes as the user reads them ("650 MB"). */
export function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`;
}

/**
 * The line of `look` for what an analysis leaves out, and how to get it anyway. `way`: who brings
 * the analysis; `shownLacks`: the analysis shown lacks the parts already; `compact`: the next one would write the
 * relations in the compact form.
 */
export function leftOutLine(plan: ExportLeftOut, way: "agent" | "provider", shownLacks: boolean, compact = false): string {
  const size = `with them the model file would be about ${megabytes(plan.bytes)}, more than the ${megabytes(plan.limitBytes)} the server reads comfortably`;
  const anyway = "the user can turn on \"Relations between members, also when large\" in the window's settings to get them anyway";
  if (way === "provider") {
    return `${shownLacks ? "The analysis shown leaves out" : "The next analysis leaves out"} the relations between members (memberEdges): ${size}. Calls and uses between methods are then known per type only; ${anyway}.`;
  }
  return `The export calls named here leave out the relations between members (memberEdges)${shownLacks ? ", which the analysis shown lacks too" : ""}: ${size}. Calls and uses between methods are then known per type only; to get them anyway, add "${compact ? "memberEdgesCompact" : "memberEdges"}" to include, or ${anyway.replace("the user can", "the user can also")}.`;
}
