/**
 * Colour scales of the lenses, without GPU and without DOM: a sequential ramp for tiers (lens Complexity, and any
 * lens that ranks buildings in steps, such as Impact by distance), and a qualitative palette for classes (lens
 * Layers). The view builds palettes for `CityRenderer.setColors` from them; the legend shows the same colours.
 *
 * **Tiered dusk.** A lens that ranks shows its answer at dusk: what ranks low recedes into the dark city,
 * what ranks high glows. Five tiers by default, as `rateComplexity` gives them:
 *
 *   tier 0  dimmed like the rest of a dusk lens (`NodeState.Dimmed`): nearly the dark ground
 *   tier 1  the dark shape of the city at dusk, a little lighter (no state bit)
 *   tier 2  glows dimly (`NodeState.Highlighted`) in a deep blue
 *   tier 3  glows, periwinkle
 *   tier 4  glows bright, lavender towards white
 *
 * Inside a glowing tier the colour moves on towards the next one by the position of the value in its tier
 * (`emphasis`), in `RAMP_STEPS` steps, so two buildings of one tier still differ. Lightness rises with every step,
 * which carries the order for every kind of colour vision; hue only helps. No green: on the review of real solutions
 * green read as "good". Blue to lavender stays apart from the warm ramp of the lens Hotspots for every kind of
 * colour vision, and keeps its tiers apart for each of them (`test/lens-ramp.test.ts`). Light means complex, on the dark ground of the dusk and of the deeper dusk of dark mode alike (the
 * glowing colours are not darkened by the night, the dark ones are, `DEEP_DUSK`).
 *
 * Two states beside the tiers, never on the ramp: **not known** is a dim neutral grey that glows a little and is
 * hatched (`NodeState.Hatched`), so it never looks like "low"; **not rated** (generated code) is dimmed in its own
 * colour, like tier 0 but without a value.
 *
 * **Classes.** Eight colours of Okabe and Ito (the set for every kind of colour vision), the eighth one, black, as
 * a dark umber so a building is not a hole in the city; slot 8 is a neutral grey for the rest. A class can be
 * certain, derived by the provider or derived from names: the view draws the pattern for it (solid, hatched,
 * dotted and paler, `classLook`), so the origin never rests on colour alone.
 */

import { DEEP_DUSK } from "./daylight.js";
import { NodeState } from "./types.js";

export type Rgb = readonly [number, number, number];

/** Number of tiers of the ramp (`COMPLEXITY_TIERS` of core). */
export const RAMP_TIERS = 5;
/** Colours per glowing tier: the position inside the tier in this many steps. */
export const RAMP_STEPS = 6;
/** Tiers from here on glow; below they are part of the dark city. */
export const GLOW_TIER = 2;

/**
 * Stops of the ramp: the colour at the bottom of each tier, and one above the last. Tiers 0 and 1 are greys with a
 * hint of blue; the shader mixes them into the dark shape of the city, so they show as nearly grey (`duskShown`).
 */
export const RAMP_STOPS: readonly string[] = ["#3a4250", "#5b6676", "#2f62c8", "#6f8cf0", "#b9b4ff", "#f1edff"];

/**
 * Stops of the ramp of the lens Hotspots: the same dark tiers 0 and 1, then a warm ramp for the glowing tiers,
 * wine → vermilion → amber → cream, so a hotspot never looks like a complex type of the lens Complexity (blue,
 * periwinkle, lavender). Lightness rises with every step as on the cool ramp, and at about the same height per tier,
 * so both lenses glow alike and the order reads for every kind of colour vision. Against the cool ramp the middles of
 * the glowing tiers lie 0.27, 0.28 and 0.20 apart in OKLab, for deuteranopia and protanopia (simulated after Machado
 * 2009) at least 0.19, for tritanopia 0.12 at the top tier; the lens chip, the legend and the signs ("× 23 changes")
 * say which lens it is as well.
 */
export const HOT_RAMP_STOPS: readonly string[] = ["#3a4250", "#5b6676", "#9a2f55", "#dc4f36", "#f8a02c", "#ffe9b0"];

/** The states beside the tiers. */
export const TIER_STATE_COLORS = {
  /** Not known: dim neutral grey, hatched. */
  unknown: "#5f656d",
} as const;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function hexRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [128, 128, 128];
}

export function rgbHex(c: Rgb): string {
  const h = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Relative luminance (WCAG) of a colour, 0..1. */
export function luminance(c: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

/** Contrast ratio of two colours (WCAG), 1..21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/**
 * The colour of a tier: `within` (0..1) is the position inside it. Tiers below `GLOW_TIER` have one colour each;
 * a glowing tier runs from its stop towards the next one, but stops short of it, so the last step of one tier
 * and the first of the next still differ.
 */
export function tierColor(tier: number, within = 0, stops: readonly string[] = RAMP_STOPS): string {
  const t = Math.max(0, Math.min(RAMP_TIERS - 1, Math.floor(tier)));
  if (t < GLOW_TIER) return stops[t]!;
  const from = hexRgb(stops[t]!);
  const to = hexRgb(stops[t + 1]!);
  return rgbHex(mixRgb(from, to, clamp01(within) * 0.7));
}

/** The state bits a tier is shown with: dimmed, plain, or glowing. */
export function tierState(tier: number): number {
  if (tier <= 0) return NodeState.Dimmed;
  return tier < GLOW_TIER ? 0 : NodeState.Highlighted;
}

/** Position inside a tier from the emphasis of `rateComplexity` (tier plus position, over the number of tiers). */
export function withinTier(emphasis: number, tier: number, tiers = RAMP_TIERS): number {
  return clamp01(emphasis * tiers - tier);
}

/** The step of a glowing tier a position falls on, 0 to `RAMP_STEPS` - 1. */
export function rampStep(within: number): number {
  return Math.min(RAMP_STEPS - 1, Math.floor(clamp01(within) * RAMP_STEPS));
}

/**
 * The palette of a tiered lens, appended to the colours of the package (`base` entries), with the index of every
 * tier and step: "not known" first, then the entries of tier 0 and 1 (one each) and of every glowing tier
 * (`RAMP_STEPS` each). Entries rise with the ramp, so a later entry is always the stronger one, and "not known" is
 * weaker than any value: the mini map lights a district in the colour of its strongest building.
 */
export interface TierPalette {
  palette: string[];
  /** Index for a tier and a position inside it. */
  index(tier: number, within: number): number;
  unknown: number;
}

export function tierPalette(base: readonly string[], tiers = RAMP_TIERS, stops: readonly string[] = RAMP_STOPS): TierPalette {
  const palette = [...base];
  const unknown = palette.length;
  palette.push(TIER_STATE_COLORS.unknown);
  const start: number[] = [];
  for (let t = 0; t < tiers; t++) {
    start.push(palette.length);
    if (t < GLOW_TIER) palette.push(tierColor(t, 0, stops));
    else for (let s = 0; s < RAMP_STEPS; s++) palette.push(tierColor(t, (s + 0.5) / RAMP_STEPS, stops));
  }
  return {
    palette,
    unknown,
    index: (tier, within) => {
      const t = Math.max(0, Math.min(tiers - 1, tier));
      return t < GLOW_TIER ? start[t]! : start[t]! + rampStep(within);
    },
  };
}

// --- what the shader makes of it, for the swatches of the legend ---------------------------------------------------

/** The dark shape of a building at dusk (`duskBuilding` in `three/dusk.ts`), and the darker one of a dimmed building. */
const DUSK_PLAIN: Rgb = [0.15 * 255, 0.185 * 255, 0.24 * 255];
const DUSK_DIMMED: Rgb = [0.085 * 255, 0.105 * 255, 0.14 * 255];

/**
 * How a colour shows on a building at dusk with these state bits, as `duskBuilding` computes it: glowing as it is,
 * plain as the dark shape with a hint of it, dimmed darker still; in dark mode (`night`) the dark ones are deeper.
 * The legend draws its samples with this, so a sample looks like the building.
 */
export function duskShown(color: string, state: number, night = false): string {
  const raw = hexRgb(color);
  if (state & (NodeState.Highlighted | NodeState.Selected)) return rgbHex(raw);
  const depth = night ? DEEP_DUSK : 1;
  const dark = state & NodeState.Dimmed ? mixRgb(DUSK_DIMMED, raw, 0.04) : mixRgb(DUSK_PLAIN, raw, 0.14);
  return rgbHex([dark[0] * depth, dark[1] * depth, dark[2] * depth]);
}

/** The swatch of a tier in the legend: the colour in the middle of the tier as the city shows it. */
export function tierSwatch(tier: number, night = false, stops: readonly string[] = RAMP_STOPS): string {
  return duskShown(tierColor(tier, 0.5, stops), tierState(tier), night);
}

// --- classes ----------------------------------------------------------------------------------------------------

/**
 * Eight colours of Okabe and Ito for the slots of `layerInfo` (0 to 7), and a neutral grey for slot 8 ("other").
 * Slots 0 to 4 are Presentation, Application, Domain, Infrastructure and Shared in every solution.
 */
export const CLASS_COLORS: readonly string[] = [
  "#56b4e9", // sky blue: Presentation
  "#009e73", // bluish green: Application
  "#e69f00", // orange: Domain
  "#cc79a7", // reddish purple: Infrastructure
  "#f0e442", // yellow: Shared
  "#0072b2", // blue
  "#d55e00", // vermilion
  "#7a5a3c", // umber, for the black of the set
  "#b4b9bf", // neutral: the rest
];

/** How much paler a class derived from names is: mixed towards white by this much. */
export const BY_NAMES_PALE = 0.38;

export type ClassOrigin = "certain" | "provider" | "names";

/** How a class looks for its origin: the colour of its slot, paler from names; the pattern as state bits. */
export function classLook(slot: number, origin: ClassOrigin): { color: string; state: number } {
  const color = CLASS_COLORS[Math.max(0, Math.min(CLASS_COLORS.length - 1, slot))]!;
  if (origin === "certain") return { color, state: 0 };
  if (origin === "provider") return { color, state: NodeState.Hatched };
  return { color: rgbHex(mixRgb(hexRgb(color), [255, 255, 255], BY_NAMES_PALE)), state: NodeState.Dotted };
}
