/**
 * Room in a full building field for one building that fits nowhere: the few buildings that give way and where
 * each of them goes, found without walking the cells of the field again and again.
 */

import { overlaps, YARD_AFTER_MAX, YARD_BEFORE_MAX, yardAfter, yardBefore, type Box, type Occupancy } from "./pack.js";
import { LAYOUT } from "./params.js";

/** In a field of more buildings, the lots tried for it lie along the lines of the this many nearest its centre. */
const MAKE_ROOM_NEAR = 48;

/** A building field as it is while its buildings are placed (`reconcileField`). */
export interface FieldNow {
  occupancy: Occupancy;
  /** The buildings placed so far (positions in `sizes`, `lx`, `lz`). */
  placed: readonly number[];
  lx: Int32Array;
  lz: Int32Array;
  sizes: Int32Array;
  width: number;
  depth: number;
  /** The plaza of the district; it gives way to nothing. */
  plaza: Box | null;
}

/**
 * Room for a square of side s that fits nowhere: the lot where the fewest buildings (at most `max`) give way and each
 * of them finds free land again in the field, nearest to its own lot, the largest first. Among equal numbers the lot
 * nearest the preferred centre (cx, cz) / 2 with the shortest moves wins. The corners tried are those of the field
 * and the lines along the placed lots (of the `MAKE_ROOM_NEAR` nearest the centre, in a large field). Returns the
 * lot and the moves (building, x, z), or null; the occupancy is as it was.
 */
export function makeRoomIn(field: FieldNow, s: number, cx: number, cz: number, max: number): { x: number; z: number; moves: [number, number, number][] } | null {
  const { occupancy, placed, lx, lz, sizes, width, depth, plaza } = field;
  const yb = yardBefore;
  const ya = yardAfter;
  if (max < 1 || !occupancy.inside(0, 0, s)) return null;
  const centreCost = (x: number, z: number, side: number, ox: number, oz: number): number => (2 * x + side - ox) ** 2 + (2 * z + side - oz) ** 2;
  const near = placed.length <= MAKE_ROOM_NEAR ? placed : [...placed].sort((u, v) => centreCost(lx[u]!, lz[u]!, sizes[u]!, cx, cz) - centreCost(lx[v]!, lz[v]!, sizes[v]!, cx, cz) || u - v).slice(0, MAKE_ROOM_NEAR);
  const xs = new Set<number>([0, width - s]);
  const zs = new Set<number>([0, depth - s]);
  for (const j of near) {
    const js = sizes[j]!;
    const after = js + ya(js) + yb(s);
    const before = ya(s) + yb(js) + s;
    for (const v of [lx[j]!, lx[j]! + after, lx[j]! + js - s, lx[j]! - before]) xs.add(v);
    for (const v of [lz[j]!, lz[j]! + after, lz[j]! + js - s, lz[j]! - before]) zs.add(v);
  }
  const xList = [...xs].filter((x) => x >= 0 && x + s <= width).sort((u, v) => u - v);
  const zList = [...zs].filter((z) => z >= 0 && z + s <= depth).sort((u, v) => u - v);
  // The field as it is, as a table of occupied cells summed from the north-west corner: the cells of any window are
  // counted in four reads. A corner tried clears the buildings that give way and marks the new lot and the lots they
  // move to; those few squares are counted on top (`isFreeNow`), so the occupancy itself is never touched. In a
  // district of thousands this answers the millions of questions "is this lot free?" without walking its cells.
  const count = placed.length;
  const ow = occupancy.width;
  const od = occupancy.depth;
  const table = new Int32Array((ow + 1) * (od + 1));
  for (let r = 0; r < od; r++) {
    let run = 0;
    for (let c = 0; c < ow; c++) {
      if (occupancy.taken(c, r)) run++;
      table[(r + 1) * (ow + 1) + c + 1] = table[r * (ow + 1) + c + 1]! + run;
    }
  }
  const occupied = (x0: number, z0: number, x1: number, z1: number): number =>
    x1 <= x0 || z1 <= z0 ? 0 : table[z1 * (ow + 1) + x1]! - table[z0 * (ow + 1) + x1]! - table[z1 * (ow + 1) + x0]! + table[z0 * (ow + 1) + x0]!;
  /** Squares (x, z, side) cleared and marked for the corner being tried; lots and their yards never overlap. */
  const cleared: number[] = [];
  const marked: number[] = [];
  /** `occupancy.isFree(x, z, t)` as if `cleared` were cleared and `marked` marked (each with its yard). */
  const isFreeNow = (x: number, z: number, t: number): boolean => {
    if (!occupancy.inside(x, z, t)) return false;
    const x0 = Math.max(0, x - yb(t));
    const x1 = Math.min(ow, x + t + ya(t));
    const z0 = Math.max(0, z - yb(t));
    const z1 = Math.min(od, z + t + ya(t));
    // A marked square whose yard reaches into the window: taken.
    for (let k = 0; k < marked.length; k += 3) {
      const ms = marked[k + 2]!;
      const mx = marked[k]! - yb(ms);
      const mz = marked[k + 1]! - yb(ms);
      const me = ms + yb(ms) + ya(ms);
      if (mx < x1 && x0 < mx + me && mz < z1 && z0 < mz + me) return false;
    }
    // Cells taken in the window, without those of the cleared squares and their yards.
    let n = occupied(x0, z0, x1, z1);
    for (let k = 0; k < cleared.length && n > 0; k += 3) {
      const qs = cleared[k + 2]!;
      const qx = cleared[k]! - yb(qs);
      const qz = cleared[k + 1]! - yb(qs);
      const qe = qs + yb(qs) + ya(qs);
      n -= occupied(Math.max(x0, qx), Math.max(z0, qz), Math.min(x1, qx + qe), Math.min(z1, qz + qe));
    }
    return n === 0;
  };
  /** The six lots for a square of side t along an anchor lot (ax, az) of side as, each the street apart. */
  const along = (ax: number, az: number, as: number, t: number, visit: (x: number, z: number) => void): void => {
    const after = as + ya(as) + yb(t);
    const before = ya(t) + yb(as) + t;
    visit(ax + after, az);
    visit(ax, az + after);
    visit(ax - before, az);
    visit(ax, az - before);
    visit(ax + after, az + as - t);
    visit(ax + as - t, az + after);
  };
  // The lots along the buildings of the field that are free in the field as it is, per side: (position in
  // `placed`, x, z). Found once per side. A lot along a building that stays is free for a corner tried exactly when
  // it is one of these and no marked square is in its way, or when the land a building gives way on is in its
  // window; those lots are found through the buckets below, so a corner never walks every building of the field.
  const freeAlong = new Map<number, Int32Array>();
  const freeAlongOf = (t: number): Int32Array => {
    let found = freeAlong.get(t);
    if (!found) {
      const out: number[] = [];
      for (let p = 0; p < count; p++) {
        const j = placed[p]!;
        along(lx[j]!, lz[j]!, sizes[j]!, t, (x, z) => {
          if (occupancy.inside(x, z, t) && occupied(Math.max(0, x - yb(t)), Math.max(0, z - yb(t)), Math.min(ow, x + t + ya(t)), Math.min(od, z + t + ya(t))) === 0) out.push(p, x, z);
        });
      }
      found = Int32Array.from(out);
      freeAlong.set(t, found);
    }
    return found;
  };
  // The buildings of the field in buckets of `BUCKET` metres by their north-west corner.
  const BUCKET = 16;
  const columns = Math.floor(ow / BUCKET) + 1;
  const rows = Math.floor(od / BUCKET) + 1;
  const buckets: number[][] = Array.from({ length: columns * rows }, () => []);
  let largest = 0;
  for (let p = 0; p < count; p++) {
    const j = placed[p]!;
    buckets[Math.floor(lz[j]! / BUCKET) * columns + Math.floor(lx[j]! / BUCKET)]!.push(p);
    largest = Math.max(largest, sizes[j]!);
  }
  /** Every building (position in `placed`) a lot of side t along which can have a cell of the square (qx, qz, qs) in its window. */
  const alongSquare = (qx: number, qz: number, qs: number, t: number, visit: (p: number) => void): void => {
    // A lot along (ax, az, as) lies in [ax - street - t, ax + as + street + t], its window a yard further out, and
    // the square cleared has its yard too: four yards at most.
    const reach = 2 * (YARD_BEFORE_MAX + YARD_AFTER_MAX) + t;
    const x0 = qx - largest - reach;
    const x1 = qx + qs + reach;
    const z0 = qz - largest - reach;
    const z1 = qz + qs + reach;
    for (let r = Math.max(0, Math.floor(z0 / BUCKET)); r <= Math.min(rows - 1, Math.floor(z1 / BUCKET)); r++) {
      for (let c = Math.max(0, Math.floor(x0 / BUCKET)); c <= Math.min(columns - 1, Math.floor(x1 / BUCKET)); c++) {
        for (const p of buckets[r * columns + c]!) {
          const j = placed[p]!;
          const ax = lx[j]!;
          const az = lz[j]!;
          const as = sizes[j]!;
          if (ax - reach < qx + qs && qx < ax + as + reach && az - reach < qz + qs && qz < az + as + reach) visit(p);
        }
      }
    }
  };
  /** The buildings that give way for the corner being tried. */
  let away = new Set<number>();
  /**
   * Free land for a square of side t nearest the centre (ox, oz) / 2, along a building that stays, along the `extra`
   * squares (x, z, side: the new lot, the lots moved to) or at the corner of the field. The nearest by (cost, z, x):
   * which lots are looked at first does not matter.
   */
  const nearestFree = (t: number, ox: number, oz: number, extra: readonly number[]): { x: number; z: number } | null => {
    let bx = -1;
    let bz = -1;
    let bc = Infinity;
    const consider = (x: number, z: number): void => {
      if (!occupancy.inside(x, z, t)) return;
      const c = centreCost(x, z, t, ox, oz);
      if (c > bc || (c === bc && (z > bz || (z === bz && x >= bx)))) return;
      if (!isFreeNow(x, z, t)) return;
      bx = x;
      bz = z;
      bc = c;
    };
    const free = freeAlongOf(t);
    for (let k = 0; k < free.length; k += 3) if (!away.has(placed[free[k]!]!)) consider(free[k + 1]!, free[k + 2]!);
    for (let k = 0; k < cleared.length; k += 3) {
      alongSquare(cleared[k]!, cleared[k + 1]!, cleared[k + 2]!, t, (p) => {
        const j = placed[p]!;
        if (!away.has(j)) along(lx[j]!, lz[j]!, sizes[j]!, t, consider);
      });
    }
    for (let k = 0; k < extra.length; k += 3) along(extra[k]!, extra[k + 1]!, extra[k + 2]!, t, consider);
    consider(0, 0);
    return bx < 0 ? null : { x: bx, z: bz };
  };
  // The buildings a lot at (x, z) hits are those it hits along x and along z. Both are found once per line, as bit
  // sets over `placed`, so a corner costs one AND of them instead of a walk over every building of the field (a
  // district of thousands has tens of thousands of corners).
  const words = (count + 31) >>> 5;
  const alongX = new Uint32Array(xList.length * words);
  const alongZ = new Uint32Array(zList.length * words);
  xList.forEach((x, a) => {
    for (let p = 0; p < count; p++) {
      const j = placed[p]!;
      if (lx[j]! - yb(sizes[j]!) < x + s + ya(s) && x - yb(s) < lx[j]! + sizes[j]! + ya(sizes[j]!)) alongX[a * words + (p >>> 5)]! |= 1 << (p & 31);
    }
  });
  zList.forEach((z, b) => {
    for (let p = 0; p < count; p++) {
      const j = placed[p]!;
      if (lz[j]! - yb(sizes[j]!) < z + s + ya(s) && z - yb(s) < lz[j]! + sizes[j]! + ya(sizes[j]!)) alongZ[b * words + (p >>> 5)]! |= 1 << (p & 31);
    }
  });
  const bits = (v: number): number => {
    v -= (v >>> 1) & 0x55555555;
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
  };
  let best: { x: number; z: number; moves: [number, number, number][]; cost: number } | null = null;
  for (let b = 0; b < zList.length; b++) {
    const z = zList[b]!;
    for (let a = 0; a < xList.length; a++) {
      const x = xList[a]!;
      // More than `limit` buildings in the way: not this corner (as many as the best so far at most).
      const limit = best ? Math.min(max, best.moves.length) : max;
      let hits = 0;
      for (let w = 0; w < words && hits <= limit; w++) hits += bits(alongX[a * words + w]! & alongZ[b * words + w]!);
      if (hits === 0 || hits > limit) continue;
      // The plaza gives way to nothing.
      if (plaza && overlaps(plaza, x - yb(s), z - yb(s), s + yb(s) + ya(s), s + yb(s) + ya(s), 0)) continue;
      // The buildings hit, in the order of `placed`.
      const hit: number[] = [];
      for (let w = 0; w < words; w++) {
        let v = alongX[a * words + w]! & alongZ[b * words + w]!;
        while (v !== 0) {
          const low = v & -v;
          hit.push(placed[(w << 5) + 31 - Math.clz32(low)]!);
          v ^= low;
        }
      }
      let cost = centreCost(x, z, s, cx, cz);
      if (best && hit.length === best.moves.length && cost >= best.cost) continue;
      away = new Set(hit);
      cleared.length = 0;
      marked.length = 0;
      for (const j of hit) cleared.push(lx[j]!, lz[j]!, sizes[j]!);
      // The new lot and the lots moved to are marked, and new land to build along.
      marked.push(x, z, s);
      const moves: [number, number, number][] = [];
      hit.sort((u, v) => sizes[v]! - sizes[u]! || u - v);
      for (const j of hit) {
        const to = nearestFree(sizes[j]!, 2 * lx[j]! + sizes[j]!, 2 * lz[j]! + sizes[j]!, marked);
        if (!to) break;
        marked.push(to.x, to.z, sizes[j]!);
        moves.push([j, to.x, to.z]);
        cost += centreCost(to.x, to.z, sizes[j]!, 2 * lx[j]! + sizes[j]!, 2 * lz[j]! + sizes[j]!);
      }
      // The field keeps building land: the smallest regular lot stays free, or the next building to come would
      // find the district full and lay it out again.
      const keepsLand = moves.length === hit.length && nearestFree(LAYOUT.minFreeLot, cx, cz, marked) !== null;
      if (!keepsLand) continue;
      if (!best || moves.length < best.moves.length || cost < best.cost) best = { x, z, moves, cost };
    }
  }
  return best && { x: best.x, z: best.z, moves: best.moves };
}
