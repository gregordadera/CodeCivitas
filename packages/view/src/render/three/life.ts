/**
 * Life in the city: trees, people and cars as instances of three small meshes.
 *
 * Where they stand and what they mean is decided by `render/scatter.ts` (pure logic): people by how much other
 * code uses a type, cars by the strength of the main connections between cities, trees on free building land.
 * This class draws them:
 *
 * - **Semantic zoom.** Instances are sorted into grid cells, and each cell is one draw call that only happens
 *   while its figures are large enough on screen. Trees thin out with the distance before they vanish (a cell
 *   draws the first part of its instances, which are in a random but fixed order).
 * - **Moving where it is seen.** People walk along the fronts, cars drive round the ring roads and along the roads
 *   between cities (`render/life-motion.ts`), all in the vertex shader from one clock. The clock runs only while
 *   moving figures are large enough on screen to be seen moving (`moving`, from `applyView`) and the renderer allows
 *   motion; then `update` asks for frames, which the renderer gives at a calm rate. From far away, from above on the
 *   map, at dusk, with reduced motion and at the lowest graphics level the clock stands and nothing is drawn for it;
 *   when it runs again everybody goes on from where they were.
 * - **Standing for good.** On the map from above, with reduced motion and at the lowest graphics level nothing will
 *   move (`setStill`, `lifeStands`): the cars then leave their groups and stand far apart (`Scatter.still`), so
 *   only the queue of a real jam reads as one.
 * - **Dusk.** While a lens darkens the city people and cars are gone and trees are dark shapes, so the data leads.
 * - **Landscape.** The trees of the forests between the cities and the cars on roads and bridges
 *   (`render/land-scene.ts`) are two more kinds of the same instances. The lowest graphics level leaves the trees
 *   of the forests out: a forest is then its ground alone.
 */

import {
  BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  ShaderMaterial,
  Vector3,
  type IUniform,
} from "three";
import { DEFAULT_SCENERY } from "@codecivitas/core";
import type { CityIndex } from "../city-index.js";
import { greensOf } from "../greens.js";
import { treeGreens } from "../special-places.js";
import { CARS_DRAWN_PX, CARS_MOTION_PX, FLOW_COLORS, MOTION_FLOATS, PEOPLE_DRAWN_PX, PEOPLE_MOTION_PX, seenMoving } from "../life-motion.js";
import { boxInFrustum, distanceToBox, type Vec3 } from "../math.js";
import { scatterCars, scatterPeople, scatterTrees, type Scatter } from "../scatter.js";
import { SCENERY_LOOKS, type BeltTrees } from "../scenery.js";
import { CAR_COLORS, TOWN_DUSK } from "../town-colors.js";
import { NodeState } from "../types.js";
import type { SharedUniforms } from "./buildings.js";
import { markMoving } from "./rest-cache.js";
import { rgb, THEME, type ThemeColors } from "./theme.js";
import { LIFE_FRAGMENT, LIFE_VERTEX } from "./town-shaders.js";

/** The clock never jumps by more than this many seconds between two frames, so nobody leaps after a pause. */
const CLOCK_STEP_MAX = 0.1;

export interface Model {
  position: number[];
  /** 0: colour of the instance, 1 and 2: the fixed colours of the layer. */
  part: number[];
  /** Offset of each vertex for the second variant. */
  shape: number[];
  index: number[];
}

export function emptyModel(): Model {
  return { position: [], part: [], shape: [], index: [] };
}

export function vertex(m: Model, x: number, y: number, z: number, part: number, sx = 0, sy = 0, sz = 0): number {
  m.position.push(x, y, z);
  m.part.push(part);
  m.shape.push(sx, sy, sz);
  return m.position.length / 3 - 1;
}

/** Box from (x0, y0, z0) to (x1, y1, z1); `shape` moves the two ends for the second variant: [x0, y0, z0, x1, y1, z1]. */
export function box(m: Model, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, part: number, shape: number[] = [0, 0, 0, 0, 0, 0], bottom = false): void {
  const v: number[] = [];
  for (let i = 0; i < 8; i++) {
    const hx = (i & 1) !== 0;
    const hz = (i & 2) !== 0;
    const hy = (i & 4) !== 0;
    v.push(vertex(m, hx ? x1 : x0, hy ? y1 : y0, hz ? z1 : z0, part, shape[hx ? 3 : 0]!, shape[hy ? 4 : 1]!, shape[hz ? 5 : 2]!));
  }
  const faces = [2, 3, 7, 2, 7, 6, 1, 0, 4, 1, 4, 5, 3, 1, 5, 3, 5, 7, 0, 2, 6, 0, 6, 4, 4, 6, 7, 4, 7, 5];
  if (bottom) faces.push(0, 1, 3, 0, 3, 2);
  for (const f of faces) m.index.push(v[f]!);
}

/** Ring of `n` vertices around the y axis; returns their indices. `to` is the ring of the second variant: [y, radius]. */
export function ring(m: Model, n: number, y: number, radius: number, part: number, to?: [number, number]): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const x = Math.cos(a);
    const z = Math.sin(a);
    out.push(vertex(m, x * radius, y, z * radius, part, to ? x * (to[1] - radius) : 0, to ? to[0] - y : 0, to ? z * (to[1] - radius) : 0));
  }
  return out;
}

/** Triangles between two rings of the same size, and from a ring to a point. Faces look outwards for a ring that grows with y. */
function band(m: Model, lower: number[], upper: number[]): void {
  const n = lower.length;
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    m.index.push(lower[k]!, upper[k]!, upper[k1]!, lower[k]!, upper[k1]!, lower[k1]!);
  }
}

export function fan(m: Model, ringIndices: number[], apex: number, up: boolean): void {
  const n = ringIndices.length;
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    if (up) m.index.push(ringIndices[k]!, apex, ringIndices[k1]!);
    else m.index.push(ringIndices[k1]!, apex, ringIndices[k]!);
  }
}

/** A tree of about 4.3 m: trunk and a crown that is round, or pointed for the second variant. */
function treeModel(): Model {
  const m = emptyModel();
  // Trunk: three sides, no ends; the crown hides its top.
  const foot = ring(m, 3, 0, 0.2, 1);
  const fork = ring(m, 3, 1.5, 0.16, 1);
  band(m, foot, fork);
  const bottom = vertex(m, 0, 1.05, 0, 0, 0, 0.1, 0);
  const lower = ring(m, 4, 1.9, 1.45, 0, [1.55, 1.35]);
  const upper = ring(m, 4, 3.3, 1.25, 0, [2.9, 0.78]);
  const top = vertex(m, 0, 4.3, 0, 0, 0, 1.0, 0);
  fan(m, lower, bottom, false);
  band(m, lower, upper);
  fan(m, upper, top, true);
  return m;
}

/**
 * A tree of a forest: the same trunk, the crown a single pyramid (wider and lower for the first variant). A forest
 * has thousands of them, and nobody looks at one: 14 triangles instead of 22. The scenery gives the two shapes
 * (`BeltTrees`): a pine, an olive tree and a cypress are this pyramid with another ring and another top.
 */
export function forestTreeModel(trees: BeltTrees): Model {
  const m = emptyModel();
  const foot = ring(m, 3, 0, 0.2, 1);
  const fork = ring(m, 3, 1.5, 0.16, 1);
  band(m, foot, fork);
  const [ringY, radius, topY] = trees.wide;
  const [slimY, slimRadius, slimTop] = trees.slim;
  const bottom = vertex(m, 0, trees.bottom, 0, 0, 0, Math.min(0, slimY - 0.3 - trees.bottom), 0);
  const lower = ring(m, 4, ringY, radius, 0, [slimY, slimRadius]);
  const top = vertex(m, 0, topY, 0, 0, 0, slimTop - topY, 0);
  fan(m, lower, bottom, false);
  fan(m, lower, top, true);
  return m;
}

/** A figure of 1.75 m: a body that tapers to the feet, and a head. */
export function personModel(): Model {
  const m = emptyModel();
  const feet = ring(m, 4, 0, 0.17, 0);
  const shoulders = ring(m, 4, 1.3, 0.25, 0);
  const neck = vertex(m, 0, 1.38, 0, 0);
  band(m, feet, shoulders);
  fan(m, shoulders, neck, true);
  const chin = vertex(m, 0, 1.36, 0, 1);
  const face = ring(m, 4, 1.56, 0.19, 1);
  const crown = vertex(m, 0, 1.76, 0, 1);
  fan(m, face, chin, false);
  fan(m, face, crown, true);
  return m;
}

/** A car of 4.2 m, driving towards +z; the second variant is a van. */
function carModel(): Model {
  const m = emptyModel();
  box(m, -0.84, 0, -1.55, 0.84, 0.3, 1.55, 2); // wheels, as a dark base
  box(m, -0.9, 0.28, -2.1, 0.9, 0.9, 2.1, 0, [0, 0, 0, 0, 0.15, 0]);
  box(m, -0.8, 0.9, -1.35, 0.8, 1.45, 0.75, 1, [0, 0.15, -0.6, 0, 0.5, 0.35]);
  return m;
}

export function dims(m: Model): { position: BufferAttribute; part: BufferAttribute; shape: BufferAttribute; index: BufferAttribute } {
  return {
    position: new BufferAttribute(new Float32Array(m.position), 3),
    part: new BufferAttribute(new Float32Array(m.part), 1),
    shape: new BufferAttribute(new Float32Array(m.shape), 3),
    index: new BufferAttribute(new Uint16Array(m.index), 1),
  };
}

/** What `LifeLayer.applyView` needs to know about the camera. */
export interface LifeView {
  planes: ArrayLike<number>;
  eye: Vec3;
  /** Pixels covered by one metre at a distance of one metre. */
  pixelsPerMetre: number;
}

interface Kind {
  scatter: Scatter;
  material: ShaderMaterial;
  meshes: Mesh[];
  geometries: InstancedBufferGeometry[];
  states: Uint8Array;
  stateAttributes: InstancedBufferAttribute[];
  /** Height of one figure in metres, for its size on screen. */
  height: number;
  /** Size on screen in pixels below which a cell is not drawn, and from which all its instances are. */
  minPx: number;
  fullPx: number;
  /** Size on screen in pixels below which its movement is not seen (`PEOPLE_MOTION_PX`); 0: nothing of it moves. */
  motionPx: number;
  /** Gone at dusk (people, cars). */
  hideAtDusk: boolean;
  /** Which number of `shown` it counts into: 0 trees, 1 people, 2 cars. */
  slot: 0 | 1 | 2;
  /** Trees of a forest of the landscape: left out at the lowest graphics level. */
  forest: boolean;
}

/** More instances from the landscape (`render/land-scene.ts`). */
export interface LandLife {
  forest: Scatter;
  cars: Scatter;
  /** What the trees of the forests are; absent: those of the default scenery. */
  trees?: BeltTrees;
}

export class LifeLayer {
  readonly group = new Group();
  /** Instances drawn by the last `applyView`: trees, people, cars. */
  shown: [number, number, number] = [0, 0, 0];
  /** True if the last `applyView` drew moving figures large enough to be seen moving. */
  moving = false;

  private readonly kinds: Kind[] = [];
  /** Seconds the figures were seen moving: what the vertex shader moves them by. */
  private readonly clock: IUniform<number> = { value: 0 };
  /** 1 where nothing moves for good: the cars stand at their places of `Scatter.still`. */
  private readonly still: IUniform<number> = { value: 0 };
  private lastNow = -1;
  private muted = false;
  /** Graphics level: factor for the sizes from which the figures are drawn. Above 1 they appear later. */
  private scale = 1;
  private forests = true;

  constructor(
    index: CityIndex,
    shared: SharedUniforms,
    private readonly dusk: IUniform<number>,
    colors: ThemeColors,
    land: LandLife | null = null,
  ) {
    const { city } = index;
    // Cells as large as a building tile: fine enough that the distance of a cell says how large its figures are.
    const cell = index.tileSize;
    const light = new Vector3(...THEME.lightDirection).normalize();
    const carColors = CAR_COLORS.slice(0, FLOW_COLORS).map(([r, g, b]) => new Vector3(r / 255, g / 255, b / 255));
    const add = (scatter: Scatter, model: Model, second: string, third: string, silhouette: string, height: number, minPx: number, fullPx: number, motionPx: number, hideAtDusk: boolean, step: number, slot: 0 | 1 | 2, forest = false) => {
      const material = new ShaderMaterial({
        vertexShader: LIFE_VERTEX,
        fragmentShader: LIFE_FRAGMENT,
        uniforms: {
          ...shared,
          uClock: this.clock,
          uStill: this.still,
          uShow: { value: 1 },
          uStep: { value: step },
          uSecond: { value: rgb(second) },
          uThird: { value: rgb(third) },
          uMuted: colors.of("land"),
          uSilhouette: colors.dusk(silhouette),
          uLightDir: { value: light },
          uCarColors: { value: carColors },
        },
      });
      // Trees carry no motion: the shader then reads the constant zeros, the motion "still".
      Object.assign(material.defaultAttributeValues as Record<string, number[]>, { iMotionA: [0, 0, 0, 0], iMotionB: [0, 0, 0, 0], iStill: [0] });
      const moves = scatter.cellMoves.some((m) => m > 0);
      const kind: Kind = { scatter, material, meshes: [], geometries: [], states: new Uint8Array(scatter.count), stateAttributes: [], height, minPx, fullPx, motionPx: moves ? motionPx : 0, hideAtDusk, slot, forest };
      const base = dims(model);
      for (let c = 0; c + 1 < scatter.cellStart.length; c++) {
        const s = scatter.cellStart[c]!;
        const e = scatter.cellStart[c + 1]!;
        const geometry = new InstancedBufferGeometry();
        geometry.setIndex(base.index);
        geometry.setAttribute("position", base.position);
        geometry.setAttribute("aPart", base.part);
        geometry.setAttribute("aShape", base.shape);
        geometry.setAttribute("iPlace", new InstancedBufferAttribute(scatter.place.subarray(s * 4, e * 4), 4));
        geometry.setAttribute("iLook", new InstancedBufferAttribute(scatter.look.subarray(s * 4, e * 4), 4, true));
        if (moves) {
          // Eight numbers per instance, read as two vec4 from one buffer.
          const motion = new InstancedInterleavedBuffer(scatter.motion.subarray(s * MOTION_FLOATS, e * MOTION_FLOATS), MOTION_FLOATS);
          geometry.setAttribute("iMotionA", new InterleavedBufferAttribute(motion, 4, 0));
          geometry.setAttribute("iMotionB", new InterleavedBufferAttribute(motion, 4, 4));
          if (scatter.still) geometry.setAttribute("iStill", new InstancedBufferAttribute(scatter.still.subarray(s, e), 1));
        }
        const state = new InstancedBufferAttribute(kind.states.subarray(s, e), 1);
        geometry.setAttribute("iState", state);
        geometry.instanceCount = e - s;
        const mesh = new Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.visible = false;
        // People and cars move with the clock: a frame of the city at rest draws them anew, the trees not.
        if (moves) markMoving(mesh);
        this.group.add(mesh);
        kind.meshes.push(mesh);
        kind.geometries.push(geometry);
        kind.stateAttributes.push(state);
      }
      this.kinds.push(kind);
    };
    // No tree on a meadow that carries a special place (`special-places.ts`).
    add(scatterTrees(city, treeGreens(city, greensOf(city)), cell, colors.scenery), treeModel(), THEME.trunk, THEME.trunk, TOWN_DUSK.tree, 3.5, 6, 30, 0, false, 0, 0);
    add(scatterPeople(city, cell), personModel(), THEME.skin, THEME.skin, TOWN_DUSK.tree, 1.75, PEOPLE_DRAWN_PX, 10, PEOPLE_MOTION_PX, true, 0.05, 1);
    add(scatterCars(city, cell, greensOf(city).carParks), carModel(), THEME.carGlass, THEME.shadow, TOWN_DUSK.tree, 1.5, CARS_DRAWN_PX, 6, CARS_MOTION_PX, true, 0, 2);
    if (land) {
      // A forest is read from further away than a single tree of a park: its trees come earlier and fill in sooner.
      // From far away its darker ground says "forest" alone, which costs nothing.
      if (land.forest.count > 0) add(land.forest, forestTreeModel(land.trees ?? SCENERY_LOOKS[DEFAULT_SCENERY].trees), THEME.trunk, THEME.trunk, TOWN_DUSK.tree, 2.6, 4.2, 20, 0, false, 0, 0, true);
      if (land.cars.count > 0) add(land.cars, carModel(), THEME.carGlass, THEME.shadow, TOWN_DUSK.tree, 1.5, CARS_DRAWN_PX, 6, CARS_MOTION_PX, true, 0, 2);
    }
  }

  /** Graphics level: a factor for the sizes on screen from which trees, people and cars are drawn. */
  setDetail(scale: number, forests = true): void {
    this.scale = scale > 0 ? scale : 1;
    this.forests = forests;
  }

  /**
   * Chooses per cell whether, and how many of, its instances are drawn in this view, and whether moving figures are
   * large enough on screen to be seen moving (`moving`).
   */
  applyView(view: LifeView): void {
    const dusk = this.dusk.value;
    const [ex, ey, ez] = view.eye;
    this.shown = [0, 0, 0];
    this.moving = false;    this.kinds.forEach((kind) => {
      const { scatter } = kind;
      let shown = 0;
      const hidden = (kind.hideAtDusk && dusk >= 0.999) || (kind.forest && !this.forests);
      kind.material.uniforms["uShow"]!.value = kind.hideAtDusk ? 1 - dusk : 1;
      for (let c = 0; c < kind.meshes.length; c++) {
        const mesh = kind.meshes[c]!;
        const o = c * 4;
        // Room around the box (which holds the paths) for the instances themselves.
        const minX = scatter.cellBox[o]! - 6;
        const minZ = scatter.cellBox[o + 1]! - 6;
        const maxX = scatter.cellBox[o + 2]! + 6;
        const maxZ = scatter.cellBox[o + 3]! + 6;
        let count = 0;
        if (!hidden && boxInFrustum(view.planes, minX, minZ, maxX, maxZ, 6)) {
          const d = distanceToBox(ex, ey, ez, minX, minZ, maxX, maxZ, 6);
          const px = d > 1e-6 ? (kind.height * view.pixelsPerMetre) / d : Infinity;
          const total = scatter.cellStart[c + 1]! - scatter.cellStart[c]!;
          const min = kind.minPx * this.scale;
          if (px >= min) count = Math.min(total, Math.ceil(total * Math.min(1, (px - min) / (kind.fullPx * this.scale - min) + 0.12)));
          // What is drawn moves; only a figure too small for its movement to be seen is not worth frames.
          if (count > 0 && scatter.cellMoves[c] && seenMoving(px, min, kind.motionPx)) this.moving = true;        }
        mesh.visible = count > 0;
        kind.geometries[c]!.instanceCount = count;
        shown += count;
      }
      this.shown[kind.slot] += shown;
    });
  }

  /**
   * Instances follow the state of their node: what the lens dims or hides takes its trees, people and cars along.
   * Most states only mark a hover or a selection, so the per-instance flags are rewritten only if a lens is, or
   * was, muting something.
   */
  setStates(states: Uint8Array | null): void {
    let muted = false;
    if (states) for (let i = 0; i < states.length; i++) if (states[i]! & (NodeState.Dimmed | NodeState.Hidden)) { muted = true; break; }
    if (!muted && !this.muted) return;
    this.muted = muted;
    for (const kind of this.kinds) {
      const { owner, cellStart } = kind.scatter;
      for (let c = 0; c + 1 < cellStart.length; c++) {
        let changed = false;
        for (let i = cellStart[c]!; i < cellStart[c + 1]!; i++) {
          const s = states ? states[owner[i]!]! & (NodeState.Dimmed | NodeState.Hidden) : 0;
          if (kind.states[i] !== s) {
            kind.states[i] = s;
            changed = true;
          }
        }
        if (changed) kind.stateAttributes[c]!.needsUpdate = true;
      }
    }
  }

  /**
   * Whether nothing moves for good (`lifeStands`): the cars then stand far apart instead of in their groups. True if
   * that changed, so the caller knows that the picture did.
   */
  setStill(on: boolean): boolean {
    const value = on ? 1 : 0;
    if (this.still.value === value) return false;
    this.still.value = value;
    return true;
  }

  /**
   * Called with every frame. Runs the clock while `motion` is allowed (not reduced, not on the map, not at dusk, …)
   * and moving figures are seen (`moving`); returns true then, as the request for the next frame. The clock never
   * jumps by more than `CLOCK_STEP_MAX`, so after a pause everybody goes on from where they were.
   */
  update(now: number, motion: boolean): boolean {
    const step = this.lastNow < 0 ? 0 : Math.min(CLOCK_STEP_MAX, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    if (!motion || !this.moving) return false;
    this.clock.value += step;
    return true;
  }

  dispose(): void {
    for (const kind of this.kinds) {
      for (const g of kind.geometries) g.dispose();
      kind.material.dispose();
    }
  }
}
