import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DETAIL, DETAIL_LEVELS } from "../src/render/detail.js";
import { CARS_DRAWN_PX, CARS_MOTION_PX, PEOPLE_DRAWN_PX, PEOPLE_MOTION_PX, seenMoving } from "../src/render/life-motion.js";
import { pixelsPerMetre } from "../src/render/lod.js";
import { RING_SPEED } from "../src/render/scatter.js";

const KINDS = [
  { name: "cars", height: 1.5, drawn: CARS_DRAWN_PX, motion: CARS_MOTION_PX },
  { name: "people", height: 1.75, drawn: PEOPLE_DRAWN_PX, motion: PEOPLE_MOTION_PX },
] as const;

describe("what is drawn moves", () => {
  it("at every graphics level with motion: no size at which a figure is drawn in full but stands", () => {
    for (const level of DETAIL_LEVELS) {
      if (level === 1) continue; // the lowest level stands for good (`lifeStands`)
      const scale = DETAIL[level].lifeScale;
      for (const kind of KINDS) {
        const from = kind.drawn * scale;
        for (let px = from; px < 40; px += 0.05) {
          // Only a figure too small for its movement to be seen may stand though it is drawn.
          if (px >= kind.motion) expect(seenMoving(px, from, kind.motion), `${kind.name} of ${px.toFixed(2)} px at level ${level}`).toBe(true);
        }
        expect(seenMoving(from - 0.01, from, kind.motion)).toBe(false);
      }
    }
  });

  it("from the middle level down nothing drawn stands at all", () => {
    for (const level of [2, 3] as const) {
      for (const kind of KINDS) expect(kind.drawn * DETAIL[level].lifeScale).toBeGreaterThanOrEqual(kind.motion);
    }
  });

  it("cars drive in the view of a city: 400 metres away in a window 700 pixels high, at the level above the middle", () => {
    // The view `distance: "city"` of a city of the sample stands about 410 m from its ground point.
    const drawn = pixelsPerMetre(700 * DETAIL[4].pixelRatio.scale, 45);
    const px = (1.5 * drawn) / 400;
    const from = CARS_DRAWN_PX * DETAIL[4].lifeScale;
    expect(px).toBeGreaterThan(from);
    expect(seenMoving(px, from, CARS_MOTION_PX)).toBe(true);
    // Its way on screen in a second is plain to see: several pixels.
    expect((RING_SPEED * drawn) / 400).toBeGreaterThan(8);
  });

  it("a figure of a kind that never moves does not", () => {
    expect(seenMoving(50, 3, 0)).toBe(false);
  });

  it("is the rule of the layer that draws them", () => {
    const source = readFileSync(new URL("../src/render/three/life.ts", import.meta.url), "utf8");
    expect(source).toContain("seenMoving(px, min, kind.motionPx)");
  });
});
