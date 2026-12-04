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
