/**
 * The start check in the server: the facts of this start of a solution that the window's
 * prompt decides from (`StartInfo`, in `ModelStatus.start`), and the asks of the user that reach the agent.
 *
 * A start is the first `open` of a solution in this server process. "Later" and the asks hold for it, in every window,
 * so two windows of one solution show one prompt and send one ask; the next start (a new process) checks again.
 * Which session vouched for the model shown is kept per solution in its settings (`SolutionSettings.analysisConfirmed`),
 * so a confirmed analysis stays confirmed while the very file stays. The decision itself is core's (`startCheck`).
 */

import { resolve } from "node:path";
import {
  AICB_AGENT_TOOLS,
  AICB_INSTALL,
  AICB_MCP_COMMAND,
  type PlanningState,
  type StartInfo,
  type StartStep,
} from "@codecivitas/core";
import { TOOL_SURVEY, TOOL_ZONE } from "./tools.js";

/** What this server knows of one solution's start. */
interface StartState {
  openedAt: number;
  later: boolean;
  asked: { model?: number; planning?: number };
  /** The asks no `look` gave the agent yet. */
  unread: Set<StartStep>;
  /** A session vouched for a model shown in this start: the file's time, how, and when. */
  confirmed: { by: "export" | "agent"; at: string; modelTime: number } | null;
}

/** How a session vouched for a model file, kept per solution (`SolutionSettings.analysisConfirmed`). */
export interface AnalysisConfirmed {
  by: "export" | "agent";
  /** When (ISO). */
  at: string;
  /** The time of the model file it vouched for (ms since 1970). */
  modelTime: number;
}

/** The key of a solution: its full path, without case where the file system has none. */
function keyOf(solution: string): string {
  const full = resolve(solution);
  return process.platform === "win32" || process.platform === "darwin" ? full.toLowerCase() : full;
}

export class StartKeeper {
  private readonly starts = new Map<string, StartState>();
  private current: StartState | null = null;
  /** Way 2: why AICB could not start, until it does. */
  private aicbProblem: string | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * A solution opened (null: a model file or the sample, which have no start check). The first open of a solution in
   * this process is its start; opening it again, or coming back to it, keeps "Later" and the asks.
   */
  opened(solution: string | null): void {
    if (solution === null) {
      this.current = null;
      return;
    }
    const key = keyOf(solution);
    let state = this.starts.get(key);
    if (!state) {
      state = { openedAt: this.now(), later: false, asked: {}, unread: new Set(), confirmed: null };
      this.starts.set(key, state);
    }
    this.current = state;
  }

  /** AICB could not start (way 2), or started (null). Returns whether that changed. */
  aicbFailed(message: string | null): boolean {
    const next = message === null ? null : message.trim().slice(0, 300) || "AICB could not start.";
    if (next === this.aicbProblem) return false;
    this.aicbProblem = next;
    return true;
  }

  /**
   * A session vouched for the model file shown now (`modelTime`: its time): an export of this server, or a file that
   * appeared while it ran. Returns what to keep with the solution's settings, or null without an open solution.
   */
  confirm(by: "export" | "agent", modelTime: number): AnalysisConfirmed | null {
    const s = this.current;
    if (!s) return null;
    const at = new Date(this.now()).toISOString();
    s.confirmed = { by, at, modelTime };
    // What the user asked for came; nothing waits for the agent any more.
    s.unread.delete("model");
    return { by, at, modelTime };
  }

  /** "Later" (any window): the prompt stays closed for this start. Returns whether that changed. */
  later(): boolean {
    const s = this.current;
    if (!s || s.later) return false;
    s.later = true;
    return true;
  }

  /** The user asked the agent for a step. The caller checked that the start check offers it now. */
  ask(step: StartStep): boolean {
    const s = this.current;
    if (!s) return false;
    s.asked[step] = this.now();
    s.unread.add(step);
    return true;
  }

  /** The asks no `look` gave the agent yet (for the line at the end of every tool result). */
  get unread(): ReadonlySet<StartStep> {
    return this.current?.unread ?? new Set();
  }

  /** `look` gave the asks: they count as read. */
  read(): void {
    this.current?.unread.clear();
  }

  /** The ask for a step in this start (ms since 1970), if any. */
  askedAt(step: StartStep): number | undefined {
    return this.current?.asked[step];
  }

  /**
   * The facts of this start for `ModelStatus.start`. `shownTime`: the time of the model file shown (null: none);
   * `kept`: what an earlier start kept for this solution. A session vouches for the model shown only when it vouched
   * for this very file.
   */
  info(aicb: StartInfo["aicb"], shownTime: number | null, kept: AnalysisConfirmed | null): StartInfo | null {
    const s = this.current;
    if (!s) return null;
    const info: StartInfo = { aicb, openedAt: s.openedAt };
    if (aicb === "own" && this.aicbProblem !== null) info.aicbFailed = this.aicbProblem;
    if (shownTime !== null) {
      if (s.confirmed && s.confirmed.modelTime === shownTime) info.confirmed = { by: s.confirmed.by, at: s.confirmed.at, now: true };
      else if (kept && kept.modelTime === shownTime) info.confirmed = { by: kept.by, at: kept.at };
    }
    if (s.later) info.later = true;
    if (s.asked.model !== undefined || s.asked.planning !== undefined) info.asked = { ...s.asked };
    return info;
  }
}

/** The one line at the end of every tool result while an ask waits for `look`. */
export function startAskHint(unread: ReadonlySet<StartStep>, look: string): string | null {
  if (unread.size === 0) return null;
  const what = [unread.has("model") ? "check AICB for this solution and analyse it" : null, unread.has("planning") ? "plan the city" : null].filter((x) => x !== null).join(" and ");
  return `The user asked in the window that you ${what}: call ${look}.`;
}

/**
 * The lines of `look` for an ask of the user that waits: the analysis (with the call to make) while no session
 * vouched for the model shown, the planning while something is open.
 */
export function startAskLines(input: {
  model: { askedAt: number; call: string | null } | null;
  planning: { askedAt: number; state: PlanningState | undefined } | null;
}): string[] {
  const lines: string[] = [];
  if (input.model) {
    const how = input.model.call ? `call ${input.model.call} with your AICB tools; the window shows the city when the file is written` : "analyse it with your AICB tools";
    lines.push(
      `The user asked in the window that you check AICB for this solution and analyse it: ${how}. ` +
        `If you have no AICB tools, tell the user how to set AICB up: install it with \`${AICB_INSTALL}\`, add it to your MCP servers with the command \`${AICB_MCP_COMMAND}\` and ${AICB_AGENT_TOOLS} in the environment of that entry (it gives AICB its export tools), then start a new session.`,
    );
  }
  const p = input.planning?.state;
  if (input.planning && p && p.openDistricts + p.openTypes > 0) {
    lines.push(`The user agreed in the window that you plan the city now, at its cost: start with ${TOOL_SURVEY} and send your suggestions with ${TOOL_ZONE}.`);
  }
  return lines;
}
