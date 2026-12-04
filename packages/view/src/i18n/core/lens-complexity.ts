/**
 * Words of the lens Complexity in the language of the window. Core writes them in English (`TIER_WORDS`,
 * `COMPLEXITY_METRIC_TEXT`, `tierRangeText`), the words `look` and the agent read; the window says the same in German.
 * A test fails when core adds a tier or a metric without German words here.
 */

import { COMPLEXITY_METRIC_TEXT, TIER_WORDS, tierRangeText, type ComplexityMetric } from "@codecivitas/core";
import { localTable, locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english, englishTable } from "./english.js";

type MetricText = (typeof COMPLEXITY_METRIC_TEXT)[ComplexityMetric];

/** German words of the five tiers, low to very high. */
export const TIER_WORDS_DE = ["niedrig", "mäßig", "erhöht", "hoch", "sehr hoch"] as const satisfies { length: (typeof TIER_WORDS)["length"] };

/** German names of the metrics; `additive` as in core. */
export const COMPLEXITY_METRIC_TEXT_DE: Readonly<Record<ComplexityMetric, MetricText>> = {
  complexity: { name: "zyklomatische Komplexität", short: "Komplexität", what: "zyklomatische Komplexität, summiert über die Methoden eines Typs", additive: true },
  cognitive: { name: "kognitive Komplexität", short: "kognitiv", what: "kognitive Komplexität eines Typs, wie das Analysewerkzeug sie meldet", additive: true },
  complexityMax: { name: "komplexester Member", short: "max. Member", what: "zyklomatische Komplexität des komplexesten Members eines Typs", additive: false },
  lines: { name: "Codezeilen", short: "Zeilen", what: "Codezeilen eines Typs", additive: true },
  members: { name: "Member", short: "Member", what: "Zahl der Member eines Typs", additive: true },
  fanIn: { name: "Fan-in", short: "Fan-in", what: "verschiedene Typen, die von einem Typ abhängen", additive: false },
  fanOut: { name: "Fan-out", short: "Fan-out", what: "verschiedene Typen, von denen ein Typ abhängt", additive: false },
};

/** The tier words of the window: `TIER_WORDS_L[t]`. */
export const TIER_WORDS_L: Readonly<Record<number, string>> = localTable<number, string>(() => ({ ...tierWords() }));

/** The tier words of the window as a list, low first. */
export function tierWords(): readonly string[] {
  return locale() === "de" ? TIER_WORDS_DE : englishTable<readonly string[]>(TIER_WORDS);
}

/** The metric texts of the window: `COMPLEXITY_METRIC_TEXT_L[metric].name`. */
export const COMPLEXITY_METRIC_TEXT_L: Readonly<Record<ComplexityMetric, MetricText>> = localTable(() => (locale() === "de" ? COMPLEXITY_METRIC_TEXT_DE : englishTable(COMPLEXITY_METRIC_TEXT)));

/** "< 5", "5–9", "50 or more" / "50 oder mehr": the range of a tier, as core's `tierRangeText`. */
export function tierRange(bounds: readonly number[], t: number): string {
  if (locale() !== "de") return english(tierRangeText(bounds, t));
  const fmt = formatNumber;
  if (t === 0) return `< ${fmt(bounds[0]!)}`;
  if (t >= bounds.length) return `${fmt(bounds[bounds.length - 1]!)} oder mehr`;
  const lo = bounds[t - 1]!;
  const hi = bounds[t]! - 1;
  return lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
}
