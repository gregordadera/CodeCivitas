/**
 * What `look` and `show` say in the lenses Complexity and Layers. The agent reads it to know what the user sees: the
 * metric and its scale, the counts per tier, the most complex types and districts with their IDs; the layers top
 * down with how sure they are, and the cities that mix layers. The numbers come from the city package through the
 * same functions the view uses (`lens-complexity.ts`, `lens-layers.ts` in core), so window and agent agree.
 *
 * A metric the model does not carry is named as missing, with the reason, never shown as zeros.
 *
 * The lenses Impact and Architecture the same way: the dependents of the selection in stages, tests and uncertain
 * ones apart, always called an approximation (`lens-impact.ts`); cycles on three levels with the relations that close
 * them, and relations against the layers and against the flow between cities (`lens-architecture.ts`).
 *
 * The lens Path as well: the city gates without a selection (`lens-gates.ts`), the way from the nearest gate to
 * one selected type, the way from the first selected to the second, or what one leads to (`lens-path.ts`), station by
 * station with IDs, always called an approximation.
 */

import {
  IMPACT_TESTS_UNKNOWN,
  impactNearerRows,
  impactTestTypes,
  impactTestsOutsideText,
  impactTestsText,
  type ImpactMappedTest,
  type ImpactTestTypes,
  impactWayText,
  readTestedBy,
  testedByTotal,
  layerUndirectedOf,
  churnRanking,
  sideGateOf,
  ChurnBit,
  churnCountsText,
  churnDayText,
  churnState,
  churnStateText,
  churnThinText,
  churnWindowText,
  CHURN_WORDS,
  HOTSPOT_METRICS,
  hotspotGroups,
  hotspotRangeText,
  hotspotRanking,
  hotspotScaleText,
  hotspotTiersText,
  hottestHotspotGroups,
  metricColumn,
  rateHotspots,
  type CityChurn,
  type HotspotEntry,
  type HotspotRating,
  factsOf,
  gatesOf,
  gatesSummaryText,
  hasUsage,
  hopsText,
  hotCounts,
  isGateKind,
  ROOT_KINDS_ONLY,
  pathModeOf,
  pathOf,
  pathSummaryText,
  START_KIND_TEXT,
  startKindsText,
  startKindWord,
  startOriginText,
  stepText,
  STEP_TEXT,
  usageCodeOf,
  UsageCode,
  wayReasonText,
  withArticle,
  type GateResult,
  type GatesResult,
  type PathMode,
  type PathWay,
  type StartKind,
  type StartWay,
  type TopLevelStart,
  architectureOf,
  architectureSummaryText,
  canonicalLayer,
  type LayerStyle,
  cityGraph,
  cycleBandText,
  typeCycleSizes,
  WIDE_MIN,
  ImpactBit,
  impactOf,
  impactRows,
  impactStagesText,
  impactSummaryText,
  type ArchitectureCycle,
  type ArchitectureLevel,
  type ArchitectureResult,
  type ImpactResult,
  COMPLEXITY_METRICS,
  EFFECT_METRICS,
  SECURITY_METRICS,
  WIRING_METRICS,
  LAYER_METRICS,
  lensMetricOf,
  PREVIEW_LENSES,
  COMPLEXITY_METRIC_TEXT,
  complexityGroups,
  complexityMetricFor,
  complexityRanking,
  complexityTiersText,
  hasLayers,
  hottestGroups,
  HOT_TIER,
  COMPLEXITY_TIERS,
  Flag,
  layersByCity,
  layerSummaryText,
  layerTotals,
  metricAvailability,
  NodeKind,
  rateComplexity,
  TIER_WORDS,
  type CityPackage,
  type ComplexityMetric,
  type LayerMetric,
  type Lens,
  type LensMetric,
  type ResolvedScene,
  type Focus,
  type Model,
  type TypeDetails,
} from "@codecivitas/core";
import { reachLine } from "./reach-look.js";
import { unusedSelectionLine } from "./unused-look.js";
import type { KeptElsewhere } from "@codecivitas/core";

const TOP = 5;
const number = (n: number) => n.toLocaleString("en-US");
const idOf = (city: CityPackage, node: number) => city.strings[city.idRef[node]!]!;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "most complex" for the complexities, "highest fan-out", "most lines" for the others. */
const topWord = (m: ComplexityMetric) => (m === "complexity" || m === "cognitive" || m === "complexityMax" ? "most complex" : m === "lines" || m === "members" ? `most ${COMPLEXITY_METRIC_TEXT[m].short}` : `highest ${COMPLEXITY_METRIC_TEXT[m].short}`);

/** Why a metric is not in the package, for the agent. */
function missingText(metric: ComplexityMetric, missing: string | undefined): string {
  if (missing === "members") return `${metric} needs the members of the model (export with include "members")`;
  if (missing === "layout") return `${metric} needs a city of the current layout`;
  return `${metric} is not reported by the provider`;
}

/**
 * The lines of `look` for the lens Complexity. `chosen` is the metric of the scene (absent: the default);
 * `label` gives the name of a node by ID.
 */
export function complexityLook(city: CityPackage | null, chosen: ComplexityMetric | null | undefined, label: (id: string) => string): string[] {
  const metric = complexityMetricFor(city, chosen);
  const r = rateComplexity(city, metric);
  if (!city || !r) return ["Complexity: the city has no buildings yet."];
  const text = COMPLEXITY_METRIC_TEXT[metric];
  const availability = metricAvailability(city);
  const others = availability.filter((a) => a.available && a.metric !== metric).map((a) => a.metric);
  const absent = availability.filter((a) => !a.available && a.metric !== metric);
  const out: string[] = [];
  if (!r.available) {
    const a = availability.find((x) => x.metric === metric);
    out.push(`Complexity by ${metric}: not known in this model, ${missingText(metric, a?.missing)}. Every building shows as not known; choose another metric.`);
  } else {
    const fallback = !chosen && metric !== "complexity" ? " (the model gives no cyclomatic complexity, so the lens shows lines)" : "";
    out.push(`Complexity by ${metric}, ${text.what}${fallback}. ${capital(complexityTiersText(r))}.`);
    // The rankings name production code; the tests are rated alike (the same colour) and counted apart, as a summed
    // metric grows with every test method and would put the test classes first.
    // "outside tests" when the solution has rated tests; with nothing rated outside them, the tests rank instead.
    const { list: ranking, words: outside, fallback: testsRank } = ranked(city, r.tier, complexityRanking(city, r, TOP, { tests: false }), () => complexityRanking(city, r, TOP));
    const { all: hot, tests: hotTests } = hotCounts(r);
    if (ranking.length > 0 || hot > 0) {
      const inTests = hotTests > 0 ? `, ${number(hotTests)} of them in test projects` : "";
      const named = ranking.map((e) => `${label(idOf(city, e.node))} = ${idOf(city, e.node)} (${e.atLeast ? "at least " : ""}${number(e.value)}, ${TIER_WORDS[e.tier]})`).join("; ");
      out.push(`${number(hot)} ${hot === 1 ? "type" : "types"} ${TIER_WORDS[HOT_TIER]} or above (${number(r.bounds[HOT_TIER - 1]!)} or more)${inTests}.${ranking.length > 0 ? ` ${capital(topWord(metric))}${outside}: ${named}` : ""}`);
    }
    if (hot - hotTests > 0) {
      const g = complexityGroups(city, r);
      const districts = hottestGroups(city, g, NodeKind.District, 3, { tests: false });
      const districtsApart = apart(city, r.tier);
      if (districts.length > 0) out.push(`Districts${districtsApart} with the most ${TIER_WORDS[HOT_TIER]} or above: ${districts.map((d) => `${label(idOf(city, d.node))} = ${idOf(city, d.node)} (${d.hot} of ${d.rated})`).join("; ")}`);
    }
    if (hotTests > 0) {
      const max = (metric === "complexity" || metric === "cognitive") && availability.some((a) => a.metric === "complexityMax" && a.available) ? "; metric complexityMax rates the most complex member instead" : "";
      out.push(`Test projects: ${number(hotTests)} ${TIER_WORDS[HOT_TIER]} or above, rated alike${testsRank ? "" : " and left out of the rankings above"}${text.additive ? " (a test class grows with every test it holds)" : ""}${max}.`);
    }
  }
  const tail = [`Other metrics (show with metric): ${others.join(", ") || "none"}`];
  if (absent.length > 0) tail.push(`not in this model: ${absent.map((a) => (a.missing === "members" ? `${a.metric} (needs members)` : a.metric)).join(", ")}`);
  out.push(`${tail.join("; ")}.`);
  return out;
}

/** The lines of `look` for the lens Layers; `chosen` is the metric of the scene (`layer` or `role`). */
export function layersLook(city: CityPackage | null, chosen: LayerMetric | null | undefined, label: (id: string) => string, style: LayerStyle = "auto"): string[] {
  const metric: LayerMetric = chosen ?? "layer";
  if (!city || city.stage !== "full") return ["Layers: the city has no buildings yet."];
  if (!hasLayers(city)) return ["Layers: the model gives no layers or roles, and the names of projects, folders and namespaces suggest no layer. Every building shows as unknown."];
  const t = layerTotals(city, metric);
  const what = metric === "layer" ? "layer" : "role";
  const out = [`Layers by ${what}: ${layerSummaryText(t)}.`];
  const info = city.layerInfo;
  const entries = (metric === "layer" ? info.layers : info.roles).filter((e) => e.count > 0);
  if (entries.length > 0) {
    const origin = (e: (typeof entries)[number]) => {
      const parts: string[] = [];
      if (e.certain === e.count) parts.push("certain");
      else if (e.byNames === e.count) parts.push("from names");
      else {
        if (e.certain > 0) parts.push(`${number(e.certain)} certain`);
        if (e.byNames > 0) parts.push(`${number(e.byNames)} from names`);
      }
      return parts.length > 0 ? ` (${parts.join(", ")})` : "";
    };
    const list = entries.slice(0, 8).map((e) => `${e.other ? "other" : e.value} ${number(e.count)}${origin(e)}`);
    out.push(`${metric === "layer" ? "Top down by project dependencies" : "Largest first"}: ${list.join(", ")}${entries.length > 8 ? ` and ${entries.length - 8} more` : ""}.`);
  }
  if (metric === "layer") {
    const { mixed } = layersByCity(city, "layer");
    if (mixed.length > 0) {
      const name = (i: number) => info.layers[i]?.value ?? "?";
      out.push(`Cities with more than one layer (${mixed.length}): ${mixed.slice(0, 3).map((c) => `${label(idOf(city, c.node))} = ${idOf(city, c.node)} (${c.parts.slice(0, 3).map((p) => `${name(p.index)} ${number(p.count)}`).join(", ")})`).join("; ")}`);
    }
  }
  const otherMetric: LayerMetric = metric === "layer" ? "role" : "layer";
  const other = layerTotals(city, otherMetric);
  out.push(other.entries > 0 ? `Switch with metric: ${otherMetric} (${number(other.entries)} ${otherMetric}s on ${number(other.assigned)} types).` : `No ${otherMetric}s in this model.`);
  if (info.layers.some((e) => e.byNames > 0) && metric === "layer") out.push(`Layers derived from names are a rule of CodeCivitas, not a fact: ${info.rule.limits[0]}`);
  if (metric === "layer") {
    const direction = layerStyleLine(city, style, null, layerUndirectedOf(city));
    if (direction) out.push(direction);
  }
  return out;
}

/**
 * The sentence on the layer direction of the solution for `look` in the lenses Layers and
 * Architecture: the direction the user set, or with `auto` that Infrastructure has no direction to Application or
 * Domain because none is set; null with `auto` when the city has not both. `undirected`: the relations auto judged in
 * neither direction (the lens Architecture knows them). `between`: the type relations between Infrastructure and
 * Application or Domain either way (`layerUndirectedOf`); with 0 there is nothing to direct, so null.
 */
export function layerStyleLine(city: CityPackage, style: LayerStyle, undirected: number | null, between: number | null = null): string | null {
  if (style === "clean") return "Layer direction: clean (set by the user): Infrastructure is the outer ring, so Application or Domain → Infrastructure counts against the layers, and Infrastructure → Application or Domain does not.";
  if (style === "classic") return "Layer direction: classic (set by the user): Infrastructure is the bottom layer, so Infrastructure → Application or Domain counts against the layers, and Application or Domain → Infrastructure does not.";
  const canon = new Set((city.layerInfo?.layers ?? []).filter((e) => !e.other && e.count > 0).map((e) => canonicalLayer(e.value)));
  if (!canon.has(canonicalLayer("Infrastructure")) || !(canon.has(canonicalLayer("Application")) || canon.has(canonicalLayer("Domain")))) return null;
  if (between === 0) return null;
  const count = undirected ? `, so ${number(undirected)} ${undirected === 1 ? "relation" : "relations"} between them ${undirected === 1 ? "counts" : "count"} neither way` : "";
  return `Layer direction: auto: Infrastructure has no direction to Application or Domain because none is set for this solution (layered and clean architectures disagree there)${count}; the user can set clean or classic in the window.`;
}

/** One sentence for the answer of `show` in these lenses; null for other lenses. */
export function lensShowText(city: CityPackage | null, lens: string, metric: string | undefined): string | null {
  if (!city || city.stage !== "full") return null;
  if (lens === "complexity") {
    const m = complexityMetricFor(city, metric as ComplexityMetric | undefined);
    const r = rateComplexity(city, m);
    if (!r) return null;
    if (!r.available) return `Complexity by ${m}: not known in this model; look says which metrics are.`;
    const { all: hot, tests } = hotCounts(r);
    // The same type `look` names first: the largest outside tests, ties by label.
    const { list, words: outside } = ranked(city, r.tier, complexityRanking(city, r, 1, { tests: false }), () => complexityRanking(city, r, 1));
    const first = list[0];
    const top = first ? `; ${topWord(m)}${outside} ${city.strings[city.labelRef[first.node]!]} (${number(first.value)})` : "";
    return `Complexity by ${m}${r.scale === "relative" ? " (relative to this solution)" : ""}: ${number(hot)} ${TIER_WORDS[HOT_TIER]} or above${tests > 0 ? ` (${number(tests)} in tests)` : ""}${top}.`;
  }
  if (lens === "layers") {
    const m: LayerMetric = metric === "role" ? "role" : "layer";
    if (!hasLayers(city)) return "Layers: none known in this model.";
    return `Layers by ${m}: ${layerSummaryText(layerTotals(city, m))}.`;
  }
  return null;
}

/** For the card in the lens Layers: "Domain, derived from names". The window says the same (one function in core). */
export { classText } from "@codecivitas/core";

/** Complexity of every member of a model by ID, built once per model. */
const memberComplexity = new WeakMap<Model, Map<string, number>>();

/**
 * The details of a type with the cyclomatic complexity of each member, where the model gives it: the floors of an
 * opened building show it in the lens Complexity. The store builds the details; this adds the one field.
 */
export function withMemberComplexity(details: TypeDetails, model: Model): TypeDetails {
  if (!model.members || details.members.length === 0) return details;
  let map = memberComplexity.get(model);
  if (!map) {
    map = new Map();
    for (const m of model.members) if (typeof m.complexity === "number" && Number.isFinite(m.complexity) && m.complexity >= 0) map.set(m.id, m.complexity);
    memberComplexity.set(model, map);
  }
  if (map.size === 0) return details;
  const known = map;
  return { ...details, members: details.members.map((m) => (known.has(m.id) ? { ...m, complexity: known.get(m.id)! } : m)) };
}

const complexityChoice = (m: LensMetric | null | undefined): ComplexityMetric | undefined => (m && (COMPLEXITY_METRICS as readonly string[]).includes(m) ? (m as ComplexityMetric) : undefined);
const layerChoice = (m: LensMetric | null | undefined): LayerMetric | undefined => (m && (LAYER_METRICS as readonly string[]).includes(m) ? (m as LayerMetric) : undefined);

/** The lens is not one the leading view draws (`ViewCapabilities.lenses`; absent: the preview lenses). */
export function lensNotDrawn(lens: Lens, drawn: readonly Lens[] | undefined): boolean {
  return !(drawn ?? PREVIEW_LENSES).includes(lens);
}

/**
 * What the lenses read from a scene: the lens and its metric, for Impact and Path the selection and the kinds of the
 * focus, for Path its question.
 */
export type LensScene = Pick<ResolvedScene, "lens" | "metric"> & Partial<Pick<ResolvedScene, "select" | "focus" | "path">>;

/** The lenses `look` and `show` speak for here. */
const SPOKEN: readonly Lens[] = ["complexity", "layers", "impact", "architecture", "path", "hotspots"];

/**
 * The lines of `look` for the scene's lens when it is Complexity, Layers, Impact, Architecture, Path or Hotspots, the
 * sentence on the selected type in Unused and Relations, else none. A window that does not draw the lens yet is named,
 * so the agent does not tell the user about colours that are not there. `churn` is the history of the sources for the lens Hotspots (`churn.ts`); null: not followed.
 * `keptElsewhere`: what the user keeps outside the model, for the sentence in the lens Unused.
 */
export function lensLook(city: CityPackage | null, scene: LensScene, drawn: readonly Lens[] | undefined, label: (id: string) => string, churn: CityChurn | null = null, style: LayerStyle = "auto", keptElsewhere?: KeptElsewhere, testTypes: ImpactTestsOf = null): string[] {
  // The lenses Unused and Relations have lines of their own elsewhere; here one sentence on the selected type: whether it
// is a candidate, and whether it is reached through an interface or base type. Nothing
  // without a selection.
  if (scene.lens === "unused" || scene.lens === "relations") {
    const line = scene.lens === "unused" ? unusedSelectionLine(city, scene.select ?? [], label, keptElsewhere) : reachLine(city, scene.select ?? [], label);
    return line ? [line] : [];
  }
  if (!SPOKEN.includes(scene.lens)) return [];
  const out = lensNotDrawn(scene.lens, drawn) ? [`The window does not draw the lens ${scene.lens} yet; these are its numbers.`] : [];
  if (scene.lens === "complexity") out.push(...complexityLook(city, complexityChoice(scene.metric), label));
  else if (scene.lens === "layers") out.push(...layersLook(city, layerChoice(scene.metric), label, style));
  else if (scene.lens === "hotspots") out.push(...hotspotsLook(city, churn, complexityChoice(scene.metric), label));
  else if (scene.lens === "impact") out.push(...impactLook(city, scene.select ?? [], scene.focus ?? null, label, testTypes));
  else if (scene.lens === "path") out.push(...pathLook(city, scene.select ?? [], scene.path ?? null, scene.focus ?? null, label));
  else out.push(...architectureLook(city, scene.select ?? [], label, style));
  return out;
}

/** A metric given with a lens it does not belong to: the sentence for the agent; null when it fits. */
export function metricMismatch(lens: Lens, metric: LensMetric | null | undefined): string | null {
  if (!metric || lensMetricOf(lens, metric) === metric) return null;
  if (lens === "hotspots" && (COMPLEXITY_METRICS as readonly string[]).includes(metric))
    return `The lens hotspots weighs ${HOTSPOT_METRICS.join(", ")} against the changes; "${metric}" is a metric of the lens complexity only.`;
  // The sights of Effects, Wiring and Security belong to their lens as well.
  const owner = (COMPLEXITY_METRICS as readonly string[]).includes(metric)
    ? "complexity"
    : (EFFECT_METRICS as readonly string[]).includes(metric)
      ? "effects"
      : (WIRING_METRICS as readonly string[]).includes(metric)
        ? "wiring"
        : (SECURITY_METRICS as readonly string[]).includes(metric)
          ? "security"
          : "layers";
  return `The metric "${metric}" belongs to the lens ${owner}, not ${lens}; give lens "${owner}" with it.`;
}

/** The sentence `show` adds when a scene sets the lens Complexity or Layers or their metric; null otherwise. */
export function lensShowLine(city: CityPackage | null, scene: LensScene, drawn: readonly Lens[] | undefined, churn: CityChurn | null = null, style: LayerStyle = "auto"): string | null {
  const text =
    scene.lens === "hotspots"
      ? hotspotsShowText(city, churn, complexityChoice(scene.metric))
      : scene.lens === "impact"
      ? impactShowText(city, scene.select ?? [], scene.focus ?? null)
      : scene.lens === "architecture"
        ? architectureShowText(city, style)
        : scene.lens === "path"
          ? pathShowText(city, scene.select ?? [], scene.path ?? null, scene.focus ?? null)
          : lensShowText(city, scene.lens, scene.lens === "complexity" ? complexityChoice(scene.metric) : layerChoice(scene.metric));
  if (!text) return null;
  return lensNotDrawn(scene.lens, drawn) ? `${text} The window does not draw this lens yet; look gives its numbers.` : text;
}

// --- Impact and Architecture ----------------------------------------------------------------------------------

/** Providers that are generators, not analysers: there is nobody to ask for more. */
const NO_PROVIDER = new Set(["", "sample", "example", "test"]);

/** " For X, ask the provider of the model (aicb) where its tools are at hand." or "" for a generated model. */
function askProvider(city: CityPackage, what: string): string {
  const p = city.source.provider ?? "";
  return NO_PROVIDER.has(p) ? "" : ` For ${what}, ask the provider of the model (${p}) where its tools are at hand.`;
}

const pct = (part: number, whole: number) => `${whole > 0 ? Math.round((part / whole) * 100) : 0} %`;
const nodeLabel = (city: CityPackage, node: number) => city.strings[city.labelRef[node]!]!;
const KIND_WORD: Record<number, string> = { [NodeKind.Land]: "the whole solution", [NodeKind.Region]: "region", [NodeKind.City]: "city", [NodeKind.District]: "district" };

/** "InvoiceService = t:...", "city Shop.Core = p:Shop.Core (120 types)" or "3 types (A, B, C)": what the impact is of. */
function selectionText(city: CityPackage, r: ImpactResult, label: (id: string) => string, withIds: boolean): string {
  const name = (node: number) => {
    const id = idOf(city, node);
    return withIds ? `${label(id)} = ${id}` : nodeLabel(city, node);
  };
  if (r.groups.length === 1 && r.selection.length > 0 && r.selection.every((v) => v >= r.groups[0]! && v < city.subtreeEnd[r.groups[0]!]!)) {
    const g = r.groups[0]!;
    const word = KIND_WORD[city.kind[g]!] ?? "group";
    return city.kind[g] === NodeKind.Land ? `${word} (${number(r.selection.length)} types)` : `${word} ${name(g)} (${number(r.selection.length)} ${r.selection.length === 1 ? "type" : "types"})`;
  }
  if (r.groups.length === 0 && r.selection.length === 1) return name(r.selection[0]!);
  const first = r.selection.slice(0, 3).map(name).join(", ");
  return `${number(r.selection.length)} types (${first}${r.selection.length > 3 ? ", ..." : ""})`;
}

/** The kinds the impact follows, as the focus chose them. */
const kindsOf = (focus: Focus | null) => (focus?.kinds && focus.kinds.length > 0 ? focus.kinds : null);

/** One sentence for `show` in the lens Impact; null without buildings. */
export function impactShowText(city: CityPackage | null, select: readonly string[], focus: Focus | null): string | null {
  if (!city || city.stage !== "full") return null;
  if (select.length === 0) return "Impact: nothing selected; select a type, district or city to see what depends on it.";
  const r = impactOf(city, select, { kinds: kindsOf(focus) });
  if (!r.available) return "Impact: the relations of this model are not loaded.";
  if (r.selection.length === 0) return "Impact: the selection holds no type.";
  const kinds = r.kinds ? ` over ${r.kinds.join(", ")}` : "";
  const t = r.total;
  const stages = t.types > 0 ? ` (${impactStagesText(r)})` : "";
  return `Impact of ${selectionText(city, r, (id) => id, false)}${kinds}: ${impactSummaryText(r)}${stages}; an approximation over type relations.`;
}

/**
 * The test methods the provider maps to the selected types (`testedBy` of the types and their members, class and
 * method), or null when the model does not carry the part: then the types in test projects are counted by their
 * project only, and nobody can say which tests reach the selection.
 */
export type ImpactTestsOf = ((typeIds: readonly string[]) => { tests: ImpactMappedTest[]; unlisted: number }) | null;

/** The mapped test methods of a model for `impactLook`: null without `analyses.testedBy` (an older or reduced export). */
export function impactTestsOfModel(model: Pick<Model, "types" | "members" | "analyses">): ImpactTestsOf {
  if (!model.analyses?.testedBy) return null;
  return (typeIds) => {
    const want = new Set(typeIds);
    // By class and method: an inherited test method runs in each class that derives it, and each such class counts.
    const out = new Map<string, ImpactMappedTest>();
    let unlisted = 0;
    const add = (node: { testedBy?: unknown; testedByTotal?: unknown }) => {
      const listed = readTestedBy(node.testedBy);
      // The list is capped: the rest are counted, not named.
      unlisted += testedByTotal(node) - listed.length;
      for (const x of listed) {
        const key = `${x.testType} ${x.testMethod}`;
        if (!out.has(key)) out.set(key, { testType: x.testType, testMethod: x.testMethod });
      }
    };
    for (const t of model.types) if (want.has(t.id)) add(t);
    for (const m of model.members ?? []) if (want.has(m.type)) add(m);
    return { tests: [...out.values()], unlisted };
  };
}

/** At most this many dependents are named whose shortest way is uncertain while a certain one is longer. */
const NEARER_NAMED = 5;

/**
 * The lines of `look` for the lens Impact: what depends on the selection, in stages, by city, the direct dependents
 * that carry the change on, the tests, the uncertain ones, and what the numbers cannot say.
 */
export function impactLook(city: CityPackage | null, select: readonly string[], focus: Focus | null, label: (id: string) => string, testTypes: ImpactTestsOf = null): string[] {
  if (!city || city.stage !== "full") return ["Impact: the city has no buildings yet."];
  if (select.length === 0) return ["Impact: nothing selected. Select a type, district or city (show with select); the lens shows the types that depend on it, by distance."];
  const r = impactOf(city, select, { kinds: kindsOf(focus) });
  if (!r.available) return ["Impact: the relations of this model are not loaded."];
  if (r.selection.length === 0) return [`Impact: the selection holds no type${r.unknown.length > 0 ? ` (not in the city: ${r.unknown.slice(0, 3).join(", ")})` : ""}.`];
  const named = (node: number) => `${label(idOf(city, node))} = ${idOf(city, node)}`;
  const t = r.total;
  const kinds = r.kinds ? ` over ${r.kinds.join(", ")} only` : " (all kinds of relations; focus kinds narrows them)";
  const out: string[] = [];
  out.push(`Impact of ${selectionText(city, r, label, true)}${kinds}: ${impactSummaryText(r)}${t.types > 0 ? ` (${impactStagesText(r)})` : ""}.`);
  // Two things apart: what the provider maps to the selection does not depend on the kinds; what is reached does.
  const mappedTests = testTypes ? testTypes(r.selection.map((v) => idOf(city, v))) : null;
  const tests: ImpactTestTypes | null = mappedTests ? impactTestTypes(city, r, mappedTests.tests, undefined, mappedTests.unlisted) : null;
  const outside = impactTestsOutsideText(city, r, tests, (name, id) => `${name} = ${id}`);
  if (t.types === 0 && t.tests === 0) {
    // Under chosen kinds an empty result says nothing of the others: a type may still use it in another way.
    out.push(
      r.kinds
        ? `Approximation over type relations: no dependent types found over ${r.kinds.join(", ")}; other kinds of relations are not followed (focus kinds widens them), and callers from outside the solution are not in the model.`
        : "Approximation over type relations (all kinds): nothing in this solution uses it; callers from outside the solution are not in the model.",
    );
    if (outside) out.push(`${outside}.`);
    else if (!tests) out.push(`${IMPACT_TESTS_UNKNOWN}.`);
    return out;
  }
  if (r.wide) {
    out.push("At this share distance 3 or more says little, and the lens lets it recede: the direct dependents and distance 2 are what a change touches first.");
    const ring = largestRingAmong(city, r);
    if (ring >= Math.max(WIDE_MIN, t.types / 4)) out.push(`${number(ring)} of the dependents form one cycle of types (lens architecture): a change that reaches one of them reaches them all.`);
  }
  const cities = r.cities.filter((c) => c.types > 0);
  if (cities.length > 0) {
    const part = (c: (typeof cities)[number]) => `${named(c.node)} ${number(c.types)} (${number(c.stages[1]!)} direct)`;
    out.push(`By city: ${cities.slice(0, 4).map(part).join("; ")}${cities.length > 4 ? `; and ${number(cities.length - 4)} more cities` : ""}.`);
  }
  const direct = t.stages[1]!;
  // A direct dependent says when only an uncertain relation makes it direct, as the card of the window does.
  const mark = (node: number) => (r.bits[node]! & ImpactBit.Uncertain ? " (only uncertain)" : r.bits[node]! & ImpactBit.NearerUncertain ? ` (direct only uncertain, certain in ${number(r.certainDistance[node]!)} steps)` : "");
  if (direct > 0 && direct <= TOP + 1) out.push(`Direct dependents: ${impactRows(city, r, "types", direct).map((x) => `${named(x.node)}${mark(x.node)}`).join("; ")}.`);
  else if (r.carriers.length > 0) out.push(`Most used of the ${number(direct)} direct dependents (they carry the change on): ${r.carriers.map((c) => `${named(c.node)} (fan-in ${number(c.fanIn)})`).join("; ")}.`);
  if (t.tests > 0) {
    const nearest = impactRows(city, r, "tests", 3);
    const text = impactTestsText(r, tests, named);
    out.push(`${text.charAt(0).toUpperCase()}${text.slice(1)}. Nearest of them: ${nearest.map((x) => `${named(x.node)} (distance ${x.distance})`).join("; ")}.`);
  } else out.push(`No type of a test project depends on it${r.kinds ? ` over ${r.kinds.join(", ")}` : ""}, not even indirectly.${tests ? "" : ` ${IMPACT_TESTS_UNKNOWN}.`}`);
  if (outside) out.push(`${outside}.`);
  if (t.uncertain > 0) out.push(`${number(t.uncertain)} of them only through relations the provider marks uncertain (reflection, dynamic calls, unresolved injection).`);
  if (t.nearerUncertain > 0) {
    const nearer = impactNearerRows(city, r, NEARER_NAMED);
    out.push(
      `${number(nearer.total)} of them ${nearer.total === 1 ? "is" : "are"} certainly affected, but nearer only through an uncertain relation: ${nearer.rows.map((x) => `${named(x.node)}: ${impactWayText(r, x.node, named)}`).join(" ")}${nearer.total > nearer.rows.length ? ` And ${number(nearer.total - nearer.rows.length)} more.` : ""}`,
    );
  }
  out.push(`Approximation over type relations, not members: a change to one member reaches only the types that use that member; callers from outside the solution are not in the model.${askProvider(city, "the impact on members and the tests that cover a change")}`);
  if (r.unknown.length > 0) out.push(`Not in the city: ${r.unknown.slice(0, 3).join(", ")}.`);
  return out;
}

/**
 * The largest cycle of types among the dependents (outside tests): when one member depends on the selection, all do,
 * so such a cycle explains a wide impact. 0 for none.
 */
function largestRingAmong(city: CityPackage, r: ImpactResult): number {
  const sizes = typeCycleSizes(city);
  if (!sizes) return 0;
  let best = 0;
  for (let i = 0; i < city.nodeCount; i++) if (r.distance[i]! > 0 && !(r.bits[i]! & ImpactBit.Test) && sizes[i]! > best) best = sizes[i]!;
  return best;
}

/** One sentence for `show` in the lens Architecture. */
export function architectureShowText(city: CityPackage | null, style: LayerStyle = "auto"): string | null {
  if (!city || city.stage !== "full") return null;
  const r = architectureOf(city, undefined, style);
  if (!r) return null;
  return `Architecture: ${architectureSummaryText(r)}.`;
}

const LEVEL_NAME = { type: ["type", "types"], district: ["district", "districts"], city: ["city", "cities"] } as const;

/** "weakest closing relation B = id → A = id (1 location)" or "a knot: 120 relations close it (35 % of its weight)". */
function cutText(c: ArchitectureCycle, named: (node: number) => string): string {
  const locations = (w: number) => `${number(w)} ${w === 1 ? "location" : "locations"}`;
  if (c.cuts.length === 0) return "";
  if (c.clear || c.cutCount <= 3) {
    const shown = c.cuts.slice(0, Math.min(3, c.cutCount));
    const what = c.cutCount === 1 ? "closing relation" : c.cutCount <= 3 ? `closing relations (${c.cutCount})` : `closing relations (${number(c.cutCount)}, ${pct(c.cutWeight, c.weight)} of its weight), weakest`;
    return `${c.clear ? "with a direction, " : ""}${what} ${shown.map((e) => `${named(e.from)} → ${named(e.to)} (${locations(e.weight)})`).join(", ")}`;
  }
  return `a knot: ${number(c.cutCount)} relations close it (${pct(c.cutWeight, c.weight)} of its weight), no single weak point`;
}

/** A cycle in a line: its size, its members when few, where it closes. */
function cycleText(c: ArchitectureCycle, named: (node: number) => string): string {
  const [one, many] = LEVEL_NAME[c.level];
  const size = `${number(c.members.length)} ${c.members.length === 1 ? one : many}`;
  const members = c.members.length <= 4 ? `: ${c.members.map(named).join(", ")}` : c.level !== "city" && c.cities > 1 ? ` in ${number(c.cities)} cities` : "";
  const notes: string[] = [];
  const cut = cutText(c, named);
  if (cut) notes.push(cut);
  if (c.closedByUncertain) notes.push("closed only by uncertain relations");
  if (c.level === "city" && c.tests) notes.push(`${number(c.tests)} of them ${c.tests === 1 ? "is a test project" : "are test projects"}`);
  return `${size}${members}${notes.length > 0 ? ` (${notes.join("; ")})` : ""}`;
}

function levelLines(l: ArchitectureLevel, named: (node: number) => string, top: number): string {
  const [, many] = LEVEL_NAME[l.level];
  if (l.cycles.length === 0) return `Cycles of ${many}: none.`;
  const bands = l.cycles.length > top ? ` Sizes: ${l.bands.map((b, i) => (b > 0 ? `${number(b)} of ${cycleBandText(i)}` : "")).filter(Boolean).join(", ")}.` : "";
  return `Cycles of ${many} (${number(l.cycles.length)}, largest first): ${l.cycles.slice(0, top).map((c) => cycleText(c, named)).join("; ")}${l.cycles.length > top ? `; and ${number(l.cycles.length - top)} more` : ""}.${bands}`;
}

/**
 * The lines of `look` for the lens Architecture: the cycles of types, districts and cities with the relations that
 * close them, the cycles through tests and generated code apart, and the relations against the layers and the flow.
 */
export function architectureLook(city: CityPackage | null, select: readonly string[], label: (id: string) => string, style: LayerStyle = "auto"): string[] {
  if (!city || city.stage !== "full") return ["Architecture: the city has no buildings yet."];
  const r = architectureOf(city, undefined, style);
  if (!r || !r.available) return ["Architecture: the relations of this model are not loaded."];
  const named = (node: number) => `${label(idOf(city, node))} = ${idOf(city, node)}`;
  const out: string[] = [`Architecture: ${architectureSummaryText(r)}.`];
  out.push(levelLines(r.types, named, 3));
  if (r.viaTests.length > 0) {
    const parts = (c: ArchitectureCycle) => `${number(c.members.length)} types, ${number(c.tests ?? 0)} in tests, ${number(c.generated ?? 0)} generated`;
    const only = r.viaTests.filter((c) => !c.widens);
    const grown = r.viaTests.filter((c) => c.widens);
    const said: string[] = [];
    if (only.length > 0) said.push(`${number(only.length)} ${only.length === 1 ? "cycle exists" : "cycles exist"} only through test projects or generated code (largest ${parts(only[0]!)})`);
    if (grown.length > 0) said.push(`${number(grown.length)} ${grown.length === 1 ? "cycle above grows" : "cycles above grow"} through them (largest to ${parts(grown[0]!)})`);
    out.push(`Counted apart: ${said.join("; ")}.`);
  }
  out.push(levelLines(r.districts, named, 2));
  out.push(levelLines(r.cities, named, 2));
  if (r.cityAgainst.length > 0) {
    out.push(`Between cities against the flow (a city depends on one further north, crossings in warning colour): ${number(r.cityAgainst.length)}, strongest ${r.cityAgainst.slice(0, 3).map((x) => `${named(x.from)} → ${named(x.to)} (${number(x.locations)})`).join("; ")}.`);
  }
  out.push(...layerBreachLines(city, r, named));
  const cities = r.byCity.filter((c) => c.inCycles + c.againstLayers > 0).slice(0, 3);
  if (cities.length > 0) out.push(`Cities with the most findings: ${cities.map((c) => `${named(c.node)} (${number(c.inCycles)} types in cycles, ${number(c.againstLayers)} against the layers)`).join("; ")}.`);
  const selected = selectedInCycles(city, r, select, named);
  if (selected) out.push(selected);
  out.push(`From the type relations of the model; nested types count as their outer type, uncertain relations count.${askProvider(city, "cycles at namespace level or the code behind a relation")}`);
  return out;
}

function layerBreachLines(city: CityPackage, r: ArchitectureResult, named: (node: number) => string): string[] {
  const info = city.layerInfo;
  if (!r.hasLayers || !info) return ["Against the layers: no layers known in this model (lens layers), so only the flow between cities counts."];
  const layers = info.layers.filter((e) => !e.other).map((e) => e.value).join(" > ");
  const order = layers ? `${layers}, top down as in the lens layers` : "top down as in the lens layers";
  const t = r.layerTotals;
  const unsure = r.layerUnsure.relations > 0 ? layerUnsureText(r, named) : null;
  const rule = layerSkippedText(r);
  const notCounted = [rule, unsure].filter((x): x is string => !!x);
  const direction = layerStyleLine(city, r.layerStyle, r.layerSkipped.undirected, r.layerUndirected ?? null);
  if (direction) notCounted.push(direction);
  if (t.relations === 0) return [`Against the layers (${order}): none.`, ...notCounted, ...inversionLines(city, r)];
  const origin: string[] = [];
  if (t.certain > 0) origin.push(`${number(t.certain)} certain`);
  if (t.byProvider > 0) origin.push(`${number(t.byProvider)} on layers derived by the provider`);
  if (t.byNames > 0) origin.push(`${number(t.byNames)} on layers derived from names`);
  const pairs = r.layers.slice(0, 3).map((b) => `${info.layers[b.from]!.value} → ${info.layers[b.to]!.value} ${number(b.relations)} from ${number(b.types)} ${b.types === 1 ? "type" : "types"}, e.g. ${b.examples.slice(0, 1).map((e) => `${named(e.from)} → ${named(e.to)}`).join("")}`);
  const out = [`Against the layers (${order}): ${number(t.relations)} ${t.relations === 1 ? "relation" : "relations"} (${origin.join(", ")}): ${pairs.join("; ")}${r.layers.length > 3 ? `; and ${number(r.layers.length - 3)} more pairs` : ""}.`, ...notCounted];
  out.push(...inversionLines(city, r));
  return out;
}

/** "By dependencies Domain sits above Presentation: against the usual order." or none. */
function inversionLines(city: CityPackage, r: ArchitectureResult): string[] {
  const info = city.layerInfo;
  if (!info || r.inversions.length === 0) return [];
  return [`By dependencies ${r.inversions.slice(0, 2).map((x) => `${info.layers[x.lower]!.value} sits above ${info.layers[x.upper]!.value}`).join(", ")}: against the usual order.`];
}

/**
 * What the rules leave out, or null: "No breach by rule: 703 relations between projects along their project reference
 * (between projects the reference declares the architecture; the order above is a mean over projects), 255 between two
 * names of one layer."
 */
function layerSkippedText(r: ArchitectureResult): string | null {
  const k = r.layerSkipped;
  const parts: string[] = [];
  if (k.alongReference > 0) parts.push(`${number(k.alongReference)} ${k.alongReference === 1 ? "relation" : "relations"} between projects along their project reference (between projects the reference declares the architecture; the order above is a mean over projects)`);
  if (k.sameLayer > 0) parts.push(`${number(k.sameLayer)} between two names of one layer (such as UI and Presentation)`);
  if (parts.length === 0) return null;
  if (k.alongReference === 0) parts[0] = `${number(k.sameLayer)} ${k.sameLayer === 1 ? "relation" : "relations"} between two names of one layer (such as UI and Presentation)`;
  return `No breach by rule: ${parts.join(", ")}.`;
}

/** The relations between two layers inside one namespace, where a layer is only derived: not sure, no breach. */
function layerUnsureText(r: ArchitectureResult, named: (node: number) => string): string {
  const u = r.layerUnsure;
  const e = u.examples[0];
  return `Not counted: ${number(u.relations)} ${u.relations === 1 ? "relation" : "relations"} from ${number(u.types)} ${u.types === 1 ? "type" : "types"} between two layers inside one namespace, where at least one layer is only derived: the layers are not sure there${e ? `, e.g. ${named(e.from)} → ${named(e.to)}` : ""}.`;
}

/** "Selected: A = id is in the cycle of 3 types above." for the first selected buildings in a cycle. */
function selectedInCycles(city: CityPackage, r: ArchitectureResult, select: readonly string[], named: (node: number) => string): string | null {
  const nodeOf = cityGraph(city)?.nodeOfId;
  if (!nodeOf) return null;
  const parts: string[] = [];
  for (const id of select) {
    const node = nodeOf.get(id);
    const c = node === undefined ? -1 : r.types.cycleOf[node]!;
    if (c >= 0) parts.push(`${named(node!)} is in a cycle of ${number(r.types.cycles[c]!.members.length)} types`);
    if (parts.length === 3) break;
  }
  return parts.length > 0 ? `Selected: ${parts.join("; ")}.` : null;
}

// --- Path and gates -------------------------------------------------------------------------------------------

/** The sentence every answer of the lens Path ends with. */
const PATH_APPROXIMATION = "An approximation over type relations: each station refers to the next, members and dispatch at run time are not followed";

/** What the selection is in the analysis of use, for "why is this used?": "the analysis of use calls it used". */
function usageWord(city: CityPackage, nodes: readonly number[]): string | null {
  if (!hasUsage(city) || nodes.length !== 1) return null;
  const code = usageCodeOf(city.usage[nodes[0]!]!);
  if (code === UsageCode.Used) return "used";
  if (code === UsageCode.Root) return "a root";
  if (code === UsageCode.Unused) return "a candidate for unused code";
  if (code === UsageCode.TestsOnly) return "used by tests only";
  return null;
}

/** One sentence for `show` in the lens Path; null without buildings. */
export function pathShowText(city: CityPackage | null, select: readonly string[], mode: PathMode | null, focus: Focus | null): string | null {
  if (!city || city.stage !== "full") return null;
  const r = pathOf(city, select, mode, { kinds: kindsOf(focus) });
  if (r.mode === "gates") return r.gates ? `Path: no selection, the city gates: ${gatesSummaryText(r.gates)}.` : null;
  const q = r.mode === "between" ? "" : r.mode === "gate" ? " from the gates" : " onward";
  return `Path${q}: ${pathSummaryText(city, r)}; an approximation over type relations.`;
}

/**
 * The lines of `look` for the lens Path: without a selection the gates; with one the way from the nearest gate (or,
 * with `path: "onward"`, what it leads to); with two the way from the first to the second, station by station with
 * IDs, the city and district of each station and the step that leads there.
 */
export function pathLook(city: CityPackage | null, select: readonly string[], mode: PathMode | null, focus: Focus | null, label: (id: string) => string): string[] {
  if (!city || city.stage !== "full") return ["Path: the city has no buildings yet."];
  const named = (node: number) => `${label(idOf(city, node))} = ${idOf(city, node)}`;
  const q = pathModeOf(mode, select.length);
  if (q === "gates") return gatesLook(city, gatesOf(city), named);
  const r = pathOf(city, select, mode, { kinds: kindsOf(focus) });
  const kinds = r.mode !== "gates" && r.kinds ? ` over ${r.kinds.join(", ")} only (and dispatch)` : "";
  const out: string[] = [];
  if (r.mode === "gates") return out;
  if (r.unknown.length > 0) return [`Path: not in the city: ${r.unknown.slice(0, 3).join(", ")}.`];
  const tail = `${PATH_APPROXIMATION}.${askProvider(city, "the call chain at member level")}`;
  if (r.mode === "between") {
    if (r.toNode === null) return [`Path from ${named(r.fromNode!)}: select a second type (show with two symbols in select); the way leads from the first to the second.`];
    const from = named(r.fromNode!);
    const to = named(r.toNode);
    if (!r.available) return ["Path: the relations of this model are not loaded."];
    if (r.same) return [`Path from ${from} to ${to}: the two selections share a type.`];
    if (r.ways.length === 0 && r.limited) {
      out.push(`Path from ${from} to ${to}${kinds}: no way found within the search limit. The shortest walks come back to a type they passed, which is no way; a longer way that passes each type once may exist.`);
      out.push(tail);
      return out;
    }
    if (r.ways.length === 0) {
      out.push(`Path from ${from} to ${to}${kinds}: no way over type relations.`);
      if (r.back) out.push(`The other way round, from ${label(idOf(city, r.toNode))} to ${label(idOf(city, r.fromNode!))}, ${hopsText(r.back.hops)}${r.back.around !== undefined ? ` round the hub ${named(r.back.around)}` : ""}: ${wayLine(city, r.back, named)}.`);
      else out.push("Not the other way round either: the two are not connected by type relations in either direction (callers from outside, reflection by name or configuration are not in the model).");
      out.push(tail);
      return out;
    }
    const w = r.ways[0]!;
    const through = r.ways.find((x) => x.around === undefined);
    const shortest = w.around !== undefined && through ? through.hops : w.hops;
    const equal = r.equal > 1 ? ` (${r.equal >= 1e15 ? "very many" : number(r.equal)} ways of ${hopsText(shortest)}; the best by kind of step)` : "";
    out.push(`Path from ${from} to ${to}${kinds}: ${hopsText(w.hops)}${w.around !== undefined ? " round a hub" : equal}.`);
    if (w.around !== undefined) out.push(`The shortest way (${hopsText(shortest)}${equal}) runs through ${named(w.around)}, a hub (used by ${number(city.fanIn?.[w.around] ?? 0)} types and using many itself), which explains little; way 1 goes round it.`);
    out.push(`Way 1 (${wayReasonText(factsOf(city, w), w.hops)}): ${stationsText(city, w, named)}.`);
    r.ways.slice(1).forEach((x, i) => out.push(`Way ${i + 2}, ${hopsText(x.hops)} (${wayReasonText(factsOf(city, x), x.hops)}): ${wayLine(city, x, named)}.`));
    if (r.limited) out.push("The search stopped at its limit (many walks here come back to a type they passed, which is no way): a shorter or better way may exist.");
    out.push(tail);
    return out;
  }
  if (r.mode === "gate") return [...gateLines(city, r, named, kinds, usageWord(city, r.to)), tail];
  // Onward
  const from = named(r.fromNode!);
  if (!r.available) return ["Path: the relations of this model are not loaded."];
  out.push(`Path onward from ${from}${kinds}: ${pathSummaryText(city, r)}.`);
  if (r.types === 0 && r.tests === 0) {
    out.push(tail);
    return out;
  }
  if (r.wide) out.push("At this share distance 3 or more says little and recedes: the direct steps and the strongest chain are what it does first.");
  if (r.direct.length > 0) out.push(`Direct, strongest step first: ${r.direct.map((s) => `${s.step ? `${stepText(s.step)} ` : ""}${named(s.node)}`).join("; ")}${r.stages[1]! > r.direct.length ? `; and ${number(r.stages[1]! - r.direct.length)} more` : ""}.`);
  if (r.chain.hops > 0) out.push(`Strongest chain (at each station the strongest step to a type not yet on it): ${wayLine(city, r.chain, named)}.`);
  const cities = r.cities.filter((c) => c.types > 0);
  if (cities.length > 1) out.push(`By city: ${cities.slice(0, 4).map((c) => `${named(c.node)} ${number(c.types)}`).join("; ")}${cities.length > 4 ? `; and ${number(cities.length - 4)} more cities` : ""}.`);
  if (r.uncertain > 0) out.push(`${number(r.uncertain)} of them only through relations the provider marks uncertain (reflection, dynamic calls, unresolved injection).`);
  out.push(tail);
  return out;
}

/** "A = id → calls (4 locations) B = id → is implemented by (one of 3) C = id". */
function wayLine(_city: CityPackage, w: PathWay, named: (node: number) => string): string {
  return w.stations.map((s, i) => (i === 0 || !s.step ? named(s.node) : `${stepText(s.step)} ${named(s.node)}`)).join(" → ");
}

/** The stations one by one: "1 A = id (city X, district Y); 2 calls (4 locations) B = id (city X, district Z); ...". */
function stationsText(city: CityPackage, w: PathWay, named: (node: number) => string): string {
  const where = (s: PathWay["stations"][number]) => {
    const c = s.city >= 0 ? nodeLabel(city, s.city) : "";
    // A district named like its city (the root namespace of a project) adds nothing: "(App)", not "(App › App)".
    const d = s.holder >= 0 && s.holder !== s.city ? nodeLabel(city, s.holder) : "";
    return c ? ` (${c}${d && d !== c ? ` › ${d}` : ""})` : "";
  };
  return w.stations.map((s, i) => `${i + 1} ${i > 0 && s.step ? `${stepText(s.step)} ` : ""}${named(s.node)}${where(s)}`).join("; ");
}

/** The lines for one type and the gates: the nearest gate's way station by station, the next gates, or why none. */
function gateLines(city: CityPackage, r: GateResult, named: (node: number) => string, kinds: string, usage: string | null): string[] {
  const out: string[] = [];
  const to = named(r.toNode!);
  if (r.test) return [`Path to ${to}: it is a test. Tests are starts of their own; no gate leads to them. Select a production type, or two types for the way between them.`];
  if (!r.available) return [r.self ? `Path to ${to}: it is itself ${withArticle(startKindWord(r.self.kind))} (${startOriginText(r.self)}); the relations of this model are not loaded.` : "Path: the relations of this model are not loaded."];
  const self = r.self ? ` It is itself ${withArticle(startKindWord(r.self.kind))} (${startOriginText(r.self)}).` : "";
  const verdict = usage ? ` The analysis of use calls it ${usage}.` : "";
  const startText = (s: StartWay) => `${withArticle(startKindWord(s.kind))}${s.start ? `, ${startOriginText(s.start)}` : ""}`;
  if (r.gates.length > 0) {
    const g = r.gates[0]!;
    // The summary begins with "it is itself a …" for a type that is a root as well; said once, with where it comes from.
    const summary = pathSummaryText(city, r);
    const selfWords = r.self ? `it is itself ${withArticle(startKindWord(r.self.kind))}; ` : "";
    const head = selfWords && summary.startsWith(selfWords) ? `it is itself ${withArticle(startKindWord(r.self!.kind))} (${startOriginText(r.self!)}); ${summary.slice(selfWords.length)}.` : `${summary}.${self}`;
    out.push(`Path to ${to} from the gates${kinds}: ${head}${verdict}`);
    out.push(`Why it is used: from ${named(g.node)} (${startText(g)}), ${hopsText(g.way.hops)} (${wayReasonText(factsOf(city, g.way), g.way.hops)}): ${stationsText(city, g.way, named)}.`);
    // The shortest way may start in a probe or a tool beside the application: then how the application gets there too.
    const side = sideGateOf(city, g);
    if (side) {
      const m = r.main;
      const listed = m !== undefined && r.gates.some((x) => x.node === m.node);
      out.push(
        m
          ? `That gate lies in ${side.project}, a ${side.word} project by its name, beside the application. From the application: ${named(m.node)} (${startText(m)}), ${hopsText(m.way.hops)}${listed ? ", below" : `: ${wayLine(city, m.way, named)}`}.`
          : `That gate lies in ${side.project}, a ${side.word} project by its name; no gate outside such projects reaches it over type relations.`,
      );
    }
    const more = r.gates.slice(1);
    if (more.length > 0) out.push(`Next gates: ${more.map((s) => `${named(s.node)} (${startKindWord(s.kind)}, ${hopsText(s.way.hops)}): ${wayLine(city, s.way, named)}`).join("; ")}.`);
    return out;
  }
  if (r.self) {
    out.push(`Path to ${to} from the gates: it is itself ${withArticle(startKindWord(r.self.kind))} (${startOriginText(r.self)}, ${START_KIND_TEXT[r.self.kind].what}).${verdict} Show path onward for what it leads to.`);
    return out;
  }
  const top = gatesOf(city)?.topLevel ?? null;
  const program = top ? ` The program starts in top-level statements (${number(top.files)} ${top.files === 1 ? "entry point" : "entry points"} of the analysis without a type).` : "";
  if (r.enteredSelf && r.gates.length === 0) {
    out.push(`Path to ${to} from the gates: no gate a type carries reaches it, and it needs none: the top-level statements most likely start it (the analysis calls it used, and no type of the solution refers to it).${program} Show path onward for what it leads to.`);
    return out;
  }
  if (r.entered.length > 0) {
    const e = r.entered[0]!;
    out.push(`Path to ${to} from the gates${kinds}: no gate a type carries reaches it.${program}${verdict}`);
    out.push(`Why it is used: the top-level statements most likely start ${named(e.node)} (no type of the solution refers to it); from there ${hopsText(e.way.hops)} (${wayReasonText(factsOf(city, e.way), e.way.hops)}): ${stationsText(city, e.way, named)}.`);
    const more = r.entered.slice(1);
    if (more.length > 0) out.push(`Also from: ${more.map((s) => `${named(s.node)} (${hopsText(s.way.hops)}): ${wayLine(city, s.way, named)}`).join("; ")}.`);
    return out;
  }
  if (r.roots.length > 0) {
    const s = r.roots[0]!;
    out.push(`Path to ${to} from the gates${kinds}: no gate reaches it over type relations.${verdict}`);
    out.push(`From another root of the analysis: ${named(s.node)} (${startText(s)}: ${START_KIND_TEXT[s.kind as StartKind].what}), ${hopsText(s.way.hops)}: ${stationsText(city, s.way, named)}.`);
    return out;
  }
  if (r.tests.length > 0) {
    const s = r.tests[0]!;
    out.push(`Path to ${to} from the gates${kinds}: no gate reaches it, only tests (${number(r.reached.tests)}).${verdict}`);
    out.push(`Nearest test: ${named(s.node)}, ${hopsText(s.way.hops)}: ${wayLine(city, s.way, named)}.`);
    return out;
  }
  out.push(`Path to ${to} from the gates${kinds}: no gate, root or test reaches it over type relations.${verdict}${program}${usage === "used" || usage === "a root" ? ` The analysis follows members, the framework and markup${top ? " and the top-level statements" : ""}, the type relations do not: ask it why.` : ""}`);
  return out;
}

/** The lines of `look` without a selection: the gates per city and kind, where they come from, how to ask. */
function gatesLook(city: CityPackage, g: GatesResult | null, named: (node: number) => string): string[] {
  if (!g) return ["Path: the city has no buildings yet."];
  const out = [`Path: no selection, so the lens shows the city gates: ${gatesSummaryText(g)}.`];
  if (g.topLevel) out.push(topLevelLine(g.topLevel, named));
  if (g.total.gates + g.total.roots === 0) {
    if (!g.topLevel) out.push(g.usage ? "The analysis of use names no roots of these kinds." : "No role or name of an entry point (Program, controllers, hubs, handlers, background services) in this model.");
  } else {
    const cities = [...g.cities].filter((c) => c.gates > 0).sort((a, b) => b.gates - a.gates || a.node - b.node);
    if (cities.length > 0) out.push(`Cities with the most gates: ${cities.slice(0, 4).map((c) => `${named(c.node)} ${number(c.gates)} (${startKindsText(c)})`).join("; ")}${cities.length > 4 ? `; and ${number(cities.length - 4)} more` : ""}.`);
    // The rarest kinds of gates by name: entry points first.
    const kinds = (["entry", "background", "message", "page", "framework", "request"] as const).filter((k) => (g.total.byKind[k] ?? 0) > 0);
    const shown: string[] = [];
    for (const k of kinds) {
      const list = g.starts.filter((s) => s.kind === k && isGateKind(s.kind));
      shown.push(`${shown.length === 0 ? capital(START_KIND_TEXT[k].many) : START_KIND_TEXT[k].many}: ${list.slice(0, 3).map((s) => named(s.node)).join(", ")}${list.length > 3 ? `, and ${number(list.length - 3)} more` : ""}`);
      if (shown.length === 3) break;
    }
    if (shown.length > 0) out.push(`${shown.join("; ")}.`);
    const by = g.total.bySource;
    if ((by.role ?? 0) + (by.name ?? 0) > 0) {
      const role = g.starts.filter((s) => s.source === "role");
      const certain = role.filter((s) => s.certain).length;
      const parts: string[] = [];
      if (role.length > 0) parts.push(`${number(role.length)} from roles (${certain === role.length ? "all certain" : certain === 0 ? "all derived by the provider" : `${number(certain)} certain, ${number(role.length - certain)} derived by the provider`})`);
      if (by.name) parts.push(`${number(by.name)} from names, a rule of CodeCivitas`);
      out.push(`${g.usage ? "Where the analysis of use judged nothing: " : "Without an analysis of use: "}${parts.join(", ")}.`);
    }
    if (g.total.roots > 0) out.push(`Other roots (${startKindsText(g.total, ROOT_KINDS_ONLY)}) are starts for "why is this used?", not gates.`);
  }
  if (g.total.tests > 0) out.push(`Tests: ${number(g.total.tests)} ${g.total.tests === 1 ? "type" : "types"} in test projects, starts of their own.`);
  out.push(`Select one type for the way from its nearest gate (why it is used), two for the way from the first to the second; path "onward" for what one leads to. ${STEP_WORDS}.`);
  return out;
}

/**
 * The top-level statements in a line: how many files, and the types they most likely start (with IDs), or why no way
 * starts there.
 */
function topLevelLine(t: TopLevelStart, named: (node: number) => string): string {
  const files = `${number(t.files)} ${t.files === 1 ? "file" : "files"}`;
  const head = `The program starts in top-level statements (${files} of code without a type of its own), which the city has no building for.`;
  if (t.entered.length === 0) return `${head} No type is reached from them alone; ways start there once the model gives them a node with its relations.`;
  const shown = t.entered.slice(0, 3).map(named).join(", ");
  const more = t.entered.length > 3 ? `, and ${number(t.entered.length - 3)} more` : "";
  return `${head} ${t.entered.length === 1 ? "The type they most likely start" : "Types they most likely start"} (the analysis calls ${t.entered.length === 1 ? "it" : "them"} used, and no type of the solution refers to ${t.entered.length === 1 ? "it" : "them"}): ${shown}${more}; ways from the gates begin there.`;
}

/** The kinds of steps in a way, as `look` writes them. */
const STEP_WORDS = `Steps read "A calls B": ${(["call", "inject", "event", "inherit", "use", "dispatch"] as const).map((k) => STEP_TEXT[k]).join(", ")} (an interface to the type that implements it)`;

// --- Hotspots ---------------------------------------------------------------------------------------------------

/** Are buildings of test projects rated by `tier` (a tier below `COMPLEXITY_TIERS`)? */
function testsRated(city: CityPackage, tier: Uint8Array): boolean {
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] === NodeKind.Building && city.flags[i]! & Flag.Test && tier[i]! < COMPLEXITY_TIERS) return true;
  }
  return false;
}

/**
 * " outside tests" when the solution has rated tests, else "": as the window's lists say it, the words
 * follow the solution, not whether a test would have been named in this one list.
 */
function apart(city: CityPackage, tier: Uint8Array): string {
  return testsRated(city, tier) ? " outside tests" : "";
}

/**
 * A ranking of production code: without rated tests the list as it is; with them the list outside tests, and when
 * nothing outside the tests is rated the tests as a fallback (`all`), so the ranking is not empty while the city
 * shows colours.
 */
function ranked<T>(city: CityPackage, tier: Uint8Array, without: T[], all: () => T[]): { list: T[]; words: string; fallback: boolean } {
  if (!testsRated(city, tier)) return { list: without, words: "", fallback: false };
  if (without.length > 0) return { list: without, words: " outside tests", fallback: false };
  const list = all();
  return { list, words: list.length > 0 ? " in tests (nothing outside them is rated)" : "", fallback: list.length > 0 };
}

/** A history that is not there because nothing follows the sources. */
const NO_HISTORY = churnState(null, "none", "off").info;

/** "complexity 84, very high; 23 changes by 4 authors, last 2026-11-20; shares a file with other types (estimated by lines)". */
function hotspotFacts(r: HotspotRating, e: HotspotEntry): string {
  const short = COMPLEXITY_METRIC_TEXT[r.metric].short;
  const known = e.complexityTier < TIER_WORDS.length;
  const value = known ? `${short} ${e.atLeast ? "at least " : ""}${number(e.value)}, ${TIER_WORDS[e.complexityTier]}` : `${short} not known`;
  const by = e.authors > 0 ? ` by ${e.authors >= 255 ? "255 or more" : number(e.authors)} ${e.authors === 1 ? "author" : "authors"}` : "";
  const last = e.lastDay > 0 ? `, last ${churnDayText(e.lastDay)}` : "";
  const notes: string[] = [];
  if (e.bits & ChurnBit.Shared) notes.push("shares a file with other types (estimated by lines)");
  if (e.bits & ChurnBit.Frequent) notes.push("in a file most commits change");
  return `${value}; ${number(e.changes)} ${e.changes === 1 ? "change" : "changes"}${by}${last}${notes.length > 0 ? `; ${notes.join(", ")}` : ""}`;
}

/** One sentence for `show` in the lens Hotspots; null without buildings. */
export function hotspotsShowText(city: CityPackage | null, churn: CityChurn | null, chosen: ComplexityMetric | undefined): string | null {
  if (!city || city.stage !== "full") return null;
  const r = rateHotspots(city, churn, chosen);
  if (!r) return null;
  const info = churn?.info ?? NO_HISTORY;
  if (info.state !== "ready") return `Hotspots: ${churnStateText(info)!.replace(/\.$/, "")}; look says more.`;
  if (!r.complexity.available) return `Hotspots by ${r.metric}: not known in this model; look says which metrics are.`;
  // The type `look` names first: the hottest outside tests.
  const { list, words: outside } = ranked(city, r.tier, hotspotRanking(city, churn, r, 1, 1, { tests: false }), () => hotspotRanking(city, churn, r, 1, 1));
  const first = list[0];
  const top = first ? `; hottest${outside} ${city.strings[city.labelRef[first.node]!]} (${number(first.value)} × ${number(first.changes)} changes)` : "";
  return `Hotspots by ${r.metric} × changes in ${churnWindowText(info)}: ${number(r.hot)} ${r.hot === 1 ? "hotspot" : "hotspots"} (${hotspotRangeText(r, HOT_TIER)})${r.hotTests > 0 ? `, ${number(r.hotTests)} in tests` : ""}${top}.`;
}

/**
 * The lines of `look` for the lens Hotspots: the window and how the commits were counted, the tiers, the hottest types
 * and districts with IDs, the types changed most often whatever their complexity, files most commits change, the
 * sweeping commits left out, and what the numbers cannot say. Without a history: why, honestly ("no history" is not
 * "never changed").
 */
export function hotspotsLook(city: CityPackage | null, churn: CityChurn | null, chosen: ComplexityMetric | undefined, label: (id: string) => string): string[] {
  if (!city || city.stage !== "full") return ["Hotspots: the city has no buildings yet."];
  const r = rateHotspots(city, churn, chosen)!;
  const info = churn?.info ?? NO_HISTORY;
  const metric = r.metric;
  const short = COMPLEXITY_METRIC_TEXT[metric].short;
  if (info.state !== "ready") {
    return [
      `Hotspots by ${metric} × changes: ${churnStateText(info)}`,
      info.state === "pending" ? "Look again in a moment; meanwhile the lens Complexity shows the complexity alone." : "The lens Complexity shows the complexity alone.",
    ];
  }
  const named = (node: number) => `${label(idOf(city, node))} = ${idOf(city, node)}`;
  const out = [`Hotspots by ${metric} × changes in ${churnWindowText(info)}: ${churnCountsText(info)}; ${number(info.authors)} ${info.authors === 1 ? "author" : "authors"} (a count only).`];
  const thin = churnThinText(info);
  if (thin) out.push(thin);
  if (!r.complexity.available) out.push(`${metric} is not known in this model, so every building shows as not known; choose another metric.`);
  out.push(`Tiers, ${hotspotScaleText(r)}: ${hotspotTiersText(r)}.`);
  // The rankings name production code; tests are rated alike and counted apart (09: tests are no findings of their own).
  const hot = hotspotRanking(city, churn, r, TOP, HOT_TIER, { tests: false });
  const inTests = r.hotTests > 0 ? `, ${number(r.hotTests)} of them in test projects` : "";
  if (hot.length > 0) {
    out.push(`${number(r.hot)} ${r.hot === 1 ? "hotspot" : "hotspots"} (${TIER_WORDS[HOT_TIER]} or above: ${hotspotRangeText(r, HOT_TIER)})${inTests}. Hottest${apart(city, r.tier)}: ${hot.map((e) => `${named(e.node)} (${hotspotFacts(r, e)})`).join("; ")}.`);
    const groups = hotspotGroups(city, churn, r);
    const districts = hottestHotspotGroups(city, groups, NodeKind.District, 3, { tests: false });
    if (districts.length > 0) out.push(`Districts${apart(city, r.tier)} with the most hotspots: ${districts.map((d) => `${named(d.node)} (${number(d.hot)} of ${number(d.rated)})`).join("; ")}.`);
  } else if (r.hot > 0) {
    out.push(`${number(r.hot)} ${r.hot === 1 ? "hotspot" : "hotspots"} (${TIER_WORDS[HOT_TIER]} or above: ${hotspotRangeText(r, HOT_TIER)}), all in test projects.`);
  } else if (r.complexity.available) {
    const { list: near, words: nearWords } = ranked(city, r.tier, hotspotRanking(city, churn, r, 3, 1, { tests: false }), () => hotspotRanking(city, churn, r, 3, 1));
    out.push(`No hotspot (${TIER_WORDS[HOT_TIER]} or above: ${hotspotRangeText(r, HOT_TIER)}).${near.length > 0 ? ` Nearest${nearWords}: ${near.map((e) => `${named(e.node)} (${TIER_WORDS[e.tier]}; ${hotspotFacts(r, e)})`).join("; ")}.` : ""}`);
  }
  if (r.hotTests > 0) out.push(`Test projects: ${number(r.hotTests)} ${r.hotTests === 1 ? "hotspot" : "hotspots"}, rated alike and left out of the rankings (a test class grows and changes with the code it tests).`);
  const { list: changed, words: changedWords } = ranked(city, r.changes.tier, churnRanking(city, churn, r, 3, { tests: false }), () => churnRanking(city, churn, r, 3));
  if (changed.length > 0) out.push(`Changed most often${changedWords} (any ${short}): ${changed.map((e) => `${named(e.node)} (${CHURN_WORDS[e.changeTier]}; ${hotspotFacts(r, e)})`).join("; ")}.`);
  if (info.frequent.length > 0) {
    const files = info.frequent.slice(0, 3).map((f) => `${f.path} (${Math.round(f.share * 100)} % of the counted commits)`);
    out.push(`Files most commits change (each type in them counts those commits): ${files.join("; ")}.`);
  }
  if (info.sweepingExamples.length > 0) {
    const more = info.sweeping - info.sweepingExamples.length;
    out.push(`Sweeping commits not counted: ${info.sweepingExamples.map((c) => `${c.commit} (${c.at.slice(0, 10)}, ${number(c.files)} source files${c.first ? ", the first commit" : ""})`).join("; ")}${more > 0 ? ` and ${number(more)} more` : ""}.`);
  }
  if (r.unknownHistory > 0) {
    const why = info.files.notCommitted > 0 ? `${number(info.files.notCommitted)} ${info.files.notCommitted === 1 ? "file is" : "files are"} not in the last commit (new, or outside the repository)` : "their files have no path in the model, or only generated ones";
    out.push(`History not known for ${number(r.unknownHistory)} ${r.unknownHistory === 1 ? "type" : "types"}: ${why}; not known is not "never changed".`);
  }
  const others = HOTSPOT_METRICS.filter((m) => m !== metric && metricColumn(city, m) !== null);
  out.push(
    `Counted per file, not per line: a type that shares a file gets its share of the file's commits by lines (estimated), a partial type counts a commit once; merges, moves and files generated by name do not count.${others.length > 0 ? ` Other metrics (show with metric): ${others.join(", ")}.` : ""}`,
  );
  return out;
}
