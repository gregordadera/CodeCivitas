/**
 * The runtime calls of AICB's tool set `model-export-live` (`get_diagnostics` is made by the provider, which refreshes
 * first; `explain_symbol`, `review_context`, `find_usages` and `evaluate_change_set` here): their limits, the checks
 * of a request, and one call with its time and size. Alone because a runtime call needs of the provider only what
 * `AicbCaller` hands over.
 */

import { CHANGE_SET_BYTES_MAX, EVALUATE_COMPILE_ARGUMENT, EVALUATE_TOOL, EXPLAIN_TOOL, LIVE_TOOL_SET, REVIEW_TOOL, USAGES_TOOL, clipText, type FileChange, type LiveTool } from "@codecivitas/core";
import type { AicbCaller } from "./caller.js";
import { AicbError } from "./errors.js";
import { solutionKey } from "./keys.js";
import { EVALUATE_POLICIES, type EvaluateOptions, type ExplainOptions, type ExplainResult, type LiveAnswer, type LiveCallOptions, type ToolInfo, type UsagesOptions } from "./types.js";
import { MIN_LIVE_VERSION, MIN_USAGES_VERSION, isAtLeast } from "./versions.js";

/**
 * Limits of the runtime calls, measured with AICB 0.5.530.218 on AICB itself (5,254 types; ColorMixer in brackets):
 * `get_diagnostics` 6.5 to 8.4 s on the first call, 0.6 s after (0.1 s), answer 45 KB; `review_context` 5 names 3.5 s
 * (0.2 s), 37 KB, 50 names about 36 s (so the idle limit of 120 s holds a full call); `find_usages` 30 s on the first call (it builds its index), 8 s after for a type of 823 users (0.05 s),
 * 39 KB; `explain_symbol` 3 s (0.5 s), 41 KB, 33 KB with budget 8,000; `evaluate_change_set` 25 to 45 s (0.1 to 0.4 s).
 * The idle limits are generous above that; `evaluate_change_set` only on request.
 */
export const LIVE_LIMITS = {
  diagnostics: { timeoutMs: 180_000, maxBytes: 8 * 1024 * 1024 },
  explain: { timeoutMs: 120_000, maxBytes: 256 * 1024 },
  review: { timeoutMs: 120_000, maxBytes: 8 * 1024 * 1024 },
  usages: { timeoutMs: 120_000, maxBytes: 4 * 1024 * 1024 },
  evaluate: { timeoutMs: 180_000, maxBytes: 1024 * 1024 },
} as const;
/** No runtime call runs longer than this, progress or not. */
export const LIVE_MAX_TOTAL_MS = 10 * 60_000;
/** At most this many names per `review_context` call, each at most `LIVE_NAME_MAX` characters. */
export const REVIEW_SYMBOLS_MAX = 50;
export const LIVE_NAME_MAX = 500;
/** `explain_symbol`'s lowest budget. */
export const EXPLAIN_BUDGET_MIN = 8_000;

/** A name for a runtime call: trimmed, not empty, at most `LIVE_NAME_MAX` characters, no line breaks. */
export function checkName(name: string): string {
  const n = typeof name === "string" ? name.trim() : "";
  if (n === "" || n.length > LIVE_NAME_MAX || /[\r\n]/.test(n)) throw new AicbError("call-failed", `"${String(name).slice(0, 80)}" is no symbol name (one line, 1 to ${LIVE_NAME_MAX} characters).`);
  return n;
}

/** `evaluate_change_set` takes `compile` (AICB 0.5.530.225), as its schema in the tool list says. */
export function compilesChanges(tools: readonly ToolInfo[]): boolean {
  return EVALUATE_COMPILE_ARGUMENT in (tools.find((t) => t.name === EVALUATE_TOOL)?.inputSchema?.properties ?? {});
}

/** Throws a sentence that names the next step when AICB does not list the tool. */
export function requireTool(caller: AicbCaller, tool: LiveTool, what: string): void {
  if (caller.ended) throw new AicbError("start-failed", `AICB has ended; ${what} needs a running AICB.`);
  if (caller.has(tool)) return;
  const since = tool === USAGES_TOOL ? MIN_USAGES_VERSION : MIN_LIVE_VERSION;
  if (!isAtLeast(caller.version, since)) {
    throw new AicbError("too-old", `AICB ${caller.version} cannot ${what}: ${tool} comes to this provider with AICB ${since} (tool set ${LIVE_TOOL_SET}). Update it with: dotnet tool update -g aicb-roslyn-mcp`);
  }
  throw new AicbError("no-tool", `AICB ${caller.version} does not offer ${tool} with this launch (tool set ${caller.toolSet ?? "default"}); it comes with the tool set ${LIVE_TOOL_SET}.`);
}

/** One runtime call: its text, time and size, or an error that says which limit it hit. */
export async function liveCall(caller: AicbCaller, tool: LiveTool, args: Record<string, unknown>, options: LiveCallOptions, limits: { timeoutMs: number; maxBytes: number }, what: string): Promise<{ text: string; ms: number; bytes: number }> {
  const timeoutMs = options.timeoutMs ?? limits.timeoutMs;
  const started = Date.now();
  let result;
  try {
    result = await caller.client.callTool({ name: tool, arguments: args }, undefined, {
      onprogress: () => {},
      ...(options.signal ? { signal: options.signal } : {}),
      timeout: timeoutMs,
      resetTimeoutOnProgress: true,
      maxTotalTimeout: options.maxTotalMs ?? LIVE_MAX_TOTAL_MS,
    });
  } catch (e) {
    if (options.signal?.aborted) throw new AicbError("cancelled", `${what} was cancelled.`);
    const doing = what.charAt(0).toLowerCase() + what.slice(1);
    const gone = caller.goneError(doing) ?? caller.endedError("call-failed", doing, e);
    if (gone) throw gone;
    const code = (e as { code?: unknown }).code;
    // The SDK's RequestTimeout (-32001).
    if (code === -32001 || /timed? ?out/i.test((e as Error).message)) throw new AicbError("timeout", `${what} took longer than ${Math.round(timeoutMs / 1000)} s and was ended (${tool}).`);
    throw new AicbError("call-failed", `${tool} failed: ${(e as Error).message}`);
  }
  const ms = Date.now() - started;
  const text = ((result.content ?? []) as { type: string; text?: string }[])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text!)
    .join("\n");
  if (result.isError) throw new AicbError("call-failed", text ? `${tool}: ${text.slice(0, 2000)}` : `${tool} failed without a message.`);
  const bytes = Buffer.byteLength(text, "utf8");
  const maxBytes = options.maxBytes ?? limits.maxBytes;
  if (typeof args.sessionId === "string") caller.held.add(solutionKey(args.sessionId));
  if (bytes > maxBytes && tool !== EXPLAIN_TOOL) throw new AicbError("too-large", `${tool} answered ${bytes} bytes, more than the limit of ${maxBytes}.`);
  return { text, ms, bytes };
}

export async function liveJson(caller: AicbCaller, tool: LiveTool, args: Record<string, unknown>, options: LiveCallOptions, limits: { timeoutMs: number; maxBytes: number }, what: string): Promise<LiveAnswer> {
  const { text, ms, bytes } = await liveCall(caller, tool, args, options, limits, what);
  try {
    return { value: JSON.parse(text) as unknown, ms, bytes };
  } catch {
    throw new AicbError("call-failed", `${tool} did not answer with JSON: ${text.slice(0, 200)}`);
  }
}

/** `explain_symbol` as Markdown, at most `maxBytes` (256 KB) and cut at a line end above that. Only to show. */
export async function explainSymbol(caller: AicbCaller, solution: string, symbol: string, options: ExplainOptions = {}): Promise<ExplainResult> {
  requireTool(caller, EXPLAIN_TOOL, "explain a symbol");
  const name = checkName(symbol);
  const include = [...(options.include ?? ["callers", "implementations", "tests"])];
  const budget = Math.max(EXPLAIN_BUDGET_MIN, Math.round(options.budget ?? EXPLAIN_BUDGET_MIN));
  const r = await liveCall(caller, EXPLAIN_TOOL, { sessionId: solution, symbol: name, include, budget }, options, LIVE_LIMITS.explain, `Explaining ${name}`);
  const cut = clipText(r.text, options.maxBytes ?? LIVE_LIMITS.explain.maxBytes);
  return { markdown: cut.text, bytes: r.bytes, clipped: cut.clipped, ms: r.ms };
}

/**
 * `review_context` for up to `REVIEW_SYMBOLS_MAX` names (each once). The answer is ordered by name, not by the
 * request; core `readReviewAnswer` lays it onto the model (AICB 0.5.530.218 names the IDs, an older one does not).
 */
export async function reviewContext(caller: AicbCaller, solution: string, symbols: readonly string[], options: LiveCallOptions = {}): Promise<LiveAnswer> {
  requireTool(caller, REVIEW_TOOL, "assemble review context");
  const names = [...new Set(symbols.map(checkName))];
  if (names.length === 0) throw new AicbError("call-failed", "review_context needs at least one name.");
  if (names.length > REVIEW_SYMBOLS_MAX) throw new AicbError("too-large", `review_context takes at most ${REVIEW_SYMBOLS_MAX} names at a time, not ${names.length}.`);
  const r = await liveJson(caller, REVIEW_TOOL, { sessionId: solution, symbols: names }, options, LIVE_LIMITS.review, "Assembling review context");
  if (!Array.isArray(r.value)) throw new AicbError("call-failed", `${REVIEW_TOOL} did not answer with a list.`);
  return r;
}

/** `find_usages` of one name (AICB 0.5.530.218, at most 100 users); core `readUsagesAnswer` lays it onto the model. */
export async function findUsages(caller: AicbCaller, solution: string, symbol: string, options: UsagesOptions = {}): Promise<LiveAnswer> {
  requireTool(caller, USAGES_TOOL, "list the users of a symbol");
  const name = checkName(symbol);
  const r = await liveJson(caller, USAGES_TOOL, { sessionId: solution, symbol: name, ...(options.includeTests === false ? { includeTests: false } : {}) }, options, LIVE_LIMITS.usages, `Listing the users of ${name}`);
  if (typeof r.value !== "object" || r.value === null || Array.isArray(r.value)) throw new AicbError("call-failed", `${USAGES_TOOL} did not answer with a JSON object.`);
  return r;
}

/**
 * `evaluate_change_set` (an in-memory overlay; AICB writes nothing). Only on request: measured 25 to 45 s on AICB
 * itself, 0.1 to 0.4 s on ColorMixer. Cancelling ends the call here (`signal`); AICB may finish its re-analysis.
 */
export async function evaluateChangeSet(caller: AicbCaller, solution: string, changes: readonly FileChange[], options: EvaluateOptions = {}): Promise<LiveAnswer> {
  const compile = options.compile === true && compilesChanges(caller.tools);
  requireTool(caller, EVALUATE_TOOL, "evaluate a change set");
  if (changes.length === 0) throw new AicbError("call-failed", "evaluate_change_set needs at least one change.");
  const size = changes.reduce((n, c) => n + c.filePath.length + ("oldText" in c ? c.oldText.length + c.newText.length : "newContent" in c ? c.newContent.length : 0), 0);
  if (size > CHANGE_SET_BYTES_MAX) throw new AicbError("too-large", `The change set holds ${size} characters, more than ${CHANGE_SET_BYTES_MAX}.`);
  if (options.policy !== undefined && !(EVALUATE_POLICIES as readonly string[]).includes(options.policy)) throw new AicbError("call-failed", `The policy must be one of ${EVALUATE_POLICIES.join(", ")}.`);
  const r = await liveJson(caller, EVALUATE_TOOL, { sessionId: solution, changes: changes.map((c) => ({ ...c })), ...(options.policy ? { policy: options.policy } : {}), ...(compile ? { [EVALUATE_COMPILE_ARGUMENT]: true } : {}) }, options, LIVE_LIMITS.evaluate, "Evaluating the change set");
  if (typeof r.value !== "object" || r.value === null || typeof (r.value as { result?: unknown }).result !== "string") throw new AicbError("call-failed", `${EVALUATE_TOOL} answered without a result.`);
  return r;
}
