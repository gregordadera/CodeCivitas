import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  cityCrossings,
  Landscape,
  landscapeAreas,
  lotOf,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { gridRoute } from "../src/layout/landscape.js";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { crossingWater, landscapeProblems } from "./landscape-check.js";
import { createRandom, makeModel, type EdgeSpec, type ProjectSpec, type TypeSpec } from "./model-builder.js";

/**
 * Several ways between the same two regions: a later bridge lands right beside an earlier one, and the road on
 * the shore may pass where an earlier bridge lands. Before, both cost so much that later ways between two regions that
 * touch only at a corner ran along a river instead (up to 457 m of deck in the water in a hand-built model).
 */

/** Three to five regions under src, a few projects at the top, many ways between them. */
function smallModel(seed: number): Model {
  const r = createRandom(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const regions = int(3, 5);
  const projects: ProjectSpec[] = [];
  for (let g = 0; g < regions; g++) for (let p = 0, n = int(1, 4); p < n; p++) projects.push({ name: `R${g}P${p}`, folder: `src/R${g}` });
  for (let p = 0, n = int(0, 3); p < n; p++) projects.push({ name: `Top${p}`, folder: "src" });
  const types: TypeSpec[] = [];
  const per = new Map<string, number>();
  for (const p of projects) {
    const n = int(2, 10);
    per.set(p.name, n);
    for (let t = 0; t < n; t++) types.push({ project: p.name, ns: p.name, name: `T${t}`, members: int(2, 20), loc: int(20, 400) });
  }
  const edges: EdgeSpec[] = [];
  for (let e = 0, n = int(20, 120); e < n; e++) {
    const a = projects[int(0, projects.length - 1)]!.name;
    const b = projects[int(0, projects.length - 1)]!.name;
    if (a === b) continue;
    edges.push([`${a}|${a}.T${int(0, per.get(a)! - 1)}`, `${b}|${b}.T${int(0, per.get(b)! - 1)}`, "call", int(1, 60)]);
  }
  return makeModel(projects, types, edges);
}

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const boxOf = (city: CityPackage, i: number): Box => {
  const [x, z, w, d] = lotOf(city, i);
  return { x0: x, z0: z, x1: x + w, z1: z + d };
};

/** The stretches of a way over water, as boxes of its deck. */
function wetStretches(city: CityPackage, path: [number, number][], width: number): Box[] {
  const water = landscapeAreas(city).filter((a) => a.kind === Landscape.Water);
  const hw = width / 2;
  const out: Box[] = [];
  for (let s = 0; s + 1 < path.length; s++) {
    const [ax, az] = path[s]!;
    const [bx, bz] = path[s + 1]!;
    for (const a of water) {
      const lo = ax === bx ? Math.max(Math.min(az, bz), a.z) : Math.max(Math.min(ax, bx), a.x);
      const hi = ax === bx ? Math.min(Math.max(az, bz), a.z + a.d) : Math.min(Math.max(ax, bx), a.x + a.w);
      const inside = ax === bx ? ax > a.x && ax < a.x + a.w : az > a.z && az < a.z + a.d;
      if (inside && hi > lo) out.push(ax === bx ? { x0: ax - hw, z0: lo, x1: ax + hw, z1: hi } : { x0: lo, z0: az - hw, x1: hi, z1: az + hw });
    }
  }
  return out;
}

const overlap = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

describe("ways between two regions that touch only at a corner", () => {
  const model = smallModel(259);
  const { city } = buildCity(model);
  const crossings = cityCrossings(city);
  const id = (i: number) => city.strings[city.idRef[i]!]!;

  it("is a valid city", () => {
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
  });

  it("has two such regions with several ways between them", () => {
    const pairs = new Map<string, number>();
    for (const c of crossings) {
      const [a, b] = c.sides.map((s) => boxOf(city, s)) as [Box, Box];
      const diagonal = (a.x1 <= b.x0 || b.x1 <= a.x0) && (a.z1 <= b.z0 || b.z1 <= a.z0);
      if (diagonal) pairs.set(c.sides.map(id).sort().join(" + "), (pairs.get(c.sides.map(id).sort().join(" + ")) ?? 0) + 1);
    }
    expect(Math.max(0, ...pairs.values())).toBeGreaterThanOrEqual(3);
  });

  it("keeps the deck of every way out of the rivers it runs beside", () => {
    for (const [k, w] of crossingWater(city).entries()) expect(w.deck, `${crossings[k]!.sides.map(id).join(" -> ")}`).toBeLessThanOrEqual(20);
  });

  it("keeps the bridges of the same two sides beside each other, not on each other", () => {
    const bySides = new Map<string, Box[][]>();
    for (const c of crossings) {
      const key = c.sides.slice().sort((u, v) => u - v).join(":");
      const list = bySides.get(key) ?? [];
      list.push(wetStretches(city, c.path, c.width));
      bySides.set(key, list);
    }
    for (const [key, list] of bySides) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) for (const u of list[i]!) for (const v of list[j]!) expect(overlap(u, v), key).toBe(false);
    }
  });

  it("is laid out the same again with its own plan", () => {
    const again = buildCity(model, { plan: buildCity(model).plan }).city;
    expect(Array.from(again.crossingPath!)).toEqual(Array.from(city.crossingPath!));
    expect(Array.from(again.lot)).toEqual(Array.from(city.lot));
  });
});

describe("the grid search", () => {
  it("leaves a side across a line that lies within its clearance (the line just clear of another box)", () => {
    // The box at x 107 has its line at 103 (2 m clearance, half width 2): 3 m beyond the edge of a, closer than a way
    // keeps clear of a. Every way out of a eastwards crosses that line; the bounds leave no other way out.
    const a = { x0: 0, z0: 0, x1: 100, z1: 100 };
    const b = { x0: 300, z0: 0, x1: 400, z1: 100 };
    const box = { x0: 107, z0: 0, x1: 150, z1: 10 };
    const bounds = { x0: 0, z0: 0, x1: 400, z1: 100 };
    const way = gridRoute(a, b, [box], bounds, 2, 2, [50, 50], [350, 50], [50], [50]);
    expect(way).not.toBeNull();
    expect(way![0]).toBe(100);
    expect(way![way!.length - 2]).toBe(300);
    // It keeps clear of the box.
    for (let s = 0; s + 3 < way!.length; s += 2) {
      const z0 = Math.min(way![s + 1]!, way![s + 3]!) - 2;
      const x0 = Math.min(way![s]!, way![s + 2]!) - 2;
      const x1 = Math.max(way![s]!, way![s + 2]!) + 2;
      expect(x1 <= box.x0 - 2 || x0 >= box.x1 + 2 || z0 >= box.z1 + 2).toBe(true);
    }
  });
});

describe("the ways of the sample cities", () => {
  for (const preset of ["S", "M"] as const) {
    it(`keep the deck out of the rivers in preset ${preset}`, () => {
      const { city } = buildCity(generateModel({ ...PRESETS[preset], seed: 7 }));
      const water = crossingWater(city);
      expect(water.reduce((s, w) => s + w.deck, 0)).toBeLessThan(60);
      expect(Math.max(...water.map((w) => w.deck))).toBeLessThanOrEqual(20);
      // Building city M takes about 2 s alone and over 5 s (the default) beside the whole suite; the test checks the
      // decks, not the time.
    }, 20_000);
  }
});
