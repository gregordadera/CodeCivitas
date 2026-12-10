/**
 * Font atlas for the labels: a signed distance field per glyph, built in the bundle at run time.
 *
 * Glyphs are drawn with the 2D canvas in a system font and converted to distance fields with the
 * Felzenszwalb/Huttenlocher transform (the approach of Mapbox TinySDF). Nothing is loaded from a network
 * and no worker is used. New characters are added on demand, so any identifier can be labelled.
 */

const INF = 1e20;

/**
 * Most label texts whose width is kept. Every name of every city loaded would stay otherwise; a full cache starts
 * again, which changes no width (the glyphs and their advances stay).
 */
export const MEASURED_MAX = 50_000;

export interface Glyph {
  /** Texture coordinates of the glyph cell. */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Size of the cell and its offset from the pen position, in em. `top` is measured upwards from the baseline. */
  width: number;
  height: number;
  left: number;
  top: number;
  advance: number;
}

export class GlyphAtlas {
  readonly size = 1024;
  readonly data = new Uint8Array(this.size * this.size);
  /** Increases whenever the pixel data changes; the owner re-uploads the texture then. */
  version = 0;

  private readonly fontSize = 32;
  /** Room around a glyph in its cell: as far as the light around a lit letter reaches (`GLOW_FIELD_EDGE`). */
  private readonly buffer = 7;
  private readonly radius = 10;
  private readonly cutoff = 0.25;
  private readonly cell = this.fontSize + 2 * this.buffer + 8;
  private readonly glyphs = new Map<string, Glyph>();
  /** Widths of measured texts, for the city loaded (`forgetWidths`) and at most `MEASURED_MAX` of them. */
  private readonly widths = new Map<string, number>();
  private readonly ctx: CanvasRenderingContext2D;
  private readonly gridOuter: Float64Array;
  private readonly gridInner: Float64Array;
  private readonly f: Float64Array;
  private readonly z: Float64Array;
  private readonly v: Uint16Array;
  private penX = 0;
  private penY = 0;
  private rowHeight = 0;

  constructor(fontFamily = 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', fontWeight = "600") {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = this.cell;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2D canvas is not available for the label atlas");
    ctx.font = `${fontWeight} ${this.fontSize}px ${fontFamily}`;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.fillStyle = "black";
    this.ctx = ctx;
    const n = this.cell * this.cell;
    this.gridOuter = new Float64Array(n);
    this.gridInner = new Float64Array(n);
    this.f = new Float64Array(this.cell);
    this.z = new Float64Array(this.cell + 1);
    this.v = new Uint16Array(this.cell);
    for (let c = 32; c < 127; c++) this.glyph(String.fromCharCode(c));
  }

  /** Width of a text in em. */
  measure(text: string): number {
    let w = this.widths.get(text);
    if (w === undefined) {
      w = 0;
      for (const ch of text) w += this.glyph(ch).advance;
      if (this.widths.size >= MEASURED_MAX) this.widths.clear();
      this.widths.set(text, w);
    }
    return w;
  }

  /** Drops the widths of the texts measured so far: a new city names other things. The glyphs stay. */
  forgetWidths(): void {
    this.widths.clear();
  }

  /** How many text widths are kept; for tests. */
  get measuredCount(): number {
    return this.widths.size;
  }

  glyph(ch: string): Glyph {
    let g = this.glyphs.get(ch);
    if (!g) {
      g = this.rasterise(ch);
      this.glyphs.set(ch, g);
    }
    return g;
  }

  private rasterise(ch: string): Glyph {
    const { ctx, buffer, fontSize, cell } = this;
    const m = ctx.measureText(ch);
    const advance = m.width / fontSize;
    const left = Math.min(Math.ceil(m.actualBoundingBoxLeft), buffer);
    const glyphW = Math.min(cell - 2 * buffer, Math.max(0, Math.ceil(m.actualBoundingBoxRight) + left));
    const ascent = Math.min(cell - 2 * buffer, Math.max(0, Math.ceil(m.actualBoundingBoxAscent)));
    const descent = Math.max(0, Math.ceil(m.actualBoundingBoxDescent));
    const glyphH = Math.min(cell - 2 * buffer, ascent + descent);
    const w = glyphW + 2 * buffer;
    const h = glyphH + 2 * buffer;
    if (glyphW === 0 || glyphH === 0) return { u0: 0, v0: 0, u1: 0, v1: 0, width: 0, height: 0, left: 0, top: 0, advance };

    // Shelf packing; a full atlas falls back to an empty glyph.
    if (this.penX + w > this.size) {
      this.penX = 0;
      this.penY += this.rowHeight;
      this.rowHeight = 0;
    }
    if (this.penY + h > this.size) return { u0: 0, v0: 0, u1: 0, v1: 0, width: 0, height: 0, left: 0, top: 0, advance };

    ctx.clearRect(0, 0, cell, cell);
    ctx.fillText(ch, buffer + left, buffer + ascent);
    const image = ctx.getImageData(0, 0, w, h).data;
    const { gridOuter, gridInner } = this;
    gridOuter.fill(INF, 0, w * h);
    gridInner.fill(0, 0, w * h);
    for (let i = 0; i < w * h; i++) {
      const a = image[i * 4 + 3]! / 255;
      if (a === 0) continue;
      if (a === 1) {
        gridOuter[i] = 0;
        gridInner[i] = INF;
      } else {
        const d = 0.5 - a;
        gridOuter[i] = d > 0 ? d * d : 0;
        gridInner[i] = d < 0 ? d * d : 0;
      }
    }
    this.edt(gridOuter, w, h);
    this.edt(gridInner, w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.sqrt(gridOuter[y * w + x]!) - Math.sqrt(gridInner[y * w + x]!);
        this.data[(this.penY + y) * this.size + this.penX + x] = Math.max(0, Math.min(255, Math.round(255 - 255 * (d / this.radius + this.cutoff))));
      }
    }
    const glyph: Glyph = {
      u0: this.penX / this.size,
      v0: (this.penY + h) / this.size,
      u1: (this.penX + w) / this.size,
      v1: this.penY / this.size,
      width: w / fontSize,
      height: h / fontSize,
      left: -(left + buffer) / fontSize,
      top: (ascent + buffer) / fontSize,
      advance,
    };
    this.penX += w;
    this.rowHeight = Math.max(this.rowHeight, h);
    this.version++;
    return glyph;
  }

  /** Squared Euclidean distance transform of a w × h grid, in place. */
  private edt(grid: Float64Array, w: number, h: number): void {
    for (let x = 0; x < w; x++) this.edt1d(grid, x, w, h);
    for (let y = 0; y < h; y++) this.edt1d(grid, y * w, 1, w);
  }

  private edt1d(grid: Float64Array, offset: number, stride: number, length: number): void {
    const { f, v, z } = this;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    f[0] = grid[offset]!;
    for (let q = 1, k = 0, s = 0; q < length; q++) {
      f[q] = grid[offset + q * stride]!;
      const q2 = q * q;
      do {
        const r = v[k]!;
        s = (f[q]! - f[r]! + q2 - r * r) / (q - r) / 2;
      } while (s <= z[k]! && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    for (let q = 0, k = 0; q < length; q++) {
      while (z[k + 1]! < q) k++;
      const r = v[k]!;
      const qr = q - r;
      grid[offset + q * stride] = f[r]! + qr * qr;
    }
  }
}
