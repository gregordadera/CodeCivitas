/**
 * The lens "Path": how do you get from A to B? What happens at X? A call chain from the city gate,
 * station by station. Three questions (`PathMode` in `scene.ts`):
 *
 * - `between` (two symbols selected): the shortest way from the first to the second over outgoing type relations.
 *   Shortest means fewest steps; among ways of the same length the best ones (`PATH_WAYS`) by a score that prefers
 *   certain relations to uncertain ones and calls to mere uses (`STEP_COST`), with the reason. Without a way, the way
 *   back from the second to the first is tried and named.
 * - `gate` (one symbol): the shortest way from the nearest gate (`lens-gates.ts`) to it, and the next few gates with
 *   theirs. Read backwards it answers "why is this used?". Without a gate, the other roots of the analysis
 *   (public API, declared roots) and then the tests are named, so "used only by tests" has its way too.
 * - `onward` (one symbol): what it leads to, the types it depends on in stages 1, 2 and 3 or more (as the lens Impact
 *   does it the other way round), the direct ones by strength and the strongest chain, never "everything": a wide reach
 *   (`WIDE_SHARE` of the solution) lets stage 3 recede and names it as one number.
 * A selected district or city stands for all of its types.
 *
 * Always an approximation (`PATH_LIMITS`), and every answer says so: a relation between two types says that
 * one refers to the other, not that one call leads to the next; members are not followed; dispatch at run time is
 * guessed. A call through an interface or a base type is followed on to every type that implements or derives from
 * it (a dispatch step, `PathStep.kind = "dispatch"`), as the analysis of use keeps all implementations alive;
 * a dispatch to one of many implementations costs more. A step up to the base type is never followed by a
 * dispatch step down: implementing an interface does not call the other implementations. A way passes every type once:
 * a walk that comes back to a type it passed is no way, and the search goes on to the shortest way that does not.
 *
 * The trap of the shortest way is a station that explains nothing: a type that nearly everything uses and that uses
 * a lot itself (a service locator, a context object, a god class) links almost any two types in two steps. Such a hub
 * (`isHub`: used by at least `hubLevel` types and itself using at least `HUB_FAN_OUT` others) costs more as a station,
 * and when the shortest way runs through one, the way around it is searched as well: if it is at most `DETOUR_MAX`
 * steps longer it comes first, with the hub named (`PathWay.around`). A type that is used a lot but uses little (a
 * DTO, options, a logger of the solution) is no hub: a way can only pass through it if it really leads on. Entry
 * points, tests and generated code are poor stations in the middle too and cost more (`STATION_COST`), and of two
 * ways of the same length the one through the more specific types comes first.
 *
 * Linear in the relations: breadth-first search by layers over the states (node, "came up") with the score relaxed
 * within a layer, which is exact for the order "fewest steps, then lowest score"; the best `PATH_WAYS` labels per
 * state. The relations come from `cityGraph` (`lens-graph.ts`); the merged graph with both directions and the
 * dispatch steps is built once per package, the step costs once per choice of kinds.
 *
 * The parts: `lens-path-types.ts` (limits, costs, the shapes of the answers), `lens-path-graph.ts` (the merged graph,
 * hubs, step costs), `lens-path-search.ts` (the searches), `lens-path-ways.ts` (ways that pass every type once,
 * their count, the way round a hub), `lens-path-from-gates.ts` and `lens-path-onward.ts` (the other two questions),
 * `lens-path-text.ts` (facts, words, tours). This file asks the question and gives every name as before.
 */

import type { CityPackage } from "./city.js";
import { gatesOf } from "./lens-gates.js";
import { cityGraph, kindMask, type CityGraph } from "./lens-graph.js";
import { pathFromGates } from "./lens-path-from-gates.js";
import { buildingsOf, idMap, kindsOf, marksOf, pathGraphOf } from "./lens-path-graph.js";
import { pathOnward } from "./lens-path-onward.js";
import type { BetweenResult, PathOptions, PathResult } from "./lens-path-types.js";
import { waysBetween } from "./lens-path-ways.js";
import { pathModeOf, type PathMode } from "./scene.js";

export {
  CHAIN_MAX,
  DETOUR_MAX,
  DIRECT_MAX,
  DISPATCH_COST,
  HUB_FAN_OUT,
  HUB_MIN,
  HUB_SHARE,
  PATH_LIMITS,
  PATH_VARIANTS,
  PATH_WAYS,
  STATION_COST,
  STEP_COST,
  UNCERTAIN_COST,
  type BetweenResult,
  type GateResult,
  type GatesOverview,
  type OnwardGroup,
  type OnwardResult,
  type PathOptions,
  type PathResult,
  type PathStation,
  type PathStep,
  type PathWay,
  type StartWay,
  type WayFacts,
} from "./lens-path-types.js";
export { hubLevelOf, isHub } from "./lens-path-graph.js";
export { pathFromGates, sideGateOf, sideProjectWord } from "./lens-path-from-gates.js";
export { pathOnward } from "./lens-path-onward.js";
export {
  factsOf,
  hopsText,
  pathSummaryText,
  pathTour,
  startKindWord,
  STEP_TEXT,
  stationNumbers,
  stepText,
  wayReasonText,
  wayText,
  withArticle,
} from "./lens-path-text.js";

// ---------------------------------------------------------------------------------------------------------------
// The three questions

/**
 * The question a scene asks, and its answer. `select` are IDs as the scene holds them, `mode` the scene's `path`
 * (`pathModeOf`). Without relations in the package the answer says `available: false`; the gates need none.
 */
export function pathOf(city: CityPackage, select: readonly string[], mode: PathMode | null | undefined, options: PathOptions = {}, graph: CityGraph | null = cityGraph(city)): PathResult {
  const q = pathModeOf(mode, select.length);
  if (q === "gates") return { mode: "gates", gates: gatesOf(city) };
  if (q === "between") return pathBetween(city, select[0]!, select[1] ?? null, options, graph);
  if (q === "onward") return pathOnward(city, select[0]!, options, graph);
  return pathFromGates(city, select[0]!, options, graph);
}

/** The way from `fromId` to `toId` (types, or all types below a district or city). `toId` null: the second is missing. */
export function pathBetween(city: CityPackage, fromId: string, toId: string | null, options: PathOptions = {}, graph: CityGraph | null = cityGraph(city)): BetweenResult {
  const kinds = kindsOf(options);
  const nodeOfId = graph?.nodeOfId ?? idMap(city);
  const a = buildingsOf(city, nodeOfId, fromId);
  const b = toId === null ? null : buildingsOf(city, nodeOfId, toId);
  const result: BetweenResult = {
    mode: "between",
    available: graph !== null,
    unknown: [...(a ? [] : [fromId]), ...(toId !== null && !b ? [toId] : [])],
    kinds,
    from: a?.buildings ?? [],
    to: b?.buildings ?? [],
    fromNode: a?.node ?? null,
    toNode: b?.node ?? null,
    ways: [],
    equal: 0,
    limited: false,
    back: null,
    same: false,
  };
  if (!graph || !a || !b || a.buildings.length === 0 || b.buildings.length === 0) return result;
  const pg = pathGraphOf(city, graph);
  const mask = kindMask(kinds);
  const inB = marksOf(pg.n, b.buildings);
  if (a.buildings.some((v) => inB[v])) {
    result.same = true;
    return result;
  }
  const found = waysBetween(pg, a.buildings, inB, mask);
  result.ways = found.ways;
  result.equal = found.equal;
  result.limited = found.limited;
  if (result.ways.length === 0) result.back = waysBetween(pg, b.buildings, marksOf(pg.n, a.buildings), mask).ways[0] ?? null;
  return result;
}
