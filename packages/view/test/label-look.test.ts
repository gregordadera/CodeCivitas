import { describe, expect, it } from "vitest";
import { Uniform } from "three";
import { buildCityIndex } from "../src/render/city-index.js";
import { flatLabelPaint } from "../src/render/flat/flat-paint.js";
import {
  BOARD_RADIUS_PX,
  BOX_GLSL,
  boxCover,
  boxDistance,
  FrameKind,
  frameQuads,
  LEG_WIDTH_PX,
  softFall,
} from "../src/render/label-frame.js";
import {
  GLOW_FIELD_EDGE,
  GLOW_STRENGTH,
  GlyphStyle,
  glyphStyle,
  GREY_SPREAD,
  LABEL_LOOKS,
  labelInks,
  LIT_CORE,
  plainLook,
  signTube,
  THIN_RIM,
  thinLook,
} from "../src/render/label-look.js";
import {
  LABEL_STYLES,
  labelCandidates,
  LabelKind,
  placeLabels,
  PLATE_PAD_Y,
  selectedCandidates,
  SIGN_LEGS_PX,
  signCandidates,
  SITE_LABEL_STYLES,
  type LabelCandidate,
  type LabelView,
} from "../src/render/labels-layout.js";
import { pixelsPerMetre } from "../src/render/lod.js";
import type { Vec3 } from "../src/render/math.js";
import { hexToBytes, THEME, THEME_NIGHT } from "../src/render/theme-data.js";
import type { GlyphAtlas } from "../src/render/three/glyph-atlas.js";
import { LabelLayer } from "../src/render/three/labels.js";
import { LABEL_FRAGMENT, LABEL_VERTEX } from "../src/render/three/shaders.js";
import { ThemeColors } from "../src/render/three/theme.js";
import { camera, gridCity, sampleCity } from "./helpers.js";

const measure = (text: string) => text.length * 0.55;

function labelView(eye: Vec3, target: Vec3, width = 1280, height = 720): LabelView {
  const cam = camera(eye, target, 45, width / height);
  return { viewProjection: cam.viewProjection, eye, width, height, pixelsPerMetre: pixelsPerMetre(height, cam.fovY) };
}

type Bytes = readonly [number, number, number];

/** Relative luminance and contrast as WCAG 2 defines them. */
function luminance([r, g, b]: Bytes): number {
  const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: Bytes, b: Bytes): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
function hue([r, g, b]: Bytes): number {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}
const mix = (a: Bytes, b: Bytes, t: number): Bytes => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const BOARD_DAY = hexToBytes(THEME.signPlate);
const BOARD_NIGHT = hexToBytes(THEME.signPlateDusk);
const WHITE: Bytes = [255, 255, 255];

describe("a sign on a roof is a board on two legs", () => {
  const { city, buildings } = gridCity();
  const index = buildCityIndex(city);
  const view = labelView([34, 40, 110], [34, 10, 34]);
  const node = buildings[0]![7]!;

  it("stands its legs above the place of a plate that is not on a roof, and the legs are part of its place", () => {
    const onRoof = selectedCandidates(index, [node])[0]!;
    expect(onRoof.roof).toBe(true);
    const { roof: _roof, ...loose } = onRoof;
    // From a little higher, so the name has room above its roof.
    const high = labelView([34, 90, 130], [34, 10, 34]);
    const board = placeLabels([onRoof], high, measure)[0]!;
    const plate = placeLabels([loose], high, measure)[0]!;
    expect(board.legs).toBe(SIGN_LEGS_PX);
    expect(plate.legs).toBeUndefined();
    expect(board.y).toBeCloseTo(plate.y - SIGN_LEGS_PX, 9);
    // In its usual place: the legs are not a move away from it.
    expect(board.drop).toBeUndefined();
    expect(plate.drop).toBeUndefined();
  });

  it("gives the signs of buildings and the names of landmarks a roof, names of areas none", () => {
    const signs = signCandidates(index, view);
    expect(signs.length).toBeGreaterThan(3);
    expect(signs.every((s) => s.roof === true)).toBe(true);
    for (const c of labelCandidates(index)) expect(c.roof === true).toBe(c.kind === LabelKind.Landmark);
    // Only plates stand on legs: a name without one never does, whatever its anchor.
    for (const kind of [LabelKind.Region, LabelKind.City, LabelKind.District, LabelKind.Badge]) expect(LABEL_STYLES[kind].legs).toBeUndefined();
    for (const kind of [LabelKind.Landmark, LabelKind.Selected, LabelKind.Sign]) expect(LABEL_STYLES[kind].legs).toBe(SIGN_LEGS_PX);
  });

  it("keeps the room of the legs free of other labels", () => {
    // A flat view where a point (x, y, 0) of -1..1 lands on the screen as it is, so places can be told to the pixel.
    const flat: LabelView = { viewProjection: Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), eye: [0, 0, 10], width: 1200, height: 600, pixelsPerMetre: 1 };
    const at = (x: number, y: number): Vec3 => [(x / flat.width) * 2 - 1, 1 - (y / flat.height) * 2, 0];
    const size = LABEL_STYLES[LabelKind.Selected].size;
    const half = size * 0.7 + PLATE_PAD_Y + 1;
    const board: LabelCandidate = { node: 1, kind: LabelKind.Selected, text: "Board", anchor: at(600, 300), extent: 0, roof: true };
    // A plate whose top edge would lie in the grid row right under the board: the row the legs stand in.
    const boardY = 300 - size * 0.9 - SIGN_LEGS_PX;
    const rowOfLegs = Math.floor((boardY + half + SIGN_LEGS_PX) / 12);
    expect(rowOfLegs).toBe(Math.floor((boardY + half) / 12) + 1);
    const wanted = rowOfLegs * 12 + 2 + half;
    const below: LabelCandidate = { node: 2, kind: LabelKind.Selected, text: "Below", anchor: at(600, wanted + size * 0.9), extent: 0 };
    const placed = placeLabels([board, below], flat, measure);
    expect(placed).toHaveLength(2);
    expect(placed[0]!.y).toBeCloseTo(boardY, 9);
    // It gives way (the name of a selection moves aside or below) instead of standing on the legs.
    expect(Math.abs(placed[1]!.y - wanted) > 1 || Math.abs(placed[1]!.x - 600) > 1).toBe(true);
    // The same plate under a plate without legs stands where it wanted to.
    const { roof: _roof, ...loose } = board;
    const control = placeLabels([{ ...loose, anchor: at(600, 300 - SIGN_LEGS_PX) }, below], flat, measure);
    expect(control[0]!.y).toBeCloseTo(boardY, 9);
    expect(control[1]!.y).toBeCloseTo(wanted, 9);
    expect(control[1]!.x).toBeCloseTo(600, 9);
  });

  it("draws two legs from the roof up into the board, and none where the board left its roof", () => {
    const label = { width: 60, size: 11.5, plate: true, legs: SIGN_LEGS_PX };
    const quads = frameQuads(label, LABEL_LOOKS[LabelKind.Sign]);
    const legs = quads.filter((q) => q.part === "leg");
    const fill = quads.find((q) => q.part === "fill")!;
    expect(legs).toHaveLength(2);
    for (const leg of legs) {
      expect(leg.kind).toBe(FrameKind.Solid);
      // From the anchor on the roof (y = 0) to just inside the board.
      expect(leg.rect[1]).toBe(0);
      expect(leg.rect[3]).toBeGreaterThan(fill.rect[1]);
      expect(leg.rect[3]).toBeLessThan(fill.rect[1] + 2);
      expect(leg.rect[2]).toBe(LEG_WIDTH_PX);
      // Under the board, on whole pixels, so they stay crisp.
      expect(Number.isInteger(leg.rect[0])).toBe(true);
      expect(leg.rect[0]).toBeGreaterThan(fill.rect[0]);
      expect(leg.rect[0] + leg.rect[2]).toBeLessThan(fill.rect[0] + fill.rect[2]);
    }
    // The board itself stands that much higher than a plate without legs.
    const flat = frameQuads({ width: 60, size: 11.5, plate: true }).find((q) => q.part === "fill")!;
    expect(fill.rect[1]).toBeCloseTo(flat.rect[1] + SIGN_LEGS_PX, 9);
    // Moved off its anchor: down, aside, on a stem, or with a hidden roof (dashed): no legs.
    for (const moved of [{ drop: 20 }, { drop: -8 }, { shift: 30 }, { stem: 40 }, { occluded: true }]) {
      expect(frameQuads({ ...label, ...moved }, LABEL_LOOKS[LabelKind.Sign]).some((q) => q.part === "leg")).toBe(false);
    }
  });
});

describe("the frame of a board", () => {
  it("has round corners, a frame as wide as its look says, a shadow by day and a light at night", () => {
    const label = { width: 60, size: 11.5, plate: true };
    const sign = frameQuads(label, LABEL_LOOKS[LabelKind.Sign]);
    expect(sign.map((q) => q.part)).toEqual(["shadow", "glow", "rim", "fill"]);
    const [shadow, glow, rim, fill] = sign as [(typeof sign)[0], (typeof sign)[0], (typeof sign)[0], (typeof sign)[0]];
    expect(shadow.kind).toBe(FrameKind.Shadow);
    expect(glow.kind).toBe(FrameKind.Glow);
    expect(fill.radius).toBe(BOARD_RADIUS_PX);
    expect(rim.radius).toBe(BOARD_RADIUS_PX + 1);
    // Shadow and light reach beyond the board on every side by their reach.
    expect(glow.rect[2]).toBeCloseTo(fill.rect[2] + 2 * glow.reach!, 9);
    expect(shadow.rect[1]).toBeLessThan(fill.rect[1] - shadow.reach!);
    // The name of the selection keeps its light while a lens asks; a sign does not.
    expect(frameQuads(label, LABEL_LOOKS[LabelKind.Selected]).find((q) => q.part === "glow")!.kind).toBe(FrameKind.GlowKept);
    // A wider frame for the selection and for landmarks.
    const selected = frameQuads(label, LABEL_LOOKS[LabelKind.Selected]);
    expect(selected.find((q) => q.part === "rim")!.rect[2]).toBeCloseTo(selected.find((q) => q.part === "fill")!.rect[2] + 4, 9);
  });

  it("gives a name of lower rank than a landmark (abroad, an agent) the thin frame of a sign, and keeps the rest", () => {
    const label = { width: 60, size: 12.5, plate: true };
    const landmark = LABEL_LOOKS[LabelKind.Landmark];
    const thin = thinLook(landmark);
    expect(thin.rim).toBe(THIN_RIM);
    expect(THIN_RIM).toBe(LABEL_LOOKS[LabelKind.Sign].rim);
    expect({ ...thin, rim: landmark.rim }).toEqual(landmark);
    const quads = frameQuads(label, thin);
    expect(quads.find((q) => q.part === "rim")!.rect[2]).toBeCloseTo(quads.find((q) => q.part === "fill")!.rect[2] + 2, 9);
    // A look whose frame is thin already, or that has none, stays as it is.
    expect(thinLook(LABEL_LOOKS[LabelKind.Sign])).toBe(LABEL_LOOKS[LabelKind.Sign]);
    expect(thinLook(LABEL_LOOKS[LabelKind.Region])).toBe(LABEL_LOOKS[LabelKind.Region]);
  });

  it("grows with the lines of a wrapped name", () => {
    const one = frameQuads({ width: 60, size: 13, plate: true }).find((q) => q.part === "fill")!;
    const three = frameQuads({ width: 60, size: 13, plate: true, lines: [{ text: "a.", width: 20 }, { text: "b.", width: 20 }, { text: "c", width: 10 }] }).find((q) => q.part === "fill")!;
    expect(three.rect[1]).toBe(one.rect[1]);
    expect(three.rect[3]).toBeCloseTo(one.rect[3] + 2 * 13 * 1.15, 9);
  });

  it("keeps the dashed rim of a hidden roof square and plain, so it reads as before", () => {
    const quads = frameQuads({ width: 60, size: 12.5, plate: true, occluded: true, legs: SIGN_LEGS_PX }, LABEL_LOOKS[LabelKind.Selected]);
    const rim = quads.find((q) => q.part === "rim")!;
    const fill = quads.find((q) => q.part === "fill")!;
    expect(rim.kind).toBe(FrameKind.DashedRim);
    expect(rim.radius).toBeUndefined();
    expect(fill.radius).toBeUndefined();
    expect(rim.alpha).toBe(0.9);
  });

  it("without a look is the plain plate it was", () => {
    expect(frameQuads({ width: 40, size: 12.5, plate: true }).map((q) => [q.part, q.kind, q.alpha])).toEqual([
      ["rim", FrameKind.Solid, 0.45],
      ["fill", FrameKind.Fill, 0.93],
    ]);
    expect(frameQuads({ width: 40, size: 13 }, LABEL_LOOKS[LabelKind.Badge])).toEqual([]);
  });

  it("measures round corners and soft light as the shader does", () => {
    // Inside, on the edge, outside; the corner is cut round.
    expect(boxDistance(30, 10, 60, 20, 2.5)).toBeLessThan(0);
    expect(boxDistance(0, 10, 60, 20, 2.5)).toBeCloseTo(0, 9);
    expect(boxDistance(-3, 10, 60, 20, 2.5)).toBeCloseTo(3, 9);
    expect(boxDistance(0, 0, 60, 20, 2.5)).toBeGreaterThan(0.9);
    expect(boxDistance(0, 0, 60, 20, 0)).toBeCloseTo(0, 9);
    expect(boxCover(-2)).toBe(1);
    expect(boxCover(0)).toBe(0.5);
    expect(boxCover(1)).toBe(0);
    // Strongest at the board, gone at its reach, and falling off without a step.
    expect(softFall(0, 8)).toBe(1);
    expect(softFall(8, 8)).toBe(0);
    expect(softFall(20, 8)).toBe(0);
    expect(softFall(4, 8)).toBeCloseTo(0.25, 9);
    expect(LABEL_FRAGMENT).toContain(BOX_GLSL);
  });
});

describe("the looks tell the kinds of labels apart", () => {
  it("frames the selection strongest, then cities and landmarks, then signs; regions and districts are letters without a board", () => {
    const rim = (kind: LabelKind) => (LABEL_LOOKS[kind].rim ?? 0) * (LABEL_LOOKS[kind].rimAlpha ?? 0);
    expect(rim(LabelKind.Selected)).toBeGreaterThan(rim(LabelKind.City));
    expect(rim(LabelKind.City)).toBeGreaterThanOrEqual(rim(LabelKind.Landmark));
    expect(rim(LabelKind.Landmark)).toBeGreaterThan(rim(LabelKind.Sign));
    // The name of a city is the largest board; on building land, where names wrap, it stays letters.
    expect(LABEL_STYLES[LabelKind.City].plate).toBe(true);
    expect(LABEL_STYLES[LabelKind.City].size).toBeGreaterThan(LABEL_STYLES[LabelKind.Landmark].size);
    expect(SITE_LABEL_STYLES[LabelKind.City].plate).toBeUndefined();
    for (const kind of [LabelKind.Region, LabelKind.District, LabelKind.Badge]) {
      expect(LABEL_STYLES[kind].plate).toBeUndefined();
      expect(LABEL_LOOKS[kind].rim).toBeUndefined();
      expect(LABEL_LOOKS[kind].glow).toBeUndefined();
    }
  });

  it("lights at night what is named, and while a lens asks only the selection and the words of the lens", () => {
    const lit = (Object.keys(LABEL_LOOKS) as unknown as string[]).map(Number).filter((k) => LABEL_LOOKS[k as LabelKind].lit);
    expect(lit).toEqual([LabelKind.City, LabelKind.Landmark, LabelKind.Badge, LabelKind.Selected, LabelKind.Sign]);
    const kept = (Object.keys(LABEL_LOOKS) as unknown as string[]).map(Number).filter((k) => LABEL_LOOKS[k as LabelKind].kept);
    expect(kept).toEqual([LabelKind.Badge, LabelKind.Selected]);
    expect(glyphStyle(LABEL_LOOKS[LabelKind.Sign], true)).toBe(GlyphStyle.Board | GlyphStyle.Lit);
    expect(glyphStyle(LABEL_LOOKS[LabelKind.Selected], true)).toBe(GlyphStyle.Board | GlyphStyle.Lit | GlyphStyle.Kept);
    expect(glyphStyle(LABEL_LOOKS[LabelKind.City], true, true)).toBe(GlyphStyle.Board | GlyphStyle.Lit | GlyphStyle.Tube);
    expect(glyphStyle(LABEL_LOOKS[LabelKind.District], false)).toBe(0);
    // A hidden roof puts any label on a plate: then it has no halo of its own either.
    expect(glyphStyle(LABEL_LOOKS[LabelKind.Badge], true) & GlyphStyle.Board).toBe(GlyphStyle.Board);
  });

  it("sets the wide capitals of a region apart, and counts their room in the width", () => {
    expect(LABEL_STYLES[LabelKind.Region].tracking).toBeGreaterThan(0);
    expect(SITE_LABEL_STYLES[LabelKind.Region].tracking).toBeUndefined();
    const region: LabelCandidate = { node: 1, kind: LabelKind.Region, text: "PAYMENTS", anchor: [110, 0, 55], extent: 4000 };
    const placed = placeLabels([region], labelView([110, 300, 400], [110, 0, 55]), measure)[0]!;
    const style = LABEL_STYLES[LabelKind.Region];
    expect(placed.tracking).toBeCloseTo(style.tracking! * style.size, 9);
    expect(placed.width).toBeCloseTo((measure("PAYMENTS") + style.tracking! * 7) * style.size, 9);
  });

  it("drops shadow and light at the lowest graphics level and keeps board and frame", () => {
    for (const kind of [LabelKind.Sign, LabelKind.Landmark, LabelKind.Selected]) {
      const plain = plainLook(LABEL_LOOKS[kind]);
      expect(plain).toEqual({ rim: LABEL_LOOKS[kind].rim, rimAlpha: LABEL_LOOKS[kind].rimAlpha });
      expect(frameQuads({ width: 60, size: 12, plate: true, legs: SIGN_LEGS_PX }, plain).map((q) => q.part)).toEqual(["leg", "leg", "rim", "fill"]);
    }
    expect(plainLook(LABEL_LOOKS[LabelKind.District])).toEqual({});
  });
});

describe("the inks of a label", () => {
  const base = { day: hexToBytes(THEME.labelSign), night: hexToBytes(THEME_NIGHT.labelSign!) };
  const project = hexToBytes("#92458b");
  const lens: Bytes = [201, 42, 42];

  it("keeps the colour of a lens on letters and frame, by day and at night", () => {
    for (const kind of [LabelKind.Sign, LabelKind.City, LabelKind.Selected, LabelKind.Badge]) {
      const inks = labelInks(kind, LABEL_LOOKS[kind], base, { color: lens }, project);
      expect(inks).toEqual({ day: lens, night: lens, rimDay: lens, rimNight: lens, tube: false });
    }
    const night: Bytes = [255, 138, 128];
    expect(labelInks(LabelKind.Sign, LABEL_LOOKS[LabelKind.Sign], base, { color: lens, colorNight: night }, project)).toEqual({ day: lens, night, rimDay: lens, rimNight: night, tube: false });
  });

  it("gives the sign of a building the colour of its project in its tube, and lit letters at night", () => {
    const tube = signTube(project);
    const inks = labelInks(LabelKind.Sign, LABEL_LOOKS[LabelKind.Sign], base, {}, project);
    expect(inks).toEqual({ day: base.day, night: tube.night, rimDay: tube.day, rimNight: tube.night, tube: true });
    // Without lit letters (the lowest level) the letters are the plain ink of the night; the frame keeps its colour.
    const plain = labelInks(LabelKind.Sign, plainLook(LABEL_LOOKS[LabelKind.Sign]), base, {}, project);
    expect(plain).toEqual({ day: base.day, night: base.night, rimDay: tube.day, rimNight: tube.night, tube: true });
    // The name of a city is framed in the colour of its project, and its letters glow in it at night.
    const city = labelInks(LabelKind.City, LABEL_LOOKS[LabelKind.City], base, {}, project);
    expect(city).toEqual({ day: base.day, night: tube.night, rimDay: tube.day, rimNight: tube.night, tube: true });
  });

  it("leaves landmarks, the selection, districts and regions in the ink of their kind", () => {
    for (const kind of [LabelKind.Landmark, LabelKind.Selected, LabelKind.District, LabelKind.Region, LabelKind.Badge]) {
      expect(labelInks(kind, LABEL_LOOKS[kind], base, {}, project)).toEqual({ day: base.day, night: base.night, rimDay: base.day, rimNight: base.night, tube: false });
    }
    expect(labelInks(LabelKind.Sign, LABEL_LOOKS[LabelKind.Sign], base, {}, null)).toEqual({ day: base.day, night: base.night, rimDay: base.day, rimNight: base.night, tube: false });
  });
});

describe("the tube of a sign reads on its board", () => {
  // The palettes the sample cities come with, and the corners of the colour space.
  const palette = [...new Set([...sampleCity("S").palette, ...sampleCity("M").palette, "#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#f2e9d0", "#101418"])].map((hex) => hexToBytes(hex));

  it("is dark enough on the light board by day and bright enough on the dark board at night", () => {
    expect(palette.length).toBeGreaterThan(10);
    for (const color of palette) {
      const tube = signTube(color);
      // A frame is not text: 3:1 is what a graphic needs. Lit letters are text: 4.5:1, and their whitened core more.
      expect(contrast(tube.day, BOARD_DAY)).toBeGreaterThanOrEqual(3);
      expect(contrast(tube.night, BOARD_NIGHT)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(mix(tube.night, WHITE, LIT_CORE), BOARD_NIGHT)).toBeGreaterThanOrEqual(7);
    }
  });

  it("keeps the hue of the project, and makes no colour out of a grey", () => {
    for (const color of palette) {
      const [r, g, b] = color;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      const tube = signTube(color);
      if (spread < GREY_SPREAD) {
        // A grey project: a cool white tube, not a hue the grey never had.
        expect(Math.max(...tube.night) - Math.min(...tube.night)).toBeLessThan(GREY_SPREAD);
        continue;
      }
      for (const lit of [tube.day, tube.night]) {
        const turn = Math.abs(hue(lit) - hue(color));
        expect(Math.min(turn, 360 - turn)).toBeLessThan(6);
      }
    }
  });

  it("is the plain ink of every sign in the theme: readable on its board by day and at night", () => {
    for (const key of ["labelSign", "labelLandmark", "labelSelected"] as const) {
      expect(contrast(hexToBytes(THEME[key]), BOARD_DAY)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hexToBytes(THEME_NIGHT[key]!), BOARD_NIGHT)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the light of the labels is still and stays in its place", () => {
  it("moves with nothing but the time of day: no clock in the label shader", () => {
    for (const source of [LABEL_FRAGMENT, LABEL_VERTEX]) {
      expect(source).not.toMatch(/uTime|uClock|uPulse|sin\(|cos\(/);
      const uniforms = [...source.matchAll(/uniform\s+\w+\s+(\w+)/g)].map((m) => m[1]);
      for (const u of uniforms) expect(["uAtlas", "uHalo", "uPlateDusk", "uNight", "uDusk", "uViewport"]).toContain(u);
    }
  });

  it("is off by day, and steps back while a lens asks unless the label keeps it", () => {
    // Letters and boards: lit by the night; kept light by night or dusk; the shadow only by day.
    expect(LABEL_FRAGMENT).toContain("(vStyle & 2) == 0 ? 0.0 : (vStyle & 4) != 0 ? max(uNight, uDusk) : uNight * (1.0 - uDusk)");
    expect(LABEL_FRAGMENT).toContain("vPlate > 6.5 ? 1.0 - max(uNight, uDusk) : vPlate > 5.5 ? max(uNight, uDusk) : uNight * (1.0 - uDusk)");
    // The numbers of the shader are those of the look.
    expect(LABEL_FRAGMENT).toContain(`smoothstep(${GLOW_FIELD_EDGE.toFixed(2)}, 0.75, sd)`);
    expect(LABEL_FRAGMENT).toContain(`${GLOW_STRENGTH.toFixed(2)} * lit`);
    expect(LABEL_FRAGMENT).toContain(`${LIT_CORE.toFixed(2)} * lit`);
    // Weak and narrow: the light of a letter never reaches the opacity of the letter, and ends inside the glyph's cell.
    expect(GLOW_STRENGTH).toBeLessThan(0.8);
    expect(GLOW_FIELD_EDGE).toBeGreaterThan(0.05);
    // While a lens asks, the colour of a project turns plain on letters and frames: only the lens speaks in colours.
    expect(LABEL_FRAGMENT).toContain("if ((vStyle & 8) != 0) lightInk = 0.0;");
    // A light around a board never covers what stands behind it.
    for (const look of Object.values(LABEL_LOOKS)) expect(look.glow ?? 0).toBeLessThanOrEqual(0.4);
  });
});

describe("the label layer dresses its labels", () => {
  const glyph = { u0: 0.1, v0: 0.1, u1: 0.2, v1: 0.2, width: 0.5, height: 0.7, left: 0, top: 0.7, advance: 0.55 };
  const atlas = { size: 4, data: new Uint8Array(16), version: 0, measure, glyph: () => glyph } as unknown as GlyphAtlas;
  const { city, buildings } = gridCity();
  city.palette = ["#888888", "#92458b", "#7fae8a"];
  const index = buildCityIndex(city);
  const view = labelView([34, 40, 110], [34, 10, 34]);
  const states = new Uint8Array(city.nodeCount);

  interface Written {
    kinds: number[];
    styles: Set<number>;
    rims: number[][];
    rimsNight: number[][];
    glyphNight: number[][];
  }

  /** What the last layout wrote: kinds of the quads without a glyph, glyph styles, and colours of solid rims with round corners. */
  function written(layer: LabelLayer): Written {
    const g = layer.mesh.geometry;
    const uv = g.getAttribute("aUv").array as Float32Array;
    const color = g.getAttribute("aColor").array as Uint8Array;
    const night = g.getAttribute("aNight").array as Uint8Array;
    const out: Written = { kinds: [], styles: new Set(), rims: [], rimsNight: [], glyphNight: [] };
    for (let i = 0; i < (g as unknown as { instanceCount: number }).instanceCount; i++) {
      if (uv[i * 4] === uv[i * 4 + 2]) {
        out.kinds.push(uv[i * 4 + 1]!);
        // A solid quad with round corners is a rim (legs and stems are square).
        if (uv[i * 4 + 1] === FrameKind.Solid && uv[i * 4]! > 0) {
          out.rims.push([...color.slice(i * 4, i * 4 + 3)]);
          out.rimsNight.push([...night.slice(i * 4, i * 4 + 3)]);
        }
      } else {
        out.styles.add(night[i * 4 + 3]!);
        out.glyphNight.push([...night.slice(i * 4, i * 4 + 3)]);
      }
    }
    return out;
  }

  it("writes boards with shadow and light, lit letters, and the tube in the colour of the project", () => {
    const layer = new LabelLayer(index, atlas, new Uniform(0), new Uniform(0), new ThemeColors());
    layer.layout(view, states, { lod: null, occlusionEye: null });
    expect(layer.placedByKind[LabelKind.Sign]).toBeGreaterThan(3);
    const w = written(layer);
    expect(w.kinds).toContain(FrameKind.Shadow);
    expect(w.kinds).toContain(FrameKind.Glow);
    expect(w.styles.has(GlyphStyle.Board | GlyphStyle.Lit | GlyphStyle.Tube)).toBe(true);
    const tube = signTube(hexToBytes("#92458b"));
    expect(w.rims.length).toBeGreaterThan(3);
    for (const rim of w.rims) expect(rim).toEqual(tube.day);
    for (const rim of w.rimsNight) expect(rim).toEqual(tube.night);
    // Still one mesh, one material: the dress costs no draw call.
    expect(layer.mesh.material).not.toBeInstanceOf(Array);
    layer.dispose();
  });

  it("keeps the colour of a mark in the code on the whole sign", () => {
    const layer = new LabelLayer(index, atlas, new Uniform(0), new Uniform(0), new ThemeColors());
    const node = buildings[0]![7]!;
    layer.setMarks(new Map([[node, { text: "[Obsolete]", color: [201, 42, 42], colorNight: [255, 138, 128] }]]));
    layer.setSelected([]);
    layer.layout(view, states, { lod: null, occlusionEye: null });
    const w = written(layer);
    expect(w.rims.some((rim) => rim.join() === "201,42,42")).toBe(true);
    expect(w.rimsNight.some((rim) => rim.join() === "255,138,128")).toBe(true);
    expect(w.glyphNight.some((c) => c.join() === "255,138,128")).toBe(true);
    layer.dispose();
  });

  it("frames the names abroad and of agents thinner than other landmarks, also at the lowest graphics level", () => {
    /** How much wider than its board the frame of the tag in this ink is drawn, in pixels. */
    const frameGrowth = (layer: LabelLayer, ink: Bytes): number => {
      const g = layer.mesh.geometry;
      const uv = g.getAttribute("aUv").array as Float32Array;
      const rect = g.getAttribute("aRect").array as Float32Array;
      const color = g.getAttribute("aColor").array as Uint8Array;
      const n = (g as unknown as { instanceCount: number }).instanceCount;
      for (let i = 0; i + 1 < n; i++) {
        const rim = uv[i * 4] === uv[i * 4 + 2] && uv[i * 4 + 1] === FrameKind.Solid && uv[i * 4]! > 0;
        if (rim && color.slice(i * 4, i * 4 + 3).join() === ink.join()) return rect[i * 4 + 2]! - rect[(i + 1) * 4 + 2]!;
      }
      return Number.NaN;
    };
    const anchor = [34, 10, 34] as Vec3;
    for (const effects of [true, false]) {
      for (const thin of [false, true]) {
        const layer = new LabelLayer(index, atlas, new Uniform(0), new Uniform(0), new ThemeColors());
        layer.setEffects(effects);
        layer.setTags([{ text: "vendor", anchor, extent: 40, color: "#123456", colorNight: "#abcdef", ...(thin ? { thin } : {}) }]);
        layer.layout(view, states, { lod: null, occlusionEye: null });
        expect(frameGrowth(layer, hexToBytes("#123456"))).toBeCloseTo(thin ? 2 * THIN_RIM : 2 * LABEL_LOOKS[LabelKind.Landmark].rim!, 5);
        layer.dispose();
      }
    }
  });

  it("at the lowest graphics level writes no shadow, no light and no lit letters, and as many labels", () => {
    const layer = new LabelLayer(index, atlas, new Uniform(0), new Uniform(0), new ThemeColors());
    layer.layout(view, states, { lod: null, occlusionEye: null });
    const count = layer.count;
    const full = written(layer);
    layer.setEffects(false);
    layer.layout(view, states, { lod: null, occlusionEye: null });
    const plain = written(layer);
    expect(layer.count).toBe(count);
    for (const kind of [FrameKind.Shadow, FrameKind.Glow, FrameKind.GlowKept]) expect(plain.kinds).not.toContain(kind);
    for (const style of plain.styles) expect(style & GlyphStyle.Lit).toBe(0);
    expect(plain.kinds.length).toBeLessThan(full.kinds.length);
    // Boards, frames and legs are all there.
    expect(plain.kinds.filter((k) => k === FrameKind.Fill)).toHaveLength(full.kinds.filter((k) => k === FrameKind.Fill).length);
    // The plain letters of the night, not the light of a tube.
    for (const c of plain.glyphNight) expect(c).not.toEqual(signTube(hexToBytes("#92458b")).night);
    layer.setEffects(true);
    layer.layout(view, states, { lod: null, occlusionEye: null });
    expect(written(layer).kinds).toContain(FrameKind.Glow);
    layer.dispose();
  });
});

describe("the labels of the 2D map wear the same dress", () => {
  const day = { night: false, dusk: false };
  const night = { night: true, dusk: false };
  const dusk = { night: false, dusk: true };
  const project: Bytes = hexToBytes("#92458b");
  const css = (c: Bytes, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  it("frames a sign in its tube, with a shadow by day and a light at night", () => {
    const tube = signTube(project);
    const byDay = flatLabelPaint(LabelKind.Sign, true, day, undefined, project);
    expect(byDay.rim).toBe(css(tube.day, LABEL_LOOKS[LabelKind.Sign].rimAlpha));
    expect(byDay.shadow).toBe(true);
    expect(byDay.glow).toBeUndefined();
    expect(byDay.light).toBeUndefined();
    expect(byDay.ink).toBe(THEME.labelSign);
    const atNight = flatLabelPaint(LabelKind.Sign, true, night, undefined, project);
    expect(atNight.rim).toBe(css(tube.night, LABEL_LOOKS[LabelKind.Sign].rimAlpha));
    expect(atNight.shadow).toBe(false);
    expect(atNight.glow?.reach).toBe(LABEL_LOOKS[LabelKind.Sign].glowReach);
    expect(atNight.light).toBe(css(tube.night, 0.8));
  });

  it("frames the selection and landmarks wider than a sign", () => {
    expect(flatLabelPaint(LabelKind.Selected, true, day, undefined, null).rimWidth).toBeGreaterThan(flatLabelPaint(LabelKind.Sign, true, day, undefined, project).rimWidth);
    expect(flatLabelPaint(LabelKind.Landmark, true, day, undefined, null).rimWidth).toBe(2);
    // A name abroad or of an agent has the thin frame of a sign, by day and at night.
    expect(flatLabelPaint(LabelKind.Landmark, true, day, undefined, null, true).rimWidth).toBe(THIN_RIM);
    expect(flatLabelPaint(LabelKind.Landmark, true, night, undefined, null, true).rimWidth).toBe(THIN_RIM);
    expect(flatLabelPaint(LabelKind.Landmark, true, night, undefined, null, true).glow).toEqual(flatLabelPaint(LabelKind.Landmark, true, night, undefined, null).glow);
    expect(flatLabelPaint(LabelKind.Selected, true, day, undefined, null).rim).toBe(css(hexToBytes(THEME.labelSelected), LABEL_LOOKS[LabelKind.Selected].rimAlpha));
  });

  it("keeps the colour of a lens, and while a lens asks lights only what keeps its light", () => {
    const lens: Bytes = [242, 194, 48];
    const badge = flatLabelPaint(LabelKind.Badge, false, dusk, lens, null);
    expect(badge.light).toBe(css(lens, 0.8));
    expect(flatLabelPaint(LabelKind.Sign, true, day, lens, project).rim).toBe(css(lens, LABEL_LOOKS[LabelKind.Sign].rimAlpha));
    // The name of a city is lit at night in the colour of its project, and steps back at dusk.
    expect(flatLabelPaint(LabelKind.City, true, night, undefined, project).light).toBe(css(signTube(project).night, 0.8));
    expect(flatLabelPaint(LabelKind.City, true, night, undefined, project).rim).toBe(css(signTube(project).night, LABEL_LOOKS[LabelKind.City].rimAlpha));
    const cityAtDusk = flatLabelPaint(LabelKind.City, true, dusk, undefined, project);
    expect(cityAtDusk.light).toBeUndefined();
    expect(cityAtDusk.glow).toBeUndefined();
    // The colour of the project is gone from its frame while a lens asks.
    expect(cityAtDusk.rim).toBe(flatLabelPaint(LabelKind.City, true, dusk, undefined, null).rim);
    expect(cityAtDusk.rim).not.toBe(flatLabelPaint(LabelKind.City, true, night, undefined, project).rim);
    expect(flatLabelPaint(LabelKind.Landmark, true, dusk, undefined, null).glow).toBeUndefined();
    expect(flatLabelPaint(LabelKind.Selected, true, dusk, undefined, null).glow).toBeDefined();
    // Districts and regions are never lit.
    for (const kind of [LabelKind.District, LabelKind.Region]) for (const light of [day, night, dusk]) expect(flatLabelPaint(kind, false, light, undefined, project).light).toBeUndefined();
  });
});
