import { describe, expect, it } from "vitest";
import { lookAt, multiply, perspective, project, type Vec3 } from "../src/render/math.js";
import {
  chosenTilt,
  DEFAULT_TILT,
  eyeHeight,
  GROUND_LIFT,
  GROUND_MAX_TILT,
  groundReach,
  groundShare,
  MAX_TILT,
  maxTilt,
  MIN_EYE_HEIGHT,
  MIN_TILT,
  orbitFrom,
  screenRay,
  TILT_FAR,
  TILT_NEAR,
  tiltAt,
  tiltAtHeight,
  viewTangents,
  zoomStep,
} from "../src/render/tilt.js";

const deg = (radians: number) => (radians * 180) / Math.PI;
const HORIZON = Math.PI / 2;
/** Distances from far above the land down to the closest zoom. */
const DISTANCES = [4000, 800, 200, 100, 80, 70, 60, 50, 40, 30, 25, 20, 16, 14, 12, 10, 8, 6, 4];
/** Chosen tilts from straight down to as flat as it gets. */
const CHOICES = [MIN_TILT, 0.3, 0.5, DEFAULT_TILT, 0.9, 1.15, MAX_TILT];

describe("tilt by distance", () => {
  it("adds nothing far from the ground and everything at street level, softly in between", () => {
    expect(groundShare(TILT_FAR)).toBe(0);
    expect(groundShare(4000)).toBe(0);
    expect(groundShare(Infinity)).toBe(0);
    expect(groundShare(TILT_NEAR)).toBe(1);
    expect(groundShare(4)).toBe(1);
    // No kink at either end: just inside the range the share has hardly moved.
    expect(groundShare(TILT_FAR * 0.98)).toBeLessThan(0.001);
    expect(groundShare(TILT_NEAR * 1.02)).toBeGreaterThan(0.999);
    for (let i = 1; i < DISTANCES.length; i++) expect(groundShare(DISTANCES[i]!)).toBeGreaterThanOrEqual(groundShare(DISTANCES[i - 1]!));
  });

  it("leaves the overview as it is and reaches about 78° at street level", () => {
    expect(tiltAt(DEFAULT_TILT, 1200)).toBe(DEFAULT_TILT);
    expect(tiltAt(DEFAULT_TILT, TILT_FAR)).toBe(DEFAULT_TILT);
    expect(deg(tiltAt(DEFAULT_TILT, TILT_NEAR))).toBeGreaterThan(75);
    expect(deg(tiltAt(DEFAULT_TILT, TILT_NEAR))).toBeLessThan(80);
    // The automatic begins about 60 m above the ground and is done at eye level in a street.
    expect(eyeHeight(DEFAULT_TILT, TILT_FAR)).toBeGreaterThan(55);
    expect(eyeHeight(DEFAULT_TILT, TILT_FAR)).toBeLessThan(65);
    expect(eyeHeight(DEFAULT_TILT, TILT_NEAR)).toBeGreaterThan(2);
    expect(eyeHeight(DEFAULT_TILT, TILT_NEAR)).toBeLessThan(4);
  });

  it("turns flatter towards the ground and never steeper, whatever was chosen", () => {
    for (const chosen of CHOICES) {
      for (let i = 1; i < DISTANCES.length; i++) {
        const far = DISTANCES[i - 1]!;
        const near = DISTANCES[i]!;
        // Close to the orbit point the eye would sink below eye level: there the limit takes over.
        if (near * Math.cos(tiltAt(chosen, far)) <= MIN_EYE_HEIGHT + 1e-9) continue;
        expect(tiltAt(chosen, near)).toBeGreaterThanOrEqual(Math.min(tiltAt(chosen, far), maxTilt(near)) - 1e-12);
      }
    }
  });

  it("never reaches the horizon and never puts the eye below eye level", () => {
    for (const distance of DISTANCES) {
      expect(maxTilt(distance)).toBeLessThan(HORIZON);
      expect(maxTilt(distance)).toBeLessThanOrEqual(GROUND_MAX_TILT);
      expect(maxTilt(distance)).toBeGreaterThanOrEqual(MIN_TILT);
      for (const chosen of [...CHOICES, 5, -5]) {
        const tilt = tiltAt(chosen, distance);
        expect(tilt).toBeGreaterThanOrEqual(MIN_TILT);
        expect(tilt).toBeLessThanOrEqual(maxTilt(distance));
        expect(tilt).toBeLessThan(HORIZON);
        expect(distance * Math.cos(tilt)).toBeGreaterThanOrEqual(MIN_EYE_HEIGHT - 1e-9);
      }
    }
  });

  it("keeps the old limit far from the ground and allows a little more close to it", () => {
    expect(maxTilt(4000)).toBe(MAX_TILT);
    expect(maxTilt(TILT_FAR)).toBe(MAX_TILT);
    expect(maxTilt(30)).toBeGreaterThan(MAX_TILT);
    expect(deg(maxTilt(30))).toBeLessThan(86);
    // Four metres from the orbit point a flat view would put the eye into the ground.
    expect(maxTilt(4)).toBeCloseTo(Math.acos(MIN_EYE_HEIGHT / 4), 12);
  });
});

describe("tilt by height", () => {
  const HEIGHTS = [400, 120, 61, 50, 40, 30, 20, 12, 8, 5, 3, 2, 1.6];

  it("is the tilt of the distance at which the eye has that height", () => {
    for (const chosen of [0.3, DEFAULT_TILT, 0.9]) {
      for (const distance of [300, 80, 60, 40, 25, 16]) {
        const height = eyeHeight(chosen, distance);
        // At eye level the limit holds the eye, and many distances share that height.
        if (height <= MIN_EYE_HEIGHT + 1e-6) continue;
        expect(tiltAtHeight(chosen, height)).toBeCloseTo(tiltAt(chosen, distance), 6);
      }
    }
  });

  it("is monotone: the lower the eye, the flatter the view", () => {
    for (const chosen of CHOICES) {
      for (let i = 1; i < HEIGHTS.length; i++) {
        expect(tiltAtHeight(chosen, HEIGHTS[i]!)).toBeGreaterThanOrEqual(tiltAtHeight(chosen, HEIGHTS[i - 1]!) - 1e-9);
      }
    }
  });

  it("keeps its limits at every height", () => {
    for (const chosen of [...CHOICES, 5, -5]) {
      for (const height of [...HEIGHTS, MIN_EYE_HEIGHT, 0.5, 0]) {
        const tilt = tiltAtHeight(chosen, height);
        expect(tilt).toBeGreaterThanOrEqual(MIN_TILT);
        expect(tilt).toBeLessThanOrEqual(GROUND_MAX_TILT);
        expect(tilt).toBeLessThan(HORIZON);
      }
    }
  });

  it("starts at 60 m and is at street level at 3 m, for the tilt of the overview", () => {
    expect(tiltAtHeight(DEFAULT_TILT, 200)).toBe(DEFAULT_TILT);
    expect(tiltAtHeight(DEFAULT_TILT, 62)).toBe(DEFAULT_TILT);
    expect(deg(tiltAtHeight(DEFAULT_TILT, 30))).toBeGreaterThan(45);
    expect(deg(tiltAtHeight(DEFAULT_TILT, 30))).toBeLessThan(60);
    expect(deg(tiltAtHeight(DEFAULT_TILT, 3))).toBeGreaterThan(75);
    expect(deg(tiltAtHeight(DEFAULT_TILT, 3))).toBeLessThan(80);
  });

  it("looks ahead at eye level and below, never down at the feet", () => {
    for (const height of [MIN_EYE_HEIGHT, 1, 0]) {
      // The overview tilt plus all the ground adds: where that view meets eye level.
      expect(tiltAtHeight(DEFAULT_TILT, height)).toBeCloseTo(DEFAULT_TILT + GROUND_LIFT, 4);
      // A view that was chosen flat ends at the flattest view there is at eye level.
      expect(deg(tiltAtHeight(1.3, height))).toBeGreaterThan(85);
      expect(tiltAtHeight(1.3, height)).toBeLessThanOrEqual(GROUND_MAX_TILT);
    }
  });

  it("falls with the distance, so every height has one tilt", () => {
    for (const chosen of CHOICES) {
      let last = Infinity;
      for (let distance = 400; distance >= 4; distance *= 0.97) {
        const height = eyeHeight(chosen, distance);
        expect(height).toBeLessThanOrEqual(last + 1e-9);
        last = height;
      }
    }
  });
});

describe("a tilt the user chose", () => {
  it("is read back from the view, so nothing moves when the user lets go", () => {
    for (const distance of [900, 80, 45, 22, 14, 9]) {
      for (const tilt of [0.2, 0.6, 1.0, 1.3]) {
        if (tilt > maxTilt(distance)) continue;
        expect(tiltAt(chosenTilt(tilt, distance), distance)).toBeCloseTo(tilt, 12);
      }
    }
  });

  it("holds as an offset: the same step flatter or steeper at every distance", () => {
    // The user tilts 0.2 flatter than the automatic at 40 m.
    const tilted = tiltAt(DEFAULT_TILT, 40) + 0.2;
    const chosen = chosenTilt(tilted, 40);
    expect(chosen).toBeCloseTo(DEFAULT_TILT + 0.2, 12);
    expect(tiltAt(chosen, 1000)).toBeCloseTo(DEFAULT_TILT + 0.2, 12);
    expect(tiltAt(chosen, 40)).toBeCloseTo(tilted, 12);
    expect(tiltAt(chosen, 25) - tiltAt(DEFAULT_TILT, 25)).toBeCloseTo(0.2, 12);
  });

  it("is not overwritten by the automatic: zooming away and back returns to it", () => {
    // At street level the user looks down more steeply than the automatic would.
    const steep = 0.9;
    const chosen = chosenTilt(steep, 14);
    expect(tiltAt(chosen, 14)).toBeCloseTo(steep, 12);
    // Out to the overview and in again, in steps like the wheel.
    let distance = 14;
    for (let i = 0; i < 30; i++) distance *= 1.17;
    expect(tiltAt(chosen, distance)).toBeLessThan(steep);
    for (let i = 0; i < 30; i++) distance /= 1.17;
    expect(tiltAt(chosen, distance)).toBeCloseTo(steep, 9);
  });

  it("still gets flatter towards the ground, from wherever it was chosen", () => {
    const chosen = chosenTilt(0.4, 500);
    expect(tiltAt(chosen, 500)).toBeCloseTo(0.4, 12);
    expect(tiltAt(chosen, 14)).toBeCloseTo(0.4 + GROUND_LIFT, 12);
    // A flat choice ends at the limit, not beyond it.
    expect(tiltAt(chosenTilt(1.3, 500), 14)).toBe(maxTilt(14));
  });

  it("takes the tilt of a flight as the choice where the flight arrives", () => {
    // A flight to a building: 66° at 40 m. The automatic starts from there and adds only what is left.
    const chosen = chosenTilt(1.15, 40);
    expect(tiltAt(chosen, 40)).toBeCloseTo(1.15, 12);
    expect(tiltAt(chosen, 30)).toBeGreaterThan(1.15);
    expect(tiltAt(chosen, 30)).toBeLessThanOrEqual(maxTilt(30));
  });
});

describe("zoom step", () => {
  const tangents = viewTangents(45, 16 / 9);
  /** Where a world point is on screen for an eye that looks along a tilt and compass direction. */
  const onScreen = (eye: Vec3, tilt: number, azimuth: number, point: Vec3): [number, number] => {
    const target = orbitFrom(eye, tilt, azimuth).target;
    const p = project(multiply(perspective(45, 16 / 9, 0.1, 1e5), lookAt(eye, target)), point[0], point[1], point[2]);
    return [p[0]!, p[1]!];
  };

  it("builds the ray of a point of the screen like the camera does", () => {
    const eye: Vec3 = [10, 50, 20];
    for (const [tilt, azimuth, x, y] of [[0.7, 0, 0, 0], [0.7, 0.6, 0.5, -0.4], [1.3, -2, -0.8, 0.7], [0.1, 3, 0.3, 0.3]] as const) {
      const ray = screenRay(tilt, azimuth, x, y, tangents);
      expect(Math.hypot(ray[0], ray[1], ray[2])).toBeCloseTo(1, 12);
      const [sx, sy] = onScreen(eye, tilt, azimuth, [eye[0] + ray[0] * 30, eye[1] + ray[1] * 30, eye[2] + ray[2] * 30]);
      expect(sx).toBeCloseTo(x, 9);
      expect(sy).toBeCloseTo(y, 9);
    }
  });

  it("is the plain zoom towards the pointer far from the ground", () => {
    const eye: Vec3 = [0, 600, 0];
    const tilt = DEFAULT_TILT;
    const ray = screenRay(tilt, 0.4, 0.3, -0.2, tangents);
    const reach = eye[1] / -ray[1];
    const next = zoomStep({ eye, tilt, azimuth: 0.4, chosen: DEFAULT_TILT, ndcX: 0.3, ndcY: -0.2, tangents, reach, scale: 0.85 });
    expect(next.tilt).toBe(tilt);
    expect(next.eye[0]).toBeCloseTo(eye[0] + ray[0] * reach * 0.15, 9);
    expect(next.eye[1]).toBeCloseTo(eye[1] + ray[1] * reach * 0.15, 9);
    expect(next.target[1]).toBe(0);
    expect(next.distance).toBeCloseTo(groundReach(next.eye[1], tilt), 9);
  });

  it("turns flatter step by step on the way down, and steeper again on the way up", () => {
    let pose = orbitFrom([0, 300, 0], DEFAULT_TILT, 0);
    const tilts: number[] = [];
    for (let i = 0; i < 40; i++) {
      pose = zoomStep({ eye: pose.eye, tilt: pose.tilt, azimuth: 0, chosen: DEFAULT_TILT, ndcX: 0, ndcY: 0, tangents, reach: pose.distance, scale: 0.85 });
      tilts.push(pose.tilt);
    }
    for (let i = 1; i < tilts.length; i++) {
      expect(tilts[i]!).toBeGreaterThanOrEqual(tilts[i - 1]! - 1e-12);
      // Soft: no step tilts by more than a few degrees.
      expect(deg(tilts[i]! - tilts[i - 1]!)).toBeLessThan(6);
    }
    expect(deg(pose.tilt)).toBeGreaterThan(74);
    expect(pose.eye[1]).toBeGreaterThanOrEqual(MIN_EYE_HEIGHT);
    expect(pose.eye[1]).toBeLessThan(6);
    for (let i = 0; i < 40; i++) {
      pose = zoomStep({ eye: pose.eye, tilt: pose.tilt, azimuth: 0, chosen: DEFAULT_TILT, ndcX: 0, ndcY: 0, tangents, reach: pose.distance, scale: 1 / 0.85 });
    }
    expect(pose.tilt).toBe(DEFAULT_TILT);
    expect(pose.eye[1]).toBeGreaterThan(150);
  });

  it("keeps the point under the pointer under the pointer while the view tilts", () => {
    // Zooming towards a ground point left of and below the centre, through the range where the tilt changes.
    let pose = orbitFrom([0, 70, 0], DEFAULT_TILT, 0.3);
    const ndc: [number, number] = [-0.4, -0.5];
    const first = screenRay(pose.tilt, 0.3, ndc[0], ndc[1], tangents);
    const reach = pose.eye[1] / -first[1];
    const anchor: Vec3 = [pose.eye[0] + first[0] * reach, 0, pose.eye[2] + first[2] * reach];
    let distance = reach;
    for (let i = 0; i < 12; i++) {
      const before = pose.tilt;
      pose = zoomStep({ eye: pose.eye, tilt: pose.tilt, azimuth: 0.3, chosen: DEFAULT_TILT, ndcX: ndc[0], ndcY: ndc[1], tangents, reach: distance, scale: 0.85 });
      const [sx, sy] = onScreen(pose.eye, pose.tilt, 0.3, anchor);
      expect(sx).toBeCloseTo(ndc[0], 6);
      expect(sy).toBeCloseTo(ndc[1], 6);
      const next = Math.hypot(anchor[0] - pose.eye[0], anchor[1] - pose.eye[1], anchor[2] - pose.eye[2]);
      // It comes closer with every step, by the factor of the wheel.
      expect(next).toBeCloseTo(distance * 0.85, 6);
      expect(pose.tilt).toBeGreaterThanOrEqual(before);
      distance = next;
    }
    expect(pose.tilt).toBeGreaterThan(DEFAULT_TILT + 0.2);
  });

  it("does not swing the eye around a far point near the horizon", () => {
    // 20 m up, looking flat, the pointer on a facade 600 m away. Turning around that facade by one degree would
    // drop the eye by ten metres; around a point three eye heights away it is one.
    const tilt = 1.3;
    const eye: Vec3 = [0, 20, 0];
    const chosen = chosenTilt(tilt, groundReach(eye[1], tilt));
    const next = zoomStep({ eye, tilt, azimuth: 0, chosen, ndcX: 0, ndcY: 0.6, tangents, reach: 600, scale: 0.85 });
    expect(next.tilt).toBeGreaterThan(tilt);
    expect(next.eye[1]).toBeGreaterThan(15);
    expect(next.eye[1]).toBeLessThan(18);
    expect(next.tilt).toBeLessThan(HORIZON);
  });

  it("never puts the eye below eye level", () => {
    let pose = orbitFrom([0, 6, 0], tiltAt(DEFAULT_TILT, 20), 0);
    for (let i = 0; i < 30; i++) {
      pose = zoomStep({ eye: pose.eye, tilt: pose.tilt, azimuth: 0, chosen: DEFAULT_TILT, ndcX: 0, ndcY: -0.8, tangents, reach: Math.max(4, pose.distance * 0.6), scale: 0.85 });
      expect(pose.eye[1]).toBeGreaterThanOrEqual(MIN_EYE_HEIGHT);
      expect(pose.tilt).toBeLessThan(HORIZON);
      expect(pose.target[1]).toBe(0);
    }
  });
});
