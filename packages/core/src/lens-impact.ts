/**
 * The lens "Impact": what is affected if I change this? To a selection (types, a district, a city) the
 * types that depend on it, in stages by distance over incoming type relations: stage 1 depends on the selection
 * directly, stage 2 on stage 1, stage 3 stands for distance 3 or more. Types in test projects are the tests of the
 * change only by their project: a test class, a fixture, a fake and a helper alike. They are counted apart and named for what
 * is known of them, so the filter bar says "41 types in 4 cities, 9 types in test projects". Which test methods reach the
 * selection only the provider can say (`testedBy`, read by `impactTestTypes`).
 *
 * Always an approximation, and the lens says so (`IMPACT_LIMITS`):
 * - Type relations, not members: a change to one member reaches only the types that use that member; the lens shows
 *   everything that uses the type.
 * - Relations the provider marks uncertain (reflection, dynamic calls, injection it could not resolve) count, but a
 *   type that is reached only through them is marked (`ImpactBit.Uncertain`) and counted apart. A type that certain
 *   relations reach too, but farther than an uncertain one, keeps both distances (`certainDistance`,
 *   `ImpactBit.NearerUncertain`): "direct use possible; a dependency is established in 2 steps", so a direct use that
 *   only an uncertain relation claims never reads as established.
 * - Only the types of this solution: packages, other solutions and callers from outside (HTTP, messages) are not in
 *   the model.
 * The kinds of relations can be chosen as in the focus mechanics (`Focus.kinds`); the direction is always "used by",
 * and the depth is not cut: the stages are the depth.
 *
 * A widely used type reaches most of the solution in three steps. "Everything" says nothing, so the lens keeps what
 * still discriminates: stage 1 and stage 2 by count and by city, the direct dependents that are themselves most used
 * (they carry the reach on), and the rest as one number ("and 9,400 more at distance 3 or more"). When the dependents
 * are `WIDE_SHARE` of the solution or more and at least `WIDE_MIN` types (`wide`), stage 3 recedes into the dusk
 * (`emphasis`) instead of lighting up the whole city.
 *
 * Linear in the relations: two breadth-first searches (all relations, and certain relations only). The relations
 * come from `cityGraph` (`lens-graph.ts`).
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import { cityGraph, isUncertainBits, kindMask, type CityGraph } from "./lens-graph.js";
import { EDGE_KINDS, type KnownEdgeKind } from "./model.js";

/** Stages per node in `ImpactResult.stage`: 1 direct, 2, 3 = distance 3 or more; 0 not affected. */
export const IMPACT_STAGES = 3;
/** `stage` of a building in the selection itself. */
export const IMPACT_SELECTED = 255;
/** Words of the stages, for legend, list and `look`. */
export const IMPACT_STAGE_WORDS = ["", "direct", "distance 2", "distance 3 or more"] as const;
/** From this share of the solution on, an impact is wide: stage 3 recedes, the text leads with stages 1 and 2. */
export const WIDE_SHARE = 0.25;
/** ... and at least this many types: a handful of dependents is readable whatever its share. */
export const WIDE_MIN = 100;

/** Bits per node in `ImpactResult.bits`. */
export const ImpactBit = {
  /** Reached only through relations the provider marks uncertain. */
  Uncertain: 1 << 0,
  /** In a test project: by its project only, so a test class, a fixture, a fake or a helper alike. */
  Test: 1 << 1,
  /** Generated code. */
  Generated: 1 << 2,
  /**
   * Certainly affected, but the shortest way runs over a relation the provider marks uncertain: certain relations reach
   * it only farther (`ImpactResult.certainDistance`). Not counted with `Uncertain`, not hidden with it.
   */
  NearerUncertain: 1 << 3,
} as const;

/** What the lens can and cannot tell, one sentence each: the legend and `look` name them. */
export const IMPACT_LIMITS = [
  "An approximation over type relations: a change to one member reaches only the types that use that member, the lens shows every type that uses the type.",
  "Relations the provider marks uncertain (reflection, dynamic calls, unresolved injection) count; types reached only through them are counted apart.",
  "Only the types of this solution: packages, other solutions and callers from outside are not in the model.",
  "Types in test projects are counted by their project: test classes, fixtures, fakes and helpers alike; which test methods reach the selection only the provider can say.",
] as const;

export interface ImpactOptions {
  /** Kinds of relations to follow (`Focus.kinds`); none or empty: all. */
  kinds?: readonly KnownEdgeKind[] | null;
}

/** Counts of a group (city or district) or of the whole impact. Types outside test projects and tests apart. */
export interface ImpactCounts {
  /** Types outside test projects per stage 1 to 3 (index 0 unused, always 0). */
  stages: number[];
  /** Types outside test projects, all stages. */
  types: number;
  /** Types in test projects, all stages. */
  tests: number;
  /** Of `types` and `tests`, reached only through uncertain relations. */
  uncertain: number;
  /** Of `types` and `tests`, certainly reached, but nearer only through an uncertain relation (`ImpactBit.NearerUncertain`). */
  nearerUncertain: number;
  /** Of `types`, generated code. */
  generated: number;
}

export interface ImpactGroup extends ImpactCounts {
  node: number;
}

/** A direct dependent with how much depends on it in turn: it carries the reach on. */
export interface ImpactCarrier {
  node: number;
  /** Distinct types that depend on it (`fanIn` of the package). */
  fanIn: number;
}

export interface ImpactResult {
  /** The package carries the relations (`cityGraph`); without them nothing is affected and the lens says why. */
  available: boolean;
  /** Buildings of the selection (types, and all types below a selected district, city or region). */
  selection: number[];
  /** Selected nodes that are not buildings (districts, cities, regions), in the order given. */
  groups: number[];
  /** IDs of the selection the package does not know. */
  unknown: string[];
  /** The kinds followed; null = all. */
  kinds: KnownEdgeKind[] | null;
  /** Per node: 1 to 3 (`IMPACT_STAGES`) for a dependent, `IMPACT_SELECTED`, 0 otherwise. */
  stage: Uint8Array;
  /** Per node: distance of a dependent (1 or more), 0 otherwise. Saturates at 65,535. */
  distance: Uint16Array;
  /** Per node: distance over certain relations only (1 or more), 0 when only uncertain ones reach it or none. */
  certainDistance: Uint16Array;
  /**
   * Per node: the next type on a certain shortest way towards the selection (a selected type at distance 1), -1 where no
   * certain way was found. The way the breadth-first search really took, so `impactCertainWay` can name it.
   */
  certainVia: Int32Array;
  /** Per node: `ImpactBit`. */
  bits: Uint8Array;
  /** Per node: 0..1, how much the building stands out in the dusk. */
  emphasis: Float32Array;
  /** All dependents. */
  total: ImpactCounts;
  /** Cities and districts with dependents, most first. */
  cities: ImpactGroup[];
  districts: ImpactGroup[];
  /** Types outside test projects and outside the selection: what "share" is measured against. */
  solution: number;
  /** `total.types / solution`. */
  share: number;
  /** `share >= WIDE_SHARE` with at least `WIDE_MIN` types. */
  wide: boolean;
  maxDistance: number;
  /** Direct dependents outside test projects that are most used themselves, at most `CARRIERS`. */
  carriers: ImpactCarrier[];
  /**
   * Of the direct dependents (stage 1), those nested in a selected type (their outermost type is selected): they live
   * inside what is changed, and the texts name them apart ("103 direct (51 of them its own nested types)"). Types
   * outside test projects and tests apart, as `total`.
   */
  ownNested: { types: number; tests: number };
}

/** Direct dependents named as carriers of the reach. */
export const CARRIERS = 5;

const zero = (): ImpactCounts => ({ stages: [0, 0, 0, 0], types: 0, tests: 0, uncertain: 0, nearerUncertain: 0, generated: 0 });

/** The emphasis of a stage in the dusk: the selection brightest, then by distance; stage 3 recedes when wide. */
export function impactEmphasis(stage: number, wide: boolean): number {
  if (stage === IMPACT_SELECTED) return 1;
  if (stage === 1) return 0.9;
  if (stage === 2) return 0.65;
  if (stage === 3) return wide ? 0.2 : 0.4;
  return 0;
}

/**
 * The impact of a selection. `select` are IDs as the scene holds them (types, districts, cities, regions, the land).
 * Without relations in the package (`cityGraph` is null), `available` is false and nothing is affected.
 */
export function impactOf(city: CityPackage, select: readonly string[], options: ImpactOptions = {}, graph: CityGraph | null = cityGraph(city)): ImpactResult {
  const n = city.nodeCount;
  const stage = new Uint8Array(n);
  const distance = new Uint16Array(n);
  const certainDistance = new Uint16Array(n);
  const certainVia = new Int32Array(n).fill(-1);
  const bits = new Uint8Array(n);
  const emphasis = new Float32Array(n);
  // Every kind chosen is no filter: the result and its words are those of all kinds.
  const chosen = options.kinds && options.kinds.length > 0 ? EDGE_KINDS.filter((k) => options.kinds!.includes(k)) : null;
  const kinds = chosen && chosen.length < EDGE_KINDS.length ? chosen : null;
  const selection: number[] = [];
  const groups: number[] = [];
  const unknown: string[] = [];
  const nodeOfId = graph?.nodeOfId ?? idMap(city);
  for (const id of select) {
    const node = nodeOfId.get(id);
    if (node === undefined) {
      unknown.push(id);
      continue;
    }
    if (city.kind[node] === NodeKind.Building) {
      if (stage[node] !== IMPACT_SELECTED) {
        stage[node] = IMPACT_SELECTED;
        selection.push(node);
      }
      continue;
    }
    groups.push(node);
    for (let i = node, end = city.subtreeEnd[node]!; i < end; i++) {
      if (city.kind[i] === NodeKind.Building && stage[i] !== IMPACT_SELECTED) {
        stage[i] = IMPACT_SELECTED;
        selection.push(i);
      }
    }
  }
  for (const v of selection) emphasis[v] = 1;
  const result: ImpactResult = {
    available: graph !== null,
    selection,
    groups,
    unknown,
    kinds,
    stage,
    distance,
    certainDistance,
    certainVia,
    bits,
    emphasis,
    total: zero(),
    cities: [],
    districts: [],
    solution: 0,
    share: 0,
    wide: false,
    maxDistance: 0,
    carriers: [],
    ownNested: { types: 0, tests: 0 },
  };
  let solution = 0;
  for (let i = 0; i < n; i++) if (city.kind[i] === NodeKind.Building && stage[i] !== IMPACT_SELECTED && !(city.flags[i]! & Flag.Test)) solution++;
  result.solution = solution;
  if (!graph || selection.length === 0) return result;

  // Breadth-first over the relations that point at what is reached: first all of them, then certain ones only.
  const mask = kindMask(kinds);
  const all = reach(graph, selection, mask, false);
  const certain = reach(graph, selection, mask, true, certainVia);
  const total = result.total;
  const cityCounts = new Map<number, ImpactGroup>();
  const districtCounts = new Map<number, ImpactGroup>();
  const count = (map: Map<number, ImpactGroup>, node: number): ImpactGroup => {
    let g = map.get(node);
    if (!g) map.set(node, (g = { node, ...zero() }));
    return g;
  };
  for (let i = 0; i < n; i++) {
    const d = all[i]!;
    if (d <= 0) continue;
    const s = Math.min(IMPACT_STAGES, d);
    stage[i] = s;
    distance[i] = Math.min(0xffff, d);
    if (d > result.maxDistance) result.maxDistance = d;
    const test = (city.flags[i]! & Flag.Test) !== 0;
    const generated = (city.flags[i]! & Flag.Generated) !== 0;
    const uncertain = certain[i]! <= 0;
    // Certainly reached, but farther than the shortest way, which needs an uncertain relation.
    const nearer = !uncertain && certain[i]! > d;
    if (!uncertain) certainDistance[i] = Math.min(0xffff, certain[i]!);
    bits[i] = (uncertain ? ImpactBit.Uncertain : 0) | (test ? ImpactBit.Test : 0) | (generated ? ImpactBit.Generated : 0) | (nearer ? ImpactBit.NearerUncertain : 0);
    const targets = [total, count(cityCounts, graph.cityOf[i]!), count(districtCounts, graph.holderOf[i]!)];
    for (const c of targets) {
      if (test) c.tests++;
      else {
        c.types++;
        c.stages[s]!++;
        if (generated) c.generated++;
      }
      if (uncertain) c.uncertain++;
      if (nearer) c.nearerUncertain++;
    }
  }
  result.share = solution > 0 ? total.types / solution : 0;
  result.wide = result.share >= WIDE_SHARE && total.types >= WIDE_MIN;
  for (let i = 0; i < n; i++) if (stage[i]! > 0 && stage[i]! <= IMPACT_STAGES) emphasis[i] = impactEmphasis(stage[i]!, result.wide);
  // Direct dependents nested in a selected type: they belong to it.
  for (let i = 0; i < n; i++) {
    if (stage[i] !== 1) continue;
    const o = graph.outermost[i]!;
    if (o < 0 || o === i || stage[o] !== IMPACT_SELECTED) continue;
    if (bits[i]! & ImpactBit.Test) result.ownNested.tests++;
    else result.ownNested.types++;
  }
  const order = (a: ImpactGroup, b: ImpactGroup) => b.types - a.types || b.stages[1]! - a.stages[1]! || b.tests - a.tests || a.node - b.node;
  result.cities = [...cityCounts.values()].filter((g) => g.node >= 0).sort(order);
  result.districts = [...districtCounts.values()].filter((g) => g.node >= 0).sort(order);
  // Direct dependents that are most used themselves.
  const carriers: ImpactCarrier[] = [];
  const fanIn = city.fanIn;
  for (let i = 0; i < n; i++) {
    if (stage[i] !== 1 || bits[i]! & ImpactBit.Test) continue;
    carriers.push({ node: i, fanIn: fanIn ? fanIn[i]! : graph.inStart[i + 1]! - graph.inStart[i]! });
  }
  const label = (i: number) => city.strings[city.labelRef[i]!]!;
  carriers.sort((a, b) => b.fanIn - a.fanIn || (label(a.node) < label(b.node) ? -1 : label(a.node) > label(b.node) ? 1 : a.node - b.node));
  result.carriers = carriers.slice(0, CARRIERS).filter((c) => c.fanIn > 0);
  return result;
}

/**
 * Distance per node from the selection against the direction of the relations; 0 = not reached, -1 = the selection.
 * `via` (optional) gets per reached node the node it was reached from.
 */
function reach(graph: CityGraph, selection: readonly number[], mask: number, certainOnly: boolean, via?: Int32Array): Int32Array {
  const { inStart, inFrom, inBits } = graph;
  const distance = new Int32Array(graph.nodeCount);
  const queue = new Int32Array(graph.nodeCount);
  let head = 0;
  let tail = 0;
  for (const v of selection) {
    distance[v] = -1;
    queue[tail++] = v;
  }
  while (head < tail) {
    const v = queue[head++]!;
    const next = distance[v]! < 0 ? 1 : distance[v]! + 1;
    for (let k = inStart[v]!, end = inStart[v + 1]!; k < end; k++) {
      const b = inBits[k]!;
      if (!((mask >> (b & 7)) & 1)) continue;
      if (certainOnly && isUncertainBits(b)) continue;
      const u = inFrom[k]!;
      if (distance[u] !== 0) continue;
      distance[u] = next;
      if (via) via[u] = v;
      queue[tail++] = u;
    }
  }
  return distance;
}

function idMap(city: CityPackage): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
}

/** One row of the legend: a stage, the selection, the tests or the uncertain ones. */
export interface ImpactLegendRow {
  kind: "selected" | "stage" | "tests" | "uncertain";
  /** 1 to 3 for a stage, 0 otherwise. */
  stage: number;
  label: string;
  count: number;
}

export function impactLegend(r: ImpactResult): ImpactLegendRow[] {
  const rows: ImpactLegendRow[] = [{ kind: "selected", stage: 0, label: "selection", count: r.selection.length }];
  for (let s = 1; s <= IMPACT_STAGES; s++) rows.push({ kind: "stage", stage: s, label: IMPACT_STAGE_WORDS[s]!, count: r.total.stages[s]! });
  rows.push({ kind: "tests", stage: 0, label: "in test projects", count: r.total.tests });
  if (r.total.uncertain > 0) rows.push({ kind: "uncertain", stage: 0, label: "only through uncertain relations", count: r.total.uncertain });
  return rows;
}

export interface ImpactRow {
  node: number;
  distance: number;
  bits: number;
}

/**
 * Rows of the list: the dependents, nearest first, then by label; tests are in it with their bit. `which` keeps only
 * types outside test projects (`types`) or only tests (`tests`); `limit` gives the first rows only, without sorting the
 * rest (at L a wide impact has 90,000 rows).
 */
export function impactRows(city: CityPackage, r: ImpactResult, which: "all" | "types" | "tests" = "all", limit = Infinity): ImpactRow[] {
  const keep = (i: number) => r.distance[i]! > 0 && (which === "all" || (which === "tests") === ((r.bits[i]! & ImpactBit.Test) !== 0));
  // With a limit: only the rows up to the distance where the limit is reached are sorted.
  let cutoff = Infinity;
  if (Number.isFinite(limit)) {
    if (limit <= 0) return [];
    const perDistance = new Map<number, number>();
    for (let i = 0; i < city.nodeCount; i++) if (keep(i)) perDistance.set(r.distance[i]!, (perDistance.get(r.distance[i]!) ?? 0) + 1);
    let sum = 0;
    for (const d of [...perDistance.keys()].sort((a, b) => a - b)) {
      sum += perDistance.get(d)!;
      if (sum >= limit) {
        cutoff = d;
        break;
      }
    }
  }
  const out: ImpactRow[] = [];
  for (let i = 0; i < city.nodeCount; i++) if (keep(i) && r.distance[i]! <= cutoff) out.push({ node: i, distance: r.distance[i]!, bits: r.bits[i]! });
  out.sort(rowOrder(city));
  return Number.isFinite(limit) ? out.slice(0, limit) : out;
}

/** The order of `impactRows`: nearest first, then by label, then by node, so equal names at equal distance stay stable. */
function rowOrder(city: CityPackage): (a: ImpactRow, b: ImpactRow) => number {
  const label = (i: number) => city.strings[city.labelRef[i]!]!;
  return (a, b) => a.distance - b.distance || (label(a.node) < label(b.node) ? -1 : label(a.node) > label(b.node) ? 1 : a.node - b.node);
}

/**
 * The dependents whose shortest way is uncertain while a certain one is longer (`ImpactBit.NearerUncertain`) that the
 * card and `look` name as examples: the first `limit` in the order of `impactRows`, and how many there are in all. Only
 * those candidates are sorted, not every dependent (a wide impact at L has 90,000 rows and a handful of them).
 */
export function impactNearerRows(city: CityPackage, r: ImpactResult, limit: number): { rows: ImpactRow[]; total: number } {
  const out: ImpactRow[] = [];
  for (let i = 0; i < city.nodeCount; i++) if (r.distance[i]! > 0 && r.bits[i]! & ImpactBit.NearerUncertain) out.push({ node: i, distance: r.distance[i]!, bits: r.bits[i]! });
  out.sort(rowOrder(city));
  return { rows: limit > 0 ? out.slice(0, limit) : [], total: out.length };
}

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/**
 * "53 % of the 2,743 types outside tests": a share of the lenses Impact and Path with its base, the types outside test
 * projects and outside the selection.
 */
export function shareText(share: number, base: number): string {
  return `${Math.round(share * 100)} % of the ${plural(base, "type", "types")} outside tests`;
}

/**
 * The sentence of the filter bar and of `show`: "41 types in 4 cities, 9 types in test projects". Cities count those
 * with a type outside the test projects.
 */
export function impactSummaryText(r: ImpactResult): string {
  if (!r.available) return "relations not known in this package";
  if (r.selection.length === 0) return "nothing selected";
  const t = r.total;
  // Under chosen kinds an empty result says nothing of the other kinds: it names the kinds it looked at.
  if (t.types === 0 && t.tests === 0) return r.kinds ? `no dependent types found over ${r.kinds.join(", ")}` : "no other type depends on the selection";
  const cities = r.cities.filter((c) => c.types > 0).length;
  const parts = [`${plural(t.types, "type")}${t.types > 0 ? ` in ${plural(cities, "city", "cities")}` : ""}`, t.tests === 0 ? "none in test projects" : `${plural(t.tests, "type")} in test projects`];
  return parts.join(", ");
}

/**
 * The stages in words. Small: "12 direct, 20 at distance 2, 9 at distance 3 or more". Wide (a large share of the
 * solution): "968 direct, 4,000 at distance 2 and 9,400 more at distance 3 or more, 62 % of the 23,000 types outside
 * tests". The share names its base (`solution`): the tests are counted apart, so it is not the share of all types.
 */
export function impactStagesText(r: ImpactResult): string {
  const s = r.total.stages;
  const direct = `${fmt(s[1]!)} direct${ownNestedText(r)}`;
  if (r.wide) return `${direct}, ${fmt(s[2]!)} at distance 2 and ${fmt(s[3]!)} more at distance 3 or more, ${shareText(r.share, r.solution)}`;
  const parts = [direct];
  if (s[2]! > 0 || s[3]! > 0) parts.push(`${fmt(s[2]!)} at distance 2`);
  if (s[3]! > 0) parts.push(`${fmt(s[3]!)} at distance 3 or more (up to ${r.maxDistance})`);
  return parts.join(", ");
}

/** Is the impact one of a single type (not of a district, a city or several types)? */
export const impactOfOneType = (r: ImpactResult): boolean => r.groups.length === 0 && r.selection.length === 1;

/**
 * " including its own 51 nested types" after the direct count, or "" when no direct dependent outside tests is nested
 * in the selection: the lens Relations and `counts.dependents` say the same number apart.
 */
function ownNestedText(r: ImpactResult): string {
  const k = r.ownNested.types;
  if (k === 0) return "";
  if (impactOfOneType(r)) return ` including its own ${plural(k, "nested type")}`;
  return ` including ${plural(k, "type")} nested in the selection`;
}

/** The sentence of a dependent reached only through uncertain relations, for the card and `look`. */
export const IMPACT_ONLY_UNCERTAIN = "Only through relations the provider marks uncertain (reflection, dynamic calls, unresolved injection).";

/**
 * The types between a dependent and the selection on the certain way the search found, nearest to the dependent first
 * (C → B → A gives [B]); empty without a certain way or for a direct certain dependent.
 */
export function impactCertainWay(r: ImpactResult, node: number): number[] {
  const way: number[] = [];
  if (r.certainDistance[node] === 0) return way;
  let v = r.certainVia[node]!;
  while (v >= 0 && r.stage[v] !== IMPACT_SELECTED && way.length < 0xffff) {
    way.push(v);
    v = r.certainVia[v]!;
  }
  return way;
}

/** At most this many types of a certain way are named. */
const WAY_NAMED = 3;

/**
 * What the shortest and the certain way of a dependent say together; null where the shortest way is certain (nothing to
 * add) or the node is not affected. "Direct use possible (through an uncertain relation). A dependency is established in
 * 2 steps (via B)." The types in between only with `name`, and only as the search found them.
 */
export function impactWayText(r: ImpactResult, node: number, name?: (node: number) => string): string | null {
  const d = r.distance[node]!;
  if (d === 0 || r.stage[node] === IMPACT_SELECTED) return null;
  const b = r.bits[node]!;
  if (b & ImpactBit.Uncertain) return IMPACT_ONLY_UNCERTAIN;
  if (!(b & ImpactBit.NearerUncertain)) return null;
  const first = d === 1 ? "Direct use possible (through an uncertain relation)." : `At distance ${fmt(d)} only through uncertain relations.`;
  const way = name ? impactCertainWay(r, node) : [];
  const via = way.length === 0 ? "" : ` (via ${way.slice(0, WAY_NAMED).map(name!).join(" → ")}${way.length > WAY_NAMED ? " → …" : ""})`;
  return `${first} A dependency is established in ${fmt(r.certainDistance[node]!)} steps${via}.`;
}

/**
 * A test method the provider maps to the selection (`testedBy` of the selected types and their members): the type ID of
 * its class and, where the data give it, the member ID of the method. A bare type ID stands for a class whose methods
 * are not named; with `methods` it says how many of them are mapped (`testedByTypes`, testedBy version 2).
 */
export interface ImpactMappedTest {
  testType: string;
  testMethod?: string;
  /** For a class without `testMethod`: how many of its test methods the provider maps to the selection. */
  methods?: number;
  /** `methods` is a floor: several selected nodes name the class and not every one lists its methods. */
  atLeast?: boolean;
}

/** The tests of one selected type or member as `testsOf` (`lens-tested-by.ts`) and the card details give them. */
export interface ImpactNodeTests {
  tests: readonly { testType: string; testMethod: string }[];
  total: number;
  types?: readonly { testType: string; methods: number }[];
  typesTotal?: number;
}

/**
 * The tests the provider maps to the selection, from the tests of its types and members: each test method by class and
 * method (an inherited test method runs, and counts, in each class that derives it), and each class with how many of
 * its methods are mapped where the model says (`testedByTypes`). `unlisted`: mapped tests whose class the model does
 * not name. With `testedByTypes` that is only the rest of a capped class list; without it (an older model), every test
 * beyond the capped `testedBy`.
 */
export function impactMappedTests(nodes: Iterable<ImpactNodeTests | null | undefined>): { tests: ImpactMappedTest[]; unlisted: number } {
  const named = new Map<string, ImpactMappedTest>();
  // Per class: the highest count one node gives, how many nodes give one, and whether a node lists fewer than it counts.
  const counted = new Map<string, { methods: number; nodes: number; partial: boolean }>();
  let unlisted = 0;
  for (const n of nodes) {
    if (!n) continue;
    const listed = n.tests.length;
    const total = Number.isFinite(n.total) ? Math.max(listed, Math.floor(n.total)) : listed;
    const perClass = new Map<string, number>();
    for (const x of n.tests) {
      const key = `${x.testType}\u0000${x.testMethod}`;
      if (!named.has(key)) named.set(key, { testType: x.testType, testMethod: x.testMethod });
      perClass.set(x.testType, (perClass.get(x.testType) ?? 0) + 1);
    }
    if (!n.types || n.types.length === 0) {
      unlisted += total - listed;
      continue;
    }
    let sum = 0;
    for (const c of n.types) {
      if (!(c.methods > 0)) continue;
      sum += c.methods;
      const had = counted.get(c.testType);
      const partial = c.methods > (perClass.get(c.testType) ?? 0);
      if (had) {
        had.methods = Math.max(had.methods, c.methods);
        had.nodes++;
        had.partial ||= partial;
      } else counted.set(c.testType, { methods: c.methods, nodes: 1, partial });
    }
    // A capped class list counts the rest of the tests only.
    if (n.typesTotal !== undefined) unlisted += Math.max(0, total - sum);
  }
  const tests = [...named.values()];
  for (const [testType, c] of counted) tests.push({ testType, methods: c.methods, ...(c.nodes > 1 && c.partial ? { atLeast: true } : {}) });
  return { tests, unlisted };
}

/** A test class the provider maps to the selection that the relations followed do not reach. */
export interface ImpactTestsOutside {
  testType: string;
  /** Its node; -1 when the city does not hold it. */
  node: number;
  /** Its mapped test methods (member IDs) as the provider gave them, distinct; empty when only the class is known. */
  methods: string[];
  /** How many of its test methods are mapped: at least `methods`, more where the model counts unnamed ones; 0 when it says none. */
  count: number;
  /** `count` is a floor (`ImpactMappedTest.atLeast`). */
  atLeast: boolean;
}

/**
 * Two things kept apart: which dependents in test projects the relations followed reach (`mapped`, `other`: they follow
 * the kinds, as counts, highlights and lists do), and which tests the provider maps to the selection at all (`known`,
 * `outside`: they do not depend on the kinds).
 */
export interface ImpactTestTypes {
  /** Dependents in test projects that are the class of a test method mapped to the selection, nearest first. */
  mapped: number[];
  /** The other dependents in test projects: fixtures, fakes, helpers, or tests the provider does not map. */
  other: number;
  /**
   * Test methods the provider maps to the selection, reached or not, by class: an inherited test method counts in each
   * class that runs it, as the provider counts (a class without named or counted methods counts once); 0: it maps none.
   */
  known: number;
  /**
   * Mapped test classes the relations followed do not reach: under chosen kinds they lie outside the filter, with all
   * kinds no type relation leads from them to the selection. The mapping holds all the same. In the order given.
   */
  outside: ImpactTestsOutside[];
  /**
   * Mapped tests whose class the model does not name (`impactMappedTests`), summed over the selected types and members:
   * what is said of the mapped test classes holds for the named ones only. 0: every mapped class is named.
   */
  unlisted: number;
}

/**
 * Splits what the provider maps to the selection (`testType` and `testMethod` of the `testedBy` entries of the selected
 * types and their members) over the impact: test classes among the dependents in test projects, and those the relations
 * followed do not reach. A test class in the selection itself is neither.
 */
export function impactTestTypes(city: CityPackage, r: ImpactResult, tests: Iterable<string | ImpactMappedTest>, graph: CityGraph | null = cityGraph(city), unlisted = 0): ImpactTestTypes {
  const nodeOfId = graph?.nodeOfId ?? idMap(city);
  const mapped = new Set<number>();
  const outside = new Map<string, ImpactTestsOutside>();
  // Per class, in the order given: its named methods, the count the model gives, whether that count is a floor.
  const classes = new Map<string, { methods: Set<string>; counted: number; atLeast: boolean }>();
  for (const t of tests) {
    const testType = typeof t === "string" ? t : t.testType;
    let c = classes.get(testType);
    if (!c) classes.set(testType, (c = { methods: new Set(), counted: 0, atLeast: false }));
    if (typeof t === "string") continue;
    if (t.testMethod) c.methods.add(t.testMethod);
    else if (t.methods !== undefined && Number.isFinite(t.methods) && t.methods > c.counted) {
      c.counted = Math.floor(t.methods);
      c.atLeast = t.atLeast === true;
    }
  }
  let known = 0;
  for (const [testType, c] of classes) {
    const count = Math.max(c.methods.size, c.counted);
    known += Math.max(1, count);
    const v = nodeOfId.get(testType);
    if (v !== undefined && r.stage[v] === IMPACT_SELECTED) continue;
    if (v !== undefined && r.distance[v]! > 0) {
      if (r.bits[v]! & ImpactBit.Test) mapped.add(v);
      continue;
    }
    outside.set(testType, { testType, node: v ?? -1, methods: [...c.methods], count, atLeast: c.atLeast && c.counted > c.methods.size });
  }
  const label = (i: number) => city.strings[city.labelRef[i]!]!;
  const list = [...mapped].sort((a, b) => r.distance[a]! - r.distance[b]! || (label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : a - b));
  return { mapped: list, other: r.total.tests - list.length, known, outside: [...outside.values()], unlisted: Number.isFinite(unlisted) ? Math.max(0, Math.floor(unlisted)) : 0 };
}

/**
 * The name of a mapped test method after its class: "Mixes()" for "m:P|N.MixerTests.Mixes()" of the class
 * "t:P|N.MixerTests", with its parameters, so overloads stay apart. Only where the member ID is the key of the class
 * and one more name; null where the data do not identify the method that way.
 */
export function testMethodOf(testType: string, testMethod: string): string | null {
  if (!testType.startsWith("t:") || !testMethod.startsWith("m:")) return null;
  // A test function of a module in path form hangs at it with "#" ("m:<package>|<module>#<name>").
  const key = testMethod.slice(2);
  const prefix = key.startsWith(`${testType.slice(2)}#`) ? `${testType.slice(2)}#` : `${testType.slice(2)}.`;
  if (!key.startsWith(prefix)) return null;
  const tail = key.slice(prefix.length);
  const name = tail.includes("(") ? tail.slice(0, tail.indexOf("(")) : tail;
  return name === "" || name.includes(".") || name.includes("|") ? null : tail;
}

/** One item of the sentence on mapped tests outside the reach: a test method by its name, or the test methods of a class. */
export interface ImpactOutsideItem {
  kind: "method" | "class";
  /** "MixerTests.Mixes()" for a method, "MixerTests" for a class. */
  label: string;
  /** Member ID of the method, type ID of the class. */
  id: string;
  /** For a class: how many of its methods are mapped; 0 when the data name none. */
  count: number;
  /** For a class: `count` is a floor. */
  atLeast?: boolean;
}

/**
 * The items of `impactTestsOutsideText`: per class its methods by name where every one of them is named and identified
 * (`testMethodOf`), the class with a count otherwise. A class is named as the city names it, by the key of its ID where the city does not hold it.
 */
export function impactOutsideItems(city: CityPackage, tests: ImpactTestTypes): ImpactOutsideItem[] {
  const items: ImpactOutsideItem[] = [];
  for (const o of tests.outside) {
    const cls = o.node >= 0 ? city.strings[city.labelRef[o.node]!]! : o.testType.slice(o.testType.indexOf("|") + 1);
    const tails = o.methods.map((x) => testMethodOf(o.testType, x));
    if (tails.length > 0 && tails.length === o.count && !o.atLeast && tails.every((x) => x !== null)) o.methods.forEach((x, k) => items.push({ kind: "method", label: `${cls}.${tails[k]}`, id: x, count: 1 }));
    else items.push({ kind: "class", label: cls, id: o.testType, count: o.count, ...(o.atLeast ? { atLeast: true } : {}) });
  }
  return items;
}

/** At most this many test classes or methods are named. */
const TEST_TYPES_NAMED = 3;

const andList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * The tests the provider maps to the selection that the relations followed do not reach, in words; null when there are
 * none (or the model does not carry `testedBy`). "The provider maps MixerTests.Mixes() to the selection; the test class
 * lies outside the current filter (use)". `name` writes an item from its label and ID (`look` adds the ID).
 */
export function impactTestsOutsideText(city: CityPackage, r: ImpactResult, tests: ImpactTestTypes | null, name: (label: string, id: string) => string = (label) => label): string | null {
  if (!tests || tests.outside.length === 0) return null;
  const items = impactOutsideItems(city, tests);
  const word = (x: ImpactOutsideItem) => (x.kind === "method" ? name(x.label, x.id) : `${x.atLeast ? `at least ${fmt(x.count)} test ${x.count === 1 ? "method" : "methods"}` : x.count === 1 ? "a test method" : x.count > 1 ? `${fmt(x.count)} test methods` : "test methods"} of ${name(x.label, x.id)}`);
  const listed = items.slice(0, TEST_TYPES_NAMED).map(word);
  const list = items.length > TEST_TYPES_NAMED ? `${listed.join(", ")} and ${fmt(items.length - TEST_TYPES_NAMED)} more` : andList(listed);
  const one = tests.outside.length === 1;
  const classes = one ? "the test class" : `the ${fmt(tests.outside.length)} test classes`;
  // A class the city does not hold (its project is left out) no filter brings in: that is said instead.
  const where = tests.outside.every((o) => o.node < 0)
    ? `the city does not hold ${classes}`
    : r.kinds
      ? `${classes} ${one ? "lies" : "lie"} outside the current filter (${r.kinds.join(", ")})${tests.outside.some((o) => o.node < 0) ? " or not in the city" : ""}`
      : `the type relations do not reach ${classes}`;
  return `The provider maps ${list} to the selection; ${where}${impactUnlistedText(tests)}`;
}

/** "; the model lists only some of the mapped tests (30 more are not named)": what is said holds for the named classes only. */
export function impactUnlistedText(tests: ImpactTestTypes | null): string {
  if (!tests || tests.unlisted <= 0) return "";
  return `; the model lists only some of the mapped tests (${fmt(tests.unlisted)} more are not named)`;
}

/** What an older or reduced model (no `testedBy`) cannot tell where no type of a test project is reached. */
export const IMPACT_TESTS_UNKNOWN = "Which test methods reach the selection the model does not say (it carries no testedBy)";

/**
 * The reached types in test projects in words: by their project only, unless the provider maps test methods to the
 * selection and their classes are among them. `mapped` null: the model does not carry `testedBy`. What the provider maps
 * outside the reach says `impactTestsOutsideText`.
 */
export function impactTestsText(r: ImpactResult, mapped: ImpactTestTypes | null, name?: (node: number) => string): string {
  const n = r.total.tests;
  const head = `${plural(n, "type")} in test projects`;
  const by = `counted by ${n === 1 ? "its" : "their"} project`;
  if (mapped === null) return `${head}, ${by}: ${n === 1 ? "whether it is a test, fixture or helper" : "which of them are tests, fixtures or helpers"} the model does not say`;
  if (mapped.mapped.length === 0) {
    if (mapped.known === 0) return mapped.unlisted > 0 ? `${head}, ${by}: the model counts ${plural(mapped.unlisted, "mapped test")} but names none` : `${head}, ${by}: the provider maps no test method to the selection`;
    return `${head}, ${by}: ${n === 1 ? "it is not the class" : "none of them is the class"} of a test method the provider maps to the selection${impactUnlistedText(mapped)}`;
  }
  const k = mapped.mapped.length;
  const names = name ? mapped.mapped.slice(0, TEST_TYPES_NAMED).map(name).join(", ") + (k > TEST_TYPES_NAMED ? ` and ${fmt(k - TEST_TYPES_NAMED)} more` : "") : plural(k, "type");
  const rest = mapped.other > 0 ? `; ${fmt(mapped.other)} ${mapped.other === 1 ? "other is" : "others are"} counted by ${mapped.other === 1 ? "its" : "their"} project only (a fixture, fake, helper or a test the provider does not map)` : "";
  return `${head}: ${names} ${k === 1 ? "holds" : "hold"} test methods the provider maps to the selection${rest}`;
}
