/**
 * The words of the parts of the analysis written only on request: the switches "Load tests" and
 * "Compile" in the panel Settings and in the lens Health, and the notes of the lens data. Pure logic without DOM.
 *
 * Decisions:
 *
 * - **The server's value counts** (`ModelStatus.exportParts`); a switch that waits says so, a request without an
 *   answer (an older server) frees the switch again with a sentence.
 * - **The cost is said before the click**: the tests add about a fifth to the model of a large solution, the compiler
 *   about 11 s to each analysis. The setting is kept per solution, so every later analysis brings the part too.
 * - **Way 1** (the agent's export): the switch is kept as well, but the agent asks for the parts; the section names the
 *   call, so the user can hand it on.
 */

import type { ExportParts, ModelStatus } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import type { CodeFactsNote, CodeFactsSource } from "./code-facts.js";
import { domainSaveText } from "./domain-edit.js";
import { layerFailedText, layerSaveText } from "./layer-edit.js";

const m = messages("facts.panel", {
  title: { en: "Analysis on request", de: "Analyse auf Anfrage" },
  intro: {
    en: "Some parts of the analysis cost more and come only when you ask. The choice holds for this solution, for every later analysis.",
    de: "Einige Teile der Analyse kosten mehr und kommen nur auf Wunsch. Die Wahl gilt für diese Solution, für jede spätere Analyse.",
  },
  testedBy: { en: "Tests per building", de: "Tests je Gebäude" },
  testedByTitle: {
    en: "Which tests reach each building and method (from recorded calls). About a fifth more of the model on a large solution.",
    de: "Welche Tests jedes Gebäude und jede Methode erreichen (aus aufgezeichneten Aufrufen). Bei einer großen Solution etwa ein Fünftel mehr Modell.",
  },
  diagnostics: { en: "Compiler diagnostics", de: "Diagnosen des Compilers" },
  diagnosticsTitle: {
    en: "Compile the solution in memory while it is analysed: errors and warnings per building for the lens Health. About 11 s more on a large solution; the window stays usable meanwhile.",
    de: "Die Solution beim Analysieren im Speicher kompilieren: Fehler und Warnungen je Gebäude für die Linse Zustand. Bei einer großen Solution etwa 11 s mehr; das Fenster bleibt währenddessen bedienbar.",
  },
  insights: { en: "Findings", de: "Mängel" },
  insightsTitle: {
    en: "Run the analysis's insight producers (long methods, fat interfaces, many parameters, …) on every analysis: open, tolerated and resolved findings for the lens Health. About 3 s more on a large solution.",
    de: "Die Insight-Produzenten der Analyse (lange Methoden, fette Schnittstellen, viele Parameter, …) bei jeder Analyse laufen lassen: offene, tolerierte und erledigte Mängel für die Linse Zustand. Bei einer großen Solution etwa 3 s mehr.",
  },
  on: { en: "on", de: "an" },
  off: { en: "off", de: "aus" },
  offInModel: { en: "off · in this analysis", de: "aus · in dieser Analyse" },
  onNotInModel: { en: "on · not in this analysis yet", de: "an · noch nicht in dieser Analyse" },
  offInModelTitle: {
    en: "The analysis shown carries this part although the setting is off: the export asked for it (for example your agent with export_model). The setting decides only what the window asks for.",
    de: "Die gezeigte Analyse enthält diesen Teil, obwohl die Einstellung aus ist: Der Export hat ihn angefordert (zum Beispiel dein Agent mit export_model). Die Einstellung entscheidet nur, was das Fenster anfordert.",
  },
  onNotInModelTitle: {
    en: "The setting is on, but the analysis shown does not carry this part yet: it comes with the next analysis that asks for it.",
    de: "Die Einstellung ist an, aber die gezeigte Analyse enthält diesen Teil noch nicht: Er kommt mit der nächsten Analyse, die ihn anfordert.",
  },
  waiting: { en: "Setting it …", de: "Wird eingestellt …" },
  memberEdges: { en: "Relations between members, also when large", de: "Beziehungen zwischen Membern, auch wenn groß" },
  memberEdgesTitle: {
    en: "Part of every analysis; left out by itself when the model file would be too large with them (the city loads slowly then). On: always, however large.",
    de: "Teil jeder Analyse; von selbst weggelassen, wenn die Modelldatei mit ihnen zu groß würde (die Stadt lädt dann langsam). An: immer, egal wie groß.",
  },
  leftOut: {
    en: "Left out of this analysis because of its size: the relations between members (with them about {mb} MB, more than {limit} MB). Calls between methods are known per type only. To get them anyway, turn on the last switch.",
    de: "Wegen der Größe fehlt dieser Analyse: die Beziehungen zwischen Membern (mit ihnen etwa {mb} MB, mehr als {limit} MB). Aufrufe zwischen Methoden sind nur je Typ bekannt. Um sie trotzdem zu bekommen, schalte den letzten Schalter ein.",
  },
  noSolution: { en: "Open a solution first: the choice belongs to a solution.", de: "Öffne zuerst eine Solution: Die Wahl gehört zu einer Solution." },
  older: { en: "This server does not offer the parts on request yet.", de: "Dieser Server bietet die Teile auf Anfrage noch nicht an." },
  way1: {
    en: "Your agent exports the analysis: its next look names the call export_model with include {parts}, or ask it for that.",
    de: "Dein Agent exportiert die Analyse: Sein nächstes look nennt den Aufruf export_model mit include {parts}, oder bitte ihn direkt darum.",
  },
  way2: { en: "Turning a part on analyses the solution again.", de: "Einen Teil einzuschalten analysiert die Solution neu." },
  fileOnly: {
    en: "This city comes from a finished model file (like the sample city): nothing analyses it again, so the parts cannot be turned on here.",
    de: "Diese Stadt stammt aus einer fertigen Modelldatei (wie die Beispielstadt): Niemand analysiert sie neu, deshalb lassen sich die Teile hier nicht einschalten.",
  },
  running: { en: "An analysis runs now.", de: "Gerade läuft eine Analyse." },
  partsRefused: { en: "The setting was not taken: {message}", de: "Die Einstellung wurde nicht übernommen: {message}" },
  partsNoAnswer: {
    en: "The server did not answer; it may be older and not know the parts on request yet.",
    de: "Der Server hat nicht geantwortet; vielleicht ist er älter und kennt die Teile auf Anfrage noch nicht.",
  },
  domainFailed: { en: "The domain map was not written: {message}", de: "Die Fachlichkeits-Karte wurde nicht geschrieben: {message}" },
  coverageRefused: { en: "The coverage file was not taken: {message}", de: "Die Abdeckungsdatei wurde nicht übernommen: {message}" },
});

export interface PartSwitch {
  part: keyof ExportParts;
  label: string;
  title: string;
  on: boolean;
  waiting: boolean;
  disabled: boolean;
  /**
   * Does the model shown carry the part? Null while the lens data is not known. The setting and
   * the model can differ: on way 1 the agent asks for parts itself, and a switch turned on waits for the next analysis.
   */
  inModel: boolean | null;
}

/** The model carries the part: the lens data has it (null: not known yet). */
function partInModel(part: keyof ExportParts, facts: CodeFactsSource): boolean | null {
  const data = facts.facts;
  if (!data) return null;
  if (part === "memberEdges") return null;
  if (part === "insights") return data.findings === undefined ? null : data.findings !== null;
  return part === "testedBy" ? data.testedBy !== null : data.diagnostics !== null;
}

/** The section "Analysis on request"; null when the server says nothing about the parts and no solution is open. */
export function exportPartsSection(status: ModelStatus, facts: CodeFactsSource): { title: string; intro: string; switches: PartSwitch[]; note: string | null } | null {
  const parts = facts.exportParts;
  if (!parts) {
    if (status.state !== "ready" || !status.solution) return null;
    return { title: m("title"), intro: m("intro"), switches: [], note: status.way ? m("older") : m("noSolution") };
  }
  // The relations between members while the server says they matter (a large solution).
  // The findings where the server knows them; the relations between members while they matter.
  const shown: (keyof ExportParts)[] = ["testedBy", "diagnostics", ...(parts.insights !== undefined ? (["insights"] as const) : []), ...(parts.memberEdges !== undefined ? (["memberEdges"] as const) : [])];
  // A model file on its own (the sample city, a `.model.json` opened by itself): the server names no way an analysis
  // comes, so a switch turned on would wait for an analysis that never runs. The switches say so and stay as they are.
  const fileOnly = status.way === undefined;
  const switches: PartSwitch[] = shown.map((part) => {
    const asked = facts.partAsked(part);
    const pending = shown.some((p) => facts.partAsked(p) !== null);
    const on = asked ?? parts[part] === true;
    const inModel = partInModel(part, facts);
    const base = m(part === "testedBy" ? "testedByTitle" : part === "diagnostics" ? "diagnosticsTitle" : part === "insights" ? "insightsTitle" : "memberEdgesTitle");
    const extra = fileOnly ? m("fileOnly") : asked !== null ? null : !on && inModel === true ? m("offInModelTitle") : on && inModel === false ? m("onNotInModelTitle") : null;
    return { part, label: m(part), title: extra ? `${base}\n${extra}` : base, on, waiting: asked !== null, disabled: pending || fileOnly, inModel };
  });
  const want = (["testedBy", "diagnostics", "insights"] as const).filter((p) => parts[p]);
  const way = fileOnly ? m("fileOnly") : status.way === "agent" ? m("way1", { parts: (want.length > 0 ? want : ["testedBy", "diagnostics"]).map((p) => `"${p}"`).join(", ") }) : status.freshness?.running ? m("running") : m("way2");
  const left = status.leftOut ? m("leftOut", { mb: String(Math.round(status.leftOut.bytes / 1e6)), limit: String(Math.round(status.leftOut.limitBytes / 1e6)) }) : null;
  const note = left ? `${left} ${way}` : way;
  return { title: m("title"), intro: m("intro"), switches, note };
}

/**
 * The word after the switch's name. It says the setting, and where the model shown differs from it, that too: "off ·
 * in this analysis" (the export asked for the part anyway, way 1) or "on · not in this analysis yet".
 */
export const partStateWord = (s: Pick<PartSwitch, "on" | "waiting"> & { inModel?: boolean | null }): string => {
  if (s.waiting) return m("waiting");
  if (s.on) return s.inModel === false ? m("onNotInModel") : m("on");
  return s.inModel === true ? m("offInModel") : m("off");
};

/** What the window says to a note of the lens data. */
export function factsNoteText(note: CodeFactsNote): string {
  if (note.kind === "partsRefused") return m("partsRefused", { message: note.message });
  if (note.kind === "partsNoAnswer") return m("partsNoAnswer");
  if (note.kind === "domainFailed") return m("domainFailed", { message: note.message });
  if (note.kind === "coverageRefused") return m("coverageRefused", { message: note.message });
  if (note.kind === "layersWritten") return layerSaveText(note.answer);
  if (note.kind === "layersFailed") return layerFailedText(note.message);
  return domainSaveText(note.answer);
}
