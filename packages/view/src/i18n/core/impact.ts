/**
 * Words and sentences of the lens Impact in the language of the window. Core writes them in English
 * (`IMPACT_STAGE_WORDS`, `IMPACT_LIMITS`, `impactLegend`, `impactSummaryText`, `impactStagesText`), the words `look`
 * and `show` read; the window says the same in German, built from the same result. A test fails when core adds a
 * stage or a limit without German words here.
 */

import {
  IMPACT_LIMITS,
  IMPACT_SELECTED,
  IMPACT_TESTS_UNKNOWN,
  ImpactBit,
  impactCertainWay,
  impactOutsideItems,
  impactTestsOutsideText,
  impactTestsText,
  type CityPackage,
  impactWayText,
  type ImpactTestTypes,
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
import { NOM_M, namesWithMoreDe, weitereDe } from "./more-de.js";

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
  "Typen in Testprojekten werden nach ihrem Projekt gezählt: Testklassen, Fixtures, Fakes und Hilfsklassen gleichermaßen; welche Testmethoden die Auswahl erreichen, kann nur das Analysewerkzeug sagen.",
] as const satisfies { length: (typeof IMPACT_LIMITS)["length"] };

/** The stage words of the window: `IMPACT_STAGE_WORDS_L[stage]`. */
export const IMPACT_STAGE_WORDS_L: Readonly<Record<number, string>> = localTable<number, string>(() => ({
  ...(locale() === "de" ? IMPACT_STAGE_WORDS_DE : englishTable<readonly string[]>(IMPACT_STAGE_WORDS)),
}));

/** The limits of the lens in the language of the window. */
export const impactLimits: () => readonly string[] = localList(() => (locale() === "de" ? IMPACT_LIMITS_DE : englishTable<readonly string[]>(IMPACT_LIMITS)));

const LEGEND_WORDS_DE: Readonly<Record<Exclude<ImpactLegendRow["kind"], "stage">, string>> = {
  selected: "Auswahl",
  tests: "in Testprojekten",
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
/** Dative after "in": "in 1 Stadt", "in 4 Städten". */
const inCities = (n: number) => `${fmt(n)} ${n === 1 ? "Stadt" : "Städten"}`;

/** "41 Typen in 4 Städten, 9 Tests": the sentence of the filter bar, as core's `impactSummaryText`. */
export function impactSummary(r: ImpactResult): string {
  if (locale() !== "de") return english(impactSummaryText(r));
  if (!r.available) return "Beziehungen in diesem Paket nicht bekannt";
  if (r.selection.length === 0) return "nichts ausgewählt";
  const t = r.total;
  if (t.types === 0 && t.tests === 0) return r.kinds ? `keine abhängigen Typen über ${r.kinds.join(", ")} gefunden` : "kein anderer Typ hängt von der Auswahl ab";
  const cities = r.cities.filter((c) => c.types > 0).length;
  return `${types(t.types)}${t.types > 0 ? ` in ${inCities(cities)}` : ""}, ${t.tests === 0 ? "keiner" : types(t.tests)} in Testprojekten`;
}

/** At most this many types of a certain way are named, as in core. */
const WAY_NAMED = 3;

/**
 * Core's `impactWayText` in the language of the window: "Direkte Nutzung möglich (über eine unsichere Beziehung). Eine
 * Abhängigkeit ist in 2 Schritten belegt (über B)." Null where the shortest way is certain.
 */
export function impactWay(r: ImpactResult, node: number, name?: (node: number) => string): string | null {
  if (locale() !== "de") {
    const text = impactWayText(r, node, name);
    return text === null ? null : english(text);
  }
  const d = r.distance[node]!;
  if (d === 0 || r.stage[node] === IMPACT_SELECTED) return null;
  const b = r.bits[node]!;
  if (b & ImpactBit.Uncertain) return "Nur über Beziehungen, die das Analysewerkzeug als unsicher markiert (Reflection, dynamische Aufrufe, nicht aufgelöste Injektion).";
  if (!(b & ImpactBit.NearerUncertain)) return null;
  const first = d === 1 ? "Direkte Nutzung möglich (über eine unsichere Beziehung)." : `In Entfernung ${fmt(d)} nur über unsichere Beziehungen.`;
  const way = name ? impactCertainWay(r, node) : [];
  const via = way.length === 0 ? "" : ` (über ${way.slice(0, WAY_NAMED).map(name!).join(" → ")}${way.length > WAY_NAMED ? " → …" : ""})`;
  return `${first} Eine Abhängigkeit ist in ${fmt(r.certainDistance[node]!)} Schritten belegt${via}.`;
}

/** Core's `impactTestsText` in the language of the window: what is known of the types in test projects. */
export function impactTests(r: ImpactResult, mapped: ImpactTestTypes | null, name?: (node: number) => string): string {
  if (locale() !== "de") return english(impactTestsText(r, mapped, name));
  const head = `${types(r.total.tests)} in Testprojekten`;
  const by = `nach ${r.total.tests === 1 ? "seinem" : "ihrem"} Projekt gezählt`;
  if (mapped === null) return `${head}, ${by}: ${r.total.tests === 1 ? "Ob er ein Test, eine Fixture oder eine Hilfsklasse ist" : "Welche davon Tests, Fixtures oder Hilfsklassen sind"}, sagt das Modell nicht`;
  if (mapped.mapped.length === 0) {
    if (mapped.known === 0) return mapped.unlisted > 0 ? `${head}, ${by}: Das Modell zählt ${mapped.unlisted === 1 ? "1 zugeordneten Test" : `${fmt(mapped.unlisted)} zugeordnete Tests`}, nennt aber keinen` : `${head}, ${by}: Das Analysewerkzeug ordnet der Auswahl keine Testmethode zu`;
    return `${head}, ${by}: ${r.total.tests === 1 ? "Er ist nicht die Klasse" : "Keiner davon ist die Klasse"} einer Testmethode, die das Analysewerkzeug der Auswahl zuordnet${unlistedDe(mapped)}`;
  }
  const k = mapped.mapped.length;
  const names = name ? mapped.mapped.slice(0, 3).map(name).join(", ") + (k > 3 ? ` und ${furtherTypesDe(k - 3)}` : "") : types(k);
  const rest = mapped.other > 0 ? `; ${mapped.other === 1 ? "1 weiterer zählt" : `${fmt(mapped.other)} weitere zählen`} nur nach dem Projekt (Fixture, Fake, Hilfsklasse oder ein Test, den das Analysewerkzeug nicht zuordnet)` : "";
  return `${head}: ${names} ${k === 1 ? "enthält" : "enthalten"} Testmethoden, die das Analysewerkzeug der Auswahl zuordnet${rest}`;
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

/** Core's `IMPACT_TESTS_UNKNOWN` in the language of the window: an older or reduced model does not say which tests reach. */
export function impactTestsUnknown(): string {
  if (locale() !== "de") return english(IMPACT_TESTS_UNKNOWN);
  return "Welche Testmethoden die Auswahl erreichen, sagt das Modell nicht (es enthält kein testedBy)";
}

/**
 * Core's `impactTestsOutsideText` in the language of the window: "Das Analysewerkzeug ordnet der Auswahl
 * MixerTests.Mixes() zu; die Testklasse liegt außerhalb des aktuellen Filters (use)". Null when it maps nothing the
 * kinds do not reach.
 */
export function impactTestsOutside(city: CityPackage, r: ImpactResult, tests: ImpactTestTypes | null): string | null {
  if (locale() !== "de") {
    const text = impactTestsOutsideText(city, r, tests);
    return text === null ? null : english(text);
  }
  if (!tests || tests.outside.length === 0) return null;
  const items = impactOutsideItems(city, tests).map((x) =>
    x.kind === "method" ? x.label : `${x.atLeast ? `mindestens ${fmt(x.count)} ${x.count === 1 ? "Testmethode" : "Testmethoden"}` : x.count === 1 ? "eine Testmethode" : x.count > 1 ? `${fmt(x.count)} Testmethoden` : "Testmethoden"} von ${x.label}`,
  );
  const list = namesWithMoreDe(items, items.length, 3, { case: "acc", gender: "f" });
  const one = tests.outside.length === 1;
  const classes = one ? "die Testklasse" : `die ${fmt(tests.outside.length)} Testklassen`;
  const where = tests.outside.every((o) => o.node < 0)
    ? `${one ? "die Testklasse liegt" : `die ${fmt(tests.outside.length)} Testklassen liegen`} nicht in der Stadt`
    : r.kinds
      ? `${classes} ${one ? "liegt" : "liegen"} außerhalb des aktuellen Filters (${r.kinds.join(", ")})${tests.outside.some((o) => o.node < 0) ? " oder nicht in der Stadt" : ""}`
      : `die Typbeziehungen erreichen ${classes} nicht`;
  return `Das Analysewerkzeug ordnet der Auswahl ${list} zu; ${where}${unlistedDe(tests)}`;
}

/** Core's `impactUnlistedText` in German: the model does not name every mapped test class. */
function unlistedDe(tests: ImpactTestTypes): string {
  if (tests.unlisted <= 0) return "";
  return `; das Modell nennt nur einen Teil der zugeordneten Tests (${tests.unlisted === 1 ? "1 weiterer ist" : `${fmt(tests.unlisted)} weitere sind`} nicht genannt)`;
}
