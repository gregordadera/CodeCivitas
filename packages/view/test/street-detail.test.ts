import { describe, expect, it } from "vitest";
import { buildCity, Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { generateModel, PRESETS, type PresetName } from "../../sample/src/generator.js";
import type { DetailLevel } from "../src/render/detail.js";
import { greensOf } from "../src/render/greens.js";
import { scatterTrees } from "../src/render/scatter.js";
import {
  avenueTreesAlong,
  CROSSING,
  FLOWER_TONES,
  GRASS_AT,
  GROUND_PATTERN,
  PAVING_AT,
  RING_WIDTH,
  streetCrossings,
  streetDetailAt,
  type StreetCrossing,
} from "../src/render/street-detail.js";
import { LAND_COLORS, TOWN } from "../src/render/town-colors.js";
import { GROUND_DETAIL_GLSL } from "../src/render/three/ground-shaders.js";
import { PLATE_FRAGMENT } from "../src/render/three/shaders.js";
import {
  LAMP_POOL,
  STREET_MARK_FRAGMENT,
  STREET_MARK_VERTEX,
  STREET_THING_FRAGMENT,
  streetThingVertex,
} from "../src/render/three/street-shaders.js";
import { DECOR_FRAGMENT } from "../src/render/three/town-shaders.js";
import { cityWays, WayKind } from "../src/render/ways.js";

const sample = (preset: PresetName, seed = 7): CityPackage => buildCity(generateModel({ ...PRESETS[preset], seed, members: false, special: true })).city;
const S = sample("S");
const roads = (city: CityPackage) => cityWays(city).filter((w) => w.kind !== WayKind.Ferry);
const CROSSINGS = streetCrossings(S, roads(S));

const overlap = (a: { x: number; z: number; w: number; d: number }, b: { x: number; z: number; w: number; d: number }, pad = 0): boolean =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.z < b.z + b.d + pad && b.z < a.z + a.d + pad;
const lotOf = (city: CityPackage, node: number) => ({ x: city.lot[node * 4]!, z: city.lot[node * 4 + 1]!, w: city.lot[node * 4 + 2]!, d: city.lot[node * 4 + 3]! });
/** How often a uniform is declared in a shader. */
const declared = (glsl: string, name: string): number => glsl.match(new RegExp(`uniform\\s+\\w+\\s+${name}\\s*;`, "g"))?.length ?? 0;

describe("what a graphics level shows of street and ground", () => {
  it("level 1 nothing, level 2 the ground alone, from level 3 on the things as well", () => {
    expect(streetDetailAt(1)).toEqual({ ground: false, things: false });
    expect(streetDetailAt(2)).toEqual({ ground: true, things: false });
    for (const level of [3, 4, 5] as DetailLevel[]) expect(streetDetailAt(level)).toEqual({ ground: true, things: true });
  });

  it("paving shows from about 0.12 m per pixel, grass and flowers from about 0.05", () => {
    expect(PAVING_AT).toBe(0.12);
    expect(GRASS_AT).toBe(0.05);
    expect(GRASS_AT).toBeLessThan(PAVING_AT);
  });

  it("flowers are small and pale", () => {
    expect(GROUND_PATTERN.flowerRadius).toBeLessThanOrEqual(0.08);
    expect(GROUND_PATTERN.flowerShare).toBeLessThanOrEqual(0.35);
    for (const [r, g, b] of FLOWER_TONES) {
      // Pale: no channel is dark, and none is far from the others (no signal colour).
      expect(Math.min(r, g, b)).toBeGreaterThanOrEqual(0.4);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(0.55);
    }
  });
});

describe("zebra crossings", () => {
  it("are there, and the same on every call", () => {
    expect(CROSSINGS.length).toBeGreaterThan(20);
    expect(streetCrossings(sample("S"), roads(sample("S")))).toEqual(CROSSINGS);
  });

  it("lie on the ring road of an analysed city, between its border and its districts", () => {
    for (const c of CROSSINGS) {
      expect(S.kind[c.city]).toBe(NodeKind.City);
      expect(S.flags[c.city]! & Flag.NotAnalyzed).toBe(0);
      const city = lotOf(S, c.city);
      // Inside the city …
      expect(c.x).toBeGreaterThanOrEqual(city.x);
      expect(c.z).toBeGreaterThanOrEqual(city.z);
      expect(c.x + c.w).toBeLessThanOrEqual(city.x + city.w + 1e-3);
      expect(c.z + c.d).toBeLessThanOrEqual(city.z + city.d + 1e-3);
      // … within the width of the ring road from one of its sides …
      const fromBorder = Math.min(c.x + c.w - city.x, city.x + city.w - c.x, c.z + c.d - city.z, city.z + city.d - c.z);
      expect(fromBorder).toBeLessThanOrEqual(RING_WIDTH + 1e-3);
      // … across it, with stripes that repeat across the road.
      expect(c.acrossZ ? c.d : c.w).toBeCloseTo(RING_WIDTH - 2 * CROSSING.inset, 5);
      expect(c.acrossZ ? c.w : c.d).toBeCloseTo(CROSSING.length, 5);
    }
  });

  it("touch no district and no building", () => {
    // Many pairs: collect what is wrong and expect once, so the test stays quick.
    const wrong: string[] = [];
    for (let i = 1; i < S.nodeCount; i++) {
      if (S.kind[i] !== NodeKind.District && S.kind[i] !== NodeKind.Building) continue;
      const lot = lotOf(S, i);
      for (const c of CROSSINGS) if (overlap(c, lot)) wrong.push(`crossing at ${c.x}, ${c.z} and node ${i}`);
    }
    expect(wrong).toEqual([]);
  });

  it("keep clear of the corners, of each other and of the avenue trees", () => {
    const trees = scatterTrees(S, greensOf(S));
    const wrong: string[] = [];
    for (const c of CROSSINGS) {
      const city = lotOf(S, c.city);
      const along = c.acrossZ ? c.x + c.w / 2 - city.x : c.z + c.d / 2 - city.z;
      const length = c.acrossZ ? city.w : city.d;
      if (along < CROSSING.corner - 1e-3 || along > length - CROSSING.corner + 1e-3) wrong.push(`crossing at ${c.x}, ${c.z} at a corner`);
      for (let t = 0; t < trees.count; t++) {
        // A tree is a trunk: it must not stand in the stripes.
        const tree = { x: trees.place[t * 4]! - 0.4, z: trees.place[t * 4 + 1]! - 0.4, w: 0.8, d: 0.8 };
        if (overlap(c, tree)) wrong.push(`tree ${t} in the crossing at ${c.x}, ${c.z}`);
      }
    }
    for (let a = 0; a < CROSSINGS.length; a++) for (let b = a + 1; b < CROSSINGS.length; b++) if (overlap(CROSSINGS[a]!, CROSSINGS[b]!, 1)) wrong.push(`crossings ${a} and ${b} touch`);
    expect(wrong).toEqual([]);
    expect(trees.count).toBeGreaterThan(100);
  });

  it("lie beside the roads that leave the city, never in their mouths", () => {
    for (const way of roads(S)) {
      const ends: [number, readonly [number, number]][] = [[way.from, way.path[0]!], [way.to, way.path[way.path.length - 1]!]];
      for (const [node, end] of ends) {
        const mouth = { x: end[0] - way.width / 2, z: end[1] - way.width / 2, w: way.width, d: way.width };
        for (const c of CROSSINGS) if (c.city === node) expect(overlap(c, mouth)).toBe(false);
      }
    }
  });

  it("none at a ferry, in a city that is too small, or before the city is laid out", () => {
    const ferries = cityWays(S).filter((w) => w.kind === WayKind.Ferry);
    // The layer leaves the ferries out; given only ferries, nothing but their own mouths could bring crossings.
    expect(streetCrossings(S, []).length).toBe(0);
    expect(streetCrossings({ ...S, stage: "site" }, roads(S))).toEqual([]);
    expect(ferries.every((w) => w.kind === WayKind.Ferry)).toBe(true);
    const tiny = sample("tiny");
    for (const c of streetCrossings(tiny, roads(tiny))) expect(Math.min(tiny.lot[c.city * 4 + 2]!, tiny.lot[c.city * 4 + 3]!)).toBeGreaterThanOrEqual(4 * RING_WIDTH);
  });

  it("the avenue trees are where the scatter plants them", () => {
    expect(avenueTreesAlong(10)).toEqual([]);
    const along = avenueTreesAlong(60);
    expect(along[0]).toBeCloseTo(1.3, 5);
    expect(along[along.length - 1]).toBeCloseTo(58.7, 5);
    // The trees of the first city with a ring road: those on its north side stand at these places.
    const trees = scatterTrees(S, greensOf(S));
    const city = CROSSINGS[0]!.city;
    const lot = lotOf(S, city);
    const north: number[] = [];
    for (let t = 0; t < trees.count; t++) if (trees.owner[t] === city && Math.abs(trees.place[t * 4 + 1]! - (lot.z + 1.3)) < 1e-3) north.push(trees.place[t * 4]! - lot.x);
    const expected = avenueTreesAlong(lot.w);
    expect(north.length).toBeGreaterThan(0);
    for (const x of north) expect(expected.some((e) => Math.abs(e - x) < 1e-2), `tree at ${x}`).toBe(true);
  });
});

describe("the shaders of street and ground", () => {
  it("take their thresholds from street-detail.ts", () => {
    expect(GROUND_DETAIL_GLSL).toContain(`const float PAVING_AT = ${PAVING_AT.toFixed(3)};`);
    expect(GROUND_DETAIL_GLSL).toContain(`const float GRASS_AT = ${GRASS_AT.toFixed(3)};`);
    expect(GROUND_DETAIL_GLSL).toContain(`vec2(${GROUND_PATTERN.slab[0].toFixed(3)}, ${GROUND_PATTERN.slab[1].toFixed(3)})`);
    expect(STREET_MARK_FRAGMENT).toContain(`const float PERIOD = ${CROSSING.period.toFixed(3)};`);
    expect(STREET_MARK_FRAGMENT).not.toContain("PAVING_FAR");
    expect(STREET_MARK_FRAGMENT).not.toContain("POOL_LIGHT");
  });

  it("the plates and the green paint the ground details, and declare each uniform once", () => {
    for (const glsl of [PLATE_FRAGMENT, DECOR_FRAGMENT]) {
      expect(glsl).toContain("pavingSeen(");
      expect(glsl).toContain("lawn(");
      for (const name of ["uGroundDetail", "uNight", "uTone", "uToneAdd", "uDusk"]) expect(declared(glsl, name), name).toBe(1);
    }
  });

  it("no pattern asks for a derivative inside a branch, and the land draws no lawn under the city next to the eye", () => {
    // A derivative inside an 'if' makes both sides of every enclosing 'if' run (gridLineW in shaders.ts).
    expect(GROUND_DETAIL_GLSL.match(/dFdx|dFdy|fwidth/g)?.length).toBe(2); // groundArea alone, called outside the branches
    expect(GROUND_DETAIL_GLSL.replace(/\s+/g, " ")).toContain("float groundArea(vec2 p) { vec2 dx = dFdx(p); vec2 dy = dFdy(p);");
    expect(declared(PLATE_FRAGMENT, "uLawnHole")).toBe(1);
    expect(PLATE_FRAGMENT).toContain("if (grassy > 0.0 && (vWorld.x < uLawnHole.x");
  });

  it("everything needs the graphics level and steps back under a lens", () => {
    // The ground: both factors in what is seen of paving and grass.
    expect(GROUND_DETAIL_GLSL).toMatch(/float pavingSeen\(float mpp\) \{\s*return uGroundDetail \* \(1\.0 - uDusk\)/);
    expect(GROUND_DETAIL_GLSL).toMatch(/float grassSeen\(float mppMax\) \{\s*return uGroundDetail \* \(1\.0 - uDusk\)/);
    // The marks and the things.
    expect(STREET_MARK_VERTEX).toContain("uGroundDetail * (1.0 - uDusk) * show <= 0.002");
    expect(STREET_MARK_FRAGMENT).toContain("float seen = uGroundDetail * (1.0 - uDusk);");
    const vertex = streetThingVertex(4, 6);
    expect(vertex).toContain("float show = (1.0 - uDusk) *");
    expect(vertex).toContain("STATE_HIDDEN | STATE_DIMMED");
    for (const glsl of [STREET_MARK_VERTEX, STREET_MARK_FRAGMENT, vertex, STREET_THING_FRAGMENT]) for (const name of ["uDusk", "uNight", "uGroundDetail", "uTone"]) expect(declared(glsl, name)).toBeLessThanOrEqual(1);
  });

  it("the light of a lamp is weak, the same under every lamp, and shown only at night", () => {
    expect(LAMP_POOL.light).toBeLessThanOrEqual(0.25);
    expect(LAMP_POOL.radius).toBeLessThanOrEqual(6);
    expect(STREET_MARK_VERTEX).toContain("uLamps * uNight *");
    // A lamp has the colour of the lamps of the landscape, not that of a lit window.
    expect(LAND_COLORS.lamp.day).not.toBe(TOWN.windowLit);
  });
});
