/**
 * The opened building as a stack of slabs: one instanced draw call, at most `MAX_SLABS` boxes.
 *
 * What the slabs are comes from `Cutaway` (`render/cutaway.ts`); this class writes them into instance attributes
 * and owns the one animation of the layer: the slabs come apart from the top down when a building opens and close
 * again when it is closed. While the layer shows a building, the body of that building is taken out of the
 * building layer (`onBody`), so nothing is drawn twice. When the animation is over, nothing asks for frames.
 */

import {
  BufferAttribute,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector3,
  Vector4,
} from "three";
import type { CityIndex } from "../city-index.js";
import { bodyHeightOf, CUTAWAY_MS, CUTAWAY_STAGGER, type Cutaway } from "../cutaway.js";
import { grownHeight, type GrowthShare } from "../growth.js";
import { BOX_INDEX, boxVertices, type SharedUniforms } from "./buildings.js";
import { DUSK } from "./dusk.js";
import { SITE_COLORS } from "./construction.js";
import { CUTAWAY_FRAGMENT, CUTAWAY_VERTEX } from "./shaders.js";
import { hexToBytes, rgb, THEME, type ThemeColors } from "./theme.js";

export const MAX_SLABS = 256;

const FLAG_MUTED = 1;
const FLAG_HOVER = 2;
const FLAG_MARK = 4;
const FLAG_HATCHED = 8;
const FLAG_CONSTRUCTION = 16;

export class CutawayLayer {
  readonly mesh: Mesh;
  /** Building the layer shows, -1 if none. It stays set while the building closes. */
  node = -1;

  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly slab = new InstancedBufferAttribute(new Float32Array(MAX_SLABS * 4), 4);
  private readonly color = new InstancedBufferAttribute(new Uint8Array(MAX_SLABS * 3), 3, true);
  private readonly lot = new Vector4();
  private readonly base = new Vector3();
  private readonly openness = { value: 0 };
  private readonly seam = { value: 0 };
  /** 1 = opening or open, 0 = closing or closed. */
  private target = 0;
  private last = -1;
  /** The share of its height every building has while a build-up runs (`setGrowth`); null: everything stands. */
  private share: GrowthShare | null = null;
  /** Bottom and top of every slab as written, for a building that stands. */
  private full: number[] = [];

  constructor(
    private readonly index: CityIndex,
    shared: SharedUniforms,
    colors: ThemeColors,
    /** The body of this building is to be hidden (node index), or shown again (-1). */
    private readonly onBody: (node: number) => void,
  ) {
    const box = boxVertices(() => 0);
    this.geometry.setIndex(new BufferAttribute(new Uint16Array(BOX_INDEX), 1));
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array(box.position), 3));
    this.slab.setUsage(DynamicDrawUsage);
    this.color.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("iSlab", this.slab);
    this.geometry.setAttribute("iColor", this.color);
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({
      vertexShader: CUTAWAY_VERTEX,
      fragmentShader: CUTAWAY_FRAGMENT,
      uniforms: {
        ...shared,
        uLot: { value: this.lot },
        uOpen: this.openness,
        uSeam: this.seam,
        uStagger: { value: CUTAWAY_STAGGER },
        uBase: { value: this.base },
        uMutedDay: colors.of("floorMuted"),
        uMutedDusk: colors.dusk(DUSK.floorMuted),
        uMark: { value: rgb(THEME.floorMark) },
        uScaffoldTube: { value: rgb(SITE_COLORS.tube) },
        uScaffoldDusk: colors.dusk(SITE_COLORS.tubeDusk),
        uLightDir: { value: new Vector3(...THEME.lightDirection).normalize() },
      },
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  /** True while slabs are on screen (open, opening or closing). */
  get showing(): boolean {
    return this.node >= 0;
  }

  /**
   * Shows the building as slabs, or closes it with null. `baseColor` is the colour the building has as a body;
   * the slabs start from it. Without `animate` the change is a cut.
   */
  set(cut: Cutaway | null, baseColor: string, animate: boolean): void {
    if (!cut || cut.slabs.length === 0) {
      this.target = 0;
      if (!animate || this.node < 0) this.finish();
      return;
    }
    const { city } = this.index;
    if (cut.node !== this.node) {
      // Another building: the one shown before closes at once, there is only one stack.
      this.node = cut.node;
      this.openness.value = 0;
      this.last = -1;
      this.onBody(cut.node);
    }
    const o = cut.node * 4;
    this.lot.set(city.lot[o]! + city.lot[o + 2]! / 2, city.lot[o + 1]! + city.lot[o + 3]! / 2, city.lot[o + 2]!, city.lot[o + 3]!);
    const [r, g, b] = hexToBytes(baseColor);
    this.base.set(r / 255, g / 255, b / 255);
    this.seam.value = cut.seam;

    const count = Math.min(MAX_SLABS, cut.slabs.length);
    const slab = this.slab.array as Float32Array;
    const color = this.color.array as Uint8Array;
    this.full = [];
    for (let k = 0; k < count; k++) {
      const s = cut.slabs[k]!;
      this.full.push(s.bottom, s.top);
      const flags = (s.muted ? FLAG_MUTED : 0) | (k === cut.hover ? FLAG_HOVER : 0) | (k === cut.mark ? FLAG_MARK : 0) | (s.hatched ? FLAG_HATCHED : 0) | (s.construction ? FLAG_CONSTRUCTION : 0);
      slab.set([s.bottom, s.top, flags, count > 1 ? k / (count - 1) : 0], k * 4);
      color.set(hexToBytes(s.color), k * 3);
    }
    this.geometry.instanceCount = count;
    this.writeGrowth();
    for (const a of [this.slab, this.color]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, count * a.itemSize);
      a.needsUpdate = true;
    }
    this.mesh.visible = true;
    this.target = 1;
    if (!animate) this.openness.value = 1;
  }

  /**
   * A build-up runs (`share`: the share of its height every building has now) or is over (null): the slabs of an
   * opened building end where its walls end at the moment, under the roof that rises with it. Called with every frame
   * of a build-up; uploads only if a height changed.
   */
  setGrowth(share: GrowthShare | null): void {
    this.share = share;
    if (!this.writeGrowth()) return;
    this.slab.clearUpdateRanges();
    this.slab.addUpdateRange(0, this.geometry.instanceCount * 4);
    this.slab.needsUpdate = true;
  }

  /** Bottom and top of the slabs from the build-up; true if one changed. */
  private writeGrowth(): boolean {
    if (this.node < 0) return false;
    const slab = this.slab.array as Float32Array;
    const s = this.share ? this.share(this.node) : 1;
    const body = bodyHeightOf(this.index.city, this.node);
    let changed = false;
    for (let k = 0; k < this.geometry.instanceCount; k++) {
      for (let e = 0; e < 2; e++) {
        const full = Math.fround(this.full[k * 2 + e]!);
        const y = s < 1 ? Math.fround(grownHeight(full, body, s)) : full;
        if (slab[k * 4 + e] === y) continue;
        slab[k * 4 + e] = y;
        changed = true;
      }
    }
    return changed;
  }

  /** Advances opening and closing. Returns true while it runs, so the renderer keeps drawing only that long. */
  update(now: number): boolean {
    if (this.node < 0 || this.openness.value === this.target) {
      this.last = -1;
      return false;
    }
    // The first frame of a change counts as one ordinary frame.
    const dt = this.last < 0 ? 16 : Math.min(100, Math.max(0, now - this.last));
    this.last = now;
    const step = dt / CUTAWAY_MS;
    this.openness.value = this.target > 0 ? Math.min(1, this.openness.value + step) : Math.max(0, this.openness.value - step);
    if (this.openness.value === this.target) {
      this.last = -1;
      if (this.target === 0) this.finish();
      return false;
    }
    return true;
  }

  /** Closed: the building is a body again. */
  private finish(): void {
    this.openness.value = 0;
    this.target = 0;
    this.last = -1;
    this.mesh.visible = false;
    this.geometry.instanceCount = 0;
    if (this.node >= 0) {
      this.node = -1;
      this.onBody(-1);
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
