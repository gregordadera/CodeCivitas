/**
 * The lens Path (`lens-path.ts`): its limits, costs and the shapes of its answers.
 */

import type { GatesResult, Start, StartKind } from "./lens-gates.js";
import type { KnownEdgeKind } from "./model.js";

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
export const COUNT_STEPS = 50_000;
/**
 * Variants of the backward search that decide the gates whose best walk passes a type twice (`pathFromGates`): one
 * split, which decides a base class with a context that knows it; and of the search for the way of one such gate.
 */
export const GATE_VARIANTS = 2;
export const GATE_WAY_VARIANTS = 8;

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
