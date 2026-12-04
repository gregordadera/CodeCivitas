import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  cityCrossings,
  Crossing,
  Landscape,
  landscapeAreas,
  LAYOUT,
  LAYOUT_METRIC,
  lotOf,
  NodeKind,
  type CityPackage,
  type Model,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { crossingWater, landscapeProblems } from "./landscape-check.js";
import { makeModel, nodeIndex, type EdgeSpec, type ProjectSpec, type TypeSpec } from "./model-builder.js";

/**
 * The dry shore beyond the river of every region in a region or in the land (`LAYOUT.shore`, metric ccl-3): regions
 * that fill their parent leave land between their rivers, and the ways between them run on it.
 */

const typesOf = (projects: ProjectSpec[]): TypeSpec[] => projects.flatMap((p) => [0, 1, 2].map((i) => ({ project: p.name, ns: p.name, name: `T${i}`, members: 4 + i * 5 })));
const ref = (project: string, i = 0) => `${project}|${project}.T${i}`;

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** The lot of a node with all its areas of one kind: the lot and its belt. */
function beltBox(city: CityPackage, node: number, kind: Landscape): Box {
  const [x, z, w, d] = lotOf(city, node);
  const box = { x0: x, z0: z, x1: x + w, z1: z + d };
  for (const a of landscapeAreas(city)) {
    if (a.node !== node || a.kind !== kind) continue;
    box.x0 = Math.min(box.x0, a.x);
    box.z0 = Math.min(box.z0, a.z);
    box.x1 = Math.max(box.x1, a.x + a.w);
    box.z1 = Math.max(box.z1, a.z + a.d);
  }
  return box;
}

/** Distance between two boxes along the axis that separates them (0 if they touch or overlap on both). */
function apart(a: Box, b: Box): number {
  return Math.max(b.x0 - a.x1, a.x0 - b.x1, b.z0 - a.z1, a.z0 - b.z1, 0);
}

function childrenOf(city: CityPackage, p: number): number[] {
  const out: number[] = [];
  for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) out.push(c);
  return out;
}

describe("a dry shore between the rivers of regions", () => {
  // Region src holds eight regions of one project each, plus two cities of its own. The far ones depend on each other,
  // so ways between regions that are not neighbours must pass the others.
  const names = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const projects: ProjectSpec[] = [...names.map((n) => ({ name: n, folder: `src/${n}` })), { name: "X", folder: "src" }, { name: "Y", folder: "src" }];
  const edges: EdgeSpec[] = [
    [ref("A"), ref("H"), "call", 200],
    [ref("B"), ref("G"), "call", 120],
    [ref("A", 1), ref("E"), "call", 40],
    [ref("C"), ref("H", 1), "call", 30],
    [ref("D"), ref("A", 2), "call", 12],
    [ref("F"), ref("B", 1), "call", 8],
    [ref("G", 1), ref("C", 1), "call", 5],
    [ref("X"), ref("H", 2), "call", 9],
    [ref("Y"), ref("A"), "use", 3],
    [ref("X", 1), ref("Y"), "call", 4],
  ];
  const model = makeModel(projects, typesOf(projects), edges);
  const built = buildCity(model);
  const { city } = built;
  const at = nodeIndex(city);
  const src = at.get("~r:src")!;
  const regions = childrenOf(city, src).filter((c) => city.kind[c] === NodeKind.Region);
  const cities = childrenOf(city, src).filter((c) => city.kind[c] === NodeKind.City);

  it("is a valid city with the metric of the shore or a later one", () => {
    expect(["ccl-3", "ccl-4", "ccl-5", "ccl-6"]).toContain(LAYOUT_METRIC);
    expect(built.plan.metric).toBe(LAYOUT_METRIC);
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    expect(regions.length).toBe(8);
    expect(cities.length).toBe(2);
  });

  it("keeps twice the shore between the rivers of two regions, and the shore inside the border of their parent", () => {
    const [px, pz, pw, pd] = lotOf(city, src);
    for (const r of regions) {
      const box = beltBox(city, r, Landscape.Water);
      expect(Math.min(box.x0 - px, box.z0 - pz, px + pw - box.x1, pz + pd - box.z1), `region ${r} to the border`).toBeGreaterThanOrEqual(LAYOUT.shore);
      for (const other of regions) if (other > r) expect(apart(box, beltBox(city, other, Landscape.Water)), `${r} and ${other}`).toBeGreaterThanOrEqual(2 * LAYOUT.shore);
    }
  });

  it("keeps the belts of the regions as wide as before: the shore is extra land, not less water", () => {
    for (const r of regions) {
      const [x, z] = lotOf(city, r);
      const box = beltBox(city, r, Landscape.Water);
      const belt = Math.min(x - box.x0, z - box.z0);
      expect([0, 4, 8].map((m) => m + LAYOUT.regionGap / 2)).toContain(belt);
    }
  });

  it("gives cities no shore: their forests still meet", () => {
    const [a, b] = cities.map((c) => beltBox(city, c, Landscape.Forest));
    const gap = apart(a!, b!);
    // At the closest distance the packing allows, two forests touch; never a strip of shore between them.
    expect(gap === 0 || gap >= LAYOUT.regionGap).toBe(true);
  });

  it("runs the ways between regions on the shore and crosses each river straight", () => {
    const crossings = cityCrossings(city);
    expect(crossings.some((c) => c.kind === Crossing.Bridge)).toBe(true);
    crossingWater(city).forEach((w, k) => {
      expect(w.along, `crossing ${k}`).toBe(0);
      expect(w.longest, `crossing ${k}`).toBeLessThanOrEqual(LAYOUT.regionGap / 2 + LAYOUT.margins[2]);
    });
    expect(built.report.unrouted).toBe(0);
    expect(city.crossingsComplete).toBe(true);
  });

  it("keeps every lot when laid out again with its own plan", () => {
    const again = buildCity(model, { plan: built.plan }).city;
    expect(Array.from(again.lot)).toEqual(Array.from(city.lot));
    expect(Array.from(again.areas!)).toEqual(Array.from(city.areas!));
  });

  it("lays out a plan of the metric before anew", () => {
    const old = buildCity(model, { plan: { ...built.plan, metric: "ccl-2" } });
    expect(old.report.planUsed).toBe(false);
  });
});

describe("the ways of the sample cities do not run along the rivers", () => {
  // Seed 7 without members. Before the shore (ccl-2) the ways ran 15 km (S) and 68 km (M) along rivers, the longest
  // stretch over water was 391 m (S) and 3.5 km (M); with it a few metres and one belt of 10 to 18 m.
  for (const preset of ["S", "M"] as const) {
    it(`keeps preset ${preset} on land between the rivers`, () => {
      const model: Model = generateModel({ ...PRESETS[preset], seed: 7, members: false });
      const { city } = buildCity(model);
      const water = crossingWater(city);
      const along = water.reduce((s, w) => s + w.along, 0);
      const wet = water.reduce((s, w) => s + w.wet, 0);
      const length = water.reduce((s, w) => s + w.length, 0);
      expect(along).toBeLessThan(100);
      expect(wet / length).toBeLessThan(0.1);
      expect(Math.max(...water.map((w) => w.longest))).toBeLessThan(40);
      expect(checkCity(city)).toEqual([]);
      expect(city.crossingsComplete).toBe(true);
    }, 60_000);
  }
});
