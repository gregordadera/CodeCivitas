import { describe, expect, it } from "vitest";
import { BlockStates, HATCH, hatchCoordinate, hatchCoverage, hatchLevel, hatchSegments } from "../src/render/hatch.js";
import { HATCH_FRAGMENT } from "../src/render/three/hatch-shaders.js";
import { BITS } from "../src/render/three/shaders.js";
import { NodeState } from "../src/render/types.js";

/** Mean share of stripe over `periods` coarse periods, sampled finely. */
function meanCoverage(perPixel: number, extent = 1e6): number {
  const span = HATCH.period * 2 ** (Math.floor(hatchLevel(perPixel)) + 1) * 4;
  const n = 8000;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += hatchCoverage(((i + 0.5) / n) * span, perPixel, extent);
  return sum / n;
}

describe("hatching: where the stripes are", () => {
  it("runs from the upper left to the lower right on every wall seen from outside", () => {
    // South wall (normal +z): x runs to the right. One metre to the right and one down is the same stripe.
    expect(hatchCoordinate(3, 5, 9, 0, 0, 1)).toBeCloseTo(hatchCoordinate(4, 4, 9, 0, 0, 1), 9);
    // North wall (normal -z): seen from outside x runs to the left.
    expect(hatchCoordinate(3, 5, 9, 0, 0, -1)).toBeCloseTo(hatchCoordinate(2, 4, 9, 0, 0, -1), 9);
    // East wall (normal +x): z runs to the left; west wall: to the right.
    expect(hatchCoordinate(3, 5, 9, 1, 0, 0)).toBeCloseTo(hatchCoordinate(3, 4, 8, 1, 0, 0), 9);
    expect(hatchCoordinate(3, 5, 9, -1, 0, 0)).toBeCloseTo(hatchCoordinate(3, 4, 10, -1, 0, 0), 9);
    // Across the stripes the value changes.
    expect(hatchCoordinate(3, 5, 9, 0, 0, 1)).not.toBeCloseTo(hatchCoordinate(4, 6, 9, 0, 0, 1), 3);
  });

  it("lays the stripes on a roof as the map from above shows them, whatever the slope", () => {
    // On the map x runs to the right and z down: one to the right and one down is the same stripe.
    expect(hatchCoordinate(3, 20, 9, 0, 1, 0)).toBeCloseTo(hatchCoordinate(4, 20, 10, 0, 1, 0), 9);
    // A gable: the height does not move a stripe on the map.
    expect(hatchCoordinate(3, 20, 9, 0, 0.83, 0.56)).toBeCloseTo(hatchCoordinate(4, 23, 10, 0, 0.83, 0.56), 9);
    // A steep face (a spire) is a wall.
    expect(hatchCoordinate(3, 20, 9, 0, 0.2, 0.98)).toBeCloseTo(hatchCoordinate(4, 19, 9, 0, 0.2, 0.98), 9);
  });

  it("is anchored in the world: the value does not depend on anything but the place", () => {
    expect(hatchCoordinate(1000.5, 0, -2000.25, 0, 1, 0)).toBe(1000.5 + 2000.25);
  });
});

describe("hatching: how much of a pixel is stripe", () => {
  it("shows stripes one period apart from close by", () => {
    const px = 0.01; // a centimetre per pixel
    expect(hatchLevel(px)).toBe(0);
    for (const k of [-3, 0, 1, 2, 7]) expect(hatchCoverage(k * HATCH.period, px, 100)).toBe(1);
    for (const k of [0, 1, 2]) expect(hatchCoverage((k + 0.5) * HATCH.period, px, 100)).toBe(0);
    // A floor of one storey shows at least two stripes up its side.
    expect(3 / HATCH.period).toBeGreaterThanOrEqual(2);
  });

  it("never draws stripes closer than a few pixels", () => {
    for (const px of [0.01, 0.2, 0.5, 1.3, 4, 20]) {
      const k = Math.floor(hatchLevel(px));
      // The stripes that stay, and the ones that thin out between them.
      expect((HATCH.period * 2 ** (k + 1)) / px).toBeGreaterThanOrEqual(HATCH.minPixels - 1e-9);
      expect((HATCH.period * 2 ** k) / px).toBeGreaterThanOrEqual(HATCH.minPixels / 2 - 1e-9);
    }
  });

  it("keeps every second stripe when the spacing doubles", () => {
    // Exactly one step further away: spacing two periods, the stripes at even multiples twice as wide.
    const px = (2 * HATCH.period) / HATCH.minPixels;
    expect(hatchLevel(px)).toBeCloseTo(1, 9);
    expect(hatchCoverage(0, px, 1e6)).toBe(1);
    expect(hatchCoverage(2 * HATCH.period, px, 1e6)).toBe(1);
    expect(hatchCoverage(HATCH.period, px, 1e6)).toBe(0);
    expect(hatchCoverage(3 * HATCH.period, px, 1e6)).toBe(0);
  });

  it("keeps the share of stripe the same at every distance, so nothing changes its brightness", () => {
    for (const px of [0.01, 0.2, 0.3, 0.37, 0.45, 0.6, 0.9, 1.7, 5, 33]) expect(meanCoverage(px)).toBeCloseTo(HATCH.duty, 2);
  });

  it("changes smoothly with the distance: no jump where the spacing doubles", () => {
    for (const level of [1, 2, 3]) {
      const px = (2 ** level * HATCH.period) / HATCH.minPixels;
      for (const at of [0, 0.3, 0.7, 1.4, 2.1, 2.8, 4.9]) {
        expect(hatchCoverage(at, px * 0.999, 1e6)).toBeCloseTo(hatchCoverage(at, px * 1.001, 1e6), 2);
      }
    }
  });

  it("becomes an even tint of the same share where a face is too small for a stripe and a gap", () => {
    // A building of 10 m at four metres per pixel is a few pixels wide.
    for (const at of [0, 1, 2.5, 7]) expect(hatchCoverage(at, 4, 10)).toBeCloseTo(HATCH.duty, 9);
    // A small annex from close by.
    expect(hatchCoverage(0.2, 0.01, 0.5)).toBeCloseTo(HATCH.duty, 9);
    // The same building from close by still has stripes and gaps.
    expect(hatchCoverage(0, 0.05, 10)).toBe(1);
    expect(hatchCoverage(HATCH.period / 2, 0.05, 10)).toBe(0);
  });
});

describe("hatching: the GLSL is written from the same numbers", () => {
  it("carries period, share and the smallest size in pixels", () => {
    expect(HATCH_FRAGMENT).toContain(`${HATCH.minPixels}.0 / ${HATCH.period}`);
    expect(HATCH_FRAGMENT).toContain(`${HATCH.duty}, even`);
    expect(HATCH_FRAGMENT).not.toMatch(/undefined|NaN/);
  });

  it("uses the bit of NodeState.Hatched", () => {
    expect(BITS).toContain(`STATE_HATCHED = ${NodeState.Hatched};`);
  });
});

describe("far-view blocks: the summary of their buildings", () => {
  const { Dimmed, Hidden, Highlighted, Selected, Hatched } = NodeState;
  const summary = (...states: number[]) => {
    const block = new BlockStates();
    block.reset();
    for (const s of states) block.add(s);
    return block.summary();
  };

  it("is as before without hatching: dimmed or hidden if all are, highlighted if any is", () => {
    expect(summary(0, 0)).toBe(0);
    expect(summary(Dimmed, Dimmed)).toBe(Dimmed);
    expect(summary(Dimmed, 0)).toBe(0);
    expect(summary(Hidden, Hidden)).toBe(Hidden | Dimmed);
    expect(summary(Hidden, Dimmed)).toBe(Dimmed);
    expect(summary(Dimmed, Dimmed | Highlighted)).toBe(Dimmed | Highlighted);
    expect(summary(Selected, 0)).toBe(0);
  });

  it("is hatched if every building that stands out is hatched", () => {
    expect(summary(Highlighted | Hatched, Highlighted | Hatched)).toBe(Highlighted | Hatched);
    expect(summary(Dimmed, Highlighted | Hatched, Dimmed)).toBe(Highlighted | Hatched);
    // The bit alone, as another lens may set it.
    expect(summary(Hatched, 0)).toBe(Hatched);
  });

  it("is not hatched once one highlighted building is plain: a block must not look all in doubt", () => {
    expect(summary(Highlighted | Hatched, Highlighted)).toBe(Highlighted);
    expect(summary(Highlighted, Dimmed, Highlighted | Hatched)).toBe(Highlighted);
  });

  it("does not count hidden buildings", () => {
    expect(summary(Hidden | Highlighted | Hatched, 0) & Hatched).toBe(0);
    expect(summary(Hidden | Highlighted, Highlighted | Hatched) & Hatched).toBe(Hatched);
  });

  it("reports every bit of its buildings and starts over with reset", () => {
    const block = new BlockStates();
    block.add(Selected);
    block.add(Highlighted | Hatched);
    expect(block.union).toBe(Selected | Highlighted | Hatched);
    block.reset();
    expect(block.union).toBe(0);
    expect(block.summary()).toBe(Hidden | Dimmed); // an empty block shows nothing
  });
});

describe("mini map: the lines of a hatched area", () => {
  it("draws at least two lines, also on a small area", () => {
    expect(hatchSegments(10, 10, 4, 4)).toHaveLength(2);
    expect(hatchSegments(10, 10, 5, 3, 4)).toHaveLength(2);
    expect(hatchSegments(10, 10, 0, 4)).toHaveLength(0);
  });

  it("spreads them evenly, about the spacing apart", () => {
    const lines = hatchSegments(0, 0, 40, 20, 4);
    // 60 pixels of range, a line every 4 · √2 pixels of it.
    expect(lines).toHaveLength(Math.round(60 / (4 * Math.SQRT2)));
    const c = lines.map(([x0, y0]) => x0 - y0);
    for (let i = 1; i < c.length; i++) expect(c[i]! - c[i - 1]!).toBeCloseTo(60 / lines.length, 9);
  });

  it("runs every line from the upper left to the lower right and keeps it inside the area", () => {
    const [x, y, w, h] = [7, 3, 23, 11];
    for (const [x0, y0, x1, y1] of hatchSegments(x, y, w, h, 3)) {
      // 45 degrees, downwards to the right.
      expect(x1 - x0).toBeGreaterThan(0);
      expect(x1 - x0).toBeCloseTo(y1 - y0, 9);
      for (const [px, py] of [[x0, y0], [x1, y1]] as const) {
        expect(px).toBeGreaterThanOrEqual(x - 1e-9);
        expect(px).toBeLessThanOrEqual(x + w + 1e-9);
        expect(py).toBeGreaterThanOrEqual(y - 1e-9);
        expect(py).toBeLessThanOrEqual(y + h + 1e-9);
      }
      // It starts at the top or the left edge and ends at the bottom or the right edge.
      expect(Math.min(Math.abs(y0 - y), Math.abs(x0 - x))).toBeLessThan(1e-9);
      expect(Math.min(Math.abs(y1 - (y + h)), Math.abs(x1 - (x + w)))).toBeLessThan(1e-9);
    }
  });

  it("does not depend on the scale: the same area in pixels gets the same lines", () => {
    expect(hatchSegments(0, 0, 12, 8)).toEqual(hatchSegments(0, 0, 12, 8));
    expect(hatchSegments(100, 50, 12, 8).map(([x0, y0, x1, y1]) => [x0 - 100, y0 - 50, x1 - 100, y1 - 50])).toEqual(
      hatchSegments(0, 0, 12, 8).map((s) => s.map((v) => expect.closeTo(v, 9))),
    );
  });
});
