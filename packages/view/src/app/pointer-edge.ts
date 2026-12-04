/**
 * The arrow at the edge of the city for a place the structure tree points at while it lies outside the picture
 * (`CityRenderer.setPointer`, `render/pointer-mark.ts`). Without DOM and without GPU.
 *
 * The camera never moves for pointing (a decision of the user): the arrow says where to look instead. It stands at the
 * edge of the part of the canvas the panels leave free, on the line from the middle of that part towards the place,
 * and the name of the place stands beside it, inside. A place behind the camera has no point on the screen; its
 * direction does (`ScreenAim.behind`), and a place straight behind points down, towards the viewer.
 */

/** Where a node lies on the screen, in CSS pixels of the canvas; `behind`: behind the camera, x and y give the direction. */
export interface ScreenAim {
  x: number;
  y: number;
  behind: boolean;
}

/** A rectangle in CSS pixels of the canvas. */
export interface EdgeRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface EdgeArrow {
  /** The tip of the arrow, CSS pixels of the canvas. */
  x: number;
  y: number;
  /** Direction it points in, radians: 0 to the right, π/2 down. */
  angle: number;
  /** Middle of the name beside it. */
  labelX: number;
  labelY: number;
}

export interface EdgeOptions {
  /** Room between the tip and the edge of the free part. */
  margin?: number;
  /** Size of the name, for keeping it inside. */
  labelWidth?: number;
  labelHeight?: number;
  /** How far the name stands back from the tip, towards the middle. */
  labelGap?: number;
  /**
   * Boxes over the canvas that do not take a whole edge (the card, the mini map). A place under one counts as
   * outside; the arrow slides along its edge past them, and where the edge has no room, it moves inwards.
   */
  covers?: readonly EdgeRect[];
}

/** Room between the tip of the arrow and the edge, CSS pixels. */
export const EDGE_MARGIN = 14;
/** A place counts as in the picture while it lies this far inside the free part (its mark needs a little room). */
export const EDGE_INSIDE = 6;
/** How far the name stands back from the tip: beyond the arrow, which is 30 CSS pixels long. */
export const EDGE_LABEL_GAP = 38;

/**
 * The arrow for a place, or null while the place is in the picture (or there is no place, or no room). `free` is the
 * part of the canvas the panels leave free; a place under a panel counts as outside.
 */
export function edgeArrow(aim: ScreenAim | null, free: EdgeRect, options: EdgeOptions = {}): EdgeArrow | null {
  if (!aim || !Number.isFinite(aim.x) || !Number.isFinite(aim.y)) return null;
  const margin = options.margin ?? EDGE_MARGIN;
  const x0 = free.x0 + margin;
  const x1 = free.x1 - margin;
  const y0 = free.y0 + margin;
  const y1 = free.y1 - margin;
  if (!(x1 > x0 && y1 > y0)) return null;
  const covers = options.covers ?? [];
  const inside = aim.x >= free.x0 + EDGE_INSIDE && aim.x <= free.x1 - EDGE_INSIDE && aim.y >= free.y0 + EDGE_INSIDE && aim.y <= free.y1 - EDGE_INSIDE;
  if (!aim.behind && inside && !covers.some((c) => aim.x >= c.x0 && aim.x <= c.x1 && aim.y >= c.y0 && aim.y <= c.y1)) return null;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let dx = aim.x - cx;
  let dy = aim.y - cy;
  // Straight behind the camera: towards the viewer, which is down.
  if (Math.hypot(dx, dy) < 1e-6) {
    dx = 0;
    dy = 1;
  }
  const tx = dx > 0 ? (x1 - cx) / dx : dx < 0 ? (x0 - cx) / dx : Infinity;
  const ty = dy > 0 ? (y1 - cy) / dy : dy < 0 ? (y0 - cy) / dy : Infinity;
  const t = Math.min(tx, ty);
  let x = cx + dx * t;
  let y = cy + dy * t;
  if (covers.length > 0) {
    const tip = clearOfCovers(x, y, ty <= tx, { x0, y0, x1, y1 }, cx, cy, covers);
    x = tip.x;
    y = tip.y;
    // Moved: the arrow points from where it now stands to the place (behind the camera, only the direction counts).
    if (!aim.behind && Math.hypot(aim.x - x, aim.y - y) > 1e-6) {
      dx = aim.x - x;
      dy = aim.y - y;
    }
  }
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const gap = options.labelGap ?? EDGE_LABEL_GAP;
  const lw = Math.min(options.labelWidth ?? 0, x1 - x0);
  const lh = Math.min(options.labelHeight ?? 0, y1 - y0);
  // The name stands back from the tip towards the middle, beyond the arrow by half its own extent in that direction.
  const back = gap + Math.abs(ux) * (lw / 2) + Math.abs(uy) * (lh / 2);
  const labelX = clamp(x - ux * back, x0 + lw / 2, x1 - lw / 2);
  const labelY = clamp(y - uy * back, y0 + lh / 2, y1 - lh / 2);
  return { x, y, angle: Math.atan2(dy, dx), labelX, labelY };
}

/** Half the size of the arrow with its rim, CSS pixels: the room it needs beside a cover. */
export const EDGE_ARROW_HALF = 22;

/**
 * The tip of the arrow, moved off the covers: first along its edge (horizontal: the top or bottom edge) to the
 * nearest spot beside them, then, where the edge has none, inwards towards the middle (a sheet over a whole edge).
 */
function clearOfCovers(x: number, y: number, horizontal: boolean, box: EdgeRect, cx: number, cy: number, covers: readonly EdgeRect[]): { x: number; y: number } {
  const r = EDGE_ARROW_HALF;
  const free = (px: number, py: number) => !covers.some((c) => px + r > c.x0 && px - r < c.x1 && py + r > c.y0 && py - r < c.y1);
  if (free(x, y)) return { x, y };
  const along: number[] = [];
  for (const c of covers) along.push(...(horizontal ? [c.x0 - r - 1, c.x1 + r + 1] : [c.y0 - r - 1, c.y1 + r + 1]));
  const lo = horizontal ? box.x0 : box.y0;
  const hi = horizontal ? box.x1 : box.y1;
  const here = horizontal ? x : y;
  const spots = along.filter((v) => v >= lo && v <= hi).sort((a, b) => Math.abs(a - here) - Math.abs(b - here));
  for (const v of spots) if (horizontal ? free(v, y) : free(x, v)) return horizontal ? { x: v, y } : { x, y: v };
  for (let s = 0.02; s <= 1; s += 0.02) {
    const px = x + (cx - x) * s;
    const py = y + (cy - y) * s;
    if (free(px, py)) return { x: px, y: py };
  }
  return { x, y };
}

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
}

/**
 * The free part of a canvas `width` × `height` with panels taking `insets` from its edges; never less than `least` of
 * each side, so the arrow keeps a place where panels cover most of the city.
 */
export function freeRect(width: number, height: number, insets: { left: number; top: number; right: number; bottom: number }, least = 0.4): EdgeRect {
  let x0 = Math.max(0, insets.left);
  let x1 = width - Math.max(0, insets.right);
  let y0 = Math.max(0, insets.top);
  let y1 = height - Math.max(0, insets.bottom);
  if (x1 - x0 < width * least) {
    const mid = Math.min(Math.max((x0 + x1) / 2, (width * least) / 2), width - (width * least) / 2);
    x0 = mid - (width * least) / 2;
    x1 = mid + (width * least) / 2;
  }
  if (y1 - y0 < height * least) {
    const mid = Math.min(Math.max((y0 + y1) / 2, (height * least) / 2), height - (height * least) / 2);
    y0 = mid - (height * least) / 2;
    y1 = mid + (height * least) / 2;
  }
  return { x0, y0, x1, y1 };
}
