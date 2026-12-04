import { afterEach, describe, expect, it, vi } from "vitest";
import { layoutSite, NodeKind, type CityPackage } from "@codecivitas/core";
import { GROWN, GrowthClock, growthSeconds, planGrowth, STANDS } from "../src/render/growth.js";
import { gridCity, sampleCity } from "./helpers.js";

/** Earliest start among the buildings of a city. */
function firstStart(city: CityPackage, starts: Float32Array, node: number): number {
  let first = Infinity;
  for (let i = node + 1; i < city.subtreeEnd[node]!; i++) if (city.kind[i] === NodeKind.Building) first = Math.min(first, starts[i]!);
  return first;
}

describe("planGrowth: order of the build-up", () => {
  it("lets every building rise and nothing else", () => {
    const { city } = gridCity();
    const plan = planGrowth(city);
    expect(plan.growing).toBe(36);
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] === NodeKind.Building) expect(plan.starts[i]).toBeGreaterThanOrEqual(0);
      else expect(plan.starts[i]).toBe(STANDS);
    }
    expect(plan.totalSeconds).toBeCloseTo(growthSeconds(plan.starts, plan.riseSeconds), 5);
  });

  it("starts city after city, and inside a city from the centre outwards", () => {
    const { city, cities, buildings } = gridCity();
    const plan = planGrowth(city);
    // Both cities end at the same southern edge: west comes first.
    expect(plan.cities).toEqual(cities);
    expect(firstStart(city, plan.starts, cities[1]!)).toBeGreaterThan(firstStart(city, plan.starts, cities[0]!));
    // City 0 spans x 10..100, z 10..100; its centre is (55, 55). District 0 lies west of it, its buildings sit at
    // x = 22, 32, 42 (centres) and z = 22, 32, 42: the south-east corner is nearest to the centre.
    const d0 = buildings[0]!;
    const nearest = d0[8]!;
    const farthest = d0[0]!;
    expect(plan.starts[nearest]).toBeLessThan(plan.starts[farthest]!);
    for (const b of d0) expect(plan.starts[b]).toBeGreaterThanOrEqual(plan.starts[nearest]!);
  });

  it("builds from the south to the north on a laid-out city", () => {
    const city = sampleCity("S");
    const plan = planGrowth(city);
    expect(plan.cities.length).toBeGreaterThan(5);
    const south = (i: number) => city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]!;
    // Inside a city the wave runs from its centre outwards for 0.7 s (WAVE_SECONDS). A city whose centre is a park
    // starts its first building late in its wave, so the next city may begin a little before it, never a whole wave.
    const wave = 0.7;
    for (let k = 1; k < plan.cities.length; k++) {
      expect(south(plan.cities[k]!)).toBeLessThanOrEqual(south(plan.cities[k - 1]!));
      expect(firstStart(city, plan.starts, plan.cities[k]!)).toBeGreaterThan(firstStart(city, plan.starts, plan.cities[k - 1]!) - wave);
    }
    expect(firstStart(city, plan.starts, plan.cities.at(-1)!)).toBeGreaterThan(firstStart(city, plan.starts, plan.cities[0]!));
    let buildings = 0;
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) buildings++;
    expect(plan.growing).toBe(buildings);
  });

  it("takes a few seconds, however many cities there are", () => {
    for (const preset of ["tiny", "S", "M"] as const) {
      const plan = planGrowth(sampleCity(preset));
      expect(plan.totalSeconds).toBeGreaterThan(1);
      expect(plan.totalSeconds).toBeLessThanOrEqual(4.5 + 1e-3);
    }
    const quick = planGrowth(sampleCity("S"), { maxSeconds: 2, riseSeconds: 0.5 });
    expect(quick.totalSeconds).toBeLessThanOrEqual(2 + 1e-3);
    expect(quick.riseSeconds).toBe(0.5);
  });

  it("grows nothing on building land", () => {
    const site = layoutSite({
      source: { provider: "test", solution: "Shop.sln" },
      projects: [
        { id: "p:A", name: "A", folder: null, isTest: false },
        { id: "p:B", name: "B", folder: null, isTest: false },
      ],
    });
    const plan = planGrowth(site);
    expect(plan.growing).toBe(0);
    expect(plan.totalSeconds).toBe(0);
  });
});

describe("planGrowth: reload of the same solution", () => {
  it("lets nothing grow when the model is unchanged", () => {
    const plan = planGrowth(gridCity().city, { previous: gridCity().city });
    expect(plan.growing).toBe(0);
    expect(plan.totalSeconds).toBe(0);
    expect([...plan.starts].every((s) => s === STANDS)).toBe(true);
  });

  it("lets only new buildings grow", () => {
    const { city, buildings } = gridCity();
    const before = gridCity().city;
    const added = buildings[3]![4]!;
    before.strings[before.idRef[added]!] = "some other type"; // the old package does not know this building
    const plan = planGrowth(city, { previous: before });
    expect(plan.growing).toBe(1);
    expect(plan.starts[added]).toBe(0);
    expect(plan.totalSeconds).toBe(plan.riseSeconds);
    expect([...plan.starts].filter((s) => s !== STANDS)).toHaveLength(1);
  });

  it("grows everything after building land or for another solution", () => {
    const { city } = gridCity();
    const site = { ...gridCity().city, stage: "site" as const };
    expect(planGrowth(city, { previous: site }).growing).toBe(36);
    const other = gridCity().city;
    other.source = { provider: "test", solution: "Other.sln" };
    expect(planGrowth(city, { previous: other }).growing).toBe(36);
  });
});

describe("GrowthClock", () => {
  afterEach(() => vi.useRealTimers());

  it("runs on a timer, so it ends without animation frames", async () => {
    vi.useFakeTimers();
    let now = 1000;
    const ended = vi.fn();
    const clock = new GrowthClock(ended, () => now);
    expect(clock.running).toBe(false);
    expect(clock.seconds()).toBe(GROWN);

    let done = false;
    void clock.start(2).then(() => (done = true));
    expect(clock.running).toBe(true);
    now += 500;
    expect(clock.seconds()).toBeCloseTo(0.5, 5);
    await vi.advanceTimersByTimeAsync(1900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
    expect(clock.running).toBe(false);
    expect(clock.seconds()).toBe(GROWN);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("resolves when it is stopped or restarted", async () => {
    vi.useFakeTimers();
    const ended = vi.fn();
    const clock = new GrowthClock(ended, () => 0);
    const resolved: string[] = [];
    void clock.start(5).then(() => resolved.push("first"));
    void clock.start(5).then(() => resolved.push("second"));
    await vi.advanceTimersByTimeAsync(0);
    expect(resolved).toEqual(["first"]);
    clock.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(resolved).toEqual(["first", "second"]);
    expect(ended).toHaveBeenCalledTimes(2);
    await expect(clock.start(0)).resolves.toBeUndefined();
    expect(clock.running).toBe(false);
  });
});
