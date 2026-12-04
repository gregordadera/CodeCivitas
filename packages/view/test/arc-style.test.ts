import { describe, expect, it } from "vitest";
import { EDGE_KINDS } from "@codecivitas/core";
import { RELATION_COLORS } from "../src/app/relations.js";
import {
  ARC_KIND_COLORS,
  ARC_MAX_WIDTH_PX,
  ARC_MIN_WIDTH_PX,
  arcKindColor,
  arcOpacity,
  arcWidth,
  arcWidthAt,
} from "../src/render/arc-style.js";
import { DUSK } from "../src/render/three/dusk.js";

// Colour vision deficiency simulated after Machado, Oliveira and Fernandes (2009), severity 1, in linear RGB.
const VISION: Record<string, number[][]> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
/** What an arc is seen against while a lens asks: the sky of the blue hour and of the deep dusk, the dark ground. */
const DUSK_GROUNDS = [DUSK.sky, DUSK.deepSky, "#0d131c"];

const linear = (hex: string): number[] =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const seen = (m: number[][], rgb: number[]) => m.map((row) => Math.min(1, Math.max(0, row[0]! * rgb[0]! + row[1]! * rgb[1]! + row[2]! * rgb[2]!)));
const oklab = ([r, g, b]: number[]): number[] => {
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const luminance = (hex: string) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

/** Smallest distance in OKLab between any two of the colours, for one kind of vision. */
function closest(colors: string[], vision: number[][]): number {
  const labs = colors.map((c) => oklab(seen(vision, linear(c))));
  let min = Infinity;
  for (let i = 0; i < labs.length; i++) {
    for (let j = i + 1; j < labs.length; j++) min = Math.min(min, Math.hypot(labs[i]![0]! - labs[j]![0]!, labs[i]![1]! - labs[j]![1]!, labs[i]![2]! - labs[j]![2]!));
  }
  return min;
}

describe("arc colours", () => {
  const kinds = EDGE_KINDS.map((k) => ARC_KIND_COLORS[k]);

  it("has one colour per kind, at most five", () => {
    expect(EDGE_KINDS.length).toBeLessThanOrEqual(5);
    expect(new Set(kinds).size).toBe(EDGE_KINDS.length);
    expect(arcKindColor("call")).toBe(ARC_KIND_COLORS.call);
    expect(arcKindColor("something-new")).toBe(ARC_KIND_COLORS.use); // unknown kinds are treated like `use`
  });

  it("keeps the kinds apart for normal vision and for colour blindness", () => {
    // 0.02 is about a just noticeable difference in OKLab; the kinds stay several times that apart.
    for (const [name, matrix] of Object.entries(VISION)) expect(closest(kinds, matrix), name).toBeGreaterThan(0.11);
  });

  it("stands out against the dusk", () => {
    for (const color of kinds) for (const under of DUSK_GROUNDS) expect(contrast(color, under), `${color} on ${under}`).toBeGreaterThan(4.5);
  });

  it("keeps warm and cool apart, also for colour blindness, and away from the focus", () => {
    const roles = [RELATION_COLORS.dependency, RELATION_COLORS.dependent, RELATION_COLORS.mutual];
    for (const [name, matrix] of Object.entries(VISION)) expect(closest(roles, matrix), name).toBeGreaterThan(0.09);
    for (const [name, matrix] of Object.entries(VISION)) {
      expect(closest([RELATION_COLORS.dependency, RELATION_COLORS.dependencyFar], matrix), name).toBeGreaterThan(0.11);
      expect(closest([RELATION_COLORS.dependent, RELATION_COLORS.dependentFar], matrix), name).toBeGreaterThan(0.11);
    }
    for (const color of Object.values(RELATION_COLORS)) for (const under of DUSK_GROUNDS) expect(contrast(color, under), `${color} on ${under}`).toBeGreaterThan(4);
  });

  it("leaves warm and cool to the buildings: no arc is orange or sky blue", () => {
    for (const color of kinds) {
      for (const role of [RELATION_COLORS.dependency, RELATION_COLORS.dependent]) expect(closest([color, role], VISION["normal"]!), `${color} vs ${role}`).toBeGreaterThan(0.1);
    }
  });
});

describe("arc width and opacity", () => {
  it("grows with the logarithm of the count, between the limits", () => {
    expect(arcWidth(0)).toBe(ARC_MIN_WIDTH_PX);
    expect(arcWidth(1)).toBeGreaterThan(arcWidth(0));
    expect(arcWidth(100)).toBeGreaterThan(arcWidth(10));
    // Each doubling adds the same amount.
    expect(arcWidth(31) - arcWidth(15)).toBeCloseTo(arcWidth(15) - arcWidth(7), 6);
    expect(arcWidth(1e9)).toBe(ARC_MAX_WIDTH_PX);
    expect(arcWidth(-5)).toBe(ARC_MIN_WIDTH_PX);
  });

  it("narrows from the source to the target", () => {
    expect(arcWidthAt(8, 0)).toBe(8);
    expect(arcWidthAt(8, 1)).toBeLessThan(arcWidthAt(8, 0.5));
    expect(arcWidthAt(8, 0.5)).toBeLessThan(8);
    expect(arcWidthAt(8, 2)).toBe(arcWidthAt(8, 1));
  });

  it("lets direct relations lead", () => {
    expect(arcOpacity(1)).toBeGreaterThan(arcOpacity(2));
    expect(arcOpacity(2)).toBeGreaterThan(arcOpacity(3));
    expect(arcOpacity(0)).toBeGreaterThan(arcOpacity(2));
  });
});
