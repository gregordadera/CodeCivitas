/**
 * Colours of the 2D map: the same city as the 3D view paints it, seen from above, in one flat colour per
 * thing. The rules are those of the shaders (`three/building-shaders.ts`, `three/dusk.ts`,
 * `three/landscape-shaders.ts`), reduced to what a flat map can show: no light from the side, no windows, no fog. What
 * the 3D city shows as height the map shows as brightness, as the map from above of the 3D view does.
 *
 * Plain numbers and strings, no DOM, no three.js; tested in Node.
 */

import { DEFAULT_SCENERY, Flag, type Scenery } from "@codecivitas/core";
import { daylightAxes, DEEP_DUSK } from "../daylight.js";
import { Ground, SurfaceFlag } from "../landscape.js";
import { DUSK, DUSK_LAND, deepDusk, THEME, themePair, type ThemeColor } from "../theme-data.js";
import { landPair, nightTone, TOWN_DUSK, townRgb, type LAND_COLORS, type Rgb } from "../town-colors.js";
import { NodeState, type Daylight } from "../types.js";
import { LABEL_LOOKS, labelInks, LIT_CORE, thinLook } from "../label-look.js";
import { LabelKind } from "../labels-layout.js";

export type Rgb3 = [number, number, number];

/** How the map is lit: the two axes of the time of day (`daylight.ts`). */
export interface FlatLight {
  /** Dark mode. */
  night: boolean;
  /** A lens asks a question: the city steps back, the data glows. */
  dusk: boolean;
  /** The scenery the land is painted in; absent: the default scenery. */
  scenery?: Scenery;
}

export function flatLight(daylight: Daylight, scenery: Scenery = DEFAULT_SCENERY): FlatLight {
  const a = daylightAxes(daylight);
  const light = { night: a.night === 1, dusk: a.dusk === 1 };
  return scenery === DEFAULT_SCENERY ? light : { ...light, scenery };
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function scaleRgb(c: Rgb, k: number): Rgb3 {
  return [c[0] * k, c[1] * k, c[2] * k];
}

/** "#rrggbb" of a colour, each channel rounded and kept within a byte. */
export function hexOf(c: Rgb): string {
  const v = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0");
  return `#${v(c[0])}${v(c[1])}${v(c[2])}`;
}

const WHITE: Rgb = [255, 255, 255];
const grey = (c: Rgb): Rgb3 => {
  const g = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
  return [g, g, g];
};
const unit = (c: readonly number[]): Rgb3 => [c[0]! * 255, c[1]! * 255, c[2]! * 255];

/** A colour of the theme for the appearance, in a scenery (the open land, the water and the sky follow it). */
export function themeColor(key: ThemeColor, night: boolean, scenery: Scenery = DEFAULT_SCENERY): string {
  const pair = themePair(key, scenery);
  return night ? pair.night : pair.day;
}

/** Ground outside the land: the sky at the horizon of the 3D city, so the land lies where it lies in the city. */
export function outsideColor(light: FlatLight): string {
  if (light.dusk) return light.night ? DUSK.deepSky : DUSK.sky;
  return themeColor("sky", light.night, light.scenery);
}

/**
 * The open land between the cities: a meadow, or what the scenery makes of it; at dusk the blue hour, deeper in dark
 * mode, the same in every scenery.
 */
export function landColor(light: FlatLight): string {
  if (light.dusk) return hexOf(scaleRgb(unit(light.night ? DUSK_LAND.deep : DUSK_LAND.hour), light.night ? DEEP_DUSK : 1));
  return themeColor("meadow", light.night, light.scenery);
}

/**
 * Brightness of a roof by its height, as the map from above of the 3D view shows it (`uFlat` in the building
 * shader): the tallest building about an eighth brighter than the mean, the lowest about an eighth darker.
 */
export function heightShade(height: number, tallest: number): number {
  const share = tallest > 0 ? Math.min(1, Math.max(0, height / tallest)) : 0;
  return 1 + 0.26 * Math.sqrt(share) - 0.14;
}

/**
 * The colour of a building on the map: its colour from the palette, greyed for test code, paler when abstract, and
 * then what its state says, as in the 3D city. `shade` is `heightShade`.
 *
 * - Day and night: dimmed towards the ground, highlighted towards yellow, selected towards orange, hovered lighter. At
 *   night the colours of the model are graded like the buildings of the night city; what stands out keeps its light.
 * - Dusk (a lens asks): a dark silhouette, darker still when dimmed; highlighted in its own colour, selected nearly
 *   white. In dark mode the dusk is deeper.
 */
export function buildingColor(raw: Rgb, flags: number, state: number, light: FlatLight, shade = 1): Rgb3 {
  let c: Rgb3 = [raw[0], raw[1], raw[2]];
  let tone = 1;
  if (flags & Flag.Test) c = mixRgb(c, grey(c), 0.75);
  if (flags & Flag.Abstract) c = mixRgb(c, WHITE, 0.4);
  if (flags & Flag.NotAnalyzed) tone = 0;
  if (state & NodeState.Dimmed) {
    c = mixRgb(c, townRgb(themeColor("dim", light.night)), 0.8);
    tone = 0;
  }
  if (state & NodeState.Highlighted) {
    c = mixRgb(c, townRgb(THEME.highlight), 0.55);
    tone = 0.3;
  }
  if (state & NodeState.Selected) {
    c = mixRgb(c, townRgb(THEME.select), 0.75);
    tone = 0.12;
  }
  if (state & NodeState.Hovered) {
    c = mixRgb(c, WHITE, 0.22);
    tone *= 0.6;
  }
  if (light.dusk) {
    const depth = light.night ? DEEP_DUSK : 1;
    let dark: Rgb3;
    if (state & NodeState.Selected) dark = unit([1, 0.96, 0.88]);
    else if (state & NodeState.Highlighted) dark = [raw[0], raw[1], raw[2]];
    else if (state & NodeState.Dimmed) dark = scaleRgb(mixRgb(unit([0.085, 0.105, 0.14]), raw, 0.04), depth);
    else dark = scaleRgb(mixRgb(unit([0.15, 0.185, 0.24]), raw, 0.14), depth);
    if (state & NodeState.Hovered) dark = mixRgb(dark, WHITE, 0.25);
    // What glows keeps its light; the dark rest keeps a little of its height.
    const glow = (state & (NodeState.Highlighted | NodeState.Selected)) !== 0;
    return scaleRgb(dark, glow ? 1 : 1 + (shade - 1) * 0.6);
  }
  if (light.night && tone > 0) c = mixRgb(c, nightTone(c), tone);
  return scaleRgb(c, shade);
}

/** The colour a dimmed thing of the landscape is mixed towards (`uMuted` of the landscape shader). */
function muted(light: FlatLight): Rgb {
  return townRgb(themeColor("land", light.night));
}

const landRgb = (key: keyof typeof LAND_COLORS, night: boolean, scenery: Scenery): Rgb => {
  const p = landPair(key, scenery);
  return townRgb(night ? p.night : p.day);
};
const duskOf = (hex: string, night: boolean): Rgb => townRgb(night ? deepDusk(hex) : hex);

/**
 * The colour of a flat piece of the landscape or of the land abroad (`LandSurfaces`), by its kind and flags: water,
 * forest, rock, roads, bridges, ferries, the harbour, the neighbour countries. A way against the flow takes the
 * warning colour, one in a cycle the red of a cycle (the 3D city stripes them; the map tints them, and its legend
 * names both). `extra` is the colour of a package lot. For a ferry line it is the ink of its dashed line (see
 * `isDashedGround`). Null for a kind the map does not know.
 */
export function surfaceColor(kind: number, flags: number, light: FlatLight, dimmed = false, extra?: Rgb): Rgb3 | null {
  const n = light.night;
  const scenery = light.scenery ?? DEFAULT_SCENERY;
  const pair = (key: keyof typeof LAND_COLORS, night: boolean): Rgb => landRgb(key, night, scenery);
  let c: Rgb;
  let dark: Rgb = duskOf(TOWN_DUSK.stone, n);
  let keep = 0;
  switch (kind) {
    case Ground.Scrub:
      c = pair("scrub", n);
      dark = scaleRgb(duskOf(TOWN_DUSK.green, n), 1.05);
      break;
    case Ground.Forest:
      c = pair("forest", n);
      dark = scaleRgb(duskOf(TOWN_DUSK.green, n), 0.9);
      break;
    case Ground.Bank:
      c = pair("bank", n);
      dark = scaleRgb(duskOf(TOWN_DUSK.green, n), 1.25);
      break;
    case Ground.Water:
      c = townRgb(themeColor("water", n, scenery));
      dark = duskOf(TOWN_DUSK.water, n);
      break;
    case Ground.Sea:
      c = pair("sea", n);
      dark = duskOf(TOWN_DUSK.water, n);
      break;
    case Ground.Rock:
      c = pair("rock", n);
      break;
    case Ground.Beach:
      c = pair("sand", n);
      dark = scaleRgb(duskOf(TOWN_DUSK.stone, n), 1.1);
      break;
    case Ground.Road:
      c = pair("road", n);
      break;
    case Ground.Deck:
      c = pair("deck", n);
      break;
    case Ground.FerryLine:
      c = pair("ferry", n);
      dark = scaleRgb(duskOf(TOWN_DUSK.water, n), 2.2);
      break;
    case Ground.Planks:
      c = pair("wood", n);
      break;
    case Ground.Quay:
      c = pair("quay", n);
      break;
    case Ground.Lot:
      c = extra ? (n ? nightTone(extra) : extra) : pair("quay", n);
      if (flags & SurfaceFlag.Drift) {
        c = mixRgb(c, pair("warn", n), 0.45);
        keep = 0.4;
      }
      break;
    case Ground.Country:
      c = mixRgb(pair("country", n), pair("fog", n), 0.22);
      dark = scaleRgb(duskOf(TOWN_DUSK.stone, n), 0.85);
      break;
    case Ground.Plot:
      c = mixRgb(pair("plot", n), pair("fog", n), 0.3);
      dark = scaleRgb(duskOf(TOWN_DUSK.stone, n), 0.85);
      break;
    case Ground.Pass:
      c = pair("pass", n);
      if (flags & SurfaceFlag.Closed) {
        c = mixRgb(c, pair("barrier", n), 0.35);
        keep = 0.5;
      }
      break;
    case Ground.Meadow:
      c = townRgb(themeColor("meadow", n, scenery));
      break;
    default:
      return null;
  }
  if ((flags & (SurfaceFlag.Against | SurfaceFlag.Cycle)) !== 0 && (kind === Ground.Road || kind === Ground.Deck || kind === Ground.Planks)) {
    c = mixRgb(c, pair(flags & SurfaceFlag.Cycle ? "warnCycle" : "warn", n), 0.6);
    keep = Math.max(keep, 0.45);
  }
  let out: Rgb3 = [c[0], c[1], c[2]];
  if (dimmed) out = mixRgb(out, muted(light), 0.65);
  if (light.dusk) out = mixRgb(out, dark, 1 - keep);
  return out;
}

/** A ferry crosses the water on a dashed line, not on a surface. */
export function isDashedGround(kind: number): boolean {
  return kind === Ground.FerryLine;
}

/** Ink of a frame of selection or hover around a district or city: the accent of the selection, white at dusk. */
export function selectionInk(light: FlatLight): string {
  return light.dusk ? "#fff5e0" : THEME.select;
}

/** The halo around the frame of a selection, so it reads on light and on dark ground. */
export function selectionHalo(light: FlatLight): string {
  return light.dusk || light.night ? "rgba(6,9,14,0.85)" : "rgba(255,255,255,0.9)";
}

/**
 * Stripes of a hatched building and dots of a dotted one: dark ink over the colour of the building by day and at
 * night, light ink over the glow at dusk, half see-through so the colour below stays readable.
 */
export function patternInk(light: FlatLight): string {
  return light.dusk ? "rgba(8,12,18,0.55)" : light.night ? "rgba(0,0,0,0.5)" : "rgba(20,28,38,0.42)";
}

/**
 * Ink and halo of a label of a kind (`THEME` label colours): dark ink on a light halo by day, light ink on a dark halo
 * at night and at dusk.
 */
export function labelInk(key: ThemeColor, light: FlatLight): { ink: string; halo: string } {
  if (!light.dusk) return { ink: themeColor(key, light.night), halo: themeColor("labelHalo", light.night) };
  const ink = townRgb(themeColor(key, light.night));
  const bright = ink[0] * 0.299 + ink[1] * 0.587 + ink[2] * 0.114 > 115;
  return { ink: bright ? hexOf(ink) : "#ccd8eb", halo: "#080b11" };
}

/** Plate of a sign: white by day, dark at night and at dusk (`signPlateDusk`). */
export function plateColor(light: FlatLight): string {
  return light.dusk || light.night ? THEME.signPlateDusk : THEME.signPlate;
}

const rgba = (c: Rgb, alpha = 1): string => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;

/** How the map paints one label: the dress of the city (`label-look.ts`) with the means of a canvas. */
export interface FlatLabelPaint {
  /** The letters. */
  ink: string;
  /** Lit letters: the colour of the light around them. Absent: not lit. */
  light?: string;
  /** The frame of the board, with its opacity, and its width in pixels. */
  rim: string;
  rimWidth: number;
  /** A soft shadow under the board (by day). */
  shadow: boolean;
  /** Light around the board at night: its colour with its opacity, and its reach in pixels. Absent: none. */
  glow?: { color: string; reach: number };
}

/**
 * The paint of a label on the map. `own` is a colour the label brings (a lens, a mark in the code) and wins over
 * everything; `project` the colour of its node in the city, for the tube of a sign and the lit name of a city. On a
 * board the letters are in the ink of a sign, whatever their kind. Nothing is lit by day; while a lens asks (`dusk`)
 * only what keeps its light is (`LabelLook.kept`), and no board has a shadow in the dark. `thin`: a name of lower rank
 * than its kind, with the thin frame of a sign (`LabelCandidate.thin`).
 */
export function flatLabelPaint(kind: LabelKind, plate: boolean, light: FlatLight, own: Rgb | undefined, project: Rgb | null, thin = false): FlatLabelPaint {
  const look = thin ? thinLook(LABEL_LOOKS[kind]) : LABEL_LOOKS[kind];
  const dark = light.night || light.dusk;
  const lit = look.lit === true && (light.dusk ? look.kept === true : light.night);
  const base = townRgb(labelInk(INK_OF_KIND[kind], light).ink);
  // While a lens asks no colour of a project stands beside the colours of the lens: frames and letters turn plain.
  const inks = labelInks(kind, { ...look, lit }, { day: base, night: base }, { color: own, colorNight: own }, light.dusk ? null : project);
  const text = dark ? inks.night : inks.day;
  const rim = dark ? inks.rimNight : inks.rimDay;
  // A board whose letters are lit by its tube shows them in that light; any other board without a colour of its own in the ink of a sign.
  const plain = plate && own === undefined && !(lit && inks.tube);
  const out: FlatLabelPaint = {
    ink: plain ? labelInk("labelSign", light).ink : lit ? rgba(mixRgb(text, WHITE, LIT_CORE)) : rgba(text),
    rim: rgba(rim, look.rimAlpha ?? 0.45),
    rimWidth: look.rim ?? 1,
    shadow: look.shadow === true && !dark,
  };
  if (lit) out.light = rgba(text, 0.8);
  const glow = look.glow ?? 0;
  if (plate && glow > 0 && dark && (!light.dusk || look.kept === true)) out.glow = { color: rgba(rim, Math.min(1, glow * 2)), reach: look.glowReach ?? 6 };
  return out;
}

/** Ink of a label by kind, as in the city (`three/labels.ts`). */
export const INK_OF_KIND: Record<LabelKind, ThemeColor> = {
  [LabelKind.Region]: "labelRegion",
  [LabelKind.City]: "labelCity",
  [LabelKind.District]: "labelDistrict",
  [LabelKind.Landmark]: "labelLandmark",
  [LabelKind.Badge]: "labelCity",
  [LabelKind.Selected]: "labelSelected",
  [LabelKind.Sign]: "labelSign",
};
