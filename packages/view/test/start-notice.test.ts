// The window's start check: the words of the prompt in English and German, its buttons (model
// first), the note in the location bar, and when the prompt shows in a window: blocked, "Later", reopened, acted, done.
import { afterEach, describe, expect, it } from "vitest";
import { startCheck, type ModelStatus, type PlanningState, type StartCheck, type StartInfo } from "@codecivitas/core";
import { setLocale } from "../src/i18n/i18n.js";
import { DONE_LINGER_MS, StartPrompt, startChatText, startHintView, startNoticeView } from "../src/app/start-notice.js";

const NOW = Date.parse("2026-12-02T10:00:00Z");
const plan = (over: Partial<PlanningState> = {}): PlanningState => ({ districts: 12, openDistricts: 12, types: 300, openTypes: 300, tokens: 21_400, active: false, ...over });
const info = (aicb: StartInfo["aicb"], over: Partial<StartInfo> = {}): StartInfo => ({ aicb, openedAt: NOW - 600_000, ...over });
function check(state: ModelStatus["state"], start: StartInfo, extra: Partial<ModelStatus> = {}): StartCheck {
  const s: ModelStatus = { state, solution: "C:/src/Shop.sln", start, ...(state === "ready" ? { freshness: { analyzedAt: "2026-11-30T08:00:00Z", changedFiles: 0, examples: [], auto: false }, planning: plan({ openDistricts: 0, openTypes: 0 }) } : {}), ...extra };
  return startCheck(s, NOW)!;
}
const words = (agent: string | null = "Claude", expanded: "setup" | "plan" | null = null) => ({ agent, now: NOW, expanded });

afterEach(() => setLocale("en"));

describe("the prompt in words", () => {
  it("leads with the model's action when both steps are open, planning follows as the next step", () => {
    const c = check("ready", info("agent"), { planning: plan() });
    const v = startNoticeView(c, words());
    expect(v.title).toBe("Open for this solution");
    expect(v.lines.map((l) => l.step)).toEqual(["model", "planning"]);
    expect(v.lines[0]!.text).toContain("No AICB session has confirmed it");
    expect(v.lines[0]!.text).toContain("a model file alone does not");
    expect(v.lines[1]!.text).toMatch(/^Then: The city shows the automatic layout/);
    expect(v.buttons.map((b) => b.id)).toEqual(["askModel", "setup", "plan", "later"]);
    expect(v.buttons.filter((b) => b.primary).map((b) => b.id)).toEqual(["askModel"]);
    expect(v.buttons[0]!.label).toBe("Ask Claude");
  });

  it("says the same in German, with 'your agent' when the agent is not known", () => {
    setLocale("de");
    const c = check("ready", info("agent"), { planning: plan() });
    const v = startNoticeView(c, words(null));
    expect(v.title).toBe("Noch offen für diese Solution");
    expect(v.lines[0]!.text).toContain("eine Modelldatei allein genügt nicht");
    expect(v.buttons.map((b) => b.label)).toEqual(["Deinen Agenten beauftragen", "AICB einrichten", "Stadt planen lassen", "Später"]);
  });

  it("way 2: progress while AICB analyses, the failure with 'Start analysis', setup when AICB is missing", () => {
    const running = startNoticeView(check("waiting", info("own"), { progress: 0.42 }), words());
    expect(running.lines[0]).toMatchObject({ tone: "wait", progress: 0.42 });
    expect(running.lines[0]!.text).toBe("AICB is analysing the solution (42 %).");
    const failed = startNoticeView(check("error", info("own"), { message: "MSBuild could not load the solution" }), words());
    expect(failed.lines[0]!.text).toBe("The analysis failed: MSBuild could not load the solution.");
    expect(failed.buttons[0]).toMatchObject({ id: "analyse", label: "Start analysis", primary: true });
    const missing = startNoticeView(check("ready", info("missing")), { ...words(), expanded: "setup" });
    expect(missing.lines[0]!.text).toContain("AICB is not installed");
    expect(missing.details).toContainEqual({ code: "dotnet tool install -g aicb-roslyn-mcp" });
    expect(missing.details).toContainEqual({ code: "dotnet tool update -g aicb-roslyn-mcp" });
    // Without a model the city is the building land, and the line says so instead of "the last analysis".
    expect(startNoticeView(check("waiting", info("missing")), words()).lines[0]!.text).toBe("AICB is not installed, so nothing analyses this solution: the city shows the building land.");
  });

  it("way 1: setting AICB up names the MCP command; asking shows the time and waits", () => {
    const setup = startNoticeView(check("ready", info("agent")), words("Codex", "setup"));
    expect(setup.details[0]).toEqual({ text: "Codex needs AICB as a second MCP server, set up like CodeCivitas, with this command:" });
    expect(setup.details).toContainEqual({ code: "aicb mcp" });
    // Plain `aicb mcp` does not list export_model: the entry needs the variable that switches the export tools on.
    expect(setup.details).toContainEqual({ code: "AICB_MCP_TOOLS=lean,model-export" });
    expect(setup.details).toContainEqual({ text: "and this variable in the environment of that entry, so AICB offers its export tools:" });
    const asked = startNoticeView(check("ready", info("agent", { asked: { model: NOW - 60_000 } })), words("Codex"));
    expect(asked.lines[0]).toMatchObject({ tone: "wait", progress: "unknown" });
    expect(asked.lines[0]!.text).toMatch(/^You asked Codex at .+ to check AICB and analyse the solution\./);
    expect(asked.buttons.map((b) => b.id)).toEqual(["later"]);
  });

  it("'Have the city planned' shows what is open and the cost first, then 'Agree'", () => {
    const c = check("ready", info("own", { confirmed: { by: "export", at: "2026-12-02T09:00:00Z", now: true } }), { planning: plan({ openDistricts: 4, openTypes: 120 }) });
    const closed = startNoticeView(c, words());
    expect(closed.buttons.map((b) => b.id)).toEqual(["plan", "later"]);
    expect(closed.buttons[0]!.label).toBe("Continue planning");
    const open = startNoticeView(c, words("Claude", "plan"));
    expect(open.details).toEqual([{ text: "Open: 4 of 12 districts and 120 of 300 types." }, { text: "Planning costs Claude about 21,000 tokens; Claude plans only after you agree." }]);
    expect(open.buttons.map((b) => b.id)).toEqual(["agree", "cancel", "later"]);
    expect(open.buttons[0]).toMatchObject({ label: "Agree and ask Claude", primary: true });
    expect(startChatText("planning", c)).toBe("Please plan the CodeCivitas city now; I agree to the cost of about 21,000 tokens (codecivitas_look says what is open).");
  });

  it("leaves out a kind the city has none of", () => {
    const c = check("ready", info("own", { confirmed: { by: "export", at: "x", now: true } }), { planning: plan({ districts: 0, openDistricts: 0, types: 6, openTypes: 6, tokens: 420 }) });
    const v = startNoticeView(c, words("Claude", "plan"));
    expect(v.lines[1]!.text).toBe("The city shows the automatic layout; nothing is planned yet: 6 types are open.");
    expect(v.details[0]).toEqual({ text: "Open: 6 of 6 types." });
    setLocale("de");
    expect(startNoticeView(c, words("Claude")).lines[1]!.text).toBe("Die Stadt zeigt die automatische Anordnung; geplant ist noch nichts: 6 Typen sind offen.");
  });

  it("the note in the location bar names the open step", () => {
    expect(startHintView(check("ready", info("missing")), null)?.text).toBe("Set up AICB");
    expect(startHintView(check("ready", info("agent"), { planning: plan() }), "Claude")?.text).toBe("AICB not confirmed · 1 more step");
    expect(startHintView(check("ready", info("agent", { confirmed: { by: "agent", at: "x" } }), { planning: plan() }), "Claude")?.text).toBe("City not planned");
    expect(startHintView(check("ready", info("agent", { asked: { model: NOW } })), "Claude")?.text).toBe("Asked Claude");
    setLocale("de");
    expect(startHintView(check("ready", info("agent", { confirmed: { by: "agent", at: "x" } }), { planning: plan() }), null)?.text).toBe("Stadt nicht geplant");
    // Nothing open: no note.
    expect(startHintView(check("ready", info("off")), null)).toBeNull();
  });
});

describe("when the prompt shows in a window", () => {
  const open = () => check("ready", info("agent"), { planning: plan() });
  const later = () => check("ready", info("agent", { later: true }), { planning: plan() });

  it("waits while something holds the foot of the city, and shows the note instead", () => {
    const p = new StartPrompt();
    expect(p.update(open(), true, NOW)).toEqual({ prompt: false, hint: true });
    expect(p.update(open(), false, NOW)).toEqual({ prompt: true, hint: false });
  });

  it("'Later' closes it here and, through the server, in every window; the note opens it again", () => {
    const p = new StartPrompt();
    p.update(open(), false, NOW);
    p.close();
    // Before the server's answer, and after it (another window gets `later` only).
    expect(p.update(open(), false, NOW)).toEqual({ prompt: false, hint: true });
    expect(p.update(later(), false, NOW)).toEqual({ prompt: false, hint: true });
    const other = new StartPrompt();
    expect(other.update(later(), false, NOW)).toEqual({ prompt: false, hint: true });
    p.reopen();
    expect(p.update(later(), false, NOW).prompt).toBe(true);
    // A window that shows progress after an action closes too when another window chooses "Later".
    const busy = new StartPrompt();
    busy.update(open(), false, NOW);
    busy.acted();
    expect(busy.update(check("ready", info("agent", { asked: { model: NOW } }), { planning: plan() }), false, NOW).prompt).toBe(true);
    expect(busy.update(check("ready", info("agent", { asked: { model: NOW }, later: true }), { planning: plan() }), false, NOW)).toEqual({ prompt: false, hint: true });
  });

  it("after an action it shows the progress, then says done for a moment and goes", () => {
    const p = new StartPrompt();
    p.update(check("ready", info("own"), {}), false, NOW);
    p.acted();
    const running = check("ready", info("own"), { freshness: { analyzedAt: "2026-11-30T08:00:00Z", changedFiles: 1, examples: [], auto: true, running: true } });
    expect(running.prompt).toBe(false);
    expect(p.update(running, false, NOW).prompt).toBe(true);
    const done = check("ready", info("own", { confirmed: { by: "export", at: "2026-12-02T10:00:00Z", now: true } }));
    expect(done.done).toBe(true);
    expect(p.update(done, false, NOW + 1000).prompt).toBe(true);
    expect(startNoticeView(done, words()).title).toBe("Ready for this solution");
    expect(p.update(done, false, NOW + 1000 + DONE_LINGER_MS).prompt).toBe(false);
  });

  it("a done start never shows it, and the sample has no check at all", () => {
    const p = new StartPrompt();
    const done = check("ready", info("agent", { confirmed: { by: "agent", at: "x" } }));
    expect(p.update(done, false, NOW)).toEqual({ prompt: false, hint: false });
    expect(p.update(null, false, NOW)).toEqual({ prompt: false, hint: false });
  });

  it("closes 'what planning costs' when another window agreed meanwhile", () => {
    const p = new StartPrompt();
    p.update(check("ready", info("own", { confirmed: { by: "export", at: "x", now: true } }), { planning: plan() }), false, NOW);
    p.toggle("plan");
    expect(p.expanded).toBe("plan");
    p.update(check("ready", info("own", { confirmed: { by: "export", at: "x", now: true }, asked: { planning: NOW } }), { planning: plan() }), false, NOW);
    expect(p.expanded).toBeNull();
  });
});
