/**
 * The type relations of a city package, for the lenses Impact and Architecture. The package itself carries no
 * edges (`city.ts`), so the relations are read once from the derived model the package was built from and kept beside
 * the package, in its node numbers: `buildCity` hands the derived model over through `attachLensData`
 * (`rememberDerived`), and `cityGraph(city)` builds the graph on the first question and keeps it for that package.
 * The server asks with the package alone, the same way it asks the other lenses; a package decoded elsewhere (a view)
 * builds the same graph from the relations it carries (`CityPackage.relations`, `lens-relations.ts`), and without
 * them the lenses say that the relations are not known.
 *
 * Also here: strongly connected components over a CSR graph (Tarjan, iterative, linear) and a cut of a cycle with a
 * small weight (the greedy order of Eades, Lin and Smyth, with a heap, so it stays fast for a ring of thousands of
 * types), shared by the levels type, district and project.
 */

import { Flag, FOLDED_STRIDE, NodeKind, type CityPackage } from "./city.js";
import type { Derived } from "./derive.js";
import type { Flow } from "./graph.js";
import { EDGE_KINDS, type KnownEdgeKind } from "./model.js";
import { cityGraphFromColumns, sortRelationRows } from "./lens-relations.js";

/** Bits of a relation in `CityGraph.inBits` above the kind (index into `EDGE_KINDS`, the low three bits). */
export const RelationBit = {
  /** Reflection, a dynamic call, an injection that could not be resolved (`Edge.uncertain`). */
  Uncertain: 1 << 3,
} as const;
const KIND_MASK = 7;

/** A relation between two projects (cities), all kinds summed, with its direction in the dependency rank. */
export interface CityRelation {
  /** City nodes: `from` depends on `to`. */
  from: number;
  to: number;
  locations: number;
  edges: number;
  /** `down` follows the rank, `against` runs from a lower to a higher rank, `cycle` lies inside a genuine cycle. */
  flow: Flow;
}

export interface CityGraph {
  nodeCount: number;
  /**
   * Incoming type relations per node, as CSR over the nodes of the package: the types that depend on building `i` are
   * `inFrom[inStart[i] .. inStart[i + 1])`. One entry per relation of the model (from, to, kind); a type's relations
   * to itself are left out. Nodes that are not buildings have none.
   */
  inStart: Uint32Array;
  inFrom: Uint32Array;
  /** Per relation: the kind (index into `EDGE_KINDS`) in the low three bits, `RelationBit` above. */
  inBits: Uint8Array;
  /** Per relation: code locations. */
  inLocations: Uint32Array;
  /** Relations in all. */
  relations: number;
  /** Per node: the building of the outermost type for a nested building, the building itself otherwise; -1 for other nodes. */
  outermost: Int32Array;
  /** Per node: the city (project) a building or district lies in; -1 above the cities. */
  cityOf: Int32Array;
  /** Per building: the district (or city) that holds it directly; -1 for other nodes. */
  holderOf: Int32Array;
  /** Relations between cities with their direction in the dependency rank (`deriveModel`), as the crossings carry it. */
  cities: CityRelation[];
  /** Per node: the dependency rank of a city (0 = depends on nothing), -1 for other nodes. */
  cityRank: Int32Array;
  /** Per node: the number of the genuine cycle a city is merged into (`Derived.projectCycle`), -1 for none. */
  cityCycle: Int32Array;
  /** Node per ID of the package. */
  nodeOfId: Map<string, number>;
}

export const kindOfBits = (bits: number): KnownEdgeKind => EDGE_KINDS[bits & KIND_MASK]!;
export const isUncertainBits = (bits: number): boolean => (bits & RelationBit.Uncertain) !== 0;

/** Bit mask over `EDGE_KINDS` for a choice of kinds; none or empty means all. */
export function kindMask(kinds: readonly KnownEdgeKind[] | null | undefined): number {
  if (!kinds || kinds.length === 0) return (1 << EDGE_KINDS.length) - 1;
  let mask = 0;
  for (const k of kinds) {
    const i = EDGE_KINDS.indexOf(k);
    if (i >= 0) mask |= 1 << i;
  }
  return mask;
}

const derivedOf = new WeakMap<CityPackage, Derived>();
const graphs = new WeakMap<CityPackage, CityGraph>();

/** Keeps the derived model a package was built from, so the lenses can read its relations later (`buildCity`). */
export function rememberDerived(city: CityPackage, derived: Derived): void {
  if (city.stage === "full") derivedOf.set(city, derived);
}

/** The relations of a package, built on the first call and kept; null for building land or a package without them. */
export function cityGraph(city: CityPackage | null): CityGraph | null {
  if (!city || city.stage !== "full") return null;
  const known = graphs.get(city);
  if (known) return known;
  // A package without its derived model (decoded in a view) carries the relations itself (`lens-relations.ts`).
  const derived = derivedOf.get(city);
  const graph = derived ? cityGraphFrom(city, derived) : cityGraphFromColumns(city);
  if (!graph) return null;
  graphs.set(city, graph);
  return graph;
}

/**
 * Rows of one target with the same source and kind as one row (`cityGraphFrom` of a folding city), in place of `start`;
 * null when there are none. Keeps the order of `sortRelationRows`.
 */
function mergeRelationRows(start: Uint32Array, from: Uint32Array, bits: Uint8Array, locations: Uint32Array): { from: Uint32Array; bits: Uint8Array; locations: Uint32Array } | null {
  const n = start.length - 1;
  const outFrom: number[] = [];
  const outBits: number[] = [];
  const outLocations: number[] = [];
  let changed = false;
  const slot = new Map<number, number>();
  for (let v = 0; v < n; v++) {
    const s = start[v]!;
    const e = start[v + 1]!;
    start[v] = outFrom.length;
    slot.clear();
    for (let k = s; k < e; k++) {
      const key = from[k]! * 8 + (bits[k]! & KIND_MASK);
      const at = slot.get(key);
      if (at === undefined) {
        slot.set(key, outFrom.length);
        outFrom.push(from[k]!);
        outBits.push(bits[k]!);
        outLocations.push(locations[k]!);
        continue;
      }
      changed = true;
      outLocations[at] = outLocations[at]! + locations[k]!;
      if (!(bits[k]! & RelationBit.Uncertain)) outBits[at] = outBits[at]! & ~RelationBit.Uncertain;
    }
  }
  start[n] = outFrom.length;
  if (!changed) return null;
  const merged = { from: Uint32Array.from(outFrom), bits: Uint8Array.from(outBits), locations: Uint32Array.from(outLocations) };
  sortRelationRows(start, merged.from, merged.bits, merged.locations);
  return merged;
}

/** The graph of a package from the derived model it was built from. */
export function cityGraphFrom(city: CityPackage, derived: Derived): CityGraph {
  const n = city.nodeCount;
  const { model, hierarchy: h } = derived;
  const { types, edges, strings } = model;
  const nodeOfId = new Map<string, number>();
  for (let i = 0; i < n; i++) nodeOfId.set(city.strings[city.idRef[i]!]!, i);
  const nodeOfType = new Int32Array(types.count).fill(-1);
  for (let t = 0; t < types.count; t++) {
    const node = nodeOfId.get(strings[types.id[t]!]!);
    if (node !== undefined && city.kind[node] === NodeKind.Building) nodeOfType[t] = node;
  }
  // A folded type (`CityPackage.folded`) is its host: its relations are the host's, those to the host itself fall away.
  const folded = new Uint8Array(city.folded ? types.count : 0);
  if (city.folded) {
    for (let k = 0; k + FOLDED_STRIDE <= city.folded.length; k += FOLDED_STRIDE) {
      const t = model.typeIndex.get(city.strings[city.folded[k]!]!);
      const host = city.folded[k + 3]!;
      if (t === undefined || nodeOfType[t]! >= 0 || host >= n || city.kind[host] !== NodeKind.Building) continue;
      nodeOfType[t] = host;
      folded[t] = 1;
    }
  }

  // Incoming relations per node.
  const inStart = new Uint32Array(n + 1);
  for (let e = 0; e < edges.count; e++) {
    const a = nodeOfType[edges.from[e]!]!;
    const b = nodeOfType[edges.to[e]!]!;
    if (a < 0 || b < 0 || a === b) continue;
    inStart[b + 1]!++;
  }
  for (let i = 0; i < n; i++) inStart[i + 1]! += inStart[i]!;
  let m = inStart[n]!;
  let inFrom: Uint32Array = new Uint32Array(m);
  let inBits: Uint8Array = new Uint8Array(m);
  let inLocations: Uint32Array = new Uint32Array(m);
  const cursor = inStart.slice(0, n);
  for (let e = 0; e < edges.count; e++) {
    const a = nodeOfType[edges.from[e]!]!;
    const b = nodeOfType[edges.to[e]!]!;
    if (a < 0 || b < 0 || a === b) continue;
    const k = cursor[b]!++;
    inFrom[k] = a;
    inBits[k] = (edges.kind[e]! & KIND_MASK) | (edges.uncertain[e] ? RelationBit.Uncertain : 0);
    inLocations[k] = edges.locations[e]!;
  }
  // The same order for every row order of the model: the package carries it, and ties in the cuts follow it.
  sortRelationRows(inStart, inFrom, inBits, inLocations);
  // Folded types make rows of the same pair and kind (two interfaces of one file, used from one class): one row each,
  // with the code locations added up, uncertain only when all were.
  if (city.folded) {
    const merged = mergeRelationRows(inStart, inFrom, inBits, inLocations);
    if (merged) ({ from: inFrom, bits: inBits, locations: inLocations } = merged);
    m = inStart[n]!;
  }

  // Outermost type of a nested one.
  const outermost = new Int32Array(n).fill(-1);
  for (let t = 0; t < types.count; t++) {
    const node = nodeOfType[t]!;
    if (node < 0 || folded[t]) continue;
    let top = t;
    for (let guard = 0; types.outer[top]! >= 0 && guard < 64; guard++) top = types.outer[top]!;
    outermost[node] = nodeOfType[top]! >= 0 ? nodeOfType[top]! : node;
  }

  // City and holder of every node, in one pass over the pre-order.
  const cityOf = new Int32Array(n).fill(-1);
  const holderOf = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const k = city.kind[i]!;
    const p = city.parent[i]!;
    if (k === NodeKind.City) cityOf[i] = i;
    else if (p >= 0 && (k === NodeKind.District || k === NodeKind.Building)) cityOf[i] = cityOf[p]!;
    if (k === NodeKind.Building) {
      let q = p;
      while (q >= 0 && city.kind[q] === NodeKind.Building) q = city.parent[q]!;
      holderOf[i] = q;
    }
  }

  // Relations between cities, as the rank of `deriveModel` judged them.
  const cityNodeOfProject = new Int32Array(model.projects.count).fill(-1);
  for (let p = 0; p < model.projects.count; p++) {
    const g = h.projectGroup[p]!;
    const node = g >= 0 ? nodeOfId.get(h.id[g]!) : undefined;
    if (node !== undefined) cityNodeOfProject[p] = node;
  }
  const cities: CityRelation[] = [];
  for (const e of derived.projectEdges) {
    const from = cityNodeOfProject[e.from]!;
    const to = cityNodeOfProject[e.to]!;
    if (from < 0 || to < 0 || from === to) continue;
    cities.push({ from, to, locations: e.locations, edges: e.edges, flow: e.flow });
  }
  const cityRank = new Int32Array(n).fill(-1);
  const cityCycle = new Int32Array(n).fill(-1);
  for (let p = 0; p < model.projects.count; p++) {
    const node = cityNodeOfProject[p]!;
    if (node < 0) continue;
    cityRank[node] = derived.projectRank[p]!;
    cityCycle[node] = derived.projectCycle[p]!;
  }
  return { nodeCount: n, inStart, inFrom, inBits, inLocations, relations: m, outermost, cityOf, holderOf, cities, cityRank, cityCycle, nodeOfId };
}

/** A building in a test project, or generated code: counted apart by both lenses. */
export const isTestNode = (city: CityPackage, node: number): boolean => (city.flags[node]! & Flag.Test) !== 0;
export const isGeneratedNode = (city: CityPackage, node: number): boolean => (city.flags[node]! & Flag.Generated) !== 0;

// ---------------------------------------------------------------------------------------------
// Strongly connected components and cuts, over plain CSR graphs.

/** A directed graph as CSR: the targets of node v are `to[start[v] .. start[v + 1])`, with a weight each. */
export interface Csr {
  n: number;
  start: Uint32Array;
  to: Uint32Array;
  weight: Uint32Array;
}

/** Builds a CSR graph from (from, to, weight) triples; parallel edges are summed, self edges dropped. */
export function csrOf(n: number, from: ArrayLike<number>, to: ArrayLike<number>, weight: ArrayLike<number>, count = from.length): Csr {
  // Counting sort by source, then parallel edges merged per row with a marker per target: linear, no map.
  const rowStart = new Uint32Array(n + 1);
  for (let i = 0; i < count; i++) if (from[i] !== to[i]) rowStart[from[i]! + 1]!++;
  for (let v = 0; v < n; v++) rowStart[v + 1]! += rowStart[v]!;
  const rowTo = new Uint32Array(rowStart[n]!);
  const rowWeight = new Uint32Array(rowStart[n]!);
  const cursor = rowStart.slice(0, n);
  for (let i = 0; i < count; i++) {
    const a = from[i]!;
    if (a === to[i]) continue;
    const k = cursor[a]!++;
    rowTo[k] = to[i]!;
    rowWeight[k] = weight[i]!;
  }
  // Merged in place: row v is compacted into the front of its own range.
  const start = new Uint32Array(n + 1);
  const slot = new Int32Array(n).fill(-1);
  let k = 0;
  for (let v = 0; v < n; v++) {
    start[v] = k;
    const first = k;
    for (let i = rowStart[v]!; i < rowStart[v + 1]!; i++) {
      const w = rowTo[i]!;
      const s = slot[w]!;
      if (s >= first) rowWeight[s] = Math.min(0xffffffff, rowWeight[s]! + rowWeight[i]!);
      else {
        slot[w] = k;
        rowWeight[k] = rowWeight[i]!;
        rowTo[k++] = w;
      }
    }
  }
  start[n] = k;
  return { n, start, to: rowTo.subarray(0, k), weight: rowWeight.subarray(0, k) };
}

/**
 * Strongly connected components (Tarjan, iterative). `active` limits the graph to some nodes (edges to others are
 * ignored). Returns a component number per node (-1 for inactive nodes) and the number of components.
 */
export function stronglyConnected(g: Csr, active?: Uint8Array): { component: Int32Array; count: number } {
  const { n, start, to } = g;
  const component = new Int32Array(n).fill(-1);
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack = new Int32Array(n);
  const callNode = new Int32Array(n);
  const callEdge = new Uint32Array(n);
  let sp = 0;
  let counter = 0;
  let count = 0;
  for (let s = 0; s < n; s++) {
    if (index[s]! >= 0 || (active && !active[s])) continue;
    let depth = 0;
    callNode[depth] = s;
    callEdge[depth++] = start[s]!;
    index[s] = low[s] = counter++;
    stack[sp++] = s;
    onStack[s] = 1;
    while (depth > 0) {
      const v = callNode[depth - 1]!;
      const e = callEdge[depth - 1]!;
      if (e < start[v + 1]!) {
        callEdge[depth - 1] = e + 1;
        const w = to[e]!;
        if (active && !active[w]) continue;
        if (index[w]! < 0) {
          index[w] = low[w] = counter++;
          stack[sp++] = w;
          onStack[w] = 1;
          callNode[depth] = w;
          callEdge[depth++] = start[w]!;
        } else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
        continue;
      }
      if (low[v] === index[v]) {
        let w: number;
        do {
          w = stack[--sp]!;
          onStack[w] = 0;
          component[w] = count;
        } while (w !== v);
        count++;
      }
      depth--;
      if (depth > 0) {
        const u = callNode[depth - 1]!;
        low[u] = Math.min(low[u]!, low[v]!);
      }
    }
  }
  return { component, count };
}

/** Nodes of every component with two or more, each list in node order, the lists by their first node. */
export function componentLists(component: Int32Array, count: number): number[][] {
  const lists: (number[] | undefined)[] = new Array(count);
  for (let v = 0; v < component.length; v++) {
    const c = component[v]!;
    if (c < 0) continue;
    const list = lists[c];
    if (list) list.push(v);
    else lists[c] = [v];
  }
  return lists.filter((l): l is number[] => !!l && l.length >= 2).sort((a, b) => a[0]! - b[0]!);
}

/** An edge of a cycle: `from` depends on `to`. */
export interface CycleEdge {
  from: number;
  to: number;
  weight: number;
}


export interface CycleCut {
  /** Edges inside the component, and their summed weight. */
  edges: number;
  weight: number;
  /** The weakest edges against a good linear order (at most `keep`), weakest first. */
  cuts: CycleEdge[];
  /** All edges against that order: removing them leaves no cycle. */
  cutCount: number;
  cutWeight: number;
}

/** Local numbers of the members of the component in `cutCycle`, reused between calls (only members are read). */
let scratch = new Int32Array(0);

/**
 * A cut of one strongly connected component with a small weight: the nodes get a linear order with the greedy
 * heuristic of Eades, Lin and Smyth (nodes nobody depends on first, nodes that depend on nothing last, else the node
 * with the largest surplus of outgoing over incoming weight), and the edges that point back against that order are
 * the cut. Exact minimum cuts are NP-hard; this one is linear up to a logarithm and usually close. `keep` limits the
 * edges returned (the weakest); the counts are always over all of them.
 */
export function cutCycle(g: Csr, members: readonly number[], component: Int32Array, keep = Infinity): CycleCut {
  const k = members.length;
  const id = component[members[0]!]!;
  if (scratch.length < g.n) scratch = new Int32Array(g.n);
  const local = scratch;
  members.forEach((v, i) => (local[v] = i));
  // Edges inside the component, local numbering.
  let m = 0;
  for (const v of members) for (let e = g.start[v]!, end = g.start[v + 1]!; e < end; e++) if (component[g.to[e]!] === id) m++;
  const ef = new Uint32Array(m);
  const et = new Uint32Array(m);
  const ew = new Float64Array(m);
  {
    let i = 0;
    members.forEach((v, lv) => {
      for (let e = g.start[v]!, end = g.start[v + 1]!; e < end; e++) {
        const w = g.to[e]!;
        if (component[w] !== id) continue;
        ef[i] = lv;
        et[i] = local[w]!;
        ew[i++] = g.weight[e]!;
      }
    });
  }
  const outW = new Float64Array(k);
  const inW = new Float64Array(k);
  const outStart = new Uint32Array(k + 1);
  const inStart = new Uint32Array(k + 1);
  for (let e = 0; e < m; e++) {
    outW[ef[e]!]! += ew[e]!;
    inW[et[e]!]! += ew[e]!;
    outStart[ef[e]! + 1]!++;
    inStart[et[e]! + 1]!++;
  }
  for (let i = 0; i < k; i++) {
    outStart[i + 1]! += outStart[i]!;
    inStart[i + 1]! += inStart[i]!;
  }
  const outEdges = new Uint32Array(m);
  const inEdges = new Uint32Array(m);
  {
    const oc = outStart.slice(0, k);
    const ic = inStart.slice(0, k);
    for (let e = 0; e < m; e++) {
      outEdges[oc[ef[e]!]!++] = e;
      inEdges[ic[et[e]!]!++] = e;
    }
  }
  const removed = new Uint8Array(k);
  const position = new Int32Array(k);
  let front = 0;
  let back = k - 1;

  // Max-heap of (surplus, node) with lazy entries in typed arrays: at most one entry per node and per edge end.
  let cap = Math.max(16, k + (m >> 1));
  let hk = new Float64Array(cap);
  let hv = new Int32Array(cap);
  let size = 0;
  const above = (i: number, j: number) => hk[i]! > hk[j]! || (hk[i] === hk[j] && hv[i]! < hv[j]!);
  const swap = (i: number, j: number) => {
    const s = hk[i]!;
    hk[i] = hk[j]!;
    hk[j] = s;
    const v = hv[i]!;
    hv[i] = hv[j]!;
    hv[j] = v;
  };
  const push = (s: number, v: number) => {
    if (size === cap) {
      cap *= 2;
      const nk = new Float64Array(cap);
      nk.set(hk);
      hk = nk;
      const nv = new Int32Array(cap);
      nv.set(hv);
      hv = nv;
    }
    hk[size] = s;
    hv[size] = v;
    let i = size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (above(p, i)) break;
      swap(p, i);
      i = p;
    }
  };
  const popInto = (): number => {
    // Returns the node of the top entry whose surplus is still current, or -1; stale entries are dropped.
    while (size > 0) {
      const s = hk[0]!;
      const v = hv[0]!;
      size--;
      if (size > 0) {
        hk[0] = hk[size]!;
        hv[0] = hv[size]!;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let b = i;
          if (l < size && above(l, b)) b = l;
          if (r < size && above(r, b)) b = r;
          if (b === i) break;
          swap(b, i);
          i = b;
        }
      }
      if (removed[v] || outW[v] === 0 || inW[v] === 0) continue;
      const current = outW[v]! - inW[v]!;
      if (s === current) return v;
      // A surplus that went down keeps its old entry until it comes up; then it goes back with the current value.
      if (s > current) push(current, v);
    }
    return -1;
  };
  const sinks: number[] = [];
  const sources: number[] = [];
  const touch = (v: number) => {
    if (outW[v] === 0) sinks.push(v);
    else if (inW[v] === 0) sources.push(v);
    else push(outW[v]! - inW[v]!, v);
  };
  for (let v = 0; v < k; v++) touch(v);
  const remove = (v: number) => {
    removed[v] = 1;
    for (let i = outStart[v]!; i < outStart[v + 1]!; i++) {
      const e = outEdges[i]!;
      const w = et[e]!;
      if (removed[w]) continue;
      inW[w]! -= ew[e]!;
      touch(w);
    }
    for (let i = inStart[v]!; i < inStart[v + 1]!; i++) {
      const e = inEdges[i]!;
      const w = ef[e]!;
      if (removed[w]) continue;
      outW[w]! -= ew[e]!;
      // The surplus of w went down: its entry stays (popInto corrects it), unless w depends on nothing now.
      if (outW[w] === 0) sinks.push(w);
    }
  };
  let scan = 0;
  for (let placed = 0; placed < k; placed++) {
    let v = -1;
    while (sinks.length > 0) {
      const s = sinks.pop()!;
      if (!removed[s]) {
        v = s;
        position[v] = back--;
        break;
      }
    }
    if (v < 0) {
      while (sources.length > 0) {
        const s = sources.pop()!;
        if (!removed[s] && outW[s] !== 0) {
          v = s;
          position[v] = front++;
          break;
        }
      }
    }
    if (v < 0) {
      v = popInto();
      if (v >= 0) position[v] = front++;
    }
    if (v < 0) {
      // Not reached: every remaining node is a sink, a source or has a current entry in the heap. A guard only.
      while (removed[scan]) scan++;
      v = scan;
      position[v] = front++;
    }
    remove(v);
  }
  let weight = 0;
  let cutWeight = 0;
  const cut: number[] = [];
  for (let e = 0; e < m; e++) {
    weight += ew[e]!;
    if (position[ef[e]!]! > position[et[e]!]!) {
      cut.push(e);
      cutWeight += ew[e]!;
    }
  }
  const order = Uint32Array.from(cut).sort((a, b) => ew[a]! - ew[b]! || members[ef[a]!]! - members[ef[b]!]! || members[et[a]!]! - members[et[b]!]!);
  const cuts: CycleEdge[] = [];
  for (let i = 0; i < order.length && i < keep; i++) {
    const e = order[i]!;
    cuts.push({ from: members[ef[e]!]!, to: members[et[e]!]!, weight: ew[e]! });
  }
  return { edges: m, weight, cuts, cutCount: cut.length, cutWeight };
}
