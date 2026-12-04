/**
 * The landscape between the cities and the land abroad, drawn. What lies where is decided by
 * `render/land-scene.ts` (pure logic); this class draws it in three draw calls:
 *
 *   surfaces   forest, water, beach, sea, roads, bridges, quay, lots, countries, passes: instanced flat quads,
 *              painted in their order after the plates of land and regions and before those of the cities
 *   solid      mountains, lamps, walls, boards, boats, warehouses, cities in fog, border posts: one mesh
 *   fog        a few soft layers over what is not known: blended, drawn after everything that stands
 *
 * The trees of the forests and the cars on the ways are instances of the life of the city (`LifeLayer`), so they
 * thin out with the distance, follow the states of their cities and step back at dusk like the trees of a park.
 *
 * - **Nothing per frame.** Geometry is built once. A change of the states of the nodes rewrites one small buffer.
 * - **Graphics levels.** The lowest level draws the surfaces alone, in plain colours: no mountains, no boxes, no
 *   fog, no trees. What a thing means is on the surfaces at every level.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  ShaderMaterial,
  Vector3,
  type IUniform,
} from "three";
import type { LandScene } from "../land-scene.js";
import { boxInFrustum } from "../math.js";
import { LAND_COLORS, TOWN_DUSK } from "../town-colors.js";
import { NodeState } from "../types.js";
import type { SharedUniforms } from "./buildings.js";
import {
  LAND_FOG_FRAGMENT,
  LAND_FOG_VERTEX,
  LAND_SOLID_FRAGMENT,
  LAND_SOLID_VERTEX,
  LAND_SURFACE_FRAGMENT,
  LAND_SURFACE_VERTEX,
} from "./landscape-shaders.js";
import { GROUND_DEPTH, GROUND_ORDER } from "./ground-order.js";
import { markRestDepth } from "./rest-cache.js";
import { noiseTexture, THEME, type ThemeColors } from "./theme.js";

/** What water mirrors at a flat angle: the sky at the horizon by day, a subdued sky at night. */
const SHEEN = { day: "#eef2f6", night: "#4f6a86" } as const;

export class LandscapeLayer {
  readonly group = new Group();

  private readonly surfaces: Mesh;
  private readonly solid: Mesh;
  private readonly fog: Mesh;
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: ShaderMaterial[] = [];
  private readonly noise = noiseTexture();
  private readonly plain: IUniform<number> = { value: 0 };
  private readonly state: Uint8Array;
  private readonly stateAttribute: InstancedBufferAttribute;
  private readonly fogData: Float32Array;
  private readonly fogAttribute: InstancedBufferAttribute;
  private muted = false;
  private solidInView = true;
  private bare = false;

  constructor(
    private readonly scene: LandScene,
    shared: SharedUniforms,
    colors: ThemeColors,
  ) {
    const pair = (key: keyof typeof LAND_COLORS) => colors.pair(LAND_COLORS[key].day, LAND_COLORS[key].night);
    const material = (vertexShader: string, fragmentShader: string, uniforms: Record<string, IUniform>, extra: Partial<ConstructorParameters<typeof ShaderMaterial>[0]> = {}) => {
      const m = new ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...shared, ...uniforms }, ...extra });
      this.materials.push(m);
      return m;
    };
    const mesh = (geometry: BufferGeometry, m: ShaderMaterial, renderOrder: number) => {
      const out = new Mesh(geometry, m);
      out.frustumCulled = false;
      out.matrixAutoUpdate = false;
      out.renderOrder = renderOrder;
      this.geometries.push(geometry);
      this.group.add(out);
      return out;
    };
    const quad = {
      index: new BufferAttribute(new Uint16Array([0, 2, 3, 0, 3, 1]), 1),
      position: new BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]), 3),
    };

    // Surfaces.
    const s = scene.surfaces;
    this.state = new Uint8Array(s.count);
    this.stateAttribute = new InstancedBufferAttribute(this.state, 1);
    const flat = new InstancedBufferGeometry();
    flat.setIndex(quad.index);
    flat.setAttribute("position", quad.position);
    flat.setAttribute("aRect", new InstancedBufferAttribute(s.rect, 4));
    flat.setAttribute("aMeta", new InstancedBufferAttribute(s.meta, 4));
    flat.setAttribute("aExtra", new InstancedBufferAttribute(s.extra, 4));
    flat.setAttribute("aState", this.stateAttribute);
    flat.instanceCount = s.count;
    this.surfaces = mesh(
      flat,
      material(
        LAND_SURFACE_VERTEX,
        LAND_SURFACE_FRAGMENT,
        {
          uForest: pair("forest"),
          uScrub: pair("scrub"),
          uBank: pair("bank"),
          uWater: colors.of("water"),
          uShallow: pair("shallow"),
          uSea: pair("sea"),
          uSand: pair("sand"),
          uRock: pair("rock"),
          uRoad: pair("road"),
          uDeck: pair("deck"),
          uMarking: pair("marking"),
          uFerry: pair("ferry"),
          uWood: pair("wood"),
          uWarn: pair("warn"),
          uWarnCycle: pair("warnCycle"),
          uQuay: pair("quay"),
          uPass: pair("pass"),
          uCountry: pair("country"),
          uPlot: pair("plot"),
          uBarrier: pair("barrier"),
          uBarrierWhite: pair("barrierWhite"),
          uLand: colors.of("meadow"),
          uMuted: colors.of("land"),
          uOutline: colors.of("outline"),
          uSheen: colors.pair(SHEEN.day, SHEEN.night),
          uWaterDusk: colors.dusk(TOWN_DUSK.water),
          uGreenDusk: colors.dusk(TOWN_DUSK.green),
          uStoneDusk: colors.dusk(TOWN_DUSK.stone),
          uPlain: this.plain,
          uNoise: { value: this.noise },
        },
        { ...GROUND_DEPTH },
      ),
      // Between the plates of land and regions and those of cities and districts.
      GROUND_ORDER.landscape,
    );
    this.surfaces.visible = s.count > 0;

    // What stands.
    const built = scene.mesh;
    const solid = new BufferGeometry();
    solid.setIndex(new BufferAttribute(built.index, 1));
    solid.setAttribute("position", new BufferAttribute(built.position, 3));
    solid.setAttribute("aColor", new BufferAttribute(built.color, 3, true));
    solid.setAttribute("aLook", new BufferAttribute(built.look, 4, true));
    this.solid = mesh(
      solid,
      material(
        LAND_SOLID_VERTEX,
        LAND_SOLID_FRAGMENT,
        { uSilhouette: colors.dusk(TOWN_DUSK.tree), uLightDir: { value: new Vector3(...THEME.lightDirection).normalize() } },
        // The mountains are open below and thin boards are seen from both sides.
        { side: DoubleSide },
      ),
      0,
    );

    // Fog.
    const n = scene.fog.length;
    const rect = new Float32Array(n * 4);
    this.fogData = new Float32Array(n * 4);
    scene.fog.forEach((f, k) => {
      rect.set([f.x0, f.z0, f.x1 - f.x0, f.z1 - f.z0], k * 4);
      this.fogData.set([f.y, f.strength, f.seed, 0], k * 4);
    });
    this.fogAttribute = new InstancedBufferAttribute(this.fogData, 4);
    const banks = new InstancedBufferGeometry();
    banks.setIndex(quad.index);
    banks.setAttribute("position", quad.position);
    banks.setAttribute("aRect", new InstancedBufferAttribute(rect, 4));
    banks.setAttribute("aFog", this.fogAttribute);
    banks.instanceCount = n;
    this.fog = mesh(
      banks,
      material(
        LAND_FOG_VERTEX,
        LAND_FOG_FRAGMENT,
        { uFog: pair("fog"), uFogDusk: colors.dusk(TOWN_DUSK.stone), uNoise: { value: this.noise } },
        { transparent: true, blending: NormalBlending, depthWrite: false, side: DoubleSide },
      ),
      // After everything that stands, before the arcs and the names.
      5,
    );
    // The fog is blended over what moves, so a frame of the city at rest draws it anew; it reads the kept depth itself.
    markRestDepth(this.fog);
    this.show();
  }

  /** Triangles of everything that stands (mountains and props), for the statistics. */
  get triangles(): number {
    return this.scene.mesh.index.length / 3;
  }

  /**
   * Surfaces follow the states of the nodes they belong to: a forest goes with its city, a way is hidden with
   * either of its cities and dimmed when both are. Most states only mark a hover or a selection, so the buffer is
   * rewritten only if a lens is, or was, muting something.
   */
  setStates(states: Uint8Array | null): void {
    let muted = false;
    if (states) for (let i = 0; i < states.length; i++) if (states[i]! & (NodeState.Dimmed | NodeState.Hidden)) { muted = true; break; }
    if (!muted && !this.muted) return;
    this.muted = muted;
    const { ownerA, ownerB, count } = this.scene.surfaces;
    let changed = false;
    for (let k = 0; k < count; k++) {
      const a = ownerA[k]!;
      const b = ownerB[k]!;
      const sa = states && a >= 0 ? states[a]! : 0;
      const sb = states && b >= 0 ? states[b]! : sa;
      const value = ((sa | sb) & NodeState.Hidden) | (sa & sb & NodeState.Dimmed);
      if (this.state[k] !== value) {
        this.state[k] = value;
        changed = true;
      }
    }
    if (changed) this.stateAttribute.needsUpdate = true;
    let fogChanged = false;
    this.scene.fog.forEach((f, k) => {
      const value = states && f.owner >= 0 ? states[f.owner]! & NodeState.Hidden : 0;
      if (this.fogData[k * 4 + 3] !== value) {
        this.fogData[k * 4 + 3] = value;
        fogChanged = true;
      }
    });
    if (fogChanged) this.fogAttribute.needsUpdate = true;
  }

  /** Graphics level: the lowest draws the surfaces alone, in plain colours. */
  setDetail(plain: boolean): void {
    this.bare = plain;
    this.plain.value = plain ? 1 : 0;
    this.show();
  }

  /** Notes whether anything that stands can be seen: looking at the middle of a large land, nothing of it is. */
  applyView(planes: ArrayLike<number>): void {
    const b = this.scene.meshBox;
    this.solidInView = boxInFrustum(planes, b.minX, b.minZ, b.maxX, b.maxZ, b.height);
    this.show();
  }

  private show(): void {
    this.solid.visible = !this.bare && this.solidInView && this.scene.mesh.index.length > 0;
    this.fog.visible = !this.bare && this.scene.fog.length > 0;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.noise.dispose();
  }
}
