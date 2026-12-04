/**
 * Sentences of a proposal in the language of the window. Core writes them in English (`proposalStepSentence` in
 * `proposal-text.ts`), the sentences `look` and the agent read; the window says the same in German, built from the same
 * preview. Names from the model and words of a person or the agent come in as they are.
 */

import {
  cycleMemberNames,
  effectNotFollowed,
  effectShown,
  effectTypeNames,
  plainLine,
  proposalEffectLines,
  proposalStepSentence,
  shortTypeName,
  type EffectCycle,
  type LayerPairChange,
  type MemberFacts,
  type MemberKind,
  type MovePreview,
  type NotePreview,
  type ProposalEffect,
  type ProposalNotice,
  type RemovePreview,
  type RenamePreview,
  type SplitPreview,
  type StepPreview,
} from "@codecivitas/core";
import { locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english } from "./english.js";
import { ACC_M, DAT, NOM_F, NOM_M, NOM_N, namesWithMoreDe, type MoreDe } from "./more-de.js";

/** How many names a sentence lists before it says "and n more" (as core). */
const NAMES_MAX = 5;

const fmt = (n: number) => formatNumber(Math.round(n));
/** "1 Zeile", "12 Zeilen". */
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/**
 * "a", "a und b", "a, b, c und 4 weitere" (German); `max` names before the rest is counted, the rest in the case and
 * gender of the sentence (`more-de.ts`; a type or member as subject when not given).
 */
export function namesDe(items: readonly string[], total = items.length, how: { max?: number; more?: MoreDe } = {}): string {
  return namesWithMoreDe(items, total, how.max ?? NAMES_MAX, how.more ?? NOM_M);
}

/** German words of the member kinds of core, with their gender (for "der Member", "die Methode"). */
export const MEMBER_KIND_WORDS_DE: Readonly<Record<MemberKind, { word: string; gender: "m" | "f" | "n" }>> = {
  method: { word: "Methode", gender: "f" },
  constructor: { word: "Konstruktor", gender: "m" },
  property: { word: "Property", gender: "f" },
  indexer: { word: "Indexer", gender: "m" },
  field: { word: "Feld", gender: "n" },
  event: { word: "Ereignis", gender: "n" },
  operator: { word: "Operator", gender: "m" },
  destructor: { word: "Destruktor", gender: "m" },
};

/** The word of a member kind in the window: "method" / "Methode". */
export function memberKindWord(kind: MemberKind): string {
  if (locale() !== "de") return english(kind);
  return MEMBER_KIND_WORDS_DE[kind]?.word ?? kind;
}

const sh = (qualified: string) => plainLine(shortTypeName(qualified));
const memberName = (m: MemberFacts["member"]) => plainLine(`${shortTypeName(m.typeName)}.${m.display}`);

/** "keine Änderung …" or "2 neue und 1 entfallene Beziehung zwischen Vierteln". */
function relationsDe(d: { addedTotal: number; removedTotal: number }): string {
  if (d.addedTotal === 0 && d.removedTotal === 0) return "keine Änderung der Beziehungen zwischen Vierteln";
  return `${fmt(d.addedTotal)} neue und ${fmt(d.removedTotal)} entfallene ${d.addedTotal + d.removedTotal === 1 ? "Beziehung" : "Beziehungen"} zwischen Vierteln`;
}

/** Who calls a member, as a part of a sentence. */
function callersDe(f: MemberFacts): string {
  if (!f.relationsKnown) return "wer ihn aufruft, ist nicht bekannt (das Modell kennt keine Beziehungen zwischen Membern)";
  if (f.callerTotal === 0) return "nichts ruft ihn auf oder benutzt ihn";
  return `aufgerufen oder benutzt von ${plural(f.callerTotal, "Member", "Membern")} in ${plural(f.callerTypes, "Typ", "Typen")} (${plural(f.callerPlaces, "Stelle", "Stellen")})`;
}

const noteWord = (kind: NotePreview["kind"]) => `Vermerk ${kind === "keep" ? "KEEP" : "CAUTION"}`;

function noteDe(kind: NotePreview["kind"], name: string, exists: boolean): string {
  return `${noteWord(kind)} an ${name}: nichts zu schätzen.${exists ? ` ${name} hat schon einen ${noteWord(kind)}.` : ""}`;
}

function memberSentenceDe(p: StepPreview, f: MemberFacts): string {
  const name = memberName(f.member);
  switch (p.op) {
    case "remove": {
      const chain = p.memberChainTotal ?? 0;
      const then = chain === 0 ? "sonst würde nichts ungenutzt" : chain === 1 ? "danach wäre 1 privater Member ungenutzt" : `danach wären ${fmt(chain)} private Member ungenutzt`;
      return `Das Entfernen von ${name} gibt ${plural(p.freedLines, "Zeile", "Zeilen")} frei; ${then}. Jetzt: ${callersDe(f)}.`;
    }
    case "rename": {
      let s = `Das Umbenennen von ${name} in ${plainLine(p.newName)} ändert ${plural(p.places, "Stelle", "Stellen")} in ${plural(p.referrerTotal, "Typ", "Typen")}.`;
      if (!f.relationsKnown) s += " Die Stellen sind nicht bekannt (das Modell kennt keine Beziehungen zwischen Membern).";
      if ((p.memberConflicts?.length ?? 0) > 0) s += ` Name vergeben: ${namesDe(p.memberConflicts!.map((c) => plainLine(c)))}.`;
      return s;
    }
    case "move": {
      const cycles = p.newCycles.length === 0 ? "keine neuen Zyklen" : p.newCycles.length === 1 ? "1 neuer oder gewachsener Zyklus" : `${fmt(p.newCycles.length)} neue oder gewachsene Zyklen`;
      let s = `Das Verschieben von ${name} in ${sh(p.toTypeName ?? p.newQualifiedName)} (Schätzung): ${relationsDe(p.districts)}, ${cycles}.`;
      const left = p.leftBehindTotal ?? 0;
      if (left > 0) s += left === 1 ? " Er benutzt 1 Member, der zurückbleibt." : ` Er benutzt ${fmt(left)} Member, die zurückbleiben.`;
      if ((p.memberConflicts?.length ?? 0) > 0) s += ` Name vergeben: ${namesDe(p.memberConflicts!.map((c) => plainLine(c)))}.`;
      return s;
    }
    case "note":
      return noteDe(p.kind, name, p.exists);
    case "split":
      return `Das Aufteilen von ${name}: noch nicht geschätzt.`;
  }
}

function removeDe(p: RemovePreview): string {
  let s = `Das Entfernen von ${sh(p.name)} gibt ${plural(p.freedLines, "Zeile", "Zeilen")} frei`;
  if (p.chainTotal > 0) {
    const tests = p.chain.filter((c) => c.becomes === "testsOnly").length;
    const kette = `Kette${tests > 0 ? `, davon ${fmt(tests)} nur von Tests benutzt` : ""}`;
    s += p.chainTotal === 1 ? `; danach wäre 1 weiterer Typ ungenutzt (${kette})` : `; danach wären ${fmt(p.chainTotal)} weitere Typen ungenutzt (${kette})`;
  } else s += "; sonst würde nichts ungenutzt";
  s += ".";
  if (p.referrerTotal > 0) s += ` Noch benutzt von ${plural(p.referrerTotal, "Typ", "Typen")} (${plural(p.referrerPlaces, "Stelle", "Stellen")}).`;
  return s;
}

/** "seine 3 geschachtelten Typen", or "45 seiner 100 geschachtelten Typen" (as core). */
function nestedOfDe(referred: number, total: number | undefined): string {
  if (total === undefined || total <= referred) return referred === 1 ? "1 geschachtelten Typ in ihm" : `${fmt(referred)} geschachtelte Typen in ihm`;
  return `${fmt(referred)} seiner ${fmt(total)} geschachtelten Typen`;
}

function renameDe(p: RenamePreview): string {
  // As core: the places on its nested types apart, they name the type only where they are written in full.
  const nested = p.nestedPlaces ?? 0;
  let s =
    p.ownPlaces !== undefined && nested > 0
      ? `Das Umbenennen von ${sh(p.name)} in ${plainLine(p.newName)}: ${plural(p.ownPlaces, "Stelle verweist", "Stellen verweisen")} auf ihn und ${fmt(nested)} auf ${nestedOfDe(p.nestedTypes ?? 0, p.nestedTotal)}, in ${plural(p.referrerTotal, "Typ", "Typen")}; es ändern sich die, die den Namen schreiben.`
      : `Das Umbenennen von ${sh(p.name)} in ${plainLine(p.newName)} ändert ${plural(p.places, "Stelle", "Stellen")} in ${plural(p.referrerTotal, "Typ", "Typen")}.`;
  if (p.conflicts.length > 0) s += ` Name vergeben: ${namesDe(p.conflicts.map((c) => plainLine(c.name)))}.`;
  return s;
}

function moveDe(p: MovePreview): string {
  const to = p.toNamespace === "" ? "in den globalen Namespace" : `nach ${plainLine(p.toNamespace)}`;
  const into = p.toProject !== p.fromProject ? ` in ${plainLine(p.toProjectName)}` : "";
  const cycles =
    p.newCycles.length === 0
      ? "keine neuen Zyklen"
      : p.newCycles
          .map((c) => {
            const level = c.level === "project" ? "Projekten" : "Vierteln";
            const named = cycleMemberNames(c);
            // In brackets the districts or projects stand alone; after "zwischen den" in the dative.
            const members = namesDe(named.names.map((m) => plainLine(m)), c.size, { more: c.grown ? NOM_N : DAT });
            const where = named.project !== null ? ` in ${plainLine(named.project)}` : "";
            return c.grown ? `ein Zyklus zwischen ${fmt(c.size)} ${level}${where} wächst (${members})` : `ein neuer Zyklus zwischen den ${level} ${members}${where}`;
          })
          .join(", ");
  let s = `Das Verschieben von ${sh(p.name)} ${to}${into} (Schätzung): ${relationsDe(p.districts)}, ${cycles}.`;
  const refs = p.projects.addedTotal;
  if (refs > 0) s += ` Braucht ${plural(refs, "neue Projektreferenz", "neue Projektreferenzen")} (${namesDe(p.newProjectReferences.map((r) => `${plainLine(r.fromLabel)} → ${plainLine(r.toLabel)}`), refs, { more: NOM_F })}).`;
  const against = p.againstFlow.length;
  if (against > 0) s += against === 1 ? " 1 Abhängigkeit läuft gegen die Schichten." : ` ${fmt(against)} Abhängigkeiten laufen gegen die Schichten.`;
  if (p.conflicts.length > 0) s += ` Name vergeben: ${namesDe(p.conflicts.map((c) => plainLine(c.name)))}.`;
  return s;
}

const splitDe = (p: SplitPreview) => `Das Aufteilen von ${sh(p.name)}: noch nicht geschätzt.`;

/** A value of a notice: a list of names (types or members; `more` says how its rest is said), a number, or a text. */
const value = (n: ProposalNotice, key: string, more: MoreDe = NOM_M): string => {
  const v = n.values?.[key];
  return Array.isArray(v) ? namesDe(v.map((x) => plainLine(x, 120)), v.length, { more }) : typeof v === "number" ? fmt(v) : plainLine(String(v ?? "?"), 200);
};
const number = (n: ProposalNotice, key: string): number => Number(n.values?.[key] ?? 0);

/** A notice or warning of the preview in German (`ProposalNotice`); null for a key this window does not know. */
export function noticeDe(n: ProposalNotice): string | null {
  const v = (key: string, more?: MoreDe) => value(n, key, more);
  const op = n.values?.op;
  switch (n.key) {
    case "noteExists":
      return `${v("name")} hat schon einen ${noteWord(n.values?.kind === "keep" ? "keep" : "caution")} im Modell.`;
    case "stillReferenced":
      return `Noch benutzt von ${plural(number(n, "types"), "Typ", "Typen")} (${plural(number(n, "places"), "Stelle", "Stellen")}): Diese Benutzungen müssen zuerst weg.`;
    case "keepNote":
      return `${v("name")} hat einen Vermerk KEEP: Jemand hat entschieden, dass er bleibt.`;
    case "nameTaken":
      return `Der Name ${v("name")} ist vergeben: ${v("names")}.`;
    case "inheritorsName":
      return "Typen, die von ihm erben oder ihn implementieren, nennen ihn auch; sie sind mitgezählt.";
    case "estimateReferences":
      return "Schätzung: setzt voraus, dass jeder Verweis auf den Typ angepasst wird.";
    case "targetHasType":
      return `Das Ziel hat schon einen Typ namens ${v("name")}: ${v("names")}.`;
    case "sharedFiles":
      return number(n, "count") === 1
        ? "Eine Datei enthält auch andere Typen: Die verschobenen Typen müssen in eine eigene Datei."
        : `${v("count")} Dateien enthalten auch andere Typen: Die verschobenen Typen müssen in eine eigene Datei.`;
    case "dependsOnTest":
      return `${v("project")} würde vom Testprojekt ${v("test")} abhängen.`;
    case "splitNotEstimated":
      return "Das Aufteilen wird noch nicht geschätzt.";
    case "noMemberRelations":
      return "Das Modell kennt keine Beziehungen zwischen Membern: Wer ihn aufruft, ist nicht bekannt, nur welche Typen auf seinen Typ verweisen.";
    case "overrides":
      return `${v("name")} überschreibt oder implementiert ${v("names", ACC_M)} (gleiche Signatur): ${op === "rename" ? "gemeinsam umbenennen, sonst tut er das nicht mehr" : op === "remove" ? "ohne ihn läuft anderer Code, oder der Build schlägt fehl" : "in einem anderen Typ tut er das nicht mehr"}.`;
    case "redeclared": {
      const count = number(n, "count");
      const who = count === 1 ? "1 Typ deklariert" : `${v("count")} Typen deklarieren`;
      return `${who} ihn mit gleicher Signatur erneut (Überschreibungen oder Implementierungen): ${op === "rename" ? "gemeinsam umbenennen" : "sie überschreiben oder implementieren ihn dann nicht mehr"}.`;
    }
    case "stillCalled":
      return `Noch aufgerufen oder benutzt von ${plural(number(n, "members"), "Member", "Membern")} in ${plural(number(n, "types"), "Typ", "Typen")} (${plural(number(n, "places"), "Stelle", "Stellen")}): Diese Benutzungen müssen zuerst weg.`;
    case "memberNameTaken":
      return `Der Name ${v("name")} ist in ${v("type")} vergeben: ${v("names")}.`;
    case "overloadOf":
      return `${v("name")} wird eine Überladung von ${v("names", DAT)}.`;
    case "estimateCalls":
      return "Schätzung: setzt voraus, dass jeder Aufruf dem Member in seinen neuen Typ folgt.";
    case "leftBehind":
      return number(n, "count") === 1
        ? `Er benutzt 1 Member von ${v("type")}, der zurückbleibt: Er braucht einen Weg dorthin, oder auch der wird verschoben.`
        : `Er benutzt ${v("count")} Member von ${v("type")}, die zurückbleiben: Er braucht einen Weg dorthin, oder auch sie werden verschoben.`;
    case "targetAlreadyHas":
      return `${v("type")} hat schon ${v("names", ACC_M)}.`;
    case "projectNotAnalysed":
      return `${v("project")} ließ sich nicht analysieren: Die Vorschau kennt seine Typen und Beziehungen nicht.`;
    case "testAndProduction":
      return `Damit wandert ${v("name")} zwischen Testcode und Produktionscode.`;
    default:
      return null;
  }
}

/** Why a step of a proposal no longer fits the model, in German, by its code. */
export const STALE_DE: Readonly<Record<string, string>> = {
  unknownTarget: "Ein Ziel gibt es im Modell nicht (mehr).",
  ambiguousTarget: "Ein Name passt auf mehrere Symbole.",
  notAType: "Das Ziel ist kein Typ, wo einer gebraucht wird.",
  conflictingSteps: "Zwei Schritte am selben Ziel schließen sich aus.",
  invalidNamespace: "Das Ziel ist kein Namespace.",
  invalidName: "Der neue Name geht nicht.",
  nestedType: "Ein geschachtelter Typ lässt sich nicht allein verschieben.",
  noChange: "Der Schritt ändert nichts mehr: Er sieht schon erledigt aus.",
  invalidText: "Die Begründung des Vermerks geht so nicht.",
  unknownMember: "Ein genannter Member fehlt dem Typ.",
};

// ---------------------------------------------------------------------------------------------
// Before and after: what all steps together change (as `proposalEffectLines` of core)

/** "Projekten", "Vierteln", "Typen": after "zwischen den" (dative). */
const LEVEL_DE: Readonly<Record<EffectCycle["level"], string>> = { project: "Projekten", district: "Vierteln", type: "Typen" };
/** After "wächst auf N": the accusative. */
const LEVEL_DE_ACC: Readonly<Record<EffectCycle["level"], string>> = { project: "Projekte", district: "Viertel", type: "Typen" };

/** The members of a cycle, the rest counted in the dative ("zwischen den Vierteln A, B und 2 weiteren") or standing alone. */
function effectMembersDe(level: EffectCycle["level"], members: EffectCycle["members"], size: number, dative: boolean): string {
  // Alone: "(A, B und 1 weiterer)" for types, "(A, B und 1 weiteres)" for districts and projects.
  const more = dative ? DAT : level === "type" ? NOM_M : NOM_N;
  if (level === "type") return namesDe(effectTypeNames(members.map((m) => m.label)), size, { max: 3, more });
  const named = cycleMemberNames({ level, members });
  return `${namesDe(named.names.map((m) => plainLine(m)), size, { max: 3, more })}${named.project !== null ? ` in ${plainLine(named.project)}` : ""}`;
}

function effectCycleDe(c: EffectCycle): string {
  const level = LEVEL_DE[c.level];
  const between = effectMembersDe(c.level, c.members, c.size, true);
  const alone = effectMembersDe(c.level, c.members, c.size, false);
  const today = `Der heutige Zyklus zwischen ${fmt(c.size)} ${level} (${alone})`;
  switch (c.change) {
    case "dissolved":
      return `Der Zyklus zwischen den ${level} ${between} löst sich auf.`;
    case "smaller":
      return `${today} wird kleiner: ${fmt(c.left![0]!)} bleiben darin.`;
    case "split":
      return `${today} zerfällt in Zyklen aus ${namesDe(c.left!.map(fmt), c.left!.length, { more: DAT })}.`;
    case "changed":
      return `Der Zyklus zwischen den ${level} ${between} besteht mit anderen Mitgliedern weiter, zwischen ${effectMembersDe(c.level, c.now!, c.now!.length, true)}: weder aufgelöst noch kleiner.`;
    case "grown":
      return `Ein Zyklus wächst auf ${fmt(c.size)} ${LEVEL_DE_ACC[c.level]} (${alone})${c.level === "project" ? "; der Build schlägt fehl" : ""}.`;
    case "new":
      return `Ein neuer Zyklus zwischen den ${level} ${between}${c.level === "project" ? "; der Build schlägt fehl" : ""}.`;
  }
}

function layerPairDe(p: LayerPairChange): string {
  const parts: string[] = [];
  if (p.gone > 0) parts.push(`${fmt(p.gone)} ${p.gone === 1 ? "fällt" : "fallen"} weg`);
  if (p.came > 0) parts.push(`${fmt(p.came)} ${p.came === 1 ? "kommt" : "kommen"} dazu`);
  if (p.unjudged > 0) parts.push(`${fmt(p.unjudged)} danach nicht beurteilbar`);
  const x = p.examples[0];
  const example = x ? ` (zum Beispiel ${x.change === "gone" ? "fällt" : "kommt"} ${sh(x.from)} → ${sh(x.to)} ${x.change === "gone" ? "weg" : "dazu"})` : "";
  return `${plainLine(p.from, 60)} → ${plainLine(p.to, 60)}: ${parts.join(", ")}${example}`;
}

function effectLinesDe(effect: ProposalEffect, steps: readonly StepPreview[]): string[] {
  const out: string[] = [];
  if (effectNotFollowed(effect, steps)) {
    if (effect.gaps.includes("removedMember")) out.push("Was sich mit einem entfernten Member auflöst, ist nicht geschätzt: Seine Beziehungen bleiben im Vergleich.");
    if (effect.gaps.includes("memberRelations")) out.push("Was ein verschobener Member ändert, ist nicht bekannt: Das Modell kennt keine Beziehungen zwischen Membern.");
    return out;
  }
  const shown = effectShown(effect, steps.length);
  for (const c of shown.cycles) out.push(effectCycleDe(c));
  if (shown.more > 0) out.push(shown.more === 1 ? "Und 1 weitere Änderung an Zyklen." : `Und ${fmt(shown.more)} weitere Änderungen an Zyklen.`);
  const counts = effect.cycleCounts;
  if (counts.dissolved + counts.smaller + counts.split === 0) {
    out.push(counts.new + counts.grown + counts.changed === 0 ? "Kein Zyklus entsteht, löst sich auf oder wird kleiner." : "Kein Zyklus löst sich auf oder wird kleiner.");
  }
  for (const f of shown.flow) {
    const from = plainLine(f.fromLabel, 80);
    const to = plainLine(f.toLabel, 80);
    if (f.change === "removed" && f.movedTo) out.push(`${from} hängt nicht mehr von ${to} ab (gegen die Schichtung), aber Beziehungen daraus laufen dann als ${namesDe(f.movedTo.map((p) => plainLine(p, 160)), f.movedTo.length, { more: NOM_F })}: nicht als weggefallen gezählt.`);
    else if (f.change === "removed") out.push(`${from} hängt nicht mehr von ${to} ab: Eine Abhängigkeit gegen die Schichtung fällt weg.`);
    else if (f.change === "smaller") out.push(`${from} hängt gegen die Schichtung mit ${plural(f.after, "Beziehung", "Beziehungen")} statt ${fmt(f.before)} von ${to} ab; die Abhängigkeit bleibt.`);
    else out.push(`${from} würde gegen die Schichtung von ${to} abhängen.`);
  }
  const layers = effect.layers;
  if (!layers) out.push("Beziehungen gegen die Schichten sind nicht beurteilt: Das Modell kennt keine Schichten.");
  else if (layers.gone + layers.came + layers.unjudged === 0) {
    if (layers.unknown === 0) out.push("Keine Typ-Beziehung gegen die Schichten fällt weg oder kommt dazu.");
  }
  else {
    const pairs = layers.pairs.slice(0, 3).map(layerPairDe);
    const more = layers.pairs.length - pairs.length;
    out.push(`Typ-Beziehungen gegen die Schichten: ${pairs.join("; ")}${more > 0 ? `; und ${plural(more, "weiteres Schichtenpaar", "weitere Schichtenpaare")}` : ""}.`);
  }
  if (layers && layers.unknown > 0) {
    out.push(layers.unknown === 1 ? "1 Beziehung ist danach nicht gegen die Schichten zu beurteilen: Ob sie gegen sie läuft, ist nicht bekannt." : `${fmt(layers.unknown)} Beziehungen sind danach nicht gegen die Schichten zu beurteilen: Ob sie gegen sie laufen, ist nicht bekannt.`);
  }
  if (effect.gaps.includes("stillUsed")) {
    const n = effect.stillUsed ?? 0;
    out.push(`Das setzt voraus, dass der Code, der das Entfernte noch benutzt, es nicht mehr braucht (${n === 1 ? "1 entfernter Typ oder Member wird noch benutzt" : `${fmt(n)} entfernte Typen oder Member werden noch benutzt`}).`);
  }
  if (effect.gaps.includes("removedMember")) out.push("Die Beziehungen eines entfernten Members bleiben in diesem Vergleich.");
  if (effect.gaps.includes("memberRelations")) out.push("Ein Member, dessen Beziehungen das Modell nicht kennt, nimmt hier nichts mit.");
  if (effect.gaps.includes("split")) out.push("Das Aufteilen gehört nicht zu diesem Vergleich.");
  if (layers?.assumed) out.push("Das Modell kennt keine Schichtregeln: Für einen verschobenen Typ wird angenommen, dass er die Schicht seiner neuen Nachbarn bekommt.");
  if (effect.passing) out.push("Nicht alles, was ein einzelner Schritt meldet, ist nach dem letzten Schritt noch da; es gilt dieser Vergleich.");
  return out;
}

/** What all steps together change, in the language of the window, one sentence each. */
export function effectSentences(effect: ProposalEffect, steps: readonly StepPreview[]): string[] {
  return locale() === "de" ? effectLinesDe(effect, steps) : proposalEffectLines(effect, steps).map(english);
}

/** One or two short sentences per step, for the card and the list: core's English, or the same in German. */
export function stepSentence(p: StepPreview): string {
  if (locale() !== "de") return english(proposalStepSentence(p));
  if (p.member) return memberSentenceDe(p, p.member);
  switch (p.op) {
    case "remove":
      return removeDe(p);
    case "rename":
      return renameDe(p);
    case "move":
      return moveDe(p);
    case "note":
      return noteDe(p.kind, sh(p.name), p.exists);
    case "split":
      return splitDe(p);
  }
}
