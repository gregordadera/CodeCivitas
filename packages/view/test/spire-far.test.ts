import { describe, expect, it } from "vitest";
import { Flag } from "@codecivitas/core";
import { spireHeight } from "../src/render/building-shape.js";
import { spireMark, SPIRE_SHADOW_GROW_PX, SPIRE_SHADOW_SHARE } from "../src/render/flat/flat-scene.js";

describe("the tallest spires from afar on the 2D map", () => {
  it("keeps the shadow of a great outlier long on screen, and leaves the others as they were", () => {
    const outlier = spireHeight(Flag.Spire, 60, 18241 / 800);
    const just = spireHeight(Flag.Spire, 60);
    const scale = 0.4; // pixels per metre: the 2D overview of AICB
    const far = spireMark(0, 0, 20, 20, outlier, scale, 60)!;
    expect(far.shadow * scale).toBeGreaterThan(0.8 * SPIRE_SHADOW_GROW_PX);
    // Just above the cap: as before.
    expect(spireMark(0, 0, 20, 20, just, scale, 60)!.shadow).toBeCloseTo(just * SPIRE_SHADOW_SHARE, 9);
    // Close up the shadow is as long as the spire says.
    expect(spireMark(0, 0, 20, 20, outlier, 20, 60)!.shadow).toBeCloseTo(outlier * SPIRE_SHADOW_SHARE, 9);
    // Without the height of the building (an old caller): as before.
    expect(spireMark(0, 0, 20, 20, outlier, scale)!.shadow).toBeCloseTo(outlier * SPIRE_SHADOW_SHARE, 9);
    // A roof too small to carry a spire on screen: only the greatest outliers still show.
    const tiny = 0.1;
    expect(spireMark(0, 0, 20, 20, just, tiny, 60)).toBeNull();
    expect(spireMark(0, 0, 20, 20, outlier, tiny, 60)!.shadow * tiny).toBeGreaterThan(0.8 * SPIRE_SHADOW_GROW_PX);
  });
});
