/**
 * What the streets carry from close by. Where things stand is decided by `render/street-furniture.ts` and
 * `render/street-detail.ts` (pure logic), what they look like by `render/street-models.ts`. This class draws them:
 *
 * - **Marks on the ground**: the stripes of the zebra crossings and, at night, the light under the street lamps. Flat
 *   rectangles in one draw call, painted after the ground and before everything that stands.
 * - **Things** in two sets, the posts (lamp, bench, bin, bicycle stand) and the plants (bush, hedge, flower box): one
 *   draw call per near cell and set, the models read from a texture like the park furniture
 *   (`three/park-furniture.ts`). A piece shrinks away at the end of its reach, so nothing pops.
 *
 * All of it is decoration: it is never picked, the marks need the graphics level 2, the things level 3, and while a
 * lens darkens the city all of it is gone (the lamps are off). What a lens dims or hides takes its things along.
 */

import {
  BufferAttribute,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  type IUniform,
  type Vector4,
} from "three";
import { Flag, NodeKind } from "@codecivitas/core";
import type { CityIndex } from "../city-index.js";
import { greensOf } from "../greens.js";
import { boxInFrustum, distanceToBox } from "../math.js";
import { PAVING_AT, STREET_COLORS, streetCrossings, streetDetailAt } from "../street-detail.js";
import { streetFurniture, type StreetThings } from "../street-furniture.js";
import {
  STREET_PART_ORDER,
  STREET_PARTS,
  STREET_PLANT_COUNT,
  STREET_POST_COUNT,
  streetPlantModels,
  streetPostModels,
  type StreetModels,
} from "../street-models.js";
import { LAND_COLORS } from "../town-colors.js";
import { NodeState } from "../types.js";
import { WayKind, type Way } from "../ways.js";
import type { DetailLevel } from "../detail.js";
import type { SharedUniforms } from "./buildings.js";
import type { LifeView } from "./life.js";
import {
  LAMP_POOL,
  STREET_MARK_FRAGMENT,
  STREET_MARK_VERTEX,
  STREET_THING_FRAGMENT,
  streetThingVertex,
} from "./street-shaders.js";
import { GROUND_DEPTH, GROUND_ORDER } from "./ground-order.js";
import { rgb, THEME, type ThemeColors } from "./theme.js";

/**
 * Size on screen, in pixels per metre, from which the things of a set are drawn (about 0.05 m per pixel).
 * Times the factor of the graphics level. A lamp is tall and stands in a row, so it reaches further.
 */
export const STREET_THINGS_PX = { posts: 14, plants: 17 } as const;
/** Reach of each model as a factor of the reach of its set: in the order of `StreetPost` and `StreetPlant`. */
export const STREET_REACH = { posts: [2.2, 1, 1, 1, 2.2], plants: [1, 1, 1] } as const;
/** Sides of the cells in metres: a little under the reach, so few cells are drawn and few pieces are wasted. */
const CELL = { posts: 96, plants: 64 } as const;
/** Vertices per row of the texture of the models; the shader reads it so. */
const ROW = 256;
/** Highest piece in metres, for the boxes of the cells. */
const TOP = 4.2;

/** One set of things: its models as a texture, and a mesh per cell. */
class ThingCells {
  readonly group = new Group();
  shown = 0;

  private readonly material: ShaderMaterial;
  private readonly texture: DataTexture;
  private readonly meshes: Mesh[] = [];
  private readonly geometries: InstancedBufferGeometry[] = [];
  private readonly states: Uint8Array;
  private readonly stateAttributes: InstancedBufferAttribute[] = [];
  private readonly reach: IUniform<number> = { value: 0 };
  private readonly gone: IUniform<number> = { value: -1 };
  private readonly farthest: number;
  private muted = false;

  constructor(
    private readonly things: StreetThings,
    models: StreetModels,
    modelCount: number,
    far: readonly number[],
    private readonly pixels: number,
    shared: SharedUniforms,
    eye: IUniform<Vector3>,
  ) {
    const rows = Math.max(1, Math.ceil(models.data.length / 4 / ROW));
    const texels = new Float32Array(ROW * rows * 4);
    texels.set(models.data);
    this.texture = new DataTexture(texels, ROW, rows, RGBAFormat, FloatType);
    this.texture.magFilter = NearestFilter;
    this.texture.minFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    const parts = [new Vector3(), ...STREET_PART_ORDER.map((p) => rgb(STREET_PARTS[p]))];
    this.farthest = Math.max(...far);
    this.material = new ShaderMaterial({
      vertexShader: streetThingVertex(modelCount, parts.length),
      fragmentShader: STREET_THING_FRAGMENT,
      uniforms: {
        ...shared,
        uModels: { value: this.texture },
        uRange: { value: Array.from({ length: modelCount }, (_, m) => new Vector2(models.start[m]!, models.count[m]!)) },
        uParts: { value: parts },
        uFar: { value: [...far] },
        uReach: this.reach,
        uGone: this.gone,
        uEye: eye,
        uLampLight: { value: rgb(LAND_COLORS.lamp.day) },
        uLightDir: { value: new Vector3(...THEME.lightDirection).normalize() },
      },
      side: DoubleSide,
    });
    // Every instance draws `maxVertices` vertices; their positions come from the texture, this only sets the count.
    const vertices = new BufferAttribute(new Float32Array(models.maxVertices * 3), 3);
    this.states = new Uint8Array(things.count);
    const owners = Float32Array.from(things.owner);
    for (let c = 0; c + 1 < things.cellStart.length; c++) {
      const s = things.cellStart[c]!;
      const e = things.cellStart[c + 1]!;
      const geometry = new InstancedBufferGeometry();
      geometry.setAttribute("position", vertices);
      geometry.setAttribute("iPlace", new InstancedBufferAttribute(things.place.subarray(s * 4, e * 4), 4));
      geometry.setAttribute("iLook", new InstancedBufferAttribute(things.look.subarray(s * 4, e * 4), 4, true));
      geometry.setAttribute("iLift", new InstancedBufferAttribute(things.lift.subarray(s, e), 1));
      geometry.setAttribute("iOwner", new InstancedBufferAttribute(owners.subarray(s, e), 1));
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
    this.group.visible = false;
  }

  /** Distance in metres up to which a piece of reach 1 is drawn in this view, and that of the piece that reaches furthest. */
  reachOf(view: LifeView, scale: number): [number, number] {
    const reach = view.pixelsPerMetre / (this.pixels * scale);
    return [reach, reach * this.farthest];
  }

  /** Chooses the cells that are drawn in this view. */
  applyView(view: LifeView, enabled: boolean, scale: number): void {
    const { things } = this;
    const [ex, ey, ez] = view.eye;
    const [reach, far] = this.reachOf(view, scale);
    this.reach.value = reach;
    this.shown = 0;
    // From high above nothing is near enough: no cell needs to be looked at.
    if (enabled && ey < far) {
      for (let c = 0; c < this.meshes.length; c++) {
        const o = c * 4;
        // Room around the box (which holds the middles) for the pieces themselves.
        const minX = things.cellBox[o]! - 1.5;
        const minZ = things.cellBox[o + 1]! - 1.5;
        const maxX = things.cellBox[o + 2]! + 1.5;
        const maxZ = things.cellBox[o + 3]! + 1.5;
        const near = boxInFrustum(view.planes, minX, minZ, maxX, maxZ, TOP) && distanceToBox(ex, ey, ez, minX, minZ, maxX, maxZ, TOP) < far;
        this.meshes[c]!.visible = near;
        if (near) this.shown += things.cellStart[c + 1]! - things.cellStart[c]!;
      }
    }
    this.group.visible = this.shown > 0;
  }

  /** The pieces of this node are not drawn (-1: of none). */
  setGone(node: number): void {
    this.gone.value = node;
  }

  setStates(states: Uint8Array | null): void {
    let muted = false;
    if (states) for (let i = 0; i < states.length; i++) if (states[i]! & (NodeState.Dimmed | NodeState.Hidden)) { muted = true; break; }
    if (!muted && !this.muted) return;
    this.muted = muted;
    const { owner, cellStart } = this.things;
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

export class StreetLayer {
  readonly group = new Group();
  /** Zebra crossings and lamps of the package. */
  readonly crossings: number;
  readonly lamps: number;

  private readonly posts: ThingCells;
  private readonly plants: ThingCells;
  private readonly marks: Mesh;
  private readonly markGeometry: InstancedBufferGeometry;
  private readonly markMaterial: ShaderMaterial;
  private readonly markMeta: InstancedBufferAttribute;
  private readonly markOwner: Uint32Array;
  private readonly eye: IUniform<Vector3> = { value: new Vector3() };
  /** The lots of the cities whose plates are filled (min x, min z, max x, max z), and the one next to the eye for the shader of the land. */
  private readonly cityLots: Float32Array;
  private readonly lawnHole: IUniform<Vector4> | undefined;
  private readonly lampReach: IUniform<Vector2> = { value: new Vector2(0, 1) };
  private readonly lampsOn: IUniform<number> = { value: 0 };
  private readonly dusk: IUniform<number>;
  private readonly night: IUniform<number>;
  private ground = true;
  private things = true;
  private scale = 1;
  private muted = false;
  private marksNear = false;

  constructor(index: CityIndex, shared: SharedUniforms, colors: ThemeColors, ways: readonly Way[]) {
    const { city } = index;
    this.dusk = shared["uDusk"] as IUniform<number>;
    this.night = shared["uNight"] as IUniform<number>;
    this.lawnHole = shared["uLawnHole"] as IUniform<Vector4> | undefined;
    const lots: number[] = [];
    for (let i = 1; i < city.nodeCount; i++) {
      // A city that is not analysed is hatched, not filled: the land shows through it.
      if (city.kind[i] !== NodeKind.City || city.flags[i]! & Flag.NotAnalyzed) continue;
      lots.push(city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4]! + city.lot[i * 4 + 2]!, city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]!);
    }
    this.cityLots = new Float32Array(lots);
    const furniture = streetFurniture(city, greensOf(city), CELL.posts, CELL.plants);
    this.posts = new ThingCells(furniture.posts, streetPostModels(), STREET_POST_COUNT, STREET_REACH.posts, STREET_THINGS_PX.posts, shared, this.eye);
    this.plants = new ThingCells(furniture.plants, streetPlantModels(), STREET_PLANT_COUNT, STREET_REACH.plants, STREET_THINGS_PX.plants, shared, this.eye);

    // The marks: first the crossings, then the light of each lamp.
    // A ferry lands at a quay; every other way meets the ring road, and there people cross.
    const crossings = streetCrossings(city, ways.filter((w) => w.kind !== WayKind.Ferry));
    const lamps = furniture.lightOwner.length;
    this.crossings = crossings.length;
    this.lamps = lamps;
    const n = crossings.length + lamps;
    const rect = new Float32Array(n * 4);
    const meta = new Float32Array(n * 4);
    this.markOwner = new Uint32Array(n);
    crossings.forEach((c, k) => {
      rect.set([c.x, c.z, c.w, c.d], k * 4);
      meta[k * 4] = c.acrossZ ? 1 : 0;
      this.markOwner[k] = c.city;
    });
    for (let l = 0; l < lamps; l++) {
      const k = crossings.length + l;
      const r = LAMP_POOL.radius;
      rect.set([furniture.lights[l * 3]! - r, furniture.lights[l * 3 + 1]! - r, 2 * r, 2 * r], k * 4);
      meta[k * 4] = 2;
      this.markOwner[k] = furniture.lightOwner[l]!;
    }
    const geometry = (this.markGeometry = new InstancedBufferGeometry());
    geometry.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]), 3));
    geometry.setIndex([0, 2, 1, 0, 3, 2]);
    geometry.setAttribute("mRect", new InstancedBufferAttribute(rect, 4));
    this.markMeta = new InstancedBufferAttribute(meta, 4);
    geometry.setAttribute("mMeta", this.markMeta);
    geometry.instanceCount = n;
    this.markMaterial = new ShaderMaterial({
      vertexShader: STREET_MARK_VERTEX,
      fragmentShader: STREET_MARK_FRAGMENT,
      uniforms: {
        ...shared,
        uMarking: colors.pair(STREET_COLORS.marking.day, STREET_COLORS.marking.night),
        uPool: { value: rgb(STREET_COLORS.pool.day) },
        uLamps: this.lampsOn,
        uEye: this.eye,
        uLampReach: this.lampReach,
      },
      // Paint on the ground, like the plates: it writes no depth and comes in the order of the layers
      // (`ground-order.ts`). Premultiplied, so a stripe covers the road and the light of a lamp adds to it, in one
      // draw call.
      ...GROUND_DEPTH,
      side: DoubleSide,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    this.marks = new Mesh(geometry, this.markMaterial);
    this.marks.frustumCulled = false;
    this.marks.matrixAutoUpdate = false;
    // After the plates and the green, before the special places.
    this.marks.renderOrder = GROUND_ORDER.marks;
    this.marks.visible = false;
    this.group.add(this.marks, this.posts.group, this.plants.group);
  }

  /** Pieces drawn by the last `applyView` (before their own fade at the end of their reach). */
  get shown(): number {
    return this.posts.shown + this.plants.shown;
  }

  /** Graphics level and its factor for the sizes on screen (`DetailSettings.lifeScale`). */
  setDetail(level: DetailLevel, scale: number): void {
    const { ground, things } = streetDetailAt(level);
    this.ground = ground;
    this.things = things;
    this.scale = scale > 0 ? scale : 1;
    this.lampsOn.value = things ? 1 : 0;
  }

  /** Chooses what is drawn in this view. */
  applyView(view: LifeView): void {
    this.eye.value.set(view.eye[0], view.eye[1], view.eye[2]);
    this.findLawnHole(view.eye[0], view.eye[2]);
    this.posts.applyView(view, this.things, this.scale);
    this.plants.applyView(view, this.things, this.scale);
    // The light under a lamp goes as far as the lamp itself.
    const lamp = this.posts.reachOf(view, this.scale)[0] * STREET_REACH.posts[0];
    this.lampReach.value.set(0.8 * lamp, lamp);
    // From high above neither a stripe nor a pool of light is to be seen: three times the threshold leaves room
    // for a screen of many pixels per CSS pixel.
    const height = view.eye[1];
    const stripes = this.crossings > 0 && height / view.pixelsPerMetre < PAVING_AT * 9;
    const pools = this.things && this.lamps > 0 && height < lamp;
    this.marksNear = this.ground && (stripes || pools);
    this.beforeRender();
  }

  /**
   * The land under a city is never seen, but its shader would still draw the lawn there: tell it the lot of the city
   * next to the eye (the one the eye is in or nearest to), where that would be most of the screen.
   */
  private findLawnHole(x: number, z: number): void {
    const { cityLots, lawnHole } = this;
    if (!lawnHole) return;
    let best = -1;
    let bestDistance = Infinity;
    for (let o = 0; o < cityLots.length; o += 4) {
      const dx = Math.max(cityLots[o]! - x, 0, x - cityLots[o + 2]!);
      const dz = Math.max(cityLots[o + 1]! - z, 0, z - cityLots[o + 3]!);
      const distance = dx * dx + dz * dz;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = o;
      }
    }
    if (best < 0) lawnHole.value.set(0, 0, 0, 0);
    else lawnHole.value.set(cityLots[best]!, cityLots[best + 1]!, cityLots[best + 2]!, cityLots[best + 3]!);
  }

  /** Once per frame: nothing is drawn while a lens has made the city dark, and no pools by day. */
  beforeRender(): void {
    const lit = this.dusk.value < 0.998;
    this.group.visible = lit;
    this.marks.visible = lit && this.marksNear && (this.crossings > 0 || this.night.value > 0.002);
  }

  /** The building the view looks through (it is drawn as an outline) takes its bushes and flower boxes along; -1 ends it. */
  setOccluder(node: number): void {
    this.plants.setGone(node);
  }

  /** Things and marks follow the state of their node: what a lens dims or hides takes them along. */
  setStates(states: Uint8Array | null): void {
    this.posts.setStates(states);
    this.plants.setStates(states);
    let muted = false;
    if (states) for (let i = 0; i < states.length; i++) if (states[i]! & (NodeState.Dimmed | NodeState.Hidden)) { muted = true; break; }
    if (!muted && !this.muted) return;
    this.muted = muted;
    const meta = this.markMeta.array as Float32Array;
    let changed = false;
    for (let k = 0; k < this.markOwner.length; k++) {
      const s = states ? states[this.markOwner[k]!]! & (NodeState.Dimmed | NodeState.Hidden) : 0;
      if (meta[k * 4 + 1] !== s) {
        meta[k * 4 + 1] = s;
        changed = true;
      }
    }
    if (changed) this.markMeta.needsUpdate = true;
  }

  dispose(): void {
    this.posts.dispose();
    this.plants.dispose();
    this.markGeometry.dispose();
    this.markMaterial.dispose();
  }
}
