/**
 * Giving districts and cities a layer (AICB 0.5.530.216): the field per
 * district or city, the drafts of this session, the preview and the words of the answer. The layers become the
 * `layerRules` of the solution's `<Solution>.aicb.json`, written by the provider (way 2) or by the agent (way 1, the
 * window names the call), so AICB itself, every agent and every later export see the same layers. Pure logic without
 * DOM; the plan itself comes from core (`layerRulesFor`) through the server.
 *
 * Decisions:
 *
 * - **Drafts first, one save**, as for the domain map: each field changes only the draft, the card previews all drafts
 *   at once, and one write takes them all, because every write analyses the solution again.
 * - **The preview says everything the write would do** before it is written: the new rules, what happens to each rule
 *   of the file (kept and still deciding, kept but now covered by the new rules, kept and decided by earlier rules
 *   already, kept and matching nothing, replaced, removed), the types of other projects a rule reaches too (a rule
 *   names a namespace, never a project), places two drafts gave different layers, and the drafts not taken. Nothing is
 *   removed silently.
 * - **The field starts empty**; its placeholder is the layer most of the place's types have now and where it comes
 *   from. A draft emptied again removes the rules of its place (`LayerPick.layer` ""), and the drafts line says so.
 * - **Honest when it cannot write**: a file with entries the provider would refuse, a file that cannot be read, a
 *   provider older than AICB 0.5.530.216 (in the provider's own sentence), no solution. The save stays disabled then.
 * - **A city of tests carries no layer** (AICB gives test projects none): its field is disabled with that reason.
 */

import {
  classOf,
  Flag,
  NodeKind,
  type CityPackage,
  type KeptRuleStatus,
  type LayerPick,
  type LayerPickRefusal,
  type LayerRule,
  type LayerRulesAnswer,
  type TypeDetails,
} from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { labelOf } from "../ui/places.js";
import { fileNameOf } from "./domain-edit.js";

const m = messages("layer.edit", {
  title: { en: "Layer", de: "Schicht" },
  label: { en: "Layer of {name}", de: "Schicht von {name}" },
  placeholder: { en: "e.g. Application", de: "z. B. Application" },
  placeholderNow: { en: "now: {value}", de: "jetzt: {value}" },
  hint: {
    en: "A layer here becomes a rule of the solution's layer rules for {placeAcc} and everything in it; AICB and every agent then see it too.",
    de: "Eine Schicht hier wird eine Regel der Schichtregeln der Solution für {placeAcc} und alles darin; AICB und jeder Agent sehen sie dann auch.",
  },
  districtAcc: { en: "this district", de: "dieses Viertel" },
  cityAcc: { en: "this city", de: "diese Stadt" },
  test: { en: "A city of tests carries no layer (AICB gives test projects none).", de: "Eine Stadt der Tests trägt keine Schicht (AICB gibt Testprojekten keine)." },
  globalNs: { en: "The global namespace has no name a rule could match: give the city a layer instead.", de: "Der globale Namespace hat keinen Namen, den eine Regel treffen könnte: gib stattdessen der Stadt eine Schicht." },
  drafts: { en: { one: "{count} layer not saved yet.", other: "{count} layers not saved yet." }, de: { one: "{count} Schicht noch nicht gespeichert.", other: "{count} Schichten noch nicht gespeichert." } },
  removes: { en: { one: "{count} empty field removes the rules of its place.", other: "{count} empty fields remove the rules of their places." }, de: { one: "{count} leeres Feld entfernt die Regeln seines Ortes.", other: "{count} leere Felder entfernen die Regeln ihrer Orte." } },
  previewing: { en: "Working out the rules …", de: "Regeln werden berechnet …" },
  into: { en: "Written into {file}, beside the solution.", de: "Geschrieben wird in {file} neben der Solution." },
  summary: {
    en: "{generated} new, {kept} of the file kept; {changed} change their layer.",
    de: "{generated} neu, {kept} der Datei bleiben; {changed} wechseln die Schicht.",
  },
  rules: { en: { one: "{count} rule", other: "{count} rules" }, de: { one: "{count} Regel", other: "{count} Regeln" } },
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  newRules: { en: "New rules (the first that matches decides):", de: "Neue Regeln (die erste, die passt, entscheidet):" },
  kept: { en: "Rules of the file:", de: "Regeln der Datei:" },
  statusActive: { en: "stays, still decides types", de: "bleibt, entscheidet weiter Typen" },
  statusShadowed: { en: "stays, now covered by the new rules", de: "bleibt, jetzt von den neuen Regeln verdeckt" },
  statusCovered: { en: "stays, earlier rules of the file decide already", de: "bleibt, frühere Regeln der Datei entscheiden schon" },
  statusIdle: { en: "stays, matches no namespace here", de: "bleibt, passt auf keinen Namespace hier" },
  replaced: { en: "replaced by a new rule with the same pattern", de: "ersetzt durch eine neue Regel mit gleichem Muster" },
  removed: { en: "removed by your empty field", de: "entfernt durch dein leeres Feld" },
  spill: {
    en: "{namespace} also holds {types} of {project}: they get {layer} too (a rule names a namespace, never a project).",
    de: "{namespace} enthält auch {types} von {project}: Sie bekommen ebenfalls {layer} (eine Regel nennt einen Namespace, nie ein Projekt).",
  },
  conflict: { en: "{namespace}: two drafts give {layers}; the more specific one (or the later) wins.", de: "{namespace}: zwei Entwürfe geben {layers}; der genauere (oder der spätere) gewinnt." },
  unreachable: { en: "{types} in the global namespace: no rule can name them; they keep their layer.", de: "{types} im globalen Namespace: Keine Regel kann sie nennen; sie behalten ihre Schicht." },
  unranked: { en: "Not in the layer order, so not judged against other layers: {list}.", de: "Nicht in der Schichtreihenfolge, daher nicht gegen andere Schichten geprüft: {list}." },
  refused: { en: "Not taken: {list}", de: "Nicht übernommen: {list}" },
  refusedUnknown: { en: "{name} (not a district or city of the model)", de: "{name} (kein Viertel und keine Stadt des Modells)" },
  refusedGlobal: { en: "{name} (the global namespace)", de: "{name} (der globale Namespace)" },
  refusedTest: { en: "{name} (a city of tests)", de: "{name} (eine Stadt der Tests)" },
  refusedTooLong: { en: "{name} (too long, at most 60 characters)", de: "{name} (zu lang, höchstens 60 Zeichen)" },
  refusedEmpty: { en: "{name} (holds no type a rule can reach)", de: "{name} (enthält keinen Typ, den eine Regel erreicht)" },
  blockedForeign: {
    en: "{file} holds layer rules the provider would refuse: nothing is written, so none of them is lost. Correct them in the file first.",
    de: "{file} enthält Schichtregeln, die das Analysewerkzeug ablehnen würde: Es wird nichts geschrieben, damit keine verloren geht. Korrigiere sie zuerst in der Datei.",
  },
  blockedUnreadable: { en: "{file} cannot be read: nothing is written, so no rule is lost.", de: "{file} lässt sich nicht lesen: Es wird nichts geschrieben, damit keine Regel verloren geht." },
  blockedTooOld: {
    en: "The connected AICB writes no layer rules (that needs AICB 0.5.530.216 or later). It says: {message}",
    de: "Das verbundene AICB schreibt keine Schichtregeln (dafür braucht es AICB 0.5.530.216 oder neuer). Es sagt: {message}",
  },
  blockedNoSolution: { en: "No solution is open: layer rules belong to one.", de: "Keine Solution ist offen: Schichtregeln gehören zu einer." },
  save: { en: "Save the layer rules", de: "Schichtregeln speichern" },
  saveTitle: {
    en: "Writes the layer rules into <Solution>.aicb.json beside the solution and analyses again.",
    de: "Schreibt die Schichtregeln in <Solution>.aicb.json neben der Solution und analysiert neu.",
  },
  saveAgent: { en: "Make the call for the agent", de: "Aufruf für den Agenten erstellen" },
  saveAgentTitle: { en: "Your agent writes the rules with its provider: the window names the call.", de: "Dein Agent schreibt die Regeln mit seinem Analysewerkzeug: Das Fenster nennt den Aufruf." },
  discard: { en: "Discard drafts", de: "Entwürfe verwerfen" },
  showLens: { en: "Show the lens Layers", de: "Linse Schichten zeigen" },
  saving: { en: "Writing the layer rules …", de: "Schichtregeln werden geschrieben …" },
  tagged: { en: { one: "{count} type keeps the layer of its <ai layer> tag: a tag goes before every rule.", other: "{count} types keep the layer of their <ai layer> tag: a tag goes before every rule." }, de: { one: "{count} Typ behält die Schicht seines <ai layer>-Tags: Ein Tag geht jeder Regel vor.", other: "{count} Typen behalten die Schicht ihres <ai layer>-Tags: Ein Tag geht jeder Regel vor." } },
  fallbackName: { en: { one: "{count} type loses its rule and takes the layer of its project's name ({layers}).", other: "{count} types lose their rule and take the layer of their project's name ({layers})." }, de: { one: "{count} Typ verliert seine Regel und bekommt die Schicht aus dem Projektnamen ({layers}).", other: "{count} Typen verlieren ihre Regel und bekommen die Schicht aus dem Projektnamen ({layers})." } },
  fallbackOpen: { en: { one: "{count} type loses its rule; its layer then is known only after the next analysis.", other: "{count} types lose their rule; their layer then is known only after the next analysis." }, de: { one: "{count} Typ verliert seine Regel; seine Schicht ist erst nach der nächsten Analyse bekannt.", other: "{count} Typen verlieren ihre Regel; ihre Schicht ist erst nach der nächsten Analyse bekannt." } },
  noProjectRules: { en: "{file} limits rules to single projects, which this AICB would drop (needs 0.5.530.220 or later): nothing can be written.", de: "{file} beschränkt Regeln auf einzelne Projekte, was dieses AICB verlieren würde (ab 0.5.530.220): Es kann nichts geschrieben werden." },
  fileDiffers: { en: "The solution's file holds other layer rules than this analysis was made with. The city shows the analysis; a write builds on the file.", de: "Die Datei der Solution enthält andere Schichtregeln als die, mit denen analysiert wurde. Die Stadt zeigt die Analyse; ein Speichern baut auf der Datei auf." },
  fromProfile: { en: "The layers come from {profile}, not from the solution's file; writing there keeps these rules and adds the new ones.", de: "Die Schichten kommen aus {profile}, nicht aus der Datei der Solution; ein Speichern dort behält diese Regeln und ergänzt die neuen." },
  theProfile: { en: "the profile \"{name}\"", de: "dem Profil \"{name}\"" },
  only: { en: "(only {project})", de: "(nur {project})" },
  fromRule: { en: "Layer from rule {n}: {rule}", de: "Schicht aus Regel {n}: {rule}" },
  fromRuleOnly: { en: "Layer from rule {n}", de: "Schicht aus Regel {n}" },
  fromName: { en: "Layer from the project name: no rule matched", de: "Schicht aus dem Projektnamen: keine Regel passt" },
  fromNameNone: { en: "Layer from the project name: the analysis had no layer rules", de: "Schicht aus dem Projektnamen: Die Analyse hatte keine Schichtregeln" },
  byName: { en: "from the project name", de: "aus dem Projektnamen" },
  noRule: { en: "No layer rule matches.", de: "Keine Schichtregel passt." },
  noRules: { en: "The analysis had no layer rules.", de: "Die Analyse hatte keine Schichtregeln." },
  blockedUnknown: { en: "Neither the analysis nor the solution's file says which layer rules there are: nothing is written, so none is lost.", de: "Weder die Analyse noch die Datei der Solution sagen, welche Schichtregeln es gibt: Es wird nichts geschrieben, damit keine verloren geht." },
  written: { en: { one: "Layer rules saved: {count} rule.", other: "Layer rules saved: {count} rules." }, de: { one: "Schichtregeln gespeichert: {count} Regel.", other: "Schichtregeln gespeichert: {count} Regeln." } },
  removedAll: { en: "Layer rules removed.", de: "Schichtregeln entfernt." },
  nothing: { en: "Nothing to write: the drafts change no rule.", de: "Nichts zu schreiben: Die Entwürfe ändern keine Regel." },
  commit: { en: "{file} belongs to the solution: put it under version control with the code.", de: "{file} gehört zur Solution: Nimm die Datei mit dem Code in die Versionsverwaltung auf." },
  again: { en: "The solution is analysed again; the layers come with it.", de: "Die Solution wird neu analysiert; die Schichten kommen damit." },
  agent: { en: "Your agent writes the rules. Hand it this call:", de: "Dein Agent schreibt die Regeln. Gib ihm diesen Aufruf:" },
  agentAfter: { en: "Then it analyses again (export_model). Its next look names both calls by itself.", de: "Danach analysiert er neu (export_model). Sein nächstes look nennt beide Aufrufe von selbst." },
  agentSaid: { en: "Your agent writes the layer rules: the card holds the call, and the agent's next look names it.", de: "Dein Agent schreibt die Schichtregeln: Die Karte hält den Aufruf, und das nächste look des Agenten nennt ihn." },
  failed: { en: "The layer rules were not written: {message}", de: "Die Schichtregeln wurden nicht geschrieben: {message}" },
  fileGeneric: { en: "<Solution>.aicb.json", de: "<Solution>.aicb.json" },
});

export interface LayerField {
  label: string;
  /** What the field holds: the draft, else "". */
  value: string;
  placeholder: string;
  hint: string;
  /** Layers the model knows, for the choice list. */
  suggestions: string[];
  disabled: boolean;
  /** Why it is disabled. */
  reason?: string;
}

/** The layer most non-test types under `node` have now, by the city package; null without one. */
export function currentLayerOf(city: CityPackage, node: number): string | null {
  const counts = new Map<string, number>();
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building || (city.flags[i]! & Flag.Test) !== 0) continue;
    let q = i;
    while (q > 0 && q !== node) q = city.parent[q]!;
    if (q !== node) continue;
    const c = classOf(city, "layer", i);
    if (c) counts.set(c.entry.value, (counts.get(c.entry.value) ?? 0) + 1);
  }
  let best: string | null = null;
  let most = 0;
  for (const [layer, n] of counts) if (n > most || (n === most && best !== null && layer < best)) [best, most] = [layer, n];
  return best;
}

/** The layers the city package knows, for the choice list. */
export function layerSuggestions(city: CityPackage): string[] {
  const seen = new Set<string>();
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const c = classOf(city, "layer", i);
    if (c) seen.add(c.entry.value);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

/** True for a district of the global namespace ("~n:<project>|"). */
function isGlobalDistrict(id: string): boolean {
  return id.startsWith("~n:") && id.endsWith("|");
}

/** The field of a district or city; null for any other node. */
export function layerEditor(city: CityPackage | null, node: number, drafts: ReadonlyMap<string, string>, suggestions: readonly string[] = []): LayerField | null {
  if (!city) return null;
  const kind = city.kind[node];
  if (kind !== NodeKind.District && kind !== NodeKind.City) return null;
  const id = city.strings[city.idRef[node]!]!;
  const base = { label: m("label", { name: labelOf(city, node) }), suggestions: [...suggestions] };
  if (kind === NodeKind.City && (city.flags[node]! & Flag.Test) !== 0) return { ...base, value: "", placeholder: "", hint: m("test"), disabled: true, reason: m("test") };
  if (kind === NodeKind.District && isGlobalDistrict(id)) return { ...base, value: "", placeholder: "", hint: m("globalNs"), disabled: true, reason: m("globalNs") };
  const now = currentLayerOf(city, node);
  return {
    ...base,
    value: drafts.get(id) ?? "",
    placeholder: now ? m("placeholderNow", { value: now }) : m("placeholder"),
    hint: m("hint", { placeAcc: m(kind === NodeKind.City ? "cityAcc" : "districtAcc") }),
    disabled: false,
  };
}

/** The drafts as picks for the server: an empty draft removes the rules of its place. */
export function layerPicks(drafts: ReadonlyMap<string, string>): LayerPick[] {
  return [...drafts].map(([node, layer]) => ({ node, layer: layer.trim() }));
}

/** The line under the drafts: how many, and how many remove. */
export function layerDraftsLine(drafts: ReadonlyMap<string, string>, previewing: boolean): string {
  const parts = [m("drafts", { count: drafts.size })];
  const removing = [...drafts.values()].filter((v) => v.trim() === "").length;
  if (removing > 0) parts.push(m("removes", { count: removing }));
  if (previewing) parts.push(m("previewing"));
  return parts.join(" ");
}

/** "StartsWith Shop.Billing → Application" (the words of the provider's file), with the project of a limited rule. */
export function layerRuleText(r: LayerRule): string {
  return `${r.matchType ?? "Contains"} ${r.pattern} → ${r.layer}${r.project !== undefined ? ` ${m("only", { project: r.project })}` : ""}`;
}

const STATUS_KEY: Record<KeptRuleStatus, "statusActive" | "statusShadowed" | "statusCovered" | "statusIdle"> = {
  active: "statusActive",
  shadowed: "statusShadowed",
  covered: "statusCovered",
  idle: "statusIdle",
};

/** One line of the preview: `kind` styles it (a warning for spills, conflicts and refusals). */
export interface PlanLine {
  text: string;
  kind: "head" | "rule" | "note" | "warn";
}

/**
 * Where the card's layer line says its layer comes from when no rule gave it but the project's name: AICB calls that
 * source "rule" too, which read as "(rule) … no rule matched". Null where the source word stays.
 */
export function layerSaidByName(from: TypeDetails["layerFrom"]): { source: string; line: string } | null {
  if (from?.by !== "projectName") return null;
  return { source: m("byName"), line: m(from.rules === 0 ? "noRules" : "noRule") };
}

/** The card's line about the rule that gave a type its layer (AICB 0.5.530.219); null without one. */
export function layerFromLine(from: TypeDetails["layerFrom"]): string | null {
  if (!from) return null;
  if (from.by === "projectName") return from.rules === 0 ? m("fromNameNone") : m("fromName");
  if (from.pattern === undefined) return m("fromRuleOnly", { n: from.index + 1 });
  const only = from.project !== undefined ? ` ${m("only", { project: from.project })}` : "";
  return m("fromRule", { n: from.index + 1, rule: `${from.matchType ?? "Contains"} ${from.pattern}${only}` });
}

/** The reason nothing can be written, in words; null when it can. */
export function layerBlockedText(a: LayerRulesAnswer): string | null {
  const file = a.file ? fileNameOf(a.file) : m("fileGeneric");
  if (a.blocked === "foreign") return m("blockedForeign", { file });
  if (a.blocked === "unreadable") return m("blockedUnreadable", { file });
  if (a.blocked === "tooOld") return m("blockedTooOld", { message: a.message });
  if (a.blocked === "noSolution") return m("blockedNoSolution");
  if (a.blocked === "unknown") return m("blockedUnknown");
  if (a.blocked === "needsProjectRules") return m("noProjectRules", { file });
  return null;
}

const REFUSAL_KEY: Record<LayerPickRefusal["reason"], "refusedUnknown" | "refusedGlobal" | "refusedTest" | "refusedTooLong" | "refusedEmpty"> = {
  unknown: "refusedUnknown",
  global: "refusedGlobal",
  test: "refusedTest",
  tooLong: "refusedTooLong",
  empty: "refusedEmpty",
};

/** What the preview says, line by line: the counts, the new rules, each rule of the file, spills, conflicts, refusals. */
export function layerPlanLines(a: LayerRulesAnswer, nameOf: (id: string) => string): PlanLine[] {
  const blocked = layerBlockedText(a);
  if (blocked) return [{ text: blocked, kind: "warn" }];
  const out: PlanLine[] = [];
  if (a.needsProjectRules) out.push({ text: m("noProjectRules", { file: a.file ? fileNameOf(a.file) : m("fileGeneric") }), kind: "warn" });
  if (a.note !== undefined) {
    // In the window's language where the cause is known; else the server's sentence.
    const base = a.base;
    const text = base?.differs ? m("fileDiffers") : base?.from === "model" && base.profile ? m("fromProfile", { profile: m("theProfile", { name: base.profile }) }) : a.note;
    out.push({ text, kind: "warn" });
  }
  if (a.file) out.push({ text: m("into", { file: fileNameOf(a.file) }), kind: "note" });
  out.push({ text: m("summary", { generated: m("rules", { count: a.generated.length }), kept: m("rules", { count: a.kept.length }), changed: m("types", { count: a.changed }) }), kind: "head" });
  if (a.generated.length > 0) {
    out.push({ text: m("newRules"), kind: "note" });
    for (const r of a.generated) out.push({ text: layerRuleText(r), kind: "rule" });
  }
  const file = [
    ...a.kept.map((k) => ({ index: k.index, text: `${layerRuleText(k.rule)}: ${m(STATUS_KEY[k.status])}` })),
    ...a.replaced.map((k) => ({ index: k.index, text: `${layerRuleText(k.rule)}: ${m("replaced")}` })),
    ...a.removed.map((k) => ({ index: k.index, text: `${layerRuleText(k.rule)}: ${m("removed")}` })),
  ].sort((x, y) => x.index - y.index);
  if (file.length > 0) {
    out.push({ text: m("kept"), kind: "note" });
    for (const f of file) out.push({ text: f.text, kind: "rule" });
  }
  if (a.fallbacks && a.fallbacks.projectName > 0) out.push({ text: m("fallbackName", { count: a.fallbacks.projectName, layers: a.fallbacks.layers.join(", ") }), kind: "warn" });
  if (a.fallbacks && a.fallbacks.open > 0) out.push({ text: m("fallbackOpen", { count: a.fallbacks.open }), kind: "warn" });
  if (a.tagged !== undefined && a.tagged > 0) out.push({ text: m("tagged", { count: a.tagged }), kind: "note" });
  for (const s of a.spills) out.push({ text: m("spill", { namespace: s.namespace, types: m("types", { count: s.types }), project: nameOf(s.project), layer: s.layer }), kind: "warn" });
  for (const c of a.conflicts) out.push({ text: m("conflict", { namespace: c.namespace, layers: c.layers.join(" / ") }), kind: "warn" });
  if (a.unreachable > 0) out.push({ text: m("unreachable", { types: m("types", { count: a.unreachable }) }), kind: "note" });
  if (a.unranked.length > 0) out.push({ text: m("unranked", { list: a.unranked.join(", ") }), kind: "note" });
  if (a.refused.length > 0) out.push({ text: m("refused", { list: a.refused.map((r) => m(REFUSAL_KEY[r.reason], { name: nameOf(r.node) })).join(", ") }), kind: "warn" });
  return out;
}

/** What the window says after a write. */
export function layerSaveText(a: LayerRulesAnswer): string {
  const blocked = layerBlockedText(a);
  if (blocked) return blocked;
  // The call itself stands in the card in full: a message on the screen would only cover the city with it.
  if (a.call) return m("agentSaid");
  if (!a.written) return a.generated.length === 0 && a.removed.length === 0 && a.replaced.length === 0 ? m("nothing") : m("failed", { message: a.message });
  const head = (a.count ?? a.rules.length) === 0 ? m("removedAll") : m("written", { count: a.count ?? a.rules.length });
  return [head, m("commit", { file: a.file ? fileNameOf(a.file) : m("fileGeneric") }), m("again")].join(" ");
}

/** What the window says when the server refused the write. */
export function layerFailedText(message: string): string {
  return m("failed", { message });
}

export const layerEditWords = () => ({
  title: m("title"),
  save: m("save"),
  saveTitle: m("saveTitle"),
  saveAgent: m("saveAgent"),
  saveAgentTitle: m("saveAgentTitle"),
  discard: m("discard"),
  showLens: m("showLens"),
  saving: m("saving"),
  agent: m("agent"),
  agentAfter: m("agentAfter"),
});
