/**
 * AICB's shared mode and the provider's own footprint track: the variables that ask for them, and the readers of what
 * `server_info` and `close_session` say about them. Alone because these readers are pure (`serverInfo` aside, one call)
 * and the shared mode is a subject of its own.
 */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ProviderFootprints, ProviderProcess, SessionClosed, ToolInfo } from "./types.js";

/** The variable that makes AICB write footprint lines (0.5.530.218). */
export const FOOTPRINT_DIR_VARIABLE = "AICB_FOOTPRINT_DIR";
/**
 * The variable that makes `aicb mcp` a mediator to AICB's shared server. An AICB that does not
 * know it ignores it; `--shared`, the same as an argument, would be refused by it, so the provider never adds that.
 */
export const SHARED_VARIABLE = "AICB_SHARED";
/** The exit code of AICB's mediator when its server ended (or could not be written to any more). */
export const SERVER_GONE_EXIT_CODE = 2;
export const SERVER_INFO_TOOL = "server_info";
const SERVER_INFO_MS = 10_000;

/** Whether an environment asks for AICB's shared mode: `AICB_SHARED` set to 1 or true (any case). */
export function asksShared(env: Record<string, string | undefined>): boolean {
  const v = env[SHARED_VARIABLE]?.trim().toLowerCase();
  return v === "1" || v === "true";
}

/**
 * What `server_info` says, read from its structured content or, failing that, from its text as JSON. The fields of the
 * shared mode (`shared`, `serverPid`, `connection`) are assumed at the top, beside `footprints`.
 */
export interface AicbServerInfo {
  footprints?: { stem?: unknown; session?: unknown; pid?: unknown };
  shared?: unknown;
  serverPid?: unknown;
  connection?: unknown;
}

/**
 * `server_info`'s answer, or null when AICB does not list it or the call fails. Never throws. The text, when it is a
 * JSON object, and the structured content are both read; the structured content wins where both name a field.
 */
export async function serverInfo(client: Client, tools: readonly ToolInfo[]): Promise<AicbServerInfo | null> {
  if (!tools.some((t) => t.name === SERVER_INFO_TOOL)) return null;
  let result;
  try {
    result = await client.callTool({ name: SERVER_INFO_TOOL, arguments: {} }, undefined, { timeout: SERVER_INFO_MS });
  } catch {
    return null;
  }
  const object = (v: unknown): AicbServerInfo => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as AicbServerInfo) : {});
  const text = ((result.content ?? []) as { type: string; text?: string }[]).find((c) => c.type === "text" && typeof c.text === "string")?.text;
  let fromText: AicbServerInfo = {};
  try {
    fromText = object(text ? JSON.parse(text) : null);
  } catch {
    // Prose, not JSON: the structured content alone.
  }
  return { ...fromText, ...object(result.structuredContent) };
}

const isPid = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

/**
 * The processes behind a provider: in AICB's shared mode (`shared: true`) the server's ID (`serverPid`) is the one that
 * holds the analysis, and the process started is the mediator.
 */
export function processOf(info: AicbServerInfo | null, started: number | null, sharedAsked: boolean): ProviderProcess {
  const out: ProviderProcess = {};
  if (isPid(started)) out.started = out.pid = started;
  if (sharedAsked) out.sharedAsked = true;
  if (info?.shared === true) {
    out.shared = true;
    if (isPid(info.serverPid)) out.pid = info.serverPid;
    // A number or a name: kept as text.
    if ((typeof info.connection === "string" && info.connection !== "") || (typeof info.connection === "number" && Number.isFinite(info.connection))) out.connection = String(info.connection).slice(0, 80);
  }
  return out;
}

/**
 * The track of the AICB just started: what `server_info` says (0.5.530.222), else the process's ID. In shared mode
 * (`shared`) the process ID is never the only sign: the server writes every connection's file under its own.
 */
export function footprintsOf(info: AicbServerInfo | null, started: number | null, shared: boolean): ProviderFootprints {
  const own: ProviderFootprints = isPid(started) ? { pid: started } : {};
  if (shared) own.shared = true;
  const said = info?.footprints;
  if (!said || typeof said !== "object") return own;
  if (typeof said.stem === "string" && said.stem !== "") own.stem = said.stem;
  if (typeof said.session === "string" && said.session !== "") own.session = said.session;
  if (isPid(said.pid)) own.pid = said.pid;
  return own;
}

/**
 * What `close_session` answered: `otherConnections` (a whole number from 0) from its structured content or its text as
 * JSON, at the top or beside each closed session (the largest then). Nothing when it says nothing of it.
 */
export function closeAnswerOf(result: { structuredContent?: unknown; content?: unknown; isError?: unknown }): SessionClosed {
  if (result.isError === true) return {};
  const objects: unknown[] = [result.structuredContent];
  const text = (Array.isArray(result.content) ? (result.content as { type?: string; text?: unknown }[]) : []).find((c) => c?.type === "text" && typeof c.text === "string")?.text as string | undefined;
  if (text) {
    try {
      objects.push(JSON.parse(text));
    } catch {
      // No JSON: nothing said.
    }
  }
  const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);
  for (const o of objects) {
    if (typeof o !== "object" || o === null || Array.isArray(o)) continue;
    const r = o as { otherConnections?: unknown; closed?: unknown };
    const top = count(r.otherConnections);
    if (top !== undefined) return { otherConnections: top };
    const each = Array.isArray(r.closed) ? r.closed.map((c) => count((c as { otherConnections?: unknown } | null)?.otherConnections)).filter((n): n is number => n !== undefined) : [];
    if (each.length > 0) return { otherConnections: Math.max(...each) };
  }
  return {};
}
