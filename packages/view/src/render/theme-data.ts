/**
 * Appearance of the city as data (colour palettes are an extension point): `THEME` is the day,
 * `THEME_NIGHT` what differs at night. All colours are display-space "#rrggbb". No three.js here, so the
 * 3D renderer (`three/theme.ts` turns these into uniforms) and the 2D map (`flat/`) read the same values.
 */

import { CUTAWAY_MARK_COLOR } from "./cutaway.js";
import { DEEP_DUSK } from "./daylight.js";
import { activeScenery, SCENERY_LOOKS, type ColorPair, type Scenery } from "./scenery.js";
import { TOWN, TOWN_NIGHT } from "./town-colors.js";

export const THEME = {
  /** Ground, water, green, windows, doors and what stands around: `town-colors.ts`. */
  ...TOWN,
  /** The sky at the horizon, and the fog. */
  sky: "#e8edf2",
  /** Neutral ground: what dimmed plates and buildings are mixed towards. */
  land: "#d3d9de",
  dim: "#d3d9de",
  highlight: "#ffc93c",
  select: "#ff7a00",
  scaffold: "#e8590c",
  outline: "#5b6673",
  /** Opened building: frame of the floor being read, and what a subdued floor is mixed towards by day. */
  floorMark: CUTAWAY_MARK_COLOR,
  floorMuted: "#d3d9de",
  labelHalo: "#ffffff",
  labelRegion: "#4a5766",
  labelCity: "#0f1820",
  labelDistrict: "#2b3642",
  labelLandmark: "#6b2a00",
  /** Signs: names of buildings on a plate. */
  labelSign: "#1c2630",
  labelSelected: "#a84300",
  signPlate: "#ffffff",
  signPlateDusk: "#141b25",
  /** The soft shadow under the board of a sign by day. */
  signShadow: "#0b1220",
  /** The legs a board stands on, at night: unlit, so only the board glows. */
  signLegNight: "#57697f",
  /** Arc colours by edge kind. */
  arc: { call: "#d9480f", inherit: "#1c7ed6", use: "#5c7080", inject: "#7048e8", event: "#2b8a3e" } as Record<string, string>,
  /** Direction towards the light, world space. */
  lightDirection: [0.5, 0.8, 0.33] as [number, number, number],
} as const;

/** Names of the colours of `THEME` (not the arc table, not the light). */
export type ThemeColor = { [K in keyof typeof THEME]: (typeof THEME)[K] extends string ? K : never }[keyof typeof THEME];

/**
 * The night: what replaces a colour of `THEME` in dark mode. A colour that is missing here is the same by day and
 * by night (the marks of selection and highlight must be as clear on dark ground as on light), or it is graded in
 * the shader with `NIGHT_TONE` (everything drawn on a building).
 */
export const THEME_NIGHT: Partial<Record<ThemeColor, string>> = {
  ...TOWN_NIGHT,
  sky: "#141d2b",
  land: "#1a2028",
  dim: "#1f252e",
  /** Lighter than the ground instead of darker: the fence of a test city, the hatching of what was not analysed. */
  outline: "#7d8a99",
  floorMuted: "#1f252e",
  labelHalo: "#090d14",
  labelRegion: "#8e9cae",
  labelCity: "#f2f5f9",
  labelDistrict: "#c2ccd8",
  labelLandmark: "#ffc878",
  labelSign: "#e3e9f0",
  labelSelected: "#ffa552",
};

/**
 * A colour of the theme by day and at night in a scenery: the scenery's own for the open land, the water and the sky,
 * else `THEME` and `THEME_NIGHT` (a colour without a night of its own is the same by day and at night).
 */
export function themePair(key: ThemeColor, scenery: Scenery = activeScenery()): ColorPair {
  const scenic = (SCENERY_LOOKS[scenery].theme as Partial<Record<string, ColorPair>>)[key];
  return scenic ?? { day: THEME[key], night: THEME_NIGHT[key] ?? THEME[key] };
}

/**
 * A colour of the dusk as the deep dusk of dark mode shows it: most of its hue gone (the blue hour of light mode
 * becomes a neutral dark), then `DEEP_DUSK` as dark.
 */
export function deepDusk(hex: string): string {
  const [r, g, b] = hexToBytes(hex);
  const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const deep = (v: number) => Math.max(0, Math.min(255, Math.round((grey + (v - grey) * 0.35) * DEEP_DUSK))).toString(16).padStart(2, "0");
  return `#${deep(r)}${deep(g)}${deep(b)}`;
}

/** "#rrggbb" → bytes. Anything that does not parse becomes mid grey. */
export function hexToBytes(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return [128, 128, 128];
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}

/** The time of day while a lens asks (`three/dusk.ts` shades with it, the 2D map paints with it). */
export const DUSK = {
  /**
   * The sky at the horizon while a lens asks: in light mode the blue hour, in dark mode (deep dusk) nearly black and
   * without blue. So the two read apart at a glance, while the city under them stays dark enough for the lens.
   */
  sky: "#101c33",
  deepSky: "#06080b",
  /** Opened building at dusk: what a subdued floor is mixed towards. */
  floorMuted: "#151c26",
  /** Time for a change of the time of day. The first frame of it is drawn at once. */
  transitionMs: 260,
} as const;

/**
 * The ground of the land and the regions while a lens asks, before `uDuskDepth`: in light mode the blue hour, in dark
 * mode a neutral dark (then 30 % deeper). Cities and districts keep their grey, so the colours of a lens on the
 * buildings stand out as much in both.
 */
export const DUSK_LAND = {
  hour: [0.06, 0.088, 0.155] as const,
  deep: [0.07, 0.074, 0.082] as const,
};
