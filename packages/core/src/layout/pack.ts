/**
 * Packing routines of the layout. Pure geometry on whole metres; no knowledge of the model.
 *
 * Three ways to place children in a parent, all order-preserving (order is semantic, not by size):
 *
 * - `packField`  buildings of a district, alphabetical, with building land.
 * - `packBlocks` districts of a city or of a parent district, alphabetical.
 * - `packRanks`  cities and regions, south to north by dependency rank, the tests apart (north or east).
 *
 * Two ways to add to what is already there:
 *
 * - `Occupancy`    free lots in a building field.
 * - `findFreeSpot` free land between the children of a group.
 */

import { FOOTPRINTS, LAYOUT, STREETS } from "./params.js";

/**
 * The street a building of footprint side `side` wants (`STREETS`): that of the largest size class not larger than it,
 * the smallest class's below it. Sides of no class (a lot of an old or hand-made plan) get the street of the class below.
 */
export function streetOf(side: number): number {
  let k = 0;
  while (k + 1 < FOOTPRINTS.length && FOOTPRINTS[k + 1]! <= side) k++;
  return STREETS[k]!;
}

/** Yard of a building on its west and north side: half its street, rounded down. */
export function yardBefore(side: number): number {
  return Math.floor(streetOf(side) / 2);
}

/** Yard of a building on its east and south side: half its street, rounded up. */
export function yardAfter(side: number): number {
  return Math.ceil(streetOf(side) / 2);
}

/** The widest yard on the east and south side of any building. */
export const YARD_AFTER_MAX = Math.ceil(STREETS[STREETS.length - 1]! / 2);
/** The widest yard on the west and north side of any building. */
export const YARD_BEFORE_MAX = Math.floor(STREETS[STREETS.length - 1]! / 2);

/**
 * Street between a building of side `a` west (or north) of one of side `b`: the east yard of the first and the west yard
 * of the second. Equal sides: their street (`STREETS`).
 */
export function streetBetween(a: number, b: number): number {
  return yardAfter(a) + yardBefore(b);
}

/**
 * `true` if two squares (x, z, side) keep the street between buildings (`streetBetween`) along at least one axis, so
 * their yards do not overlap.
 */
export function keepsStreet(ax: number, az: number, as: number, ad: number, bx: number, bz: number, bs: number, bd: number): boolean {
  const as2 = Math.min(as, ad);
  const bs2 = Math.min(bs, bd);
  return ax + as + yardAfter(as2) <= bx - yardBefore(bs2) || bx + bs + yardAfter(bs2) <= ax - yardBefore(as2) || az + ad + yardAfter(as2) <= bz - yardBefore(bs2) || bz + bd + yardAfter(bs2) <= az - yardBefore(as2);
}

/** A readable and writable list of numbers: a plain array or a typed array. */
export interface Numbers {
  [index: number]: number;
  readonly length: number;
}

export interface Size {
  w: number;
  d: number;
}

export interface Box extends Size {
  x: number;
  z: number;
}

/** An item may be stacked below a narrower one only up to this factor of the first item in the column. */
const STACK_WIDEN = 1.5;

/** Widths to try around the width that would give the wanted aspect ratio. */
const WIDTH_FACTORS = [0.7, 0.8, 0.9, 1, 1.12, 1.25, 1.4, 1.6, 1.85, 2.15];

interface ColumnState {
  x: number;
  w: number;
  first: number;
  depth: number;
  extent: number;
}

/**
 * Lays items [from, to) into one row of the given depth. Items go into columns from west to east; inside a
 * column they are stacked from north to south as long as they fit the row depth. So a row that holds one deep
 * item is not mostly empty next to it. Reading order: down a column, then the next column.
 */
function flowRow(w: Numbers, d: Numbers, from: number, to: number, gap: number, depth: number, state: ColumnState, x: Numbers | null, z: Numbers | null, rowZ: number): void {
  let cx = 0;
  let cw = 0;
  let first = 0;
  let cd = 0;
  let extent = 0;
  for (let k = from; k < to; k++) {
    const wk = w[k]!;
    const dk = d[k]!;
    if (cd > 0 && cd + gap + dk <= depth && wk <= first * STACK_WIDEN) {
      if (x && z) {
        x[k] = cx;
        z[k] = rowZ + cd + gap;
      }
      cd += gap + dk;
      if (wk > cw) cw = wk;
    } else {
      if (cd > 0) cx += cw + gap;
      cw = first = wk;
      cd = dk;
      if (x && z) {
        x[k] = cx;
        z[k] = rowZ;
      }
    }
    if (cx + cw > extent) extent = cx + cw;
  }
  state.x = cx;
  state.w = cw;
  state.first = first;
  state.depth = cd;
  state.extent = extent;
}

/**
 * Packs n items in the given order into rows no wider than `maxWidth` (a single item may be wider).
 * Rows run west to east and follow each other from north to south. Writes positions to `x` and `z`, and
 * the index of the first item of every row to `rowStart` if given.
 */
export function packShelves(w: Numbers, d: Numbers, n: number, gap: number, maxWidth: number, x: Numbers, z: Numbers, rowStart: number[] | null = null): Size {
  const state: ColumnState = { x: 0, w: 0, first: 0, depth: 0, extent: 0 };
  const trial: ColumnState = { x: 0, w: 0, first: 0, depth: 0, extent: 0 };
  let i = 0;
  let rowZ = 0;
  let width = 0;
  while (i < n) {
    let depth = d[i]!;
    let end = i + 1;
    flowRow(w, d, i, end, gap, depth, state, null, null, 0);
    while (end < n) {
      const wk = w[end]!;
      const dk = d[end]!;
      if (dk > depth) {
        // A deeper item changes how everything before it stacks: lay the row out again.
        flowRow(w, d, i, end + 1, gap, dk, trial, null, null, 0);
        if (trial.extent > maxWidth) break;
        depth = dk;
        state.x = trial.x;
        state.w = trial.w;
        state.first = trial.first;
        state.depth = trial.depth;
        state.extent = trial.extent;
      } else if (state.depth + gap + dk <= depth && wk <= state.first * STACK_WIDEN) {
        const cw = Math.max(state.w, wk);
        if (state.x + cw > maxWidth) break;
        state.depth += gap + dk;
        state.w = cw;
        if (state.x + cw > state.extent) state.extent = state.x + cw;
      } else {
        const nx = state.x + state.w + gap;
        if (nx + wk > maxWidth) break;
        state.x = nx;
        state.w = state.first = wk;
        state.depth = dk;
        if (nx + wk > state.extent) state.extent = nx + wk;
      }
      end++;
    }
    flowRow(w, d, i, end, gap, depth, state, x, z, rowZ);
    if (rowStart) rowStart.push(i);
    if (state.extent > width) width = state.extent;
    rowZ += depth + gap;
    i = end;
  }
  return { w: width, d: n > 0 ? rowZ - gap : 0 };
}

export function candidateWidths(area: number, aspect: number, widest: number): number[] {
  const base = Math.sqrt(area * aspect);
  const out: number[] = [];
  for (const f of WIDTH_FACTORS) {
    const width = Math.max(widest, Math.round(base * f));
    if (out[out.length - 1] !== width) out.push(width);
  }
  return out;
}

export function aspectPenalty(w: number, d: number, target: number): number {
  const a = w / Math.max(1, d);
  return (a > target ? a / target : target / a) - 1;
}

/**
 * Building land of a field: the share that lies outside the built-up part (the bounding box of the buildings).
 * This is contiguous land in the south or east of the district, where whole lots fit. Gaps inside the
 * built-up part (rows that end early, a low building next to a deep one) come on top and are not counted.
 */
export function reserveShare(built: Size, field: Size): number {
  return 1 - (built.w * built.d) / (field.w * field.d);
}

/**
 * Adds building land to the built-up part of a field: a strip in the south or in the east, whichever brings
 * the share closer to the target and the field closer to the wanted shape. The strip is never narrower than
 * one lot plus the widest street to it, so tiny districts end up above the range.
 */
export function withReserve(built: Size, after = YARD_AFTER_MAX): Size {
  const least = reserveStrip(after);
  const ratio = LAYOUT.reserve / (1 - LAYOUT.reserve);
  const south = { w: Math.max(built.w, LAYOUT.minFreeLot), d: built.d + Math.max(least, Math.ceil(built.d * ratio - 1e-9)) };
  const east = { w: built.w + Math.max(least, Math.ceil(built.w * ratio - 1e-9)), d: Math.max(built.d, LAYOUT.minFreeLot) };
  const cost = (field: Size) => Math.abs(reserveShare(built, field) - LAYOUT.reserve) * 4 + aspectPenalty(field.w, field.d, LAYOUT.fieldAspect) * 0.5;
  return cost(east) < cost(south) ? east : south;
}

/**
 * Width of the strip of building land at least: the smallest regular free lot and the street to it from the buildings of
 * the field, whose widest yard on the east and south side is `after` (by default the widest of all).
 */
export function reserveStrip(after = YARD_AFTER_MAX): number {
  return LAYOUT.minFreeLot + after + yardBefore(LAYOUT.minFreeLot);
}

/** The widest yard on the east and south side of the buildings of sides `sizes` (0 without buildings). */
export function widestYardAfter(sizes: Numbers, n: number): number {
  let after = 0;
  for (let i = 0; i < n; i++) after = Math.max(after, yardAfter(sizes[i]!));
  return after;
}

/** A building field (`packField`): its size, and the square kept free in its middle (`plaza`), if one was asked for. */
export interface PackedField extends Size {
  plaza: Box | null;
}

/**
 * Buildings with their yards, in order, as squares without gaps (`packShelves`), the plaza (side `plaza`, no yard) as
 * the item at `at` (or none when `at < 0`). Writes the corners of the buildings (inside their yards) to `x` and `z`,
 * shifted so the field starts at 0 in both axes, and returns the built-up size and the plaza.
 */
function shelvesWithYards(sizes: Numbers, n: number, plaza: number, at: number, width: number, x: Numbers, z: Numbers): PackedField {
  const m = at >= 0 ? n + 1 : n;
  const w = new Array<number>(m);
  const px = new Array<number>(m).fill(0);
  const pz = new Array<number>(m).fill(0);
  for (let k = 0, i = 0; k < m; k++) w[k] = k === at ? plaza : sizes[i]! + streetOf(sizes[i++]!);
  packShelves(w, w, m, 0, width, px, pz);
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  let box: Box | null = null;
  for (let k = 0, i = 0; k < m; k++) {
    let bx: number;
    let bz: number;
    let s: number;
    if (k === at) {
      bx = px[k]!;
      bz = pz[k]!;
      s = plaza;
      box = { x: bx, z: bz, w: s, d: s };
    } else {
      s = sizes[i]!;
      bx = px[k]! + yardBefore(s);
      bz = pz[k]! + yardBefore(s);
      x[i] = bx;
      z[i] = bz;
      i++;
    }
    minX = Math.min(minX, bx);
    minZ = Math.min(minZ, bz);
    maxX = Math.max(maxX, bx + s);
    maxZ = Math.max(maxZ, bz + s);
  }
  if (m === 0) return { w: 0, d: 0, plaza: null };
  for (let i = 0; i < n; i++) {
    x[i] = x[i]! - minX;
    z[i] = z[i]! - minZ;
  }
  if (box) {
    box.x -= minX;
    box.z -= minZ;
  }
  return { w: maxX - minX, d: maxZ - minZ, plaza: box };
}

/**
 * Building field of a district: square footprints `sizes` in alphabetical order, each in its yard (`STREETS`), plus
 * building land. Among several row widths the one is taken that wastes the least area and comes closest to
 * `fieldAspect`.
 *
 * With `plaza` > 0 a free square of that side lies among the buildings, as near the middle of the built-up part as
 * their order allows: it takes the place in the order of the building nearest the middle, found anew a few times, and
 * the place whose square lies nearest the middle wins. The buildings around it keep their yards to it.
 */
export function packField(sizes: Numbers, n: number, x: Numbers, z: Numbers, plaza = 0): PackedField {
  const withPlaza = plaza > 0 && n > 0;
  let area = withPlaza ? plaza * plaza : 0;
  let widest = withPlaza ? plaza : 0;
  for (let i = 0; i < n; i++) {
    const s = sizes[i]! + streetOf(sizes[i]!);
    area += s * s;
    if (s > widest) widest = s;
  }
  const after = widestYardAfter(sizes, n);
  let at = withPlaza ? Math.floor(n / 2) : -1;
  let bestWidth = widest;
  let bestScore = Infinity;
  for (const width of candidateWidths(area, LAYOUT.fieldAspect, widest)) {
    const field = withReserve(shelvesWithYards(sizes, n, plaza, at, width, x, z), after);
    const score = (field.w * field.d) / area + aspectPenalty(field.w, field.d, LAYOUT.fieldAspect) * 0.5;
    if (score < bestScore) {
      bestScore = score;
      bestWidth = width;
    }
  }
  let built = shelvesWithYards(sizes, n, plaza, at, bestWidth, x, z);
  if (withPlaza) {
    // Twice the distance of the plaza's centre from the middle of the built-up part, squared.
    const offMiddle = (b: PackedField) => (2 * b.plaza!.x + plaza - b.w) ** 2 + (2 * b.plaza!.z + plaza - b.d) ** 2;
    let bestAt = at;
    let bestOff = offMiddle(built);
    const tried = new Set<number>([at]);
    for (let round = 0; round < 4; round++) {
      // The building nearest the middle: the plaza takes its place in the order.
      let next = -1;
      let nearest = Infinity;
      for (let i = 0; i < n; i++) {
        const s = sizes[i]!;
        const d = (2 * x[i]! + s - built.w) ** 2 + (2 * z[i]! + s - built.d) ** 2;
        if (d < nearest) {
          nearest = d;
          next = i;
        }
      }
      if (next < 0 || tried.has(next)) break;
      tried.add(next);
      const trial = shelvesWithYards(sizes, n, plaza, next, bestWidth, x, z);
      const off = offMiddle(trial);
      built = trial;
      if (off < bestOff) {
        bestOff = off;
        bestAt = next;
      }
    }
    at = bestAt;
    built = shelvesWithYards(sizes, n, plaza, at, bestWidth, x, z);
  }
  const field = withReserve(built, after);
  return { w: field.w, d: field.d, plaza: built.plaza };
}

/** Districts of a city or of a parent district, in the given order, as compact as the order allows. */
export function packBlocks(w: Numbers, d: Numbers, n: number, gap: number, aspect: number, x: Numbers, z: Numbers): Size {
  if (n === 0) return { w: 0, d: 0 };
  let area = 0;
  let widest = 0;
  for (let i = 0; i < n; i++) {
    area += (w[i]! + gap) * (d[i]! + gap);
    if (w[i]! > widest) widest = w[i]!;
  }
  let bestWidth = widest;
  let bestScore = Infinity;
  for (const width of candidateWidths(area, aspect, widest)) {
    const shelf = packShelves(w, d, n, gap, width, x, z);
    const score = ((shelf.w + gap) * (shelf.d + gap)) / area + aspectPenalty(shelf.w, shelf.d, aspect) * 0.5;
    if (score < bestScore) {
      bestScore = score;
      bestWidth = width;
    }
  }
  const shelf = packShelves(w, d, n, gap, bestWidth, x, z);
  return { w: shelf.w, d: shelf.d };
}

export interface RankItem extends Size {
  /** 0 = regular, 1 = test zone (set apart in the north or the east). */
  zone: number;
  /** Rank as a fraction, so that the mean rank of a region compares exactly. */
  rankSum: number;
  rankCount: number;
  /**
   * An item that can take another shape: a region laid out fresh, packed once more for the shape its parent needs
   * (`Refit`). `packRanks` asks it only where it is the whole of its zone, and writes the size it keeps to `w` and `d`.
   */
  refit?: Refit;
}

/**
 * What a parent wants of a child it packs: the score of the packing of the parent for the size of the child's lot
 * (lower is better, in the units of `packRanks`), the area of the parent's items (to weigh the child's own form costs
 * in the same units) and the lot widths that fit the zone beside it exactly.
 */
export interface OuterShape {
  score: (w: number, d: number) => number;
  area: number;
  widths: readonly number[];
}

/**
 * Packs an item once more for its parent (`OuterShape`): the size of its lot that suits the parent best, and `keep`,
 * which makes that packing the item's own. `null` if it has none to offer.
 */
export type Refit = (outer: OuterShape) => { size: Size; keep: () => void } | null;

function sameRank(a: RankItem, b: RankItem): boolean {
  return a.zone === b.zone && a.rankSum * b.rankCount === b.rankSum * a.rankCount;
}

interface Band {
  from: number;
  to: number;
  zone: number;
  size: Size;
  x: number[];
  z: number[];
}

/**
 * Packs the items of one band so that the first row is the southernmost. Inside a row the columns hang from
 * the northern edge, which leaves free land south of every shorter column: a city that grows keeps its
 * north-west corner and grows into that land. Inside a column the first item is the southernmost.
 */
function packBand(part: readonly RankItem[], gap: number, maxWidth: number, x: number[], z: number[]): Size {
  const n = part.length;
  const w = part.map((p) => p.w);
  const d = part.map((p) => p.d);
  const rowStart: number[] = [];
  const size = packShelves(w, d, n, gap, maxWidth, x, z, rowStart);
  let south = size.d;
  for (let r = 0; r < rowStart.length; r++) {
    const from = rowStart[r]!;
    const to = r + 1 < rowStart.length ? rowStart[r + 1]! : n;
    const top = z[from]!;
    let depth = 0;
    for (let i = from; i < to; i++) depth = Math.max(depth, z[i]! - top + d[i]!);
    const north = south - depth;
    // Columns are runs of items with the same x.
    for (let i = from; i < to; ) {
      let end = i + 1;
      while (end < to && x[end] === x[i]) end++;
      let column = 0;
      for (let k = i; k < end; k++) column = Math.max(column, z[k]! - top + d[k]!);
      for (let k = i; k < end; k++) z[k] = north + column - (z[k]! - top) - d[k]!;
      i = end;
    }
    south = north - gap;
  }
  return size;
}

/** Packs every rank as a band of its own and stacks the bands, the lowest rank in the south. */
function rankBands(items: readonly RankItem[], gap: number, maxWidth: number): { bands: Band[]; size: Size } {
  const bands: Band[] = [];
  let from = 0;
  for (let i = 1; i <= items.length; i++) {
    if (i < items.length && sameRank(items[i - 1]!, items[i]!)) continue;
    const part = items.slice(from, i);
    const x = new Array<number>(part.length).fill(0);
    const z = new Array<number>(part.length).fill(0);
    bands.push({ from, to: i, zone: part[0]!.zone, size: packBand(part, gap, maxWidth, x, z), x, z });
    from = i;
  }
  let w = 0;
  let d = 0;
  bands.forEach((band, b) => {
    if (band.size.w > w) w = band.size.w;
    d += band.size.d;
    if (b > 0) d += gap;
  });
  return { bands, size: { w, d } };
}

/**
 * Skyline form of one zone, no wider than `maxWidth` (a single item may be wider): the items in their order, each on
 * the land already taken south of it, as far south as it goes, then as far west; the south edge of an item never lies
 * south of the south edge of the item before it, and on the same line it lies east of it. Then every item hangs from
 * the north as far as it goes, the last first, never past the south edge of an item after it: so free land lies south
 * of a shallow item, where a city grows, and rank never decreases from south to north. Unlike rows, a small item
 * stands on a shallow one beside a deep one instead of leaving that land empty, which is why a land of few cities per
 * rank (long dependency chains) does not become a strip.
 */
function skylineBand(part: readonly RankItem[], gap: number, maxWidth: number): Band {
  const n = part.length;
  let width = maxWidth;
  for (const item of part) if (item.w > width) width = item.w;
  // The skyline: segment k covers [sx[k], sx[k + 1]) (the last one to the east without end); sh[k] is how far from the
  // south an item standing on it starts (the north edge of what is below, plus the gap).
  let sx: number[] = [0];
  let sh: number[] = [0];
  const restOn = (x: number, w: number): number => {
    let b = 0;
    for (let k = 0; k < sx.length; k++) {
      const end = k + 1 < sx.length ? sx[k + 1]! : Infinity;
      if (end <= x) continue;
      if (sx[k]! >= x + w) break;
      if (sh[k]! > b) b = sh[k]!;
    }
    return b;
  };
  /** Per item: west edge and south edge, the latter as the distance from the south of the zone. */
  const xs = new Array<number>(n).fill(0);
  const bs = new Array<number>(n).fill(0);
  let line = 0;
  let east = 0;
  let depth = 0;
  let extent = 0;
  for (let i = 0; i < n; i++) {
    const { w, d } = part[i]!;
    let bestB = Infinity;
    let bestX = 0;
    const consider = (x: number): void => {
      if (x < 0 || x + w > width) return;
      // The gap to an item east of it counts too (the land an item takes on the skyline includes the gap east of it).
      const b = Math.max(restOn(x, w + gap), line);
      // On the line of the item before, only east of it.
      if (i > 0 && b === line && x < east) return;
      if (b < bestB || (b === bestB && x < bestX)) {
        bestB = b;
        bestX = x;
      }
    };
    for (let k = 0; k < sx.length; k++) {
      consider(sx[k]!);
      consider((k + 1 < sx.length ? sx[k + 1]! : width + gap) - gap - w);
    }
    if (bestB === Infinity) {
      // Nothing on or above the line fits east of the item before: a new line above everything.
      bestX = 0;
      bestB = Math.max(...sh);
    }
    xs[i] = bestX;
    bs[i] = bestB;
    line = bestB;
    east = bestX + w + gap;
    depth = Math.max(depth, bestB + d);
    extent = Math.max(extent, bestX + w);
    // Raise the skyline over [x, x + w + gap) to the north edge of the item plus the gap.
    const x0 = bestX;
    const x1 = bestX + w + gap;
    const nx: number[] = [];
    const nh: number[] = [];
    const add = (x: number, h: number): void => {
      if (nh.length > 0 && nh[nh.length - 1] === h) return;
      if (nx.length > 0 && nx[nx.length - 1] === x) {
        nh[nh.length - 1] = h;
        if (nh.length > 1 && nh[nh.length - 2] === h) {
          nx.pop();
          nh.pop();
        }
        return;
      }
      nx.push(x);
      nh.push(h);
    };
    let k = 0;
    for (; k < sx.length && sx[k]! < x0; k++) add(sx[k]!, sh[k]!);
    // The height that continues east of x1: that of the segment that covers x1.
    let after = 0;
    for (let j = 0; j < sx.length && sx[j]! <= x1; j++) after = sh[j]!;
    add(x0, bestB + d + gap);
    add(x1, after);
    for (; k < sx.length; k++) if (sx[k]! > x1) add(sx[k]!, sh[k]!);
    sx = nx;
    sh = nh;
  }
  // Hang from the north, the last first: up to the northern edge, the item above (only a later item can be above) and
  // the lowest south edge of the items after it.
  let lowestLater = Infinity;
  for (let i = n - 1; i >= 0; i--) {
    const { w, d } = part[i]!;
    let top = Math.min(depth - d, lowestLater);
    for (let j = i + 1; j < n; j++) {
      if (xs[j]! >= xs[i]! + w + gap || xs[i]! >= xs[j]! + part[j]!.w + gap) continue;
      if (bs[j]! >= bs[i]! + d) top = Math.min(top, bs[j]! - gap - d);
    }
    if (top > bs[i]!) bs[i] = top;
    lowestLater = Math.min(lowestLater, bs[i]!);
  }
  const z = bs.map((b, i) => depth - b - part[i]!.d);
  return { from: 0, to: n, zone: part[0]!.zone, size: { w: extent, d: depth }, x: xs, z };
}

/**
 * Widths tried for one zone of `packRanks`, as factors of the width that would give `landAspect`: a wide range, so a
 * zone can take the shape that suits the other zone beside it. (Twice as many steps saved 1.2 points more land but
 * moved more lots in hard cases of growth.)
 */
const RANK_WIDTH_FACTORS = [0.45, 0.5, 0.56, 0.63, 0.7, 0.8, 0.9, 1, 1.12, 1.25, 1.4, 1.6, 1.85, 2.15];

/** One way to pack a zone: strict or skyline, at one width. */
interface ZonePacking {
  /** What the form costs more than the strict form in the score of `packRanks` (0 for the strict form). */
  cost: number;
  bands: Band[];
  size: Size;
}

/**
 * The packings tried for the items [from, to) of one zone: both forms at every width (`RANK_WIDTH_FACTORS`), and at the
 * widths `more` (the width a parent wants, `OuterShape`).
 */
function zonePackings(items: readonly RankItem[], from: number, to: number, gap: number, more: readonly number[] = []): ZonePacking[] {
  const part = items.slice(from, to);
  let area = 0;
  let widest = 0;
  for (const item of part) {
    area += (item.w + gap) * (item.d + gap);
    if (item.w > widest) widest = item.w;
  }
  const base = Math.sqrt(area * LAYOUT.landAspect);
  const out: ZonePacking[] = [];
  const seen = new Set<number>();
  const widths = RANK_WIDTH_FACTORS.map((f) => Math.round(base * f));
  for (const w of more) if (w > 0) widths.push(Math.round(w));
  for (const wanted of widths) {
    const width = Math.max(widest, wanted);
    if (seen.has(width)) continue;
    seen.add(width);
    const strict = rankBands(part, gap, width);
    const sky = skylineBand(part, gap, width);
    for (const band of [...strict.bands, sky]) {
      band.from += from;
      band.to += from;
    }
    out.push({ cost: 0, bands: strict.bands, size: strict.size });
    out.push({ cost: LAYOUT.rankSkylineCost, bands: [sky], size: sky.size });
  }
  return out;
}

/** Writes the positions of the bands of one zone, each band centred in the zone, the zone at (x0, z0). */
function placeZone(zone: ZonePacking, gap: number, x0: number, z0: number, x: Numbers, z: Numbers): void {
  let south = z0 + zone.size.d;
  zone.bands.forEach((band, b) => {
    if (b > 0) south -= gap;
    const north = south - band.size.d;
    const west = x0 + Math.floor((zone.size.w - band.size.w) / 2);
    for (let i = band.from; i < band.to; i++) {
      x[i] = west + band.x[i - band.from]!;
      z[i] = north + band.z[i - band.from]!;
    }
    south = north;
  });
}

/**
 * Cities and regions by dependency rank. `items` must be sorted by zone, rank, name.
 *
 * Two forms per zone. Strict form: every rank is a band of its own; the lowest rank is the southernmost band, each
 * higher rank lies further north, so dependencies point south. Skyline form (`skylineBand`): the ranks share the land,
 * and the south edge of a city never lies south of that of a city of lower rank. Bands are centred in their zone.
 *
 * Test projects form their own zone, set apart by a double gap: north of the others, or east of them where that packs
 * much better, as when the tests are about as large as everything else together. In the east the test zone hangs from
 * the north and the others keep to the south (the coast); rank then still never decreases from west to east.
 *
 * Of both forms at every width per zone and both places of the test zone, the one is taken that wastes the least land
 * and comes closest to `landAspect`; the skyline form costs `rankSkylineCost` more per zone and a test zone in the east
 * `testsEastCost` more, so the strict form and the tests in the north stay where they cost about as little.
 *
 * A zone that is a single item able to take another shape (`RankItem.refit`, a region laid out fresh) is packed once
 * more for the zone beside it: as wide as that zone where it lies north of it, so no corners stay empty beside a
 * narrower one; each zone in turn, twice. That shape is kept where the whole packs better.
 *
 * `outer`: the packing is that of such an item for its parent, and the parent's score decides (`OuterShape`).
 */
export function packRanks(items: readonly RankItem[], gap: number, x: Numbers, z: Numbers, outer: OuterShape | null = null): Size {
  const n = items.length;
  if (n === 0) return { w: 0, d: 0 };
  let area = 0;
  for (const item of items) area += (item.w + gap) * (item.d + gap);
  let split = 0;
  while (split < n && items[split]!.zone === items[0]!.zone) split++;
  const own = (w: number, d: number, cost: number): number => ((w + gap) * (d + gap)) / area + aspectPenalty(w, d, LAYOUT.landAspect) * 0.5 + cost;
  // For a parent: its score, the costs of the forms in its units, and this packing's own score only among equals.
  const scale = outer ? area / outer.area : 1;
  const score = outer ? (w: number, d: number, cost: number): number => outer.score(w, d) + cost * scale + own(w, d, 0) * 1e-6 : own;
  const more = outer ? outer.widths : [];
  const first = zonePackings(items, 0, split, gap, more);
  if (split === n) {
    let best = first[0]!;
    let bestScore = Infinity;
    for (const p of first) {
      const s = score(p.size.w, p.size.d, p.cost);
      if (s < bestScore) {
        bestScore = s;
        best = p;
      }
    }
    placeZone(best, gap, 0, 0, x, z);
    return { w: best.size.w, d: best.size.d };
  }
  const second = zonePackings(items, split, n, gap, more);
  const apart = 2 * gap;
  const north = (a: Size, b: Size, cost: number): number => score(Math.max(a.w, b.w), a.d + apart + b.d, cost);
  const east = (a: Size, b: Size, cost: number): number => score(a.w + apart + b.w, Math.max(a.d, b.d), cost + LAYOUT.testsEastCost);
  const choose = (first: readonly ZonePacking[], second: readonly ZonePacking[]) => {
    let bestScore = Infinity;
    let bestA = first[0]!;
    let bestB = second[0]!;
    let bestEast = false;
    for (const a of first) {
      for (const b of second) {
        const s = north(a.size, b.size, a.cost + b.cost);
        const e = east(a.size, b.size, a.cost + b.cost);
        if (s < bestScore) {
          bestScore = s;
          bestA = a;
          bestB = b;
          bestEast = false;
        }
        if (e < bestScore) {
          bestScore = e;
          bestA = a;
          bestB = b;
          bestEast = true;
        }
      }
    }
    return { score: bestScore, a: bestA, b: bestB, east: bestEast };
  };
  let best = choose(first, second);
  // A zone of one item that can take another shape: packed again for the other zone, each in turn.
  const refitOf = (from: number, to: number): Refit | undefined => (to - from === 1 ? items[from]!.refit : undefined);
  const refitA = refitOf(0, split);
  const refitB = refitOf(split, n);
  if (refitA || refitB) {
    let zoneA: readonly ZonePacking[] = first;
    let zoneB: readonly ZonePacking[] = second;
    let keepA: (() => void) | null = null;
    let keepB: (() => void) | null = null;
    const single = (at: number, size: Size): ZonePacking[] => [{ cost: 0, bands: [{ from: at, to: at + 1, zone: items[at]!.zone, size, x: [0], z: [0] }], size }];
    const widths = (zone: readonly ZonePacking[]): number[] => [...new Set(zone.map((p) => p.size.w))];
    for (let round = 0; round < 2; round++) {
      if (refitB) {
        const against = zoneA;
        const fit = refitB({ score: (w, d) => Math.min(...against.map((a) => Math.min(north(a.size, { w, d }, a.cost), east(a.size, { w, d }, a.cost)))), area, widths: widths(against) });
        if (fit) {
          zoneB = single(split, fit.size);
          keepB = fit.keep;
        }
      }
      if (refitA) {
        const against = zoneB;
        const fit = refitA({ score: (w, d) => Math.min(...against.map((b) => Math.min(north({ w, d }, b.size, b.cost), east({ w, d }, b.size, b.cost)))), area, widths: widths(against) });
        if (fit) {
          zoneA = single(0, fit.size);
          keepA = fit.keep;
        }
      }
    }
    const next = choose(zoneA, zoneB);
    // Kept where it packs better and takes no more land: a land nearer `landAspect` is not worth land left empty.
    const landOf = (c: typeof best): number => (c.east ? (c.a.size.w + apart + c.b.size.w) * Math.max(c.a.size.d, c.b.size.d) : Math.max(c.a.size.w, c.b.size.w) * (c.a.size.d + apart + c.b.size.d));
    if (next.score < best.score && landOf(next) <= landOf(best)) {
      best = next;
      if (keepA) {
        keepA();
        items[0]!.w = next.a.size.w;
        items[0]!.d = next.a.size.d;
      }
      if (keepB) {
        keepB();
        items[split]!.w = next.b.size.w;
        items[split]!.d = next.b.size.d;
      }
    }
  }
  const { a: bestA, b: bestB } = best;
  if (best.east) {
    const d = Math.max(bestA.size.d, bestB.size.d);
    placeZone(bestA, gap, 0, d - bestA.size.d, x, z);
    placeZone(bestB, gap, bestA.size.w + apart, 0, x, z);
    return { w: bestA.size.w + apart + bestB.size.w, d };
  }
  const w = Math.max(bestA.size.w, bestB.size.w);
  placeZone(bestA, gap, Math.floor((w - bestA.size.w) / 2), bestB.size.d + apart, x, z);
  placeZone(bestB, gap, Math.floor((w - bestB.size.w) / 2), 0, x, z);
  return { w, d: bestA.size.d + apart + bestB.size.d };
}

/** `true` if box `a` and a w × d box at (x, z) are closer than `gap`. */
export function overlaps(a: Box, x: number, z: number, w: number, d: number, gap: number): boolean {
  return x < a.x + a.w + gap && a.x < x + w + gap && z < a.z + a.d + gap && a.z < z + d + gap;
}

/** `true` if a box at (x, z) lies inside width × depth and keeps `gap` to every placed box except `ignore`. */
export function isFreeSpot(placed: readonly Box[], width: number, depth: number, x: number, z: number, w: number, d: number, gap: number, ignore: Box | null = null): boolean {
  if (x < 0 || z < 0 || x + w > width || z + d > depth) return false;
  for (const box of placed) if (box !== ignore && overlaps(box, x, z, w, d, gap)) return false;
  return true;
}

/**
 * Free land for a w × d box inside width × depth, next to one of the placed boxes. With a preferred centre
 * (`near`) the closest spot wins, otherwise the most north-western one. Returns `null` if there is none.
 */
export function findFreeSpot(placed: readonly Box[], width: number, depth: number, w: number, d: number, gap: number, near: { x: number; z: number } | null): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestCost = Infinity;
  const consider = (x: number, z: number): void => {
    // Twice the distance between centres, to stay in whole numbers.
    const dx = near ? 2 * x + w - 2 * near.x : 0;
    const dz = near ? 2 * z + d - 2 * near.z : 0;
    const cost = near ? dx * dx + dz * dz : 0;
    if (best !== null && (cost > bestCost || (cost === bestCost && (z > best.z || (z === best.z && x >= best.x))))) return;
    if (!isFreeSpot(placed, width, depth, x, z, w, d, gap)) return;
    best = { x, z };
    bestCost = cost;
  };
  consider(0, 0);
  for (const box of placed) {
    consider(box.x + box.w + gap, box.z);
    consider(box.x + box.w + gap, box.z + box.d - d);
    consider(box.x, box.z + box.d + gap);
    consider(box.x + box.w - w, box.z + box.d + gap);
    consider(box.x - gap - w, box.z);
    consider(box.x, box.z - gap - d);
  }
  return best;
}

/**
 * Occupied cells of a building field, one cell per square metre. A building takes its lot and its yard (`yardBefore`,
 * `yardAfter`, as far as it lies in the field); a lot is free when its own yard meets no taken cell, so two buildings
 * keep the street between them (`streetBetween`) and yards never overlap. A rectangle without a yard (a plaza, `markRect`)
 * keeps the yard of the buildings around it.
 */
export class Occupancy {
  private readonly cells: Uint8Array;

  constructor(
    readonly width: number,
    readonly depth: number,
  ) {
    this.cells = new Uint8Array(width * depth);
  }

  inside(x: number, z: number, s: number): boolean {
    return x >= 0 && z >= 0 && x + s <= this.width && z + s <= this.depth;
  }

  /** `true` if the cell (x, z) is taken by a lot, a yard or a rectangle. */
  taken(x: number, z: number): boolean {
    return this.cells[z * this.width + x] !== 0;
  }

  /** `true` if no cell of [x0, x1) × [z0, z1), clipped to the field, is taken. */
  isClearRect(x0: number, z0: number, x1: number, z1: number): boolean {
    const ax = Math.max(0, x0);
    const bx = Math.min(this.width, x1);
    const az = Math.max(0, z0);
    const bz = Math.min(this.depth, z1);
    for (let cz = az; cz < bz; cz++) {
      const row = cz * this.width;
      for (let cx = ax; cx < bx; cx++) if (this.cells[row + cx]) return false;
    }
    return true;
  }

  /** `true` if a building of side `s` at (x, z) lies inside the field and its yard meets no taken cell. */
  isFree(x: number, z: number, s: number): boolean {
    return this.inside(x, z, s) && this.isClearRect(x - yardBefore(s), z - yardBefore(s), x + s + yardAfter(s), z + s + yardAfter(s));
  }

  /** `true` if the square itself (without a yard) lies inside the field and meets no taken cell. */
  isClear(x: number, z: number, s: number): boolean {
    return this.inside(x, z, s) && this.isClearRect(x, z, x + s, z + s);
  }

  private fillRect(x0: number, z0: number, x1: number, z1: number, value: number): void {
    const ax = Math.max(0, x0);
    const bx = Math.min(this.width, x1);
    if (bx <= ax) return;
    for (let cz = Math.max(0, z0), bz = Math.min(this.depth, z1); cz < bz; cz++) this.cells.fill(value, cz * this.width + ax, cz * this.width + bx);
  }

  /** Takes the lot of a building of side `s` at (x, z) and its yard. */
  mark(x: number, z: number, s: number): void {
    this.fillRect(x - yardBefore(s), z - yardBefore(s), x + s + yardAfter(s), z + s + yardAfter(s), 1);
  }

  /** Takes the cells of [x0, x1) × [z0, z1) without a yard (a plaza, a lot of an odd shape). */
  markRect(x0: number, z0: number, x1: number, z1: number): void {
    this.fillRect(x0, z0, x1, z1, 1);
  }

  /** Frees the lot and the yard again (yards never overlap, so it frees only that building's land). */
  clear(x: number, z: number, s: number): void {
    this.fillRect(x - yardBefore(s), z - yardBefore(s), x + s + yardAfter(s), z + s + yardAfter(s), 0);
  }

  /** A larger field with the same content, `south` rows further south (new land in the north). */
  resized(width: number, depth: number, south = 0): Occupancy {
    const next = new Occupancy(width, depth);
    for (let cz = 0; cz < this.depth; cz++) next.cells.set(this.cells.subarray(cz * this.width, (cz + 1) * this.width), (cz + south) * width);
    return next;
  }
}
