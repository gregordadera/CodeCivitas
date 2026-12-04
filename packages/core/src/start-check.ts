/**
 * The start check: when a solution opens, is AICB set up and has it analysed the solution
 * in an active session, and is the city planned? Pure: from the model status (`ModelStatus.start` with the facts of
 * this start, `planning`, `freshness`) and the time, never from the DOM or the file system.
 *
 * What it decides, step by step, model first:
 * - **model**: whether the analysis shown comes from an active AICB session, else what is open and the action for it:
 *   set AICB up (`setup`), start the analysis (`analyse`, way 2) or ask the agent (`askAgent`, way 1, where CodeCivitas
 *   cannot see the agent's AICB). A model file alone never vouches for a session.
 * - **planning**: once a model is shown, whether the city has a saved plan for every district and type an agent may
 *   plan; else `plan`, which the agent starts only after the user agreed.
 *
 * "Done" is a state, never a click: the model step is done when a session vouched for the model shown (an export of
 * this server, a model file the agent wrote while it ran, or an earlier start that showed this very file), the planning
 * step when nothing is open. "Later" closes the prompt for this start only; the next start checks again.
 */

import type { ModelStatus, PlanningState, StartInfo } from "./protocol.js";

/** The AICB package on NuGet (a .NET tool), installed and updated with `dotnet tool`; the same lines as the command's help. */
export const AICB_TOOL = "aicb-roslyn-mcp";
export const AICB_INSTALL = `dotnet tool install -g ${AICB_TOOL}`;
export const AICB_UPDATE = `dotnet tool update -g ${AICB_TOOL}`;
/** The command an agent starts AICB with, as a second MCP server beside CodeCivitas. */
export const AICB_MCP_COMMAND = "aicb mcp";
/**
 * The variable that entry needs in its environment: AICB's lean tool set plus `export_model`, which is outside AICB's
 * default set. Without it the agent's AICB cannot write the model file.
 */
export const AICB_AGENT_TOOLS = "AICB_MCP_TOOLS=lean,model-export";

export type StartStep = "model" | "planning";

/** What the prompt offers: set AICB up, start the analysis (way 2), ask the agent, have the city planned. */
export type StartAction = "setup" | "analyse" | "askAgent" | "plan";

/**
 * - `running`: an analysis runs (way 2, or a city being built); `progress` when known.
 * - `waiting`: way 1 right after the start without a model: the agent may be analysing already (it was told to).
 * - `asked`: the user asked the agent in this start; the answer has not come yet.
 * - `setup`: AICB is not set up (not found, or it could not start).
 * - `failed`: the last analysis failed, or its file cannot be read.
 * - `missing`: no analysis has come (way 1, or a window started without AICB).
 * - `unconfirmed`: a model is shown, but no active AICB session vouched for it.
 * - `done`: an active session vouched for the model shown, or the user chose to bring it without AICB (`off`).
 */
export type ModelFinding = "running" | "waiting" | "asked" | "setup" | "failed" | "missing" | "unconfirmed" | "done";

export interface StartModelCheck {
  finding: ModelFinding;
  /** The action the prompt leads with; absent when there is nothing to do but wait. */
  action?: Exclude<StartAction, "plan">;
  /** "Set up AICB" beside the action (way 1: CodeCivitas cannot tell whether the agent has AICB). */
  setup?: true;
  /** 0..1 while an analysis runs, when known. */
  progress?: number;
  /** When the running analysis started or the user asked (ms since 1970). */
  since?: number;
  /** Why it failed or AICB could not start, as the server or AICB said it. */
  problem?: string;
  /** A model is shown (the city is not the building land). */
  shown?: true;
  /** When the analysis shown was made (ISO), when a model is shown and the server says. */
  shownFrom?: string;
  /** How the session vouched for the model shown, when done by one. */
  confirmed?: StartInfo["confirmed"];
}

/**
 * - `running`: an agent plans now. `asked`: the user agreed in this start, the agent has not begun.
 * - `unplanned`: no district or type an agent may plan has a saved plan: the city shows the automatic layout.
 * - `partial`: some have one. `done`: nothing is open.
 */
export type PlanningFinding = "running" | "asked" | "unplanned" | "partial" | "done";

export interface StartPlanningCheck {
  finding: PlanningFinding;
  action?: "plan";
  planning: PlanningState;
  /** When the user agreed (ms since 1970), with `asked`. */
  since?: number;
}

export interface StartCheck {
  aicb: StartInfo["aicb"];
  model: StartModelCheck;
  /** Null until a model is shown (planning needs one) or when the server does not say. */
  planning: StartPlanningCheck | null;
  /** The steps not done yet, model first. */
  open: StartStep[];
  /** Something waits for the user: a step offers an action. */
  actionable: boolean;
  /** The prompt shows: something waits for the user and they did not choose "Later" in this start. */
  prompt: boolean;
  /** Both steps are done (nothing open). */
  done: boolean;
  /** The user chose "Later" in this start, in some window. */
  later: boolean;
  /** When the result changes by time alone (ms since 1970): the end of the agent's grace or of an ask's wait. */
  recheckAt?: number;
}

/**
 * Way 1 without a model: this long after the start the window only waits, since the agent was told to analyse when it
 * opened the solution, and CodeCivitas cannot see the agent's AICB at work. Then it offers to ask the agent.
 */
export const AGENT_GRACE_MS = 60_000;
/** An ask for an analysis waits this long for the model before the prompt offers to ask again (a large one takes minutes). */
export const MODEL_ASK_WAIT_MS = 10 * 60_000;
/** An agreement to plan waits this long for the agent's first survey before the prompt offers it again. */
export const PLANNING_ASK_WAIT_MS = 3 * 60_000;

/** The facts of the start in `status`, or null: no solution open (the sample, a model file on its own), or an older server. */
export function startInfoOf(status: ModelStatus): StartInfo | null {
  const s = status.start;
  if (!s || status.solution === null || status.solution === undefined) return null;
  return s;
}

/** The start check of `status` at `now` (ms since 1970); null without a solution or from an older server. */
export function startCheck(status: ModelStatus, now: number): StartCheck | null {
  const info = startInfoOf(status);
  if (!info) return null;
  let recheckAt: number | undefined;
  const until = (at: number) => {
    if (at > now && (recheckAt === undefined || at < recheckAt)) recheckAt = at;
  };
  const askedAt = (at: number | undefined, wait: number): number | undefined => {
    if (at === undefined || now - at >= wait) return undefined;
    until(at + wait);
    return at;
  };
  const model = modelCheck(status, info, now, askedAt, until);
  const planning = planningCheck(status, info, askedAt);
  const open: StartStep[] = [];
  if (model.finding !== "done") open.push("model");
  if (planning && planning.finding !== "done") open.push("planning");
  const actionable = model.action !== undefined || planning?.action !== undefined;
  const check: StartCheck = {
    aicb: info.aicb,
    model,
    planning,
    open,
    actionable,
    prompt: actionable && info.later !== true,
    done: open.length === 0 && planning !== null,
    later: info.later === true,
  };
  if (recheckAt !== undefined) check.recheckAt = recheckAt;
  return check;
}

function modelCheck(
  status: ModelStatus,
  info: StartInfo,
  now: number,
  askedAt: (at: number | undefined, wait: number) => number | undefined,
  until: (at: number) => void,
): StartModelCheck {
  const shownFrom = status.state === "ready" ? status.freshness?.analyzedAt : undefined;
  const base: Pick<StartModelCheck, "shown" | "shownFrom"> = { ...(status.state === "ready" ? { shown: true as const } : {}), ...(shownFrom ? { shownFrom } : {}) };
  const done = (): StartModelCheck => ({ finding: "done", ...base, ...(info.confirmed ? { confirmed: info.confirmed } : {}) });
  const running = (): StartModelCheck => {
    const r: StartModelCheck = { finding: "running", ...base };
    const fresh = status.state === "ready" ? status.freshness : undefined;
    if (status.state === "waiting" && status.progress !== undefined) r.progress = status.progress;
    if (fresh?.runningSince !== undefined) r.since = fresh.runningSince;
    return r;
  };
  const problem = (text: string | undefined): Pick<StartModelCheck, "problem"> => (text ? { problem: text } : {});
  const state = status.state;
  switch (info.aicb) {
    case "own": {
      // AICB could not start: nothing analyses this solution until it is set up (installed or updated).
      if (info.aicbFailed !== undefined && !info.confirmed?.now) return { finding: "setup", action: "setup", ...base, ...problem(info.aicbFailed) };
      if (state === "none" || state === "waiting" || state === "loading") return running();
      if (state === "error") return { finding: "failed", action: "analyse", ...problem(status.message) };
      const fresh = status.freshness;
      // A model this start's export brought stays done while AICB runs again (unless that later run failed); a new
      // run after a failure ("Start analysis") shows its progress instead of the failure before it.
      if (info.confirmed?.now && fresh?.failed === undefined) return done();
      if (fresh?.running) return running();
      if (fresh?.failed !== undefined) return { finding: "failed", action: "analyse", ...base, ...problem(fresh.failed) };
      if (info.confirmed) return done();
      return { finding: "unconfirmed", action: "analyse", ...base };
    }
    case "missing":
      return { finding: "setup", action: "setup", ...base };
    case "off":
      // Started without AICB on purpose: the user brings the model; a model shown is theirs to judge.
      if (state === "ready") return done();
      if (state === "loading") return running();
      return { finding: state === "error" ? "failed" : "missing", action: "setup", ...(state === "error" ? problem(status.message) : {}) };
    case "agent": {
      if (state === "ready" && info.confirmed) return done();
      if (state === "loading") return running();
      const asked = askedAt(info.asked?.model, MODEL_ASK_WAIT_MS);
      if (asked !== undefined) return { finding: "asked", since: asked, ...base };
      if (state === "ready") return { finding: "unconfirmed", action: "askAgent", setup: true, ...base };
      if (state === "error") return { finding: "failed", action: "askAgent", setup: true, ...problem(status.message) };
      // No model yet: the agent heard at the start that it should analyse. Wait a while before offering to ask it.
      const graceEnd = info.openedAt + AGENT_GRACE_MS;
      if (now < graceEnd) {
        until(graceEnd);
        return { finding: "waiting", since: info.openedAt };
      }
      return { finding: "missing", action: "askAgent", setup: true };
    }
  }
}

function planningCheck(status: ModelStatus, info: StartInfo, askedAt: (at: number | undefined, wait: number) => number | undefined): StartPlanningCheck | null {
  const planning = status.state === "ready" ? status.planning : undefined;
  if (!planning) return null;
  const open = planning.openDistricts + planning.openTypes;
  if (open === 0) return { finding: "done", planning };
  if (planning.active) return { finding: "running", planning };
  const asked = askedAt(info.asked?.planning, PLANNING_ASK_WAIT_MS);
  if (asked !== undefined) return { finding: "asked", planning, since: asked };
  const none = planning.openDistricts === planning.districts && planning.openTypes === planning.types;
  return { finding: none ? "unplanned" : "partial", action: "plan", planning };
}

/** May the user ask the agent for this step now? Not when an ask still waits (two windows ask once). */
export function canAsk(check: StartCheck | null, step: StartStep): boolean {
  if (!check) return false;
  if (step === "model") return check.model.action === "askAgent";
  return check.planning?.action === "plan";
}
