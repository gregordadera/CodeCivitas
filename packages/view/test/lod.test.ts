import { describe, expect, it } from "vitest";
import { buildCityIndex } from "../src/render/city-index.js";
import { pixelsPerMetre, selectLod, TileLod, type LodView } from "../src/render/lod.js";
import { frustumPlanes, type Vec3 } from "../src/render/math.js";
import { camera, gridCity, sampleCity } from "./helpers.js";

const VIEWPORT_HEIGHT = 900;

function view(eye: Vec3, target: Vec3, lodPixels = 3): LodView {
  const cam = camera(eye, target);
  return { planes: frustumPlanes(cam.viewProjection), eye, pixelsPerMetre: pixelsPerMetre(VIEWPORT_HEIGHT, cam.fovY), lodPixels };
}

describe("level of detail", () => {
  const { city } = gridCity();
  const index = buildCityIndex(city); // two tiles: west (x < 155) and east
  const centre: Vec3 = [110, 0, 55];

  it("shows buildings when close and blocks when far", () => {
    const out = new Uint8Array(index.tileCount);
    const close = selectLod(index, view([110, 150, 200], centre), out);
    expect([...out]).toEqual([TileLod.Near, TileLod.Near]);
    expect(close).toEqual({ near: 2, far: 0, culled: 0 });

    const far = selectLod(index, view([110, 6000, 8000], centre), out);
    expect([...out]).toEqual([TileLod.Far, TileLod.Far]);
    expect(far).toEqual({ near: 0, far: 2, culled: 0 });
  });

  it("switches at the pixel threshold", () => {
    // Buildings are 6 m wide; at distance d they cover 6 · k / d pixels.
    const k = pixelsPerMetre(VIEWPORT_HEIGHT, 45);
    const out = new Uint8Array(index.tileCount);
    const at = (pixels: number) => {
      const d = (6 * k) / pixels; // distance at which a building covers `pixels`
      // Straight above the centre of the west tile's box, so the distance to the box is d.
      const x = (index.tileBox[0]! + index.tileBox[2]!) / 2;
      const z = (index.tileBox[1]! + index.tileBox[3]!) / 2;
      selectLod(index, view([x, index.tileBox[4]! + d, z + 0.01], [x, 0, z]), out);
      return out[0];
    };
    expect(at(6)).toBe(TileLod.Near);
    expect(at(3.3)).toBe(TileLod.Near);
    expect(at(2.7)).toBe(TileLod.Far);
    expect(at(1)).toBe(TileLod.Far);
  });

  it("can be switched off and can pin tiles to the near level", () => {
    const out = new Uint8Array(index.tileCount);
    selectLod(index, view([110, 6000, 8000], centre, 0), out);
    expect([...out]).toEqual([TileLod.Near, TileLod.Near]);
    selectLod(index, view([110, 6000, 8000], centre), out, undefined, new Uint8Array([0, 1]));
    expect([...out]).toEqual([TileLod.Far, TileLod.Near]);
  });

  it("culls tiles outside the view", () => {
    const out = new Uint8Array(index.tileCount);
    // Low camera above the east edge looking east: the west tile is behind it.
    const counts = selectLod(index, view([215, 20, 55], [400, 0, 55]), out);
    expect(out[0]).toBe(TileLod.Culled);
    expect(counts.culled).toBeGreaterThanOrEqual(1);
    expect(counts.near + counts.far + counts.culled).toBe(index.tileCount);
  });

  it("does not flicker at the threshold (hysteresis)", () => {
    const k = pixelsPerMetre(VIEWPORT_HEIGHT, 45);
    const out = new Uint8Array(index.tileCount);
    const memory = new Uint8Array(index.tileCount);
    const x = (index.tileBox[0]! + index.tileBox[2]!) / 2;
    const z = (index.tileBox[1]! + index.tileBox[3]!) / 2;
    const at = (pixels: number) => {
      selectLod(index, view([x, index.tileBox[4]! + (6 * k) / pixels, z + 0.01], [x, 0, z]), out, memory);
      return out[0];
    };
    expect(at(5)).toBe(TileLod.Near);
    expect(at(2.8)).toBe(TileLod.Near); // just below the threshold: stays near
    expect(at(2.5)).toBe(TileLod.Far);
    expect(at(3.2)).toBe(TileLod.Far); // just above the threshold: stays far
    expect(at(3.5)).toBe(TileLod.Near);
  });

  it("reduces an overview of preset S to blocks", () => {
    const sample = buildCityIndex(sampleCity("S"));
    const { minX, minZ, maxX, maxZ } = sample.city.bounds;
    const c: Vec3 = [(minX + maxX) / 2, 0, (minZ + maxZ) / 2];
    const extent = Math.max(maxX - minX, maxZ - minZ);
    const out = new Uint8Array(sample.tileCount);
    const overview = selectLod(sample, view([c[0], extent * 8, c[2] + extent * 8], c), out);
    expect(overview.far).toBe(sample.tileCount);
    const street = selectLod(sample, view([c[0], 30, c[2]], [c[0] + 50, 0, c[2] + 50]), out);
    expect(street.near).toBeGreaterThan(0);
    expect(street.culled).toBeGreaterThan(0);
  });
});
