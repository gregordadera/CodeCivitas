import { describe, expect, it } from "vitest";
import { blockGrowth, GROWN, grownDeck, grownHeight, growthSeconds, growthShare, HELD, sinkClock, sinkPlan, STANDS } from "../src/render/growth.js";
import { BUILDING_VERTEX } from "../src/render/three/building-shaders.js";

describe("growthShare: the share of its height a building has in a build-up", () => {
  it("is nothing until the building starts, everything once it has risen, and eases out in between", () => {
    expect(growthShare(0, 0.5, 1)).toBe(0);
    expect(growthShare(0.5, 0.5, 1)).toBe(0);
    expect(growthShare(1.5, 0.5, 1)).toBe(1);
    expect(growthShare(9, 0.5, 1)).toBe(1);
    // Half of the time: seven eighths of the height.
    expect(growthShare(1, 0.5, 1)).toBeCloseTo(0.875, 12);
    let before = 0;
    for (let t = 0.5; t <= 1.5; t += 0.05) {
      const s = growthShare(t, 0.5, 1);
      expect(s).toBeGreaterThanOrEqual(before);
      before = s;
    }
  });

  it("lets a building that stands stand, at any time of the clock and while no clock runs", () => {
    expect(growthShare(0, STANDS, 0.8)).toBe(1);
    expect(growthShare(3, STANDS, 0.8)).toBe(1);
    expect(growthShare(GROWN, 4.2, 0.8)).toBe(1);
    expect(growthShare(GROWN, STANDS, 0.8)).toBe(1);
  });

  it("is what the shader of the buildings computes", () => {
    // The two lines of the shader this function repeats: change them together.
    expect(BUILDING_VERTEX).toContain("float grow = clamp((uGrowTime - iGrow) / uGrowRise, 0.0, 1.0);");
    expect(BUILDING_VERTEX).toContain("grow = 1.0 - (1.0 - grow) * (1.0 - grow) * (1.0 - grow);");
  });
});

describe("grownHeight: where something on or at a building is while the building rises", () => {
  it("keeps what is over the roof as far over it", () => {
    // A sign 2.5 m over a roof at 20 m.
    expect(grownHeight(22.5, 20, 1)).toBe(22.5);
    expect(grownHeight(22.5, 20, 0.5)).toBe(12.5);
    expect(grownHeight(22.5, 20, 0)).toBe(2.5);
    // At the top itself: the top.
    expect(grownHeight(20, 20, 0.25)).toBe(5);
  });

  it("keeps what is on the wall at most as high as the wall is", () => {
    expect(grownHeight(6, 20, 1)).toBe(6);
    expect(grownHeight(6, 20, 0.5)).toBe(6);
    expect(grownHeight(6, 20, 0.25)).toBe(5);
    expect(grownHeight(6, 20, 0)).toBe(0);
  });

  it("has no jump between the two, and gives the full height of a building that stands", () => {
    for (const share of [0, 0.3, 0.7, 1]) expect(grownHeight(20 - 1e-9, 20, share)).toBeCloseTo(grownHeight(20, 20, share), 6);
    for (const y of [0, 3, 20, 31]) expect(grownHeight(y, 20, 1)).toBe(y);
  });
});

describe("grownDeck: the deck of a scaffold a worker stands on while the building rises", () => {
  it("is the worker's own deck once the scaffold has it, and the highest there is before", () => {
    // A body of 9 m: decks at 0, 2, 4, 6 and 8 m.
    expect(grownDeck(8, 9, 1, 2)).toBe(8);
    expect(grownDeck(8, 9, 0.5, 2)).toBe(4);
    expect(grownDeck(8, 9, 0.1, 2)).toBe(0);
    expect(grownDeck(2, 9, 0.5, 2)).toBe(2);
    expect(grownDeck(0, 9, 0, 2)).toBe(0);
  });
});

describe("sinkPlan and sinkClock: buildings that stand go into the ground before they rise again", () => {
  const starts = Float32Array.of(STANDS, 0.35, STANDS, 0.5, 1.2, STANDS);

  it("lets what will rise sink at once and leaves the others as they are", () => {
    const plan = sinkPlan(starts, 0.3)!;
    expect(plan.seconds).toBe(0.3);
    expect(Array.from(plan.starts)).toEqual([STANDS, 0, STANDS, 0, 0, STANDS]);
    // The starts that were asked for are not touched, and the build-up is as long as without sinking.
    expect(Array.from(starts)).toEqual([STANDS, 0.35, STANDS, 0.5, 1.2, STANDS].map(Math.fround));
    expect(growthSeconds(starts, 0.8)).toBeCloseTo(2, 6);
  });

  it("sinks until the first building starts to rise at the latest", () => {
    expect(sinkPlan(starts, 5)!.seconds).toBe(Math.fround(0.35));
    expect(sinkPlan(starts, 0.2)!.seconds).toBe(0.2);
  });

  it("is nothing where no time is given, where a building starts at once, and where nothing rises", () => {
    expect(sinkPlan(starts, 0)).toBeNull();
    expect(sinkPlan(starts, -1)).toBeNull();
    expect(sinkPlan(starts, Number.NaN)).toBeNull();
    expect(sinkPlan(Float32Array.of(STANDS, 0, 0.4), 0.3)).toBeNull();
    expect(sinkPlan(Float32Array.of(STANDS, STANDS), 0.3)).toBeNull();
    expect(sinkPlan(new Float32Array(0), 0.3)).toBeNull();
  });

  it("runs the clock back, so the height goes from all of it to nothing, slowly first, and never the other way", () => {
    const share = (seconds: number) => growthShare(sinkClock(seconds, 0.3, 0.8), 0, 0.8);
    expect(share(0)).toBe(1);
    expect(share(0.3)).toBe(0);
    expect(share(1)).toBe(0);
    // A third of the time: 1 - (1/3)^3 of the height is left.
    expect(share(0.1)).toBeCloseTo(1 - 1 / 27, 9);
    expect(share(0.2)).toBeCloseTo(1 - 8 / 27, 9);
    let before = 1;
    for (let t = 0; t <= 0.3; t += 0.01) {
      expect(share(t)).toBeLessThanOrEqual(before);
      before = share(t);
    }
    // A building that stands is not moved by the clock running back.
    expect(growthShare(sinkClock(0.2, 0.3, 0.8), STANDS, 0.8)).toBe(1);
  });

  it("ends where the rise begins: nothing is drawn of a building between the two", () => {
    const plan = sinkPlan(starts, 0.3)!;
    // The last moment of the sinking and the first after it, for the first building to rise (start 0.35).
    expect(growthShare(sinkClock(plan.seconds, plan.seconds, 0.8), plan.starts[1]!, 0.8)).toBe(0);
    expect(growthShare(plan.seconds, starts[1]!, 0.8)).toBe(0);
  });
});

describe("blockGrowth: how a far-view block takes part in a build-up", () => {
  it("stands where all its buildings stand", () => {
    expect(blockGrowth([STANDS, STANDS])).toBe(STANDS);
    expect(blockGrowth([])).toBe(STANDS);
  });

  it("rises with its first building where all of them rise", () => {
    expect(blockGrowth([1.5, 0.25, 0.75])).toBe(0.25);
    expect(blockGrowth([0])).toBe(0);
  });

  it("is held back where some stand and some rise: its buildings are then drawn one by one", () => {
    expect(blockGrowth([STANDS, 0.4, STANDS])).toBe(HELD);
    expect(blockGrowth([0.4, STANDS])).toBe(HELD);
    // Held means not drawn at any time of a clock, and not while none runs either: the layer puts it back.
    expect(growthShare(60, HELD, 0.8)).toBe(0);
    expect(growthShare(GROWN, HELD, 0.8)).toBe(0);
  });
});
