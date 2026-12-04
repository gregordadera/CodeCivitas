import { describe, expect, it } from "vitest";
import { Flag, NodeKind } from "@codecivitas/core";
import { roofTop } from "../src/render/building-shape.js";
import { buildCityIndex, tileInstances, tileOfInstance } from "../src/render/city-index.js";
import { gridCity, sampleCity } from "./helpers.js";

describe("tiling", () => {
  const city = sampleCity("S");
  const index = buildCityIndex(city);

  it("puts every building into exactly one tile and block", () => {
    let buildings = 0;
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) buildings++;
    expect(index.buildingCount).toBe(buildings);
    expect(new Set(index.order).size).toBe(buildings);
    for (let j = 0; j < index.buildingCount; j++) {
      const i = index.order[j]!;
      expect(city.kind[i]).toBe(NodeKind.Building);
      expect(index.instanceOf[i]).toBe(j);
    }
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] !== NodeKind.Building) expect(index.instanceOf[i]).toBe(-1);
    // Ranges are contiguous and cover everything.
    expect(index.blockStart[0]).toBe(0);
    expect(index.blockStart[index.blockCount]).toBe(buildings);
    expect(index.tileBlockStart[0]).toBe(0);
    expect(index.tileBlockStart[index.tileCount]).toBe(index.blockCount);
    let covered = 0;
    for (let t = 0; t < index.tileCount; t++) {
      const [s, e] = tileInstances(index, t);
      expect(e).toBeGreaterThan(s);
      expect(s).toBe(covered);
      covered = e;
      expect(tileOfInstance(index, s)).toBe(t);
      expect(tileOfInstance(index, e - 1)).toBe(t);
    }
    expect(covered).toBe(buildings);
  });

  it("keeps a block inside one tile and one parent, with boxes that contain its buildings", () => {
    for (let t = 0; t < index.tileCount; t++) {
      const [tx0, tz0, tx1, tz1, th] = index.tileBox.subarray(t * 5, t * 5 + 5);
      for (let b = index.tileBlockStart[t]!; b < index.tileBlockStart[t + 1]!; b++) {
        const [bx0, bz0, bx1, bz1] = index.blockBox.subarray(b * 4, b * 4 + 4);
        expect(bx0!).toBeGreaterThanOrEqual(tx0!);
        expect(bz0!).toBeGreaterThanOrEqual(tz0!);
        expect(bx1!).toBeLessThanOrEqual(tx1!);
        expect(bz1!).toBeLessThanOrEqual(tz1!);
        let min = Infinity;
        let max = 0;
        for (let j = index.blockStart[b]!; j < index.blockStart[b + 1]!; j++) {
          const i = index.order[j]!;
          expect(city.parent[i]).toBe(index.blockNode[b]);
          const [x, z, w, d] = city.lot.subarray(i * 4, i * 4 + 4);
          expect(x!).toBeGreaterThanOrEqual(bx0!);
          expect(z!).toBeGreaterThanOrEqual(bz0!);
          expect(x! + w!).toBeLessThanOrEqual(bx1!);
          expect(z! + d!).toBeLessThanOrEqual(bz1!);
          min = Math.min(min, city.height[i]!);
          max = Math.max(max, city.height[i]!);
        }
        expect(index.blockMaxHeight[b]).toBeCloseTo(max, 4);
        expect(index.blockHeight[b]!).toBeGreaterThanOrEqual(min - 1e-3);
        expect(index.blockHeight[b]!).toBeLessThanOrEqual(max + 1e-3);
        expect(th!).toBeGreaterThanOrEqual(max - 1e-3);
      }
    }
  });

  it("assigns buildings to the grid cell of their centre", () => {
    const [lx, lz] = [city.lot[0]!, city.lot[1]!];
    const cells = new Map<string, number>();
    for (let t = 0; t < index.tileCount; t++) {
      const [s, e] = tileInstances(index, t);
      const keys = new Set<string>();
      for (let j = s; j < e; j++) {
        const i = index.order[j]!;
        const cx = city.lot[i * 4]! + city.lot[i * 4 + 2]! / 2;
        const cz = city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]! / 2;
        keys.add(`${Math.floor((cx - lx) / index.tileSize)}/${Math.floor((cz - lz) / index.tileSize)}`);
      }
      expect(keys.size).toBe(1);
      const key = [...keys][0]!;
      expect(cells.has(key)).toBe(false); // one tile per cell
      cells.set(key, t);
    }
  });

  it("scales the number of tiles with the size of the city", () => {
    // The tiny sample is a city of about 300 × 500 m: one or two tiles.
    const tiny = buildCityIndex(sampleCity("tiny"));
    expect(tiny.tileCount).toBeLessThanOrEqual(2);
    expect(index.tileCount).toBeGreaterThan(1);
    expect(index.tileCount).toBeLessThanOrEqual(400);
    const fine = buildCityIndex(city, { buildingsPerTile: 50, minTileSize: 10 });
    expect(fine.tileCount).toBeGreaterThan(index.tileCount);
    expect(buildCityIndex(city, { maxTiles: 2 }).tileCount).toBeLessThanOrEqual(4);
  });

  it("derives depth, subtree heights and the plate order", () => {
    const { city: grid, cities, districts, buildings } = gridCity();
    const g = buildCityIndex(grid);
    expect(g.depth[0]).toBe(0);
    expect(g.depth[cities[0]!]).toBe(1);
    expect(g.depth[districts[0]!]).toBe(2);
    expect(g.depth[buildings[0]![0]!]).toBe(3);
    expect(g.subtreeHeight[0]).toBe(45);
    expect(g.subtreeHeight[districts[0]!]).toBe(45);
    expect(g.subtreeHeight[buildings[0]![0]!]).toBe(5);
    expect([...g.plates]).toEqual([0, cities[0]!, districts[0]!, districts[1]!, cities[1]!, districts[2]!, districts[3]!]);
    expect(g.blockCount).toBeGreaterThanOrEqual(4);
    // Mean height of 5, 10, …, 45 with equal footprints.
    if (g.blockCount === 4) expect(g.blockHeight[0]).toBeCloseTo(25, 4);
  });

  it("keeps a capped building as a block by itself, after the others of its parent, with its spire in the tile height", () => {
    const { city: grid, buildings } = gridCity();
    const plain = buildCityIndex(grid);
    const tower = buildings[0]![4]!; // 25 m in the middle of its district
    grid.flags[tower] = Flag.Spire;
    grid.metresPerLine = 25 / 500;
    grid.lines = new Uint16Array(grid.nodeCount);
    grid.lines[tower] = 8000; // 16 times the cap
    const g = buildCityIndex(grid);
    expect(g.blockCount).toBe(plain.blockCount + 1);
    const j = g.instanceOf[tower]!;
    const b = [...g.blockStart].findIndex((s, k) => k < g.blockCount && s <= j && g.blockStart[k + 1]! > j);
    expect(g.blockStart[b + 1]! - g.blockStart[b]!).toBe(1);
    expect(g.blockHeight[b]).toBeCloseTo(25, 4);
    // The others of its district stay one block, without it.
    const rest = b - 1;
    expect(g.blockNode[rest]).toBe(grid.parent[tower]);
    expect(g.blockStart[b]! - g.blockStart[rest]!).toBe(8);
    expect(g.blockMaxHeight[rest]).toBe(45);
    // The tile reaches up to the tip of the spire: culling must not lose it.
    const t = [...g.tileBlockStart].findIndex((s, k) => k < g.tileCount && s <= b && g.tileBlockStart[k + 1]! > b);
    expect(g.tileBox[t * 5 + 4]).toBeGreaterThanOrEqual(roofTop(grid, tower) - 1e-4);
    expect(roofTop(grid, tower)).toBeGreaterThan(45);
    // An outline that was never analysed is no block of its own.
    grid.flags[tower] = Flag.Spire | Flag.NotAnalyzed;
    expect(buildCityIndex(grid).blockCount).toBe(plain.blockCount);
  });

  it("handles a site package without buildings", () => {
    const { city: grid } = gridCity();
    const index0 = buildCityIndex({ ...grid, kind: grid.kind.map((k) => (k === NodeKind.Building ? NodeKind.District : k)) });
    expect(index0.buildingCount).toBe(0);
    expect(index0.tileCount).toBe(0);
    expect(index0.blockCount).toBe(0);
  });
});
