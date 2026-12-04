/**
 * The lens "Architecture": where does the code break the rules? Two findings from the type relations,
 * no LLM needed:
 *
 * 1. **Cycles** on three levels: types, districts (namespaces) and cities (projects). A cycle is a strongly connected
 *    component (Tarjan) of two or more. For each: its size, its relations and their weight (code locations), and the
 *    relations that close the ring: the edges against a linear order of small backward weight (`cutCycle`, after
 *    Eades, Lin and Smyth). A cycle whose closing relations carry at most `COUNTER_FLOW_LIMIT` of its weight has a
 *    clear direction (`clear`), the same rule the dependency rank of the projects uses (`graph.ts`): then the closing
 *    relations are the place to cut, weakest first. Otherwise it is a knot without a single weak point.
 *    - Types: nested types count as their outermost type (an outer class and its nested builder using each other is
 *      not a finding). Cycles are found among the types outside test projects and outside generated code; cycles
 *      that need a test type or generated code are listed apart (`viaTests`), as are cycles that only uncertain
 *      relations close (`closedByUncertain`).
 *    - Districts: relations between the districts that hold the types, the same types as above.
 *    - Cities: the relations between projects as `deriveModel` ranked them, the same the crossings carry
 *      (`CrossingFlag.Cycle`, `CrossingFlag.Against`): a genuine cycle is merged there, a cycle with a clear direction
 *      is cut and its closing relations run "against the flow". Nothing is computed twice.
 * 2. **Against the layers**: a type relation from a lower layer to a higher one, in the order of the legend of the
 *    lens Layers (`lens-layers.ts`: top down by the dependency rank of the projects, tests left out, canonical order
 *    at equal rank). Infrastructure has no direction to Domain or Application at equal rank (layered and onion
 *    architectures disagree), and two names of one canonical layer ("UI", "Presentation") none at all. Between two
 *    projects the project reference decides: a relation along it is no breach (the layer order is a mean over
 *    projects, the reference is declared); one against it counts. Inside one namespace two layers of which one is
 *    only derived are not sure: counted apart (`layerUnsure`), no breach. Every finding carries the origin of its two
 *    layers: certain, derived by the provider, or derived from names. Relations between cities against the
 *    dependency rank are the other half (`cityAgainst`).
 *    The layer direction of the solution (`LayerStyle`, set by the user) gives Infrastructure a
 *    direction to Application and Domain: `clean` puts it outside (Application or Domain → Infrastructure is a
 *    breach, the other way round is not), `classic` below (Infrastructure → Application or Domain is a breach).
 *    Between those layers the setting decides at any rank; the rules above (tests, project references, two names of
 *    one layer, namespaces) stay. `auto`, the default, is the rule without a direction.
 *
 * The result is the same for every selection and kept per package and layer direction (`architectureOf`).
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import { COUNTER_FLOW_LIMIT } from "./graph.js";
import { cityGraphFromColumns } from "./lens-relations.js";
import {
  cityGraph,
  componentLists,
  csrOf,
  cutCycle,
  isUncertainBits,
  stronglyConnected,
  type CityGraph,
  type CityRelation,
  type Csr,
  type CycleEdge,
} from "./lens-graph.js";
import { canonicalLayer, classOf, hasLayers, LAYER_CANON } from "./lens-layers.js";
import type { LayerStyle } from "./protocol.js";

export type CycleLevel = "type" | "district" | "city";

/** Closing relations kept per cycle, weakest first. */
export const CUTS_KEPT = 5;
/** Size bands of cycles for legend and `look`: 2, 3–5, 6–20, 21–100, more. */
export const CYCLE_SIZE_BANDS = [2, 3, 6, 21, 101] as const;

export interface ArchitectureCycle {
  level: CycleLevel;
  /** Nodes of the package: outermost buildings, districts (or cities holding types directly), or cities. Node order. */
  members: number[];
  /** Relations inside the cycle (pairs of members) and their code locations. */
  relations: number;
  weight: number;
  /** The relations that close the ring, weakest first, at most `CUTS_KEPT`. */
  cuts: CycleEdge[];
  /** All closing relations and their weight: removing them leaves no cycle. */
  cutCount: number;
  cutWeight: number;
  /** The closing relations carry at most `COUNTER_FLOW_LIMIT` of the weight: a cycle with a direction. */
  clear: boolean;
  /** Distinct cities the members lie in. */
  cities: number;
  /** Type level: only relations the provider marks uncertain close it (no certain cycle among its members). */
  closedByUncertain?: boolean;
  /** `viaTests`: members in test projects and in generated code; cities: test projects among the members. */
  tests?: number;
  generated?: number;
  /** `viaTests` only: cycles of `types` it contains and widens; 0 = a cycle that exists only through tests or generated code. */
  widens?: number;
}

export interface ArchitectureLevel {
  level: CycleLevel;
  /** Largest first, then by weight. */
  cycles: ArchitectureCycle[];
  /** Members of all cycles. */
  members: number;
  /** Per band of `CYCLE_SIZE_BANDS`: number of cycles. */
  bands: number[];
  /** Per node: index into `cycles`, -1 for none. */
  cycleOf: Int32Array;
}

/**
 * Relations between two layers that run from the lower to the higher one (between Infrastructure and Application or
 * Domain: against the layer direction the user set, whatever their order in the legend).
 */
export interface LayerBreach {
  /** Indices into `layerInfo.layers`: the lower layer that depends, and the higher one it depends on. */
  from: number;
  to: number;
  /** Type relations, their code locations, and the distinct types that depend. */
  relations: number;
  locations: number;
  types: number;
  /** Relations by the origin of the two layers: both certain; one derived by the provider; one derived from names. */
  certain: number;
  byProvider: number;
  byNames: number;
  uncertain: number;
  /** The strongest type pairs, at most 3: `from` depends on `to`. */
  examples: CycleEdge[];
}

/** A canonical pair whose order by dependencies is the reverse of the usual one (Domain above Presentation). */
export interface LayerInversion {
  /** Indices into `layerInfo.layers`: `upper` is usually above `lower`, here it is listed below it. */
  upper: number;
  lower: number;
}

/** Bits per node in `ArchitectureResult.bits`. */
export const ArchitectureBit = {
  /** A building in a type cycle (nested buildings with their outermost type). */
  InCycle: 1 << 0,
  /** A building in a cycle that needs tests or generated code (`viaTests`). */
  ViaTests: 1 << 1,
  /** A building that depends on a higher layer. */
  AgainstFrom: 1 << 2,
  /** A building a lower layer depends on. */
  AgainstTo: 1 << 3,
  /** A district in a district cycle, a city in a city cycle. */
  GroupCycle: 1 << 4,
  /** A city with a relation against the flow (to a city of higher rank). */
  CityAgainst: 1 << 5,
} as const;

export interface ArchitectureCity {
  node: number;
  /** Buildings of the city in type cycles. */
  inCycles: number;
  /** Type relations from the city against the layers. */
  againstLayers: number;
  /** Relations from the city to cities of higher rank. */
  againstFlow: number;
  /** The city is in a cycle of cities. */
  cityCycle: boolean;
}

export interface ArchitectureResult {
  available: boolean;
  types: ArchitectureLevel;
  /** Cycles among types that need a type of a test project or generated code: counted apart. */
  viaTests: ArchitectureCycle[];
  districts: ArchitectureLevel;
  cities: ArchitectureLevel;
  /** Relations between cities against the dependency rank (`flow: "against"`), strongest first. */
  cityAgainst: CityRelation[];
  /** Against the layers; empty without layers. Most relations first. */
  layers: LayerBreach[];
  /** Totals over `layers`. */
  layerTotals: { relations: number; locations: number; certain: number; byProvider: number; byNames: number; uncertain: number };
  /**
   * Relations from a lower to a higher layer between two types of one namespace where at least one layer is only
   * derived: the layers are not sure there (a namespace usually holds one layer), so they are no breach, counted
   * apart. `types`: the distinct types that depend; `examples`: the strongest pairs, at most 3.
   */
  layerUnsure: { relations: number; types: number; examples: CycleEdge[] };
  /**
   * Relations from a lower to a higher layer of the legend that are no breach by rule, counted so `look` can say what
   * it left out: `alongReference` between two projects along their project reference, `sameLayer` between two names
   * of one canonical layer ("UI" and "Presentation"), `undirected` between Infrastructure and Application or Domain
   * without a direction (`auto` only: the setting is missing).
   */
  layerSkipped: { alongReference: number; sameLayer: number; undirected: number };
  /**
   * Type relations between Infrastructure and Application or Domain, either way, at any rank and under every layer
   * direction (`layerUndirectedOf`): what the layer direction can decide about. 0: the direction
   * changes nothing in this solution, so the window does not ask for one. Absent from results of an older worker.
   */
  layerUndirected?: number;
  /** The layer direction the findings were computed with (`auto` unless the user set one). */
  layerStyle: LayerStyle;
  /** Canonical layers in the reverse order. */
  inversions: LayerInversion[];
  /** The package has layers (`hasLayers` with the column `layer`; roles alone have no order): without them there is nothing to be against. */
  hasLayers: boolean;
  /** Per node: `ArchitectureBit`. */
  bits: Uint8Array;
  /** Per node: 0..1 for the dusk. */
  emphasis: Float32Array;
  /** Cities with a finding, most first. */
  byCity: ArchitectureCity[];
}

/** How `architectureOf` judges: the layer direction of the solution; absent means `auto`. */
export interface ArchitectureOptions {
  layerStyle?: LayerStyle;
}

/** Findings per package and layer direction. */
const results = new WeakMap<CityPackage, Map<LayerStyle, ArchitectureResult>>();

/**
 * The findings of a package, computed once per layer direction (`style`, default `auto`) and kept. Null for building
 * land.
 */
export function architectureOf(city: CityPackage | null, graph?: CityGraph | null, options: LayerStyle | ArchitectureOptions = "auto"): ArchitectureResult | null {
  if (!city || city.stage !== "full") return null;
  const style = typeof options === "string" ? options : options.layerStyle;
  const s = isLayerStyle(style) ? style : "auto";
  const known = results.get(city)?.get(s);
  if (known) return known;
  const g = graph === undefined ? cityGraph(city) : graph;
  const r = computeArchitecture(city, g, s);
  if (g) keep(city, s, r);
  return r;
}

function keep(city: CityPackage, style: LayerStyle, r: ArchitectureResult): void {
  let byStyle = results.get(city);
  if (!byStyle) results.set(city, (byStyle = new Map()));
  byStyle.set(style, r);
}

/** The relations between outermost types and their cycles among the types outside tests and generated code. */
interface TypeRelations {
  /** Relations as rows: the certain ones first (`certainCount`), then the uncertain ones; `count` in all. */
  from: Uint32Array;
  to: Uint32Array;
  weight: Uint32Array;
  count: number;
  certainCount: number;
  all: Csr;
  /** Outermost buildings outside tests and generated code; all outermost buildings. */
  code: Uint8Array;
  any: Uint8Array;
  main: { component: Int32Array; count: number };
  /** Per node: members of the cycle of types it lies in (nested buildings with their outermost type); 0 for none. */
  cycleSize: Int32Array;
}

const typeRelationsOf = new WeakMap<CityPackage, TypeRelations>();

function typeRelations(city: CityPackage, graph: CityGraph, rows = true): TypeRelations {
  const known = typeRelationsOf.get(city);
  // Rows let go after a computation (`computeArchitecture`) are built again for another layer direction.
  if (known && (!rows || known.from !== NONE || graph.relations === 0)) return known;
  const n = city.nodeCount;
  const { inStart, inFrom, inBits, inLocations, outermost } = graph;
  const m = graph.relations;
  const from = new Uint32Array(m);
  const to = new Uint32Array(m);
  const weight = new Uint32Array(m);
  // The certain relations sit at the front of the arrays, the uncertain ones at the back.
  let k = 0;
  let u = m;
  for (let b = 0; b < n; b++) {
    for (let i = inStart[b]!, end = inStart[b + 1]!; i < end; i++) {
      const fa = outermost[inFrom[i]!]!;
      const fb = outermost[b]!;
      if (fa === fb) continue;
      const at = isUncertainBits(inBits[i]!) ? --u : k++;
      from[at] = fa;
      to[at] = fb;
      weight[at] = inLocations[i]!;
    }
  }
  const certainCount = k;
  // Close the gap between the two parts, so the relations are rows 0 .. count.
  from.copyWithin(k, u, m);
  to.copyWithin(k, u, m);
  weight.copyWithin(k, u, m);
  k += m - u;
  const all = csrOf(n, from, to, weight, k);
  const code = new Uint8Array(n);
  const any = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    if (city.kind[v] !== NodeKind.Building || outermost[v] !== v) continue;
    any[v] = 1;
    if (!(city.flags[v]! & (Flag.Test | Flag.Generated))) code[v] = 1;
  }
  const main = stronglyConnected(all, code);
  const sizes = new Int32Array(main.count);
  for (let v = 0; v < n; v++) if (main.component[v]! >= 0) sizes[main.component[v]!]!++;
  const cycleSize = new Int32Array(n);
  for (let v = 0; v < n; v++) {
    const o = outermost[v]!;
    const c = o >= 0 ? main.component[o]! : -1;
    if (c >= 0 && sizes[c]! >= 2) cycleSize[v] = sizes[c]!;
  }
  const r: TypeRelations = { from, to, weight, count: k, certainCount, all, code, any, main, cycleSize };
  typeRelationsOf.set(city, r);
  return r;
}

/**
 * Per node: the size of the cycle of types a building lies in (outside tests and generated code; nested buildings
 * with their outermost type), 0 for none. Cheaper than `architectureOf` (no cuts, no other levels), kept per package;
 * the lens Impact names a large cycle among the dependents with it. Null without relations.
 */
export function typeCycleSizes(city: CityPackage | null): Int32Array | null {
  const given = city ? givenCycleSizes.get(city) : undefined;
  if (given) return given;
  const graph = city ? cityGraph(city) : null;
  return city && graph ? typeRelations(city, graph, false).cycleSize : null;
}

// --- computed elsewhere ---------------------------------------------------------------------------------------

/**
 * What `architectureOf` reads of a package, for a worker that computes it: kinds, parents, flags, layers and roles,
 * and the relations (`CityPackage.relations`). No strings, IDs, labels or lots. Its arrays are the package's own;
 * `postMessage` copies them.
 */
export type ArchitectureInput = Pick<CityPackage, "schema" | "source" | "stage" | "nodeCount" | "kind" | "parent" | "subtreeEnd" | "flags" | "layer" | "role" | "layerInfo" | "relations"> & {
  /** The layer direction to compute with; absent means `auto`. */
  layerStyle?: LayerStyle;
};

export function architectureInput(city: CityPackage, style: LayerStyle = "auto"): ArchitectureInput {
  const { schema, source, stage, nodeCount, kind, parent, subtreeEnd, flags, layer, role, layerInfo, relations } = city;
  const styled = style !== "auto" && isLayerStyle(style) ? { layerStyle: style } : {};
  return { schema, source, stage, nodeCount, kind, parent, subtreeEnd, flags, ...(layer ? { layer } : {}), ...(role ? { role } : {}), ...(layerInfo ? { layerInfo } : {}), ...(relations ? { relations } : {}), ...styled };
}

/** The findings and the cycle sizes of types (`typeCycleSizes`) of a package, as a worker computes them. */
export interface ArchitectureOfInput {
  result: ArchitectureResult;
  /** Null when the package has no relations. */
  cycleSizes: Int32Array | null;
}

/**
 * `architectureOf` and `typeCycleSizes` for the slim package of `architectureInput`, with the graph from its relation
 * columns (`cityGraphFromColumns`, the same graph the server builds from the derived model): the same findings, node
 * for node. Null for building land. Keeps nothing.
 */
export function architectureOfInput(input: ArchitectureInput): ArchitectureOfInput | null {
  // The fields `architectureOf` does not read stay empty.
  const { layerStyle, ...slim } = input;
  const city = { ...slim, strings: [], idRef: new Uint32Array(0), labelRef: new Uint32Array(0), lot: new Float32Array(0), height: new Float32Array(0), color: new Uint16Array(0), roof: new Uint8Array(0), palette: [], bounds: { minX: 0, minZ: 0, maxX: 0, maxZ: 0, maxHeight: 0 } } as CityPackage;
  const graph = city.stage === "full" ? cityGraphFromColumns(city, { ids: false }) : null;
  const result = architectureOf(city, graph, layerStyle ?? "auto");
  if (!result) return null;
  return { result, cycleSizes: graph ? typeRelations(city, graph, false).cycleSize : null };
}

/** Cycle sizes of types computed elsewhere, per package (`rememberArchitecture`). */
const givenCycleSizes = new WeakMap<CityPackage, Int32Array>();

/**
 * Findings computed elsewhere for this package (`architectureOfInput` in a worker): `architectureOf` and
 * `typeCycleSizes` give them from now on instead of computing, for the layer direction they were computed with
 * (`result.layerStyle`). Findings known already stay.
 */
export function rememberArchitecture(city: CityPackage, computed: ArchitectureOfInput): void {
  const style = isLayerStyle(computed.result.layerStyle) ? computed.result.layerStyle : "auto";
  if (city.stage !== "full" || results.get(city)?.has(style)) return;
  keep(city, style, computed.result);
  if (computed.cycleSizes && !typeRelationsOf.has(city) && !givenCycleSizes.has(city)) givenCycleSizes.set(city, computed.cycleSizes);
}

/** True when the findings of this package for that layer direction (default `auto`) are known (computed or remembered). */
export function architectureKnown(city: CityPackage | null, style: LayerStyle = "auto"): boolean {
  return city !== null && results.get(city)?.has(isLayerStyle(style) ? style : "auto") === true;
}

const emptyLevel = (level: CycleLevel, n: number): ArchitectureLevel => ({ level, cycles: [], members: 0, bands: CYCLE_SIZE_BANDS.map(() => 0), cycleOf: new Int32Array(n).fill(-1) });

function computeArchitecture(city: CityPackage, graph: CityGraph | null, style: LayerStyle): ArchitectureResult {
  const n = city.nodeCount;
  const bits = new Uint8Array(n);
  const emphasis = new Float32Array(n);
  const result: ArchitectureResult = {
    available: graph !== null,
    types: emptyLevel("type", n),
    viaTests: [],
    districts: emptyLevel("district", n),
    cities: emptyLevel("city", n),
    cityAgainst: [],
    layers: [],
    layerTotals: { relations: 0, locations: 0, certain: 0, byProvider: 0, byNames: 0, uncertain: 0 },
    layerUnsure: { relations: 0, types: 0, examples: [] },
    layerSkipped: { alongReference: 0, sameLayer: 0, undirected: 0 },
    layerStyle: style,
    inversions: [],
    // Layers, not only roles: roles have no order to be against.
    hasLayers: hasLayers(city) && !!city.layer,
    bits,
    emphasis,
    byCity: [],
  };
  if (!graph) return result;
  const { inStart, inFrom, inBits, inLocations, outermost, cityOf, holderOf } = graph;
  const { from, to, weight, count: k, certainCount, all, code, any, main } = typeRelations(city, graph);
  const certain = stronglyConnected(csrOf(n, from, to, weight, certainCount), code);
  const certainSize = new Map<number, number>();
  for (let v = 0; v < n; v++) if (certain.component[v]! >= 0) certainSize.set(certain.component[v]!, (certainSize.get(certain.component[v]!) ?? 0) + 1);
  result.types = levelOf("type", n, componentLists(main.component, main.count), all, main.component, cityOf, (members) => ({
    closedByUncertain: members.every((v) => (certainSize.get(certain.component[v]!) ?? 0) < 2),
  }));
  for (const c of result.types.cycles) for (const v of c.members) bits[v]! |= ArchitectureBit.InCycle;

  // Cycles that need tests or generated code: components over all types that hold such a type.
  const wide = stronglyConnected(all, any);
  for (const members of componentLists(wide.component, wide.count)) {
    let tests = 0;
    let generated = 0;
    for (const v of members) {
      if (city.flags[v]! & Flag.Test) tests++;
      else if (city.flags[v]! & Flag.Generated) generated++;
    }
    if (tests + generated === 0) continue;
    // No cut here: what to cut in such a ring is its test or generated part, and `look` names only the size.
    const inside = internal(all, members, wide.component);
    const grown = new Set<number>();
    for (const v of members) if (main.component[v]! >= 0 && result.types.cycleOf[v]! >= 0) grown.add(main.component[v]!);
    result.viaTests.push({ level: "type", members, relations: inside.edges, weight: inside.weight, cuts: [], cutCount: 0, cutWeight: 0, clear: false, cities: distinct(members, cityOf), tests, generated, widens: grown.size });
    for (const v of members) if (!(bits[v]! & ArchitectureBit.InCycle)) bits[v]! |= ArchitectureBit.ViaTests;
  }
  result.viaTests.sort(bySize);
  // Nested buildings show the finding of their outermost type.
  for (let v = 0; v < n; v++) {
    const o = outermost[v]!;
    if (o >= 0 && o !== v) {
      bits[v]! |= bits[o]! & (ArchitectureBit.InCycle | ArchitectureBit.ViaTests);
      result.types.cycleOf[v] = result.types.cycleOf[o]!;
    }
  }

  // --- districts: the holders of the same relations, outside tests and generated code, inside one city ---------
  // A ring of districts across two cities is a ring of the cities too, and that level names it: here only the
  // namespaces of one project that tangle, what is fixed inside the project.
  {
    const df = new Uint32Array(k);
    const dt = new Uint32Array(k);
    const dw = new Uint32Array(k);
    let d = 0;
    for (let i = 0; i < k; i++) {
      if (!code[from[i]!] || !code[to[i]!]) continue;
      const a = holderOf[from[i]!]!;
      const b = holderOf[to[i]!]!;
      if (a < 0 || b < 0 || a === b || cityOf[a] !== cityOf[b]) continue;
      df[d] = a;
      dt[d] = b;
      dw[d++] = weight[i]!;
    }
    const g = csrOf(n, df, dt, dw, d);
    const scc = stronglyConnected(g);
    result.districts = levelOf("district", n, componentLists(scc.component, scc.count), g, scc.component, cityOf);
    for (const c of result.districts.cycles) for (const v of c.members) bits[v]! |= ArchitectureBit.GroupCycle;
  }

  // --- cities: the ranked relations of `deriveModel`, as the crossings carry them ------------------------------
  {
    const rel = graph.cities;
    const g = csrOf(n, rel.map((r) => r.from), rel.map((r) => r.to), rel.map((r) => r.locations));
    const scc = stronglyConnected(g);
    const against = new Map<number, CycleEdge[]>();
    for (const r of rel) {
      if (r.flow !== "against") continue;
      const c = scc.component[r.from]!;
      let list = against.get(c);
      if (!list) against.set(c, (list = []));
      list.push({ from: r.from, to: r.to, weight: r.locations });
    }
    // A test project in a cycle of cities is named: production code that depends on a test project.
    const tests = (members: number[]) => ({ tests: members.filter((v) => city.flags[v]! & Flag.Test).length });
    result.cities = levelOf("city", n, componentLists(scc.component, scc.count), g, scc.component, cityOf, tests, (members, cut) => {
      // A cycle the rank merged is genuine; otherwise the rank cut it, and its cuts are the relations against the flow.
      if (graph.cityCycle[members[0]!]! >= 0) return { ...cut, clear: false };
      const cuts = (against.get(scc.component[members[0]!]!) ?? []).sort((a, b) => a.weight - b.weight || a.from - b.from || a.to - b.to);
      return { cuts: cuts.slice(0, CUTS_KEPT), cutCount: cuts.length, cutWeight: cuts.reduce((s, e) => s + e.weight, 0), clear: true };
    });
    for (const c of result.cities.cycles) for (const v of c.members) bits[v]! |= ArchitectureBit.GroupCycle;
    result.cityAgainst = rel.filter((r) => r.flow === "against").sort((a, b) => b.locations - a.locations || a.from - b.from || a.to - b.to);
    for (const r of result.cityAgainst) bits[r.from]! |= ArchitectureBit.CityAgainst;
  }

  // --- against the layers ---------------------------------------------------------------------------------------
  const againstByCity = new Map<number, number>();
  result.layerUndirected = result.hasLayers ? layerUndirectedOf(city, graph) ?? 0 : 0;
  if (result.hasLayers && city.layer && city.layerInfo) {
    const entries = city.layerInfo.layers;
    // With a layer direction set, the user's setting decides between Infrastructure and Application or Domain.
    const styled = style !== "auto";
    const rule = layerRuleOf(entries, style);
    const canon = rule.canon;
    // The flow of each relation between cities: one along a project reference ("down") is no breach of the layers.
    const flowOf = new Map<number, CityRelation["flow"]>();
    for (const r of graph.cities) flowOf.set(r.from * n + r.to, r.flow);
    // Per building once: the entry in the legend (0 is the top; -1 none, "other" or a test) and how sure it is
    // (0 certain, 1 derived by the provider, 2 derived from names).
    const layerAt = new Int16Array(n).fill(-1);
    const sure = new Uint8Array(n);
    for (let v = 0; v < n; v++) {
      if (city.kind[v] !== NodeKind.Building || city.flags[v]! & Flag.Test) continue;
      const c = classOf(city, "layer", v);
      if (!c || c.entry.other) continue;
      layerAt[v] = c.index;
      sure[v] = c.byNames ? 2 : c.certain ? 0 : 1;
    }
    const breaches = new Map<number, LayerBreach & { sources: Set<number> }>();
    const unsureFrom = new Set<number>();
    const unsureExamples: CycleEdge[] = [];
    for (let b = 0; b < n; b++) {
      const lb = layerAt[b]!;
      if (lb < 0) continue;
      for (let i = inStart[b]!, end = inStart[b + 1]!; i < end; i++) {
        const a = inFrom[i]!;
        const la = layerAt[a]!;
        const ca = cityOf[a]!;
        const cb = cityOf[b]!;
        const verdict = rule.judge(la, lb, ca !== cb && flowOf.get(ca * n + cb) === "down", ca === cb && holderOf[a] === holderOf[b] && Math.max(sure[a]!, sure[b]!) > 0);
        if (verdict === null) continue;
        if (verdict === "undirected" || verdict === "sameLayer" || verdict === "alongReference") {
          result.layerSkipped[verdict]++;
          continue;
        }
        if (verdict === "unsure") {
          result.layerUnsure.relations++;
          unsureFrom.add(a);
          unsureExamples.push({ from: a, to: b, weight: inLocations[i]! });
          if (unsureExamples.length > 12) strongest(unsureExamples);
          continue;
        }
        const key = la * 64 + lb;
        let br = breaches.get(key);
        if (!br) breaches.set(key, (br = { from: la, to: lb, relations: 0, locations: 0, types: 0, certain: 0, byProvider: 0, byNames: 0, uncertain: 0, examples: [], sources: new Set() }));
        br.relations++;
        br.locations += inLocations[i]!;
        br.sources.add(a);
        const s = Math.max(sure[a]!, sure[b]!);
        if (s === 2) br.byNames++;
        else if (s === 1) br.byProvider++;
        else br.certain++;
        if (isUncertainBits(inBits[i]!)) br.uncertain++;
        br.examples.push({ from: a, to: b, weight: inLocations[i]! });
        if (br.examples.length > 12) {
          br.examples.sort((x, y) => y.weight - x.weight || x.from - y.from || x.to - y.to);
          br.examples.length = 3;
        }
        bits[a]! |= ArchitectureBit.AgainstFrom;
        bits[b]! |= ArchitectureBit.AgainstTo;
        if (cityOf[a]! >= 0) againstByCity.set(cityOf[a]!, (againstByCity.get(cityOf[a]!) ?? 0) + 1);
      }
    }
    for (const br of breaches.values()) {
      br.types = br.sources.size;
      br.examples.sort((x, y) => y.weight - x.weight || x.from - y.from || x.to - y.to);
      br.examples.length = Math.min(3, br.examples.length);
      const { sources: _, ...plain } = br;
      result.layers.push(plain);
      const t = result.layerTotals;
      t.relations += br.relations;
      t.locations += br.locations;
      t.certain += br.certain;
      t.byProvider += br.byProvider;
      t.byNames += br.byNames;
      t.uncertain += br.uncertain;
    }
    result.layers.sort((a, b) => b.relations - a.relations || b.locations - a.locations || a.from - b.from || a.to - b.to);
    result.layerUnsure.types = unsureFrom.size;
    result.layerUnsure.examples = strongest(unsureExamples);
    // The usual order: Presentation, Application, Domain, Shared; Infrastructure below Presentation and above Shared,
    // without a direction to Application and Domain (`undirectedCanon`), unless the layer direction gives it one:
    // above Application (`clean`) or below Domain (`classic`).
    const level = style === "clean" ? [4, 3, 2, 3.5, 1] : style === "classic" ? [4, 3, 2, 1.5, 1] : [4, 3, 2, 2, 1];
    for (let a = 0; a < entries.length; a++) {
      for (let b = a + 1; b < entries.length; b++) {
        // With a direction, those layers count only where the dependencies order them (at equal rank the legend
        // falls back on the usual order, which says nothing about this solution).
        if (canon[a]! < 0 || canon[b]! < 0) continue;
        if (undirectedCanon(canon[a]!, canon[b]!) && (!styled || entries[a]!.rank === entries[b]!.rank)) continue;
        if (level[canon[b]!]! > level[canon[a]!]!) result.inversions.push({ upper: b, lower: a });
      }
    }
  }

  // --- dusk and cities ------------------------------------------------------------------------------------------
  const perCity = new Map<number, ArchitectureCity>();
  const cityRow = (c: number): ArchitectureCity => {
    let row = perCity.get(c);
    if (!row) perCity.set(c, (row = { node: c, inCycles: 0, againstLayers: 0, againstFlow: 0, cityCycle: false }));
    return row;
  };
  for (let v = 0; v < n; v++) {
    const b = bits[v]!;
    if (city.kind[v] === NodeKind.Building) {
      emphasis[v] = b & ArchitectureBit.InCycle ? 1 : b & (ArchitectureBit.AgainstFrom | ArchitectureBit.AgainstTo) ? 0.8 : b & ArchitectureBit.ViaTests ? 0.45 : 0;
      if (b & ArchitectureBit.InCycle && cityOf[v]! >= 0) cityRow(cityOf[v]!).inCycles++;
    }
  }
  for (const [c, count] of againstByCity) cityRow(c).againstLayers += count;
  for (const r of result.cityAgainst) cityRow(r.from).againstFlow++;
  for (const c of result.cities.cycles) for (const v of c.members) cityRow(v).cityCycle = true;
  result.byCity = [...perCity.values()].sort((a, b) => b.inCycles + b.againstLayers - (a.inCycles + a.againstLayers) || b.againstFlow - a.againstFlow || a.node - b.node);
  // The rows of the relations served this computation only; the cycles of types stay for `typeCycleSizes`.
  const kept = typeRelationsOf.get(city);
  if (kept) typeRelationsOf.set(city, { ...kept, from: NONE, to: NONE, weight: NONE, count: 0, certainCount: 0 });
  return result;
}

const NONE = new Uint32Array(0);

const INFRA = LAYER_CANON.findIndex((c) => c.value === "Infrastructure");
const DOMAIN = LAYER_CANON.findIndex((c) => c.value === "Domain");
const APPLICATION = LAYER_CANON.findIndex((c) => c.value === "Application");

/**
 * Two canonical layers without a usual direction: Infrastructure and Domain, Infrastructure and Application. In a
 * layered architecture the application uses the infrastructure; in an onion or clean architecture the infrastructure
 * implements what the application and the domain declare.
 */
export function undirectedCanon(a: number, b: number): boolean {
  if (a !== INFRA && b !== INFRA) return false;
  const other = a === INFRA ? b : a;
  return other === DOMAIN || other === APPLICATION;
}

const undirectedCounts = new WeakMap<CityPackage, number>();

/**
 * Type relations between Infrastructure and Application or Domain (`undirectedCanon`), either way, at any rank and
 * whatever the layer direction: the relations a layer direction decides about. Buildings as the
 * lens reads them (outside tests, with a layer of the legend, not "other"). 0 when the package has no such layers;
 * null without the relations to count (building land, a package without them). Counted once per package and kept;
 * `graph` is the package's (`cityGraph`) unless given.
 */
export function layerUndirectedOf(city: CityPackage | null, graph?: CityGraph | null): number | null {
  if (!city || city.stage !== "full") return null;
  const known = undirectedCounts.get(city);
  if (known !== undefined) return known;
  // Findings already there (computed or remembered from a worker) carry the count: no graph is built for it.
  const found = results.get(city)?.values().next().value;
  if (found?.layerUndirected !== undefined) return found.layerUndirected;
  const entries = city.layerInfo?.layers;
  if (!city.layer || !entries) return 0;
  const canon = entries.map((e) => (e.other ? -1 : canonicalLayer(e.rankedAs ?? e.value)));
  if (!canon.includes(INFRA) || !(canon.includes(DOMAIN) || canon.includes(APPLICATION))) {
    undirectedCounts.set(city, 0);
    return 0;
  }
  // A package with its relation columns (in a view) is counted from them, the same arrays its graph would hold,
  // without building the graph for it; else from the graph.
  const n = city.nodeCount;
  const columns = graph === undefined && city.relations && city.relations.start.length === n + 1 ? city.relations : null;
  const g = columns ? { inStart: columns.start, inFrom: columns.from } : graph === undefined ? cityGraph(city) : graph;
  if (!g) return null;
  const canonAt = new Int16Array(n).fill(-1);
  for (let v = 0; v < n; v++) {
    if (city.kind[v] !== NodeKind.Building || city.flags[v]! & Flag.Test) continue;
    const c = classOf(city, "layer", v);
    if (c && !c.entry.other) canonAt[v] = canon[c.index]!;
  }
  let count = 0;
  for (let b = 0; b < n; b++) {
    const cb = canonAt[b]!;
    if (cb < 0) continue;
    for (let i = g.inStart[b]!, end = Math.min(g.inStart[b + 1]!, g.inFrom.length); i < end; i++) {
      const ca = canonAt[g.inFrom[i]!] ?? -1;
      if (ca >= 0 && undirectedCanon(ca, cb)) count++;
    }
  }
  undirectedCounts.set(city, count);
  return count;
}

/** The layer directions a solution can have; `auto` is the default. */
/**
 * What one type relation between two layers of the legend is: a breach, nothing to judge (`null`: it follows the order),
 * left out by a rule (`undirected`, `sameLayer`, `alongReference`), or `unsure`.
 */
export type LayerVerdict = "breach" | "unsure" | "undirected" | "sameLayer" | "alongReference" | null;

/** The rule of "against the layers" for one legend and layer direction: the lens and the preview of a proposal share it. */
export interface LayerRuleOfLegend {
  /** Per entry its canonical layer (`canonicalLayer`), -1 for none and for "other". */
  canon: number[];
  /**
   * `from` depends on `to` (indices into the legend). `alongReference`: the two lie in different projects and the
   * relation runs along the project reference. `unsureHere`: both stand in one namespace and a layer is only derived.
   */
  judge(from: number, to: number, alongReference: boolean, unsureHere: boolean): LayerVerdict;
}

export function layerRuleOf(entries: readonly { value: string; rank?: number; other?: true; rankedAs?: string }[], style: LayerStyle): LayerRuleOfLegend {
  // The canonical layer of each entry as the legend reads it (any case, the synonyms: "Core" is Domain, "Web" is
  // Presentation), so a layer the provider names its own way counts as that layer.
  // A value the provider ranks as one of its layers (`rankedAs`) counts as that layer.
  const canon = entries.map((e) => (e.other ? -1 : canonicalLayer(e.rankedAs ?? e.value)));
  // At equal rank (one project, or projects side by side) the legend falls back on the usual order, which has no
  // direction between Infrastructure and Domain or Application: layered and onion (clean) architectures disagree.
  const undirected = (a: number, b: number) => entries[a]!.rank === entries[b]!.rank && undirectedCanon(canon[a]!, canon[b]!);
  // With a layer direction set, the user's setting decides between those layers instead, at any rank.
  const styled = style !== "auto";
  return {
    canon,
    judge(la, lb, alongReference, unsureHere) {
      // la depends on lb; against when la lies below lb in the legend.
      if (styled && undirectedCanon(canon[la]!, canon[lb]!)) {
        if (!styleBreach(style, canon[la]!)) return null;
      } else if (la <= lb) return null;
      else if (undirected(la, lb)) return "undirected";
      // Two names of one layer ("UI" and "Presentation") have no direction between them.
      if (canon[la]! >= 0 && canon[la] === canon[lb]) return "sameLayer";
      // Between projects the project reference decides: a relation along it follows the architecture the projects
      // declare (a project below in the legend by the mean rank of a layer is no breach); one against it is found
      // as a relation against the flow or a cycle of cities, and counts here as well.
      if (alongReference) return "alongReference";
      // Inside one namespace, two layers of which one is only derived say that the layers are not sure there: no
      // breach, counted apart.
      if (unsureHere) return "unsure";
      return "breach";
    },
  };
}

export const LAYER_STYLES: readonly LayerStyle[] = ["auto", "clean", "classic"];

export function isLayerStyle(value: unknown): value is LayerStyle {
  return typeof value === "string" && (LAYER_STYLES as readonly string[]).includes(value);
}

/**
 * For a relation between Infrastructure and Application or Domain (`undirectedCanon`) whose depending side has the
 * canonical layer `from`: is it against the layer direction? `clean` (onion): Infrastructure is outside, so the inner
 * layers must not depend on it. `classic` (layered): Infrastructure is below, so it must not depend on them. Never
 * for `auto`.
 */
export function styleBreach(style: LayerStyle, from: number): boolean {
  if (style === "clean") return from !== INFRA;
  if (style === "classic") return from === INFRA;
  return false;
}

/** The three strongest pairs (most locations first), in place. */
function strongest(list: CycleEdge[]): CycleEdge[] {
  list.sort((x, y) => y.weight - x.weight || x.from - y.from || x.to - y.to);
  list.length = Math.min(3, list.length);
  return list;
}

const bySize = (a: ArchitectureCycle, b: ArchitectureCycle) => b.members.length - a.members.length || b.weight - a.weight || a.members[0]! - b.members[0]!;

/** Edges inside a component and their weight. */
function internal(g: Csr, members: readonly number[], component: Int32Array): { edges: number; weight: number } {
  const id = component[members[0]!]!;
  let edges = 0;
  let weight = 0;
  for (const v of members) {
    for (let e = g.start[v]!, end = g.start[v + 1]!; e < end; e++) {
      if (component[g.to[e]!] !== id) continue;
      edges++;
      weight += g.weight[e]!;
    }
  }
  return { edges, weight };
}

function distinct(members: readonly number[], cityOf: Int32Array): number {
  const s = new Set<number>();
  for (const v of members) if (cityOf[v]! >= 0) s.add(cityOf[v]!);
  return s.size;
}

interface LevelCut {
  cuts: CycleEdge[];
  cutCount: number;
  cutWeight: number;
  clear: boolean;
}
type CutOverride = (members: number[], cut: LevelCut) => LevelCut;

function levelOf(
  level: CycleLevel,
  n: number,
  lists: number[][],
  g: Csr,
  component: Int32Array,
  cityOf: Int32Array,
  extra?: (members: number[]) => Partial<ArchitectureCycle>,
  override?: CutOverride,
): ArchitectureLevel {
  const out = emptyLevel(level, n);
  for (const members of lists) {
    const c = cutCycle(g, members, component, CUTS_KEPT);
    let cut: LevelCut = { cuts: c.cuts, cutCount: c.cutCount, cutWeight: c.cutWeight, clear: c.cutWeight <= COUNTER_FLOW_LIMIT * c.weight };
    if (override) cut = override(members, cut);
    out.cycles.push({ level, members, relations: c.edges, weight: c.weight, cuts: cut.cuts, cutCount: cut.cutCount, cutWeight: cut.cutWeight, clear: cut.clear, cities: distinct(members, cityOf), ...(extra ? extra(members) : {}) });
    out.members += members.length;
  }
  out.cycles.sort(bySize);
  out.cycles.forEach((c, i) => {
    for (const v of c.members) out.cycleOf[v] = i;
    let band = 0;
    while (band + 1 < CYCLE_SIZE_BANDS.length && c.members.length >= CYCLE_SIZE_BANDS[band + 1]!) band++;
    out.bands[band]!++;
  });
  return out;
}

const fmt = (x: number) => x.toLocaleString("en-US");

/** "2", "3–5", ..., "101 or more": the words of a size band. */
export function cycleBandText(band: number): string {
  const lo = CYCLE_SIZE_BANDS[band]!;
  const hi = band + 1 < CYCLE_SIZE_BANDS.length ? CYCLE_SIZE_BANDS[band + 1]! - 1 : -1;
  return hi < 0 ? `${fmt(lo)} or more` : lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
}

const LEVEL_WORDS: Record<CycleLevel, [string, string]> = { type: ["type", "types"], district: ["district", "districts"], city: ["city", "cities"] };

/** "3 cycles among types (largest 12), 41 types in them". */
export function cycleLevelText(l: ArchitectureLevel): string {
  const [one, many] = LEVEL_WORDS[l.level];
  if (l.cycles.length === 0) return `no cycles among ${many}`;
  return `${fmt(l.cycles.length)} ${l.cycles.length === 1 ? "cycle" : "cycles"} among ${many} (largest ${fmt(l.cycles[0]!.members.length)}), ${fmt(l.members)} ${l.members === 1 ? one : many} in them`;
}

/** The sentence of the filter bar and of `show`: "3 cycles of types, 1 of cities; 14 relations against the layers". */
export function architectureSummaryText(r: ArchitectureResult): string {
  if (!r.available) return "relations not known in this package";
  const parts: string[] = [];
  const cyc = (l: ArchitectureLevel, word: string) => `${fmt(l.cycles.length)} ${l.cycles.length === 1 ? "cycle" : "cycles"} of ${word}`;
  parts.push([cyc(r.types, "types"), `${fmt(r.districts.cycles.length)} of districts`, `${fmt(r.cities.cycles.length)} of cities`].join(", "));
  const against: string[] = [];
  if (r.hasLayers) against.push(`${fmt(r.layerTotals.relations)} ${r.layerTotals.relations === 1 ? "relation" : "relations"} against the layers`);
  against.push(`${fmt(r.cityAgainst.length)} between cities against the flow`);
  return `${parts.join("")}; ${against.join(", ")}`;
}

/** Plain list rows of the lens: cycles of all levels, largest first within a level, types first. */
export function architectureRows(r: ArchitectureResult): ArchitectureCycle[] {
  return [...r.types.cycles, ...r.districts.cycles, ...r.cities.cycles, ...r.viaTests];
}
