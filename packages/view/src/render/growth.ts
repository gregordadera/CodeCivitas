/**
 * Build-up when a model arrives: which building starts to rise when. Pure logic, no GPU.
 *
 * The renderer animates the rise in the vertex shader from one number per building (its start delay) and one
 * clock uniform, so nothing is rebuilt per frame. This module decides the delays and keeps the clock.
 *
 * - **City by city, south to north.** Cities are laid out by dependency rank with the foundations in the south,
 *   so the city grows in the order it is built on: first what everything depends on, last what only uses.
 * - **Inside a city** a wave runs from the centre to the edges.
 * - **A few seconds in total**, whatever the size: with many cities they start closer together.
 * - **Reload.** If the package before was the full city of the same solution, known buildings stand at once and
 *   only new ones rise.
 */

import { NodeKind, type CityPackage } from "@codecivitas/core";

/** Start value of a building that does not grow: it stands from the first frame. */
export const STANDS = -1e6;
/** Clock value while nothing grows: later than any start. */
export const GROWN = 1e9;

export interface GrowthPlan {
  /** Per node: seconds until the building starts to rise, `STANDS` for everything that does not grow. */
  starts: Float32Array;
  /** How long one building rises. */
  riseSeconds: number;
  /** When the last building stands; 0 if nothing grows. */
  totalSeconds: number;
  /** Number of buildings that rise. */
  growing: number;
  /** City nodes in the order in which they start. */
  cities: number[];
}

export interface GrowthOptions {
  /** The package shown before. A full city of the same solution means a reload: only unknown buildings rise. */
  previous?: CityPackage | null;
  /** Upper bound for the whole build-up in seconds. Default 4.5. */
  maxSeconds?: number;
  /** Default 0.8. */
  riseSeconds?: number;
}

/** Time the wave takes from the centre of a city to its corners. */
const WAVE_SECONDS = 0.7;
/** Longest pause between the starts of two cities. */
const MAX_STAGGER_SECONDS = 0.3;

export function planGrowth(city: CityPackage, options: GrowthOptions = {}): GrowthPlan {
  const n = city.nodeCount;
  const { kind, lot, subtreeEnd } = city;
  const riseSeconds = options.riseSeconds ?? 0.8;
  const maxSeconds = options.maxSeconds ?? 4.5;
  const starts = new Float32Array(n).fill(STANDS);
  const plan: GrowthPlan = { starts, riseSeconds, totalSeconds: 0, growing: 0, cities: [] };

  const previous = options.previous;
  if (previous && previous.stage === "full" && previous.source.solution === city.source.solution) {
    const known = new Set<string>();
    for (let i = 0; i < previous.nodeCount; i++) {
      if (previous.kind[i] === NodeKind.Building) known.add(previous.strings[previous.idRef[i]!]!);
    }
    for (let i = 0; i < n; i++) {
      if (kind[i] !== NodeKind.Building || known.has(city.strings[city.idRef[i]!]!)) continue;
      starts[i] = 0;
      plan.growing++;
    }
    if (plan.growing > 0) plan.totalSeconds = riseSeconds;
    return plan;
  }

  // Cities that have buildings, the southernmost first (z grows south), west to east within a row.
  const cities: number[] = [];
  for (let i = 0; i < n; i++) {
    if (kind[i] !== NodeKind.City) continue;
    for (let j = i + 1; j < subtreeEnd[i]!; j++) {
      if (kind[j] === NodeKind.Building) {
        cities.push(i);
        break;
      }
    }
  }
  const south = (i: number) => lot[i * 4 + 1]! + lot[i * 4 + 3]!;
  cities.sort((a, b) => south(b) - south(a) || lot[a * 4]! - lot[b * 4]! || a - b);
  plan.cities = cities;

  const stagger = cities.length > 1 ? Math.min(MAX_STAGGER_SECONDS, Math.max(0, maxSeconds - riseSeconds - WAVE_SECONDS) / (cities.length - 1)) : 0;
  let last = -1;
  cities.forEach((c, k) => {
    const o = c * 4;
    const cx = lot[o]! + lot[o + 2]! / 2;
    const cz = lot[o + 1]! + lot[o + 3]! / 2;
    const reach = Math.hypot(lot[o + 2]!, lot[o + 3]!) / 2 || 1;
    for (let i = c + 1; i < subtreeEnd[c]!; i++) {
      if (kind[i] !== NodeKind.Building) continue;
      const b = i * 4;
      const distance = Math.hypot(lot[b]! + lot[b + 2]! / 2 - cx, lot[b + 1]! + lot[b + 3]! / 2 - cz);
      const start = k * stagger + WAVE_SECONDS * Math.min(1, distance / reach);
      starts[i] = start;
      if (start > last) last = start;
      plan.growing++;
    }
  });
  // Buildings outside any city (not produced by the layout, but valid in a package) rise with the first city.
  for (let i = 0; i < n; i++) {
    if (kind[i] === NodeKind.Building && starts[i] === STANDS) {
      starts[i] = 0;
      if (last < 0) last = 0;
      plan.growing++;
    }
  }
  if (plan.growing > 0) plan.totalSeconds = last + riseSeconds;
  return plan;
}

/**
 * Start value of a far-view block that is not drawn while a build-up runs, at any time of its clock: some of its
 * buildings stand and some rise, so they are drawn one by one until all stand (`blockGrowth`).
 */
export const HELD = 2e9;

/**
 * The share of its height a building has `seconds` into a build-up, from its start and the time one building takes to
 * rise: 0 until it starts (it is not drawn), then easing out to 1. The vertex shader of the buildings computes the
 * same for what it draws (`three/building-shaders/vertex.ts`); this is for what sits on or at a building and is not
 * drawn by that shader.
 */
export function growthShare(seconds: number, start: number, riseSeconds: number): number {
  const g = Math.min(1, Math.max(0, (seconds - start) / riseSeconds));
  return 1 - (1 - g) * (1 - g) * (1 - g);
}

/** The share of its height every node has now: 1 for a node that stands, and for one that is no building. */
export type GrowthShare = (node: number) => number;

/**
 * The height of something that sits at `y` on or over a building while the building has `share` of its height; `top` is
 * the top of the building when it stands. What is over the top stays as far over it (a sign over the roof, the rail
 * of a scaffold); what is on the wall is at most as high as the wall is (the sign of a floor, a band on the facade).
 */
export function grownHeight(y: number, top: number, share: number): number {
  return y >= top ? y - top * (1 - share) : Math.min(y, top * share);
}

/**
 * The height of the deck of a scaffold a worker stands on while the building has `share` of its height: the worker's
 * own deck (`y`) once the scaffold is that high, before that the highest deck it has. `body` is the height of the walls
 * when the building stands, `lift` the height between two decks (`SCAFFOLD_LIFT`).
 */
export function grownDeck(y: number, body: number, share: number, lift: number): number {
  return Math.min(y, Math.floor((body * share + 0.2) / lift) * lift);
}

/**
 * How a far-view block takes part in a build-up, from the starts of its buildings: it stands where all of them stand,
 * rises with the first where all of them rise, and is held back (`HELD`) where some stand and some rise. A block is
 * one box; it cannot show a building that rises between others that stand.
 */
export function blockGrowth(starts: ArrayLike<number>): number {
  let first = Infinity;
  let standing = false;
  for (let k = 0; k < starts.length; k++) {
    const s = starts[k]!;
    if (s > STANDS) first = Math.min(first, s);
    else standing = true;
  }
  return first === Infinity ? STANDS : standing ? HELD : first;
}

/**
 * Sinking before a build-up of buildings that stand when it is asked for ("grown anew"): for the first `seconds` they
 * go into the ground, all at once, then each rises at its start as always. They sink until the first of them starts to
 * rise at the latest, so `seconds` is at most the smallest start. `starts` are the starts for the time of the
 * sinking: 0 for every building that will rise, the others as they are. Null where nothing sinks.
 */
export function sinkPlan(starts: ArrayLike<number>, sinkSeconds: number): { seconds: number; starts: Float32Array } | null {
  if (!(sinkSeconds > 0)) return null;
  let first = Infinity;
  for (let i = 0; i < starts.length; i++) if (starts[i]! >= 0 && starts[i]! < first) first = starts[i]!;
  const seconds = Math.min(sinkSeconds, first);
  if (first === Infinity || !(seconds > 0)) return null;
  return { seconds, starts: Float32Array.from(starts, (s) => (s >= 0 ? 0 : s)) };
}

/**
 * The clock of a build-up while its buildings sink (`sinkPlan`): it runs back from `riseSeconds` to 0 within
 * `sinkSeconds`. A building that started at 0 so goes from its full height into the ground along the curve it rises
 * by, slowly first, with nothing but this clock changing.
 */
export function sinkClock(seconds: number, sinkSeconds: number, riseSeconds: number): number {
  return riseSeconds * Math.min(1, Math.max(0, 1 - seconds / sinkSeconds));
}

/** Length of a build-up from its start delays: when the last building stands. 0 if nothing grows. */
export function growthSeconds(starts: ArrayLike<number>, riseSeconds: number): number {
  let last = -1;
  for (let i = 0; i < starts.length; i++) if (starts[i]! >= 0 && starts[i]! > last) last = starts[i]!;
  return last < 0 ? 0 : last + riseSeconds;
}

/**
 * Wall clock of one build-up. It ends on a timer and not on a drawn frame, so the build-up also ends in a
 * hidden tab, where the browser hands out no animation frames.
 */
export class GrowthClock {
  private t0 = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waiting: (() => void)[] = [];

  constructor(
    private readonly onEnd: () => void = () => {},
    private readonly now: () => number = () => performance.now(),
  ) {}

  get running(): boolean {
    return this.timer !== null;
  }

  /** Starts (or restarts) the clock. The promise resolves when `totalSeconds` have passed or the clock is stopped. */
  start(totalSeconds: number): Promise<void> {
    this.stop();
    if (!(totalSeconds > 0)) return Promise.resolve();
    this.t0 = this.now();
    this.timer = setTimeout(() => this.stop(), totalSeconds * 1000);
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /** Seconds since the start; `GROWN` while the clock does not run. */
  seconds(): number {
    return this.timer === null ? GROWN : Math.max(0, (this.now() - this.t0) / 1000);
  }

  stop(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.onEnd();
    this.waiting.splice(0).forEach((resolve) => resolve());
  }
}
