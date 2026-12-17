/**
 * Edges on demand (step 5 of the pipeline): the aggregated arcs for a focus, answered from memory.
 *
 * How a query is read:
 *
 * - `from` names the focus: buildings, districts, cities (regions and the land work too). All types below
 *   those nodes are the focus. An arc end inside the focus is reported as the focus node it belongs to, so
 *   focusing a district gives arcs that start at the district. If focus nodes overlap, the innermost wins.
 * - `direction`: `out` follows "depends on", `in` follows "is used by", `both` runs the two searches
 *   separately (it does not zig-zag, so siblings that merely share a dependency do not show up).
 * - `depth`: number of hops. An edge found in hop n has `distance` n.
 * - `collapse` decides how far ends are aggregated:
 *     `building`  never collapse.
 *     `district`  types that share a district with the focus stay buildings, all others collapse to the
 *                 district that directly holds them.
 *     `city`      as `district` inside the cities of the focus; types in other cities collapse to their city
 *                 ("12 callers in city Web").
 * - `expand` names districts or cities whose types never collapse (the user opened that group).
 * - Arcs always point from the dependant to the dependency, whatever the direction of the search.
 * - An arc is `uncertain` only if every underlying edge is.
 * - `groups` lists the collapsed ends of the reported arcs with the number of distinct types behind them, so a
 *   view can label them ("12 callers in Web").
 *
 * Edges whose two ends fall into the same node after aggregation are not reported.
 */

import type { Derived } from "./derive.js";
import { EDGE_KINDS, type KnownEdgeKind } from "./model.js";
import type { Arc, ArcGroup, ArcQuery } from "./protocol.js";
import { compareStrings } from "./text.js";

export const DEFAULT_ARC_LIMIT = 2000;
export const MAX_ARC_DEPTH = 8;

export interface ArcOptions {
  /** Maximum number of arcs returned; the strongest near arcs are kept. Default `DEFAULT_ARC_LIMIT`. */
  limit?: number;
  /**
   * Of a folding city (`foldedRowsOf`): per type row the row of the building it is folded into, -1 for its own. A
   * folded type is an end of its host's arcs; arcs inside one building fall away.
   */
  foldedInto?: Int32Array | null;
}

export interface ArcResult {
  arcs: Arc[];
  /** `true` if there were more arcs than `limit`. */
  truncated: boolean;
  /** IDs in `from` that match nothing in the model. */
  unknown: string[];
  /** Collapsed ends of the reported arcs, sorted by ID. Empty without collapsing. */
  groups: ArcGroup[];
}

/** Bit mask over `EDGE_KINDS`; no kinds given means all kinds. */
function maskOf(kinds: readonly KnownEdgeKind[] | undefined): number {
  if (!kinds || kinds.length === 0) return (1 << EDGE_KINDS.length) - 1;
  let mask = 0;
  for (const k of kinds) {
    const i = EDGE_KINDS.indexOf(k);
    if (i >= 0) mask |= 1 << i;
  }
  return mask;
}

export function queryArcs(derived: Derived, query: ArcQuery, options: ArcOptions = {}): ArcResult {
  const { model, hierarchy: h } = derived;
  const { edges, types, strings } = model;
  const tc = types.count;
  const nodes = tc + h.count; // node code: type row, or tc + group
  const limit = Math.max(0, options.limit ?? DEFAULT_ARC_LIMIT);

  // --- focus ---------------------------------------------------------------------------------------
  const focus = new Int32Array(tc).fill(-1);
  const unknown: string[] = [];
  const groups: number[] = [];
  const frontier: number[] = [];
  for (const id of query.from) {
    const t = model.typeIndex.get(id);
    if (t !== undefined) {
      if (focus[t]! < 0) frontier.push(t);
      focus[t] = t;
      continue;
    }
    const g = h.groupOf.get(id);
    if (g === undefined) unknown.push(id);
    else groups.push(g);
  }
  // Inner groups first (larger pre-order number = deeper or later), so the innermost focus node wins.
  groups.sort((a, b) => b - a);
  for (const g of groups) {
    for (let i = h.typeStart[g]!, end = h.typeEnd[g]!; i < end; i++) {
      const t = h.typeOrder[i]!;
      if (focus[t]! >= 0) continue;
      focus[t] = tc + g;
      frontier.push(t);
    }
  }
  if (frontier.length === 0) return { arcs: [], truncated: false, unknown, groups: [] };

  const nearDistrict = new Uint8Array(h.count);
  const nearProject = new Uint8Array(model.projects.count);
  for (const t of frontier) {
    nearDistrict[h.typeGroup[t]!] = 1;
    nearProject[types.project[t]!] = 1;
  }
  const collapse = query.collapse;
  // Types below an opened group stay buildings.
  let open: Uint8Array | null = null;
  for (const id of query.expand ?? []) {
    const g = h.groupOf.get(id);
    if (g === undefined) continue;
    open ??= new Uint8Array(tc);
    for (let i = h.typeStart[g]!, end = h.typeEnd[g]!; i < end; i++) open[h.typeOrder[i]!] = 1;
  }
  const into = options.foldedInto ?? null;
  const nodeOf = (t: number): number => {
    const own = nodeOfType(t);
    return into !== null && own === t && into[t]! >= 0 ? into[t]! : own;
  };
  const nodeOfType = (t: number): number => {
    const own = focus[t]!;
    if (own >= 0) return own;
    if (collapse === "building" || (open !== null && open[t])) return t;
    const district = h.typeGroup[t]!;
    if (nearDistrict[district]) return t;
    if (collapse === "district" || nearProject[types.project[t]!]) return tc + district;
    return tc + h.projectGroup[types.project[t]!]!;
  };

  const kindMask = maskOf(query.kinds);
  const depth = Math.max(1, Math.min(MAX_ARC_DEPTH, Math.floor(query.depth) || 1));

  // --- search and aggregate ----------------------------------------------------------------------------
  const slots = new Map<number, number>();
  const keys: number[] = [];
  const locations: number[] = [];
  const count: number[] = [];
  const uncertain: number[] = [];
  const distance: number[] = [];
  const seen = new Uint8Array(edges.count);
  const record = (e: number, hop: number): void => {
    if (seen[e]) return;
    seen[e] = 1;
    const a = nodeOf(edges.from[e]!);
    const b = nodeOf(edges.to[e]!);
    if (a === b) return;
    const key = (a * nodes + b) * 8 + edges.kind[e]!;
    let slot = slots.get(key);
    if (slot === undefined) {
      slot = keys.length;
      slots.set(key, slot);
      keys.push(key);
      locations.push(0);
      count.push(0);
      uncertain.push(1);
      distance.push(hop);
    }
    locations[slot]! += edges.locations[e]!;
    count[slot]!++;
    uncertain[slot]! &= edges.uncertain[e]!;
    if (hop < distance[slot]!) distance[slot] = hop;
  };

  const search = (outward: boolean): void => {
    const visited = new Uint8Array(tc);
    for (const t of frontier) visited[t] = 1;
    let current = frontier;
    for (let hop = 1; hop <= depth && current.length > 0; hop++) {
      const next: number[] = [];
      for (const t of current) {
        if (outward) {
          for (let e = edges.outStart[t]!, end = edges.outStart[t + 1]!; e < end; e++) {
            if (!((kindMask >> edges.kind[e]!) & 1)) continue;
            record(e, hop);
            const other = edges.to[e]!;
            if (!visited[other]) {
              visited[other] = 1;
              next.push(other);
            }
          }
        } else {
          for (let i = derived.inStart[t]!, end = derived.inStart[t + 1]!; i < end; i++) {
            const e = derived.inEdge[i]!;
            if (!((kindMask >> edges.kind[e]!) & 1)) continue;
            record(e, hop);
            const other = edges.from[e]!;
            if (!visited[other]) {
              visited[other] = 1;
              next.push(other);
            }
          }
        }
      }
      current = next;
    }
  };
  if (query.direction !== "in") search(true);
  if (query.direction !== "out") search(false);

  // --- result ------------------------------------------------------------------------------------------
  const idOf = (node: number): string => (node < tc ? strings[types.id[node]!]! : h.id[node - tc]!);
  const order = keys.map((_, i) => i);
  // Nearest first, then strongest. The final tie-break by key keeps the result independent of search order.
  order.sort((a, b) => distance[a]! - distance[b]! || locations[b]! - locations[a]! || keys[a]! - keys[b]!);
  const truncated = order.length > limit;
  if (truncated) order.length = limit;
  const arcs: Arc[] = order.map((slot) => {
    const key = keys[slot]!;
    const pair = Math.floor(key / 8);
    return {
      from: idOf(Math.floor(pair / nodes)),
      to: idOf(pair % nodes),
      kind: EDGE_KINDS[key % 8]!,
      count: locations[slot]!,
      edges: count[slot]!,
      uncertain: uncertain[slot] === 1,
      distance: distance[slot]!,
    };
  });

  // --- collapsed ends ----------------------------------------------------------------------------------
  // Every type belongs to exactly one node, so "distinct types behind a group" is a count over marked types.
  const collapsed: ArcGroup[] = [];
  if (collapse !== "building") {
    const kept = new Uint8Array(keys.length);
    for (const slot of order) kept[slot] = 1;
    const marks = new Uint8Array(tc); // bit 1: counted as dependent, bit 2: counted as dependency
    const byNode = new Map<number, ArcGroup>();
    const groupOf = (node: number): ArcGroup => {
      let g = byNode.get(node);
      if (!g) {
        g = { id: idOf(node), dependents: 0, dependencies: 0 };
        byNode.set(node, g);
        collapsed.push(g);
      }
      return g;
    };
    for (let e = 0; e < edges.count; e++) {
      if (!seen[e]) continue;
      const from = edges.from[e]!;
      const to = edges.to[e]!;
      const a = nodeOf(from);
      const b = nodeOf(to);
      if (a === b || !kept[slots.get((a * nodes + b) * 8 + edges.kind[e]!)!]) continue;
      if (a >= tc && focus[from]! < 0 && !(marks[from]! & 1)) {
        marks[from]! |= 1;
        groupOf(a).dependents++;
      }
      if (b >= tc && focus[to]! < 0 && !(marks[to]! & 2)) {
        marks[to]! |= 2;
        groupOf(b).dependencies++;
      }
    }
    collapsed.sort((x, y) => compareStrings(x.id, y.id));
  }
  return { arcs, truncated, unknown, groups: collapsed };
}

export interface OverviewOptions {
  kinds?: KnownEdgeKind[];
  /** Maximum number of arcs; the strongest are kept. Default 200. */
  limit?: number;
}

/**
 * The main connections between cities, shown when nothing is selected. `distance` is 0 because
 * there is no focus.
 */
export function overviewArcs(derived: Derived, options: OverviewOptions = {}): ArcResult {
  const { hierarchy: h, cityEdges } = derived;
  const limit = Math.max(0, options.limit ?? 200);
  const kindMask = maskOf(options.kinds);
  const arcs: Arc[] = [];
  for (let e = 0; e < cityEdges.count; e++) {
    if (!((kindMask >> cityEdges.kind[e]!) & 1)) continue;
    arcs.push({
      from: h.id[cityEdges.from[e]!]!,
      to: h.id[cityEdges.to[e]!]!,
      kind: EDGE_KINDS[cityEdges.kind[e]!]!,
      count: cityEdges.locations[e]!,
      edges: cityEdges.edges[e]!,
      uncertain: cityEdges.uncertain[e] === 1,
      distance: 0,
    });
  }
  arcs.sort((a, b) => b.count - a.count || compareStrings(a.from, b.from) || compareStrings(a.to, b.to) || compareStrings(a.kind, b.kind));
  const truncated = arcs.length > limit;
  if (truncated) arcs.length = limit;
  return { arcs, truncated, unknown: [], groups: [] };
}
