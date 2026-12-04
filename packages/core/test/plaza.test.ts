import { describe, expect, it } from "vitest";
import { buildCity, checkCity, decodeCity, encodeCity, NodeKind, type CityPackage } from "@codecivitas/core";
import { plazaSide } from "../src/layout/layout.js";
import { packField, streetBetween, streetOf, yardAfter, yardBefore } from "../src/layout/pack.js";
import { FOOTPRINTS, LAYOUT, STREETS } from "../src/layout/params.js";
import { followPlan, freeLotsIn, moveLot, type CityPlan } from "../src/layout/plan.js";
import {
  makeModel,
  nodeIndex,
  siblingConflicts,
  streetConflicts,
  tid,
  unchangedShare,
  type TypeSpec,
} from "./model-builder.js";

const lotOf = (city: CityPackage, i: number) => Array.from(city.lot.subarray(i * 4, i * 4 + 4));

/**
 * Streets by footprint and the plaza in a district of tall buildings: the street between
 * two buildings grows with their footprints, at least 7 m; a district of many tall buildings keeps its middle free.
 */

describe("streets by footprint", () => {
  it("are at least a metre wider than before and never narrower for a larger class", () => {
    expect(STREETS).toHaveLength(FOOTPRINTS.length);
    expect(Math.min(...STREETS)).toBeGreaterThanOrEqual(6 + 1);
    for (let k = 1; k < STREETS.length; k++) expect(STREETS[k]).toBeGreaterThanOrEqual(STREETS[k - 1]!);
    expect(STREETS[STREETS.length - 1]).toBeGreaterThan(STREETS[0]!);
    expect(LAYOUT.buildingGap).toBe(STREETS[0]);
  });

  it("put the street of their class between two buildings of a class, and about the mean between two classes", () => {
    for (const a of FOOTPRINTS) {
      expect(streetBetween(a, a)).toBe(streetOf(a));
      expect(yardBefore(a) + yardAfter(a)).toBe(streetOf(a));
      for (const b of FOOTPRINTS) {
        const mean = (streetOf(a) + streetOf(b)) / 2;
        expect(Math.abs(streetBetween(a, b) - mean)).toBeLessThanOrEqual(0.5);
        expect(streetBetween(a, b)).toBeGreaterThanOrEqual(STREETS[0]!);
      }
    }
    // A side of no class takes the street of the class below it.
    expect(streetOf(3)).toBe(STREETS[0]);
    expect(streetOf(12)).toBe(STREETS[3]);
    expect(streetOf(40)).toBe(STREETS[STREETS.length - 1]);
  });

  it("are kept by a freshly packed field of every mix of classes", () => {
    for (const n of [2, 7, 30, 200]) {
      const sizes = Array.from({ length: n }, (_, i) => FOOTPRINTS[(i * 5 + (i % 3)) % FOOTPRINTS.length]!);
      const x = new Array<number>(n).fill(0);
      const z = new Array<number>(n).fill(0);
      const field = packField(sizes, n, x, z);
      expect(field.plaza).toBeNull();
      for (let i = 0; i < n; i++) {
        expect(x[i]! >= 0 && z[i]! >= 0 && x[i]! + sizes[i]! <= field.w && z[i]! + sizes[i]! <= field.d).toBe(true);
        for (let j = i + 1; j < n; j++) {
          const [a, b] = [sizes[i]!, sizes[j]!];
          const apartX = x[i]! + a <= x[j]! ? x[j]! - x[i]! - a >= streetBetween(a, b) : x[j]! + b <= x[i]! ? x[i]! - x[j]! - b >= streetBetween(b, a) : false;
          const apartZ = z[i]! + a <= z[j]! ? z[j]! - z[i]! - a >= streetBetween(a, b) : z[j]! + b <= z[i]! ? z[i]! - z[j]! - b >= streetBetween(b, a) : false;
          expect(apartX || apartZ, `n=${n}: ${i} and ${j}`).toBe(true);
        }
      }
    }
  });
});

describe("the plaza in a district of tall buildings", () => {
  it("is asked for where at least four buildings and a quarter of them are tall", () => {
    expect(plazaSide(16, 3)).toBe(0);
    expect(plazaSide(16, 4)).toBe(LAYOUT.plazaSides[0]);
    expect(plazaSide(20, 4)).toBe(0);
    expect(plazaSide(20, 5)).toBe(LAYOUT.plazaSides[0]);
    expect(plazaSide(40, 9)).toBe(0);
    expect(plazaSide(40, 10)).toBe(LAYOUT.plazaSides[1]);
    expect(plazaSide(400, 100)).toBe(LAYOUT.plazaSides[2]);
  });

  it("lies near the middle of the built-up part, among the buildings", () => {
    const n = 24;
    const sizes = Array.from({ length: n }, (_, i) => FOOTPRINTS[i % 3]!);
    const x = new Array<number>(n).fill(0);
    const z = new Array<number>(n).fill(0);
    const field = packField(sizes, n, x, z, 11);
    const plaza = field.plaza!;
    expect(plaza).not.toBeNull();
    let [maxX, maxZ] = [0, 0];
    for (let i = 0; i < n; i++) {
      maxX = Math.max(maxX, x[i]! + sizes[i]!);
      maxZ = Math.max(maxZ, z[i]! + sizes[i]!);
      // No building and no yard on it.
      const s = sizes[i]!;
      const clear = x[i]! + s + yardAfter(s) <= plaza.x || plaza.x + plaza.w <= x[i]! - yardBefore(s) || z[i]! + s + yardAfter(s) <= plaza.z || plaza.z + plaza.d <= z[i]! - yardBefore(s);
      expect(clear, `building ${i}`).toBe(true);
    }
    // Its centre is within a fifth of the built-up part from the middle in both axes.
    expect(Math.abs(plaza.x + plaza.w / 2 - maxX / 2)).toBeLessThanOrEqual(maxX / 5);
    expect(Math.abs(plaza.z + plaza.d / 2 - maxZ / 2)).toBeLessThanOrEqual(maxZ / 5);
    // Buildings stand on every side of it.
    const sides = { west: false, east: false, north: false, south: false };
    for (let i = 0; i < n; i++) {
      if (x[i]! + sizes[i]! <= plaza.x) sides.west = true;
      if (x[i]! >= plaza.x + plaza.w) sides.east = true;
      if (z[i]! + sizes[i]! <= plaza.z) sides.north = true;
      if (z[i]! >= plaza.z + plaza.d) sides.south = true;
    }
    expect(sides).toEqual({ west: true, east: true, north: true, south: true });
  });

  // One district of 20 buildings, 8 of them tall (60 m at the cap), and a district of low ones beside it.
  const specs: TypeSpec[] = [];
  for (let i = 0; i < 20; i++) specs.push({ project: "App", ns: "App.Towers", name: `T${String(i).padStart(2, "0")}`, members: 4 + (i % 3) * 6, loc: i % 5 < 2 ? 1200 : 40 });
  for (let i = 0; i < 12; i++) specs.push({ project: "App", ns: "App.Low", name: `L${String(i).padStart(2, "0")}`, members: 5, loc: 30 + i });
  const model = makeModel([{ name: "App" }], specs);
  const built = buildCity(model);
  const { city, plan } = built;
  const at = nodeIndex(city);
  const towers = at.get("~n:p:App|App.Towers")!;
  const low = at.get("~n:p:App|App.Low")!;
  const buildingsOf = (c: CityPackage, d: number) => {
    const out: number[] = [];
    for (let i = d + 1; i < c.subtreeEnd[d]!; i++) if (c.kind[i] === NodeKind.Building && c.parent[i] === d) out.push(i);
    return out;
  };

  it("is kept free in the quarter of tall buildings only, and the package and the plan know it", () => {
    expect(checkCity(city)).toEqual([]);
    expect(siblingConflicts(city, LAYOUT.buildingGap, [NodeKind.Building])).toBe(0);
    expect(streetConflicts(city)).toBe(0);
    const tall = buildingsOf(city, towers).filter((b) => city.height[b]! >= LAYOUT.towerHeight);
    expect(tall.length).toBe(8);
    expect(buildingsOf(city, low).some((b) => city.height[b]! >= LAYOUT.towerHeight)).toBe(false);
    expect(city.plazas).toBeDefined();
    expect(city.plazas!.length).toBe(4);
    const [px, pz, pw, pd] = city.plazas!;
    const [dx, dz, dw, dd] = lotOf(city, towers);
    expect(px! >= dx! && pz! >= dz! && px! + pw! <= dx! + dw! && pz! + pd! <= dz! + dd!).toBe(true);
    expect(pw).toBe(LAYOUT.plazaSides[0]);
    expect(plan.plazas).toHaveLength(5);
    expect(plan.ids[plan.plazas![0]!]).toBe("~n:p:App|App.Towers");
    // Through the wire as it was.
    expect(Array.from(decodeCity(encodeCity(city)).plazas!)).toEqual(Array.from(city.plazas!));
  });

  it("has the tall buildings around it: each nearer to it than any lower one of its footprint", () => {
    const [px, pz, pw, pd] = city.plazas!;
    const centre = (b: number) => [city.lot[b * 4]! + city.lot[b * 4 + 2]! / 2, city.lot[b * 4 + 1]! + city.lot[b * 4 + 3]! / 2] as const;
    const toPlaza = (b: number) => Math.hypot(centre(b)[0] - (px! + pw! / 2), centre(b)[1] - (pz! + pd! / 2));
    const list = buildingsOf(city, towers);
    for (const a of list) {
      for (const b of list) {
        if (city.lot[a * 4 + 2] !== city.lot[b * 4 + 2] || city.height[a]! <= city.height[b]!) continue;
        expect(toPlaza(a), `${a} taller than ${b}`).toBeLessThanOrEqual(toPlaza(b) + 1e-9);
      }
    }
  });

  it("stays free when the district is carried forward and grows, and nothing else moves", () => {
    const more: TypeSpec[] = [...specs];
    let current = built;
    for (let k = 0; k < 6; k++) {
      more.push({ project: "App", ns: "App.Towers", name: `T09x${k}`, members: 5, loc: 60 });
      const next = buildCity(makeModel([{ name: "App" }], more), { plan: current.plan });
      if (next.report.relaid.length > 0) break;
      expect(Array.from(next.city.plazas!)).toEqual(Array.from(city.plazas!));
      expect(streetConflicts(next.city)).toBe(0);
      expect(unchangedShare(current.city, next.city)).toBe(1);
      current = next;
    }
    // Same model, same plan: the same city.
    expect(JSON.stringify(encodeCity(buildCity(model, { plan }).city))).toBe(JSON.stringify(encodeCity(city)));
  });

  it("is no lot for a move, a free lot or a lot of a proposal", () => {
    const [px, pz] = plan.plazas!.slice(1, 3);
    const fieldAt = plan.fields.indexOf(plan.plazas![0]!);
    // World corner of the plaza: the package knows it.
    const [wx, wz] = city.plazas!;
    const id = tid("App|App.Towers.T02");
    expect(moveLot(plan, id, wx!, wz!)).toBe("occupied");
    expect(fieldAt).toBeGreaterThanOrEqual(0);
    const free = freeLotsIn(plan, "~n:p:App|App.Towers", [FOOTPRINTS[0], FOOTPRINTS[0], FOOTPRINTS[0]]) ?? [];
    for (const lot of free) {
      if (!lot) continue;
      const fx = lot.x - (wx! - px!);
      const fz = lot.z - (wz! - pz!);
      const s = lot.w;
      const clear = fx + s + yardAfter(s) <= px! || px! + plan.plazas![3]! <= fx - yardBefore(s) || fz + s + yardAfter(s) <= pz! || pz! + plan.plazas![4]! <= fz - yardBefore(s);
      expect(clear).toBe(true);
    }
  });

  it("follows its district when the namespace is renamed", () => {
    const renamed = followPlan(plan, {
      afterOf: (id: string) => id,
      groupAfterOf: (id: string) => (id === "~n:p:App|App.Towers" ? "~n:p:App|App.Tall" : id),
    });
    const d = renamed.ids.indexOf("~n:p:App|App.Tall");
    expect(d).toBeGreaterThanOrEqual(0);
    expect(renamed.plazas).toEqual([d, ...plan.plazas!.slice(1)]);
    const unchanged: CityPlan = followPlan(plan, { afterOf: (id: string) => id });
    expect(unchanged).toBe(plan);
  });
});
