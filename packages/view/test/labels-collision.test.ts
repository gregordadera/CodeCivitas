import { describe, expect, it } from "vitest";
import { Flag, NodeKind } from "@codecivitas/core";
import { buildCityIndex } from "../src/render/city-index.js";
import { buildCollisionGrid, pushOut } from "../src/render/collision.js";
import { roofTop } from "../src/render/building-shape.js";
import {
  labelCandidates,
  LabelKind,
  placeLabels,
  shortLabel,
  SIGN_LIFT,
  SPIRES_KEPT_FREE,
  tallSpires,
  type LabelCandidate,
  type LabelView,
} from "../src/render/labels-layout.js";
import { pixelsPerMetre } from "../src/render/lod.js";
import type { Vec3 } from "../src/render/math.js";
import { NodeState } from "../src/render/types.js";
import { camera, gridCity, sampleCity } from "./helpers.js";

const measure = (text: string) => text.length * 0.55;

function labelView(eye: Vec3, target: Vec3, width = 1280, height = 720): LabelView {
  const cam = camera(eye, target, 45, width / height);
  return { viewProjection: cam.viewProjection, eye, width, height, pixelsPerMetre: pixelsPerMetre(height, cam.fovY) };
}

describe("labels", () => {
  const { city, cities, districts, buildings } = gridCity();
  city.flags[buildings[2]![8]!] = Flag.Landmark;
  const index = buildCityIndex(city);
  const candidates = labelCandidates(index);

  it("lists cities, districts and landmarks by importance", () => {
    expect(candidates.map((c) => c.kind)).toEqual([LabelKind.City, LabelKind.City, ...Array(4).fill(LabelKind.District), LabelKind.Landmark]);
    expect(candidates.map((c) => c.node).slice(0, 2).sort()).toEqual([...cities].sort());
    expect(candidates[6]!.node).toBe(buildings[2]![8]);
    expect(candidates[6]!.anchor[1]).toBeCloseTo(roofTop(city, buildings[2]![8]!) + SIGN_LIFT, 6);
    expect(candidates.every((c) => c.text.length > 0)).toBe(true);
  });

  it("shows more labels the closer the camera is", () => {
    const far = placeLabels(candidates, labelView([110, 3000, 3000], [110, 0, 55]), measure);
    const mid = placeLabels(candidates, labelView([110, 300, 400], [110, 0, 55]), measure);
    const near = placeLabels(candidates, labelView([110, 120, 200], [110, 0, 55]), measure);
    expect(far.length).toBe(0);
    expect(mid.map((p) => candidates[p.candidate]!.kind)).toContain(LabelKind.City);
    expect(near.length).toBeGreaterThan(mid.length);
    expect(near.map((p) => candidates[p.candidate]!.kind)).toContain(LabelKind.District);
  });

  it("moves a name that would cover one of the tallest spires below its anchor, and never loses it", () => {
    const one = { ...candidates[0]!, extent: 400 };
    const view = labelView([110, 300, 400], [110, 0, 55]);
    const usual = placeLabels([one], view, measure);
    expect(usual).toHaveLength(1);
    expect(usual[0]!.drop).toBeUndefined();
    // A spire of another building standing right under the name: the name goes below its anchor.
    const [x, y, z] = one.anchor;
    const spire = { node: 9999, foot: [x, y, z] as Vec3, tip: [x, y + 30, z] as Vec3 };
    const moved = placeLabels([one], { ...view, spires: [spire] }, measure);
    expect(moved).toHaveLength(1);
    expect(moved[0]!.drop).toBeGreaterThan(0);
    // Its own spire (a landmark under its name) does not move it.
    expect(placeLabels([one], { ...view, spires: [{ ...spire, node: one.node }] }, measure)[0]!.drop).toBeUndefined();
    // A spire that reaches below the anchor as well: the name moves to the side, just clear of it.
    const long = { node: 9999, foot: [x, y - 30, z] as Vec3, tip: [x, y + 30, z] as Vec3 };
    const aside = placeLabels([one], { ...view, spires: [long] }, measure);
    expect(aside).toHaveLength(1);
    expect(aside[0]!.drop).toBeUndefined();
    expect(Math.abs(aside[0]!.shift!)).toBeGreaterThan(aside[0]!.width / 2);
    expect(Math.abs(aside[0]!.shift!)).toBeLessThan(aside[0]!.width / 2 + 24);
    expect(aside[0]!.x).toBeCloseTo(placeLabels([one], view, measure)[0]!.x + aside[0]!.shift!, 6);
  });

  it("decides by a clear rule where no place is free of a spire", () => {
    const view = labelView([110, 300, 400], [110, 0, 55]);
    const city = { ...candidates[0]!, extent: 400 };
    const [x, y, z] = city.anchor;
    // A thicket of needles left and right of the anchor, reaching above and below it: no place is free.
    const thicket = Array.from({ length: 41 }, (_, k) => ({ node: 9000 + k, foot: [x - 120 + 6 * k, y - 40, z] as Vec3, tip: [x - 120 + 6 * k, y + 40, z] as Vec3 }));
    // The name of a city is never lost: it stays where it would stand.
    const stays = placeLabels([city], { ...view, spires: thicket }, measure);
    expect(stays).toHaveLength(1);
    expect(stays[0]!.drop).toBeUndefined();
    expect(stays[0]!.shift).toBeUndefined();
    // The sign of a building gives way to the spire.
    const sign = { ...city, kind: LabelKind.Sign, extent: 400, node: 4242 };
    expect(placeLabels([sign], { ...view, spires: thicket }, measure)).toHaveLength(0);
    expect(placeLabels([sign], view, measure)).toHaveLength(1);
  });

  it("puts the name of a building with a spire above the needle as drawn from afar, never on it", () => {
    const view = labelView([110, 3000, 3000], [110, 0, 55]);
    const [x, , z] = candidates[0]!.anchor;
    const tip = 120;
    const base: LabelCandidate = { node: 77, kind: LabelKind.Selected, text: "Tower", anchor: [x, tip + SIGN_LIFT, z], extent: 20 };
    const plain = placeLabels([base], view, measure);
    const lifted = placeLabels([{ ...base, spire: { spire: 66, height: 60 } }], view, measure);
    expect(plain[0]!.drop).toBeUndefined();
    // From afar the needle is drawn longer: the name stands higher, by as much as the renderer moves it.
    expect(lifted[0]!.drop).toBeLessThan(-5);
    expect(lifted[0]!.y).toBeCloseTo(plain[0]!.y + lifted[0]!.drop!, 6);
    // Close by nothing changes.
    const close = labelView([x, tip + 30, z + 60], [x, tip, z]);
    expect(placeLabels([{ ...base, spire: { spire: 66, height: 60 } }], close, measure)[0]!.drop).toBeUndefined();
  });

  it("knows the tallest spires of a city: only those taller than the usual one", () => {
    const big = sampleCity("S");
    const spires = tallSpires(buildCityIndex(big));
    expect(spires.length).toBeLessThanOrEqual(SPIRES_KEPT_FREE);
    for (const s of spires) expect(s.tip[1]).toBeGreaterThan(s.foot[1]);
    const heights = spires.map((s) => s.tip[1] - s.foot[1]);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
  });

  it("puts a label whose anchor lies just inside the top edge below it, not half over the edge (a sign in the north)", () => {
    const one = [{ ...candidates[0]!, extent: 400 }];
    const view = labelView([110, 600, 0.1], [110, 0, 0]);
    // The ground point that lies 6 px below the top edge of the view.
    const { viewProjection: m, height } = view;
    let z = 0;
    for (let k = 0; k < 60; k++) {
      const w = m[3]! * 110 + m[11]! * z + m[15]!;
      const py = (1 - ((m[1]! * 110 + m[9]! * z + m[13]!) / w) * 0.5 - 0.5) * height;
      z += (6 - py) * 0.5;
    }
    const placed = placeLabels([{ ...one[0]!, anchor: [110, 0, z] }], view, measure);
    expect(placed).toHaveLength(1);
    expect(placed[0]!.y - placed[0]!.size * 0.7).toBeGreaterThanOrEqual(0);
    expect(placed[0]!.y).toBeGreaterThan(6);
    // The renderer moves the drawn label by as much.
    expect(placed[0]!.drop).toBeGreaterThan(0);
  });

  it("never lets two labels overlap", () => {
    const sample = buildCityIndex(sampleCity("S"));
    const all = labelCandidates(sample);
    const { minX, minZ, maxX, maxZ } = sample.city.bounds;
    const c: Vec3 = [(minX + maxX) / 2, 0, (minZ + maxZ) / 2];
    for (const eye of [[c[0], 400, c[2] + 500], [c[0] + 100, 120, c[2] + 150], [c[0], 900, c[2] + 0.1]] as Vec3[]) {
      const placed = placeLabels(all, labelView(eye, c), measure);
      expect(placed.length).toBeGreaterThan(0);
      // None runs over the edge of the view, cut off.
      for (const p of placed) {
        expect(p.x - p.width / 2).toBeGreaterThanOrEqual(0);
        expect(p.x + p.width / 2).toBeLessThanOrEqual(1280);
        expect(p.y - p.size * 0.7).toBeGreaterThanOrEqual(0);
        expect(p.y + p.size * 0.7).toBeLessThanOrEqual(720);
      }
      for (let a = 0; a < placed.length; a++) {
        for (let b = a + 1; b < placed.length; b++) {
          const p = placed[a]!;
          const q = placed[b]!;
          const overlapX = Math.abs(p.x - q.x) < (p.width + q.width) / 2;
          const overlapY = Math.abs(p.y - q.y) < (p.size + q.size) * 0.5;
          expect(overlapX && overlapY).toBe(false);
        }
      }
      // More important labels win: no district is placed before a city that was skipped for overlap only.
      const kinds = placed.map((p) => all[p.candidate]!.kind);
      expect([...kinds].sort((x, y) => x - y)).toEqual(kinds);
    }
  });

  it("skips hidden nodes and respects the limit", () => {
    const view = labelView([110, 120, 200], [110, 0, 55]);
    const states = new Uint8Array(city.nodeCount);
    states[districts[0]!] = NodeState.Hidden;
    const placed = placeLabels(candidates, view, measure, states);
    expect(placed.map((p) => candidates[p.candidate]!.node)).not.toContain(districts[0]);
    expect(placeLabels(candidates, view, measure, null, 1).length).toBe(1);
  });

  it("keeps clear of the panels the window lays over the city (mini map, filter bar)", () => {
    const view = labelView([110, 120, 200], [110, 0, 55]);
    const free = placeLabels(candidates, view, measure);
    expect(free.length).toBeGreaterThan(1);
    // Cover the left half: every label left is wholly right of it.
    const half = { x: 0, y: 0, width: view.width / 2, height: view.height };
    const placed = placeLabels(candidates, { ...view, blocked: [half] }, measure);
    expect(placed.length).toBeLessThan(free.length);
    for (const p of placed) expect(p.x - p.width / 2).toBeGreaterThan(half.width - 12);
    // A rectangle of no size covers nothing.
    expect(placeLabels(candidates, { ...view, blocked: [{ x: 0, y: 0, width: 0, height: 0 }] }, measure)).toEqual(free);
  });
});

describe("collision", () => {
  const { city, buildings } = gridCity();
  const index = buildCityIndex(city);
  const grid = buildCollisionGrid(index, 1);
  const b = buildings[0]![8]!; // 6 × 6 m, 45 m high, at x 39..45, z 39..45

  it("leaves positions outside buildings alone", () => {
    for (const p of [[42, 60, 42], [30, 2, 36], [-500, 5, -500], [47.5, 10, 42]] as Vec3[]) {
      const before = [...p];
      expect(pushOut(grid, p)).toBe(false);
      expect(p).toEqual(before);
    }
  });

  it("pushes the camera out through the nearest wall or the roof", () => {
    const west: Vec3 = [39.5, 10, 42];
    expect(pushOut(grid, west)).toBe(true);
    expect(west).toEqual([38, 10, 42]); // wall at 39 minus the margin
    const south: Vec3 = [42, 10, 44.8];
    expect(pushOut(grid, south)).toBe(true);
    expect(south).toEqual([42, 10, 46]);
    const top: Vec3 = [42, 44.5, 42];
    expect(pushOut(grid, top)).toBe(true);
    expect(top).toEqual([42, 46, 42]);
    for (const p of [west, south, top]) expect(pushOut(grid, p)).toBe(false);
    expect(city.kind[b]).toBe(NodeKind.Building);
  });

  it("frees any point inside a generated city", () => {
    const sample = buildCityIndex(sampleCity("S"));
    const g = buildCollisionGrid(sample);
    const { lot, height } = sample.city;
    for (let j = 0; j < sample.buildingCount; j += 13) {
      const i = sample.order[j]!;
      const p: Vec3 = [lot[i * 4]! + lot[i * 4 + 2]! * 0.3, height[i]! * 0.5, lot[i * 4 + 1]! + lot[i * 4 + 3]! * 0.6];
      expect(pushOut(g, p)).toBe(true);
      const inside = p[0] > lot[i * 4]! && p[0] < lot[i * 4]! + lot[i * 4 + 2]! && p[2] > lot[i * 4 + 1]! && p[2] < lot[i * 4 + 1]! + lot[i * 4 + 3]! && p[1] < height[i]!;
      expect(inside).toBe(false);
    }
  });
});

describe("a long name on a label", () => {
  it("keeps the last parts of a dotted name, which tell it from its neighbours", () => {
    expect(shortLabel("ColorMixer.SelectionLab.Contracts", 32)).toBe("…SelectionLab.Contracts");
    expect(shortLabel("ColorMixer.SelectionLab.Core", 32)).toBe("ColorMixer.SelectionLab.Core");
    expect(shortLabel("A.B.ThisLastPartAloneIsLongerThanTheLimit", 20)).toBe("ThisLastPartAloneIs…");
    expect(shortLabel("NoDotsButFarTooLongForTheLabel", 12)).toBe("NoDotsButFa…");
    for (const text of ["ColorMixer.SelectionLab.Contracts", "A.B.ThisLastPartAloneIsLongerThanTheLimit"]) expect(shortLabel(text, 20).length).toBeLessThanOrEqual(20);
  });
});
