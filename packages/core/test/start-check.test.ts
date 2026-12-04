// The start check: every case of the acceptance as pure logic. With and without AICB,
// with the last analysis and without a model, with an unplanned, partly and fully planned city, with an unknown state
// of the agent; "Later" twice across starts, then done; the sample and a model file on its own have none.
import { describe, expect, it } from "vitest";
import {
  AGENT_GRACE_MS,
  canAsk,
  MODEL_ASK_WAIT_MS,
  PLANNING_ASK_WAIT_MS,
  startCheck,
  type ModelStatus,
  type PlanningState,
  type StartInfo,
} from "../src/index.js";

const NOW = Date.parse("2026-12-02T10:00:00Z");
const SOLUTION = "C:/src/Shop.sln";

const plan = (over: Partial<PlanningState> = {}): PlanningState => ({ districts: 12, openDistricts: 12, types: 300, openTypes: 300, tokens: 21_000, active: false, ...over });
const PLANNED = plan({ openDistricts: 0, openTypes: 0 });

function status(state: ModelStatus["state"], start: StartInfo | undefined, extra: Partial<ModelStatus> = {}): ModelStatus {
  return { state, solution: SOLUTION, ...(start ? { start } : {}), ...extra };
}
const ready = (start: StartInfo, extra: Partial<ModelStatus> = {}) => status("ready", start, { planning: PLANNED, freshness: { analyzedAt: "2026-11-30T08:00:00Z", changedFiles: 0, examples: [], auto: start.aicb === "own" }, ...extra });
const start = (aicb: StartInfo["aicb"], over: Partial<StartInfo> = {}): StartInfo => ({ aicb, openedAt: NOW - 5 * 60_000, ...over });
const confirmedNow = { by: "export" as const, at: "2026-12-02T09:58:00Z", now: true as const };

describe("no start check without a solution", () => {
  it("leaves the sample, a model file on its own and an older server alone", () => {
    // The sample and a model file opened on their own: no solution, and the server sends no start.
    expect(startCheck({ state: "ready", solution: null, planning: plan() }, NOW)).toBeNull();
    expect(startCheck({ state: "ready", solution: null, start: start("own"), planning: plan() }, NOW)).toBeNull();
    // An older server: no start in the status.
    expect(startCheck(status("ready", undefined, { planning: plan() }), NOW)).toBeNull();
  });
});

describe("AICB and the analysis", () => {
  it("way 2: an export that runs shows progress and asks nothing; the one that brought the model makes it done", () => {
    const running = startCheck(status("waiting", start("own"), { progress: 0.4, message: "Analyzing documents" }), NOW)!;
    expect(running.model).toMatchObject({ finding: "running", progress: 0.4 });
    expect(running.model.action).toBeUndefined();
    expect(running.prompt).toBe(false);
    expect(running.open).toEqual(["model"]);
    // The model of the last start is shown while the new export runs: still running, nothing to do.
    const behind = startCheck(ready(start("own"), { freshness: { analyzedAt: "2026-11-30T08:00:00Z", changedFiles: 3, examples: [], auto: true, running: true, runningSince: NOW - 4000 } }), NOW)!;
    expect(behind.model).toMatchObject({ finding: "running", since: NOW - 4000, shownFrom: "2026-11-30T08:00:00Z" });
    const done = startCheck(ready(start("own", { confirmed: confirmedNow })), NOW)!;
    expect(done.model.finding).toBe("done");
    expect(done.done).toBe(true);
    expect(done.prompt).toBe(false);
  });

  it("way 2 without AICB: not found or unable to start offers to set it up, also with the last analysis shown", () => {
    const missing = startCheck(ready(start("missing")), NOW)!;
    expect(missing.model).toMatchObject({ finding: "setup", action: "setup", shownFrom: "2026-11-30T08:00:00Z" });
    expect(missing.prompt).toBe(true);
    const failedStart = startCheck(status("waiting", start("own", { aicbFailed: "AICB 0.5.100 is too old." })), NOW)!;
    expect(failedStart.model).toMatchObject({ finding: "setup", action: "setup", problem: "AICB 0.5.100 is too old." });
    const failedStartShown = startCheck(ready(start("own", { aicbFailed: "not found" })), NOW)!;
    expect(failedStartShown.model).toMatchObject({ finding: "setup", action: "setup" });
  });

  it("way 2: a failed export offers to start the analysis again, without a model and beside the last one", () => {
    const none = startCheck(status("error", start("own"), { message: "MSBuild could not load the solution" }), NOW)!;
    expect(none.model).toMatchObject({ finding: "failed", action: "analyse", problem: "MSBuild could not load the solution" });
    const shown = startCheck(ready(start("own", { confirmed: { by: "export", at: "2026-11-30T08:00:00Z" } }), { freshness: { analyzedAt: "2026-11-30T08:00:00Z", changedFiles: 2, examples: [], auto: true, failed: "export_model timed out" } }), NOW)!;
    expect(shown.model).toMatchObject({ finding: "failed", action: "analyse", problem: "export_model timed out" });
    expect(shown.prompt).toBe(true);
    // "Start analysis" after the failure: the new run shows its progress, not the failure before it.
    const again = startCheck(ready(start("own"), { freshness: { analyzedAt: "2026-11-30T08:00:00Z", changedFiles: 2, examples: [], auto: false, failed: "export_model timed out", running: true, runningSince: NOW - 1000 } }), NOW)!;
    expect(again.model).toMatchObject({ finding: "running", since: NOW - 1000 });
    expect(again.model.action).toBeUndefined();
    // An export of this start that brought the model wins over a failure of AICB's start reported before it.
    const after = startCheck(ready(start("own", { confirmed: confirmedNow, aicbFailed: "crashed once" })), NOW)!;
    expect(after.model.finding).toBe("done");
  });

  it("way 1: a model file alone does not confirm a session; one written in this start or confirmed before does", () => {
    // The agent's mode with the last analysis on disk: CodeCivitas cannot see the agent's AICB.
    const unconfirmed = startCheck(ready(start("agent")), NOW)!;
    expect(unconfirmed.model).toMatchObject({ finding: "unconfirmed", action: "askAgent", setup: true });
    expect(unconfirmed.prompt).toBe(true);
    expect(canAsk(unconfirmed, "model")).toBe(true);
    // The same file once vouched for by a session (an earlier start): done.
    const kept = startCheck(ready(start("agent", { confirmed: { by: "agent", at: "2026-11-30T08:01:00Z" } })), NOW)!;
    expect(kept.model).toMatchObject({ finding: "done", confirmed: { by: "agent" } });
    // Written while this server ran.
    expect(startCheck(ready(start("agent", { confirmed: { by: "agent", at: "2026-12-02T09:59:00Z", now: true } })), NOW)!.model.finding).toBe("done");
  });

  it("way 1 without a model: waits for the agent a while, then offers to ask it; an ask waits, then may be repeated", () => {
    const opened = NOW - 10_000;
    const early = startCheck(status("waiting", start("agent", { openedAt: opened })), NOW)!;
    expect(early.model).toMatchObject({ finding: "waiting", since: opened });
    expect(early.prompt).toBe(false);
    expect(early.recheckAt).toBe(opened + AGENT_GRACE_MS);
    const late = startCheck(status("waiting", start("agent", { openedAt: opened })), opened + AGENT_GRACE_MS)!;
    expect(late.model).toMatchObject({ finding: "missing", action: "askAgent", setup: true });
    expect(late.prompt).toBe(true);
    const askedAt = NOW - 1000;
    const asked = startCheck(status("waiting", start("agent", { openedAt: opened - AGENT_GRACE_MS, asked: { model: askedAt } })), NOW)!;
    expect(asked.model).toMatchObject({ finding: "asked", since: askedAt });
    expect(asked.prompt).toBe(false);
    // Two windows: the second cannot ask again while the first ask waits.
    expect(canAsk(asked, "model")).toBe(false);
    expect(asked.recheckAt).toBe(askedAt + MODEL_ASK_WAIT_MS);
    const stale = startCheck(status("waiting", start("agent", { openedAt: opened - AGENT_GRACE_MS, asked: { model: askedAt } })), askedAt + MODEL_ASK_WAIT_MS)!;
    expect(stale.model.finding).toBe("missing");
    expect(canAsk(stale, "model")).toBe(true);
  });

  it("way 1: an unreadable model file asks the agent; a city being built only runs", () => {
    expect(startCheck(status("error", start("agent"), { message: "not a model file" }), NOW)!.model).toMatchObject({ finding: "failed", action: "askAgent", problem: "not a model file" });
    expect(startCheck(status("loading", start("agent")), NOW)!.model.finding).toBe("running");
  });

  it("a window started without AICB on purpose: the model it brings counts; without one it says how", () => {
    expect(startCheck(ready(start("off")), NOW)!.model.finding).toBe("done");
    expect(startCheck(status("waiting", start("off")), NOW)!.model).toMatchObject({ finding: "missing", action: "setup" });
  });
});

describe("the planning of the city", () => {
  it("unplanned, partly and fully planned; an agent at it; an agreement that waits", () => {
    const confirmed = { confirmed: confirmedNow };
    const unplanned = startCheck(ready(start("own", confirmed), { planning: plan() }), NOW)!;
    expect(unplanned.planning).toMatchObject({ finding: "unplanned", action: "plan" });
    expect(unplanned.prompt).toBe(true);
    expect(unplanned.open).toEqual(["planning"]);
    const partial = startCheck(ready(start("own", confirmed), { planning: plan({ openDistricts: 3, openTypes: 40 }) }), NOW)!;
    expect(partial.planning).toMatchObject({ finding: "partial", action: "plan" });
    const full = startCheck(ready(start("own", confirmed), { planning: PLANNED }), NOW)!;
    expect(full.planning?.finding).toBe("done");
    expect(full.done).toBe(true);
    const active = startCheck(ready(start("own", confirmed), { planning: plan({ openDistricts: 5, active: true }) }), NOW)!;
    expect(active.planning?.finding).toBe("running");
    expect(active.prompt).toBe(false);
    const agreed = startCheck(ready(start("agent", { ...confirmed, asked: { planning: NOW - 1000 } }), { planning: plan() }), NOW)!;
    expect(agreed.planning).toMatchObject({ finding: "asked", since: NOW - 1000 });
    expect(canAsk(agreed, "planning")).toBe(false);
    expect(agreed.recheckAt).toBe(NOW - 1000 + PLANNING_ASK_WAIT_MS);
  });

  it("needs a model: none while the analysis runs or failed", () => {
    expect(startCheck(status("waiting", start("own"), { planning: plan() }), NOW)!.planning).toBeNull();
    expect(startCheck(status("error", start("own"), { planning: plan() }), NOW)!.planning).toBeNull();
  });

  it("both open: the model's step leads, planning follows", () => {
    const both = startCheck(ready(start("agent"), { planning: plan() }), NOW)!;
    expect(both.open).toEqual(["model", "planning"]);
    expect(both.model.action).toBe("askAgent");
    expect(both.planning?.action).toBe("plan");
    expect(both.prompt).toBe(true);
  });
});

describe("Later, a new start, done", () => {
  it("Later closes the prompt for this start; every new start offers what is open again, until it is done", () => {
    const first = (later: boolean) => startCheck(ready(start("agent", later ? { later: true } : {}), { planning: plan() }), NOW)!;
    // Start 1: open, then "Later".
    expect(first(false).prompt).toBe(true);
    const postponed = first(true);
    expect(postponed.prompt).toBe(false);
    expect(postponed.actionable).toBe(true);
    expect(postponed.open).toEqual(["model", "planning"]);
    // Start 2: a new process knows no "Later": the prompt is back, and "Later" again.
    expect(first(false).prompt).toBe(true);
    expect(first(true).prompt).toBe(false);
    // Start 3: the agent analysed and planned in start 2; the same file is kept as confirmed: nothing open.
    const done = startCheck(ready(start("agent", { confirmed: { by: "agent", at: "2026-12-02T09:00:00Z" } }), { planning: PLANNED }), NOW)!;
    expect(done.open).toEqual([]);
    expect(done.done).toBe(true);
    expect(done.prompt).toBe(false);
    // "Done" is a state, never a click: Later on a done start changes nothing, a click on Later never makes done.
    expect(startCheck(ready(start("agent", { later: true }), { planning: plan() }), NOW)!.done).toBe(false);
  });
});
