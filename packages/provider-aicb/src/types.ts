/**
 * The types of the provider's surface: the launch, the options and results of its calls, and `ModelProvider`, the
 * interface the server holds a provider by. Types and the value lists behind two of them only; no behaviour, so the
 * server and the tests can read the contract without the provider.
 */

import type { ExportModelInput, ExportModelResult, FileChange, LiveDiagnosticsAnswer, LiveTool } from "@codecivitas/core";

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

/** What AICB answered after writing the domain map. */
export interface DomainRulesResult {
  /** Rules the map holds now (0: the map was removed). */
  domainRuleCount: number;
  /** The file AICB wrote: `<Solution>.aicb.json` beside the solution, to be committed with it. */
  sidecarPath?: string;
}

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

/**
 * How a call names the solution: `sessionId` (AICB's schema since 0.5.530.176, which takes the old name too) or
 * `solution` (older AICB).
 */
export type SessionArgument = "sessionId" | "solution";

/** A tool as AICB lists it: its name and the properties of its input schema. */
export type ToolInfo = { name: string; inputSchema?: { properties?: Record<string, unknown> | undefined } };
