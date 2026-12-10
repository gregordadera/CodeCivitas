/**
 * What the user sets for the solution open: its settings file (layer direction, parts of the analysis on request,
 * coverage file), what the size of the model leaves out of the next analysis, and the domain map and layer rules the
 * window asks for. On way 1 it keeps what the agent must still bring until the analysis carries it.
 */

import { resolve } from "node:path";
import {
  exportIncludeFor,
  MEMBER_EDGES_COMPACT_SINCE,
  relationsAs,
  type DomainPick,
  type LayerPick,
  type LayerRulesAnswer,
  type Model,
  type ModelStatus,
  type ServerMessage,
  isLayerStyle,
  LAYER_STYLES,
  type ExportLeftOut,
  type ExportPart,
  type ExportParts,
  type LayerStyle,
} from "@codecivitas/core";
import {
  compactFileOf,
  memberEdgesBytes,
  memberEdgesCompactBytes,
  modelSizeLimit,
  sizePlan,
  withoutLeftOut,
  type ShownFile,
} from "../export-size.js";
import type { ViewHub } from "../hub.js";
import { SolutionSettings, settingsPathFor } from "../settings.js";
import { MODEL_TOO_LARGE, StoreError } from "../store.js";
import { exportCall } from "../freshness-look.js";
import {
  domainAskArrived,
  domainAskLine,
  previewDomainRules,
  writeDomainRules,
  type DomainRulesAsk,
  type DomainRulesWrite,
} from "../domain-rules.js";
import {
  layerAskArrived,
  layerAskLine,
  previewLayerRules,
  writeLayerRules,
  type LayerRulesAsk,
  type LayerRulesContext,
} from "../layer-rules.js";
import { refusalText } from "../coverage.js";
import type { OpenResult } from "../tools.js";
import { isAtLeast } from "@codecivitas/provider-aicb";
import { sceneryRequest as keepScenery } from "../scenery-setting.js";
import { fileSize } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type SolutionDeskHost = Pick<
  ServerHost,
  | "closed"
  | "coverage"
  | "exportDiagnostics"
  | "exportInsights"
  | "exportTestedBy"
  | "home"
  | "loadedFile"
  | "modelPathFor"
  | "modelSizeLimitBytes"
  | "precomputeArchitecture"
  | "providerCompacts"
  | "reanalyse"
  | "runningProvider"
  | "solution"
  | "startInfo"
  | "url"
>;

export class SolutionDesk {
  constructor(private readonly host: SolutionDeskHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** The settings of the solution shown (the layer direction), opened with the zoning's key. */
  private settingsStore: SolutionSettings | null = null;
  /** Way 1: the domain map the user saved for the agent to write, until the analysis carries it. */
  private domainAsk: DomainRulesAsk | null = null;
  /** Way 1: layer rules the user saved in the window, until the solution's file holds them. */
  private layerAsk: LayerRulesAsk | null = null;
  /** Way 1: a domain map saved or a part turned on in the window since the last look (the hint of every tool result). */
  askedUnread = false;

  // --- the layer direction of the solution -------------------------------------------------------------------

  /** The settings of the solution of the model shown (the zoning's key), or null while none is shown. */
  settings(): SolutionSettings | null {
    const store = this.hub.modelStore;
    const key = this.host.solution?.path ?? store?.solutionKey;
    if (!key) return null;
    if (this.settingsStore?.path !== settingsPathFor(this.host.home, key)) this.settingsStore = SolutionSettings.open(this.host.home, key);
    return this.settingsStore;
  }

  /** The layer direction the lenses Architecture and Layers judge with: the user's setting for the solution, else auto. */
  get layerStyle(): LayerStyle {
    return this.settings()?.layerStyle ?? "auto";
  }

  /**
   * The window's `layerStyle`: keeps the direction for the solution, has the model worker judge the city with it and
   * sends the status with it. Refused with `invalid` (not one of the three) or `no-model`.
   */
  layerStyleRequest(message: { requestId?: string; style: unknown }, reply: (m: ServerMessage) => void): void {
    const requestId = message.requestId;
    const fail = (code: string, text: string) => reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code, message: text });
    if (!isLayerStyle(message.style)) return fail("invalid", `The layer direction is one of: ${LAYER_STYLES.join(", ")}.`);
    const store = this.hub.modelStore;
    const settings = this.settings();
    if (!store || !settings || this.host.closed) return fail("no-model", "No model is shown yet.");
    try {
      if (settings.setLayerStyle(message.style)) this.options.log?.(`layer direction of the solution: ${message.style}`);
    } catch (e) {
      return fail("failed", `The layer direction could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
    }
    // The findings for the new direction, in the model worker where it holds the model; else the main thread on first use.
    this.host.precomputeArchitecture(store, false);
    this.hub.setStatus({ ...this.hub.status });
  }

  /**
   * The window's `scenery`: keeps the landscape for the solution and sends the status with it (`scenery-setting.ts`).
   * Nothing is planned and no city is sent: a scenery is a picture of the same land.
   */
  sceneryRequest(message: { requestId?: string; scenery: unknown }, reply: (m: ServerMessage) => void): void {
    keepScenery(
      {
        settings: () => (this.hub.modelStore && !this.host.closed ? this.settings() : null),
        publish: () => this.hub.setStatus({ ...this.hub.status }),
        ...(this.options.log ? { log: this.options.log } : {}),
      },
      message,
      reply,
    );
  }

  /** What every status carries besides (`ViewHub.statusDecor`): the way the analysis comes, the layer direction with `ready`. */
  decorateStatus(status: ModelStatus): ModelStatus {
    const next: ModelStatus = { ...status };
    delete next.way;
    delete next.layerStyle;
    delete next.scenery;
    delete next.exportParts;
    delete next.leftOut;
    delete next.start;
    const solution = this.host.solution;
    if (solution && (status.solution === null || resolve(status.solution) === resolve(solution.path))) {
      next.way = this.options.modelProvider ? "provider" : "agent";
      // The facts of this start for the window's start check.
      const start = this.host.startInfo(status);
      if (start) next.start = start;
    }
    if (status.state === "ready") next.layerStyle = this.layerStyle;
    // The scenery only once the user chose one: without it a window shows the default and may offer the choice. Also
    // while the model loads, so building land and a new analysis show the land the solution has.
    const scenery = this.settings()?.scenery;
    if (scenery) next.scenery = scenery;
    // The parts on request, while a solution is open.
    if (status.state === "ready" && this.settings()) {
      const parts = this.exportParts;
      // What the size leaves out of the analysis shown, and the user's choice about it while it matters.
      const plan = this.sizePlanNow();
      const model = this.hub.modelStore?.model;
      if (plan && model && !Array.isArray(model.memberEdges)) next.leftOut = plan;
      // The choice matters when the size would leave them out without it, or the user made it.
      const { memberEdges: _memberEdges, ...rest } = parts;
      next.exportParts = parts.memberEdges || this.sizePlanNow(true) ? parts : rest;
    }
    return next;
  }

  /**
   * What the next analysis of the solution open leaves out because of its size (`export-size.ts`):
   * foreseen from the model file of the solution (the one shown, else the one on disk, which then counts as one with
   * every part: one too large to read) and the size kept with the settings. Null when nothing is left out.
   * `withoutChoice`: as if the user had not asked for the relations anyway.
   */
  sizePlanNow(withoutChoice = false): ExportLeftOut | null {
    const settings = this.settings();
    if (!this.host.solution || !settings) return null;
    const modelPath = this.host.modelPathFor(this.host.solution.path);
    const loaded = this.host.loadedFile;
    let shown: ShownFile | null = null;
    if (loaded && loaded.path === modelPath) shown = { bytes: loaded.size, memberEdges: Array.isArray(loaded.store.model.memberEdges), compact: compactFileOf(loaded.store.model) };
    else {
      const bytes = fileSize(modelPath);
      if (bytes > 0) shown = { bytes, memberEdges: true };
    }
    return sizePlan(shown, settings.modelSize, !withoutChoice && settings.exportParts.memberEdges, this.host.modelSizeLimitBytes ?? modelSizeLimit(), this.compactsNext());
  }

  /**
   * The next analysis writes the relations between members in the compact form (AICB 0.5.530.230): way 2 by the
   * provider started, else (way 1, or before its start) by the AICB that wrote the model shown. Unknown: the long form,
   * which every AICB knows.
   */
  compactsNext(): boolean {
    if (this.options.modelProvider && this.host.providerCompacts !== null) return this.host.providerCompacts;
    const source = this.hub.modelStore?.model.source;
    return source?.provider === "aicb" && typeof source.providerVersion === "string" && isAtLeast(source.providerVersion, MEMBER_EDGES_COMPACT_SINCE);
  }

  /**
   * The parts of the next export: those the user turned on, without what its size leaves out (`sizePlanNow`), the
   * relations between members in the form the analyser knows (`compactsNext`).
   */
  exportInclude(): ExportPart[] {
    return relationsAs(withoutLeftOut(exportIncludeFor(this.exportParts), this.sizePlanNow()), this.compactsNext());
  }

  /**
   * Keeps the size of a model file shown with the relations between members when it is large (above half the limit),
   * so the next analysis can be foreseen when they are left out (`ModelSize`).
   */
  noteModelSize(path: string, bytes: number, model: Model): void {
    const settings = this.host.solution && path === this.host.modelPathFor(this.host.solution.path) ? this.settings() : null;
    const limit = this.host.modelSizeLimitBytes ?? modelSizeLimit();
    // A compact file is far smaller than the long one would be: measured from an eighth of the limit on.
    if (!settings || !Array.isArray(model.memberEdges) || bytes <= limit / 8) return;
    try {
      const long = memberEdgesBytes(model)!;
      const compact = memberEdgesCompactBytes(model)!;
      const compactFile = compactFileOf(model);
      if ((compactFile ? bytes - compact + long : bytes) <= limit / 2) return;
      settings.setModelSize({ bytes, memberEdgesBytes: long, compactBytes: compact, ...(compactFile ? { compactFile } : {}), at: new Date().toISOString() });
    } catch (e) {
      this.options.log?.(`the size of the model could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
    }
  }

  /** The model file of the solution could not be read for its size (`model-too-large`): kept so, as one with every part. */
  tooLargeWithMemberEdges(modelPath: string): boolean {
    const settings = this.settings();
    if (!settings || !(this.hub.status.message ?? "").startsWith(MODEL_TOO_LARGE)) return false;
    try {
      settings.setModelSize({ bytes: fileSize(modelPath), memberEdgesBytes: null, ...(this.compactsNext() ? { compactFile: true as const } : {}), at: new Date().toISOString() });
    } catch {
      return false;
    }
    return this.sizePlanNow() !== null;
  }

  /**
   * The parts of the analysis written only on request: the user's setting for the solution, or
   * the server's own (`exportTestedBy`, `exportDiagnostics`, for a test or a start option) when that asks for more.
   */
  get exportParts(): Required<ExportParts> {
    const set = this.settings()?.exportParts ?? { testedBy: false, diagnostics: false, memberEdges: false, insights: false };
    return { testedBy: set.testedBy || this.host.exportTestedBy, diagnostics: set.diagnostics || this.host.exportDiagnostics, memberEdges: set.memberEdges, insights: set.insights || this.host.exportInsights };
  }

  /**
   * The window's `coverage.use`: a path names the coverage file (kept for the solution), null goes
   * back to looking under the solution directory, none looks again. A refused path is answered and changes nothing.
   */
  coverageRequest(message: { requestId?: string; path?: string | null }, reply: (m: ServerMessage) => void): void {
    const requestId = message.requestId !== undefined ? { requestId: message.requestId } : {};
    if (!this.hub.modelStore) return reply({ type: "error", ...requestId, code: "no-model", message: "No model is shown." });
    if (message.path === undefined) return this.host.coverage.refresh();
    const path = message.path === null ? null : message.path.trim();
    const refusal = this.host.coverage.name(path);
    if (refusal) return reply({ type: "error", ...requestId, code: "coverage-refused", message: `Not read: ${refusalText(refusal, path ?? "")}.` });
    this.keepCoverageFile(path);
  }

  private keepCoverageFile(path: string | null): void {
    try {
      if (this.settings()?.setCoverageFile(path === null ? null : resolve(path))) this.options.log?.(`coverage file of the solution: ${path ?? "the newest under the solution"}`);
    } catch (e) {
      this.options.log?.(`coverage file not kept: ${(e as Error).message}`);
    }
  }

  /** `codecivitas_open` with a coverage file: reads it for the model shown, and says what it found. */
  async openCoverage(path: string): Promise<OpenResult> {
    const store = this.hub.modelStore;
    if (!store) throw new StoreError("no-model", "Open the solution first (.sln or .slnx), then name its coverage file.");
    const refusal = this.host.coverage.name(path);
    if (refusal) throw new StoreError("coverage-refused", `Not read: ${refusalText(refusal, path)}.`);
    this.keepCoverageFile(path);
    await this.host.coverage.settled();
    const label = (id: string) => store.label(id);
    return { url: this.host.url, status: this.hub.status, note: this.host.coverage.lookLines(label, []).join("\n") };
  }

  /**
   * The window's `exportParts`: keeps the parts for the solution and, when one was turned on and the server analyses
   * the solution itself (way 2), analyses again so the part comes. A part turned off stays in the model shown until the
   * next analysis. On way 1 the setting is kept and the agent asks for the parts (`look`).
   */
  exportPartsRequest(message: { requestId?: string; testedBy?: boolean; diagnostics?: boolean; memberEdges?: boolean; insights?: boolean }, reply: (m: ServerMessage) => void): void {
    const requestId = message.requestId;
    const fail = (code: string, text: string) => reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code, message: text });
    const settings = this.settings();
    if (!settings || this.host.closed) return fail("no-model", "No solution is open.");
    const before = this.exportParts;
    const leftOut = this.sizePlanNow() !== null;
    try {
      const parts: Partial<ExportParts> = {};
      if (message.testedBy !== undefined) parts.testedBy = message.testedBy;
      if (message.diagnostics !== undefined) parts.diagnostics = message.diagnostics;
      if (message.memberEdges !== undefined) parts.memberEdges = message.memberEdges;
      if (message.insights !== undefined) parts.insights = message.insights;
      if (settings.setExportParts(parts)) this.options.log?.(`parts on request for the solution: tests per building ${settings.exportParts.testedBy ? "on" : "off"}, compiler diagnostics ${settings.exportParts.diagnostics ? "on" : "off"}, findings ${settings.exportParts.insights ? "on" : "off"}, relations between members also when large ${settings.exportParts.memberEdges ? "on" : "off"}`);
    } catch (e) {
      return fail("failed", `The setting could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
    }
    const after = this.exportParts;
    // The relations between members turned on bring more only when the size left them out.
    const more = (after.testedBy && !before.testedBy) || (after.diagnostics && !before.diagnostics) || (after.insights && !before.insights) || (after.memberEdges && !before.memberEdges && leftOut);
    if (more && this.options.modelProvider && this.host.solution) {
      // While an analysis runs or its city is built, the next one is kept and starts after it.
      const notNow = this.host.reanalyse("user");
      if (notNow !== null) this.options.log?.(`the parts on request, not analysed at once: ${notNow}`);
    }
    // Way 1: the agent brings the part; its next look names the export with it.
    if (more && !this.options.modelProvider) this.askedUnread = true;
    this.hub.setStatus({ ...this.hub.status });
  }

  /** The window's `domainRules.preview` and `domainRules.write`. */
  async domainRulesRequest(message: { requestId: string; picks: DomainPick[]; write: boolean }, reply: (m: ServerMessage) => void): Promise<void> {
    const { requestId } = message;
    if (!this.hub.modelStore) return reply({ type: "error", requestId, code: "no-model", message: "No model is shown." });
    try {
      const answer = message.write ? await this.writeDomainRules(message.picks) : previewDomainRules(this.hub.modelStore.model, message.picks);
      if (message.write) this.options.log?.(`domain map: ${answer.message}`);
      reply({ type: "domainRules", requestId, answer });
    } catch (e) {
      reply({ type: "error", requestId, code: "failed", message: (e as Error).message });
    }
  }

  /** The window's `layerRules.preview` and `layerRules.write`. */
  async layerRulesRequest(message: { requestId: string; picks: LayerPick[]; write: boolean }, reply: (m: ServerMessage) => void): Promise<void> {
    const { requestId } = message;
    if (!this.hub.modelStore) return reply({ type: "error", requestId, code: "no-model", message: "No model is shown." });
    try {
      const answer = message.write ? await this.writeLayerRules(message.picks) : await previewLayerRules(this.layerRulesContext(), message.picks);
      // Without the call in the log: it is long and the answer holds it.
      if (message.write) this.options.log?.(answer.call ? `layer rules: the agent writes them (${answer.rules.length} rules)` : `layer rules: ${answer.message}`);
      reply({ type: "layerRules", requestId, answer });
    } catch (e) {
      reply({ type: "error", requestId, code: "failed", message: (e as Error).message });
    }
  }

  private layerRulesContext(): LayerRulesContext {
    const store = this.hub.modelStore;
    return {
      solution: this.host.solution?.path ?? null,
      model: store?.model ?? null,
      provider: this.options.modelProvider ? () => this.host.runningProvider() : null,
      reanalyse: () => this.host.reanalyse("user"),
      nameOf: (id) => store?.label(id) ?? id,
    };
  }

  /**
   * Writes the solution's layer rules from layers per city or district (`layer-rules.ts`), then analyses again;
   * on way 1 the agent's next look names the call until the file holds the rules.
   */
  async writeLayerRules(picks: readonly LayerPick[]): Promise<LayerRulesAnswer> {
    const answer = await writeLayerRules(this.layerRulesContext(), picks);
    const solution = this.host.solution?.path;
    if (answer.call && solution) {
      this.layerAsk = { solution, json: answer.json, call: answer.call, rules: answer.rules.length };
      this.askedUnread = true;
    }
    return answer;
  }

  /** The line of `look` for layer rules the user saved on way 1 that the solution's file does not hold yet. */
  layerAskLines(): string[] {
    const ask = this.layerAsk;
    if (!ask) return [];
    if (!this.host.solution || resolve(this.host.solution.path) !== resolve(ask.solution) || layerAskArrived(ask)) {
      this.layerAsk = null;
      return [];
    }
    return [layerAskLine(ask, exportCall(ask.solution, this.host.modelPathFor(ask.solution), { include: this.exportInclude() }))];
  }

  /** Writes the solution's domain map from domains per district or city (`domain-rules.ts`), then analyses again. */
  async writeDomainRules(picks: readonly DomainPick[]): Promise<DomainRulesWrite> {
    // A provider that ended since its start (AICB crashed) is replaced, as for the layer rules.
    const provider = this.options.modelProvider ? () => this.host.runningProvider() : null;
    const solution = this.host.solution?.path ?? null;
    const answer = await writeDomainRules({ solution, model: this.hub.modelStore?.model ?? null, provider, reanalyse: () => this.host.reanalyse("user") }, picks);
    // Way 1: the agent writes it; its next look names the call until the analysis carries the map.
    if (answer.call && solution) {
      this.domainAsk = { solution, json: answer.json, call: answer.call, rules: answer.rules.length };
      this.askedUnread = true;
    }
    return answer;
  }

  /** Who brings a part turned on in the window: the agent's export (way 1) or the server's (way 2); unknown without a solution. */
  get partsWay(): "agent" | "provider" | undefined {
    return !this.host.solution ? undefined : this.options.modelProvider ? "provider" : "agent";
  }

  /** Way 1: the user asked in the window for what only the agent can bring (a domain map, parts of the analysis), and no look gave it yet. */
  get agentAskedUnread(): boolean {
    return this.askedUnread;
  }

  /** The line of `look` for a domain map the user saved on way 1 that the analysis shown does not carry yet. */
  domainAskLines(): string[] {
    const ask = this.domainAsk;
    if (!ask) return [];
    const model = this.hub.modelStore?.model ?? null;
    if (!this.host.solution || resolve(this.host.solution.path) !== resolve(ask.solution) || domainAskArrived(ask, model)) {
      this.domainAsk = null;
      return [];
    }
    const outputPath = this.host.modelPathFor(ask.solution);
    return [domainAskLine(ask, exportCall(ask.solution, outputPath, { include: this.exportInclude() }))];
  }
}
