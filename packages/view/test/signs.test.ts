import { describe, expect, it } from "vitest";
import { Flag, NodeKind } from "@codecivitas/core";
import { buildCityIndex } from "../src/render/city-index.js";
import {
  LABEL_STYLES,
  labelCandidates,
  LabelKind,
  placeLabels,
  selectedCandidates,
  SIGN_LIFT,
  SIGN_MAX,
  SIGN_MAX_TEXT,
  SIGN_MIN_PX,
  signCandidates,
  signText,
  topVisible,
  type LabelView,
} from "../src/render/labels-layout.js";
import { pixelsPerMetre, TileLod } from "../src/render/lod.js";
import type { Vec3 } from "../src/render/math.js";
import { NodeState } from "../src/render/types.js";
import { camera, gridCity, sampleCity } from "./helpers.js";

const measure = (text: string) => text.length * 0.55;

function labelView(eye: Vec3, target: Vec3, width = 1280, height = 720): LabelView {
  const cam = camera(eye, target, 45, width / height);
  return { viewProjection: cam.viewProjection, eye, width, height, pixelsPerMetre: pixelsPerMetre(height, cam.fovY) };
}

describe("signs: class names on the buildings that are large on screen", () => {
  const { city, buildings } = gridCity();
  const index = buildCityIndex(city);
  // Looking at district 0 of city 0 from the south.
  const near = labelView([34, 40, 110], [34, 10, 34]);
  const far = labelView([110, 900, 1200], [110, 0, 55]);

  it("cuts long names", () => {
    expect(signText("InvoiceService")).toBe("InvoiceService");
    const long = signText("CustomerInvoiceRepositoryFactoryProvider");
    expect(long.length).toBe(SIGN_MAX_TEXT);
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("CustomerInvoiceRepos")).toBe(true);
  });

  it("appear when a building is large enough, the largest on screen first", () => {
    expect(signCandidates(index, far)).toEqual([]);
    const signs = signCandidates(index, near);
    expect(signs.length).toBeGreaterThan(5);
    expect(signs.every((s) => s.kind === LabelKind.Sign)).toBe(true);
    const px = (node: number) => {
      const o = node * 4;
      const d = Math.hypot(city.lot[o]! + 3 - near.eye[0], city.height[node]! - near.eye[1], city.lot[o + 1]! + 3 - near.eye[2]);
      return (6 * near.pixelsPerMetre) / d;
    };
    for (let i = 1; i < signs.length; i++) expect(px(signs[i]!.node)).toBeLessThanOrEqual(px(signs[i - 1]!.node) + 1e-9);
    for (const s of signs) expect(px(s.node)).toBeGreaterThanOrEqual(SIGN_MIN_PX);
    // The sign floats just above the highest point of its building.
    const first = signs[0]!;
    expect(first.anchor[1]).toBeCloseTo(city.height[first.node]! + SIGN_LIFT, 6);
    expect(first.text).toBe(city.strings[city.labelRef[first.node]!]);
  });

  it("leave out what has a label already and what the lens does not look at", () => {
    const all = signCandidates(index, near).map((s) => s.node);
    const [a, b, c, d] = all as [number, number, number, number];
    const marked = gridCity().city;
    marked.flags[a] = Flag.Landmark;
    const states = new Uint8Array(city.nodeCount);
    states[b] = NodeState.Hidden;
    states[c] = NodeState.Dimmed;
    states[d] = NodeState.Selected;
    const left = signCandidates(buildCityIndex(marked), near, { states }).map((s) => s.node);
    for (const gone of [a, b, c, d]) expect(left).not.toContain(gone);
    expect(left.length).toBe(all.length - 4);
    // Where the city is drawn as blocks there is no single building to name.
    const lod = new Uint8Array(index.tileCount).fill(TileLod.Far);
    expect(signCandidates(index, near, { lod })).toEqual([]);
    expect(signCandidates(index, near, { limit: 3 }).length).toBe(3);
  });

  it("give no sign to a building whose top is hidden behind another one", () => {
    // From low in the south the 45 m building (row 2) hides the top of the 15 m building behind it (row 0).
    const front = buildings[0]![8]!;
    const behind = buildings[0]![2]!;
    const eye: Vec3 = [city.lot[front * 4]! + 3, 2, city.lot[front * 4 + 1]! + 40];
    expect(topVisible(index, eye, front)).toBe(true);
    expect(topVisible(index, eye, behind)).toBe(false);
    const wide = camera(eye, [eye[0], 26, eye[2] - 40], 80, 16 / 9);
    const view: LabelView = { viewProjection: wide.viewProjection, eye, width: 1280, height: 720, pixelsPerMetre: pixelsPerMetre(720, 80) };
    const withTest = signCandidates(index, view, { occlusionEye: eye }).map((s) => s.node);
    const without = signCandidates(index, view).map((s) => s.node);
    expect(without).toContain(behind);
    expect(withTest).not.toContain(behind);
    expect(withTest).toContain(front);
  });

  it("name the selection wherever it is", () => {
    const pick = buildings[1]![3]!;
    const landmark = buildings[1]![4]!;
    const marked = gridCity().city;
    marked.flags[landmark] = Flag.Landmark;
    const selected = selectedCandidates(buildCityIndex(marked), [pick, landmark, 1]);
    expect(selected.map((s) => s.node)).toEqual([pick]); // a landmark has its name, a city is not a building
    expect(selected[0]!.kind).toBe(LabelKind.Selected);
    // Far away, where no sign shows, the selection keeps its name.
    const placed = placeLabels(selected, far, measure);
    expect(placed.length).toBe(1);
    expect(placed[0]!.plate).toBe(true);
  });
});

describe("signs among the other labels", () => {
  const index = buildCityIndex(sampleCity("S"));
  const own = labelCandidates(index);
  // Around the middle of the largest city, wherever the layout puts it in the land.
  const city = index.city;
  let largest = -1;
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City && (largest < 0 || city.lot[i * 4 + 2]! * city.lot[i * 4 + 3]! > city.lot[largest * 4 + 2]! * city.lot[largest * 4 + 3]!)) largest = i;
  const c: Vec3 = [city.lot[largest * 4]! + city.lot[largest * 4 + 2]! / 2, 0, city.lot[largest * 4 + 1]! + city.lot[largest * 4 + 3]! / 2];

  it("never overlap each other or a more important label, and stay below the limit", () => {
    let withSigns = 0;
    for (const eye of [[c[0] + 30, 60, c[2] + 90], [c[0] - 120, 35, c[2] + 60], [c[0] + 100, 90, c[2] - 40], [c[0], 400, c[2] + 500]] as Vec3[]) {
      const view = labelView(eye, [eye[0], 0, eye[2] - 80]);
      const signs = signCandidates(index, view, { occlusionEye: eye });
      const all = [...own, ...signs];
      const placed = placeLabels(all, view, measure);
      const kinds = placed.map((p) => all[p.candidate]!.kind);
      const signCount = kinds.filter((k) => k === LabelKind.Sign).length;
      expect(signCount).toBeLessThanOrEqual(SIGN_MAX);
      if (signCount > 0) withSigns++;
      for (let a = 0; a < placed.length; a++) {
        for (let b = a + 1; b < placed.length; b++) {
          const p = placed[a]!;
          const q = placed[b]!;
          const overlapX = Math.abs(p.x - q.x) < (p.width + q.width) / 2;
          const overlapY = Math.abs(p.y - q.y) < (p.size + q.size) * 0.5;
          expect(overlapX && overlapY).toBe(false);
        }
      }
      // Importance: cities, districts and landmarks are placed before any sign.
      expect([...kinds].sort((x, y) => x - y)).toEqual(kinds);
      for (const p of placed) expect(p.plate === true).toBe(LABEL_STYLES[all[p.candidate]!.kind].plate === true);
    }
    expect(withSigns).toBeGreaterThanOrEqual(3);
  });

  it("stops at the limit even when more buildings are large enough", () => {
    const eye: Vec3 = [c[0], 70, c[2] + 60];
    const view = labelView(eye, [c[0], 0, c[2] - 30], 3840, 2160);
    const signs = signCandidates(index, view, { limit: 400 });
    expect(signs.length).toBeGreaterThan(SIGN_MAX);
    const placed = placeLabels(signs, view, measure);
    expect(placed.length).toBeLessThanOrEqual(SIGN_MAX);
  });
});
