/**
 * Giving districts and cities a business domain in the build plan: the field per district or
 * city, the drafts of this session, the live preview and the words of the answer. The map is written into the
 * solution's `<Solution>.aicb.json` by the provider (way 2) or by the agent (way 1, the window names the call). Pure
 * logic without DOM.
 *
 * Decisions:
 *
 * - **Drafts first, one save.** Each field changes only the draft; the city previews the drafts at once (lens Domain),
 *   and "Save the domain map" writes all of them together, because every write analyses the solution again.
 * - **What stands in the field** is the domain of this place's own rule of the map, never one guessed or the dominant
 *   domain of its types; a place without a rule of its own shows its dominant domain as a placeholder ("from the
 *   rule of Shop.Billing"), so the user sees what an empty field keeps.
 * - **An empty field removes the place's rule.** The types then take the rule of the next shorter namespace, or none.
 * - **Nothing is written without the map of the model**: a model without semantics version 2 cannot show the rules it
 *   holds, and writing would lose them; the field says so and stays disabled.
 * - **The file belongs to the solution**: the answer says to put `<Solution>.aicb.json` under version control, by its
 *   file name (the full path of the disk is no news in a note).
 */

import {
  NodeKind,
  type CityPackage,
  type DomainPick,
  type DomainRule,
  type DomainRulesAnswer,
} from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { labelOf } from "../ui/places.js";
import type { FactInput } from "./fact-lens.js";

const m = messages("domain.edit", {
  title: { en: "Domain", de: "Fachbereich" },
  label: { en: "Business domain of {name}", de: "Fachbereich von {name}" },
  placeholder: { en: "e.g. Billing", de: "z. B. Abrechnung" },
  placeholderDominant: { en: "{value} (from its types)", de: "{value} (aus seinen Typen)" },
  hintOwn: { en: "A rule of the domain map gives {placeDat} its domain; its types follow it unless their author stated one.", de: "Eine Regel der Fachlichkeits-Karte gibt {placeDat} den Fachbereich; die Typen darin folgen ihr, außer ihr Autor hat einen angegeben." },
  hintNone: { en: "No rule of its own yet. A domain here becomes a rule of the map for {placeAcc} and everything in it.", de: "Noch keine eigene Regel. Ein Fachbereich hier wird eine Regel der Karte für {placeAcc} und alles darin." },
  districtDat: { en: "this district", de: "diesem Viertel" },
  cityDat: { en: "this city", de: "dieser Stadt" },
  districtAcc: { en: "this district", de: "dieses Viertel" },
  cityAcc: { en: "this city", de: "diese Stadt" },
  blocked: {
    en: "The analysis shown does not carry the solution's domain map (it needs AICB 0.5.530.210 or later): analyse again first, so no rule is lost.",
    de: "Die gezeigte Analyse enthält die Fachlichkeits-Karte der Solution nicht (dafür braucht es AICB 0.5.530.210 oder neuer): zuerst neu analysieren, damit keine Regel verloren geht.",
  },
  globalNs: { en: "The global namespace cannot have a rule of its own: give the city a domain instead.", de: "Der globale Namespace kann keine eigene Regel haben: gib stattdessen der Stadt einen Fachbereich." },
  drafts: { en: { one: "{count} domain not saved yet.", other: "{count} domains not saved yet." }, de: { one: "{count} Fachbereich noch nicht gespeichert.", other: "{count} Fachbereiche noch nicht gespeichert." } },
  previewChanged: { en: { one: "With the drafts {count} type changes its domain.", other: "With the drafts {count} types change their domain." }, de: { one: "Mit den Entwürfen ändert {count} Typ seinen Fachbereich.", other: "Mit den Entwürfen ändern {count} Typen ihren Fachbereich." } },
  previewSame: { en: "The drafts change no domain.", de: "Die Entwürfe ändern keinen Fachbereich." },
  save: { en: "Save the domain map", de: "Fachlichkeits-Karte speichern" },
  saveTitle: {
    en: "Writes the domain map into <Solution>.aicb.json beside the solution and analyses again.",
    de: "Schreibt die Fachlichkeits-Karte in <Solution>.aicb.json neben der Solution und analysiert neu.",
  },
  saveAgent: { en: "Make the call for the agent", de: "Aufruf für den Agenten erstellen" },
  saveAgentTitle: { en: "Your agent writes the map with its provider: the window names the call.", de: "Dein Agent schreibt die Karte mit seinem Analysewerkzeug: Das Fenster nennt den Aufruf." },
  discard: { en: "Discard drafts", de: "Entwürfe verwerfen" },
  showLens: { en: "Show in the lens Domain", de: "In der Linse Fachbereich zeigen" },
  saving: { en: "Writing the domain map …", de: "Fachlichkeits-Karte wird geschrieben …" },
  written: { en: { one: "Domain map saved: {count} rule.", other: "Domain map saved: {count} rules." }, de: { one: "Fachlichkeits-Karte gespeichert: {count} Regel.", other: "Fachlichkeits-Karte gespeichert: {count} Regeln." } },
  removed: { en: "Domain map removed.", de: "Fachlichkeits-Karte entfernt." },
  commit: { en: "{file} belongs to the solution: put it under version control with the code.", de: "{file} gehört zur Solution: Nimm die Datei mit dem Code in die Versionsverwaltung auf." },
  commitGeneric: { en: "<Solution>.aicb.json belongs to the solution: put it under version control with the code.", de: "<Solution>.aicb.json gehört zur Solution: Nimm die Datei mit dem Code in die Versionsverwaltung auf." },
  again: { en: "The solution is analysed again; the domains come with it.", de: "Die Solution wird neu analysiert; die Fachbereiche kommen damit." },
  agent: { en: "Your agent writes the map. Hand it this call:", de: "Dein Agent schreibt die Karte. Gib ihm diesen Aufruf:" },
  agentAfter: {
    en: "Then it analyses again (export_model). Its next look names both calls by itself.",
    de: "Danach analysiert er neu (export_model). Sein nächstes look nennt beide Aufrufe von selbst.",
  },
  refused: { en: "Not taken: {list}", de: "Nicht übernommen: {list}" },
  refusedTooLong: { en: "{name} (too long, at most 60 characters)", de: "{name} (zu lang, höchstens 60 Zeichen)" },
  refusedUnknown: { en: "{name} (not a district or city of the model)", de: "{name} (kein Viertel und keine Stadt des Modells)" },
  failed: { en: "The domain map was not written: {message}", de: "Die Fachlichkeits-Karte wurde nicht geschrieben: {message}" },
});

/** A domain typed for a district or city, by its node ID. */
export interface DomainDraft {
  node: string;
  domain: string;
}

/** The place of a district or city as a rule names it: the project's name, and the namespace of a district. */
export function placeOfNode(city: CityPackage, node: number): { project: string; namespace?: string } | null {
  const kind = city.kind[node];
  if (kind === NodeKind.City) return { project: labelOf(city, node) };
  if (kind !== NodeKind.District) return null;
  const id = city.strings[city.idRef[node]!]!;
  const bar = id.lastIndexOf("|");
  if (!id.startsWith("~n:") || bar < 3) return null;
  let c = node;
  while (c > 0 && city.kind[c] !== NodeKind.City) c = city.parent[c]!;
  const ns = id.slice(bar + 1);
  return ns === "" ? null : { project: c > 0 ? labelOf(city, c) : "", namespace: ns };
}

/** The domain of this place's own rule of the map; null without one. */
export function ownRule(rules: readonly DomainRule[] | null, place: { project: string; namespace?: string }): DomainRule | null {
  if (!rules) return null;
  return (
    rules.find((r) => r.namespace === place.namespace && (r.project === place.project || (r.project === undefined && place.namespace !== undefined))) ??
    null
  );
}

export interface DomainField {
  label: string;
  /** What the field holds: the draft, else the place's own rule, else "". */
  value: string;
  placeholder: string;
  hint: string;
  /** Domains the model knows, for the choice list. */
  suggestions: string[];
  disabled: boolean;
  /** Why it is disabled. */
  reason?: string;
}

/** The field of a district or city in the build plan; null for any other node or without the lens data. */
export function domainEditor(input: FactInput, node: number, drafts: ReadonlyMap<string, string>, blocked: boolean): DomainField | null {
  const city = input.city;
  const d = input.facts?.domain;
  if (!city || !d) return null;
  const kind = city.kind[node];
  if (kind !== NodeKind.District && kind !== NodeKind.City) return null;
  const id = city.strings[city.idRef[node]!]!;
  const place = placeOfNode(city, node);
  const base = { label: m("label", { name: labelOf(city, node) }), suggestions: d.values.map((v) => v.value) };
  if (!place) return { ...base, value: "", placeholder: "", hint: m("globalNs"), disabled: true, reason: m("globalNs") };
  if (blocked || d.rules === null) return { ...base, value: "", placeholder: "", hint: m("blocked"), disabled: true, reason: m("blocked") };
  const own = ownRule(d.rules, place);
  const share = kind === NodeKind.City ? d.cities[id] : d.districts[id];
  const value = drafts.get(id) ?? own?.domain ?? "";
  const placeholder = !own && share?.dominant ? m("placeholderDominant", { value: share.dominant }) : m("placeholder");
  return { ...base, value, placeholder, hint: own
      ? m("hintOwn", { placeDat: m(kind === NodeKind.City ? "cityDat" : "districtDat") })
      : m("hintNone", { placeAcc: m(kind === NodeKind.City ? "cityAcc" : "districtAcc") }), disabled: false };
}

/**
 * Where "Give domains in the build mode" leads from a selected node: the node itself when it is a
 * district or city, else the nearest district or city that holds it (a building's district). Null for none or the land.
 */
export function domainFieldNode(city: CityPackage, node: number | undefined): number | null {
  if (node === undefined || node <= 0 || node >= city.nodeCount) return null;
  for (let q = node; q > 0; q = city.parent[q]!) if (city.kind[q] === NodeKind.District || city.kind[q] === NodeKind.City) return q;
  return null;
}

/** The drafts as picks for the server; a draft equal to the place's own rule is left out. */
export function draftPicks(drafts: ReadonlyMap<string, string>): DomainPick[] {
  return [...drafts].map(([node, domain]) => ({ node, domain: domain.trim() === "" ? null : domain.trim() }));
}

/** The line under the drafts: how many, and what the preview says. */
export function draftsLine(count: number, preview: DomainRulesAnswer | null): string {
  const parts = [m("drafts", { count })];
  if (preview?.preview) parts.push(preview.preview.changed > 0 ? m("previewChanged", { count: preview.preview.changed }) : m("previewSame"));
  return parts.join(" ");
}

/** The last part of a path, with either kind of slash: "C:\\src\\Shop.aicb.json" → "Shop.aicb.json". */
export function fileNameOf(path: string): string {
  const parts = path.split(/[\\/]/).filter((p) => p !== "");
  return parts[parts.length - 1] ?? path;
}

/** What the window says after a write. */
export function domainSaveText(a: DomainRulesAnswer): string {
  if (a.blocked) return m("blocked");
  if (a.call) return `${m("agent")} ${a.call} ${m("agentAfter")}`;
  if (!a.written) return m("failed", { message: a.message });
  const head = a.count === 0 ? m("removed") : m("written", { count: a.count ?? a.rules.length });
  return [head, a.sidecarPath ? m("commit", { file: fileNameOf(a.sidecarPath) }) : m("commitGeneric"), m("again")].join(" ");
}

/** The picks the server did not take, in words; null when it took all. */
export function refusedText(a: DomainRulesAnswer, nameOf: (node: string) => string): string | null {
  if (a.refused.length === 0) return null;
  return m("refused", { list: a.refused.map((r) => m(r.reason === "tooLong" ? "refusedTooLong" : "refusedUnknown", { name: nameOf(r.node) })).join(", ") });
}

export const domainEditWords = () => ({
  agentAfter: m("agentAfter"),
  title: m("title"),
  save: m("save"),
  saveTitle: m("saveTitle"),
  saveAgent: m("saveAgent"),
  saveAgentTitle: m("saveAgentTitle"),
  discard: m("discard"),
  showLens: m("showLens"),
  saving: m("saving"),
  agent: m("agent"),
});
