import { describe, expect, it } from "vitest";
import { buildCityIndex } from "../src/render/city-index.js";
import { framePose } from "../src/render/framing.js";
import {
  enterMap,
  leaveMap,
  lensEstimate,
  lensProjection,
  MAP_MIN_DISTANCE,
  MAP_RETURN_POLAR,
  mapFramePose,
  mapGroundPoint,
  mapHalfExtent,
  MapLens,
  mapPoseForBox,
  mapZoom,
  northAzimuth,
  perspectiveShare,
  type Orbit,
} from "../src/render/map-view.js";
import { lookAt, multiply, orbitPosition, perspective, project, type Vec3 } from "../src/render/math.js";
import { gridCity } from "./helpers.js";

const FOV = 45;
const ASPECT = 16 / 9;

/** View-projection of the lens for a camera above `target`, optionally lifted along its view axis. */
function lensCamera(target: Vec3, distance: number, polar: number, q: number, lift = 0) {
  const nominal = orbitPosition(target, distance, polar, 0);
  const eye: Vec3 = [
    target[0] + ((nominal[0] - target[0]) * (distance + lift)) / distance,
    target[1] + ((nominal[1] - target[1]) * (distance + lift)) / distance,
    target[2] + ((nominal[2] - target[2]) * (distance + lift)) / distance,
  ];
  return multiply(lensProjection(FOV, ASPECT, 1, 5000, q, distance, distance + lift), lookAt(eye, target));
}

describe("lens projection", () => {
  it("is the plain perspective projection at full perspective", () => {
    const a = lensProjection(FOV, ASPECT, 0.5, 4000, 1, 300);
    const b = perspective(FOV, ASPECT, 0.5, 4000);
    for (let i = 0; i < 16; i++) expect(a[i]).toBeCloseTo(b[i]!, 9);
  });

  it("is orthographic at the other end: height does not move a point on screen", () => {
    const target: Vec3 = [100, 0, 50];
    const m = lensCamera(target, 400, 0, 0);
    const ground = project(m, 160, 0, 20);
    const roof = project(m, 160, 90, 20);
    expect(roof[0]).toBeCloseTo(ground[0]!, 9);
    expect(roof[1]).toBeCloseTo(ground[1]!, 9);
    // The edge of the screen is the ground the perspective camera shows at that distance.
    const [halfX, halfZ] = mapHalfExtent(400, FOV, ASPECT);
    expect(project(m, 100 + halfX, 0, 50)[0]).toBeCloseTo(1, 9);
    expect(project(m, 100, 0, 50 - halfZ)[1]).toBeCloseTo(1, 9); // north is up
  });

  it("keeps the ground in the centre of the view at its size all the way", () => {
    const target: Vec3 = [0, 0, 0];
    const [halfX] = mapHalfExtent(250, FOV, ASPECT);
    for (const q of [1, 0.7, 0.3, 0.05, 0]) {
      const m = lensCamera(target, 250, 0, q);
      expect(project(m, halfX / 2, 0, 0)[0]).toBeCloseTo(0.5, 9);
    }
  });

  it("lets the lean of a tall building fade evenly", () => {
    // A roof 100 m above a ground point half way to the edge of the screen.
    const lean = (q: number) => project(lensCamera([0, 0, 0], 400, 0, q), 150, 100, 0)[0]! - project(lensCamera([0, 0, 0], 400, 0, q), 150, 0, 0)[0]!;
    expect(lean(1)).toBeGreaterThan(0.1);
    expect(lean(0.5)).toBeGreaterThan(lean(0.25));
    expect(lean(0.25)).toBeGreaterThan(lean(0));
    expect(lean(0)).toBeCloseTo(0, 9);
  });

  it("does not change the image when the camera is lifted above the roofs", () => {
    for (const q of [0.6, 0.2, 0]) {
      const low = lensCamera([20, 0, -30], 60, 0.3, q);
      const high = lensCamera([20, 0, -30], 60, 0.3, q, 140);
      for (const p of [[40, 0, -10], [5, 80, -42], [20, 30, -30]] as Vec3[]) {
        const a = project(low, ...p);
        const b = project(high, ...p);
        expect(b[0]).toBeCloseTo(a[0]!, 8);
        expect(b[1]).toBeCloseTo(a[1]!, 8);
      }
    }
  });

  it("maps the clip planes to the ends of the depth range and keeps the order in between", () => {
    for (const q of [1, 0.4, 0]) {
      const m = lensProjection(FOV, ASPECT, 2, 900, q, 300);
      const depth = (z: number) => project(m, 0, 0, -z)[2]!;
      expect(depth(2)).toBeCloseTo(-1, 9);
      expect(depth(900)).toBeCloseTo(1, 9);
      expect(depth(100)).toBeLessThan(depth(101));
      expect(project(m, 0, 0, -2)[3]).toBeGreaterThan(0);
    }
  });

  it("estimates sizes as from an eye that stands further back", () => {
    const out: Vec3 = [0, 0, 0];
    expect(lensEstimate([0, 100, 0], [0, 0, 0], 1, out)).toBe(1);
    expect(out).toEqual([0, 100, 0]);
    expect(lensEstimate([0, 100, 0], [0, 0, 0], 0.25, out)).toBe(4);
    expect(out).toEqual([0, 400, 0]);
    // The map: far away, but a finite number.
    const k = lensEstimate([0, 100, 0], [0, 0, 0], 0, out);
    expect(k).toBeGreaterThan(32);
    expect(Number.isFinite(out[1])).toBe(true);
  });
});

describe("change between city and map", () => {
  it("runs the flatness from 0 to 1 and back, or cuts", () => {
    const lens = new MapLens();
    expect(lens.perspective).toBe(1);
    expect(lens.set(true, true)).toBe(true);
    expect(lens.set(true, true)).toBe(false);
    expect(lens.step(0.2, 0.5)).toBe(true);
    expect(lens.flatness).toBeCloseTo(0.4, 9);
    expect(lens.moving).toBe(true);
    lens.step(1, 0.5);
    expect(lens.flatness).toBe(1);
    expect(lens.perspective).toBe(0);
    expect(lens.step(0.1)).toBe(false);
    // Back, interrupted half way by a cut.
    lens.set(false, true);
    lens.step(0.25, 0.5);
    expect(lens.flatness).toBeCloseTo(0.5, 9);
    expect(lens.set(false, false)).toBe(true);
    expect(lens.flatness).toBe(0);
    expect(lens.moving).toBe(false);
  });

  it("eases the perspective out at both ends", () => {
    expect(perspectiveShare(0)).toBe(1);
    expect(perspectiveShare(1)).toBe(0);
    expect(perspectiveShare(0.5)).toBeCloseTo(0.5, 9);
    expect(1 - perspectiveShare(0.1)).toBeLessThan(0.1);
  });

  it("turns north by the shorter way", () => {
    expect(northAzimuth(0.4)).toBe(0);
    expect(northAzimuth(-0.4)).toBeCloseTo(0, 12);
    expect(northAzimuth(3.5)).toBeCloseTo(2 * Math.PI, 12);
    expect(northAzimuth(2 * Math.PI * 3 + 1)).toBeCloseTo(2 * Math.PI * 3, 12);
  });

  it("enters the map over the same ground point at the same scale", () => {
    const view: Orbit = { target: [120, 0, -40], distance: 300, polar: 0.8, azimuth: 3.5 };
    const { orbit, back } = enterMap(view, { minDistance: 4, maxDistance: 2000 });
    expect(orbit.target).toEqual([120, 0, -40]);
    expect(orbit.distance).toBe(300);
    expect(orbit.polar).toBe(0);
    expect(orbit.azimuth).toBeCloseTo(2 * Math.PI, 12);
    expect(back).toEqual({ polar: 0.8, azimuth: 3.5 });
    // Closer than the map goes: it stops at its closest zoom.
    expect(enterMap({ ...view, distance: 6 }).orbit.distance).toBe(MAP_MIN_DISTANCE);
  });

  it("returns to the city over the place the map showed last, with the tilt and direction of before", () => {
    const view: Orbit = { target: [120, 0, -40], distance: 300, polar: 0.8, azimuth: 3.5 };
    const { orbit: map, back } = enterMap(view);
    // On the map the user moved and zoomed.
    const moved: Orbit = { ...map, target: [400, 0, 250], distance: 90 };
    const city = leaveMap(moved, back, { minDistance: 4, maxDistance: 2000, minPolar: 0.02, maxPolar: 1.44 });
    expect(city.target).toEqual([400, 0, 250]);
    expect(city.distance).toBe(90);
    expect(city.polar).toBe(0.8);
    expect(city.azimuth).toBeCloseTo(3.5, 12);
    // Never more than half a turn away from the map's north.
    expect(Math.abs(city.azimuth - moved.azimuth)).toBeLessThanOrEqual(Math.PI);
  });

  it("tilts steeper on the way back until it looks over what stands in the way", () => {
    const map: Orbit = { target: [0, 0, 0], distance: 80, polar: 0, azimuth: 0 };
    const back = { polar: 0.9, azimuth: 0 };
    // A wall 60 m high, 30 m south of the place: the eye has to look over it.
    const sees = (eye: Vec3) => {
      const heightAtWall = (eye[1] * 30) / Math.max(1e-6, eye[2]);
      return eye[2] < 30 || heightAtWall > 60;
    };
    const free = leaveMap(map, back, {}, () => true);
    expect(free.polar).toBe(0.9);
    const over = leaveMap(map, back, {}, sees);
    expect(over.polar).toBeLessThan(0.9);
    expect(over.polar).toBeGreaterThanOrEqual(0.25);
    expect(over.target).toEqual([0, 0, 0]);
    expect(over.distance).toBe(80);
    // Nothing helps: it stops at the steepest tilt instead of searching for ever.
    expect(leaveMap(map, back, {}, () => false).polar).toBe(0.25);
  });

  it("gives the city a clear tilt when the view before looked straight down, or is unknown", () => {
    const map: Orbit = { target: [0, 0, 0], distance: 100, polar: 0, azimuth: 0 };
    expect(leaveMap(map, { polar: 0.03, azimuth: 0 }).polar).toBe(MAP_RETURN_POLAR);
    expect(leaveMap(map, null).polar).toBe(MAP_RETURN_POLAR);
    expect(leaveMap(map, null).azimuth).toBe(0);
  });
});

describe("pointer on the map", () => {
  it("finds the ground point under a screen point, north up", () => {
    const [halfX, halfZ] = mapHalfExtent(200, FOV, ASPECT);
    expect(mapGroundPoint([50, 0, 70], 200, FOV, ASPECT, 0, 0)).toEqual([50, 70]);
    const [x, z] = mapGroundPoint([50, 0, 70], 200, FOV, ASPECT, 1, 1); // top right = north-east
    expect(x).toBeCloseTo(50 + halfX, 9);
    expect(z).toBeCloseTo(70 - halfZ, 9);
    // The same point as the orthographic projection puts there.
    const m = lensCamera([50, 0, 70], 200, 0, 0);
    const p = project(m, x, 0, z);
    expect(p[0]).toBeCloseTo(1, 9);
    expect(p[1]).toBeCloseTo(1, 9);
  });

  it("zooms around the ground point under the pointer", () => {
    const target: Vec3 = [0, 0, 0];
    const ground = mapGroundPoint(target, 400, FOV, ASPECT, 0.6, -0.4);
    const next = mapZoom(target, 400, ground, 0.5);
    expect(next.distance).toBe(200);
    // The point is still under the pointer.
    const after = mapGroundPoint(next.target, next.distance, FOV, ASPECT, 0.6, -0.4);
    expect(after[0]).toBeCloseTo(ground[0], 9);
    expect(after[1]).toBeCloseTo(ground[1], 9);
  });

  it("stops at the limits of the zoom without sliding sideways", () => {
    const ground: [number, number] = [80, 30];
    const out = mapZoom([0, 0, 0], 900, ground, 4, { maxDistance: 1000 });
    expect(out.distance).toBe(1000);
    expect(mapGroundPoint(out.target, out.distance, FOV, ASPECT, 0, 0)[0]).toBeCloseTo(80 + (0 - 80) * (1000 / 900), 9);
    const inwards = mapZoom([0, 0, 0], MAP_MIN_DISTANCE, ground, 0.5);
    expect(inwards.distance).toBe(MAP_MIN_DISTANCE);
    expect(inwards.target).toEqual([0, 0, 0]);
  });
});

describe("framing on the map", () => {
  const { city, cities, buildings } = gridCity();
  const index = buildCityIndex(city);
  const view = { fovY: FOV, aspect: ASPECT, azimuth: 0.9, minDistance: 4, maxDistance: 5000 };

  it("shows the whole box, centred, straight down and north up", () => {
    const pose = mapPoseForBox({ minX: 10, minZ: 10, maxX: 100, maxZ: 100, height: 45 }, "city", view);
    expect(pose.target).toEqual([55, 0, 55]);
    expect(pose.polar).toBe(0);
    expect(pose.azimuth).toBe(0);
    expect(pose.position).toEqual([55, pose.distance, 55]);
    const [halfX, halfZ] = mapHalfExtent(pose.distance, FOV, ASPECT);
    // 90 m deep on a screen that is wider than high: the depth decides, with the margin of the level.
    expect(halfZ * 0.88).toBeCloseTo(45, 6);
    expect(halfX).toBeGreaterThan(45);
    // A single building is shown with its surroundings.
    const building = mapPoseForBox({ minX: 0, minZ: 0, maxX: 40, maxZ: 40, height: 80 }, "building", view);
    expect(mapHalfExtent(building.distance, FOV, ASPECT)[1] * 0.3).toBeCloseTo(20, 6);
  });

  it("frames nodes like the city view does, only from above", () => {
    const land = mapFramePose(index, [], undefined, view);
    expect(land.target).toEqual([110, 0, 55]);
    const one = mapFramePose(index, [buildings[0]![4]!], undefined, view);
    const o = buildings[0]![4]! * 4;
    expect(one.target[0]).toBeCloseTo(city.lot[o]! + 3, 9);
    expect(one.target[2]).toBeCloseTo(city.lot[o + 1]! + 3, 9);
    expect(one.distance).toBeLessThan(land.distance);
    // With a level the view widens to the city of the building, as in `framePose`.
    const wide = mapFramePose(index, [buildings[0]![4]!], "city", view);
    expect(wide.target).toEqual(mapFramePose(index, [cities[0]!], undefined, view).target);
    // The city view of the same request looks at the same place from the side.
    const side = framePose(index, [cities[0]!], undefined, { ...view, azimuth: 0 });
    expect(side.polar).toBeGreaterThan(0.5);
    expect(Math.abs(side.target[0] - wide.target[0])).toBeLessThan(1);
  });

  it("fits the box into the free area beside the panels, its middle in the middle of it", () => {
    const box = { minX: 10, minZ: 10, maxX: 100, maxZ: 100, height: 45 };
    const free = { x0: -1, x1: 0.2, y0: -0.8, y1: 1 };
    const pose = mapPoseForBox(box, "city", { ...view, free });
    const [halfX, halfZ] = mapHalfExtent(pose.distance, FOV, ASPECT);
    // Screen x runs with world x, screen y against world z (north up).
    const toScreen = (x: number, z: number) => [(x - pose.target[0]) / halfX, -(z - pose.target[2]) / halfZ];
    const [mx, my] = toScreen(55, 55);
    expect(mx).toBeCloseTo(-0.4, 9);
    expect(my).toBeCloseTo(0.1, 9);
    for (const [x, z] of [[10, 10], [100, 100]] as const) {
      const [sx, sy] = toScreen(x, z);
      expect(sx).toBeGreaterThanOrEqual(free.x0);
      expect(sx).toBeLessThanOrEqual(free.x1);
      expect(sy).toBeGreaterThanOrEqual(free.y0);
      expect(sy).toBeLessThanOrEqual(free.y1);
    }
    // The depth decides, in 0.9 of the screen height now.
    expect(halfZ * 0.9 * 0.88).toBeCloseTo(45, 6);
  });

  it("never zooms closer than the map allows", () => {
    expect(mapPoseForBox({ minX: 0, minZ: 0, maxX: 1, maxZ: 1, height: 3 }, "close", view).distance).toBeGreaterThanOrEqual(MAP_MIN_DISTANCE);
  });
});
