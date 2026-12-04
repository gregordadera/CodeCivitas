import { describe, expect, it } from "vitest";
import { ARC_SEGMENTS } from "../src/render/arc-geometry.js";
import {
  BUSY_SHARE,
  COST_HIGH_MS,
  COST_LOW_MS,
  DEFAULT_DETAIL,
  DETAIL,
  DETAIL_LEVELS,
  DETAIL_NAMES,
  DetailGovernor,
  GOVERNOR_DEFAULTS,
  isDetailLevel,
  median,
  pixelRatioFor,
  typical,
  type DetailLevel,
} from "../src/render/detail.js";
import { SIGN_MAX } from "../src/render/labels-layout.js";

describe("table of the graphics levels", () => {
  it("has five levels, and level 3 is the look before there were levels", () => {
    expect(DETAIL_LEVELS).toEqual([1, 2, 3, 4, 5]);
    expect(DEFAULT_DETAIL).toBe(3);
    expect(DETAIL[3]).toEqual({ pixelRatio: { scale: 1, min: 0, max: 2 }, lodPixels: 3, annexPixels: 11, shadows: true, lifeScale: 1, windowReach: 1, signs: SIGN_MAX, arcSegments: ARC_SEGMENTS });
    for (const level of DETAIL_LEVELS) expect(DETAIL_NAMES[level]).not.toBe("");
  });

  it("draws like before at level 3: the pixel ratio of the display, at most 2", () => {
    for (const dpr of [0.8, 1, 1.25, 1.5, 2, 3]) expect(pixelRatioFor(3, dpr)).toBe(Math.min(dpr, 2));
    expect(pixelRatioFor(3, 0)).toBe(1);
    expect(pixelRatioFor(3, Number.NaN)).toBe(1);
  });

  it("gives every level at least as much detail as the one below, in every respect", () => {
    for (let i = 1; i < DETAIL_LEVELS.length; i++) {
      const low = DETAIL[DETAIL_LEVELS[i - 1]!];
      const high = DETAIL[DETAIL_LEVELS[i]!];
      expect(high.lodPixels).toBeLessThan(low.lodPixels);
      expect(high.annexPixels).toBeLessThan(low.annexPixels);
      expect(high.lifeScale).toBeLessThan(low.lifeScale);
      expect(high.windowReach).toBeGreaterThan(low.windowReach);
      expect(high.signs).toBeGreaterThan(low.signs);
      expect(high.arcSegments).toBeGreaterThan(low.arcSegments);
      expect(Number(high.shadows)).toBeGreaterThanOrEqual(Number(low.shadows));
      for (const dpr of [1, 1.25, 1.5, 2, 3]) expect(pixelRatioFor(DETAIL_LEVELS[i]!, dpr)).toBeGreaterThanOrEqual(pixelRatioFor(DETAIL_LEVELS[i - 1]!, dpr));
    }
  });

  it("takes nothing away that has a meaning: every level still shows it, only later", () => {
    for (const level of DETAIL_LEVELS) {
      const d = DETAIL[level];
      // Far-view blocks, annexes, trees, people, cars, windows, signs and arcs all have a finite threshold.
      expect(d.lodPixels).toBeGreaterThan(0);
      expect(Number.isFinite(d.annexPixels)).toBe(true);
      expect(d.lifeScale).toBeGreaterThan(0);
      expect(Number.isFinite(d.lifeScale)).toBe(true);
      expect(d.windowReach).toBeGreaterThan(0);
      expect(d.signs).toBeGreaterThan(0);
      expect(d.arcSegments).toBeGreaterThanOrEqual(16);
    }
  });

  it("keeps the pixel ratio in sensible bounds on every display", () => {
    // An ordinary monitor: softer only at the lowest level, smoother at the two highest.
    expect(DETAIL_LEVELS.map((l) => pixelRatioFor(l, 1))).toEqual([0.75, 1, 1, 1.25, 1.5]);
    // A display with two device pixels per pixel: the lower levels draw fewer of them.
    expect(DETAIL_LEVELS.map((l) => pixelRatioFor(l, 2))).toEqual([1, 1.5, 2, 2, 2.5]);
    for (const level of DETAIL_LEVELS) {
      for (const dpr of [0.5, 1, 1.5, 2, 3, 4]) {
        expect(pixelRatioFor(level, dpr)).toBeGreaterThanOrEqual(0.5);
        expect(pixelRatioFor(level, dpr)).toBeLessThanOrEqual(2.5);
      }
      expect(pixelRatioFor(level, 3, 1.2)).toBeLessThanOrEqual(1.2);
    }
  });

  it("knows what a level is", () => {
    for (const level of DETAIL_LEVELS) expect(isDetailLevel(level)).toBe(true);
    for (const other of [0, 6, 2.5, "3", null, undefined, Number.NaN]) expect(isDetailLevel(other)).toBe(false);
  });
});

/** Plays a governor: frames of a movement at a cost per level, then a rest. */
class Stage {
  now = 0;
  changes: DetailLevel[] = [];
  readonly governor: DetailGovernor;
  constructor(level: DetailLevel = 3) {
    this.governor = new DetailGovernor(level);
  }
  /** Frames per second of the display. */
  hz = 60;
  /** `frames` moving frames at the pace of the display; `cost` says what a frame costs at the level in force. */
  move(frames: number, cost: (level: DetailLevel, frame: number) => number): void {
    for (let i = 0; i < frames; i++) {
      this.now += 1000 / this.hz;
      this.note(this.governor.sample(cost(this.governor.level, i), this.now, 1000 / this.hz));
    }
  }
  rest(ms = 3000): void {
    this.note(this.governor.rest(this.now));
    this.now += ms;
  }
  private note(level: DetailLevel | null): void {
    if (level !== null) this.changes.push(level);
  }
}

/** Deterministic noise in -1..1. */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

describe("automatic of the graphics levels", () => {
  it("takes the median, so single slow frames do not count", () => {
    expect(median([])).toBe(0);
    expect(median([3])).toBe(3);
    expect(median([1, 9, 2, 8])).toBe(5);
    expect(median([4, 4, 4, 40, 4])).toBe(4);
  });

  it("takes the middle half of a window: slow frames do not count, and a clock in whole milliseconds still resolves tenths", () => {
    expect(typical([])).toBe(0);
    expect(typical([3])).toBe(3);
    expect(typical([4, 4, 4, 4, 4, 4, 40, 40])).toBe(4);
    expect(typical([1, 2, 3, 4, 5, 6, 7, 8])).toBe(4.5);
    // Frames of 4.6 ms on a clock that ticks in milliseconds read 4 or 5; the median would say 5.
    const ticks = Array.from({ length: 30 }, (_, i) => (i % 5 < 3 ? 5 : 4));
    expect(median(ticks)).toBe(5);
    expect(typical(ticks)).toBeGreaterThan(4.5);
    expect(typical(ticks)).toBeLessThan(5);
  });

  it("goes up below 5 ms, once the camera rests", () => {
    const stage = new Stage(3);
    stage.move(200, () => 3.5);
    // In the middle of the movement nothing changes.
    expect(stage.governor.level).toBe(3);
    expect(stage.governor.cost).toBe(3.5);
    stage.rest();
    expect(stage.governor.level).toBe(4);
    expect(stage.changes).toEqual([4]);
  });

  it("goes down above 7 ms: at rest, or during a long movement", () => {
    const short = new Stage(3);
    short.move(GOVERNOR_DEFAULTS.settle + GOVERNOR_DEFAULTS.window + 5, () => 9);
    expect(short.governor.level).toBe(3);
    short.rest();
    expect(short.governor.level).toBe(2);

    const long = new Stage(3);
    long.move(600, (level) => (level === 3 ? 9 : 6));
    expect(long.changes).toEqual([2]);
  });

  it("goes one level at a time and waits after every change", () => {
    const stage = new Stage(1);
    for (let i = 0; i < 3; i++) {
      stage.move(40, () => 2);
      stage.rest(0);
    }
    // A level holds for 2 s: three short movements within that time change it once.
    expect(stage.changes).toEqual([2]);
    stage.rest(3000);
    for (let i = 0; i < 6; i++) {
      stage.move(120, () => 2);
      stage.rest(3000);
    }
    expect(stage.changes).toEqual([2, 3, 4, 5]);
    expect(stage.governor.level).toBe(5);
  });

  it("stays between the limits: nothing happens at 6 ms", () => {
    const stage = new Stage(3);
    for (let i = 0; i < 20; i++) {
      stage.move(180, () => 6);
      stage.rest();
    }
    expect(stage.changes).toEqual([]);
    expect(stage.governor.cost).toBe(6);
  });

  it("does not change at the limits themselves", () => {
    const stage = new Stage(3);
    stage.move(300, () => COST_LOW_MS);
    stage.rest();
    stage.move(300, () => COST_HIGH_MS);
    stage.rest();
    expect(stage.changes).toEqual([]);
  });

  it("does not swing with noise around 6 ms", () => {
    const stage = new Stage(3);
    const random = noise(11);
    for (let i = 0; i < 40; i++) {
      // ±0.9 ms of noise, and every 17th frame is three times as slow.
      stage.move(150, (_, frame) => (frame % 17 === 0 ? 18 : 6 + random() * 0.9));
      stage.rest();
    }
    expect(stage.changes).toEqual([]);
  });

  it("does not swing between two levels that lie on either side of the band", () => {
    // Level 3 costs 4.6 ms, level 4 costs 7.6 ms: neither is inside the band.
    const stage = new Stage(3);
    const random = noise(5);
    const cost = (level: DetailLevel) => (level <= 3 ? 4.6 : 7.6) + random() * 0.3;
    for (let i = 0; i < 60; i++) {
      stage.move(150, cost);
      stage.rest();
    }
    // Up once, back once; then it has learned what that step costs.
    expect(stage.changes).toEqual([4, 3]);
    expect(stage.governor.level).toBe(3);
  });

  it("goes up again when the view becomes cheap enough for the step it learned", () => {
    const stage = new Stage(3);
    let near = true;
    // Close to the buildings level 4 is too dear; in the overview both are cheap.
    const cost = (level: DetailLevel) => (near ? (level <= 3 ? 4.6 : 7.6) : level <= 3 ? 2.6 : 4.2);
    for (let i = 0; i < 6; i++) {
      stage.move(150, cost);
      stage.rest();
    }
    expect(stage.governor.level).toBe(3);
    near = false;
    for (let i = 0; i < 6; i++) {
      stage.move(150, cost);
      stage.rest();
    }
    expect(stage.governor.level).toBeGreaterThanOrEqual(4);
    // Back close to the buildings it steps down for good: that is following the view, not swinging.
    near = true;
    const before = stage.changes.length;
    for (let i = 0; i < 20; i++) {
      stage.move(150, cost);
      stage.rest();
    }
    expect(stage.governor.level).toBe(3);
    expect(stage.changes.length - before).toBeLessThanOrEqual(2);
  });

  it("at 60 Hz and faster the limit for stepping down is 7 ms itself", () => {
    expect(BUSY_SHARE * (1000 / 60)).toBeCloseTo(COST_HIGH_MS, 9);
    for (const hz of [60, 75, 120, 144, 240]) {
      const stage = new Stage(3);
      stage.hz = hz;
      stage.move(100, () => 7.3);
      stage.rest();
      expect(stage.changes).toEqual([2]);
    }
  });

  it("does not step down while the card has most of its time to spare: its clock is lowered, its times say little", () => {
    // A remote session with 32 frames per second: 31 ms between two frames.
    const stage = new Stage(3);
    stage.hz = 32;
    for (let i = 0; i < 10; i++) {
      stage.move(150, () => 9);
      stage.rest();
    }
    expect(stage.changes).toEqual([]);
    expect(stage.governor.cost).toBe(9);
    // Once a frame fills that share of the time, the card is at work and too slow.
    stage.move(60, () => 14);
    stage.rest();
    expect(stage.changes).toEqual([2]);
  });

  it("does not walk down the levels when less detail makes the card lower its clock", () => {
    // At 32 frames per second: every step down costs less work, and the card answers with a lower clock, so
    // the milliseconds stay above the limit at every level.
    const stage = new Stage(4);
    stage.hz = 32;
    const cost = (level: DetailLevel) => [0, 6.4, 7.3, 7.1, 7.7, 9][level]!;
    for (let i = 0; i < 20; i++) {
      stage.move(150, cost);
      stage.rest();
    }
    expect(stage.changes).toEqual([]);
  });

  it("still steps down when frames are dropped: then a frame fills the time", () => {
    // 20 ms per frame on a 60 Hz display: every second frame is dropped, 33 ms pass between two.
    const stage = new Stage(3);
    for (let i = 0; i < 100; i++) {
      stage.now += 1000 / 30;
      const next = stage.governor.sample(20, stage.now, 1000 / 30);
      if (next !== null) stage.changes.push(next);
    }
    expect(stage.changes).toEqual([2]);
  });

  it("counts the milliseconds alone while it does not know the pace", () => {
    const governor = new DetailGovernor(3);
    let now = 0;
    for (let i = 0; i < 40; i++) governor.sample(9, (now += 16));
    expect(governor.rest(now)).toBe(2);
  });

  it("stops at the lowest and at the highest level", () => {
    const low = new Stage(1);
    low.move(600, () => 30);
    low.rest();
    expect(low.changes).toEqual([]);
    const high = new Stage(5);
    high.move(600, () => 1);
    high.rest();
    expect(high.changes).toEqual([]);
  });

  it("measures nothing at rest: without frames there is no cost and no change", () => {
    const stage = new Stage(3);
    for (let i = 0; i < 50; i++) stage.rest(10_000);
    expect(stage.governor.cost).toBeNull();
    expect(stage.changes).toEqual([]);
    // Too few frames for a median decide nothing either.
    stage.move(GOVERNOR_DEFAULTS.window - 1, () => 1);
    stage.rest();
    expect(stage.governor.cost).toBeNull();
    expect(stage.changes).toEqual([]);
  });

  it("leaves out the first frames after a change and ignores senseless measurements", () => {
    const stage = new Stage(3);
    stage.move(100, () => 3);
    stage.rest();
    expect(stage.governor.level).toBe(4);
    // The first frames at the new level are slow (programs, buffers): they must not send it back down.
    stage.move(GOVERNOR_DEFAULTS.settle, () => 40);
    stage.move(200, () => 6);
    stage.rest();
    expect(stage.governor.level).toBe(4);
    for (const bad of [0, -1, Number.NaN, Infinity]) expect(stage.governor.sample(bad, stage.now)).toBeNull();
    expect(stage.governor.cost).toBe(6);
  });

  it("starts anew at a level set from outside", () => {
    const stage = new Stage(3);
    stage.move(100, () => 3);
    stage.governor.reset(2);
    expect(stage.governor.level).toBe(2);
    expect(stage.governor.cost).toBeNull();
    stage.rest();
    expect(stage.changes).toEqual([]);
  });
});
