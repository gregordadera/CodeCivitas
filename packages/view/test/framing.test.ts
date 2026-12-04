import { describe, expect, it } from "vitest";
import { Flag, type CameraDistance } from "@codecivitas/core";
import { roofTop } from "../src/render/building-shape.js";
import { buildCityIndex, type CityIndex } from "../src/render/city-index.js";
import {
  ancestorAtLevel,
  boxOfNodes,
  defaultDistance,
  fitsFree,
  frameInsets,
  FRAMED_SHARE,
  freeArea,
  framePose,
  needsReframe,
  panToFree,
  poseForBox,
  screenRectOfBox,
  shareInFree,
  type CameraPose,
  type FrameView,
} from "../src/render/framing.js";
import { orbitPosition, project, type GroundBox } from "../src/render/math.js";
import { pickRay } from "../src/render/pick.js";
import { camera, gridCity, sampleCity } from "./helpers.js";

const VIEW: FrameView = { fovY: 45, aspect: 16 / 9, azimuth: 0 };

/** The orbit point is on the ground and the middle of the box is in the middle of the screen. */
function expectCentred(box: GroundBox, pose: CameraPose, view: FrameView): void {
  expect(pose.target[1]).toBe(0);
  const cam = camera(pose.position, pose.target, view.fovY, view.aspect);
  const p = project(cam.viewProjection, (box.minX + box.maxX) / 2, box.height / 2, (box.minZ + box.maxZ) / 2);
  expect(p[0]).toBeCloseTo(0, 6);
  expect(p[1]).toBeCloseTo(0, 6);
}

/** All eight corners of the box are inside the view of the pose. */
function expectVisible(box: GroundBox, pose: CameraPose, view: FrameView): void {
  const cam = camera(pose.position, pose.target, view.fovY, view.aspect);
  for (const x of [box.minX, box.maxX]) {
    for (const z of [box.minZ, box.maxZ]) {
      for (const y of [0, box.height]) {
        const p = project(cam.viewProjection, x, y, z);
        expect(p[3]).toBeGreaterThan(0);
        expect(Math.abs(p[0]!)).toBeLessThanOrEqual(1);
        expect(Math.abs(p[1]!)).toBeLessThanOrEqual(1);
      }
    }
  }
}

describe("frame → camera pose", () => {
  const { city, cities, districts, buildings } = gridCity();
  const index = buildCityIndex(city);
  const building = buildings[1]![7]!; // district 1 of city 0, southern row: nothing stands in front of it

  it("shows the whole land for an empty request, in any window shape", () => {
    for (const aspect of [16 / 9, 1, 0.5, 3]) {
      const view = { ...VIEW, aspect };
      const pose = framePose(index, [], undefined, view);
      expect(pose.target[0]).toBeCloseTo(110, 9);
      expectCentred(boxOfNodes(index, [0]), pose, view);
      expectVisible(boxOfNodes(index, [0]), pose, view);
    }
  });

  it("puts the framed nodes in view, centred, with the orbit point on the ground", () => {
    for (const nodes of [[building], [cities[1]!], [districts[0]!, districts[3]!], [buildings[0]![0]!, buildings[3]![8]!]]) {
      for (const azimuth of [0, 0.9, 3]) {
        const view = { ...VIEW, azimuth };
        const pose = framePose(index, nodes, undefined, view);
        const box = boxOfNodes(index, nodes);
        expectCentred(box, pose, view);
        expectVisible(box, pose, view);
      }
    }
  });

  it("fits tightly: a little closer and the box would leave the allowed part of the screen", () => {
    const box = boxOfNodes(index, [cities[0]!]);
    const pose = framePose(index, [cities[0]!], "city", VIEW);
    const cam = camera(pose.position, pose.target, VIEW.fovY, VIEW.aspect);
    let reach = 0;
    for (const x of [box.minX, box.maxX]) for (const z of [box.minZ, box.maxZ]) for (const y of [0, box.height]) {
      const p = project(cam.viewProjection, x, y, z);
      reach = Math.max(reach, Math.abs(p[0]!), Math.abs(p[1]!));
    }
    expect(reach).toBeLessThanOrEqual(0.88 + 1e-6);
    expect(reach).toBeGreaterThan(0.87);
  });

  it("widens the view to the level asked for", () => {
    const at = (distance: CameraDistance) => framePose(index, [building], distance, VIEW);
    const cityBox = boxOfNodes(index, [cities[0]!]);
    expectCentred(cityBox, at("city"), VIEW);
    expectVisible(cityBox, at("city"), VIEW);
    expectVisible(boxOfNodes(index, [districts[1]!]), at("district"), VIEW);
    expectVisible(boxOfNodes(index, [0]), at("land"), VIEW);
    expect(at("close").distance).toBeLessThan(at("building").distance);
    expect(at("district").distance).toBeLessThan(at("city").distance);
    expect(at("city").distance).toBeLessThan(at("land").distance);
    // The closer, the flatter the view.
    expect(at("close").polar).toBeGreaterThan(at("building").polar);
    expect(at("building").polar).toBeGreaterThan(at("land").polar);
  });

  it("stands back from a small building among tall neighbours, so the neighbourhood is in view", () => {
    // District heights go up to 45 m: the framed footprint is at least 0.8 × 45 = 36 m, more than the 24 m minimum.
    const small = buildings[1]![6]!; // 35 m high, southern row
    const pose = framePose(index, [small], "building", VIEW);
    const plain = poseForBox(boxOfNodes(index, [small]), "building", VIEW);
    expect(pose.distance).toBeGreaterThan(plain.distance * 1.1);
    expectVisible(boxOfNodes(index, [small]), pose, VIEW);
  });

  it("looks over taller neighbours that would hide a building", () => {
    // Northern row of district 0 seen from the south: the rows in front are 25 m and 40 m high.
    const hidden = buildings[0]![1]!;
    const pose = framePose(index, [hidden], "building", VIEW);
    expect(pose.polar).toBeLessThan(framePose(index, [building], "building", VIEW).polar);
    const [x, y, z] = [city.lot[hidden * 4]! + 3, city.height[hidden]! * 0.6, city.lot[hidden * 4 + 1]! + 3];
    const length = Math.hypot(x - pose.position[0], y - pose.position[1], z - pose.position[2]);
    const ray = { ox: pose.position[0], oy: pose.position[1], oz: pose.position[2], dx: (x - pose.position[0]) / length, dy: (y - pose.position[1]) / length, dz: (z - pose.position[2]) / length };
    expect(pickRay(index, ray)?.node).toBe(hidden);
    expectVisible(boxOfNodes(index, [hidden]), pose, VIEW);
    // From the north nothing is in the way, so the usual tilt is kept.
    expect(framePose(index, [hidden], "building", { ...VIEW, azimuth: Math.PI }).polar).toBe(framePose(index, [building], "building", VIEW).polar);
  });

  it("resolves levels through the hierarchy", () => {
    expect(ancestorAtLevel(index, building, "district")).toBe(districts[1]);
    expect(ancestorAtLevel(index, building, "city")).toBe(cities[0]);
    expect(ancestorAtLevel(index, building, "land")).toBe(0);
    expect(ancestorAtLevel(index, building, "building")).toBe(building);
    expect(ancestorAtLevel(index, cities[0]!, "district")).toBe(cities[0]); // already above the level
    expect(defaultDistance(index, [])).toBe("land");
    expect(defaultDistance(index, [building])).toBe("building");
    expect(defaultDistance(index, [building, districts[0]!])).toBe("district");
    expect(defaultDistance(index, [cities[0]!])).toBe("city");
  });

  it("keeps the compass direction of the current view", () => {
    for (const azimuth of [0, 1.2, -2.5]) {
      const pose = framePose(index, [building], undefined, { ...VIEW, azimuth });
      expect(pose.azimuth).toBe(azimuth);
      const expected = orbitPosition(pose.target, pose.distance, pose.polar, azimuth);
      pose.position.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 9));
      expectVisible(boxOfNodes(index, [building]), pose, VIEW);
    }
    // Azimuth 0 looks north: the camera stands south of the target (larger z) and above it.
    const north = framePose(index, [building], undefined, VIEW);
    expect(north.position[2]).toBeGreaterThan(north.target[2]);
    expect(north.position[0]).toBeCloseTo(north.target[0], 9);
    expect(north.position[1]).toBeGreaterThan(0);
  });

  it("respects the distance limits and ignores unknown nodes", () => {
    const limited = framePose(index, [], "land", { ...VIEW, maxDistance: 100 });
    expect(limited.distance).toBe(100);
    const close = framePose(index, [building], "close", { ...VIEW, minDistance: 500 });
    expect(close.distance).toBe(500);
    expect(boxOfNodes(index, [-1, 9999])).toEqual(boxOfNodes(index, [0]));
  });

  it("frames nodes of a generated city", () => {
    const sample: CityIndex = buildCityIndex(sampleCity("S"));
    expectVisible(boxOfNodes(sample, [0]), framePose(sample, [], undefined, VIEW), VIEW);
    for (let i = 1; i < sample.city.nodeCount; i += 97) {
      const pose = framePose(sample, [i], undefined, { ...VIEW, azimuth: i });
      expectVisible(boxOfNodes(sample, [i]), pose, VIEW);
    }
  });
});

describe("framing beside the panels over the city", () => {
  const { city, buildings } = gridCity();
  const index = buildCityIndex(city);
  const building = buildings[1]![7]!;

  it("gives the selection card its right edge and the other panels the edge that costs least", () => {
    // A card at the top right, 340 wide: the right edge, whatever its height.
    expect(frameInsets(1234, 726, [{ x: 886, y: 8, width: 340, height: 120, side: "right" }])).toEqual({ left: 0, top: 0, right: 356, bottom: 0 });
    // The buttons of the mini map at the bottom left: a strip at the bottom costs less than one on the left.
    expect(frameInsets(1234, 726, [{ x: 8, y: 690, width: 130, height: 30 }])).toEqual({ left: 0, top: 0, right: 0, bottom: 44 });
    // A tall mini map: the left strip costs less.
    expect(frameInsets(1234, 726, [{ x: 8, y: 520, width: 130, height: 200 }]).left).toBe(146);
    // Panels outside the canvas or without size count for nothing.
    expect(frameInsets(1234, 726, [{ x: 1300, y: 0, width: 100, height: 100 }, { x: 10, y: 10, width: 0, height: 50 }])).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    // However much is covered, half the width and height stay for the city.
    const crowded = frameInsets(600, 400, [{ x: 200, y: 0, width: 400, height: 300, side: "right" }, { x: 0, y: 0, width: 250, height: 380, side: "left" }]);
    expect(crowded.left + crowded.right).toBeCloseTo(300, 9);
    expect(freeArea({ left: 0, top: 0, right: 0, bottom: 0 }, 800, 600)).toBeUndefined();
    expect(freeArea({ left: 100, top: 60, right: 300, bottom: 0 }, 800, 600)).toEqual({ x0: -0.75, x1: 0.25, y0: -1, y1: 0.8 });
  });

  it("puts the middle of the framed box in the middle of the free area, all of it inside", () => {
    for (const aspect of [16 / 9, 1, 0.6, 2.6]) {
      for (const free of [
        { x0: -1, x1: 0.4, y0: -1, y1: 1 },
        { x0: -0.6, x1: 1, y0: -0.8, y1: 0.9 },
      ]) {
        for (const nodes of [[building], [], [buildings[0]![0]!, buildings[3]![8]!]]) {
          for (const azimuth of [0, 0.9, 3]) {
            const view: FrameView = { ...VIEW, aspect, azimuth, free };
            const pose = framePose(index, nodes, undefined, view);
            const box = boxOfNodes(index, nodes);
            expect(pose.target[1]).toBe(0);
            const expected = orbitPosition(pose.target, pose.distance, pose.polar, azimuth);
            pose.position.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 6));
            const cam = camera(pose.position, pose.target, view.fovY, view.aspect);
            const mid = project(cam.viewProjection, (box.minX + box.maxX) / 2, box.height / 2, (box.minZ + box.maxZ) / 2);
            expect(mid[0]).toBeCloseTo((free.x0 + free.x1) / 2, 4);
            expect(mid[1]).toBeCloseTo((free.y0 + free.y1) / 2, 4);
            for (const x of [box.minX, box.maxX]) {
              for (const z of [box.minZ, box.maxZ]) {
                for (const y of [0, box.height]) {
                  const p = project(cam.viewProjection, x, y, z);
                  expect(p[3]).toBeGreaterThan(0);
                  expect(p[0]).toBeGreaterThanOrEqual(free.x0 - 1e-6);
                  expect(p[0]).toBeLessThanOrEqual(free.x1 + 1e-6);
                  expect(p[1]).toBeGreaterThanOrEqual(free.y0 - 1e-6);
                  expect(p[1]).toBeLessThanOrEqual(free.y1 + 1e-6);
                }
              }
            }
          }
        }
      }
    }
  });

  it("frames as before when all of the screen is free, and as tightly", () => {
    const whole = { x0: -1, x1: 1, y0: -1, y1: 1 };
    for (const nodes of [[building], []]) {
      const plain = framePose(index, nodes, undefined, VIEW);
      const free = framePose(index, nodes, undefined, { ...VIEW, free: whole });
      expect(free.distance).toBeCloseTo(plain.distance, 3);
      free.target.forEach((v, i) => expect(v).toBeCloseTo(plain.target[i]!, 3));
    }
    // Less room, further back.
    const half = framePose(index, [building], undefined, { ...VIEW, free: { x0: -1, x1: 0, y0: -1, y1: 1 } });
    expect(half.distance).toBeGreaterThan(framePose(index, [building], undefined, VIEW).distance);
  });
});

describe("keeping the selection framed when the room of the city changes", () => {
  const { city, buildings } = gridCity();
  const index = buildCityIndex(city);
  const building = buildings[1]![7]!;

  it("frames a capped building with its spire", () => {
    const { city: grid, buildings: b } = gridCity();
    const tower = b[0]![8]!;
    grid.flags[tower] = Flag.Spire;
    const g = buildCityIndex(grid);
    expect(boxOfNodes(g, [tower]).height).toBeCloseTo(roofTop(grid, tower), 6);
    expect(boxOfNodes(g, [tower]).height).toBeGreaterThan(grid.height[tower]!);
    // A district keeps the height of its tallest body.
    expect(boxOfNodes(g, [grid.parent[tower]!]).height).toBe(45);
  });

  it("measures how much of a box on screen lies in the free area", () => {
    expect(shareInFree({ x0: -0.5, x1: 0, y0: -0.2, y1: 0.2 }, undefined)).toBe(1);
    expect(shareInFree({ x0: -0.5, x1: 0, y0: -0.2, y1: 0.2 }, { x0: -1, x1: -0.25, y0: -1, y1: 1 })).toBeCloseTo(0.5, 9);
    expect(shareInFree({ x0: 0.5, x1: 0.8, y0: -0.2, y1: 0.2 }, { x0: -1, x1: 0.2, y0: -1, y1: 1 })).toBe(0);
    expect(shareInFree(null, undefined)).toBe(0);
    // A box seen as a line or a point: in or out.
    expect(shareInFree({ x0: 0.1, x1: 0.1, y0: 0, y1: 0.3 }, { x0: -1, x1: 0.2, y0: -1, y1: 1 })).toBe(1);
    expect(shareInFree({ x0: 0.3, x1: 0.3, y0: 0, y1: 0.3 }, { x0: -1, x1: 0.2, y0: -1, y1: 1 })).toBe(0);
    expect(fitsFree({ x0: -0.3, x1: 0.3, y0: -0.3, y1: 0.3 }, { x0: -1, x1: 0, y0: -1, y1: 1 })).toBe(true);
    expect(fitsFree({ x0: -0.6, x1: 0.6, y0: -0.3, y1: 0.3 }, { x0: -1, x1: 0, y0: -1, y1: 1 })).toBe(false);
  });

  it("moves only what was framed and is covered now", () => {
    expect(needsReframe(1, 0)).toBe(true);
    expect(needsReframe(1, 0.5)).toBe(true);
    expect(needsReframe(FRAMED_SHARE, FRAMED_SHARE - 0.01)).toBe(true);
    // Still free: nothing moves.
    expect(needsReframe(1, FRAMED_SHARE)).toBe(false);
    expect(needsReframe(1, 1)).toBe(false);
    // Moved aside by the user before: it stays aside.
    expect(needsReframe(0.4, 0)).toBe(false);
  });

  it("finds the move of the orbit point that brings a box into the middle of the free area, distance and tilt kept", () => {
    const view: FrameView = { ...VIEW, azimuth: 0.7 };
    const pose = framePose(index, [building], undefined, view);
    const box = boxOfNodes(index, [building]);
    const centre: [number, number, number] = [(box.minX + box.maxX) / 2, box.height / 2, (box.minZ + box.maxZ) / 2];
    for (const free of [
      { x0: -1, x1: 0, y0: -1, y1: 1 },
      { x0: -0.2, x1: 1, y0: -1, y1: 0.4 },
    ]) {
      const cam = camera(pose.position, pose.target, view.fovY, view.aspect);
      const before = screenRectOfBox(box, cam.viewProjection)!;
      expect(shareInFree(before, undefined)).toBe(1);
      const fx = (free.x0 + free.x1) / 2;
      const fy = (free.y0 + free.y1) / 2;
      // The ray through the middle of the free area, as `unprojectRay` gives it.
      const near = project(cam.inverse, fx, fy, -1);
      const far = project(cam.inverse, fx, fy, 1);
      const d = [far[0]! - near[0]!, far[1]! - near[1]!, far[2]! - near[2]!];
      const l = Math.hypot(d[0]!, d[1]!, d[2]!);
      const shift = panToFree({ ox: near[0]!, oy: near[1]!, oz: near[2]!, dx: d[0]! / l, dy: d[1]! / l, dz: d[2]! / l }, centre)!;
      expect(shift).not.toBeNull();
      const eye: [number, number, number] = [pose.position[0] + shift[0], pose.position[1], pose.position[2] + shift[1]];
      const target: [number, number, number] = [pose.target[0] + shift[0], 0, pose.target[2] + shift[1]];
      const moved = camera(eye, target, view.fovY, view.aspect);
      const mid = project(moved.viewProjection, centre[0], centre[1], centre[2]);
      expect(mid[0]).toBeCloseTo(fx, 6);
      expect(mid[1]).toBeCloseTo(fy, 6);
      expect(shareInFree(screenRectOfBox(box, moved.viewProjection), free)).toBe(1);
    }
    // A ray that never meets the plane gives no move.
    expect(panToFree({ ox: 0, oy: 10, oz: 0, dx: 1, dy: 0, dz: 0 }, [0, 5, 0])).toBeNull();
    expect(panToFree({ ox: 0, oy: 10, oz: 0, dx: 0, dy: 1, dz: 0 }, [0, 5, 0])).toBeNull();
  });

  it("says that a box behind the eye has no rectangle on screen", () => {
    const cam = camera([0, 50, 0], [0, 0, -100]);
    expect(screenRectOfBox({ minX: -5, maxX: 5, minZ: 20, maxZ: 30, height: 10 }, cam.viewProjection)).toBeNull();
    expect(screenRectOfBox({ minX: -5, maxX: 5, minZ: -130, maxZ: -120, height: 10 }, cam.viewProjection)).not.toBeNull();
  });
});
