import { describe, expect, it } from "vitest";
import { buildCity, NodeKind } from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { crossingOfferTo, districtOf } from "../src/app/proposals.js";
import { buildCityIndex, tileOfInstance } from "../src/render/city-index.js";
import { TileLod } from "../src/render/lod.js";
import {
  brownfieldAt,
  buildingAtCorner,
  districtOfNode,
  DRAG_MARKS_MAX,
  dragPicture,
  lotHit,
  lotOf,
  MarkStyle,
  swapPartners,
} from "../src/render/lots.js";
import { unprojectRay, type Ray } from "../src/render/math.js";
import { NodeState } from "../src/render/types.js";
import { camera, gridCity, roofCentre } from "./helpers.js";

const down = (x: number, z: number, y = 500): Ray => ({ ox: x, oy: y, oz: z, dx: 0, dy: -1, dz: 0 });

describe("the lot under the pointer", () => {
  const { city, cities, districts, buildings } = gridCity();
  const index = buildCityIndex(city);
  // District 0: lot 15..53 × 15..53; buildings 6 × 6 at x = 19, 29, 39 and z = 19, 29, 39.
  const first = buildings[0]![0]!;

  it("is the footprint of the building the pointer is on", () => {
    const [x, , z] = roofCentre(city, first);
    const hit = lotHit(index, down(x, z))!;
    expect(hit).toMatchObject({ district: districts[0], x: 19, z: 19, w: 6, d: 6, occupant: first });
    expect(hit.at).toEqual({ x, z });
  });

  it("is the building a slanted pointer meets first, not the ground behind it", () => {
    // From the south, low: the ray meets the wall of the front building long before the ground.
    const ray: Ray = { ox: 22, oy: 14, oz: -40, dx: 0, dy: -0.2, dz: 1 };
    const length = Math.hypot(ray.dx, ray.dy, ray.dz);
    const hit = lotHit(index, { ...ray, dx: ray.dx / length, dy: ray.dy / length, dz: ray.dz / length })!;
    expect(hit.occupant).toBe(first);
    expect(hit.at.z).toBeCloseTo(19, 5);
  });

  it("is a ground point with its district where no building stands", () => {
    const hit = lotHit(index, down(27, 27))!;
    expect(hit).toEqual({ district: districts[0], x: 27, z: 27, w: 0, d: 0, occupant: null, at: { x: 27, z: 27 } });
    // Between the districts of a city: ground of no district.
    expect(lotHit(index, down(55, 70))).toMatchObject({ district: -1, occupant: null, w: 0 });
    expect(city.kind[cities[0]!]).toBe(NodeKind.City);
    // The bare land between the cities counts as ground too; beyond the land there is nothing.
    expect(lotHit(index, down(105, 50))).toMatchObject({ district: -1, occupant: null });
    expect(lotHit(index, down(-20, 50))).toBeNull();
    expect(lotHit(index, { ox: 27, oy: 10, oz: 27, dx: 0, dy: 1, dz: 0 })).toBeNull();
  });

  it("is the ground under a tile that shows far-view blocks, and under a hidden building", () => {
    const [x, , z] = roofCentre(city, first);
    const lod = new Uint8Array(index.tileCount);
    lod[tileOfInstance(index, index.instanceOf[first]!)] = TileLod.Far;
    expect(lotHit(index, down(x, z), { lod })).toMatchObject({ district: districts[0], occupant: null, w: 0, at: { x, z } });
    const states = new Uint8Array(city.nodeCount);
    states[first] = NodeState.Hidden;
    expect(lotHit(index, down(x, z), { states })).toMatchObject({ occupant: null, district: districts[0] });
  });

  it("is a brownfield of the package", () => {
    const { city: withBrown } = gridCity();
    withBrown.brownfields = Float32Array.from([19, 44, 6, 6]);
    const hit = lotHit(buildCityIndex(withBrown), down(21, 46))!;
    expect(hit).toEqual({ district: districts[0], x: 19, z: 44, w: 6, d: 6, occupant: null, at: { x: 21, z: 46 } });
    expect(brownfieldAt(withBrown, 30, 46)).toBeNull();
    expect(brownfieldAt(city, 21, 46)).toBeNull();
  });

  it("follows what a camera sees through a pixel", () => {
    // The tallest building of the district, at its south-east corner: nothing stands in front of it.
    const [x, y, z] = roofCentre(city, buildings[1]![8]!);
    const cam = camera([x + 40, 80, z + 70], [x, y - 2, z]);
    const hit = lotHit(index, unprojectRay(cam.inverse, 0, 0))!;
    expect(hit.occupant).toBe(buildings[1]![8]);
    expect(hit.district).toBe(districts[1]);
  });

  it("knows the district of a node and the buildings a building could swap with", () => {
    expect(districtOfNode(city, first)).toBe(districts[0]);
    expect(districtOfNode(city, districts[2]!)).toBe(districts[2]);
    expect(districtOfNode(city, cities[0]!)).toBe(-1);
    expect(districtOfNode(city, 0)).toBe(-1);
    expect(swapPartners(city, first)).toEqual(buildings[0]!.slice(1));
    expect(swapPartners(city, first, 3)).toHaveLength(3);
    expect(swapPartners(city, districts[0]!)).toEqual([]);
    expect(buildingAtCorner(city, first, 29, 19)).toBe(buildings[0]![1]);
    expect(buildingAtCorner(city, first, 19, 19)).toBe(-1); // itself
    expect(buildingAtCorner(city, first, 61, 19)).toBe(-1); // a building of the other district
    // Another footprint is no partner.
    const { city: mixed, buildings: mixedBuildings } = gridCity();
    mixed.lot.set([29, 19, 8, 8], mixedBuildings[0]![1]! * 4);
    expect(swapPartners(mixed, mixedBuildings[0]![0]!)).toEqual(mixedBuildings[0]!.slice(2));
  });
});

describe("the picture of a drag", () => {
  const { city, districts, buildings } = gridCity();
  const a = buildings[0]![0]!; // at (19, 19)
  const b = buildings[0]![4]!; // at (29, 29)
  const free = [
    { x: 19, z: 46, w: 6, d: 6 },
    { x: 29, z: 46, w: 6, d: 6 },
  ];
  const styles = (p: { marks: { style: number }[] }, style: number) => p.marks.filter((m) => m.style === style);

  it("shows where the building stands and where it could go, and no ghost on its own lot", () => {
    const p = dragPicture(city, a, { x: 19, z: 19 }, "ok", free)!;
    expect(p.ghosts).toEqual([]);
    expect(p.outline).toBeNull();
    expect(p.hidden).toEqual([]);
    expect(styles(p, MarkStyle.Free)).toHaveLength(2);
    expect(styles(p, MarkStyle.Partner)).toHaveLength(8);
    expect(styles(p, MarkStyle.Home)).toEqual([{ x: 19, z: 19, w: 6, d: 6, style: MarkStyle.Home }]);
    expect(styles(p, MarkStyle.Target)).toEqual([]);
  });

  it("puts a ghost on a free lot and frames it", () => {
    const p = dragPicture(city, a, { x: 29, z: 46 }, "ok", free)!;
    expect(p.ghosts).toEqual([{ node: a, x: 29, z: 46, blocked: false }]);
    expect(p.hidden).toEqual([]);
    expect(styles(p, MarkStyle.Target)).toEqual([{ x: 29, z: 46, w: 6, d: 6, style: MarkStyle.Target }]);
    // The lot of the target is not framed twice.
    expect(styles(p, MarkStyle.Free)).toEqual([{ ...free[0]!, style: MarkStyle.Free }]);
    expect(styles(p, MarkStyle.Home)).toHaveLength(1);
  });

  it("shows the city after a swap: each as a ghost on the lot of the other, neither where it was", () => {
    const p = dragPicture(city, a, { x: 29, z: 29 }, "swap", free)!;
    expect(p.ghosts).toEqual([
      { node: a, x: 29, z: 29, blocked: false },
      { node: b, x: 19, z: 19, blocked: false },
    ]);
    expect(p.hidden).toEqual([a, b]);
    expect(styles(p, MarkStyle.Target).map((m) => [m.x, m.z])).toEqual([
      [19, 19],
      [29, 29],
    ]);
    expect(styles(p, MarkStyle.Home)).toEqual([]);
    // The partner has its strong frame, not the thin one of a candidate.
    expect(styles(p, MarkStyle.Partner)).toHaveLength(7);
    // A swap with nobody there is a move.
    const none = dragPicture(city, a, { x: 19, z: 46 }, "swap", free)!;
    expect(none.ghosts).toHaveLength(1);
    expect(none.hidden).toEqual([]);
  });

  it("hatches the ghost and crosses the frame where the building cannot stand", () => {
    const p = dragPicture(city, a, { x: 24.5, z: 33 }, "blocked", free)!;
    expect(p.ghosts).toEqual([{ node: a, x: 24.5, z: 33, blocked: true }]);
    expect(styles(p, MarkStyle.Blocked)).toEqual([{ x: 24.5, z: 33, w: 6, d: 6, style: MarkStyle.Blocked }]);
    expect(p.hidden).toEqual([]);
  });

  it("hatches the building that stands in the way, on its own lot", () => {
    const { city: mixed, buildings: mixedBuildings } = gridCity();
    const small = mixedBuildings[0]![0]!;
    const large = mixedBuildings[0]![4]!;
    mixed.lot[large * 4 + 2] = 8;
    mixed.lot[large * 4 + 3] = 8;
    const p = dragPicture(mixed, small, { x: 29, z: 29 }, "blocked", [])!;
    expect(p.ghosts).toEqual([{ node: large, x: 29, z: 29, blocked: true }]);
    expect(styles(p, MarkStyle.Blocked)).toEqual([{ x: 29, z: 29, w: 8, d: 8, style: MarkStyle.Blocked }]);
    // Nothing leaves its place for it.
    expect(p.hidden).toEqual([]);
  });

  it("shows a dashed outline and no ghost across a district border", () => {
    const p = dragPicture(city, a, { x: 70, z: 30 }, "other-district", free)!;
    expect(p.ghosts).toEqual([]);
    expect(p.outline).toEqual({ x: 70, z: 30, w: 6, d: 6, height: city.height[a] });
    expect(styles(p, MarkStyle.Dashed)).toEqual([{ x: 70, z: 30, w: 6, d: 6, style: MarkStyle.Dashed }]);
    expect(p.hidden).toEqual([]);
    expect(styles(p, MarkStyle.Home)).toHaveLength(1);
  });

  it("draws nothing for what is no building, and never more frames than its buffer holds", () => {
    expect(dragPicture(city, districts[0]!, { x: 0, z: 0 }, "ok")).toBeNull();
    expect(dragPicture(city, -1, { x: 0, z: 0 }, "ok")).toBeNull();
    expect(dragPicture(city, city.nodeCount, { x: 0, z: 0 }, "ok")).toBeNull();
    expect(dragPicture(city, a, { x: Number.NaN, z: 0 }, "ok")).toBeNull();
    const many = Array.from({ length: 2000 }, (_, k) => ({ x: 19 + k, z: 46, w: 6, d: 6 }));
    // Without a list of free lots the picture is the quiet one: the lot it left and the target only.
    const quiet = dragPicture(city, a, { x: 29, z: 29 }, "swap")!;
    expect(quiet.marks.map((m) => m.style).sort()).toEqual([MarkStyle.Target, MarkStyle.Target]);
    expect(quiet.ghosts).toHaveLength(2);
    const p = dragPicture(city, a, { x: 29, z: 29 }, "swap", [...many, { x: Number.NaN, z: 0, w: 6, d: 6 }])!;
    expect(p.marks.length).toBeLessThanOrEqual(DRAG_MARKS_MAX);
    // Home or target always fit, whatever the list.
    expect(styles(p, MarkStyle.Target)).toHaveLength(2);
    expect(lotOf(city, a)).toEqual({ x: 19, z: 19, w: 6, d: 6 });
  });
});

describe("a building dragged onto the ground of another district", () => {
  const model = generateModel({ ...PRESETS.tiny, seed: 7 });
  const city = buildCity(model).city;
  const idOf = (i: number) => city.strings[city.idRef[i]!]!;
  const nodeOf = (id: string) => {
    for (let i = 0; i < city.nodeCount; i++) if (idOf(i) === id) return i;
    return -1;
  };
  const types = model.types.filter((t) => t.kind === "class" && !t.outer && !t.generated && nodeOf(t.id) >= 0);
  const a = types.find((t) => types.some((x) => x.project === t.project && x.ns !== t.ns))!;
  const b = types.find((t) => t.project === a.project && t.ns !== a.ns)!;

  it("is offered as a move of the class into that district", () => {
    const district = districtOf(city, nodeOf(b.id))!.node;
    const offer = crossingOfferTo(city, nodeOf(a.id), district, a.name)!;
    expect(offer.question).toBe(`Move ${a.name} to ${b.ns}? (a proposal for the agent)`);
    expect(offer.proposal.steps).toEqual([{ op: "move", target: a.id, to: b.ns }]);
    // Its own district, a city, a building, a node that is not there: no offer.
    expect(crossingOfferTo(city, nodeOf(a.id), districtOf(city, nodeOf(a.id))!.node, a.name)).toBeNull();
    expect(crossingOfferTo(city, nodeOf(a.id), nodeOf(b.id), a.name)).toBeNull();
    expect(crossingOfferTo(city, nodeOf(a.id), -1, a.name)).toBeNull();
    expect(crossingOfferTo(city, district, district, a.name)).toBeNull();
  });
});
