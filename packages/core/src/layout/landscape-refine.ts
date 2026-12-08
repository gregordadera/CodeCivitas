/**
 * A way found, made better by the measure that chose it (`landscape.ts`): single stretches moved sideways
 * (`straighten`) and corners it does not need taken out (`shortcut`).
 */

import { busyMetres, inside, intersects, pathCost, segmentRect, wetLength, type Rect, type Tracks } from "./landscape-common.js";
import { LAYOUT } from "./params.js";

/**
 * Rounds of `straighten`, at most. In the layouts of the tests (some 30,000 ways) the first round always made the way
 * as straight as it gets: when it moved a stretch, the second found nothing cheaper. The limit stays a guard, not a
 * measure: a round costs little when it finds nothing.
 */
const STRAIGHTEN_ROUNDS = 8;

/**
 * Moves single stretches of a way sideways onto a parallel line where that makes the way cheaper by the measure that
 * chose it (`pathCost` plus `busyMetres`): onto the line of the next stretch but one, which takes out a jog of a few
 * metres and its two corners, or onto the line just clear of the water a stretch runs in. The grid search weighs the
 * distance to the goal above its cost (`GRID_GREED`) and the shapes with two corners try only a few lines, so either
 * can settle for a way whose stretch along a shore dips into the corner of a river, where a line of the same length
 * beside it stays dry. A moved stretch drags the ends of its two neighbours along; the first and the last stretch keep
 * their direction and start and end on the edge of their side, every stretch that changed keeps clear of everything as
 * `route` asks, and the way lies no more on earlier crossings of the same two sides than before. Each round takes the
 * cheapest move, until none is cheaper.
 */
export function straighten(
  p: readonly number[],
  a: Rect,
  b: Rect,
  obstacles: readonly Rect[],
  bounds: Rect,
  hw: number,
  anchorA: readonly [number, number],
  anchorB: readonly [number, number],
  busy: readonly Rect[],
  wet: readonly Rect[],
  tracks: Tracks | null,
): number[] {
  const clear = LAYOUT.crossingClearance;
  let best = p.slice();
  let bestBusy = busyMetres(best, hw, busy);
  let bestCost = pathCost(best, anchorA, anchorB, wet, tracks, hw) + bestBusy;
  for (let round = 0; round < STRAIGHTEN_ROUNDS; round++) {
    const segments = best.length / 2 - 1;
    const known = new Set<string>();
    for (let s = 0; s < segments; s++) known.add(best.slice(s * 2, s * 2 + 4).join(","));
    let next: number[] | null = null;
    let nextCost = bestCost;
    let nextBusy = bestBusy;
    for (let s = 0; s < segments; s++) {
      const vertical = best[s * 2] === best[s * 2 + 2];
      const at = vertical ? best[s * 2]! : best[s * 2 + 1]!;
      const lines = new Set<number>();
      for (const t of [s - 2, s + 2]) if (t >= 0 && t < segments) lines.add(vertical ? best[t * 2]! : best[t * 2 + 1]!);
      const [ax, az, bx, bz] = [best[s * 2]!, best[s * 2 + 1]!, best[s * 2 + 2]!, best[s * 2 + 3]!];
      if (wetLength(ax, az, bx, bz, wet, hw) > 0) {
        for (const w of wet) if (wetLength(ax, az, bx, bz, [w], hw) > 0) for (const v of vertical ? [w.x0 - hw, w.x1 + hw] : [w.z0 - hw, w.z1 + hw]) lines.add(v);
      }
      lines.delete(at);
      for (const line of lines) {
        const q = shiftStretch(best, s, line, vertical, a, b, hw);
        if (!q || !keepsClear(q, known, a, b, obstacles, bounds, hw, clear)) continue;
        // Never further onto the earlier crossings of the same two sides: they spread out (`route`).
        const onBusy = busyMetres(q, hw, busy);
        if (onBusy > bestBusy) continue;
        const cost = pathCost(q, anchorA, anchorB, wet, tracks, hw) + onBusy;
        if (cost < nextCost) {
          next = q;
          nextCost = cost;
          nextBusy = onBusy;
        }
      }
    }
    if (!next) break;
    best = next;
    bestCost = nextCost;
    bestBusy = nextBusy;
  }
  return best;
}

/**
 * The way with stretch `s` moved onto `line` and the ends of its neighbours with it, stretches of no length taken out
 * and stretches in one line joined; `null` if the first or the last stretch would lose its length, turn round or leave
 * the edge of its side.
 */
function shiftStretch(p: readonly number[], s: number, line: number, vertical: boolean, a: Rect, b: Rect, hw: number): number[] | null {
  const segments = p.length / 2 - 1;
  const q = p.slice();
  const k = vertical ? 0 : 1;
  q[s * 2 + k] = line;
  q[s * 2 + 2 + k] = line;
  // The start slides along the edge of a, the end along that of b, within the room for the deck.
  if (s === 0 && !(vertical ? line >= a.x0 + hw && line <= a.x1 - hw : line >= a.z0 + hw && line <= a.z1 - hw)) return null;
  if (s === segments - 1 && !(vertical ? line >= b.x0 + hw && line <= b.x1 - hw : line >= b.z0 + hw && line <= b.z1 - hw)) return null;
  for (const t of [0, segments - 1]) {
    for (const k2 of [0, 1]) {
      const before = p[t * 2 + 2 + k2]! - p[t * 2 + k2]!;
      const after = q[t * 2 + 2 + k2]! - q[t * 2 + k2]!;
      if (Math.sign(before) !== Math.sign(after)) return null;
    }
  }
  // Out with points that repeat the one before, and with the middle of three in one line.
  const out: number[] = [];
  for (let i = 0; i < q.length; i += 2) {
    out.push(q[i]!, q[i + 1]!);
    for (;;) {
      const n = out.length;
      if (n >= 4 && out[n - 4] === out[n - 2] && out[n - 3] === out[n - 1]) out.splice(n - 2, 2);
      else if (n >= 6 && ((out[n - 6] === out[n - 4] && out[n - 4] === out[n - 2]) || (out[n - 5] === out[n - 3] && out[n - 3] === out[n - 1]))) out.splice(n - 4, 2);
      else break;
    }
  }
  if (out.length < 4) return null;
  // Joined, the first and the last stretch still head the way they did.
  const m = out.length;
  const e = p.length;
  for (const k2 of [0, 1]) {
    if (Math.sign(out[2 + k2]! - out[k2]!) !== Math.sign(p[2 + k2]! - p[k2]!)) return null;
    if (Math.sign(out[m - 2 + k2]! - out[m - 4 + k2]!) !== Math.sign(p[e - 2 + k2]! - p[e - 4 + k2]!)) return null;
  }
  return out;
}

/**
 * `true` if every stretch of `q` that is not one of the way before (`known`) keeps clear of everything as `route`
 * asks: inside the bounds, clear of every obstacle, after the first clear of a and before the last clear of b.
 */
function keepsClear(q: readonly number[], known: ReadonlySet<string>, a: Rect, b: Rect, obstacles: readonly Rect[], bounds: Rect, hw: number, clear: number): boolean {
  const segments = q.length / 2 - 1;
  for (let s = 0; s < segments; s++) {
    if (known.has(q.slice(s * 2, s * 2 + 4).join(","))) continue;
    const r = segmentRect(q[s * 2]!, q[s * 2 + 1]!, q[s * 2 + 2]!, q[s * 2 + 3]!, hw);
    if (!inside(r, bounds)) return false;
    if (s > 0 && intersects(r, a, clear)) return false;
    if (s < segments - 1 && intersects(r, b, clear)) return false;
    for (const o of obstacles) if (intersects(r, o, clear)) return false;
  }
  return true;
}

/** Points of a way without points that repeat the one before and without the middle of three in one line. */
function corneredOnly(q: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < q.length; i += 2) {
    out.push(q[i]!, q[i + 1]!);
    for (;;) {
      const n = out.length;
      if (n >= 4 && out[n - 4] === out[n - 2] && out[n - 3] === out[n - 1]) out.splice(n - 2, 2);
      else if (n >= 6 && ((out[n - 6] === out[n - 4] && out[n - 4] === out[n - 2]) || (out[n - 5] === out[n - 3] && out[n - 3] === out[n - 1]))) out.splice(n - 4, 2);
      else break;
    }
  }
  return out;
}

/** Length of a way along its centre line. */
function wayLength(p: readonly number[]): number {
  let l = 0;
  for (let s = 0; s + 3 < p.length; s += 2) l += Math.abs(p[s + 2]! - p[s]!) + Math.abs(p[s + 3]! - p[s + 1]!);
  return l;
}

/** Rounds of `shortcut`. */
const SHORTCUT_ROUNDS = 8;

/**
 * Takes out corners a way does not need: the part between two of its points is replaced by one corner (either of the two
 * L shapes between them), where the way becomes no longer, keeps clear of everything as `route` asks, lies no more on
 * the earlier crossings of the same two sides and costs less by the measure that chose it (`pathCost` plus
 * `busyMetres`). Both ends stay where they are, and the first and the last stretch keep their direction. A search on the
 * grid that weighs the distance to the goal (`GRID_GREED`) runs a stair of short stretches between cities that do not
 * stand in rows, where one corner does with the same length. Each round takes the cheapest
 * replacement, until none is cheaper.
 */
export function shortcut(
  p: readonly number[],
  a: Rect,
  b: Rect,
  obstacles: readonly Rect[],
  bounds: Rect,
  hw: number,
  anchorA: readonly [number, number],
  anchorB: readonly [number, number],
  busy: readonly Rect[],
  wet: readonly Rect[],
  tracks: Tracks | null,
): number[] {
  const clear = LAYOUT.crossingClearance;
  let best = p.slice();
  let bestLength = wayLength(best);
  let bestBusy = busyMetres(best, hw, busy);
  let bestCost = pathCost(best, anchorA, anchorB, wet, tracks, hw) + bestBusy;
  const e = p.length;
  const heads = (q: readonly number[]): boolean => {
    const m = q.length;
    if (m < 4) return false;
    for (const k of [0, 1]) {
      if (Math.sign(q[2 + k]! - q[k]!) !== Math.sign(p[2 + k]! - p[k]!)) return false;
      if (Math.sign(q[m - 2 + k]! - q[m - 4 + k]!) !== Math.sign(p[e - 2 + k]! - p[e - 4 + k]!)) return false;
    }
    return true;
  };
  for (let round = 0; round < SHORTCUT_ROUNDS; round++) {
    const n = best.length / 2;
    if (n < 4) break;
    // Candidates by their cost without the busy part (a lower bound), checked in that order.
    const candidates: { q: number[]; cost: number }[] = [];
    for (let i = 0; i < n - 2; i++) {
      for (let j = i + 2; j < n; j++) {
        const [xi, zi, xj, zj] = [best[i * 2]!, best[i * 2 + 1]!, best[j * 2]!, best[j * 2 + 1]!];
        for (const [cx, cz] of [
          [xj, zi],
          [xi, zj],
        ] as const) {
          const q = corneredOnly([...best.slice(0, i * 2 + 2), cx, cz, ...best.slice(j * 2)]);
          if (q.length >= best.length || !heads(q) || wayLength(q) > bestLength) continue;
          const cost = pathCost(q, anchorA, anchorB, wet, tracks, hw);
          if (cost < bestCost) candidates.push({ q, cost });
        }
      }
    }
    if (candidates.length === 0) break;
    candidates.sort((u, v) => u.cost - v.cost);
    const known = new Set<string>();
    for (let s = 0; s + 3 < best.length; s += 2) known.add(best.slice(s, s + 4).join(","));
    let next: number[] | null = null;
    for (const { q, cost } of candidates) {
      if (!keepsClear(q, known, a, b, obstacles, bounds, hw, clear)) continue;
      const onBusy = busyMetres(q, hw, busy);
      if (onBusy > bestBusy || cost + onBusy >= bestCost) continue;
      next = q;
      bestCost = cost + onBusy;
      bestBusy = onBusy;
      break;
    }
    if (!next) break;
    best = next;
    bestLength = wayLength(best);
  }
  return best;
}
