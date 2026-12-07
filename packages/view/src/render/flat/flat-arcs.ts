/**
 * Arcs of the relations on the 2D map: a curve on the ground from the middle of one node to the middle of the
 * other, bent to the left of its way, so a relation and its answer lie apart. Style as in the 3D city
 * (`arc-style.ts`): colour by kind, width by the number of code locations, narrower towards what it points at,
 * dashed when uncertain, dotted for a dispatch step. Arcs between the same two nodes take lanes beside each other.
 *
 * Up to 200 arcs every arc is drawn so. Among more, the 200 that lead are (`leadingArcs`: most code locations first,
 * then nearest to the focus) and the others are fine lines under them: two thousand full arcs are a tangle that says
 * nothing, and the window names how many are fine (`RendererStats.arcs`).
 *
 * Pure numbers, no DOM, no three.js; `flat-renderer/arcs.ts` strokes the runs (`FlatArc.runs`), in every frame while
 * that is quick and into a picture of their own when it is not (`flat-arc-layer.ts`).
 */

import { NodeKind } from "@codecivitas/core";
import type { CityIndex } from "../city-index.js";
import { assignLanes } from "../arc-geometry.js";
import { ARC_END_MIN_PX, arcKindColor, arcKindOrder, arcOpacity, arcWidth, arcWidthAt } from "../arc-style.js";
import { NodeState, type RenderArc } from "../types.js";

/** Pieces of a curve on screen: enough that the narrowing looks smooth. */
export const FLAT_ARC_PIECES = 16;
/**
 * This many arcs are drawn in full: all of them up to here (the lenses show at most 110), the leading ones among
 * more (a scene of the agent may bring two thousand).
 */
export const FLAT_ARCS_FULL = 200;
/** Pieces of a fine arc: a line one pixel wide needs fewer to look round. */
export const FLAT_ARC_FINE_PIECES = 8;
/** A fine arc is this much lighter than it would be in full, so the leading ones stand out over it. */
export const FLAT_ARC_FINE_OPACITY = 0.6;

/**
 * Which arcs lead when there are more than `full`: those with the most code locations (`count`), among equals those
 * nearest to the focus (`distance`), then the certain before the uncertain, then the earlier in the list. Null when
 * all are drawn in full; else 1 for every leading arc and 0 for every fine one.
 */
export function leadingArcs(arcs: ReadonlyArray<RenderArc>, full = FLAT_ARCS_FULL): Uint8Array | null {
  const n = arcs.length;
  const room = Number.isFinite(full) ? Math.max(0, Math.floor(full)) : n;
  if (n <= room) return null;
  const count = new Float64Array(n);
  const distance = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = arcs[i]!.arc;
    count[i] = Number.isFinite(a.count) ? a.count : 0;
    distance[i] = Number.isFinite(a.distance) ? a.distance : Number.MAX_VALUE;
  }
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((p, q) => count[q]! - count[p]! || distance[p]! - distance[q]! || Number(arcs[p]!.arc.uncertain) - Number(arcs[q]!.arc.uncertain) || p - q);
  const lead = new Uint8Array(n);
  for (let k = 0; k < room; k++) lead[order[k]!] = 1;
  return lead;
}
/** A relation further than one step from the focus is drawn thinner, as in the city. */
const FAR_WIDTH = 0.7;
/** How far the middle of a curve stands beside the straight line, as a share of its length; and per lane. */
const BEND = 0.16;
const LANE_BEND = 0.07;
/**
 * In the city an arc rises over the roofs; on the map it lies on them and crosses whatever is between its ends. So it
 * is drawn somewhat thinner and lighter than in the city, and the buildings under it stay readable.
 */
export const FLAT_ARC_WIDTH = 0.75;
export const FLAT_ARC_OPACITY = 0.7;

export interface FlatArc {
  /** Points along the curve, x and z in world metres, one pair more than pieces. */
  points: Float64Array;
  /** Width in CSS pixels at the start of each piece. */
  widths: Float32Array;
  color: string;
  opacity: number;
  pattern: "solid" | "dashed" | "dotted";
  /**
   * The strokes that draw the curve, three numbers each: first point, last point, width in CSS pixels
   * (`flatArcRuns`). Their widths fall from the start to the end.
   */
  runs: Float32Array;
  /** One of very many arcs that does not lead (`leadingArcs`): a line of one width, the thinnest, drawn first. */
  fine: boolean;
}

/** A dashed or dotted arc is drawn in this many strokes, so its dashes run on; it narrows in as many steps. */
const PATTERN_STEPS = 3;

/**
 * The strokes of a curve from the widths of its pieces. An arc drawn in full (`dense` false) as the map draws
 * them: a solid arc piece by piece, a dashed or dotted one in three steps. With `dense` neighbouring
 * pieces of one width are one stroke: a fine arc, which has one width (`ARC_END_MIN_PX`), is a single stroke, and
 * its round ends do not lie twice on each other.
 */
export function flatArcRuns(widths: Float32Array, pattern: FlatArc["pattern"], dense: boolean): Float32Array {
  const pieces = widths.length;
  const steps = pattern === "solid" ? pieces : Math.min(pieces, PATTERN_STEPS);
  const runs: number[] = [];
  for (let s = 0; s < steps; s++) {
    const from = Math.floor((s * pieces) / steps);
    const to = Math.floor(((s + 1) * pieces) / steps);
    const width = widths[Math.min(pieces - 1, Math.floor((from + to) / 2))]!;
    const last = runs.length - 3;
    if (dense && last >= 0 && runs[last + 2] === width) runs[last + 1] = to;
    else runs.push(from, to, width);
  }
  return Float32Array.from(runs);
}

/** Whether a run is the thin end of an arc, which no longer narrows (`ARC_END_MIN_PX`). */
export function isThinRun(width: number): boolean {
  return width <= ARC_END_MIN_PX + 1e-6;
}

function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Whether two lists of curves draw the same picture. The window sets its arcs anew with every state it applies (a
 * hover, a selection) and the states decide which arcs are hidden; a picture of the arcs is kept while they are the
 * same.
 */
export function sameFlatArcs(a: ReadonlyArray<FlatArc>, b: ReadonlyArray<FlatArc>): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!;
    const q = b[i]!;
    if (p.color !== q.color || p.opacity !== q.opacity || p.pattern !== q.pattern || p.fine !== q.fine) return false;
    if (!sameNumbers(p.runs, q.runs) || !sameNumbers(p.points, q.points)) return false;
  }
  return true;
}

/** The middle of the ground of a node: where its arcs start and end. */
export function arcPoint(index: CityIndex, node: number): [number, number] {
  const o = node * 4;
  const lot = index.city.lot;
  return [lot[o]! + lot[o + 2]! / 2, lot[o + 1]! + lot[o + 3]! / 2];
}

/**
 * The curves of the arcs, in the order given, without those whose ends are hidden or not in the city. An arc to an
 * end that is only dimmed stays: the lens chose to show it. Among more than `FLAT_ARCS_FULL` the fine ones come
 * first, each in the order given, so the leading ones are drawn over them.
 */
export function flatArcs(index: CityIndex, arcs: ReadonlyArray<RenderArc>, states: Uint8Array | null): FlatArc[] {
  const n = index.city.nodeCount;
  const valid = arcs.filter((a) => Number.isInteger(a.from) && Number.isInteger(a.to) && a.from >= 0 && a.to >= 0 && a.from < n && a.to < n && a.from !== a.to && !(states && ((states[a.from]! | states[a.to]!) & NodeState.Hidden)));
  const lanes = assignLanes(
    valid.map((a) => ({ from: a.from, to: a.to, lane: arcKindOrder(a.arc.kind) })),
    n,
  );
  const lead = leadingArcs(valid);
  const curves = valid.map((a, k): FlatArc => {
    const fine = lead !== null && lead[k] === 0;
    const pieces = fine ? FLAT_ARC_FINE_PIECES : FLAT_ARC_PIECES;
    const [x0, z0] = arcPoint(index, a.from);
    const [x1, z1] = arcPoint(index, a.to);
    const dx = x1 - x0;
    const dz = z1 - z0;
    // To the left of the way from the dependant to its dependency (north up, z grows south).
    const bend = BEND + LANE_BEND * lanes[k]!;
    const cx = (x0 + x1) / 2 + dz * bend;
    const cz = (z0 + z1) / 2 - dx * bend;
    const points = new Float64Array((pieces + 1) * 2);
    for (let s = 0; s <= pieces; s++) {
      const t = s / pieces;
      const u = 1 - t;
      points[s * 2] = u * u * x0 + 2 * u * t * cx + t * t * x1;
      points[s * 2 + 1] = u * u * z0 + 2 * u * t * cz + t * t * z1;
    }
    const start = (a.width ?? arcWidth(a.arc.count) * (a.arc.distance > 1 ? FAR_WIDTH : 1)) * FLAT_ARC_WIDTH;
    const widths = new Float32Array(pieces);
    // A fine arc has the width no arc gets thinner than, from end to end.
    for (let s = 0; s < pieces; s++) widths[s] = fine ? ARC_END_MIN_PX : a.even ? start : arcWidthAt(start, (s + 0.5) / pieces);
    const pattern = a.pattern === "dotted" ? "dotted" : a.arc.uncertain ? "dashed" : "solid";
    return {
      points,
      widths,
      color: a.color ?? arcKindColor(a.arc.kind),
      opacity: (a.opacity ?? arcOpacity(a.arc.distance)) * FLAT_ARC_OPACITY * (fine ? FLAT_ARC_FINE_OPACITY : 1),
      pattern,
      runs: flatArcRuns(widths, pattern, fine),
      fine,
    };
  });
  if (!lead) return curves;
  return [...curves.filter((c) => c.fine), ...curves.filter((c) => !c.fine)];
}

/** How many of the curves are fine ones (`FlatArc.fine`). */
export function fineArcCount(curves: ReadonlyArray<FlatArc>): number {
  let n = 0;
  for (const c of curves) if (c.fine) n++;
  return n;
}

/** Where the label at the end of arcs stands (`ArcLabel`): its own ground point, or the middle of its node. */
export function arcLabelPoint(index: CityIndex, node: number, at?: { x: number; z: number }): [number, number] {
  if (at && Number.isFinite(at.x) && Number.isFinite(at.z)) return [at.x, at.z];
  if (index.city.kind[node] !== NodeKind.Building) {
    // Above a district or city the label stands at its northern part, so it does not cover where its arcs meet.
    const o = node * 4;
    const lot = index.city.lot;
    return [lot[o]! + lot[o + 2]! / 2, lot[o + 1]! + lot[o + 3]! * 0.3];
  }
  return arcPoint(index, node);
}
