/**
 * Words and sentences of the lens Impact in the language of the window. Core writes them in English
 * (`IMPACT_STAGE_WORDS`, `IMPACT_LIMITS`, `impactLegend`, `impactSummaryText`, `impactStagesText`), the words `look`
 * and `show` read; the window says the same in German, built from the same result. A test fails when core adds a
 * stage or a limit without German words here.
 */

import {
  IMPACT_LIMITS,
  IMPACT_STAGE_WORDS,
  impactLegend,
  impactOfOneType,
  impactStagesText,
  impactSummaryText,
  type ImpactLegendRow,
  type ImpactResult,
} from "@codecivitas/core";
import { localList, localTable, locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english, englishTable } from "./english.js";
import { NOM_M, weitereDe } from "./more-de.js";

/**
 * "9.400 weitere" / "1 weiterer" at distance 3 and more: the stages count types (der Typ), in a list after a colon or
 * in brackets, so nominative masculine.
 */
export const furtherTypesDe = (n: number): string => `${formatNumber(n)} ${weitereDe(n, NOM_M)}`;

/** German words of the stages by distance; index 0 is the selection and has none. */
export const IMPACT_STAGE_WORDS_DE = ["", "direkt", "Entfernung 2", "Entfernung 3 und mehr"] as const satisfies { length: (typeof IMPACT_STAGE_WORDS)["length"] };

/** What the lens can and cannot tell, in German, in the order of core. */
export const IMPACT_LIMITS_DE = [
  "Eine Näherung über die Beziehungen der Typen: Eine Änderung an einem Member erreicht nur die Typen, die diesen Member benutzen; die Linse zeigt jeden Typ, der den Typ benutzt.",
  "Beziehungen, die das Analysewerkzeug als unsicher markiert (Reflection, dynamische Aufrufe, nicht aufgelöste Injektion), zählen mit; Typen, die nur über sie erreicht werden, werden getrennt gezählt.",
  "Nur die Typen dieser Solution: Pakete, andere Solutions und Aufrufer von außen sind nicht im Modell.",
] as const satisfies { length: (typeof IMPACT_LIMITS)["length"] };

/** The stage words of the window: `IMPACT_STAGE_WORDS_L[stage]`. */
export const IMPACT_STAGE_WORDS_L: Readonly<Record<number, string>> = localTable<number, string>(() => ({
  ...(locale() === "de" ? IMPACT_STAGE_WORDS_DE : englishTable<readonly string[]>(IMPACT_STAGE_WORDS)),
}));

/** The limits of the lens in the language of the window. */
export const impactLimits: () => readonly string[] = localList(() => (locale() === "de" ? IMPACT_LIMITS_DE : englishTable<readonly string[]>(IMPACT_LIMITS)));

const LEGEND_WORDS_DE: Readonly<Record<Exclude<ImpactLegendRow["kind"], "stage">, string>> = {
  selected: "Auswahl",
  tests: "Tests",
  uncertain: "nur über unsichere Beziehungen",
};

/** The rows of the legend as core's `impactLegend`, their labels in the language of the window. */
export function impactLegendRows(r: ImpactResult): ImpactLegendRow[] {
  const rows = impactLegend(r);
  if (locale() !== "de") return rows.map((row) => ({ ...row, label: english(row.label) }));
  return rows.map((row) => ({ ...row, label: row.kind === "stage" ? IMPACT_STAGE_WORDS_DE[row.stage]! : LEGEND_WORDS_DE[row.kind] }));
}

const fmt = formatNumber;
const types = (n: number) => `${fmt(n)} ${n === 1 ? "Typ" : "Typen"}`;

/**
 * German of core's `shareText`: "53 % der 2.743 Typen außerhalb der Tests", the share of a wide result and the types it
 * counts against (tests and the selection left out), so the number is not read as a share of the whole solution.
 */
export function shareTextDe(share: number, base: number): string {
  return `${Math.round(share * 100)} % ${base === 1 ? "des 1 Typs" : `der ${fmt(base)} Typen`} außerhalb der Tests`;
}
const tests = (n: number) => `${fmt(n)} ${n === 1 ? "Test" : "Tests"}`;
/** Dative after "in": "in 1 Stadt", "in 4 Städten". */
const inCities = (n: number) => `${fmt(n)} ${n === 1 ? "Stadt" : "Städten"}`;

/** "41 Typen in 4 Städten, 9 Tests": the sentence of the filter bar, as core's `impactSummaryText`. */
export function impactSummary(r: ImpactResult): string {
  if (locale() !== "de") return english(impactSummaryText(r));
  if (!r.available) return "Beziehungen in diesem Paket nicht bekannt";
  if (r.selection.length === 0) return "nichts ausgewählt";
  const t = r.total;
  if (t.types === 0 && t.tests === 0) return "kein anderer Typ hängt von der Auswahl ab";
  const cities = r.cities.filter((c) => c.types > 0).length;
  return `${types(t.types)}${t.types > 0 ? ` in ${inCities(cities)}` : ""}, ${tests(t.tests)}`;
}

/**
 * The stages in words, as core's `impactStagesText`. Small: "12 direkt, 20 in Entfernung 2, 9 in Entfernung 3 und
 * mehr (bis 5)". Wide: "968 direkt, 4.000 in Entfernung 2 und 9.400 weitere in Entfernung 3 und mehr, 62 % der
 * 2.743 Typen außerhalb der Tests".
 */
export function impactStages(r: ImpactResult): string {
  if (locale() !== "de") return english(impactStagesText(r));
  const s = r.total.stages;
  const k = r.ownNested.types;
  const own = k === 0 ? "" : impactOfOneType(r) ? ` samt ${k === 1 ? "seinem 1 eigenen geschachtelten Typ" : `seinen ${fmt(k)} eigenen geschachtelten Typen`}` : ` samt ${k === 1 ? "1 in der Auswahl geschachtelten Typ" : `${fmt(k)} in der Auswahl geschachtelten Typen`}`;
  const direct = `${fmt(s[1]!)} direkt${own}`;
  if (r.wide) return `${direct}, ${fmt(s[2]!)} in Entfernung 2 und ${furtherTypesDe(s[3]!)} in Entfernung 3 und mehr, ${shareTextDe(r.share, r.solution)}`;
  const parts = [direct];
  if (s[2]! > 0 || s[3]! > 0) parts.push(`${fmt(s[2]!)} in Entfernung 2`);
  if (s[3]! > 0) parts.push(`${fmt(s[3]!)} in Entfernung 3 und mehr (bis ${fmt(r.maxDistance)})`);
  return parts.join(", ");
}
