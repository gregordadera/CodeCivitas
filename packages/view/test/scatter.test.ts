import { describe, expect, it } from "vitest";
import { BuildingForm, Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { doorsAt, frontAnnexes } from "../src/render/building-shape.js";
import { CAR_PARK, carParkBays } from "../src/render/car-parks.js";
import { buildGreens, DecorKind, greensOf } from "../src/render/greens.js";
import { MotionKind, MOTION_FLOATS, motionAt, STILL_CLEAR } from "../src/render/life-motion.js";
import {
  AVENUE_INSET,
  CAR_GAP,
  CAR_INSET,
  CARS_MAX,
  carsFor,
  hashText,
  PEOPLE_MAX,
  peopleFor,
  RING_RADIUS,
  RING_REST,
  ringCars,
  ringOf,
  ringParam,
  scatterCars,
  scatterPeople,
  scatterTrees,
  seeded,
  WALK_BEYOND,
  WALK_CLEAR,
  WALK_LANES,
  type Scatter,
} from "../src/render/scatter.js";
import { gridCity, sampleCity } from "./helpers.js";

const at = (s: Scatter, i: number) => ({ x: s.place[i * 4]!, z: s.place[i * 4 + 1]!, heading: s.place[i * 4 + 2]!, size: s.place[i * 4 + 3]! });
const motionOf = (s: Scatter, i: number) => s.motion.subarray(i * MOTION_FLOATS, (i + 1) * MOTION_FLOATS);
const kindOf = (s: Scatter, i: number) => s.motion[i * MOTION_FLOATS]!;
/** Where instance i is at clock t. */
const stateAt = (s: Scatter, i: number, t: number) => {
  const p = at(s, i);
  return motionAt(p.x, p.z, p.heading, motionOf(s, i), t);
};
const lotOf = (city: CityPackage, i: number) => ({ x: city.lot[i * 4]!, z: city.lot[i * 4 + 1]!, w: city.lot[i * 4 + 2]!, d: city.lot[i * 4 + 3]! });
const same = (a: Scatter, b: Scatter) => {
  expect(a.count).toBe(b.count);
  expect([...a.place]).toEqual([...b.place]);
  expect([...a.look]).toEqual([...b.look]);
  expect([...a.motion]).toEqual([...b.motion]);
  expect([...a.owner]).toEqual([...b.owner]);
};
const CLOCKS = [0, 1.7, 6.25, 13, 42.5, 97, 600.3];

function checkCells(s: Scatter): void {
  expect(s.cellStart[0]).toBe(0);
  expect(s.cellStart[s.cellStart.length - 1]).toBe(s.count);
  expect(s.cellBox.length).toBe((s.cellStart.length - 1) * 4);
  expect(s.cellMoves.length).toBe(s.cellStart.length - 1);
  for (let c = 0; c + 1 < s.cellStart.length; c++) {
    expect(s.cellStart[c + 1]!).toBeGreaterThan(s.cellStart[c]!);
    let moves = 0;
    for (let i = s.cellStart[c]!; i < s.cellStart[c + 1]!; i++) {
      if (kindOf(s, i) !== MotionKind.Still) moves = 1;
      // The box of a cell holds every instance wherever the clock stands.
      for (const t of kindOf(s, i) === MotionKind.Still ? [0] : CLOCKS) {
        const p = stateAt(s, i, t);
        if (p.scale <= 0) continue;
        expect(p.x).toBeGreaterThanOrEqual(s.cellBox[c * 4]! - 1e-3);
        expect(p.z).toBeGreaterThanOrEqual(s.cellBox[c * 4 + 1]! - 1e-3);
        expect(p.x).toBeLessThanOrEqual(s.cellBox[c * 4 + 2]! + 1e-3);
        expect(p.z).toBeLessThanOrEqual(s.cellBox[c * 4 + 3]! + 1e-3);
      }
    }
    expect(s.cellMoves[c]).toBe(moves);
  }
}

describe("how many", () => {
  it("puts more people in front of a type the more others depend on it", () => {
    // An unused type has nobody, a type used by one other one person; then it grows with the logarithm.
    expect([0, 1, 2, 3, 4].map(peopleFor)).toEqual([0, 1, 2, 3, 4]);
    expect(peopleFor(11)).toBe(6);
    expect(peopleFor(164)).toBe(13);
    expect(peopleFor(1e6)).toBe(PEOPLE_MAX);
    for (let f = 1; f < 400; f++) expect(peopleFor(f)).toBeGreaterThanOrEqual(peopleFor(f - 1));
    expect(peopleFor(Number.NaN)).toBe(0);
  });

  it("puts more cars on a stronger connection, and few on any", () => {
    expect(CARS_MAX).toBe(3);
    expect(carsFor(100, 100)).toBe(CARS_MAX);
    // One on either ring; a second one in the dependent city from a quarter of the strongest on.
    expect(carsFor(1, 100)).toBe(2);
    expect(carsFor(24, 100)).toBe(2);
    expect(carsFor(25, 100)).toBe(3);
    expect(carsFor(1e-3, 100)).toBe(2);
    expect(carsFor(0, 100)).toBe(0);
    expect(carsFor(5, 0)).toBe(0);
    for (let w = 2; w <= 100; w++) expect(carsFor(w, 100)).toBeGreaterThanOrEqual(carsFor(w - 1, 100));
  });

  it("derives every place from text, never from chance", () => {
    expect(hashText("Shop.Billing.InvoiceService")).toBe(hashText("Shop.Billing.InvoiceService"));
    expect(hashText("a")).not.toBe(hashText("b"));
    const one = seeded(42);
    const two = seeded(42);
    const numbers = Array.from({ length: 50 }, () => one());
    expect(numbers).toEqual(Array.from({ length: 50 }, () => two()));
    expect(numbers.every((n) => n >= 0 && n < 1)).toBe(true);
    expect(new Set(numbers).size).toBe(50);
  });
});

describe("people", () => {
  const { city, buildings } = gridCity();
  city.fanIn = new Uint16Array(city.nodeCount);
  const busy = buildings[0]![4]!;
  const used = buildings[1]![0]!;
  const unused = buildings[0]![0]!;
  city.fanIn[busy] = 120;
  city.fanIn[used] = 6;
  const people = scatterPeople(city, 60);

  it("stand in front of the south side of the buildings other code uses", () => {
    const count = (node: number) => [...people.owner].filter((o) => o === node).length;
    expect(count(busy)).toBe(peopleFor(120));
    expect(count(used)).toBe(peopleFor(6));
    expect(count(unused)).toBe(0);
    expect(people.count).toBe(peopleFor(120) + peopleFor(6));
    for (let i = 0; i < people.count; i++) {
      const lot = lotOf(city, people.owner[i]!);
      const south = lot.z + lot.d;
      const walks = kindOf(people, i) === MotionKind.Walk;
      for (const t of CLOCKS) {
        const p = stateAt(people, i, t);
        expect(p.z).toBeGreaterThan(south + 0.5);
        // The next building is 4 m away: the people at the door stand within 2.2 m, the walkers keep 0.45 m from it.
        expect(p.z).toBeLessThan(walks ? south + 4 - WALK_CLEAR : south + 2.2);
        expect(p.x).toBeGreaterThan(lot.x - (walks ? WALK_BEYOND + 1e-3 : 1));
        expect(p.x).toBeLessThan(lot.x + lot.w + (walks ? WALK_BEYOND + 1e-3 : 1));
      }
      expect(at(people, i).size).toBeGreaterThan(0.85);
      expect(at(people, i).size).toBeLessThan(1.15);
    }
  });

  it("do not stand or walk in each other", () => {
    for (const t of CLOCKS) {
      for (let i = 0; i < people.count; i++) {
        for (let j = i + 1; j < people.count; j++) {
          if (people.owner[i] !== people.owner[j]) continue;
          const a = stateAt(people, i, t);
          const b = stateAt(people, j, t);
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.4);
        }
      }
    }
  });

  it("walk to and fro along the front, one on each free lane, at most half of them", () => {
    for (const node of [busy, used]) {
      const mine = Array.from({ length: people.count }, (_, i) => i).filter((i) => people.owner[i] === node);
      const walkers = mine.filter((i) => kindOf(people, i) === MotionKind.Walk);
      expect(walkers.length).toBeGreaterThan(0);
      expect(walkers.length).toBeLessThanOrEqual(Math.ceil(mine.length / 2));
      // One per lane: the lanes of a building are apart, so two walkers never meet.
      const lanes = walkers.map((i) => at(people, i).z - (lotOf(city, node).z + lotOf(city, node).d));
      expect(new Set(lanes.map((z) => z.toFixed(3))).size).toBe(walkers.length);
      for (const z of lanes) expect(WALK_LANES.some((l) => Math.abs(l - z) < 1e-4)).toBe(true);
    }
    // Over a while each walker goes the whole way and back, facing where it goes, and rests at the ends.
    const i = Array.from({ length: people.count }, (_, k) => k).find((k) => kindOf(people, k) === MotionKind.Walk)!;
    const xs: number[] = [];
    let east = 0;
    let west = 0;
    let rest = 0;
    let before = stateAt(people, i, 0);
    for (let t = 0.1; t < 60; t += 0.1) {
      const p = stateAt(people, i, t);
      const dx = p.x - before.x;
      if (dx > 1e-6) { east++; expect(p.heading).toBeCloseTo(Math.PI / 2); }
      else if (dx < -1e-6) { west++; expect(p.heading).toBeCloseTo(-Math.PI / 2); }
      else rest++;
      expect(Math.abs(dx)).toBeLessThan(0.14); // a stroll, never a jump
      xs.push(p.x);
      before = p;
    }
    expect(east).toBeGreaterThan(10);
    expect(west).toBeGreaterThan(10);
    expect(rest).toBeGreaterThan(5);
    const span = motionOf(people, i)[1]!;
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(span, 1);
  });

  it("walk only where no other building stands, also in a generated city", () => {
    const sample = sampleCity("S");
    const crowd = scatterPeople(sample);
    expect(crowd.count).toBeGreaterThan(1000);
    const lots = Array.from({ length: sample.nodeCount }, (_, i) => i).filter((i) => sample.kind[i] === NodeKind.Building).map((b) => ({ b, ...lotOf(sample, b) }));
    let walkers = 0;
    const touching: string[] = [];
    for (let i = 0; i < crowd.count; i++) {
      if (kindOf(crowd, i) !== MotionKind.Walk) continue;
      walkers++;
      const p = at(crowd, i);
      const span = motionOf(crowd, i)[1]!;
      for (const l of lots) {
        if (l.b === crowd.owner[i]) continue;
        const clear = p.x + span < l.x - WALK_CLEAR + 1e-3 || p.x > l.x + l.w + WALK_CLEAR - 1e-3 || p.z < l.z - WALK_CLEAR + 1e-3 || p.z > l.z + l.d + WALK_CLEAR - 1e-3;
        if (!clear) touching.push(`walker of ${crowd.owner[i]} at z ${p.z.toFixed(2)} touches building ${l.b}`);
      }
    }
    expect(touching).toEqual([]);
    expect(walkers).toBeGreaterThan(200);
    checkCells(crowd);
  });

  it("are the same every time, and depend only on their own building", () => {
    same(people, scatterPeople(city, 60));
    // Another building gets used: the people of the first two stay where they are.
    const more = gridCity().city;
    more.fanIn = new Uint16Array(city.fanIn!);
    more.fanIn[buildings[2]![2]!] = 30;
    const after = scatterPeople(more, 60);
    const key = (s: Scatter, node: number) => Array.from({ length: s.count }, (_, i) => i).filter((i) => s.owner[i] === node).map((i) => [...s.place.subarray(i * 4, i * 4 + 4)].join(","));
    expect(key(after, busy).sort()).toEqual(key(people, busy).sort());
    expect(key(after, used).sort()).toEqual(key(people, used).sort());
    checkCells(people);
  });

  it("stay away without the numbers, on building land and from what was not analysed", () => {
    expect(scatterPeople(gridCity().city).count).toBe(0);
    const site = gridCity().city;
    site.fanIn = new Uint16Array(city.fanIn!);
    site.stage = "site";
    expect(scatterPeople(site).count).toBe(0);
    const outline = gridCity().city;
    outline.fanIn = new Uint16Array(city.fanIn!);
    outline.flags[busy] = Flag.NotAnalyzed;
    expect(scatterPeople(outline).count).toBe(peopleFor(6));
  });

  it("never stand in or before the patrol car, the letter box, the van, nor on the ramp before a public service", () => {
    for (const form of [BuildingForm.Police, BuildingForm.Post, BuildingForm.Power, BuildingForm.Customs, BuildingForm.Warehouse, BuildingForm.Hall]) {
      const served = gridCity().city;
      served.fanIn = new Uint16Array(city.fanIn!);
      served.form = new Uint8Array(served.nodeCount);
      served.form[busy] = form;
      served.form[used] = form;
      const crowd = scatterPeople(served, 60);
      for (const node of [busy, used]) {
        const lot = lotOf(served, node);
        const boxes = frontAnnexes(form, lot.w, doorsAt(served, node) > 0);
        expect(boxes.length, `form ${form}`).toBeGreaterThan(0);
        const mine = Array.from({ length: crowd.count }, (_, i) => i).filter((i) => crowd.owner[i] === node);
        for (const i of mine) {
          const p = at(crowd, i);
          const lx = p.x - (lot.x + lot.w / 2);
          const lz = p.z - (lot.z + lot.d);
          // Walkers pass beyond all of it; the people at the door keep out of it and out of the view of it.
          if (kindOf(crowd, i) === MotionKind.Walk) for (const b of boxes) expect(lz, `form ${form}: walker at ${lz.toFixed(2)} by ${JSON.stringify(b)}`).toBeGreaterThan(b.z1 + 0.3);
          else for (const b of boxes) expect(lx > b.x0 - 0.3 && lx < b.x1 + 0.3 && lz > b.z0 - 0.3 && (b.seen === true || lz < b.z1 + 0.3), `form ${form}: person at ${lx.toFixed(2)},${lz.toFixed(2)} in ${JSON.stringify(b)}`).toBe(false);
        }
        // The few people of a used building still all find a place.
        if (node === used) expect(mine.length).toBe(peopleFor(6));
      }
    }
  });
});

describe("cars", () => {
  const { city, cities } = gridCity();
  const [west, east] = cities as [number, number];
  city.links = new Uint32Array([west, east, 40]);
  const cars = scatterCars(city, 60);

  /** Distance of a point from the line the cars of city c drive on (the rounded ring), in metres. */
  const offRing = (c: number, x: number, z: number): number => {
    const r = ringOf(city, c)!;
    const cx = Math.min(r.x1 - RING_RADIUS, Math.max(r.x0 + RING_RADIUS, x));
    const cz = Math.min(r.z1 - RING_RADIUS, Math.max(r.z0 + RING_RADIUS, z));
    const inCorner = (x < r.x0 + RING_RADIUS || x > r.x1 - RING_RADIUS) && (z < r.z0 + RING_RADIUS || z > r.z1 - RING_RADIUS);
    if (inCorner) return Math.abs(Math.hypot(x - cx, z - cz) - RING_RADIUS);
    return Math.min(Math.abs(x - r.x0), Math.abs(x - r.x1), Math.abs(z - r.z0), Math.abs(z - r.z1));
  };

  it("start on the ring roads of two connected cities, on the sides that face each other", () => {
    expect(cars.count).toBe(CARS_MAX);
    const w = lotOf(city, west);
    const e = lotOf(city, east);
    const inWest = Array.from({ length: cars.count }, (_, i) => i).filter((i) => cars.owner[i] === west);
    const inEast = Array.from({ length: cars.count }, (_, i) => i).filter((i) => cars.owner[i] === east);
    // Two in the dependent city, one in the city it depends on.
    expect(inWest.length).toBe(2);
    expect(inEast.length).toBe(1);
    // Most of them on the east side of the western city, on the west side of the eastern one.
    const mean = (list: number[]) => list.reduce((sum, i) => sum + at(cars, i).x, 0) / list.length;
    expect(mean(inWest)).toBeGreaterThan(w.x + w.w * 0.6);
    expect(mean(inEast)).toBeLessThan(e.x + e.w * 0.4);
    for (let i = 0; i < cars.count; i++) {
      expect(offRing(cars.owner[i]!, at(cars, i).x, at(cars, i).z)).toBeLessThan(1e-3);
      expect(at(cars, i).x).toBeGreaterThan(lotOf(city, cars.owner[i]!).x + CAR_INSET - 1e-3);
    }
  });

  it("drive round the ring road, keeping right as at a roundabout, and never catch up with each other", () => {
    for (const t of CLOCKS) {
      const states = Array.from({ length: cars.count }, (_, i) => stateAt(cars, i, t));
      states.forEach((s, i) => {
        expect(offRing(cars.owner[i]!, s.x, s.z)).toBeLessThan(1e-3);
        expect(s.scale).toBe(1);
        for (let j = i + 1; j < cars.count; j++) {
          if (cars.owner[j] !== cars.owner[i]) continue;
          // Round a corner two cars are closer than along the ring (the chord of the bend).
          expect(Math.hypot(s.x - states[j]!.x, s.z - states[j]!.z)).toBeGreaterThan(CAR_GAP * 0.75);
        }
      });
    }
    // Against the clock of the map: on the north side of a ring they drive west, and they face where they go.
    const i = 0;
    let before = stateAt(cars, i, 0);
    for (let t = 0.05; t < 80; t += 0.05) {
      const p = stateAt(cars, i, t);
      const dx = p.x - before.x;
      const dz = p.z - before.z;
      const step = Math.hypot(dx, dz);
      expect(step).toBeLessThan(0.26); // 5 m/s, no jumps, also round the corners
      if (step > 1e-6) expect(Math.abs(Math.atan2(Math.sin(p.heading - Math.atan2(dx, dz)), Math.cos(p.heading - Math.atan2(dx, dz))))).toBeLessThan(0.1);
      const r = ringOf(city, cars.owner[i]!)!;
      if (Math.abs(p.z - r.z0) < 1e-3 && Math.abs(before.z - r.z0) < 1e-3) expect(dx).toBeLessThan(0);
      before = p;
    }
  });

  it("are more on stronger connections, and the same every time", () => {
    const two = gridCity().city;
    two.links = new Uint32Array([west, east, 40, east, west, 2]);
    const both = scatterCars(two, 60);
    expect(both.count).toBe(carsFor(40, 40) + carsFor(2, 40));
    for (let i = 0; i < both.count; i++) for (let j = i + 1; j < both.count; j++) expect(Math.hypot(at(both, i).x - at(both, j).x, at(both, i).z - at(both, j).z)).toBeGreaterThan(CAR_GAP * 0.75);
    same(cars, scatterCars(city, 60));
    checkCells(cars);
    expect(scatterCars(gridCity().city).count).toBe(0);
  });

  it("are few on a ring and come in groups: no ring is full, and long stretches of it are empty", () => {
    expect(ringCars(30)).toBe(2);
    expect(ringCars(600)).toBe(600 / RING_REST);
    const S = sampleCity("S");
    const all = scatterCars(S, 120);
    const byCity = new Map<number, number[]>();
    for (let i = 0; i < all.count; i++) {
      expect(kindOf(all, i)).toBe(MotionKind.Loop);
      const p = at(all, i);
      byCity.set(all.owner[i]!, [...(byCity.get(all.owner[i]!) ?? []), ringParam(ringOf(S, all.owner[i]!)!, p.x, p.z)]);
    }
    expect(byCity.size).toBeGreaterThan(10);
    let grouped = 0;
    let busy = 0;
    for (const [c, params] of byCity) {
      const ring = ringOf(S, c)!;
      expect(params.length).toBeLessThanOrEqual(ringCars(ring.length));
      if (params.length < 5) continue;
      busy++;
      params.sort((a, b) => a - b);
      const gaps = params.map((p, k) => (k + 1 < params.length ? params[k + 1]! - p : params[0]! + ring.length - p));
      // `ringParam` folds a corner onto the straight sides: a gap across a corner reads up to its arc shorter.
      for (const g of gaps) expect(g).toBeGreaterThan(CAR_GAP - (Math.PI * RING_RADIUS) / 2 - 0.01);
      // Half of the ring or more lies in its three longest gaps: the cars are together, the rest of the ring is empty.
      const longest = [...gaps].sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0);
      if (longest >= ring.length / 2) grouped++;
    }
    expect(busy).toBeGreaterThan(5);
    expect(grouped).toBeGreaterThanOrEqual(busy * 0.8);
  });

  it("stand evenly round their ring where nothing moves: the same cars, no group left that would read as a queue", () => {
    const S = sampleCity("S");
    const all = scatterCars(S, 120, greensOf(S).carParks);
    expect(all.still).toBeDefined();
    expect(all.still!.length).toBe(all.count);
    const rings = new Map<number, number[]>();
    for (let i = 0; i < all.count; i++) {
      if (kindOf(all, i) !== MotionKind.Loop) {
        // What is parked stands where it is.
        expect(all.still![i]).toBe(0);
        continue;
      }
      rings.set(all.owner[i]!, [...(rings.get(all.owner[i]!) ?? []), i]);
    }
    expect(rings.size).toBeGreaterThan(10);
    let groups = 0;
    let moved = 0;
    for (const t of CLOCKS) {
      for (const [c, list] of rings) {
        const ring = ringOf(S, c)!;
        /** The gaps between neighbours round the ring, as the cars drive or as they stand. */
        const gapsOf = (stand: boolean): number[] => {
          const params = list
            .map((i) => {
              const p = at(all, i);
              const state = motionAt(p.x, p.z, p.heading, motionOf(all, i), t, stand ? all.still![i]! : undefined);
              expect(state.scale).toBe(1);
              return ringParam(ring, state.x, state.z);
            })
            .sort((a, b) => a - b);
          return params.map((q, k) => (k + 1 < params.length ? params[k + 1]! - q : params[0]! + ring.length - q));
        };
        const driving = gapsOf(false);
        const standing = gapsOf(true);
        // The same cars, none more and none less.
        expect(standing.length).toBe(list.length);
        if (list.length < 2) continue;
        if (Math.min(...driving) < 2 * CAR_GAP) groups++;
        // `ringParam` folds a corner onto the straight sides: a gap across a corner reads up to its arc shorter.
        const fold = (Math.PI * RING_RADIUS) / 2 + 0.01;
        const even = ring.length / list.length;
        for (const g of standing) {
          expect(g).toBeGreaterThan(Math.min(STILL_CLEAR * CAR_GAP, even) - fold);
          // No long stretch is empty either: the cars are spread, not pushed to one side.
          expect(g).toBeLessThan(even * 1.4 + fold);
        }
        if (standing.some((g, k) => Math.abs(g - driving[k]!) > 1)) moved++;
      }
    }
    // The picture this is for: rings whose cars drive close behind each other. And the spread changes it.
    expect(groups).toBeGreaterThan(10);
    expect(moved).toBeGreaterThan(10);
    // People have no such place, and a land without connections has no cars to spread.
    expect(scatterPeople(S, 120).still).toBeUndefined();
    expect(scatterCars(gridCity().city).still).toBeUndefined();
    same(all, scatterCars(S, 120, greensOf(S).carParks));
    expect(Array.from(scatterCars(S, 120, greensOf(S).carParks).still!)).toEqual(Array.from(all.still!));
  });

  it("stand on the car park of their city: one for every project that depends on it, each on a bay of its own", () => {
    const S = sampleCity("S");
    const parks = greensOf(S).carParks ?? [];
    expect(parks.length).toBeGreaterThan(5);
    const all = scatterCars(S, 120, parks);
    const driving = scatterCars(S, 120);
    // The car parks add cars that stand; what drives is what drove without them.
    expect(all.count).toBe(driving.count + parks.reduce((n, p) => n + p.cars, 0));
    checkCells(all);
    for (const park of parks) {
      const bays = carParkBays(park);
      const taken = new Set<number>();
      let standing = 0;
      for (let i = 0; i < all.count; i++) {
        if (all.owner[i] !== park.node || kindOf(all, i) !== MotionKind.Still) continue;
        standing++;
        const p = at(all, i);
        const bay = bays.findIndex((b) => Math.hypot(b.x - p.x, b.z - p.z) < 0.3);
        expect(bay, `car ${i} on a bay`).toBeGreaterThanOrEqual(0);
        expect(taken.has(bay)).toBe(false);
        taken.add(bay);
        // Along its bay, nose in or backed in, not quite straight.
        const turn = Math.abs(Math.atan2(Math.sin(p.heading - bays[bay]!.heading), Math.cos(p.heading - bays[bay]!.heading)));
        expect(Math.min(turn, Math.PI - turn)).toBeLessThan(0.05);
      }
      expect(standing).toBe(park.cars);
      expect(park.cars).toBe(Math.min(park.count, CAR_PARK.cars, bays.length));
    }
    same(all, scatterCars(S, 120, parks));
  });
});

describe("trees", () => {
  const { city, cities } = gridCity();
  const greens = buildGreens(city);
  const trees = scatterTrees(city, greens, 60);

  it("stand in parks, on meadows and along the ring road of every city", () => {
    expect(trees.count).toBeGreaterThan(40);
    const green = Array.from({ length: greens.count }, (_, i) => i).filter((i) => greens.kind[i] === DecorKind.Park || greens.kind[i] === DecorKind.Meadow);
    let avenue = 0;
    for (let i = 0; i < trees.count; i++) {
      const p = at(trees, i);
      const inGreen = green.some((r) => p.x >= greens.rect[r * 4]! && p.z >= greens.rect[r * 4 + 1]! && p.x <= greens.rect[r * 4]! + greens.rect[r * 4 + 2]! && p.z <= greens.rect[r * 4 + 1]! + greens.rect[r * 4 + 3]!);
      const onAvenue = cities.some((c) => {
        const l = lotOf(city, c);
        const edge = Math.min(p.x - l.x, l.x + l.w - p.x, p.z - l.z, l.z + l.d - p.z);
        return Math.abs(edge - AVENUE_INSET) < 1e-4;
      });
      if (onAvenue) avenue++;
      expect(inGreen || onAvenue).toBe(true);
      expect(kindOf(trees, i)).toBe(MotionKind.Still);
    }
    expect(avenue).toBeGreaterThan(2 * 30);
  });

  it("are the same every time and sorted into cells", () => {
    same(trees, scatterTrees(gridCity().city, buildGreens(gridCity().city), 60));
    checkCells(trees);
    expect(trees.cellStart.length - 1).toBeGreaterThan(2);
  });

  it("never stand in a building of a generated city", () => {
    const sample = sampleCity("S");
    const g = buildGreens(sample);
    const t = scatterTrees(sample, g);
    expect(t.count).toBeGreaterThan(1000);
    checkCells(t);
    // Buildings by cell of a coarse grid, to keep the test fast.
    const cell = 40;
    const grid = new Map<string, number[]>();
    for (let i = 0; i < sample.nodeCount; i++) {
      if (sample.kind[i] !== NodeKind.Building) continue;
      const l = lotOf(sample, i);
      for (let x = Math.floor(l.x / cell); x <= Math.floor((l.x + l.w) / cell); x++) {
        for (let z = Math.floor(l.z / cell); z <= Math.floor((l.z + l.d) / cell); z++) {
          const key = `${x},${z}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key)!.push(i);
        }
      }
    }
    for (let i = 0; i < t.count; i++) {
      const p = at(t, i);
      for (const b of grid.get(`${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`) ?? []) {
        const l = lotOf(sample, b);
        expect(p.x > l.x && p.x < l.x + l.w && p.z > l.z && p.z < l.z + l.d).toBe(false);
      }
    }
  });
});
