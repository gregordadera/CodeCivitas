import { describe, expect, it } from "vitest";
import {
  Drive,
  DRIVE_CRUISE_MIN,
  DRIVE_FAST,
  DRIVE_SPEED,
  DRIVE_TILT,
  DRIVE_TURN,
  driveInput,
  groundOffset,
  isDriveKey,
  isViewKey,
} from "../src/render/drive.js";

describe("driveInput", () => {
  it("maps W A S D, arrows and Q/E by key position", () => {
    expect(isDriveKey("KeyW")).toBe(true);
    expect(isDriveKey("ArrowLeft")).toBe(true);
    expect(isDriveKey("KeyF")).toBe(false);
    expect(driveInput(["KeyW"], false)).toEqual({ forward: 1, right: 0, turn: 0, tilt: 0, fast: false });
    expect(driveInput(["ArrowLeft", "KeyE"], true)).toEqual({ forward: 0, right: -1, turn: 1, tilt: 0, fast: true });
  });

  it("maps PageUp and PageDown to tilting: up towards the horizon, down towards the ground", () => {
    expect(isDriveKey("PageUp")).toBe(true);
    expect(isDriveKey("PageDown")).toBe(true);
    expect(driveInput(["PageUp"], false)).toEqual({ forward: 0, right: 0, turn: 0, tilt: 1, fast: false });
    expect(driveInput(["PageDown", "KeyW"], true)).toEqual({ forward: 1, right: 0, turn: 0, tilt: -1, fast: true });
    expect(driveInput(["PageUp", "PageDown"], false)).toMatchObject({ tilt: 0 });
  });

  it("knows the keys that turn or tilt the view, which the map from above ignores", () => {
    for (const code of ["KeyQ", "KeyE", "PageUp", "PageDown"]) expect(isViewKey(code)).toBe(true);
    for (const code of ["KeyW", "ArrowLeft", "KeyF", "Home"]) expect(isViewKey(code)).toBe(false);
  });

  it("returns null without a driving key, cancels opposite keys and does not add W and ArrowUp", () => {
    expect(driveInput([], false)).toBeNull();
    expect(driveInput(["KeyF"], false)).toBeNull();
    expect(driveInput(["KeyW", "KeyS"], false)).toMatchObject({ forward: 0 });
    expect(driveInput(["KeyW", "ArrowUp"], false)).toMatchObject({ forward: 1 });
  });
});

describe("Drive", () => {
  const run = (drive: Drive, seconds: number, distance: number) => {
    let forward = 0;
    let right = 0;
    let turn = 0;
    for (let t = 0; t < seconds; t += 1 / 60) {
      const step = drive.step(1 / 60, distance);
      if (!step) break;
      forward += step.forward;
      right += step.right;
      turn += step.turn;
    }
    return { forward, right, turn };
  };

  it("stands still without input", () => {
    const drive = new Drive();
    expect(drive.active).toBe(false);
    expect(drive.step(1 / 60, 100)).toBeNull();
  });

  it("reaches cruising speed after a precise start and acceleration", () => {
    const drive = new Drive();
    drive.set(driveInput(["KeyW"], false));
    expect(drive.step(0.016, 100)!.forward / 0.016).toBeLessThan(100 * DRIVE_SPEED * 0.2);
    run(drive, 1.4, 100);
    const step = drive.step(0.1, 100)!;
    expect(step.forward / 0.1).toBeCloseTo(100 * DRIVE_SPEED, 0);
    expect(step.right).toBeCloseTo(0);
  });

  it("is faster far away and with Shift", () => {
    const near = new Drive();
    const far = new Drive();
    const fast = new Drive();
    near.set(driveInput(["KeyW"], false));
    far.set(driveInput(["KeyW"], false));
    fast.set(driveInput(["KeyW"], true));
    const a = run(near, 1, 50).forward;
    const b = run(far, 1, 500).forward;
    const c = run(fast, 1, 50).forward;
    expect(b / a).toBeCloseTo(10, 0);
    expect(c / a).toBeCloseTo(DRIVE_FAST, 0);
  });

  it("keeps a tap precise near the ground but reaches a separate useful cruising speed", () => {
    const distance = (seconds: number) => {
      const drive = new Drive();
      drive.set(driveInput(["KeyW"], false));
      return run(drive, seconds, 0.5).forward;
    };
    expect(distance(0.1)).toBeLessThan(0.04);
    expect(distance(1)).toBeGreaterThan(2);
    expect(distance(3)).toBeGreaterThan(DRIVE_CRUISE_MIN * 2);
  });

  it("is not faster diagonally", () => {
    const straight = new Drive();
    const diagonal = new Drive();
    straight.set(driveInput(["KeyW"], false));
    diagonal.set(driveInput(["KeyW", "KeyD"], false));
    const s = run(straight, 1, 100);
    const d = run(diagonal, 1, 100);
    expect(Math.hypot(d.forward, d.right)).toBeCloseTo(s.forward, 1);
  });

  it("glides out after release and then stops by itself", () => {
    const drive = new Drive();
    drive.set(driveInput(["KeyW"], false));
    run(drive, 0.5, 100);
    drive.set(null);
    expect(drive.active).toBe(true);
    const glide = run(drive, 2, 100).forward;
    expect(glide).toBeGreaterThan(0);
    expect(glide).toBeLessThan(100 * DRIVE_SPEED * 0.2);
    expect(drive.active).toBe(false);
    expect(drive.step(1 / 60, 100)).toBeNull();
  });

  it("brakes quickly and starts a controlled direction change from the precise speed", () => {
    const drive = new Drive();
    drive.set(driveInput(["KeyW"], false));
    run(drive, 2, 6);
    drive.set(null);
    const braking = run(drive, 0.35, 6).forward;
    expect(braking).toBeGreaterThan(0);
    expect(drive.active).toBe(false);

    drive.set(driveInput(["KeyW"], false));
    run(drive, 2, 6);
    drive.set(driveInput(["KeyS"], false));
    const stopping = run(drive, 0.5, 6).forward;
    expect(Math.abs(stopping)).toBeLessThan(0.1);
    const reverse = run(drive, 0.5, 6).forward;
    expect(reverse).toBeLessThan(-1);
  });

  it("covers the same distance at common frame rates", () => {
    const distance = (fps: number) => {
      const drive = new Drive();
      drive.set(driveInput(["KeyW"], false));
      let total = 0;
      for (let i = 0; i < fps * 3; i++) total += drive.step(1 / fps, 6)!.forward;
      return total;
    };
    const at60 = distance(60);
    expect(Math.abs(distance(30) - at60) / at60).toBeLessThan(0.01);
    expect(Math.abs(distance(144) - at60) / at60).toBeLessThan(0.01);
  });

  it("turns with Q and E", () => {
    const drive = new Drive();
    drive.set(driveInput(["KeyE"], false));
    expect(run(drive, 1, 100).turn).toBeGreaterThan(DRIVE_TURN * 0.8);
    drive.stop();
    drive.set(driveInput(["KeyQ"], false));
    expect(run(drive, 1, 100).turn).toBeLessThan(-DRIVE_TURN * 0.8);
  });

  it("tilts with PageUp and PageDown, faster with Shift, and glides out", () => {
    const tilt = (drive: Drive, seconds: number) => {
      let sum = 0;
      for (let t = 0; t < seconds; t += 1 / 60) sum += drive.step(1 / 60, 100)?.tilt ?? 0;
      return sum;
    };
    const up = new Drive();
    up.set(driveInput(["PageUp"], false));
    const a = tilt(up, 1);
    expect(a).toBeGreaterThan(DRIVE_TILT * 0.8);
    expect(a).toBeLessThanOrEqual(DRIVE_TILT);
    // Tilting alone moves nothing over the ground.
    expect(run(up, 0.5, 100)).toMatchObject({ forward: 0, right: 0, turn: 0 });
    up.set(null);
    expect(up.active).toBe(true);
    expect(tilt(up, 2)).toBeGreaterThan(0);
    expect(up.active).toBe(false);

    const down = new Drive();
    down.set(driveInput(["PageDown"], true));
    expect(tilt(down, 1)).toBeLessThan(-DRIVE_TILT * 1.6);
  });

  it("stop ends at once", () => {
    const drive = new Drive();
    drive.set(driveInput(["KeyW"], false));
    run(drive, 0.2, 100);
    drive.stop();
    expect(drive.active).toBe(false);
  });
});

describe("groundOffset", () => {
  it("moves along the view direction of the azimuth", () => {
    // Azimuth 0: the eye is on +z of the target and looks towards -z; right is +x.
    const [fx, fz] = groundOffset({ forward: 1, right: 0, turn: 0 }, 0);
    expect(fx).toBeCloseTo(0);
    expect(fz).toBeCloseTo(-1);
    const [rx, rz] = groundOffset({ forward: 0, right: 1, turn: 0 }, 0);
    expect(rx).toBeCloseTo(1);
    expect(rz).toBeCloseTo(0);
    // A quarter turn: the eye on +x looks towards -x.
    const [qx, qz] = groundOffset({ forward: 1, right: 0, turn: 0 }, Math.PI / 2);
    expect(qx).toBeCloseTo(-1);
    expect(qz).toBeCloseTo(0);
  });
});
