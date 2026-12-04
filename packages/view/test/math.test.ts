import { describe, expect, it } from "vitest";
import {
  boxInFrustum,
  distanceToBox,
  frustumPlanes,
  invert,
  multiply,
  orbitPosition,
  project,
  rayBox,
  unprojectRay,
} from "../src/render/math.js";
import { camera } from "./helpers.js";

describe("math", () => {
  it("inverts matrices", () => {
    const { viewProjection, inverse } = camera([30, 40, 50], [0, 0, 0]);
    const identity = multiply(viewProjection, inverse);
    for (let i = 0; i < 16; i++) expect(identity[i]).toBeCloseTo(i % 5 === 0 ? 1 : 0, 9);
    expect(invert(invert(viewProjection))[14]).toBeCloseTo(viewProjection[14]!, 6);
  });

  it("projects the look-at target to the centre of the screen", () => {
    const { viewProjection } = camera([30, 40, 50], [5, 0, -7]);
    const p = project(viewProjection, 5, 0, -7);
    expect(p[0]).toBeCloseTo(0, 9);
    expect(p[1]).toBeCloseTo(0, 9);
    expect(p[3]).toBeGreaterThan(0);
  });

  it("unprojects a screen point to a ray through the projected world point", () => {
    const cam = camera([30, 40, 50], [5, 0, -7]);
    const p = project(cam.viewProjection, 12, 3, -20);
    const ray = unprojectRay(cam.inverse, p[0]!, p[1]!);
    // The world point lies on the ray: the cross product of (point - origin) and the direction vanishes.
    const v = [12 - ray.ox, 3 - ray.oy, -20 - ray.oz] as const;
    const cross = [v[1] * ray.dz - v[2] * ray.dy, v[2] * ray.dx - v[0] * ray.dz, v[0] * ray.dy - v[1] * ray.dx];
    expect(Math.hypot(...cross)).toBeLessThan(1e-6);
    expect(Math.hypot(ray.dx, ray.dy, ray.dz)).toBeCloseTo(1, 9);
  });

  it("intersects rays with boxes", () => {
    const down = { ox: 5, oy: 100, oz: 5, dx: 0, dy: -1, dz: 0 };
    expect(rayBox(down, 0, 0, 0, 10, 20, 10)).toBeCloseTo(80, 9);
    expect(rayBox(down, 20, 0, 0, 30, 20, 10)).toBe(-1);
    expect(rayBox({ ...down, oy: 10 }, 0, 0, 0, 10, 20, 10)).toBe(0); // origin inside
    expect(rayBox({ ...down, dy: 1 }, 0, 0, 0, 10, 20, 10)).toBe(-1); // pointing away
  });

  it("culls boxes outside the frustum", () => {
    const planes = frustumPlanes(camera([0, 50, 100], [0, 0, 0]).viewProjection);
    expect(boxInFrustum(planes, -5, -5, 5, 5, 10)).toBe(true);
    expect(boxInFrustum(planes, -5, 300, 5, 310, 10)).toBe(false); // behind the camera
    expect(boxInFrustum(planes, 4000, -5, 4010, 5, 10)).toBe(false); // far to the right
  });

  it("measures the distance to a box and places the orbit camera", () => {
    expect(distanceToBox(5, 5, 5, 0, 0, 10, 10, 10)).toBe(0);
    expect(distanceToBox(13, 14, 5, 0, 0, 10, 10, 10)).toBeCloseTo(5, 9);
    const p = orbitPosition([10, 0, 20], 100, Math.PI / 2, 0);
    expect(p[0]).toBeCloseTo(10, 9);
    expect(p[1]).toBeCloseTo(0, 9);
    expect(p[2]).toBeCloseTo(120, 9); // azimuth 0: south of the target
  });
});
