import { describe, expect, it } from "vitest";
import { buildCity, BuildingForm, Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { generateModel, PRESETS, type PresetName } from "../../sample/src/generator.js";
import { bodyHeight, doorsAt, drawnForm, formOf, storeyOf } from "../src/render/building-shape.js";
import { CAR_PARK, carParkBays } from "../src/render/car-parks.js";
import { greensOf } from "../src/render/greens.js";
import { WALK_BEYOND, WALK_LANES } from "../src/render/scatter.js";
import {
  BOX_COLORS,
  BUSH_COLORS,
  frontDoors,
  HOUSE_FACADE,
  houseWindows,
  LAMP_STEP,
  streetFurniture,
  type StreetThings,
} from "../src/render/street-furniture.js";
import {
  LAMP_PART,
  STREET_MODEL,
  STREET_PART_ORDER,
  STREET_PARTS,
  STREET_PLANT_COUNT,
  STREET_POST_COUNT,
  StreetPlant,
  streetPlantModels,
  StreetPost,
  streetPostModels,
} from "../src/render/street-models.js";
import { BUILDING_FRAGMENT } from "../src/render/three/building-shaders.js";

const sample = (preset: PresetName, seed = 7): CityPackage => buildCity(generateModel({ ...PRESETS[preset], seed, members: false, special: true })).city;
const S = sample("S");
const FURNITURE = streetFurniture(S);
const { posts, plants } = FURNITURE;

interface Rect { x0: number; z0: number; x1: number; z1: number }
const lotOf = (city: CityPackage, node: number): Rect => ({ x0: city.lot[node * 4]!, z0: city.lot[node * 4 + 1]!, x1: city.lot[node * 4]! + city.lot[node * 4 + 2]!, z1: city.lot[node * 4 + 1]! + city.lot[node * 4 + 3]! });
const inside = (r: Rect, x: number, z: number, pad = 0): boolean => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
const BUILDINGS: number[] = [];
for (let i = 1; i < S.nodeCount; i++) if (S.kind[i] === NodeKind.Building) BUILDINGS.push(i);
/** The car parks of the sample: the only green where posts stand, and the only posts that belong to a city. */
const PARKS = greensOf(S).carParks ?? [];
const parkAt = (x: number, z: number): number => PARKS.findIndex((p) => x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1);
const countOf = (things: StreetThings, model: number): number => {
  let n = 0;
  for (let i = 0; i < things.count; i++) if (things.look[i * 4 + 3] === model) n++;
  return n;
};
/** Every instance of a set as [index, x, z, model, owner]. */
function* each(things: StreetThings): Generator<[number, number, number, number, number]> {
  for (let i = 0; i < things.count; i++) yield [i, things.place[i * 4]!, things.place[i * 4 + 1]!, things.look[i * 4 + 3]!, things.owner[i]!];
}

describe("what stands along the streets", () => {
  it("has all eight kinds of things", () => {
    for (const model of Object.values(StreetPost)) if (model !== StreetPost.Sign) expect(countOf(posts, model), `post ${model}`).toBeGreaterThan(20);
    // One sign for every car park, and the sample has car parks.
    expect(PARKS.length).toBeGreaterThan(5);
    expect(countOf(posts, StreetPost.Sign)).toBe(PARKS.length);
    for (const model of Object.values(StreetPlant)) expect(countOf(plants, model), `plant ${model}`).toBeGreaterThan(100);
  });

  it("is fixed by the ids and the layout: the same city gives the same things", () => {
    const again = streetFurniture(sample("S"));
    for (const set of ["posts", "plants"] as const) {
      expect(again[set].count).toBe(FURNITURE[set].count);
      expect(again[set].place).toEqual(FURNITURE[set].place);
      expect(again[set].look).toEqual(FURNITURE[set].look);
      expect(again[set].lift).toEqual(FURNITURE[set].lift);
      expect(again[set].owner).toEqual(FURNITURE[set].owner);
    }
    expect(again.lights).toEqual(FURNITURE.lights);
    // Another seed is another city, and other things.
    expect(streetFurniture(sample("S", 8)).posts.place).not.toEqual(posts.place);
  });

  it("nothing before the city is laid out, and a tiny city does not break it", () => {
    const site = streetFurniture({ ...S, stage: "site" });
    expect(site.posts.count + site.plants.count + site.lights.length).toBe(0);
    const tiny = streetFurniture(sample("tiny"));
    expect(tiny.posts.cellStart[tiny.posts.cellStart.length - 1]).toBe(tiny.posts.count);
  });

  it("is sorted into cells that hold their instances", () => {
    for (const things of [posts, plants]) {
      const cells = things.cellStart.length - 1;
      expect(things.cellStart[0]).toBe(0);
      expect(things.cellStart[cells]).toBe(things.count);
      expect(things.cellBox.length).toBe(cells * 4);
      for (let c = 0; c < cells; c++) {
        expect(things.cellStart[c + 1]!).toBeGreaterThan(things.cellStart[c]!);
        for (let i = things.cellStart[c]!; i < things.cellStart[c + 1]!; i++) {
          expect(things.place[i * 4]!).toBeGreaterThanOrEqual(things.cellBox[c * 4]!);
          expect(things.place[i * 4]!).toBeLessThanOrEqual(things.cellBox[c * 4 + 2]!);
          expect(things.place[i * 4 + 1]!).toBeGreaterThanOrEqual(things.cellBox[c * 4 + 1]!);
          expect(things.place[i * 4 + 1]!).toBeLessThanOrEqual(things.cellBox[c * 4 + 3]!);
        }
      }
    }
  });

  it("posts belong to a district and stand just inside its edge, or to a city and stand on its car park", () => {
    let onParks = 0;
    for (const [, x, z, model, owner] of each(posts)) {
      if (S.kind[owner] === NodeKind.City) {
        // The lamps and the sign of a car park, and nothing else: on the car park of that city.
        onParks++;
        expect(model === StreetPost.Lamp || model === StreetPost.Sign, `post ${model} of a city`).toBe(true);
        expect(PARKS[parkAt(x, z)]?.node, `post ${model} on the car park of its city`).toBe(owner);
        continue;
      }
      expect(model).not.toBe(StreetPost.Sign);
      expect(S.kind[owner]).toBe(NodeKind.District);
      expect(S.flags[owner]! & Flag.NotAnalyzed).toBe(0);
      const lot = lotOf(S, owner);
      expect(inside(lot, x, z), `post ${model} in its district`).toBe(true);
      const fromEdge = Math.min(x - lot.x0, lot.x1 - x, z - lot.z0, lot.z1 - z);
      expect(fromEdge).toBeLessThanOrEqual(1);
    }
    expect(onParks).toBeGreaterThan(PARKS.length);
  });

  it("nothing stands on the lot of a building, in the green or before a front; on a car park only its lamps and its sign", () => {
    const greens = greensOf(S);
    const frontSide = WALK_BEYOND + 1.1;
    const frontDepth = WALK_LANES[WALK_LANES.length - 1]! + 0.6;
    const green: Rect[] = [];
    const parks = new Set(PARKS.map((p) => p.rect));
    for (let r = 0; r < greens.count; r++) if (!parks.has(r)) green.push({ x0: greens.rect[r * 4]!, z0: greens.rect[r * 4 + 1]!, x1: greens.rect[r * 4]! + greens.rect[r * 4 + 2]!, z1: greens.rect[r * 4 + 1]! + greens.rect[r * 4 + 3]! });
    const lots = BUILDINGS.map((b) => lotOf(S, b));
    // The room before the front: where the entrance is and people stand and walk.
    const fronts = lots.map((lot): Rect => ({ x0: lot.x0 - frontSide, z0: lot.z1, x1: lot.x1 + frontSide, z1: lot.z1 + frontDepth }));
    const wrong: string[] = [];
    const check = (x: number, z: number, model: string, own: number): void => {
      // A car park beside a market lies on top of the meadow of the market: what stands on it stands on the car park
      // (held below), not in the green.
      if (parkAt(x, z) < 0 && green.some((g) => inside(g, x, z))) wrong.push(`${model} at ${x}, ${z} in the green`);
      for (let k = 0; k < lots.length; k++) {
        if (BUILDINGS[k] !== own && inside(lots[k]!, x, z)) wrong.push(`${model} at ${x}, ${z} on the lot of ${BUILDINGS[k]}`);
        if (inside(fronts[k]!, x, z)) wrong.push(`${model} at ${x}, ${z} before the front of ${BUILDINGS[k]}`);
      }
    };
    for (const [, x, z, model] of each(posts)) check(x, z, `post ${model}`, -1);
    // On a car park: a post of the city (the test above), and never on a bay, where a car stands.
    const bays = PARKS.map((p) => carParkBays(p).map((b): Rect => {
      const alongX = p.side === 0 || p.side === 2;
      const [hx, hz] = alongX ? [CAR_PARK.depth / 2, CAR_PARK.bay / 2] : [CAR_PARK.bay / 2, CAR_PARK.depth / 2];
      return { x0: b.x - hx, z0: b.z - hz, x1: b.x + hx, z1: b.z + hz };
    }));
    for (const [, x, z, model, owner] of each(posts)) {
      const p = parkAt(x, z);
      if (p < 0) continue;
      if (S.kind[owner] !== NodeKind.City) wrong.push(`post ${model} of a district at ${x}, ${z} on a car park`);
      if (bays[p]!.some((b) => inside(b, x, z))) wrong.push(`post ${model} at ${x}, ${z} on a bay`);
    }
    for (const [, x, z, model] of each(plants)) if (parkAt(x, z) >= 0) wrong.push(`plant ${model} at ${x}, ${z} on a car park`);
    // A flower box hangs at the wall of its house, on its front too; bushes and hedges stand on the ground.
    for (const [, x, z, model, owner] of each(plants)) if (model !== StreetPlant.FlowerBox) check(x, z, `plant ${model}`, owner);
    expect(wrong).toEqual([]);
    expect(green.length).toBeGreaterThan(0);
  });

  it("bushes and hedges stand at the side and back walls of ordinary buildings, inside their district", () => {
    const hedgeForms = new Set<number>([BuildingForm.Office, BuildingForm.Hall, BuildingForm.School]);
    for (const [, x, z, model, owner] of each(plants)) {
      if (model === StreetPlant.FlowerBox) continue;
      expect(S.kind[owner]).toBe(NodeKind.Building);
      expect(S.flags[owner]! & (Flag.Landmark | Flag.NotAnalyzed)).toBe(0);
      const form = drawnForm(formOf(S, owner));
      expect(hedgeForms.has(form)).toBe(model === StreetPlant.Hedge);
      const lot = lotOf(S, owner);
      // Outside the walls, close to them, and never south of the building, where its front is.
      expect(inside(lot, x, z)).toBe(false);
      expect(inside(lot, x, z, 1.2)).toBe(true);
      expect(z).toBeLessThan(lot.z1);
      expect(inside(lotOf(S, S.parent[owner]!), x, z)).toBe(true);
    }
    // The public services keep their own signs free.
    const bare = new Set<number>([BuildingForm.Kiosk, BuildingForm.Frame, BuildingForm.Police, BuildingForm.Fire, BuildingForm.Hospital, BuildingForm.Post, BuildingForm.Power, BuildingForm.Customs]);
    for (const [, , , , owner] of each(plants)) expect(bare.has(drawnForm(formOf(S, owner)))).toBe(false);
  });

  it("flower boxes hang under the windows of houses, never in a doorway", () => {
    const storey = storeyOf(S.metresPerLine).metres;
    let boxes = 0;
    let lifted = 0;
    for (const [i, x, z, model, owner] of each(plants)) {
      if (model !== StreetPlant.FlowerBox) continue;
      boxes++;
      expect(drawnForm(formOf(S, owner))).toBe(BuildingForm.House);
      const lot = lotOf(S, owner);
      const w = lot.x1 - lot.x0;
      const d = lot.z1 - lot.z0;
      const size = plants.place[i * 4 + 3]!;
      const lift = plants.lift[i]!;
      if (lift > 0) lifted++;
      // On a wall of its house: the front (south), the east or the west wall.
      const onFront = Math.abs(z - lot.z1) < 1e-3;
      const onSide = Math.abs(x - lot.x0) < 1e-3 || Math.abs(x - lot.x1) < 1e-3;
      expect(onFront || onSide, `box ${i} on a wall`).toBe(true);
      const bodyH = bodyHeight(S.roof[owner]!, S.flags[owner]!, w, d, S.height[owner]!);
      const u = onFront ? x - (lot.x0 + w / 2) : z - (lot.z0 + d / 2);
      // Under a window of the ground floor or of the floor above: its middle is the middle of a pane, its top below the sill.
      const rows = [0, 1].map((row) => houseWindows(onFront ? w : d, bodyH, storey, row));
      const row = rows.findIndex((r) => r.at.some((a) => Math.abs(a - u) < 1e-3) && (lift === 0 || Math.abs(lift + STREET_MODEL.box.trough * size - r.sill) < 1e-3));
      expect(row, `box ${i} under a window`).toBeGreaterThanOrEqual(0);
      expect(lift + STREET_MODEL.box.trough * size).toBeLessThan(bodyH);
      if (onFront && row === 0) {
        const doors = frontDoors(w, doorsAt(S, owner));
        for (const c of doors.at) expect(Math.abs(u - c), `box ${i} in a doorway`).toBeGreaterThanOrEqual(doors.width / 2 + (size * STREET_MODEL.box.width) / 2);
      }
    }
    expect(boxes).toBeGreaterThan(100);
    expect(lifted).toBeGreaterThan(boxes / 2);
  });

  it("every lamp has its light, and the lamps stand in rows", () => {
    const lamps = new Set<string>();
    for (const [, x, z, model] of each(posts)) if (model === StreetPost.Lamp) lamps.add(`${x},${z}`);
    expect(FURNITURE.lights.length).toBe(lamps.size * 3);
    expect(FURNITURE.lightOwner.length).toBe(lamps.size);
    for (let k = 0; k < lamps.size; k++) {
      expect(lamps.has(`${FURNITURE.lights[k * 3]},${FURNITURE.lights[k * 3 + 1]}`)).toBe(true);
      expect(FURNITURE.lights[k * 3 + 2]).toBeCloseTo(STREET_MODEL.lampHeight, 5);
      // The light of a lamp follows the state of the district it stands in, on a car park that of the city.
      const onPark = parkAt(FURNITURE.lights[k * 3]!, FURNITURE.lights[k * 3 + 1]!) >= 0;
      expect(S.kind[FURNITURE.lightOwner[k]!]).toBe(onPark ? NodeKind.City : NodeKind.District);
    }
    // No two lamps of one district closer than half the step of a row, unless they stand round a corner.
    const byOwner = new Map<number, [number, number][]>();
    for (const [, x, z, model, owner] of each(posts)) if (model === StreetPost.Lamp) byOwner.set(owner, [...(byOwner.get(owner) ?? []), [x, z]]);
    for (const list of byOwner.values()) {
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const sameRow = Math.abs(list[a]![0] - list[b]![0]) < 1e-3 || Math.abs(list[a]![1] - list[b]![1]) < 1e-3;
        if (sameRow) expect(Math.hypot(list[a]![0] - list[b]![0], list[a]![1] - list[b]![1])).toBeGreaterThan(LAMP_STEP / 3);
      }
    }
  });

  it("colours are quiet", () => {
    for (const [r, g, b] of BUSH_COLORS) {
      expect(g).toBeGreaterThan(r);
      expect(g).toBeGreaterThan(b);
      expect(g).toBeLessThanOrEqual(160);
    }
    // Flowers in a box are muted: no channel at full strength next to an empty one.
    for (const [r, g, b] of BOX_COLORS) expect(Math.min(r, g, b)).toBeGreaterThanOrEqual(70);
  });
});

describe("the facade of a house, as the placement knows it", () => {
  it("is the facade the building shader draws", () => {
    const row = BUILDING_FRAGMENT.match(/vec4\(([^)]+)\),\s*\/\/ house/);
    expect(row).not.toBeNull();
    const [bay, glass, sill] = row![1]!.split(",").map(Number);
    expect(HOUSE_FACADE.bay).toBe(bay);
    expect(HOUSE_FACADE.glass).toBe(glass);
    expect(HOUSE_FACADE.sill).toBe(sill);
  });

  it("windows: one per bay, centred, none above the last row", () => {
    const one = houseWindows(7.8, 6, 3, 0);
    expect(one.at.length).toBe(3);
    expect(one.at[0]! + one.at[2]!).toBeCloseTo(0, 5);
    expect(one.at[1]).toBeCloseTo(0, 5);
    expect(one.width).toBeCloseTo(HOUSE_FACADE.glass * 2.6, 5);
    expect(houseWindows(7.8, 6, 3, 1).sill).toBeGreaterThan(one.sill);
    expect(houseWindows(7.8, 6, 3, 9).at).toEqual([]);
    expect(houseWindows(0, 6, 3, 0).at).toEqual([]);
  });

  it("doors: centred on the front, none without a door", () => {
    expect(frontDoors(8, 0)).toEqual({ at: [], width: 0 });
    expect(frontDoors(8, 1).at).toEqual([0]);
    const two = frontDoors(8, 2);
    expect(two.at[0]! + two.at[1]!).toBeCloseTo(0, 5);
    expect(two.width).toBeLessThanOrEqual(1.15);
  });
});

describe("the models", () => {
  const sets = [streetPostModels(), streetPlantModels()];

  it("are triangle lists, one after the other", () => {
    expect(sets[0]!.count.length).toBe(STREET_POST_COUNT);
    expect(sets[1]!.count.length).toBe(STREET_PLANT_COUNT);
    for (const set of sets) {
      let next = 0;
      for (let m = 0; m < set.count.length; m++) {
        expect(set.start[m]).toBe(next);
        expect(set.count[m]! % 3).toBe(0);
        expect(set.count[m]!).toBeGreaterThan(0);
        next += set.count[m]!;
      }
      expect(set.data.length).toBe(next * 4);
      expect(set.maxVertices).toBe(Math.max(...set.count));
      // Parts are numbers of STREET_PART_ORDER (0 is the colour of the instance).
      for (let v = 3; v < set.data.length; v += 4) {
        expect(Number.isInteger(set.data[v])).toBe(true);
        expect(set.data[v]!).toBeGreaterThanOrEqual(0);
        expect(set.data[v]!).toBeLessThanOrEqual(STREET_PART_ORDER.length);
      }
    }
  });

  it("stay small: every instance draws as many vertices as the largest model of its set", () => {
    expect(sets[0]!.maxVertices).toBeLessThanOrEqual(144);
    expect(sets[1]!.maxVertices).toBeLessThanOrEqual(96);
  });

  it("are low, except the lamp; nothing reaches below the ground", () => {
    const [post, plant] = sets as [typeof sets[0], typeof sets[0]];
    expect(post.height[StreetPost.Lamp]).toBeGreaterThan(STREET_MODEL.lampHeight);
    expect(post.height[StreetPost.Lamp]).toBeLessThanOrEqual(4.2);
    for (const m of [StreetPost.Bench, StreetPost.Bin, StreetPost.Rack]) expect(post.height[m]).toBeLessThanOrEqual(1);
    for (const m of [StreetPlant.Bush, StreetPlant.Hedge, StreetPlant.FlowerBox]) expect(plant.height[m]).toBeLessThanOrEqual(0.9);
    for (const set of sets) for (let v = 1; v < set.data.length; v += 4) expect(set.data[v]!).toBeGreaterThanOrEqual(0);
  });

  it("only the lamp has glass that glows", () => {
    expect(STREET_PART_ORDER[LAMP_PART - 1]).toBe("lamp");
    expect(Object.keys(STREET_PARTS)).toEqual([...STREET_PART_ORDER]);
    const [post, plant] = sets as [typeof sets[0], typeof sets[0]];
    const glows = (set: typeof post, m: number): boolean => {
      for (let v = set.start[m]!; v < set.start[m]! + set.count[m]!; v++) if (set.data[v * 4 + 3] === LAMP_PART) return true;
      return false;
    };
    expect(glows(post, StreetPost.Lamp)).toBe(true);
    for (const m of [StreetPost.Bench, StreetPost.Bin, StreetPost.Rack]) expect(glows(post, m)).toBe(false);
    for (const m of [StreetPlant.Bush, StreetPlant.Hedge, StreetPlant.FlowerBox]) expect(glows(plant, m)).toBe(false);
  });
});
