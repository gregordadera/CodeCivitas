import { describe, expect, it } from "vitest";
import {
  buildCity,
  CAR_PARK_TEXT,
  carParks,
  carParkSign,
  carParkUsers,
  NodeKind,
  ProjectKind,
  specialPlaces,
  type CityPackage,
} from "@codecivitas/core";
import { generateModel, PRESETS, type PresetName } from "../../sample/src/generator.js";
import { withLocale } from "../src/i18n/i18n.js";
import {
  CAR_PARK,
  CAR_PARK_COLORS,
  CAR_PARK_HOSTS,
  CAR_PARK_MODULE,
  carParkAt,
  carParkBays,
  carParkMouths,
  carParkPlan,
  chooseCarPark,
  cutCarPark,
  keepBeside,
  lotPoint,
  planOfSize,
  type CarParkSite,
  type Side,
} from "../src/render/car-parks.js";
import { buildGreens, DecorKind, greensOf } from "../src/render/greens.js";
import type { Ray } from "../src/render/math.js";
import { scatterCars } from "../src/render/scatter.js";
import {
  buildSpecialScene,
  pickSpecial,
  pickSpecialBeside,
  rayMeetsSite,
  specialSceneOf,
  specialSites,
} from "../src/render/special-places.js";
import { streetFurniture } from "../src/render/street-furniture.js";
import { CAR_PARK_GLSL } from "../src/render/three/car-park-shaders.js";
import {
  carParkCard,
  carParkColor,
  carParkKey,
  carParkLegend,
  carParkReasonL,
  carParkSignL,
  carParkSite,
  hasCarParks,
} from "../src/ui/car-park-text.js";
import { landCard, landHover } from "../src/ui/land-text.js";

const special = (preset: PresetName, seed = 7): CityPackage => buildCity(generateModel({ ...PRESETS[preset], seed, members: false, special: true })).city;
const TINY = special("tiny");
const S = special("S");
const label = (city: CityPackage, node: number): string => city.strings[city.labelRef[node]!]!;
const cityNamed = (city: CityPackage, name: string): number => {
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && label(city, i) === name) return i;
  throw new Error(`no city ${name}`);
};

/** A car on a bay as a rectangle on the ground: 2 m wide, 4.4 m long, along its heading. */
function carBox(bay: { x: number; z: number; heading: number }): [x0: number, z0: number, x1: number, z1: number] {
  const alongX = Math.abs(Math.sin(bay.heading)) > 0.5;
  const hx = alongX ? 2.2 : 1;
  const hz = alongX ? 1 : 2.2;
  return [bay.x - hx, bay.z - hz, bay.x + hx, bay.z + hz];
}

describe("car parks: the rows", () => {
  it("has none for no cars and where not one pair of rows fits", () => {
    expect(carParkPlan(0, 100, 100)).toBeNull();
    expect(carParkPlan(-3, 100, 100)).toBeNull();
    expect(carParkPlan(Number.NaN, 100, 100)).toBeNull();
    expect(carParkPlan(4, CAR_PARK_MODULE + 2 * CAR_PARK.margin - 0.1, 100)).toBeNull();
    expect(carParkPlan(4, 100, CAR_PARK.apron + CAR_PARK.bay + CAR_PARK.end - 0.1)).toBeNull();
    expect(carParkPlan(1, CAR_PARK_MODULE + 2 * CAR_PARK.margin, CAR_PARK.apron + CAR_PARK.bay + CAR_PARK.end)).toMatchObject({ modules: 1, perRow: 1, cars: 1 });
  });

  it("takes the fewest pairs of rows that hold the cars in a lot that is not a slot", () => {
    expect(carParkPlan(4, 100, 100)).toEqual({ modules: 1, perRow: 2, cars: 4, along: CAR_PARK_MODULE + 2 * CAR_PARK.margin, inward: CAR_PARK.apron + 2 * CAR_PARK.bay + CAR_PARK.end });
    expect(carParkPlan(5, 100, 100)).toMatchObject({ modules: 1, perRow: 3, cars: 5 });
    // Forty cars in one pair of rows would be a slot of 54 m: two pairs.
    expect(carParkPlan(40, 100, 100)).toMatchObject({ modules: 2, perRow: 10, cars: 40 });
    // Where only one pair fits along the road, it is as deep as it must be.
    expect(carParkPlan(40, 20, 100)).toMatchObject({ modules: 1, perRow: 20, cars: 40 });
    for (let count = 1; count <= 60; count++) {
      const plan = carParkPlan(count, 100, 100)!;
      expect(plan.cars).toBe(Math.min(count, CAR_PARK.cars));
      expect(2 * plan.modules * plan.perRow).toBeGreaterThanOrEqual(plan.cars);
      // No row more than needed.
      expect(2 * plan.modules * (plan.perRow - 1)).toBeLessThan(plan.cars);
      expect(plan.inward).toBeLessThanOrEqual(CAR_PARK.slim * plan.along + 1e-9);
    }
  });

  it("is full where the cars do not fit, and never holds more than its limit", () => {
    expect(carParkPlan(30, 18, 10)).toMatchObject({ modules: 1, perRow: 2, cars: 4 });
    expect(carParkPlan(500, 100, 100)!.cars).toBe(CAR_PARK.cars);
    for (const [along, inward] of [[18, 8], [30, 12], [40, 20], [60, 9]] as const) {
      const plan = carParkPlan(40, along, inward)!;
      expect(plan.along).toBeLessThanOrEqual(along + 1e-6);
      expect(plan.inward).toBeLessThanOrEqual(inward + 1e-6);
      expect(plan.cars).toBe(Math.min(40, 2 * plan.modules * plan.perRow));
    }
  });

  it("is read back from its size alone, as the shader does", () => {
    for (let count = 1; count <= 40; count++) {
      for (const [along, inward] of [[100, 100], [20, 100], [40, 12]] as const) {
        const plan = carParkPlan(count, along, inward)!;
        expect(planOfSize(plan.along, plan.inward)).toEqual({ modules: plan.modules, perRow: plan.perRow });
      }
    }
  });

  it("keeps the shader on the measures of the plan", () => {
    const f = (x: number) => x.toFixed(3);
    expect(CAR_PARK_GLSL).toContain(`const float CP_BAY = ${f(CAR_PARK.bay)};`);
    expect(CAR_PARK_GLSL).toContain(`const float CP_DEPTH = ${f(CAR_PARK.depth)};`);
    expect(CAR_PARK_GLSL).toContain(`const float CP_APRON = ${f(CAR_PARK.apron)};`);
    expect(CAR_PARK_GLSL).toContain(`const float CP_END = ${f(CAR_PARK.end)};`);
    expect(CAR_PARK_GLSL).toContain(`const float CP_MARGIN = ${f(CAR_PARK.margin)};`);
    expect(CAR_PARK_GLSL).toContain(`const float CP_MODULE = ${f(2 * CAR_PARK.depth + CAR_PARK.aisle)};`);
    // The rows as `planOfSize` reads them.
    expect(CAR_PARK_GLSL).toContain("floor((size.x - 2.0 * CP_MARGIN) / CP_MODULE + 0.5)");
    expect(CAR_PARK_GLSL).toContain("floor((size.y - CP_APRON - CP_END) / CP_BAY + 0.5)");
  });
});

describe("car parks: the end of a meadow", () => {
  const lot = [0, 0, 300, 300] as const;

  it("takes the east end of a strip along x and opens to the nearer border of the city", () => {
    const meadow = { x: 40, z: 250, w: 100, d: 20 };
    const cut = cutCarPark(7, 12, meadow, lot)!;
    const { site } = cut;
    expect(site).toMatchObject({ node: 7, count: 12, cars: 12, side: 2, modules: 1, perRow: 6 });
    // At the east end, on the south side (the border of the city is nearer there).
    expect(site.x1).toBeCloseTo(140, 6);
    expect(site.z1).toBeCloseTo(270, 6);
    expect(site.x1 - site.x0).toBeCloseTo(CAR_PARK_MODULE + 2 * CAR_PARK.margin, 6);
    expect(site.z1 - site.z0).toBeCloseTo(CAR_PARK.apron + 6 * CAR_PARK.bay + CAR_PARK.end, 6);
    // The meadow is shorter by it and keeps its width.
    expect(cut.meadow).toEqual({ x: 40, z: 250, w: site.x0 - 40, d: 20 });
    // 20 m of meadow, 18.1 m of car park: the strip beside it is too thin to stay green.
    expect(cut.verge).toBeNull();
    // Nearer to the north border: it opens to the north.
    const north = cutCarPark(7, 12, { ...meadow, z: 30 }, lot)!.site;
    expect(north.side).toBe(0);
    expect(north.z0).toBeCloseTo(30, 6);
  });

  it("takes the south end of a strip along z, and leaves a verge where the meadow is wide", () => {
    const meadow = { x: 20, z: 40, w: 30, d: 100 };
    const cut = cutCarPark(3, 4, meadow, lot)!;
    expect(cut.site).toMatchObject({ side: 3, modules: 1, perRow: 2, cars: 4 });
    expect(cut.site.z1).toBeCloseTo(140, 6);
    expect(cut.site.x0).toBeCloseTo(20, 6);
    expect(cut.meadow).toEqual({ x: 20, z: 40, w: 30, d: cut.site.z0 - 40 });
    // The rest of the end beside the car park stays green: it and the car park fill the end.
    const verge = cut.verge!;
    expect(verge.z).toBeCloseTo(cut.site.z0, 6);
    expect(verge.d).toBeCloseTo(cut.site.z1 - cut.site.z0, 6);
    expect(verge.x).toBeCloseTo(cut.site.x1, 6);
    expect(verge.x + verge.w).toBeCloseTo(50, 6);
    expect(verge.w).toBeGreaterThanOrEqual(CAR_PARK.verge);
    expect(cutCarPark(3, 4, { ...meadow, x: 250 }, lot)!.site.side).toBe(1);
  });

  it("takes at most its share, leaves the meadow its rest, and is full then", () => {
    // 100 m of meadow: 40 m for the car park, two pairs of rows; 40 cars would want more depth than the 12 m there are.
    const cut = cutCarPark(1, 40, { x: 0, z: 280, w: 100, d: 12 }, lot)!;
    expect(cut.site.x1 - cut.site.x0).toBeLessThanOrEqual(100 * CAR_PARK.share + 1e-6);
    expect(cut.site.cars).toBeLessThan(40);
    expect(cut.site.cars).toBe(2 * cut.site.modules * cut.site.perRow);
    expect(cut.site.count).toBe(40);
    // A meadow of 40 m keeps 24: 16 m are not enough for a pair of rows. One pair wants 17.2 m, at most 40 % of the meadow.
    expect(cutCarPark(1, 4, { x: 0, z: 280, w: CAR_PARK.rest + 16, d: 12 }, lot)).toBeNull();
    expect(cutCarPark(1, 4, { x: 0, z: 280, w: 42.9, d: 12 }, lot)).toBeNull();
    expect(cutCarPark(1, 4, { x: 0, z: 280, w: 43.1, d: 12 }, lot)).not.toBeNull();
    // Too thin for one bay.
    expect(cutCarPark(1, 4, { x: 0, z: 280, w: 100, d: 4 }, lot)).toBeNull();
    expect(cutCarPark(1, 0, { x: 0, z: 280, w: 100, d: 12 }, lot)).toBeNull();
  });

  it("the other draft opens to the end of the strip", () => {
    const cut = cutCarPark(1, 8, { x: 0, z: 250, w: 100, d: 20 }, lot, true)!;
    expect(cut.site.side).toBe(1);
    expect(cut.site.x1).toBeCloseTo(100, 6);
  });

  it("leaves what stands on the meadow alone, and a strip of green beside it", () => {
    const meadow = { x: 40, z: 250, w: 100, d: 26 };
    // Something stands in the middle of the meadow, 38 m long: it ends 69 m from the west end.
    const stand = { x1: 109, z1: 270 };
    const keep = keepBeside(meadow, stand);
    expect(keep).toBeCloseTo(69 + CAR_PARK.beside, 6);
    // The strip is green that can be seen from the street: wider than the verge of a car park, a good car length.
    expect(CAR_PARK.beside).toBeGreaterThan(CAR_PARK.verge);
    expect(CAR_PARK.beside).toBeGreaterThanOrEqual(4);
    const cut = cutCarPark(7, 24, meadow, lot, false, keep)!;
    // 27 m are left: one pair of rows, and it is full.
    expect(cut.site).toMatchObject({ modules: 1, cars: 18, count: 24 });
    expect(cut.site.x1).toBeCloseTo(140, 6);
    expect(cut.site.x0 - stand.x1).toBeGreaterThanOrEqual(CAR_PARK.beside - 1e-6);
    // Without it the car park would be two pairs of rows and reach into what stands there.
    expect(cutCarPark(7, 24, meadow, lot)!.site.x0).toBeLessThan(stand.x1);
    // What stands there leaves less than one pair of rows wants: no car park.
    expect(cutCarPark(7, 24, meadow, lot, false, 100 - (CAR_PARK_MODULE + 2 * CAR_PARK.margin) + 0.1)).toBeNull();
    expect(cutCarPark(7, 24, meadow, lot, false, 100 - (CAR_PARK_MODULE + 2 * CAR_PARK.margin))).not.toBeNull();
    // A strip along z counts from its north end.
    expect(keepBeside({ x: 0, z: 10, w: 20, d: 90 }, { x1: 15, z1: 70 })).toBeCloseTo(60 + CAR_PARK.beside, 6);
    // Less than the rest every meadow keeps changes nothing.
    expect(cutCarPark(7, 24, meadow, lot, false, 10)).toEqual(cutCarPark(7, 24, meadow, lot));
  });
});

describe("car parks: the bays", () => {
  const site = (side: Side, modules = 2, perRow = 3): CarParkSite => {
    const along = modules * CAR_PARK_MODULE + 2 * CAR_PARK.margin;
    const inward = CAR_PARK.apron + perRow * CAR_PARK.bay + CAR_PARK.end;
    const [w, d] = side === 0 || side === 2 ? [along, inward] : [inward, along];
    return { node: 1, count: 2 * modules * perRow, cars: 2 * modules * perRow, x0: 100, z0: 200, x1: 100 + w, z1: 200 + d, side, modules, perRow };
  };

  it("puts a car on every bay, inside the lot and beside one another, on any side", () => {
    for (const side of [0, 1, 2, 3] as const) {
      const s = site(side);
      const bays = carParkBays(s);
      expect(bays).toHaveLength(2 * s.modules * s.perRow);
      const boxes = bays.map(carBox);
      for (const [x0, z0, x1, z1] of boxes) {
        expect(x0).toBeGreaterThanOrEqual(s.x0);
        expect(x1).toBeLessThanOrEqual(s.x1);
        expect(z0).toBeGreaterThanOrEqual(s.z0);
        expect(z1).toBeLessThanOrEqual(s.z1);
      }
      for (let a = 0; a < boxes.length; a++)
        for (let b = a + 1; b < boxes.length; b++) {
          const [ax0, az0, ax1, az1] = boxes[a]!;
          const [bx0, bz0, bx1, bz1] = boxes[b]!;
          expect(ax0 < bx1 && bx0 < ax1 && az0 < bz1 && bz0 < az1, `side ${side}: bays ${a} and ${b}`).toBe(false);
        }
    }
  });

  it("starts each row at the road and turns the two rows of an aisle nose in", () => {
    const s = site(2, 1, 3);
    const bays = carParkBays(s);
    // The road is in the south: the first bay of a row is the southernmost.
    expect(bays[0]!.z).toBeCloseTo(s.z1 - CAR_PARK.apron - CAR_PARK.bay / 2, 6);
    expect(bays[2]!.z).toBeLessThan(bays[1]!.z);
    // The two rows lie on either side of the aisle and look away from it.
    expect(bays[3]!.x - bays[0]!.x).toBeCloseTo(CAR_PARK.depth + CAR_PARK.aisle, 6);
    expect(Math.sin(bays[0]!.heading)).toBeCloseTo(-1, 6);
    expect(Math.sin(bays[3]!.heading)).toBeCloseTo(1, 6);
    const west = carParkBays(site(3, 1, 2));
    expect(Math.cos(west[0]!.heading)).toBeCloseTo(-1, 6);
    expect(Math.cos(west[2]!.heading)).toBeCloseTo(1, 6);
  });

  it("names the mouth of every aisle on the side of the road, and a point by its frame", () => {
    for (const side of [0, 1, 2, 3] as const) {
      const s = site(side);
      const mouths = carParkMouths(s);
      expect(mouths).toHaveLength(s.modules);
      for (const [x, z] of mouths) {
        const edge = side === 0 ? z - s.z0 : side === 2 ? s.z1 - z : side === 1 ? s.x1 - x : x - s.x0;
        expect(edge).toBeCloseTo(0, 6);
        expect(carParkAt([s], x, z)).toBe(0);
      }
      const [fx, fz] = lotPoint(s, 0, 0);
      expect([s.x0, s.x1]).toContain(fx);
      expect([s.z0, s.z1]).toContain(fz);
    }
  });

  it("finds the car park at a point of the ground", () => {
    const a = site(2);
    const b = { ...site(0), x0: 300, x1: 320, node: 2 };
    expect(carParkAt([a, b], a.x0 + 1, a.z0 + 1)).toBe(0);
    expect(carParkAt([a, b], 310, 205)).toBe(1);
    expect(carParkAt([a, b], a.x0 - 0.1, a.z0 + 1)).toBe(-1);
    expect(carParkAt([], 0, 0)).toBe(-1);
  });
});

describe("car parks: in the sample cities", () => {
  it("lie on the land of their city, on what was meadow, one per city at most", () => {
    for (const city of [TINY, S]) {
      const greens = greensOf(city);
      const plain = buildGreens(city, { carParks: false });
      const wanted = new Map(carParks(city).map((p) => [p.node, p.count]));
      const sites = greens.carParks ?? [];
      expect(sites.length).toBeGreaterThan(0);
      expect(new Set(sites.map((s) => s.node)).size).toBe(sites.length);
      for (const s of sites) {
        expect(wanted.get(s.node)).toBe(s.count);
        expect(s.cars).toBe(Math.min(s.count, 2 * s.modules * s.perRow, CAR_PARK.cars));
        expect(greens.kind[s.rect]).toBe(DecorKind.CarPark);
        expect(greens.rect[s.rect * 4]).toBeCloseTo(s.x0, 3);
        expect(greens.rect[s.rect * 4 + 1]).toBeCloseTo(s.z0, 3);
        expect(greens.rect[s.rect * 4 + 2]).toBeCloseTo(s.x1 - s.x0, 3);
        expect(greens.rect[s.rect * 4 + 3]).toBeCloseTo(s.z1 - s.z0, 3);
        // Inside the lot of its city.
        const [lx, lz, lw, ld] = [city.lot[s.node * 4]!, city.lot[s.node * 4 + 1]!, city.lot[s.node * 4 + 2]!, city.lot[s.node * 4 + 3]!];
        expect(s.x0).toBeGreaterThanOrEqual(lx - 1e-3);
        expect(s.z0).toBeGreaterThanOrEqual(lz - 1e-3);
        expect(s.x1).toBeLessThanOrEqual(lx + lw + 1e-3);
        expect(s.z1).toBeLessThanOrEqual(lz + ld + 1e-3);
        // Inside one meadow of the green without car parks: land that was there anyway.
        let inMeadow = false;
        for (let g = 0; g < plain.count && !inMeadow; g++) {
          if (plain.kind[g] !== DecorKind.Meadow) continue;
          const [x, z, w, d] = [plain.rect[g * 4]!, plain.rect[g * 4 + 1]!, plain.rect[g * 4 + 2]!, plain.rect[g * 4 + 3]!];
          inMeadow = s.x0 >= x - 1e-3 && s.z0 >= z - 1e-3 && s.x1 <= x + w + 1e-3 && s.z1 <= z + d + 1e-3;
        }
        expect(inMeadow, label(city, s.node)).toBe(true);
      }
    }
  });

  it("covers no other green and no special place; only beside a market it lies on the meadow of the place", () => {
    for (const city of [TINY, S]) {
      const greens = greensOf(city);
      const places = specialSceneOf(city).sites;
      for (const s of greens.carParks ?? []) {
        const place = places.find((p) => p.owner === s.node);
        // A city with a special place has a car park only where the place is a market, and then on its meadow.
        expect(s.host !== undefined, label(city, s.node)).toBe(place !== undefined);
        if (place) expect(CAR_PARK_HOSTS).toContain(place.place.kind);
        for (let g = 0; g < greens.count; g++) {
          if (g === s.rect) continue;
          const [x, z, w, d] = [greens.rect[g * 4]!, greens.rect[g * 4 + 1]!, greens.rect[g * 4 + 2]!, greens.rect[g * 4 + 3]!];
          const overlap = Math.min(s.x1, x + w) - Math.max(s.x0, x) > 1e-3 && Math.min(s.z1, z + d) - Math.max(s.z0, z) > 1e-3;
          expect(overlap, `${label(city, s.node)} and green ${g}`).toBe(g === s.host);
        }
        // What a special place covers, of any city, stays free.
        for (const p of places) {
          const overlap = Math.min(s.x1, p.x1) - Math.max(s.x0, p.x0) > 1e-3 && Math.min(s.z1, p.z1) - Math.max(s.z0, p.z0) > 1e-3;
          expect(overlap, `${label(city, s.node)} and ${p.place.kind}`).toBe(false);
        }
      }
    }
  });

  it("is the same for the same package, and absent where the city is not laid out in full", () => {
    expect(greensOf(special("tiny")).carParks).toEqual(greensOf(TINY).carParks);
    expect(hasCarParks(TINY)).toBe(true);
    expect(hasCarParks({ ...TINY, stage: "preview" } as CityPackage)).toBe(false);
    expect(hasCarParks(null)).toBe(false);
  });
});

describe("car parks: beside the market", () => {
  const marketOf = (city: CityPackage) => specialSceneOf(city).sites.find((s) => s.place.kind === "market")!;
  const down = (x: number, z: number): Ray => ({ ox: x, oy: 200, oz: z, dx: 0, dy: -1, dz: 0 });
  /** A ray from (x, y, z) to the point (tx, 0, tz) of the ground. */
  const towards = (x: number, y: number, z: number, tx: number, tz: number): Ray => {
    const l = Math.hypot(tx - x, y, tz - z);
    return { ox: x, oy: y, oz: z, dx: (tx - x) / l, dy: -y / l, dz: (tz - z) / l };
  };

  it("a city whose only meadow carries the market has its car park on the end the market leaves free", () => {
    for (const city of [TINY, S]) {
      const market = marketOf(city);
      const node = market.owner;
      const greens = greensOf(city);
      const plain = buildGreens(city, { carParks: false });
      // The market city is the one most projects depend on, and its only meadow is the meadow of the market.
      expect(carParks(city)[0]!.node).toBe(node);
      let meadows = 0;
      for (let g = 0; g < plain.count; g++) if (plain.kind[g] === DecorKind.Meadow && plain.owner[g] === node) meadows++;
      expect(meadows).toBe(1);
      const park = greens.carParks!.find((p) => p.node === node)!;
      expect(park, label(city, node)).toBeDefined();
      expect(park.count).toBe(carParks(city)[0]!.count);
      // The meadow stays whole under it: the same rectangle as without car parks, still a meadow.
      const host = park.host!;
      expect(greens.kind[host]).toBe(DecorKind.Meadow);
      expect(Array.from(greens.rect.subarray(host * 4, host * 4 + 4))).toEqual(Array.from(plain.rect.subarray(host * 4, host * 4 + 4)));
      const [mx, mz, mw, md] = Array.from(greens.rect.subarray(host * 4, host * 4 + 4)) as [number, number, number, number];
      // On the meadow, at its east or south end, beyond the market by the strip of green.
      expect(park.x0).toBeGreaterThanOrEqual(mx - 1e-3);
      expect(park.z0).toBeGreaterThanOrEqual(mz - 1e-3);
      expect(park.x1).toBeLessThanOrEqual(mx + mw + 1e-3);
      expect(park.z1).toBeLessThanOrEqual(mz + md + 1e-3);
      if (mw >= md) {
        expect(park.x1).toBeCloseTo(mx + mw, 3);
        expect(park.x0 - market.x1).toBeGreaterThanOrEqual(CAR_PARK.beside - 1e-3);
      } else {
        expect(park.z1).toBeCloseTo(mz + md, 3);
        expect(park.z0 - market.z1).toBeGreaterThanOrEqual(CAR_PARK.beside - 1e-3);
      }
      // The rules of every car park hold: its share of the meadow, the rest it leaves.
      const take = mw >= md ? park.x1 - park.x0 : park.z1 - park.z0;
      expect(take).toBeLessThanOrEqual(Math.max(mw, md) * CAR_PARK.share + 1e-3);
      expect(Math.max(mw, md) - take).toBeGreaterThanOrEqual(CAR_PARK.rest - 1e-3);
    }
  });

  it("the market keeps its place and its size, and every other green its order", () => {
    for (const city of [TINY, S]) {
      const greens = greensOf(city);
      const plain = buildGreens(city, { carParks: false });
      expect(specialSites(city, greens)).toEqual(specialSites(city, plain));
      // Nothing but car parks, and the verges of those that cut a free meadow, came after the parks and meadows.
      const park = greens.carParks!.find((p) => p.host !== undefined)!;
      expect(greens.kind[park.rect]).toBe(DecorKind.CarPark);
      for (let g = 0; g < plain.count; g++) if (plain.kind[g] === DecorKind.Park) expect(Array.from(greens.rect.subarray(g * 4, g * 4 + 4))).toEqual(Array.from(plain.rect.subarray(g * 4, g * 4 + 4)));
    }
  });

  it("cars, lamps and the sign stand on the car park, none on the market", () => {
    for (const city of [TINY, S]) {
      const market = marketOf(city);
      const greens = greensOf(city);
      const park = greens.carParks!.find((p) => p.node === market.owner)!;
      const inPark = (x: number, z: number): boolean => x >= park.x0 - 1e-3 && x <= park.x1 + 1e-3 && z >= park.z0 - 1e-3 && z <= park.z1 + 1e-3;
      const cars = scatterCars(city, 120, [park]);
      expect(cars.count).toBeGreaterThanOrEqual(park.cars);
      let parked = 0;
      for (let i = 0; i < cars.count; i++) if (cars.motion[i * 8] === 0 && inPark(cars.place[i * 4]!, cars.place[i * 4 + 1]!)) parked++;
      expect(parked).toBe(park.cars);
      const posts = streetFurniture(city, greens).posts;
      let mine = 0;
      for (let i = 0; i < posts.count; i++) {
        const [x, z] = [posts.place[i * 4]!, posts.place[i * 4 + 1]!];
        if (posts.owner[i] === market.owner) {
          expect(inPark(x, z)).toBe(true);
          mine++;
        }
        // No post of anything on what the market covers.
        expect(x > market.x0 && x < market.x1 && z > market.z0 && z < market.z1).toBe(false);
      }
      expect(mine).toBeGreaterThanOrEqual(3);
    }
  });

  it("the market city is no longer a city without a car park", () => {
    for (const city of [TINY, S]) {
      const drawn = new Set(greensOf(city).carParks!.map((p) => p.node));
      expect(drawn.has(marketOf(city).owner)).toBe(true);
    }
    // In city S every city the rule gives a car park has one now.
    expect(carParks(S).filter((p) => !new Set(greensOf(S).carParks!.map((q) => q.node)).has(p.node))).toEqual([]);
  });

  it("a free meadow that holds the car park comes first; the meadow of the market only where there is none", () => {
    const lot = [0, 0, 300, 300] as const;
    const free = { x: 150, z: 20, w: 60, d: 20 };
    const host = { meadow: { x: 40, z: 250, w: 100, d: 26 }, keep: 73 };
    // The free meadow holds it: there, cut as ever, and the market meadow is left alone.
    const onFree = chooseCarPark(7, 24, lot, free, host)!;
    expect(onFree.beside).toBe(false);
    expect(onFree).toMatchObject(cutCarPark(7, 24, free, lot)!);
    // No free meadow, or one too short for a pair of rows: the end of the market meadow.
    for (const none of [null, { ...free, w: 30 }]) {
      const onHost = chooseCarPark(7, 24, lot, none, host)!;
      expect(onHost.beside).toBe(true);
      expect(onHost.site).toEqual(cutCarPark(7, 24, host.meadow, lot, false, host.keep)!.site);
    }
    // Neither holds one: no car park.
    expect(chooseCarPark(7, 24, lot, null, { ...host, keep: 95 })).toBeNull();
    expect(chooseCarPark(7, 24, lot, { ...free, w: 30 }, null)).toBeNull();
    expect(chooseCarPark(7, 24, lot, null, null)).toBeNull();
    // In the sample only the market city has no free meadow: the one car park that shares a meadow.
    expect(greensOf(S).carParks!.filter((s) => s.host !== undefined).map((s) => s.node)).toEqual([marketOf(S).owner]);
  });

  it("where the market leaves no room for a pair of rows there is no car park: the meadow and the market stay as they are", () => {
    // The smallest sample without the kinds of projects: its market city has one meadow of 40 m, and the market on it.
    const city = buildCity(generateModel({ ...PRESETS.tiny, seed: 7, members: false })).city;
    const market = specialSceneOf(city).sites.find((s) => s.place.kind === "market")!;
    const node = market.owner;
    expect(carParks(city).some((p) => p.node === node)).toBe(true);
    const greens = greensOf(city);
    const plain = buildGreens(city, { carParks: false });
    const meadow = Array.from({ length: plain.count }, (_, g) => g).filter((g) => plain.kind[g] === DecorKind.Meadow && plain.owner[g] === node);
    expect(meadow).toHaveLength(1);
    const g = meadow[0]!;
    const rect = { x: plain.rect[g * 4]!, z: plain.rect[g * 4 + 1]!, w: plain.rect[g * 4 + 2]!, d: plain.rect[g * 4 + 3]! };
    // Beside the market and the strip of green less than a pair of rows is left.
    const long = Math.max(rect.w, rect.d);
    expect(long - keepBeside(rect, market)).toBeLessThan(CAR_PARK_MODULE + 2 * CAR_PARK.margin);
    // So the city has no car park (the view reports it as missing), and nothing of its green changed.
    expect(greens.carParks!.some((p) => p.node === node)).toBe(false);
    const own = (list: typeof greens) => Array.from({ length: list.count }, (_, k) => k).filter((k) => list.owner[k] === node).map((k) => [list.kind[k], ...Array.from(list.rect.subarray(k * 4, k * 4 + 4))]);
    expect(own(greens)).toEqual(own(plain));
    expect(specialSites(city, greens).find((s) => s.owner === node)).toEqual(specialSites(city, plain).find((s) => s.owner === node));
  });

  it("no other special place shares its meadow", () => {
    expect(CAR_PARK_HOSTS).toEqual(["market"]);
    // The same land with a circus where the market was: the city most depended on is a sample project now, and
    // another city has as many dependants, so there is no market.
    const node = marketOf(S).owner;
    const users = carParkUsers(S, node);
    let other = -1;
    for (let i = 1; i < S.nodeCount && other < 0; i++) if (S.kind[i] === NodeKind.City && i !== node && S.projectKind![i] === ProjectKind.None && greensOf(S).carParks!.some((p) => p.node === i)) other = i;
    expect(other).toBeGreaterThan(0);
    const projectKind = new Uint8Array(S.projectKind!);
    projectKind[node] = ProjectKind.Sample;
    const more = users.filter((u) => u !== other).flatMap((u) => (S.relations?.cities ? [u, other, 1, 1, 1] : [u, other, 1]));
    const circus: CityPackage = S.relations?.cities
      ? { ...S, projectKind, relations: { ...S.relations, cities: Uint32Array.from([...S.relations.cities, ...more]) } }
      : { ...S, projectKind, links: Uint32Array.from([...(S.links ?? []), ...more]) };
    const places = specialPlaces(circus);
    expect(places.some((p) => p.kind === "market")).toBe(false);
    expect(places.some((p) => p.kind === "circus" && p.node === node)).toBe(true);
    expect(carParks(circus).some((p) => p.node === node)).toBe(true);
    const greens = buildGreens(circus);
    // The circus leaves more of the meadow free than the market did, and still nothing is put there.
    const site = specialSites(circus, greens).find((s) => s.owner === node)!;
    expect(site.x1 - site.x0).toBeLessThan(marketOf(S).x1 - marketOf(S).x0);
    expect(greens.carParks!.some((p) => p.node === node)).toBe(false);
    expect(greens.carParks!.every((p) => p.host === undefined)).toBe(true);
  });

  it("under the pointer the two keep apart: the car park is not the air above the market", () => {
    const scene = buildSpecialScene(S);
    const k = scene.sites.findIndex((s) => s.place.kind === "market");
    const market = scene.sites[k]!;
    const park = greensOf(S).carParks!.find((p) => p.node === market.owner)!;
    const [px, pz] = [(park.x0 + park.x1) / 2, (park.z0 + park.z1) / 2];
    const alongX = market.axis === 0;
    // From beyond the far end of the market, low over it, at the middle of the car park: the ray leaves the box of
    // the market through its end, at six tenths of its height, above the open square between hall and stalls.
    const eye: [number, number, number] = alongX ? [market.x0 - 6, 0, market.cz] : [market.cx, 0, market.z0 - 6];
    const [tx, tz] = alongX ? [px, market.cz] : [market.cx, pz];
    const beyond = alongX ? tx - market.x1 : tz - market.z1;
    eye[1] = (Math.hypot(tx - eye[0], tz - eye[2]) * 0.6 * market.height) / beyond;
    const ray = towards(eye[0], eye[1], eye[2], tx, tz);
    expect(carParkAt([park], tx, tz)).toBe(0);
    expect(pickSpecial(scene.sites, ray)?.site).toBe(k);
    expect(rayMeetsSite(scene.solid, k, ray)).toBe(false);
    expect(pickSpecialBeside(scene, ray, park.node)).toBeNull();
    // Without a car park under the ray, and under the car park of another city, the box counts as ever.
    expect(pickSpecialBeside(scene, ray, -1)?.site).toBe(k);
    expect(pickSpecialBeside(scene, ray, park.node + 1)?.site).toBe(k);
    // A ray that meets the hall on its way to the car park is the market: its roof is in front.
    let roof: Ray | null = null;
    for (let step = 0; step < 400 && !roof; step++) {
      const [x, z] = alongX ? [market.x0 - 40, market.z0 + ((market.z1 - market.z0) * (step % 20)) / 19] : [market.x0 + ((market.x1 - market.x0) * (step % 20)) / 19, market.z0 - 40];
      const candidate = towards(x, 2 + Math.floor(step / 20), z, px, pz);
      if (rayMeetsSite(scene.solid, k, candidate)) roof = candidate;
    }
    expect(roof).not.toBeNull();
    expect(pickSpecialBeside(scene, roof!, park.node)?.site).toBe(k);
    // Straight down: the car park is no place, the paving of the market is.
    expect(pickSpecialBeside(scene, down(px, pz), park.node)).toBeNull();
    expect(pickSpecialBeside(scene, down(market.cx, market.cz), -1)?.site).toBe(k);
    expect(carParkAt([park], market.cx, market.cz)).toBe(-1);
    expect(carParkAt([park], px, pz)).toBe(0);
  });
});

describe("car parks: sign, card, legend and key", () => {
  const media = cityNamed(TINY, "Sample.Media.Api");

  it("says in English what core says", () => {
    withLocale("en", () => {
      for (const park of carParks(TINY)) expect(carParkSignL(TINY, park.node)).toBe(carParkSign(TINY, park));
      expect(carParkLegend(TINY)).toEqual([{ swatch: "box", color: CAR_PARK_COLORS.sign.day, text: CAR_PARK_TEXT.legend }]);
      const key = carParkKey(TINY)[0]!;
      expect(key).toMatchObject({ word: CAR_PARK_TEXT.word, meaning: CAR_PARK_TEXT.meaning, look: CAR_PARK_TEXT.look, count: greensOf(TINY).carParks!.length });
    });
  });

  it("names the reason under the pointer, in both languages", () => {
    withLocale("en", () => expect(landHover(TINY, { kind: "carPark", node: media })).toBe("car park: 5 projects depend on Sample.Media.Api"));
    withLocale("de", () => expect(landHover(TINY, { kind: "carPark", node: media })).toBe("Parkplatz: von Sample.Media.Api hängen 5 Projekte ab"));
    // One project: the singular.
    withLocale("en", () => expect(carParkReasonL(TINY, media, 1)).toBe("1 project depends on Sample.Media.Api"));
    withLocale("de", () => expect(carParkReasonL(TINY, media, 1)).toBe("von Sample.Media.Api hängt 1 Projekt ab"));
    // A city nobody depends on has no sign and no card.
    const lone = cityNamed(TINY, "Sample.Demo");
    expect(carParkSignL(TINY, lone)).toBeNull();
    expect(carParkCard(TINY, lone)).toBeNull();
    expect(landHover(TINY, { kind: "carPark", node: lone })).toBeNull();
    expect(landCard(TINY, { kind: "carPark", node: lone })).toBeNull();
  });

  it("shows a card that names the projects, says it is not a type, and selects their cities", () => {
    withLocale("en", () => {
      const card = landCard(TINY, { kind: "carPark", node: media })!;
      expect(card).toEqual({
        title: "Sample.Media.Api",
        kind: "car park",
        lines: [
          "5 projects depend on Sample.Media.Api",
          "their cars stand here: Sample.Benchmarks, Sample.Demo, Sample.IntegrationTests, Sample.Media.Api.Tests, Sample.Orders.Infrastructure",
          "not a type: it lies on free building land and gives way when types move in",
        ],
        select: carParkUsers(TINY, media),
      });
      for (const node of card.select) expect(TINY.kind[node]).toBe(NodeKind.City);
      expect(card.select).not.toContain(media);
    });
    withLocale("de", () => {
      const card = carParkCard(TINY, media)!;
      expect(card.kind).toBe("Parkplatz");
      expect(card.lines[0]).toBe("von Sample.Media.Api hängen 5 Projekte ab");
      expect(card.lines[1]).toMatch(/^ihre Autos stehen hier: Sample\.Benchmarks, /);
      expect(card.lines[2]).toBe("kein Typ: Er liegt auf freiem Bauland und weicht, wenn Typen einziehen");
    });
  });

  it("names eight projects and counts the rest", () => {
    const analytics = cityNamed(S, "Sample.Analytics.Core");
    withLocale("en", () => expect(carParkCard(S, analytics)!.lines[1]).toMatch(/^their cars stand here: (Sample\.[\w.]+, ){7}Sample\.[\w.]+ and 4 more$/));
    withLocale("de", () => expect(carParkCard(S, analytics)!.lines[1]).toMatch(/ und 4 weitere$/));
    expect(carParkCard(S, analytics)!.select).toHaveLength(12);
  });

  it("says that a car park is full where fewer cars stand on it than projects depend on the city", () => {
    const site = carParkSite(TINY, media)!;
    expect(site.cars).toBe(site.count);
    withLocale("en", () => expect(carParkCard(TINY, media)!.lines).toHaveLength(3));
  });

  it("has a line in the legend and in the key only for a city that shows one, without the look on the 2D map", () => {
    const empty = buildCity(generateModel({ ...PRESETS.tiny, seed: 7, members: false })).city;
    const none = { ...empty, stage: "preview" } as CityPackage;
    expect(carParkLegend(none)).toEqual([]);
    expect(carParkKey(none)).toEqual([]);
    expect(carParkKey(null)).toEqual([]);
    withLocale("de", () => {
      expect(carParkLegend(TINY)[0]!.text).toBe("Parkplatz: ein parkendes Auto je Projekt, das von diesem abhängt");
      const flat = carParkKey(TINY, true, true)[0]!;
      expect(flat).not.toHaveProperty("look");
      expect(flat.color).toBe(CAR_PARK_COLORS.sign.night);
      expect(carParkKey(TINY)[0]!.look).toMatch(/^eine Asphaltfläche /);
    });
    expect(carParkColor("asphalt")).toBe(CAR_PARK_COLORS.asphalt.day);
    expect(carParkColor("asphalt", true)).toBe(CAR_PARK_COLORS.asphalt.night);
  });
});
