import { describe, expect, it } from "vitest";
import { buildGreens, DecorKind } from "../src/render/greens.js";
import { ParkStyle, PARK_STYLES } from "../src/render/park-kinds.js";
import { greenNth, scatterFurniture } from "../src/render/park-furniture.js";
import {
  Furniture,
  FURNITURE_COUNT,
  FURNITURE_HALF,
  parkFrame,
  parkFurniture,
  parkSurfaceAt,
  parkTrees,
  pondOf,
  Surface,
  toWorld,
  treeMayStand,
  worldHeading,
} from "../src/render/park-layout.js";
import { furnitureModels } from "../src/render/park-models.js";
import { seeded } from "../src/render/scatter.js";
import { sampleCity } from "./helpers.js";

const STYLES = PARK_STYLES.filter((s) => s.style !== ParkStyle.Plain).map((s) => s.style);
/** Sizes to try for each style: its minimum, a medium and a very large park (half sizes). */
const sizesOf = (style: number): [number, number][] => {
  const info = PARK_STYLES[style]!;
  const min: [number, number] = [Math.max(2, info.minLong / 2), Math.max(2, info.minShort / 2)];
  return [min, [Math.max(min[0], 12), Math.max(min[1], 9)], [50, 25]];
};

describe("the ground of a park", () => {
  it("has water only in the city park, a small round pond in its middle", () => {
    for (const style of STYLES) {
      for (const [hl, hs] of sizesOf(style)) {
        let water = 0;
        for (let u = -hl; u <= hl; u += 0.5) {
          for (let v = -hs; v <= hs; v += 0.5) {
            if (parkSurfaceAt(style, hl, hs, u, v) !== Surface.Water) continue;
            water++;
            expect(style).toBe(ParkStyle.CityPark);
            expect(Math.hypot(u, v)).toBeLessThanOrEqual(pondOf(hl, hs)[0] + 1e-6);
          }
        }
        if (style === ParkStyle.CityPark) expect(water).toBeGreaterThan(0);
      }
    }
    expect(pondOf(200, 120)[0]).toBeLessThanOrEqual(4);
  });

  it("tells the kinds apart: sand, court, soil, gravel, paving, pond", () => {
    const at = (style: number, u = 0, v = 0) => parkSurfaceAt(style, 12, 8, u, v);
    expect(at(ParkStyle.PlaygroundA)).toBe(Surface.Sand);
    expect(at(ParkStyle.SchoolyardA)).toBe(Surface.Court);
    expect(at(ParkStyle.AllotmentsA, -9, 3)).toBe(Surface.Soil);
    expect(at(ParkStyle.GardenA)).toBe(Surface.Path);
    expect(at(ParkStyle.FountainA, 5, 5)).toBe(Surface.Paving);
    expect(at(ParkStyle.WorksA)).toBe(Surface.Rough);
    expect(at(ParkStyle.CityPark)).toBe(Surface.Water);
    expect(at(ParkStyle.RoseGarden, 3, 3)).toBe(Surface.Bed);
    expect(at(ParkStyle.SingleTree)).toBe(Surface.Rough);
  });
});

describe("park furniture", () => {
  it("stands inside its park, off the paths and the pond, and apart", () => {
    for (const style of STYLES) {
      for (const [hl, hs] of sizesOf(style)) {
        const pieces = parkFurniture(style, hl, hs, seeded(style));
        for (const f of pieces) {
          const [hx, hz] = FURNITURE_HALF[f.model]!;
          // The footprint, turned by the heading, stays inside the park.
          const c = Math.abs(Math.cos(f.heading));
          const s = Math.abs(Math.sin(f.heading));
          const eu = hx * c + hz * s;
          const ev = hx * s + hz * c;
          expect(Math.abs(f.u) + eu * f.size, `${style} ${f.model} u`).toBeLessThanOrEqual(hl + 0.05);
          expect(Math.abs(f.v) + ev * f.size, `${style} ${f.model} v`).toBeLessThanOrEqual(hs + 0.05);
          const ground = parkSurfaceAt(style, hl, hs, f.u, f.v);
          expect(ground, `${style} ${f.model}`).not.toBe(Surface.Water);
          // Only a rose arch spans a path; benches of the rose garden stand on its round in the middle.
          if (f.model !== Furniture.RoseArch && f.model !== Furniture.Fountain && style !== ParkStyle.RoseGarden) expect(ground, `${style} ${f.model} on a path`).not.toBe(Surface.Path);
        }
        for (let i = 0; i < pieces.length; i++) {
          for (let j = i + 1; j < pieces.length; j++) {
            const a = pieces[i]!;
            const b = pieces[j]!;
            const reach = Math.min(...FURNITURE_HALF[a.model]!) + Math.min(...FURNITURE_HALF[b.model]!);
            expect(Math.hypot(a.u - b.u, a.v - b.v), `${style}: ${a.model} and ${b.model}`).toBeGreaterThan(reach * 0.9);
          }
        }
      }
    }
  });

  it("gives every kind the pieces that make it", () => {
    const models = (style: number) => new Set(parkFurniture(style, 12, 8, seeded(1)).map((f) => f.model));
    expect(models(ParkStyle.PlaygroundA)).toEqual(new Set([Furniture.Swing, Furniture.Slide, Furniture.Bench]));
    expect(models(ParkStyle.PlaygroundB)).toEqual(new Set([Furniture.ClimbingFrame, Furniture.Seesaw, Furniture.Bench]));
    expect(models(ParkStyle.PlaygroundC)).toEqual(new Set([Furniture.ClimbingTower, Furniture.Roundabout, Furniture.Bench]));
    expect(models(ParkStyle.SchoolyardA)).toEqual(new Set([Furniture.Hoop]));
    expect(models(ParkStyle.SchoolyardB)).toEqual(new Set([Furniture.Hoop, Furniture.TableTennis]));
    expect(models(ParkStyle.AllotmentsA)).toEqual(new Set([Furniture.Hut]));
    expect(models(ParkStyle.GardenA)).toEqual(new Set([Furniture.Fountain]));
    expect(models(ParkStyle.FountainA).has(Furniture.Fountain)).toBe(true);
    expect(models(ParkStyle.WorksA)).toEqual(new Set([Furniture.Poplar]));
    expect(models(ParkStyle.CityPark).has(Furniture.Pavilion)).toBe(true);
    expect(models(ParkStyle.RoseGarden).has(Furniture.RoseArch)).toBe(true);
    expect(models(ParkStyle.Kickabout)).toEqual(new Set([Furniture.Goal]));
  });

  it("keeps trees off the pieces, the paths, the sand and the pond", () => {
    for (const style of STYLES) {
      for (const [hl, hs] of sizesOf(style)) {
        const pieces = parkFurniture(style, hl, hs, seeded(3));
        for (const t of parkTrees(style, hl, hs, seeded(4), pieces)) {
          expect(Math.abs(t.u)).toBeLessThanOrEqual(hl);
          expect(Math.abs(t.v)).toBeLessThanOrEqual(hs);
          const ground = parkSurfaceAt(style, hl, hs, t.u, t.v);
          if (style === ParkStyle.FountainA || style === ParkStyle.FountainB) {
            // In planters.
            expect(pieces.some((f) => f.model === Furniture.Planter && f.u === t.u && f.v === t.v)).toBe(true);
          } else if (t.size !== 0.5) {
            expect([Surface.Grass, Surface.Hedge, Surface.Rough], `${style} at ${t.u}, ${t.v}`).toContain(ground);
            expect(treeMayStand(style, hl, hs, t.u, t.v, pieces, 0)).toBe(true);
          }
        }
      }
    }
  });

  it("turns with its park, whichever side is long", () => {
    const along = parkFrame(0, 0, 20, 10);
    const across = parkFrame(0, 0, 10, 20);
    expect(toWorld(along, 3, 1)).toEqual([13, 6]);
    expect(toWorld(across, 3, 1)).toEqual([6, 13]);
    expect(worldHeading(along, 0.3)).toBeCloseTo(0.3);
    // Looking along +u: +x in the first, +z in the second.
    const h = worldHeading(across, Math.PI / 2);
    expect(Math.sin(h)).toBeCloseTo(0);
    expect(Math.cos(h)).toBeCloseTo(1);
  });

  it("is placed by the package alone, sorted into cells, each piece following its park", () => {
    const city = sampleCity("S");
    const greens = buildGreens(city);
    const one = scatterFurniture(city, greens, 120);
    const two = scatterFurniture(sampleCity("S"), buildGreens(sampleCity("S")), 120);
    expect(one.count).toBe(two.count);
    expect([...one.place]).toEqual([...two.place]);
    expect(one.count).toBeGreaterThan(100);
    expect(one.cellStart[one.cellStart.length - 1]).toBe(one.count);
    const owners = new Set<number>();
    for (let r = 0; r < greens.count; r++) if (greens.kind[r] === DecorKind.Park || greens.kind[r] === DecorKind.Meadow) owners.add(greens.owner[r]!);
    for (let i = 0; i < one.count; i++) {
      expect(owners.has(one.owner[i]!)).toBe(true);
      expect(one.look[i * 4 + 3]).toBeLessThan(FURNITURE_COUNT);
      // Furniture stands still.
      for (let k = 0; k < 8; k++) expect(one.motion[i * 8 + k]).toBe(0);
    }
    expect(Math.max(...greenNth(greens))).toBeGreaterThanOrEqual(0);
  });
});

describe("park models", () => {
  it("are small and low: nothing hides a building or a sign", () => {
    const models = furnitureModels();
    expect(models.maxVertices).toBeLessThanOrEqual(400);
    expect(models.data.length).toBe((models.start[FURNITURE_COUNT - 1]! + models.count[FURNITURE_COUNT - 1]!) * 4);
    for (let f = 0; f < FURNITURE_COUNT; f++) {
      expect(models.count[f]! % 3).toBe(0);
      expect(models.count[f]).toBeGreaterThan(0);
      expect(models.height[f]).toBeLessThanOrEqual(f === Furniture.Poplar ? 5.5 : 3.6);
    }
    // Parts are whole numbers from 0 (the colour of the instance) to 10.
    for (let k = 3; k < models.data.length; k += 4) {
      expect(Number.isInteger(models.data[k])).toBe(true);
      expect(models.data[k]).toBeLessThanOrEqual(10);
    }
  });
});
