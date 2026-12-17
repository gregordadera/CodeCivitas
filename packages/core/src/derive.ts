/**
 * Step 2 of the pipeline: everything the layout, the lenses and the arc queries need, derived once
 * per model.
 *
 * - Hierarchy: regions, cities and the namespace tree (`hierarchy.ts`).
 * - Edges: incoming adjacency per type, plus edges aggregated per level (district, city) and per project pair.
 * - Dependency rank of the projects (`dependencyRank` in `graph.ts`).
 * - Centrality of the types and the landmarks picked from it.
 * - Size class per type and the height cap.
 *
 * ## Centrality metric
 *
 * Centrality is **weighted PageRank on the dependency graph** (damping 0.85, 30 iterations). An edge "A depends
 * on B" passes score from A to B, so a type scores high when many types depend on it, and more so when those
 * types are themselves depended upon. Why this metric:
 *
 * - It answers the question a landmark is for: "what does everything here rest on?" Plain fan-in would rank a
 *   helper used by 200 leaf classes above the interface the whole domain is built around.
 * - It is cheap and scales linearly (30 passes over the edges; betweenness would be quadratic).
 * - It is reproducible: fixed iteration count, fixed summation order, no random sampling.
 *
 * Each (from, to, kind) edge weighs √locations, so a type that is referenced 400 times from one place does
 * not outweigh forty separate dependants. Test projects are left out entirely: tests depend on everything and
 * would otherwise vote for whatever is tested most.
 *
 * Landmarks are the top `LANDMARK_SHARE` of the eligible types (not test, not generated, not nested, at least
 * one dependant), at least `LANDMARK_MIN` and at most `LANDMARK_MAX` per land.
 */

import { dependencyRank, pageRank, type Flow } from "./graph.js";
import { buildHierarchy, type Hierarchy } from "./hierarchy.js";
import { ProjectFlag, TypeFlag, type NormalizedModel } from "./normalize.js";
import { ceilTwoDigits, compareLabels, compareStrings } from "./text.js";

export const LANDMARK_SHARE = 0.015;
export const LANDMARK_MIN = 3;
export const LANDMARK_MAX = 30;

/**
 * Six footprint classes on a square-root scale of the member count: class k starts at about
 * (1.6 k)² members. A class that grows by three methods rarely changes its class.
 */
export const SIZE_CLASS_MIN_MEMBERS = [0, 3, 11, 24, 41, 64] as const;
export const SIZE_CLASSES = SIZE_CLASS_MIN_MEMBERS.length;

/** Heights are capped at this percentile of the lines of code. */
export const HEIGHT_CAP_PERCENTILE = 0.98;

export function sizeClassOf(members: number): number {
  let k = 0;
  while (k + 1 < SIZE_CLASSES && members >= SIZE_CLASS_MIN_MEMBERS[k + 1]!) k++;
  return k;
}

/** Edges aggregated per (from, to, kind), sorted by that key. `from` and `to` are hierarchy group numbers. */
export interface AggregatedEdges {
  count: number;
  from: Uint32Array;
  to: Uint32Array;
  /** Index into `EDGE_KINDS`. */
  kind: Uint8Array;
  /** Sum of code locations. */
  locations: Uint32Array;
  /** Number of underlying type edges. */
  edges: Uint32Array;
  /** 1 if every underlying type edge is uncertain. */
  uncertain: Uint8Array;
}

/** Dependency between two projects, all kinds summed. */
export interface ProjectEdge {
  /** Project rows. */
  from: number;
  to: number;
  locations: number;
  edges: number;
  /** `against` = runs against the stream (from lower to higher rank), `cycle` = inside a merged cycle. */
  flow: Flow;
}

export interface Derived {
  model: NormalizedModel;
  hierarchy: Hierarchy;
  /** Incoming edges of type i are `inEdge[inStart[i] .. inStart[i + 1])`, as rows of `model.edges`. */
  inStart: Uint32Array;
  inEdge: Uint32Array;
  /** Edges between districts (the district that directly holds the type). Edges inside a district are left out. */
  districtEdges: AggregatedEdges;
  /** Edges between cities. */
  cityEdges: AggregatedEdges;
  projectEdges: ProjectEdge[];
  /** Per project: 0 = depends on nothing. Cities are laid out south to north by this rank. */
  projectRank: Int32Array;
  /** Per project: number of the genuine cycle it belongs to, -1 for none. */
  projectCycle: Int32Array;
  maxRank: number;
  /** PageRank score per type, see the module comment. Sums to 1 over the non-test types. */
  centrality: Float64Array;
  /** Type rows of the landmarks, most central first. */
  landmarks: Uint32Array;
  isLandmark: Uint8Array;
  /** 0..5 per type. */
  sizeClass: Uint8Array;
  /** Lines of code at which building heights are capped (98th percentile, rounded up to two digits). */
  locCap: number;
  /**
   * Only in the copy a folding layout works on (`foldedView` in `layout/layout.ts`): per type row the row of the
   * building it is folded into, -1 for a building of its own. `hierarchy.types` of that copy leaves the folded types
   * out; everything else stays as derived.
   */
  folded?: Int32Array;
}

export function deriveModel(model: NormalizedModel): Derived {
  const hierarchy = buildHierarchy(model);
  const { types, edges, projects, strings } = model;
  const tc = types.count;
  const ec = edges.count;

  // --- incoming adjacency, sources in display order (keeps PageRank independent of the model's row order) ---
  const inStart = new Uint32Array(tc + 1);
  for (let e = 0; e < ec; e++) inStart[edges.to[e]! + 1]!++;
  for (let t = 0; t < tc; t++) inStart[t + 1]! += inStart[t]!;
  const inEdge = new Uint32Array(ec);
  const cursor = inStart.slice(0, tc);
  for (let i = 0; i < tc; i++) {
    const source = hierarchy.typeOrder[i]!;
    for (let e = edges.outStart[source]!, end = edges.outStart[source + 1]!; e < end; e++) inEdge[cursor[edges.to[e]!]!++] = e;
  }

  // --- edges per level ---------------------------------------------------------------------------
  const districtEdges = aggregate(ec, hierarchy.count, (e) => hierarchy.typeGroup[edges.from[e]!]!, (e) => hierarchy.typeGroup[edges.to[e]!]!, edges.kind, edges.locations, null, edges.uncertain);
  const cityOf = new Int32Array(hierarchy.count);
  for (let g = 0; g < hierarchy.count; g++) cityOf[g] = hierarchy.project[g]! >= 0 ? hierarchy.projectGroup[hierarchy.project[g]!]! : -1;
  const cityEdges = aggregate(districtEdges.count, hierarchy.count, (e) => cityOf[districtEdges.from[e]!]!, (e) => cityOf[districtEdges.to[e]!]!, districtEdges.kind, districtEdges.locations, districtEdges.edges, districtEdges.uncertain);

  // --- projects: edges and rank --------------------------------------------------------------------
  const projectEdges: ProjectEdge[] = [];
  for (let e = 0; e < cityEdges.count; e++) {
    const from = hierarchy.project[cityEdges.from[e]!]!;
    const to = hierarchy.project[cityEdges.to[e]!]!;
    const last = projectEdges[projectEdges.length - 1];
    if (last && last.from === from && last.to === to) {
      last.locations += cityEdges.locations[e]!;
      last.edges += cityEdges.edges[e]!;
    } else projectEdges.push({ from, to, locations: cityEdges.locations[e]!, edges: cityEdges.edges[e]!, flow: "down" });
  }
  const projectName = (p: number) => strings[projects.name[p]!]!;
  const lower = Array.from({ length: projects.count }, (_, p) => projectName(p).toLowerCase());
  const projectOrder = Array.from({ length: projects.count }, (_, p) => p).sort(
    (a, b) => compareLabels(lower[a]!, projectName(a), lower[b]!, projectName(b)) || compareStrings(strings[projects.id[a]!]!, strings[projects.id[b]!]!),
  );
  const ranked = dependencyRank(projects.count, projectEdges.map((e) => ({ from: e.from, to: e.to, weight: e.locations })), projectOrder);
  projectEdges.forEach((e, i) => (e.flow = ranked.flow[i]!));

  // --- centrality and landmarks ----------------------------------------------------------------------
  const eligible = new Uint8Array(tc);
  for (let t = 0; t < tc; t++) eligible[t] = projects.flags[types.project[t]!]! & ProjectFlag.Test ? 0 : 1;
  const inSource = new Uint32Array(ec);
  const inWeight = new Float64Array(ec);
  const outWeight = new Float64Array(tc);
  const rankStart = new Uint32Array(tc + 1);
  let k = 0;
  for (let t = 0; t < tc; t++) {
    rankStart[t] = k;
    if (!eligible[t]) continue;
    for (let i = inStart[t]!, end = inStart[t + 1]!; i < end; i++) {
      const e = inEdge[i]!;
      const source = edges.from[e]!;
      if (!eligible[source]) continue;
      inSource[k] = source;
      inWeight[k] = Math.sqrt(edges.locations[e]!);
      k++;
    }
  }
  rankStart[tc] = k;
  // Sum the outgoing weights in display order as well.
  for (let i = 0; i < tc; i++) {
    const source = hierarchy.typeOrder[i]!;
    if (!eligible[source]) continue;
    let sum = 0;
    for (let e = edges.outStart[source]!, end = edges.outStart[source + 1]!; e < end; e++) {
      if (eligible[edges.to[e]!]) sum += Math.sqrt(edges.locations[e]!);
    }
    outWeight[source] = sum;
  }
  const centrality = pageRank(tc, rankStart, inSource, inWeight, outWeight, eligible, hierarchy.typeOrder);

  const candidates: number[] = [];
  for (let i = 0; i < tc; i++) {
    const t = hierarchy.typeOrder[i]!;
    if (!eligible[t] || types.flags[t]! & TypeFlag.Generated || types.outer[t]! >= 0) continue;
    if (rankStart[t + 1]! > rankStart[t]!) candidates.push(t);
  }
  const eligibleCount = eligible.reduce((s, v) => s + v, 0);
  const wanted = Math.min(candidates.length, Math.max(LANDMARK_MIN, Math.min(LANDMARK_MAX, Math.round(eligibleCount * LANDMARK_SHARE))));
  candidates.sort((a, b) => centrality[b]! - centrality[a]! || compareStrings(strings[types.id[a]!]!, strings[types.id[b]!]!));
  const landmarks = Uint32Array.from(candidates.slice(0, wanted));
  const isLandmark = new Uint8Array(tc);
  for (const t of landmarks) isLandmark[t] = 1;

  // --- sizes and height cap --------------------------------------------------------------------------
  const sizeClass = new Uint8Array(tc);
  for (let t = 0; t < tc; t++) sizeClass[t] = sizeClassOf(types.members[t]!);
  let counted = 0;
  for (let t = 0; t < tc; t++) if (!(types.flags[t]! & TypeFlag.Generated)) counted++;
  const useAll = counted === 0;
  const locs = new Uint32Array(useAll ? tc : counted);
  for (let t = 0, i = 0; t < tc; t++) if (useAll || !(types.flags[t]! & TypeFlag.Generated)) locs[i++] = types.loc[t]!;
  locs.sort();
  const locCap = Math.max(1, ceilTwoDigits(locs.length > 0 ? locs[Math.floor((locs.length - 1) * HEIGHT_CAP_PERCENTILE)]! : 1));

  return {
    model,
    hierarchy,
    inStart,
    inEdge,
    districtEdges,
    cityEdges,
    projectEdges,
    projectRank: ranked.rank,
    projectCycle: ranked.cycle,
    maxRank: ranked.maxRank,
    centrality,
    landmarks,
    isLandmark,
    sizeClass,
    locCap,
  };
}

/**
 * Groups `count` input edges by (from, to, kind) of the next level; edges that stay inside one group are dropped. The
 * result is sorted by that key. Two counting sorts (by to and kind, then stably by from) put equal keys next to each
 * other; their sums are whole numbers, so the order in which they are added does not matter.
 */
function aggregate(
  count: number,
  groups: number,
  fromOf: (e: number) => number,
  toOf: (e: number) => number,
  kind: Uint8Array,
  locations: Uint32Array,
  edgeCounts: Uint32Array | null,
  uncertain: Uint8Array,
): AggregatedEdges {
  const from = new Int32Array(count);
  /** to · 8 + kind */
  const rest = new Int32Array(count);
  const row = new Int32Array(count);
  let m = 0;
  for (let e = 0; e < count; e++) {
    const f = fromOf(e);
    const t = toOf(e);
    if (f === t || f < 0 || t < 0) continue;
    from[m] = f;
    rest[m] = t * 8 + kind[e]!;
    row[m] = e;
    m++;
  }
  const byRest = countingOrder(m, groups * 8, rest, null);
  const order = countingOrder(m, groups, from, byRest);
  let n = 0;
  for (let k = 0; k < m; k++) {
    const i = order[k]!;
    if (k === 0 || from[i] !== from[order[k - 1]!] || rest[i] !== rest[order[k - 1]!]) n++;
  }
  const out: AggregatedEdges = {
    count: n,
    from: new Uint32Array(n),
    to: new Uint32Array(n),
    kind: new Uint8Array(n),
    locations: new Uint32Array(n),
    edges: new Uint32Array(n),
    uncertain: new Uint8Array(n),
  };
  let slot = -1;
  let sumLocations = 0;
  let sumEdges = 0;
  for (let k = 0; k < m; k++) {
    const i = order[k]!;
    if (k === 0 || from[i] !== from[order[k - 1]!] || rest[i] !== rest[order[k - 1]!]) {
      if (slot >= 0) {
        out.locations[slot] = sumLocations;
        out.edges[slot] = sumEdges;
      }
      slot++;
      out.from[slot] = from[i]!;
      out.to[slot] = rest[i]! >> 3;
      out.kind[slot] = rest[i]! & 7;
      out.uncertain[slot] = 1;
      sumLocations = 0;
      sumEdges = 0;
    }
    const e = row[i]!;
    sumLocations += locations[e]!;
    sumEdges += edgeCounts ? edgeCounts[e]! : 1;
    out.uncertain[slot]! &= uncertain[e]!;
  }
  if (slot >= 0) {
    out.locations[slot] = sumLocations;
    out.edges[slot] = sumEdges;
  }
  return out;
}

/** The items `0 .. n` (or `within`, in its order) stably sorted by `key`, whole numbers in `[0, keys)`. */
function countingOrder(n: number, keys: number, key: Int32Array, within: Int32Array | null): Int32Array {
  const start = new Int32Array(keys + 1);
  for (let i = 0; i < n; i++) start[key[i]! + 1]!++;
  for (let k = 0; k < keys; k++) start[k + 1]! += start[k]!;
  const out = new Int32Array(n);
  for (let k = 0; k < n; k++) {
    const i = within ? within[k]! : k;
    out[start[key[i]!]!++] = i;
  }
  return out;
}
