/**
 * The lens Path (`lens-path.ts`): the merged graph of a package, its hubs and the cost of every step; and the
 * selection as buildings.
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import { gatesOf, isGateKind, startAt, type GatesResult } from "./lens-gates.js";
import { cityGraph, isUncertainBits, type CityGraph } from "./lens-graph.js";
import { EDGE_KINDS, type KnownEdgeKind } from "./model.js";
import { DISPATCH_COST, HUB_FAN_OUT, HUB_MIN, HUB_SHARE, STATION_COST, STEP_COST, UNCERTAIN_COST, type PathOptions, type PathStep } from "./lens-path-types.js";

const KINDS = EDGE_KINDS.length;
const DISPATCH_BIT = 1 << (2 * KINDS);
const DISPATCH_UNCERTAIN = 1 << (2 * KINDS + 1);
const RELATION_BITS = (1 << (2 * KINDS)) - 1;
const INHERIT = 1 << EDGE_KINDS.indexOf("inherit");

// ---------------------------------------------------------------------------------------------------------------
// The merged graph: one entry per pair of types and direction, both directions, with the dispatch steps.

export interface PathGraph {
  n: number;
  /** Outgoing: the types building `v` depends on, plus dispatch steps to the types that implement or derive from `v`. */
  outStart: Uint32Array;
  outTo: Uint32Array;
  /** Bits: certain kinds (bits 0..4, `EDGE_KINDS`), uncertain kinds (5..9), dispatch (10), dispatch only uncertain (11). */
  outBits: Uint16Array;
  outLoc: Uint32Array;
  /** Incoming, the same entries the other way round: the entry `e` of row `v` is the relation `inFrom[e]` → `v`. */
  inStart: Uint32Array;
  inFrom: Uint32Array;
  inBits: Uint16Array;
  inLoc: Uint32Array;
  /** Per node: distinct types that implement or derive from it. */
  implementers: Uint32Array;
  /** Per node: distinct types it depends on (dispatch steps not counted). */
  fanOut: Uint32Array;
  /** Per node: the cost as a station in the middle (`STATION_COST`). */
  stationCost: Uint8Array;
  /** Per node: 1 for a hub. */
  hub: Uint8Array;
  hubLevel: number;
  graph: CityGraph;
  /** Step costs per choice of kinds (`stepCosts`). */
  costs: Map<number, StepCosts>;
}

/**
 * The cost of every entry for the three ways to take it (`How`), -1 where it cannot be taken: three bytes per entry,
 * for the outgoing and the incoming entries.
 */
interface StepCosts {
  out: Int8Array;
  in: Int8Array;
}

/** Plain: along a relation other than inheritance. Up: from a type to its base (inherit). Down: dispatch. */
export const How = { Plain: 0, Up: 1, Down: 2 } as const;

const pathGraphs = new WeakMap<CityGraph, PathGraph>();

/** Merges (key → other, bits, locations) per pair into a CSR over `key`. */
function mergedCsr(n: number, count: number, key: Uint32Array, other: Uint32Array, bits: Uint16Array, loc: Uint32Array) {
  const rowStart = new Uint32Array(n + 1);
  for (let i = 0; i < count; i++) rowStart[key[i]! + 1]!++;
  for (let v = 0; v < n; v++) rowStart[v + 1]! += rowStart[v]!;
  const order = new Uint32Array(count);
  const cursor = rowStart.slice(0, n);
  for (let i = 0; i < count; i++) order[cursor[key[i]!]!++] = i;
  const start = new Uint32Array(n + 1);
  const to = new Uint32Array(count);
  const b = new Uint16Array(count);
  const l = new Uint32Array(count);
  const slot = new Int32Array(n).fill(-1);
  let k = 0;
  for (let v = 0; v < n; v++) {
    start[v] = k;
    const first = k;
    for (let j = rowStart[v]!; j < rowStart[v + 1]!; j++) {
      const i = order[j]!;
      const w = other[i]!;
      const s = slot[w]!;
      if (s >= first) {
        b[s]! |= bits[i]!;
        l[s] = Math.min(0xffffffff, l[s]! + loc[i]!);
      } else {
        slot[w] = k;
        to[k] = w;
        b[k] = bits[i]!;
        l[k++] = loc[i]!;
      }
    }
  }
  start[n] = k;
  return { start, to: to.slice(0, k), bits: b.slice(0, k), loc: l.slice(0, k) };
}

export function pathGraphOf(city: CityPackage, graph: CityGraph): PathGraph {
  const known = pathGraphs.get(graph);
  if (known) return known;
  const gates = gatesOf(city);
  const n = graph.nodeCount;
  // Relations (from → to) and dispatch steps (base → derived) as triples.
  const inherit = EDGE_KINDS.indexOf("inherit");
  let inherits = 0;
  for (let k = 0; k < graph.relations; k++) if ((graph.inBits[k]! & 7) === inherit) inherits++;
  const count = graph.relations + inherits;
  const from = new Uint32Array(count);
  const to = new Uint32Array(count);
  const bits = new Uint16Array(count);
  const loc = new Uint32Array(count);
  let i = 0;
  for (let v = 0; v < n; v++) {
    for (let k = graph.inStart[v]!, end = graph.inStart[v + 1]!; k < end; k++) {
      const b = graph.inBits[k]!;
      const kind = b & 7;
      const uncertain = isUncertainBits(b);
      from[i] = graph.inFrom[k]!;
      to[i] = v;
      bits[i] = uncertain ? 1 << (KINDS + kind) : 1 << kind;
      loc[i++] = graph.inLocations[k]!;
      if (kind === inherit) {
        from[i] = v;
        to[i] = graph.inFrom[k]!;
        bits[i] = uncertain ? DISPATCH_UNCERTAIN : DISPATCH_BIT;
        loc[i++] = 0;
      }
    }
  }
  const out = mergedCsr(n, count, from, to, bits, loc);
  const inn = mergedCsr(n, count, to, from, bits, loc);
  // A pair with a certain dispatch keeps only that one.
  for (const arr of [out.bits, inn.bits]) for (let k = 0; k < arr.length; k++) if (arr[k]! & DISPATCH_BIT) arr[k]! &= ~DISPATCH_UNCERTAIN;
  const implementers = new Uint32Array(n);
  const fanOut = new Uint32Array(n);
  for (let v = 0; v < n; v++) {
    for (let k = out.start[v]!; k < out.start[v + 1]!; k++) {
      const b = out.bits[k]!;
      if (b & (DISPATCH_BIT | DISPATCH_UNCERTAIN)) implementers[v]!++;
      if (b & RELATION_BITS) fanOut[v]!++;
    }
  }
  let production = 0;
  for (let v = 0; v < n; v++) if (city.kind[v] === NodeKind.Building && !(city.flags[v]! & Flag.Test)) production++;
  const hubLevel = Math.max(HUB_MIN, Math.ceil(HUB_SHARE * production));
  const hub = new Uint8Array(n);
  const stationCost = new Uint8Array(n);
  const fanIn = city.fanIn;
  for (let v = 0; v < n; v++) {
    if (city.kind[v] !== NodeKind.Building) continue;
    const used = fanIn ? fanIn[v]! : graph.inStart[v + 1]! - graph.inStart[v]!;
    let cost = 0;
    if (used >= hubLevel && fanOut[v]! >= HUB_FAN_OUT) {
      hub[v] = 1;
      cost += STATION_COST.hub;
    } else cost += Math.min(STATION_COST.used, Math.floor((STATION_COST.used * used) / hubLevel));
    const flags = city.flags[v]!;
    if (flags & Flag.Test) cost += STATION_COST.test;
    if (flags & Flag.Generated) cost += STATION_COST.generated;
    if (gates && isStartGate(gates, v)) cost += STATION_COST.gate;
    stationCost[v] = cost;
  }
  const pg: PathGraph = {
    n,
    outStart: out.start,
    outTo: out.to,
    outBits: out.bits,
    outLoc: out.loc,
    inStart: inn.start,
    inFrom: inn.to,
    inBits: inn.bits,
    inLoc: inn.loc,
    implementers,
    fanOut,
    stationCost,
    hub,
    hubLevel,
    graph,
    costs: new Map(),
  };
  pathGraphs.set(graph, pg);
  return pg;
}

export const isStartGate = (gates: GatesResult, v: number) => {
  const s = startAt(gates, v);
  return !!s && isGateKind(s.kind);
};

/** A hub of the package (see the module text of `lens-path.ts`); false without relations. */
export function isHub(city: CityPackage, node: number): boolean {
  const graph = cityGraph(city);
  return !!graph && pathGraphOf(city, graph).hub[node] === 1;
}

/** The fan-in from which a building can be a hub in this package (`HUB_MIN`, `HUB_SHARE`); null without relations. */
export function hubLevelOf(city: CityPackage): number | null {
  const graph = cityGraph(city);
  return graph ? pathGraphOf(city, graph).hubLevel : null;
}

const dispatchCost = (implementations: number) => DISPATCH_COST + Math.min(4, Math.floor(Math.log2(Math.max(1, implementations))));

const KIND_COSTS = EDGE_KINDS.map((k) => STEP_COST[k]);
function minKindCost(m: number): number {
  let best = Infinity;
  for (let k = 0; k < KINDS; k++) if (m & (1 << k) && KIND_COSTS[k]! < best) best = KIND_COSTS[k]!;
  return best;
}

/**
 * The costs of a merged entry for the three ways to take it, with the kinds followed (`mask`; dispatch with any
 * choice), into `out` at `at`. `base` is the node the relation starts from (the base type of a dispatch step). A way
 * goes by its certain relations where it has some; an uncertain one costs `UNCERTAIN_COST` more.
 */
function writeCosts(out: Int8Array, at: number, pg: PathGraph, bits: number, mask: number, base: number, certainOnly: boolean): void {
  const certain = bits & mask;
  const uncertain = certainOnly ? 0 : (bits >> KINDS) & mask;
  const plainC = certain & ~INHERIT;
  const plainU = uncertain & ~INHERIT;
  out[at + How.Plain] = plainC ? minKindCost(plainC) : plainU ? minKindCost(plainU) + UNCERTAIN_COST : -1;
  out[at + How.Up] = certain & INHERIT ? STEP_COST.inherit : uncertain & INHERIT ? STEP_COST.inherit + UNCERTAIN_COST : -1;
  const d = bits & DISPATCH_BIT ? 0 : !certainOnly && bits & DISPATCH_UNCERTAIN ? UNCERTAIN_COST : -1;
  out[at + How.Down] = d < 0 ? -1 : dispatchCost(pg.implementers[base]!) + d;
}

/** The step costs for a choice of kinds, built once and kept with the graph. */
export function stepCosts(pg: PathGraph, mask: number, certainOnly: boolean): StepCosts {
  const key = mask | (certainOnly ? 1 << 8 : 0);
  const known = pg.costs.get(key);
  if (known) return known;
  const out = new Int8Array(pg.outTo.length * 3);
  const inn = new Int8Array(pg.inFrom.length * 3);
  for (let v = 0; v < pg.n; v++) {
    for (let e = pg.outStart[v]!; e < pg.outStart[v + 1]!; e++) writeCosts(out, 3 * e, pg, pg.outBits[e]!, mask, v, certainOnly);
    for (let e = pg.inStart[v]!; e < pg.inStart[v + 1]!; e++) writeCosts(inn, 3 * e, pg, pg.inBits[e]!, mask, pg.inFrom[e]!, certainOnly);
  }
  const c = { out, in: inn };
  pg.costs.set(key, c);
  return c;
}

/** The step a merged entry stands for, taken in the way `how`. */
export function stepOf(pg: PathGraph, bits: number, mask: number, locations: number, base: number, how: number): PathStep {
  const certain = bits & mask;
  const uncertain = (bits >> KINDS) & mask;
  const kinds = EDGE_KINDS.filter((_, k) => (certain | uncertain) & (1 << k));
  if (how === How.Down) return { kind: "dispatch", kinds, uncertain: !(bits & DISPATCH_BIT), locations, implementations: pg.implementers[base]! };
  if (how === How.Up) return { kind: "inherit", kinds, uncertain: !(certain & INHERIT), locations };
  const best = (m: number) => EDGE_KINDS.filter((k, i) => k !== "inherit" && m & (1 << i)).sort((a, b) => STEP_COST[a] - STEP_COST[b])[0]!;
  const c = certain & ~INHERIT;
  return c ? { kind: best(c), kinds, uncertain: false, locations } : { kind: best(uncertain & ~INHERIT), kinds, uncertain: true, locations };
}

// ---------------------------------------------------------------------------------------------------------------
// The selection

export function buildingsOf(city: CityPackage, nodeOfId: Map<string, number>, id: string): { node: number; buildings: number[] } | null {
  const node = nodeOfId.get(id);
  if (node === undefined) return null;
  if (city.kind[node] === NodeKind.Building) return { node, buildings: [node] };
  const buildings: number[] = [];
  for (let i = node, end = city.subtreeEnd[node]!; i < end; i++) if (city.kind[i] === NodeKind.Building) buildings.push(i);
  return { node, buildings };
}

export function idMap(city: CityPackage): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
}

export const kindsOf = (o: PathOptions): KnownEdgeKind[] | null => (o.kinds && o.kinds.length > 0 ? EDGE_KINDS.filter((k) => o.kinds!.includes(k)) : null);
export const marksOf = (n: number, nodes: readonly number[]) => {
  const m = new Uint8Array(n);
  for (const v of nodes) m[v] = 1;
  return m;
};
