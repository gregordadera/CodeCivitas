/**
 * The German of "and n more" at the end of a list of names: the word "weitere" takes the case and the gender the
 * sentence needs. "Der Name ist vergeben: A, B und 1 weiterer" (a type, nominative), "das Ziel hat schon A und 1
 * weiteren" (a member, accusative), "zwischen den Vierteln A, B und 2 weiteren" (dative), "Dateien: a, b und 1
 * weitere" (a file). Numbers in German format; no DOM.
 */

import { NodeKind } from "@codecivitas/core";
import { formatList, type PluralText } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";

export type CaseDe = "nom" | "acc" | "dat";
export type GenderDe = "m" | "f" | "n";

/** How the rest of a list is said: the case of the list in its sentence, and the gender of what it lists. */
export interface MoreDe {
  case: CaseDe;
  gender: GenderDe;
}

/** "weitere", "weiterer", "weiteres", "weiteren": after a number n, without an article. */
export function weitereDe(n: number, g: MoreDe): string {
  // Dative, singular and plural alike: "mit 1 weiteren", "zwischen 2 weiteren".
  if (g.case === "dat") return "weiteren";
  if (n !== 1) return "weitere";
  if (g.gender === "f") return "weitere";
  if (g.gender === "n") return "weiteres";
  return g.case === "acc" ? "weiteren" : "weiterer";
}

/** "a", "a und b", "a, b, c und 4 weitere": `max` names, then the rest counted in the form `g` asks for. */
export function namesWithMoreDe(items: readonly string[], total: number, max: number, g: MoreDe): string {
  const shown = items.slice(0, max);
  const rest = total - shown.length;
  if (rest > 0) return `${shown.join(", ")} und ${formatNumber(Math.round(rest))} ${weitereDe(rest, g)}`;
  return formatList([...shown], "conjunction", "de");
}

/**
 * A German text of a message table with `{weitere}` where the word goes, as the plural pair the table picks by
 * `count`: "{names} und {count} {weitere}" with `NOM_N` gives "… und 1 weiteres" and "… und 2 weitere". The text
 * must count the rest with the parameter `count`.
 */
export function moreTextDe(text: string, g: MoreDe): PluralText {
  return { one: text.replace("{weitere}", weitereDe(1, g)), other: text.replace("{weitere}", weitereDe(2, g)) };
}

/**
 * The gender of what a node of the city is called in German, for the rest of a list of places: der Typ (a building),
 * das Viertel, die Stadt, die Region, das Land.
 */
export function placeGenderDe(kind: number | undefined): GenderDe {
  if (kind === NodeKind.District || kind === NodeKind.Land) return "n";
  if (kind === NodeKind.City || kind === NodeKind.Region) return "f";
  return "m";
}

/** Lists of types, members and names (der Typ, der Member, der Name), as subject or after a colon. */
export const NOM_M: MoreDe = { case: "nom", gender: "m" };
/** Lists of districts and projects (das Viertel, das Projekt), as subject or after a colon. */
export const NOM_N: MoreDe = { case: "nom", gender: "n" };
/** Lists of files, references and dependencies (die Datei, die Referenz, die Abhängigkeit). */
export const NOM_F: MoreDe = { case: "nom", gender: "f" };
/** Types or members as the object of a verb: "hat schon A und 1 weiteren". */
export const ACC_M: MoreDe = { case: "acc", gender: "m" };
/** After "von", "zwischen den", "in", "mit": the gender does not matter. */
export const DAT: MoreDe = { case: "dat", gender: "m" };
