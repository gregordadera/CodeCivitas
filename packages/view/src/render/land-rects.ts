/**
 * Rectangles on the ground and intervals along a line: the small geometry the landscape is built from
 * (`landscape.ts`, `ways.ts`, `abroad-view.ts`). Pure, no DOM and no three.js.
 */

/** A rectangle on the ground by its two corners. */
export interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export function boxOf(x: number, z: number, w: number, d: number): Box {
  return { x0: x, z0: z, x1: x + w, z1: z + d };
}

export function inBox(b: Box, x: number, z: number): boolean {
  return x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1;
}

/**
 * Boxes sorted into the cells of a square grid, so that "which boxes are near this point" does not look at all of
 * them. A box may lie anywhere; the grid grows with what is added.
 */
export class BoxIndex<T extends Box> {
  private readonly cells = new Map<number, T[]>();
  readonly items: T[] = [];

  constructor(
    items: Iterable<T> = [],
    private readonly cell = 64,
  ) {
    for (const item of items) this.add(item);
  }

  private key(cx: number, cz: number): number {
    // Cells may have negative numbers (abroad lies west and north of the land).
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  add(item: T): void {
    this.items.push(item);
    const { cell } = this;
    for (let cx = Math.floor(item.x0 / cell); cx <= Math.floor(item.x1 / cell); cx++) {
      for (let cz = Math.floor(item.z0 / cell); cz <= Math.floor(item.z1 / cell); cz++) {
        const k = this.key(cx, cz);
        const list = this.cells.get(k);
        if (list) list.push(item);
        else this.cells.set(k, [item]);
      }
    }
  }

  /** The boxes that contain the point, in the order they were added. */
  at(x: number, z: number): T[] {
    const list = this.cells.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!list) return [];
    return list.filter((b) => inBox(b, x, z));
  }

  /** True if any box contains the point. */
  has(x: number, z: number): boolean {
    const list = this.cells.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!list) return false;
    for (const b of list) if (inBox(b, x, z)) return true;
    return false;
  }

  /** The boxes that overlap the given one (touching counts), each once, in the order they were added. */
  query(q: Box): T[] {
    const { cell } = this;
    const seen = new Set<T>();
    for (let cx = Math.floor(q.x0 / cell); cx <= Math.floor(q.x1 / cell); cx++) {
      for (let cz = Math.floor(q.z0 / cell); cz <= Math.floor(q.z1 / cell); cz++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (const b of list) if (b.x0 <= q.x1 && q.x0 <= b.x1 && b.z0 <= q.z1 && q.z0 <= b.z1) seen.add(b);
      }
    }
    return seen.size <= 1 ? [...seen] : this.items.filter((b) => seen.has(b));
  }
}

export type Interval = [number, number];

/** The union of intervals: sorted, without overlaps; intervals that touch become one. */
export function unionIntervals(list: readonly Interval[]): Interval[] {
  const sorted = list.filter(([a, b]) => b > a).sort((u, v) => u[0] - v[0]);
  const out: Interval[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** What is left of [from, to] after the holes are taken out. */
export function subtractIntervals(from: number, to: number, holes: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  let at = from;
  for (const [a, b] of unionIntervals(holes)) {
    if (b <= at) continue;
    if (a >= to) break;
    if (a > at) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < to) out.push([at, to]);
  return out;
}

/**
 * The parts of an axis-parallel line from (ax, az) to (bx, bz) that lie inside the boxes, as intervals of the
 * distance from its start (0 .. its length), merged. A line along the border of a box is inside it.
 */
export function insideIntervals(ax: number, az: number, bx: number, bz: number, boxes: readonly Box[]): Interval[] {
  const alongX = az === bz;
  const length = Math.abs(alongX ? bx - ax : bz - az);
  const sign = (alongX ? bx - ax : bz - az) >= 0 ? 1 : -1;
  const list: Interval[] = [];
  for (const b of boxes) {
    if (alongX) {
      if (az < b.z0 || az > b.z1) continue;
      const lo = sign > 0 ? b.x0 - ax : ax - b.x1;
      const hi = sign > 0 ? b.x1 - ax : ax - b.x0;
      list.push([Math.max(0, lo), Math.min(length, hi)]);
    } else {
      if (ax < b.x0 || ax > b.x1) continue;
      const lo = sign > 0 ? b.z0 - az : az - b.z1;
      const hi = sign > 0 ? b.z1 - az : az - b.z0;
      list.push([Math.max(0, lo), Math.min(length, hi)]);
    }
  }
  return unionIntervals(list);
}
