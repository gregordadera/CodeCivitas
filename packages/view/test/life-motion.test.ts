import { describe, expect, it } from "vitest";
import {
  carHash,
  carLook,
  FLOW_COLORS,
  FlowFlag,
  flowPattern,
  glslMod,
  lifeStands,
  loopLength,
  loopMotion,
  loopPoint,
  MotionKind,
  motionAt,
  rightLane,
  STILL_CLEAR,
  STILL_SWAY,
  stillSpread,
  walkMotion,
  wayFlow,
  type FlowInstance,
} from "../src/render/life-motion.js";
import { LIFE_VERTEX } from "../src/render/three/town-shaders.js";
import { CAR_COLORS } from "../src/render/town-colors.js";

/** The cars of a flow that are seen at clock t: where, which car, and how large. */
function seenAt(cars: readonly FlowInstance[], t: number) {
  return cars.map((c) => motionAt(c.x, c.z, c.heading, c.motion, t)).filter((s) => s.scale > 0);
}

describe("walking", () => {
  const m = walkMotion(10, 1, 3, 2);

  it("goes to and fro along the front and rests at both ends", () => {
    const cycle = 2 * 10 + 2 * 2;
    for (let t = 0; t < 2 * cycle; t += 0.25) {
      const p = motionAt(5, 7, 0, m, t);
      expect(p.z).toBe(7);
      expect(p.x).toBeGreaterThanOrEqual(5);
      expect(p.x).toBeLessThanOrEqual(15);
      expect(Math.abs(p.heading)).toBeCloseTo(Math.PI / 2);
      expect(p.scale).toBe(1);
      // The same picture one cycle later.
      expect(motionAt(5, 7, 0, m, t + cycle).x).toBeCloseTo(p.x, 6);
    }
    // Phase 3: three metres into the walk east at clock 0; at the east end after 7 s, back at the west end after 7 + 2 + 10.
    expect(motionAt(5, 7, 0, m, 0).x).toBeCloseTo(8);
    expect(motionAt(5, 7, 0, m, 0).stride).toBeCloseTo(3);
    expect(motionAt(5, 7, 0, m, 8).x).toBeCloseTo(15);
    expect(motionAt(5, 7, 0, m, 8).stride).toBe(0);
    expect(motionAt(5, 7, 0, m, 13).heading).toBeCloseTo(-Math.PI / 2);
    expect(motionAt(5, 7, 0, m, 20).x).toBeCloseTo(5);
  });

  it("stands where it is when it does not move", () => {
    const still = motionAt(3, 4, 1.25, [0, 0, 0, 0, 0, 0, 0, 0], 99);
    expect(still).toEqual({ x: 3, z: 4, heading: 1.25, scale: 1, stride: 0, car: 0 });
  });
});

describe("the ring of rounded corners", () => {
  const [x0, z0, x1, z1, r] = [10, 20, 60, 50, 3];
  const length = loopLength(x0, z0, x1, z1, r);

  it("is closed, smooth and as long as it says", () => {
    expect(length).toBeCloseTo(2 * 44 + 2 * 24 + 2 * Math.PI * 3, 6);
    let walked = 0;
    let before = loopPoint(x0, z0, x1, z1, r, 0);
    for (let s = 0.05; s <= length + 1e-9; s += 0.05) {
      const p = loopPoint(x0, z0, x1, z1, r, s);
      const step = Math.hypot(p[0] - before[0], p[1] - before[1]);
      expect(step).toBeLessThan(0.0501);
      // The heading is the way it goes.
      expect(Math.abs(Math.atan2(Math.sin(p[2] - Math.atan2(p[0] - before[0], p[1] - before[1])), Math.cos(p[2] - Math.atan2(p[0] - before[0], p[1] - before[1]))))).toBeLessThan(0.02);
      // Never outside the rectangle.
      expect(p[0]).toBeGreaterThanOrEqual(x0 - 1e-9);
      expect(p[0]).toBeLessThanOrEqual(x1 + 1e-9);
      expect(p[1]).toBeGreaterThanOrEqual(z0 - 1e-9);
      expect(p[1]).toBeLessThanOrEqual(z1 + 1e-9);
      walked += step;
      before = p;
    }
    expect(walked).toBeCloseTo(length, 1);
    const start = loopPoint(x0, z0, x1, z1, r, 0);
    const end = loopPoint(x0, z0, x1, z1, r, length);
    expect(end[0]).toBeCloseTo(start[0], 6);
    expect(end[1]).toBeCloseTo(start[1], 6);
  });

  it("runs clockwise on the map from the west end of the north side, and back with a negative speed", () => {
    expect(loopPoint(x0, z0, x1, z1, r, 0)).toEqual([x0 + r, z0, Math.PI / 2]);
    // East along the north side, then south along the east side.
    expect(loopPoint(x0, z0, x1, z1, r, 10)[0]).toBeCloseTo(x0 + r + 10);
    const east = loopPoint(x0, z0, x1, z1, r, 44 + (Math.PI * r) / 2 + 5);
    expect(east[0]).toBeCloseTo(x1);
    expect(east[1]).toBeCloseTo(z0 + r + 5);
    expect(east[2]).toBeCloseTo(0);
    const m = loopMotion(x0, z0, x1, z1, 10, -5, r);
    const a = motionAt(0, 0, 0, m, 0);
    const b = motionAt(0, 0, 0, m, 1);
    expect(b.x).toBeCloseTo(a.x - 5);
    expect(b.z).toBe(z0);
    expect(Math.sin(a.heading)).toBeCloseTo(-1);
    // Negative positions on the ring are the same as one lap later.
    expect(motionAt(0, 0, 0, m, 1000).x).toBeCloseTo(loopPoint(x0, z0, x1, z1, r, glslMod(10 - 5000, length))[0], 6);
  });
});

describe("cars along a way", () => {
  // A way east, then south, then east again: two corners, one right, one left.
  const path: [number, number][] = [[0, 0], [100, 0], [100, 60], [180, 60]];
  const lane = 1.5;
  const stretches = rightLane(path, lane);

  it("keeps to the right-hand lane, and the stretches meet at the corners", () => {
    expect(stretches).toHaveLength(3);
    // East: the right hand points south (+z).
    expect(stretches[0]).toEqual({ ax: 0, az: lane, bx: 100 - lane, bz: lane });
    // South: the right hand points west. A right turn cuts the corner short.
    expect(stretches[1]!.ax).toBeCloseTo(100 - lane);
    expect(stretches[1]!.az).toBeCloseTo(lane);
    // A left turn goes round the outside.
    expect(stretches[1]!.bz).toBeCloseTo(60 + lane);
    expect(stretches[2]!.ax).toBeCloseTo(100 - lane);
    expect(stretches[2]!.az).toBeCloseTo(60 + lane);
    expect(stretches[2]!.bx).toBeCloseTo(180);
    for (let k = 0; k + 1 < stretches.length; k++) {
      expect(stretches[k]!.bx).toBeCloseTo(stretches[k + 1]!.ax, 9);
      expect(stretches[k]!.bz).toBeCloseTo(stretches[k + 1]!.az, 9);
    }
    expect(rightLane([[0, 0], [0, 0]], 1)).toEqual([]);
  });

  const spacing = 23;
  const speed = 7;
  const cars = wayFlow(stretches, spacing, speed, 1234);

  it("hands each car from one stretch to the next: one place per car, the same colour, no jump", () => {
    const lengthOf = (k: number) => Math.hypot(stretches[k]!.bx - stretches[k]!.ax, stretches[k]!.bz - stretches[k]!.az);
    const total = lengthOf(0) + lengthOf(1) + lengthOf(2);
    let last = new Map<number, { x: number; z: number }>();
    for (let t = 0; t < 120; t += 0.1) {
      const seen = seenAt(cars, t);
      const now = new Map<number, { x: number; z: number }>();
      for (const s of seen) {
        if (s.scale < 1) continue;
        // A car is in one place: at a joint two stretches may both show it, at the same point.
        const twin = now.get(s.car);
        if (twin) expect(Math.hypot(twin.x - s.x, twin.z - s.z)).toBeLessThan(1e-3);
        now.set(s.car, { x: s.x, z: s.z });
        const before = last.get(s.car);
        if (before) expect(Math.hypot(before.x - s.x, before.z - s.z)).toBeLessThan(speed * 0.1 + 1e-3);
      }
      // Cars on the whole way: as many as fit at this spacing, give or take the ends.
      expect(now.size).toBeGreaterThanOrEqual(Math.floor(total / spacing) - 1);
      expect(now.size).toBeLessThanOrEqual(Math.ceil(total / spacing) + 1);
      last = now;
    }
  });

  it("lets cars grow in where the way begins and shrink away where it ends, and nowhere else", () => {
    for (let t = 0; t < 60; t += 0.37) {
      for (const s of seenAt(cars, t)) {
        if (s.scale >= 1) continue;
        const nearStart = Math.hypot(s.x - stretches[0]!.ax, s.z - stretches[0]!.az) < 2.6;
        const nearEnd = Math.hypot(s.x - stretches[2]!.bx, s.z - stretches[2]!.bz) < 2.6;
        expect(nearStart || nearEnd).toBe(true);
      }
    }
    const flags = (c: FlowInstance) => c.motion[6]! & 3;
    expect(cars.filter((c) => flags(c) & FlowFlag.FadeIn).every((c) => c.x === stretches[0]!.ax && c.z === stretches[0]!.az)).toBe(true);
    expect(cars.some((c) => flags(c) & FlowFlag.FadeOut)).toBe(true);
  });

  it("hides cars where they may not be seen, and lets them shrink away before and grow in after", () => {
    const hidden = wayFlow(stretches, spacing, speed, 1, (x) => x < 40 || x > 60);
    for (let t = 0; t < 60; t += 0.29) {
      for (const s of seenAt(hidden, t)) {
        if (s.z < 10) expect(s.x < 41 || s.x > 59).toBe(true);
      }
    }
    expect(hidden.some((c) => c.motion[6]! & FlowFlag.FadeOut && c.z < 10 && c.x < 40)).toBe(true);
  });

  it("is the same every time, and gives every car one of the car colours", () => {
    expect(wayFlow(stretches, spacing, speed, 1234)).toEqual(cars);
    expect(FLOW_COLORS).toBe(CAR_COLORS.length);
    const looks = new Set<number>();
    for (let car = -50; car < 50; car++) {
      const look = carLook(car, 1234);
      expect(look.color).toBeGreaterThanOrEqual(0);
      expect(look.color).toBeLessThan(FLOW_COLORS);
      expect(carLook(car, 1234)).toEqual(look);
      looks.add(look.color);
    }
    expect(looks.size).toBe(FLOW_COLORS);
    expect(carHash(3, 1234)).not.toBe(carHash(3, 1235));
  });

  it("stays a motion of its own kind", () => {
    for (const c of cars) expect(c.motion[0]).toBe(MotionKind.Flow);
  });
});

describe("traffic: the cars of a way come in groups, not as a conveyor belt", () => {
  /** The runs of taken and of free places of a pattern, read round its ring. */
  const runs = (p: readonly boolean[]): { taken: number[]; free: number[] } => {
    const taken: number[] = [];
    const free: number[] = [];
    const first = p.findIndex((v, i) => v && !p[(i + p.length - 1) % p.length]);
    if (first < 0) return { taken, free };
    for (let i = 0; i < p.length; ) {
      let n = 0;
      const v = p[(first + i) % p.length]!;
      while (i < p.length && p[(first + i) % p.length] === v) {
        n++;
        i++;
      }
      (v ? taken : free).push(n);
    }
    return { taken, free };
  };

  it("takes as many places as it has cars, in groups of one to three with a free place after each", () => {
    let uneven = 0;
    for (let seed = 1; seed <= 60; seed++) {
      for (const cars of [2, 3, 5, 8]) {
        const p = flowPattern(cars, 32, seed);
        expect(p.length).toBe(32);
        expect(p.filter(Boolean).length).toBe(cars);
        const r = runs(p);
        expect(Math.max(...r.taken)).toBeLessThanOrEqual(3);
        expect(r.free.length).toBe(r.taken.length);
        expect(flowPattern(cars, 32, seed)).toEqual(p);
        // The gaps are of unequal length: the longest is more than twice the shortest.
        if (r.free.length > 1 && Math.max(...r.free) > 2 * Math.min(...r.free)) uneven++;
      }
    }
    // With several groups, that is the rule and not the exception.
    expect(uneven).toBeGreaterThan(60 * 3 * 0.7);
    expect(flowPattern(5, 32, 1)).not.toEqual(flowPattern(5, 32, 2));
    // Never more than every second place, and nothing without cars.
    expect(flowPattern(40, 32, 1).filter(Boolean).length).toBe(16);
    expect(flowPattern(0, 32, 1).some(Boolean)).toBe(false);
  });

  const stretches = rightLane([[0, 0], [100, 0], [100, 60], [180, 60]], 1.5);
  const pitch = 11;
  const speed = 7;
  const pattern = flowPattern(5, 32, 77);
  const cars = wayFlow(stretches, pitch, speed, 77, () => true, pattern);

  it("lets only the cars of the pattern drive, and hands each from one stretch to the next", () => {
    const lengthOf = (k: number) => Math.hypot(stretches[k]!.bx - stretches[k]!.ax, stretches[k]!.bz - stretches[k]!.az);
    const total = lengthOf(0) + lengthOf(1) + lengthOf(2);
    // Far fewer instances than places.
    expect(cars.length).toBeLessThan(wayFlow(stretches, pitch, speed, 77).length);
    let last = new Map<number, { x: number; z: number }>();
    const counts = new Set<number>();
    for (let t = 0; t < 160; t += 0.1) {
      const now = new Map<number, { x: number; z: number }>();
      for (const s of seenAt(cars, t)) {
        if (s.scale < 1) continue;
        expect(pattern[glslMod(s.car, 32)]).toBe(true);
        const twin = now.get(s.car);
        if (twin) expect(Math.hypot(twin.x - s.x, twin.z - s.z)).toBeLessThan(1e-3);
        now.set(s.car, { x: s.x, z: s.z });
        const before = last.get(s.car);
        if (before) expect(Math.hypot(before.x - s.x, before.z - s.z)).toBeLessThan(speed * 0.1 + 1e-3);
      }
      // A car that was on the way a moment ago and has not reached its end is still there: none vanishes on the way.
      for (const [car, p] of last) {
        if (now.has(car)) continue;
        expect(Math.hypot(p.x - stretches[2]!.bx, p.z - stretches[2]!.bz)).toBeLessThan(4);
      }
      // No two cars closer than a place.
      const list = [...now.values()];
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) expect(Math.hypot(list[i]!.x - list[j]!.x, list[i]!.z - list[j]!.z)).toBeGreaterThan(pitch * 0.7);
      expect(now.size).toBeLessThanOrEqual(Math.ceil((total / (32 * pitch)) * 5) + 3);
      counts.add(now.size);
      last = now;
    }
    // Now emptier, now fuller: the number of cars on the way changes with the clock.
    expect(counts.size).toBeGreaterThan(2);
    expect(wayFlow(stretches, pitch, speed, 77, () => true, pattern)).toEqual(cars);
  });
});

describe("where nothing moves: cars stand far apart, so only a queue reads as a queue", () => {
  it("holds for reduced motion, the map from above and the lowest graphics level, and for nothing else", () => {
    expect(lifeStands({ level: 4, map: false, reducedMotion: false })).toBe(false);
    expect(lifeStands({ level: 2, map: false, reducedMotion: false })).toBe(false);
    expect(lifeStands({ level: 4, map: false, reducedMotion: true })).toBe(true);
    expect(lifeStands({ level: 4, map: true, reducedMotion: false })).toBe(true);
    expect(lifeStands({ level: 1, map: false, reducedMotion: false })).toBe(true);
  });

  /** The places of the cars after the spread, folded onto the line and sorted, and the gaps between neighbours round it. */
  const spread = (at: readonly number[], length: number, clear: number, seed: number) => {
    const shifts = stillSpread(at, length, clear, seed);
    const places = at.map((a, i) => glslMod(a + shifts[i]!, length));
    const sorted = [...places].sort((a, b) => a - b);
    const gaps = sorted.map((p, k) => (k + 1 < sorted.length ? sorted[k + 1]! - p : sorted[0]! + length - p));
    return { shifts, places, gaps };
  };

  it("spreads the cars of a closed line evenly: the same cars in the same order, no two close, no long hole", () => {
    // Three groups on a line of 352 m, as the traffic of a road has them: a pair, a group of three, a single car.
    const at = [11, 22, 143, 154, 165, 286];
    const length = 352;
    const { shifts, places, gaps } = spread(at, length, 33, 7);
    expect(shifts).toHaveLength(at.length);
    const even = length / at.length;
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(33);
      expect(g).toBeGreaterThanOrEqual(even * (1 - 2 * STILL_SWAY) - 1e-9);
      expect(g).toBeLessThanOrEqual(even * (1 + 2 * STILL_SWAY) + 1e-9);
    }
    expect(gaps.reduce((a, b) => a + b, 0)).toBeCloseTo(length, 9);
    // The order round the line is kept: read from the first car on, the places only grow.
    const turned = places.map((p) => glslMod(p - places[0]!, length));
    for (let k = 1; k < turned.length; k++) expect(turned[k]!).toBeGreaterThan(turned[k - 1]!);
    // No parade either: the gaps are not all the same.
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(1);
    // All together moved as little as can be: as much forwards as backwards, give or take the sway.
    expect(Math.abs(shifts.reduce((a, b) => a + b, 0) / at.length)).toBeLessThanOrEqual(STILL_SWAY * even);
    // The same every time, another picture for another seed, and the order of the input does not matter.
    expect(stillSpread(at, length, 33, 7)).toEqual(shifts);
    expect(stillSpread(at, length, 33, 8)).not.toEqual(shifts);
    const turnedInput = spread([286, 11, 165, 22, 154, 143], length, 33, 7);
    expect([...turnedInput.places].sort((a, b) => a - b)).toEqual([...places].sort((a, b) => a - b));
  });

  it("keeps the cars as far apart as a short line allows, and leaves a single car where it is", () => {
    // Four cars on 60 m cannot keep 27 m: they stand evenly, 15 m apart, without sway.
    const tight = spread([0, 9, 18, 27], 60, 27, 3);
    for (const g of tight.gaps) expect(g).toBeCloseTo(15, 9);
    // Room for the distance but not for the full sway: the sway takes only what is left over.
    const narrow = spread([0, 9, 18], 90, 27, 3);
    for (const g of narrow.gaps) expect(g).toBeGreaterThanOrEqual(27 - 1e-9);
    expect(stillSpread([42], 100, 27, 1)).toEqual([0]);
    expect(stillSpread([], 100, 27, 1)).toEqual([]);
    expect(stillSpread([1, 2], 0, 27, 1)).toEqual([0, 0]);
  });

  it("lets a car stand further along its own path: where it would be a moment later, and never half grown", () => {
    // On the ring: so many metres further round it.
    const ring = loopMotion(0, 0, 100, 50, 10, -5, 3);
    for (const d of [-40, 0, 12.5, 77]) {
      const stood = motionAt(0, 0, 0, ring, 3, d);
      const later = motionAt(0, 0, 0, ring, 3 + d / -5);
      expect(stood.x).toBeCloseTo(later.x, 6);
      expect(stood.z).toBeCloseTo(later.z, 6);
      expect(stood.heading).toBeCloseTo(later.heading, 6);
    }
    // On a way: the same, and at an end that is open a car is there or not.
    const stretches = rightLane([[0, 0], [100, 0], [100, 60], [180, 60]], 1.5);
    const cars = wayFlow(stretches, 23, 7, 1234);
    let half = 0;
    for (let t = 0; t < 40; t += 0.13) {
      for (const c of cars) {
        const stood = motionAt(c.x, c.z, c.heading, c.motion, t, 35);
        const later = motionAt(c.x, c.z, c.heading, c.motion, t + 35 / 7);
        expect([0, 1]).toContain(stood.scale);
        if (later.scale > 0 && later.scale < 1) half++;
        expect(stood.scale).toBe(later.scale >= 0.5 ? 1 : 0);
        if (stood.scale === 0) continue;
        expect(stood.x).toBeCloseTo(later.x, 6);
        expect(stood.z).toBeCloseTo(later.z, 6);
        expect(stood.car).toBe(later.car);
      }
    }
    expect(half).toBeGreaterThan(0);
    // Without a pattern every place carries a car: there is nothing to spread.
    expect(cars.every((c) => c.still === 0)).toBe(true);
  });

  // A long straight road and one with two corners, each with the traffic of the strongest crossing: five cars on 32
  // places, in a pattern that has a group of three.
  const pitch = 11;
  const speed = 7;
  const slots = 32;
  const seed = Array.from({ length: 400 }, (_, k) => k + 1).find((k) => {
    const p = flowPattern(5, slots, k);
    return p.some((v, i) => v && p[(i + 1) % slots] && p[(i + 2) % slots]);
  })!;
  const pattern = flowPattern(5, slots, seed);
  const row = slots * pitch;
  const straight = rightLane([[0, 0], [3 * row, 0]], 1.5);
  const bent = rightLane([[0, 0], [300, 0], [300, 260], [700, 260]], 1.5);
  /** The cars that are seen at clock t, sorted along x: as they drive, or as they stand where nothing moves. */
  const seen = (cars: readonly FlowInstance[], t: number, stand: boolean) =>
    cars.map((c) => motionAt(c.x, c.z, c.heading, c.motion, t, stand ? c.still : undefined)).filter((s) => s.scale > 0);
  const CLOCKS = [0, 0.4, 3.3, 17, 61.5, 240.1, 1000];

  it("turns the groups of a road into single cars: as many as drive, each far from the next", () => {
    const cars = wayFlow(straight, pitch, speed, seed, () => true, pattern);
    for (const t of CLOCKS) {
      // As they drive: the cars of a group are one place apart. Standing like that, they would read as a queue.
      const driving = seen(cars, t, false).filter((s) => s.scale >= 1).map((s) => s.x).sort((a, b) => a - b);
      const close = driving.filter((x, k) => k > 0 && x - driving[k - 1]! < pitch + 1e-6).length;
      expect(close).toBeGreaterThanOrEqual(2);
      // As they stand: three rows of five cars, give or take the ends, no two closer than three places, no long hole.
      const standing = seen(cars, t, true);
      for (const s of standing) expect(s.scale).toBe(1);
      const xs = standing.map((s) => s.x).sort((a, b) => a - b);
      expect(xs.length).toBeGreaterThanOrEqual(14);
      expect(xs.length).toBeLessThanOrEqual(16);
      expect(Math.abs(xs.length - driving.length)).toBeLessThanOrEqual(2);
      const even = row / 5;
      for (let k = 1; k < xs.length; k++) {
        expect(xs[k]! - xs[k - 1]!).toBeGreaterThanOrEqual(STILL_CLEAR * pitch - 1e-6);
        expect(xs[k]! - xs[k - 1]!).toBeLessThanOrEqual(even * (1 + 2 * STILL_SWAY) + 1e-6);
      }
      // Every car of the pattern is still there, and no other.
      for (const s of standing) expect(pattern[glslMod(s.car, slots)]).toBe(true);
      expect(new Set(standing.map((s) => glslMod(s.car, slots))).size).toBe(5);
    }
  });

  it("is one picture over all stretches of a way: a car stands once, also at a corner", () => {
    const cars = wayFlow(bent, pitch, speed, seed, () => true, pattern);
    const total = 300 + 260 + 400;
    for (const t of CLOCKS) {
      const standing = seen(cars, t, true);
      const places: { x: number; z: number }[] = [];
      for (const s of standing) {
        // At a joint two stretches may both show a car, at the same point.
        if (places.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 1e-3)) continue;
        places.push({ x: s.x, z: s.z });
      }
      // Round a corner two cars are closer than along the way: the chord of the bend.
      for (let i = 0; i < places.length; i++) for (let j = i + 1; j < places.length; j++) {
        expect(Math.hypot(places[i]!.x - places[j]!.x, places[i]!.z - places[j]!.z)).toBeGreaterThan((STILL_CLEAR * pitch) / Math.SQRT2 - 3);
      }
      expect(places.length).toBeGreaterThanOrEqual(Math.floor((total / row) * 5) - 1);
      expect(places.length).toBeLessThanOrEqual(Math.ceil((total / row) * 5) + 1);
    }
    expect(wayFlow(bent, pitch, speed, seed, () => true, pattern)).toEqual(cars);
  });

  it("is computed by the vertex shader in the same steps", () => {
    // The shader cannot run here; what can be held is that it takes the same three steps as `motionAt`.
    expect(LIFE_VERTEX).toContain("float run = iMotionB.x + iMotionB.y * uClock + uStill * iStill;");
    expect(LIFE_VERTEX).toContain("iMotionB.y + iMotionB.z * uClock + uStill * iStill);");
    expect(LIFE_VERTEX).toContain("if (uStill > 0.5) seen = step(0.5, seen);");
  });
});
