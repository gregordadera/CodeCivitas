import { describe, expect, it } from "vitest";
import {
  coveringAim,
  FLAT_MAX_SCALE,
  FlatCamera,
  flatFlight,
  flightMs,
  poseEquals,
  SNAPSHOT_MARGIN,
  SNAPSHOT_PIXELS_MAX,
  SNAPSHOT_WORN_MAX,
  SNAPSHOT_WORN_MIN,
  snapshotSize,
  snapshotSpans,
  snapshotTransform,
  snapshotWorn,
  type FlatPose,
  type FlatSnapshot,
} from "../src/render/flat/flat-camera.js";
import { multiply } from "../src/render/math.js";

function camera(): FlatCamera {
  const c = new FlatCamera();
  c.resize(1000, 600);
  c.setBounds({ minX: 0, minZ: 0, maxX: 2000, maxZ: 1000 });
  c.pose = { x: 1000, z: 500, scale: 1 };
  return c;
}

describe("flat camera", () => {
  it("maps ground to screen and back, north up", () => {
    const c = camera();
    expect(c.toScreen(1000, 500)).toEqual([500, 300]);
    // East is right, south is down.
    expect(c.toScreen(1100, 600)).toEqual([600, 400]);
    const [x, z] = c.toWorld(123, 456);
    const [px, py] = c.toScreen(x, z);
    expect(px).toBeCloseTo(123, 9);
    expect(py).toBeCloseTo(456, 9);
  });

  it("keeps the ground under the pointer when zooming there", () => {
    const c = camera();
    const before = c.toWorld(200, 150);
    const pose = c.zoomedAt(2, 200, 150);
    expect(pose.scale).toBeCloseTo(2, 9);
    const after = c.toWorld(200, 150, pose);
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });

  it("limits the scale and keeps the middle near the ground", () => {
    const c = camera();
    expect(c.clamp({ x: 1000, z: 500, scale: 1e6 }).scale).toBe(FLAT_MAX_SCALE);
    // The whole land may shrink to a quarter of the screen, no further.
    const far = c.clamp({ x: 1000, z: 500, scale: 1e-9 });
    expect(far.scale).toBeCloseTo(c.minScale, 12);
    expect(2000 * far.scale).toBeCloseTo(250, 6);
    const away = c.clamp({ x: 1e7, z: -1e7, scale: 1 });
    expect(away.x).toBeLessThan(2000 + 500);
    expect(away.z).toBeGreaterThan(-300);
    // Not a number falls back to the middle of the ground.
    expect(c.clamp({ x: NaN, z: NaN, scale: NaN })).toEqual({ x: 1000, z: 500, scale: 1 });
  });

  it("pans so that the ground follows the pointer", () => {
    const c = camera();
    const pose = c.panned(50, -20);
    expect(pose).toEqual({ x: 950, z: 520, scale: 1 });
  });

  it("frames a box in the middle, a building with room around it", () => {
    const c = camera();
    const pose = c.framing({ minX: 100, minZ: 100, maxX: 140, maxZ: 120 }, "building");
    expect(pose.x).toBe(120);
    expect(pose.z).toBe(110);
    const district = c.framing({ minX: 100, minZ: 100, maxX: 140, maxZ: 120 }, "district");
    expect(pose.scale).toBeLessThanOrEqual(FLAT_MAX_SCALE);
    expect(district.scale).toBeGreaterThan(0);
  });

  it("frames a box into the part of the screen the panels leave free", () => {
    const c = camera();
    const box = { minX: 100, minZ: 100, maxX: 300, maxZ: 200 };
    const insets = { left: 0, top: 40, right: 400, bottom: 0 };
    const pose = c.framing(box, "district", insets);
    const plain = c.framing(box, "district");
    expect(pose.scale).toBeLessThan(plain.scale);
    // The middle of the box lies in the middle of the free part: x 0..600, y 40..600.
    const [mx, my] = c.toScreen(200, 150, pose);
    expect(mx).toBeCloseTo(300, 9);
    expect(my).toBeCloseTo(320, 9);
    const [x0, y0] = c.toScreen(100, 100, pose);
    const [x1, y1] = c.toScreen(300, 200, pose);
    expect(x0).toBeGreaterThanOrEqual(0);
    expect(x1).toBeLessThanOrEqual(600);
    expect(y0).toBeGreaterThanOrEqual(40);
    expect(y1).toBeLessThanOrEqual(600);
  });

  it("gives the outline of what is in view, bottom edge first", () => {
    const c = camera();
    expect(c.outline()).toEqual([500, 800, 1500, 800, 1500, 200, 500, 200]);
  });

  it("hands label placement a projection that maps the ground as the camera does", () => {
    const c = camera();
    const { viewProjection, pixelsPerMetre, eye } = c.labelView();
    const clip = (x: number, z: number) => {
      const p = multiply(viewProjection, new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1]));
      return [(p[12]! / p[15]! + 1) * 500, (1 - p[13]! / p[15]!) * 300];
    };
    const [px, py] = clip(1100, 600);
    expect(px).toBeCloseTo(600, 6);
    expect(py).toBeCloseTo(400, 6);
    expect(pixelsPerMetre / eye[1]).toBeCloseTo(1, 9);
  });
});

describe("flights over the map", () => {
  it("start and end where they should and zoom out on a long way", () => {
    const from = { x: 0, z: 0, scale: 4 };
    const to = { x: 5000, z: 0, scale: 4 };
    const f = flatFlight(from, to, 1000);
    expect(f.at(0).x).toBeCloseTo(0, 6);
    expect(f.at(0).scale).toBeCloseTo(4, 6);
    expect(f.at(1)).toEqual(to);
    expect(f.at(0.5).scale).toBeLessThan(1);
    expect(f.at(0.5).x).toBeCloseTo(2500, 0);
    // Monotone along the way.
    let last = -1;
    for (let t = 0; t <= 1; t += 0.05) {
      const x = f.at(t).x;
      expect(x).toBeGreaterThanOrEqual(last - 1e-6);
      last = x;
    }
  });

  it("only zooms when the middle stays", () => {
    const f = flatFlight({ x: 10, z: 10, scale: 1 }, { x: 10, z: 10, scale: 8 }, 1000);
    expect(f.at(0.5).x).toBe(10);
    expect(f.at(0.5).scale).toBeGreaterThan(1);
    expect(f.at(0.5).scale).toBeLessThan(8);
    expect(f.length).toBeCloseTo(Math.log(8) / Math.SQRT2, 9);
  });

  it("takes a duration between a hop and a calm journey, or the one asked for", () => {
    expect(flightMs(flatFlight({ x: 0, z: 0, scale: 1 }, { x: 1, z: 0, scale: 1 }, 1000))).toBe(320);
    expect(flightMs(flatFlight({ x: 0, z: 0, scale: 50 }, { x: 1e6, z: 0, scale: 50 }, 1000))).toBe(1400);
    expect(flightMs(flatFlight({ x: 0, z: 0, scale: 1 }, { x: 1, z: 0, scale: 1 }, 1000), 900)).toBe(900);
  });

  it("compares poses exactly", () => {
    expect(poseEquals({ x: 1, z: 2, scale: 3 }, { x: 1, z: 2, scale: 3 })).toBe(true);
    expect(poseEquals({ x: 1, z: 2, scale: 3 }, { x: 1, z: 2, scale: 3.0001 })).toBe(false);
  });
});

describe("the picture of a large city while the map moves", () => {
  const snap: FlatSnapshot = { pose: { x: 1000, z: 500, scale: 1 }, width: 1000, height: 600, marginX: 250, marginY: 150 };

  it("lies on the screen with its margin outside at the pose it was painted at", () => {
    expect(snapshotTransform(snap, snap.pose, 1000, 600)).toEqual({ a: 1, e: -250, f: -150 });
    expect(snapshotSpans(snap, snap.pose, 1000, 600)).toBe(true);
    expect(snapshotWorn(snap, snap.pose, 1000, 600)).toBe(false);
  });

  it("follows the ground when the map is moved and zoomed", () => {
    const c = camera();
    const pose = c.zoomedAt(1.5, 300, 200, c.panned(40, -30));
    const { a, e, f } = snapshotTransform(snap, pose, 1000, 600);
    // A ground point drawn into the picture lands where the camera puts it now.
    const x = 1234;
    const z = 456;
    const bx = snap.width / 2 + snap.marginX + (x - snap.pose.x) * snap.pose.scale;
    const by = snap.height / 2 + snap.marginY + (z - snap.pose.z) * snap.pose.scale;
    const [sx, sy] = c.toScreen(x, z, pose);
    expect(a * bx + e).toBeCloseTo(sx, 9);
    expect(a * by + f).toBeCloseTo(sy, 9);
  });

  it("covers the screen while the map is moved within its margin, at whatever scale", () => {
    expect(snapshotSpans(snap, { x: 1200, z: 500, scale: 1 }, 1000, 600)).toBe(true);
    expect(snapshotSpans(snap, { x: 1300, z: 500, scale: 1 }, 1000, 600)).toBe(false);
    // Zoomed in it covers, however far; zoomed out only as far as its margin reaches.
    expect(snapshotSpans(snap, { x: 1000, z: 500, scale: 5 }, 1000, 600)).toBe(true);
    expect(snapshotSpans(snap, { x: 1000, z: 500, scale: 0.7 }, 1000, 600)).toBe(true);
    expect(snapshotSpans(snap, { x: 1000, z: 500, scale: 0.6 }, 1000, 600)).toBe(false);
    // Another window size: not this picture.
    expect(snapshotSpans(snap, snap.pose, 1001, 600)).toBe(false);
    expect(snapshotSpans(snap, { x: 1000, z: 500, scale: Number.NaN }, 1000, 600)).toBe(false);
  });

  it("is worn before it fails: scaled noticeably, or the screen near its edge", () => {
    // A third of the margin is kept: 250 px of margin, so 166 px of way to the side, 100 px up or down.
    expect(snapshotWorn(snap, { x: 1160, z: 500, scale: 1 }, 1000, 600)).toBe(false);
    expect(snapshotWorn(snap, { x: 1170, z: 500, scale: 1 }, 1000, 600)).toBe(true);
    expect(snapshotWorn(snap, { x: 1000, z: 595, scale: 1 }, 1000, 600)).toBe(false);
    expect(snapshotWorn(snap, { x: 1000, z: 605, scale: 1 }, 1000, 600)).toBe(true);
    // Worn while it still covers the screen: the next one has time to be painted.
    expect(snapshotSpans(snap, { x: 1170, z: 500, scale: 1 }, 1000, 600)).toBe(true);
    // The scale: a little either way is shown as it is.
    expect(snapshotWorn(snap, { x: 1000, z: 500, scale: 1.3 }, 1000, 600)).toBe(false);
    expect(snapshotWorn(snap, { x: 1000, z: 500, scale: SNAPSHOT_WORN_MAX * 1.01 }, 1000, 600)).toBe(true);
    expect(snapshotWorn(snap, { x: 1000, z: 500, scale: 0.8 }, 1000, 600)).toBe(false);
    expect(snapshotWorn(snap, { x: 1000, z: 500, scale: SNAPSHOT_WORN_MIN * 0.99 }, 1000, 600)).toBe(true);
    // Zoomed out a little the margin is nearer on every side: the way to the side is shorter.
    expect(snapshotWorn(snap, { x: 1100, z: 500, scale: 0.8 }, 1000, 600)).toBe(true);
    expect(snapshotWorn(snap, snap.pose, 1001, 600)).toBe(true);
    expect(snapshotWorn(snap, { x: 1000, z: 500, scale: Number.NaN }, 1000, 600)).toBe(true);
  });

  it("is aimed at where the camera is going, as far as it still covers the screen meanwhile", () => {
    const pose: FlatPose = { x: 1000, z: 500, scale: 1 };
    const covers = (aim: FlatPose) => snapshotSpans({ pose: aim, width: 1000, height: 600, marginX: 250, marginY: 150 }, pose, 1000, 600);
    // Nowhere to go: the pose itself, the very object.
    expect(coveringAim(pose, { ...pose }, 1000, 600, 250, 150)).toBe(pose);
    // Zooming out, the picture of the pose ahead covers more than the screen shows now: all the way.
    const out: FlatPose = { x: 1000, z: 500, scale: 0.25 };
    expect(coveringAim(pose, out, 1000, 600, 250, 150)).toBe(out);
    // Zooming in it covers less: only as far ahead as the margin allows (1.5 times closer here), and it covers.
    const closer: FlatPose = { x: 1000, z: 500, scale: 8 };
    const part = coveringAim(pose, closer, 1000, 600, 250, 150);
    expect(covers(closer)).toBe(false);
    expect(covers(part)).toBe(true);
    expect(part.scale).toBeGreaterThan(1.45);
    // Half a pixel of the rim may be missing.
    expect(part.scale).toBeLessThan(1.51);
    expect(part.x).toBe(1000);
    // A step that the margin covers is taken in full.
    const near: FlatPose = { x: 1000, z: 500, scale: 1.3 };
    expect(coveringAim(pose, near, 1000, 600, 250, 150)).toBe(near);
    // To the side: as far as the margin reaches.
    const aside: FlatPose = { x: 3000, z: 500, scale: 1 };
    const way = coveringAim(pose, aside, 1000, 600, 250, 150);
    expect(covers(way)).toBe(true);
    expect(way.x).toBeGreaterThan(1240);
    expect(way.x).toBeLessThanOrEqual(1250.5);
    expect(way.scale).toBeCloseTo(1, 12);
    // Without a margin the picture covers the screen at its own pose only.
    expect(coveringAim(pose, closer, 1000, 600, 0, 0)).toBe(pose);
    // Nonsense to go to: stay.
    expect(coveringAim(pose, { x: Number.NaN, z: 0, scale: 1 }, 1000, 600, 250, 150)).toBe(pose);
    expect(coveringAim(pose, { x: 0, z: 0, scale: 0 }, 1000, 600, 250, 150)).toBe(pose);
  });

  it("has a margin of a quarter of the screen, less on a very large one", () => {
    expect(snapshotSize(1000, 600, 1)).toEqual({ marginX: 250, marginY: 150, pixelWidth: 1500, pixelHeight: 900 });
    expect(snapshotSize(1000, 600, 2)).toEqual({ marginX: 250, marginY: 150, pixelWidth: 3000, pixelHeight: 1800 });
    const large = snapshotSize(2560, 1440, 2);
    expect(large.marginX / 2560).toBeLessThan(SNAPSHOT_MARGIN);
    expect(large.pixelWidth * large.pixelHeight).toBeLessThanOrEqual(SNAPSHOT_PIXELS_MAX);
    // A screen that alone has more pixels keeps them: no margin.
    expect(snapshotSize(3840, 2160, 2)).toEqual({ marginX: 0, marginY: 0, pixelWidth: 7680, pixelHeight: 4320 });
  });
});
