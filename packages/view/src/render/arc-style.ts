/**
 * How an arc looks, as data: colour by kind, width by count, taper for direction, dashes for
 * uncertain relations. Pure numbers and strings, no GPU; the legend reads the same tables.
 *
 * The five kind colours are chosen for the dusk view (dark ground) and stay apart for red-green and
 * blue-yellow colour blindness: besides hue they differ in lightness (red and indigo dark, green medium,
 * lilac light, yellow lightest). `test/arc-style.test.ts` checks the distances with simulated colour blindness.
 * Orange and sky blue are left out on purpose: those are the warm and cool colours of the buildings.
 */

import { EDGE_KINDS, type KnownEdgeKind } from "@codecivitas/core";

export const ARC_KIND_COLORS: Readonly<Record<KnownEdgeKind, string>> = {
  call: "#e8556f",
  inherit: "#44d985",
  use: "#c0a1ef",
  inject: "#ffff3d",
  event: "#826eff",
};

/** Colour of the main connections between cities in the day view: ink, not a kind. */
export const ARC_DAY_INK = "#44566b";
/** The same ink on the dark ground of the night: lighter than the ground instead of darker, and as quiet. */
export const ARC_NIGHT_INK = "#8b9bb0";

/** Ink of the main connections for the appearance. */
export function arcInk(night: boolean): string {
  return night ? ARC_NIGHT_INK : ARC_DAY_INK;
}

export function arcKindColor(kind: string): string {
  return (ARC_KIND_COLORS as Record<string, string>)[kind] ?? ARC_KIND_COLORS.use;
}

/** Position of a kind in `EDGE_KINDS`; unknown kinds sort like `use`. */
export function arcKindOrder(kind: string): number {
  const i = (EDGE_KINDS as readonly string[]).indexOf(kind);
  return i >= 0 ? i : EDGE_KINDS.indexOf("use");
}

export const ARC_MIN_WIDTH_PX = 1.4;
export const ARC_MAX_WIDTH_PX = 9;

/** Width at the source in CSS pixels: logarithmic in the number of code locations behind the arc. */
export function arcWidth(count: number): number {
  const w = ARC_MIN_WIDTH_PX + 0.75 * Math.log2(1 + Math.max(0, count));
  return Math.min(ARC_MAX_WIDTH_PX, w);
}

/** Share of the source width that is left at the target; the arc narrows towards what it points at. */
export const ARC_TAPER = 0.24;
/** No part of an arc gets thinner than this, so the target end stays visible. */
export const ARC_END_MIN_PX = 1.1;

/** Width at position t (0 = source, 1 = target) of an arc that starts with `width` pixels. */
export function arcWidthAt(width: number, t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return Math.max(ARC_END_MIN_PX, width * (1 - (1 - ARC_TAPER) * u));
}

/** Opacity by hops from the focus: direct relations are solid, further ones recede. 0 = no focus (overview). */
export function arcOpacity(distance: number): number {
  if (distance <= 1) return distance === 0 ? 0.8 : 0.95;
  return distance === 2 ? 0.5 : 0.34;
}
