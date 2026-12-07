/**
 * The landscape and the ways of a finished city: the belts of forest and water, the main connections, the crossings
 * (those of the plan kept where they still hold) and the land abroad with its roads.
 */

import { NodeKind, type CityPackage } from "../city.js";
import type { Derived } from "../derive.js";
import { Crossing, CROSSING_STRIDE, CrossingFlag, Landscape } from "../landscape.js";
import { layAbroad, type AbroadWays } from "./abroad.js";
import { flowFlags, landscapeAreasOf, layCrossings, RimSide, type Belt, type CrossingRequest, type PlannedCrossing } from "./landscape.js";
import { crossingKey, PlanWay, roadKey, writeWays, type PlannedWays, type PlanWayEntry } from "./plan.js";
import { gapOf } from "./layout-common.js";
import type { Emitted } from "./layout-emit.js";
import type { PassState } from "./layout-state.js";

/** The city package lists at most this many main connections between cities. */
export const CITY_LINKS_MAX = 200;
/**
 * At most this many crossings beyond the main connections, so that every two sides that depend on each other have one
 * as soon as one side is a region.
 */
export const MINOR_CROSSINGS_MAX = 200;

/** Lays the landscape and the ways of the city of a pass (`emitCity`), and writes them into the package, the plan and the report. */
export function layWays(state: PassState, emitted: Emitted, planned: PlannedWays | null): void {
  const { options, index, planRim, model, h, types, projects, groupCount, tc, padAt, report, derived, margin, belted, planBox, planOf } = state;
  const { city, plan, nodeOfGroup, perLine, full, form, traits, fanIn, brownfields, plazas } = emitted;
  // --- landscape: belts of forest and water, mountains and coast; crossings on the finished lots -------------------
  const belts: Belt[] = [];
  for (let g = 1; g < groupCount; g++) {
    if (!belted[g] || nodeOfGroup[g]! < 0) continue;
    belts.push({ node: nodeOfGroup[g]!, kind: h.kind[g] === NodeKind.Region ? Landscape.Water : Landscape.Forest, width: margin[g]! + gapOf(h.kind[h.parent[g]!]!) / 2 });
  }
  city.areas = landscapeAreasOf(city, belts);

  if (full) {
    city.form = form;
    city.traits = traits;
    city.fanIn = fanIn;
    const pairs = cityPairs(derived, nodeOfGroup);
    const links = pairs.slice(0, CITY_LINKS_MAX);
    city.links = new Uint32Array(links.length * 3);
    links.forEach((p, k) => city.links!.set([p.from, p.to, Math.min(0xffffffff, p.locations)], k * 3));
    city.metresPerLine = perLine;
    if (brownfields.length > 0) city.brownfields = Float32Array.from(brownfields);
    if (plazas.length > 0) city.plazas = Float32Array.from(plazas);
    const { requests, needed } = crossingRequests(city, derived, pairs, nodeOfGroup, options.friends ?? []);
    // The ways the plan keeps (`CityPlan.ways`): each stays where it still holds; the others are laid anew.
    const idOf = (node: number): string => city.strings[city.idRef[node]!]!;
    /**
     * The way of the plan per request, with the shift of the content of the group it runs in since the plan: a group
     * that grew to the north, or got a rim on its north or west side, moved its corner while its
     * children kept their place, and a way kept relative to that corner would lie off them. The shift is the one most
     * children of the group that kept their size show between their lot now and in the plan; none where that is nought.
     */
    const keptCrossings = (ways: PlannedWays): (PlannedCrossing | undefined)[] => {
      const groupAt = new Int32Array(city.nodeCount).fill(-1);
      const nodeById = new Map<string, number>();
      for (let g = 0; g < groupCount; g++) {
        const node = nodeOfGroup[g]!;
        if (node < 0) continue;
        groupAt[node] = g;
        nodeById.set(h.id[g]!, node);
      }
      const shifts = new Map<number, [number, number] | null>();
      const shiftOf = (node: number): [number, number] | null => {
        if (shifts.has(node)) return shifts.get(node)!;
        let found: [number, number] | null = null;
        const g = groupAt[node]!;
        if (g >= 0 && index) {
          const L = city.lot;
          const [px, pz] = [padAt(g, RimSide.West, planRim), padAt(g, RimSide.North, planRim)];
          const count = new Map<string, number>();
          let best = 0;
          for (let c = node + 1; c < city.subtreeEnd[node]!; c = city.subtreeEnd[c]!) {
            const cg = groupAt[c]!;
            const pn = cg >= 0 ? planOf(cg) : -1;
            const r = pn >= 0 ? planBox(index.plan.rects, pn * 4) : null;
            if (!r || r.w !== L[c * 4 + 2] || r.d !== L[c * 4 + 3]) continue;
            const dx = L[c * 4]! - L[node * 4]! - px - r.x;
            const dz = L[c * 4 + 1]! - L[node * 4 + 1]! - pz - r.z;
            if (!Number.isInteger(dx) || !Number.isInteger(dz)) continue;
            const key = `${dx},${dz}`;
            const n = (count.get(key) ?? 0) + 1;
            count.set(key, n);
            if (n > best) {
              best = n;
              found = dx === 0 && dz === 0 ? null : [dx, dz];
            }
          }
        }
        shifts.set(node, found);
        return found;
      };
      return requests.map((r) => {
        const p = ways.crossings.get(crossingKey(idOf(r.from), idOf(r.to), r.footbridge === true));
        if (!p) return p;
        const node = nodeById.get(p.group);
        const shift = node !== undefined ? shiftOf(node) : null;
        return shift ? { ...p, shift } : p;
      });
    };
    const kept = planned ? keptCrossings(planned) : [];
    const laid = layCrossings(city, requests, kept);
    city.crossings = laid.crossings;
    city.crossingPath = laid.path;
    city.crossingsComplete = [...needed].every((key) => laid.laid.has(key));
    report.unrouted = laid.unrouted;
    const ways: PlanWayEntry[] = [];
    laid.ways.forEach((way, k) => {
      const c = laid.crossings;
      ways.push({ ...way, kind: c[k * CROSSING_STRIDE] === Crossing.Footbridge ? PlanWay.Footbridge : PlanWay.Crossing, from: c[k * CROSSING_STRIDE + 2]!, to: c[k * CROSSING_STRIDE + 3]! });
    });
    report.waysKept = laid.kept;
    report.waysRepaired = laid.repaired;
    report.waysLaid = laid.ways.length - laid.kept - laid.repaired;

    // --- abroad: harbour, neighbour countries, border crossings, outside the land (abroad.ts) ----------------
    const gates: string[] = [];
    const passes: number[] = [];
    const countries: number[] = [];
    if (options.abroad) {
      const typesOf = new Int32Array(projects.count);
      for (let t = 0; t < tc; t++) typesOf[types.project[t]!]!++;
      const roads: AbroadWays = { gateKeys: [], ways: [], kept: 0 };
      if (planned) {
        roads.planned = (from, gate) => planned.roads.get(roadKey(idOf(from), gate)) ?? null;
        roads.pass = (gate) => planned.passes.get(gate) ?? null;
        roads.country = (gate) => planned.countries.get(gate) ?? null;
      }
      city.abroad = layAbroad(
        city,
        options.abroad,
        {
          nodeOf: (id) => {
            const p = model.projectIndex.get(id);
            return p === undefined ? -1 : nodeOfGroup[h.projectGroup[p]!] ?? -1;
          },
          typesOf: (id) => {
            const p = model.projectIndex.get(id);
            return p === undefined ? 0 : typesOf[p]!;
          },
        },
        roads,
      );
      city.abroad.roads.forEach((road, k) => ways.push({ ...roads.ways[k]!, kind: PlanWay.Road, from: road.from, to: road.gate }));
      city.abroad.gates.forEach((gate, k) => {
        gates.push(roads.gateKeys[k]!);
        passes.push(gate.side === "north" ? 0 : 1, gate.side === "north" ? gate.pass.x + gate.pass.w / 2 : gate.pass.z + gate.pass.d / 2);
      });
      // The countries with their crossings in the order of their plots (`CityPlan.countries`).
      for (const c of city.abroad.countries) {
        if (c.gates.length === 0) continue;
        countries.push(c.side === "north" ? 0 : 1, c.side === "north" ? c.x : c.z, c.gates.length, ...c.gates);
      }
      report.waysKept += roads.kept;
      report.waysRepaired += roads.repaired ?? 0;
      report.waysLaid += city.abroad.roads.length - roads.kept - (roads.repaired ?? 0);
    }
    if (ways.length > 0) plan.ways = writeWays(ways);
    if (gates.length > 0) {
      plan.gates = gates;
      plan.passes = passes;
      if (countries.length > 0) plan.countries = countries;
    }
  }
}

interface CityPair {
  /** Nodes of the two cities. */
  from: number;
  to: number;
  /** Groups of the two cities. */
  fromGroup: number;
  toGroup: number;
  locations: number;
}

/**
 * All connections between two cities: all kinds of relations summed per direction, the strongest first. The first
 * `CITY_LINKS_MAX` are the main connections of the package (`links`). The same data `overviewArcs` answers from, so
 * the cars a view parks on the streets between cities and the arcs of the overview tell the same story.
 */
function cityPairs(derived: Derived, nodeOfGroup: Int32Array): CityPair[] {
  const { cityEdges } = derived;
  const pairs: CityPair[] = [];
  for (let e = 0; e < cityEdges.count; e++) {
    const fromGroup = cityEdges.from[e]!;
    const toGroup = cityEdges.to[e]!;
    const from = nodeOfGroup[fromGroup]!;
    const to = nodeOfGroup[toGroup]!;
    if (from < 0 || to < 0) continue;
    // Sorted by (from, to, kind): the kinds of one pair follow each other.
    const last = pairs[pairs.length - 1];
    if (last && last.from === from && last.to === to) last.locations += cityEdges.locations[e]!;
    else pairs.push({ from, to, fromGroup, toGroup, locations: cityEdges.locations[e]! });
  }
  pairs.sort((a, b) => b.locations - a.locations || a.from - b.from || a.to - b.to);
  return pairs;
}

/**
 * What gets a crossing, in this order: the main connections (one each), then for every two sides that depend on each
 * other but have no crossing yet, as soon as one of them is a region, their strongest connection (`Minor`), then the
 * back doors (footbridges). The sides of a pair are the children of the lowest group that holds both cities.
 */
function crossingRequests(
  city: CityPackage,
  derived: Derived,
  pairs: readonly CityPair[],
  nodeOfGroup: Int32Array,
  friends: readonly { from: string; to: string }[],
): { requests: CrossingRequest[]; needed: Set<string> } {
  const { model, hierarchy: h, projectEdges, projectRank } = derived;
  const projects = model.projects.count;
  const flow = new Map<number, (typeof projectEdges)[number]["flow"]>();
  for (const e of projectEdges) flow.set(e.from * projects + e.to, e.flow);
  const flagsOf = (p: CityPair) => flowFlags(flow.get(h.project[p.fromGroup]! * projects + h.project[p.toGroup]!));

  const depth = new Int32Array(h.count);
  for (let g = 1; g < h.count; g++) depth[g] = depth[h.parent[g]!]! + 1;
  /** The two sides of a pair of cities: ancestors just below their lowest common group. */
  const sidesOf = (a: number, b: number): [number, number] => {
    while (depth[a]! > depth[b]!) a = h.parent[a]!;
    while (depth[b]! > depth[a]!) b = h.parent[b]!;
    while (h.parent[a] !== h.parent[b]) {
      a = h.parent[a]!;
      b = h.parent[b]!;
    }
    return [a, b];
  };
  const keyOf = (a: number, b: number) => (a < b ? a * h.count + b : b * h.count + a);

  const requests: CrossingRequest[] = [];
  const covered = new Set<number>();
  const main = Math.min(CITY_LINKS_MAX, pairs.length);
  for (let k = 0; k < main; k++) {
    const p = pairs[k]!;
    const [a, b] = sidesOf(p.fromGroup, p.toGroup);
    covered.add(keyOf(a, b));
    requests.push({ from: p.from, to: p.to, locations: p.locations, flags: flagsOf(p) });
  }
  // Every pair of sides with a region that depends on each other must get a crossing. The remaining connections, still
  // strongest first: the first one per pair of sides is its strongest. It is laid only if the pair has no crossing yet,
  // also when a main connection of the pair found no way. Pairs without a main connection count against the cap.
  const needed = new Set<string>();
  const minor = new Map<number, { pair: CityPair; total: number; covered: boolean }>();
  for (let k = 0; k < pairs.length; k++) {
    const p = pairs[k]!;
    const [a, b] = sidesOf(p.fromGroup, p.toGroup);
    if (h.kind[a] !== NodeKind.Region && h.kind[b] !== NodeKind.Region) continue;
    const na = nodeOfGroup[a]!;
    const nb = nodeOfGroup[b]!;
    needed.add(na < nb ? `${na}:${nb}` : `${nb}:${na}`);
    if (k < main) continue;
    const key = keyOf(a, b);
    const known = minor.get(key);
    if (known) known.total += p.locations;
    else minor.set(key, { pair: p, total: p.locations, covered: covered.has(key) });
  }
  const order = (u: { pair: CityPair; total: number }, v: { pair: CityPair; total: number }) => v.total - u.total || u.pair.from - v.pair.from || u.pair.to - v.pair.to;
  const all = [...minor.values()];
  const extra = [...all.filter((m) => m.covered), ...all.filter((m) => !m.covered).sort(order).slice(0, MINOR_CROSSINGS_MAX)].sort(order);
  for (const { pair } of extra) requests.push({ from: pair.from, to: pair.to, locations: pair.locations, flags: flagsOf(pair) | CrossingFlag.Minor, ifUncovered: true });

  // Back doors, by city node, without repeats.
  const doors: [number, number, number][] = [];
  const seen = new Set<number>();
  for (const f of friends) {
    const pf = model.projectIndex.get(f.from);
    const pt = model.projectIndex.get(f.to);
    if (pf === undefined || pt === undefined || pf === pt) continue;
    const from = nodeOfGroup[h.projectGroup[pf]!]!;
    const to = nodeOfGroup[h.projectGroup[pt]!]!;
    if (from < 0 || to < 0 || seen.has(from * city.nodeCount + to)) continue;
    seen.add(from * city.nodeCount + to);
    doors.push([from, to, projectRank[pf]! < projectRank[pt]! ? CrossingFlag.Against : 0]);
  }
  doors.sort((u, v) => u[0] - v[0] || u[1] - v[1]);
  for (const [from, to, flags] of doors) requests.push({ from, to, locations: 0, flags, footbridge: true });
  return { requests, needed };
}
