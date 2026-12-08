/**
 * Pictures of the 3D city (`capture`): the view as it stands, or the whole city as a postcard.
 */

import { NodeKind } from "@codecivitas/core";
import { boxOfNodes, poseForBox, type CameraPose } from "../../framing.js";
import { mapFramePose } from "../../map-view.js";
import type { CaptureRequest, CaptureResult } from "../../types.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreePostcardHost = Pick<
  RendererHost,
  | "applyDetail"
  | "resize"
  | "updateMatrices"
  | "updateView"
>;

/** Pictures of the city. */
export class ThreePostcard {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreePostcardHost,
  ) {}

  capture(request: CaptureRequest): CaptureResult | null {
    const { gl, rig, index, canvas } = this.st;
    if (this.st.state !== "ok" || !gl || !rig || !index || !canvas || this.st.bench) return null;
    const context = gl.getContext();
    const limits = context.getParameter(context.MAX_VIEWPORT_DIMS) as Int32Array | number[] | null;
    const largest = Math.min(gl.capabilities.maxTextureSize, limits?.[0] ?? 4096, limits?.[1] ?? 4096);
    let width = Math.max(16, Math.round(request.width));
    let height = Math.max(16, Math.round(request.height));
    let scaled = false;
    if (width > largest || height > largest) {
      const f = largest / Math.max(width, height);
      width = Math.floor(width * f);
      height = Math.floor(height * f);
      scaled = true;
    }
    const ratio = request.pixelRatio && request.pixelRatio > 0 ? request.pixelRatio : Math.max(1, Math.max(width, height * (16 / 9)) / 1280);
    const pose = rig.pose();
    const keepOut = this.st.keepOut;
    const level = this.st.level;
    const draw = () => {
      const now = performance.now();
      rig.update(1 / 60);
      this.host.updateMatrices();
      this.st.viewDirty = true;
      this.st.labelsStale = true;
      this.st.daylight.update(now, gl);
      this.host.updateView(now, true);
      gl.render(this.st.scene, rig.camera);
    };
    try {
      this.st.keepOut = [];
      if (level !== 5) {
        this.st.level = 5;
        this.host.applyDetail();
      }
      gl.setPixelRatio(1);
      gl.setSize(width, height, false);
      // A card that cannot hold the whole buffer gives a smaller one: the picture is then that size.
      if (context.drawingBufferWidth < width || context.drawingBufferHeight < height) {
        const f = Math.min(context.drawingBufferWidth / width, context.drawingBufferHeight / height);
        width = Math.floor(width * f);
        height = Math.floor(height * f);
        scaled = true;
        gl.setSize(width, height, false);
      }
      this.st.viewport.set(width / ratio, height / ratio);
      rig.resize(width / ratio, height / ratio);
      if (request.view === "city") {
        const p = this.postcardPose(width / height);
        if (p) rig.jump(p.position, p.target);
      }
      draw();
      const out = document.createElement("canvas");
      out.width = width;
      out.height = height;
      out.getContext("2d")?.drawImage(canvas, 0, 0, width, height, 0, 0, width, height);
      return { canvas: out, scaled };
    } finally {
      this.st.keepOut = keepOut;
      if (this.st.level !== level) {
        this.st.level = level;
        this.host.applyDetail();
      }
      if (request.view === "city") rig.jump(...pose);
      this.host.resize();
      draw();
      this.st.dirty = false;
    }
  }

  /**
   * The whole land for a postcard: from the south, where the fronts of the buildings and their doors are, turned a
   * little so the streets run into the picture, and raised enough to look over the tall buildings. From above (the
   * map) the land as the map frames it.
   */
  private postcardPose(aspect: number): CameraPose | null {
    const { rig, index } = this.st;
    if (!rig || !index) return null;
    const view = { fovY: rig.camera.fov, aspect, azimuth: rig.map ? rig.azimuth : -0.38, minDistance: rig.minDistance, maxDistance: rig.maxDistance };
    if (rig.map) return mapFramePose(index, [], "land", view);
    // The cities, not the whole land: its free building land and the water around would take half the card.
    const { kind, nodeCount } = index.city;
    const cities: number[] = [];
    for (let i = 1; i < nodeCount; i++) if (kind[i] === NodeKind.City) cities.push(i);
    const box = boxOfNodes(index, cities);
    const south = poseForBox(box, "land", view, 0.92, undefined, 0.9);
    // A land much longer than wide on a wide card (or the other way round) is seen from the side, if the city comes
    // clearly larger that way; from the south the fronts face the camera, so the south wins a close call.
    const side = poseForBox(box, "land", { ...view, azimuth: view.azimuth - Math.PI / 2 }, 0.92, undefined, 0.9);
    return side.distance < south.distance * 0.9 ? side : south;
  }
}
