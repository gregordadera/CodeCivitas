/**
 * Words of the lens Changes in the language of the window. Core writes them in English (`changes-city.ts`:
 * `CHANGE_WORDS`, `cityChangesSummary`, `changedTypeLines`, `goneTypeLine`), the words `look` and the agent read; the
 * window says the same in German, built from the same structured input. Tests fail when core adds a kind, a field or a
 * piece of evidence without German words here.
 */

import {
  CHANGE_WORDS,
  changedTypeLines,
  cityChangesSummary,
  goneTypeLine,
  type ChangedType,
  type ChangeKind,
  type ChangeLine,
  type CityChangeCounts,
  type GoneType,
} from "@codecivitas/core";
import { formatList, localTable, locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english, englishTable } from "./english.js";

const n = formatNumber;
const de = () => locale() === "de";

/** German words of the kinds of change, for lists and the legend. */
export const CHANGE_WORDS_DE: Readonly<Record<ChangeKind, string>> = {
  added: "neu",
  moved: "verschoben",
  renamed: "umbenannt",
  changed: "geändert",
  relations: "nur Beziehungen",
};

/** The words of the kinds in the language of the window: `CHANGE_WORDS_L[kind]`. */
export const CHANGE_WORDS_L: Readonly<Record<ChangeKind, string>> = localTable(() => (de() ? CHANGE_WORDS_DE : englishTable(CHANGE_WORDS)));

/** German words of the evidence of a match (`ChangedType.evidence`), keys as in core. */
export const EVIDENCE_WORDS_DE: Readonly<Record<string, string>> = {
  fullName: "der volle Name",
  name: "der Name",
  file: "seine Datei",
  folder: "sein Ordner",
  members: "seine Member",
  relations: "seine Beziehungen",
  size: "seine Größe",
  namespace: "sein Namespace",
  project: "sein Projekt",
  outer: "sein äußerer Typ",
};

/** German words of the other changes of a type (`ChangedType.fields`), keys as in core. */
export const FIELD_WORDS_DE: Readonly<Record<string, string>> = {
  kind: "Art",
  access: "Zugriff",
  role: "Rolle",
  modifiers: "Modifizierer",
  files: "Dateien",
  usage: "Nutzungsstand",
  memberAccess: "Zugriff der Member",
};

/** "2 new, 3 renamed …" / "2 neu, 3 umbenannt …" (zeros left out); "" when nothing changed. As core's `cityChangesSummary`. */
export function changesSummary(counts: CityChangeCounts): string {
  if (!de()) {
    const text = cityChangesSummary(counts);
    return text === "" ? "" : english(text);
  }
  const parts: string[] = [];
  if (counts.added > 0) parts.push(`${n(counts.added)} neu`);
  if (counts.renamed > 0) parts.push(`${n(counts.renamed)} umbenannt`);
  if (counts.moved > 0) parts.push(`${n(counts.moved)} verschoben`);
  if (counts.changed > 0) parts.push(`${n(counts.changed)} geändert`);
  if (counts.relations > 0) parts.push(`${n(counts.relations)} nur mit anderen Beziehungen`);
  if (counts.removed > 0) parts.push(`${n(counts.removed)} entfernt`);
  if (counts.ambiguous > 0) parts.push(`${n(counts.ambiguous)} ohne sicheren Nachfolger`);
  return parts.join(", ");
}

/** What the selection card says about a changed type, as core's `changedTypeLines`. */
export function changedLines(e: ChangedType): ChangeLine[] {
  if (!de()) return changedTypeLines(e).map((l) => ({ ...l, text: english(l.text) }));
  const out: ChangeLine[] = [];
  const was = e.from ? ` (vorher ${e.from})` : "";
  switch (e.kind) {
    case "added":
      out.push({ text: "Neu seit der letzten Analyse." });
      if (e.took) out.push({ text: `Seine ID gehörte einem Typ, der umbenannt wurde: jetzt ${e.took}.` });
      break;
    case "moved": {
      const from = e.fromPlace ?? "einem anderen Viertel";
      if (e.weak) out.push({ text: `Wahrscheinlich aus ${from} hierher verschoben${was}.`, estimate: true });
      else out.push({ text: `Aus ${from} hierher verschoben${was}.` });
      out.push({ text: e.lot ? "Er hat ein Grundstück in diesem Viertel bekommen; sein altes Grundstück ist jetzt frei." : "Er hat ein Grundstück in diesem Viertel bekommen." });
      break;
    }
    case "renamed":
      if (e.weak)
        out.push({
          text: e.from
            ? `Wahrscheinlich umbenannt, vorher ${e.from}.`
            : e.fromPlace
              ? `Wahrscheinlich mit seinem Namespace oder Projekt umbenannt, vorher in ${e.fromPlace}.`
              : "Wahrscheinlich seit der letzten Analyse umbenannt.",
          estimate: true,
        });
      else out.push({ text: e.from ? `Umbenannt, vorher ${e.from}.` : e.fromPlace ? `Sein Namespace oder Projekt wurde umbenannt: vorher in ${e.fromPlace}.` : "Seit der letzten Analyse umbenannt." });
      out.push({ text: "Er hat sein Grundstück behalten." });
      break;
    case "changed":
      out.push({ text: "Seit der letzten Analyse geändert." });
      break;
    case "relations":
      out.push({ text: "Der Typ ist unverändert; seine Beziehungen zu anderen Typen haben sich geändert." });
      break;
  }
  if (e.weak) {
    const by = (e.evidence ?? []).map((x) => EVIDENCE_WORDS_DE[x] ?? x);
    const agree = by.length === 0 ? "" : `: ${formatList(by)} ${by.length === 1 ? "stimmt" : "stimmen"} überein`;
    const doubts = e.doubts && e.doubts.length > 0 ? ", mit Zweifeln" : "";
    out.push({ text: `Eine Schätzung auf schwacher Grundlage${agree}${doubts}. Bebauungsplan, Merkliste und Notizen sind ihr nicht gefolgt.`, estimate: true });
  }
  if (e.members) {
    const parts: string[] = [];
    if (e.members[0] > 0) parts.push(`${n(e.members[0])} Member hinzugefügt`);
    if (e.members[1] > 0) parts.push(`${n(e.members[1])} Member entfernt`);
    if (parts.length > 0) out.push({ text: `${parts.join(", ")}.` });
  } else if (e.memberCount) out.push({ text: `Member: ${n(e.memberCount[0])} → ${n(e.memberCount[1])}.` });
  if (e.lines) out.push({ text: `Zeilen: ${n(e.lines[0])} → ${n(e.lines[1])}.` });
  if (e.fields && e.fields.length > 0) out.push({ text: `Außerdem geändert: ${formatList(e.fields.map((f) => FIELD_WORDS_DE[f] ?? f))}.` });
  if (e.uses) {
    const parts: string[] = [];
    if (e.uses[0] > 0) parts.push(e.uses[0] === 1 ? "1 neue Beziehung zu einem anderen Typ" : `${n(e.uses[0])} neue Beziehungen zu anderen Typen`);
    if (e.uses[1] > 0) parts.push(`${n(e.uses[1])} weggefallen`);
    if (parts.length > 0) out.push({ text: `Benutzt: ${parts.join(", ")}.` });
  }
  if (e.usedBy) {
    const parts: string[] = [];
    if (e.usedBy[0] > 0) parts.push(e.usedBy[0] === 1 ? "1 Typ mehr benutzt ihn" : `${n(e.usedBy[0])} Typen mehr benutzen ihn`);
    if (e.usedBy[1] > 0) parts.push(`${n(e.usedBy[1])} weniger`);
    if (parts.length > 0) out.push({ text: `Benutzt von: ${parts.join(", ")}.` });
  }
  return out;
}

/** What the list and a toast say about a type that went, as core's `goneTypeLine`. */
export function goneLine(g: GoneType): string {
  if (!de()) return english(goneTypeLine(g));
  if (g.candidates && g.candidates.length > 0) {
    const could = g.candidates.length === 1 ? "1 neuer Typ könnte es sein" : `${n(g.candidates.length)} neue Typen könnten es sein`;
    return `${g.qualifiedName} ist verschwunden, ohne sicheren Nachfolger: ${could}, nichts wurde übernommen. Er stand in ${g.place}.`;
  }
  return `${g.qualifiedName} wurde entfernt. Er stand in ${g.place}.`;
}
