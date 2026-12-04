/**
 * The window's start check: the prompt "open for this solution" at the foot of the city
 * and the short note in the location bar while the prompt is closed. Pure, no DOM: core decides what is open
 * (`startCheck`); this module says it in words and keeps what the prompt shows in this window.
 *
 * - The prompt shows when something waits for the user, never over a tour, the first flight or the agent's
 *   suggestion, and leaves the city usable. "Later" closes it for this start in every window (the server keeps it); the
 *   note in the location bar names the open step and opens the prompt again.
 * - Once the user acted in this window (started the analysis, asked the agent), the prompt stays and shows the
 *   progress until the step is done, then says so for a moment and goes.
 * - Model first: with both steps open, the model's action leads; planning follows below it.
 */

import {
  AICB_AGENT_TOOLS,
  AICB_INSTALL,
  AICB_MCP_COMMAND,
  AICB_UPDATE,
  type StartCheck,
  type StartModelCheck,
  type StartPlanningCheck,
  type StartStep,
} from "@codecivitas/core";
import { formatDate, formatTime, messages } from "../i18n/i18n.js";
import { formatNumber } from "../ui/number.js";
import { about, planningLine } from "../ui/planning-line.js";

const t = messages("start-check", {
  title: { en: "Open for this solution", de: "Noch offen für diese Solution" },
  titleDone: { en: "Ready for this solution", de: "Bereit für diese Solution" },
  label: { en: "Start check", de: "Startprüfung" },
  from: { en: " from {date}", de: " vom {date}" },
  // --- the model ---
  running: { en: "AICB is analysing the solution{share}.", de: "AICB analysiert die Solution{share}." },
  runningShown: { en: "AICB is analysing the solution{share}; the city shows the last analysis{from} meanwhile.", de: "AICB analysiert die Solution{share}; bis dahin zeigt die Stadt die letzte Analyse{from}." },
  share: { en: " ({percent} %)", de: " ({percent} %)" },
  building: { en: "The city is being built from the analysis.", de: "Die Stadt wird aus der Analyse gebaut." },
  waiting: { en: "Waiting for {agent} to analyse the solution with its AICB; the city shows the building land meanwhile.", de: "Warte, bis {agent} die Solution mit seinem AICB analysiert; bis dahin zeigt die Stadt das Bauland." },
  waitingYours: { en: "Waiting for your agent to analyse the solution with its AICB; the city shows the building land meanwhile.", de: "Warte, bis dein Agent die Solution mit seinem AICB analysiert; bis dahin zeigt die Stadt das Bauland." },
  askedModel: { en: "You asked {agent} at {time} to check AICB and analyse the solution. The city updates when the analysis arrives.", de: "Du hast {agent} um {time} gebeten, AICB zu prüfen und die Solution zu analysieren. Die Stadt aktualisiert sich, sobald die Analyse kommt." },
  askedModelYours: { en: "You asked your agent at {time} to check AICB and analyse the solution. The city updates when the analysis arrives.", de: "Du hast deinen Agenten um {time} gebeten, AICB zu prüfen und die Solution zu analysieren. Die Stadt aktualisiert sich, sobald die Analyse kommt." },
  setupFailed: { en: "AICB could not start: {problem}", de: "AICB konnte nicht starten: {problem}" },
  setupFailedShown: { en: "AICB could not start: {problem} The city shows the last analysis{from}, which does not follow the code.", de: "AICB konnte nicht starten: {problem} Die Stadt zeigt die letzte Analyse{from}; sie folgt dem Code nicht." },
  setupMissing: { en: "AICB is not installed: the city shows the last analysis{from}, which does not follow the code.", de: "AICB ist nicht installiert: Die Stadt zeigt die letzte Analyse{from}; sie folgt dem Code nicht." },
  setupMissingNone: { en: "AICB is not installed, so nothing analyses this solution: the city shows the building land.", de: "AICB ist nicht installiert, daher analysiert nichts diese Solution: Die Stadt zeigt das Bauland." },
  failedOwn: { en: "The analysis failed: {problem}", de: "Die Analyse ist fehlgeschlagen: {problem}" },
  failedOwnShown: { en: "The new analysis failed: {problem} The city shows the one before.", de: "Die neue Analyse ist fehlgeschlagen: {problem} Die Stadt zeigt die vorige." },
  failedFile: { en: "The model file cannot be read: {problem}", de: "Die Modelldatei lässt sich nicht lesen: {problem}" },
  missingAgent: { en: "No analysis has arrived yet. CodeCivitas cannot see whether {agent} has AICB set up for this solution.", de: "Noch ist keine Analyse angekommen. CodeCivitas sieht nicht, ob {agent} AICB für diese Solution eingerichtet hat." },
  missingAgentYours: { en: "No analysis has arrived yet. CodeCivitas cannot see whether your agent has AICB set up for this solution.", de: "Noch ist keine Analyse angekommen. CodeCivitas sieht nicht, ob dein Agent AICB für diese Solution eingerichtet hat." },
  missingOff: { en: "No analysis yet: this window was started without AICB and waits for the model file an agent writes.", de: "Noch keine Analyse: Dieses Fenster wurde ohne AICB gestartet und wartet auf die Modelldatei, die ein Agent schreibt." },
  unconfirmedAgent: { en: "The city shows the last analysis{from}. No AICB session has confirmed it for this solution yet; a model file alone does not.", de: "Die Stadt zeigt die letzte Analyse{from}. Noch hat keine AICB-Sitzung sie für diese Solution bestätigt; eine Modelldatei allein genügt nicht." },
  unconfirmedOwn: { en: "The city shows the last analysis{from}; AICB has not analysed the solution in this start.", de: "Die Stadt zeigt die letzte Analyse{from}; AICB hat die Solution in diesem Start nicht analysiert." },
  modelDone: { en: "AICB analysed the solution: the city shows the current analysis.", de: "AICB hat die Solution analysiert: Die Stadt zeigt die aktuelle Analyse." },
  modelDoneOff: { en: "The city shows the model file of this solution.", de: "Die Stadt zeigt die Modelldatei dieser Solution." },
  // --- the planning ---
  unplanned: {
    en: { one: "The city shows the automatic layout; nothing is planned yet: {open} is open.", other: "The city shows the automatic layout; nothing is planned yet: {open} are open." },
    de: { one: "Die Stadt zeigt die automatische Anordnung; geplant ist noch nichts: {open} ist offen.", other: "Die Stadt zeigt die automatische Anordnung; geplant ist noch nichts: {open} sind offen." },
  },
  partial: {
    en: { one: "The city is partly planned: {open} is still open.", other: "The city is partly planned: {open} are still open." },
    de: { one: "Die Stadt ist teilweise geplant: {open} ist noch offen.", other: "Die Stadt ist teilweise geplant: {open} sind noch offen." },
  },
  districts: { en: { one: "{count} district", other: "{count} districts" }, de: { one: "{count} Viertel", other: "{count} Viertel" } },
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  and: { en: "{a} and {b}", de: "{a} und {b}" },
  askedPlanning: { en: "You agreed at {time}; waiting for {agent} to start planning.", de: "Du hast um {time} zugestimmt; warte, bis {agent} mit der Planung beginnt." },
  askedPlanningYours: { en: "You agreed at {time}; waiting for your agent to start planning.", de: "Du hast um {time} zugestimmt; warte, bis dein Agent mit der Planung beginnt." },
  planningDone: { en: "The city is planned.", de: "Die Stadt ist geplant." },
  then: { en: "Then: {text}", de: "Danach: {text}" },
  // --- actions ---
  setup: { en: "Set up AICB", de: "AICB einrichten" },
  setupHint: { en: "How to install AICB or connect it to your agent", de: "Wie du AICB installierst oder mit deinem Agenten verbindest" },
  analyse: { en: "Start analysis", de: "Analyse starten" },
  analyseHint: { en: "AICB analyses the solution now; the city stays usable meanwhile.", de: "AICB analysiert die Solution jetzt; die Stadt bleibt so lange nutzbar." },
  askModel: { en: "Ask {agent}", de: "{agent} beauftragen" },
  askModelYours: { en: "Ask your agent", de: "Deinen Agenten beauftragen" },
  askModelHint: { en: "{agent} checks AICB for this solution and analyses it; you send the request in the chat.", de: "{agent} prüft AICB für diese Solution und analysiert sie; du schickst die Bitte im Chat." },
  askModelHintYours: { en: "Your agent checks AICB for this solution and analyses it; you send the request in the chat.", de: "Dein Agent prüft AICB für diese Solution und analysiert sie; du schickst die Bitte im Chat." },
  plan: { en: "Have the city planned", de: "Stadt planen lassen" },
  planGoOn: { en: "Continue planning", de: "Planung fortsetzen" },
  planHint: { en: "Shows what is open and the cost first; the agent plans only after you agree.", de: "Zeigt zuerst, was offen ist und was es kostet; der Agent plant erst nach deiner Zustimmung." },
  agree: { en: "Agree and ask {agent}", de: "Zustimmen und {agent} beauftragen" },
  agreeYours: { en: "Agree and ask your agent", de: "Zustimmen und deinen Agenten beauftragen" },
  cancel: { en: "Cancel", de: "Abbrechen" },
  later: { en: "Later", de: "Später" },
  laterHint: { en: "Closes this until the next start; the location bar keeps a short note.", de: "Schließt das bis zum nächsten Start; die Ortsleiste behält einen kurzen Hinweis." },
  close: { en: "Close", de: "Schließen" },
  copy: { en: "Copy", de: "Kopieren" },
  copyHint: { en: "Copies the command", de: "Kopiert den Befehl" },
  copied: { en: "Command copied.", de: "Befehl kopiert." },
  copyFailed: { en: "Could not copy; select the command and copy it.", de: "Kopieren ging nicht; markiere den Befehl und kopiere ihn." },
  // --- details ---
  planOpen: { en: "Open: {what}.", de: "Offen: {what}." },
  planOpenPart: { en: "{open} of {all}", de: "{open} von {all}" },
  planCost: { en: "Planning costs {agent} {about}; {agent} plans only after you agree.", de: "Das Planen kostet {agent} {about}; {agent} plant erst nach deiner Zustimmung." },
  planCostYours: { en: "Planning costs your agent {about}; it plans only after you agree.", de: "Das Planen kostet deinen Agenten {about}; er plant erst nach deiner Zustimmung." },
  setupTool: { en: "AICB is a separate .NET tool. Install it, or update an older one:", de: "AICB ist ein eigenes .NET-Werkzeug. Installiere es oder aktualisiere eine ältere Version:" },
  setupAgain: { en: "Then start CodeCivitas again in a new terminal, so the PATH knows AICB.", de: "Starte CodeCivitas danach in einem neuen Terminal neu, damit der PATH AICB kennt." },
  setupAgent: { en: "{agent} needs AICB as a second MCP server, set up like CodeCivitas, with this command:", de: "{agent} braucht AICB als zweiten MCP-Server, eingerichtet wie CodeCivitas, mit diesem Befehl:" },
  setupAgentYours: { en: "Your agent needs AICB as a second MCP server, set up like CodeCivitas, with this command:", de: "Dein Agent braucht AICB als zweiten MCP-Server, eingerichtet wie CodeCivitas, mit diesem Befehl:" },
  setupAgentTools: { en: "and this variable in the environment of that entry, so AICB offers its export tools:", de: "und dieser Variable in der Umgebung dieses Eintrags, damit AICB seine Export-Werkzeuge anbietet:" },
  setupInstallFirst: { en: "Install AICB first, a separate .NET tool:", de: "Installiere vorher AICB, ein eigenes .NET-Werkzeug:" },
  setupAgentAfter: { en: "Then start a new session of {agent} and ask it to analyse the solution.", de: "Starte danach eine neue Sitzung von {agent} und bitte ihn, die Solution zu analysieren." },
  setupAgentAfterYours: { en: "Then start a new session of your agent and ask it to analyse the solution.", de: "Starte danach eine neue Sitzung deines Agenten und bitte ihn, die Solution zu analysieren." },
  setupOff: { en: "This window was started without AICB (--no-aicb). Start it without that option to have AICB analyse the solution, or let an agent write the model file. AICB itself:", de: "Dieses Fenster wurde ohne AICB gestartet (--no-aicb). Starte es ohne diese Option, damit AICB die Solution analysiert, oder lass einen Agenten die Modelldatei schreiben. AICB selbst:" },
  // --- the note in the location bar ---
  hintSetup: { en: "Set up AICB", de: "AICB einrichten" },
  hintFailed: { en: "Analysis failed", de: "Analyse fehlgeschlagen" },
  hintUnconfirmed: { en: "AICB not confirmed", de: "AICB nicht bestätigt" },
  hintMissing: { en: "No analysis yet", de: "Noch keine Analyse" },
  hintWaiting: { en: "Asked {agent}", de: "{agent} beauftragt" },
  hintWaitingYours: { en: "Asked your agent", de: "Agent beauftragt" },
  hintPlan: { en: "City not planned", de: "Stadt nicht geplant" },
  hintMore: { en: "{text} · 1 more step", de: "{text} · 1 weiterer Schritt" },
  hintTitle: { en: "{text}\nClick to see what is open.", de: "{text}\nKlicken zeigt, was offen ist." },
  // --- what the agent hears in the chat (sent or copied by the user) ---
  chatModel: { en: "Please check that AICB is set up for this solution and analyse it, so CodeCivitas shows the current city (codecivitas_look names the call).", de: "Bitte prüfe, ob AICB für diese Solution eingerichtet ist, und analysiere sie, damit CodeCivitas die aktuelle Stadt zeigt (codecivitas_look nennt den Aufruf)." },
  chatPlanning: { en: "Please plan the CodeCivitas city now; I agree to the cost of {about} (codecivitas_look says what is open).", de: "Bitte plane jetzt die CodeCivitas-Stadt; ich bin mit den Kosten von {about} einverstanden (codecivitas_look sagt, was offen ist)." },
});

/** What a button of the prompt does. */
export type StartActionId = "setup" | "analyse" | "askModel" | "plan" | "agree" | "cancel" | "later" | "close";

export interface StartButton {
  id: StartActionId;
  label: string;
  title?: string;
  primary?: true;
  /** Waits for the server's answer (a click would send nothing new). */
  disabled?: true;
}

export interface StartLine {
  step: StartStep;
  text: string;
  /** `todo`: waits for the user; `wait`: runs or waits for the agent; `done`; `problem`: failed or not set up. */
  tone: "todo" | "wait" | "done" | "problem";
  /** 0..1, or "unknown" for a bar that only moves; absent: no bar. */
  progress?: number | "unknown";
}

/** A line of the details: words, or a command to copy. */
export type StartDetail = { text: string } | { code: string };

export interface StartNoticeView {
  title: string;
  lines: StartLine[];
  /** The block under the lines: how to set AICB up, or what planning costs before the user agrees. */
  details: StartDetail[];
  buttons: StartButton[];
  /** Everything said, for screen readers. */
  sentence: string;
  done: boolean;
}

export interface StartHintView {
  text: string;
  title: string;
}

export interface StartWords {
  /** The agent's display name, or null: "your agent". */
  agent: string | null;
  now: number;
  /** What the prompt opened below its lines. */
  expanded: "setup" | "plan" | null;
  /** "Start analysis" waits for the server's answer. */
  analysing?: boolean;
}

const dateOf = (iso: string | undefined): string => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) ? t("from", { date: formatDate(at) }) : "";
};

const shareOf = (p: number | undefined): string => (p === undefined ? "" : t("share", { percent: Math.max(0, Math.min(99, Math.floor(p * 100))) }));

/** The problem as said, with a full stop. */
const sentence = (s: string | undefined): string => {
  const x = (s ?? "").trim();
  return x === "" ? "" : /[.!?]$/.test(x) ? x : `${x}.`;
};

function modelLine(check: StartCheck, m: StartModelCheck, words: StartWords): StartLine {
  const agent = words.agent;
  const from = dateOf(m.shownFrom);
  const line = (text: string, tone: StartLine["tone"], progress?: StartLine["progress"]): StartLine => ({ step: "model", text, tone, ...(progress !== undefined ? { progress } : {}) });
  switch (m.finding) {
    case "running":
      if (check.aicb !== "own") return line(t("building"), "wait", "unknown");
      return line(m.shownFrom ? t("runningShown", { share: shareOf(m.progress), from }) : t("running", { share: shareOf(m.progress) }), "wait", m.progress ?? "unknown");
    case "waiting":
      return line(agent ? t("waiting", { agent }) : t("waitingYours"), "wait", "unknown");
    case "asked": {
      const time = formatTime(m.since ?? words.now);
      return line(agent ? t("askedModel", { agent, time }) : t("askedModelYours", { time }), "wait", "unknown");
    }
    case "setup":
      if (check.aicb === "missing") return line(m.shown ? t("setupMissing", { from }) : t("setupMissingNone"), "problem");
      return line(m.shownFrom ? t("setupFailedShown", { problem: sentence(m.problem), from }) : t("setupFailed", { problem: sentence(m.problem) }), "problem");
    case "failed":
      if (check.aicb === "own") return line(m.shownFrom ? t("failedOwnShown", { problem: sentence(m.problem) }) : t("failedOwn", { problem: sentence(m.problem) }), "problem");
      return line(t("failedFile", { problem: sentence(m.problem) }), "problem");
    case "missing":
      if (check.aicb === "off") return line(t("missingOff"), "todo");
      return line(agent ? t("missingAgent", { agent }) : t("missingAgentYours"), "todo");
    case "unconfirmed":
      return line(check.aicb === "own" ? t("unconfirmedOwn", { from }) : t("unconfirmedAgent", { from }), "todo");
    case "done":
      return line(check.aicb === "off" && !m.confirmed ? t("modelDoneOff") : t("modelDone"), "done");
  }
}

function planningLineOf(p: StartPlanningCheck, words: StartWords): StartLine {
  const agent = words.agent;
  const s = p.planning;
  switch (p.finding) {
    case "running": {
      const share = s.districts + s.types === 0 ? undefined : 1 - (s.openDistricts + s.openTypes) / (s.districts + s.types);
      return { step: "planning", text: `${planningLine(s, agent)?.text ?? ""}.`, tone: "wait", progress: share ?? "unknown" };
    }
    case "asked": {
      const time = formatTime(p.since ?? words.now);
      return { step: "planning", text: agent ? t("askedPlanning", { time, agent }) : t("askedPlanningYours", { time }), tone: "wait", progress: "unknown" };
    }
    case "unplanned":
    case "partial": {
      // What is open, without a part of none ("0 districts").
      const parts: string[] = [];
      if (s.openDistricts > 0) parts.push(t("districts", { count: s.openDistricts }));
      if (s.openTypes > 0) parts.push(t("types", { count: s.openTypes }));
      const open = parts.length === 2 ? t("and", { a: parts[0]!, b: parts[1]! }) : (parts[0] ?? "");
      return { step: "planning", text: t(p.finding, { open, count: s.openDistricts + s.openTypes }), tone: "todo" };
    }
    case "done":
      return { step: "planning", text: t("planningDone"), tone: "done" };
  }
}

/** "4 of 12 districts and 120 of 300 types", without a kind the city has none of. */
function planOpenWords(s: StartPlanningCheck["planning"]): string {
  const parts: string[] = [];
  if (s.districts > 0) parts.push(t("planOpenPart", { open: formatNumber(s.openDistricts), all: t("districts", { count: s.districts }) }));
  if (s.types > 0) parts.push(t("planOpenPart", { open: formatNumber(s.openTypes), all: t("types", { count: s.types }) }));
  return parts.length === 2 ? t("and", { a: parts[0]!, b: parts[1]! }) : (parts[0] ?? "");
}

/** The details below the lines for `expanded`. */
function detailsOf(check: StartCheck, words: StartWords): StartDetail[] {
  const agent = words.agent;
  if (words.expanded === "plan" && check.planning?.action === "plan") {
    const s = check.planning.planning;
    const cost = about(s.tokens);
    return [
      { text: t("planOpen", { what: planOpenWords(s) }) },
      { text: agent ? t("planCost", { agent, about: cost }) : t("planCostYours", { about: cost }) },
    ];
  }
  if (words.expanded === "setup" && (check.model.action === "setup" || check.model.setup)) {
    if (check.aicb === "agent") {
      return [
        { text: agent ? t("setupAgent", { agent }) : t("setupAgentYours") },
        { code: AICB_MCP_COMMAND },
        { text: t("setupAgentTools") },
        { code: AICB_AGENT_TOOLS },
        { text: t("setupInstallFirst") },
        { code: AICB_INSTALL },
        { text: agent ? t("setupAgentAfter", { agent }) : t("setupAgentAfterYours") },
      ];
    }
    if (check.aicb === "off") return [{ text: t("setupOff") }, { code: AICB_INSTALL }];
    return [{ text: t("setupTool") }, { code: AICB_INSTALL }, { code: AICB_UPDATE }, { text: t("setupAgain") }];
  }
  return [];
}

/** The prompt in words: the lines, model first, what is opened below them, and the buttons. */
export function startNoticeView(check: StartCheck, words: StartWords): StartNoticeView {
  const agent = words.agent;
  const lines: StartLine[] = [modelLine(check, check.model, words)];
  const planning = check.planning ? planningLineOf(check.planning, words) : null;
  // The model leads; planning follows when it is open too, or when it is what is left.
  const modelOpen = check.model.finding !== "done";
  if (planning) lines.push(modelOpen && planning.tone === "todo" ? { ...planning, text: t("then", { text: planning.text }) } : planning);
  const done = check.open.length === 0;
  const buttons: StartButton[] = [];
  const expanded = words.expanded;
  if (expanded === "plan" && check.planning?.action === "plan") {
    buttons.push({ id: "agree", label: agent ? t("agree", { agent }) : t("agreeYours"), primary: true }, { id: "cancel", label: t("cancel") });
  } else {
    const m = check.model;
    const lead = (b: StartButton): StartButton => (buttons.some((x) => x.primary) ? b : { ...b, primary: true });
    if (m.action === "analyse") buttons.push(lead({ id: "analyse", label: t("analyse"), title: t("analyseHint"), ...(words.analysing ? { disabled: true as const } : {}) }));
    if (m.action === "askAgent") buttons.push(lead({ id: "askModel", label: agent ? t("askModel", { agent }) : t("askModelYours"), title: agent ? t("askModelHint", { agent }) : t("askModelHintYours") }));
    if (m.action === "setup" || m.setup) {
      const b: StartButton = { id: "setup", label: t("setup"), title: t("setupHint") };
      buttons.push(m.action === "setup" ? lead(b) : b);
    }
    const p = check.planning;
    if (p?.action === "plan") buttons.push(lead({ id: "plan", label: p.finding === "partial" ? t("planGoOn") : t("plan"), title: t("planHint") }));
  }
  buttons.push(done ? { id: "close", label: t("close") } : { id: "later", label: t("later"), title: t("laterHint") });
  const details = detailsOf(check, words);
  const title = done ? t("titleDone") : t("title");
  const said = [title, ...lines.map((l) => l.text), ...details.map((d) => ("code" in d ? d.code : d.text))].join(" ");
  return { title, lines, details, buttons, sentence: said, done };
}

/** The short note in the location bar for what is open; null when nothing waits for the user or the agent. */
export function startHintView(check: StartCheck | null, agent: string | null): StartHintView | null {
  if (!check) return null;
  const m = check.model;
  const p = check.planning;
  const waiting = agent ? t("hintWaiting", { agent }) : t("hintWaitingYours");
  const modelText =
    m.finding === "setup" ? t("hintSetup")
    : m.finding === "failed" ? t("hintFailed")
    : m.finding === "unconfirmed" ? t("hintUnconfirmed")
    : m.finding === "missing" ? t("hintMissing")
    : m.finding === "asked" ? waiting
    : null;
  const planText = p?.finding === "unplanned" || p?.finding === "partial" ? t("hintPlan") : p?.finding === "asked" ? waiting : null;
  const text = modelText && planText && planText !== modelText ? t("hintMore", { text: modelText }) : (modelText ?? planText);
  if (!text) return null;
  const view = startNoticeView(check, { agent, now: Date.now(), expanded: null });
  return { text, title: t("hintTitle", { text: view.lines.map((l) => l.text).join("\n") }) };
}

/** The request the user sends to the agent in the chat for a step (the server's `look` has the details). */
export function startChatText(step: StartStep, check: StartCheck | null): string {
  if (step === "model") return t("chatModel");
  return t("chatPlanning", { about: about(check?.planning?.planning.tokens ?? 0) });
}

/** The name of the prompt for screen readers and its region. */
export const startLabel = (): string => t("label");

/** The words beside a command to copy, and what the window says after copying it. */
export const startCopyWords = (): { label: string; title: string; copied: string; failed: string } => ({ label: t("copy"), title: t("copyHint"), copied: t("copied"), failed: t("copyFailed") });

/** How long the prompt says "done" before it goes by itself. */
export const DONE_LINGER_MS = 6000;

/**
 * What the prompt shows in this window. `update` takes the check of the moment and whether something else holds the foot
 * of the city (a tour, the first flight, a suggestion of the agent); it returns whether the prompt or the note shows.
 */
export class StartPrompt {
  /** The user acted here (an analysis started, the agent asked): the prompt shows the progress until done. */
  private engaged = false;
  /** Opened again from the note in the location bar: shows although "Later" holds for this start. */
  private reopened = false;
  /** "Later" or "Close" here; the server keeps "Later" for every window, this only until the next reopen. */
  private closedHere = false;
  /** When everything was done while the prompt showed, for the moment it says so. */
  private doneAt: number | null = null;
  private visible = false;
  /** What is opened below the lines. */
  expanded: "setup" | "plan" | null = null;

  /** Whether the prompt shows now (after the last `update`). */
  get shown(): boolean {
    return this.visible;
  }

  /** Returns whether the prompt shows and whether the note in the location bar does. */
  update(check: StartCheck | null, blocked: boolean, now: number): { prompt: boolean; hint: boolean } {
    if (!check) {
      this.visible = false;
      this.doneAt = null;
      return { prompt: false, hint: false };
    }
    const finished = check.open.length === 0;
    if (finished) {
      // Done while it showed: say so for a moment; done while closed or never shown: nothing to say.
      if (this.visible && this.doneAt === null) this.doneAt = now;
      const linger = this.doneAt !== null && now - this.doneAt < DONE_LINGER_MS && !this.closedHere;
      this.visible = linger && !blocked;
      if (!linger) {
        this.engaged = false;
        this.reopened = false;
        this.expanded = null;
      }
      return { prompt: this.visible, hint: false };
    }
    this.doneAt = null;
    // Nothing to open any more (planning was agreed in another window, the analysis runs): close what was open.
    if (this.expanded === "plan" && check.planning?.action !== "plan") this.expanded = null;
    if (this.expanded === "setup" && check.model.action !== "setup" && !check.model.setup) this.expanded = null;
    // "Later" in any window closes it in this one too, also while it shows progress; only the note opens it again.
    const wanted = !this.closedHere && (this.reopened || (!check.later && (check.prompt || this.engaged)));
    this.visible = wanted && !blocked;
    const waitsForAgent = check.model.finding === "asked" || check.planning?.finding === "asked";
    return { prompt: this.visible, hint: !this.visible && (check.actionable || waitsForAgent) };
  }

  /** "Later" (the window tells the server) or "Close": closed here until the note opens it again. */
  close(): void {
    this.closedHere = true;
    this.reopened = false;
    this.engaged = false;
    this.expanded = null;
    this.visible = false;
  }

  /** The note in the location bar: the prompt again, also after "Later". */
  reopen(): void {
    this.closedHere = false;
    this.reopened = true;
  }

  /** The user started something from the prompt: it stays and shows the progress. */
  acted(): void {
    this.engaged = true;
    this.expanded = null;
  }

  /** Opens or closes a block below the lines. */
  toggle(kind: "setup" | "plan"): void {
    this.expanded = this.expanded === kind ? null : kind;
  }
}
