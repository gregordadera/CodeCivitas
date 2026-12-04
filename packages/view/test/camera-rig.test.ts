import { afterEach, expect, it, vi } from "vitest";
import { buildCityIndex } from "../src/render/city-index.js";
import { buildCollisionGrid } from "../src/render/collision.js";
import type { CameraPose } from "../src/render/framing.js";
import { CameraRig } from "../src/render/three/camera-rig.js";
import { gridCity } from "./helpers.js";

afterEach(() => vi.unstubAllGlobals());

function streetRig(): CameraRig {
  vi.stubGlobal("DOMRect", class { x = 0; y = 0; width = 0; height = 0; });
  const canvas = Object.assign(new EventTarget(), {
    style: {},
    ownerDocument: new EventTarget(),
    setAttribute() {},
    removeAttribute() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  }) as unknown as HTMLCanvasElement;
  const rig = new CameraRig(canvas, { invalidate() {}, surfaceDistance: () => null });
  const { city } = gridCity(); // One building spans x 39..45 and z 39..45.
  rig.setWorld(0, 0, 180, 180, buildCollisionGrid(buildCityIndex(city)));
  return rig;
}

it("keeps the ground view when flying to another building from the tree", async () => {
  const rig = streetRig();
  try {
    rig.setNavigation(60, false);
    rig.jump([17, 1.5, 15], [20, 0, 16]);
    const before = rig.pose();
    const flight = rig.flyKeepingView(44, 43, true);
    for (let frame = 0; frame < 180; frame++) rig.update(1 / 60);
    await flight;
    const [eye, aim] = rig.pose();
    expect(aim[0]).toBeCloseTo(44);
    expect(aim[2]).toBeCloseTo(43);
    expect(eye[1]).toBeCloseTo(before[0][1]);
    for (const axis of [0, 1, 2] as const) {
      expect(aim[axis] - eye[axis]).toBeCloseTo(before[1][axis] - before[0][axis]);
    }
    expect(rig.camera.fov).toBe(60);
  } finally {
    rig.dispose();
  }
});

it("walks through both facades and can stop inside a building at street level", () => {
  const rig = streetRig();
  try {
    rig.jump([37, 1.5, 42], [57, 0, 42]);
    const forward = { forward: 1, right: 0, turn: 0, fast: false };

    rig.drive(forward);
    for (let frame = 0; frame < 180 && rig.pose()[0][0] < 41; frame++) rig.update(1 / 60);
    rig.drive(null);
    for (let frame = 0; frame < 60; frame++) rig.update(1 / 60);
    const [inside] = rig.pose();
    expect(inside[0]).toBeGreaterThan(39);
    expect(inside[0]).toBeLessThan(45);
    expect(inside[1]).toBeCloseTo(1.5);
    expect(inside[2]).toBeCloseTo(42);

    rig.drive(forward);
    for (let frame = 0; frame < 180; frame++) rig.update(1 / 60);
    const [outside, target] = rig.pose();
    expect(outside[0]).toBeGreaterThan(45);
    expect(outside[1]).toBeCloseTo(1.5);
    expect(outside[2]).toBeCloseTo(42);
    expect(target[0] - outside[0]).toBeCloseTo(20);
  } finally {
    rig.dispose();
  }
});

// --- flights along a path -------------------------------------------------------------------------------------

/** A pose that looks at a ground point from the south-east, as a framing would give it. */
function poseAt(x: number, z: number, distance: number, polar = 0.9, azimuth = 0.6): CameraPose {
  const s = Math.sin(polar) * distance;
  return { target: [x, 0, z], position: [x + s * Math.sin(azimuth), Math.cos(polar) * distance, z + s * Math.cos(azimuth)], distance, polar, azimuth };
}

const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

it("flies from one view to another as one line: from rest, without a jump, to rest, in the time it is given", async () => {
  const rig = streetRig();
  try {
    const from = poseAt(30, 30, 300, 0.7);
    const to = poseAt(150, 140, 40, 1.0, 2.2);
    rig.jump(from.position, from.target);
    rig.update(1 / 60);
    let arrived = false;
    const flight = rig.fly(to, true, 2).then(() => (arrived = true));
    const eyes = [rig.pose()[0]];
    let frames = 0;
    while (!arrived && frames < 400) {
      rig.update(1 / 60);
      eyes.push(rig.pose()[0]);
      frames++;
      await Promise.resolve();
    }
    await flight;
    // Two seconds at sixty frames a second.
    expect(frames).toBeGreaterThanOrEqual(119);
    expect(frames).toBeLessThanOrEqual(122);
    const steps = eyes.slice(1).map((e, k) => dist(eyes[k]!, e));
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    expect(Math.max(...steps)).toBeLessThan(mean * 6);
    expect(steps[0]!).toBeLessThan(mean * 0.05);
    expect(steps[steps.length - 2]!).toBeLessThan(mean * 0.05);
    const [eye, aim] = rig.pose();
    expect(dist(aim, to.target)).toBeLessThan(1e-6);
    expect(dist(eye, to.position)).toBeLessThan(1e-3);
    expect(rig.flying).toBe(false);
    // The camera stands: the next frame moves nothing.
    expect(rig.update(1 / 60)).toBe(false);
  } finally {
    rig.dispose();
  }
});

it("leaves a slow turn without a halt: the flight begins with the speed the camera had", async () => {
  const rig = streetRig();
  try {
    const from = poseAt(60, 60, 200);
    rig.jump(from.position, from.target);
    rig.update(1 / 60);
    const turning = rig.orbit(20);
    // The turn itself comes in softly: its first frame is far slower than its full speed.
    const azimuthOf = () => {
      const [eye, aim] = rig.pose();
      return Math.atan2(eye[0] - aim[0], eye[2] - aim[2]);
    };
    let before = azimuthOf();
    rig.update(1 / 60);
    const firstTurn = Math.abs(azimuthOf() - before);
    for (let k = 0; k < 240; k++) rig.update(1 / 60);
    before = azimuthOf();
    rig.update(1 / 60);
    const fullTurn = Math.abs(azimuthOf() - before);
    expect(fullTurn).toBeCloseTo((2 * Math.PI) / 20 / 60, 5);
    expect(firstTurn).toBeLessThan(fullTurn * 0.01);

    // A flight straight north of here, with the same compass direction at its end: every bit of turning in its first
    // frame is the turn it took over.
    before = azimuthOf();
    const flight = rig.fly(poseAt(60, -40, 200, 0.9, before), true, 2);
    expect(await turning).toBe("superseded");
    rig.update(1 / 60);
    const kept = Math.abs(azimuthOf() - before);
    expect(kept).toBeGreaterThan(fullTurn * 0.85);
    expect(kept).toBeLessThan(fullTurn * 1.15);
    for (let k = 0; k < 130; k++) rig.update(1 / 60);
    await flight;
    expect(azimuthOf()).toBeCloseTo(before, 6);
  } finally {
    rig.dispose();
  }
});

it("stops a flight where it is when the user takes over, and says who ended it", async () => {
  const rig = streetRig();
  try {
    const from = poseAt(30, 30, 300, 0.7);
    rig.jump(from.position, from.target);
    rig.update(1 / 60);
    const ended = rig.fly(poseAt(150, 140, 40), true, 2).then(
      () => "arrived",
      (error: { reason?: string }) => error.reason,
    );
    for (let k = 0; k < 40; k++) rig.update(1 / 60);
    const [eye] = rig.pose();
    rig.interrupt("user");
    expect(await ended).toBe("user");
    expect(rig.flying).toBe(false);
    // Nothing glides on: the view is the one the flight had reached.
    rig.update(1 / 60);
    expect(dist(rig.pose()[0], eye)).toBeLessThan(1e-6);
  } finally {
    rig.dispose();
  }
});

it("takes a second flight from where the first one is, without a jump", async () => {
  const rig = streetRig();
  try {
    const from = poseAt(30, 30, 300, 0.7);
    rig.jump(from.position, from.target);
    rig.update(1 / 60);
    const first = rig.fly(poseAt(150, 140, 40), true, 2).catch((error: { reason?: string }) => error.reason);
    const eyes: (readonly number[])[] = [];
    for (let k = 0; k < 50; k++) {
      rig.update(1 / 60);
      eyes.push(rig.pose()[0]);
    }
    const second = rig.fly(poseAt(20, 160, 80), true, 2);
    expect(await first).toBe("superseded");
    for (let k = 0; k < 125; k++) {
      rig.update(1 / 60);
      eyes.push(rig.pose()[0]);
    }
    await second;
    const steps = eyes.slice(1).map((e, k) => dist(eyes[k]!, e));
    // The step into the second flight is like the step before it: the camera goes on at the speed it had.
    expect(steps[49]!).toBeGreaterThan(steps[48]! * 0.7);
    expect(steps[49]!).toBeLessThan(steps[48]! * 1.3);
  } finally {
    rig.dispose();
  }
});

it("ends a flight where the camera is put: a pose set directly is not flown away from", async () => {
  const rig = streetRig();
  try {
    const from = poseAt(30, 30, 300, 0.7);
    rig.jump(from.position, from.target);
    rig.update(1 / 60);
    const flight = rig.fly(poseAt(150, 140, 40), true, 2);
    for (let k = 0; k < 30; k++) rig.update(1 / 60);
    const put = poseAt(60, 50, 120, 0.6);
    rig.jump(put.position, put.target);
    for (let k = 0; k < 30; k++) rig.update(1 / 60);
    const [eye, target] = rig.pose();
    expect(dist(eye, put.position)).toBeLessThan(0.01);
    expect(dist(target, put.target)).toBeLessThan(0.01);
    // The flight is over, as one that reached its place.
    await flight;
    expect(rig.flying).toBe(false);
  } finally {
    rig.dispose();
  }
});
