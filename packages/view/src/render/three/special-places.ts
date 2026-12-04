/**
 * The special places of the city, drawn: sports field, circus, market, university and the lighthouse at the
 * harbour. Where they stand and what they are made of is decided by `render/special-places.ts` and
 * `render/special-models.ts` (pure logic); this class draws them in at most three draw calls:
 *
 *   paint   track, lawn, paving, sand: one mesh on the ground, painted in its order without depth, after the green
 *           of the city and before everything that stands
 *   solid   tents, halls, stands, the tower: one mesh
 *   beams   the light of the lighthouse: a few soft faces, blended; only at night
 *
 * - **Nothing per frame.** Geometry is built once. A change of the states of the nodes rewrites one small buffer.
 *   Nothing moves: the light of the lighthouse stands still.
 * - **Out of view, out of cost.** All places are one box for the frustum test.
 * - **Day, night, dusk.** By day the colours of the models. At night they are graded like the buildings; lamps are
 *   small warm lights, the pitch lies in the light of its floodlights, the lighthouse sends two level beams out
 *   over the sea. While a lens asks (dusk) a place steps back like the trees: a dark shape, lamps dimmed, no beams.
 * - **Graphics levels.** A place means something, so it is there at every level. The lowest level draws its plain
 *   form (the first part of each mesh) and no light.
 * - **States.** A place follows its city: what a lens dims or hides takes its place along, like its trees.
 */

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  ShaderMaterial,
  Vector3,
  type IUniform,
} from "three";
import { boxInFrustum } from "../math.js";
import { BEAM, type SpecialScene } from "../special-places.js";
import type { SpecialMesh } from "../special-models.js";
import { TOWN_DUSK } from "../town-colors.js";
import type { SharedUniforms } from "./buildings.js";
import { NIGHT_TONE_GLSL } from "./dusk.js";
import { BITS, COMMON_FRAGMENT } from "./shaders.js";
import { GROUND_DEPTH, GROUND_ORDER } from "./ground-order.js";
import { markRestDepth } from "./rest-cache.js";
import { REST_DEPTH_GLSL } from "./rest-shaders.js";
import { rgb, THEME, type ThemeColors } from "./theme.js";

/** The light of a lamp, and of the beams of the lighthouse: warm and pale, not the orange of an agent at work. */
const LAMP_LIGHT = "#fff0c2";
const BEAM_LIGHT = "#f3f1dc";

const HIDE = /* glsl */ `
  int state = int(aState + 0.5);
  if ((state & (STATE_HIDDEN | STATE_DIMMED)) != 0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
`;

export const SPECIAL_SOLID_VERTEX = /* glsl */ `
${BITS}
${NIGHT_TONE_GLSL}
attribute vec3 aColor;
attribute vec2 aLook;   // how much of a lamp it is, and the number of its site (bytes as 0 .. 1)
attribute float aState; // state of the city the place belongs to

uniform vec3 uSilhouette;
uniform vec3 uLamp;
uniform float uDusk;
uniform float uNight;
uniform float uFine;    // 0 at the lowest graphics level: no light

varying vec3 vView;
flat varying vec3 vColor;
flat varying float vLit;

void main() {
${HIDE}
  vec4 view = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  vView = view.xyz;
  vec3 color = mix(nightTone(aColor), uSilhouette, uDusk);
  // A lamp is on at night, and dimmed while a lens asks.
  float lit = aLook.x * max(uNight, uDusk) * (1.0 - 0.6 * uDusk) * uFine;
  vColor = mix(color, mix(aColor, uLamp, 0.7), lit);
  vLit = lit;
}
`;

export const SPECIAL_SOLID_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
uniform vec3 uLightDir;
uniform float uDusk;

varying vec3 vView;
flat varying vec3 vColor;
flat varying float vLit;

void main() {
  vec3 normal = normalize(transpose(mat3(viewMatrix)) * normalize(cross(dFdx(vView), dFdy(vView))));
  float light = 0.56 + 0.44 * (0.5 + 0.5 * dot(normal, uLightDir));
  float shade = mix(mix(light, 0.7 + 0.3 * light, uDusk), 1.0, vLit);
  gl_FragColor = vec4(applyFog(vColor * shade, length(vView)), 1.0);
}
`;

export const SPECIAL_PAINT_VERTEX = /* glsl */ `
${BITS}
${NIGHT_TONE_GLSL}
attribute vec3 aColor;
attribute vec2 aLook;
attribute float aState;

uniform vec3 uGroundDusk;
uniform float uDusk;
uniform float uNight;
uniform float uFine;

varying float vDistance;
flat varying vec3 vColor;

void main() {
${HIDE}
  vec4 view = viewMatrix * vec4(position.x, 0.0, position.z, 1.0);
  gl_Position = projectionMatrix * view;
  vDistance = length(view.xyz);
  // At night the ground is darker than what stands on it, like the streets under the buildings.
  vec3 night = nightTone(aColor) * (1.0 - 0.3 * uNight);
  // In the light of the floodlights: nearly the colour of the day.
  night = mix(night, aColor * 0.9, aLook.x * uNight * uFine);
  vColor = mix(night, mix(uGroundDusk, night, 0.1), uDusk);
}
`;

export const SPECIAL_PAINT_FRAGMENT = /* glsl */ `
${COMMON_FRAGMENT}
varying float vDistance;
flat varying vec3 vColor;

void main() {
  gl_FragColor = vec4(applyFog(vColor, vDistance), 1.0);
}
`;

export const SPECIAL_BEAM_VERTEX = /* glsl */ `
attribute float aFade; // 1 at the lamp .. 0 at the far end

varying float vFade;
varying float vDistance;

void main() {
  vec4 view = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  vFade = aFade;
  vDistance = length(view.xyz);
}
`;

export const SPECIAL_BEAM_FRAGMENT = /* glsl */ `
${REST_DEPTH_GLSL}
uniform vec3 uBeam;
uniform float uNight;
uniform float uDusk;
uniform float uFogNear;
uniform float uFogFar;

varying float vFade;
varying float vDistance;

void main() {
  restDepth();
  float strength = vFade * vFade * 0.34 * uNight * (1.0 - uDusk) * (1.0 - smoothstep(uFogNear, uFogFar, vDistance) * 0.7);
  if (strength < 0.003) discard;
  gl_FragColor = vec4(uBeam * strength, 1.0);
}
`;

export class SpecialPlacesLayer {
  readonly group = new Group();

  private readonly paint: Mesh;
  private readonly solid: Mesh;
  private readonly beams: Mesh | null = null;
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: ShaderMaterial[] = [];
  private readonly fine: IUniform<number> = { value: 1 };
  private readonly night: IUniform<number>;
  private readonly dusk: IUniform<number>;
  /** State per vertex of each mesh, and the site each vertex belongs to. */
  private readonly states: { attribute: BufferAttribute; site: Uint8Array; data: Uint8Array }[] = [];
  private readonly siteState: Uint8Array;
  private plain = false;
  private inView = true;

  constructor(
    private readonly scene: SpecialScene,
    shared: SharedUniforms,
    colors: ThemeColors,
  ) {
    this.night = shared["uNight"] as IUniform<number>;
    this.dusk = shared["uDusk"] as IUniform<number>;
    this.siteState = new Uint8Array(scene.sites.length);
    const light = { value: new Vector3(...THEME.lightDirection).normalize() };
    const material = (vertexShader: string, fragmentShader: string, uniforms: Record<string, IUniform>, extra: Partial<ConstructorParameters<typeof ShaderMaterial>[0]> = {}) => {
      const m = new ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...shared, ...uniforms }, ...extra });
      this.materials.push(m);
      return m;
    };
    const mesh = (built: SpecialMesh, m: ShaderMaterial, renderOrder: number): Mesh => {
      const geometry = new BufferGeometry();
      const vertices = built.position.length / 3;
      const site = new Uint8Array(vertices);
      for (let v = 0; v < vertices; v++) site[v] = built.look[v * 2 + 1]!;
      const data = new Uint8Array(vertices);
      const state = new BufferAttribute(data, 1);
      state.setUsage(DynamicDrawUsage);
      geometry.setIndex(new BufferAttribute(built.index, 1));
      geometry.setAttribute("position", new BufferAttribute(built.position, 3));
      geometry.setAttribute("aColor", new BufferAttribute(built.color, 3, true));
      geometry.setAttribute("aLook", new BufferAttribute(built.look, 2, true));
      geometry.setAttribute("aState", state);
      this.states.push({ attribute: state, site, data });
      const out = new Mesh(geometry, m);
      out.frustumCulled = false;
      out.matrixAutoUpdate = false;
      out.renderOrder = renderOrder;
      this.geometries.push(geometry);
      this.group.add(out);
      return out;
    };

    this.paint = mesh(
      scene.flat,
      material(SPECIAL_PAINT_VERTEX, SPECIAL_PAINT_FRAGMENT, { uGroundDusk: colors.dusk(TOWN_DUSK.green), uFine: this.fine }, { ...GROUND_DEPTH, side: DoubleSide }),
      // After the plates and the green; like them after everything that stands (`ground-order.ts`).
      GROUND_ORDER.places,
    );
    this.solid = mesh(
      scene.solid,
      material(
        SPECIAL_SOLID_VERTEX,
        SPECIAL_SOLID_FRAGMENT,
        { uSilhouette: colors.dusk(TOWN_DUSK.tree), uLamp: { value: rgb(LAMP_LIGHT) }, uLightDir: light, uFine: this.fine },
        // Canvas, pennants and roofs are thin and seen from both sides.
        { side: DoubleSide },
      ),
      0,
    );

    if (scene.beams.length > 0) {
      const position: number[] = [];
      const fade: number[] = [];
      const index: number[] = [];
      for (const b of scene.beams) {
        const ex = b.x + b.dx * b.length;
        const ez = b.z + b.dz * b.length;
        const spread = (BEAM.spread * b.length) / BEAM.length;
        const rise = (BEAM.rise * b.length) / BEAM.length;
        // Two faces that cross: one level (seen from above), one upright (seen from the side).
        const base = position.length / 3;
        position.push(b.x, b.y, b.z, ex - b.dz * spread, b.y, ez + b.dx * spread, ex + b.dz * spread, b.y, ez - b.dx * spread);
        position.push(b.x, b.y, b.z, ex, b.y - rise, ez, ex, b.y + rise, ez);
        fade.push(1, 0, 0, 1, 0, 0);
        index.push(base, base + 1, base + 2, base + 3, base + 4, base + 5);
      }
      const geometry = new BufferGeometry();
      geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1));
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
      geometry.setAttribute("aFade", new BufferAttribute(new Float32Array(fade), 1));
      this.geometries.push(geometry);
      const beams = new Mesh(geometry, material(SPECIAL_BEAM_VERTEX, SPECIAL_BEAM_FRAGMENT, { uBeam: { value: rgb(BEAM_LIGHT) } }, { transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }));
      beams.frustumCulled = false;
      beams.matrixAutoUpdate = false;
      // After everything that stands, before the arcs and the names.
      beams.renderOrder = 5;
      // Drawn anew in a frame of the city at rest; it reads the kept depth itself.
      markRestDepth(beams);
      this.group.add(beams);
      this.beams = beams;
    }
    this.show();
  }

  /** Special places drawn. */
  get count(): number {
    return this.scene.sites.length;
  }

  /** Triangles of the paint and of everything that stands, at the level in force. */
  get triangles(): number {
    const { flat, solid } = this.scene;
    return ((this.plain ? flat.plain : flat.index.length) + (this.plain ? solid.plain : solid.index.length)) / 3;
  }

  /** A place follows the state of its city. The lighthouse belongs to no city and stays. */
  setStates(states: Uint8Array | null): void {
    let changed = false;
    this.scene.sites.forEach((s, k) => {
      const value = states && s.owner >= 0 ? (states[s.owner] ?? 0) : 0;
      if (this.siteState[k] !== value) {
        this.siteState[k] = value;
        changed = true;
      }
    });
    if (!changed) return;
    for (const { attribute, site, data } of this.states) {
      for (let v = 0; v < data.length; v++) data[v] = this.siteState[site[v]!]!;
      attribute.needsUpdate = true;
    }
  }

  /** Graphics level: the lowest draws the plain form of every place and no light. */
  setDetail(plain: boolean): void {
    this.plain = plain;
    this.fine.value = plain ? 0 : 1;
    const { flat, solid } = this.scene;
    this.paint.geometry.setDrawRange(0, plain ? flat.plain : Infinity);
    this.solid.geometry.setDrawRange(0, plain ? solid.plain : Infinity);
    this.show();
  }

  /** Notes whether any place can be seen. */
  applyView(planes: ArrayLike<number>): void {
    const b = this.scene.bounds;
    this.inView = !!b && boxInFrustum(planes, b.minX, b.minZ, b.maxX, b.maxZ, b.height);
    this.show();
  }

  /** Before a frame: the beams are drawn only while the night shows them. */
  beforeRender(): void {
    if (this.beams) this.beams.visible = this.inView && !this.plain && this.night.value > 0.01 && this.dusk.value < 0.99;
  }

  private show(): void {
    this.paint.visible = this.inView && this.scene.flat.index.length > 0;
    this.solid.visible = this.inView && this.scene.solid.index.length > 0;
    this.beforeRender();
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
