/**
 * The models of the special places as plain arrays: sports field, circus, market, university and the
 * lighthouse at the harbour. Pure logic, no DOM and no three.js; `three/special-places.ts` puts the arrays into
 * buffers, `special-places.ts` says where each place stands and how large.
 *
 * - **Two meshes.** `flat` is paint on the ground (a track, a lawn, paving), drawn in its order without depth after
 *   the green of the city; `solid` is everything that stands. Faces need no normals: the shader takes them from the
 *   surface on screen.
 * - **Plain first.** In both meshes the triangles of the plain form come first: the lowest graphics level draws only
 *   those. The plain form is enough to tell the place (the tent, the pitch, the hall, the dome, the tower); what
 *   follows is ornament (caravans, stalls, lorries, flags, lamps).
 * - **Not a building of a type.** No model has rows of windows, a door or a landmark's band, none uses the red and
 *   white of a closed border crossing or the flag of a town hall, and no window is lit at night: lit windows mean
 *   that a type is used.
 * - **Calm at night.** A lamp (`glow`) is a small warm light; the pitch under the floodlights and the lamp room of
 *   the lighthouse are the only larger ones. Nothing moves.
 *
 * Every model is drawn in a local frame: `u` along the long side of its site, `v` across, `y` up, metres at scale 1.
 */

import type { Vec3 } from "./math.js";
import { townRgb, type Rgb } from "./town-colors.js";

/** What a view may draw of a special place. */
export type SpecialModel = "sportsField" | "circus" | "market" | "university" | "lighthouse";

/** Day colours. Muted, so the colour of the project stays the loudest thing in its city. */
export const SPECIAL_COLORS = {
  track: "#bd735a",
  trackLine: "#ecdcd2",
  pitch: "#8fc277",
  pitchLight: "#a2cf88",
  line: "#f6f6f0",
  concrete: "#c6cacf",
  concreteDark: "#a4abb3",
  seat: "#6f8db0",
  steel: "#7d8791",
  mast: "#8a929b",
  lamp: "#f4e3a8",
  sand: "#dfcfa4",
  sandDark: "#cfbb8c",
  tentRed: "#c4574d",
  tentCream: "#f2ecdf",
  valance: "#d8c48f",
  pennantBlue: "#4f79a8",
  pennantCream: "#efe6c8",
  carpet: "#a9584f",
  caravanBase: "#4a4f57",
  caravanRoof: "#efe8d8",
  paving: "#d9d3c5",
  pavingLine: "#c5beae",
  asphalt: "#b1b5ba",
  column: "#ebe6da",
  vault: "#6f9c95",
  vaultLight: "#7daaa2",
  wood: "#b98a5a",
  canvas: "#e6dcbf",
  lorry: "#eceae4",
  chassis: "#3f454d",
  glass: "#465a70",
  gravel: "#e4dbc5",
  lawn: "#a5d18b",
  sandstone: "#dccfae",
  sandstoneLight: "#e8dec3",
  cornice: "#cbbd9a",
  wingRoof: "#b9856a",
  dome: "#86b3a3",
  bed: "#d7a8b0",
  towerWhite: "#f1efe9",
  towerRed: "#b5433a",
  gallery: "#4a4f57",
  lampRoom: "#d6e6ea",
  quay: "#b9bcbe",
} as const;

const CARAVAN_COLORS = ["#7d9cb6", "#d2a95f", "#93b08a", "#c58d7c"] as const;
const AWNING_COLORS = ["#c9785a", "#7fa7a0", "#e3d9b8"] as const;
const PRODUCE_COLORS = ["#c96f5a", "#8fb07a", "#d9c36a", "#c58a4a"] as const;

/** The two meshes of all special places of a city. */
export interface SpecialMesh {
  /** World space, metres. */
  position: Float32Array;
  /** Red, green, blue per vertex, bytes. */
  color: Uint8Array;
  /** Per vertex: how much of a lamp it is (0 .. 255), and the number of its site. */
  look: Uint8Array;
  index: Uint32Array;
  /** The first `plain` indices are the plain form; the lowest graphics level draws only those. */
  plain: number;
}

class Soup {
  private readonly position: number[] = [];
  private readonly color: number[] = [];
  private readonly look: number[] = [];
  private readonly plainIndex: number[] = [];
  private readonly fineIndex: number[] = [];

  vertex(p: Vec3, color: Rgb, glow: number, site: number): number {
    this.position.push(p[0], p[1], p[2]);
    this.color.push(color[0], color[1], color[2]);
    this.look.push(Math.max(0, Math.min(255, Math.round(glow * 255))), site);
    return this.position.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number, fine: boolean): void {
    (fine ? this.fineIndex : this.plainIndex).push(a, b, c);
  }

  finish(): SpecialMesh {
    return {
      position: new Float32Array(this.position),
      color: new Uint8Array(this.color),
      look: new Uint8Array(this.look),
      index: new Uint32Array([...this.plainIndex, ...this.fineIndex]),
      plain: this.plainIndex.length,
    };
  }
}

/** Where a model stands: its middle, the direction of its long side, its scale. */
export interface ModelFrame {
  cx: number;
  cz: number;
  /** 0: `u` runs along x. 1: along z. */
  axis: 0 | 1;
  scale: number;
  /** Number of the site, written into every vertex. */
  site: number;
}

const rgbCache = new Map<string, Rgb>();
const rgb = (hex: string): Rgb => {
  let c = rgbCache.get(hex);
  if (!c) rgbCache.set(hex, (c = townRgb(hex)));
  return c;
};

type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

/** Draws into the two meshes in the local frame of one site, optionally moved and turned inside it. */
class Brush {
  /** Ornament: left out at the lowest graphics level. */
  fine = false;
  /** 0 .. 1: a lamp, lit at night. */
  glow = 0;

  constructor(
    private readonly flat: Soup,
    private readonly solid: Soup,
    private readonly frame: ModelFrame,
    private readonly ou = 0,
    private readonly ov = 0,
    private readonly cos = 1,
    private readonly sin = 0,
  ) {}

  /** The same brush, moved to (u, v) and turned by `angle` (radians, from u towards v). */
  at(u: number, v: number, angle = 0): Brush {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const b = new Brush(this.flat, this.solid, this.frame, this.ou + u * this.cos - v * this.sin, this.ov + u * this.sin + v * this.cos, this.cos * c - this.sin * s, this.sin * c + this.cos * s);
    b.fine = this.fine;
    b.glow = this.glow;
    return b;
  }

  /** As ornament. */
  get detail(): Brush {
    const b = this.at(0, 0);
    b.fine = true;
    return b;
  }

  /** As a lamp. */
  lit(glow = 1): Brush {
    const b = this.at(0, 0);
    b.glow = glow;
    return b;
  }

  private world(u: number, y: number, v: number): Vec3 {
    const { cx, cz, axis, scale } = this.frame;
    const lu = (this.ou + u * this.cos - v * this.sin) * scale;
    const lv = (this.ov + u * this.sin + v * this.cos) * scale;
    return axis === 0 ? [cx + lu, y * scale, cz + lv] : [cx + lv, y * scale, cz + lu];
  }

  // --- paint on the ground -------------------------------------------------------------------------

  /** A convex polygon on the ground. */
  paint(points: readonly P2[], color: string): void {
    const c = rgb(color);
    const v = points.map(([pu, pv]) => this.flat.vertex(this.world(pu, 0, pv), c, this.glow, this.frame.site));
    for (let k = 1; k + 1 < v.length; k++) this.flat.triangle(v[0]!, v[k]!, v[k + 1]!, this.fine);
  }

  paintRect(u0: number, v0: number, u1: number, v1: number, color: string): void {
    this.paint([[u0, v0], [u1, v0], [u1, v1], [u0, v1]], color);
  }

  /** The outline of a rectangle, `w` wide, inside it. */
  paintFrame(u0: number, v0: number, u1: number, v1: number, w: number, color: string): void {
    this.paintRect(u0, v0, u1, v0 + w, color);
    this.paintRect(u0, v1 - w, u1, v1, color);
    this.paintRect(u0, v0 + w, u0 + w, v1 - w, color);
    this.paintRect(u1 - w, v0 + w, u1, v1 - w, color);
  }

  /** A band between two closed outlines with the same number of points. */
  paintBand(inner: readonly P2[], outer: readonly P2[], color: string): void {
    const c = rgb(color);
    const n = inner.length;
    const a = inner.map(([pu, pv]) => this.flat.vertex(this.world(pu, 0, pv), c, this.glow, this.frame.site));
    const b = outer.map(([pu, pv]) => this.flat.vertex(this.world(pu, 0, pv), c, this.glow, this.frame.site));
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      this.flat.triangle(a[k]!, b[k]!, b[j]!, this.fine);
      this.flat.triangle(a[k]!, b[j]!, a[j]!, this.fine);
    }
  }

  paintDisc(cu: number, cv: number, ru: number, rv: number, color: string, n = 24): void {
    this.paint(ellipse(cu, cv, ru, rv, n), color);
  }

  paintRing(cu: number, cv: number, r0: number, r1: number, color: string, n = 24): void {
    this.paintBand(ellipse(cu, cv, r0, r0, n), ellipse(cu, cv, r1, r1, n), color);
  }

  // --- what stands ---------------------------------------------------------------------------------

  /** A flat face; the points in any winding (both sides are drawn). */
  face(points: readonly P3[], color: string): void {
    const c = rgb(color);
    const v = points.map(([pu, py, pv]) => this.solid.vertex(this.world(pu, py, pv), c, this.glow, this.frame.site));
    for (let k = 1; k + 1 < v.length; k++) this.solid.triangle(v[0]!, v[k]!, v[k + 1]!, this.fine);
  }

  /** A box; without a face on the ground. */
  box(u0: number, y0: number, v0: number, u1: number, y1: number, v1: number, color: string): void {
    this.face([[u0, y1, v0], [u1, y1, v0], [u1, y1, v1], [u0, y1, v1]], color);
    this.face([[u0, y0, v0], [u1, y0, v0], [u1, y1, v0], [u0, y1, v0]], color);
    this.face([[u0, y0, v1], [u1, y0, v1], [u1, y1, v1], [u0, y1, v1]], color);
    this.face([[u0, y0, v0], [u0, y0, v1], [u0, y1, v1], [u0, y1, v0]], color);
    this.face([[u1, y0, v0], [u1, y0, v1], [u1, y1, v1], [u1, y1, v0]], color);
    if (y0 > 0.01) this.face([[u0, y0, v0], [u1, y0, v0], [u1, y0, v1], [u0, y0, v1]], color);
  }

  /** A box around a point on the ground: half sizes along u and v. */
  post(u: number, v: number, hu: number, hv: number, y0: number, y1: number, color: string): void {
    this.box(u - hu, y0, v - hv, u + hu, y1, v + hv, color);
  }

  /**
   * The wall between two rings around a centre: a cylinder, a cone (one radius 0) or a tapered tower. `colorAt`
   * gives the colour of side k. With `cap`, a lid on top.
   */
  shell(cu: number, cv: number, r0: number, y0: number, r1: number, y1: number, n: number, colorAt: string | ((k: number) => string), cap = false): void {
    const lower = ellipse(cu, cv, r0, r0, n);
    const upper = ellipse(cu, cv, r1, r1, n);
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const color = typeof colorAt === "string" ? colorAt : colorAt(k);
      const a = lower[k]!;
      const b = lower[j]!;
      const c = upper[j]!;
      const d = upper[k]!;
      if (r1 <= 1e-6) this.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [cu, y1, cv]], color);
      else if (r0 <= 1e-6) this.face([[cu, y0, cv], [c[0], y1, c[1]], [d[0], y1, d[1]]], color);
      else this.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]]], color);
    }
    if (cap && r1 > 1e-6) this.face(upper.map(([pu, pv]) => [pu, y1, pv] as const), typeof colorAt === "string" ? colorAt : colorAt(0));
  }

  /** Half a sphere flattened to `height`, as `rings` rings of faces. */
  dome(cu: number, cv: number, r: number, y0: number, height: number, n: number, rings: number, color: string): void {
    for (let k = 0; k < rings; k++) {
      const a0 = (k / rings) * (Math.PI / 2);
      const a1 = ((k + 1) / rings) * (Math.PI / 2);
      this.shell(cu, cv, r * Math.cos(a0), y0 + height * Math.sin(a0), k === rings - 1 ? 0 : r * Math.cos(a1), y0 + height * Math.sin(a1), n, color);
    }
  }

  /**
   * A barrel roof: it runs along u from u0 to u1 and spans v0 .. v1, from `y` at its feet to `y + rise` at its
   * crown. Open at both ends. `colorAt` gives the colour of strip k.
   */
  vault(u0: number, u1: number, v0: number, v1: number, y: number, rise: number, strips: number, colorAt: (k: number) => string): void {
    const mid = (v0 + v1) / 2;
    const half = (v1 - v0) / 2;
    const at = (k: number): P2 => {
      const a = Math.PI * (k / strips);
      return [mid - half * Math.cos(a), y + rise * Math.sin(a)];
    };
    for (let k = 0; k < strips; k++) {
      const [va, ya] = at(k);
      const [vb, yb] = at(k + 1);
      this.face([[u0, ya, va], [u1, ya, va], [u1, yb, vb], [u0, yb, vb]], colorAt(k));
    }
  }
}

function ellipse(cu: number, cv: number, ru: number, rv: number, n: number): P2[] {
  const out: P2[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    out.push([cu + ru * Math.cos(a), cv + rv * Math.sin(a)]);
  }
  return out;
}

/** The outline of a running track: two straights of half length `a` along u, two half circles of radius `r`. */
function stadium(cu: number, cv: number, a: number, r: number, n = 12): P2[] {
  const out: P2[] = [];
  for (let k = 0; k <= n; k++) {
    const t = -Math.PI / 2 + (k / n) * Math.PI;
    out.push([cu + a + r * Math.cos(t), cv + r * Math.sin(t)]);
  }
  for (let k = 0; k <= n; k++) {
    const t = Math.PI / 2 + (k / n) * Math.PI;
    out.push([cu - a + r * Math.cos(t), cv + r * Math.sin(t)]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Sizes. `full` and `small` are the ground a form needs at scale 1 (along u, across), `height` what stands.

export interface ModelSize {
  full: readonly [number, number];
  small: readonly [number, number];
  height: number;
  smallHeight: number;
}

export const MODEL_SIZES: Readonly<Record<SpecialModel, ModelSize>> = {
  sportsField: { full: [46, 30], small: [29, 18], height: 9.4, smallHeight: 2.3 },
  circus: { full: [30, 26], small: [15, 15], height: 8.5, smallHeight: 8.5 },
  market: { full: [44, 28], small: [25, 16], height: 6, smallHeight: 6 },
  university: { full: [39, 26], small: [19, 13], height: 9.6, smallHeight: 9.6 },
  lighthouse: { full: [8, 8], small: [8, 8], height: 15.6, smallHeight: 15.6 },
};

// ---------------------------------------------------------------------------------------------------------
// Sports field: a running track around a pitch, a stand, floodlights. Small: only the pitch.

function pitch(b: Brush, cu: number, cv: number, hu: number, hv: number, lit: boolean): void {
  const C = SPECIAL_COLORS;
  const p = lit ? b.lit(0.34) : b;
  p.paintRect(cu - hu, cv - hv, cu + hu, cv + hv, C.pitch);
  const d = p.detail;
  // Mown in bands.
  const bands = 8;
  for (let k = 0; k < bands; k += 2) d.paintRect(cu - hu + (2 * hu * k) / bands, cv - hv, cu - hu + (2 * hu * (k + 1)) / bands, cv + hv, C.pitchLight);
  const w = 0.28;
  d.paintFrame(cu - hu, cv - hv, cu + hu, cv + hv, w, C.line);
  d.paintRect(cu - w / 2, cv - hv, cu + w / 2, cv + hv, C.line);
  d.paintRing(cu, cv, hv * 0.3 - w, hv * 0.3, C.line, 20);
  for (const side of [-1, 1]) {
    const edge = cu + side * hu;
    const inner = edge - side * hu * 0.26;
    d.paintFrame(Math.min(edge, inner), cv - hv * 0.58, Math.max(edge, inner), cv + hv * 0.58, w, C.line);
  }
  // Goals: two posts and a bar.
  for (const side of [-1, 1]) {
    const u = cu + side * (hu + 0.1);
    b.post(u, cv - 2.2, 0.1, 0.1, 0, 2.2, C.line);
    b.post(u, cv + 2.2, 0.1, 0.1, 0, 2.2, C.line);
    b.box(u - 0.1, 2.1, cv - 2.3, u + 0.1, 2.3, cv + 2.3, C.line);
  }
}

function sportsField(b: Brush, small: boolean): void {
  const C = SPECIAL_COLORS;
  if (small) return pitch(b, 0, 0, 13.4, 8.2, false);
  const cv = 1.6;
  const a = 10.4;
  const R = 11.6;
  const r = 8;
  const glow = b.lit(0.3);
  glow.paint(stadium(0, cv, a, R), C.track);
  glow.paint(stadium(0, cv, a, r), C.pitch);
  const lanes = glow.detail;
  for (const lane of [r + 0.05, r + 1.2, r + 2.4, R - 0.22]) lanes.paintBand(stadium(0, cv, a, lane), stadium(0, cv, a, lane + 0.17), C.trackLine);
  pitch(b, 0, cv, 13.2, 6.1, true);

  // The stand along one long side: three steps, a back wall, a roof.
  const front = cv - R - 0.5;
  for (let k = 0; k < 3; k++) {
    const v1 = front - 1.15 * k;
    b.box(-11, 0, v1 - 1.15, 11, 0.85 * (k + 1), v1, C.concrete);
    b.detail.box(-10.6, 0.85 * (k + 1), v1 - 0.95, 10.6, 0.85 * (k + 1) + 0.28, v1 - 0.35, C.seat);
  }
  const back = front - 3.45;
  b.box(-11, 0, back - 0.3, 11, 3.9, back, C.concreteDark);
  const d = b.detail;
  d.face([[-11.4, 5.2, back - 0.5], [11.4, 5.2, back - 0.5], [11.4, 4.5, front + 0.5], [-11.4, 4.5, front + 0.5]], C.steel);
  for (const u of [-10.6, 0, 10.6]) d.post(u, back - 0.15, 0.14, 0.14, 3.9, 5.15, C.steel);

  // Floodlights at the four corners.
  for (const su of [-1, 1]) {
    for (const sv of [-1, 1]) {
      const u = su * 21.6;
      // Beside the ends of the stand on its side, outside the track on the other.
      const v = sv < 0 ? cv - R + 1.8 : cv + R + 0.6;
      d.post(u, v, 0.17, 0.17, 0, 8.5, C.mast);
      d.lit().box(u - 0.9, 8.5, v - 0.35, u + 0.9, 9.4, v + 0.35, C.lamp);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// Circus: a striped round tent, caravans in a circle, flags. Small: only the tent.

function tent(b: Brush, r: number): void {
  const C = SPECIAL_COLORS;
  const n = 16;
  const stripe = (shift: number) => (k: number) => ((k + shift) % 2 === 0 ? C.tentRed : C.tentCream);
  b.shell(0, 0, r, 0, r, 2.4, n, stripe(0));
  b.shell(0, 0, r + 0.45, 2.4, 0.9, 6.6, n, stripe(1));
  b.shell(0, 0, 0.9, 6.6, 0, 7.3, n, C.tentRed);
  const d = b.detail;
  d.shell(0, 0, r + 0.47, 2.05, r + 0.47, 2.42, n, C.valance);
  // The king pole and its pennant.
  d.post(0, 0, 0.07, 0.07, 7.2, 8.5, C.steel);
  d.face([[0, 8.45, 0], [1.5, 8.15, 0], [0, 7.85, 0]], C.pennantBlue);
  // A few warm lamps under the eaves.
  const lamp = d.lit();
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) / 8) * Math.PI * 2;
    lamp.post((r + 0.5) * Math.cos(a), (r + 0.5) * Math.sin(a), 0.16, 0.16, 1.8, 2.05, SPECIAL_COLORS.lamp);
  }
}

function circus(b: Brush, small: boolean): void {
  const C = SPECIAL_COLORS;
  if (small) {
    b.paintDisc(0, 0, 7.3, 7.3, C.sand);
    return tent(b, 6);
  }
  const r = 6.5;
  b.paintDisc(0, 0, 14.4, 12.6, C.sand, 28);
  const d = b.detail;
  d.paintRing(0, 0, r + 0.4, r + 1.9, C.sandDark, 28);
  d.paintRect(r + 0.3, -1.1, 13.6, 1.1, C.carpet);
  tent(b, r);
  // The entrance faces along the long side: a canopy on two posts.
  d.post(9.4, -1.5, 0.09, 0.09, 0, 2.5, C.steel);
  d.post(9.4, 1.5, 0.09, 0.09, 0, 2.5, C.steel);
  d.face([[r - 0.4, 3.0, -1.7], [9.6, 2.5, -1.7], [9.6, 2.5, 0], [r - 0.4, 3.5, 0]], C.tentCream);
  d.face([[r - 0.4, 3.0, 1.7], [9.6, 2.5, 1.7], [9.6, 2.5, 0], [r - 0.4, 3.5, 0]], C.tentRed);
  // Caravans in a circle around the tent, open towards the entrance.
  const count = 7;
  for (let k = 0; k < count; k++) {
    const a = (52 + (256 * k) / (count - 1)) * (Math.PI / 180);
    const c = d.at(10.7 * Math.cos(a), 10.4 * Math.sin(a), a + Math.PI / 2);
    c.box(-2.3, 0.25, -0.85, 2.3, 0.6, 0.85, C.caravanBase);
    c.box(-2.5, 0.6, -1.05, 2.5, 2.5, 1.05, CARAVAN_COLORS[k % CARAVAN_COLORS.length]!);
    c.box(-2.62, 2.5, -1.15, 2.62, 2.72, 1.15, C.caravanRoof);
  }
  // Poles with pennants at the corners of the ground.
  [[13.2, 8.2], [13.2, -8.2], [-12.4, 8.6], [-12.4, -8.6]].forEach(([u, v], k) => {
    d.post(u!, v!, 0.07, 0.07, 0, 4.4, C.steel);
    d.face([[u!, 4.35, v!], [u! + 1.3, 4.05, v!], [u!, 3.75, v!]], k % 2 === 0 ? C.pennantBlue : C.pennantCream);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Market: an open square with a low hall under an arched roof, stalls and lorries. Small: only the hall.

function marketHall(b: Brush, u0: number, u1: number, half: number): void {
  const C = SPECIAL_COLORS;
  const eave = 3.4;
  const bays = Math.max(2, Math.round((u1 - u0) / 5.5));
  for (let k = 0; k <= bays; k++) {
    const u = u0 + ((u1 - u0) * k) / bays;
    b.post(u, -half, 0.3, 0.3, 0, eave, C.column);
    b.post(u, half, 0.3, 0.3, 0, eave, C.column);
  }
  b.box(u0 - 0.4, eave - 0.3, -half - 0.35, u1 + 0.4, eave, -half + 0.35, C.column);
  b.box(u0 - 0.4, eave - 0.3, half - 0.35, u1 + 0.4, eave, half + 0.35, C.column);
  b.vault(u0 - 0.7, u1 + 0.7, -half - 0.6, half + 0.6, eave, 2.6, 8, (k) => (k % 2 === 0 ? C.vault : C.vaultLight));
  const d = b.detail;
  // Crates under the roof, in two rows; the hall has no walls.
  const rows = Math.max(2, Math.floor((u1 - u0 - 3) / 3.4));
  for (let k = 0; k < rows; k++) {
    const u = u0 + 2.2 + ((u1 - u0 - 4.4) * k) / Math.max(1, rows - 1);
    for (const v of [-half * 0.45, half * 0.45]) {
      d.box(u - 1.1, 0, v - 0.8, u + 1.1, 0.9, v + 0.8, C.wood);
      d.box(u - 1, 0.9, v - 0.7, u + 1, 1.15, v + 0.7, PRODUCE_COLORS[(k + (v > 0 ? 2 : 0)) % PRODUCE_COLORS.length]!);
    }
  }
  const lamp = d.lit();
  for (let k = 0; k < bays; k++) {
    const u = u0 + ((u1 - u0) * (k + 0.5)) / bays;
    lamp.post(u, -half, 0.18, 0.18, eave - 0.62, eave - 0.34, C.lamp);
    lamp.post(u, half, 0.18, 0.18, eave - 0.62, eave - 0.34, C.lamp);
  }
}

function market(b: Brush, small: boolean): void {
  const C = SPECIAL_COLORS;
  if (small) {
    b.paintRect(-12.2, -7.8, 12.2, 7.8, C.paving);
    return marketHall(b, -10.5, 10.5, 6);
  }
  b.paintRect(-21.5, -13.5, 21.5, 13.5, C.paving);
  const d = b.detail;
  for (let v = -1.5; v <= 12; v += 4.5) d.paintRect(-21.5, v - 0.12, 21.5, v + 0.12, C.pavingLine);
  // The hall stands along the back, so the square before it stays open: a hall in the middle reads as a warehouse.
  marketHall(b.at(0, -7.6), -20, 8, 4.9);
  // Lorries in their bays at the end of the hall, cabs towards the square.
  d.paintRect(10.5, -13, 21, -1.8, C.asphalt);
  for (const u of [13.9, 17.4]) d.paintRect(u - 0.1, -12.4, u + 0.1, -2.4, C.line);
  [12.2, 15.65, 19.1].forEach((u, k) => {
    const l = d.at(u, -7.4, Math.PI / 2);
    l.box(-3.6, 0.35, -1.05, 3.9, 0.9, 1.05, C.chassis);
    l.box(-3.7, 0.9, -1.25, 1.7, 3.5, 1.25, C.lorry);
    l.box(1.95, 0.9, -1.15, 3.85, 2.75, 1.15, CARAVAN_COLORS[k % CARAVAN_COLORS.length]!);
    l.box(3.85, 1.75, -1, 3.92, 2.55, 1, C.glass);
  });
  // Stalls in two rows on the square: a table, four posts and a plain awning (a striped one would be a shop).
  let k = 0;
  for (const v of [3.2, 9.6]) {
    for (let u = -17.5; u <= 17.5; u += 7) {
      const s = d.at(u, v);
      s.box(-1.4, 0, -0.6, 1.4, 0.9, 0.6, C.wood);
      s.box(-1.3, 0.9, -0.5, 1.3, 1.08, 0.5, PRODUCE_COLORS[k % PRODUCE_COLORS.length]!);
      for (const [pu, pv] of [[-1.5, -0.8], [1.5, -0.8], [-1.5, 0.8], [1.5, 0.8]] as const) s.post(pu, pv, 0.05, 0.05, 0, pv < 0 ? 2.5 : 2.1, C.steel);
      s.face([[-1.7, 2.55, -1], [1.7, 2.55, -1], [1.7, 2.05, 1], [-1.7, 2.05, 1]], AWNING_COLORS[k % AWNING_COLORS.length]!);
      k++;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// University: a campus with a lawn quadrangle and a hall with a dome. Small: only the hall.

/** The hall: its front faces +u, its middle is at u = 0. */
function domedHall(b: Brush): void {
  const C = SPECIAL_COLORS;
  b.box(-4.6, 0, -8.5, 4.6, 4.4, 8.5, C.sandstone);
  b.box(4.6, 0, -3.2, 6, 3.9, 3.2, C.sandstoneLight);
  // A pediment over the entrance bay, no columns: columns and steps are a town hall.
  b.face([[6, 3.9, -3.4], [6, 3.9, 3.4], [6, 5.3, 0]], C.sandstoneLight);
  b.face([[6, 3.9, -3.4], [4.6, 3.9, -3.4], [4.6, 5.3, 0], [6, 5.3, 0]], C.cornice);
  b.face([[6, 3.9, 3.4], [4.6, 3.9, 3.4], [4.6, 5.3, 0], [6, 5.3, 0]], C.cornice);
  b.shell(0, 0, 3.6, 4.4, 3.6, 5.4, 12, C.sandstoneLight);
  b.dome(0, 0, 3.75, 5.4, 3.1, 12, 4, C.dome);
  const d = b.detail;
  d.box(-4.8, 4.4, -8.7, 4.8, 4.75, 8.7, C.cornice);
  d.shell(0, 0, 0.55, 8.4, 0.5, 9.1, 8, C.sandstoneLight);
  d.lit().shell(0, 0, 0.5, 8.55, 0.48, 8.95, 8, SPECIAL_COLORS.lamp);
  d.shell(0, 0, 0.7, 9.1, 0, 9.6, 8, C.dome);
  // Three tall openings in the entrance bay and narrow ones along the front: dark, never lit.
  for (const v of [-1.9, 0, 1.9]) d.box(6, 0.2, v - 0.55, 6.06, 3.1, v + 0.55, C.glass);
  for (const v of [-7, -5.3, 5.3, 7]) d.box(4.6, 1.2, v - 0.4, 4.66, 3.4, v + 0.4, C.glass);
}

function university(b: Brush, small: boolean): void {
  const C = SPECIAL_COLORS;
  if (small) {
    // The hall alone, turned so that its long side runs along the site.
    b.paintRect(-9.3, -6.2, 9.3, 6.4, C.gravel);
    return domedHall(b.at(0, -1, Math.PI / 2));
  }
  // The hall in the middle of the long side; before it the quadrangle: gravel around a lawn, paths across it, a
  // round bed where they meet.
  const mid = 5.5;
  b.paintRect(-13.2, -3.4, 13.2, 12.6, C.gravel);
  b.paintRect(-11.4, 0.2, 11.4, 10.8, C.lawn);
  const d = b.detail;
  d.paintRect(-0.9, 0.2, 0.9, 10.8, C.gravel);
  d.paintRect(-11.4, mid - 0.7, 11.4, mid + 0.7, C.gravel);
  d.paintDisc(0, mid, 2.8, 2.8, C.gravel, 20);
  d.paintDisc(0, mid, 1.7, 1.7, C.bed, 16);
  d.shell(0, mid, 0.6, 0, 0.45, 0.9, 8, C.sandstoneLight, true);
  domedHall(b.at(0, -8, Math.PI / 2));
  // A low wing on either side of the quadrangle.
  for (const side of [-1, 1]) {
    const u0 = side * 14.4;
    const u1 = side * 18.4;
    b.box(Math.min(u0, u1), 0, -4, Math.max(u0, u1), 3.1, 12.4, C.sandstoneLight);
    b.box(Math.min(u0, u1) - 0.3, 3.1, -4.3, Math.max(u0, u1) + 0.3, 3.42, 12.7, C.wingRoof);
    for (let v = -2.6; v <= 11.2; v += 2.7) {
      d.box(Math.min(u0, u0 - side * 0.06), 0.9, v - 0.45, Math.max(u0, u0 - side * 0.06), 2.5, v + 0.45, C.glass);
      d.box(Math.min(u1, u1 + side * 0.06), 0.9, v - 0.45, Math.max(u1, u1 + side * 0.06), 2.5, v + 0.45, C.glass);
    }
  }
  // Lamps at the corners of the lawn.
  for (const [u, v] of [[-11.4, 0.2], [11.4, 0.2], [-11.4, 10.8], [11.4, 10.8]] as const) {
    d.post(u, v, 0.06, 0.06, 0, 2.5, C.steel);
    d.lit().post(u, v, 0.17, 0.17, 2.5, 2.8, C.lamp);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Lighthouse: a tapered tower with bands, a gallery, a lamp room. The same at every size.

/** Height of the middle of the lamp room above the ground at scale 1: where the light comes from. */
export const LIGHTHOUSE_LAMP = 12.75;

function lighthouse(b: Brush): void {
  const C = SPECIAL_COLORS;
  b.paintDisc(0, 0, 3.9, 3.9, C.quay, 20);
  b.shell(0, 0, 3.1, 0, 2.9, 0.7, 12, C.concreteDark, true);
  // Bands of red and white, red at the foot and under the gallery: the lighthouse everybody knows.
  const bands = 5;
  const r = (y: number) => 2.15 - (0.75 * (y - 0.7)) / 10.9;
  for (let k = 0; k < bands; k++) {
    const y0 = 0.7 + (10.9 * k) / bands;
    const y1 = 0.7 + (10.9 * (k + 1)) / bands;
    b.shell(0, 0, r(y0), y0, r(y1), y1, 12, k % 2 === 0 ? C.towerRed : C.towerWhite);
  }
  b.shell(0, 0, 2.15, 11.6, 2.15, 11.9, 12, C.gallery, true);
  b.lit().shell(0, 0, 1.15, 11.9, 1.15, 13.6, 12, C.lampRoom);
  b.shell(0, 0, 1.5, 13.6, 0, 15, 12, C.towerRed);
  const d = b.detail;
  d.shell(0, 0, 2.2, 11.9, 2.2, 12.5, 12, C.gallery);
  d.post(0, 0, 0.06, 0.06, 14.9, 15.6, C.steel);
  d.box(1.95, 0.7, -0.5, 2.2, 2.7, 0.5, C.gallery);
}

// ---------------------------------------------------------------------------------------------------------

/** Builds the meshes of several places. Each `add` draws one model in its frame. */
export class SpecialBuild {
  private readonly flat = new Soup();
  private readonly solid = new Soup();

  add(model: SpecialModel, small: boolean, frame: ModelFrame): void {
    const b = new Brush(this.flat, this.solid, frame);
    if (model === "sportsField") sportsField(b, small);
    else if (model === "circus") circus(b, small);
    else if (model === "market") market(b, small);
    else if (model === "university") university(b, small);
    else lighthouse(b);
  }

  finish(): { flat: SpecialMesh; solid: SpecialMesh } {
    return { flat: this.flat.finish(), solid: this.solid.finish() };
  }
}
