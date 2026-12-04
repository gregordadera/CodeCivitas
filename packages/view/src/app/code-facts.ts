/**
 * The lens data of the model shown: the request `codeFacts.request` after every full city, its
 * answer, the domain map of the zoning plan (`domainRules.preview` and `.write`) and the parts of the analysis written
 * only on request (`exportParts`). Pure logic without DOM or three.js; the window draws what it holds.
 *
 * Decisions:
 *
 * - **Asked once per city.** The server builds the data once per model; a new full city (a new analysis, a layout
 *   again) asks again, so the data always belongs to the city on screen. Until the answer comes the lenses Domain,
 *   Security and Health say that their data is on its way, never "none".
 * - **An older server does not answer** (it drops unknown messages): after `CODE_FACTS_TIMEOUT_MS` the data counts as
 *   not sent (`unsupported`), and the lenses say so in one sentence instead of waiting for ever.
 * - **The preview of a domain map is the server's**: the model, with the authors' tags and the map the provider read,
 *   stays on the server; the window sends the picks (debounced while typing) and shows what comes back. Only the last
 *   answer counts.
 * - **The parts on request are the server's value** (`ModelStatus.exportParts`), never the window's own pick: a pick
 *   sends `exportParts` and the switch says it waits until a status carries the value.
 */

import type {
  CodeFacts,
  CoverageInfo,
  DomainPick,
  DomainRulesAnswer,
  ExportParts,
  LayerPick,
  LayerRulesAnswer,
  ModelStatus,
  ServerMessage,
  ViewMessage,
} from "@codecivitas/core";

/** Without an answer to `codeFacts.request` for this long, the server is taken not to send the lens data. */
export const CODE_FACTS_TIMEOUT_MS = 15_000;
/** Without a status that carries the parts asked for, the request counts as unanswered after this long. */
export const EXPORT_PARTS_TIMEOUT_MS = 10_000;

export type CodeFactsState = "none" | "pending" | "ready" | "unsupported";

export type CodeFactsNote =
  | { kind: "domainWritten"; answer: DomainRulesAnswer }
  | { kind: "domainFailed"; message: string }
  | { kind: "layersWritten"; answer: LayerRulesAnswer }
  | { kind: "layersFailed"; message: string }
  | { kind: "partsRefused"; message: string }
  | { kind: "partsNoAnswer" }
  | { kind: "coverageRefused"; message: string };

type Timer = (run: () => void, ms: number) => () => void;

const defaultTimer: Timer = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

export class CodeFactsSource {
  private data: CodeFacts | null = null;
  private stateNow: CodeFactsState = "none";
  private request: { id: string; cancel: () => void } | null = null;
  private no = 0;
  private previewRequest: string | null = null;
  private writeRequest: string | null = null;
  private previewAnswer: DomainRulesAnswer | null = null;
  private writeAnswer: DomainRulesAnswer | null = null;
  private parts: { requestId: string; want: Partial<ExportParts>; cancel: () => void } | null = null;
  private status: ModelStatus | null = null;
  private coverageNow: CoverageInfo | null = null;
  private coverageSeen = false;
  private coverageRequest: string | null = null;
  private layerPreviewRequest: string | null = null;
  private layerWriteRequest: string | null = null;
  private layerPreviewAnswer: LayerRulesAnswer | null = null;
  /** The picks of the drafts last previewed: a new analysis asks for their preview again. */
  private layerPreviewPicks: readonly LayerPick[] = [];
  private domainPreviewPicks: readonly DomainPick[] = [];
  private layerWriteAnswer: LayerRulesAnswer | null = null;

  constructor(
    private readonly send: (m: ViewMessage) => void,
    private readonly nextId: (prefix: string) => string,
    /** Something changed for the window to draw; with a note the window also says it. */
    private readonly changed: (note?: CodeFactsNote) => void,
    private readonly timer: Timer = defaultTimer,
  ) {}

  /** The lens data of the city shown; null before it came, without a model, or from an older server. */
  get facts(): CodeFacts | null {
    return this.data;
  }

  get state(): CodeFactsState {
    return this.stateNow;
  }

  /** Counts the answers, so the window rebuilds what depends on them. */
  get version(): number {
    return this.no;
  }

  /** A city arrived: a full city asks for its lens data; building land has none. */
  cityChanged(full: boolean): void {
    this.request?.cancel();
    this.request = null;
    this.previewAnswer = null;
    this.previewRequest = null;
    this.layerPreviewAnswer = null;
    this.layerPreviewRequest = null;
    if (!full) {
      if (this.stateNow !== "none" || this.data) {
        this.data = null;
        this.stateNow = "none";
        this.no++;
      }
      return;
    }
    const id = this.nextId("f");
    const cancel = this.timer(() => this.timedOut(id), CODE_FACTS_TIMEOUT_MS);
    this.request = { id, cancel };
    // The data of the city before stays until the new one comes: the lens does not flicker to "pending".
    // Drafts not saved yet keep their preview of the new analysis: a save is never offered without it.
    if (this.domainPreviewPicks.length > 0) this.preview(this.domainPreviewPicks);
    if (this.layerPreviewPicks.length > 0) this.previewLayers(this.layerPreviewPicks);
    if (!this.data) this.stateNow = "pending";
    this.send({ type: "codeFacts.request", requestId: id });
  }

  private timedOut(id: string): void {
    if (this.request?.id !== id) return;
    this.request = null;
    if (this.data) return;
    this.stateNow = "unsupported";
    this.no++;
    this.changed();
  }

  /** The preview of the domain map in the zoning plan (the last answer), and the last write. */
  get domainPreview(): DomainRulesAnswer | null {
    return this.previewAnswer;
  }
  get domainWritten(): DomainRulesAnswer | null {
    return this.writeAnswer;
  }
  /** A write of the domain map is on its way. */
  get writing(): boolean {
    return this.writeRequest !== null;
  }
  /** A preview is on its way. */
  get previewing(): boolean {
    return this.previewRequest !== null;
  }

  /** Asks what the picks would give (no picks: forgets the preview). */
  preview(picks: readonly DomainPick[]): void {
    this.domainPreviewPicks = picks;
    if (picks.length === 0) {
      this.previewRequest = null;
      this.previewAnswer = null;
      this.no++;
      this.changed();
      return;
    }
    const requestId = this.nextId("g");
    this.previewRequest = requestId;
    this.send({ type: "domainRules.preview", requestId, picks: picks.map((p) => ({ node: p.node, domain: p.domain })) });
  }

  /** Writes the domain map from the picks; false while a write is on its way. */
  write(picks: readonly DomainPick[]): boolean {
    if (this.writeRequest || picks.length === 0) return false;
    const requestId = this.nextId("g");
    this.writeRequest = requestId;
    this.writeAnswer = null;
    this.send({ type: "domainRules.write", requestId, picks: picks.map((p) => ({ node: p.node, domain: p.domain })) });
    this.changed();
    return true;
  }

  /** The preview of the layer rules (the last answer), and the last write. */
  get layerPreview(): LayerRulesAnswer | null {
    return this.layerPreviewAnswer;
  }
  get layersWritten(): LayerRulesAnswer | null {
    return this.layerWriteAnswer;
  }
  /** A write of the layer rules is on its way. */
  get layersWriting(): boolean {
    return this.layerWriteRequest !== null;
  }
  /** A preview of the layer rules is on its way. */
  get layersPreviewing(): boolean {
    return this.layerPreviewRequest !== null;
  }

  /** Asks what the layer picks would give (no picks: forgets the preview). */
  previewLayers(picks: readonly LayerPick[]): void {
    this.layerPreviewPicks = picks;
    if (picks.length === 0) {
      this.layerPreviewRequest = null;
      this.layerPreviewAnswer = null;
      this.no++;
      this.changed();
      return;
    }
    const requestId = this.nextId("l");
    this.layerPreviewRequest = requestId;
    this.send({ type: "layerRules.preview", requestId, picks: picks.map((p) => ({ node: p.node, layer: p.layer })) });
  }

  /** Writes the layer rules from the picks; false while a write is on its way. */
  writeLayers(picks: readonly LayerPick[]): boolean {
    if (this.layerWriteRequest || picks.length === 0) return false;
    const requestId = this.nextId("l");
    this.layerWriteRequest = requestId;
    this.layerWriteAnswer = null;
    this.send({ type: "layerRules.write", requestId, picks: picks.map((p) => ({ node: p.node, layer: p.layer })) });
    this.changed();
    return true;
  }

  /** The parts on request the server holds now (`ModelStatus.exportParts`); null from an older server or without a solution. */
  get exportParts(): ExportParts | null {
    return this.status?.exportParts ?? null;
  }
  /** The value a switch shows while its request is out: the one asked for. */
  partAsked(part: keyof ExportParts): boolean | null {
    const v = this.parts?.want[part];
    return v === undefined ? null : v;
  }

  /** The user turned a part on or off. Sends `exportParts` unless one is on its way or the server holds that value. */
  setPart(part: keyof ExportParts, on: boolean): boolean {
    const now = this.exportParts;
    if (this.parts || !now || (now[part] ?? false) === on) return false;
    const requestId = this.nextId("x");
    const cancel = this.timer(() => {
      if (this.parts?.requestId !== requestId) return;
      this.parts = null;
      this.changed({ kind: "partsNoAnswer" });
    }, EXPORT_PARTS_TIMEOUT_MS);
    const want: Partial<ExportParts> = { [part]: on };
    this.parts = { requestId, want, cancel };
    this.send({ type: "exportParts", requestId, ...want });
    this.changed();
    return true;
  }

  /** A new status: one that carries the parts asked for answers that request. */
  statusChanged(status: ModelStatus): void {
    this.status = status;
    const p = this.parts;
    if (!p || !status.exportParts) return;
    // A part the server leaves out of the status is off (`memberEdges`, sent only while it matters).
    const done = (Object.keys(p.want) as (keyof ExportParts)[]).every((k) => (status.exportParts![k] ?? false) === p.want[k]);
    if (!done) return;
    p.cancel();
    this.parts = null;
    this.changed();
  }

  /**
   * Measured test coverage (message `coverage`); null before it came, without a model, or from an
   * older server (`coverageKnown` false: the server never sent one).
   */
  get coverage(): CoverageInfo | null {
    return this.coverageNow;
  }
  get coverageKnown(): boolean {
    return this.coverageSeen;
  }
  /** A `coverage.use` is on its way. */
  get coverageAsking(): boolean {
    return this.coverageRequest !== null;
  }

  /** Names the coverage file (a path), goes back to looking under the solution (null), or looks again (undefined). */
  useCoverage(path: string | null | undefined): void {
    const requestId = this.nextId("v");
    this.coverageRequest = requestId;
    this.send(path === undefined ? { type: "coverage.use", requestId } : { type: "coverage.use", requestId, path });
    this.changed();
  }

  /** Takes the answers and refusals of its requests; true when `m` was one. */
  receive(m: ServerMessage): boolean {
    if (m.type === "coverage") {
      this.coverageNow = m.coverage;
      this.coverageSeen = true;
      // Any coverage after the request answers it (the server sends the next one).
      if (m.coverage?.state !== "pending") this.coverageRequest = null;
      this.no++;
      this.changed();
      return true;
    }
    if (m.type === "codeFacts") {
      if (this.request?.id !== m.requestId) return true;
      this.request.cancel();
      this.request = null;
      this.data = m.facts ?? null;
      this.stateNow = this.data ? "ready" : "none";
      this.no++;
      this.changed();
      return true;
    }
    if (m.type === "domainRules") {
      if (m.requestId === this.previewRequest) {
        this.previewRequest = null;
        this.previewAnswer = m.answer;
        this.no++;
        this.changed();
      } else if (m.requestId === this.writeRequest) {
        this.writeRequest = null;
        this.writeAnswer = m.answer;
        if (m.answer.written || m.answer.call) this.domainPreviewPicks = [];
        this.no++;
        this.changed({ kind: "domainWritten", answer: m.answer });
      }
      return true;
    }
    if (m.type === "layerRules") {
      if (m.requestId === this.layerPreviewRequest) {
        this.layerPreviewRequest = null;
        this.layerPreviewAnswer = m.answer;
        this.no++;
        this.changed();
      } else if (m.requestId === this.layerWriteRequest) {
        this.layerWriteRequest = null;
        this.layerWriteAnswer = m.answer;
        // A write that did not happen keeps the preview, so the reason stands beside the drafts.
        if (m.answer.written || m.answer.call) this.layerPreviewPicks = [];
        if (m.answer.blocked) this.layerPreviewAnswer = m.answer;
        this.no++;
        this.changed({ kind: "layersWritten", answer: m.answer });
      }
      return true;
    }
    if (m.type !== "error" || m.requestId === undefined) return false;
    if (m.requestId === this.request?.id) {
      this.request.cancel();
      this.request = null;
      // A refusal of the request: an older server that does not know it (or no model); the lens says so.
      if (!this.data) this.stateNow = "unsupported";
      this.no++;
      this.changed();
      return true;
    }
    if (m.requestId === this.previewRequest) {
      this.previewRequest = null;
      this.changed();
      return true;
    }
    if (m.requestId === this.writeRequest) {
      this.writeRequest = null;
      this.changed({ kind: "domainFailed", message: m.message });
      return true;
    }
    if (m.requestId === this.layerPreviewRequest) {
      this.layerPreviewRequest = null;
      this.changed();
      return true;
    }
    if (m.requestId === this.layerWriteRequest) {
      this.layerWriteRequest = null;
      this.changed({ kind: "layersFailed", message: m.message });
      return true;
    }
    if (m.requestId === this.coverageRequest) {
      this.coverageRequest = null;
      this.changed({ kind: "coverageRefused", message: m.message });
      return true;
    }
    if (m.requestId === this.parts?.requestId) {
      this.parts.cancel();
      this.parts = null;
      this.changed({ kind: "partsRefused", message: m.message });
      return true;
    }
    return false;
  }

  /** Stops waiting (the connection is new). */
  reset(): void {
    this.request?.cancel();
    this.request = null;
    this.parts?.cancel();
    this.parts = null;
    this.previewRequest = null;
    this.writeRequest = null;
    this.layerPreviewRequest = null;
    this.layerWriteRequest = null;
  }
}
