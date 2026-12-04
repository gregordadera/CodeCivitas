import { describe, expect, it } from "vitest";
import { NodeKind } from "@codecivitas/core";
import { buildCityIndex, tileOfInstance } from "../src/render/city-index.js";
import { TileLod } from "../src/render/lod.js";
import { project, unprojectRay, type Ray } from "../src/render/math.js";
import { nodeAtGround, pickRay } from "../src/render/pick.js";
import { NodeState } from "../src/render/types.js";
import { camera, gridCity, roofCentre, sampleCity } from "./helpers.js";

const down = (x: number, z: number, y = 500): Ray => ({ ox: x, oy: y, oz: z, dx: 0, dy: -1, dz: 0 });

describe("picking against the layout", () => {
  const { city, cities, districts, buildings } = gridCity();
  const index = buildCityIndex(city);

  it("hits the building under a vertical ray", () => {
    for (const list of buildings) {
      for (const b of list) {
        const [x, y, z] = roofCentre(city, b);
        const hit = pickRay(index, down(x, z));
        expect(hit?.node).toBe(b);
        expect(hit?.surface).toBe("building");
        expect(hit?.t).toBeCloseTo(500 - y, 6);
      }
    }
  });

  it("returns the nearest building along a slanted ray", () => {
    // District 0, front row (z = 19..25): heights 5, 10, 15 at x = 19.., 29.., 39..
    // A horizontal ray at y = 4 from the west hits the first building of the row.
    const row = buildings[0]!;
    const ray: Ray = { ox: -50, oy: 4, oz: 22, dx: 1, dy: 0, dz: 0 };
    expect(pickRay(index, ray)?.node).toBe(row[0]);
    // At y = 8 it passes over the first (5 m) and hits the second (10 m).
    expect(pickRay(index, { ...ray, oy: 8 })?.node).toBe(row[1]);
    // From the east the tallest of the row comes first.
    expect(pickRay(index, { ...ray, ox: 500, dx: -1 })?.node).toBe(buildings[3]![2]);
  });

  it("hits what a camera sees through a pixel", () => {
    // From the north: the rows in front of a building are always lower than its roof, so nothing hides it.
    const cam = camera([110, 120, -150], [110, 0, 55]);
    for (const list of buildings) {
      for (const b of list) {
        const [x, y, z] = roofCentre(city, b);
        const p = project(cam.viewProjection, x, y, z);
        const hit = pickRay(index, unprojectRay(cam.inverse, p[0]!, p[1]!));
        expect(hit?.node).toBe(b);
      }
    }
  });

  it("answers with the district when a tile is drawn as blocks", () => {
    const b = buildings[0]![4]!;
    const [x, , z] = roofCentre(city, b);
    const lod = new Uint8Array(index.tileCount).fill(TileLod.Far);
    const hit = pickRay(index, down(x, z), { lod });
    expect(hit?.node).toBe(districts[0]);
    expect(hit?.surface).toBe("block");
    expect(hit?.t).toBeCloseTo(500 - 25, 4); // top of the block = mean height
    // Only the tile of that building switched back to detail: the building again.
    lod[tileOfInstance(index, index.instanceOf[b]!)] = TileLod.Near;
    expect(pickRay(index, down(x, z), { lod })?.node).toBe(b);
  });

  it("falls back to the ground: district, city, nothing", () => {
    // Between two buildings inside district 0.
    expect(pickRay(index, down(26.5, 22))).toMatchObject({ node: districts[0], surface: "ground" });
    // On the city plate, outside its districts.
    expect(pickRay(index, down(50, 80))).toMatchObject({ node: cities[0], surface: "ground" });
    // On the land between the cities, and outside the land.
    expect(pickRay(index, down(105, 50))).toBeNull();
    expect(pickRay(index, down(-40, 50))).toBeNull();
    // Looking up never hits anything.
    expect(pickRay(index, { ox: 22, oy: 100, oz: 22, dx: 0, dy: 1, dz: 0 })).toBeNull();
    expect(nodeAtGround(index, 105, 50)).toBe(0);
    expect(nodeAtGround(index, -40, 50)).toBe(-1);
  });

  it("skips hidden nodes", () => {
    const b = buildings[0]![0]!;
    const [x, , z] = roofCentre(city, b);
    const states = new Uint8Array(city.nodeCount);
    states[b] = NodeState.Hidden;
    expect(pickRay(index, down(x, z), { states })?.node).toBe(districts[0]);
    states[districts[0]!] = NodeState.Hidden;
    expect(pickRay(index, down(x, z), { states })?.node).toBe(cities[0]);
    // A block whose buildings are all hidden cannot be picked in the far view either.
    for (const i of buildings[0]!) states[i] = NodeState.Hidden;
    const lod = new Uint8Array(index.tileCount).fill(TileLod.Far);
    expect(pickRay(index, down(x, z), { states, lod })?.node).toBe(cities[0]);
  });
});

describe("picking in a generated city", () => {
  const city = sampleCity("S");
  const index = buildCityIndex(city);

  it("finds every building from straight above", () => {
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      const [x, , z] = roofCentre(city, i);
      expect(pickRay(index, down(x, z))?.node).toBe(i);
    }
  });

  it("never returns something behind the true first hit", () => {
    const { minX, minZ, maxX, maxZ } = city.bounds;
    const cam = camera([(minX + maxX) / 2, 180, maxZ + 150], [(minX + maxX) / 2, 0, (minZ + maxZ) / 2]);
    let checked = 0;
    for (let i = 0; i < city.nodeCount; i += 7) {
      if (city.kind[i] !== NodeKind.Building) continue;
      const [x, y, z] = roofCentre(city, i);
      const p = project(cam.viewProjection, x, y, z);
      if (Math.abs(p[0]!) > 1 || Math.abs(p[1]!) > 1) continue;
      const ray = unprojectRay(cam.inverse, p[0]!, p[1]!);
      const hit = pickRay(index, ray);
      const distance = Math.hypot(x - ray.ox, y - ray.oy, z - ray.oz);
      expect(hit).not.toBeNull();
      // Either the building itself or something in front of it.
      if (hit!.node !== i) expect(hit!.t).toBeLessThan(distance);
      else expect(hit!.t).toBeCloseTo(distance, 2);
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
  });
});
