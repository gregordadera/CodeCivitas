/**
 * Park furniture: swings, slides, hoops, benches, fountains, huts, goals, the pavilion, rose arches,
 * poplars and planters. Where they stand is decided by `render/park-furniture.ts` (pure logic), what they look like
 * by `render/park-models.ts`. This class draws them:
 *
 * - **One draw call per near cell.** All models lie in one float texture; every instance draws as many vertices as
 *   the largest model and its vertex shader reads those of its own model (`park-shaders.ts`). So a cell draws any
 *   mix of furniture at once, and an instance costs 8 bytes of place and look.
 * - **Only near.** Furniture is decoration of the kind of a park, whose ground already says it from afar: a cell is
 *   drawn once its furniture is a few pixels high, and from the graphics level 3 on (level 1 without, level 2
 *   the ground alone). It stands still and is never picked.
 * - **Dusk and night** as for the trees: at night it keeps its colour and loses its light, while a lens asks it is a
 *   dark shape; what the lens dims or hides takes its furniture along.
 */

import {
  BufferAttribute,
  DataTexture,
  DoubleSide,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NearestFilter,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";
import type { CityIndex } from "../city-index.js";
import { greensOf } from "../greens.js";
import { boxInFrustum, distanceToBox } from "../math.js";
import { scatterFurniture } from "../park-furniture.js";
import { FURNITURE_COUNT, FURNITURE_PARTS, PART_ORDER } from "../park-layout.js";
import { furnitureModels } from "../park-models.js";
import type { Scatter } from "../scatter.js";
import { treeGreens } from "../special-places.js";
import { TOWN_DUSK } from "../town-colors.js";
import { NodeState } from "../types.js";
import type { SharedUniforms } from "./buildings.js";
import type { LifeView } from "./life.js";
import { furnitureVertex } from "./park-shaders.js";
import { rgb, THEME, type ThemeColors } from "./theme.js";
import { LIFE_FRAGMENT } from "./town-shaders.js";

/** Height in metres that decides the size of furniture on screen (a swing, a bench and a hut lie around it). */
const FURNITURE_HEIGHT = 2;
/** Size on screen in pixels below which a cell is not drawn, and from which all its pieces are. Times the level's factor. */
export const FURNITURE_MIN_PX = 7;
export const FURNITURE_FULL_PX = 14;
/** Lowest graphics level that draws furniture (decoration as instances from level 3). */
export const FURNITURE_LEVEL = 3;
/** Vertices per row of the texture of the models; the shader reads it so. */
const ROW = 256;

export class ParkFurnitureLayer {
  readonly group = new Group();
  readonly scatter: Scatter;
  /** Pieces drawn by the last `applyView`. */
  shown = 0;

  private readonly material: ShaderMaterial;
  private readonly texture: DataTexture;
  private readonly meshes: Mesh[] = [];
  private readonly geometries: InstancedBufferGeometry[] = [];
  private readonly states: Uint8Array;
  private readonly stateAttributes: InstancedBufferAttribute[] = [];
  private readonly vertices: BufferAttribute;
  private scale = 1;
  private enabled = true;
  private muted = false;

  constructor(index: CityIndex, shared: SharedUniforms, colors: ThemeColors) {
    const { city } = index;
    // Like the trees, the furniture keeps off a meadow that carries a special place.
    const scatter = (this.scatter = scatterFurniture(city, treeGreens(city, greensOf(city)), index.tileSize));
    const models = furnitureModels();
    const vertexCount = models.data.length / 4;
    const rows = Math.max(1, Math.ceil(vertexCount / ROW));
    const texels = new Float32Array(ROW * rows * 4);
    texels.set(models.data);
    this.texture = new DataTexture(texels, ROW, rows, RGBAFormat, FloatType);
    this.texture.magFilter = NearestFilter;
    this.texture.minFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    const ranges = Array.from({ length: FURNITURE_COUNT }, (_, f) => new Vector2(models.start[f]!, models.count[f]!));
    const parts = [new Vector3(), ...PART_ORDER.map((p) => rgb(FURNITURE_PARTS[p]!))];
    this.material = new ShaderMaterial({
      vertexShader: furnitureVertex(FURNITURE_COUNT, parts.length),
      fragmentShader: LIFE_FRAGMENT,
      uniforms: {
        ...shared,
        uModels: { value: this.texture },
        uRange: { value: ranges },
        uParts: { value: parts },
        uSilhouette: colors.dusk(TOWN_DUSK.tree),
        uLightDir: { value: new Vector3(...THEME.lightDirection).normalize() },
      },
      side: DoubleSide,
    });
    // Every instance draws `maxVertices` vertices; their positions come from the texture, this only sets the count.
    this.vertices = new BufferAttribute(new Float32Array(models.maxVertices * 3), 3);
    this.states = new Uint8Array(scatter.count);
    for (let c = 0; c + 1 < scatter.cellStart.length; c++) {
      const s = scatter.cellStart[c]!;
      const e = scatter.cellStart[c + 1]!;
      const geometry = new InstancedBufferGeometry();
      geometry.setAttribute("position", this.vertices);
      geometry.setAttribute("iPlace", new InstancedBufferAttribute(scatter.place.subarray(s * 4, e * 4), 4));
      geometry.setAttribute("iLook", new InstancedBufferAttribute(scatter.look.subarray(s * 4, e * 4), 4, true));
      const state = new InstancedBufferAttribute(this.states.subarray(s, e), 1);
      geometry.setAttribute("iState", state);
      geometry.instanceCount = e - s;
      const mesh = new Mesh(geometry, this.material);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      this.group.add(mesh);
      this.meshes.push(mesh);
      this.geometries.push(geometry);
      this.stateAttributes.push(state);
    }
  }

  /** Graphics level and its factor for the sizes on screen (`DetailSettings.lifeScale`). */
  setDetail(level: number, scale: number): void {
    this.enabled = level >= FURNITURE_LEVEL;
    this.scale = scale > 0 ? scale : 1;
  }

  /** Chooses per cell whether, and how many of, its pieces are drawn in this view. */
  applyView(view: LifeView): void {
    const { scatter } = this;
    const [ex, ey, ez] = view.eye;
    const min = FURNITURE_MIN_PX * this.scale;
    const full = FURNITURE_FULL_PX * this.scale;
    this.shown = 0;
    for (let c = 0; c < this.meshes.length; c++) {
      const o = c * 4;
      // Room around the box (which holds the middles) for the pieces themselves.
      const minX = scatter.cellBox[o]! - 3;
      const minZ = scatter.cellBox[o + 1]! - 3;
      const maxX = scatter.cellBox[o + 2]! + 3;
      const maxZ = scatter.cellBox[o + 3]! + 3;
      let count = 0;
      if (this.enabled && boxInFrustum(view.planes, minX, minZ, maxX, maxZ, 6)) {
        const d = distanceToBox(ex, ey, ez, minX, minZ, maxX, maxZ, 6);
        const px = d > 1e-6 ? (FURNITURE_HEIGHT * view.pixelsPerMetre) / d : Infinity;
        const total = scatter.cellStart[c + 1]! - scatter.cellStart[c]!;
        if (px >= min) count = Math.min(total, Math.ceil(total * Math.min(1, (px - min) / (full - min) + 0.12)));
      }
      this.meshes[c]!.visible = count > 0;
      this.geometries[c]!.instanceCount = count;
      this.shown += count;
    }
  }

  /** Pieces follow the state of their park's district: what a lens dims or hides takes them along. */
  setStates(states: Uint8Array | null): void {
    let muted = false;
    if (states) for (let i = 0; i < states.length; i++) if (states[i]! & (NodeState.Dimmed | NodeState.Hidden)) { muted = true; break; }
    if (!muted && !this.muted) return;
    this.muted = muted;
    const { owner, cellStart } = this.scatter;
    for (let c = 0; c + 1 < cellStart.length; c++) {
      let changed = false;
      for (let i = cellStart[c]!; i < cellStart[c + 1]!; i++) {
        const s = states ? states[owner[i]!]! & (NodeState.Dimmed | NodeState.Hidden) : 0;
        if (this.states[i] !== s) {
          this.states[i] = s;
          changed = true;
        }
      }
      if (changed) this.stateAttributes[c]!.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
