/**
 * The lens "Complexity": where is it complicated? What it paints, says in the legend, the card and the
 * filter bar, and lists. The numbers come from the city package through the functions of core
 * (`lens-complexity.ts`), the same ones `look` uses, so window and agent say the same.
 *
 * - The city turns to dusk (`paintTiers` in `lens-tiers.ts`): low recedes, high glows on a ramp that grows lighter
 *   with the value. "Not known" glows a dim grey and is hatched, never like "low"; generated code is not rated
 *   and dimmed. The five most complex types carry their name.
 * - The metric is the scene's (`scene.metric`), so the agent and `look` see what the user chose; without one the
 *   lens shows cyclomatic complexity, or lines where the model has none (`complexityMetricFor`). A metric the
 *   package does not carry leaves the city in daylight, and the legend says why.
 * - Ratings and paints are kept per package and metric: changing the metric again rewrites only colours and states.
 *
 * No DOM here, tested in Node.
 */

import {
  COMPLEXITY_METRICS,
  COMPLEXITY_TIERS,
  complexityGroups,
  complexityMetricFor,
  complexityRanking,
  Flag,
  HOT_TIER,
  hottestGroups,
  memberComplexityTier,
  MEMBER_BOUNDS,
  metricAtLeast,
  metricAvailability,
  metricColumn,
  metricValue,
  METRIC_MAX,
  NodeKind,
  rateComplexity,
  Tier,
  type CityPackage,
  type ComplexityGroups,
  type ComplexityMetric,
  type ComplexityRating,
  type LensMetric,
} from "@codecivitas/core";
import { duskShown, GLOW_TIER, TIER_STATE_COLORS, tierColor, tierSwatch } from "../render/lens-ramp.js";
import { NodeState, type ArcLabel } from "../render/types.js";
import { countText, type KeyRow, type LensKey } from "../ui/lens-key.js";
import type { LegendItem, ListModel, ListRow, ListToggle } from "../ui/panels.js";
import { labelOf, placeText } from "../ui/places.js";
import { dayPaint, paintTiers, tierInk } from "./lens-tiers.js";
import type { RelationPaint } from "./relations.js";
import { formatNumber } from "../ui/number.js";
import { capital, localeVersion, localTable, messages } from "../i18n/i18n.js";
import {
  COMPLEXITY_METRIC_TEXT_L as COMPLEXITY_METRIC_TEXT,
  TIER_WORDS_L as TIER_WORDS,
  tierRange as tierRangeText,
} from "../i18n/core/lens-complexity.js";

const m = messages("lens.complexity", {
  needsMembers: { en: "needs members", de: "braucht Member" },
  notReported: { en: "not reported by the provider", de: "vom Analysewerkzeug nicht gemeldet" },
  needsLayout: { en: "needs a city of the current layout", de: "braucht eine Stadt im aktuellen Layout" },
  cyclomatic: { en: "cyclomatic", de: "zyklomatisch" },
  chipName: { en: "Complexity · {metric}", de: "Komplexität · {metric}" },
  command: { en: "Complexity: by {metric}", de: "Komplexität: {metric}" },
  whyMembers: { en: "the model has no members", de: "das Modell hat keine Member" },
  whyLayout: { en: "the city was laid out before it was counted", de: "die Stadt wurde angelegt, bevor gezählt wurde" },
  whyProvider: { en: "the provider does not report it", de: "das Analysewerkzeug meldet sie nicht" },
  missing: { en: "{metric} not known in this model: {why}", de: "{metric} ist in diesem Modell nicht bekannt: {why}" },
  waiting: { en: "Waiting for the buildings.", de: "Warte auf die Gebäude." },
  waitingLine: { en: "waiting for the buildings", de: "warte auf die Gebäude" },
  missingNote: { en: "{missing}. The city stays in daylight; choose another metric.", de: "{missing}. Die Stadt bleibt im Tageslicht; wähle eine andere Kennzahl." },
  notKnown: { en: "not known", de: "nicht bekannt" },
  hatched: { en: "hatched", de: "schraffiert" },
  notKnownTitle: { en: "The model gives no {metric} for these types", de: "Das Modell nennt für diese Typen keinen Wert ({metric})" },
  notRated: { en: "generated, not rated", de: "generiert, nicht bewertet" },
  notRatedTitle: { en: "Generated code is not rated: nobody maintains it", de: "Generierter Code wird nicht bewertet: niemand pflegt ihn" },
  relativeNote: {
    en: "Relative to this solution: the fixed scale put {percent} % of the types into one tier, so the tiers are its quantiles (50, 75, 90 and 97 %). They compare types within this solution, not with others.",
    de: "Relativ zu dieser Solution: Die feste Skala hätte {percent} % der Typen in eine Stufe gelegt, darum sind die Stufen ihre Quantile (50, 75, 90 und 97 %). Sie vergleichen Typen innerhalb dieser Solution, nicht mit anderen.",
  },
  fixedNote: {
    en: "Fixed scale: the same bounds in every solution, so a type changes its tier only when its code changes.",
    de: "Feste Skala: dieselben Grenzen in jeder Solution, also wechselt ein Typ seine Stufe nur, wenn sich sein Code ändert.",
  },
  rampNote: { en: "Inside a tier the colour grows lighter with the value. The five highest carry their name.", de: "Innerhalb einer Stufe wird die Farbe mit dem Wert heller. Die fünf höchsten tragen ihren Namen." },
  atLeastNote: { en: "Values of {max} or more are shown as “at least”.", de: "Werte ab {max} erscheinen als „mindestens“." },
  relative: { en: "relative to this solution", de: "relativ zu dieser Solution" },
  fixed: { en: "fixed scale", de: "feste Skala" },
  notKnownCount: { en: "not known {count}", de: "nicht bekannt {count}" },
  notKnownChip: { en: "{metric}: not known in this model", de: "{metric}: in diesem Modell nicht bekannt" },
  hotChip: { en: "{metric} · {count} {tier} or above", de: "{metric} · {count} {tier} oder höher" },
  noneHotChip: { en: "{metric} · none {tier} or above ✓", de: "{metric} · keiner {tier} oder höher ✓" },
  hotChipTitle: {
    en: { one: "{what}: {count} of {rated} rated types has {bound} or more", other: "{what}: {count} of {rated} rated types have {bound} or more" },
    de: { one: "{what}: {count} von {rated} bewerteten Typen hat {bound} oder mehr", other: "{what}: {count} von {rated} bewerteten Typen haben {bound} oder mehr" },
  },
  relativeTitle: { en: "The fixed scale said nothing here, so the tiers are the quantiles of this solution", de: "Die feste Skala sagte hier nichts aus, darum sind die Stufen die Quantile dieser Solution" },
  atLeast: { en: "at least {value}", de: "mindestens {value}" },
  hoverNotKnown: { en: "{metric} not known", de: "{metric} nicht bekannt" },
  cardNotKnown: { en: "{metric}: not known. The model gives no value for this type.", de: "{metric}: nicht bekannt. Das Modell nennt für diesen Typ keinen Wert." },
  cardNotRated: { en: "Generated code: not rated.", de: "Generierter Code: nicht bewertet." },
  noRated: { en: "No rated types here.", de: "Hier gibt es keine bewerteten Typen." },
  hotOf: { en: "{count} of {rated} types {tier} or above", de: "{count} von {rated} Typen {tier} oder höher" },
  totalOf: { en: "total {metric} {value}", de: "{metric} gesamt {value}" },
  largestOf: { en: "largest {metric} {value}", de: "{metric} maximal {value}" },
  most: { en: "Most: {name} ({value}, {tier})", de: "Am höchsten: {name} ({value}, {tier})" },
  types: { en: "Types", de: "Typen" },
  districts: { en: "Districts", de: "Viertel" },
  orAbove: { en: "{tier} or above", de: "{tier} oder höher" },
  onlyBound: { en: "Only types with {bound} or more", de: "Nur Typen mit {bound} oder mehr" },
  onlyHigh: { en: "Only types with the high values or more", de: "Nur Typen mit hohen Werten" },
  hideTests: { en: "hide tests", de: "Tests ausblenden" },
  hideTestsTitle: { en: "Leave out the types of test projects", de: "Typen aus Testprojekten weglassen" },
  chooseOther: { en: "Choose another metric in the panel Lenses.", de: "Wähle im Panel Linsen eine andere Kennzahl." },
  rated: { en: "{count} rated", de: "{count} bewertet" },
  countOrAbove: { en: "{count} {tier} or above", de: "{count} {tier} oder höher" },
  countNotKnown: { en: "{count} not known", de: "{count} nicht bekannt" },
  countGenerated: { en: "{count} generated", de: "{count} generiert" },
  districtTitle: {
    en: { one: "{count} district with types {tier} or above · {metric}", other: "{count} districts with types {tier} or above · {metric}" },
    de: "{count} Viertel mit Typen {tier} oder höher · {metric}",
  },
  colDistrict: { en: "District", de: "Viertel" },
  colShare: { en: "Share", de: "Anteil" },
  colTotal: { en: "Total", de: "Gesamt" },
  colLargest: { en: "Largest", de: "Maximum" },
  colMost: { en: "Most", de: "Spitze" },
  colWhere: { en: "Where", de: "Wo" },
  colName: { en: "Name", de: "Name" },
  colTier: { en: "Tier", de: "Stufe" },
  hotOfShown: { en: "{count} of {rated}", de: "{count} von {rated}" },
  noDistrict: { en: "No district has a type {tier} or above.", de: "Kein Viertel hat einen Typ {tier} oder höher." },
  withoutTests: { en: "outside tests", de: "außerhalb der Tests" },
  typesTitle: { en: { one: "{count} type by {metric}", other: "{count} types by {metric}" }, de: { one: "{count} Typ · {metric}", other: "{count} Typen · {metric}" } },
  noMatch: { en: "No type matches the filters.", de: "Kein Typ passt zu den Filtern." },
  floorNotKnown: { en: "complexity not known", de: "Komplexität nicht bekannt" },
  floorComplexity: { en: "complexity {value} ({tier})", de: "Komplexität {value} ({tier})" },
  floorTierFirst: { en: "floor: {tier} {range}", de: "Etage: {tier} {range}" },
  noCodePaths: { en: "no code paths (field, event)", de: "keine Codepfade (Feld, Ereignis)" },
});

const fmt = (n: number) => formatNumber(n);
/** Buildings named in the dusk. */
export const COMPLEXITY_LABELS = 5;

/** The scene's metric when it is one of this lens, else undefined (the lens's default). */
export function complexityChoice(metric: LensMetric | null | undefined): ComplexityMetric | undefined {
  return metric && (COMPLEXITY_METRICS as readonly string[]).includes(metric) ? (metric as ComplexityMetric) : undefined;
}

/** The metric the lens shows for the scene's choice. */
export function shownMetric(city: CityPackage | null, metric: LensMetric | null | undefined): ComplexityMetric {
  return complexityMetricFor(city, complexityChoice(metric));
}

/** "lines", "max member": the short name of a metric, for the chip and the legend line. */
export function metricWord(metric: ComplexityMetric): string {
  return COMPLEXITY_METRIC_TEXT[metric].short;
}

// --- cache -------------------------------------------------------------------------------------------------------

const ratings = new WeakMap<CityPackage, Map<ComplexityMetric, ComplexityRating | null>>();
const groups = new WeakMap<ComplexityRating, ComplexityGroups>();
/** Paints with the version of the language their labels were written in. */
const paints = new WeakMap<ComplexityRating, { at: number; paint: RelationPaint }>();

/** The rating of a package for a metric, computed once per package and metric. */
export function ratingOf(city: CityPackage | null, metric: ComplexityMetric): ComplexityRating | null {
  if (!city) return null;
  let byMetric = ratings.get(city);
  if (!byMetric) ratings.set(city, (byMetric = new Map()));
  if (!byMetric.has(metric)) byMetric.set(metric, rateComplexity(city, metric));
  return byMetric.get(metric)!;
}

/** Sums per district and city, once per rating. */
export function groupsOf(city: CityPackage, r: ComplexityRating): ComplexityGroups {
  let g = groups.get(r);
  if (!g) groups.set(r, (g = complexityGroups(city, r)));
  return g;
}

/** The lens has something to show: the package carries the metric and rates at least one building. */
export function hasRating(r: ComplexityRating | null): r is ComplexityRating {
  return r !== null && r.available && r.rated > 0;
}

// --- the city --------------------------------------------------------------------------------------------------

/** States, colours and labels of the lens; the city stays in daylight when the metric is not known. */
export function paintComplexity(city: CityPackage | null, metric: ComplexityMetric): RelationPaint {
  const r = ratingOf(city, metric);
  if (!city || !hasRating(r)) return dayPaint();
  const kept = paints.get(r);
  if (kept && kept.at === localeVersion()) return kept.paint;
  // The names go to production code, as `look` ranks; a solution of tests only names its tests.
  const outside = complexityRanking(city, r, COMPLEXITY_LABELS, { tests: false });
  const labels: ArcLabel[] = (outside.length > 0 ? outside : complexityRanking(city, r, COMPLEXITY_LABELS)).map((e) => ({
    node: e.node,
    text: `${labelOf(city, e.node)} · ${e.atLeast ? "≥ " : ""}${fmt(e.value)}`,
    color: tierInk(e.tier),
  }));
  const paint = paintTiers(city, { tier: r.tier, emphasis: r.emphasis }, labels);
  paints.set(r, { at: localeVersion(), paint });
  return paint;
}

// --- choice of the metric ------------------------------------------------------------------------------------------

export interface MetricOption {
  metric: ComplexityMetric;
  /** "Lines", "Max member". */
  label: string;
  /** What the metric is, or why it cannot be chosen. */
  title: string;
  available: boolean;
  /** Why not, in a few words: "needs members", "not reported by the provider". */
  reason?: string;
  on: boolean;
}

const MISSING_WORDS = localTable(() => ({ members: m("needsMembers"), provider: m("notReported"), layout: m("needsLayout") }));

/** The metrics in the order of core, each with whether it can be chosen and why not. */
export function metricOptions(city: CityPackage | null, shown: ComplexityMetric): MetricOption[] {
  return metricAvailability(city).map((a) => {
    const text = COMPLEXITY_METRIC_TEXT[a.metric];
    const reason = a.available ? undefined : MISSING_WORDS[a.missing ?? "provider"];
    return {
      metric: a.metric,
      label: metricLabel(a.metric),
      title: reason ? `${capital(text.name)}: ${reason}` : `${capital(text.what)}`,
      available: a.available,
      ...(reason ? { reason } : {}),
      on: a.metric === shown,
    };
  });
}

/** The name of a metric on a button and on the lens chip: "Lines", "Max member"; cyclomatic complexity as "cyclomatic". */
export function metricLabel(metric: ComplexityMetric): string {
  return capital(metricShortWord(metric));
}

/**
 * "cyclomatic", "lines": the short word of a metric as it stands inside a line, in English the label in lower case
 * (German nouns keep their capital: "Zeilen").
 */
export function metricShortWord(metric: ComplexityMetric): string {
  return metric === "complexity" ? m("cyclomatic") : COMPLEXITY_METRIC_TEXT[metric].short;
}

/** "Complexity · lines": the lens chip names the metric. */
export function complexityChipName(metric: ComplexityMetric): string {
  return m("chipName", { metric: metricShortWord(metric) });
}

/** "Complexity: by lines" / "Komplexität: Zeilen": the entry of the command palette that chooses a metric. */
export function complexityCommandLabel(metric: ComplexityMetric): string {
  return m("command", { metric: metricShortWord(metric) });
}

// --- legend ----------------------------------------------------------------------------------------------------

/** Why a metric is not in the package, as the legend says it. */
function missingSentence(city: CityPackage | null, metric: ComplexityMetric): string {
  const a = metricAvailability(city).find((x) => x.metric === metric);
  const why = a?.missing === "members" ? m("whyMembers") : a?.missing === "layout" ? m("whyLayout") : m("whyProvider");
  return m("missing", { metric: COMPLEXITY_METRIC_TEXT[metric].name, why });
}

/** The colour a "not rated" building shows with: dimmed. */
const notRatedSwatch = (night: boolean) => duskShown("#8a9099", NodeState.Dimmed, night);
const unknownSwatch = () => TIER_STATE_COLORS.unknown;
/** Bars of the tiers that recede: their samples are nearly the dark ground. */
const DIM_BAR = "#6f7b8a";

/** The whole legend of the lens for the panel Lenses: tiers from the top, not known, not rated, and notes. */
export function complexityKey(city: CityPackage | null, metric: ComplexityMetric, night = false): LensKey {
  const text = COMPLEXITY_METRIC_TEXT[metric];
  const r = ratingOf(city, metric);
  if (!city || city.stage !== "full" || !r) return { title: capital(text.name), rows: [], notes: [m("waiting")] };
  if (!hasRating(r)) return { title: capital(text.name), rows: [], notes: [m("missingNote", { missing: capital(missingSentence(city, metric)) })] };
  const all = r.rated + r.unknown + r.notRated;
  const share = (c: number) => (all > 0 ? c / all : 0);
  const rows: KeyRow[] = [];
  for (let t = r.counts.length - 1; t >= 0; t--) {
    const count = r.counts[t]!;
    rows.push({ swatch: "box", color: tierSwatch(t, night), ...(t < GLOW_TIER ? { barColor: DIM_BAR } : {}), label: TIER_WORDS[t]!, detail: tierRangeText(r.bounds, t), count, share: share(count), title: `${TIER_WORDS[t]}: ${tierRangeText(r.bounds, t)} · ${countText(count, share(count))}` });
  }
  if (r.unknown > 0) rows.push({ swatch: "hatch-fill", color: unknownSwatch(), label: m("notKnown"), detail: m("hatched"), count: r.unknown, share: share(r.unknown), title: m("notKnownTitle", { metric: text.short }) });
  if (r.notRated > 0) rows.push({ swatch: "box", color: notRatedSwatch(night), barColor: DIM_BAR, label: m("notRated"), count: r.notRated, share: share(r.notRated), title: m("notRatedTitle") });
  const notes = [`${capital(text.what)}.`];
  if (r.scale === "relative") notes.push(m("relativeNote", { percent: Math.round((r.fixedShare ?? 0.9) * 100) }));
  else notes.push(m("fixedNote"));
  notes.push(m("rampNote"));
  if (r.atLeast) notes.push(m("atLeastNote", { max: METRIC_MAX }));
  return { title: `${capital(text.name)} · ${r.scale === "relative" ? m("relative") : m("fixed")}`, rows, notes };
}

/**
 * The legend line: the metric and every tier with its count, from the top, then "not known"; with a relative scale
 * a word that says so. Without the metric the sentence why. All five tiers: a city without a glowing type still
 * names the tiers of its labelled buildings.
 */
export function complexityLegendLine(city: CityPackage | null, metric: ComplexityMetric, night = false): LegendItem[] {
  const r = ratingOf(city, metric);
  if (!city || city.stage !== "full") return [{ swatch: "none", text: m("waitingLine") }];
  if (!hasRating(r)) return [{ swatch: "none", text: missingSentence(city, metric) }];
  const items: LegendItem[] = [{ swatch: "none", text: `${COMPLEXITY_METRIC_TEXT[metric].name}:` }];
  for (let t = r.counts.length - 1; t >= 0; t--) items.push({ swatch: "box", color: tierSwatch(t, night), text: `${TIER_WORDS[t]} ${fmt(r.counts[t]!)}` });
  if (r.unknown > 0) items.push({ swatch: "hatch-fill", color: unknownSwatch(), text: m("notKnownCount", { count: r.unknown }) });
  if (r.scale === "relative") items.push({ swatch: "none", text: m("relative") });
  return items;
}

/** Chips of the filter bar: what the lens counts, and the scale where it is relative. They only inform. */
export function complexityChips(city: CityPackage | null, metric: ComplexityMetric): { text: string; title: string }[] {
  const r = ratingOf(city, metric);
  if (!city || city.stage !== "full" || !r) return [];
  const text = COMPLEXITY_METRIC_TEXT[metric];
  if (!hasRating(r)) return [{ text: m("notKnownChip", { metric: text.short }), title: capital(missingSentence(city, metric)) }];
  const hot = r.counts.slice(HOT_TIER).reduce((s, c) => s + c, 0);
  const tier = TIER_WORDS[HOT_TIER]!;
  // None high or above: a positive sentence, not a zero.
  const chips = [{ text: hot === 0 ? m("noneHotChip", { metric: text.short, tier }) : m("hotChip", { metric: text.short, count: hot, tier }), title: m("hotChipTitle", { what: capital(text.what), count: hot, rated: r.rated, bound: r.bounds[HOT_TIER - 1]! }) }];
  if (r.scale === "relative") chips.push({ text: m("relative"), title: m("relativeTitle") });
  return chips;
}

// --- card and hover ----------------------------------------------------------------------------------------------

function valueText(city: CityPackage, metric: ComplexityMetric, node: number): string | null {
  const v = metricValue(city, metric, node);
  if (v === null) return null;
  return metricAtLeast(city, metric, node) ? m("atLeast", { value: v }) : fmt(v);
}

/** "lines 1,234 · very high" for the sign under the pointer; null where the lens has nothing to say. */
export function complexityHover(city: CityPackage | null, node: number, metric: ComplexityMetric): string | null {
  const r = ratingOf(city, metric);
  if (!city || !hasRating(r) || city.kind[node] !== NodeKind.Building) return null;
  const t = r.tier[node]!;
  const word = metricWord(metric);
  if (t === Tier.Unknown) return m("hoverNotKnown", { metric: word });
  if (t === Tier.NotRated) return m("notRated");
  return `${word} ${valueText(city, metric, node)} · ${TIER_WORDS[t]}`;
}

/**
 * What the card says first in this lens. A building: its value and tier, then its other known metrics. A district
 * or city: how many of its types are high or above, and the most complex one.
 */
export function complexityCard(city: CityPackage | null, node: number, metric: ComplexityMetric): string[] | null {
  const r = ratingOf(city, metric);
  if (!city || !hasRating(r)) return null;
  const text = COMPLEXITY_METRIC_TEXT[metric];
  if (city.kind[node] === NodeKind.Building) {
    const t = r.tier[node]!;
    const lines: string[] = [];
    if (t === Tier.Unknown) lines.push(m("cardNotKnown", { metric: capital(text.name) }));
    else if (t === Tier.NotRated) lines.push(m("cardNotRated"));
    else lines.push(`${capital(text.name)} ${valueText(city, metric, node)} · ${TIER_WORDS[t]} (${tierRangeText(r.bounds, t)})`);
    const others = metricAvailability(city)
      .filter((a) => a.available && a.metric !== metric)
      .map((a) => {
        const v = valueText(city, a.metric, node);
        return v === null ? null : `${COMPLEXITY_METRIC_TEXT[a.metric].short} ${v}`;
      })
      .filter((s): s is string => s !== null);
    if (others.length > 0) lines.push(others.join(" · "));
    return lines;
  }
  const kind = city.kind[node];
  if (kind !== NodeKind.District && kind !== NodeKind.City && kind !== NodeKind.Region && kind !== NodeKind.Land) return null;
  const g = groupsOf(city, r);
  const rated = g.rated[node]!;
  if (rated === 0) return [m("noRated")];
  const lines = [`${m("hotOf", { count: g.hot[node]!, rated, tier: TIER_WORDS[HOT_TIER]! })} · ${totalText(text, g.total[node]!)}`];
  const top = flagged(city, node) ? g.maxNode[node]! : (mostOutsideTests(city, r, node) ?? g.maxNode[node]!);
  if (top >= 0) lines.push(m("most", { name: labelOf(city, top), value: valueText(city, metric, top) ?? "", tier: TIER_WORDS[r.tier[top]!]! }));
  return lines;
}

const flagged = (city: CityPackage, node: number) => (city.flags[node]! & Flag.Test) !== 0;

/** The most complex rated building below a place outside test projects (ties by label, as `look`); null without one. */
function mostOutsideTests(city: CityPackage, r: ComplexityRating, node: number): number | null {
  const column = metricColumn(city, r.metric);
  if (!column) return null;
  let best = -1;
  for (let i = node + 1; i < city.subtreeEnd[node]!; i++) {
    if (r.tier[i]! >= COMPLEXITY_TIERS || flagged(city, i)) continue;
    if (best < 0 || column[i]! > column[best]! || (column[i] === column[best] && labelOf(city, i) < labelOf(city, best))) best = i;
  }
  return best < 0 ? null : best;
}

/** "total lines 12,345" or "largest fan-in 40": the sum or the largest value, as the metric adds up or not. */
function totalText(text: { short: string; additive: boolean }, value: number): string {
  return m(text.additive ? "totalOf" : "largestOf", { metric: text.short, value });
}

// --- list ----------------------------------------------------------------------------------------------------

/** Settings of the list of the lens; not part of the scene. */
export interface ComplexityListState {
  tab: "types" | "districts";
  /** Only tiers `HOT_TIER` and above. */
  hot: boolean;
  hideTests: boolean;
}

/** The list ranks outside tests, as `look` does; the chip "hide tests" brings them back. */
export const DEFAULT_COMPLEXITY_LIST: ComplexityListState = Object.freeze({ tab: "types", hot: false, hideTests: true }) as ComplexityListState;

/** Rated buildings in test projects: leaving the tests out changes a list only when there are some. */
function ratedTests(r: ComplexityRating): number {
  return r.testCounts.reduce((s, c) => s + c, 0);
}

/** A tab or switch of the list toggled by its id. */
export function toggleComplexityList(state: ComplexityListState, id: string): ComplexityListState {
  if (id === "types" || id === "districts") return { ...state, tab: id };
  if (id === "hot") return { ...state, hot: !state.hot };
  if (id === "tests") return { ...state, hideTests: !state.hideTests };
  return state;
}

/** Lists per rating and settings: changing back to a metric shows its list at once. */
const lists = new WeakMap<ComplexityRating, Map<string, ListModel>>();

/** "src › Shop.Core › Billing" per building, computed once per parent: the buildings of a district share it. */
function placesOf(city: CityPackage): (node: number) => string {
  const byParent = new Map<number, string>();
  return (node) => {
    const p = city.parent[node]!;
    let s = byParent.get(p);
    if (s === undefined) byParent.set(p, (s = placeText(city, node)));
    return s;
  };
}

/**
 * How many rows the list has, without building it (the badge of the list on the rail, on every change of the view):
 * the types tab counts the rated types through the filters; the districts tab is small and built.
 */
export function complexityRowCount(city: CityPackage | null, metric: ComplexityMetric, state: ComplexityListState = DEFAULT_COMPLEXITY_LIST): number | null {
  const r = ratingOf(city, metric);
  if (!city || city.stage !== "full" || !r) return null;
  if (!hasRating(r)) return 0;
  if (state.tab === "districts") return complexityRows(city, metric, state)!.rows.length;
  const hideTests = state.hideTests && ratedTests(r) > 0;
  let n = 0;
  for (let i = 0; i < city.nodeCount; i++) {
    const t = r.tier[i]!;
    if (t >= COMPLEXITY_TIERS || (state.hot && t < HOT_TIER) || (hideTests && (city.flags[i]! & Flag.Test) !== 0)) continue;
    n++;
  }
  return n;
}

/**
 * The list: types by value, largest first (sortable by every column), or the districts with the most types high or
 * above. Filters "high or above" and "hide tests"; a line with the totals. Kept per rating and settings.
 */
export function complexityRows(city: CityPackage | null, metric: ComplexityMetric, state: ComplexityListState = DEFAULT_COMPLEXITY_LIST): ListModel | null {
  const r = ratingOf(city, metric);
  if (!city || city.stage !== "full" || !r) return null;
  const key = `${state.tab}|${state.hot}|${state.hideTests}|${localeVersion()}`;
  let byState = lists.get(r);
  if (!byState) lists.set(r, (byState = new Map()));
  let model = byState.get(key);
  if (!model) byState.set(key, (model = buildComplexityRows(city, metric, r, state)));
  return model;
}

function buildComplexityRows(city: CityPackage, metric: ComplexityMetric, r: ComplexityRating, state: ComplexityListState): ListModel {
  const text = COMPLEXITY_METRIC_TEXT[metric];
  const tabs: ListToggle[] = [
    { id: "types", label: m("types"), on: state.tab === "types" },
    { id: "districts", label: m("districts"), on: state.tab === "districts" },
  ];
  const tier = TIER_WORDS[HOT_TIER]!;
  const chips: ListToggle[] = [
    { id: "hot", label: m("orAbove", { tier }), on: state.hot, title: hasRating(r) ? m("onlyBound", { bound: r.bounds[HOT_TIER - 1]! }) : m("onlyHigh") },
    { id: "tests", label: m("hideTests"), on: state.hideTests, title: m("hideTestsTitle") },
  ];
  if (!hasRating(r)) return { title: capital(missingSentence(city, metric)), columns: [], rows: [], tabs, chips, empty: m("chooseOther") };
  const g = groupsOf(city, r);
  const where = placesOf(city);
  const test = (i: number) => (city.flags[i]! & Flag.Test) !== 0;
  // Without tests in the solution the switch changes nothing: no chip, and no word for it in the title.
  const tests = ratedTests(r) > 0;
  const hideTests = state.hideTests && tests;
  if (!tests) chips.splice(chips.findIndex((c) => c.id === "tests"), 1);
  const hotTotal = r.counts.slice(HOT_TIER).reduce((s, c) => s + c, 0);
  const footer = [m("rated", { count: g.rated[0]! }), m("countOrAbove", { count: hotTotal, tier }), totalText(text, g.total[0]!)];
  if (r.unknown > 0) footer.push(m("countNotKnown", { count: r.unknown }));
  if (r.notRated > 0) footer.push(m("countGenerated", { count: r.notRated }));

  if (state.tab === "districts") {
    const rows: ListRow[] = [];
    for (const d of hottestGroups(city, g, NodeKind.District, Infinity)) {
      if (hideTests && test(d.node)) continue;
      const top = g.maxNode[d.node]!;
      rows.push({
        index: d.node,
        cells: { name: labelOf(city, d.node), where: where(d.node), hot: d.hot, share: Math.round((d.hot / Math.max(1, d.rated)) * 100), total: d.total, top: top >= 0 ? labelOf(city, top) : "" },
        shown: { hot: m("hotOfShown", { count: d.hot, rated: d.rated }), share: `${Math.round((d.hot / Math.max(1, d.rated)) * 100)} %` },
      });
    }
    return {
      title: `${m("districtTitle", { count: rows.length, tier, metric: text.name })}${hideTests ? ` · ${m("withoutTests")}` : ""}`,
      columns: [
        { key: "name", label: m("colDistrict") },
        { key: "hot", label: `${capital(tier)}+`, numeric: true },
        { key: "share", label: m("colShare"), numeric: true },
        { key: "total", label: text.additive ? m("colTotal") : m("colLargest"), numeric: true },
        { key: "top", label: m("colMost") },
        { key: "where", label: m("colWhere") },
      ],
      rows,
      tabs,
      chips: chips.filter((c) => c.id === "tests"),
      footer: footer.join(" · "),
      ...(rows.length === 0 ? { empty: m("noDistrict", { tier }) } : {}),
    };
  }

  const rows: ListRow[] = [];
  for (const e of complexityRanking(city, r)) {
    if (state.hot && e.tier < HOT_TIER) continue;
    if (hideTests && test(e.node)) continue;
    rows.push({
      index: e.node,
      cells: { name: labelOf(city, e.node), where: where(e.node), value: e.value, tier: e.tier },
      shown: { tier: TIER_WORDS[e.tier]!, ...(e.atLeast ? { value: m("atLeast", { value: e.value }) } : {}) },
    });
  }
  const narrowed = [state.hot ? m("orAbove", { tier }) : "", hideTests ? m("withoutTests") : ""].filter((s) => s).join(", ");
  return {
    title: `${m("typesTitle", { count: rows.length, metric: text.name })}${narrowed ? ` · ${narrowed}` : ""}`,
    columns: [
      { key: "name", label: m("colName") },
      { key: "value", label: metricLabel(metric), numeric: true },
      { key: "tier", label: m("colTier"), numeric: true },
      { key: "where", label: m("colWhere") },
    ],
    rows,
    tabs,
    chips,
    footer: footer.join(" · "),
    ...(rows.length === 0 ? { empty: m("noMatch") } : {}),
  };
}

// --- floors ------------------------------------------------------------------------------------------------------

/** Colours of the floors by the cyclomatic complexity of their member (McCabe bands); light on the dark of the dusk. */
export const FLOOR_TIER_COLORS: readonly string[] = ["#3c4a5c", "#5c6c82", tierColor(2, 0.5), tierColor(3, 0.5), tierColor(4, 0.5)];
/** A floor without code paths (a field, an event): darker than "low", without a pattern, since nothing is missing. */
export const FLOOR_NO_CODE = "#262c34";

/** The tier of a floor's member, or null when its complexity is not known. */
export function floorTier(complexity: number | undefined): number | null {
  return memberComplexityTier(complexity);
}

/** "complexity 9 (moderate)" for the name of a floor. */
export function floorComplexityText(complexity: number | undefined): string {
  const t = memberComplexityTier(complexity);
  return t === null ? m("floorNotKnown") : m("floorComplexity", { value: complexity!, tier: TIER_WORDS[t]! });
}

/**
 * The legend of the floors in this lens. `unknown`: some floors should carry a value and do not. `none`: some
 * floors have no code paths (fields, events).
 */
export function floorComplexityLegend(unknown: boolean, none = false): LegendItem[] {
  const items: LegendItem[] = [];
  for (let t = FLOOR_TIER_COLORS.length - 1; t >= 0; t--) {
    const tier = TIER_WORDS[t]!;
    const range = tierRangeText(MEMBER_BOUNDS, t);
    items.push({ swatch: "box", color: FLOOR_TIER_COLORS[t]!, text: t === FLOOR_TIER_COLORS.length - 1 ? m("floorTierFirst", { tier, range }) : `${tier} ${range}` });
  }
  if (unknown) items.push({ swatch: "hatch-fill", color: TIER_STATE_COLORS.unknown, text: m("floorNotKnown") });
  if (none) items.push({ swatch: "box", color: FLOOR_NO_CODE, text: m("noCodePaths") });
  return items;
}
