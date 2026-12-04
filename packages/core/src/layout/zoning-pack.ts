/**
 * Zoning in the packing: where a building stands in its district and where a district stands among its
 * siblings, with as little change to the packing as possible. Pure geometry on whole metres, like `pack.ts`.
 *
 * - `placeInField`: buildings at the square or at the edge trade lots with buildings of the same footprint. The field
 *   keeps its size and every lot stays where it is; only who stands on which lot changes. A building whose footprint
 *   no other building in the district shares stays where it is.
 * - `packAround` (the default): districts around a middle, core inside, edge outside; each outer ring keeps out
 *   of the bounding box of the rings inside it.
 * - `packRings`: the earlier substitute form, kept as a choice (`LayoutZoning.ringForm: "bands"`): core in the north,
 *   middle, edge in the south, each a band of rows like `packBlocks`, all bands as wide as the whole would be.
 *
 * Whether lots kept from a plan still follow the rings is not read from the geometry but from the plan
 * (`CityPlan.rings`): a changed ring lays its group out once again (as when surveyed anew), and a group whose rings
 * are as planned keeps its lots however its districts grow.
 */

import {
  aspectPenalty,
  candidateWidths,
  overlaps,
  packBlocks,
  packShelves,
  type Box,
  type Numbers,
  type Size,
} from "./pack.js";

/** What `placeInField` reads per building: 0 as laid out, 1 at the square, 2 at the edge. */
export const PlaceWant = { Normal: 0, Square: 1, Edge: 2 } as const;

/**
 * Gives taller buildings the lots nearer the middle of a freshly packed field. Lots are traded only between
 * buildings of the same footprint, so the packing, streets and free building land stay exactly as they were.
 * Equal-height buildings keep their order from the packing. Returns the number of buildings that moved.
 */
export function placeSkylineInField(sizes: Numbers, heights: Numbers, n: number, x: Numbers, z: Numbers): number {
  if (n < 2) return 0;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let k = 0; k < n; k++) {
    minX = Math.min(minX, x[k]!);
    minZ = Math.min(minZ, z[k]!);
    maxX = Math.max(maxX, x[k]! + sizes[k]!);
    maxZ = Math.max(maxZ, z[k]! + sizes[k]!);
  }
  const bySize = new Map<number, number[]>();
  for (let k = 0; k < n; k++) {
    const list = bySize.get(sizes[k]!);
    if (list) list.push(k);
    else bySize.set(sizes[k]!, [k]);
  }
  let moved = 0;
  for (const [s, list] of bySize) {
    if (list.length < 2) continue;
    const central = (k: number) => (2 * x[k]! + s - minX - maxX) ** 2 + (2 * z[k]! + s - minZ - maxZ) ** 2;
    const lots = [...list].sort((a, b) => central(a) - central(b) || z[a]! - z[b]! || x[a]! - x[b]!);
    const rank = new Map(lots.map((k, i) => [k, i]));
    const buildings = [...list].sort((a, b) => heights[b]! - heights[a]! || rank.get(a)! - rank.get(b)!);
    const oldX = list.map((k) => x[k]!);
    const oldZ = list.map((k) => z[k]!);
    const oldAt = new Map(list.map((k, i) => [k, i]));
    for (let i = 0; i < buildings.length; i++) {
      const building = buildings[i]!;
      const lot = lots[i]!;
      if (building !== lot) moved++;
      const at = oldAt.get(lot)!;
      x[building] = oldX[at]!;
      z[building] = oldZ[at]!;
    }
  }
  return moved;
}

/**
 * Lets buildings that want the square take the lots nearest the middle of the built-up part, and buildings that want
 * the edge the lots nearest its border, by trading lots with buildings of the same footprint. Others move only when
 * their lot is taken; they get the lot of the one that took it. Returns the number of trades.
 *
 * Settled: when everyone already stands where they want, nothing moves, so a layout carried forward from a plan
 * stays as it is. Ties go to the northern, then western lot.
 */
export function placeInField(sizes: Numbers, n: number, x: Numbers, z: Numbers, want: ArrayLike<number>): number {
  let wanted = false;
  for (let k = 0; k < n && !wanted; k++) if (want[k] !== PlaceWant.Normal) wanted = true;
  if (!wanted) return 0;
  // The built-up part; its middle and border, doubled to stay in whole numbers.
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let k = 0; k < n; k++) {
    minX = Math.min(minX, x[k]!);
    minZ = Math.min(minZ, z[k]!);
    maxX = Math.max(maxX, x[k]! + sizes[k]!);
    maxZ = Math.max(maxZ, z[k]! + sizes[k]!);
  }
  const bySize = new Map<number, number[]>();
  for (let k = 0; k < n; k++) {
    const list = bySize.get(sizes[k]!);
    if (list) list.push(k);
    else bySize.set(sizes[k]!, [k]);
  }
  let trades = 0;
  for (const [s, list] of bySize) {
    if (list.length < 2 || !list.some((k) => want[k] !== PlaceWant.Normal)) continue;
    // Lots of this footprint, and who stands on them.
    const lotX = list.map((k) => x[k]!);
    const lotZ = list.map((k) => z[k]!);
    const at = list.slice();
    const lotOf = new Map<number, number>(list.map((k, l) => [k, l]));
    const lots = list.map((_, l) => l);
    const north = (a: number, b: number) => lotZ[a]! - lotZ[b]! || lotX[a]! - lotX[b]!;
    const central = (l: number) => (2 * lotX[l]! + s - minX - maxX) ** 2 + (2 * lotZ[l]! + s - minZ - maxZ) ** 2;
    const toBorder = (l: number) => Math.min(lotX[l]! - minX, maxX - lotX[l]! - s, lotZ[l]! - minZ, maxZ - lotZ[l]! - s);
    const claim = (group: number[], targets: number[]): void => {
      const mine = new Set(group);
      const taken = new Set(targets);
      const free = targets.filter((l) => !mine.has(at[l]!));
      const movers = group.filter((k) => !taken.has(lotOf.get(k)!));
      for (let i = 0; i < movers.length; i++) {
        const k = movers[i]!;
        const target = free[i]!;
        const other = at[target]!;
        const from = lotOf.get(k)!;
        at[target] = k;
        at[from] = other;
        lotOf.set(k, target);
        lotOf.set(other, from);
        trades++;
      }
    };
    const square = list.filter((k) => want[k] === PlaceWant.Square);
    const byMiddle = [...lots].sort((a, b) => central(a) - central(b) || north(a, b));
    claim(square, byMiddle.slice(0, square.length));
    const rest = byMiddle.slice(square.length);
    const edge = list.filter((k) => want[k] === PlaceWant.Edge);
    const byBorder = [...rest].sort((a, b) => toBorder(a) - toBorder(b) || central(b) - central(a) || north(a, b));
    claim(edge, byBorder.slice(0, edge.length));
    for (let l = 0; l < at.length; l++) {
      x[at[l]!] = lotX[l]!;
      z[at[l]!] = lotZ[l]!;
    }
  }
  return trades;
}

/** Ring of an item for `packRings`: 0 core, 1 middle, 2 edge; -1 has no ring of its own and packs with the middle. */
export type RingOf = ArrayLike<number>;

/**
 * Districts in bands from north to south: core, middle (and those without a ring), edge. Inside a band the order is
 * kept, as in `packBlocks`. All bands share the row width the whole would get from `packBlocks`, so the group keeps
 * about its shape.
 */
export function packRings(w: Numbers, d: Numbers, n: number, ring: RingOf, gap: number, aspect: number, x: Numbers, z: Numbers): Size {
  if (n === 0) return { w: 0, d: 0 };
  const whole = packBlocks(w, d, n, gap, aspect, x, z);
  let width = 0;
  let top = 0;
  for (let band = 0; band < 3; band++) {
    const members: number[] = [];
    for (let k = 0; k < n; k++) if ((ring[k]! < 0 ? 1 : ring[k]!) === band) members.push(k);
    if (members.length === 0) continue;
    const bw = members.map((k) => w[k]!);
    const bd = members.map((k) => d[k]!);
    const bx = new Array<number>(members.length).fill(0);
    const bz = new Array<number>(members.length).fill(0);
    const size = packShelves(bw, bd, members.length, gap, whole.w, bx, bz);
    members.forEach((k, j) => {
      x[k] = bx[j]!;
      z[k] = top + bz[j]!;
    });
    width = Math.max(width, size.w);
    top += size.d + gap;
  }
  return { w: width, d: top - gap };
}

/** Weights of one try of `packAround` while it places a ring. */
export interface AroundTuning {
  /** Weight of the distance between the middle of the core and the middle of the whole, per side length. */
  centre: number;
  /** Weight of the aspect of the whole (`packBlocks` weighs it 0.5). */
  aspect: number;
}

/**
 * The tries of `packAround`, each with every width of the inner block; the best whole wins. Measured on 1,383 groups
 * of S, M and L and on whole cities: a weak pull to the middle packs tighter, a strong one keeps the core in
 * the middle where the land allows; the three together waste less than any one alone and keep the core as central.
 */
export const AROUND_TUNINGS: readonly AroundTuning[] = [
  { centre: 0.5, aspect: 0.5 },
  { centre: 1, aspect: 0.5 },
  { centre: 2, aspect: 0.5 },
];

/** Weight of the distance between the middle of the core and the middle of the whole in the final choice. */
const AROUND_CENTRE = 1;

/**
 * Districts packed around a middle: the innermost ring present (core, else middle) is a block like
 * `packBlocks` in the middle; each outer ring lies around everything inside it. An item of an outer ring never
 * reaches into the bounding box of the inner rings (with a street between), so the inner rings stay one rectangle
 * that the outer ones surround on as many sides as they fill. Items without a ring (-1) go with the middle.
 *
 * The items of an outer ring are placed one by one, the largest first, where the bounding box of the whole grows
 * least, stays close to `aspect`, and keeps the core near its middle; a spot that does not grow the box (a notch
 * between items of the same ring) is taken first. Among several widths of the inner block and the tries of
 * `AROUND_TUNINGS` the whole is kept that wastes the least land and comes closest to `aspect`, as in `packBlocks`, with
 * the core near its middle. With one ring present it is `packBlocks`. Same input, same output.
 */
export function packAround(w: Numbers, d: Numbers, n: number, ring: RingOf, gap: number, aspect: number, x: Numbers, z: Numbers, tunings: readonly AroundTuning[] = AROUND_TUNINGS): Size {
  if (n === 0) return { w: 0, d: 0 };
  const levels: number[][] = [[], [], []];
  for (let k = 0; k < n; k++) levels[ring[k]! < 0 ? 1 : ring[k]!]!.push(k);
  const present = levels.filter((l) => l.length > 0);
  if (present.length <= 1) return packBlocks(w, d, n, gap, aspect, x, z);
  let area = 0;
  for (let k = 0; k < n; k++) area += (w[k]! + gap) * (d[k]! + gap);
  const inner = present[0]!;
  const iw = inner.map((k) => w[k]!);
  const id = inner.map((k) => d[k]!);
  let innerArea = 0;
  let widest = 0;
  for (let j = 0; j < inner.length; j++) {
    innerArea += (iw[j]! + gap) * (id[j]! + gap);
    widest = Math.max(widest, iw[j]!);
  }
  const ix = new Array<number>(inner.length).fill(0);
  const iz = new Array<number>(inner.length).fill(0);
  const tx = new Array<number>(n).fill(0);
  const tz = new Array<number>(n).fill(0);
  let bestScore = Infinity;
  let best: Size = { w: 0, d: 0 };
  const widths = candidateWidths(innerArea, aspect, widest);
  // The outer rings, largest first.
  const outer = present.slice(1).map((level) => [...level].sort((a, b) => w[b]! * d[b]! - w[a]! * d[a]! || a - b));
  // Widths that give the same inner block give the same whole: each block once.
  const blocks: number[][] = [];
  for (const width of widths) {
    packShelves(iw, id, inner.length, gap, width, ix, iz);
    const block = [...ix, ...iz];
    if (!blocks.some((b) => b.every((v, k) => v === block[k]))) blocks.push(block);
  }
  for (const tuning of tunings) {
    for (const block of blocks) {
      inner.forEach((k, j) => {
        tx[k] = block[j]!;
        tz[k] = block[inner.length + j]!;
      });
      const placed = aroundRings(w, d, inner, outer, gap, aspect, tx, tz, tuning);
      const score = ((placed.w + gap) * (placed.d + gap)) / area + aspectPenalty(placed.w, placed.d, aspect) * 0.5 + AROUND_CENTRE * placed.off;
      if (score < bestScore) {
        bestScore = score;
        best = { w: placed.w, d: placed.d };
        for (let k = 0; k < n; k++) {
          x[k] = tx[k]!;
          z[k] = tz[k]!;
        }
      }
    }
  }
  return best;
}

/**
 * The spots of `aroundRings` along one axis, reused from item to item: `add` collects positions (repeats allowed),
 * `order` keeps each once, ordered by the length of the whole with the item there (shortest first), with that length
 * (`size`), the half of the distance between the middle of the whole and that of the core per length (`off`), and
 * whether the item lies beside the inner rings along this axis (`beside`, within a street).
 */
class Axis {
  at = new Int32Array(64);
  size = new Int32Array(64);
  off = new Float64Array(64);
  beside = new Uint8Array(64);
  private spots = new Int32Array(64);
  private sorted = new Int32Array(64);
  n = 0;
  private count = 0;

  clear(): void {
    this.count = 0;
  }

  add(p: number): void {
    if (this.count === this.spots.length) {
      const next = new Int32Array(2 * this.count);
      next.set(this.spots);
      this.spots = next;
    }
    this.spots[this.count++] = p;
  }

  /** For an item of length `len`, the whole being `lo`..`hi`, the core's middle `c` (doubled), the inner rings `hullAt`, `hullLen`. */
  order(lo: number, hi: number, len: number, c: number, hullAt: number, hullLen: number, gap: number): void {
    const sorted = this.spots.subarray(0, this.count).sort();
    if (this.at.length < this.count) {
      const size = 2 * this.count;
      this.at = new Int32Array(size);
      this.size = new Int32Array(size);
      this.off = new Float64Array(size);
      this.beside = new Uint8Array(size);
      this.sorted = new Int32Array(size);
    }
    // Each position once, ascending.
    let m = 0;
    for (let i = 0; i < sorted.length; i++) if (m === 0 || sorted[i] !== this.sorted[m - 1]) this.sorted[m++] = sorted[i]!;
    this.n = m;
    const lengthAt = (p: number): number => Math.max(hi, p + len) - Math.min(lo, p);
    // The length falls, stays and rises along the positions: from the shortest outwards, the shorter side first.
    let low = 0;
    for (let i = 1; i < m; i++) if (lengthAt(this.sorted[i]!) < lengthAt(this.sorted[low]!)) low = i;
    let left = low - 1;
    let right = low;
    for (let k = 0; k < m; k++) {
      const p = right < m && (left < 0 || lengthAt(this.sorted[right]!) <= lengthAt(this.sorted[left]!)) ? this.sorted[right++]! : this.sorted[left--]!;
      const start = Math.min(lo, p);
      const length = Math.max(hi, p + len) - start;
      this.at[k] = p;
      this.size[k] = length;
      this.off[k] = Math.abs(2 * start + length - c) / (2 * length);
      this.beside[k] = p < hullAt + hullLen + gap && hullAt < p + len + gap ? 1 : 0;
    }
  }
}
const AXIS_X = new Axis();
const AXIS_Z = new Axis();

/**
 * Places the outer rings of `packAround` (each in the order given) around the inner block already in `x`, `z`, then
 * moves everything so that the whole starts at (0, 0). Returns the size of the whole and how far the middle of the
 * core lies from its middle (per side length, 0 to 1).
 */
function aroundRings(w: Numbers, d: Numbers, inner: readonly number[], outer: readonly number[][], gap: number, aspect: number, x: Numbers, z: Numbers, tuning: AroundTuning): Size & { off: number } {
  // Bounding box of everything placed so far.
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  const grow = (k: number): void => {
    x0 = Math.min(x0, x[k]!);
    z0 = Math.min(z0, z[k]!);
    x1 = Math.max(x1, x[k]! + w[k]!);
    z1 = Math.max(z1, z[k]! + d[k]!);
  };
  for (const k of inner) grow(k);
  // The middle of the core, doubled.
  const cx = x0 + x1;
  const cz = z0 + z1;
  for (const order of outer) {
    // Everything inside this ring, as one box the ring may not reach into.
    const hull: Box = { x: x0, z: z0, w: x1 - x0, d: z1 - z0 };
    const mine: Box[] = [];
    for (const k of order) {
      const wk = w[k]!;
      const dk = d[k]!;
      // Spots along the inner rings and the items of this ring placed so far, and in the middle of each side.
      const ax = AXIS_X;
      const az = AXIS_Z;
      ax.clear();
      az.clear();
      const along = (b: Box): void => {
        ax.add(b.x + b.w + gap);
        ax.add(b.x - gap - wk);
        ax.add(b.x);
        ax.add(b.x + b.w - wk);
        az.add(b.z + b.d + gap);
        az.add(b.z - gap - dk);
        az.add(b.z);
        az.add(b.z + b.d - dk);
      };
      along(hull);
      for (const b of mine) along(b);
      ax.add(hull.x + Math.floor((hull.w - wk) / 2));
      az.add(hull.z + Math.floor((hull.d - dk) / 2));
      // The spot is the least (cost, near, z, x) among the free ones, whatever the order they are looked at in. The
      // cost is at least the area of the whole, so with the spots of each axis ordered by the length of the whole, the
      // rest of a row, and all further rows, are left out once that area is above the best cost so far.
      ax.order(x0, x1, wk, cx, hull.x, hull.w, gap);
      az.order(z0, z1, dk, cz, hull.z, hull.d, gap);
      const minD = az.size[0]!;
      let bestCost = Infinity;
      let bestNear = Infinity;
      let bx = 0;
      let bz = 0;
      for (let i = 0; i < ax.n; i++) {
        const nw = ax.size[i]!;
        if (nw * minD > bestCost) break;
        const px = ax.at[i]!;
        const ox = ax.off[i]!;
        const hx = ax.beside[i]!;
        const ex = 2 * px + wk - cx;
        for (let j = 0; j < az.n; j++) {
          const nd = az.size[j]!;
          if (nw * nd > bestCost) break;
          // In the bounding box of the inner rings (with a street between).
          if (hx && az.beside[j]) continue;
          const pz = az.at[j]!;
          const off = ox + az.off[j]!;
          const cost = nw * nd * (1 + aspectPenalty(nw, nd, aspect) * tuning.aspect + tuning.centre * off);
          if (cost > bestCost) continue;
          const ez = 2 * pz + dk - cz;
          const near = ex * ex + ez * ez;
          if (cost === bestCost && (near > bestNear || (near === bestNear && (pz > bz || (pz === bz && px >= bx))))) continue;
          let free = true;
          for (const b of mine) {
            if (overlaps(b, px, pz, wk, dk, gap)) {
              free = false;
              break;
            }
          }
          if (!free) continue;
          bestCost = cost;
          bestNear = near;
          bx = px;
          bz = pz;
        }
      }
      x[k] = bx;
      z[k] = bz;
      mine.push({ x: bx, z: bz, w: wk, d: dk });
      grow(k);
    }
  }
  for (const level of [inner, ...outer]) {
    for (const k of level) {
      x[k] = x[k]! - x0;
      z[k] = z[k]! - z0;
    }
  }
  const width = x1 - x0;
  const depth = z1 - z0;
  return { w: width, d: depth, off: Math.abs(cx - 2 * x0 - width) / (2 * width) + Math.abs(cz - 2 * z0 - depth) / (2 * depth) };
}
