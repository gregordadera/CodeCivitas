import { describe, expect, it } from "vitest";
import { groundOutline, insideOutline } from "../src/render/ground-view.js";
import { lensProjection, mapHalfExtent } from "../src/render/map-view.js";
import { invert, lookAt, multiply, orbitPosition, type Vec3 } from "../src/render/math.js";
import { camera } from "./helpers.js";

const FOV = 45;
const ASPECT = 16 / 9;

function points(outline: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < outline.length; i += 2) out.push([outline[i]!, outline[i + 1]!]);
  return out;
}

describe("field of view on the ground", () => {
  it("is the rectangle under the screen when the camera looks straight down", () => {
    const view = camera([100, 300, 50], [100, 0, 50], FOV, ASPECT);
    const p = points(groundOutline(view.inverse, 1e5));
    const [halfX, halfZ] = mapHalfExtent(300, FOV, ASPECT);
    expect(p).toHaveLength(4);
    // Bottom left, bottom right, top right, top left; north (-z) is up.
    const want = [[100 - halfX, 50 + halfZ], [100 + halfX, 50 + halfZ], [100 + halfX, 50 - halfZ], [100 - halfX, 50 - halfZ]];
    p.forEach(([x, z], i) => {
      expect(x).toBeCloseTo(want[i]![0]!, 4);
      expect(z).toBeCloseTo(want[i]![1]!, 4);
    });
  });

  it("is the same rectangle on the map from above (orthographic)", () => {
    const eye: Vec3 = [100, 300, 50];
    const inverse = invert(multiply(lensProjection(FOV, ASPECT, 1, 5000, 0, 300), lookAt(eye, [100, 0, 50])));
    const p = points(groundOutline(inverse, 1e5));
    const [halfX, halfZ] = mapHalfExtent(300, FOV, ASPECT);
    expect(p).toHaveLength(4);
    expect(p[0]![0]).toBeCloseTo(100 - halfX, 6);
    expect(p[0]![1]).toBeCloseTo(50 + halfZ, 6);
    expect(p[2]![0]).toBeCloseTo(100 + halfX, 6);
    expect(p[2]![1]).toBeCloseTo(50 - halfZ, 6);
  });

  it("is a trapezoid for a tilted view: narrow in front, wide in the distance", () => {
    const target: Vec3 = [0, 0, 0];
    const view = camera(orbitPosition(target, 300, 0.7, 0), target, FOV, ASPECT);
    const outline = groundOutline(view.inverse, 1e5);
    const p = points(outline);
    expect(p).toHaveLength(4);
    const near = Math.abs(p[1]![0] - p[0]![0]);
    const far = Math.abs(p[2]![0] - p[3]![0]);
    expect(far).toBeGreaterThan(near * 1.5);
    // The camera stands south of its target: the near edge is south (larger z).
    expect(p[0]![1]).toBeGreaterThan(p[3]![1]);
    expect(p[0]![1]).toBeCloseTo(p[1]![1], 6);
    // The ground point in the centre of the screen lies inside, a point behind the camera does not.
    expect(insideOutline(outline, 0, 0)).toBe(true);
    expect(insideOutline(outline, 0, 400)).toBe(false);
  });

  it("follows the compass direction of the camera", () => {
    const target: Vec3 = [50, 0, 50];
    const view = camera(orbitPosition(target, 200, 0.6, Math.PI / 2), target, FOV, ASPECT);
    const outline = groundOutline(view.inverse, 1e5);
    // The camera stands east of the target and looks west: the view reaches further to the west.
    const xs = points(outline).map((q) => q[0]);
    expect(50 - Math.min(...xs)).toBeGreaterThan(Math.max(...xs) - 50);
    expect(insideOutline(outline, 50, 50)).toBe(true);
  });

  it("ends at the reach when the view goes to the horizon", () => {
    const target: Vec3 = [0, 0, 0];
    const eye = orbitPosition(target, 200, 1.44, 0); // almost level: the top of the screen shows sky
    const view = camera(eye, target, FOV, ASPECT);
    const reach = 3000;
    const outline = groundOutline(view.inverse, reach);
    const p = points(outline);
    expect(p.length).toBeGreaterThan(4);
    let furthest = 0;
    for (const [x, z] of p) {
      expect(Number.isFinite(x) && Number.isFinite(z)).toBe(true);
      const d = Math.hypot(x - eye[0], z - eye[2]);
      expect(d).toBeLessThanOrEqual(reach * 1.001);
      furthest = Math.max(furthest, d);
    }
    // The far side is an arc at the reach, not a straight cut far in front of it.
    expect(furthest).toBeGreaterThan(reach * 0.995);
    const far = p.filter(([x, z]) => Math.hypot(x - eye[0], z - eye[2]) > reach * 0.99);
    expect(far.length).toBeGreaterThanOrEqual(4);
    // What lies ahead is inside, what lies behind the camera or beyond the reach is not.
    expect(insideOutline(outline, 0, 0)).toBe(true);
    expect(insideOutline(outline, 0, -2000)).toBe(true);
    expect(insideOutline(outline, 0, eye[2] + 50)).toBe(false);
    expect(insideOutline(outline, 0, -4000)).toBe(false);
    // The near edge is the bottom of the screen, a few metres in front of the camera.
    expect(p[0]![1]).toBeLessThan(eye[2]);
    expect(p[0]![1]).toBeCloseTo(p[1]![1], 6);
  });

  it("cuts a far corner of a steep view at the reach as well", () => {
    const target: Vec3 = [0, 0, 0];
    const view = camera(orbitPosition(target, 300, 0.7, 0), target, FOV, ASPECT);
    const all = points(groundOutline(view.inverse, 1e5));
    const furthest = Math.max(...all.map(([x, z]) => Math.hypot(x - view.eye[0], z - view.eye[2])));
    const reach = furthest * 0.8; // between the far corners and the far edge's middle
    const cut = points(groundOutline(view.inverse, reach));
    expect(cut.length).toBeGreaterThan(4);
    // The reach counts from the near plane, half a metre in front of the eye.
    for (const [x, z] of cut) expect(Math.hypot(x - view.eye[0], z - view.eye[2])).toBeLessThanOrEqual(reach + 1);
  });

  it("is empty when the view sees no ground", () => {
    const view = camera([0, 10, 0], [0, 200, -100], FOV, ASPECT); // looking up
    expect(groundOutline(view.inverse, 1e4)).toEqual([]);
  });
});
