import { describe, expect, it } from "vitest";
import {
  BlockStates,
  DOTS,
  dotCoordinate,
  dotCoverage,
  hatchCoordinate,
  hatchCoverage,
  HATCH,
  litTilesNear,
  standOut,
  blockWeight,
  STAND_OUT_WEIGHT,
} from "../src/render/hatch.js";
import {
  BY_NAMES_PALE,
  CLASS_COLORS,
  classLook,
  contrast,
  duskShown,
  GLOW_TIER,
  HOT_RAMP_STOPS,
  hexRgb,
  luminance,
  RAMP_STEPS,
  RAMP_STOPS,
  RAMP_TIERS,
  rampStep,
  TIER_STATE_COLORS,
  tierColor,
  tierPalette,
  tierState,
  tierSwatch,
  withinTier,
} from "../src/render/lens-ramp.js";
import { NodeState } from "../src/render/types.js";

const lum = (hex: string) => luminance(hexRgb(hex));

describe("lens ramp: tiers from dark to light", () => {
  it("grows lighter with every step of the glowing tiers", () => {
    // Tiers 0 and 1 are not shown as they are but mixed into the dusk (next test); the ramp proper starts at tier 2.
    expect(lum(tierColor(1))).toBeGreaterThan(lum(tierColor(0)));
    const shades: number[] = [];
    for (let t = GLOW_TIER; t < RAMP_TIERS; t++) {
      for (let s = 0; s < RAMP_STEPS; s++) shades.push(lum(tierColor(t, (s + 0.5) / RAMP_STEPS)));
    }
    for (let k = 1; k < shades.length; k++) expect(shades[k]!, `step ${k}`).toBeGreaterThan(shades[k - 1]!);
    // The last step of one glowing tier stays below the first of the next one.
    expect(lum(tierColor(2, 1))).toBeLessThan(lum(tierColor(3, 0)));
    expect(lum(tierColor(3, 1))).toBeLessThan(lum(tierColor(4, 0)));
  });

  it("shows tiers 0 and 1 nearly grey at dusk, the glowing ones as they are", () => {
    expect(tierState(0)).toBe(NodeState.Dimmed);
    expect(tierState(1)).toBe(0);
    expect(tierState(2)).toBe(NodeState.Highlighted);
    expect(tierState(4)).toBe(NodeState.Highlighted);
    const spread = (hex: string) => {
      const [r, g, b] = hexRgb(hex);
      return Math.max(r, g, b) - Math.min(r, g, b);
    };
    expect(spread(tierSwatch(0))).toBeLessThan(16);
    expect(spread(tierSwatch(1))).toBeLessThan(24);
    expect(tierSwatch(4)).toBe(tierColor(4, 0.5));
    // Samples rise like the city: 0 < 1 < 2 < 3 < 4, by day and in the deeper dusk of the night.
    for (const night of [false, true]) for (let t = 1; t < RAMP_TIERS; t++) expect(lum(tierSwatch(t, night))).toBeGreaterThan(lum(tierSwatch(t - 1, night)));
    // The night deepens the dark tiers and leaves the glowing ones.
    expect(lum(tierSwatch(1, true))).toBeLessThan(lum(tierSwatch(1)));
    expect(tierSwatch(3, true)).toBe(tierSwatch(3));
  });

  it("keeps the top tier readable against the dark ground and 'not known' apart from 'low'", () => {
    const ground = hexRgb(duskShown("#000000", 0));
    expect(contrast(hexRgb(tierColor(4, 0.5)), ground)).toBeGreaterThan(7);
    expect(contrast(hexRgb(tierColor(2, 0.5)), ground)).toBeGreaterThan(1.8);
    // Not known glows a dim grey: lighter than low and moderate as they show, never on the ramp.
    expect(lum(TIER_STATE_COLORS.unknown)).toBeGreaterThan(lum(tierSwatch(1)));
    expect(RAMP_STOPS).not.toContain(TIER_STATE_COLORS.unknown);
  });

  it("has no green, keeps its tiers apart and stays away from the warm ramp for every kind of colour vision", () => {
    // Colour vision deficiency simulated after Machado, Oliveira and Fernandes (2009), severity 1, in linear RGB.
    const visions: Record<string, number[][]> = {
      normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
      deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
      tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
    };
    const linear = (hex: string) => hexRgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    const oklab = ([r, g, b]: number[]) => {
      const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
      const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
      const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
      return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
    };
    const seen = (matrix: number[][], hex: string) => oklab(matrix.map((row) => Math.min(1, Math.max(0, row[0]! * linear(hex)[0]! + row[1]! * linear(hex)[1]! + row[2]! * linear(hex)[2]!))));
    const apart = (a: string, b: string, matrix: number[][]) => Math.hypot(...seen(matrix, a).map((v, k) => v - seen(matrix, b)[k]!));
    for (let t = GLOW_TIER; t < RAMP_TIERS; t++) {
      for (let s = 0; s < RAMP_STEPS; s++) {
        const [r, g, b] = hexRgb(tierColor(t, (s + 0.5) / RAMP_STEPS));
        // Never green: green is not the strongest channel, and blue leads.
        expect(g, `tier ${t}`).toBeLessThan(Math.max(r, b));
        expect(b, `tier ${t}`).toBeGreaterThan(r);
      }
    }
    for (const [name, matrix] of Object.entries(visions)) {
      for (let t = GLOW_TIER + 1; t < RAMP_TIERS; t++) expect(apart(tierColor(t, 0.5), tierColor(t - 1, 0.5), matrix), `${name} tier ${t}`).toBeGreaterThan(0.1);
      for (let t = GLOW_TIER; t < RAMP_TIERS; t++) expect(apart(tierColor(t, 0.5), tierColor(t, 0.5, HOT_RAMP_STOPS), matrix), `${name} vs hotspots, tier ${t}`).toBeGreaterThan(0.1);
    }
  });

  it("finds the position inside a tier and its step", () => {
    expect(withinTier(0.5, 2)).toBeCloseTo(0.5, 6); // 0.5 × 5 - 2
    expect(withinTier(0.1, 2)).toBe(0);
    expect(withinTier(1, 4)).toBe(1);
    expect(rampStep(0)).toBe(0);
    expect(rampStep(0.999)).toBe(RAMP_STEPS - 1);
    expect(rampStep(1)).toBe(RAMP_STEPS - 1);
  });

  it("builds a palette behind the package's colours that rises with the ramp, 'not known' weakest", () => {
    const base = ["#111111", "#222222"];
    const p = tierPalette(base);
    expect(p.palette.slice(0, 2)).toEqual(base);
    expect(p.palette.length).toBe(base.length + 1 + GLOW_TIER + (RAMP_TIERS - GLOW_TIER) * RAMP_STEPS);
    expect(p.palette[p.unknown]).toBe(TIER_STATE_COLORS.unknown);
    const indices = [p.index(0, 0), p.index(1, 0.9), p.index(2, 0), p.index(2, 0.99), p.index(3, 0.5), p.index(4, 0), p.index(4, 1)];
    for (let k = 1; k < indices.length; k++) expect(indices[k]!).toBeGreaterThan(indices[k - 1]!);
    expect(p.unknown).toBeLessThan(p.index(0, 0));
    expect(p.index(9, 1)).toBe(p.index(4, 1));
    expect(p.palette[p.index(3, 0.5)]).toBe(tierColor(3, (rampStep(0.5) + 0.5) / RAMP_STEPS));
  });
});

describe("lens ramp: classes and their origin", () => {
  it("has eight colours of Okabe and Ito and a neutral rest", () => {
    expect(CLASS_COLORS).toHaveLength(9);
    expect(new Set(CLASS_COLORS).size).toBe(9);
    const [r, g, b] = hexRgb(CLASS_COLORS[8]!);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(16);
  });

  it("draws certain plain, the provider's hatched, names paler and dotted", () => {
    expect(classLook(2, "certain")).toEqual({ color: CLASS_COLORS[2], state: 0 });
    expect(classLook(2, "provider")).toEqual({ color: CLASS_COLORS[2], state: NodeState.Hatched });
    const names = classLook(2, "names");
    expect(names.state).toBe(NodeState.Dotted);
    expect(lum(names.color)).toBeGreaterThan(lum(CLASS_COLORS[2]!));
    expect(BY_NAMES_PALE).toBeGreaterThan(0.2);
    expect(classLook(99, "certain").color).toBe(CLASS_COLORS[8]);
  });
});

describe("dots: the pattern of a rule of CodeCivitas", () => {
  it("is a lattice: dots only where both stripe sets cross", () => {
    const step = 0.01;
    const extent = 50;
    // On a stripe of the hatching and on one of the other set: a dot.
    const on = dotCoverage(0, step, 0, step, extent);
    expect(on).toBeGreaterThan(0.9);
    // Between the stripes of either set: nothing.
    const half = HATCH.period / 2; // the middle between two stripes from close by
    expect(dotCoverage(half, step, 0, step, extent)).toBeLessThan(0.05);
    expect(dotCoverage(0, step, half, step, extent)).toBeLessThan(0.05);
    // The second coordinate runs at right angles to the hatching on walls and roofs.
    expect(dotCoordinate(1, 0, 0, 0, 0, 1)).toBe(hatchCoordinate(1, 0, 0, 0, 0, 1));
    expect(dotCoordinate(0, 1, 0, 0, 0, 1)).toBe(-hatchCoordinate(0, 1, 0, 0, 0, 1));
    expect(dotCoordinate(1, 0, 1, 0, 1, 0)).toBe(2);
    expect(hatchCoordinate(1, 0, 1, 0, 1, 0)).toBe(0);
  });

  it("becomes an even tint of the same share where the face is small", () => {
    const even = dotCoverage(0.3, 0.01, 0.7, 0.01, 0.01);
    expect(even).toBeCloseTo(DOTS.duty * DOTS.duty, 2);
    // The hatching does the same with its own share.
    expect(hatchCoverage(0.3, 0.01, 0.01)).toBeCloseTo(HATCH.duty, 2);
  });

  it("gives a far-view block the dots when its standing-out buildings are dotted, the stripes win", () => {
    const s = new BlockStates();
    s.reset();
    s.add(NodeState.Dotted);
    s.add(NodeState.Dotted | NodeState.Highlighted);
    expect(s.summary() & NodeState.Dotted).toBeTruthy();
    s.add(NodeState.Hatched);
    expect(s.summary() & (NodeState.Hatched | NodeState.Dotted)).toBe(NodeState.Hatched);
    s.reset();
    s.add(NodeState.Dotted);
    s.add(NodeState.Highlighted); // a plain building that stands out: no pattern for the block
    expect(s.summary() & (NodeState.Hatched | NodeState.Dotted)).toBe(0);
    s.reset();
    s.add(NodeState.Dotted | NodeState.Hidden);
    expect(s.summary() & NodeState.Dotted).toBe(0);
  });
});

describe("far view under a lens that lights the whole city", () => {
  it("colours a block by what stands out in it: plain glow before a doubt before the rest", () => {
    expect(standOut(0)).toBe(0);
    expect(standOut(NodeState.Dimmed)).toBe(0);
    expect(standOut(NodeState.Highlighted)).toBe(2);
    expect(standOut(NodeState.Highlighted | NodeState.Hatched)).toBe(1);
    expect(standOut(NodeState.Highlighted | NodeState.Dotted)).toBe(1);
    expect(standOut(NodeState.Highlighted | NodeState.Hidden)).toBe(-1);
    // In a block with a plain glow: that counts most, a doubt and the rest once, a hidden building not at all.
    expect(blockWeight(NodeState.Highlighted, 2)).toBe(STAND_OUT_WEIGHT);
    expect(blockWeight(NodeState.Highlighted | NodeState.Hatched, 2)).toBe(1);
    expect(blockWeight(NodeState.Dimmed, 2)).toBe(1);
    expect(blockWeight(NodeState.Hidden, 2)).toBe(0);
    // Without anything that stands out every building counts the same.
    expect(blockWeight(0, 0)).toBe(1);
    expect(blockWeight(NodeState.Highlighted | NodeState.Hatched, 1)).toBe(STAND_OUT_WEIGHT);
  });

  it("draws lit tiles near only while few tiles are lit", () => {
    expect(litTilesNear(3, 6)).toBe(true); // a small city: always
    expect(litTilesNear(16, 20)).toBe(true);
    expect(litTilesNear(62, 248)).toBe(true); // a quarter of a large city
    expect(litTilesNear(63, 248)).toBe(false);
    expect(litTilesNear(229, 248)).toBe(false); // Complexity at L: the far blocks glow instead
  });
});
