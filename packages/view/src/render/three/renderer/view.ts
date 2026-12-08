/**
 * What follows the camera of the 3D city: fog and clip planes, the level of detail of every tile, what the layers show
 * at this distance, the labels, and the outline of a building that stands between the eye and the opened one.
 */

import { BoxGeometry, EdgesGeometry, LineDashedMaterial, LineSegments } from "three";
import { pixelsPerMetre, selectLod } from "../../lod.js";
import { frustumPlanes, invert, unprojectRay, type Vec3 } from "../../math.js";
import { OCCLUDER_REACH, outlineOccluder, viewportCoverage } from "../../occlusion.js";
import { placeOnce } from "../still-scene.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

const LABEL_INTERVAL_MS = 90;

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeViewHost = Pick<
  RendererHost,
  | "applyFacades"
  | "lodPixels"
  | "openedNode"
  | "pickHit"
>;

/** What follows the camera. */
export class ThreeView {
  private occluderOutline: LineSegments | null = null;
  private lastLabels = 0;

  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeViewHost,
  ) {}

  /** Camera-dependent work: clip planes, level of detail, labels. */
  updateView(now: number, still: boolean): void {
    const { rig, index, canvas } = this.st;
    if (!rig || !index || !canvas) return;
    const camera = rig.camera;
    if (this.st.viewDirty) {
      const near = Math.min(25, Math.max(0.1, rig.controls.distance * 0.02));
      const far = Math.max(2000, rig.maxDistance * 3);
      if (Math.abs(near - camera.near) > camera.near * 0.05 || far !== camera.far) rig.setClip(near, far);
      this.updateMatrices();
      // On the map sizes on screen do not shrink with the distance; `sizeEye` accounts for that.
      const eye = this.st.sizeEye;
      const scale = rig.sizeEye(eye);
      this.st.lodCounts = selectLod(
        index,
        { planes: this.st.planes, eye, pixelsPerMetre: pixelsPerMetre(this.st.viewport.y || 1, camera.fov) * scale, lodPixels: this.host.lodPixels },
        this.st.lod,
        this.st.lodDetail,
        this.st.buildings?.forceNear,
        this.st.lodSize,
      );
      this.st.buildings?.applyLod(this.st.lod, this.st.lodSize);
      this.updateOccluder();
      // The sky only where it can be seen: looking down, the whole view is ground.
      if (this.st.sky) this.st.sky.mesh.visible = !rig.map && Math.asin(Math.max(-1, Math.min(1, camera.matrixWorld.elements[9]! * -1))) * -1 + (camera.fov * Math.PI) / 360 > -0.02;
      this.st.life?.applyView({ planes: this.st.planes, eye, pixelsPerMetre: pixelsPerMetre(this.st.viewport.y || 1, camera.fov) * scale });
      this.st.furniture?.applyView({ planes: this.st.planes, eye, pixelsPerMetre: pixelsPerMetre(this.st.viewport.y || 1, camera.fov) * scale });
      this.st.street?.applyView({ planes: this.st.planes, eye, pixelsPerMetre: pixelsPerMetre(this.st.viewport.y || 1, camera.fov) * scale });
      this.st.airport?.applyView(this.st.planes);
      this.st.landLayer?.applyView(this.st.planes);
      this.st.special?.applyView(this.st.planes);
      // Summarised districts open from close by; their buildings then show their facades.
      if (this.st.siteLayer?.applyView({ planes: this.st.planes, eye, pixelsPerMetre: pixelsPerMetre(this.st.viewport.y || 1, camera.fov) * scale })) this.host.applyFacades();
      this.st.viewDirty = false;
      this.st.labelsStale = true;
    }
    // Labels follow the camera on the GPU; choosing them anew is throttled while moving.
    if (this.st.labelsStale && this.st.labels && (still || now - this.lastLabels >= LABEL_INTERVAL_MS)) {
      const eye: Vec3 = [0, 0, 0];
      const scale = rig.sizeEye(eye);
      this.st.labels.layout(
        {
          viewProjection: this.st.viewProjection.elements,
          eye,
          width: this.st.viewport.x,
          height: this.st.viewport.y,
          pixelsPerMetre: pixelsPerMetre(this.st.viewport.y || 1, camera.fov) * scale,
          blocked: this.st.keepOut,
        },
        this.st.drawnStates,
        // Signs: where single buildings are drawn, and not for roofs hidden behind others. From above nothing hides.
        // At dusk a lens asks a question and names what answers it; signs on everything else would talk over it.
        this.st.daylight.asking ? null : { lod: this.st.lod, occlusionEye: rig.map ? null : [camera.position.x, camera.position.y, camera.position.z] },
        // The names of the selection and of a lens over roofs hidden behind a taller building: lifted.
        rig.map ? null : { eye: [camera.position.x, camera.position.y, camera.position.z], lod: this.st.lod },
      );
      this.lastLabels = now;
      this.st.labelsStale = false;
    }
  }

  updateMatrices(): void {
    const camera = this.st.rig?.camera;
    if (!camera) return;
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this.st.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustumPlanes(this.st.viewProjection.elements, this.st.planes);
    invert(this.st.viewProjection.elements, this.st.inverse);
  }

  private updateOccluder(): void {
    const { index, rig } = this.st;
    if (!index || !rig) return;
    const city = index.city;
    const candidate = rig.flatness === 0 && !rig.map && city.stage === "full" && rig.camera.position.y <= city.bounds.maxHeight + OCCLUDER_REACH
      ? this.host.pickHit(unprojectRay(this.st.inverse, 0, 0), false) : null;
    let next = -1;
    if (candidate?.surface === "building" && candidate.t <= OCCLUDER_REACH && candidate.node !== this.host.openedNode) {
      const lot = city.lot.subarray(candidate.node * 4, candidate.node * 4 + 4);
      const coverage = viewportCoverage(this.st.inverse, lot, city.height[candidate.node]!);
      if (outlineOccluder(candidate.t, coverage, candidate.node === this.st.occluder)) next = candidate.node;
    }
    if (next === this.st.occluder) return;
    this.st.occluder = next;
    this.st.buildings?.setOccluder(next, this.st.drawnStates);
    this.st.street?.setOccluder(next);
    this.clearOccluderOutline();
    if (next < 0) return;
    const i = next * 4;
    const x = city.lot[i]!, z = city.lot[i + 1]!, w = city.lot[i + 2]!, d = city.lot[i + 3]!;
    const height = city.height[next]!;
    const box = new BoxGeometry(w, height, d);
    const geometry = new EdgesGeometry(box);
    box.dispose();
    const material = new LineDashedMaterial({ color: 0xf6ad53, dashSize: 0.65, gapSize: 0.4, depthWrite: false });
    const line = new LineSegments(geometry, material);
    line.position.set(x + w / 2, height / 2, z + d / 2);
    line.computeLineDistances();
    this.st.scene.add(line);
    placeOnce(line);
    this.occluderOutline = line;
  }

  clearOccluderOutline(): void {
    const line = this.occluderOutline;
    if (!line) return;
    line.removeFromParent();
    line.geometry.dispose();
    (line.material as LineDashedMaterial).dispose();
    this.occluderOutline = null;
  }
}
