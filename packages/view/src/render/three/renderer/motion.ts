/**
 * The motion of the camera of the 3D city: framing nodes in what the window leaves free, flights and the cross-fade
 * that stands in for them where motion is reduced, the map from above, the view at street level, turning, driving.
 */

import { NodeKind } from "@codecivitas/core";
import {
  boxOfNodes,
  fitsFree,
  floorsPose,
  frameInsets,
  framePose,
  freeArea,
  panToFree,
  screenRectOfBox,
  shareInFree,
  type CameraPose,
  type CoverRect,
  type FreeArea,
} from "../../framing.js";
import { groundOutline, type GroundView } from "../../ground-view.js";
import { reducedMotion } from "../../motion-pref.js";
import { mapFramePose } from "../../map-view.js";
import { unprojectRay } from "../../math.js";
import type { DriveInput, FrameRequest, OrbitEnd } from "../../types.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** A view that changes at once where motion is reduced: the picture of before fades out over this time. */
export const CROSS_FADE_MS = 320;

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeMotionHost = Pick<
  RendererHost,
  | "applyCutaway"
  | "canAnimate"
  | "frameCount"
  | "invalidate"
  | "updateMatrices"
  | "updateWorld"
>;

/** The motion of the camera. */
export class ThreeMotion {
  /** What the window lays over the canvas, asked for at each framing. */
  private frameCover: (() => readonly CoverRect[]) | null = null;
  /** The picture of the view before a cross-fade, over the canvas while it fades out. */
  private fadeLayer: HTMLCanvasElement | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeMotionHost,
  ) {}

  setFrameCover(cover: (() => readonly CoverRect[]) | null): void {
    this.frameCover = cover;
  }

  framedShare(nodes: readonly number[]): number {
    const { rig, index, canvas } = this.st;
    if (!rig || !index || !canvas || nodes.length === 0 || canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return 0;
    this.host.updateMatrices();
    return shareInFree(screenRectOfBox(boxOfNodes(index, nodes), this.st.viewProjection.elements), this.freeNow());
  }

  glideIntoFree(nodes: readonly number[]): Promise<void> {
    const { rig, index } = this.st;
    if (!rig || !index) return Promise.reject(new Error("glideIntoFree: the renderer is not mounted or has no city"));
    const valid = nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    if (valid.length === 0) return Promise.resolve();
    this.host.updateMatrices();
    const box = boxOfNodes(index, valid);
    const free = this.freeNow();
    const rect = screenRectOfBox(box, this.st.viewProjection.elements);
    const fx = free ? (free.x0 + free.x1) / 2 : 0;
    const fy = free ? (free.y0 + free.y1) / 2 : 0;
    const shift = rect && fitsFree(rect, free) ? panToFree(unprojectRay(this.st.inverse, fx, fy), [(box.minX + box.maxX) / 2, box.height / 2, (box.minZ + box.maxZ) / 2]) : null;
    // Larger than the free part, or seen edge on: framed anew, as a flight to it would.
    if (!shift) return this.frame({ nodes: valid, transition: "fly" });
    const [eye, target] = rig.pose();
    const pose: CameraPose = {
      target: [target[0] + shift[0], 0, target[2] + shift[1]],
      position: [eye[0] + shift[0], eye[1], eye[2] + shift[1]],
      distance: Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]),
      polar: 0,
      azimuth: rig.azimuth,
    };
    return rig.fly(pose, this.host.canAnimate());
  }

  get flying(): boolean {
    return this.st.rig?.flying ?? false;
  }

  /** The part of the canvas the panels leave free, for a framing now; undefined when all of it is free. */
  private freeNow(): FreeArea | undefined {
    const canvas = this.st.canvas;
    if (!this.frameCover || !canvas) return undefined;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    return freeArea(frameInsets(width, height, this.frameCover()), width, height);
  }

  frame(request: FrameRequest): Promise<void> {
    const { rig, index } = this.st;
    if (!rig || !index) return Promise.reject(new Error("frame: the renderer is not mounted or has no city"));
    const nodes = request.nodes.filter((i) => Number.isInteger(i) && i >= 0 && i < index.city.nodeCount);
    const animate = request.transition === "fly" && this.host.canAnimate();
    // Where motion is reduced a flight becomes a short cross-fade: the place changes, nothing flies or turns.
    if (request.transition === "fade" || (request.transition === "fly" && reducedMotion())) this.crossFade();
    const seconds = request.durationMs === undefined ? undefined : request.durationMs / 1000;
    const longest = request.durationMaxMs === undefined ? undefined : request.durationMaxMs / 1000;
    let arrived: Promise<void>;
    if (request.keepView && !rig.map && nodes.length > 0) {
      const box = boxOfNodes(index, nodes);
      arrived = rig.flyKeepingView((box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2, animate, seconds);
    } else {
      arrived = rig.fly(this.poseFor(nodes, request.distance)!, animate, seconds, false, longest);
    }
    return arrived;
  }

  /**
   * Lays the picture as it stands over the canvas and lets it fade out, for a view that changes at once. The copy is
   * taken from a frame drawn in this very task, while the drawing buffer still holds it. Nothing where no frame can
   * show it: a hidden page, a lost context, a benchmark, a canvas out of sight.
   */
  private crossFade(): void {
    const { canvas, gl, rig } = this.st;
    if (!canvas || !gl || !rig || this.st.state !== "ok" || this.st.bench || document.hidden || !this.st.onScreen || this.host.frameCount === 0) return;
    const parent = canvas.parentElement;
    if (!parent || canvas.width === 0 || canvas.height === 0) return;
    this.endCrossFade();
    const layer = canvas.ownerDocument.createElement("canvas");
    layer.width = canvas.width;
    layer.height = canvas.height;
    const ctx = layer.getContext("2d");
    if (!ctx) return;
    gl.render(this.st.scene, rig.camera);
    ctx.drawImage(canvas, 0, 0);
    // The canvas shows its last frame again with the next one; until then the copy covers it.
    this.st.dirty = true;
    layer.setAttribute("aria-hidden", "true");
    Object.assign(layer.style, {
      position: "absolute",
      left: `${canvas.offsetLeft}px`,
      top: `${canvas.offsetTop}px`,
      width: `${canvas.clientWidth}px`,
      height: `${canvas.clientHeight}px`,
      pointerEvents: "none",
      opacity: "1",
      transition: `opacity ${CROSS_FADE_MS}ms ease-in-out`,
    });
    canvas.after(layer);
    this.fadeLayer = layer;
    // Two frames: the first paints the copy, the second starts its way out over the new view.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (this.fadeLayer === layer) layer.style.opacity = "0";
    }));
    this.fadeTimer = setTimeout(() => this.endCrossFade(), CROSS_FADE_MS + 120);
  }

  endCrossFade(): void {
    clearTimeout(this.fadeTimer);
    this.fadeLayer?.remove();
    this.fadeLayer = null;
  }

  /** Camera pose that shows the nodes: in the city from the current compass direction, on the map from above. */
  private poseFor(nodes: readonly number[], distance?: FrameRequest["distance"], azimuth?: number): CameraPose | null {
    const { rig, index } = this.st;
    if (!rig || !index) return null;
    const free = this.freeNow();
    const view = { fovY: rig.camera.fov, aspect: rig.camera.aspect, azimuth: azimuth ?? rig.azimuth, minDistance: rig.minDistance, maxDistance: rig.maxDistance, ...(free ? { free } : {}) };
    if (distance === "floors") {
      // An opened building; on the map, where no floors show, simply the building from close by.
      const node = nodes[0];
      if (!rig.map && nodes.length === 1 && node !== undefined && index.city.kind[node] === NodeKind.Building) return floorsPose(index, node, view);
      distance = "close";
    }
    return rig.map ? mapFramePose(index, nodes, distance, view) : framePose(index, nodes, distance, view);
  }

  setMapView(on: boolean, transition: "fly" | "cut" = "fly"): void {
    this.st.mapOn = on;
    if (!this.st.rig || this.st.bench) return;
    const animate = transition === "fly" && this.host.canAnimate();
    this.st.rig.setMap(on, animate);
    // A map shows footprints: the opened building closes for it and opens again on the way back.
    this.host.applyCutaway(animate);
    this.st.viewDirty = true;
    this.host.invalidate();
  }

  groundView(): GroundView | null {
    const { rig, index } = this.st;
    if (!rig || !index) return null;
    this.host.updateMatrices();
    const [w, d] = [index.city.lot[2] ?? 1, index.city.lot[3] ?? 1];
    // Far enough that the outline always ends outside the land, also when the camera stands at its edge.
    return { outline: groundOutline(this.st.inverse, 4 * Math.hypot(w, d) + 200), centre: rig.centre() };
  }

  lookAtGround(x: number, z: number, transition: "fly" | "cut" = "fly"): void {
    if (!this.st.rig || !this.st.index || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.st.rig.lookAtGround(x, z, transition === "fly" && this.host.canAnimate());
  }

  orbit(secondsPerTurn: number | null): Promise<OrbitEnd> {
    return this.st.rig ? this.st.rig.orbit(secondsPerTurn) : Promise.resolve("stopped");
  }

  drive(input: DriveInput | null): void {
    if (!this.st.rig?.drive(input)) return;
    this.host.invalidate();
  }

  setNavigation(fov: number, autoTilt: boolean): void {
    this.st.rig?.setNavigation(fov, autoTilt);
    this.st.viewDirty = true;
    this.host.invalidate();
  }

  holdCamera(hold: boolean): void {
    this.st.cameraHeld = hold;
    this.st.rig?.hold(hold);
  }

  onCameraChange(handler: () => void): () => void {
    this.st.handlers.add(handler);
    return () => this.st.handlers.delete(handler);
  }

  viewAzimuth(): number {
    return this.st.rig?.azimuth ?? 0;
  }

  resetCamera(azimuth = 0): void {
    const { index, rig } = this.st;
    if (!index || !rig) return;
    this.host.updateWorld();
    void rig.fly(this.poseFor([], "land", azimuth)!, false);
  }
}
