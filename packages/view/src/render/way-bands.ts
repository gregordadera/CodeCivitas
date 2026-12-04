/**
 * Bands of parallel ways drawn as one wide street. The layout lays the crossings between the same two regions side by
 * side, their centre lines 10 m apart, and lets other ways share a stretch or run close beside each other. Drawn one
 * by one, such a band is a bundle of narrow roads with strips of meadow in between and a side line where one road lies
 * on the other. This module finds the bands and says how to draw them as one street; the layout stays as it is.
 *
 * - **Band.** Pieces of roads, bridges and roads to the border that run along the same axis, belong to different ways
 *   and lie side by side for at least a metre, no more than `BAND_GAP` apart from edge to edge (or on top of each
 *   other). Ferries, footbridges and the ways beyond a pass keep their own look.
 * - **Fill.** The strip between two ways of a band is paved: each half belongs to the way beside it, so it hides and
 *   dims with that way, a click on it finds that way and no tree grows on it. Where two ways of a band turn the same
 *   corner, the fills of both legs reach into the corner.
 * - **Open sides.** A side of a piece that lies inside the street (towards another way or a fill) draws no side line,
 *   no kerb, no wall and no lamp. What separates two ways is the pair of lines at the edges of their two fills, like
 *   the double line between the carriageways of a wide street; their own centre lines stay.
 *
 * Pure geometry, no DOM and no three.js.
 */

import { type Box, type Interval, subtractIntervals, unionIntervals } from "./land-rects.js";
import { pieceBox, type Way, WayKind } from "./ways.js";

/** Metres between the edges of two parallel ways that still make them one street (two narrow ways 10 m apart). */
export const BAND_GAP = 6;
/** Two pieces have to lie side by side for at least this long to count as a band. */
const MIN_SHARED = 1;
const EPS = 1e-6;

/** A strip of a fill: half the room between two ways of a band, on the side of `way`. */
export interface BandFill {
  way: number;
  /** The piece of `way` it lies beside. */
  piece: number;
  /** The way on the other side of the fill. */
  partner: number;
  /** 0: its length runs along x; 1: along z. */
  axis: 0 | 1;
  box: Box;
  /** Over water: a deck, not a road. */
  wet: boolean;
  /** The side of the fill that touches its way: the low one (smaller z for axis 0, smaller x for axis 1) or the high one. */
  towards: "low" | "high";
}

/** Where the sides of a piece lie inside a street, as intervals of the coordinate along its axis (x or z). */
export interface OpenSides {
  low: Interval[];
  high: Interval[];
}

export interface WayBands {
  fills: BandFill[];
  /** By way and piece; undefined where a piece has no open side. */
  open: (OpenSides | undefined)[][];
}

interface Item {
  way: number;
  piece: number;
  axis: 0 | 1;
  /** Centre across, half the width, the edges across. */
  c: number;
  lo: number;
  hi: number;
  /** The range along the axis the piece covers, its corners included. */
  s0: number;
  s1: number;
  wet: boolean;
}

const banded = (w: Way): boolean => w.kind === WayKind.Road || w.kind === WayKind.Bridge || w.kind === WayKind.BorderRoad;

function itemsOf(ways: readonly Way[]): Item[] {
  const out: Item[] = [];
  ways.forEach((w, way) => {
    if (!banded(w)) return;
    w.pieces.forEach((p, piece) => {
      const axis = p.az === p.bz ? 0 : 1;
      const b = pieceBox(p, w.width);
      const c = axis === 0 ? p.az : p.ax;
      out.push({ way, piece, axis, c, lo: axis === 0 ? b.z0 : b.x0, hi: axis === 0 ? b.z1 : b.x1, s0: axis === 0 ? b.x0 : b.z0, s1: axis === 0 ? b.x1 : b.z1, wet: p.wet });
    });
  });
  return out;
}

/** Groups of items that touch as neighbours in a band, by union-find over the pairs. */
function bundles(items: readonly Item[]): Item[][] {
  const parent = items.map((_, k) => k);
  const find = (k: number): number => {
    while (parent[k] !== k) k = parent[k] = parent[parent[k]!]!;
    return k;
  };
  for (const axis of [0, 1] as const) {
    const list = items.map((_, k) => k).filter((k) => items[k]!.axis === axis).sort((a, b) => items[a]!.lo - items[b]!.lo);
    for (let i = 0; i < list.length; i++) {
      const a = items[list[i]!]!;
      for (let j = i + 1; j < list.length; j++) {
        const b = items[list[j]!]!;
        // Sorted by the low edge: once one lies too far beyond, all after it do.
        if (b.lo - a.hi > BAND_GAP) break;
        if (a.way === b.way) continue;
        if (Math.min(a.s1, b.s1) - Math.max(a.s0, b.s0) < MIN_SHARED) continue;
        parent[find(list[i]!)] = find(list[j]!);
      }
    }
  }
  const groups = new Map<number, Item[]>();
  items.forEach((it, k) => {
    const r = find(k);
    const g = groups.get(r);
    if (g) g.push(it);
    else groups.set(r, [it]);
  });
  return [...groups.values()].filter((g) => g.length > 1);
}

interface Half {
  item: Item;
  partner: number;
  a0: number;
  a1: number;
  t0: number;
  t1: number;
  towards: "low" | "high";
}

/** Joins strips of the same item with the same edges across whose ranges along touch. */
function joinHalves(halves: Half[]): Half[] {
  const sorted = [...halves].sort((p, q) => p.item.way - q.item.way || p.item.piece - q.item.piece || p.a0 - q.a0 || p.a1 - q.a1 || p.partner - q.partner || p.t0 - q.t0);
  const out: Half[] = [];
  for (const h of sorted) {
    const last = out[out.length - 1];
    if (last && last.item === h.item && last.partner === h.partner && last.a0 === h.a0 && last.a1 === h.a1 && last.towards === h.towards && Math.abs(last.t1 - h.t0) < EPS) last.t1 = h.t1;
    else out.push({ ...h });
  }
  return out;
}

/** The bands of the ways: their fills and the open sides of their pieces. */
export function wayBands(ways: readonly Way[]): WayBands {
  const open: (OpenSides | undefined)[][] = ways.map((w) => new Array<OpenSides | undefined>(w.pieces.length));
  const openOf = (it: Item): OpenSides => (open[it.way]![it.piece] ??= { low: [], high: [] });
  let halves: Half[] = [];

  for (const group of bundles(itemsOf(ways))) {
    const cuts = [...new Set(group.flatMap((it) => [it.s0, it.s1]))].sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const t0 = cuts[k]!;
      const t1 = cuts[k + 1]!;
      if (t1 - t0 < EPS) continue;
      const active = group.filter((it) => it.s0 <= t0 + EPS && it.s1 >= t1 - EPS).sort((a, b) => a.lo - b.lo || a.hi - b.hi);
      if (active.length < 2) continue;
      // Streets across: runs of items whose edges lie no more than the gap apart.
      let start = 0;
      while (start < active.length) {
        let end = start + 1;
        let reach = active[start]!.hi;
        while (end < active.length && active[end]!.lo - reach <= BAND_GAP + EPS) {
          reach = Math.max(reach, active[end]!.hi);
          end++;
        }
        const street = active.slice(start, end);
        start = end;
        if (street.length < 2 || new Set(street.map((it) => it.way)).size < 2) continue;
        const low = street[0]!.lo;
        const high = Math.max(...street.map((it) => it.hi));
        for (const it of street) {
          if (it.lo > low + EPS) openOf(it).low.push([t0, t1]);
          if (it.hi < high - EPS) openOf(it).high.push([t0, t1]);
        }
        // The gaps between them, each half to the way beside it.
        let top = street[0]!;
        for (const it of street.slice(1)) {
          if (it.lo > top.hi + EPS) {
            const mid = (top.hi + it.lo) / 2;
            halves.push({ item: top, partner: it.way, a0: top.hi, a1: mid, t0, t1, towards: "low" });
            halves.push({ item: it, partner: top.way, a0: mid, a1: it.lo, t0, t1, towards: "high" });
          }
          if (it.hi > top.hi) top = it;
        }
      }
    }
  }
  halves = clipHalves(ways, joinHalves(halves));
  cornerHalves(ways, halves, openOf);

  for (const row of open) {
    for (let p = 0; p < row.length; p++) {
      const o = row[p];
      if (o) row[p] = { low: unionIntervals(o.low), high: unionIntervals(o.high) };
    }
  }
  const fills: BandFill[] = halves.map((h) => ({
    way: h.item.way,
    piece: h.item.piece,
    partner: h.partner,
    axis: h.item.axis,
    box: halfBox(h),
    wet: h.item.wet,
    towards: h.towards,
  }));
  return { fills, open };
}

const halfBox = (h: Half, t0 = h.t0, t1 = h.t1): Box => (h.item.axis === 0 ? { x0: t0, z0: h.a0, x1: t1, z1: h.a1 } : { x0: h.a0, z0: t0, x1: h.a1, z1: t1 });
const overlap = (a: Box, b: Box): boolean => a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.z0 < b.z1 - EPS && b.z0 < a.z1 - EPS;

/** A way of the band that turns across the strip keeps its own surface there: the strip stops on both sides of it. */
function clipHalves(ways: readonly Way[], halves: Half[]): Half[] {
  const out: Half[] = [];
  for (const h of halves) {
    const box = halfBox(h);
    const holes: Interval[] = [];
    for (const way of [h.item.way, h.partner]) {
      const w = ways[way]!;
      for (const p of w.pieces) {
        const b = pieceBox(p, w.width);
        if (overlap(box, b)) holes.push(h.item.axis === 0 ? [b.x0, b.x1] : [b.z0, b.z1]);
      }
    }
    if (holes.length === 0) out.push(h);
    else for (const [t0, t1] of subtractIntervals(h.t0, h.t1, holes)) if (t1 - t0 > EPS) out.push({ ...h, t0, t1 });
  }
  return out;
}

/**
 * Two ways of a band that turn the same corner leave a square of meadow between the ends of their fills: the fill of
 * one leg ends where the inner way turns, the fill of the other leg starts there. Each half of a fill runs on into the
 * corner up to the far edge of the matching half of the other leg; the side of a piece it then lies beside opens.
 */
function cornerHalves(ways: readonly Way[], halves: Half[], openOf: (it: Item) => OpenSides): void {
  const byPair = new Map<string, Half[]>();
  for (const h of halves) {
    const key = `${h.item.way}>${h.partner}`;
    const list = byPair.get(key);
    if (list) list.push(h);
    else byPair.set(key, [h]);
  }
  const extend = (h: Half, t0: number, t1: number): void => {
    const lo = Math.min(t0, h.t0);
    const hi = Math.max(t1, h.t1);
    const it = h.item;
    // The side it lies beside opens where the piece reaches.
    const side = h.towards === "low" ? openOf(it).high : openOf(it).low;
    const a = Math.max(lo, it.s0);
    const b = Math.min(hi, it.s1);
    if (b > a) side.push([a, b]);
    h.t0 = lo;
    h.t1 = hi;
  };
  /** The added part of a strip must not lie on a piece of either way (a corner the other way round). */
  const free = (h: Half, t0: number, t1: number): boolean => {
    const box = halfBox(h, t0, t1);
    for (const way of [h.item.way, h.partner]) {
      const w = ways[way]!;
      for (const p of w.pieces) if (overlap(box, pieceBox(p, w.width))) return false;
    }
    return true;
  };
  for (const list of byPair.values()) {
    const legs0 = list.filter((h) => h.item.axis === 0);
    const legs1 = list.filter((h) => h.item.axis === 1);
    const plans: [Half, number, number][] = [];
    for (const h of legs0) {
      for (const v of legs1) {
        // h runs along x over [t0, t1] at z in [a0, a1]; v runs along z over [t0, t1] at x in [a0, a1].
        const beyond = v.a0 >= h.t1 - EPS && v.a0 - h.t1 <= BAND_GAP + EPS;
        const before = v.a1 <= h.t0 + EPS && h.t0 - v.a1 <= BAND_GAP + EPS;
        const after = h.a0 >= v.t1 - EPS && h.a0 - v.t1 <= BAND_GAP + EPS;
        const until = h.a1 <= v.t0 + EPS && v.t0 - h.a1 <= BAND_GAP + EPS;
        if (!(beyond || before) || !(after || until)) continue;
        const hx: [number, number] = beyond ? [h.t1, v.a1] : [v.a0, h.t0];
        const vz: [number, number] = after ? [v.t1, h.a1] : [h.a0, v.t0];
        if (!free(h, hx[0], hx[1]) || !free(v, vz[0], vz[1])) continue;
        plans.push([h, hx[0], hx[1]], [v, vz[0], vz[1]]);
      }
    }
    for (const [h, t0, t1] of plans) extend(h, t0, t1);
  }
}
