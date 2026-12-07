/**
 * The start check: who brings the analysis, whether the model shown was vouched for by a session, and the user's
 * "Later" and "Ask the agent" in the window, until the agent's `look` reads them.
 */

import {
  type ModelStatus,
  type ServerMessage,
  canAsk,
  startCheck,
  type StartInfo,
  type StartStep,
} from "@codecivitas/core";
import type { ViewHub } from "../hub.js";
import { exportCall } from "../freshness-look.js";
import { StartKeeper, startAskLines } from "../start-check.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type StartDeskHost = Pick<
  ServerHost,
  | "closed"
  | "createdAt"
  | "exportInclude"
  | "loadedFile"
  | "modelPathFor"
  | "settings"
  | "solution"
>;

export class StartDesk {
  constructor(private readonly host: StartDeskHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** The start check: the facts of this start per solution, "Later" and the asks of the user. */
  readonly starts = new StartKeeper();
  /** An agent started this server over MCP (`servesAgent`): way 1 with the agent's own AICB. */
  private agentHost = false;

  // --- start check ----------------------------------------------------------------------------------------

  /**
   * An agent started this server over MCP (`createMcpServer`): the agent writes the model with its own AICB, which
   * CodeCivitas cannot see, so the start check offers to ask the agent.
   */
  servesAgent(): void {
    if (this.agentHost) return;
    this.agentHost = true;
    if (this.host.solution) this.hub.setStatus({ ...this.hub.status });
  }

  /** The asks of the user in the start check that no `look` gave the agent yet (for the line of every tool result). */
  get startAsksUnread(): ReadonlySet<StartStep> {
    return this.starts.unread;
  }

  /** Who brings the analysis of the solution open (`StartInfo.aicb`). */
  private get aicbWay(): StartInfo["aicb"] {
    if (this.options.modelProvider) return "own";
    if (this.agentHost) return "agent";
    return this.options.aicbAbsent ?? "off";
  }

  /** The facts of this start for `ModelStatus.start`: null without a solution. */
  startInfo(status: ModelStatus): StartInfo | null {
    const solution = this.host.solution;
    if (!solution) return null;
    const loaded = this.host.loadedFile;
    // Only the solution's own model file counts, and only while it is shown.
    const shown = status.state === "ready" && loaded && loaded.path === this.host.modelPathFor(solution.path) ? loaded.mtimeMs : null;
    let kept = null;
    try {
      kept = shown !== null ? (this.host.settings()?.analysisConfirmed ?? null) : null;
    } catch {
      // Settings that cannot be read vouch for nothing.
    }
    return this.starts.info(this.aicbWay, shown, kept);
  }

  /** The status again, with the facts of the start as they are now. */
  startChanged(): void {
    if (this.host.solution && !this.host.closed) this.hub.setStatus({ ...this.hub.status });
  }

  /**
   * A session vouched for the solution's model file shown now: kept for this start and with the solution's settings
   * (while that very file stays, the next start counts it too).
   */
  confirmAnalysis(by: "export" | "agent", path: string): void {
    const solution = this.host.solution;
    const loaded = this.host.loadedFile;
    if (!solution || !loaded || loaded.path !== path || path !== this.host.modelPathFor(solution.path)) return;
    const kept = this.starts.confirm(by, loaded.mtimeMs);
    if (!kept) return;
    try {
      this.host.settings()?.setAnalysisConfirmed(kept);
    } catch (e) {
      this.options.log?.(`the confirmed analysis could not be kept: ${(e as Error).message}`);
    }
  }

  /**
   * Way 1 or a window without AICB: a model file of the solution shown for the first time. Written while this server
   * ran, an active session wrote it (the agent's AICB, as asked at the open); an older file proves no session.
   */
  modelFileShown(path: string, fileTime: number): void {
    if (this.options.modelProvider || !this.host.solution || path !== this.host.modelPathFor(this.host.solution.path)) return;
    // File times may be rounded to seconds (and two seconds on FAT).
    if (fileTime >= this.host.createdAt - 2000) this.confirmAnalysis("agent", path);
  }

  /** The window's "Later" and "Ask the agent" of the start check. */
  startCheckRequest(message: { type: "startCheck.later" } | { type: "startCheck.ask"; step: StartStep }, fromUser: boolean, reply: (m: ServerMessage) => void): void {
    if (!this.host.solution || this.host.closed) return;
    if (message.type === "startCheck.later") {
      if (this.starts.later()) {
        this.options.log?.("start check: later, for this start");
        this.startChanged();
      }
      return;
    }
    if (!fromUser) {
      reply({ type: "error", code: "forbidden", message: "Only the user asks the agent, in the CodeCivitas window in a browser." });
      return;
    }
    // One ask per step while it waits: a second window, or a second click, sends nothing more.
    if (!canAsk(startCheck(this.hub.status, Date.now()), message.step)) return;
    this.starts.ask(message.step);
    this.options.log?.(`start check: the user asked the agent ${message.step === "model" ? "to check AICB and analyse" : "to plan the city"}`);
    this.startChanged();
  }

  /** The lines of `look` for what the user asked the agent in the start check; then the asks count as read. */
  startAskLook(): string[] {
    const solution = this.host.solution;
    if (!solution) return [];
    const check = startCheck(this.hub.status, Date.now());
    const modelAt = check?.model.finding === "asked" ? this.starts.askedAt("model") : undefined;
    const planningAt = check?.planning?.finding === "asked" ? this.starts.askedAt("planning") : undefined;
    const lines = startAskLines({
      model: modelAt !== undefined ? { askedAt: modelAt, call: this.agentHost ? exportCall(solution.path, this.host.modelPathFor(solution.path), { include: this.host.exportInclude() }) : null } : null,
      planning: planningAt !== undefined ? { askedAt: planningAt, state: this.hub.status.planning } : null,
    });
    this.starts.read();
    return lines;
  }

  /** The user agreed in the start check that the agent plans now, and it has not begun. */
  get planningAgreed(): boolean {
    return startCheck(this.hub.status, Date.now())?.planning?.finding === "asked";
  }
}
