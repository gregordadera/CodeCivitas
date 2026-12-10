// The grid search of the crossings keeps its arrays from one search to the next, but lets large ones go once the work
// that searched is done: a large solution's grids would hold some hundred MB for as long as the process runs. The ways
// stay the same.
import { describe, expect, it } from "vitest";
import { GRID_SCRATCH_KEPT, gridRoute, gridScratchSize } from "../src/layout/landscape-grid.js";

const a = { x0: 0, z0: 0, x1: 10, z1: 10 };
const b = { x0: 2990, z0: 2990, x1: 3000, z1: 3000 };
const bounds = { x0: -10, z0: -10, x1: 3010, z1: 3010 };
const box = { x0: 1400, z0: 1400, x1: 1600, z1: 1600 };
/** Lines enough for some 1.5 million states (point and direction). */
const lines = Array.from({ length: 600 }, (_, i) => 15 + i * 4.9);
/** The lines in front of the anchors, and more. */
const search = (more: number[]) => gridRoute(a, b, [box], bounds, 3, 2, [5, 5], [2995, 2995], [5, 2995, ...more], [5, 2995, ...more]);
const afterWork = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the arrays of the grid search", () => {
  it("are let go once the work is done when larger than kept, kept while it searches, and the ways stay the same", async () => {
    const small = search([]);
    expect(small).not.toBeNull();
    await afterWork();
    expect(gridScratchSize()).toBeGreaterThan(0);
    expect(gridScratchSize()).toBeLessThanOrEqual(GRID_SCRATCH_KEPT);
    const large = search(lines);
    expect(large).not.toBeNull();
    const size = gridScratchSize();
    expect(size).toBeGreaterThan(GRID_SCRATCH_KEPT);
    // The next search of the same work uses them.
    expect(search(lines)).toEqual(large);
    expect(gridScratchSize()).toBe(size);
    await afterWork();
    expect(gridScratchSize()).toBeLessThanOrEqual(GRID_SCRATCH_KEPT);
    expect(search(lines)).toEqual(large);
    expect(search([])).toEqual(small);
  });
});
