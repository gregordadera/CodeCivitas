/**
 * The calls of `export_model` and `refresh_session`: the parts a call asks for (and asks no more after AICB refused
 * them), how the solution argument is named, and the error answers. The provider decides when to call and whether a
 * file is current; this module makes one call with what `AicbCaller` hands over.
 */

import { EXPORT_TOOL, MEMBER_EDGES_COMPACT_SINCE, parseExportResult, relationsAs, type ExportModelInput, type ExportModelResult, type ExportPart } from "@codecivitas/core";
import type { AicbCaller } from "./caller.js";
import { AicbError, aicbCodeOf } from "./errors.js";
import { solutionKey } from "./keys.js";
import type { ExportOptions, SessionArgument, ToolInfo } from "./types.js";
import { BASIC_EXPORT_PARTS, PART_SINCE, REFRESH_TOOL, isAtLeast } from "./versions.js";

/** AICB refuses parts it does not know with this message, e.g. "Unknown include value(s): notes, usage. Known: ...". */
const UNKNOWN_PART = /unknown include value/i;
/** The parts named in that message, up to "Known" or the end of the sentence. */
const UNKNOWN_PARTS_LIST = /unknown include value\(?s?\)?:\s*([^.]*?)\s*(?:\.\s|\.$|Known|$)/i;

/**
 * An AICB that refuses the name of the solution argument: a missing, unknown or unexpected argument or parameter, or
 * one that names `sessionId`. Not a solution that cannot be found ("No solution file at …").
 */
export const SESSION_REFUSED = /sessionId|(missing|required|unknown|unexpected|unrecognized)[^.]{0,40}\b(argument|parameter|property)|\b(argument|parameter|property)[^.]{0,40}\b(missing|required|unknown|unexpected|unrecognized)/i;

/** The argument a tool of AICB names the solution with, as its schema in the tool list says; `sessionId` when it says neither. */
export function sessionArgumentOf(tool: ToolInfo | undefined): SessionArgument {
  const props = tool?.inputSchema?.properties ?? {};
  return !("sessionId" in props) && "solution" in props ? "solution" : "sessionId";
}

/** What `refresh_session` said: whether something changed (null: it could not say) and the revision it holds now. */
export interface RefreshAnswer {
  changed: boolean | null;
  revision?: string;
}

/** The parts AICB refused so far: later calls of the same provider leave them out. */
export interface PartRefusals {
  /** Parts AICB refused: later calls leave them out. */
  readonly refused: Set<string>;
  /** Set once AICB refused a part without naming which: later calls ask only for the basic parts. */
  basicOnly: boolean;
}

/** This AICB is asked for the compact form of the relations between members (`MEMBER_EDGES_COMPACT_SINCE`). */
export function compactsMemberEdgesOf(refusals: PartRefusals, version: string): boolean {
  return !refusals.basicOnly && !refusals.refused.has("memberEdgesCompact") && isAtLeast(version, MEMBER_EDGES_COMPACT_SINCE);
}

/**
 * The call with the relations between members in the form this AICB is asked for (`relationsAs`), without the parts
 * AICB refused before, and without those newer than its version (`PART_SINCE`).
 */
export function withKnownParts(refusals: PartRefusals, version: string, input: ExportModelInput): ExportModelInput {
  if (!input.include) return input;
  const formed = relationsAs(input.include, compactsMemberEdgesOf(refusals, version));
  const since = (p: ExportPart) => PART_SINCE[p] === undefined || isAtLeast(version, PART_SINCE[p]!);
  const include = formed.filter((p) => (refusals.basicOnly ? BASIC_EXPORT_PARTS.includes(p) : !refusals.refused.has(p) && since(p)));
  return include.length === input.include.length && include.every((p, i) => p === input.include![i]) ? input : { ...input, include };
}

/**
 * The call to make after AICB refused parts, or null when there is nothing left to leave out: without the parts the
 * message names, else with the basic parts alone.
 */
export function afterRefusal(refusals: PartRefusals, call: ExportModelInput, message: string): ExportModelInput | null {
  const extra = call.include?.filter((p) => !BASIC_EXPORT_PARTS.includes(p)) ?? [];
  if (!UNKNOWN_PART.test(message) || extra.length === 0) return null;
  const named = (UNKNOWN_PARTS_LIST.exec(message)?.[1] ?? "")
    .split(/[,\s]+/)
    .map((p) => p.replace(/['"`]/g, ""))
    .filter((p) => extra.includes(p as ExportPart));
  if (named.length > 0) {
    for (const p of named) refusals.refused.add(p);
    // A refused compact form is asked for in the long one: the relations are not given up with it.
    const formed = refusals.refused.has("memberEdgesCompact") ? relationsAs(call.include!, false) : call.include!;
    return { ...call, include: formed.filter((p) => !refusals.refused.has(p)) };
  }
  refusals.basicOnly = true;
  return { ...call, include: relationsAs(call.include!, false).filter((p) => BASIC_EXPORT_PARTS.includes(p)) };
}

/** One call of `refresh_session`; `refused`: AICB refused the name of the solution argument. */
export async function refreshCall(caller: AicbCaller, argument: SessionArgument, solution: string, options: ExportOptions): Promise<{ answer: RefreshAnswer; refused: boolean }> {
  const { onProgress, signal } = options;
  const unknown = (refused: boolean) => ({ answer: { changed: null }, refused });
  let result;
  try {
    result = await caller.client.callTool({ name: REFRESH_TOOL, arguments: { [argument]: solution } }, undefined, {
      onprogress: (p) => onProgress?.({ progress: p.progress, ...(p.total !== undefined ? { total: p.total } : {}), ...(p.message ? { message: p.message } : {}) }),
      ...(signal ? { signal } : {}),
      timeout: caller.idleTimeoutMs,
      resetTimeoutOnProgress: true,
    });
  } catch (e) {
    if (signal?.aborted) throw new AicbError("cancelled", "The export was cancelled.");
    // The server is gone: the export after it would fail the same way, as `server-gone`.
    const gone = caller.goneError("the refresh");
    if (gone) throw gone;
    return unknown(SESSION_REFUSED.test((e as Error).message));
  }
  const text = ((result.content ?? []) as { type: string; text?: string }[]).find((c) => c.type === "text" && typeof c.text === "string")?.text ?? "";
  if (result.isError) return unknown(SESSION_REFUSED.test(text));
  caller.held.add(solutionKey(solution));
  try {
    const answer = JSON.parse(text) as { changed?: unknown; revision?: unknown };
    const out: RefreshAnswer = { changed: typeof answer.changed === "boolean" ? answer.changed : null };
    if (typeof answer.revision === "string" && answer.revision !== "") out.revision = answer.revision;
    return { answer: out, refused: false };
  } catch {
    return unknown(false);
  }
}

export async function callExport(caller: AicbCaller, argument: SessionArgument, input: ExportModelInput, options: ExportOptions, unlessRevision?: string): Promise<ExportModelResult & { unchanged?: unknown }> {
  const { onProgress, signal } = options;
  const { solution, ...rest } = input;
  // AICB's schema names the solution `sessionId`; an older AICB `solution` (`exportArgument`).
  const args: Record<string, unknown> = { [argument]: solution, ...rest };
  if (unlessRevision !== undefined) args.unlessRevision = unlessRevision;
  let result;
  try {
    result = await caller.client.callTool({ name: EXPORT_TOOL, arguments: args }, undefined, {
      // A progress callback is what makes the SDK send a progress token; without one AICB analyses in silence
      // and the idle timeout below would end a long first analysis.
      onprogress: (p) => onProgress?.({ progress: p.progress, ...(p.total !== undefined ? { total: p.total } : {}), ...(p.message ? { message: p.message } : {}) }),
      ...(signal ? { signal } : {}),
      timeout: caller.idleTimeoutMs,
      resetTimeoutOnProgress: true,
    });
  } catch (e) {
    if (signal?.aborted) throw new AicbError("cancelled", "The export was cancelled.");
    throw caller.goneError("the analysis") ?? caller.endedError("export-failed", "the analysis", e) ?? new AicbError("export-failed", `${EXPORT_TOOL} failed: ${(e as Error).message}`);
  }

  const texts = ((result.content ?? []) as { type: string; text?: string }[])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text!);
  if (result.isError) throw exportError(texts.join(" ") || `${EXPORT_TOOL} failed without a message.`);
  if (texts.length === 0) throw new AicbError("export-failed", `${EXPORT_TOOL} returned no text.`);
  try {
    const parsed = parseExportResult(texts[0]!) as ExportModelResult & { unchanged?: unknown };
    // `loaded: false` (AICB 0.5.530.215): decided from the file's head, nothing is held for the solution.
    if (parsed.loaded !== false) caller.held.add(solutionKey(solution));
    return parsed;
  } catch (e) {
    throw new AicbError("export-failed", (e as Error).message);
  }
}

/** An error answer of `export_model`, with a sentence of its own for the codes AICB names (`aicbCodeOf`). */
export function exportError(text: string): AicbError {
  if (aicbCodeOf(text) === "sdk-not-installed") {
    return new AicbError("sdk-not-installed", `AICB found no .NET SDK to load this solution with: install the .NET SDK, then analyse again. ${text}`);
  }
  return new AicbError("export-failed", text);
}
