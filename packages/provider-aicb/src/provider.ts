/**
 * `AicbProvider`: the provider of way 2. It starts AICB and keeps its process for its whole life, and holds what
 * outlives one call: the last export per solution, the sessions AICB holds, the parts AICB refused, the warm-ups under
 * way. The calls themselves are made by the modules beside it, with what `AicbCaller` hands over.
 */

import type { ChildProcess } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  DIAGNOSTICS_TOOL,
  EXPORT_TOOL,
  LIVE_TOOL_SET,
  LIVE_TOOLS,
  readDiagnosticsAnswer,
  type ExportModelInput,
  type ExportModelResult,
  type FileChange,
  type LiveTool,
} from "@codecivitas/core";
import type { AicbCaller } from "./caller.js";
import { AicbError, saidLast, type AicbErrorCode } from "./errors.js";
import {
  SESSION_REFUSED,
  afterRefusal,
  callExport,
  compactsMemberEdgesOf,
  refreshCall,
  sessionArgumentOf,
  withKnownParts,
  type PartRefusals,
  type RefreshAnswer,
} from "./export.js";
import { partsKey, solutionKey } from "./keys.js";
import { VERSION_PROBE_MS, exitCodeOf, forwardLines, inheritedEnvironment, keepChild, notFound, startError, versionProbe } from "./launch.js";
import { findExecutable } from "./program.js";
import * as liveCalls from "./live-calls.js";
import { fileStamp, revisionOfHead, sameFile, type LastExport } from "./model-file.js";
import { FOOTPRINT_DIR_VARIABLE, SERVER_GONE_EXIT_CODE, SERVER_INFO_TOOL, SHARED_VARIABLE, asksShared, closeAnswerOf, footprintsOf, processOf, serverInfo } from "./shared.js";
import * as solutionConfig from "./solution-config.js";
import type {
  AicbLaunch,
  AicbProviderOptions,
  DiagnosticsResult,
  DomainRulesResult,
  EvaluateOptions,
  ExplainOptions,
  ExplainResult,
  ExportOptions,
  LayerRulesFile,
  LayerRulesOptions,
  LayerRulesResult,
  LiveAnswer,
  LiveCallOptions,
  ModelProvider,
  ProviderExportResult,
  ProviderFootprints,
  ProviderProcess,
  SessionArgument,
  SessionClosed,
  ToolInfo,
  UsagesOptions,
} from "./types.js";
import {
  CLOSE_TOOL,
  DEFAULT_AICB_LAUNCH,
  EXPORT_ONLY_TOOLS,
  MIN_AICB_VERSION,
  MIN_DECLARATION_VERSION,
  MIN_EXPORT_ONLY_VERSION,
  MIN_LIVE_VERSION,
  MIN_OVERLOAD_VERSION,
  REFRESH_TOOL,
  isAtLeast,
} from "./versions.js";

/**
 * Silence this long ends the call. Every progress notification restarts the clock, so an analysis that keeps
 * reporting is never cut off, however long it takes.
 */
export const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60_000;

/** How long closing the sessions may hold up `close` (measured on AICB itself: 0.5 to 0.6 s). */
export const CLOSE_SESSIONS_MS = 3_000;

export class AicbProvider implements ModelProvider {
  private ended = false;
  /** See `ProviderFootprints`; null without `AICB_FOOTPRINT_DIR` in the launch. */
  footprints: ProviderFootprints | null = null;
  /** See `ProviderProcess`. */
  processInfo: ProviderProcess = {};
  /** The exit code of the process started, once it ended on its own (null: ended by a signal or not known). */
  private exitCode: number | null = null;
  /** The parts AICB refused (`PartRefusals`): later calls leave them out. */
  private readonly refusals: PartRefusals = { refused: new Set<string>(), basicOnly: false };
  /** The last export per solution (path key): AICB holds its analysis, so the next one refreshes it first. */
  private readonly exports = new Map<string, LastExport>();
  /** The solutions as the calls named them, per key: what `close` closes. */
  private readonly solutions = new Map<string, string>();
  /**
   * Solutions (path keys) whose domain map or layer rules were written since their last export, each with the number
   * of its last write (`configuredNo`): an export clears only a mark that was there when it started, so a write while
   * it runs (which it may not have read) still makes the next export refresh and write the file.
   */
  private readonly configured = new Map<string, number>();
  private configuredNo = 0;
  /** Solutions (path keys) whose session a runtime call refreshed since their last export. */
  private readonly refreshed = new Set<string>();
  /** Solutions (path keys) AICB holds an analysis of: an export that loaded, a refresh or a runtime call answered. */
  private readonly held = new Set<string>();
  /** The warm-ups under way, per path key. */
  private readonly warming = new Map<string, Promise<boolean>>();
  /** This provider as the modules of its calls see it (`AicbCaller`). */
  private readonly caller: AicbCaller;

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
    const provider = this;
    this.caller = {
      client,
      version,
      toolSet,
      tools,
      idleTimeoutMs,
      launch,
      options,
      held: this.held,
      // Read when a call asks: AICB may end at any time.
      get ended() {
        return provider.ended;
      },
      has: (tool) => this.has(tool),
      goneError: (what) => this.goneError(what),
      endedError: (code, what, e) => this.endedError(code, what, e),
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
      const version = await versionProbe.ask(executable, launch.args, VERSION_PROBE_MS, launch.env);
      if (version !== null && isAtLeast(version, MIN_EXPORT_ONLY_VERSION)) {
        if (options.live !== false && isAtLeast(version, MIN_LIVE_VERSION)) tries.push({ ...launch, env: { ...launch.env, AICB_MCP_TOOLS: LIVE_TOOL_SET } });
        tries.push({ ...launch, env: { ...launch.env, AICB_MCP_TOOLS: EXPORT_ONLY_TOOLS } });
      }
    }
    tries.push(launch);
    for (let i = 0; ; i++) {
      const used = tries[i]!;
      try {
        // Started by its path, never by the bare name: the current folder must not choose the program (`program.ts`).
        return await AicbProvider.connect({ ...used, command: executable }, options);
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

    const client = new Client({ name: "codecivitas", version: "0.3.0" });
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
    const configuredAt = this.configured.get(key);
    const configured = configuredAt !== undefined;
    let call = withKnownParts(this.refusals, this.version, input);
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
      return fromHead ? revisionOfHead(c, this.version) : undefined;
    };
    let unlessRevision = unlessRevisionOf(call);
    let result: ExportModelResult & { unchanged?: unknown };
    for (;;) {
      try {
        result = await callExport(this.caller, this.exportArgument, call, options, unlessRevision);
        break;
      } catch (e) {
        if (!(e instanceof AicbError) || e.code !== "export-failed") throw e;
        // An older AICB that wants the solution as `solution`: asked again once, and so from now on.
        if (this.exportArgument === "sessionId" && SESSION_REFUSED.test(e.message)) {
          this.exportArgument = "solution";
          continue;
        }
        const next = afterRefusal(this.refusals, call, e.message);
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
    // Only the mark this export started with: rules written while it ran are for the next one.
    if (this.configured.get(key) === configuredAt) this.configured.delete(key);
    this.refreshed.delete(key);
    return summary;
  }

  /**
   * Writes the domain map of a solution through `apply_solution_config` (see `applyDomainRules` of the solution's
   * configuration). The next export of the solution refreshes the analysis first and writes the file again.
   */
  async applyDomainRules(solution: string, rulesJson: string, options: ExportOptions = {}): Promise<DomainRulesResult> {
    const result = await solutionConfig.applyDomainRules(this.caller, solution, rulesJson, options);
    this.configured.set(solutionKey(solution), ++this.configuredNo);
    return result;
  }

  /**
   * Writes the layer rules of a solution through `apply_solution_config` (see `applyLayerRules` of the solution's
   * configuration). Like the domain map, the next export refreshes first.
   */
  async applyLayerRules(solution: string, rulesJson: string, options: LayerRulesOptions = {}): Promise<LayerRulesResult> {
    const result = await solutionConfig.applyLayerRules(this.caller, solution, rulesJson, options);
    this.configured.set(solutionKey(solution), ++this.configuredNo);
    return result;
  }

  /** This AICB keeps a layer rule's `project` (core `layerRulesFor`, `projectRules`). */
  get ruleProjects(): boolean {
    return solutionConfig.keepsRuleProjects(this.version);
  }

  /** The layer rules of the solution's `.aicb.json` as written (`readLayerRulesFile`). */
  async readLayerRules(solution: string): Promise<LayerRulesFile> {
    return solutionConfig.readLayerRulesFile(solution);
  }

  /** This AICB is asked for the compact form of the relations between members (`MEMBER_EDGES_COMPACT_SINCE`). */
  get compactsMemberEdges(): boolean {
    return compactsMemberEdgesOf(this.refusals, this.version);
  }

  /**
   * Brings AICB's analysis of a solution up to date: whether something changed (null when it could not say: the call
   * failed or its answer is not one it knows) and the revision it holds, when it names one.
   */
  private async refresh(solution: string, options: ExportOptions): Promise<RefreshAnswer> {
    const first = await refreshCall(this.caller, this.refreshArgument, solution, options);
    // An older AICB that wants the solution as `solution`: asked again once, and so from now on.
    if (first.refused && this.refreshArgument === "sessionId") {
      this.refreshArgument = "solution";
      return (await refreshCall(this.caller, this.refreshArgument, solution, options)).answer;
    }
    return first.answer;
  }

  // --- runtime calls -------------------------------------------------------------------------------------------------

  /** The runtime calls this AICB lists with its launch. */
  get runtimeCalls(): readonly LiveTool[] {
    return LIVE_TOOLS.filter((t) => this.has(t));
  }

  /** A parameter list picks one overload (`find_usages`, `review_context`; AICB 0.5.530.226). */
  get selectsOverloads(): boolean {
    return isAtLeast(this.version, MIN_OVERLOAD_VERSION);
  }

  /** A qualified type name beside a namesake answers that declaration alone (AICB 0.5.530.227). */
  get selectsDeclarations(): boolean {
    return isAtLeast(this.version, MIN_DECLARATION_VERSION);
  }

  /** `evaluate_change_set` takes `compile` (AICB 0.5.530.225), as its schema in the tool list says. */
  get compilesChanges(): boolean {
    return liveCalls.compilesChanges(this.tools);
  }

  /**
   * After a save, `refresh_session` (AICB re-analyses what changed, incrementally) and then `get_diagnostics` with
   * the floor `warning` (errors and warnings listed, at most 200; the counts cover all). No export: measured on AICB
   * itself 6.5 s for the first compile, 0.6 s after; on ColorMixer 0.2 s for a refresh after one file and 0.01 s for the
   * diagnostics. A refresh that fails does not stop the diagnostics (they then say `stale` when AICB knows it).
   */
  async diagnostics(solution: string, options: LiveCallOptions = {}): Promise<DiagnosticsResult> {
    liveCalls.requireTool(this.caller, DIAGNOSTICS_TOOL, "compile the solution in memory");
    const t0 = Date.now();
    const answer = this.canRefresh ? await this.refresh(solution, { ...(options.signal ? { signal: options.signal } : {}) }) : { changed: null };
    const refreshMs = Date.now() - t0;
    if (answer.changed !== false) this.refreshed.add(solutionKey(solution));
    const r = await liveCalls.liveJson(this.caller, DIAGNOSTICS_TOOL, { sessionId: solution, severityFloor: "warning" }, options, liveCalls.LIVE_LIMITS.diagnostics, "Compiling the solution in memory");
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

  /** `explain_symbol` as Markdown, cut to `maxBytes` (see `explainSymbol` of the runtime calls). Only to show. */
  async explainSymbol(solution: string, symbol: string, options: ExplainOptions = {}): Promise<ExplainResult> {
    return liveCalls.explainSymbol(this.caller, solution, symbol, options);
  }

  /** `review_context` for up to `REVIEW_SYMBOLS_MAX` names (see `reviewContext` of the runtime calls). */
  async reviewContext(solution: string, symbols: readonly string[], options: LiveCallOptions = {}): Promise<LiveAnswer> {
    return liveCalls.reviewContext(this.caller, solution, symbols, options);
  }

  /** `find_usages` of one name (see `findUsages` of the runtime calls). */
  async findUsages(solution: string, symbol: string, options: UsagesOptions = {}): Promise<LiveAnswer> {
    return liveCalls.findUsages(this.caller, solution, symbol, options);
  }

  /** `evaluate_change_set`, only on request (see `evaluateChangeSet` of the runtime calls). */
  async evaluateChangeSet(solution: string, changes: readonly FileChange[], options: EvaluateOptions = {}): Promise<LiveAnswer> {
    return liveCalls.evaluateChangeSet(this.caller, solution, changes, options);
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
