/**
 * The type relations in the city package (`CityPackage.relations`), for the lenses Impact and Architecture in a view.
 *
 * On the server the relations come from the derived model a package was built from (`cityGraphFrom` in
 * `lens-graph.ts`). `attachLensData` writes the same graph into the package (`relationsOfGraph`, sharing its arrays),
 * `encodeCity` carries it compactly, and a view that decoded the package builds the graph from it again
 * (`cityGraphFromColumns`; `cityGraph` does that by itself for a package without a derived model). The two graphs are
 * equal entry by entry and in the same order, so `impactOf` and `architectureOf` give the window the numbers, the
 * cycles and the cuts that `look` gives the agent.
 *
 * Measured at L (100,000 types, 616,000 relations, Node 24): the graph from the columns in about 20 ms; the package
 * grows by about 4 MB of base64 (see `city.ts`).
 */

import { checkRelations, NodeKind, type CityPackage, type CityRelations } from "./city.js";
import type { Flow } from "./graph.js";
import type { CityGraph, CityRelation } from "./lens-graph.js";

const FLOWS: readonly Flow[] = ["down", "against", "cycle"];

/** The relations of a graph as the package carries them. The arrays of the CSR are shared, not copied. */
export function relationsOfGraph(graph: CityGraph): CityRelations {
  const n = graph.nodeCount;
  const outer: number[] = [];
  for (let v = 0; v < n; v++) {
    const o = graph.outermost[v]!;
    if (o >= 0 && o !== v) outer.push(v, o);
  }
  const cities = new Uint32Array(graph.cities.length * 5);
  graph.cities.forEach((r, k) => cities.set([r.from, r.to, r.locations, r.edges, Math.max(0, FLOWS.indexOf(r.flow))], k * 5));
  const ranks: number[] = [];
  for (let v = 0; v < n; v++) if (graph.cityRank[v]! >= 0) ranks.push(v, graph.cityRank[v]!, graph.cityCycle[v]!);
  return { start: graph.inStart, from: graph.inFrom, bits: graph.inBits, locations: graph.inLocations, outer: Uint32Array.from(outer), cities, ranks: Int32Array.from(ranks) };
}

/**
 * Puts the relations of every row of a CSR in one order, independent of the row order of the model: by the node that
 * depends, then by kind and certainty, then by code locations. In place; rows already in order are left alone.
 * `cityGraphFrom` calls it, so the package and the cuts of the lens Architecture are the same for a reordered model.
 */
export function sortRelationRows(start: Uint32Array, from: Uint32Array, bits: Uint8Array, locations: Uint32Array): void {
  const before = (a: number, b: number) => from[a]! - from[b]! || bits[a]! - bits[b]! || locations[a]! - locations[b]!;
  for (let v = 0; v + 1 < start.length; v++) {
    const s = start[v]!;
    const e = start[v + 1]!;
    let sorted = true;
    for (let k = s + 1; k < e && sorted; k++) if (before(k - 1, k) > 0) sorted = false;
    if (sorted) continue;
    const order: number[] = [];
    for (let k = s; k < e; k++) order.push(k);
    order.sort(before);
    const f = order.map((k) => from[k]!);
    const b = order.map((k) => bits[k]!);
    const l = order.map((k) => locations[k]!);
    from.set(f, s);
    bits.set(b, s);
    locations.set(l, s);
  }
}

export interface GraphFromColumnsOptions {
  /**
   * Build `nodeOfId` (default). Off in a worker that only computes `architectureOf`: the package then needs neither
   * its strings nor its IDs, and the map stays empty.
   */
  ids?: boolean;
}

/**
 * The graph of a package from its relation columns: what `cityGraphFrom` gives for the derived model, without it.
 * Null when the package has no relations or they fail `checkRelations` (a package this version did not write).
 */
export function cityGraphFromColumns(city: CityPackage, options: GraphFromColumnsOptions = {}): CityGraph | null {
  const r = city.relations;
  const n = city.nodeCount;
  if (!r || city.stage !== "full" || checkRelations(r, n).length > 0) return null;
  const nodeOfId = new Map<string, number>();
  if (options.ids !== false) for (let i = 0; i < n; i++) nodeOfId.set(city.strings[city.idRef[i]!]!, i);

  const outermost = new Int32Array(n).fill(-1);
  for (let v = 0; v < n; v++) if (city.kind[v] === NodeKind.Building) outermost[v] = v;
  for (let k = 0; k + 1 < r.outer.length; k += 2) outermost[r.outer[k]!] = r.outer[k + 1]!;

  // City and holder of every node, in one pass over the pre-order (as `cityGraphFrom`).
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

  const cities: CityRelation[] = [];
  for (let k = 0; k + 4 < r.cities.length; k += 5) {
    cities.push({ from: r.cities[k]!, to: r.cities[k + 1]!, locations: r.cities[k + 2]!, edges: r.cities[k + 3]!, flow: FLOWS[r.cities[k + 4]!] ?? "down" });
  }
  const cityRank = new Int32Array(n).fill(-1);
  const cityCycle = new Int32Array(n).fill(-1);
  for (let k = 0; k + 2 < r.ranks.length; k += 3) {
    cityRank[r.ranks[k]!] = r.ranks[k + 1]!;
    cityCycle[r.ranks[k]!] = r.ranks[k + 2]!;
  }
  return { nodeCount: n, inStart: r.start, inFrom: r.from, inBits: r.bits, inLocations: r.locations, relations: r.from.length, outermost, cityOf, holderOf, cities, cityRank, cityCycle, nodeOfId };
}
