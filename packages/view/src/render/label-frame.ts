/**
 * The quads around the text of a label: the plate with its rim, and the stem down to a hidden roof.
 * A label whose roof is hidden behind another building (`PlacedLabel.occluded`) gets a dashed rim
 * and a dashed stem, as hidden edges are drawn; once the roof is in sight again, the next layout draws them solid.
 * Pure logic: the GPU side writes these quads as they are, and its shader draws the dashes (`LABEL_FRAGMENT`).
 *
 * A plate is drawn as a thing of the city: a board with round corners and a frame, on two legs where it stands on a
 * roof, with a soft shadow by day and a soft light around it at night (`FrameLook`). The light never moves.
 *
 * Rects are in CSS pixels relative to the label's anchor on screen (left, bottom, width, height; y up), as the label
 * shader takes them. The text box is `size` high and sits 0.9 em above the anchor.
 */

import { LABEL_LINE_HEIGHT, PLATE_PAD_X, PLATE_PAD_Y, type PlacedLabel } from "./labels-layout.js";

/**
 * What a quad without a glyph is: the shader reads it from the uv (u0 = u1, the kind in v). Fill of a plate, a solid rim
 * or stem, a dashed rim, a dashed stem.
 */
export const FrameKind = {
  Fill: 0,
  Solid: 1,
  DashedRim: 2,
  DashedStem: 3,
  /** Light around a board at night; it steps back while a lens asks, so only what the lens says glows then. */
  Glow: 4,
  /** The same light, kept while a lens asks: around the name of the selection and the words of the lens. */
  GlowKept: 5,
  /** Soft shadow under a board by day. */
  Shadow: 6,
} as const;
export type FrameKind = (typeof FrameKind)[keyof typeof FrameKind];

/** Radius of the corners of a board, CSS pixels. A dashed rim keeps square corners, where its dashes meet. */
export const BOARD_RADIUS_PX = 2.5;
/** Width of a leg of a board on a roof, and how far in from the ends of the board the legs stand at most. */
export const LEG_WIDTH_PX = 2;
export const LEG_INSET_PX = 9;
/** How far the shadow of a board reaches beyond it, and how far below the board it lies, CSS pixels. */
export const SHADOW_REACH_PX = 4;
export const SHADOW_DROP_PX = 1.5;

/** Width of a dashed rim around its plate, CSS pixels; the solid one is 1 px, under a plate that is not quite opaque. */
export const DASHED_RIM_PX = 2;
/** Part of a dashed rim that is inked across its width, CSS pixels: one full pixel and a half one next to the plate. */
export const DASHED_RIM_INK_PX = 1.5;
/** A dash and the gap after it, CSS pixels: in pixels, not metres, so the pattern holds still while zooming. */
export const DASH_PX = 4;
export const DASH_GAP_PX = 3;
/** On a stem: shorter, since a stem is thin and often only some 20 pixels long. */
export const STEM_DASH_PX = 3;
export const STEM_GAP_PX = 3;

export interface FrameQuad {
  rect: [number, number, number, number];
  kind: FrameKind;
  /** Share of the label's opacity. */
  alpha: number;
  /**
   * The fill of the plate is in the plate's colour and the shadow is dark; stem, pin, rim and legs are in the ink of
   * the label, and so is the light around it.
   */
  part: "stem" | "pin" | "rim" | "fill" | "leg" | "shadow" | "glow";
  /** Radius of the corners in pixels; absent: square. */
  radius?: number;
  /** A shadow or a light: how far it reaches beyond the board, in pixels (the quad is that much larger on every side). */
  reach?: number;
}

/** How the frame of a label is dressed (`label-look.ts`). All absent: a plain plate with a thin rim. */
export interface FrameLook {
  /** Width of the solid rim in pixels and its share of the ink's opacity. Default 1 and 0.45. */
  rim?: number;
  rimAlpha?: number;
  /** A soft shadow under the plate by day. */
  shadow?: boolean;
  /** Light around the plate at night: its opacity at the edge of the plate (0: none) and how far it reaches. */
  glow?: number;
  glowReach?: number;
  /** The light stays while a lens asks. */
  kept?: boolean;
}

/**
 * The quads behind the text of a placed label, in drawing order: stem and pin, then shadow, light, legs, rim and fill
 * of the plate. Empty for a label without plate and stem.
 */
export function frameQuads(label: Pick<PlacedLabel, "width" | "size" | "plate" | "drop" | "shift" | "stem" | "occluded" | "legs" | "lines">, look: FrameLook = {}): FrameQuad[] {
  const out: FrameQuad[] = [];
  const dashed = label.occluded === true;
  // A board on legs stands that much above the usual place of a label.
  const legs = label.legs ?? 0;
  const drop = (label.drop ?? 0) - legs;
  if (label.stem !== undefined) {
    const top = label.plate ? label.size * 0.28 - PLATE_PAD_Y - drop : label.size * 0.3 - drop;
    if (top + label.stem > 2) {
      // The stem, and a small square where it meets the roof: the pin of the name, solid in any case.
      out.push({ rect: [-1, -label.stem, 2, top + label.stem], kind: dashed ? FrameKind.DashedStem : FrameKind.Solid, alpha: 0.85, part: "stem" });
      out.push({ rect: [-2.5, -label.stem - 2.5, 5, 5], kind: FrameKind.Solid, alpha: 0.85, part: "pin" });
    }
  }
  if (label.plate) {
    let left = -label.width / 2 - PLATE_PAD_X + (label.shift ?? 0);
    let bottom = label.size * 0.9 - label.size * 0.62 - PLATE_PAD_Y - drop;
    let w = label.width + 2 * PLATE_PAD_X;
    // Further lines of a wrapped name stack upwards from the first.
    let h = label.size * 1.1 + 2 * PLATE_PAD_Y + ((label.lines?.length ?? 1) - 1) * label.size * LABEL_LINE_HEIGHT;
    if (dashed) {
      // On whole pixels (the shader snaps the anchor too), so the dashes are alike on every side.
      left = Math.round(left);
      bottom = Math.round(bottom);
      w = Math.round(w);
      h = Math.round(h);
    }
    const rim = dashed ? DASHED_RIM_PX : (look.rim ?? 1);
    const radius = dashed ? 0 : BOARD_RADIUS_PX;
    if (look.shadow) {
      const r = SHADOW_REACH_PX;
      out.push({ rect: [left - r, bottom - SHADOW_DROP_PX - r, w + 2 * r, h + 2 * r], kind: FrameKind.Shadow, alpha: 0.3, part: "shadow", radius, reach: r });
    }
    if ((look.glow ?? 0) > 0) {
      const r = look.glowReach ?? 6;
      out.push({ rect: [left - r, bottom - r, w + 2 * r, h + 2 * r], kind: look.kept ? FrameKind.GlowKept : FrameKind.Glow, alpha: look.glow!, part: "glow", radius: radius + rim, reach: r });
    }
    // The legs of a board in its place on its roof. A board that moved off its anchor (down, aside, onto a stem) has none.
    if (legs > 0 && label.stem === undefined && (label.drop ?? 0) === 0 && (label.shift ?? 0) === 0 && !dashed) {
      const inset = Math.min(LEG_INSET_PX, Math.round(w * 0.2));
      const x0 = Math.round(left + inset);
      const x1 = Math.round(left + w - inset - LEG_WIDTH_PX);
      // From the anchor on the roof up to just inside the board, so no gap shows under its frame.
      for (const x of [x0, x1]) out.push({ rect: [x, 0, LEG_WIDTH_PX, bottom + 1], kind: FrameKind.Solid, alpha: 0.6, part: "leg" });
    }
    // A dashed rim is drawn in the full ink: its gaps already make it lighter than a solid line.
    out.push({ rect: [left - rim, bottom - rim, w + 2 * rim, h + 2 * rim], kind: dashed ? FrameKind.DashedRim : FrameKind.Solid, alpha: dashed ? 0.9 : (look.rimAlpha ?? 0.45), part: "rim", ...(radius > 0 ? { radius: radius + rim } : {}) });
    out.push({ rect: [left, bottom, w, h], kind: FrameKind.Fill, alpha: 0.93, part: "fill", ...(radius > 0 ? { radius } : {}) });
  }
  return out;
}

/**
 * Is a point of a dashed rim inked? `x`, `y` in pixels from the bottom left of the rim's quad of `w` × `h`. Dashes run
 * from each corner along both sides of it, so every corner is closed; they meet in the middle of a side. The label
 * shader does the same (`LABEL_FRAGMENT`); this form is for the tests.
 */
export function dashedRimInk(x: number, y: number, w: number, h: number): number {
  const ex = Math.min(x, w - x);
  const ey = Math.min(y, h - y);
  const edge = Math.min(ex, ey);
  if (edge > DASHED_RIM_PX) return 0;
  // Along the side the point lies on, from its nearer corner.
  const along = ey < ex ? ex : ey;
  if (along % (DASH_PX + DASH_GAP_PX) >= DASH_PX) return 0;
  return Math.max(0, Math.min(1, DASHED_RIM_INK_PX - edge + 0.5));
}

/** The same test in GLSL, with the numbers of this module (`LABEL_FRAGMENT`). */
export const DASH_GLSL = /* glsl */ `
float dashedRimInk(vec2 p, vec2 size) {
  vec2 e = min(p, size - p);
  float edge = min(e.x, e.y);
  if (edge > ${DASHED_RIM_PX.toFixed(1)}) return 0.0;
  float along = e.y < e.x ? e.x : e.y;
  if (mod(along, ${(DASH_PX + DASH_GAP_PX).toFixed(1)}) >= ${DASH_PX.toFixed(1)}) return 0.0;
  return clamp(${DASHED_RIM_INK_PX.toFixed(1)} - edge + 0.5, 0.0, 1.0);
}
float dashedStemInk(vec2 p, vec2 size) {
  // From the roof up, so the dash at the pin is always there.
  return mod(p.y, ${(STEM_DASH_PX + STEM_GAP_PX).toFixed(1)}) < ${STEM_DASH_PX.toFixed(1)} ? 1.0 : 0.0;
}
`;

/**
 * Distance from a point to the edge of a box with round corners, in pixels: negative inside, positive outside. `x`,
 * `y` from the bottom left of the box of `w` × `h`. The label shader does the same (`BOX_GLSL`); this form is for the
 * tests.
 */
export function boxDistance(x: number, y: number, w: number, h: number, radius: number): number {
  const r = Math.min(radius, w / 2, h / 2);
  const qx = Math.abs(x - w / 2) - w / 2 + r;
  const qy = Math.abs(y - h / 2) - h / 2 + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** How much of a quad with round corners covers a pixel at this distance from its edge (`boxDistance`): 1 inside. */
export function boxCover(distance: number): number {
  return Math.max(0, Math.min(1, 0.5 - distance));
}

/**
 * The light around a board, or its shadow, at a distance outside the board: strongest at its edge, gone at `reach`,
 * falling off softly (squared), so it has no rim of its own. Under the board it is as strong as at the edge.
 */
export function softFall(distance: number, reach: number): number {
  const t = Math.max(0, Math.min(1, 1 - distance / reach));
  return t * t;
}

/** The same in GLSL (`LABEL_FRAGMENT`). */
export const BOX_GLSL = /* glsl */ `
float boxDistance(vec2 p, vec2 size, float radius) {
  float r = min(radius, 0.5 * min(size.x, size.y));
  vec2 q = abs(p - 0.5 * size) - 0.5 * size + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float boxCover(float distance) {
  return clamp(0.5 - distance, 0.0, 1.0);
}
float softFall(float distance, float reach) {
  float t = clamp(1.0 - distance / reach, 0.0, 1.0);
  return t * t;
}
`;
