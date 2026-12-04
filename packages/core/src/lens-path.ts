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
 */

import { Flag, NodeKind, type CityPackage } from "./city.js";
import {
  gatesOf,
  isGateKind,
  startAt,
  START_KIND_TEXT,
  type GatesResult,
  type Start,
  type StartKind,
} from "./lens-gates.js";
import { cityGraph, isUncertainBits, kindMask, type CityGraph } from "./lens-graph.js";
import { IMPACT_STAGES, shareText, WIDE_MIN, WIDE_SHARE } from "./lens-impact.js";
import { EDGE_KINDS, type KnownEdgeKind } from "./model.js";
import { pathModeOf, type PathMode } from "./scene.js";
import { cleanTourText, TOUR_LIMITS, TOUR_SCHEMA, type Tour, type TourStation } from "./tour.js";

/** Ways kept per question: the best of the same length, or the nearest gates. */
export const PATH_WAYS = 3;
/** A way around a hub comes first when it is at most this many steps longer than the shortest. */
export const DETOUR_MAX = 1;
/** A hub uses at least this many other types (besides having `hubLevel` dependents). */
export const HUB_FAN_OUT = 10;
/** A hub is used by at least this many types, and by at least `HUB_SHARE` of the types outside tests. */
export const HUB_MIN = 30;
export const HUB_SHARE = 0.02;
/** Stations of the strongest chain of `onward`. */
export const CHAIN_MAX = 8;
/** Direct targets listed by `onward`. */
export const DIRECT_MAX = 6;
/**
 * Variants of the search for a way that passes every type once (`simpleWays`): a walk that passes a type twice
 * splits the search in two (in a generated layered model of 5,000 types about one connected pair in 15 needs it);
 * `limited` says when they ran out.
 */
export const PATH_VARIANTS = 64;
/** Steps of the count of equally short ways; beyond them the count is of walks, which may pass a type twice. */
const COUNT_STEPS = 50_000;
/**
 * Variants of the backward search that decide the gates whose best walk passes a type twice (`pathFromGates`): one
 * split, which decides a base class with a context that knows it; and of the search for the way of one such gate.
 */
const GATE_VARIANTS = 2;
const GATE_WAY_VARIANTS = 8;

/** What the lens can and cannot tell, one sentence each: the legend and `look` name them. */
export const PATH_LIMITS = [
  "An approximation over type relations: each station refers to the next, which does not mean that one call leads to the next at run time.",
  "Members are not followed: a type may refer to the next from a member the way never reaches.",
  "A call through an interface or a base type is followed on to every type that implements it (dispatch); which one runs is decided at run time.",
  "Only the types of this solution: packages, other solutions and callers from outside are not in the model.",
] as const;

/**
 * Score of a step by its best kind, lower is better: a call is the chain itself, an injection or an event hands over
 * control, inheritance runs code of the base, a use only names the type.
 */
export const STEP_COST: Readonly<Record<KnownEdgeKind, number>> = { call: 0, inject: 1, event: 1, inherit: 2, use: 3 };
/** Added for a step that only uncertain relations carry (reflection, dynamic calls, unresolved injection). */
export const UNCERTAIN_COST = 6;
/** A dispatch step: 2, plus one per doubling of the implementations (at most 4 more). */
export const DISPATCH_COST = 2;
/**
 * Added for a station in the middle of a way: a hub, a gate, a test, generated code; and up to `used` for a type that
 * many use (by its share of `hubLevel`), so that of two ways of the same length the one through the more specific
 * types comes first.
 */
export const STATION_COST = { hub: 6, gate: 4, test: 8, generated: 4, used: 2 } as const;

const KINDS = EDGE_KINDS.length;
const DISPATCH_BIT = 1 << (2 * KINDS);
const DISPATCH_UNCERTAIN = 1 << (2 * KINDS + 1);
const RELATION_BITS = (1 << (2 * KINDS)) - 1;
const INHERIT = 1 << EDGE_KINDS.indexOf("inherit");

/** One step of a way: the relation from the station before to this one. */
export interface PathStep {
  /**
   * The kind the step goes by (`STEP_COST`), or `dispatch`: the station before is an interface or a base type and
   * this one implements or derives from it. `inherit` is the step up from a type to its base.
   */
  kind: KnownEdgeKind | "dispatch";
  /** All kinds of relations between the two (from the station before to this one) that the question follows. */
  kinds: KnownEdgeKind[];
  /** Only uncertain relations carry the step. */
  uncertain: boolean;
  /** Code locations of the relations from the station before to this one (0 for a pure dispatch step). */
  locations: number;
  /** Dispatch: how many types implement or derive from the station before. */
  implementations?: number;
}

export interface PathStation {
  node: number;
  /** The step that leads here; null for the first station. */
  step: PathStep | null;
  /** City and district (or city) of the building. */
  city: number;
  holder: number;
}

export interface PathWay {
  stations: PathStation[];
  /** Steps (stations minus one). */
  hops: number;
  /** Lower is better (`STEP_COST`, `STATION_COST`). */
  score: number;
  /** This way goes round a hub that the shortest way runs through: the node of the hub. */
  around?: number;
}

/** What a way consists of, for the reasons in the texts. */
export interface WayFacts {
  calls: number;
  uses: number;
  /** Steps of the other kinds (inherit, inject, event), together and each. */
  others: number;
  injections: number;
  events: number;
  inherits: number;
  uncertain: number;
  dispatch: number;
  /** Stations in the middle that are hubs, tests, gates. */
  hubs: number[];
  tests: number[];
  gates: number[];
}

interface Common {
  /** The package carries the relations (`cityGraph`). */
  available: boolean;
  /** IDs of the selection the package does not know. */
  unknown: string[];
  /** Kinds followed; null = all. Dispatch steps are followed with any choice. */
  kinds: KnownEdgeKind[] | null;
}

export interface BetweenResult extends Common {
  mode: "between";
  /** Buildings of the first and the second selected symbol (types, or all types below a district or city). */
  from: number[];
  to: number[];
  /** The selected nodes themselves (building, district, city); null when not given or not known. */
  fromNode: number | null;
  toNode: number | null;
  /**
   * Best first: a way round a hub before the shortest through it, then by score. Each passes every type once (a walk
   * that comes back to a type is no way). Empty: no way.
   */
  ways: PathWay[];
  /**
   * Ways of the shortest length (different sequences of types, saturating at 1e15; a number, not a list), also when
   * the first way goes round a hub. 0 without a way. Exact up to about 50,000; beyond that the count of walks, which
   * may include some that pass a type twice (so at most that many).
   */
  equal: number;
  /**
   * The search ran out of variants (`PATH_VARIANTS`) before it was certain: without a way there may be one, with one a
   * shorter or a better one may exist. Very rare (many interfaces in cycles between the two).
   */
  limited: boolean;
  /** Without a way from the first to the second: the best way back, or null. */
  back: PathWay | null;
  /** The two selections share a type: the way has no step. */
  same: boolean;
}

/** A start (gate, other root or test) and its way to the selection. */
export interface StartWay {
  node: number;
  /** The kind of the start; "test" for a type in a test project. */
  kind: StartKind | "test";
  /** The start from `gatesOf`, null for a test. */
  start: Start | null;
  way: PathWay;
}

export interface GateResult extends Common {
  mode: "gate";
  /** Buildings of the selection. */
  to: number[];
  toNode: number | null;
  /** A building of the selection is itself a gate or another root (a gate first). */
  self: Start | null;
  /** The selection holds tests only: they are starts of their own, no gate leads to them. */
  test: boolean;
  /** The nearest gates with their ways, nearest first, at most `PATH_WAYS`; none whose way runs through a nearer gate. */
  gates: StartWay[];
  /** The nearest other roots (public API, declared ...) and tests: they matter when no gate reaches it. */
  roots: StartWay[];
  tests: StartWay[];
  /**
   * With top-level statements (`GatesResult.topLevel`): the nearest of the types they most likely start, with their
   * ways (kind `entry`, `start` null), nearest first, at most `PATH_WAYS`. The program starts in a file without a
   * type, so these ways begin one step after the real start.
   */
  entered: StartWay[];
  /**
   * The selection is one of the types the top-level statements most likely start (`TopLevelStart.entered`): it needs
   * no gate. Its ways are still searched (a gate may reach it as well).
   */
  enteredSelf: boolean;
  /**
   * How many gates, other roots, tests and types the top-level statements start reach the selection over a way that
   * passes every type once. A start whose walks all pass a type twice counts only if a split of the search cannot
   * decide it (`GATE_VARIANTS`), and the others are decided only without a gate (the texts give them only then).
   */
  reached: { gates: number; roots: number; tests: number; entered: number };
  /** Gates in the solution. */
  gateCount: number;
  /**
   * When the nearest gate (`gates[0]`) lies in a side project (`sideProjectWord`: probes, tools, samples, benchmarks
   * ...): the nearest gate in another project, if one reaches the selection; it may be one of
   * `gates`. The shortest way is still the first; this one says how the application itself gets there. Absent
   * otherwise.
   */
  main?: StartWay;
}

/**
 * The word of a side project by its name, or null: a project named `*.Probes.*`, `*.Tools`, `*.Samples`,
 * `*.Benchmarks` (and the like) holds programs beside the application. At the same distance the lens Path prefers a
 * gate of the application (UI, Console, Web, Host, Api ...) to one of a side project, and names the nearest one outside
 * side projects when only those are nearest.
 */
export function sideProjectWord(project: string): string | null {
  for (const part of project.split(/[.\-_ ]/)) {
    const w = SIDE_PROJECT_WORDS[part.toLowerCase()];
    if (w) return w;
  }
  return null;
}

const SIDE_PROJECT_WORDS: Readonly<Record<string, string>> = {
  probe: "probe",
  probes: "probe",
  tool: "tool",
  tools: "tool",
  sample: "sample",
  samples: "sample",
  example: "example",
  examples: "example",
  demo: "demo",
  demos: "demo",
  benchmark: "benchmark",
  benchmarks: "benchmark",
  bench: "benchmark",
  playground: "playground",
  sandbox: "sandbox",
  experiment: "experiment",
  experiments: "experiment",
  spike: "spike",
  spikes: "spike",
  prototype: "prototype",
  prototypes: "prototype",
};

/** Name parts of the projects of an application that is run: their gates come first at the same distance. */
const MAIN_PROJECT_PARTS = new Set(["ui", "console", "cli", "web", "host", "api", "app", "server", "desktop", "wpf", "winforms", "maui", "blazor", "service", "worker", "gui"]);

/** The side project a gate's way starts in (`sideProjectWord`), or null: its word and the project's label. */
export function sideGateOf(city: CityPackage, g: StartWay): { word: string; project: string } | null {
  const c = g.way.stations[0]?.city ?? -1;
  if (c < 0) return null;
  const project = city.strings[city.labelRef[c]!]!;
  const word = sideProjectWord(project);
  return word ? { word, project } : null;
}

/** 0 for a gate of the application by its project's name, 2 for a side project, 1 otherwise. */
function projectStanding(project: string): number {
  if (sideProjectWord(project) !== null) return 2;
  return project.split(/[.\-_ ]/).some((p) => MAIN_PROJECT_PARTS.has(p.toLowerCase())) ? 0 : 1;
}

export interface OnwardGroup {
  node: number;
  types: number;
  tests: number;
}

export interface OnwardResult extends Common {
  mode: "onward";
  from: number[];
  fromNode: number | null;
  /** Per node: distance from the selection (1 or more), 0 otherwise. Saturates at 65,535. */
  distance: Uint16Array;
  /** Per node: 0..1 for the dusk: the selection 1, then by stage; stage 3 recedes when wide. */
  emphasis: Float32Array;
  /** Types outside test projects per stage 1 to 3 (index 0 unused). */
  stages: number[];
  types: number;
  tests: number;
  /** Of `types` and `tests`, reached only over uncertain steps. */
  uncertain: number;
  /** `types` over the types outside tests and outside the selection. */
  share: number;
  /** The types outside tests and outside the selection: what `share` is measured against. */
  solution: number;
  wide: boolean;
  maxDistance: number;
  /** Direct targets, strongest step first, at most `DIRECT_MAX`. */
  direct: PathStation[];
  /** The strongest chain from the selection: at each station the strongest step to a type not yet on it, no tests. */
  chain: PathWay;
  /** Cities reached, most first. */
  cities: OnwardGroup[];
}

/** The lens without a selection: the gates. */
export interface GatesOverview {
  mode: "gates";
  gates: GatesResult | null;
}

export type PathResult = BetweenResult | GateResult | OnwardResult | GatesOverview;

export interface PathOptions {
  /** Kinds of relations to follow (`Focus.kinds`); none or empty: all. Dispatch steps are followed with any choice. */
  kinds?: readonly KnownEdgeKind[] | null;
}

// ---------------------------------------------------------------------------------------------------------------
// The merged graph: one entry per pair of types and direction, both directions, with the dispatch steps.

interface PathGraph {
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
const How = { Plain: 0, Up: 1, Down: 2 } as const;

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

function pathGraphOf(city: CityPackage, graph: CityGraph): PathGraph {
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

const isStartGate = (gates: GatesResult, v: number) => {
  const s = startAt(gates, v);
  return !!s && isGateKind(s.kind);
};

/** A hub of the package (see the module text); false without relations. */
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
function stepCosts(pg: PathGraph, mask: number, certainOnly: boolean): StepCosts {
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
function stepOf(pg: PathGraph, bits: number, mask: number, locations: number, base: number, how: number): PathStep {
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
// Breadth-first by layers over states.
//
// A state is a node and one bit (`2 * node + bit`). In a forward search the bit says that the step into the node went
// up to a base type: no dispatch step may follow. In a backward search it says that the step out of the node goes
// down (dispatch): the step into it may not go up. The state without the bit allows more, so a node gets the bit only
// where that is cheaper, and never in a later layer than without it.

/**
 * The two ways to go on from state bit `f` over the entry with costs `c[at..at+3]`: into state bit 0 (cheapest
 * allowed way that does not set the bit) and into bit 1 (the way that sets it, only if cheaper, or whenever it is
 * possible with `force1`: the state without the bit is forbidden). Written to `T`.
 */
const T = new Int8Array(4);
function transitions(c: Int8Array, at: number, out: boolean, f: number, force1 = false): void {
  const plain = c[at]!;
  const up = c[at + 1]!;
  const down = c[at + 2]!;
  let h0 = -1;
  let c0 = -1;
  let h1 = -1;
  let c1 = -1;
  if (plain >= 0) {
    h0 = How.Plain;
    c0 = plain;
  }
  if (out) {
    // Forward: up sets the bit; down is allowed from bit 0 only.
    if (down >= 0 && f === 0 && (c0 < 0 || down < c0)) {
      h0 = How.Down;
      c0 = down;
    }
    if (up >= 0 && (c0 < 0 || up < c0)) {
      h1 = How.Up;
      c1 = up;
    }
  } else {
    // Backward: down sets the bit; up is allowed from bit 0 only.
    if (up >= 0 && f === 0 && (c0 < 0 || up < c0)) {
      h0 = How.Up;
      c0 = up;
    }
    if (down >= 0 && (c0 < 0 || down < c0)) {
      h1 = How.Down;
      c1 = down;
    }
  }
  if (force1 && h1 < 0) {
    const sets = out ? up : down;
    if (sets >= 0) {
      h1 = out ? How.Up : How.Down;
      c1 = sets;
    }
  }
  T[0] = h0;
  T[1] = c0;
  T[2] = h1;
  T[3] = c1;
}

interface SearchOptions {
  out: boolean;
  mask: number;
  /** Labels kept per state, 1 or more (distances alone: `reach`). */
  k: number;
  /** Nodes the search does not go beyond (a test is a start, never a station in the middle of a gate's way). */
  noExpand?: Uint8Array;
  /** Nodes that may not be stations in the middle. */
  blocked?: Uint8Array;
  /** Only these nodes may be reached (besides the seeds): the nodes on some shortest way. */
  allowed?: Uint8Array;
  /** Stops at the first layer that holds a node of it (its labels are complete then). */
  stopAt?: Uint8Array;
  /** Follows certain relations only. */
  certainOnly?: boolean;
  /** States (`2 * node + bit`) that may not be entered: the variants of the search for a way without repeats. */
  forbidden?: Uint8Array;
}

interface Search {
  /** Per state: layer plus one; 0 = not reached. */
  layer: Int32Array;
  /** Labels per state (`k` each): score, the state and label before, the entry of the step and how it was taken. */
  score: Int32Array;
  pred: Int32Array;
  predLabel: Uint8Array;
  entry: Int32Array;
  how: Uint8Array;
  labels: Uint8Array;
  k: number;
  out: boolean;
  /** The last layer searched. */
  depth: number;
}

interface ScoredBuffers {
  layer: Int32Array;
  score: Int32Array;
  pred: Int32Array;
  predLabel: Uint8Array;
  entry: Int32Array;
  how: Uint8Array;
  labels: Uint8Array;
}

/**
 * Buffers of the searches, one set per number of labels and two for distances, kept per graph. A search's result is
 * read before the next search of the same kind starts (the functions below take the ways out first), so they can be
 * reused; JavaScript runs one question at a time.
 */
const scored = new WeakMap<PathGraph, Map<number, ScoredBuffers>>();
const reached = new WeakMap<PathGraph, { layer: Int32Array; queue: Int32Array }[]>();

function scoredBuffers(pg: PathGraph, k: number): ScoredBuffers {
  let byK = scored.get(pg);
  if (!byK) scored.set(pg, (byK = new Map()));
  let b = byK.get(k);
  if (!b) {
    const states = pg.n * 2;
    b = {
      layer: new Int32Array(states),
      score: new Int32Array(states * k),
      pred: new Int32Array(states * k),
      predLabel: new Uint8Array(states * k),
      entry: new Int32Array(states * k),
      how: new Uint8Array(states * k),
      labels: new Uint8Array(states),
    };
    byK.set(k, b);
  }
  return b;
}

function reachBuffers(pg: PathGraph, slot: number): { layer: Int32Array; queue: Int32Array } {
  let list = reached.get(pg);
  if (!list) reached.set(pg, (list = []));
  let b = list[slot];
  if (!b) list[slot] = b = { layer: new Int32Array(pg.n * 2), queue: new Int32Array(pg.n * 2) };
  return b;
}

function search(pg: PathGraph, seeds: readonly number[], o: SearchOptions): Search {
  const k = o.k;
  const kk = Math.max(1, k);
  // Buffers kept with the graph (a question at L would otherwise allocate about 13 MB); only what is read before it is
  // written is cleared: the layers and the label counts.
  const buf = scoredBuffers(pg, kk);
  const { layer: layerOf, score, pred, predLabel, entry, how, labels } = buf;
  layerOf.fill(0);
  labels.fill(0);
  const start = o.out ? pg.outStart : pg.inStart;
  const next = o.out ? pg.outTo : pg.inFrom;
  const costs = stepCosts(pg, o.mask, o.certainOnly === true);
  const c = o.out ? costs.out : costs.in;
  const seed = new Uint8Array(pg.n);
  let frontier: number[] = [];
  for (const v of seeds) {
    if (seed[v]) continue;
    seed[v] = 1;
    const st = 2 * v;
    layerOf[st] = 1;
    if (k > 0) {
      labels[st] = 1;
      score[st * k] = 0;
      predLabel[st * k] = 0;
      how[st * k] = 0;
      pred[st * k] = -1;
      entry[st * k] = -1;
    }
    frontier.push(st);
  }
  let depth = 0;
  const blocked = o.blocked;
  const noExpand = o.noExpand;
  const allowed = o.allowed;
  const forbidden = o.forbidden;
  while (frontier.length > 0) {
    if (o.stopAt && frontier.some((st) => o.stopAt![st >> 1])) break;
    const layer: number[] = [];
    const L = depth + 2;
    for (const st of frontier) {
      const v = st >> 1;
      const f = st & 1;
      if (!seed[v] && ((blocked && blocked[v]) || (noExpand && noExpand[v]))) continue;
      const middle = seed[v] ? 0 : pg.stationCost[v]!;
      for (let e = start[v]!, end = start[v + 1]!; e < end; e++) {
        const u = next[e]!;
        if (allowed && !allowed[u]) continue;
        const no0 = forbidden !== undefined && forbidden[2 * u] === 1;
        transitions(c, 3 * e, o.out, f, no0);
        if (T[0]! >= 0 && !no0) relax(2 * u, st, e, T[0]!, T[1]! + middle);
        if (T[2]! >= 0 && !(forbidden && forbidden[2 * u + 1])) relax(2 * u + 1, st, e, T[2]!, T[3]! + middle);
      }
    }
    frontier = layer;
    depth++;

    function relax(to: number, from: number, e: number, h: number, cost: number): void {
      const d = layerOf[to]!;
      if (d !== 0 && d !== L) return;
      if (to & 1) {
        // The state with the bit allows less: not where the node was reached without it before (or, with distances
        // only, at all). The state without the bit is reached even after the one with it: it allows more.
        const other = layerOf[to ^ 1]!;
        if (other !== 0 && (other < L || k === 0)) return;
      }
      if (d === 0) {
        layerOf[to] = L;
        layer.push(to);
      }
      if (k === 0) return;
      for (let j = 0; j < labels[from]!; j++) insert(to, score[from * k + j]! + cost, from, j, e, h);
    }
  }
  return { layer: layerOf, score, pred, predLabel, entry, how, labels, k: kk, out: o.out, depth };

  /** The walks of label `ja` at state `a` and label `jb` at state `b` (same layer) pass the same nodes. */
  function sameNodes(a: number, ja: number, b: number, jb: number): boolean {
    while (a >= 0 && b >= 0) {
      if (a >> 1 !== b >> 1) return false;
      if (a === b && ja === jb) return true;
      const ia = a * k + ja;
      const ib = b * k + jb;
      a = pred[ia]!;
      ja = predLabel[ia]!;
      b = pred[ib]!;
      jb = predLabel[ib]!;
    }
    return a < 0 && b < 0;
  }

  function insert(to: number, s: number, from: number, j: number, e: number, h: number): void {
    const base = to * k;
    let m = labels[to]!;
    if (m === k && s >= score[base + k - 1]!) return;
    // The same nodes by another state before (a step taken as a use and as an inheritance): only the cheaper one is
    // kept, as every way on from here is the same way for both.
    for (let i = 0; i < m; i++) {
      if (!sameNodes(pred[base + i]!, predLabel[base + i]!, from, j)) continue;
      if (score[base + i]! <= s) return;
      for (let q = i; q < m - 1; q++) {
        score[base + q] = score[base + q + 1]!;
        pred[base + q] = pred[base + q + 1]!;
        predLabel[base + q] = predLabel[base + q + 1]!;
        entry[base + q] = entry[base + q + 1]!;
        how[base + q] = how[base + q + 1]!;
      }
      m--;
      break;
    }
    if (m < k) m++;
    let p = m - 1;
    while (p > 0 && score[base + p - 1]! > s) {
      score[base + p] = score[base + p - 1]!;
      pred[base + p] = pred[base + p - 1]!;
      predLabel[base + p] = predLabel[base + p - 1]!;
      entry[base + p] = entry[base + p - 1]!;
      how[base + p] = how[base + p - 1]!;
      p--;
    }
    score[base + p] = s;
    pred[base + p] = from;
    predLabel[base + p] = j;
    entry[base + p] = e;
    how[base + p] = h;
    labels[to] = m;
  }
}

interface ReachOptions {
  out: boolean;
  mask: number;
  certainOnly?: boolean;
  noExpand?: Uint8Array;
  blocked?: Uint8Array;
  /** Stops at the first layer that holds a node of it. */
  stopAt?: Uint8Array;
  /** Searches no deeper than this many steps. */
  maxDepth?: number;
  /** Which of the two kept buffers (two distance searches are read together). */
  slot: 0 | 1;
  /** States that may not be entered (`SearchOptions.forbidden`). */
  forbidden?: Uint8Array;
}

/**
 * Distances only, the same states and steps as `search` with a lean loop: the reach of `onward`, the count of the
 * gates that reach a type, and the two probes that narrow the search for a way to the nodes on a shortest one.
 */
function reach(pg: PathGraph, seeds: readonly number[], o: ReachOptions): Search {
  const { layer: layerOf, queue } = reachBuffers(pg, o.slot);
  layerOf.fill(0);
  const seed = new Uint8Array(pg.n);
  const start = o.out ? pg.outStart : pg.inStart;
  const next = o.out ? pg.outTo : pg.inFrom;
  const c = (o.out ? stepCosts(pg, o.mask, o.certainOnly === true).out : stepCosts(pg, o.mask, o.certainOnly === true).in);
  const { blocked, noExpand, stopAt, forbidden } = o;
  const maxDepth = o.maxDepth ?? Infinity;
  let tail = 0;
  for (const v of seeds) {
    if (seed[v]) continue;
    seed[v] = 1;
    layerOf[2 * v] = 1;
    queue[tail++] = 2 * v;
  }
  // Forward the step up sets the bit and forbids a dispatch after it; backward the dispatch sets it and forbids up.
  const setsBit = o.out ? How.Up : How.Down;
  const bitForbids = o.out ? How.Down : How.Up;
  let head = 0;
  let depth = 0;
  while (head < tail) {
    const layerEnd = tail;
    if (stopAt) {
      let hit = false;
      for (let i = head; i < layerEnd && !hit; i++) if (stopAt[queue[i]! >> 1]) hit = true;
      if (hit) break;
    }
    if (depth >= maxDepth) break;
    const L = depth + 2;
    for (; head < layerEnd; head++) {
      const st = queue[head]!;
      const v = st >> 1;
      const f = st & 1;
      if (!seed[v] && ((blocked && blocked[v]) || (noExpand && noExpand[v]))) continue;
      for (let e = start[v]!, end = start[v + 1]!; e < end; e++) {
        const u = next[e]!;
        const at = 3 * e;
        // Into the state without the bit: plain, or the way that the bit would forbid when we are without it.
        const free = c[at]! >= 0 || (c[at + bitForbids]! >= 0 && f === 0);
        const no0 = forbidden !== undefined && forbidden[2 * u] === 1;
        if (free && !no0) {
          const s0 = 2 * u;
          if (layerOf[s0] === 0) {
            layerOf[s0] = L;
            queue[tail++] = s0;
          }
        } else if (c[at + setsBit]! >= 0 && !(forbidden && forbidden[2 * u + 1])) {
          const s1 = 2 * u + 1;
          if (layerOf[s1] === 0 && layerOf[s1 - 1] === 0) {
            layerOf[s1] = L;
            queue[tail++] = s1;
          }
        }
      }
    }
    depth++;
  }
  const none = new Int32Array(0);
  return { layer: layerOf, score: none, pred: none, predLabel: new Uint8Array(0), entry: none, how: new Uint8Array(0), labels: new Uint8Array(0), k: 1, out: o.out, depth };
}

/** The layer at which a node was reached in either state, -1 if not. */
function nodeDist(s: Search, v: number): number {
  const a = s.layer[2 * v]!;
  const b = s.layer[2 * v + 1]!;
  if (a === 0 && b === 0) return -1;
  return (a === 0 ? b : b === 0 ? a : Math.min(a, b)) - 1;
}

/** The labels of a node at its layer, both states, best first. */
function nodeLabels(s: Search, v: number): { st: number; j: number; score: number }[] {
  const d = nodeDist(s, v);
  const out: { st: number; j: number; score: number }[] = [];
  if (d < 0) return out;
  for (const st of [2 * v, 2 * v + 1]) {
    if (s.layer[st] !== d + 1) continue;
    for (let j = 0; j < s.labels[st]!; j++) out.push({ st, j, score: s.score[st * s.k + j]! });
  }
  return out.sort((a, b) => a.score - b.score || a.st - b.st || a.j - b.j);
}

/** The way of label `j` at state `st`: from the seed to its node (forward), or from its node to the seed (backward). */
function wayOf(pg: PathGraph, s: Search, st: number, j: number, mask: number): PathWay {
  const nodes: number[] = [];
  const entries: number[] = [];
  const hows: number[] = [];
  let x = st;
  let l = j;
  while (x >= 0) {
    nodes.push(x >> 1);
    const i = x * s.k + l;
    entries.push(s.entry[i]!);
    hows.push(s.how[i]!);
    l = s.predLabel[i]!;
    x = s.pred[i]!;
  }
  const g = pg.graph;
  const station = (node: number, step: PathStep | null): PathStation => ({ node, step, city: g.cityOf[node]!, holder: g.holderOf[node]! });
  const stations: PathStation[] = [];
  if (s.out) {
    // Forward: the nodes run from the end back to the seed; entries[i] is the step into nodes[i].
    nodes.reverse();
    entries.reverse();
    hows.reverse();
    for (let i = 0; i < nodes.length; i++) {
      const e = entries[i]!;
      stations.push(station(nodes[i]!, e < 0 ? null : stepOf(pg, pg.outBits[e]!, mask, pg.outLoc[e]!, nodes[i - 1]!, hows[i]!)));
    }
  } else {
    // Backward: the nodes run in way order, from the start to the seed. entries[t] is the entry (in the incoming CSR of
    // nodes[t + 1]) of the relation nodes[t] → nodes[t + 1]: the step into nodes[t + 1].
    for (let t = 0; t < nodes.length; t++) {
      const e = t > 0 ? entries[t - 1]! : -1;
      stations.push(station(nodes[t]!, e < 0 ? null : stepOf(pg, pg.inBits[e]!, mask, pg.inLoc[e]!, nodes[t - 1]!, hows[t - 1]!)));
    }
  }
  return { stations, hops: stations.length - 1, score: s.score[st * s.k + j]! };
}

const sameWay = (a: PathWay, b: PathWay) => a.stations.length === b.stations.length && a.stations.every((s, i) => s.node === b.stations[i]!.node);

// ---------------------------------------------------------------------------------------------------------------
// The three questions

function buildingsOf(city: CityPackage, nodeOfId: Map<string, number>, id: string): { node: number; buildings: number[] } | null {
  const node = nodeOfId.get(id);
  if (node === undefined) return null;
  if (city.kind[node] === NodeKind.Building) return { node, buildings: [node] };
  const buildings: number[] = [];
  for (let i = node, end = city.subtreeEnd[node]!; i < end; i++) if (city.kind[i] === NodeKind.Building) buildings.push(i);
  return { node, buildings };
}

function idMap(city: CityPackage): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < city.nodeCount; i++) m.set(city.strings[city.idRef[i]!]!, i);
  return m;
}

const kindsOf = (o: PathOptions): KnownEdgeKind[] | null => (o.kinds && o.kinds.length > 0 ? EDGE_KINDS.filter((k) => o.kinds!.includes(k)) : null);
const marksOf = (n: number, nodes: readonly number[]) => {
  const m = new Uint8Array(n);
  for (const v of nodes) m[v] = 1;
  return m;
};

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

interface Between {
  ways: PathWay[];
  equal: number;
  /** The variants ran out (`PATH_VARIANTS`) before the shortest way that passes every type once was certain. */
  limited: boolean;
}

/**
 * One variant of the search: is there a walk at all with the forbidden states, and how long? Distances only, cheap.
 * Then backward from the target as deep as that, and the search with labels only over the nodes whose two distances
 * add up to no more than the length: the nodes on a shortest walk (a few hundred instead of the whole solution). The
 * backward distances ignore the forbidden states: they can only be shorter, so no node of a shortest walk is left out.
 */
function walksTo(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked: Uint8Array | undefined, forbidden: Uint8Array | undefined): Search | null {
  const opt = { ...(blocked ? { blocked } : {}), ...(forbidden ? { forbidden } : {}) };
  const probe = reach(pg, seeds, { out: true, mask, stopAt: target, slot: 0, ...opt });
  const D = probe.depth;
  let reached = false;
  for (let u = 0; u < pg.n && !reached; u++) if (target[u] && D > 0 && nodeDist(probe, u) === D) reached = true;
  if (!reached) return null;
  const targets: number[] = [];
  for (let u = 0; u < pg.n; u++) if (target[u]) targets.push(u);
  const back = reach(pg, targets, { out: false, mask, maxDepth: D, slot: 1, ...(blocked ? { blocked } : {}) });
  const allowed = new Uint8Array(pg.n);
  for (let v = 0; v < pg.n; v++) {
    const f = nodeDist(probe, v);
    const b = nodeDist(back, v);
    if (f >= 0 && b >= 0 && f + b <= D) allowed[v] = 1;
  }
  return search(pg, seeds, { out: true, mask, k: PATH_WAYS, stopAt: target, allowed, ...opt });
}

/**
 * The steps of a shortest walk on from state `st` (layer `L` of the forward search `s`), each node sequence once:
 * into the state without the bit wherever the step allows it (it allows more), into the one with it only where the
 * step can only go up. Calls `visit` with the next state.
 */
function walkSteps(pg: PathGraph, s: Search, c: Int8Array, st: number, isSeed: Uint8Array, blocked: Uint8Array | undefined, forbidden: Uint8Array | undefined, visit: (to: number) => void): void {
  const v = st >> 1;
  const f = st & 1;
  if (!isSeed[v] && blocked && blocked[v]) return;
  const L = s.layer[st]!;
  for (let e = pg.outStart[v]!, end = pg.outStart[v + 1]!; e < end; e++) {
    const u = pg.outTo[e]!;
    const no0 = forbidden !== undefined && forbidden[2 * u] === 1;
    transitions(c, 3 * e, true, f, no0);
    if (T[0]! >= 0 && !no0) {
      if (s.layer[2 * u] === L + 1) visit(2 * u);
    } else if (c[3 * e + How.Up]! >= 0 && !(forbidden && forbidden[2 * u + 1]) && s.layer[2 * u + 1] === L + 1) visit(2 * u + 1);
  }
}

/**
 * The equally short ways of a variant: the walks of the shortest length counted backward (each node sequence once),
 * then those that pass every type once listed into `seen` while `budget` lasts. Returns the walks (saturating at
 * 1e15) and whether the list is complete.
 */
function countWays(pg: PathGraph, s: Search, seeds: readonly number[], target: Uint8Array, mask: number, blocked: Uint8Array | undefined, forbidden: Uint8Array | undefined, seen: Set<string>, budget: { steps: number }): { walks: number; complete: boolean } {
  const D = s.depth;
  const c = stepCosts(pg, mask, false).out;
  const isSeed = marksOf(pg.n, seeds);
  const byLayer: number[][] = Array.from({ length: D + 2 }, () => []);
  for (let st = 0; st < 2 * pg.n; st++) {
    const l = s.layer[st]!;
    if (l > 0 && l <= D + 1) byLayer[l]!.push(st);
  }
  const count = new Map<number, number>();
  for (const st of byLayer[D + 1]!) if (target[st >> 1]) count.set(st, 1);
  for (let L = D; L >= 1; L--) {
    for (const st of byLayer[L]!) {
      let sum = 0;
      walkSteps(pg, s, c, st, isSeed, blocked, forbidden, (to) => (sum += count.get(to) ?? 0));
      if (sum > 0) count.set(st, Math.min(1e15, sum));
    }
  }
  let walks = 0;
  for (const st of byLayer[1]!) walks = Math.min(1e15, walks + (count.get(st) ?? 0));
  if (walks > budget.steps) {
    budget.steps = 0;
    return { walks, complete: false };
  }
  let complete = true;
  const onWay = new Uint8Array(pg.n);
  const nodes: number[] = [];
  const walk = (st: number): void => {
    if (--budget.steps < 0) {
      complete = false;
      return;
    }
    if (s.layer[st] === D + 1) {
      seen.add(nodes.join(","));
      return;
    }
    const next: number[] = [];
    walkSteps(pg, s, c, st, isSeed, blocked, forbidden, (to) => {
      if ((count.get(to) ?? 0) > 0 && !onWay[to >> 1]) next.push(to);
    });
    for (const to of next) {
      if (!complete) return;
      onWay[to >> 1] = 1;
      nodes.push(to >> 1);
      walk(to);
      nodes.pop();
      onWay[to >> 1] = 0;
    }
  };
  for (const st of byLayer[1]!) {
    if (!complete) break;
    if ((count.get(st) ?? 0) === 0) continue;
    onWay[st >> 1] = 1;
    nodes.push(st >> 1);
    walk(st);
    nodes.pop();
    onWay[st >> 1] = 0;
  }
  return { walks, complete };
}

/**
 * The states reached forward from `starts` over every step a walk may take with the forbidden states (both states of
 * a node where both are possible: a reach, no layers). For the test whether a variant can use a node at all.
 */
function stateReach(pg: PathGraph, starts: readonly number[], mask: number, isSeed: Uint8Array, blocked: Uint8Array | undefined, forbidden: Uint8Array): Uint8Array {
  const c = stepCosts(pg, mask, false).out;
  const seen = new Uint8Array(2 * pg.n);
  const queue: number[] = [];
  for (const st of starts) if (!forbidden[st] && !seen[st]) (seen[st] = 1), queue.push(st);
  for (let h = 0; h < queue.length; h++) {
    const st = queue[h]!;
    const v = st >> 1;
    if (!isSeed[v] && blocked && blocked[v]) continue;
    for (let e = pg.outStart[v]!, end = pg.outStart[v + 1]!; e < end; e++) {
      const u = pg.outTo[e]!;
      const at = 3 * e;
      const s0 = 2 * u;
      if ((c[at]! >= 0 || (c[at + How.Down]! >= 0 && (st & 1) === 0)) && !forbidden[s0] && !seen[s0]) (seen[s0] = 1), queue.push(s0);
      if (c[at + How.Up]! >= 0 && !forbidden[s0 + 1] && !seen[s0 + 1]) (seen[s0 + 1] = 1), queue.push(s0 + 1);
    }
  }
  return seen;
}

/**
 * Whether a walk from the seeds to the target can pass state `st` in the variant `forbidden` (walks, so more than
 * ways): if not, no way of the variant passes its node, and the variant holds no way that its sibling of the split
 * does not hold.
 */
function canPass(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked: Uint8Array | undefined, forbidden: Uint8Array, st: number): boolean {
  const isSeed = marksOf(pg.n, seeds);
  if (!stateReach(pg, seeds.map((v) => 2 * v), mask, isSeed, blocked, forbidden)[st]) return false;
  if (!isSeed[st >> 1] && blocked && blocked[st >> 1]) return false;
  const on = stateReach(pg, [st], mask, isSeed, blocked, forbidden);
  for (let u = 0; u < pg.n; u++) if (target[u] && (on[2 * u] || on[2 * u + 1])) return true;
  return false;
}

/** The first node a way passes twice, -1 if none. */
function repeatedNode(w: PathWay): number {
  const seen = new Set<number>();
  for (const s of w.stations) {
    if (seen.has(s.node)) return s.node;
    seen.add(s.node);
  }
  return -1;
}

/**
 * The shortest ways from the seeds to the target that pass every type once, the best `PATH_WAYS` by score. The
 * search over states may find a shorter walk that passes a type twice: up from `S` to its interface `I` (the state
 * with the bit), round a cycle back to `I` (without it) and down to an implementation. Cutting the loop is no way, as
 * a step up is never followed by a dispatch. Then the search splits into two variants that cannot hold that walk but
 * hold every way that passes `I` once: `I` only reached without the bit, and `I` only reached with it. Each variant is
 * a search as before, the shortest first, until no variant can be shorter than the ways found (branch and bound;
 * `PATH_VARIANTS` at most, `limited` when they run out). Without such walks it is one search, as before.
 */
function simpleWays(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked?: Uint8Array, o: { variants?: number; count?: boolean } = {}): Between {
  const most = o.variants ?? PATH_VARIANTS;
  const open: { forbidden: Uint8Array | undefined; bound: number }[] = [{ forbidden: undefined, bound: 0 }];
  let best = Infinity;
  let found: PathWay[] = [];
  let variants = 0;
  let limited = false;
  // The count of equally short ways per length, as a variant may hold a way of its length only below its labels.
  const counts = new Map<number, { seen: Set<string>; exact: boolean; walks: number }>();
  const budget = { steps: COUNT_STEPS };
  while (open.length > 0) {
    let at = 0;
    // The lowest bound first, of equal bounds the last split (depth first: a way is found after a few splits, not after
    // all variants of one depth).
    for (let i = 1; i < open.length; i++) if (open[i]!.bound <= open[at]!.bound) at = i;
    if (open[at]!.bound > best) break;
    if (variants === most) {
      // A variant left could hold a shorter way, or a better one of the same length.
      limited = true;
      break;
    }
    const { forbidden } = open.splice(at, 1)[0]!;
    variants++;
    const s = walksTo(pg, seeds, target, mask, blocked, forbidden);
    if (!s || s.depth > best) continue;
    const labels: { st: number; j: number; score: number }[] = [];
    for (let u = 0; u < pg.n; u++) if (target[u] && nodeDist(s, u) === s.depth) labels.push(...nodeLabels(s, u));
    labels.sort((x, y) => x.score - y.score || x.st - y.st || x.j - y.j);
    let twice = -1;
    const mine: PathWay[] = [];
    for (const l of labels) {
      const w = wayOf(pg, s, l.st, l.j, mask);
      const again = repeatedNode(w);
      if (again >= 0) {
        // The labels below this one may hide better ways that pass every type once: split, unless enough came first.
        if (twice < 0 && mine.length < PATH_WAYS) twice = again;
        continue;
      }
      if (!mine.some((x) => sameWay(x, w))) mine.push(w);
    }
    if (mine.length > 0 && s.depth < best) {
      best = s.depth;
      found = [];
    }
    for (const w of mine) {
      const same = found.findIndex((x) => sameWay(x, w));
      if (same < 0) found.push(w);
      else if (w.score < found[same]!.score) found[same] = w;
    }
    if (o.count !== false) {
      let count = counts.get(s.depth);
      if (!count) counts.set(s.depth, (count = { seen: new Set(), exact: true, walks: 0 }));
      const counted = countWays(pg, s, seeds, target, mask, blocked, forbidden, count.seen, budget);
      count.exact &&= counted.complete;
      count.walks = Math.max(count.walks, counted.walks);
    }
    if (twice >= 0) {
      // Two variants: the node only without the bit (the state with it forbidden), and only with it. Ways that do not
      // pass the node are in both; where one variant cannot pass the node at all (a walk into it cannot go on to the
      // target), it holds nothing the other does not, and only the other is searched. So a node that leads only round
      // its cycle (an interface used by a context it uses) costs one variant, not a doubling.
      const kids = [1, 0].map((bit) => {
        const f = forbidden ? forbidden.slice() : new Uint8Array(2 * pg.n);
        f[2 * twice + bit] = 1;
        return { f, other: 2 * twice + (1 - bit) };
      });
      const useless = kids.map((k) => !canPass(pg, seeds, target, mask, blocked, k.f, k.other));
      kids.forEach((k, i) => {
        if (useless[i] && !useless[1 - i]!) return;
        if (useless[i] && i === 1) return;
        open.push({ forbidden: k.f, bound: s.depth });
      });
    }
  }
  found.sort((x, y) => x.score - y.score);
  const count = counts.get(best);
  const equal = !count || found.length === 0 ? 0 : count.exact ? count.seen.size : Math.max(count.seen.size, count.walks);
  return { ways: found.slice(0, PATH_WAYS), equal, limited };
}

function waysBetween(pg: PathGraph, seeds: readonly number[], target: Uint8Array, mask: number, blocked?: Uint8Array): Between {
  const found = simpleWays(pg, seeds, target, mask, blocked);
  if (blocked || found.ways.length === 0) return found;
  // The trap: the best way runs through a hub. Search round the hubs; a way at most DETOUR_MAX longer comes first.
  let ways = found.ways;
  const hubs = ways[0]!.stations.slice(1, -1).map((st) => st.node).filter((v) => pg.hub[v]);
  if (hubs.length > 0) {
    const around = simpleWays(pg, seeds, target, mask, pg.hub).ways[0];
    if (around && around.hops <= ways[0]!.hops + DETOUR_MAX) {
      around.around = hubs[0]!;
      ways = [around, ...ways.filter((w) => !sameWay(w, around))].slice(0, PATH_WAYS);
    }
  }
  return { ...found, ways };
}

/** The ways from the nearest gates to `toId` (a type, or all types below a district or city). */
export function pathFromGates(city: CityPackage, toId: string, options: PathOptions = {}, graph: CityGraph | null = cityGraph(city)): GateResult {
  const kinds = kindsOf(options);
  const nodeOfId = graph?.nodeOfId ?? idMap(city);
  const b = buildingsOf(city, nodeOfId, toId);
  const gates = gatesOf(city);
  const result: GateResult = {
    mode: "gate",
    available: graph !== null,
    unknown: b ? [] : [toId],
    kinds,
    to: b?.buildings ?? [],
    toNode: b?.node ?? null,
    self: null,
    test: false,
    gates: [],
    roots: [],
    tests: [],
    entered: [],
    enteredSelf: false,
    reached: { gates: 0, roots: 0, tests: 0, entered: 0 },
    gateCount: gates?.total.gates ?? 0,
  };
  if (!b || b.buildings.length === 0 || !gates) return result;
  for (const v of b.buildings) {
    const s = startAt(gates, v);
    if (s && (!result.self || (isGateKind(s.kind) && !isGateKind(result.self.kind)))) result.self = s;
  }
  result.test = b.buildings.every((v) => gates.test[v] === 1);
  if (result.test) return result;
  result.enteredSelf = b.buildings.some((v) => gates.topLevel?.entered.includes(v) === true);
  if (!graph) return result;
  const pg = pathGraphOf(city, graph);
  const mask = kindMask(kinds);
  const inSelection = marksOf(pg.n, b.buildings);
  // Backward from the selection with labels, as deep as it goes: tests are starts and never stations in the middle.
  const s = search(pg, b.buildings, { out: false, mask, k: 1, noExpand: gates.test });
  type Candidate = { v: number; d: number; st: number; score: number; start: Start | null; way?: PathWay };
  const candidates: Candidate[] = [];
  // A start whose best walk passes a type twice may still have a way: certain only after the split below.
  const unsure: { v: number; twice: number }[] = [];
  // The types top-level statements most likely start: starts as well, after the gates.
  const entered = new Uint8Array(pg.n);
  for (const v of gates.topLevel?.entered ?? []) entered[v] = 1;
  const kindOf = (v: number): "gates" | "roots" | "tests" | "entered" => {
    const start = startAt(gates, v);
    return start ? (isGateKind(start.kind) ? "gates" : "roots") : gates.test[v] ? "tests" : "entered";
  };
  const stamp = new Int32Array(pg.n);
  let mark = 0;
  // The best label of a start (one per state) and the node its walk passes twice, without building the way.
  const bestOf = (t: Search, v: number): { st: number; score: number; twice: number } | null => {
    const d = nodeDist(t, v);
    if (d < 1) return null;
    let st = -1;
    for (const x of [2 * v, 2 * v + 1]) if (t.layer[x] === d + 1 && t.labels[x]! > 0 && (st < 0 || t.score[x]! < t.score[st]!)) st = x;
    if (st < 0) return null;
    mark++;
    let twice = -1;
    for (let x = st, l = 0; x >= 0 && twice < 0; ) {
      const node = x >> 1;
      if (stamp[node] === mark) twice = node;
      stamp[node] = mark;
      const i = x * t.k + l;
      l = t.predLabel[i]!;
      x = t.pred[i]!;
    }
    return { st, score: t.score[st]!, twice };
  };
  for (let v = 0; v < pg.n; v++) {
    if (inSelection[v] || s.layer[2 * v]! + s.layer[2 * v + 1]! === 0) continue;
    const start = startAt(gates, v);
    if (!start && !gates.test[v] && !entered[v]) continue;
    const best = bestOf(s, v);
    if (!best) continue;
    candidates.push({ v, d: nodeDist(s, v), st: best.st, score: best.score, start });
    if (best.twice < 0) result.reached[kindOf(v)]++;
    else unsure.push({ v, twice: best.twice });
  }
  // At the same distance a gate of the application before one of a side project.
  const standingOf = new Map<number, number>();
  const standing = (v: number): number => {
    const c = graph.cityOf[v]!;
    if (c < 0) return 1;
    let s = standingOf.get(c);
    if (s === undefined) standingOf.set(c, (s = projectStanding(city.strings[city.labelRef[c]!]!)));
    return s;
  };
  const order = (x: Candidate, y: Candidate) => x.d - y.d || standing(x.v) - standing(y.v) || x.score - y.score || x.v - y.v;
  candidates.sort(order);
  // Searches for a replacement, at most a few per question (each may split).
  let replaced = 0;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    const which = kindOf(c.v);
    const kind: StartKind | "test" = c.start ? c.start.kind : which === "entered" ? "entry" : "test";
    const list = result[which === "gates" ? "gates" : which === "roots" ? "roots" : which === "tests" ? "tests" : "entered"];
    if (list.length >= PATH_WAYS) continue;
    // The labels of `s` are read here, so the search for a replacement below uses other buffers (more labels).
    const way = c.way ?? wayOf(pg, s, c.st, 0, mask);
    if (!c.way && repeatedNode(way) >= 0) {
      // The shortest walk from this start passes a type twice: its shortest way that passes every type once, forward
      // from the start, takes its place by its length.
      if (replaced >= PATH_WAYS + 1) continue;
      replaced++;
      const simple = simpleWays(pg, [c.v], inSelection, mask, gates.test, { variants: GATE_WAY_VARIANTS, count: false }).ways[0];
      if (simple) {
        const again: Candidate = { ...c, d: simple.hops, score: simple.score, way: simple };
        let at = i + 1;
        while (at < candidates.length && order(candidates[at]!, again) <= 0) at++;
        candidates.splice(at, 0, again);
      }
      continue;
    }
    // A gate whose way runs through another gate adds nothing: that gate is nearer.
    if (list === result.gates && way.stations.slice(1, -1).some((st) => isStartGate(gates, st.node))) continue;
    list.push({ node: c.v, kind, start: c.start, way });
  }
  // The nearest gate lies in a side project: the nearest gate elsewhere, with its way (the labels of `s` are still
  // those of the search above).
  if (result.gates.length > 0 && standing(result.gates[0]!.node) === 2) {
    const listed = result.gates.find((g) => standing(g.node) !== 2);
    if (listed) result.main = listed;
    for (const c of listed ? [] : candidates) {
      if (kindOf(c.v) !== "gates" || standing(c.v) === 2) continue;
      const way = c.way ?? wayOf(pg, s, c.st, 0, mask);
      if (!c.way && repeatedNode(way) >= 0) continue;
      if (way.stations.slice(1, -1).some((st) => isStartGate(gates, st.node) && standing(st.node) !== 2)) continue;
      result.main = { node: c.v, kind: c.start!.kind, start: c.start, way };
      break;
    }
  }
  // The unsure starts, all at once: the backward search splits at the type passed twice most often (both variants
  // as for two types, `simpleWays`), and a start counts once its best walk in a variant passes every type once. A
  // base class with a context that knows it makes every derived class unsure, and one split decides them all. The
  // labels of `s` are not read after this.
  const open: { forbidden: Uint8Array; starts: number[]; twice: number }[] = [];
  const split = (forbidden: Uint8Array | undefined, list: { v: number; twice: number }[]) => {
    const often = new Map<number, number>();
    for (const u of list) often.set(u.twice, (often.get(u.twice) ?? 0) + 1);
    let x = -1;
    for (const [node, k] of often) if (x < 0 || k > often.get(x)! || (k === often.get(x)! && node < x)) x = node;
    for (const bit of [1, 0]) {
      const f = forbidden ? forbidden.slice() : new Uint8Array(2 * pg.n);
      f[2 * x + bit] = 1;
      open.push({ forbidden: f, starts: list.map((u) => u.v), twice: x });
    }
  };
  // Only the count the texts give is decided: the gates, or without a gate the other roots and tests. The others
  // count as reaching (a walk does reach them).
  const gateOnly = result.reached.gates > 0 || unsure.some((u) => kindOf(u.v) === "gates");
  const decide = unsure.filter((u) => (kindOf(u.v) === "gates") === gateOnly);
  for (const u of unsure) if ((kindOf(u.v) === "gates") !== gateOnly) result.reached[kindOf(u.v)]++;
  const counted = new Uint8Array(pg.n);
  if (decide.length > 0) split(undefined, decide);
  let variants = 0;
  while (open.length > 0 && variants < GATE_VARIANTS) {
    const { forbidden, starts } = open.pop()!;
    variants++;
    const left = starts.filter((v) => !counted[v]);
    if (left.length === 0) continue;
    const t = search(pg, b.buildings, { out: false, mask, k: 1, noExpand: gates.test, forbidden });
    const still: { v: number; twice: number }[] = [];
    for (const v of left) {
      const best = bestOf(t, v);
      if (!best) continue;
      const twice = best.twice;
      if (twice >= 0) still.push({ v, twice });
      else {
        counted[v] = 1;
        result.reached[kindOf(v)]++;
      }
    }
    if (still.length > 0) split(forbidden, still);
  }
  // Unsure starts the variants did not decide count as reaching: a walk does reach them (rare).
  if (open.length > 0) {
    const rest = new Set<number>();
    for (const o of open) for (const v of o.starts) if (!counted[v]) rest.add(v);
    for (const v of rest) result.reached[kindOf(v)]++;
  }
  return result;
}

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

// ---------------------------------------------------------------------------------------------------------------
// Facts and words

/** What a way consists of: kinds of steps, uncertain and dispatch steps, hubs, gates and tests in the middle. */
export function factsOf(city: CityPackage, way: PathWay): WayFacts {
  const gates = gatesOf(city);
  const graph = cityGraph(city);
  const pg = graph ? pathGraphOf(city, graph) : null;
  const f: WayFacts = { calls: 0, uses: 0, others: 0, injections: 0, events: 0, inherits: 0, uncertain: 0, dispatch: 0, hubs: [], tests: [], gates: [] };
  way.stations.forEach((s, i) => {
    const st = s.step;
    if (st) {
      if (st.kind === "call") f.calls++;
      else if (st.kind === "use") f.uses++;
      else if (st.kind === "dispatch") f.dispatch++;
      else {
        f.others++;
        if (st.kind === "inject") f.injections++;
        else if (st.kind === "event") f.events++;
        else f.inherits++;
      }
      if (st.uncertain) f.uncertain++;
    }
    if (i > 0 && i < way.stations.length - 1) {
      if (pg && pg.hub[s.node]) f.hubs.push(s.node);
      if (city.flags[s.node]! & Flag.Test) f.tests.push(s.node);
      if (gates && isStartGate(gates, s.node)) f.gates.push(s.node);
    }
  });
  return f;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** Words of a step between two stations: "A calls B", "A inherits from B", "A is implemented by B" (dispatch). */
export const STEP_TEXT: Record<KnownEdgeKind | "dispatch", string> = {
  call: "calls",
  use: "uses",
  inherit: "inherits from",
  inject: "gets injected",
  event: "handles or raises an event of",
  dispatch: "is implemented by",
};

/** "calls (12 locations)", "is implemented by (one of 3), uncertain". */
export function stepText(step: PathStep): string {
  let text = STEP_TEXT[step.kind];
  if (step.kind === "dispatch") {
    if (step.implementations && step.implementations > 1) text += ` (one of ${fmt(step.implementations)})`;
  } else if (step.locations > 0) text += ` (${plural(step.locations, "location")})`;
  return step.uncertain ? `${text}, uncertain` : text;
}

/** Why a way ranks where it does, in a few words: "only calls", "2 calls, 1 use, 1 dispatch step; 1 uncertain step". */
export function wayReasonText(f: WayFacts, hops: number): string {
  const parts: string[] = [];
  if (hops > 0 && f.calls === hops) parts.push("only calls");
  else {
    const kinds: string[] = [];
    if (f.calls > 0) kinds.push(plural(f.calls, "call"));
    if (f.injections > 0) kinds.push(plural(f.injections, "injection"));
    if (f.events > 0) kinds.push(plural(f.events, "event"));
    if (f.inherits > 0) kinds.push(f.inherits === 1 ? "1 inheritance" : `${fmt(f.inherits)} inheritances`);
    if (f.uses > 0) kinds.push(plural(f.uses, "use"));
    if (f.dispatch > 0) kinds.push(plural(f.dispatch, "dispatch step"));
    if (kinds.length > 0) parts.push(kinds.join(", "));
  }
  if (f.uncertain > 0) parts.push(plural(f.uncertain, "uncertain step"));
  if (f.hubs.length > 0) parts.push(`through ${plural(f.hubs.length, "hub")}`);
  if (f.gates.length > 0) parts.push(`through ${plural(f.gates.length, "gate")}`);
  if (f.tests.length > 0) parts.push(`through ${plural(f.tests.length, "test")}`);
  return parts.join("; ");
}

/** "3 steps". */
export const hopsText = (hops: number) => plural(hops, "step");

/** The words of a start kind or "test". */
export const startKindWord = (k: StartKind | "test") => (k === "test" ? "test" : START_KIND_TEXT[k].one);
/** "an entry point", "a request gate". */
export const withArticle = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
const reachText = (n: number, of: number) => `${fmt(n)} of ${plural(of, "gate")} ${n === 1 ? "reaches" : "reach"} it`;

/** The sentence of the filter bar and of `show` for each question. `name` gives the label of a node. */
export function pathSummaryText(city: CityPackage, r: PathResult, name: (node: number) => string = (v) => city.strings[city.labelRef[v]!]!): string {
  if (r.mode === "gates") {
    if (!r.gates) return "no buildings yet";
    const t = r.gates.total;
    const top = r.gates.topLevel ? plural(r.gates.topLevel.files, "entry point") + " without a type" : "";
    if (t.gates === 0 && t.roots === 0) return top ? `no gate a type carries; ${top}` : "no gates known";
    return `${plural(t.gates, "gate")}${t.roots > 0 ? `, ${plural(t.roots, "other root")}` : ""}${top ? `, ${top}` : ""}`;
  }
  if (r.unknown.length > 0) return `not in the city: ${r.unknown.join(", ")}`;
  if (r.mode === "between" && r.toNode === null) return "select a second symbol: the way leads from the first to the second";
  if (r.mode === "gate" && r.test) return "it is a test: tests are starts of their own, no gate leads to them";
  if (r.mode === "gate" && !r.available && r.self) return `it is itself ${withArticle(startKindWord(r.self.kind))}`;
  if (!r.available) return "relations not known in this package";
  if (r.mode === "between") {
    if (r.same) return "the two selections share a type";
    const from = name(r.fromNode!);
    const to = name(r.toNode!);
    const round = (w: PathWay) => (w.around !== undefined ? ` round the hub ${name(w.around)}` : "");
    if (r.ways.length === 0 && r.limited) return `no way from ${from} to ${to} found within the search limit`;
    if (r.ways.length === 0) return r.back ? `no way from ${from} to ${to}; from ${to} to ${from} in ${hopsText(r.back.hops)}${round(r.back)}` : `no way between ${from} and ${to} in either direction`;
    const w = r.ways[0]!;
    if (w.around !== undefined) {
      const through = r.ways.find((x) => x.around === undefined);
      return `${hopsText(w.hops)} from ${from} to ${to}${round(w)}${through ? ` (${hopsText(through.hops)} through it)` : ""}`;
    }
    const more = r.equal > 1 ? `, ${r.equal >= 1e15 ? "very many" : fmt(r.equal)} equally short` : "";
    return `${hopsText(w.hops)} from ${from} to ${to}${more}${r.limited ? "; the search stopped at its limit" : ""}`;
  }
  if (r.mode === "gate") {
    const self = r.self ? `it is itself ${withArticle(startKindWord(r.self.kind))}` : "";
    if (r.gates.length > 0) {
      const g = r.gates[0]!;
      const side = sideGateOf(city, g);
      const where = side ? ` of the ${side.word} project ${side.project}` : "";
      const main = side && r.main ? ` (from the application: ${hopsText(r.main.way.hops)} from the ${startKindWord(r.main.kind)} ${name(r.main.node)})` : "";
      return `${self ? `${self}; ` : ""}${hopsText(g.way.hops)} from the ${startKindWord(g.kind)} ${name(g.node)}${where}${main}; ${reachText(r.reached.gates, r.gateCount)}`;
    }
    if (self) return self;
    if (r.enteredSelf) return "no gate a type carries reaches it, and it needs none: the top-level statements most likely start it";
    if (r.entered.length > 0) return `no gate a type carries reaches it; ${hopsText(r.entered[0]!.way.hops)} from ${name(r.entered[0]!.node)}, which the top-level statements most likely start`;
    if (r.roots.length > 0) return `no gate reaches it; ${hopsText(r.roots[0]!.way.hops)} from the ${startKindWord(r.roots[0]!.kind)} ${name(r.roots[0]!.node)}`;
    if (r.tests.length > 0) return `no gate reaches it, only tests: ${hopsText(r.tests[0]!.way.hops)} from ${name(r.tests[0]!.node)}`;
    return "no gate, root or test reaches it over type relations";
  }
  if (r.types === 0 && r.tests === 0) return "it depends on no other type of the solution";
  const s = r.stages;
  const parts = r.wide
    ? `${fmt(s[1]!)} direct, ${fmt(s[2]!)} at distance 2 and ${fmt(s[3]!)} more at distance 3 or more, ${shareText(r.share, r.solution)}`
    : [`${fmt(s[1]!)} direct`, ...(s[2]! > 0 || s[3]! > 0 ? [`${fmt(s[2]!)} at distance 2`] : []), ...(s[3]! > 0 ? [`${fmt(s[3]!)} at distance 3 or more (up to ${r.maxDistance})`] : [])].join(", ");
  return `leads to ${plural(r.types, "type")} (${parts})${r.tests > 0 ? `, ${plural(r.tests, "test")}` : ""}`;
}

/** One way in a line: "A = id → calls B = id → uses C = id". `named` gives the name (with ID) of a node. */
export function wayText(way: PathWay, named: (node: number) => string): string {
  return way.stations.map((s, i) => (i === 0 || !s.step ? named(s.node) : `${STEP_TEXT[s.step.kind]}${s.step.uncertain ? " (uncertain)" : ""} ${named(s.node)}`)).join(" → ");
}

/**
 * A tour along a way (`codecivitas.tour/0.1`, origin `generated`), for a later button "Walk this path": one station
 * per station of the way. Each shows the whole way (lens Path, the first and the last station selected, question
 * `between`), frames its station and marks it with its number and step; the text says where the step leads, with the
 * names as code, and the last station says that it is an approximation. A way longer than a tour holds
 * (`TOUR_LIMITS.stations`) keeps its first stations and its last, and says which are left out. Not wired to the tour
 * player here.
 */
export function pathTour(city: CityPackage, way: PathWay, title?: string): Tour {
  const id = (v: number) => city.strings[city.idRef[v]!]!;
  const label = (v: number) => city.strings[city.labelRef[v]!]!;
  // A name as code; one with a backtick stays plain text, as a code mark ends at the first backtick.
  const code = (v: number) => (label(v).includes("`") ? label(v) : `\`${label(v)}\``);
  const first = way.stations[0]!.node;
  const last = way.stations[way.stations.length - 1]!.node;
  const total = way.stations.length;
  const max = TOUR_LIMITS.stations;
  // The stations of the way in the tour: all, or the first max - 1 and the last.
  const shown = total <= max ? way.stations.map((_, i) => i) : [...Array.from({ length: max - 1 }, (_, i) => i), total - 1];
  const gap = total > max ? `stations ${max} to ${total - 1}` : "";
  const stations: TourStation[] = shown.map((i) => {
    const s = way.stations[i]!;
    const where = s.city >= 0 ? ` in ${code(s.city)}` : "";
    const before = i > 0 ? way.stations[i - 1]!.node : -1;
    let text: string;
    if (i === 0) {
      text = `The way starts at ${code(s.node)}${where}. ${hopsText(way.hops)} lead to ${code(last)}.`;
      if (gap) text += ` A tour holds ${max} stations: this one shows the first ${max - 1} and the last, ${gap} are left out.`;
    } else {
      const step = s.step!;
      const how = step.kind === "dispatch" ? `${code(before)} is implemented by ${code(s.node)}${step.implementations && step.implementations > 1 ? `, one of ${fmt(step.implementations)} implementations` : ""}` : `${code(before)} ${STEP_TEXT[step.kind]} ${code(s.node)}${step.locations > 0 ? ` at ${plural(step.locations, "place")}` : ""}`;
      const skipped = gap && i === total - 1 ? ` (${gap} are left out)` : "";
      text = `Station ${i + 1} of ${total}${skipped}: ${how}${where}.${step.uncertain ? " The provider marks this relation as uncertain." : ""}`;
      if (i === total - 1) text += "\n\nAn approximation over type relations: the way shows which type refers to which, not what runs at run time.";
    }
    const mark = i === 0 ? "1 · start" : `${i + 1} · ${s.step ? STEP_TEXT[s.step.kind] : ""}`;
    return {
      title: `${i + 1}. ${label(s.node)}`.slice(0, TOUR_LIMITS.stationTitle),
      scene: { select: [id(first), id(last)], lens: "path", path: "between", camera: { frame: [id(s.node)], distance: "building" }, marks: [{ at: id(s.node), text: mark }] },
      text: cleanTourText(text, TOUR_LIMITS.text),
      symbols: [...new Set([id(s.node), ...(before >= 0 ? [id(before)] : [])])],
    };
  });
  return {
    schema: TOUR_SCHEMA,
    title: cleanTourText(title ?? `From ${label(first)} to ${label(last)}`, TOUR_LIMITS.title),
    lang: "en",
    level: "developer",
    origin: "generated",
    stations,
  };
}

/** Per node the station number (1-based) on the way, 0 elsewhere: the numbers on the arcs of the view. */
export function stationNumbers(n: number, way: PathWay | null | undefined): Uint16Array {
  const out = new Uint16Array(n);
  way?.stations.forEach((s, i) => (out[s.node] = Math.min(0xffff, i + 1)));
  return out;
}
