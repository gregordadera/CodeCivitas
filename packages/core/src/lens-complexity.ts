/**
 * The lens "Complexity": where is it complicated? The city turns to dusk; what is simple recedes, what is
 * complicated glows. The user (or the agent, `show { metric }`) chooses the metric (`COMPLEXITY_METRICS`).
 *
 * Data: `attachMetrics` writes one `Uint16Array` per metric into the city package (`complexity`, `cognitive`,
 * `complexityMax`, `memberCount`, `fanOut`, `lines`; `fanIn` is there already). A value the model does not give is
 * `METRIC_UNKNOWN`, never 0: "not known" is a state of its own in legend, list and `look`.
 *
 * Tiers (`rateComplexity`): five, from "low" to "very high", with fixed lower bounds per metric on a 1-2-5 scale
 * (`FIXED_BOUNDS`): 5, 10, 25, 50 for the counts, 50, 100, 250, 500 for lines, and the bands of McCabe for one member
 * (6, 11, 21, 51: 1–5, 6–10, 11–20, 21–50, over 50). Fixed bounds keep their meaning: "high" is the same in every
 * solution and in the next analysis, so a type changes its tier only when its code changes. When the fixed bounds put
 * 90 % or more of the rated buildings into one tier, the scale says nothing for this solution; then the bounds come
 * from its own distribution (quantiles 50, 75, 90, 97 %) and the legend says "relative to this solution".
 * Generated code is not rated: nobody maintains it, and its size would drown the rest.
 *
 * Dusk: `emphasis` per building, 0..1, the tier plus the position inside it on a log scale. A view dims a building
 * the more the lower its emphasis; tiers 0 and 1 recede, 3 and 4 stand out.
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import type { Derived } from "./derive.js";
import type { Model } from "./model.js";
import type { ComplexityMetric } from "./scene.js";
import { COMPLEXITY_METRICS } from "./scene.js";

/** A metric column holds this where the model does not give the value. */
export const METRIC_UNKNOWN = 0xffff;
/** A metric column holds this for this value or more. */
export const METRIC_MAX = 0xfffe;

export const COMPLEXITY_TIERS = 5;
/** Words of the tiers, lowest first. */
export const TIER_WORDS = ["low", "moderate", "elevated", "high", "very high"] as const;
/** Tiers from here on count as "high or above": the findings of the lens. */
export const HOT_TIER = 3;
/** Per node in `ComplexityRating.tier` beside 0 to 4. */
export const Tier = {
  /** A building whose value the model does not give. */
  Unknown: 255,
  /** Generated code: not rated. */
  NotRated: 254,
  /** Not a building. */
  None: 253,
} as const;

/** Lower bounds of the tiers 1 to 4 on the fixed scale. */
export const FIXED_BOUNDS: Readonly<Record<ComplexityMetric, readonly [number, number, number, number]>> = {
  complexity: [5, 10, 25, 50],
  cognitive: [5, 10, 25, 50],
  // McCabe's bands for one routine: 1–10 simple, 11–20 moderate, 21–50 complex, over 50 untestable; 1–5 split off.
  complexityMax: [6, 11, 21, 51],
  lines: [50, 100, 250, 500],
  members: [5, 10, 25, 50],
  fanIn: [5, 10, 25, 50],
  fanOut: [5, 10, 25, 50],
};
/** Bounds for one member on the floors of an opened building: those of `complexityMax`. */
export const MEMBER_BOUNDS = FIXED_BOUNDS.complexityMax;
/** The fixed scale gives way to the relative one when one tier holds this share of the rated buildings or more. */
export const DEGENERATE_SHARE = 0.9;
/** ... and there are at least this many rated buildings; fewer say nothing about a distribution. */
export const RELATIVE_MIN = 20;
/** Quantiles of the relative scale: the lower bounds of tiers 1 to 4. */
export const RELATIVE_QUANTILES = [0.5, 0.75, 0.9, 0.97] as const;

/** Words for legend, list and `look`. `additive`: a district can sum it (lines), otherwise it takes the largest. */
export const COMPLEXITY_METRIC_TEXT: Readonly<Record<ComplexityMetric, { name: string; short: string; what: string; additive: boolean }>> = {
  complexity: { name: "cyclomatic complexity", short: "complexity", what: "cyclomatic complexity summed over the methods of a type", additive: true },
  cognitive: { name: "cognitive complexity", short: "cognitive", what: "cognitive complexity of a type, as the provider reports it", additive: true },
  complexityMax: { name: "most complex member", short: "max member", what: "cyclomatic complexity of the most complex member of a type", additive: false },
  lines: { name: "lines of code", short: "lines", what: "lines of code of a type", additive: true },
  members: { name: "members", short: "members", what: "number of members of a type", additive: true },
  fanIn: { name: "fan-in", short: "fan-in", what: "distinct types that depend on a type", additive: false },
  fanOut: { name: "fan-out", short: "fan-out", what: "distinct types a type depends on", additive: false },
};

const u16 = (v: number | undefined): number => (v === undefined || typeof v !== "number" || !Number.isFinite(v) || v < 0 ? METRIC_UNKNOWN : Math.min(METRIC_MAX, Math.round(v)));

/**
 * Writes the metric columns into a city package of the same model. `complexity`, `cognitive` and `complexityMax`
 * only when at least one type carries the value; `memberCount`, `lines` and `fanOut` always (with `derived` for
 * fan-out). Nothing for building land.
 */
export function attachMetrics(city: CityPackage, model: Model, derived?: Derived): void {
  if (city.stage !== "full") return;
  const n = city.nodeCount;
  const nodeOf = new Map<string, number>();
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building) nodeOf.set(city.strings[city.idRef[i]!]!, i);
  const complexity = new Uint16Array(n);
  const cognitive = new Uint16Array(n);
  const memberCount = new Uint16Array(n);
  const lines = new Uint16Array(n);
  let anyComplexity = false;
  let anyCognitive = false;
  /** Per building: its type gives complexity 0 (no code paths), for `complexityMax` below. */
  const zeroComplexity = new Uint8Array(n);
  for (const t of model.types) {
    const i = nodeOf.get(t.id);
    if (i === undefined) continue;
    const m = t.metrics ?? ({} as Model["types"][number]["metrics"]);
    complexity[i] = u16(m.complexity);
    cognitive[i] = u16(m.cognitive);
    memberCount[i] = u16(m.members);
    lines[i] = u16(m.loc);
    if (complexity[i] !== METRIC_UNKNOWN) anyComplexity = true;
    if (cognitive[i] !== METRIC_UNKNOWN) anyCognitive = true;
    zeroComplexity[i] = m.complexity === 0 ? 1 : 0;
  }
  if (anyComplexity) city.complexity = complexity;
  if (anyCognitive) city.cognitive = cognitive;
  city.memberCount = memberCount;
  city.lines = lines;

  // The most complex member: known for a type when one of its members carries a complexity, or when the type has
  // none to carry (complexity 0: no code paths). A type whose members carry no value stays unknown.
  if (model.members && model.members.length > 0) {
    const max = new Map<string, number>();
    for (const m of model.members) {
      if (typeof m.complexity !== "number" || !Number.isFinite(m.complexity) || m.complexity < 0) continue;
      max.set(m.type, Math.max(max.get(m.type) ?? 0, m.complexity));
    }
    if (max.size > 0) {
      const column = new Uint16Array(n);
      for (const [id, i] of nodeOf) {
        const v = max.get(id);
        column[i] = v !== undefined ? u16(v) : zeroComplexity[i] ? 0 : METRIC_UNKNOWN;
      }
      city.complexityMax = column;
    }
  }

  if (derived) {
    const { types, edges, strings } = derived.model;
    const fanOut = new Uint16Array(n);
    const seen = new Int32Array(types.count).fill(-1);
    for (let t = 0; t < types.count; t++) {
      const i = nodeOf.get(strings[types.id[t]!]!);
      if (i === undefined) continue;
      let distinct = 0;
      for (let e = edges.outStart[t]!, end = edges.outStart[t + 1]!; e < end; e++) {
        const to = edges.to[e]!;
        if (to === t || seen[to] === t) continue;
        seen[to] = t;
        distinct++;
      }
      fanOut[i] = Math.min(METRIC_MAX, distinct);
    }
    city.fanOut = fanOut;
  }
}

/** The column of a metric; null when the package does not carry it. `fanIn` saturates at 65,535 and is never unknown. */
export function metricColumn(city: CityPackage, metric: ComplexityMetric): Uint16Array | null {
  switch (metric) {
    case "complexity":
      return city.complexity ?? null;
    case "cognitive":
      return city.cognitive ?? null;
    case "complexityMax":
      return city.complexityMax ?? null;
    case "lines":
      return city.lines ?? null;
    case "members":
      return city.memberCount ?? null;
    case "fanIn":
      return city.fanIn ?? null;
    case "fanOut":
      return city.fanOut ?? null;
  }
}

/** Value of a building, null when not known. */
export function metricValue(city: CityPackage, metric: ComplexityMetric, node: number): number | null {
  const column = metricColumn(city, metric);
  if (!column || city.kind[node] !== NodeKind.Building) return null;
  const v = column[node]!;
  if (metric === "fanIn") return v;
  return v === METRIC_UNKNOWN ? null : v;
}

/** The value is the largest the column holds: the real one may be larger ("at least"). */
export function metricAtLeast(city: CityPackage, metric: ComplexityMetric, node: number): boolean {
  const column = metricColumn(city, metric);
  if (!column) return false;
  return metric === "fanIn" ? column[node] === 0xffff : column[node] === METRIC_MAX;
}

/** Whether the package carries a metric, and if not, why: for the choice of the metric in the view and for `look`. */
export interface MetricAvailability {
  metric: ComplexityMetric;
  available: boolean;
  /** Why not: the model has no members (`complexityMax`), or the provider does not report the value. */
  missing?: "members" | "provider" | "layout";
}

export function metricAvailability(city: CityPackage | null): MetricAvailability[] {
  return COMPLEXITY_METRICS.map((metric) => {
    const available = !!city && city.stage === "full" && metricColumn(city, metric) !== null;
    if (available) return { metric, available };
    const missing = metric === "complexityMax" ? "members" : metric === "fanIn" || metric === "fanOut" || metric === "lines" || metric === "members" ? "layout" : "provider";
    return { metric, available, missing };
  });
}

/**
 * The metric the lens shows for the scene's choice: the chosen one as it is (also when it is not known; the lens then
 * says so). Without a choice: `complexity`, or `lines` when the model carries no complexity.
 */
export function complexityMetricFor(city: CityPackage | null, chosen: ComplexityMetric | null | undefined): ComplexityMetric {
  if (chosen) return chosen;
  return city && metricColumn(city, "complexity") ? "complexity" : "lines";
}

export interface ComplexityRating {
  metric: ComplexityMetric;
  /** The package carries the metric; without it every building is `Tier.Unknown`. */
  available: boolean;
  scale: "fixed" | "relative";
  /** Lower bounds of tiers 1 to 4. */
  bounds: number[];
  /** Per node: tier 0 to 4, or a value of `Tier`. */
  tier: Uint8Array;
  /** Per node: 0..1, how much the building stands out in the dusk. 0 for unknown, not rated and non-buildings. */
  emphasis: Float32Array;
  /** Buildings per tier. */
  counts: number[];
  /**
   * Of `counts`, the buildings in test projects. Rated like the rest (the colour is the same), but the rankings of
   * `look` leave them out: a summed metric grows with every test method, so test classes would lead them.
   */
  testCounts: number[];
  rated: number;
  unknown: number;
  /** Generated buildings, not rated. */
  notRated: number;
  /** Some values are at their cap ("at least"). */
  atLeast: boolean;
  /** The largest value and its building; -1 without rated buildings. */
  max: number;
  maxNode: number;
  /** With the relative scale: the share of the largest tier on the fixed one, the reason it gave way. */
  fixedShare?: number;
}

const tierOf = (v: number, bounds: readonly number[]) => {
  let t = 0;
  while (t < bounds.length && v >= bounds[t]!) t++;
  return t;
};

/** Tier plus the position inside it on a log scale, over the number of tiers. Tier 4 reaches 1 at twice its bound. */
function emphasisOf(v: number, t: number, bounds: readonly number[]): number {
  const lo = t === 0 ? 0 : bounds[t - 1]!;
  const hi = t < bounds.length ? bounds[t]! : Math.max(lo * 2, lo + 1);
  const f = t === 0 ? Math.log1p(v) / Math.log1p(Math.max(1, hi)) : Math.log(Math.max(v, lo) / lo) / Math.log(hi / lo);
  return Math.min(1, (t + Math.max(0, Math.min(0.999, f))) / COMPLEXITY_TIERS);
}

function relativeBounds(sorted: number[]): number[] {
  const out: number[] = [];
  for (const q of RELATIVE_QUANTILES) {
    const v = sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
    out.push(Math.max(v, (out[out.length - 1] ?? 0) + 1, 1));
  }
  return out;
}

function countTiers(values: number[], bounds: readonly number[]): number[] {
  const counts = new Array<number>(COMPLEXITY_TIERS).fill(0);
  for (const v of values) counts[tierOf(v, bounds)]!++;
  return counts;
}

/**
 * Tiers and emphasis of every building for a metric. `scale`: `auto` (default) takes the fixed bounds unless they
 * are degenerate for this solution (see the module comment); `fixed` and `relative` force one. Null for a package
 * without buildings (building land).
 */
export function rateComplexity(city: CityPackage | null, metric: ComplexityMetric, scale: "auto" | "fixed" | "relative" = "auto"): ComplexityRating | null {
  if (!city || city.stage !== "full") return null;
  const n = city.nodeCount;
  const column = metricColumn(city, metric);
  const tier = new Uint8Array(n).fill(Tier.None);
  const emphasis = new Float32Array(n);
  const values: number[] = [];
  const nodes: number[] = [];
  let unknown = 0;
  let notRated = 0;
  let atLeast = false;
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    if (city.flags[i]! & Flag.Generated) {
      tier[i] = Tier.NotRated;
      notRated++;
      continue;
    }
    const v = column ? column[i]! : METRIC_UNKNOWN;
    if (metric !== "fanIn" && v === METRIC_UNKNOWN) {
      tier[i] = Tier.Unknown;
      unknown++;
      continue;
    }
    if (metric === "fanIn" ? v === 0xffff : v === METRIC_MAX) atLeast = true;
    values.push(v);
    nodes.push(i);
  }
  const fixed = FIXED_BOUNDS[metric];
  let bounds: number[] = [...fixed];
  let counts = countTiers(values, bounds);
  let used: "fixed" | "relative" = "fixed";
  let fixedShare: number | undefined;
  const largest = (c: number[]) => (values.length > 0 ? Math.max(...c) / values.length : 0);
  if (scale === "relative" || (scale === "auto" && values.length >= RELATIVE_MIN && largest(counts) >= DEGENERATE_SHARE)) {
    const sorted = [...values].sort((a, b) => a - b);
    const relative = relativeBounds(sorted);
    const relativeCounts = countTiers(values, relative);
    if (scale === "relative" || largest(relativeCounts) < largest(counts)) {
      bounds = relative;
      counts = relativeCounts;
      used = "relative";
      fixedShare = largest(countTiers(values, fixed));
    }
  }
  let max = -1;
  let maxNode = -1;
  const testCounts = new Array<number>(COMPLEXITY_TIERS).fill(0);
  for (let k = 0; k < values.length; k++) {
    const v = values[k]!;
    const i = nodes[k]!;
    const t = tierOf(v, bounds);
    tier[i] = t;
    emphasis[i] = emphasisOf(v, t, bounds);
    if (city.flags[i]! & Flag.Test) testCounts[t]!++;
    // Ties as in the ranking (`complexityRanking`): the first by label, so `show` and `look` name the same type.
    if (v > max || (v === max && byLabel(city, i, maxNode) < 0)) {
      max = v;
      maxNode = i;
    }
  }
  return { metric, available: column !== null, scale: used, bounds, tier, emphasis, counts, testCounts, rated: values.length, unknown, notRated, atLeast, max, maxNode, ...(fixedShare !== undefined ? { fixedShare } : {}) };
}

/**
 * The order of two nodes of equal value in every ranking of the lenses: by label in code-unit order (stable across
 * machines), then by node. Negative when `a` comes first; a node below 0 comes last.
 */
export function byLabel(city: CityPackage, a: number, b: number): number {
  if (b < 0) return -1;
  if (a < 0) return 1;
  const la = city.strings[city.labelRef[a]!]!;
  const lb = city.strings[city.labelRef[b]!]!;
  return la < lb ? -1 : la > lb ? 1 : a - b;
}

/** Of the buildings of tier `HOT_TIER` or above: all, and those in test projects. */
export function hotCounts(r: Pick<ComplexityRating, "counts" | "testCounts">): { all: number; tests: number } {
  const sum = (c: readonly number[]) => c.slice(HOT_TIER).reduce((s, x) => s + x, 0);
  return { all: sum(r.counts), tests: sum(r.testCounts) };
}

/** Tier of one member by its cyclomatic complexity (floors of an opened building); null when not known. */
export function memberComplexityTier(complexity: number | undefined | null): number | null {
  if (typeof complexity !== "number" || !Number.isFinite(complexity) || complexity < 0) return null;
  return tierOf(complexity, MEMBER_BOUNDS);
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** "< 5", "5–9", "10–24", "25–49", "50 or more". */
export function tierRangeText(bounds: readonly number[], t: number): string {
  if (t === 0) return `< ${fmt(bounds[0]!)}`;
  if (t >= bounds.length) return `${fmt(bounds[bounds.length - 1]!)} or more`;
  const lo = bounds[t - 1]!;
  const hi = bounds[t]! - 1;
  return lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
}

/** One row of the legend: a tier with its range, or the rows "not known" and "generated, not rated". */
export interface ComplexityLegendRow {
  kind: "tier" | "unknown" | "notRated";
  /** 0 to 4 for a tier, -1 otherwise. */
  tier: number;
  label: string;
  range: string;
  count: number;
  /** Share of all buildings, 0..1. */
  share: number;
}

export function complexityLegend(r: ComplexityRating): ComplexityLegendRow[] {
  const all = r.rated + r.unknown + r.notRated;
  const share = (c: number) => (all > 0 ? c / all : 0);
  const rows: ComplexityLegendRow[] = r.counts.map((count, t) => ({ kind: "tier", tier: t, label: TIER_WORDS[t]!, range: tierRangeText(r.bounds, t), count, share: share(count) }));
  if (r.unknown > 0) rows.push({ kind: "unknown", tier: -1, label: "not known", range: "", count: r.unknown, share: share(r.unknown) });
  if (r.notRated > 0) rows.push({ kind: "notRated", tier: -1, label: "generated, not rated", range: "", count: r.notRated, share: share(r.notRated) });
  return rows;
}

/** A building of the ranking. */
export interface ComplexityEntry {
  node: number;
  value: number;
  tier: number;
  atLeast: boolean;
}

/** Options of the rankings of the lenses Complexity and Hotspots. */
export interface RankingOptions {
  /** `false` leaves out the buildings (and districts) of test projects. Default: in. */
  tests?: boolean;
}

/**
 * Rated buildings by value, largest first (ties by label); `limit` cuts the list. The list of the lens and `look`;
 * `look` leaves the tests out (`tests: false`) and counts them apart.
 */
export function complexityRanking(city: CityPackage, r: ComplexityRating, limit = Infinity, options: RankingOptions = {}): ComplexityEntry[] {
  const column = metricColumn(city, r.metric);
  if (!column) return [];
  const keep = (i: number) => r.tier[i]! < COMPLEXITY_TIERS && (options.tests !== false || !(city.flags[i]! & Flag.Test));
  // With a limit only the values at or above the limit-th largest are sorted: at L that is a few against 100,000.
  let floor = -Infinity;
  if (Number.isFinite(limit)) {
    if (limit <= 0) return [];
    const values: number[] = [];
    for (let i = 0; i < city.nodeCount; i++) if (keep(i)) values.push(column[i]!);
    if (values.length > limit) floor = Float64Array.from(values).sort().reverse()[limit - 1]!;
  }
  const out: ComplexityEntry[] = [];
  for (let i = 0; i < city.nodeCount; i++) {
    if (keep(i) && column[i]! >= floor) out.push({ node: i, value: column[i]!, tier: r.tier[i]!, atLeast: metricAtLeast(city, r.metric, i) });
  }
  // Ties by label in code-unit order: stable across machines and fast for the full list.
  out.sort((a, b) => b.value - a.value || byLabel(city, a.node, b.node));
  return Number.isFinite(limit) ? out.slice(0, limit) : out;
}

/**
 * Per node above the buildings (land, regions, cities, districts): what lies in its subtree. `direct` counts only
 * the buildings a district holds itself, so nested districts do not count twice in a ranking of districts.
 */
export interface ComplexityGroups {
  rated: Uint32Array;
  /** Buildings of tier `HOT_TIER` or above. */
  hot: Uint32Array;
  hotDirect: Uint32Array;
  ratedDirect: Uint32Array;
  /** Sum of the values for an additive metric, the largest value otherwise. */
  total: Float64Array;
  /** Largest value and its building; -1 without one. */
  max: Float64Array;
  maxNode: Int32Array;
}

export function complexityGroups(city: CityPackage, r: ComplexityRating): ComplexityGroups {
  const n = city.nodeCount;
  const g: ComplexityGroups = {
    rated: new Uint32Array(n),
    hot: new Uint32Array(n),
    hotDirect: new Uint32Array(n),
    ratedDirect: new Uint32Array(n),
    total: new Float64Array(n),
    max: new Float64Array(n).fill(-1),
    maxNode: new Int32Array(n).fill(-1),
  };
  const column = metricColumn(city, r.metric);
  if (!column) return g;
  const additive = COMPLEXITY_METRIC_TEXT[r.metric].additive;
  for (let i = 0; i < n; i++) {
    const t = r.tier[i]!;
    if (t >= COMPLEXITY_TIERS) continue;
    const v = column[i]!;
    const hot = t >= HOT_TIER ? 1 : 0;
    const p0 = city.parent[i]!;
    if (p0 >= 0) {
      g.ratedDirect[p0]!++;
      g.hotDirect[p0]! += hot;
    }
    for (let p = p0; p >= 0; p = city.parent[p]!) {
      g.rated[p]!++;
      g.hot[p]! += hot;
      g.total[p] = additive ? g.total[p]! + v : Math.max(g.total[p]!, v);
      if (v > g.max[p]! || (v === g.max[p]! && byLabel(city, i, g.maxNode[p]!) < 0)) {
        g.max[p] = v;
        g.maxNode[p] = i;
      }
    }
  }
  return g;
}

/**
 * Districts (or cities) with the most buildings of tier `HOT_TIER` or above; ties by total. Only those with one.
 * `tests: false` leaves out the districts and cities of test projects.
 */
export function hottestGroups(city: CityPackage, g: ComplexityGroups, kind: typeof NodeKind.District | typeof NodeKind.City, limit = 5, options: RankingOptions = {}): { node: number; hot: number; rated: number; total: number }[] {
  const out: { node: number; hot: number; rated: number; total: number }[] = [];
  const direct = kind === NodeKind.District;
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== kind || (options.tests === false && city.flags[i]! & Flag.Test)) continue;
    const hot = direct ? g.hotDirect[i]! : g.hot[i]!;
    if (hot > 0) out.push({ node: i, hot, rated: direct ? g.ratedDirect[i]! : g.rated[i]!, total: g.total[i]! });
  }
  out.sort((a, b) => b.hot - a.hot || b.total - a.total || a.node - b.node);
  return out.slice(0, limit);
}

/** "cyclomatic complexity: 1,520 low (< 5), 300 moderate (5–9), ...; 12 not known" for legend and `look`. */
export function complexitySummaryText(r: ComplexityRating): string {
  const text = COMPLEXITY_METRIC_TEXT[r.metric];
  if (!r.available) return `${text.name}: not known in this model`;
  return `${text.name}, ${complexityTiersText(r)}`;
}

/**
 * The scale and the counts: "fixed scale: 1,520 low (< 5), ...; 12 not known". A relative scale says why: "relative
 * to this solution (the fixed scale put 96 % into one tier): ...".
 */
export function complexityTiersText(r: ComplexityRating): string {
  const tiers = r.counts.map((c, t) => `${fmt(c)} ${TIER_WORDS[t]} (${tierRangeText(r.bounds, t)})`).join(", ");
  const rest: string[] = [];
  if (r.unknown > 0) rest.push(`${fmt(r.unknown)} not known`);
  if (r.notRated > 0) rest.push(`${fmt(r.notRated)} generated, not rated`);
  const scale = r.scale === "relative" ? `relative to this solution${r.fixedShare !== undefined ? ` (the fixed scale put ${Math.round(r.fixedShare * 100)} % into one tier)` : ""}` : "fixed scale";
  return `${scale}: ${tiers}${rest.length > 0 ? `; ${rest.join(", ")}` : ""}`;
}
