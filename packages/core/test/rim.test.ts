import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  cityCrossings,
  followPlan,
  freeLots,
  freeLotsIn,
  Landscape,
  landscapeAreas,
  LAYOUT,
  LAYOUT_METRIC,
  layoutSite,
  lotOf,
  NodeKind,
  type CityPackage,
  type CityPlan,
  type Model,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { crossingWater, landscapeProblems } from "./landscape-check.js";
import { makeModel, nodeIndex, type EdgeSpec, type ProjectSpec, type TypeSpec } from "./model-builder.js";

/**
 * The wider shore along the inner border of a region or the land (`LAYOUT.rim`, metric ccl-4): only on a side where a
 * way runs along the river of a region at that side, and kept in the plan (`CityPlan.rims`).
 */

/** Bits of the sides in `CityPlan.rims`. */
const NORTH = 1;
const EAST = 2;
const WEST = 8;

// The land holds App in the north, region src in the middle (six regions, as wide as the land) and region libs in the
// south. App depends on libs most of all, so its two ways run past src: along the foot of the mountains in the west
// and in the east, between the river of src and the mountains. A fresh layout now packs this small
// land more compactly (App beside src, no way along a river), so the three bands come from a plan, as for a land laid
// out before (`inBands`).
const src = ["A", "B", "C", "D", "E", "F"];
const projects: ProjectSpec[] = [{ name: "App" }, ...src.map((n) => ({ name: n, folder: `src/${n}` })), { name: "L1", folder: "libs" }, { name: "L2", folder: "libs" }];
const types: TypeSpec[] = projects.flatMap((p) => Array.from({ length: p.name === "App" ? 6 : 14 }, (_, i) => ({ project: p.name, ns: p.name, name: `T${i}`, members: 4 + (i % 5) * 4 })));
const ref = (project: string, i = 0) => `${project}|${project}.T${i}`;
const edges: EdgeSpec[] = [
  [ref("App"), ref("L1"), "call", 400],
  [ref("App", 1), ref("L2"), "call", 300],
  ...src.map((n, i): EdgeSpec => [ref("App", 2 + (i % 4)), ref(n), "call", 40]),
  ...src.map((n, i): EdgeSpec => [ref(n, 1), ref(i % 2 ? "L1" : "L2", 2 + i), "call", 30]),
];
const model = makeModel(projects, types, edges);

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** The lot of a region with its river. */
function waterBox(city: CityPackage, node: number): Box {
  const [x, z, w, d] = lotOf(city, node);
  const box = { x0: x, z0: z, x1: x + w, z1: z + d };
  for (const a of landscapeAreas(city)) {
    if (a.node !== node || a.kind !== Landscape.Water) continue;
    box.x0 = Math.min(box.x0, a.x);
    box.z0 = Math.min(box.z0, a.z);
    box.x1 = Math.max(box.x1, a.x + a.w);
    box.z1 = Math.max(box.z1, a.z + a.d);
  }
  return box;
}

/**
 * The fresh plan with the children of the land in three bands, as the strict form of `packRanks` packed them: App in
 * the north, src in the middle as wide as the land, libs in the south, each centred, the forest or river of each
 * (its margin, and the shore of a region) inside its band, a gap of the land between two bands.
 */
function inBands(fresh: CityPlan): CityPlan {
  const rects = [...fresh.rects];
  const index = (id: string) => fresh.ids.indexOf(id);
  const marginOf = new Map<number, number>();
  for (let k = 0; k < (fresh.margins ?? []).length; k += 2) marginOf.set(fresh.margins![k]!, fresh.margins![k + 1]!);
  const room = (i: number) => (marginOf.get(i) ?? 0) + (fresh.ids[i]!.startsWith("~r:") ? LAYOUT.shore : 0);
  const order = [index("p:App"), index("~r:src"), index("~r:libs")];
  const width = Math.max(...order.map((i) => rects[i * 4 + 2]! + 2 * room(i)));
  let z = 0;
  for (const i of order) {
    const m = room(i);
    rects[i * 4] = Math.floor((width - rects[i * 4 + 2]! - 2 * m) / 2) + m;
    rects[i * 4 + 1] = z + m;
    z += rects[i * 4 + 3]! + 2 * m + LAYOUT.landGap;
  }
  const land = index("~root");
  rects[land * 4 + 2] = width + 2 * LAYOUT.landPad;
  rects[land * 4 + 3] = z - LAYOUT.landGap + 2 * LAYOUT.landPad;
  return { ...fresh, rects };
}

const rimsById = (plan: CityPlan): Map<string, number> => {
  const out = new Map<string, number>();
  for (let k = 0; k < (plan.rims ?? []).length; k += 2) out.set(plan.ids[plan.rims![k]!]!, plan.rims![k + 1]!);
  return out;
};

describe("a wider shore at the foot of the mountains where a way runs there", () => {
  const fresh = buildCity(model);
  const built = buildCity(model, { plan: inBands(fresh.plan) });
  const { city, plan } = built;
  const at = nodeIndex(city);
  const land = city.lot;
  const m = LAYOUT.mountainWidth;

  it("is a valid city with the new metric", () => {
    expect(LAYOUT_METRIC).toBe("ccl-6");
    expect(plan.metric).toBe("ccl-6");
    expect(checkCity(city)).toEqual([]);
    expect(landscapeProblems(city)).toEqual([]);
    expect(built.report.unrouted).toBe(0);
    expect(city.crossingsComplete).toBe(true);
  });

  it("gives the land a rim in the west and the east, where the ways from App to libs pass src, and nothing else", () => {
    expect(rimsById(plan)).toEqual(new Map([["~root", WEST | EAST]]));
    // Between the river of src and the mountains: the shore and the rim, as between two neighbouring regions.
    const river = waterBox(city, at.get("~r:src")!);
    expect(river.x0 - (land[0]! + m)).toBe(LAYOUT.shore + LAYOUT.rim);
    expect(land[0]! + land[2]! - m - river.x1).toBe(LAYOUT.shore + LAYOUT.rim);
    // The regions inside src have no way along the border of src: their shore there stays plain.
    const [sx, sz, sw] = lotOf(city, at.get("~r:src")!);
    const inner = src.map((n) => waterBox(city, at.get(`~r:src/${n}`)!));
    expect(Math.min(...inner.map((b) => b.x0)) - sx).toBe(LAYOUT.shore);
    expect(Math.min(...inner.map((b) => b.z0)) - sz).toBe(LAYOUT.shore);
    expect(sx + sw - Math.max(...inner.map((b) => b.x1))).toBe(LAYOUT.shore);
  });

  it("keeps the decks of all ways out of the rivers they run beside", () => {
    const water = crossingWater(city);
    water.forEach((w, k) => {
      expect(w.along, `crossing ${k}`).toBe(0);
      expect(w.deck, `crossing ${k}`).toBe(0);
    });
    // The two ways past src run on the shore at the foot of the mountains.
    const past = cityCrossings(city).filter((c) => c.path.length > 2 && city.strings[city.idRef[c.from]!] === "p:App" && city.strings[city.idRef[c.to]!]!.startsWith("p:L"));
    expect(past.length).toBe(2);
  });

  it("keeps every lot, area and way when laid out again with its own plan", () => {
    const again = buildCity(model, { plan });
    expect(again.report.planUsed).toBe(true);
    expect(again.report.moved).toBe(0);
    expect(again.report.placed).toBe(0);
    expect(Array.from(again.city.lot)).toEqual(Array.from(city.lot));
    expect(Array.from(again.city.areas!)).toEqual(Array.from(city.areas!));
    expect(Array.from(again.city.crossings!)).toEqual(Array.from(city.crossings!));
    expect(again.plan.rims).toEqual(plan.rims);
  });

  it("keeps a rim the plan has, even where no way needs it, and never takes one away", () => {
    const land = plan.ids.indexOf("~root");
    const more: CityPlan = { ...plan, rims: [land, WEST | EAST | NORTH] };
    const carried = buildCity(model, { plan: more });
    expect(rimsById(carried.plan).get("~root")).toBe(WEST | EAST | NORTH);
    // Everything in the land lies one rim further south; the land grew by it.
    expect(carried.city.lot[3]).toBe(city.lot[3]! + LAYOUT.rim);
    const app = at.get("p:App")!;
    expect(carried.city.lot[app * 4 + 1]).toBe(city.lot[app * 4 + 1]! + LAYOUT.rim);
    expect(carried.city.lot[app * 4]).toBe(city.lot[app * 4]);
    expect(checkCity(carried.city)).toEqual([]);
    // A plan of the metric before is laid out anew: the rims come from the ways again (none: App lies beside src).
    const old = buildCity(model, { plan: { ...more, metric: "ccl-3" } });
    expect(old.report.planUsed).toBe(false);
    expect(old.plan.rims).toEqual(fresh.plan.rims);
    expect(Array.from(old.city.lot)).toEqual(Array.from(fresh.city.lot));
  });

  it("places regions and cities of the site stage where the plan has them, rims included", () => {
    const site = layoutSite({ source: { provider: "sln", solution: "Test.sln" }, projects: model.projects }, { plan });
    const siteAt = nodeIndex(site);
    for (const id of ["~r:src", "~r:libs", "p:App", "p:A", "p:L1"]) expect(Array.from(lotOf(site, siteAt.get(id)!)), id).toEqual(Array.from(lotOf(city, at.get(id)!)));
  });

  it("finds the lots of the plan where the city has them: free lots lie on land, inside the building field", () => {
    const water = landscapeAreas(city).filter((a) => a.kind === Landscape.Water);
    let checked = 0;
    for (let b = 0; b < city.nodeCount; b++) {
      if (city.kind[b] !== NodeKind.Building) continue;
      const id = city.strings[city.idRef[b]!]!;
      const found = freeLots(plan, id, 400)!;
      const [x, z, w, d] = lotOf(city, b);
      expect(found.lot, id).toEqual({ x, z, w, d });
      const [dx, dz, dw, dd] = lotOf(city, city.parent[b]!);
      expect(found.field.x >= dx && found.field.z >= dz && found.field.x + found.field.w <= dx + dw && found.field.z + found.field.d <= dz + dd, id).toBe(true);
      for (const l of found.lots) {
        expect(l.x >= found.field.x && l.z >= found.field.z && l.x + l.w <= found.field.x + found.field.w && l.z + l.d <= found.field.z + found.field.d).toBe(true);
        for (const a of water) expect(l.x < a.x + a.w && a.x < l.x + l.w && l.z < a.z + a.d && a.z < l.z + l.d, `${id} free lot in water`).toBe(false);
      }
      checked++;
    }
    expect(checked).toBe(types.length);
    for (let g = 0; g < city.nodeCount; g++) {
      if (city.kind[g] !== NodeKind.District) continue;
      const id = city.strings[city.idRef[g]!]!;
      const [dx, dz, dw, dd] = lotOf(city, g);
      for (const l of freeLotsIn(plan, id, [4, 6, 8])!) {
        if (!l) continue;
        expect(l.x >= dx && l.z >= dz && l.x + l.w <= dx + dw && l.z + l.d <= dz + dd, id).toBe(true);
        for (const a of water) expect(l.x < a.x + a.w && a.x < l.x + l.w && l.z < a.z + a.d && a.z < l.z + l.d, `${id} free lot in water`).toBe(false);
      }
    }
  });

  it("follows renamed nodes with the plan, the rims included", () => {
    // T0 of App takes the ID of T1: the entry of T1 is taken out, the plan is written anew.
    const followed = followPlan(plan, { afterOf: (id) => (id === "t:App|App.T0" ? "t:App|App.T1" : id) });
    expect(followed.ids.length).toBe(plan.ids.length - 1);
    expect(rimsById(followed)).toEqual(rimsById(plan));
  });
});

describe("no rim where no way needs one", () => {
  it("leaves the land of the first sample city as it is", () => {
    const model: Model = generateModel({ ...PRESETS.S, seed: 7, members: false });
    const { city, plan } = buildCity(model);
    expect(plan.rims).toBeUndefined();
    const water = crossingWater(city);
    expect(water.reduce((s, w) => s + w.deck, 0)).toBeLessThan(100);
  });

  it("gives a city without regions no rim", () => {
    const flat = makeModel([{ name: "A" }, { name: "B" }], [{ project: "A", ns: "A", name: "X" }, { project: "B", ns: "B", name: "Y" }], [["A|A.X", "B|B.Y", "call", 50]]);
    expect(buildCity(flat).plan.rims).toBeUndefined();
  });
});
