/**
 * The arcs on the 2D map: stroked in every frame while that is quick, else a picture of their own with a margin around
 * the screen, painted a few milliseconds per frame and replaced as the camera moves (`flat-arc-layer.ts`).
 */

import {
  ARC_CURVE_MS,
  ARC_FINE_MS,
  ARC_LAYER_LEAD,
  ARC_LAYER_MARGIN,
  ARC_LAYER_PAINT_MS,
  ARC_LAYER_ZOOM_MARGIN,
  ARC_LEAD_MS,
  arcChunk,
  arcLayerSize,
  arcLayerState,
  arcLayerWanted,
  arcSliceMs,
  arcSlicePart,
  draftWidth,
  thinRunWidth,
  type ArcLayerSize,
} from "../flat-arc-layer.js";
import { fineArcCount, isThinRun, sameFlatArcs, type FlatArc } from "../flat-arcs.js";
import { poseEquals, type FlatCamera, type FlatPose, type FlatSnapshot } from "../flat-camera.js";
import { releaseCanvas, smoothScaled, SNAPSHOT_SETTLE_MS } from "./common.js";
import type { FlatHost } from "./host.js";
import type { MapState } from "./state.js";

/** The arcs as a picture with a margin around the screen (`flat-arc-layer.ts`). */
interface ArcPicture extends FlatSnapshot {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Pixels of the picture per CSS pixel. */
  ratio: number;
  /** The arcs it shows (`arcVersion`). */
  version: number;
  /** Curves stroked so far: all of them when it is finished. */
  next: number;
  /** What stroking them took so far, milliseconds with the pixels set. */
  ms: number;
  /** The part of that spent on the fine arcs, which come first (`arcSlicePart`). */
  fineMs: number;
  /** When its first stroke was made (`performance.now()`). */
  started: number;
  /** Painted while the scale changed, to be replaced soon: a small margin, and a draft among very many arcs. */
  passing: boolean;
  /** Width of every stroke of a draft, CSS pixels; 0: the arcs as they are. */
  draft: number;
}

/**
 * Strokes the curves `from` to `to` (without `to`) in CSS pixels: a point of the ground lies at scale · x + ox,
 * scale · z + oy. `thin` is the width of the fine arcs among very many (`thinRunWidth`), 0 for the width they have.
 * `draft` > 0: every arc in one stroke of that width (`draftWidth`).
 */
function strokeArcs(ctx: CanvasRenderingContext2D, curves: ReadonlyArray<FlatArc>, from: number, to: number, scale: number, ox: number, oy: number, thin: number, draft = 0): void {
  ctx.lineCap = "round";
  let color = "";
  let alpha = -1;
  let pattern = "";
  for (let i = from; i < to; i++) {
    const c = curves[i]!;
    if (c.color !== color) ctx.strokeStyle = color = c.color;
    if (c.opacity !== alpha) ctx.globalAlpha = alpha = c.opacity;
    if (c.pattern !== pattern) {
      pattern = c.pattern;
      ctx.setLineDash(pattern === "dashed" ? [7, 5] : pattern === "dotted" ? [0.1, 5] : []);
    }
    // The arc narrows towards what it points at: strokes of falling width. A dashed arc is few strokes, so its
    // dashes run on. The dots of a dotted one are as wide as its line and keep it.
    const { points, runs } = c;
    if (draft > 0 && pattern !== "dotted") {
      ctx.lineWidth = draft;
      ctx.beginPath();
      ctx.moveTo(points[0]! * scale + ox, points[1]! * scale + oy);
      for (let k = 2; k < points.length; k += 2) ctx.lineTo(points[k]! * scale + ox, points[k + 1]! * scale + oy);
      ctx.stroke();
      continue;
    }
    const thinned = thin > 0 && c.fine && pattern !== "dotted";
    for (let r = 0; r < runs.length; r += 3) {
      const first = runs[r]!;
      const last = runs[r + 1]!;
      const width = runs[r + 2]!;
      ctx.lineWidth = thinned && isThinRun(width) ? thin : width;
      ctx.beginPath();
      ctx.moveTo(points[first * 2]! * scale + ox, points[first * 2 + 1]! * scale + oy);
      for (let k = first + 1; k <= last; k++) ctx.lineTo(points[k * 2]! * scale + ox, points[k * 2 + 1]! * scale + oy);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
}

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type FlatArcsHost = Pick<
  FlatHost,
  | "frameCount"
  | "invalidate"
  | "poseAhead"
>;

/** The arcs, stroked or as a picture. */
export class FlatArcs {
  /** Counts up whenever the arcs look different, so a picture of them is painted anew. */
  private arcVersion = 0;
  /** What stroking the arcs on the screen cost the last time, milliseconds with the pixels set, and for which arcs. */
  private arcsMs = 0;
  private arcsMeasured = -1;
  /** What one curve cost then: the guess for arcs not measured yet. */
  private arcCurveMs = ARC_CURVE_MS;
  /** The same for the two kinds among very many arcs, from the last picture that was no draft (`arcSlicePart`). */
  private arcFineMs = ARC_FINE_MS;
  private arcLeadMs = ARC_LEAD_MS;
  /** How long the last picture of the arcs took from its first stroke to its last, over several frames. */
  private arcPaintMs = ARC_LAYER_PAINT_MS;
  /** The picture on screen, the one being painted behind it, and a canvas for the next. */
  private arcFront: ArcPicture | null = null;
  private arcBack: ArcPicture | null = null;
  private arcSpare: HTMLCanvasElement | null = null;

  constructor(
    private readonly map: MapState,
    private readonly host: FlatArcsHost,
  ) {}

  /**
   * The curves to draw. The window sets its arcs with every state it applies and the states hide some: the same
   * curves again keep what is known of them (their picture, what they cost).
   */
  setCurves(curves: FlatArc[]): void {
    if (sameFlatArcs(this.map.curves, curves)) return;
    this.map.curves = curves;
    this.map.fineArcs = fineArcCount(curves);
    this.arcVersion++;
  }

  /**
   * The arcs: stroked in every frame while that is quick, as a picture of their own when it is not
   * (`flat-arc-layer.ts`). A postcard strokes them at its own size.
   */
  paintArcs(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean, moving: boolean): void {
    const curves = this.map.curves;
    if (capture) {
      if (curves.length > 0 && !this.map.growTiles && !this.map.growNodes) this.strokeAllArcs(ctx, camera, ratio);
      return;
    }
    // While buildings rise the arcs wait, as in the city: an arc to a building that is not there would end in the air.
    if (curves.length === 0 || this.map.growTiles || this.map.growNodes) {
      this.dropArcLayer();
      return;
    }
    const guess = this.arcsMeasured === this.arcVersion ? this.arcsMs : curves.length * this.arcCurveMs;
    this.map.arcLayerOn = arcLayerWanted(this.map.arcLayerOn, guess);
    if (this.map.arcLayerOn && this.paintArcLayer(ctx, camera, ratio, moving)) return;
    this.dropArcLayer();
    // The cost is taken with the pixels set (a read back before and after), at rest and now and then while moving.
    const measure = !moving || this.host.frameCount % 8 === 0;
    if (measure) ctx.getImageData(0, 0, 1, 1);
    const t0 = performance.now();
    this.strokeAllArcs(ctx, camera, ratio);
    if (measure) {
      ctx.getImageData(0, 0, 1, 1);
      this.noteArcCost(performance.now() - t0);
    }
  }

  /** A picture of the arcs is being painted, or will be in this frame: the scale changes. */
  arcsBusy(): boolean {
    return this.map.arcLayerOn && this.map.curves.length > 0 && !this.map.growTiles && !this.map.growNodes && (this.arcBack !== null || performance.now() - this.map.scaledAt < SNAPSHOT_SETTLE_MS);
  }

  private strokeAllArcs(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number): void {
    const { scale, x, z } = camera.pose;
    strokeArcs(ctx, this.map.curves, 0, this.map.curves.length, scale, camera.width / 2 - x * scale, camera.height / 2 - z * scale, this.thinArcWidth(ratio));
  }

  /** The fine arcs among very many are one pixel of the screen wide (`thinRunWidth`). */
  private thinArcWidth(ratio: number): number {
    return this.map.fineArcs > 0 ? thinRunWidth(ratio) : 0;
  }

  private noteArcCost(ms: number): void {
    this.arcsMs = ms;
    this.arcsMeasured = this.arcVersion;
    if (this.map.curves.length > 0) this.arcCurveMs = Math.min(1, Math.max(0.001, ms / this.map.curves.length));
  }

  /**
   * The arcs as a picture: shows the one it has, shifted and scaled to the pose of the camera, and paints the next
   * behind it while that one does not serve the pose (`arcLayerState`), a few milliseconds per frame. New arcs have
   * no picture yet: theirs is shown while it fills. False when the picture cannot be made.
   */
  private paintArcLayer(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, moving: boolean): boolean {
    const { width, height, pose } = camera;
    const serves = (p: ArcPicture | null): boolean => p !== null && p.version === this.arcVersion && p.width === width && p.height === height;
    if (!serves(this.arcFront)) this.arcFront = this.retireArcPicture(this.arcFront);
    if (!serves(this.arcBack)) this.arcBack = this.retireArcPicture(this.arcBack);
    let front = this.arcFront;
    let back = this.arcBack;
    // Where the camera is going: a picture aimed there is the one to show when it arrives.
    const aim = this.host.poseAhead(this.arcPaintMs * ARC_LAYER_LEAD);
    const zooming = aim.scale !== pose.scale || performance.now() - this.map.scaledAt < SNAPSHOT_SETTLE_MS;
    const lasting = (p: ArcPicture): boolean => !p.passing && arcLayerState(p, pose, width, height).fresh;
    if (!back && !(front && (lasting(front) || (zooming && poseEquals(front.pose, aim))))) {
      back = this.arcBack = this.newArcPicture(aim, width, height, ratio, zooming);
      if (!back) return false;
    }
    if (back) {
      this.strokeArcSlice(back, arcSliceMs(moving, this.map.worldFrameMs));
      if (back.next >= this.map.curves.length) {
        // What stroking them on the screen alone would cost, about: arcs run through the picture, so by its length,
        // not its area. A draft says nothing about that.
        if (back.draft === 0) {
          this.noteArcCost(back.ms * Math.sqrt((width * height) / ((width + 2 * back.marginX) * (height + 2 * back.marginY))));
          const fine = this.map.fineArcs;
          if (fine > 0 && back.fineMs > 0) this.arcFineMs = back.fineMs / fine;
          if (fine > 0 && fine < this.map.curves.length && back.ms > back.fineMs) this.arcLeadMs = (back.ms - back.fineMs) / (this.map.curves.length - fine);
        }
        this.arcPaintMs = Math.min(1000, performance.now() - back.started);
        this.retireArcPicture(front);
        front = this.arcFront = back;
        back = this.arcBack = null;
      }
    }
    const shown = front ?? back;
    if (shown) {
      const { a, e, f, sharp } = arcLayerState(shown, pose, width, height);
      const w = shown.canvas.width / shown.ratio;
      const h = shown.canvas.height / shown.ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (sharp && shown.ratio === ratio) {
        // Pixel on pixel: the picture is what stroking at this pose would give.
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(shown.canvas, Math.round(e * ratio) / ratio, Math.round(f * ratio) / ratio, w, h);
        ctx.imageSmoothingEnabled = true;
      } else {
        ctx.imageSmoothingEnabled = smoothScaled((a * ratio) / shown.ratio);
        ctx.drawImage(shown.canvas, e, f, w * a, h * a);
        ctx.imageSmoothingEnabled = true;
      }
    }
    // On with the next picture in the next frame; and a finished one may already be behind the camera. At rest with
    // nothing to paint the canvas kept for the next one is given back.
    if (back || (front && !lasting(front))) this.host.invalidate();
    else if (!moving && this.arcSpare) this.arcSpare = releaseCanvas(this.arcSpare);
    return true;
  }

  /** Strokes the next curves into a picture until the time is used up; the pixels are set after every part. */
  private strokeArcSlice(pic: ArcPicture, budgetMs: number): void {
    const curves = this.map.curves;
    const { ctx } = pic;
    const scale = pic.pose.scale;
    const ox = pic.width / 2 + pic.marginX - pic.pose.x * scale;
    const oy = pic.height / 2 + pic.marginY - pic.pose.z * scale;
    const thin = this.thinArcWidth(pic.ratio);
    ctx.setTransform(pic.ratio, 0, 0, pic.ratio, 0, 0);
    // Among very many arcs the fine ones come first and those drawn in full last, at many times the cost each: a
    // part ends where the kinds change. In a draft every arc is one thin stroke, whatever its kind.
    const fine = this.map.fineArcs;
    const guessLead = fine === 0 ? this.arcCurveMs : pic.draft > 0 ? this.arcFineMs : this.arcLeadMs;
    const t0 = performance.now();
    let now = t0;
    for (let first = true; pic.next < curves.length; first = false) {
      const part = arcSlicePart(pic.next, fine, curves.length, pic.fineMs, pic.ms - pic.fineMs, this.arcFineMs, guessLead);
      const n = arcChunk(part.curveMs, budgetMs - (now - t0), first);
      if (n === 0) break;
      const end = Math.min(part.limit, pic.next + n);
      strokeArcs(ctx, curves, pic.next, end, scale, ox, oy, thin, pic.draft);
      ctx.getImageData(0, 0, 1, 1);
      const then = performance.now();
      if (pic.next < fine) pic.fineMs += then - now;
      pic.ms += then - now;
      pic.next = end;
      now = then;
    }
  }

  /**
   * An empty picture of the arcs for a pose, on the canvas kept for it or a new one. `passing`: the scale is
   * changing, the picture has to be quick (`flat-arc-layer.ts`).
   */
  private newArcPicture(pose: FlatPose, width: number, height: number, ratio: number, passing: boolean): ArcPicture | null {
    const doc = this.map.canvas?.ownerDocument;
    if (!doc) return null;
    const size: ArcLayerSize = arcLayerSize(width, height, ratio, passing ? ARC_LAYER_ZOOM_MARGIN : ARC_LAYER_MARGIN);
    const draft = passing && this.map.fineArcs > 0 ? draftWidth(size.ratio) : 0;
    const canvas = this.arcSpare ?? doc.createElement("canvas");
    this.arcSpare = null;
    // Its pixels are read after every part painted (the clock), so it is kept where reading is quick.
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    if (canvas.width !== size.pixelWidth || canvas.height !== size.pixelHeight) {
      canvas.width = size.pixelWidth;
      canvas.height = size.pixelHeight;
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    return { canvas, ctx, ratio: size.ratio, version: this.arcVersion, next: 0, ms: 0, fineMs: 0, started: performance.now(), passing, draft, pose, width, height, marginX: size.marginX, marginY: size.marginY };
  }

  /** Puts the canvas of a picture no longer shown aside for the next one; a second one gives its memory back. */
  private retireArcPicture(pic: ArcPicture | null): null {
    if (!pic) return null;
    if (this.arcSpare) releaseCanvas(pic.canvas);
    else this.arcSpare = pic.canvas;
    return null;
  }

  dropArcLayer(): void {
    for (const canvas of [this.arcFront?.canvas, this.arcBack?.canvas, this.arcSpare]) if (canvas) releaseCanvas(canvas);
    this.arcFront = null;
    this.arcBack = null;
    this.arcSpare = null;
  }
}
