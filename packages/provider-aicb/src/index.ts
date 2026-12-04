/**
 * @codecivitas/provider-aicb: way 2 (standalone start without an agent).
 *
 * Starts AICB as an MCP server over stdio, calls `export_model` (contract in core/provider.ts) and forwards its
 * progress notifications. AICB is installed separately and never bundled (AICB EULA). A provider keeps its AICB
 * process for its whole life: a second export of the same solution reuses the analysis AICB already holds.
 *
 * `export_model` alone does not bring that analysis up to date: AICB's own file watch follows the sources only some
 * seconds later (measured with AICB 0.5.530.176: an export 4 s after a new file still left it out, with a new
 * `analyzedAt`). So every export after the first of a solution calls `refresh_session` first, which re-analyses what
 * changed at once (a new file, a rename, a deletion: 0.1 to 0.3 s on a small solution) or answers that nothing did.
 *
 * Since AICB 0.5.530.195:
 * - `refresh_session` answers the `revision` of the analysis it holds. "Nothing changed" alone does not skip the
 *   export: the export is skipped when that revision is the one of the file this provider wrote (another client may
 *   have refreshed the session in between). An older AICB without `revision` keeps its word, as before.
 * - `export_model` takes `unlessRevision`: AICB writes nothing when it would write that revision with the same parts.
 * - From 0.5.530.196 AICB has a tool set of its own for this use (`AICB_MCP_TOOLS=model-export-only`: export_model,
 *   refresh_session, server_info, close_session; no configuration database, no skill sync). `aicb --version` tells
 *   (0.3 s, no MCP start); an older AICB keeps the lean set with the bundle `model-export`.
 * - `close_session` frees what AICB holds for a solution (about 0.9 GB for a large one): called when the server opens
 *   another solution and when it closes.
 *
 * Since AICB 0.5.530.210 and .211: the parts `cycles`, `returnsSemantic`, `attributes` and
 * `testedBy` are asked for from .211 on, `refactorPriority`, `diagnostics` and `packageAudit` from .212 (`PART_SINCE`), and `applyDomainRules` writes the solution's domain map through
 * `apply_solution_config` (`domainRulesJson` alone).
 *
 * Since AICB 0.5.530.215: the parts `effects`, `lifecycle`, `injection`, `insights` and `routes`
 * are asked for from .215 on. After a restart (no export of the solution in this process yet) the provider reads the
 * head of the model file already there (`readHeadOf`, in pieces) and, when it shows the same solution and parts with
 * the stamps AICB 0.5.530.215 writes (`source.parts`, `source.buildInputs`), sends its revision as `unlessRevision`.
 * AICB then answers before loading the solution (`loaded: false`, no counts) when nothing changed: measured on AICB
 * itself 44 to 47 s down to under a second.
 *
 * Since AICB 0.5.530.216: `applyLayerRules` writes the solution's layer rules through
 * `apply_solution_config` (`layerRulesJson` alone, `layeringPolicy` optional), and `readLayerRules` reads those the
 * `.aicb.json` holds, so a writer keeps the rules it did not make.
 *
 * Since AICB 0.5.530.219 and .220: the part `layerRules` is asked for from .219 on, a model file
 * exported through a solution filter names it in `source.filter` (so the restart check above matches a `.slnf` too),
 * and from .220 on `applyLayerRules` takes rules limited to a `project` (an older AICB is refused them, `ruleProjects`).
 *
 * Since AICB 0.5.530.221: the part `effectsVia` is asked for from .221 on.
 *
 * Since AICB 0.5.530.217 and .218: an AICB from .217 on is started with `LIVE_TOOL_SET`
 * (`model-export-live`: the export tools plus `get_diagnostics`, `explain_symbol`, `review_context`,
 * `evaluate_change_set`, from .218 `find_usages`); measured on ColorMixer and AICB itself, it starts as fast (0.6 s) and
 * holds as much memory as with `model-export-only`, so one process serves both. The runtime calls (`diagnostics`,
 * `explainSymbol`, `reviewContext`, `findUsages`, `evaluateChangeSet`) have time and size limits (`LIVE_LIMITS`) and
 * answer structured JSON that core lays onto the model (`live-answers.ts`): with AICB's model IDs from .218, by names and
 * places of the model before.
 *
 * AICB's shared mode: with `AICB_SHARED=1` in its environment, `aicb mcp` is a thin mediator to
 * one AICB server per user and build, which the agent's AICB uses too, so a solution is held once. Only on request: the
 * variable reaches AICB from the user's environment or from the launch (`SHARED_VARIABLE`); `--shared` is never added
 * (an older AICB would refuse it, while it ignores the variable). What this changes here:
 * - `server_info` says `shared: true`, `serverPid` and `connection` (`processInfo`): the process the provider started is
 *   the mediator, the analysis and its memory are in the server.
 * - The footprints of this connection are known by stem and session alone (`footprints.shared`): the process ID in a
 *   file name is the server's for every connection.
 * - The mediator ends with exit code 2 when the server ends (`serverGone`); a call under way then fails with the code
 *   `server-gone`, and a fresh provider starts a new server.
 * - `close_session` ends only this connection's use and says how many others still use the solution
 *   (`otherConnections`).
 */

import { execFile, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  CHANGE_SET_BYTES_MAX,
  DIAGNOSTICS_TOOL,
  EVALUATE_COMPILE_ARGUMENT,
  EVALUATE_TOOL,
  EXPLAIN_TOOL,
  EXPORT_TOOL,
  LIVE_TOOL_SET,
  LIVE_TOOLS,
  MEMBER_EDGES_COMPACT_SINCE,
  MODEL_SCHEMA,
  ModelHeadReader,
  REVIEW_TOOL,
  USAGES_TOOL,
  clipText,
  parseExportResult,
  readDiagnosticsAnswer,
  relationsAs,
  type ExportModelInput,
  type ExportModelResult,
  type ExportPart,
  type FileChange,
  type LiveDiagnosticsAnswer,
  type LiveTool,
  type ModelHead,
} from "@codecivitas/core";

export interface AicbLaunch {
  /** Executable, default "aicb". */
  command: string;
  /** Default ["mcp"]. */
  args: string[];
  /** Added to the environment of the AICB process, which otherwise inherits ours. */
  env?: Record<string, string>;
}

export interface ExportProgress {
  progress: number;
  total?: number;
  message?: string;
}

export interface ExportOptions {
  onProgress?: (p: ExportProgress) => void;
  /** Aborting ends the call; the provider stays usable. */
  signal?: AbortSignal;
}

/**
 * The result of an export. `unchanged`: the provider found that nothing changed since its last export of the same
 * solution to the same file, which is still as that export left it, and did not write it again (the file holds the
 * current analysis). Absent: the file was written.
 */
export type ProviderExportResult = ExportModelResult & { unchanged?: true };

/**
 * Where the provider's own footprint lines go, when it was started with `AICB_FOOTPRINT_DIR`: a
 * server that reads that folder leaves them out of the agent's trail. AICB 0.5.530.222 names its track in
 * `server_info` (`stem`, continued in `<stem>-1.jsonl`; `session`, the tag in every line; `pid`); for an older one only
 * the process the provider started is known.
 */
export interface ProviderFootprints {
  stem?: string;
  session?: string;
  pid?: number;
  /**
   * AICB runs shared: the agent's connection writes into the same folder from the same server
   * process, so the process ID in a file name says nothing about whose track it is. Only stem, session and client name
   * tell this connection's lines.
   */
  shared?: true;
}

/**
 * The processes behind a provider. Without AICB's shared mode they are one: the AICB started. In
 * shared mode the provider started a mediator, and the analysis with its memory lives in AICB's server.
 */
export interface ProviderProcess {
  /** The process that holds the analysis: AICB's shared server (`serverPid`), else the process started. For memory or a sign of life. */
  pid?: number;
  /** The process the provider started: AICB itself, or in shared mode the mediator. */
  started?: number;
  /** `server_info` said `shared: true`: one AICB server per user and build serves every client. */
  shared?: true;
  /** This client's connection in the shared server, as `server_info` names it. */
  connection?: string;
  /** Shared mode was asked for (`AICB_SHARED` in the environment of the AICB started); absent `shared` then means it works alone. */
  sharedAsked?: true;
}

/** What `close_session` said; absent fields: it did not say. */
export interface SessionClosed {
  /** Other connections of the shared server that still use the solution: AICB keeps it loaded for them. */
  otherConnections?: number;
}

export interface ModelProvider {
  /** The provider's own footprint track; null or absent when it writes none or does not say. */
  readonly footprints?: ProviderFootprints | null;
  /** The processes behind the provider (shared mode of AICB); absent when it does not say. */
  readonly processInfo?: ProviderProcess | null;
  /**
   * The provider ended because AICB's shared server ended (the mediator's exit code 2): a fresh provider starts a new
   * server. A call that was under way failed with the code `server-gone` and may be made again with that provider.
   */
  readonly serverGone?: boolean;
  exportModel(input: ExportModelInput, options?: ExportOptions): Promise<ProviderExportResult>;
  /**
   * Lets the provider free what it holds for a solution (AICB: `close_session`). For a server that opens another
   * solution. A provider without sessions leaves it out; it never fails. In AICB's shared mode only this client's use
   * ends: `otherConnections` says how many others keep the solution loaded.
   */
  closeSession?(solution: string): Promise<SessionClosed | void>;
  /**
   * Writes the solution's domain map (AICB: `apply_solution_config` with `domainRulesJson` alone, which writes the
   * `.aicb.json` beside the solution and no database). `rulesJson` is a JSON array (`domainRulesJson` in core); `[]`
   * removes the map. The map is part of the analysed files, so the next export carries a new revision and the domains.
   * A provider without a domain map leaves it out.
   */
  applyDomainRules?(solution: string, rulesJson: string, options?: ExportOptions): Promise<DomainRulesResult>;
  /**
   * Writes the solution's layer rules (AICB 0.5.530.216: `apply_solution_config` with `layerRulesJson` alone, which
   * replaces the `layerRules` of the `.aicb.json` beside the solution and writes no database). `rulesJson` is a JSON
   * array (`layerRulesJson` in core); `[]` removes the rules. Like the domain map, the next export carries a new
   * revision and the layers (source `rule`). A provider without layer rules leaves it out.
   */
  applyLayerRules?(solution: string, rulesJson: string, options?: LayerRulesOptions): Promise<LayerRulesResult>;
  /**
   * The layer rules the solution's `.aicb.json` holds now, as written (core `readLayerRules` reads them), so a writer
   * builds on them instead of dropping them. A provider without layer rules leaves it out.
   */
  readLayerRules?(solution: string): Promise<LayerRulesFile>;
  /** The provider keeps a layer rule's `project` (AICB 0.5.530.220); absent or false: it does not. */
  readonly ruleProjects?: boolean;
  /**
   * The runtime calls this provider can make now: what its AICB lists of `LIVE_TOOLS`. Empty or
   * absent: none; the window then offers none of them.
   */
  readonly runtimeCalls?: readonly LiveTool[];
  /** Refreshes the session (a saved file) and compiles it in memory: diagnostics without an export. */
  diagnostics?(solution: string, options?: LiveCallOptions): Promise<DiagnosticsResult>;
  /** One symbol's source and surroundings as Markdown, cut to `maxBytes`; only to show. */
  explainSymbol?(solution: string, symbol: string, options?: ExplainOptions): Promise<ExplainResult>;
  /** Fan-in, risk, implementations and covering tests per name (core `readReviewAnswer` lays it onto the model). */
  reviewContext?(solution: string, symbols: readonly string[], options?: LiveCallOptions): Promise<LiveAnswer>;
  /** The users of a symbol (core `readUsagesAnswer`). */
  findUsages?(solution: string, symbol: string, options?: UsagesOptions): Promise<LiveAnswer>;
  /** Which findings a change set would introduce (core `readChangeSetAnswer`); only on request, it may take long. */
  evaluateChangeSet?(solution: string, changes: readonly FileChange[], options?: EvaluateOptions): Promise<LiveAnswer>;
  /** `evaluateChangeSet` with `compile: true` compiles the change set (AICB 0.5.530.225). */
  readonly compilesChanges?: boolean;
  /** `findUsages` and `reviewContext` take "Type.Member(int, string)" for one overload (AICB 0.5.530.226). */
  readonly selectsOverloads?: boolean;
  /** `findUsages` and `reviewContext` answer a qualified type name beside a namesake for it alone (0.5.530.227). */
  readonly selectsDeclarations?: boolean;
  /**
   * Writes the relations between members in the compact form (`memberEdgesCompact`, AICB 0.5.530.230): a call that asks
   * for "memberEdges" is then answered in that form. Absent or false: in the long one.
   */
  readonly compactsMemberEdges?: boolean;
  close(): Promise<void>;
  /** True once the provider can no longer export (its process ended or it was closed); a caller starts a new one. */
  readonly closed?: boolean;
  /**
   * The provider holds the analysis of the solution, so a call answers without loading it first. False after a restart
   * whose export was decided before loading (`loaded: false`). Absent: the provider does not tell.
   */
  holds?(solution: string): boolean;
  /**
   * Loads the analysis of a solution ahead of the first question (AICB: `refresh_session`): true when it holds it then.
   * Does nothing when it holds it already; never fails.
   */
  warmUp?(solution: string): Promise<boolean>;
}

/** The first AICB version that offers `export_model` under the bundle name `model-export`. */
export const MIN_AICB_VERSION = "0.5.530.155";

/**
 * `export_model` is outside AICB's default tool set. The environment variable adds it to the lean core for this
 * process only; the user's AICB profile stays as it is.
 */
export const DEFAULT_AICB_LAUNCH: AicbLaunch = {
  command: "aicb",
  args: ["mcp"],
  env: { AICB_MCP_TOOLS: "lean,model-export" },
};

/** AICB's tool set for a provider like this one: export_model, refresh_session, server_info and close_session only. */
export const EXPORT_ONLY_TOOLS = "model-export-only";
/** The first AICB version that knows `EXPORT_ONLY_TOOLS`; an older one ignores it. */
export const MIN_EXPORT_ONLY_VERSION = "0.5.530.196";

/**
 * The sentence of AICB (since 0.5.530.199) that says how the export tools are switched on in an agent's AICB (way 1).
 * The provider switches them on itself (`DEFAULT_AICB_LAUNCH`, `EXPORT_ONLY_TOOLS`).
 */
export const UNLOCK_SENTENCE =
  "export_model and close_session are in the opt-in bundle 'model-export': restart aicb mcp with AICB_MCP_TOOLS=lean,model-export in its environment, or under an MCP profile that enables that bundle (aicb mcp --mcp-profile <profile-id>).";

/**
 * Silence this long ends the call. Every progress notification restarts the clock, so an analysis that keeps
 * reporting is never cut off, however long it takes.
 */
export const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60_000;

/** How long `aicb --version` may take before the provider goes on without knowing (measured: 0.3 s). */
export const VERSION_PROBE_MS = 5_000;
/** How long closing the sessions may hold up `close` (measured on AICB itself: 0.5 to 0.6 s). */
export const CLOSE_SESSIONS_MS = 3_000;

/**
 * `call-failed`: a runtime call answered with an error or with no answer it knows. `timeout`: it took longer than its
 * limit. `too-large`: its answer is larger than its limit, or the request is. `server-gone`: AICB's shared server ended
 * during the call (the mediator's exit code 2); a fresh provider may make it again.
 */
export type AicbErrorCode = "not-found" | "start-failed" | "too-old" | "no-tool" | "export-failed" | "cancelled" | "sdk-not-installed" | "config-failed" | "call-failed" | "timeout" | "too-large" | "server-gone";

export class AicbError extends Error {
  constructor(
    readonly code: AicbErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AicbError";
  }
}

export interface AicbProviderOptions {
  idleTimeoutMs?: number;
  /** Receives AICB's own stderr lines (its log), for diagnostics. */
  log?: (line: string) => void;
  /**
   * Ask `aicb --version` first and use AICB's own tool set for exports (`EXPORT_ONLY_TOOLS`) when it knows it. Default
   * true; only for a launch with the default tool set (a launch that names its own is left as it is).
   */
  exportOnly?: boolean;
  /**
   * With `exportOnly`: start an AICB that may know `LIVE_TOOL_SET` (0.5.530.217 on) with it, for the runtime calls.
   * Default true. Whether the calls are there is read from the tool list, not from the version.
   */
  live?: boolean;
}

/** The first AICB version that may know `LIVE_TOOL_SET`; an older one is not started with it (it would cost a start). */
export const MIN_LIVE_VERSION = "0.5.530.217";
/** From here a parameter list after a member name picks one overload. */
export const MIN_OVERLOAD_VERSION = "0.5.530.226";
/** From here a qualified type name beside a namesake answers that declaration alone. */
export const MIN_DECLARATION_VERSION = "0.5.530.227";

/** Limits of a runtime call. */
export interface LiveCallOptions {
  signal?: AbortSignal;
  /** Silence this long ends the call (a progress notification restarts the clock). */
  timeoutMs?: number;
  /** The call ends after this long, progress or not. */
  maxTotalMs?: number;
  /** An answer larger than this is refused (`too-large`); for `explainSymbol` it is cut. */
  maxBytes?: number;
}

export interface ExplainOptions extends LiveCallOptions {
  /** AICB's axes: callers, callees, implementations, tests, siblings, quality. Default: callers, implementations, tests. */
  include?: readonly string[];
  /** AICB's token budget (it floors it at 8,000). Default 8,000. */
  budget?: number;
}

export interface UsagesOptions extends LiveCallOptions {
  /** Users in test projects too (default true, as in AICB). */
  includeTests?: boolean;
}

export const EVALUATE_POLICIES = ["block_on_critical", "block_on_warning", "advisory"] as const;
export type EvaluatePolicy = (typeof EVALUATE_POLICIES)[number];

export interface EvaluateOptions extends LiveCallOptions {
  /** Default `block_on_critical`, as in AICB. */
  policy?: EvaluatePolicy;
  /** Compile the affected projects before and after too, where AICB can (`compilesChanges`). */
  compile?: boolean;
}

/** The parsed JSON answer of a runtime call, for the readers of core, with its time and size. */
export interface LiveAnswer {
  value: unknown;
  ms: number;
  bytes: number;
}

export interface DiagnosticsResult {
  answer: LiveDiagnosticsAnswer;
  /** What `refresh_session` said before (absent when it was not asked or could not say). */
  changed?: boolean;
  /** The revision AICB holds after the refresh: the one the next export writes. */
  revision?: string;
  ms: { refresh: number; diagnostics: number };
  bytes: number;
}

export interface ExplainResult {
  markdown: string;
  /** Bytes of AICB's answer (before a cut). */
  bytes: number;
  clipped: boolean;
  ms: number;
}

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

/** The parts every AICB with `export_model` knows; later parts (`notes`, `usage`) came with 0.5.530.156 and .157. */
export const BASIC_EXPORT_PARTS: readonly ExportPart[] = ["members", "memberEdges"];

/**
 * The AICB version that brought a part, for the parts after notes and usage: an older AICB is not asked for them (it
 * would refuse the call, which costs a round trip). A refusal is still handled for any part (`afterRefusal`).
 */
export const PART_SINCE: Readonly<Partial<Record<ExportPart, string>>> = {
  fingerprints: "0.5.530.204",
  references: "0.5.530.204",
  tests: "0.5.530.204",
  summaries: "0.5.530.209",
  semantics: "0.5.530.209",
  cycles: "0.5.530.211",
  returnsSemantic: "0.5.530.211",
  attributes: "0.5.530.211",
  testedBy: "0.5.530.211",
  refactorPriority: "0.5.530.212",
  diagnostics: "0.5.530.212",
  packageAudit: "0.5.530.212",
  effects: "0.5.530.215",
  lifecycle: "0.5.530.215",
  injection: "0.5.530.215",
  insights: "0.5.530.215",
  routes: "0.5.530.215",
  layerRules: "0.5.530.219",
  effectsVia: "0.5.530.221",
  memberEdgesCompact: MEMBER_EDGES_COMPACT_SINCE,
};

/** AICB's tool that writes a solution's configuration, the domain map among it (`domainRulesJson`, 0.5.530.210). */
export const CONFIG_TOOL = "apply_solution_config";
/** The first AICB version whose `apply_solution_config` takes `domainRulesJson`. */
export const MIN_DOMAIN_RULES_VERSION = "0.5.530.210";

/** What AICB answered after writing the domain map. */
export interface DomainRulesResult {
  /** Rules the map holds now (0: the map was removed). */
  domainRuleCount: number;
  /** The file AICB wrote: `<Solution>.aicb.json` beside the solution, to be committed with it. */
  sidecarPath?: string;
}

/** The first AICB version whose `apply_solution_config` takes `layerRulesJson`. */
export const MIN_LAYER_RULES_VERSION = "0.5.530.216";

/** The first AICB version that keeps a layer rule's `project`. */
export const MIN_LAYER_RULE_PROJECT_VERSION = "0.5.530.220";

/** The policy AICB keeps with the layer rules: `Advisory` (the default) or `Strict`. */
export const LAYERING_POLICIES = ["Advisory", "Strict"] as const;
export type LayeringPolicy = (typeof LAYERING_POLICIES)[number];

export interface LayerRulesOptions extends ExportOptions {
  /** Absent: the file's policy stays. */
  layeringPolicy?: LayeringPolicy;
}

/** What AICB answered after writing the layer rules. */
export interface LayerRulesResult {
  /** Rules the file holds now (0: removed). */
  layerRuleCount: number;
  /** The file AICB wrote: `<Solution>.aicb.json` beside the solution, to be committed with it. */
  sidecarPath?: string;
}

/** The layer rules of a solution's `.aicb.json` as the file holds them. */
export interface LayerRulesFile {
  /** Where the file is or would be. */
  path: string;
  exists: boolean;
  /** The `layerRules` entries as written (an empty list when the file or the key is absent). */
  rules: unknown[];
  /** The file's `layeringPolicy`, when it holds one. */
  layeringPolicy?: string;
}

/** The `.aicb.json` AICB writes beside a solution: its file name without `.sln`, `.slnx` or `.slnf`. */
export function sidecarPathOf(solution: string): string {
  return solution.replace(/\.sln[xf]?$/i, "") + ".aicb.json";
}

/**
 * Reads the layer rules of a solution's `.aicb.json`. A missing file has none. A file that cannot be read or is no
 * JSON object is refused (`config-failed`), as AICB refuses to rewrite it: a writer must not build on a guess.
 */
export function readLayerRulesFile(solution: string): LayerRulesFile {
  const path = sidecarPathOf(solution);
  if (!existsSync(path)) return { path, exists: false, rules: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
  } catch (e) {
    throw new AicbError("config-failed", `The solution's configuration ${path} cannot be read (${(e as Error).message}); fix or remove it before writing layer rules.`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new AicbError("config-failed", `The solution's configuration ${path} is no JSON object; fix or remove it before writing layer rules.`);
  const o = parsed as Record<string, unknown>;
  const out: LayerRulesFile = { path, exists: true, rules: Array.isArray(o.layerRules) ? [...o.layerRules] : [] };
  if (typeof o.layeringPolicy === "string" && o.layeringPolicy !== "") out.layeringPolicy = o.layeringPolicy;
  return out;
}

/** AICB refuses parts it does not know with this message, e.g. "Unknown include value(s): notes, usage. Known: ...". */
const UNKNOWN_PART = /unknown include value/i;
/** The parts named in that message, up to "Known" or the end of the sentence. */
const UNKNOWN_PARTS_LIST = /unknown include value\(?s?\)?:\s*([^.]*?)\s*(?:\.\s|\.$|Known|$)/i;

/** AICB's tool that brings the analysis of a session up to date with the sources. */
export const REFRESH_TOOL = "refresh_session";
/** AICB's tool that frees what a session holds (0.5.530.199). */
export const CLOSE_TOOL = "close_session";

/** A code AICB ends a message with, e.g. "... Code: sdk-not-installed." (null without one). */
export function aicbCodeOf(text: string): string | null {
  const m = /\bCode:\s*([a-z][a-z0-9-]*)\.?\s*$/i.exec(text.trim());
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * How a call names the solution: `sessionId` (AICB's schema since 0.5.530.176, which takes the old name too) or
 * `solution` (older AICB).
 */
export type SessionArgument = "sessionId" | "solution";

/**
 * An AICB that refuses the name of the solution argument: a missing, unknown or unexpected argument or parameter, or
 * one that names `sessionId`. Not a solution that cannot be found ("No solution file at …").
 */
const SESSION_REFUSED = /sessionId|(missing|required|unknown|unexpected|unrecognized)[^.]{0,40}\b(argument|parameter|property)|\b(argument|parameter|property)[^.]{0,40}\b(missing|required|unknown|unexpected|unrecognized)/i;

type ToolInfo = { name: string; inputSchema?: { properties?: Record<string, unknown> | undefined } };

/** The argument a tool of AICB names the solution with, as its schema in the tool list says; `sessionId` when it says neither. */
function sessionArgumentOf(tool: ToolInfo | undefined): SessionArgument {
  const props = tool?.inputSchema?.properties ?? {};
  return !("sessionId" in props) && "solution" in props ? "solution" : "sessionId";
}

/** What a provider keeps of its last export of a solution. */
interface LastExport {
  outputPath: string;
  /** Time of change and size of the file right after the export wrote it. */
  mtimeMs: number;
  size: number;
  /** The parts the call asked for, sorted. */
  parts: string;
  result: ExportModelResult;
}

/** What `refresh_session` said: whether something changed (null: it could not say) and the revision it holds now. */
interface RefreshAnswer {
  changed: boolean | null;
  revision?: string;
}

/** The variable that makes AICB write footprint lines (0.5.530.218). */
export const FOOTPRINT_DIR_VARIABLE = "AICB_FOOTPRINT_DIR";
/**
 * The variable that makes `aicb mcp` a mediator to AICB's shared server. An AICB that does not
 * know it ignores it; `--shared`, the same as an argument, would be refused by it, so the provider never adds that.
 */
export const SHARED_VARIABLE = "AICB_SHARED";
/** The exit code of AICB's mediator when its server ended (or could not be written to any more). */
export const SERVER_GONE_EXIT_CODE = 2;
const SERVER_INFO_TOOL = "server_info";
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
async function serverInfo(client: Client, tools: readonly ToolInfo[]): Promise<AicbServerInfo | null> {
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

export class AicbProvider implements ModelProvider {
  private ended = false;
  /** See `ProviderFootprints`; null without `AICB_FOOTPRINT_DIR` in the launch. */
  footprints: ProviderFootprints | null = null;
  /** See `ProviderProcess`. */
  processInfo: ProviderProcess = {};
  /** The exit code of the process started, once it ended on its own (null: ended by a signal or not known). */
  private exitCode: number | null = null;
  /** Parts AICB refused: later calls leave them out. */
  private readonly refused = new Set<string>();
  /** Set once AICB refused a part without naming which: later calls ask only for the basic parts. */
  private basicOnly = false;
  /** The last export per solution (path key): AICB holds its analysis, so the next one refreshes it first. */
  private readonly exports = new Map<string, LastExport>();
  /** The solutions as the calls named them, per key: what `close` closes. */
  private readonly solutions = new Map<string, string>();
  /** Solutions (path keys) whose domain map was written since their last export. */
  private readonly configured = new Set<string>();
  /** Solutions (path keys) whose session a runtime call refreshed since their last export. */
  private readonly refreshed = new Set<string>();
  /** Solutions (path keys) AICB holds an analysis of: an export that loaded, a refresh or a runtime call answered. */
  private readonly held = new Set<string>();
  /** The warm-ups under way, per path key. */
  private readonly warming = new Map<string, Promise<boolean>>();

  private constructor(
    private readonly client: Client,
    /** The version AICB reported, e.g. "0.5.530.155". */
    readonly version: string,
    private readonly idleTimeoutMs: number,
    private readonly tools: readonly ToolInfo[],
    /** The tool set AICB was started with (`AICB_MCP_TOOLS`), e.g. "model-export-only". */
    readonly toolSet: string | null,
    /**
     * How `export_model` and `refresh_session` name the solution (from their schemas). An AICB that refuses `sessionId`
     * is asked again once with `solution`, and from then on with it.
     */
    private exportArgument: SessionArgument = "sessionId",
    private refreshArgument: SessionArgument = "sessionId",
    /** The launch this AICB was started with: a helper for `apply_solution_config` starts like it, with the lean set. */
    private readonly launch: AicbLaunch | null = null,
    private readonly options: AicbProviderOptions = {},
  ) {
    // AICB may end on its own (a crash, out of memory). The connection then closes and every later call would fail
    // with "Not connected"; the flag lets the server start a fresh AICB instead.
    client.onclose = () => {
      const byItself = !this.ended;
      this.ended = true;
      if (byItself && this.serverGone) this.options.log?.(`AICB's shared server ended (the mediator's exit code ${SERVER_GONE_EXIT_CODE}); the next call starts AICB again`);
    };
  }

  get closed(): boolean {
    return this.ended;
  }

  /**
   * The provider ended because AICB's shared server ended: the mediator it started ended with exit code 2. Only when
   * shared mode was asked for: an AICB alone may end with 2 for reasons of its own.
   */
  get serverGone(): boolean {
    return this.ended && this.exitCode === SERVER_GONE_EXIT_CODE && (this.processInfo.shared === true || this.processInfo.sharedAsked === true);
  }

  /** Notes the exit code of the process started (the SDK's transport does not keep it). */
  private watchExit(transport: StdioClientTransport): void {
    // The transport's child process is not public; without it the exit code stays unknown (`serverGone` false).
    const child = (transport as unknown as { _process?: ChildProcess })._process;
    child?.once("exit", (code) => {
      this.exitCode = code;
    });
  }

  /** The last lines AICB wrote to stderr (`lastLines`): what it said before it ended. */
  private lastWords: () => string = () => "";

  /**
   * The error for a call that failed because the AICB process ended under it (a crash, out of memory, closed from
   * outside), or null when it still runs: said as that, with what AICB said last, instead of the transport's
   * "Connection closed". The code stays the call's own (`export-failed`, `call-failed`), so nothing is handled anew.
   */
  private endedError(code: AicbErrorCode, what: string, e: unknown): AicbError | null {
    // The SDK's ConnectionClosed (-32000); `ended` is set by the connection's close, which comes first.
    if (!this.ended && (e as { code?: unknown } | null)?.code !== -32000) return null;
    const exit = this.exitCode !== null && this.exitCode !== 0 ? ` (exit code ${this.exitCode})` : "";
    return new AicbError(code, `AICB ended during ${what}${exit}: its process stopped before it answered.${saidLast(this.lastWords())} The next analysis starts it again.`);
  }

  /** The error for a call that failed because AICB's shared server ended under it, or null. */
  private goneError(what: string): AicbError | null {
    return this.serverGone ? new AicbError("server-gone", `AICB's shared server ended during ${what}; it is started again with the next call.`) : null;
  }

  holds(solution: string): boolean {
    return this.held.has(solutionKey(solution));
  }

  /**
   * Loads the solution into AICB's session before anybody asks: after a restart whose export AICB answered without
   * loading (`loaded: false`), the first runtime call or the next export would pay for it (measured on AICB itself,
   * 5,277 types: 45 s, then about 2 GB held; find_usages after it 1.3 s instead of 46 s). `refresh_session` loads a
   * session AICB does not hold. AICB answers a call that comes meanwhile after it, without loading twice; it does not
   * stop the load when the call is cancelled, so there is no signal here.
   */
  warmUp(solution: string): Promise<boolean> {
    const key = solutionKey(solution);
    if (this.held.has(key)) return Promise.resolve(true);
    if (this.ended || !this.canRefresh) return Promise.resolve(false);
    const running = this.warming.get(key);
    if (running) return running;
    this.solutions.set(key, solution);
    const run = this.refresh(solution, {})
      .then((answer) => {
        // As after a runtime call: without a revision, a later "nothing changed" is no proof (`exportModel`).
        if (answer.changed !== false) this.refreshed.add(key);
        return this.held.has(key);
      })
      .catch(() => false)
      .finally(() => this.warming.delete(key));
    this.warming.set(key, run);
    return run;
  }

  private has(tool: string): boolean {
    return this.tools.some((t) => t.name === tool);
  }

  /** AICB lists `refresh_session` with this launch. */
  private get canRefresh(): boolean {
    return this.has(REFRESH_TOOL);
  }

  /** `export_model` takes `unlessRevision` (AICB 0.5.530.195). */
  private get canSkipByRevision(): boolean {
    const props = this.tools.find((t) => t.name === EXPORT_TOOL)?.inputSchema?.properties ?? {};
    return "unlessRevision" in props;
  }

  /**
   * The revision of the model file a call writes, when its head shows that a new export would write the same file: a
   * file of this solution by AICB, with the parts of the call (`source.parts`, as a set), the refactor limit the call
   * leaves at its default, a revision and the stamp of the build inputs (`source.buildInputs`). Only AICB 0.5.530.215
   * and later write `source.parts` and `buildInputs`, and only they decide on `unlessRevision` before loading; an AICB
   * of another version than the one that wrote the file is not asked. Undefined otherwise. Reads the head in pieces, never the file.
   */
  private revisionOfHead(call: ExportModelInput): string | undefined {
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
    if (s.providerVersion !== undefined && versionOf(s.providerVersion) !== versionOf(this.version)) return undefined;
    return s.revision;
  }

  /**
   * Starts AICB and checks that it can export: a version that knows `export_model`, and the tool in its list.
   * Throws an {@link AicbError} that names the next step when it cannot.
   *
   * With the default tool set, `aicb --version` is asked first: an AICB that knows `EXPORT_ONLY_TOOLS` is started with
   * it, one from 0.5.530.217 on with `LIVE_TOOL_SET` (the same tools plus the runtime calls; measured: the same start
   * time and memory). Should that AICB not list `export_model` all the same, it is started once more with the next set
   * (live, then export-only, then the default). Which runtime calls there are is read from the tool list
   * (`runtimeCalls`).
   */
  static async start(launch: AicbLaunch = DEFAULT_AICB_LAUNCH, options: AicbProviderOptions = {}): Promise<AicbProvider> {
    // On Windows the SDK's spawn (cross-spawn) runs .cmd shims through cmd.exe, and a missing program then surfaces
    // only as a closed connection. Looking it up first is what lets the error say "not found" and how to install it.
    const executable = findExecutable(launch.command);
    if (!executable) throw notFound(launch);
    // The launches to try, best first: the set with the runtime calls, the set for exports, the launch as given.
    const tries: AicbLaunch[] = [];
    if (options.exportOnly !== false && launch.env?.AICB_MCP_TOOLS === DEFAULT_AICB_LAUNCH.env!.AICB_MCP_TOOLS) {
      const version = await probeVersion(executable, launch.args, VERSION_PROBE_MS, launch.env);
      if (version !== null && isAtLeast(version, MIN_EXPORT_ONLY_VERSION)) {
        if (options.live !== false && isAtLeast(version, MIN_LIVE_VERSION)) tries.push({ ...launch, env: { ...launch.env, AICB_MCP_TOOLS: LIVE_TOOL_SET } });
        tries.push({ ...launch, env: { ...launch.env, AICB_MCP_TOOLS: EXPORT_ONLY_TOOLS } });
      }
    }
    tries.push(launch);
    for (let i = 0; ; i++) {
      const used = tries[i]!;
      try {
        return await AicbProvider.connect(used, options);
      } catch (e) {
        if (i === tries.length - 1 || !(e instanceof AicbError) || e.code !== "no-tool") throw e;
        options.log?.(`AICB lists no ${EXPORT_TOOL} with ${used.env?.AICB_MCP_TOOLS}; starting it with ${tries[i + 1]!.env?.AICB_MCP_TOOLS}`);
      }
    }
  }

  private static async connect(launch: AicbLaunch, options: AicbProviderOptions): Promise<AicbProvider> {
    const transport = new StdioClientTransport({
      command: launch.command,
      args: launch.args,
      env: { ...inheritedEnvironment(), ...launch.env },
      stderr: "pipe",
    });
    const lastWords = forwardLines(transport, options.log);
    const childOf = keepChild(transport);

    const client = new Client({ name: "codecivitas", version: "0.1.0" });
    try {
      await client.connect(transport);
    } catch (e) {
      // A mediator whose shared server ended while it started ends with exit code 2: that is `server-gone`, which the
      // next start heals, not a broken AICB (found with AICB 0.5.530.237, 2026-12-02).
      const code = asksShared({ ...process.env, ...launch.env }) ? await exitCodeOf(childOf()) : null;
      await client.close().catch(() => {});
      if (code === SERVER_GONE_EXIT_CODE) throw new AicbError("server-gone", "AICB's shared server ended while AICB started; it is started again with the next call.");
      throw startError(launch, e as Error & { code?: string }, lastWords());
    }

    try {
      const version = client.getServerVersion()?.version ?? "";
      if (!isAtLeast(version, MIN_AICB_VERSION)) {
        throw new AicbError(
          "too-old",
          `AICB ${version || "(unknown version)"} cannot export the model: ${EXPORT_TOOL} needs ${MIN_AICB_VERSION} or later. `
            + "Update it with: dotnet tool update -g aicb-roslyn-mcp",
        );
      }
      const { tools } = await client.listTools();
      if (!tools.some((t) => t.name === EXPORT_TOOL)) {
        throw new AicbError(
          "no-tool",
          `AICB ${version} does not offer ${EXPORT_TOOL} with this launch. It is switched on through the environment `
            + `variable AICB_MCP_TOOLS=${DEFAULT_AICB_LAUNCH.env!.AICB_MCP_TOOLS}; check that the launch passes it.`,
        );
      }
      const toolList = tools as ToolInfo[];
      const provider = new AicbProvider(
        client,
        version,
        options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
        toolList,
        launch.env?.AICB_MCP_TOOLS ?? null,
        sessionArgumentOf(toolList.find((t) => t.name === EXPORT_TOOL)),
        sessionArgumentOf(toolList.find((t) => t.name === REFRESH_TOOL)),
        launch,
        options,
      );
      provider.watchExit(transport);
      provider.lastWords = lastWords;
      // `server_info` once: the shared mode and the own footprint track.
      const sharedAsked = asksShared({ ...process.env, ...launch.env });
      const info = await serverInfo(client, toolList);
      provider.processInfo = processOf(info, transport.pid, sharedAsked);
      if (sharedAsked && provider.processInfo.shared !== true) options.log?.(`${SHARED_VARIABLE} is set, but this AICB works alone (it does not say shared in ${SERVER_INFO_TOOL})`);
      if (launch.env?.[FOOTPRINT_DIR_VARIABLE] !== undefined) {
        // Asked for and not denied: the process ID may be the mediator's while the server writes the files.
        provider.footprints = footprintsOf(info, transport.pid, provider.processInfo.shared === true || (sharedAsked && info?.shared !== false));
      }
      return provider;
    } catch (e) {
      await client.close().catch(() => {});
      throw e;
    }
  }

  /**
   * Calls `export_model`. An AICB older than the parts asked for refuses the call; it is then repeated once without the
   * parts it named (or with the basic parts alone, when it named none), and later calls of this provider leave those
   * out. Whether the analyses arrived shows in the model (`analyses`), not in the version number.
   *
   * From the second export of a solution on, AICB's analysis is refreshed first (`refresh_session`). The file is not
   * written again (the result says `unchanged`) when the file of the last export is still as that export left it, with
   * the same parts, and AICB holds the revision of that file: by the revision `refresh_session` answers, by
   * `unlessRevision`, or (an older AICB that answers no revision) because it says nothing changed. A refresh that fails
   * is no failure of the export (the export runs, as it did before there was a refresh).
   */
  async exportModel(input: ExportModelInput, options: ExportOptions = {}): Promise<ProviderExportResult> {
    const key = solutionKey(input.solution);
    this.solutions.set(key, input.solution);
    const last = this.exports.get(key);
    // The domain map was written since (`applyDomainRules`): the analysis AICB holds is older than its files.
    const configured = this.configured.has(key);
    let call = this.withKnownParts(input);
    const same = !configured && !!last && last.outputPath === input.outputPath && last.parts === partsKey(call.include) && sameFile(last);
    if ((last || configured) && this.canRefresh) {
      const answer = await this.refresh(input.solution, options);
      if (answer.changed === false && same) {
        // Without a revision, "nothing changed" is no proof once a runtime call refreshed the session since.
        if (answer.revision === undefined ? !this.refreshed.has(key) : answer.revision === last.result.revision) return { ...last.result, unchanged: true };
      }
    }
    // The first export of a solution in this process (a restart of CodeCivitas): the revision of the file already there,
    // when its head shows it holds these parts (`revisionOfHead`). AICB 0.5.530.215 then answers before loading.
    const fromHead = !last && !configured && this.canSkipByRevision;
    const unlessRevisionOf = (c: ExportModelInput): string | undefined => {
      if (same && last!.result.revision && this.canSkipByRevision) return last!.result.revision;
      return fromHead ? this.revisionOfHead(c) : undefined;
    };
    let unlessRevision = unlessRevisionOf(call);
    let result: ExportModelResult & { unchanged?: unknown };
    for (;;) {
      try {
        result = await this.callExport(call, options, unlessRevision);
        break;
      } catch (e) {
        if (!(e instanceof AicbError) || e.code !== "export-failed") throw e;
        // An older AICB that wants the solution as `solution`: asked again once, and so from now on.
        if (this.exportArgument === "sessionId" && SESSION_REFUSED.test(e.message)) {
          this.exportArgument = "solution";
          continue;
        }
        const next = this.afterRefusal(call, e.message);
        if (!next) throw e;
        call = next;
        // Other parts now: the file's head must show these.
        unlessRevision = unlessRevisionOf(call);
      }
    }
    const { unchanged, ...answer } = result;
    const summary = answer as ExportModelResult;
    // AICB wrote nothing: the file of the last export holds this revision with these parts.
    if (unchanged === true && same) return { ...summary, unchanged: true };
    // AICB wrote nothing, after a restart: the file already there holds this revision with these parts (its head said
    // so). The next export of this process refreshes first, as after any export.
    if (unchanged === true && fromHead && unlessRevision !== undefined) {
      const stamp = fileStamp(input.outputPath);
      if (stamp) this.exports.set(key, { outputPath: input.outputPath, ...stamp, parts: partsKey(call.include), result: summary });
      this.options.log?.(`${input.outputPath} is current (revision ${unlessRevision}${summary.loaded === false ? ", decided before loading the solution" : ""})`);
      return { ...summary, unchanged: true };
    }
    const written = fileStamp(input.outputPath);
    if (written) this.exports.set(key, { outputPath: input.outputPath, ...written, parts: partsKey(call.include), result: summary });
    else this.exports.delete(key);
    this.configured.delete(key);
    this.refreshed.delete(key);
    return summary;
  }

  /**
   * Writes the domain map of a solution through `apply_solution_config` with `domainRulesJson` alone (no `dbPath`, so
   * AICB writes the `.aicb.json` beside the solution and no database). From 0.5.530.213 AICB lists that tool in its own
   * set for exports (`EXPORT_ONLY_TOOLS`) too and writes the map without loading the solution (0.3 s): the provider's own
   * AICB makes the call. AICB 0.5.530.210 to .212 list it only with the lean tool set; an AICB started with the set for
   * exports then starts a second AICB with the lean set for the call and ends it after. That one analyses the solution
   * first (measured on a small solution of 25 types: 8 s; a large one takes as long as its first export).
   *
   * The map is part of the files AICB hashes, so the next export of the solution refreshes the analysis first and
   * writes the file again, with a new revision and the domains.
   */
  async applyDomainRules(solution: string, rulesJson: string, options: ExportOptions = {}): Promise<DomainRulesResult> {
    if (!isAtLeast(this.version, MIN_DOMAIN_RULES_VERSION)) {
      throw new AicbError("too-old", `AICB ${this.version} cannot write a domain map: ${CONFIG_TOOL} takes domainRulesJson from ${MIN_DOMAIN_RULES_VERSION} on. Update it with: dotnet tool update -g aicb-roslyn-mcp`);
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rulesJson);
    } catch {
      // Answered below.
    }
    if (!Array.isArray(parsed)) throw new AicbError("config-failed", "The domain map is no JSON array.");
    const key = solutionKey(solution);
    let result: DomainRulesResult;
    const empty = parsed.length === 0;
    if (this.has(CONFIG_TOOL)) result = await configCall(this.client, solution, rulesJson, this.idleTimeoutMs, options, empty);
    else {
      if (!this.launch) throw new AicbError("no-tool", `AICB ${this.version} does not offer ${CONFIG_TOOL} with this launch.`);
      result = await AicbProvider.withLeanAicb(this.launch, this.options, (client) => configCall(client, solution, rulesJson, this.idleTimeoutMs, options, empty));
    }
    this.configured.add(key);
    return result;
  }

  /**
   * Writes the layer rules of a solution through `apply_solution_config` with `layerRulesJson` alone (AICB 0.5.530.216;
   * `layeringPolicy` when given). AICB writes only the `.aicb.json` beside the solution, no database, and loads
   * nothing; it refuses an entry without pattern or layer or with another matchType, naming its index, and then
   * writes nothing. Checked first: the version, then that the tool takes `layerRulesJson` (an AICB built otherwise
   * may lack it), then that the rules are a JSON array. Like the domain map, the next export refreshes first.
   */
  async applyLayerRules(solution: string, rulesJson: string, options: LayerRulesOptions = {}): Promise<LayerRulesResult> {
    if (!isAtLeast(this.version, MIN_LAYER_RULES_VERSION)) {
      throw new AicbError("too-old", `AICB ${this.version} cannot write layer rules: ${CONFIG_TOOL} takes layerRulesJson from ${MIN_LAYER_RULES_VERSION} on. Update it with: dotnet tool update -g aicb-roslyn-mcp`);
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rulesJson);
    } catch {
      // Answered below.
    }
    if (!Array.isArray(parsed)) throw new AicbError("config-failed", "The layer rules are no JSON array.");
    // An older AICB would drop `project` and write a rule for every project: refused instead.
    if (!this.ruleProjects && parsed.some((r) => typeof r === "object" && r !== null && "project" in r)) {
      throw new AicbError("too-old", `AICB ${this.version} cannot limit a layer rule to a project (from ${MIN_LAYER_RULE_PROJECT_VERSION} on). Update it with: dotnet tool update -g aicb-roslyn-mcp`);
    }
    if (options.layeringPolicy !== undefined && !(LAYERING_POLICIES as readonly string[]).includes(options.layeringPolicy)) {
      throw new AicbError("config-failed", `The layering policy must be ${LAYERING_POLICIES.join(" or ")}.`);
    }
    const args: Record<string, unknown> = { sessionId: solution, layerRulesJson: rulesJson, ...(options.layeringPolicy ? { layeringPolicy: options.layeringPolicy } : {}) };
    const call = (client: Client, tools: readonly ToolInfo[]) => {
      const props = tools.find((t) => t.name === CONFIG_TOOL)?.inputSchema?.properties ?? {};
      if (!("layerRulesJson" in props)) throw new AicbError("too-old", `AICB ${this.version} offers ${CONFIG_TOOL} without layerRulesJson: it cannot write layer rules. Update it with: dotnet tool update -g aicb-roslyn-mcp`);
      return configCallWith(client, args, this.idleTimeoutMs, options, "layer rules", (answer) => {
        if (typeof answer.layerRuleCount !== "number") throw new AicbError("config-failed", `${CONFIG_TOOL} did not say how many layer rules the file holds: this AICB does not know layerRulesJson.`);
        return { layerRuleCount: answer.layerRuleCount, ...(typeof answer.sidecarPath === "string" && answer.sidecarPath !== "" ? { sidecarPath: answer.sidecarPath } : {}) };
      });
    };
    let result: LayerRulesResult;
    if (this.has(CONFIG_TOOL)) result = await call(this.client, this.tools);
    else {
      if (!this.launch) throw new AicbError("no-tool", `AICB ${this.version} does not offer ${CONFIG_TOOL} with this launch.`);
      result = await AicbProvider.withLeanAicb(this.launch, this.options, call);
    }
    this.configured.add(solutionKey(solution));
    return result;
  }

  /** This AICB keeps a layer rule's `project` (core `layerRulesFor`, `projectRules`). */
  get ruleProjects(): boolean {
    return isAtLeast(this.version, MIN_LAYER_RULE_PROJECT_VERSION);
  }

  /** The layer rules of the solution's `.aicb.json` as written (`readLayerRulesFile`). */
  async readLayerRules(solution: string): Promise<LayerRulesFile> {
    return readLayerRulesFile(solution);
  }

  /** Starts an AICB with the lean tool set, runs one job with it and ends it. */
  private static async withLeanAicb<T>(launch: AicbLaunch, options: AicbProviderOptions, job: (client: Client, tools: readonly ToolInfo[]) => Promise<T>): Promise<T> {
    const lean: AicbLaunch = { ...launch, env: { ...launch.env, AICB_MCP_TOOLS: DEFAULT_AICB_LAUNCH.env!.AICB_MCP_TOOLS! } };
    const transport = new StdioClientTransport({ command: lean.command, args: lean.args, env: { ...inheritedEnvironment(), ...lean.env }, stderr: "pipe" });
    forwardLines(transport, options.log);
    const client = new Client({ name: "codecivitas", version: "0.1.0" });
    try {
      await client.connect(transport);
    } catch (e) {
      await client.close().catch(() => {});
      throw startError(lean, e as Error & { code?: string });
    }
    try {
      const { tools } = await client.listTools();
      if (!tools.some((t) => t.name === CONFIG_TOOL)) throw new AicbError("no-tool", `AICB does not offer ${CONFIG_TOOL} with the tool set ${lean.env!.AICB_MCP_TOOLS}.`);
      return await job(client, tools);
    } finally {
      await client.close().catch(() => {});
    }
  }

  /** This AICB is asked for the compact form of the relations between members (`MEMBER_EDGES_COMPACT_SINCE`). */
  get compactsMemberEdges(): boolean {
    return !this.basicOnly && !this.refused.has("memberEdgesCompact") && isAtLeast(this.version, MEMBER_EDGES_COMPACT_SINCE);
  }

  /**
   * The call with the relations between members in the form this AICB is asked for (`relationsAs`), without the parts
   * AICB refused before, and without those newer than its version (`PART_SINCE`).
   */
  private withKnownParts(input: ExportModelInput): ExportModelInput {
    if (!input.include) return input;
    const formed = relationsAs(input.include, this.compactsMemberEdges);
    const since = (p: ExportPart) => PART_SINCE[p] === undefined || isAtLeast(this.version, PART_SINCE[p]!);
    const include = formed.filter((p) => (this.basicOnly ? BASIC_EXPORT_PARTS.includes(p) : !this.refused.has(p) && since(p)));
    return include.length === input.include.length && include.every((p, i) => p === input.include![i]) ? input : { ...input, include };
  }

  /**
   * The call to make after AICB refused parts, or null when there is nothing left to leave out: without the parts the
   * message names, else with the basic parts alone.
   */
  private afterRefusal(call: ExportModelInput, message: string): ExportModelInput | null {
    const extra = call.include?.filter((p) => !BASIC_EXPORT_PARTS.includes(p)) ?? [];
    if (!UNKNOWN_PART.test(message) || extra.length === 0) return null;
    const named = (UNKNOWN_PARTS_LIST.exec(message)?.[1] ?? "")
      .split(/[,\s]+/)
      .map((p) => p.replace(/['"`]/g, ""))
      .filter((p) => extra.includes(p as ExportPart));
    if (named.length > 0) {
      for (const p of named) this.refused.add(p);
      // A refused compact form is asked for in the long one: the relations are not given up with it.
      const formed = this.refused.has("memberEdgesCompact") ? relationsAs(call.include!, false) : call.include!;
      return { ...call, include: formed.filter((p) => !this.refused.has(p)) };
    }
    this.basicOnly = true;
    return { ...call, include: relationsAs(call.include!, false).filter((p) => BASIC_EXPORT_PARTS.includes(p)) };
  }

  /**
   * Brings AICB's analysis of a solution up to date: whether something changed (null when it could not say: the call
   * failed or its answer is not one it knows) and the revision it holds, when it names one.
   */
  private async refresh(solution: string, options: ExportOptions): Promise<RefreshAnswer> {
    const first = await this.refreshCall(solution, options);
    // An older AICB that wants the solution as `solution`: asked again once, and so from now on.
    if (first.refused && this.refreshArgument === "sessionId") {
      this.refreshArgument = "solution";
      return (await this.refreshCall(solution, options)).answer;
    }
    return first.answer;
  }

  /** One call of `refresh_session`; `refused`: AICB refused the name of the solution argument. */
  private async refreshCall(solution: string, options: ExportOptions): Promise<{ answer: RefreshAnswer; refused: boolean }> {
    const { onProgress, signal } = options;
    const unknown = (refused: boolean) => ({ answer: { changed: null }, refused });
    let result;
    try {
      result = await this.client.callTool({ name: REFRESH_TOOL, arguments: { [this.refreshArgument]: solution } }, undefined, {
        onprogress: (p) => onProgress?.({ progress: p.progress, ...(p.total !== undefined ? { total: p.total } : {}), ...(p.message ? { message: p.message } : {}) }),
        ...(signal ? { signal } : {}),
        timeout: this.idleTimeoutMs,
        resetTimeoutOnProgress: true,
      });
    } catch (e) {
      if (signal?.aborted) throw new AicbError("cancelled", "The export was cancelled.");
      // The server is gone: the export after it would fail the same way, as `server-gone`.
      const gone = this.goneError("the refresh");
      if (gone) throw gone;
      return unknown(SESSION_REFUSED.test((e as Error).message));
    }
    const text = ((result.content ?? []) as { type: string; text?: string }[]).find((c) => c.type === "text" && typeof c.text === "string")?.text ?? "";
    if (result.isError) return unknown(SESSION_REFUSED.test(text));
    this.held.add(solutionKey(solution));
    try {
      const answer = JSON.parse(text) as { changed?: unknown; revision?: unknown };
      const out: RefreshAnswer = { changed: typeof answer.changed === "boolean" ? answer.changed : null };
      if (typeof answer.revision === "string" && answer.revision !== "") out.revision = answer.revision;
      return { answer: out, refused: false };
    } catch {
      return unknown(false);
    }
  }

  private async callExport(input: ExportModelInput, options: ExportOptions, unlessRevision?: string): Promise<ExportModelResult & { unchanged?: unknown }> {
    const { onProgress, signal } = options;
    const { solution, ...rest } = input;
    // AICB's schema names the solution `sessionId`; an older AICB `solution` (`exportArgument`).
    const args: Record<string, unknown> = { [this.exportArgument]: solution, ...rest };
    if (unlessRevision !== undefined) args.unlessRevision = unlessRevision;
    let result;
    try {
      result = await this.client.callTool({ name: EXPORT_TOOL, arguments: args }, undefined, {
        // A progress callback is what makes the SDK send a progress token; without one AICB analyses in silence
        // and the idle timeout below would end a long first analysis.
        onprogress: (p) => onProgress?.({ progress: p.progress, ...(p.total !== undefined ? { total: p.total } : {}), ...(p.message ? { message: p.message } : {}) }),
        ...(signal ? { signal } : {}),
        timeout: this.idleTimeoutMs,
        resetTimeoutOnProgress: true,
      });
    } catch (e) {
      if (signal?.aborted) throw new AicbError("cancelled", "The export was cancelled.");
      throw this.goneError("the analysis") ?? this.endedError("export-failed", "the analysis", e) ?? new AicbError("export-failed", `${EXPORT_TOOL} failed: ${(e as Error).message}`);
    }

    const texts = ((result.content ?? []) as { type: string; text?: string }[])
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text!);
    if (result.isError) throw exportError(texts.join(" ") || `${EXPORT_TOOL} failed without a message.`);
    if (texts.length === 0) throw new AicbError("export-failed", `${EXPORT_TOOL} returned no text.`);
    try {
      const parsed = parseExportResult(texts[0]!) as ExportModelResult & { unchanged?: unknown };
      // `loaded: false` (AICB 0.5.530.215): decided from the file's head, nothing is held for the solution.
      if (parsed.loaded !== false) this.held.add(solutionKey(solution));
      return parsed;
    } catch (e) {
      throw new AicbError("export-failed", (e as Error).message);
    }
  }

  // --- runtime calls -------------------------------------------------------------------------------------------------

  /** The runtime calls this AICB lists with its launch. */
  get runtimeCalls(): readonly LiveTool[] {
    return LIVE_TOOLS.filter((t) => this.has(t));
  }

  /** `evaluate_change_set` takes `compile` (AICB 0.5.530.225), as its schema in the tool list says. */
  /** A parameter list picks one overload (`find_usages`, `review_context`; AICB 0.5.530.226). */
  get selectsOverloads(): boolean {
    return isAtLeast(this.version, MIN_OVERLOAD_VERSION);
  }

  /** A qualified type name beside a namesake answers that declaration alone (AICB 0.5.530.227). */
  get selectsDeclarations(): boolean {
    return isAtLeast(this.version, MIN_DECLARATION_VERSION);
  }

  get compilesChanges(): boolean {
    return EVALUATE_COMPILE_ARGUMENT in (this.tools.find((t) => t.name === EVALUATE_TOOL)?.inputSchema?.properties ?? {});
  }

  /** Throws a sentence that names the next step when AICB does not list the tool. */
  private requireTool(tool: LiveTool, what: string): void {
    if (this.ended) throw new AicbError("start-failed", `AICB has ended; ${what} needs a running AICB.`);
    if (this.has(tool)) return;
    const since = tool === USAGES_TOOL ? "0.5.530.218" : MIN_LIVE_VERSION;
    if (!isAtLeast(this.version, since)) {
      throw new AicbError("too-old", `AICB ${this.version} cannot ${what}: ${tool} comes to this provider with AICB ${since} (tool set ${LIVE_TOOL_SET}). Update it with: dotnet tool update -g aicb-roslyn-mcp`);
    }
    throw new AicbError("no-tool", `AICB ${this.version} does not offer ${tool} with this launch (tool set ${this.toolSet ?? "default"}); it comes with the tool set ${LIVE_TOOL_SET}.`);
  }

  /** One runtime call: its text, time and size, or an error that says which limit it hit. */
  private async liveCall(tool: LiveTool, args: Record<string, unknown>, options: LiveCallOptions, limits: { timeoutMs: number; maxBytes: number }, what: string): Promise<{ text: string; ms: number; bytes: number }> {
    const timeoutMs = options.timeoutMs ?? limits.timeoutMs;
    const started = Date.now();
    let result;
    try {
      result = await this.client.callTool({ name: tool, arguments: args }, undefined, {
        onprogress: () => {},
        ...(options.signal ? { signal: options.signal } : {}),
        timeout: timeoutMs,
        resetTimeoutOnProgress: true,
        maxTotalTimeout: options.maxTotalMs ?? LIVE_MAX_TOTAL_MS,
      });
    } catch (e) {
      if (options.signal?.aborted) throw new AicbError("cancelled", `${what} was cancelled.`);
      const doing = what.charAt(0).toLowerCase() + what.slice(1);
      const gone = this.goneError(doing) ?? this.endedError("call-failed", doing, e);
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
    if (typeof args.sessionId === "string") this.held.add(solutionKey(args.sessionId));
    if (bytes > maxBytes && tool !== EXPLAIN_TOOL) throw new AicbError("too-large", `${tool} answered ${bytes} bytes, more than the limit of ${maxBytes}.`);
    return { text, ms, bytes };
  }

  private async liveJson(tool: LiveTool, args: Record<string, unknown>, options: LiveCallOptions, limits: { timeoutMs: number; maxBytes: number }, what: string): Promise<LiveAnswer> {
    const { text, ms, bytes } = await this.liveCall(tool, args, options, limits, what);
    try {
      return { value: JSON.parse(text) as unknown, ms, bytes };
    } catch {
      throw new AicbError("call-failed", `${tool} did not answer with JSON: ${text.slice(0, 200)}`);
    }
  }

  /**
   * After a save, `refresh_session` (AICB re-analyses what changed, incrementally) and then `get_diagnostics` with
   * the floor `warning` (errors and warnings listed, at most 200; the counts cover all). No export: measured on AICB
   * itself 6.5 s for the first compile, 0.6 s after; on ColorMixer 0.2 s for a refresh after one file and 0.01 s for the
   * diagnostics. A refresh that fails does not stop the diagnostics (they then say `stale` when AICB knows it).
   */
  async diagnostics(solution: string, options: LiveCallOptions = {}): Promise<DiagnosticsResult> {
    this.requireTool(DIAGNOSTICS_TOOL, "compile the solution in memory");
    const t0 = Date.now();
    const answer = this.canRefresh ? await this.refresh(solution, { ...(options.signal ? { signal: options.signal } : {}) }) : { changed: null };
    const refreshMs = Date.now() - t0;
    if (answer.changed !== false) this.refreshed.add(solutionKey(solution));
    const r = await this.liveJson(DIAGNOSTICS_TOOL, { sessionId: solution, severityFloor: "warning" }, options, LIVE_LIMITS.diagnostics, "Compiling the solution in memory");
    const read = readDiagnosticsAnswer(r.value);
    if (!read) throw new AicbError("call-failed", `${DIAGNOSTICS_TOOL} answered without errorCount and warningCount.`);
    return {
      answer: read,
      ...(answer.changed !== null ? { changed: answer.changed } : {}),
      ...(answer.revision ? { revision: answer.revision } : {}),
      ms: { refresh: refreshMs, diagnostics: r.ms },
      bytes: r.bytes,
    };
  }

  /** `explain_symbol` as Markdown, at most `maxBytes` (256 KB) and cut at a line end above that. Only to show. */
  async explainSymbol(solution: string, symbol: string, options: ExplainOptions = {}): Promise<ExplainResult> {
    this.requireTool(EXPLAIN_TOOL, "explain a symbol");
    const name = checkName(symbol);
    const include = [...(options.include ?? ["callers", "implementations", "tests"])];
    const budget = Math.max(EXPLAIN_BUDGET_MIN, Math.round(options.budget ?? EXPLAIN_BUDGET_MIN));
    const r = await this.liveCall(EXPLAIN_TOOL, { sessionId: solution, symbol: name, include, budget }, options, LIVE_LIMITS.explain, `Explaining ${name}`);
    const cut = clipText(r.text, options.maxBytes ?? LIVE_LIMITS.explain.maxBytes);
    return { markdown: cut.text, bytes: r.bytes, clipped: cut.clipped, ms: r.ms };
  }

  /**
   * `review_context` for up to `REVIEW_SYMBOLS_MAX` names (each once). The answer is ordered by name, not by the
   * request; core `readReviewAnswer` lays it onto the model (AICB 0.5.530.218 names the IDs, an older one does not).
   */
  async reviewContext(solution: string, symbols: readonly string[], options: LiveCallOptions = {}): Promise<LiveAnswer> {
    this.requireTool(REVIEW_TOOL, "assemble review context");
    const names = [...new Set(symbols.map(checkName))];
    if (names.length === 0) throw new AicbError("call-failed", "review_context needs at least one name.");
    if (names.length > REVIEW_SYMBOLS_MAX) throw new AicbError("too-large", `review_context takes at most ${REVIEW_SYMBOLS_MAX} names at a time, not ${names.length}.`);
    const r = await this.liveJson(REVIEW_TOOL, { sessionId: solution, symbols: names }, options, LIVE_LIMITS.review, "Assembling review context");
    if (!Array.isArray(r.value)) throw new AicbError("call-failed", `${REVIEW_TOOL} did not answer with a list.`);
    return r;
  }

  /** `find_usages` of one name (AICB 0.5.530.218, at most 100 users); core `readUsagesAnswer` lays it onto the model. */
  async findUsages(solution: string, symbol: string, options: UsagesOptions = {}): Promise<LiveAnswer> {
    this.requireTool(USAGES_TOOL, "list the users of a symbol");
    const name = checkName(symbol);
    const r = await this.liveJson(USAGES_TOOL, { sessionId: solution, symbol: name, ...(options.includeTests === false ? { includeTests: false } : {}) }, options, LIVE_LIMITS.usages, `Listing the users of ${name}`);
    if (typeof r.value !== "object" || r.value === null || Array.isArray(r.value)) throw new AicbError("call-failed", `${USAGES_TOOL} did not answer with a JSON object.`);
    return r;
  }

  /**
   * `evaluate_change_set` (an in-memory overlay; AICB writes nothing). Only on request: measured 25 to 45 s on AICB
   * itself, 0.1 to 0.4 s on ColorMixer. Cancelling ends the call here (`signal`); AICB may finish its re-analysis.
   */
  async evaluateChangeSet(solution: string, changes: readonly FileChange[], options: EvaluateOptions = {}): Promise<LiveAnswer> {
    const compile = options.compile === true && this.compilesChanges;
    this.requireTool(EVALUATE_TOOL, "evaluate a change set");
    if (changes.length === 0) throw new AicbError("call-failed", "evaluate_change_set needs at least one change.");
    const size = changes.reduce((n, c) => n + c.filePath.length + ("oldText" in c ? c.oldText.length + c.newText.length : "newContent" in c ? c.newContent.length : 0), 0);
    if (size > CHANGE_SET_BYTES_MAX) throw new AicbError("too-large", `The change set holds ${size} characters, more than ${CHANGE_SET_BYTES_MAX}.`);
    if (options.policy !== undefined && !(EVALUATE_POLICIES as readonly string[]).includes(options.policy)) throw new AicbError("call-failed", `The policy must be one of ${EVALUATE_POLICIES.join(", ")}.`);
    const r = await this.liveJson(EVALUATE_TOOL, { sessionId: solution, changes: changes.map((c) => ({ ...c })), ...(options.policy ? { policy: options.policy } : {}), ...(compile ? { [EVALUATE_COMPILE_ARGUMENT]: true } : {}) }, options, LIVE_LIMITS.evaluate, "Evaluating the change set");
    if (typeof r.value !== "object" || r.value === null || typeof (r.value as { result?: unknown }).result !== "string") throw new AicbError("call-failed", `${EVALUATE_TOOL} answered without a result.`);
    return r;
  }

  /**
   * Calls `close_session` for a solution, when AICB offers it, and forgets its last export (the next one analyses it
   * anew). Never fails: a session AICB does not hold, or an AICB without the tool, is nothing to free.
   *
   * In AICB's shared mode only this connection's use ends: `otherConnections` says how many other
   * clients still use the solution, and the log says that AICB keeps it loaded for them instead of that it was freed.
   */
  async closeSession(solution: string, timeoutMs: number = 10_000): Promise<SessionClosed> {
    const key = solutionKey(solution);
    this.exports.delete(key);
    this.solutions.delete(key);
    // A warm-up still loads: AICB would hold the analysis after a close that came first. Closed after it instead,
    // unless the solution was opened again meanwhile.
    const warm = this.warming.get(key);
    if (warm) {
      await warm;
      if (this.solutions.has(key)) return {};
    }
    this.held.delete(key);
    if (this.ended || !this.has(CLOSE_TOOL)) return {};
    let result;
    try {
      result = await this.client.callTool({ name: CLOSE_TOOL, arguments: { sessionId: solution } }, undefined, { timeout: timeoutMs });
    } catch {
      // Nothing to free, or AICB is gone: either way nothing is held for it.
      return {};
    }
    const out = closeAnswerOf(result as { structuredContent?: unknown; content?: unknown; isError?: unknown });
    const name = solution.replace(/^.*[\\/]/, "");
    if (out.otherConnections !== undefined && out.otherConnections > 0) {
      this.options.log?.(`closed ${name} for CodeCivitas; AICB keeps it loaded for ${out.otherConnections === 1 ? "1 other client" : `${out.otherConnections} other clients`} of its shared server`);
    } else if (this.processInfo.shared) this.options.log?.(`closed ${name}; no other client of AICB's shared server uses it`);
    return out;
  }

  /**
   * Ends the AICB process, after closing the sessions of the solutions it exported (at most `CLOSE_SESSIONS_MS`). In
   * AICB's shared mode that process is the mediator: the server stays for its other clients.
   */
  async close(): Promise<void> {
    if (!this.ended && this.has(CLOSE_TOOL) && this.solutions.size > 0) {
      const all = Promise.all([...this.solutions.values()].map((s) => this.closeSession(s, CLOSE_SESSIONS_MS)));
      await Promise.race([all, new Promise((r) => setTimeout(r, CLOSE_SESSIONS_MS).unref?.())]);
    }
    this.ended = true;
    await this.client.close().catch(() => {});
  }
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

/**
 * One call of `apply_solution_config` with the domain map alone; its answer, or an error that names AICB's message.
 * `empty`: the call removes the map (`[]`). AICB then answers no `domainRuleCount` when there was nothing to remove (no
 * `.aicb.json`, or one without a map; it writes nothing and says so in `warnings`, seen with AICB 0.5.530.242): the map
 * holds no rule, which is what was asked for.
 */
async function configCall(client: Client, solution: string, rulesJson: string, timeoutMs: number, options: ExportOptions, empty = false): Promise<DomainRulesResult> {
  return configCallWith(client, { sessionId: solution, domainRulesJson: rulesJson }, timeoutMs, options, "domain map", (answer) => {
    if (typeof answer.domainRuleCount !== "number" && empty && typeof answer.layerRuleCount === "number") return { domainRuleCount: 0 };
    if (typeof answer.domainRuleCount !== "number") throw new AicbError("config-failed", `${CONFIG_TOOL} did not say how many rules the map holds: this AICB does not know domainRulesJson.`);
    return { domainRuleCount: answer.domainRuleCount, ...(typeof answer.sidecarPath === "string" && answer.sidecarPath !== "" ? { sidecarPath: answer.sidecarPath } : {}) };
  });
}

/** One call of `apply_solution_config` with `args`; `read` turns its JSON answer into the result. */
async function configCallWith<T>(client: Client, args: Record<string, unknown>, timeoutMs: number, options: ExportOptions, what: string, read: (answer: Record<string, unknown>) => T): Promise<T> {
  const { onProgress, signal } = options;
  let result;
  try {
    result = await client.callTool({ name: CONFIG_TOOL, arguments: args }, undefined, {
      onprogress: (p) => onProgress?.({ progress: p.progress, ...(p.total !== undefined ? { total: p.total } : {}), ...(p.message ? { message: p.message } : {}) }),
      ...(signal ? { signal } : {}),
      timeout: timeoutMs,
      resetTimeoutOnProgress: true,
    });
  } catch (e) {
    if (signal?.aborted) throw new AicbError("cancelled", `Writing the ${what} was cancelled.`);
    throw new AicbError("config-failed", `${CONFIG_TOOL} failed: ${(e as Error).message}`);
  }
  const text = ((result.content ?? []) as { type: string; text?: string }[])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text!)
    .join(" ");
  if (result.isError) throw new AicbError("config-failed", text || `${CONFIG_TOOL} failed without a message.`);
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new AicbError("config-failed", `${CONFIG_TOOL} did not answer with JSON: ${text.slice(0, 200)}`);
  }
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) throw new AicbError("config-failed", `${CONFIG_TOOL} did not answer with a JSON object: ${text.slice(0, 200)}`);
  return read(answer as Record<string, unknown>);
}

/** A name for a runtime call: trimmed, not empty, at most `LIVE_NAME_MAX` characters, no line breaks. */
function checkName(name: string): string {
  const n = typeof name === "string" ? name.trim() : "";
  if (n === "" || n.length > LIVE_NAME_MAX || /[\r\n]/.test(n)) throw new AicbError("call-failed", `"${String(name).slice(0, 80)}" is no symbol name (one line, 1 to ${LIVE_NAME_MAX} characters).`);
  return n;
}

/** An error answer of `export_model`, with a sentence of its own for the codes AICB names (`aicbCodeOf`). */
function exportError(text: string): AicbError {
  if (aicbCodeOf(text) === "sdk-not-installed") {
    return new AicbError("sdk-not-installed", `AICB found no .NET SDK to load this solution with: install the .NET SDK, then analyse again. ${text}`);
  }
  return new AicbError("export-failed", text);
}

/** The parts of a call as a key. */
function partsKey(include: readonly string[] | undefined): string {
  return [...(include ?? [])].sort().join(",");
}

/** A solution path as a key: case does not matter on Windows and macOS, nor which slash. */
function solutionKey(path: string): string {
  const p = path.replace(/\\/g, "/");
  return process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p;
}

/** Time of change and size of a file, or null when it is not there. */
function fileStamp(path: string): { mtimeMs: number; size: number } | null {
  try {
    const s = statSync(path);
    return s.isFile() ? { mtimeMs: s.mtimeMs, size: s.size } : null;
  } catch {
    return null;
  }
}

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

/** Is the file of an export still as that export left it? */
function sameFile(last: LastExport): boolean {
  const now = fileStamp(last.outputPath);
  return now !== null && now.mtimeMs === last.mtimeMs && now.size === last.size;
}

/** Compares dotted version numbers; anything after "+" or "-" (build metadata, pre-release) is ignored. */
export function isAtLeast(version: string, minimum: string): boolean {
  const parse = (v: string) => v.split(/[+-]/)[0]!.split(".").map((n) => Number(n));
  const a = parse(version);
  const b = parse(minimum);
  if (version.trim() === "" || a.some((n) => !Number.isInteger(n))) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

/** A version without what follows "+" (the commit), for comparing two of them. */
function versionOf(version: string): string {
  return version.split("+")[0]!.trim();
}

/** "0.5.530.208" from what `aicb --version` prints ("0.5.530.208+22c5f4291..."), or null when it is no version. */
export function versionOfOutput(output: string): string | null {
  const line = output.split(/\r?\n/).map((l) => l.trim()).find((l) => /^\d+(\.\d+)+/.test(l));
  if (!line) return null;
  const v = line.split("+")[0]!.split(/\s/)[0]!;
  return /^\d+(\.\d+)+$/.test(v) ? v : null;
}

/**
 * Asks AICB for its version without starting the MCP server: the launch's arguments without `mcp`, plus `--version`.
 * Null when it does not answer with a version within `VERSION_PROBE_MS`.
 */
export function probeVersion(executable: string, args: readonly string[], timeoutMs: number = VERSION_PROBE_MS, env: Record<string, string> = {}): Promise<string | null> {
  const probeArgs = [...args.filter((a) => a !== "mcp"), "--version"];
  // A .cmd or .bat shim runs only through the shell on Windows.
  const shell = process.platform === "win32" && /\.(cmd|bat)$/i.test(executable);
  return new Promise((resolve) => {
    try {
      execFile(executable, probeArgs, { timeout: timeoutMs, windowsHide: true, shell, env: { ...inheritedEnvironment(), ...env } }, (error, stdout) => {
        resolve(error && !stdout ? null : versionOfOutput(String(stdout)));
      });
    } catch {
      resolve(null);
    }
  });
}

function notFound(launch: AicbLaunch): AicbError {
  return new AicbError(
    "not-found",
    `AICB was not found (command "${launch.command}"). Install it with: dotnet tool install -g aicb-roslyn-mcp `
      + "- or name its executable with --aicb <path> or the environment variable CODECIVITAS_AICB.",
  );
}

/**
 * Keeps the process a transport starts. The SDK forgets it once its output closes, which is just when its exit code
 * tells why the start failed. The transport's child process is not public; without it the exit code stays unknown.
 */
function keepChild(transport: StdioClientTransport): () => ChildProcess | undefined {
  let child: ChildProcess | undefined;
  const start = transport.start.bind(transport);
  transport.start = () => {
    const started = start();
    // The SDK spawns the process synchronously inside start().
    child = (transport as unknown as { _process?: ChildProcess })._process;
    return started;
  };
  return () => child;
}

/**
 * The exit code of a process, waiting up to `waitMs` for it to end (its output may close before it exits); null when
 * it still runs or is unknown.
 */
async function exitCodeOf(child: ChildProcess | undefined, waitMs = 1000): Promise<number | null> {
  if (!child) return null;
  if (child.exitCode !== null) return child.exitCode;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(child.exitCode), waitMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

/**
 * Why AICB did not start. A process that ended before it answered (the SDK's "Connection closed", -32000) is said as
 * that, with what it wrote last: a missing .NET runtime, for one, says how to get it there.
 */
function startError(launch: AicbLaunch, e: Error & { code?: string | number }, lastWords = ""): AicbError {
  if (e.code === "ENOENT") return notFound(launch);
  const why = e.code === -32000 ? "its process ended before it answered." : e.message;
  return new AicbError("start-failed", `AICB did not start (command "${launch.command}"): ${why}${saidLast(lastWords)}`);
}

/** How many of AICB's last stderr lines an error names, and how long each may be. */
const LAST_LINES = 3;
const LAST_LINE_CHARS = 200;

/**
 * " AICB's last output: …" for an error message, or nothing when it wrote nothing. Named as output, not as the cause:
 * an AICB ended from outside wrote nothing about its end.
 */
function saidLast(lastWords: string): string {
  return lastWords === "" ? "" : ` AICB's last output: ${lastWords}`;
}

/** The file a command runs: itself when it is a path, else the first match on PATH (with PATHEXT on Windows). */
export function findExecutable(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const isFile = (p: string) => {
    try {
      return existsSync(p) && statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const extensions = process.platform === "win32" && extname(command) === ""
    ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((e) => e !== "")
    : [""];
  const firstFile = (base: string) => extensions.map((e) => base + e).find(isFile) ?? null;
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) return firstFile(command);
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    const hit = dir.trim() === "" ? null : firstFile(join(dir.replace(/^"|"$/g, ""), command));
    if (hit) return hit;
  }
  return null;
}

/** The head of an entry of AICB's log below a warning ("info: Category[0]"); its text follows on indented lines. */
const LOG_CHATTER = /^(trce|dbug|info): /;

/**
 * Reads AICB's stderr (its log) and hands its lines to `log`. Answers a reader of the last `LAST_LINES` lines that say
 * something went wrong, in one line, each cut at `LAST_LINE_CHARS`: what an error says when AICB ended without an
 * answer. AICB's routine entries (trace, debug, info) are logged but not kept for that: they would name what AICB
 * did last, not why it ended.
 */
function forwardLines(transport: StdioClientTransport, log: ((line: string) => void) | undefined): () => string {
  // With stderr "pipe" the stream must be read, or AICB blocks once the pipe buffer is full.
  let pending = "";
  let chatter = false;
  const last: string[] = [];
  /** Whether a line belongs to a routine entry: its head, or an indented line after it. */
  const clip = (line: string): string => (line.trim().length > LAST_LINE_CHARS ? `${line.trim().slice(0, LAST_LINE_CHARS)}…` : line.trim());
  const routine = (line: string): boolean => {
    if (LOG_CHATTER.test(line)) return true;
    return chatter && /^\s/.test(line);
  };
  const keep = (line: string) => {
    if (line.trim() === "") return;
    log?.(line);
    chatter = routine(line);
    if (chatter) return;
    last.push(clip(line));
    if (last.length > LAST_LINES) last.shift();
  };
  transport.stderr?.on("data", (chunk: Buffer) => {
    const lines = (pending + chunk.toString("utf8")).split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) keep(line);
  });
  return () => {
    const rest = pending.trim() !== "" && !routine(pending) ? [clip(pending)] : [];
    return [...last, ...rest].slice(-LAST_LINES).join(" | ");
  };
}

/**
 * The whole environment of this process. The SDK default passes only a short safe list, which is not enough for
 * AICB: the .NET SDK it loads solutions with reads more variables than that list holds.
 */
function inheritedEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") env[k] = v;
  return env;
}
