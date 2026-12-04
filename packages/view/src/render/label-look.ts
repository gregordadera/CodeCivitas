/**
 * How each kind of label is dressed, so that it reads as a thing of the city and the kinds read apart: the name of a
 * building is a billboard on its roof, the name of a landmark a larger one with a strong frame, the name of the
 * selection one framed in the accent of the selection; the name of a city is the largest board, framed in the colour
 * of its project; the names of districts and regions stay quiet letters. Pure data; the 3D city and the 2D map both
 * read it.
 *
 * By day a board is a plate with a frame and a shadow. At night its letters and its frame are lit, with a soft light
 * around them: neon. The light is still (nothing blinks), it is in the ink the kind has anyway (no colour is added, so
 * none can be taken for the colour of a lens), and while a lens asks only the selection and the words of the lens keep
 * it: then the data glows and the names step back.
 */

import type { FrameLook } from "./label-frame.js";
import { LabelKind } from "./labels-layout.js";

export interface LabelLook extends FrameLook {
  /** The letters are lit at night: a brighter core and a soft light around each letter. */
  lit?: boolean;
}

export const LABEL_LOOKS: Record<LabelKind, LabelLook> = {
  [LabelKind.Region]: {},
  [LabelKind.City]: { rim: 2, rimAlpha: 0.85, shadow: true, glow: 0.3, glowReach: 8, lit: true },
  [LabelKind.District]: {},
  [LabelKind.Landmark]: { rim: 2, rimAlpha: 0.8, shadow: true, glow: 0.3, glowReach: 8, lit: true },
  [LabelKind.Badge]: { lit: true, kept: true },
  [LabelKind.Selected]: { rim: 2, rimAlpha: 0.95, shadow: true, glow: 0.34, glowReach: 8, lit: true, kept: true },
  [LabelKind.Sign]: { rim: 1, rimAlpha: 0.85, shadow: true, glow: 0.3, glowReach: 8, lit: true },
};

/** The frame of a name of lower rank than its kind (`LabelCandidate.thin`): that of a sign. */
export const THIN_RIM = 1;

/** The look of a name of lower rank than its kind (`LabelCandidate.thin`): the same, with the thin frame of a sign. */
export function thinLook(look: LabelLook): LabelLook {
  return look.rim !== undefined && look.rim > THIN_RIM ? { ...look, rim: THIN_RIM } : look;
}

/** The lowest graphics level: boards, frames and legs as they are, without shadow and light, which mean nothing. */
export function plainLook(look: LabelLook): LabelLook {
  const out: LabelLook = {};
  if (look.rim !== undefined) out.rim = look.rim;
  if (look.rimAlpha !== undefined) out.rimAlpha = look.rimAlpha;
  return out;
}

type Bytes = readonly [number, number, number];

/**
 * The tube of a sign: the frame of its board, which at night is a neon tube, and the light of its letters. It has the
 * colour of the building it names, which is the colour of its project, so a street at night tells its projects apart
 * as it does by day. `day` is that colour, dark enough to show on the light board; `night` the same hue, bright and
 * strong as a lit tube is. A grey (a project without a colour of its own) stays grey: a cool white tube.
 */
export function signTube(color: Bytes): { day: [number, number, number]; night: [number, number, number] } {
  const [h, s, l] = toHsl(color);
  const grey = Math.max(...color) - Math.min(...color) < GREY_SPREAD;
  let day = fromHsl(h, s, Math.min(l, 0.42));
  // A light hue (a yellow) is darkened until its frame shows on the light board.
  while (luminance(day) > TUBE_DAY_LUMINANCE) day = [Math.round(day[0] * 0.9), Math.round(day[1] * 0.9), Math.round(day[2] * 0.9)];
  let night = grey ? fromHsl(h, Math.min(s, 0.1), 0.86) : fromHsl(h, Math.max(s, 0.7), 0.74);
  // A dark hue (a blue) is lightened until its letters read on the dark board.
  while (luminance(night) < TUBE_NIGHT_LUMINANCE) night = [Math.round(night[0] + (255 - night[0]) * 0.1), Math.round(night[1] + (255 - night[1]) * 0.1), Math.round(night[2] + (255 - night[2]) * 0.1)];
  return { day, night };
}

/** A colour whose channels differ by less than this counts as a grey: its tube is a cool white, not a hue the grey never had. */
export const GREY_SPREAD = 30;
/** Most a tube is lit by day (relative luminance): a contrast of 3 to 1 on the white board, as a frame needs. */
const TUBE_DAY_LUMINANCE = 0.29;
/** Least a tube is lit at night: a contrast of 4.5 to 1 on the dark board, as letters need. */
const TUBE_NIGHT_LUMINANCE = 0.24;

/** Relative luminance of a colour, 0 black to 1 white. */
function luminance([r, g, b]: Bytes): number {
  const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** The inks of a label: its letters and the frame of its board, by day and at night, as bytes. */
export interface LabelInks {
  day: Bytes;
  night: Bytes;
  rimDay: Bytes;
  rimNight: Bytes;
  /**
   * Frame and night letters are the tube in the colour of the project. While a lens asks they turn plain (the shader
   * does it, `GlyphStyle.Tube`), so no colour of a project stands beside the colours of the lens.
   */
  tube: boolean;
}

/**
 * Which inks a label is drawn in. `base` is the ink of its kind, `own` a colour the label brings (a lens, a mark in
 * the code): that one always wins, by day and at night, on letters and frame, so the colour of a lens stays the
 * colour of the lens. `project` is the colour of the node in the city: the sign of a building and the name of a city
 * carry it in their frame, and at night, where the letters are lit (`look.lit`), they glow in it (`signTube`).
 */
export function labelInks(kind: LabelKind, look: LabelLook, base: { day: Bytes; night: Bytes }, own: { color?: Bytes | undefined; colorNight?: Bytes | undefined }, project: Bytes | null): LabelInks {
  const day = own.color ?? base.day;
  let night = own.colorNight ?? own.color ?? base.night;
  const tube = own.color === undefined && project !== null && (kind === LabelKind.Sign || kind === LabelKind.City) ? signTube(project) : null;
  if (tube && look.lit) night = tube.night;
  const rim = tube ?? { day, night };
  return { day, night, rimDay: rim.day, rimNight: rim.night, tube: tube !== null };
}

/** How far the core of a lit letter is whitened: a tube is brightest in its middle. The shader does the same. */
export const LIT_CORE = 0.6;

function toHsl([r8, g8, b8]: Bytes): [number, number, number] {
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/**
 * The light around a lit letter, read from the distance field of the glyph atlas: it is gone where the field has this
 * value (the edge of a letter is at 0.75, and the field falls by 0.1 per pixel of the 32 pixel glyphs, so some 0.2 em
 * out), and has this opacity at the letter. Narrow and weak enough that the gaps between letters stay open.
 */
export const GLOW_FIELD_EDGE = 0.12;
export const GLOW_STRENGTH = 0.7;

/**
 * What the shader has to know about a glyph, as bits (`LABEL_FRAGMENT`): it stands on a board (no halo of its own),
 * it is lit at night, its light stays while a lens asks, its colour at night is the tube of its project (which turns
 * plain while a lens asks). The frame of a board carries the last bit as well.
 */
export const GlyphStyle = { Board: 1, Lit: 2, Kept: 4, Tube: 8 } as const;

export function glyphStyle(look: LabelLook, plate: boolean, tube = false): number {
  return (plate ? GlyphStyle.Board : 0) | (look.lit ? GlyphStyle.Lit : 0) | (look.lit && look.kept ? GlyphStyle.Kept : 0) | (tube ? GlyphStyle.Tube : 0);
}
