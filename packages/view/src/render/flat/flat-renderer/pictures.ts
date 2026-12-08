/**
 * What a frame of the 2D map paints, and the pictures that keep it quick: ground and buildings are painted in every
 * frame while that is cheap, and in a large city as a picture that the moving map shifts and scales, the next one
 * painted behind it for where the camera is going (`flat-camera.ts`). Also the postcard (`capture`).
 */

import { boxOfNodes } from "../../framing.js";
import type { CaptureRequest, CaptureResult } from "../../types.js";
import {
  coveringAim,
  FlatCamera,
  poseEquals,
  snapshotSize,
  snapshotSpans,
  snapshotTransform,
  snapshotWorn,
  type FlatPose,
  type FlatSnapshot,
} from "../flat-camera.js";
import { outsideColor } from "../flat-paint.js";
import { WORLD_LEAD, WORLD_PAINT_MS, worldSliceMs } from "../flat-slice.js";
import { releaseCanvas, smoothScaled, SNAPSHOT_SETTLE_MS, WORLD_DONE, type WorldPass } from "./common.js";
import type { FlatHost } from "./host.js";
import type { MapState } from "./state.js";

/**
 * Ground and buildings that take longer than this to paint (milliseconds, with the pixels set) are painted into a
 * picture that the moving map shifts and scales (`FlatSnapshot`); below, every frame paints them anew. A large city at
 * its overview takes 30 to 80 ms without a graphics card, a quarter of it 5 to 10. A frame has 16 ms, and names, frames
 * and arcs want their share of it.
 */
const SNAPSHOT_FROM_MS = 9;

/** Back to painting every frame below this cost, so the map does not flip between the two at the threshold. */
const SNAPSHOT_UNTIL_MS = 5.5;

interface Snapshot extends FlatSnapshot {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  ratio: number;
  version: number;
}

/** A picture of ground and buildings that is being painted behind the one on screen. */
interface SnapshotPass {
  snap: Snapshot;
  pass: WorldPass;
  /** When its first part was painted (`performance.now()`). */
  started: number;
}

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type FlatPicturesHost = Pick<
  FlatHost,
  | "arcsBusy"
  | "frameCount"
  | "invalidate"
  | "paintOver"
  | "paintWorld"
  | "paintWorldOn"
  | "poseAhead"
  | "reach"
  | "worldPass"
>;

/** A frame's ground and buildings, painted live or as a picture, and the postcard. */
export class FlatPictures {
  /** Ground and buildings as a picture, while they cost too much to paint in every frame of a moving map. */
  private snapshot: Snapshot | null = null;
  private snapshotOn = false;
  /** The next picture, painted behind the one on screen, and a canvas for the one after. */
  private snapshotBack: SnapshotPass | null = null;
  private snapshotSpare: HTMLCanvasElement | null = null;
  /** What painting ground and buildings cost the last time, milliseconds with the pixels set. */
  private worldMs = 0;
  /** How long the last picture of ground and buildings took from its first part to its last. */
  private worldPaintMs = WORLD_PAINT_MS;
  private drawnPose: FlatPose | null = null;
  /** When the camera last stood elsewhere than in the frame before (`performance.now()`). */
  private movedAt = -Infinity;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly map: MapState,
    private readonly host: FlatPicturesHost,
  ) {}

  capture(request: CaptureRequest): CaptureResult | null {
    const { index, canvas } = this.map;
    if (this.map.state !== "ok" || !index || !canvas) return null;
    const largest = 8192;
    let width = Math.max(16, Math.round(request.width));
    let height = Math.max(16, Math.round(request.height));
    let scaled = false;
    if (width > largest || height > largest) {
      const f = largest / Math.max(width, height);
      width = Math.floor(width * f);
      height = Math.floor(height * f);
      scaled = true;
    }
    const ratio = request.pixelRatio ?? Math.max(1, width / 1600);
    const out = canvas.ownerDocument.createElement("canvas");
    out.width = width;
    out.height = height;
    const ctx = out.getContext("2d", { alpha: false });
    if (!ctx) return null;
    const camera = new FlatCamera();
    camera.resize(width / ratio, height / ratio);
    camera.setBounds(this.host.reach());
    if (request.view === "city") camera.pose = camera.framing(boxOfNodes(index, [0]), "land");
    else {
      // The field of view on screen at the aspect of the picture: what the window shows stays in it.
      const own = this.map.camera;
      camera.pose = camera.clamp({ x: own.pose.x, z: own.pose.z, scale: own.pose.scale * Math.min(camera.width / own.width, camera.height / own.height) });
    }
    this.paintScene(ctx, camera, ratio, true);
    return { canvas: out, scaled };
  }

  /**
   * Paints the whole map with a camera into a context: the window (`capture` false) or a picture of its own (the
   * postcard: labels ignore what the window keeps clear).
   */
  private paintScene(ctx: CanvasRenderingContext2D, camera: FlatCamera, ratio: number, capture: boolean): void {
    this.host.paintWorld(ctx, camera, ratio, capture);
    this.host.paintOver(ctx, camera, ratio, capture, false);
  }

  /**
   * A frame of the window. Ground and buildings are painted in every frame while that is quick; in a large city they
   * are a picture, which the moving map shifts and scales. Before the picture is worn the next one is painted behind
   * it, a few milliseconds per frame, for the pose the camera is going to; at rest the picture is painted at the pose.
   */
  paintFrame(ctx: CanvasRenderingContext2D): void {
    const camera = this.map.camera;
    const pose = camera.pose;
    const { width, height } = camera;
    const moved = !this.drawnPose || !poseEquals(this.drawnPose, pose);
    const now = performance.now();
    if (moved) this.movedAt = now;
    if (this.drawnPose && this.drawnPose.scale !== pose.scale) this.map.scaledAt = now;
    this.drawnPose = pose;
    // The map rests when it has not moved for a moment. A frame without a move in between is no rest yet: a pointer
    // that pauses in a drag, or a frame that only paints on at a picture.
    const resting = now - this.movedAt >= SNAPSHOT_SETTLE_MS;
    if (this.snapshotOn && this.worldMs < SNAPSHOT_UNTIL_MS) this.snapshotOn = false;
    else if (!this.snapshotOn && this.worldMs > SNAPSHOT_FROM_MS) this.snapshotOn = true;
    const same = (s: Snapshot | null | undefined): s is Snapshot => !!s && s.version === this.map.worldVersion && s.ratio === this.map.ratio && s.width === width && s.height === height;
    if (this.snapshotBack && !same(this.snapshotBack.snap)) this.dropSnapshotBack();
    if (!this.snapshotOn || this.map.growTiles || this.map.growNodes || !this.map.index) {
      // The cost is taken with the pixels set (one read back), at rest and now and then while moving; often while
      // the scale changes, which changes the cost.
      const scaling = now - this.map.scaledAt < SNAPSHOT_SETTLE_MS;
      const measure = !moved || this.host.frameCount % (scaling ? 2 : 8) === 0;
      const t0 = performance.now();
      this.host.paintWorld(ctx, camera, this.map.ratio, false);
      if (measure) {
        ctx.getImageData(0, 0, 1, 1);
        this.worldMs = performance.now() - t0;
      }
      this.map.worldFrameMs = this.worldMs;
      if (resting || this.map.growTiles || this.map.growNodes || !this.map.index) this.dropSnapshot();
      else this.paintSnapshotAhead(pose, same);
      this.host.paintOver(ctx, camera, this.map.ratio, false, !resting);
      if (this.snapshotBack) this.host.invalidate();
      return;
    }
    let snap = this.snapshot;
    const t0 = performance.now();
    const ahead = this.snapshotBack;
    if (!same(snap) && ahead && snapshotSpans(ahead.snap, pose, width, height)) {
      // The picture painted ahead while zooming out is needed before it is finished: the rest of it at once.
      this.host.paintWorldOn(ahead.pass, Infinity);
      ahead.snap.ctx.getImageData(0, 0, 1, 1);
      ahead.pass.ms += performance.now() - t0;
      snap = this.finishSnapshot(ahead);
    } else if (!same(snap)) {
      // Another city, other colours or another screen: the picture it has shows none of it, so this one is painted at
      // once.
      this.dropSnapshotBack();
      snap = this.paintSnapshot();
    } else {
      let back = this.snapshotBack;
      if (!back && (snapshotWorn(snap, pose, width, height) || (resting && !poseEquals(snap.pose, pose)))) {
        // Aimed at where the camera is going, as far as the picture still covers the screen until it gets there.
        const aim = coveringAim(pose, this.host.poseAhead(this.worldPaintMs * WORLD_LEAD), width, height, snap.marginX, snap.marginY);
        if (!poseEquals(aim, snap.pose)) back = this.snapshotBack = this.startSnapshot(aim);
      }
      if (back) {
        this.host.paintWorldOn(back.pass, worldSliceMs(!resting, 0, this.host.arcsBusy()));
        if (back.pass.stage === WORLD_DONE) snap = this.finishSnapshot(back);
      }
    }
    this.map.worldFrameMs = performance.now() - t0;
    if (moved) this.settleSoon();
    ctx.setTransform(this.map.ratio, 0, 0, this.map.ratio, 0, 0);
    if (!snap) return;
    const { a, e, f } = snapshotTransform(snap, pose, width, height);
    if (a !== 1 || e !== Math.round(e) || f !== Math.round(f)) {
      ctx.fillStyle = outsideColor(this.map.light);
      ctx.fillRect(0, 0, width, height);
    }
    ctx.imageSmoothingEnabled = smoothScaled(a);
    ctx.drawImage(snap.canvas, e, f, (snap.canvas.width / snap.ratio) * a, (snap.canvas.height / snap.ratio) * a);
    ctx.imageSmoothingEnabled = true;
    this.host.paintOver(ctx, camera, this.map.ratio, false, !resting);
    // On with the next picture in the next frame. At rest with nothing to paint the canvas kept for it is given back.
    if (this.snapshotBack) this.host.invalidate();
    else if (resting && this.snapshotSpare) this.snapshotSpare = releaseCanvas(this.snapshotSpare);
  }

  /**
   * While ground and buildings are painted in every frame: zooming out, that gets slower with every step, and the
   * map would stutter until it changes to the picture, and once more for painting it. So the picture for where the
   * camera is going is painted ahead, a few milliseconds per frame, from the cost at which the map would not change
   * back; it is there when the map changes over.
   */
  private paintSnapshotAhead(pose: FlatPose, same: (s: Snapshot | null | undefined) => s is Snapshot): void {
    const { width, height } = this.map.camera;
    let back = this.snapshotBack;
    if (!back) {
      const lead = this.host.poseAhead(this.worldPaintMs * WORLD_LEAD);
      if (!(this.worldMs > SNAPSHOT_UNTIL_MS && lead.scale < pose.scale)) return;
      const { marginX, marginY } = snapshotSize(width, height, this.map.ratio);
      const aim = coveringAim(pose, lead, width, height, marginX, marginY);
      // One that serves where the camera is going is there already.
      if (same(this.snapshot) && !snapshotWorn(this.snapshot, aim, width, height)) return;
      back = this.snapshotBack = this.startSnapshot(aim);
      if (!back) return;
    }
    const t0 = performance.now();
    this.host.paintWorldOn(back.pass, worldSliceMs(true, this.worldMs, this.host.arcsBusy()));
    this.map.worldFrameMs += performance.now() - t0;
    if (back.pass.stage === WORLD_DONE) this.finishSnapshot(back);
  }

  /** An empty picture of ground and buildings for a pose, with a margin around the screen, and the pass that paints it. */
  private startSnapshot(pose: FlatPose): SnapshotPass | null {
    const doc = this.map.canvas?.ownerDocument;
    if (!doc) return null;
    const { width, height } = this.map.camera;
    const ratio = this.map.ratio;
    const { marginX, marginY, pixelWidth, pixelHeight } = snapshotSize(width, height, ratio);
    const canvas = this.snapshotSpare ?? doc.createElement("canvas");
    this.snapshotSpare = null;
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return null;
    const camera = new FlatCamera();
    camera.resize(width + 2 * marginX, height + 2 * marginY);
    camera.pose = pose;
    const snap: Snapshot = { canvas, ctx, ratio, version: this.map.worldVersion, pose, width, height, marginX, marginY };
    return { snap, pass: this.host.worldPass(ctx, camera, ratio, false, new Uint8Array(this.map.index?.tileCount ?? 0)), started: performance.now() };
  }

  /** The finished picture takes the place of the one on screen. */
  private finishSnapshot(done: SnapshotPass): Snapshot {
    const { snap, pass } = done;
    const { width, height, marginX, marginY } = snap;
    // What the screen alone would cost, about: the picture is larger by its margin.
    this.worldMs = (pass.ms * width * height) / ((width + 2 * marginX) * (height + 2 * marginY));
    if (pass.painted > 0 && pass.tilesMs > 0) this.map.worldTileMs = pass.tilesMs / pass.painted;
    this.worldPaintMs = Math.min(1000, performance.now() - done.started);
    if (this.snapshot && this.snapshot !== snap) {
      if (this.snapshotSpare) releaseCanvas(this.snapshot.canvas);
      else this.snapshotSpare = this.snapshot.canvas;
    }
    this.snapshot = snap;
    this.snapshotBack = null;
    this.map.visibleTiles = pass.visible;
    return snap;
  }

  /** Paints ground and buildings at the pose of the camera into the picture at once: there is none to show meanwhile. */
  private paintSnapshot(): Snapshot | null {
    if (this.snapshot) {
      if (this.snapshotSpare) releaseCanvas(this.snapshot.canvas);
      else this.snapshotSpare = this.snapshot.canvas;
      this.snapshot = null;
    }
    const start = this.startSnapshot(this.map.camera.pose);
    if (!start) return null;
    const t0 = performance.now();
    this.host.paintWorldOn(start.pass, Infinity);
    start.snap.ctx.getImageData(0, 0, 1, 1);
    start.pass.ms = performance.now() - t0;
    return this.finishSnapshot(start);
  }

  private settleSoon(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      this.host.invalidate();
    }, SNAPSHOT_SETTLE_MS);
  }

  private dropSnapshotBack(): void {
    const back = this.snapshotBack;
    if (!back) return;
    this.snapshotBack = null;
    if (this.snapshotSpare) releaseCanvas(back.snap.canvas);
    else this.snapshotSpare = back.snap.canvas;
  }

  dropSnapshot(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = null;
    for (const canvas of [this.snapshot?.canvas, this.snapshotBack?.snap.canvas, this.snapshotSpare]) if (canvas) releaseCanvas(canvas);
    this.snapshot = null;
    this.snapshotBack = null;
    this.snapshotSpare = null;
  }
}
