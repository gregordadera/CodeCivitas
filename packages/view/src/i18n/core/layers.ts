/**
 * Words and sentences of the lens Layers in the language of the window. Core writes them in English (`classText`,
 * `layerSummaryText`, the labels of `layerLegend`, `LAYER_RULE_LIMITS`), the words `look` reads; the window says the
 * same in German, built from the same package. The names of layers and roles ("Domain", "Service") come from the
 * model and stay as they are.
 */

import {
  classOf,
  classText as classTextEn,
  LAYER_RULE_LIMITS,
  layerLegend,
  layerSummaryText,
  type CityPackage,
  type LayerLegendRow,
  type LayerMetric,
  type LayerTotals,
  type Origin,
} from "@codecivitas/core";
import { locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english } from "./english.js";

const fmt = formatNumber;

/** How the provider derived an entry that is not certain, in German: "Domain, per Regel vom Analysewerkzeug". */
export const DERIVED_WORDS_DE: Readonly<Record<Origin, string>> = {
  fact: "als Tatsache",
  explicit: "ausdrücklich",
  rule: "per Regel vom Analysewerkzeug",
  inferred: "vom Analysewerkzeug erschlossen",
};

/** The limits of the rule that reads layers from names, in German, in the order of core. */
export const LAYER_RULE_LIMITS_DE = [
  "Aus den Namen von Projekten, Solution-Ordnern und Namespaces abgeleitet; ein Name kann das eine sagen und der Code das andere tun.",
  "Projekte, deren Namen keine Schicht nennen, bleiben unbekannt.",
] as const satisfies { length: (typeof LAYER_RULE_LIMITS)["length"] };

/**
 * What a building is in the lens, in words, as core's `classText` (same signature): "Domain, certain" / "Domain,
 * sicher", "Domain, aus Namen abgeleitet", "Domain, per Regel vom Analysewerkzeug". Null without an entry.
 */
export function classText(city: CityPackage, metric: LayerMetric, node: number): string | null {
  if (locale() !== "de") {
    const text = classTextEn(city, metric, node);
    return text === null ? null : english(text);
  }
  const c = classOf(city, metric, node);
  if (!c) return null;
  return `${c.entry.value}, ${c.certain ? "sicher" : c.byNames ? "aus Namen abgeleitet" : DERIVED_WORDS_DE[c.origin]}`;
}

/** The rows of the legend as core's `layerLegend`, their labels in the language of the window. */
export function layerLegendRows(city: CityPackage, metric: LayerMetric): LayerLegendRow[] {
  const rows = layerLegend(city, metric);
  if (locale() !== "de") return rows.map((r) => (r.kind === "entry" && !r.entry?.other ? r : { ...r, label: english(r.label) }));
  return rows.map((r) => {
    if (r.kind === "entry") return r.entry?.other ? { ...r, label: metric === "layer" ? "andere Schichten" : "andere Rollen" } : r;
    if (r.kind === "unknown") return { ...r, label: metric === "layer" ? "keine Schicht bekannt" : "keine Rolle" };
    return { ...r, label: "Tests (keine Schicht)" };
  });
}

/** The limits a package carries for its rule (`layerInfo.rule.limits`): core's English sentences said in German. */
export function ruleLimits(limits: readonly string[]): string[] {
  if (locale() !== "de") return limits.map(english);
  return limits.map((s) => {
    const i = (LAYER_RULE_LIMITS as readonly string[]).indexOf(s);
    return i >= 0 ? LAYER_RULE_LIMITS_DE[i]! : s;
  });
}

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : "0 %");

/**
 * One line for the legend, as core's `layerSummaryText`: "4 Schichten auf 1.200 Typen (10 % sicher, 60 % vom
 * Analysewerkzeug abgeleitet, 30 % aus Namen abgeleitet); 40 ohne Schicht, 119 in Tests".
 */
export function layerSummary(t: LayerTotals): string {
  if (locale() !== "de") return english(layerSummaryText(t));
  const layer = t.metric === "layer";
  if (t.entries === 0) return layer ? "keine Schichten bekannt: Das Modell nennt keine, und die Namen legen keine nahe" : "keine Rollen bekannt: Das Modell nennt keine";
  const what = layer ? (t.entries === 1 ? "Schicht" : "Schichten") : t.entries === 1 ? "Rolle" : "Rollen";
  const parts = [`${fmt(t.entries)} ${what} auf ${fmt(t.assigned)} ${t.assigned === 1 ? "Typ" : "Typen"}`];
  const origin: string[] = [];
  if (t.certain > 0) origin.push(`${pct(t.certain, t.assigned)} sicher`);
  if (t.derivedByProvider > 0) origin.push(`${pct(t.derivedByProvider, t.assigned)} vom Analysewerkzeug abgeleitet`);
  if (t.byNames > 0) origin.push(`${pct(t.byNames, t.assigned)} aus Namen abgeleitet`);
  if (origin.length > 0) parts.push(origin.join(", "));
  const rest: string[] = [];
  if (t.unknown > 0) rest.push(`${fmt(t.unknown)} ohne ${layer ? "Schicht" : "Rolle"}`);
  if (t.tests > 0) rest.push(`${fmt(t.tests)} in Tests`);
  return `${parts.join(" (")}${origin.length > 0 ? ")" : ""}${rest.length > 0 ? `; ${rest.join(", ")}` : ""}`;
}
