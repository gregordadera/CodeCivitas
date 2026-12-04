/**
 * The agent's trail on the 2D map (`render/trail.ts`): the light of the cone as a soft glow (one picture, drawn
 * stretched, so 200 lit buildings cost no gradient each), a ring around every footprint, and on a building large
 * enough a lit line per member that was read, at its place in the file from top to bottom.
 */

import { NodeState } from "../types.js";
import {
  TRAIL_GLOW_COLOR,
  TRAIL_GLOW_STRENGTH,
  TRAIL_PULSE_MS,
  trailAlpha,
  trailColor,
  type TrailPicture,
} from "../trail.js";

/** A member's line shows from this size of the building on screen (CSS pixels). */
const FLOOR_FROM_PX = 10;

/** The glow, once: full in the middle, gone at the edge. */
export function glowSprite(doc: Document): HTMLCanvasElement {
  const canvas = doc.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  const rgb = [1, 3, 5].map((i) => parseInt(TRAIL_GLOW_COLOR.slice(i, i + 2), 16)).join(",");
  g.addColorStop(0, `rgba(${rgb},1)`);
  g.addColorStop(0.68, `rgba(${rgb},0.85)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return canvas;
}

/** Paints the trail; returns how many of each it drew. `now` moves the pulse, null keeps it still. */
export function paintTrail(
  ctx: CanvasRenderingContext2D,
  picture: TrailPicture,
  lot: ArrayLike<number>,
  states: Uint8Array | null,
  toScreen: (x: number, z: number) => [number, number],
  scale: number,
  glow: CanvasImageSource,
  now: number | null,
): { prints: number; floors: number; glows: number } {
  const hidden = (n: number) => states !== null && (states[n]! & NodeState.Hidden) !== 0;
  const quiet = (n: number) => (states !== null && (states[n]! & NodeState.Dimmed) !== 0 ? 0.45 : 1);
  const rectOf = (n: number): [number, number, number, number] => {
    const o = n * 4;
    const [x, y] = toScreen(lot[o]!, lot[o + 1]!);
    return [x, y, Math.max(2, lot[o + 2]! * scale), Math.max(2, lot[o + 3]! * scale)];
  };
  const drawn = { prints: 0, floors: 0, glows: 0 };
  ctx.save();
  for (const g of picture.glows) {
    if (hidden(g.node)) continue;
    const [x, y, w, h] = rectOf(g.node);
    const reach = Math.max(20, 0.75 * Math.max(w, h));
    ctx.globalAlpha = 0.8 * TRAIL_GLOW_STRENGTH[g.distance] * quiet(g.node);
    // Light around the building, as on the 3D ground: the building itself stays as it is.
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - reach, y - reach, w + 2 * reach, h + 2 * reach);
    ctx.rect(x, y, w, h);
    ctx.clip("evenodd");
    ctx.drawImage(glow, x - reach, y - reach, w + 2 * reach, h + 2 * reach);
    ctx.restore();
    drawn.glows++;
  }
  for (const p of picture.prints) {
    if (hidden(p.node)) continue;
    const [x, y, w, h] = rectOf(p.node);
    const width = Math.min(5, Math.max(2.5, 0.6 * scale));
    const gap = Math.min(5, Math.max(1.5, 0.35 * scale));
    const o = gap + width / 2;
    const alpha = trailAlpha(p.age) * quiet(p.node);
    const left = trailColor(p.color, p.stale);
    const right = trailColor(p.color2 ?? p.color, p.stale);
    ctx.setLineDash(p.stale ? [5, 4] : []);
    ctx.lineWidth = width;
    // Two halves: two agents share the ring.
    const half = (color: string, from: number, to: number) => {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y - o);
      ctx.lineTo(from, y - o);
      ctx.lineTo(from, y + h + o);
      ctx.lineTo(to, y + h + o);
      ctx.stroke();
    };
    ctx.globalAlpha = alpha;
    half(left, x - o, x + w / 2);
    half(right, x + w + o, x + w / 2);
    if (p.age === "fresh" && !p.stale) {
      ctx.setLineDash([]);
      ctx.strokeStyle = left;
      ctx.globalAlpha = 0.3 * quiet(p.node);
      ctx.lineWidth = width * 2.6;
      ctx.strokeRect(x - o, y - o, w + 2 * o, h + 2 * o);
      if (now !== null) {
        const phase = (now % TRAIL_PULSE_MS) / TRAIL_PULSE_MS;
        const out = o + phase * 11;
        ctx.globalAlpha = (1 - phase) * quiet(p.node);
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x - out, y - out, w + 2 * out, h + 2 * out);
      }
    }
    drawn.prints++;
  }
  ctx.setLineDash([]);
  for (const f of picture.floors) {
    if (hidden(f.node)) continue;
    const [x, y, w, h] = rectOf(f.node);
    if (w < FLOOR_FROM_PX || h < FLOOR_FROM_PX) continue;
    const thickness = Math.max(2, (f.to - f.from) * h);
    const top = Math.min(y + h - thickness, y + f.from * h);
    ctx.globalAlpha = trailAlpha(f.age) * 0.9 * quiet(f.node);
    ctx.fillStyle = trailColor(f.color, f.stale);
    ctx.fillRect(x + 1, top, w - 2, thickness);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1;
    if (f.stale) ctx.setLineDash([3, 2]);
    ctx.strokeRect(x + 1.5, top + 0.5, w - 3, Math.max(1, thickness - 1));
    ctx.setLineDash([]);
    drawn.floors++;
  }
  ctx.restore();
  return drawn;
}
