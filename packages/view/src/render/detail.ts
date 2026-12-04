/**
 * Graphics levels: five steps of detail and the automatic that chooses among them by what a frame costs. Pure
 * logic, no DOM and no three.js; the renderer applies a level and feeds the measurements.
 *
 * - **A level never changes what a thing means.** Everything the legend names (windows, doors, annexes of a
 *   building form, parks, people, cars) is there at every level. A lower level shows it later, once it is larger
 *   on screen, and draws fewer pixels; a higher level shows it earlier and draws more. The selection, marks, the
 *   arcs of a lens and the names of landmarks are the same at every level.
 * - **Level 3 is the look before there were levels.** Its numbers are the constants the layers used.
 * - **Auto** (`DetailGovernor`) raises the level while a frame costs less than `COST_LOW_MS` and lowers it while
 *   one costs more than `COST_HIGH_MS`. It only measures while the camera moves: at rest nothing is drawn, so
 *   there is nothing to measure and nothing to decide.
 * - The level belongs to the window. The scene and the protocol do not know it.
 */

import { localTable, messages } from "../i18n/i18n.js";

const m = messages("detail", {
  lowest: { en: "Lowest", de: "Sehr niedrig" },
  low: { en: "Low", de: "Niedrig" },
  medium: { en: "Medium", de: "Mittel" },
  high: { en: "High", de: "Hoch" },
  highest: { en: "Highest", de: "Sehr hoch" },
});

export type DetailLevel = 1 | 2 | 3 | 4 | 5;
/** What the user chose: a fixed level, or the automatic. */
export type DetailSetting = "auto" | DetailLevel;

export const DETAIL_LEVELS: readonly DetailLevel[] = [1, 2, 3, 4, 5];
/** The level of a new window until the automatic has measured, and the look of the city before there were levels of detail. */
export const DEFAULT_DETAIL: DetailLevel = 3;

export interface DetailSettings {
  /**
   * Pixels drawn per CSS pixel: the pixel ratio of the display times `scale`, kept between `min` and `max`. Below
   * the display's own ratio the picture is softer, above it edges are smoother.
   */
  pixelRatio: { scale: number; min: number; max: number };
  /** A tile is drawn as blocks once its mean building is smaller than this many pixels (`lod.ts`). */
  lodPixels: number;
  /** Annexes of the building forms are drawn once the mean building of a tile is this many pixels wide. */
  annexPixels: number;
  /** Soft shadow on the ground around near buildings. Means nothing, so the lowest level leaves it out. */
  shadows: boolean;
  /** Factor for the sizes on screen from which trees, people and cars are drawn: above 1 they appear later. */
  lifeScale: number;
  /** Factor for the distance up to which windows and doors are drawn on a facade: below 1 they appear later. */
  windowReach: number;
  /** Most signs of buildings in one view. Names of landmarks and of the selection do not count. */
  signs: number;
  /** Straight pieces an arc is drawn with. */
  arcSegments: number;
}

export const DETAIL: Readonly<Record<DetailLevel, DetailSettings>> = {
  1: { pixelRatio: { scale: 0.5, min: 0.75, max: 1 }, lodPixels: 6, annexPixels: 26, shadows: false, lifeScale: 2.2, windowReach: 0.6, signs: 12, arcSegments: 24 },
  2: { pixelRatio: { scale: 0.75, min: 1, max: 1.5 }, lodPixels: 4.5, annexPixels: 16, shadows: true, lifeScale: 1.5, windowReach: 0.8, signs: 24, arcSegments: 32 },
  3: { pixelRatio: { scale: 1, min: 0, max: 2 }, lodPixels: 3, annexPixels: 11, shadows: true, lifeScale: 1, windowReach: 1, signs: 36, arcSegments: 48 },
  4: { pixelRatio: { scale: 1.25, min: 1.25, max: 2 }, lodPixels: 2.2, annexPixels: 8, shadows: true, lifeScale: 0.75, windowReach: 1.25, signs: 48, arcSegments: 64 },
  5: { pixelRatio: { scale: 1.5, min: 1.5, max: 2.5 }, lodPixels: 1.5, annexPixels: 6, shadows: true, lifeScale: 0.55, windowReach: 1.5, signs: 60, arcSegments: 96 },
};

/** Short name of a level for menus. */
export const DETAIL_NAMES: Readonly<Record<DetailLevel, string>> = localTable(() => ({ 1: m("lowest"), 2: m("low"), 3: m("medium"), 4: m("high"), 5: m("highest") }));

export function isDetailLevel(value: unknown): value is DetailLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

/** Pixels drawn per CSS pixel at a level, for the pixel ratio of the display. `cap` is an upper bound from outside. */
export function pixelRatioFor(level: DetailLevel, devicePixelRatio: number, cap = Infinity): number {
  const { scale, min, max } = DETAIL[level].pixelRatio;
  const device = devicePixelRatio > 0 && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  return Math.min(cap, Math.max(min, Math.min(max, device * scale)));
}

/** Auto raises the level while a frame costs less than this many milliseconds … */
export const COST_LOW_MS = 5;
/** … and lowers it while one costs more than this. In between it leaves the level alone. */
export const COST_HIGH_MS = 7;
/**
 * … if the frame also takes more than this share of the time between two frames: `COST_HIGH_MS` of the 16.7 ms
 * of a 60 Hz display, so on displays from 60 Hz on the limit is `COST_HIGH_MS` itself.
 *
 * Why a share: a graphics card that is busy for a small part of the time lowers its clock (measured on the
 * reference card: 1733 MHz under load, down to 885 MHz in a remote session with 32 frames per second), and the
 * same frame then costs up to twice as much. Less detail means less load and a lower clock still, so a limit in
 * milliseconds alone walks down to the lowest level on a card that has most of its time to spare. A frame that
 * fills this share of the time comes from a card that is working at speed, and only there the milliseconds say
 * how fast the card is.
 */
export const BUSY_SHARE = COST_HIGH_MS / (1000 / 60);

export interface GovernorOptions {
  /** Frames the cost is taken over. */
  window: number;
  /** Frames left out after a change of level: programs are compiled and buffers filled in them. */
  settle: number;
  /** A lower level is taken in the middle of a movement once it was due for this many frames in a row. */
  sustain: number;
  /** Milliseconds a level holds at least. */
  holdMs: number;
}

export const GOVERNOR_DEFAULTS: GovernorOptions = { window: 30, settle: 8, sustain: 45, holdMs: 2000 };

/** A higher level is taken only if its expected cost stays this far below `COST_HIGH_MS`. */
const HEADROOM = 0.93;

/**
 * The automatic: from the cost of the frames drawn while the camera moves to a level.
 *
 * - The cost is that of the middle half of `window` frames (`typical`), so single slow frames do not count.
 * - Below `COST_LOW_MS` the next higher level is due, above `COST_HIGH_MS` the next lower one (if the frame also
 *   fills `BUSY_SHARE` of the time between two frames). In between nothing happens: that band is what keeps it
 *   from swinging.
 * - A change waits for the camera to come to rest (`rest`), so the picture does not jump in the middle of a
 *   flight. Only a lower level that stays due through a long movement is taken at once: stutter is worse than
 *   one jump.
 * - After a change the first frames are left out, and a new full window is needed before the next change.
 * - It learns what a step costs. A step up that made a frame cost 1.6 times as much is tried again only once the
 *   lower level is cheap enough for that factor, so it does not go up and down at a level boundary.
 */
export class DetailGovernor {
  /** Cost of the last full window in milliseconds (`typical`); null until there is one. */
  cost: number | null = null;

  private current: DetailLevel;
  private readonly samples: number[] = [];
  private readonly intervals: number[] = [];
  private skip = 0;
  private due: DetailLevel | null = null;
  private dueFor = 0;
  private changedAt = -Infinity;
  /** `ratio[k]`: how many times a frame cost at level k + 1 what it cost at level k, as last seen. */
  private readonly ratio = [1, 1, 1, 1, 1];
  /** The change that was last made and the cost before it, until the cost after it is known. */
  private step: { from: DetailLevel; cost: number } | null = null;
  private readonly options: GovernorOptions;

  constructor(level: DetailLevel = DEFAULT_DETAIL, options: Partial<GovernorOptions> = {}) {
    this.current = level;
    this.options = { ...GOVERNOR_DEFAULTS, ...options };
  }

  get level(): DetailLevel {
    return this.current;
  }

  /**
   * One frame drawn while the camera moved, with its cost in milliseconds and the time. `intervalMs` is the
   * time since the frame before it (the pace of the display, or longer if frames were dropped); without it only
   * the milliseconds count. Returns the level to change to at once, or null.
   */
  sample(costMs: number, now: number, intervalMs?: number): DetailLevel | null {
    if (!(costMs > 0) || !Number.isFinite(costMs)) return null;
    if (this.skip > 0) {
      this.skip--;
      return null;
    }
    const { window, sustain } = this.options;
    this.samples.push(costMs);
    if (this.samples.length > window) this.samples.shift();
    if (intervalMs !== undefined && intervalMs > 0 && Number.isFinite(intervalMs)) {
      this.intervals.push(intervalMs);
      if (this.intervals.length > window) this.intervals.shift();
    }
    if (this.samples.length < window) return null;
    const cost = typical(this.samples);
    this.cost = cost;
    this.learn(cost);

    const level = this.current;
    // Without a pace (half a window of intervals at least) the card counts as busy.
    const busy = this.intervals.length * 2 < window || cost > BUSY_SHARE * median(this.intervals);
    let wanted: DetailLevel | null = null;
    if (cost > COST_HIGH_MS && busy && level > 1) wanted = (level - 1) as DetailLevel;
    else if (cost < COST_LOW_MS && level < 5 && cost * this.ratio[level]! < COST_HIGH_MS * HEADROOM) wanted = (level + 1) as DetailLevel;
    if (wanted === this.due) this.dueFor++;
    else {
      this.due = wanted;
      this.dueFor = 0;
    }
    if (wanted !== null && wanted < level && this.dueFor >= sustain && this.held(now)) return this.change(wanted, now);
    return null;
  }

  /** The camera came to rest. Returns the level to change to, or null. */
  rest(now: number): DetailLevel | null {
    if (this.due === null || !this.held(now)) return null;
    return this.change(this.due, now);
  }

  /** Starts anew at a level that was set from outside. What was learned about the steps is kept. */
  reset(level: DetailLevel): void {
    this.current = level;
    this.clear();
    this.step = null;
    this.cost = null;
  }

  private held(now: number): boolean {
    return now - this.changedAt >= this.options.holdMs;
  }

  private change(level: DetailLevel, now: number): DetailLevel {
    this.step = this.cost !== null ? { from: this.current, cost: this.cost } : null;
    this.current = level;
    this.changedAt = now;
    this.clear();
    return level;
  }

  private clear(): void {
    this.samples.length = 0;
    this.intervals.length = 0;
    this.skip = this.options.settle;
    this.due = null;
    this.dueFor = 0;
  }

  /** The first cost after a change says what the step cost. A dearer step is remembered, a cheaper one slowly. */
  private learn(cost: number): void {
    const step = this.step;
    if (!step) return;
    this.step = null;
    const up = this.current > step.from;
    const lower = up ? step.from : this.current;
    if (Math.abs(this.current - step.from) !== 1 || !(step.cost > 0)) return;
    const seen = Math.min(4, Math.max(1, up ? cost / step.cost : step.cost / cost));
    this.ratio[lower] = Math.max(seen, this.ratio[lower]! * 0.9 + seen * 0.1);
  }
}

/**
 * What a window of frames costs: the mean of the middle half of its values. Like the median it ignores single
 * slow (or fast) frames, up to a quarter of them. Unlike the median it still resolves tenths of a millisecond
 * where the clock of the browser ticks in whole milliseconds (Firefox), because it averages over the ticks.
 */
export function typical(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const cut = Math.floor(sorted.length / 4);
  let sum = 0;
  for (let i = cut; i < sorted.length - cut; i++) sum += sorted[i]!;
  return sum / (sorted.length - 2 * cut);
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
