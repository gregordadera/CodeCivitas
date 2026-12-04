/**
 * The mark of the node another part of the window points at (`CityRenderer.setPointer`), without DOM and without GPU.
 *
 * Pointing at an entry of the structure tree must find its place in the city at once, also when the building is a
 * pixel or two in the overview of a large solution, stands behind tall buildings, or is not on screen at all. The
 * pointer in the city keeps its quiet hover (`NodeState.Hovered`); this mark is only for pointing from elsewhere, where
 * the eye does not already rest on the place. What it is:
 *
 * - a **building** takes a strong tint in the pointer colour, and over its roof stands a **beacon**: a beam of light
 *   upwards, an arrowhead that points down at the roof, and a **ring** around the roof, at least `ringMinPx` wide on
 *   screen whatever the distance. Beam, arrowhead and ring are drawn over everything (no depth), so a building behind
 *   tall ones is found as well. Form carries the mark, not colour alone: a dark rim around every shape makes
 *   it read on meadow, roof and night alike.
 * - an **area** (land, region, city, district) takes the tint on its plate and a thick **outline** over everything;
 *   while it is small on screen the beacon stands at its middle too (`areaBeaconShow`), and fades as the area grows.
 * - a **ping**: the ring sends a wider ring outwards now and then (`pointerPing`), only where motion is wanted; without
 *   it the ring stands still and is no less there.
 * - nothing for a hidden node: what the lens hides cannot be pointed at (`pointerTarget` answers null).
 *
 * The camera never moves for it (a decision of the user). Where the target lies outside the picture, the window draws
 * an arrow at the edge (`app/pointer-edge.ts`). A change of the target writes a handful of numbers (uniforms and one
 * instance), never a buffer of the whole city.
 */

import { NodeKind } from "@codecivitas/core";
import { NodeState } from "./types.js";

/** Colours and sizes of the mark, in CSS pixels where they are sizes on screen. */
export const POINTER = {
  /** The pointer colour: a cyan that neither the selection (orange) nor a lens highlight (yellow) uses. */
  color: "#1ad8ff",
  /** The dark rim around every shape of the mark. */
  rim: "#04121c",
  /** How far the building's own colour goes towards the pointer colour (the hover goes 0.22 towards white). */
  tint: 0.6,
  /** How far the plate of an area goes towards it. */
  plateTint: 0.38,
  /** Length of the beam above the roof, its width, the arrowhead (width, height) and its gap to the roof. */
  beamPx: 74,
  beamWidthPx: 5,
  headWidthPx: 18,
  headHeightPx: 14,
  gapPx: 6,
  /** Least radius of the ring on screen; a larger building gets a ring a little wider than itself. */
  ringMinPx: 13,
  ringWidthPx: 3,
  /** Width of the outline of an area. */
  outlinePx: 3.5,
  /** One ping every this many milliseconds; it grows to this many times the ring. */
  pingMs: 1400,
  pingGrow: 2.6,
} as const;

/** The size on screen (CSS pixels) up to which the beacon of an area shows fully, and from which it is gone. */
export const AREA_BEACON = { from: 90, to: 220 } as const;

export interface PointerTarget {
  node: number;
  /** A building, or an area with a plate (land, region, city, district). */
  kind: "building" | "area";
  /** Where the beacon stands: the middle of the roof (with its height), or the middle of the plate on the ground. */
  anchor: [number, number, number];
  /** Corner and size of the lot or plate in world metres (x, z, width, depth). */
  rect: [number, number, number, number];
  /** How large the target reads from afar, in metres: for a building its silhouette, for an area the side of its plate. */
  size: number;
}

/** The city as far as the mark needs it. */
export interface PointerCity {
  nodeCount: number;
  kind: ArrayLike<number>;
  lot: ArrayLike<number>;
  height: ArrayLike<number>;
}

/**
 * What the mark stands on, or null: no node, a node out of range, or one the states hide. `states` are the states as
 * drawn (a lens, a preview that shows a building elsewhere); null counts as nothing hidden.
 */
export function pointerTarget(city: PointerCity | null, states: ArrayLike<number> | null, node: number | null): PointerTarget | null {
  if (!city || node === null || !Number.isInteger(node) || node < 0 || node >= city.nodeCount) return null;
  if (states && node < states.length && (states[node]! & NodeState.Hidden) !== 0) return null;
  const o = node * 4;
  const x = city.lot[o]!;
  const z = city.lot[o + 1]!;
  const w = city.lot[o + 2]!;
  const d = city.lot[o + 3]!;
  if (![x, z, w, d].every(Number.isFinite)) return null;
  if (city.kind[node] === NodeKind.Building) {
    const h = Math.max(0, city.height[node] ?? 0);
    return { node, kind: "building", anchor: [x + w / 2, h, z + d / 2], rect: [x, z, w, d], size: Math.sqrt(Math.max(w, d) * Math.max(h, Math.min(w, d))) };
  }
  return { node, kind: "area", anchor: [x + w / 2, 0, z + d / 2], rect: [x, z, w, d], size: Math.sqrt(Math.max(0, w * d)) };
}

/** Is it the same mark (same node, same place)? A call that changes nothing draws no frame. */
export function samePointer(a: PointerTarget | null, b: PointerTarget | null): boolean {
  if (a === null || b === null) return a === b;
  return a.node === b.node && a.kind === b.kind && a.rect.every((v, i) => v === b.rect[i]) && a.anchor[1] === b.anchor[1];
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * How much of the beacon of an area shows (0..1), by the size of the area on screen in CSS pixels: all of it while the
 * area is small, none once its outline is large enough to be seen by itself. A building always keeps its beacon.
 */
export function areaBeaconShow(sizePx: number): number {
  return 1 - smoothstep(AREA_BEACON.from, AREA_BEACON.to, sizePx);
}

/** Radius of the ring in CSS pixels for a target `sizePx` large on screen: never under `ringMinPx`. */
export function ringRadiusPx(sizePx: number): number {
  return Math.max(POINTER.ringMinPx, sizePx * 0.62 + 4);
}

/**
 * Phase of the ping at `ms` (0..1, from the ring outwards), or null where it stands still: motion unwanted, or no
 * time given. The ring itself does not depend on it.
 */
export function pointerPing(ms: number | null): number | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  const p = (ms % POINTER.pingMs) / POINTER.pingMs;
  return p < 0 ? p + 1 : p;
}

/** "#rrggbb" as three numbers 0..1. */
export function pointerRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
