/**
 * Buildings under construction, drawn (`render/construction.ts` decides what stands where): three instanced
 * meshes, so a city with 5,000 sites costs three draw calls.
 *
 *   cages    scaffolds around bodies and barriers around lots and pits; tubes and boards cut out in the shader
 *   props    cranes, excavators, signs and pits from one kit of boxes
 *   workers  the people of the town with helmet and vest, on a plank of the scaffold; they walk and work
 *
 * - **Nothing per frame on the processor.** `set` writes the instances when the picture changes; going up, coming
 *   down and walking run in the shaders from one clock. While nothing goes up or comes down and no worker is on
 *   screen, `update` asks for no frame.
 * - **The view compares, it keeps no history.** `set` compares the new picture with the one drawn (`mergeLives`):
 *   what stays stands, what is new goes up, what is gone comes down.
 * - **Summarised districts** wait in slots: `applyView` writes one texel per slot, 0 while the district is small on
 *   screen and 1 from close by or while something in it is selected.
 * - **Not a thing of the city.** No node, no tile, no pick: the building behind a scaffold is what the pointer
 *   finds. A site follows the state of its building (hidden, dimmed, opened).
 */

import {
  BufferAttribute,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NearestFilter,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
} from "three";
import type { CityIndex } from "../city-index.js";
import { NodeKind } from "@codecivitas/core";
import {
  CageStyle,
  FALL_S,
  livesMoving,
  mergeLives,
  PITS_MAX,
  SCAFFOLD_LIFT,
  SCAFFOLD_RAIL,
  SITES_MAX,
  STANDING,
  summaryOpenness,
  type Cage,
  type Life,
  type Prop,
  type SitePicture,
  type Worker,
} from "../construction.js";
import { grownDeck, grownHeight, type GrowthShare } from "../growth.js";
import { boxInFrustum, distanceToBox, type Vec3 } from "../math.js";
import { NodeState } from "../types.js";
import type { SharedUniforms } from "./buildings.js";
import {
  CAGE_FRAGMENT,
  CAGE_VERTEX,
  PROP_FRAGMENT,
  PROP_VERTEX,
  WORKER_FRAGMENT,
  WORKER_VERTEX,
} from "./construction-shaders.js";
import { markMoving } from "./rest-cache.js";
import { fan, personModel, ring, vertex, type Model } from "./life.js";
import { rgb, THEME, type ThemeColors } from "./theme.js";
import { SITE_COLORS } from "../construction.js";

export { SITE_COLORS } from "../construction.js";
const CAGES_MAX = SITES_MAX + 2 * PITS_MAX + 512;
const PROPS_MAX = 2048;
const WORKERS_MAX = 128;
const SLOTS = 1024;
/** Workers on screen walk at this many frames per second: calm enough, and half the cost of the display rate. */
export const WORK_FRAME_MS = 33;

/** What `update` says the next frame needs. */
export interface SiteMotion {
  /** Something goes up or comes down: frames at the display rate. */
  moving: boolean;
  /** Workers walk where they can be seen: frames at `WORK_FRAME_MS`. */
  working: boolean;
}

export interface SiteView {
  planes: ArrayLike<number>;
  eye: Vec3;
  /** Pixels of one metre at a distance of one metre. */
  pixelsPerMetre: number;
}

/** The cage geometry: four walls (faces 0 to 3) and a top (4), each a quad of the unit box. */
function cageGeometry(): { position: BufferAttribute; face: BufferAttribute; index: BufferAttribute } {
  const position: number[] = [];
  const face: number[] = [];
  const index: number[] = [];
  const quad = (corners: number[][], f: number) => {
    const o = position.length / 3;
    for (const c of corners) position.push(...c);
    for (let k = 0; k < 4; k++) face.push(f);
    index.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
  };
  quad([[-0.5, 0, 0.5], [0.5, 0, 0.5], [-0.5, 1, 0.5], [0.5, 1, 0.5]], 0);
  quad([[0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, 0.5], [0.5, 1, -0.5]], 1);
  quad([[0.5, 0, -0.5], [-0.5, 0, -0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5]], 2);
  quad([[-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, -0.5], [-0.5, 1, 0.5]], 3);
  quad([[-0.5, 1, 0.5], [0.5, 1, 0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5]], 4);
  return { position: new BufferAttribute(new Float32Array(position), 3), face: new BufferAttribute(new Float32Array(face), 1), index: new BufferAttribute(new Uint16Array(index), 1) };
}

/** Eight closed boxes of the unit size (x, z −0.5..0.5, y 0..1), `aPart` 0 to 7. */
function kitGeometry(): { position: BufferAttribute; part: BufferAttribute; index: BufferAttribute } {
  const position: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  const faces = [2, 3, 7, 2, 7, 6, 1, 0, 4, 1, 4, 5, 3, 1, 5, 3, 5, 7, 0, 2, 6, 0, 6, 4, 4, 6, 7, 4, 7, 5, 0, 1, 3, 0, 3, 2];
  for (let k = 0; k < 8; k++) {
    const o = position.length / 3;
    for (let i = 0; i < 8; i++) {
      position.push(i & 1 ? 0.5 : -0.5, i & 4 ? 1 : 0, i & 2 ? 0.5 : -0.5);
      part.push(k);
    }
    for (const f of faces) index.push(o + f);
  }
  return { position: new BufferAttribute(new Float32Array(position), 3), part: new BufferAttribute(new Float32Array(part), 1), index: new BufferAttribute(new Uint16Array(index), 1) };
}

/** A person of the town (`life.ts`) with a helmet, and a plank (part 3, a unit box) under the feet. */
function workerModel(): Model {
  const m = personModel();
  const brim = ring(m, 6, 1.6, 0.235, 2);
  const crown = vertex(m, 0, 1.83, 0, 2);
  const under = vertex(m, 0, 1.58, 0, 2);
  fan(m, brim, crown, true);
  fan(m, brim, under, false);
  const o = m.position.length / 3;
  for (let i = 0; i < 8; i++) {
    m.position.push(i & 1 ? 0.5 : -0.5, i & 4 ? 1 : 0, i & 2 ? 0.5 : -0.5);
    m.part.push(3);
    m.shape.push(0, 0, 0);
  }
  for (const f of [2, 3, 7, 2, 7, 6, 1, 0, 4, 1, 4, 5, 3, 1, 5, 3, 5, 7, 0, 2, 6, 0, 6, 4, 4, 6, 7, 4, 7, 5]) m.index.push(o + f);
  return m;
}

export class SiteLayer {
  readonly group = new Group();
  /** What is drawn: instances of each mesh, with what is coming down. */
  cages = 0;
  props = 0;
  workers = 0;
  /** Summarised districts open at the moment (from close by or selected). */
  openSlots = 0;
  /** Changes whenever a summarised district opens or closes: the facades of its buildings follow. */
  slotVersion = 0;

  private readonly clock0 = performance.now();
  private readonly clock = { value: 0 };
  private readonly motion = { value: 1 };
  private readonly lattice = { value: 2 };
  private readonly openData = new Uint8Array(SLOTS);
  private readonly openTexture: DataTexture;
  /** Binary openness per slot, as last told to the facades. */
  private readonly opened = new Uint8Array(SLOTS);
  private lives = new Map<string, Life>();
  private items = new Map<string, Cage | Prop | Worker>();
  private picture: SitePicture | null = null;
  private states: Uint8Array | null = null;
  private openNode = -1;
  private selected = new Set<number>();
  /** Workers are on screen and large enough to be seen walking. */
  private workersSeen = false;
  private lifeScale = 1;

  private readonly cageGeometry = new InstancedBufferGeometry();
  private readonly propGeometry = new InstancedBufferGeometry();
  private readonly workerGeometry = new InstancedBufferGeometry();
  private readonly materials: ShaderMaterial[] = [];
  private readonly cageBox = new InstancedBufferAttribute(new Float32Array(CAGES_MAX * 4), 4);
  private readonly cageSpan = new InstancedBufferAttribute(new Float32Array(CAGES_MAX * 4), 4);
  private readonly cageLife = new InstancedBufferAttribute(new Float32Array(CAGES_MAX * 2), 2);
  private readonly propPlace = new InstancedBufferAttribute(new Float32Array(PROPS_MAX * 4), 4);
  private readonly propSize = new InstancedBufferAttribute(new Float32Array(PROPS_MAX * 4), 4);
  private readonly propLife = new InstancedBufferAttribute(new Float32Array(PROPS_MAX * 2), 2);
  private readonly propState = new InstancedBufferAttribute(new Float32Array(PROPS_MAX), 1);
  private readonly workerPos = new InstancedBufferAttribute(new Float32Array(WORKERS_MAX * 4), 4);
  private readonly workerWalk = new InstancedBufferAttribute(new Float32Array(WORKERS_MAX * 4), 4);
  private readonly workerLife = new InstancedBufferAttribute(new Float32Array(WORKERS_MAX * 2), 2);
  /** The node of every instance as written, for the states. */
  private cageNodes: number[] = [];
  private propNodes: number[] = [];
  private workerNodes: number[] = [];
  private workerAt: Worker[] = [];
  /** The share of its height every building has while a build-up runs (`setGrowth`); null: everything stands. */
  private share: GrowthShare | null = null;
  /** Per cage as written: the height of a scaffold with its rail when its building stands, 0 for a fence. */
  private cageFull: number[] = [];
  /** Per worker as written: its deck, and the height of the scaffold it stands on (0: it stands on the ground). */
  private workerDeck: number[] = [];
  private workerFull: number[] = [];
  private readonly cageMesh: Mesh;
  private readonly propMesh: Mesh;
  private readonly workerMesh: Mesh;

  constructor(
    private readonly index: CityIndex,
    shared: SharedUniforms,
    colors: ThemeColors,
  ) {
    this.openTexture = new DataTexture(this.openData, 256, SLOTS / 256, RedFormat, UnsignedByteType);
    this.openTexture.magFilter = NearestFilter;
    this.openTexture.minFilter = NearestFilter;
    this.openTexture.generateMipmaps = false;
    this.openTexture.unpackAlignment = 1;
    this.openTexture.needsUpdate = true;
    const light = { value: new Vector3(...THEME.lightDirection).normalize() };
    const common = { ...shared, uClock: this.clock, uOpen: { value: this.openTexture }, uLightDir: light };
    const c = (hex: string) => ({ value: rgb(hex) });

    const cage = cageGeometry();
    this.cageGeometry.setIndex(cage.index);
    this.cageGeometry.setAttribute("position", cage.position);
    this.cageGeometry.setAttribute("aFace", cage.face);
    this.cageGeometry.setAttribute("iBox", this.cageBox);
    this.cageGeometry.setAttribute("iSpan", this.cageSpan);
    this.cageGeometry.setAttribute("iLife", this.cageLife);
    this.cageGeometry.instanceCount = 0;
    this.cageMesh = new Mesh(
      this.cageGeometry,
      new ShaderMaterial({
        vertexShader: CAGE_VERTEX,
        fragmentShader: CAGE_FRAGMENT,
        uniforms: {
          ...common,
          uTube: c(SITE_COLORS.tube),
          uBoard: c(SITE_COLORS.board),
          uTubeDusk: colors.dusk(SITE_COLORS.tubeDusk),
          uBoardDusk: colors.dusk(SITE_COLORS.boardDusk),
          uBarrierRed: c(SITE_COLORS.barrierRed),
          uBarrierWhite: c(SITE_COLORS.barrierWhite),
          uLattice: this.lattice,
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    );
    // After the buildings and what lies on the ground, before arcs and labels.
    this.cageMesh.renderOrder = 4;

    const kit = kitGeometry();
    this.propGeometry.setIndex(kit.index);
    this.propGeometry.setAttribute("position", kit.position);
    this.propGeometry.setAttribute("aPart", kit.part);
    this.propGeometry.setAttribute("iPlace", this.propPlace);
    this.propGeometry.setAttribute("iSize", this.propSize);
    this.propGeometry.setAttribute("iLife", this.propLife);
    this.propGeometry.setAttribute("iState", this.propState);
    this.propGeometry.instanceCount = 0;
    this.propMesh = new Mesh(
      this.propGeometry,
      new ShaderMaterial({
        vertexShader: PROP_VERTEX,
        fragmentShader: PROP_FRAGMENT,
        uniforms: {
          ...common,
          uYellow: c(SITE_COLORS.machine),
          uDark: c(SITE_COLORS.dark),
          uConcrete: c(SITE_COLORS.concrete),
          uPost: c(SITE_COLORS.post),
          uBoardFace: c(SITE_COLORS.boardFace),
          uBoardBand: c(SITE_COLORS.boardBand),
          uEarth: c(SITE_COLORS.earth),
          uGlass: c(SITE_COLORS.glass),
          uSilhouette: colors.dusk(SITE_COLORS.silhouette),
          uLamp: c(SITE_COLORS.lamp),
        },
        transparent: true,
        depthWrite: true,
        side: DoubleSide,
      }),
    );
    this.propMesh.renderOrder = 3;

    const person = workerModel();
    this.workerGeometry.setIndex(new BufferAttribute(new Uint16Array(person.index), 1));
    this.workerGeometry.setAttribute("position", new BufferAttribute(new Float32Array(person.position), 3));
    this.workerGeometry.setAttribute("aPart", new BufferAttribute(new Float32Array(person.part), 1));
    this.workerGeometry.setAttribute("iPos", this.workerPos);
    this.workerGeometry.setAttribute("iWalk", this.workerWalk);
    this.workerGeometry.setAttribute("iLife", this.workerLife);
    this.workerGeometry.instanceCount = 0;
    this.workerMesh = new Mesh(
      this.workerGeometry,
      new ShaderMaterial({
        vertexShader: WORKER_VERTEX,
        fragmentShader: WORKER_FRAGMENT,
        uniforms: {
          ...common,
          uMotion: this.motion,
          uVest: c(SITE_COLORS.vest),
          uSkin: c(THEME.skin),
          uHelmet: c(SITE_COLORS.helmet),
          uPlank: c(SITE_COLORS.plank),
          uTrousers: c(SITE_COLORS.trousers),
          uSilhouette: colors.dusk(SITE_COLORS.silhouette),
        },
      }),
    );

    // The workers walk with the clock: a frame of the city at rest draws them anew (`rest-cache.ts`).
    markMoving(this.workerMesh);
    for (const a of [this.cageBox, this.cageSpan, this.cageLife, this.propPlace, this.propSize, this.propLife, this.propState, this.workerPos, this.workerWalk, this.workerLife]) a.setUsage(DynamicDrawUsage);
    for (const mesh of [this.cageMesh, this.propMesh, this.workerMesh]) {
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      this.materials.push(mesh.material as ShaderMaterial);
      this.group.add(mesh);
    }
  }

  /** Seconds of the clock of the layer at `now` (`performance.now`). */
  clockAt(now: number): number {
    return (now - this.clock0) / 1000;
  }

  /**
   * Shows a picture, or nothing. With `animate` what is new goes up and what is gone comes down; without it
   * everything stands or goes at once.
   */
  set(picture: SitePicture | null, now: number, animate: boolean): void {
    const clock = this.clockAt(now);
    this.clock.value = clock;
    const next = new Map<string, Cage | Prop | Worker>();
    for (const list of [picture?.cages, picture?.props, picture?.workers]) for (const item of list ?? []) next.set(item.key, item);
    this.lives = mergeLives(this.lives, next.keys(), clock, animate);
    // What comes down keeps what it looked like.
    for (const key of this.lives.keys()) if (!next.has(key)) next.set(key, this.items.get(key)!);
    this.items = next;
    this.picture = picture;
    this.write();
  }

  /** The states of the buildings as drawn, and the opened building (its scaffold and its workers stand aside). */
  setStates(states: Uint8Array | null, opened: number): void {
    this.states = states;
    this.openNode = opened;
    const selected = new Set<number>();
    if (states) for (const s of this.picture?.summaries ?? []) if (states[s.node]! & NodeState.Selected) selected.add(s.node);
    if (states && this.picture) {
      // A selected building opens the summarised district it stands in.
      for (const f of this.picture.facades) if (f.slot > 0 && states[f.node]! & NodeState.Selected) selected.add(this.picture.summaries[f.slot - 1]!.node);
    }
    this.selected = selected;
    this.writeStates();
  }

  /**
   * A build-up runs (`share`: the share of its height every building has now) or is over (null): a scaffold is as high
   * as the walls it stands at, with its rail on top, and a worker stands on the highest deck there is under its own.
   * Called with every frame of a build-up; uploads only what changed. Fences, cranes and signs stand as they are.
   */
  setGrowth(share: GrowthShare | null): void {
    this.share = share;
    this.writeGrowth();
  }

  /** Graphics level: 1 shows the outline and the rim on the roof, 2 standards and ledgers, 3 and up everything. */
  setDetail(level: number, lifeScale: number): void {
    this.lattice.value = level <= 1 ? 0 : level === 2 ? 1 : 2;
    this.lifeScale = lifeScale > 0 ? lifeScale : 1;
  }

  /**
   * The camera moved: how open each summarised district is, and whether workers can be seen. Returns true if a
   * district opened or closed (the facades of its buildings follow).
   */
  applyView(view: SiteView): boolean {
    const picture = this.picture;
    let changed = false;
    let open = 0;
    if (picture) {
      const [ex, ey, ez] = view.eye;
      for (const s of picture.summaries) {
        if (s.slot >= SLOTS) continue;
        let k = this.selected.has(s.node) ? 1 : 0;
        if (k < 1 && boxInFrustum(view.planes, s.x, s.z, s.x + s.w, s.z + s.d, 20)) {
          const d = distanceToBox(ex, ey, ez, s.x, s.z, s.x + s.w, s.z + s.d, 0);
          k = Math.max(k, summaryOpenness(d > 1e-6 ? (Math.sqrt(s.w * s.d) * view.pixelsPerMetre) / d : Infinity));
        }
        const byte = Math.round(k * 255);
        if (this.openData[s.slot] !== byte) {
          this.openData[s.slot] = byte;
          this.openTexture.needsUpdate = true;
        }
        const bit = k >= 0.5 ? 1 : 0;
        if (this.opened[s.slot] !== bit) {
          this.opened[s.slot] = bit;
          changed = true;
        }
        open += bit;
      }
    }
    this.openSlots = open;
    if (changed) this.slotVersion++;
    // Workers count as seen once a figure of 1.75 m is a few pixels tall somewhere on screen.
    let seen = false;
    const min = 5 * this.lifeScale;
    for (const w of this.workerAt) {
      if (seen) break;
      if (w.slot > 0 && this.openData[w.slot]! < 128) continue;
      if (!boxInFrustum(view.planes, w.x - 3, w.z - 3, w.x + 3, w.z + 3, w.y + 2)) continue;
      const d = Math.hypot(w.x - view.eye[0], w.y + 1 - view.eye[1], w.z - view.eye[2]);
      if (d < 1e-6 || (1.75 * view.pixelsPerMetre) / d >= min) seen = true;
    }
    this.workersSeen = seen;
    return changed;
  }

  /** Whether a summarised district shows its buildings now (for their facades). */
  isOpen(slot: number): boolean {
    return slot <= 0 || this.opened[slot] === 1;
  }

  /**
   * Brings the clock to `now`. `motion` false (reduced motion, a hidden window, the lowest level): workers stand.
   * Drops what has come down.
   */
  update(now: number, motion: boolean): SiteMotion {
    const clock = this.clockAt(now);
    this.clock.value = clock;
    this.motion.value = motion ? 1 : 0;
    const moving = this.lives.size > 0 && livesMoving(this.lives, clock);
    let down = false;
    for (const [key, l] of this.lives) {
      if (l.leave === Infinity || clock < l.leave + FALL_S) continue;
      // It came down: forget it.
      this.lives.delete(key);
      this.items.delete(key);
      down = true;
    }
    if (down) this.write();
    return { moving, working: motion && this.workersSeen && this.workers > 0 };
  }

  /** Writes all instances: those of the picture and those coming down. */
  private write(): void {
    const box = this.cageBox.array as Float32Array;
    const span = this.cageSpan.array as Float32Array;
    const cageLife = this.cageLife.array as Float32Array;
    const place = this.propPlace.array as Float32Array;
    const size = this.propSize.array as Float32Array;
    const propLife = this.propLife.array as Float32Array;
    const pos = this.workerPos.array as Float32Array;
    const walk = this.workerWalk.array as Float32Array;
    const workerLife = this.workerLife.array as Float32Array;
    let c = 0;
    let p = 0;
    let w = 0;
    this.cageNodes = [];
    this.propNodes = [];
    this.workerNodes = [];
    this.workerAt = [];
    this.cageFull = [];
    this.workerDeck = [];
    /** The scaffold of each building, for the workers on it. */
    const scaffolds = new Map<number, number>();
    for (const [key, item] of this.items) {
      const life = this.lives.get(key) ?? { appear: STANDING, leave: Infinity };
      const leave = life.leave === Infinity ? 1e9 : life.leave;
      if ("style" in item) {
        if (c >= CAGES_MAX) continue;
        box.set([item.x, item.z, item.w, item.d], c * 4);
        span.set([item.height, item.style, item.slot, 0], c * 4);
        cageLife.set([life.appear, leave], c * 2);
        this.cageNodes.push(item.node);
        this.cageFull.push(item.style === CageStyle.Scaffold ? item.height : 0);
        if (item.style === CageStyle.Scaffold) scaffolds.set(item.node, item.height);
        c++;
      } else if ("kind" in item) {
        if (p >= PROPS_MAX) continue;
        place.set([item.x, item.z, item.heading, item.kind], p * 4);
        size.set([item.a, item.b, item.c, item.slot], p * 4);
        propLife.set([life.appear, leave], p * 2);
        this.propNodes.push(item.node);
        p++;
      } else {
        if (w >= WORKERS_MAX) continue;
        pos.set([item.x, item.y, item.z, item.heading], w * 4);
        walk.set([item.span, item.phase, item.slot, 0], w * 4);
        workerLife.set([life.appear, leave], w * 2);
        this.workerNodes.push(item.node);
        this.workerDeck.push(item.y);
        if (life.leave === Infinity) this.workerAt.push(item);
        w++;
      }
    }
    this.cages = c;
    this.props = p;
    this.workers = w;
    this.cageGeometry.instanceCount = c;
    this.propGeometry.instanceCount = p;
    this.workerGeometry.instanceCount = w;
    this.cageMesh.visible = c > 0;
    this.propMesh.visible = p > 0;
    this.workerMesh.visible = w > 0;
    if (c > 0) for (const a of [this.cageBox, this.cageLife]) upload(a, c);
    if (p > 0) for (const a of [this.propPlace, this.propSize, this.propLife]) upload(a, p);
    if (w > 0) for (const a of [this.workerPos, this.workerLife]) upload(a, w);
    this.workerFull = this.workerNodes.map((node, k) => (this.workerDeck[k]! > 0 ? (scaffolds.get(node) ?? 0) : 0));
    this.writeGrowth();
    this.writeStates(true);
  }

  /** The heights that follow a building in a build-up (`setGrowth`), from what `write` wrote for a building that stands. */
  private writeGrowth(): void {
    const share = this.share;
    const span = this.cageSpan.array as Float32Array;
    let changed = false;
    this.cageFull.forEach((full, k) => {
      if (!(full > 0)) return;
      const height = Math.fround(share ? grownHeight(full, full - SCAFFOLD_RAIL, share(this.cageNodes[k]!)) : full);
      if (span[k * 4] === height) return;
      span[k * 4] = height;
      changed = true;
    });
    if (changed) upload(this.cageSpan, this.cages);
    const pos = this.workerPos.array as Float32Array;
    changed = false;
    this.workerFull.forEach((full, k) => {
      if (!(full > 0)) return;
      const deck = this.workerDeck[k]!;
      const y = Math.fround(share ? grownDeck(deck, full - SCAFFOLD_RAIL, share(this.workerNodes[k]!), SCAFFOLD_LIFT) : deck);
      if (pos[k * 4 + 1] === y) return;
      pos[k * 4 + 1] = y;
      changed = true;
    });
    if (changed) upload(this.workerPos, this.workers);
  }

  /** The flags of every instance from the state of its node: hidden (or opened) and dimmed. */
  private writeStates(force = false): void {
    const { states, openNode } = this;
    const flagOf = (node: number) => {
      if (node === openNode) return 1;
      const s = states && node < states.length ? states[node]! : 0;
      return s & NodeState.Hidden ? 1 : s & NodeState.Dimmed ? 2 : 0;
    };
    const span = this.cageSpan.array as Float32Array;
    let changed = force;
    this.cageNodes.forEach((n, k) => {
      const f = flagOf(n);
      if (span[k * 4 + 3] !== f) {
        span[k * 4 + 3] = f;
        changed = true;
      }
    });
    if (changed && this.cages > 0) upload(this.cageSpan, this.cages);
    const props = this.propState.array as Float32Array;
    changed = force;
    this.propNodes.forEach((n, k) => {
      // A sign or a pit belongs to its district: only hidden with it.
      const f = this.index.city.kind[n] === NodeKind.Building ? flagOf(n) : flagOf(n) & 1;
      if (props[k] !== f) {
        props[k] = f;
        changed = true;
      }
    });
    if (changed && this.props > 0) upload(this.propState, this.props);
    const walk = this.workerWalk.array as Float32Array;
    changed = force;
    this.workerNodes.forEach((n, k) => {
      const f = flagOf(n);
      if (walk[k * 4 + 3] !== f) {
        walk[k * 4 + 3] = f;
        changed = true;
      }
    });
    if (changed && this.workers > 0) upload(this.workerWalk, this.workers);
  }

  dispose(): void {
    this.cageGeometry.dispose();
    this.propGeometry.dispose();
    this.workerGeometry.dispose();
    for (const m of this.materials) m.dispose();
    this.openTexture.dispose();
  }
}

function upload(attribute: InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}
