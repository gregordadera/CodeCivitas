/**
 * What the window draws of the provider's runtime calls inside its own panels: the live lines of
 * the card, the check of a proposal, the changed places ordered by risk, and the line of the compiler in the lens
 * Health. The words come from `app/live.ts`; every text is set as text.
 */

import { plainLine, REVIEW_TOUR_NAME, type ReviewRow, type TourFileInfo } from "@codecivitas/core";
import {
  evaluationBuildings,
  evaluationLines,
  evaluationOf,
  liveNotes,
  reviewNotes,
  rowCandidates,
  rowFacts,
  type CardLine,
  type LiveRequests,
} from "../app/live.js";
import { messages } from "../i18n/i18n.js";
import { button, h } from "./dom.js";

const m = messages("live.ui", {
  explain: { en: "Explain", de: "Erklären" },
  explainTitle: { en: "AICB explains {name}: what it does, who uses it, what it affects", de: "AICB erklärt {name}: was es tut, wer es nutzt, worauf es wirkt" },
  callers: { en: "Callers", de: "Aufrufer" },
  callersTitle: { en: "AICB finds who uses {name}; a short tour shows them. If AICB is still loading the solution, the answer comes after that.", de: "AICB sucht, wer {name} benutzt; eine kurze Tour zeigt es. Lädt AICB die Solution noch, kommt die Antwort danach." },
  check: { en: "Check with AICB", de: "Von AICB prüfen lassen" },
  checking: { en: "AICB checks …", de: "AICB prüft …" },
  checkAgain: { en: "Check again", de: "Erneut prüfen" },
  checkCompiles: {
    en: "AICB makes the change in memory and compiles it: seconds, on a large solution up to minutes. Nothing is written; Cancel at any time.",
    de: "AICB macht die Änderung im Speicher und kompiliert sie: Sekunden, bei einer großen Solution auch Minuten. Nichts wird geschrieben; Abbrechen jederzeit.",
  },
  checkDeclares: {
    en: "AICB judges the change without compiling it (compiling needs 0.5.530.225 or later). Nothing is written.",
    de: "AICB beurteilt die Änderung, ohne sie zu kompilieren (Kompilieren ab 0.5.530.225). Nichts wird geschrieben.",
  },
  cancel: { en: "Cancel", de: "Abbrechen" },
  showBuildings: { en: { one: "Show the building with errors", other: "Show the {count} buildings with errors" }, de: { one: "Gebäude mit Fehlern zeigen", other: "Die {count} Gebäude mit Fehlern zeigen" } },
  reviewTitle: { en: "Changed places by risk", de: "Geänderte Stellen nach Risiko" },
  reviewIntro: {
    en: "Which of the changed places matters most? AICB rates each changed member by its users and tests. Nothing runs until you ask.",
    de: "Welche geänderte Stelle ist die wichtigste? AICB bewertet jeden geänderten Member nach Aufrufern und Tests. Erst auf Klick.",
  },
  reviewBranch: { en: "Check changed places", de: "Geänderte Stellen prüfen" },
  reviewUncommitted: { en: "Only uncommitted", de: "Nur nicht Committetes" },
  reviewBranchTitle: { en: "Since the branch left its main branch, with what is not committed", de: "Seit dem Abzweig vom Hauptzweig, samt nicht Committetem" },
  reviewUncommittedTitle: { en: "Since the last commit", de: "Seit dem letzten Commit" },
  reviewTour: { en: "▶ Tour: changed places by risk", de: "▶ Tour: Geänderte Stellen nach Risiko" },
  reviewShow: { en: "Show them in the city", de: "In der Stadt zeigen" },
  reviewOpen: { en: "Open {name}", de: "{name} öffnen" },
  compileNow: { en: "Compile now (live)", de: "Jetzt kompilieren (live)" },
  compileNowTitle: { en: "AICB compiles the solution now; it also does so after every saved source file.", de: "AICB kompiliert die Solution jetzt; das tut es auch nach jeder gespeicherten Quelldatei." },
  compileNowOnlyTitle: { en: "AICB compiles the solution now. Saving does not: switched off.", de: "AICB kompiliert die Solution jetzt. Beim Speichern geschieht das nicht: ausgeschaltet." },
  afterSave: { en: "Compile after saving", de: "Nach dem Speichern kompilieren" },
  afterSaveOn: { en: "on", de: "an" },
  afterSaveOffWord: { en: "off", de: "aus" },
  afterSaveTitle: {
    en: "AICB compiles the solution after every saved source file (on a large solution 10 to 20 s each). Off, only “Compile now” does. Kept for this solution.",
    de: "AICB kompiliert die Solution nach jeder gespeicherten Quelldatei (bei großer Solution je 10 bis 20 s). Aus: nur noch „Jetzt kompilieren“. Wird für diese Solution gemerkt.",
  },
});

export interface LiveTool {
  label: string;
  title: string;
  run(): void;
}

/** "Explain" and "Callers" for a building or member, as far as the provider can. */
export function liveTools(live: LiveRequests, id: string, name: string): LiveTool[] {
  const out: LiveTool[] = [];
  const shown = plainLine(name, 120);
  if (live.can("explain")) out.push({ label: m("explain"), title: m("explainTitle", { name: shown }), run: () => live.explain(id, shown) });
  if (live.can("usages")) out.push({ label: m("callers"), title: m("callersTitle", { name: shown }), run: () => live.usages(id) });
  return out;
}

/** The live lines of the card. */
export function liveCardElements(doc: Document, lines: readonly CardLine[]): HTMLElement[] {
  return lines.map((l) => h(doc, "div", { cls: `live ${l.kind}${l.head ? " head" : " detail"}`, text: l.text }));
}

/**
 * The button and the answer of a check under a proposal; null when nothing can be asked and nothing was answered.
 * `show` selects the buildings with new compile errors.
 */
export function checkBlock(doc: Document, live: LiveRequests, proposal: number, open: boolean, show: (ids: string[]) => void): HTMLElement | null {
  const answer = evaluationOf(live.info, proposal);
  const can = live.can("evaluate") && open;
  if (!can && !answer) return null;
  const box = h(doc, "div", { cls: `check-result ${answer?.result ?? ""}` });
  if (answer) {
    for (const line of evaluationLines(answer)) box.append(h(doc, "div", { cls: line.kind, text: line.text }));
    const buildings = evaluationBuildings(answer);
    if (buildings.length > 0) box.append(button(doc, m("showBuildings", { count: buildings.length }), () => show(buildings), { cls: "link" }));
  }
  if (can) {
    const running = live.busy("evaluate");
    const acts = h(doc, "div", { cls: "actions" });
    const b = button(doc, running ? m("checking") : answer ? m("checkAgain") : m("check"), () => live.evaluate(proposal), {
      title: m(live.info?.compileCheck ? "checkCompiles" : "checkDeclares"),
    });
    b.disabled = running;
    acts.append(b);
    if (running) acts.append(button(doc, m("cancel"), () => live.cancel("evaluate")));
    box.append(acts);
  }
  return box;
}

export interface ReviewHost {
  /** Opens a changed place: selects its building and shows its code. */
  open(row: ReviewRow): void;
  show(ids: string[]): void;
  startTour(name: string): void;
  tours: readonly TourFileInfo[];
}

/** The rows shown at most in the panel; the tour and the agent see the same order. */
const ROWS_SHOWN = 60;

/** The section of the changed places by risk (the lens Changes); null when nothing can be asked and nothing was. */
export function reviewSection(doc: Document, live: LiveRequests, host: ReviewHost): HTMLElement | null {
  const r = live.info?.review;
  const can = live.can("review");
  if (!can && !r) return null;
  const box = h(doc, "div", { cls: "review" }, h(doc, "h3", { text: m("reviewTitle") }));
  if (!r) box.append(h(doc, "p", { cls: "muted", text: m("reviewIntro") }));
  if (can) {
    const running = live.busy("review");
    const acts = h(doc, "div", { cls: "opts" });
    const branch = button(doc, m("reviewBranch"), () => live.review("branch"), { title: m("reviewBranchTitle") });
    const uncommitted = button(doc, m("reviewUncommitted"), () => live.review("uncommitted"), { title: m("reviewUncommittedTitle") });
    branch.disabled = running;
    uncommitted.disabled = running;
    acts.append(branch, uncommitted);
    if (running) acts.append(button(doc, m("cancel"), () => live.cancel("review")));
    box.append(acts);
  }
  if (!r) return box;
  for (const n of reviewNotes(r)) box.append(h(doc, "p", { cls: n.warn ? "note warn" : "muted", text: n.text }));
  if (r.rows.length === 0) return box;
  const acts = h(doc, "div", { cls: "opts" });
  if (host.tours.some((t) => t.name === REVIEW_TOUR_NAME)) acts.append(button(doc, m("reviewTour"), () => host.startTour(REVIEW_TOUR_NAME)));
  acts.append(button(doc, m("reviewShow"), () => host.show([...new Set(r.rows.map((x) => x.typeId))])));
  box.append(acts);
  for (const row of r.rows.slice(0, ROWS_SHOWN)) {
    const label = plainLine(row.label, 160);
    const b = button(doc, "", () => host.open(row), { cls: "item", title: m("reviewOpen", { name: label }) });
    const candidates = rowCandidates(row);
    b.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: label }), h(doc, "span", { cls: "facts", text: rowFacts(row) }), candidates ? h(doc, "span", { cls: "facts muted", text: candidates }) : null));
    box.append(h(doc, "div", { cls: `row-item review-row ${(row.risk ?? "").toLowerCase().replace(/[^a-z]/g, "")}` }, b));
  }
  return box;
}

/** The compiler on request in the lens Health (view Compiler): the button and what the live run says. */
export function compileNow(doc: Document, live: LiveRequests): HTMLElement | null {
  if (!live.can("diagnostics")) return null;
  const box = h(doc, "div", {});
  const running = live.busy("diagnostics");
  const acts = h(doc, "div", { cls: "opts" });
  const b = button(doc, m("compileNow"), () => live.diagnostics(), { title: m(live.afterSave === false ? "compileNowOnlyTitle" : "compileNowTitle") });
  b.disabled = running;
  acts.append(b);
  if (running) acts.append(button(doc, m("cancel"), () => live.cancel("diagnostics")));
  box.append(acts);
  const toggle = afterSaveSwitch(doc, live);
  if (toggle) box.append(toggle);
  for (const text of liveNotes(live.info, undefined)) box.append(h(doc, "p", { cls: "muted", text }));
  return box;
}

/** The switch "compile after saving", like the switches of the parts on request; null when there is none to set. */
export function afterSaveSwitch(doc: Document, live: LiveRequests): HTMLElement | null {
  const on = live.afterSave;
  if (on === null) return null;
  const label = m("afterSave");
  const b = button(doc, `${label}: ${m(on ? "afterSaveOn" : "afterSaveOffWord")}`, () => live.setAfterSave(!on), {
    title: m("afterSaveTitle"),
    attrs: { role: "checkbox", "aria-checked": String(on), "aria-label": label },
  });
  return h(doc, "div", { cls: "opts parts" }, b);
}
