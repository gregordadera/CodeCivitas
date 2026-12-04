import { describe, expect, it } from "vitest";
import { invert, lookAt, multiply, perspective } from "../src/render/math.js";
import { outlineOccluder, viewportCoverage } from "../src/render/occlusion.js";

describe("close building outline", () => {
  const view = invert(multiply(perspective(45, 1, 0.1, 200), lookAt([0, 5, 0], [0, 5, -1])));

  it("measures how much of the viewport the building occupies, including when it extends outside the frame", () => {
    expect(viewportCoverage(view, [-5, -6, 10, 4], 10)).toBe(1);
    expect(viewportCoverage(view, [0, -4, 5, 2], 10)).toBeCloseTo(5 / 9);
    expect(viewportCoverage(view, [30, -4, 10, 2], 10)).toBe(0);
  });

  it("requires a close, substantial obstruction and restores the solid building below the release threshold", () => {
    expect(outlineOccluder(13, 1, false)).toBe(false);
    expect(outlineOccluder(6, 0.49, false)).toBe(false);
    expect(outlineOccluder(6, 0.51, false)).toBe(true);
    expect(outlineOccluder(6, 0.45, true)).toBe(true);
    expect(outlineOccluder(6, 0.42, true)).toBe(false);
  });
});
