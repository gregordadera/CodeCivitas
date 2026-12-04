/**
 * The German of the sentences the server makes of parts (`SentenceNote`): the acceptance of an
 * order (`server/acceptance.ts`) and why a change set could not be built (`core/change-set.ts`). The English sentence
 * stays for `look` and the agent. Names from the model and paths come in as they are and are drawn as text; null for a
 * key this window does not know, so the caller shows the English one.
 */

import { plainLine, type SentenceNote } from "@codecivitas/core";
import { formatList } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { FIELD_WORDS_DE } from "./changes.js";
import { STALE_DE } from "./proposal.js";
import { DAT, NOM_F, NOM_M, namesWithMoreDe, type MoreDe } from "./more-de.js";

const fmt = (n: number) => formatNumber(Math.round(n));
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** "a, b und 2 weitere": all names given, the rest in the case and gender of the sentence (types as subject when not given). */
function names(items: readonly string[], total = items.length, more: MoreDe = NOM_M): string {
  return namesWithMoreDe(items, total, items.length, more);
}

/** How a sentence reads the values of its note. */
class Values {
  constructor(private readonly note: SentenceNote) {}
  text(key: string): string {
    return plainLine(String(this.note.values?.[key] ?? "?"), 200);
  }
  /** A name of the code, quoted. */
  q(key: string): string {
    return `„${this.text(key)}“`;
  }
  num(key: string): number {
    return Number(this.note.values?.[key] ?? 0);
  }
  list(key: string): string[] {
    const v = this.note.values?.[key];
    return Array.isArray(v) ? v.map((x) => plainLine(x, 160)) : [];
  }
  /** A namespace, with its project where one is named. */
  place(ns: string, project: string): string {
    const space = String(this.note.values?.[ns] ?? "");
    const words = space === "" ? "im globalen Namespace" : `in ${plainLine(space, 200)}`;
    const p = String(this.note.values?.[project] ?? "");
    return p === "" ? words : `${words} im Projekt ${plainLine(p, 120)}`;
  }
}

const noteWord = (kind: string) => `Vermerk ${kind.toUpperCase()}`;
const notChecked = (n: number) => (n === 0 ? "" : n === 1 ? " 1 Schritt ist nicht geprüft." : ` ${fmt(n)} Schritte sind nicht geprüft.`);
const harmless = (n: number) =>
  n === 0 ? "" : n === 1 ? " 1 weiterer Typ ist nur in Zeilen geändert (zählt nicht als außerhalb des Auftrags)." : ` ${fmt(n)} weitere Typen sind nur in Zeilen geändert (zählt nicht als außerhalb des Auftrags).`;
const candidates = (n: number) => (n === 1 ? "1 Typ passt" : `${fmt(n)} Typen passen`);

/** "Name" (2 Member hinzugefügt; Zeilen 40 → 45). */
function outsideType(note: SentenceNote): string {
  const v = new Values(note);
  const parts: string[] = [];
  const added = v.num("added");
  const removed = v.num("removed");
  if (added > 0) parts.push(`${fmt(added)} Member hinzugefügt`);
  if (removed > 0) parts.push(`${fmt(removed)} Member entfernt`);
  const [from, to] = v.list("members");
  if (from !== undefined && to !== undefined) parts.push(`Member ${from} → ${to}`);
  const [before, after] = v.list("lines");
  if (before !== undefined && after !== undefined) parts.push(`Zeilen ${before} → ${after}`);
  const fields = v.list("fields");
  if (fields.length > 0) parts.push(formatList(fields.map((f) => FIELD_WORDS_DE[f] ?? f), "conjunction", "de"));
  if (v.num("relations") > 0) parts.push("Beziehungen");
  return parts.length > 0 ? `${v.q("name")} (${parts.join("; ")})` : v.q("name");
}

const WHAT: Readonly<Record<string, (v: Values, note: SentenceNote) => string | null>> = {
  // --- one step ----------------------------------------------------------------------------------------------
  memberNoMembers: (v) => `${v.q("name")} ist nicht geprüft: ${v.text("side") === "new" ? "Die neue Analyse" : "Die Analyse des Auftrags"} enthält keine Member.`,
  memberAmbiguous: (v) => `${v.q("name")} lässt sich nicht zuordnen: ${candidates(v.num("count"))} etwa gleich gut auf ${v.q("type")}.`,
  memberTypeGone: (v) => `${v.q("type")} ist weg: Kein Typ der neuen Analyse passt dazu, und mit ihm ${v.q("name")}.`,
  stillThere: (v) => `${v.q("name")} ist noch da.`,
  removed: (v) => `${v.q("name")} wie geplant entfernt.`,
  memberRenamed: (v) => `${v.q("name")} wie geplant in ${v.q("to")} umbenannt.`,
  memberCopied: (v) => `${v.q("name")} ist noch da; daneben wurde ein neuer Member ${v.q("added")} angelegt.`,
  memberOtherOverload: (v) => `${v.q("name")} wurde nicht umbenannt; stattdessen erschien ${v.q("appeared")} (eine andere Überladung?).`,
  notRenamed: (v) => `${v.q("name")} wurde nicht umbenannt.`,
  memberOtherName: (v) => `${v.q("name")} wurde in ${v.q("got")} umbenannt, nicht in ${v.q("wanted")}.`,
  memberGone: (v) => `${v.q("name")} ist aus ${v.q("type")} verschwunden; einen Member ${v.q("wanted")} gibt es dort nicht.`,
  targetUnclear: (v) => `${v.q("into")}, wohin ${v.q("name")} soll, ${v.num("ambiguous") ? "lässt sich in der neuen Analyse nicht zuordnen" : "ist weg"}.`,
  memberMoved: (v) => `${v.q("name")} wie geplant nach ${v.q("into")} verschoben.`,
  memberMovedCopied: (v) => `${v.q("name")} ist noch da; außerdem wurde ${v.q("into")} ein Member ${v.q("added")} hinzugefügt.`,
  notMoved: (v) => `${v.q("name")} wurde nicht verschoben.`,
  memberGoneElsewhere: (v) => `${v.q("name")} ist aus ${v.q("from")} verschwunden, steht aber nicht in ${v.q("into")}.`,
  memberSignatureGone: (v) => `${v.q("name")} ist weg: Kein Member von ${v.q("type")} hat seine Signatur.`,
  noteFound: (v) => `${noteWord(v.text("kind"))} an ${v.q("name")} wie geplant gefunden.`,
  noteMissing: (v) => `Kein ${noteWord(v.text("kind"))} mit dieser Begründung an ${v.q("name")} in der neuen Analyse.`,
  noteNotAnalysed: (v) => `Der ${noteWord(v.text("kind"))} an ${v.q("name")} ist nicht geprüft: Die neue Analyse meldet keine Vermerke.`,
  splitNotChecked: (v) => `Das Aufteilen von ${v.q("name")} wird noch nicht geprüft.`,
  maybeThere: (v) => `${v.q("name")} ist vielleicht noch da: ${candidates(v.num("count"))} etwa gleich gut darauf.`,
  notRemoved: (v) => `${v.q("name")} wurde nicht entfernt; es ist jetzt ${v.q("now")}.`,
  nestedStillThere: (v) => {
    const total = v.num("total");
    return `${v.q("name")} ist weg, aber ${total === 1 ? "sein geschachtelter Typ" : "seine geschachtelten Typen"} ${names(v.list("list").map((x) => `„${x}“`), total)} ${total === 1 ? "ist" : "sind"} noch da.`;
  },
  cannotTell: (v) => `${v.q("name")} lässt sich in der neuen Analyse nicht zuordnen: ${candidates(v.num("count"))} etwa gleich gut darauf.`,
  gone: (v) => `${v.q("name")} ist weg: Kein Typ der neuen Analyse passt dazu.`,
  renamed: (v) => `${v.q("name")} wie geplant in ${v.q("to")} umbenannt${v.num("byPlan") ? " (am geplanten Namen erkannt: Die Analyse konnte es selbst nicht zuordnen)" : ""}.`,
  renamedElsewhere: (v) => `${v.q("name")} wurde umbenannt, liegt aber jetzt ${v.place("ns", "project")}, nicht ${v.place("wantNs", "wantProject")}.`,
  copiedType: (v) => `${v.q("name")} ist noch da; daneben wurde ein neuer Typ ${v.q("added")} angelegt.`,
  moved: (v) => `${v.q("name")} wie geplant verschoben, liegt jetzt ${v.place("ns", "project")}${v.num("byPlan") ? " (am geplanten Namen erkannt: Die Analyse konnte es selbst nicht zuordnen)" : ""}.`,
  movedOtherName: (v) => `${v.q("name")} wurde wie geplant verschoben, heißt aber jetzt ${v.q("got")}.`,
  copiedAtTarget: (v) => `${v.q("name")} ist noch da; am Ziel wurde ein neuer Typ ${v.q("added")} angelegt.`,
  wentElsewhere: (v) => `${v.q("name")} liegt jetzt ${v.place("ns", "project")}, nicht ${v.place("wantNs", "wantProject")}.`,
  step: (v, note) => {
    const inner = note.parts?.[0] ? sentenceDe(note.parts[0]) : null;
    return inner === null ? null : `Schritt ${fmt(v.num("step"))}: ${inner}`;
  },
  // --- the whole order ---------------------------------------------------------------------------------------
  verdictAsPlanned: (v) => `Wie geplant: ${fmt(v.num("done"))} von ${plural(v.num("checked"), "Schritt", "Schritten")}.${notChecked(v.num("notChecked"))}`,
  verdictDeviates: (v) => `Weicht vom Plan ab: ${fmt(v.num("done"))} von ${plural(v.num("checked"), "Schritt", "Schritten")} wie geplant.${notChecked(v.num("notChecked"))}`,
  verdictNotStarted: (v) => `Noch nicht ausgeführt: Kein Schritt zeigt sich in der neuen Analyse.${notChecked(v.num("notChecked"))}`,
  verdictNotChecked: () => "Nichts zu prüfen: Noch kein Schritt dieses Vorhabens lässt sich an einer Analyse prüfen.",
  outsideNothing: (v) => `Außerhalb dieses Auftrags wurde nichts geändert.${harmless(v.num("harmless"))}`,
  outside: (v, note) => {
    const parts: string[] = [];
    const types = v.num("types");
    const files = v.num("files");
    if (types > 0) parts.push(`${plural(types, "Typ", "Typen")}, ${names((note.parts ?? []).map(outsideType), types)},`);
    if (files > 0) parts.push(`${plural(files, "Datei", "Dateien")} (${names(v.list("fileNames").map((f) => `„${f}“`), files, NOM_F)})`);
    return `Außerhalb dieses Auftrags geändert, vom Agenten oder von Hand: ${parts.join(" in ").replace(/,$/, "")}.${harmless(v.num("harmless"))}`;
  },
  noNewCycles: () => "Keine neuen Zyklen.",
  cycle: (v) => {
    const project = v.text("level") === "project";
    return `${v.text("state") === "new" ? "Ein neuer Zyklus" : "Ein Zyklus ist gewachsen"} zwischen den ${project ? "Projekten" : "Namespaces"} ${names(v.list("members"), v.num("total"), DAT)}${project ? " (das baut nicht)" : ""}.`;
  },
  moreCycles: (v) => `Und ${plural(v.num("count"), "weiterer Zyklus", "weitere Zyklen")}.`,
  layering: (v) => `${v.num("count") === 1 ? "1 neue Abhängigkeit läuft" : `${fmt(v.num("count"))} neue Abhängigkeiten laufen`} gegen die Schichten: ${names(v.list("pairs"), v.num("count"), NOM_F)}.`,
  // --- why a change set could not be built -------------------------------------------------------------------
  "set.proposal": (v) => STALE_DE[v.text("code")] ?? null,
  "set.noMembers": () => "Das Modell enthält keine Member: Für die Änderung werden ihre Zeilen gebraucht. Bitte mit Membern exportieren.",
  "set.noCode": () => "Dieses Vorhaben ändert keinen Code (nur Vermerke): Es gibt nichts zu prüfen.",
  "set.unreadable": (v) => `${v.text("path")} lässt sich nicht lesen.`,
  "set.stale": (v) => `${v.text("path")} zeigt ${v.q("what")} nicht dort, wo das Modell es hat: Die Datei wurde seit der Analyse geändert. Bitte neu analysieren.`,
  "set.noLines": (v) => `${v.q("name")} hat im Modell keine Zeilen.`,
  "set.noNamespaceLine": (v) => `${v.text("path")} hat keine Namespace-Zeile für ${String(v.text("ns")) === "" ? "den globalen Namespace" : v.text("ns")}; das Verschieben ist nicht Teil der Prüfung.`,
  "set.movedFileExists": (v) => `${v.text("file")} gibt es schon: Der verschobene Typ braucht eine eigene Datei.`,
  "set.partFileExists": (v) => `${v.text("file")} gibt es schon: Der neue Typ ${v.q("name")} braucht eine eigene Datei.`,
  "set.overlap": (v) => `Die Schritte ${fmt(v.num("first"))} und ${fmt(v.num("second"))} ändern dieselben Zeilen von ${v.text("path")}.`,
  "set.tooLarge": (v) => `Die Änderung umfasst ${fmt(v.num("bytes"))} Zeichen, mehr als ${fmt(v.num("max"))}.`,
};

/** A sentence in German; null for a key this window does not know (or one of its parts). */
export function sentenceDe(note: SentenceNote): string | null {
  return Object.hasOwn(WHAT, note.key) ? WHAT[note.key]!(new Values(note), note) : null;
}
