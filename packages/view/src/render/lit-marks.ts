/**
 * Finding the few buildings a lens lights from the overview of the 3D city, without DOM and without GPU.
 *
 * A lens that points at single places (the routes of a solution, the open entrances, the hits of a search, what an
 * agent's scene highlights) lights a handful of buildings, often tiny ones: in the overview each is a pixel or two and
 * goes under among the dark ones. The 2D map gives them a least size (`litMinPx` in `flat/flat-scene.ts`). The city
 * cannot: height and footprint of a building mean something (lines of code, members), and a building drawn larger
 * would look like more code. So every such building carries a **mark** over its roof instead:
 *
 * - a small arrowhead that points down at the building, in the colour the building glows in, always the same few
 *   pixels on screen, drawn over everything but the labels;
 * - **hollow** where the state of the building carries a doubt (`NodeState.Hatched` or `Dotted`): a doubt differs by
 *   form, never by colour alone, so "unknown" does not read as "open" from afar either;
 * - only while the building itself is small on screen: the mark fades as the building grows (`litMarkShow`), a smooth
 *   function of the size, so nothing flickers and from close by the city is as it was;
 * - only while few buildings glow (`marksFew`): a lens that lights a good part of the city already reads as an area;
 * - never into each other: every mark knows how far the nearest mark that comes before it is (`room`), and shows only
 *   while that is more than a mark's width on screen. Lit buildings that stand side by side (the controllers of one
 *   namespace) share one mark from afar, and each gets its own as the view comes closer.
 *
 * A selected building is left out: it carries its name at any distance.
 */

import { NodeKind } from "@codecivitas/core";
import { NodeState } from "./types.js";

/** Up to this many lit buildings a lens points at single places: the map keeps them a least size, the city marks them. */
export const LIT_FEW = 300;

/** Marks only while the lit buildings are at most this share of all buildings (and `LIT_FEW`) … */
export const LIT_MARK_SHARE = 1 / 8;
/** … but a solution of any size may have this many: in a small one a dozen routes are a good part of the city. */
export const LIT_MARK_LEAST = 12;

/**
 * The mark, in CSS pixels: its width and height, the gap between its tip and the roof, the size of the building on
 * screen (`litSilhouette`) up to which the mark is fully there (`from`) and from which it is gone (`to`), and the
 * distance to the nearest mark before it from which it shows fully (`room`; it starts to show at three quarters).
 */
export const LIT_MARK = { width: 11, height: 9.5, gap: 3, from: 8, to: 16, room: 14 } as const;

/** Is this building one a lens lights: highlighted, and neither dimmed nor hidden? */
function isLit(state: number): boolean {
  return (state & (NodeState.Highlighted | NodeState.Dimmed | NodeState.Hidden)) === NodeState.Highlighted;
}

/**
 * The buildings a lens lights, while they are few; null when there are none or more than `max`. The same count as the
 * least size of the 2D map uses, so the two views agree on what "few" is.
 */
export function fewLit(states: Uint8Array | null, kind: ArrayLike<number>, max: number = LIT_FEW): number[] | null {
  if (!states) return null;
  const out: number[] = [];
  for (let i = 0; i < states.length; i++) {
    if (!isLit(states[i]!) || kind[i] !== NodeKind.Building) continue;
    if (out.length >= max) return null;
    out.push(i);
  }
  return out.length > 0 ? out : null;
}

/** The most lit buildings that get marks in a city of `buildings` buildings. */
export function marksFew(buildings: number): number {
  return Math.min(LIT_FEW, Math.max(LIT_MARK_LEAST, Math.floor(buildings * LIT_MARK_SHARE)));
}

export interface LitMark {
  node: number;
  /** The state of the building carries a doubt: the mark is an outline. */
  hollow: boolean;
  /** How large the building reads from afar, in metres (`litSilhouette`). */
  size: number;
  /**
   * Metres on the ground to the nearest mark that comes before this one in the list; `LIT_ROOM_FREE` for the first.
   * A mark shows while this is more than its width on screen, so marks never grow into each other.
   */
  room: number;
}

/** The room of a mark nothing comes before: more than any land is wide. */
export const LIT_ROOM_FREE = 1e9;

/**
 * How large a building reads from the overview, in metres: the geometric mean of the width and the height of its
 * silhouette, so a thin tower and a flat hall of the same visible area count the same. Times the pixels per metre at
 * its place this is its size on screen.
 */
export function litSilhouette(width: number, depth: number, height: number): number {
  return Math.sqrt(Math.max(width, depth) * Math.max(height, Math.min(width, depth)));
}

/**
 * The marks of the buildings a lens lights while they are few (`fewLit`, `marksFew`), without the selected ones.
 * In the order they win a place: a plain statement before a doubt (as a far-view block weighs them, `standOut`), then
 * the smaller building first, which needs its mark most. `lot` and `height` are those of the city package.
 */
export function litMarks(states: Uint8Array | null, kind: ArrayLike<number>, lot: ArrayLike<number>, height: ArrayLike<number>, buildings: number): LitMark[] {
  const few = fewLit(states, kind, marksFew(buildings));
  if (!few || !states) return [];
  const out: LitMark[] = [];
  for (const node of few) {
    const state = states[node]!;
    if (state & NodeState.Selected) continue;
    const o = node * 4;
    out.push({ node, hollow: (state & (NodeState.Hatched | NodeState.Dotted)) !== 0, size: litSilhouette(lot[o + 2]!, lot[o + 3]!, height[node] ?? 0), room: LIT_ROOM_FREE });
  }
  out.sort((a, b) => Number(a.hollow) - Number(b.hollow) || a.size - b.size || a.node - b.node);
  const x = out.map((m) => lot[m.node * 4]! + lot[m.node * 4 + 2]! / 2);
  const z = out.map((m) => lot[m.node * 4 + 1]! + lot[m.node * 4 + 3]! / 2);
  for (let i = 1; i < out.length; i++) {
    let least = LIT_ROOM_FREE;
    for (let j = 0; j < i; j++) least = Math.min(least, Math.hypot(x[i]! - x[j]!, z[i]! - z[j]!));
    out[i]!.room = least;
  }
  return out;
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * How much of a mark shows (0..1): `sizePx` is the size of its building on screen, `roomPx` the distance on screen to
 * the nearest mark before it (CSS pixels). All of it over a tiny building with room around it; a soft fade as the
 * building grows or another mark comes close. The vertex shader of the layer computes the same.
 */
export function litMarkShow(sizePx: number, roomPx: number = Infinity): number {
  return (1 - smoothstep(LIT_MARK.from, LIT_MARK.to, sizePx)) * smoothstep(LIT_MARK.room * 0.75, LIT_MARK.room, roomPx);
}
