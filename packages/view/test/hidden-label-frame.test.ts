import { describe, expect, it } from "vitest";
import { Uniform } from "three";
import { buildCityIndex } from "../src/render/city-index.js";
import {
  DASH_GAP_PX,
  DASH_GLSL,
  DASH_PX,
  DASHED_RIM_PX,
  dashedRimInk,
  FrameKind,
  frameQuads,
} from "../src/render/label-frame.js";
import {
  HIDDEN_LIFT_COUNT,
  HIDDEN_SIGNS_MAX,
  hiddenLift,
  LABEL_STYLES,
  LabelKind,
  liftedAnchor,
  liftHiddenLabels,
  placeLabels,
  selectedCandidates,
  signCandidates,
  type LabelCandidate,
  type LabelView,
} from "../src/render/labels-layout.js";
import { pixelsPerMetre } from "../src/render/lod.js";
import type { Vec3 } from "../src/render/math.js";
import type { GlyphAtlas } from "../src/render/three/glyph-atlas.js";
import { LabelLayer } from "../src/render/three/labels.js";
import { LABEL_FRAGMENT } from "../src/render/three/shaders.js";
import { ThemeColors } from "../src/render/three/theme.js";
import { camera, gridCity } from "./helpers.js";

const measure = (text: string) => text.length * 0.55;

function labelView(eye: Vec3, target: Vec3, width = 1280, height = 720): LabelView {
  const cam = camera(eye, target, 45, width / height);
  return { viewProjection: cam.viewProjection, eye, width, height, pixelsPerMetre: pixelsPerMetre(height, cam.fovY) };
}

// The northern row of district 0, a low roof behind the rows of 25 m and 40 m south of it.
const { city, buildings } = gridCity();
const hidden = buildings[0]![1]!;
city.height[hidden] = 1.5;
const index = buildCityIndex(city);
const o = hidden * 4;
const roof: Vec3 = [city.lot[o]! + 3, 1.5, city.lot[o + 1]! + 3];
/** From the south, over the rows in front: the roof is hidden. */
const behind: Vec3 = [roof[0], 60, 150];
/** From the north, with nothing in front of the northern row: the roof is in sight. */
const free: Vec3 = [roof[0], 60, -80];
/** Low between the houses, south: hidden, and too far below the roofs in front to lift. */
const low: Vec3 = [roof[0], 2, 60];

describe("labels of hidden roofs have a dashed rim", () => {
  it("knows a hidden roof also where it cannot lift its name", () => {
    const anchor = selectedCandidates(index, [hidden])[0]!.anchor;
    expect(hiddenLift(index, behind, hidden, anchor)).toMatchObject({ occluded: true });
    expect(hiddenLift(index, behind, hidden, anchor).anchor).toEqual(liftedAnchor(index, behind, hidden, anchor));
    expect(hiddenLift(index, free, hidden, anchor)).toEqual({ occluded: false, anchor: null });
    expect(hiddenLift(index, low, hidden, anchor)).toEqual({ occluded: true, anchor: null });
  });

  it("marks the lifted name and its fallback, places it on a plate with a dashed rim and a dashed stem", () => {
    const selected = selectedCandidates(index, [hidden]);
    const lifted = liftHiddenLabels(index, selected, behind);
    expect(lifted.map((c) => [c.occluded, !!c.foot, !!c.fallback])).toEqual([
      [true, true, false],
      [true, false, true],
    ]);
    const placed = placeLabels(lifted, labelView(behind, [roof[0], 0, roof[2]]), measure);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ occluded: true, plate: true });
    const frame = frameQuads(placed[0]!);
    expect(frame.map((q) => [q.part, q.kind])).toEqual([
      ["stem", FrameKind.DashedStem],
      ["pin", FrameKind.Solid],
      ["rim", FrameKind.DashedRim],
      ["fill", FrameKind.Fill],
    ]);
    // On whole pixels, so every side of the rim is alike.
    for (const v of frame[2]!.rect) expect(Number.isInteger(v)).toBe(true);
  });

  it("keeps a name that cannot be lifted in its place, dashed", () => {
    const selected = selectedCandidates(index, [hidden]);
    const out = liftHiddenLabels(index, selected, low);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ occluded: true, anchor: selected[0]!.anchor });
    expect(out[0]!.foot).toBeUndefined();
  });

  it("draws the frame solid again from an eye that sees the roof, from the same candidates", () => {
    const selected = selectedCandidates(index, [hidden]);
    const first = placeLabels(liftHiddenLabels(index, selected, behind), labelView(behind, [roof[0], 0, roof[2]]), measure);
    expect(first[0]!.occluded).toBe(true);
    // The candidates kept between layouts (the selection) carry nothing of it: no mark can stay behind.
    expect(selected[0]!.occluded).toBeUndefined();
    expect(selected[0]!.foot).toBeUndefined();
    const again = liftHiddenLabels(index, selected, free);
    expect(again).toBe(selected);
    const second = placeLabels(again, labelView(free, [roof[0], 0, roof[2]]), measure);
    expect(second).toHaveLength(1);
    expect(second[0]!.occluded).toBeUndefined();
    // In sight the name of a building is a board on its two legs, with a solid rim.
    expect(frameQuads(second[0]!).map((q) => [q.part, q.kind])).toEqual([
      ["leg", FrameKind.Solid],
      ["leg", FrameKind.Solid],
      ["rim", FrameKind.Solid],
      ["fill", FrameKind.Fill],
    ]);
  });

  it("puts a badge of a hidden roof on a plate; a badge in sight stays without one", () => {
    const badge: LabelCandidate = { node: hidden, kind: LabelKind.Badge, text: "3 calls", anchor: selectedCandidates(index, [hidden])[0]!.anchor, extent: 0 };
    const hid = placeLabels(liftHiddenLabels(index, [badge], behind), labelView(behind, [roof[0], 0, roof[2]]), measure);
    expect(hid[0]).toMatchObject({ occluded: true, plate: true });
    const seen = placeLabels(liftHiddenLabels(index, [badge], free), labelView(free, [roof[0], 0, roof[2]]), measure);
    expect(seen[0]!.plate).toBeUndefined();
    expect(frameQuads(seen[0]!)).toEqual([]);
  });

  it("keeps the solid frame of a label in sight as it was", () => {
    const quads = frameQuads({ width: 40.3, size: 12.5, plate: true });
    expect(quads).toHaveLength(2);
    expect(quads[0]).toMatchObject({ part: "rim", kind: FrameKind.Solid, alpha: 0.45 });
    expect(quads[0]!.rect[2]).toBeCloseTo(quads[1]!.rect[2] + 2, 9);
  });
});

describe("signs of hidden roofs", () => {
  // Low and close: the tall rows hide the northern one.
  const view = labelView(behind, [roof[0], 0, 30]);

  it("are left out as before unless asked for, and come after all other signs, marked", () => {
    const before = signCandidates(index, view, { occlusionEye: behind });
    expect(before.some((c) => c.node === hidden)).toBe(false);
    const signs = signCandidates(index, view, { occlusionEye: behind, hidden: HIDDEN_SIGNS_MAX });
    const firstHidden = signs.findIndex((c) => c.occluded);
    expect(firstHidden).toBeGreaterThanOrEqual(0);
    expect(signs.slice(0, firstHidden)).toEqual(before);
    expect(signs.slice(firstHidden).every((c) => c.occluded)).toBe(true);
    expect(signs.length - firstHidden).toBeLessThanOrEqual(HIDDEN_SIGNS_MAX);
    expect(signCandidates(index, view, { occlusionEye: behind, hidden: 1 }).filter((c) => c.occluded)).toHaveLength(1);
    // Without an eye to test with, nothing is hidden.
    expect(signCandidates(index, view, { hidden: HIDDEN_SIGNS_MAX }).some((c) => c.occluded)).toBe(false);
  });

  it("stand lifted with a dashed rim or not at all, without a fallback", () => {
    const sign: LabelCandidate = { ...selectedCandidates(index, [hidden])[0]!, kind: LabelKind.Sign, occluded: true };
    const lifted = liftHiddenLabels(index, [sign], behind);
    expect(lifted).toHaveLength(1);
    expect(lifted[0]).toMatchObject({ occluded: true, foot: sign.anchor });
    // Too low to lift: gone, as before this lane.
    expect(liftHiddenLabels(index, [sign], low)).toEqual([]);
    // In sight after all at its anchor: gone as well (the sign test found the roof hidden).
    expect(liftHiddenLabels(index, [sign], free)).toEqual([]);
  });

  it("come after the selection and the badges in the budget of rays", () => {
    const selected = selectedCandidates(index, [hidden])[0]!;
    const sign: LabelCandidate = { ...selected, kind: LabelKind.Sign, occluded: true };
    const many = Array.from({ length: HIDDEN_LIFT_COUNT }, () => selected);
    const out = liftHiddenLabels(index, [...many, sign], behind);
    expect(out.some((c) => c.kind === LabelKind.Sign)).toBe(false);
    expect(out.filter((c) => c.kind === LabelKind.Selected && c.foot)).toHaveLength(HIDDEN_LIFT_COUNT);
  });

  it("count against the most signs per view and never take the place of a sign in sight", () => {
    const signs = signCandidates(index, view, { occlusionEye: behind, hidden: HIDDEN_SIGNS_MAX });
    const lifted = liftHiddenLabels(index, signs, behind);
    expect(lifted.some((c) => c.occluded)).toBe(true);
    const inSight = signs.filter((c) => !c.occluded);
    for (const max of [2, 4, 36]) {
      const styles = { ...LABEL_STYLES, [LabelKind.Sign]: { ...LABEL_STYLES[LabelKind.Sign], max } };
      const without = placeLabels(inSight, view, measure, null, 300, styles).map((p) => inSight[p.candidate]!.node);
      const placed = placeLabels(lifted, view, measure, null, 300, styles);
      expect(placed.length).toBeLessThanOrEqual(max);
      const nodes = placed.filter((p) => !p.occluded).map((p) => lifted[p.candidate]!.node);
      expect(nodes).toEqual(without);
    }
  });
});

describe("the dashes of a hidden roof's rim", () => {
  const w = 60;
  const h = 24;

  it("are counted in pixels from each corner, so every corner is closed and zooming changes nothing", () => {
    // Along the bottom side, from the left corner: a dash, a gap, a dash.
    const row = (y: number) => Array.from({ length: 2 * (DASH_PX + DASH_GAP_PX) }, (_, k) => dashedRimInk(k + 0.5, y, w, h) > 0);
    expect(row(0.5)).toEqual([...Array(DASH_PX).fill(true), ...Array(DASH_GAP_PX).fill(false), ...Array(DASH_PX).fill(true), ...Array(DASH_GAP_PX).fill(false)]);
    // Mirrored from the right corner, and the same on the top side.
    for (let k = 0; k < 14; k++) {
      expect(dashedRimInk(w - k - 0.5, 0.5, w, h)).toBe(dashedRimInk(k + 0.5, 0.5, w, h));
      expect(dashedRimInk(k + 0.5, h - 0.5, w, h)).toBe(dashedRimInk(k + 0.5, 0.5, w, h));
    }
    // Every corner inked; a wider plate (a longer name) has the same dashes near its corner.
    for (const [x, y] of [[0.5, 0.5], [w - 0.5, 0.5], [0.5, h - 0.5], [w - 0.5, h - 0.5]] as const) expect(dashedRimInk(x, y, w, h)).toBe(1);
    expect(row(0.5)).toEqual(Array.from({ length: 14 }, (_, k) => dashedRimInk(k + 0.5, 0.5, 2 * w, h) > 0));
  });

  it("are as wide as the rim and leave the plate inside alone", () => {
    expect(dashedRimInk(1.5, 0.5, w, h)).toBe(1);
    expect(dashedRimInk(1.5, 1.5, w, h)).toBeGreaterThan(0);
    expect(dashedRimInk(8.5, DASHED_RIM_PX + 0.5, w, h)).toBe(0);
    expect(dashedRimInk(w / 2, h / 2, w, h)).toBe(0);
  });

  it("are drawn by the label shader with the same numbers", () => {
    expect(LABEL_FRAGMENT).toContain(DASH_GLSL);
    expect(DASH_GLSL).toContain(`mod(along, ${(DASH_PX + DASH_GAP_PX).toFixed(1)})`);
  });
});

describe("the label layer follows the eye", () => {
  const glyph = { u0: 0.1, v0: 0.1, u1: 0.2, v1: 0.2, width: 0.5, height: 0.7, left: 0, top: 0.7, advance: 0.55 };
  const atlas = { size: 4, data: new Uint8Array(16), version: 0, measure, glyph: () => glyph } as unknown as GlyphAtlas;

  /** The kinds of the frame quads written by the last layout (`FrameKind`), glyphs left out. */
  function frameKinds(layer: LabelLayer): number[] {
    const uv = layer.mesh.geometry.getAttribute("aUv").array as Float32Array;
    const out: number[] = [];
    for (let i = 0; i < (layer.mesh.geometry as { instanceCount: number }).instanceCount; i++) if (uv[i * 4] === uv[i * 4 + 2]) out.push(uv[i * 4 + 1]!);
    return out;
  }

  it("draws the rim dashed while the roof is hidden and solid with the next layout once it is in sight", () => {
    const layer = new LabelLayer(index, atlas, new Uniform(0), new Uniform(0), new ThemeColors());
    const states = new Uint8Array(city.nodeCount);
    layer.setSelected([hidden]);
    const layout = (eye: Vec3) => layer.layout(labelView(eye, [roof[0], 0, roof[2]]), states, null, { eye, lod: null });
    layout(behind);
    expect(frameKinds(layer)).toContain(FrameKind.DashedRim);
    expect(frameKinds(layer)).toContain(FrameKind.DashedStem);
    layout(free);
    expect(frameKinds(layer)).not.toContain(FrameKind.DashedRim);
    expect(frameKinds(layer)).not.toContain(FrameKind.DashedStem);
    expect(frameKinds(layer)).toContain(FrameKind.Solid);
    // And back: nothing is kept from one layout to the next.
    layout(behind);
    expect(frameKinds(layer)).toContain(FrameKind.DashedRim);
    layer.dispose();
  });
});
