/**
 * The way of the camera between two views: one line, soft at both ends, over the city on a long way, and as long as
 * its way is.
 */

import { describe, expect, it } from "vitest";
import { buildCityIndex } from "../src/render/city-index.js";
import { buildCollisionGrid, roofAt } from "../src/render/collision.js";
import {
  eyeOf,
  FLIGHT_ORDINARY_LENGTH,
  FLIGHT_SECONDS,
  flightEase,
  flightSeconds,
  planFlight,
  zoomPan,
  type OrbitRates,
  type OrbitView,
} from "../src/render/flight-path.js";
import type { Vec3 } from "../src/render/math.js";
import { gridCity } from "./helpers.js";

const SPAN = 2 * Math.tan((45 * Math.PI) / 360);
const options = { span: SPAN, maxDistance: 6000 };
const view = (x: number, z: number, distance: number, polar = 0.9, azimuth = 0): OrbitView => ({ target: [x, 0, z], distance, polar, azimuth });

/** The eye at `n + 1` evenly spaced times of a flight. */
function eyes(flight: ReturnType<typeof planFlight>, n = 600): Vec3[] {
  return Array.from({ length: n + 1 }, (_, k) => eyeOf(flight.at(k / n)));
}
const step = (a: Vec3, b: Vec3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

describe("the ease of a flight", () => {
  it("goes from rest to rest: no speed and no acceleration at either end", () => {
    expect(flightEase(0)).toBe(0);
    expect(flightEase(1)).toBe(1);
    expect(flightEase(0.5)).toBeCloseTo(0.5);
    const h = 1e-3;
    // Speed and acceleration, by differences.
    for (const t of [0, 1]) {
      const inward = t === 0 ? 1 : -1;
      const speed = (flightEase(t + inward * h) - flightEase(t)) / h;
      const second = (flightEase(t + 2 * inward * h) - 2 * flightEase(t + inward * h) + flightEase(t)) / (h * h);
      expect(Math.abs(speed)).toBeLessThan(1e-4);
      expect(Math.abs(second)).toBeLessThan(0.1);
    }
    // In between it only goes forward.
    for (let k = 0; k < 100; k++) expect(flightEase((k + 1) / 100)).toBeGreaterThan(flightEase(k / 100));
    expect(flightEase(-1)).toBe(0);
    expect(flightEase(2)).toBe(1);
  });
});

describe("the path between two views", () => {
  it("starts at the one and ends at the other", () => {
    const from = view(100, 200, 1500, 0.7, 0.4);
    const to = view(700, -300, 90, 1.0, -0.2);
    const flight = planFlight(from, to, options);
    expect(flight.at(0)).toEqual({ target: [100, 0, 200], distance: 1500, polar: 0.7, azimuth: 0.4 });
    const arrived = flight.at(1);
    expect(arrived.target).toEqual([700, 0, -300]);
    expect(arrived.distance).toBe(90);
    expect(arrived.polar).toBe(1.0);
    expect(arrived.azimuth).toBeCloseTo(-0.2, 12);
    expect(flight.at(7)).toEqual(arrived);
    expect(flight.at(-3)).toEqual(flight.at(0));
  });

  it("is one line without a jump, and starts and stops softly", () => {
    const flights = [
      planFlight(view(0, 0, 1800, 0.7), view(350, 500, 140, 0.9, 0.6), options), // the land to a district
      planFlight(view(350, 500, 140, 0.9, 0.6), view(-600, -450, 45, 1.0, 2.4), options), // a district to a building far away
      planFlight(view(-600, -450, 45, 1.0, 2.4), view(0, 0, 1800, 0.7, 2.4), options), // and back to the land
      planFlight(view(10, 10, 60), view(40, 25, 60), options), // a short hop
    ];
    for (const flight of flights) {
      const e = eyes(flight);
      const steps = e.slice(1).map((p, k) => step(e[k]!, p));
      const way = steps.reduce((a, b) => a + b, 0);
      const mean = way / steps.length;
      // No step is a jump: the fastest is a small multiple of the mean (the ease alone makes it 1.9 times).
      expect(Math.max(...steps)).toBeLessThan(mean * 6);
      // From rest and to rest.
      expect(steps[0]!).toBeLessThan(mean * 0.01);
      expect(steps[steps.length - 1]!).toBeLessThan(mean * 0.01);
      // And the speed itself changes by little from one step to the next: no jerk.
      const changes = steps.slice(1).map((s, k) => Math.abs(s - steps[k]!));
      expect(Math.max(...changes)).toBeLessThan(mean * 0.12);
    }
  });

  it("rises over a long way and shows it from above in the middle", () => {
    const from = view(0, 0, 60);
    const to = view(900, 0, 60);
    const flight = planFlight(from, to, options);
    const middle = flight.at(0.5);
    // Half way there, and the view shows a good part of the way.
    expect(middle.target[0]).toBeCloseTo(450, 0);
    expect(middle.distance * SPAN).toBeGreaterThan(0.5 * 900);
    expect(middle.distance * SPAN).toBeLessThan(1.2 * 900);
    const heights = eyes(flight).map((p) => p[1]);
    expect(Math.max(...heights)).toBeGreaterThan(8 * heights[0]!);
    // Up, then down: one arc, not a wave.
    const top = heights.indexOf(Math.max(...heights));
    for (let k = 1; k <= top; k++) expect(heights[k]!).toBeGreaterThanOrEqual(heights[k - 1]! - 1e-9);
    for (let k = top + 1; k < heights.length; k++) expect(heights[k]!).toBeLessThanOrEqual(heights[k - 1]! + 1e-9);
  });

  it("stays low on a short way", () => {
    const flight = planFlight(view(0, 0, 200), view(30, 0, 200), options);
    for (let k = 0; k <= 50; k++) expect(flight.at(k / 50).distance).toBeLessThan(200 * 1.02);
  });

  it("only zooms where the place stays", () => {
    const flight = planFlight(view(50, 50, 2000), view(50, 50, 100), options);
    let before = Infinity;
    for (let k = 0; k <= 50; k++) {
      const v = flight.at(k / 50);
      expect(v.target).toEqual([50, 0, 50]);
      expect(v.distance).toBeLessThanOrEqual(before);
      before = v.distance;
    }
  });

  it("never goes further away than the camera may", () => {
    const flight = planFlight(view(0, 0, 80), view(5000, 0, 80), { span: SPAN, maxDistance: 900 });
    for (let k = 0; k <= 100; k++) expect(flight.at(k / 100).distance).toBeLessThanOrEqual(900);
  });

  it("turns the short way round", () => {
    const flight = planFlight(view(0, 0, 100, 0.9, 3.0), view(0, 0, 100, 0.9, -3.0), options);
    for (let k = 0; k <= 20; k++) {
      const a = flight.at(k / 20).azimuth;
      expect(a).toBeGreaterThanOrEqual(3.0 - 1e-9);
      expect(a).toBeLessThanOrEqual(2 * Math.PI - 3.0 + 1e-9);
    }
    // A turn on the spot still takes its time.
    expect(flight.length).toBeGreaterThan(0.1);
  });

  it("keeps its scale along the street", () => {
    const flight = planFlight(view(0, 0, 20, 1.5), view(60, 30, 20, 1.5), { ...options, level: true });
    for (let k = 0; k <= 50; k++) {
      const v = flight.at(k / 50);
      expect(v.distance).toBeCloseTo(20, 9);
      expect(v.polar).toBeCloseTo(1.5, 9);
    }
    expect(flight.at(0.5).target[0]).toBeCloseTo(30, 6);
  });

  it("goes on from what the camera was doing, and gives it up along the way", () => {
    // The slow turn at a station of the first flight, and a camera that was moving east.
    const rates: OrbitRates = { target: [12, 0, 0], zoom: 0, polar: 0, azimuth: (2 * Math.PI) / 240 };
    const from = view(0, 0, 150);
    const to = view(0, 400, 150);
    const flight = planFlight(from, to, { ...options, rates, seconds: 2 });
    const dt = 1 / 600;
    const first = flight.at(dt / flight.seconds);
    // The first moment continues the old movement …
    expect((first.azimuth - from.azimuth) / dt).toBeCloseTo(rates.azimuth, 3);
    expect((first.target[0] - from.target[0]) / dt).toBeCloseTo(12, 1);
    // … and the flight still arrives exactly, at rest.
    expect(flight.at(1)).toEqual(planFlight(from, to, { ...options, seconds: 2 }).at(1));
    const last = flight.at(1 - dt / flight.seconds);
    expect(Math.abs(last.target[0] - to.target[0])).toBeLessThan(1e-6);
    // Without it the flight starts from rest.
    const rest = planFlight(from, to, { ...options, seconds: 2 }).at(dt / 2);
    expect(Math.abs(rest.azimuth - from.azimuth) / dt).toBeLessThan(1e-6);
  });

  it("flies over a roof instead of through it", () => {
    // A tower between two low views near each other: without the rule the eye would pass through it.
    const tower = { x0: 40, x1: 60, z0: -10, z1: 10, top: 120 };
    const clearance = (x: number, z: number) => (x >= tower.x0 && x <= tower.x1 && z >= tower.z0 && z <= tower.z1 ? tower.top + 3 : 0);
    const from = view(0, 0, 40, 1.2, Math.PI / 2);
    const to = view(70, 0, 40, 1.2, Math.PI / 2);
    const inside = (flight: ReturnType<typeof planFlight>) =>
      eyes(flight, 400).filter((p, k) => k > 80 && k < 320 && p[1] < clearance(p[0], p[2])).length;
    expect(inside(planFlight(from, to, options))).toBeGreaterThan(0);
    const lifted = planFlight(from, to, { ...options, clearance });
    expect(inside(lifted)).toBe(0);
    // The ends are untouched, and the way stays one soft line.
    expect(lifted.at(0).distance).toBe(40);
    expect(lifted.at(1).distance).toBe(40);
    const e = eyes(lifted);
    const steps = e.slice(1).map((p, k) => step(e[k]!, p));
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    expect(Math.max(...steps)).toBeLessThan(mean * 6);
    expect(steps[0]!).toBeLessThan(mean * 0.01);
    // A flight that is clear anyway is not lifted.
    const high = planFlight(view(0, 0, 900, 0.7), view(70, 0, 900, 0.7), { ...options, clearance });
    expect(high.at(0.5).distance).toBeLessThan(900 * 1.02);
  });

  it("knows the roofs of a city", () => {
    const { city } = gridCity();
    const index = buildCityIndex(city);
    const grid = buildCollisionGrid(index);
    // Over the middle of every building: at least its own roof, with the room kept around it.
    let free = 0;
    for (let j = 0; j < index.buildingCount; j++) {
      const i = index.order[j]!;
      const [x, z, w, d] = [city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!];
      expect(roofAt(grid, x + w / 2, z + d / 2)).toBeGreaterThanOrEqual(city.height[i]! + grid.margin);
    }
    // Streets and squares are free, and so is everything outside the land.
    const [lx, lz, lw, ld] = [city.lot[0]!, city.lot[1]!, city.lot[2]!, city.lot[3]!];
    for (let x = lx; x <= lx + lw; x += 1) for (let z = lz; z <= lz + ld; z += 1) if (roofAt(grid, x, z) === 0) free++;
    expect(free).toBeGreaterThan(0);
    expect(roofAt(grid, lx - 5000, lz)).toBe(0);
  });
});

describe("the path of van Wijk and Nuij", () => {
  it("begins and ends at the given widths and places", () => {
    const path = zoomPan(120, 40, 800);
    const [u0, w0] = path.at(0);
    const [u1, w1] = path.at(path.length);
    expect(u0).toBeCloseTo(0, 9);
    expect(w0).toBeCloseTo(120, 9);
    expect(u1).toBeCloseTo(1, 9);
    expect(w1).toBeCloseTo(40, 9);
  });

  it("is longer for a longer way and for a greater change of scale", () => {
    expect(zoomPan(100, 100, 2000).length).toBeGreaterThan(zoomPan(100, 100, 200).length);
    expect(zoomPan(2000, 50, 0).length).toBeGreaterThan(zoomPan(2000, 500, 0).length);
    expect(zoomPan(100, 100, 0).length).toBe(0);
  });
});

describe("how long a flight takes", () => {
  it("is as long as its way where no time is named", () => {
    expect(flightSeconds(0)).toBe(FLIGHT_SECONDS.least);
    expect(flightSeconds(100)).toBe(FLIGHT_SECONDS.most);
    expect(flightSeconds(3)).toBeGreaterThan(flightSeconds(1));
    expect(flightSeconds(3)).toBeCloseTo(FLIGHT_SECONDS.base + 3 * FLIGHT_SECONDS.perLength);
  });

  it("takes exactly the time it is given", () => {
    expect(flightSeconds(0.2, 2)).toBe(2);
    expect(flightSeconds(40, 2)).toBe(2);
    expect(planFlight(view(0, 0, 100), view(900, 0, 100), { ...options, seconds: 2 }).seconds).toBe(2);
  });

  it("stretches a named time for a long way, up to the longest it may take", () => {
    expect(flightSeconds(1, 2, 4.5)).toBe(2);
    expect(flightSeconds(FLIGHT_ORDINARY_LENGTH, 2, 4.5)).toBe(2);
    expect(flightSeconds(FLIGHT_ORDINARY_LENGTH * 1.5, 2, 4.5)).toBeCloseTo(3);
    expect(flightSeconds(100, 2, 4.5)).toBe(4.5);
    // The first flight: the land to a district is an ordinary way, a building at the other end of the land a long one.
    const near = planFlight(view(0, 0, 1800, 0.7), view(200, 200, 140), { ...options, seconds: 2, maxSeconds: 4.5 });
    const far = planFlight(view(-700, -700, 45), view(700, 700, 45), { ...options, seconds: 2, maxSeconds: 4.5 });
    expect(near.seconds).toBe(2);
    expect(far.seconds).toBeGreaterThan(3);
    expect(far.seconds).toBeLessThanOrEqual(4.5);
  });
});
