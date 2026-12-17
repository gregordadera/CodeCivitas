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

// The modules of the package, each with a header of its own: types (the surface), errors, versions (what each AICB
// version brings), launch (starting the process), shared (AICB's shared mode and footprints), model-file (the head of a
// model file), keys (solutions and parts as keys), caller (what the calls get of the provider), solution-config (the
// domain map and layer rules), live-calls (the runtime calls), export (export_model and refresh_session) and provider
// (`AicbProvider`, which holds the state across calls).

export type {
  AicbLaunch,
  AicbProviderOptions,
  DiagnosticsResult,
  DomainRulesResult,
  EvaluateOptions,
  EvaluatePolicy,
  ExplainOptions,
  ExplainResult,
  ExportOptions,
  ExportProgress,
  LayerRulesFile,
  LayerRulesOptions,
  LayerRulesResult,
  LayeringPolicy,
  LiveAnswer,
  LiveCallOptions,
  ModelProvider,
  ProviderExportResult,
  ProviderFootprints,
  ProviderProcess,
  SessionArgument,
  SessionClosed,
  UsagesOptions,
} from "./types.js";
export { EVALUATE_POLICIES, LAYERING_POLICIES } from "./types.js";
export { AicbError, aicbCodeOf, type AicbErrorCode } from "./errors.js";
export {
  BASIC_EXPORT_PARTS,
  CLOSE_TOOL,
  CONFIG_TOOL,
  DEFAULT_AICB_LAUNCH,
  EXPORT_ONLY_TOOLS,
  MIN_AICB_VERSION,
  MIN_DECLARATION_VERSION,
  MIN_DOMAIN_RULES_VERSION,
  MIN_EXPORT_ONLY_VERSION,
  MIN_LAYER_RULE_PROJECT_VERSION,
  MIN_LAYER_RULES_VERSION,
  MIN_LIVE_VERSION,
  MIN_OVERLOAD_VERSION,
  PART_SINCE,
  REFRESH_TOOL,
  UNLOCK_SENTENCE,
  isAtLeast,
  versionOfOutput,
} from "./versions.js";
export { VERSION_PROBE_MS, batchCommandLine, probeVersion } from "./launch.js";
export { findExecutable, hardenProgramStarts, programPath, windowsProgram } from "./program.js";
export { FOOTPRINT_DIR_VARIABLE, SERVER_GONE_EXIT_CODE, SHARED_VARIABLE, asksShared, closeAnswerOf, footprintsOf, processOf, type AicbServerInfo } from "./shared.js";
export { DEFAULT_REFACTOR_LIMIT, HEAD_PIECE_BYTES, readHeadOf } from "./model-file.js";
export { readLayerRulesFile, sidecarPathOf } from "./solution-config.js";
export { EXPLAIN_BUDGET_MIN, LIVE_LIMITS, LIVE_MAX_TOTAL_MS, LIVE_NAME_MAX, REVIEW_SYMBOLS_MAX } from "./live-calls.js";
export { AicbProvider, CLOSE_SESSIONS_MS, DEFAULT_IDLE_TIMEOUT_MS } from "./provider.js";
