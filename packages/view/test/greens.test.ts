import { describe, expect, it } from "vitest";
import { buildCity, Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { makeModel } from "../../core/test/model-builder.js";
import {
  buildGreens,
  DecorKind,
  greensOf,
  growFree,
  largestFreeRectangle,
  PLAZA_MARGIN,
  type Greens,
} from "../src/render/greens.js";
import { gridCity, sampleCity } from "./helpers.js";

const rectOf = (g: Greens, i: number) => ({ x: g.rect[i * 4]!, z: g.rect[i * 4 + 1]!, w: g.rect[i * 4 + 2]!, d: g.rect[i * 4 + 3]! });
const ofKind = (g: Greens, kind: number) => Array.from({ length: g.count }, (_, i) => i).filter((i) => g.kind[i] === kind);
const overlap = (a: { x: number; z: number; w: number; d: number }, b: { x: number; z: number; w: number; d: number }, margin = 0) =>
  a.x < b.x + b.w + margin - 1e-6 && b.x < a.x + a.w + margin - 1e-6 && a.z < b.z + b.d + margin - 1e-6 && b.z < a.z + a.d + margin - 1e-6;
const lotOf = (city: CityPackage, i: number) => ({ x: city.lot[i * 4]!, z: city.lot[i * 4 + 1]!, w: city.lot[i * 4 + 2]!, d: city.lot[i * 4 + 3]! });

describe("largest free rectangle", () => {
  it("finds the largest one with both sides long enough", () => {
    // 6 × 4 cells; a wall splits off a narrow strip on the left.
    const blocked = new Uint8Array([0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1]);
    expect(largestFreeRectangle(blocked, 6, 4, 1)).toEqual({ x: 2, z: 0, w: 3, d: 4 });
    expect(largestFreeRectangle(blocked, 6, 4, 4)).toBeNull();
    expect(largestFreeRectangle(new Uint8Array(12).fill(1), 4, 3, 1)).toBeNull();
    expect(largestFreeRectangle(new Uint8Array(12), 4, 3, 2)).toEqual({ x: 0, z: 0, w: 4, d: 3 });
  });
});

describe("parks: free building land", () => {
  const { city, districts, cities, buildings } = gridCity();
  const greens = buildGreens(city);

  it("turns the reserve of every district into parks and that of every city into meadows", () => {
    const parks = ofKind(greens, DecorKind.Park);
    const meadows = ofKind(greens, DecorKind.Meadow);
    // Each district of the grid city has free strips east and south of its nine buildings.
    for (const d of districts) expect(parks.filter((i) => greens.owner[i] === d).length).toBeGreaterThanOrEqual(2);
    for (const c of cities) expect(meadows.filter((i) => greens.owner[i] === c).length).toBeGreaterThanOrEqual(1);
    for (const i of parks) {
      const r = rectOf(greens, i);
      expect(Math.min(r.w, r.d)).toBeGreaterThanOrEqual(4);
      expect(city.kind[greens.owner[i]!]).toBe(NodeKind.District);
    }
    for (const i of meadows) expect(Math.min(rectOf(greens, i).w, rectOf(greens, i).d)).toBeGreaterThanOrEqual(8);
  });

  it("keeps parks inside their district, off the buildings and off each other", () => {
    const green = [...ofKind(greens, DecorKind.Park), ...ofKind(greens, DecorKind.Meadow)];
    for (const i of green) {
      const r = rectOf(greens, i);
      const o = lotOf(city, greens.owner[i]!);
      expect(r.x).toBeGreaterThanOrEqual(o.x);
      expect(r.z).toBeGreaterThanOrEqual(o.z);
      expect(r.x + r.w).toBeLessThanOrEqual(o.x + o.w + 1e-6);
      expect(r.z + r.d).toBeLessThanOrEqual(o.z + o.d + 1e-6);
      // A pavement of a metre stays free around every building.
      for (const list of buildings) for (const b of list) expect(overlap(r, lotOf(city, b), 1)).toBe(false);
      for (const j of green) if (j !== i) expect(overlap(r, rectOf(greens, j))).toBe(false);
    }
    // Meadows of a city stay off its districts.
    for (const i of ofKind(greens, DecorKind.Meadow)) for (const d of districts) expect(overlap(rectOf(greens, i), lotOf(city, d))).toBe(false);
  });

  it("gives way when something is built on the park", () => {
    const park = ofKind(greens, DecorKind.Park).find((i) => greens.owner[i] === districts[0])!;
    const r = rectOf(greens, park);
    // A new type moves in: the layout puts its lot on free land of the district.
    const grown = gridCity().city;
    const moved = buildings[0]![0]!;
    grown.lot.set([r.x + 1, r.z + 1, 4, 4], moved * 4);
    const after = buildGreens(grown);
    for (const i of ofKind(after, DecorKind.Park)) expect(overlap(rectOf(after, i), lotOf(grown, moved), 1)).toBe(false);
    // The lot it left is free now and may become green.
    const area = (g: Greens) => ofKind(g, DecorKind.Park).filter((i) => g.owner[i] === districts[0]).reduce((sum, i) => sum + rectOf(g, i).w * rectOf(g, i).d, 0);
    expect(area(after)).not.toBe(area(greens));
  });

  it("is the same for the same package, and remembered per package", () => {
    const again = buildGreens(gridCity().city);
    expect([...again.rect]).toEqual([...greens.rect]);
    expect([...again.kind]).toEqual([...greens.kind]);
    expect([...again.owner]).toEqual([...greens.owner]);
    expect(greensOf(city)).toBe(greensOf(city));
  });

  it("shows no parks on building land and none in a project that was not analysed", () => {
    const site = gridCity().city;
    site.stage = "site";
    expect(buildGreens(site).count).toBe(0);
    const partly = gridCity().city;
    partly.flags[cities[0]!] = Flag.NotAnalyzed;
    for (const d of [districts[0]!, districts[1]!]) partly.flags[d] = Flag.NotAnalyzed;
    const g = buildGreens(partly);
    expect(ofKind(g, DecorKind.Park).every((i) => g.owner[i] === districts[2] || g.owner[i] === districts[3])).toBe(true);
    expect(ofKind(g, DecorKind.Meadow).every((i) => g.owner[i] === cities[1])).toBe(true);
  });
});

describe("plazas and brownfields", () => {
  it("puts a plaza around every landmark, inside its district", () => {
    const { city, buildings, districts } = gridCity();
    const middle = buildings[0]![4]!;
    const corner = buildings[0]![0]!;
    city.flags[middle] = Flag.Landmark;
    city.flags[corner] = Flag.Landmark;
    // Move the corner building to the very corner of its district: its plaza is cut at the border.
    const d = lotOf(city, districts[0]!);
    city.lot.set([d.x, d.z, 6, 6], corner * 4);
    const g = buildGreens(city);
    const plazas = ofKind(g, DecorKind.Plaza);
    expect(plazas.map((i) => g.owner[i]).sort()).toEqual([corner, middle].sort());
    const m = lotOf(city, middle);
    const p = rectOf(g, plazas.find((i) => g.owner[i] === middle)!);
    expect(p.x).toBeCloseTo(m.x - PLAZA_MARGIN, 4);
    expect(p.z).toBeCloseTo(m.z - PLAZA_MARGIN, 4);
    expect(p.w).toBeCloseTo(m.w + 2 * PLAZA_MARGIN, 4);
    expect(p.d).toBeCloseTo(m.d + 2 * PLAZA_MARGIN, 4);
    const c = rectOf(g, plazas.find((i) => g.owner[i] === corner)!);
    expect([c.x, c.z]).toEqual([d.x, d.z]);
    expect(c.w).toBeCloseTo(6 + PLAZA_MARGIN, 5);
    // Plazas come last, so they lie on top of the green.
    expect(Math.min(...plazas)).toBeGreaterThan(Math.max(...ofKind(g, DecorKind.Park), ...ofKind(g, DecorKind.Meadow)));
  });

  it("shows the lot of a removed type as a brownfield and keeps the park off it", () => {
    const { city, districts } = gridCity();
    const d = lotOf(city, districts[0]!);
    // A removed type left a lot in the free strip east of the buildings.
    city.brownfields = new Float32Array([d.x + 31, d.z + 4, 6, 6]);
    const g = buildGreens(city);
    const brown = ofKind(g, DecorKind.Brownfield);
    expect(brown.length).toBe(1);
    expect(rectOf(g, brown[0]!)).toEqual({ x: d.x + 31, z: d.z + 4, w: 6, d: 6 });
    expect(g.owner[brown[0]!]).toBe(districts[0]);
    for (const i of ofKind(g, DecorKind.Park)) expect(overlap(rectOf(g, i), rectOf(g, brown[0]!))).toBe(false);
  });
});

describe("parks of a generated city", () => {
  const city = sampleCity("S");
  const greens = buildGreens(city);

  it("finds green in most districts without touching a building", () => {
    const parks = ofKind(greens, DecorKind.Park);
    let districts = 0;
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.District) districts++;
    expect(new Set(parks.map((i) => greens.owner[i])).size).toBeGreaterThan(districts * 0.6);
    for (const i of parks) {
      const r = rectOf(greens, i);
      const owner = greens.owner[i]!;
      for (let c = owner + 1; c < city.subtreeEnd[owner]!; c++) {
        if (city.kind[c] === NodeKind.Building) expect(overlap(r, lotOf(city, c), 0.99)).toBe(false);
      }
    }
  });

  it("has a plaza for every landmark", () => {
    let landmarks = 0;
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.flags[i]! & Flag.Landmark) landmarks++;
    expect(landmarks).toBeGreaterThan(0);
    expect(ofKind(greens, DecorKind.Plaza).length).toBe(landmarks);
  });
});

describe("the plaza of a district of tall buildings", () => {
  it("grows a free rectangle from a free start as far as the raster is free", () => {
    // 5 × 4 cells, the right column and the bottom row blocked.
    const blocked = new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
    expect(growFree(blocked, 5, 4, 1, 1, 2, 2)).toEqual({ x: 0, z: 0, w: 4, d: 3 });
    expect(growFree(blocked, 5, 4, 3, 3, 4, 4)).toBeNull();
  });

  it("is always a park of its district, with the land around it up to the buildings", () => {
    // 20 classes in one namespace, 8 of them tall: the layout keeps a plaza in the middle (`CityPackage.plazas`).
    const specs = Array.from({ length: 20 }, (_, i) => ({ project: "App", ns: "App.Towers", name: `T${String(i).padStart(2, "0")}`, members: 4 + (i % 3) * 6, loc: i % 5 < 2 ? 1200 : 40 }));
    const model = makeModel([{ name: "App" }], specs);
    const { city } = buildCity(model);
    expect(city.plazas?.length).toBe(4);
    const square = { x: city.plazas![0]!, z: city.plazas![1]!, w: city.plazas![2]!, d: city.plazas![3]! };
    const greens = buildGreens(city);
    const parks = ofKind(greens, DecorKind.Park).map((i) => ({ i, r: rectOf(greens, i) }));
    const park = parks.find(({ r }) => r.x <= square.x && r.z <= square.z && r.x + r.w >= square.x + square.w && r.z + r.d >= square.z + square.d);
    expect(park).toBeDefined();
    expect(city.kind[greens.owner[park!.i]!]).toBe(NodeKind.District);
    // Larger than the square (the yards around it), and on no building.
    expect(park!.r.w * park!.r.d).toBeGreaterThan(square.w * square.d);
    for (let b = 0; b < city.nodeCount; b++) if (city.kind[b] === NodeKind.Building) expect(overlap(park!.r, lotOf(city, b))).toBe(false);
  });
});
