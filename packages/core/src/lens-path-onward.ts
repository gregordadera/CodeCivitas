/**
 * The lens Path (`lens-path.ts`): the question `onward`, what a type leads to.
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import { cityGraph, kindMask, type CityGraph } from "./lens-graph.js";
import { IMPACT_STAGES, WIDE_MIN, WIDE_SHARE } from "./lens-impact.js";
import { buildingsOf, How, idMap, kindsOf, marksOf, pathGraphOf, stepCosts, stepOf } from "./lens-path-graph.js";
import { nodeDist, reach } from "./lens-path-search.js";
import { CHAIN_MAX, DIRECT_MAX, type OnwardGroup, type OnwardResult, type PathOptions, type PathStation, type PathStep } from "./lens-path-types.js";

/** What `fromId` leads to: the types it depends on in stages, the direct ones by strength, the strongest chain. */
export function pathOnward(city: CityPackage, fromId: string, options: PathOptions = {}, graph: CityGraph | null = cityGraph(city)): OnwardResult {
  const kinds = kindsOf(options);
  const n = city.nodeCount;
  const nodeOfId = graph?.nodeOfId ?? idMap(city);
  const a = buildingsOf(city, nodeOfId, fromId);
  const result: OnwardResult = {
    mode: "onward",
    available: graph !== null,
    unknown: a ? [] : [fromId],
    kinds,
    from: a?.buildings ?? [],
    fromNode: a?.node ?? null,
    distance: new Uint16Array(n),
    emphasis: new Float32Array(n),
    stages: [0, 0, 0, 0],
    types: 0,
    tests: 0,
    uncertain: 0,
    share: 0,
    solution: 0,
    wide: false,
    maxDistance: 0,
    direct: [],
    chain: { stations: [], hops: 0, score: 0 },
    cities: [],
  };
  if (!graph || !a || a.buildings.length === 0) return result;
  const pg = pathGraphOf(city, graph);
  const mask = kindMask(kinds);
  const s = reach(pg, a.buildings, { out: true, mask, slot: 0 });
  // A type reached only over uncertain steps is counted apart.
  const certain = reach(pg, a.buildings, { out: true, mask, certainOnly: true, slot: 1 });
  const selected = marksOf(n, a.buildings);
  const cities = new Map<number, OnwardGroup>();
  let solution = 0;
  for (let v = 0; v < n; v++) {
    if (city.kind[v] !== NodeKind.Building) continue;
    const test = (city.flags[v]! & Flag.Test) !== 0;
    if (!test && !selected[v]) solution++;
    if (selected[v]) {
      result.emphasis[v] = 1;
      continue;
    }
    const d = nodeDist(s, v);
    if (d < 1) continue;
    result.distance[v] = Math.min(0xffff, d);
    if (d > result.maxDistance) result.maxDistance = d;
    if (nodeDist(certain, v) < 1) result.uncertain++;
    const c = graph.cityOf[v]!;
    let g = cities.get(c);
    if (!g) cities.set(c, (g = { node: c, types: 0, tests: 0 }));
    if (test) {
      result.tests++;
      g.tests++;
    } else {
      result.types++;
      g.types++;
      result.stages[Math.min(IMPACT_STAGES, d)]!++;
    }
  }
  result.solution = solution;
  result.share = solution > 0 ? result.types / solution : 0;
  result.wide = result.share >= WIDE_SHARE && result.types >= WIDE_MIN;
  for (let v = 0; v < n; v++) {
    const d = result.distance[v]!;
    if (d > 0) result.emphasis[v] = d === 1 ? 0.9 : d === 2 ? 0.65 : result.wide ? 0.2 : 0.4;
  }
  result.cities = [...cities.values()].filter((g) => g.node >= 0).sort((x, y) => y.types - x.types || y.tests - x.tests || x.node - y.node);

  // Direct targets by strength: the cheapest step (with the cost of the station), then the most code locations.
  // `up`: the step into `v` went up to a base type, so no dispatch step follows.
  const costs = stepCosts(pg, mask, false).out;
  type Next = { u: number; e: number; cost: number; how: number };
  const strongest = (v: number, up: boolean, skip: (u: number) => boolean): Next[] => {
    const out: Next[] = [];
    for (let e = pg.outStart[v]!; e < pg.outStart[v + 1]!; e++) {
      const u = pg.outTo[e]!;
      if (skip(u)) continue;
      let h = -1;
      for (let x = 0; x < 3; x++) if (costs[3 * e + x]! >= 0 && !(up && x === How.Down) && (h < 0 || costs[3 * e + x]! < costs[3 * e + h]!)) h = x;
      if (h >= 0) out.push({ u, e, cost: costs[3 * e + h]! + pg.stationCost[u]!, how: h });
    }
    return out.sort((x, y) => x.cost - y.cost || pg.outLoc[y.e]! - pg.outLoc[x.e]! || x.u - y.u);
  };
  const station = (node: number, step: PathStep | null): PathStation => ({ node, step, city: graph.cityOf[node]!, holder: graph.holderOf[node]! });
  const direct: (Next & { from: number })[] = [];
  for (const v of a.buildings) for (const t of strongest(v, false, (u) => selected[u] === 1)) direct.push({ ...t, from: v });
  direct.sort((x, y) => x.cost - y.cost || pg.outLoc[y.e]! - pg.outLoc[x.e]! || x.u - y.u);
  const seen = new Set<number>();
  for (const d of direct) {
    if (seen.has(d.u)) continue;
    seen.add(d.u);
    result.direct.push(station(d.u, stepOf(pg, pg.outBits[d.e]!, mask, pg.outLoc[d.e]!, d.from, d.how)));
    if (result.direct.length >= DIRECT_MAX) break;
  }
  // The strongest chain: from the selected type of the strongest direct step, at each station the strongest step to a
  // type not yet on it.
  const first = direct.length > 0 ? direct[0]!.from : a.buildings[0]!;
  const chain: PathStation[] = [station(first, null)];
  const on = new Set<number>([first]);
  let score = 0;
  let up = false;
  while (chain.length < CHAIN_MAX) {
    const v = chain[chain.length - 1]!.node;
    const next: Next | undefined = strongest(v, up, (u) => on.has(u) || selected[u] === 1 || (city.flags[u]! & Flag.Test) !== 0)[0];
    if (!next) break;
    on.add(next.u);
    score += next.cost;
    up = next.how === How.Up;
    chain.push(station(next.u, stepOf(pg, pg.outBits[next.e]!, mask, pg.outLoc[next.e]!, v, next.how)));
  }
  result.chain = { stations: chain, hops: chain.length - 1, score };
  return result;
}
