/**
 * The agent's trail in the 3D city (`render/trail.ts`): five small instanced meshes, one material each, never one per
 * building.
 *
 *   glows    the light cone, as three meshes over the same buildings: a pool of warm light on the ground, strongest at
 *            the walls; a glow that rises behind and above what was read (it stands behind its building as seen from
 *            the eye, so it never lies over it); and rays on the ground from what was read to what its light reaches,
 *            thinning as they widen
 *   prints   a ring around the foot of a building the agent read; a fresh one sends out a second ring that fades
 *   floors   a lit band around a building at the height of a member that was read
 *
 * Every mark keeps a few pixels of size, so it reads from the overview as well as up close. Marks lie flat on the map
 * from above as everything else (only the projection changes). Nothing is written to the depth buffer by the ground
 * marks; nothing is picked. `set` writes the buffers when the picture or the states change; a frame of the pulse only
 * moves one uniform.
 */

import {
  BoxGeometry,
  BufferAttribute,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  type IUniform,
} from "three";
import type { CityIndex } from "../city-index.js";
import { bodyHeightOf } from "../cutaway.js";
import { grownHeight, type GrowthShare } from "../growth.js";
import { NodeState } from "../types.js";
import {
  TRAIL_FLOORS_MAX,
  TRAIL_GLOW_BEAM,
  TRAIL_GLOW_COLOR,
  TRAIL_GLOW_CORE,
  TRAIL_GLOW_REACH,
  TRAIL_GLOW_RISE,
  TRAIL_GLOW_STRENGTH,
  TRAIL_GLOWS_MAX,
  TRAIL_PRINTS_MAX,
  TRAIL_PULSE_MS,
  TRAIL_RAY_STRENGTH,
  trailAlpha,
  trailColor,
  trailPulses,
  trailRayFade,
  type TrailPicture,
} from "../trail.js";
import type { SharedUniforms } from "./buildings.js";

/** Metres per pixel at the depth of a vertex: holds for the perspective of the city and the map from above. */
const PIXEL = /* glsl */ `
uniform float uViewportH;
float metresPerPixel(vec4 clip) {
  return max(1e-4, abs(clip.w) * 2.0 / (uViewportH * projectionMatrix[1][1]));
}
`;

/** How far the pool of a building reaches, in metres: a share of its size, and never less than a few pixels. */
const REACH = /* glsl */ `
float reachOf(vec4 rect, float wpp, float share) {
  return max(max(4.0, 0.75 * max(rect.z, rect.w)), 22.0 * wpp) * share;
}
`;

const GLOW_VERTEX = /* glsl */ `
${PIXEL}
${REACH}
attribute vec4 aRect;      // centre x, z, width, depth
attribute vec4 aLight;     // strength, reach (share), rise (share), height of the building
varying vec2 vLocal;
flat varying vec2 vHalf;
flat varying float vReach;
flat varying float vStrength;
flat varying float vFar;   // 0 from close by, 1 where the pool is only the few pixels it keeps from afar
void main() {
  vec2 half_ = aRect.zw * 0.5;
  float wpp = metresPerPixel(projectionMatrix * viewMatrix * vec4(aRect.x, 0.0, aRect.y, 1.0));
  float reach = reachOf(aRect, wpp, aLight.y);
  vFar = smoothstep(1.0, 2.5, 22.0 * wpp / max(4.0, 0.75 * max(aRect.z, aRect.w)));
  vec2 p = position.xz * 2.0 * (half_ + reach);
  gl_Position = projectionMatrix * viewMatrix * vec4(aRect.x + p.x, 0.05, aRect.y + p.y, 1.0);
  vLocal = p;
  vHalf = half_;
  vReach = reach;
  vStrength = aLight.x;
}
`;

const GLOW_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uCore;
uniform float uDusk;
varying vec2 vLocal;
flat varying vec2 vHalf;
flat varying float vReach;
flat varying float vStrength;
flat varying float vFar;
void main() {
  vec2 q = abs(vLocal) - vHalf;
  float outside = length(max(q, 0.0));
  // Light that falls on the ground from the walls: brightest there, with a long soft edge. From afar, where the
  // pool is a few pixels, it is a full patch instead: there the eye reads how far the light reaches, not how it falls.
  float t = clamp(outside / vReach, 0.0, 1.0);
  float fall = mix((1.0 - t) * (1.0 - t), 1.0 - smoothstep(0.2, 1.0, t), vFar);
  float a = fall * vStrength * mix(0.8, 0.86, uDusk);
  if (a < 0.004) discard;
  float wall = (1.0 - t) * (1.0 - t);
  gl_FragColor = vec4(mix(uColor, uCore, 0.55 * wall * wall * vStrength * (1.0 - vFar)), a);
  #include <colorspace_fragment>
}
`;

// The glow that rises: a quad that stands upright behind the building as the eye sees it, as wide as the building
// and its pool. The building is in front of all of it, so its walls, bands and colours stay as they are.
const RISE_VERTEX = /* glsl */ `
${PIXEL}
${REACH}
attribute vec4 aRect;
attribute vec4 aLight;
varying vec2 vAt;          // metres from the axis, metres above the ground
flat varying vec4 vShape;  // half width of the quad, half width of the building, its height, the rise above it
flat varying vec3 vBeam;   // strength, strength of the beam in the middle (what was read), its half width in metres
void main() {
  if (aLight.z <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 half_ = aRect.zw * 0.5;
  float wpp = metresPerPixel(projectionMatrix * viewMatrix * vec4(aRect.x, 0.0, aRect.y, 1.0));
  float reach = reachOf(aRect, wpp, aLight.y);
  float top = aLight.w;
  // From afar a beacon over the roofs around it, from close by a glow above its own roof.
  float rise = max(max(9.0, 0.7 * top), 110.0 * wpp) * aLight.z;
  vec2 away = aRect.xy - cameraPosition.xz;
  float far = length(away);
  away = far > 1e-3 ? away / far : vec2(0.0, -1.0);
  vec2 side = vec2(-away.y, away.x);
  float body = dot(abs(side), half_);
  float halfW = body + 0.45 * reach;
  vec2 foot = aRect.xy + away * dot(abs(away), half_) + side * (position.x * 2.0 * halfW);
  float y = position.y * (top + rise);
  gl_Position = projectionMatrix * viewMatrix * vec4(foot.x, y, foot.y, 1.0);
  vAt = vec2(position.x * 2.0 * halfW, y);
  vShape = vec4(halfW, body, top, rise);
  vBeam = vec3(aLight.x, step(0.99, aLight.z) * aLight.x, max(0.4, 2.0 * wpp));
}
`;

const RISE_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uCore;
uniform vec3 uBeam;
uniform float uDusk;
varying vec2 vAt;
flat varying vec4 vShape;
flat varying vec3 vBeam;
void main() {
  float above = clamp((vAt.y - vShape.z) / vShape.w, 0.0, 1.0);
  // As wide as building and pool at the ground, drawn in to a soft tip above the roof.
  float width = mix(vShape.x, 0.45 * vShape.y + 0.12 * vShape.x, above);
  float x = abs(vAt.x) / max(width, 1e-3);
  float across = exp(-3.2 * x * x) * (1.0 - smoothstep(0.82, 1.0, abs(vAt.x) / vShape.x));
  float up = (1.0 - above) * (1.0 - above);
  // By day a haze: a building that stands behind it keeps its colour. At dusk it is the glow of a lamp.
  float halo = across * up * vBeam.x * mix(0.34, 0.7, uDusk);
  // What was read: a beam of light in the middle, which the eye finds over the roofs from afar.
  // By day light does not show as brightness: there the beam is a deeper colour, at dusk it is the lightest thing.
  float line = abs(vAt.x) / (vBeam.z * (1.0 - 0.5 * above));
  float beam = exp(-line * line) * (1.0 - above * above) * vBeam.y;
  float a = max(halo, beam);
  if (a < 0.004) discard;
  vec3 color = mix(uColor, uCore, 0.5 * across * up);
  gl_FragColor = vec4(mix(color, mix(uBeam, uCore, uDusk), beam), a);
  #include <colorspace_fragment>
}
`;

// Rays: a band on the ground from what was read to a building its light reaches, narrow at the start and as wide as
// that building at the end. The light thins as the band widens, so many rays make a bright star around what was read.
const RAY_VERTEX = /* glsl */ `
${PIXEL}
attribute vec4 aRay;       // from x, z, to x, z
attribute vec3 aRayLook;   // strength, width at the start and at the end in metres
varying vec2 vWorld;
flat varying vec4 vRay;
flat varying vec3 vWide;   // width at the start, at the end, strength
void main() {
  vec2 dir = aRay.zw - aRay.xy;
  float len = max(length(dir), 1e-3);
  dir /= len;
  vec2 n = vec2(-dir.y, dir.x);
  float w0 = max(aRayLook.y, 3.0 * metresPerPixel(projectionMatrix * viewMatrix * vec4(aRay.x, 0.0, aRay.y, 1.0)));
  float w1 = max(aRayLook.z, 5.5 * metresPerPixel(projectionMatrix * viewMatrix * vec4(aRay.z, 0.0, aRay.w, 1.0)));
  w1 = max(w1, w0);
  float t = position.z + 0.5;
  vec2 p = mix(aRay.xy, aRay.zw, t) + n * position.x * mix(w0, w1, t);
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.07, p.y, 1.0);
  vWorld = p;
  vRay = aRay;
  vWide = vec3(w0, w1, aRayLook.x);
}
`;

const RAY_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uDusk;
varying vec2 vWorld;
flat varying vec4 vRay;
flat varying vec3 vWide;
void main() {
  vec2 dir = vRay.zw - vRay.xy;
  float len = max(length(dir), 1e-3);
  dir /= len;
  vec2 rel = vWorld - vRay.xy;
  float t = clamp(dot(rel, dir) / len, 0.0, 1.0);
  float width = mix(vWide.x, vWide.y, t);
  float u = abs(dot(rel, vec2(-dir.y, dir.x))) / (0.5 * width);
  // Soft across, as light is: no line with an edge.
  float across = max(0.0, 1.0 - u * u);
  across *= across;
  // The same light over a wider band: it thins, but a far end is still seen.
  float thin = mix(vWide.x / width, 1.0, 0.3);
  float a = across * thin * vWide.z * mix(0.46, 0.4, uDusk);
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}
`;

const PRINT_VERTEX = /* glsl */ `
${PIXEL}
attribute vec4 aRect;
attribute vec3 aColor;
attribute vec3 aColor2;
attribute vec4 aLook;      // alpha, pulse (fresh), dashed (earlier state), unused
varying vec2 vLocal;
flat varying vec2 vHalf;
flat varying float vGap;
flat varying float vWidth;
flat varying float vWpp;
flat varying vec3 vColor;
flat varying vec3 vColor2;
flat varying vec4 vLook;
void main() {
  vec2 half_ = aRect.zw * 0.5;
  float wpp = metresPerPixel(projectionMatrix * viewMatrix * vec4(aRect.x, 0.0, aRect.y, 1.0));
  vGap = max(0.35, 1.5 * wpp);
  vWidth = max(0.75, 3.2 * wpp);
  float reach = vGap + vWidth + max(3.0, 12.0 * wpp) * step(0.5, aLook.y);
  vec2 p = position.xz * 2.0 * (half_ + reach);
  gl_Position = projectionMatrix * viewMatrix * vec4(aRect.x + p.x, 0.12, aRect.y + p.y, 1.0);
  vLocal = p;
  vHalf = half_;
  vWpp = wpp;
  vColor = aColor;
  vColor2 = aColor2;
  vLook = aLook;
}
`;

const PRINT_FRAGMENT = /* glsl */ `
uniform float uPhase;      // 0..1 through one pulse; below 0: no pulse
varying vec2 vLocal;
flat varying vec2 vHalf;
flat varying float vGap;
flat varying float vWidth;
flat varying float vWpp;
flat varying vec3 vColor;
flat varying vec3 vColor2;
flat varying vec4 vLook;
float boxDistance(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  float d = boxDistance(vLocal, vHalf, min(vGap, min(vHalf.x, vHalf.y)));
  float aa = max(vWpp, 1e-3);
  float ring = smoothstep(vGap - aa, vGap, d) * (1.0 - smoothstep(vGap + vWidth, vGap + vWidth + aa, d));
  // Two agents: the right half in the colour of the second.
  vec3 color = vLocal.x > 0.0 ? vColor2 : vColor;
  float a = ring * vLook.x;
  if (vLook.z > 0.5) {
    float along = abs(vLocal.x) / vHalf.x > abs(vLocal.y) / vHalf.y ? vLocal.y : vLocal.x;
    a *= step(0.45, fract(along / max(2.0, 9.0 * vWpp)));
  }
  // A fresh footprint: a soft halo under the ring, and a second ring that leaves it and fades.
  if (vLook.y > 0.5) {
    float halo = (1.0 - smoothstep(vGap + vWidth, vGap + vWidth + 6.0 * vWpp, d)) * smoothstep(0.0, vGap, d);
    a = max(a, 0.35 * halo);
    if (uPhase >= 0.0) {
      float out_ = vGap + vWidth + uPhase * max(3.0, 11.0 * vWpp);
      float wave = 1.0 - smoothstep(0.5 * vWpp, 2.0 * vWpp, abs(d - out_));
      a = max(a, wave * (1.0 - uPhase));
    }
  }
  if (a < 0.01) discard;
  gl_FragColor = vec4(color, a);
  #include <colorspace_fragment>
}
`;

const FLOOR_VERTEX = /* glsl */ `
${PIXEL}
attribute vec4 aRect;
attribute vec2 aSpan;      // bottom, top in metres
attribute vec3 aColor;
attribute vec2 aLook;      // alpha, dashed
varying vec3 vWorld;
flat varying vec3 vColor;
flat varying vec2 vLook;
void main() {
  vec4 mid = projectionMatrix * viewMatrix * vec4(aRect.x, 0.5 * (aSpan.x + aSpan.y), aRect.y, 1.0);
  float wpp = metresPerPixel(mid);
  float proud = max(0.12, 1.2 * wpp);
  float height = max(aSpan.y - aSpan.x, max(0.5, 2.5 * wpp));
  float middle = 0.5 * (aSpan.x + aSpan.y);
  vec3 p = vec3(
    aRect.x + position.x * (aRect.z + 2.0 * proud),
    middle + position.y * height,
    aRect.y + position.z * (aRect.w + 2.0 * proud));
  vWorld = p;
  vColor = aColor;
  vLook = aLook;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const FLOOR_FRAGMENT = /* glsl */ `
varying vec3 vWorld;
flat varying vec3 vColor;
flat varying vec2 vLook;
void main() {
  float a = vLook.x;
  if (vLook.y > 0.5) a *= 0.25 + 0.75 * step(0.5, fract((vWorld.x + vWorld.z + vWorld.y) / 2.2));
  // Lighter than the colour of the agent: a band of light, not a painted storey.
  gl_FragColor = vec4(mix(vColor, vec3(1.0), 0.18), a);
  #include <colorspace_fragment>
}
`;

const QUAD_INDEX = new Uint16Array([0, 2, 3, 0, 3, 1]);
const QUAD_POSITION = new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]);

/** A quad that stands: x across (-0.5 to 0.5), y from the ground (0) to its top (1). */
const UPRIGHT_POSITION = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]);

function quad(): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setIndex(new BufferAttribute(QUAD_INDEX, 1));
  g.setAttribute("position", new BufferAttribute(QUAD_POSITION, 3));
  g.instanceCount = 0;
  return g;
}

function attribute(geometry: InstancedBufferGeometry, name: string, count: number, size: number): InstancedBufferAttribute {
  const a = new InstancedBufferAttribute(new Float32Array(count * size), size);
  a.setUsage(DynamicDrawUsage);
  geometry.setAttribute(name, a);
  return a;
}

export class TrailLayer {
  readonly group = new Group();
  prints = 0;
  floors = 0;
  glows = 0;
  /** Rays drawn from what was read to what its light reaches. */
  rays = 0;
  private fresh = false;

  private readonly glowGeometry = quad();
  private readonly riseGeometry = new InstancedBufferGeometry();
  private readonly rayGeometry = quad();
  private readonly printGeometry = quad();
  private readonly floorGeometry = new InstancedBufferGeometry();
  private readonly materials: ShaderMaterial[] = [];
  private readonly meshes: Mesh[];
  private readonly glowRect: InstancedBufferAttribute;
  private readonly glowLight: InstancedBufferAttribute;
  private readonly rayLine: InstancedBufferAttribute;
  private readonly rayLook: InstancedBufferAttribute;
  private readonly printRect: InstancedBufferAttribute;
  private readonly printColor: InstancedBufferAttribute;
  private readonly printColor2: InstancedBufferAttribute;
  private readonly printLook: InstancedBufferAttribute;
  private readonly floorRect: InstancedBufferAttribute;
  private readonly floorSpan: InstancedBufferAttribute;
  private readonly floorColor: InstancedBufferAttribute;
  private readonly floorLook: InstancedBufferAttribute;
  private readonly phase: IUniform<number> = { value: -1 };
  /** The share of its height every building has while a build-up runs (`setGrowth`); null: everything stands. */
  private share: GrowthShare | null = null;
  /** The building of each glow and of each band on a facade as written, and the band when its building stands. */
  private glowNodes: number[] = [];
  private floorNodes: number[] = [];
  private floorFull: number[] = [];

  constructor(
    private readonly index: CityIndex,
    shared: SharedUniforms,
    /** Height of the drawing buffer in pixels (the renderer keeps it current). */
    viewportH: IUniform<number>,
  ) {
    const dusk = shared["uDusk"]!;
    this.glowRect = attribute(this.glowGeometry, "aRect", TRAIL_GLOWS_MAX, 4);
    this.glowLight = attribute(this.glowGeometry, "aLight", TRAIL_GLOWS_MAX, 4);
    // The glow that rises stands over the same buildings: it shares their numbers.
    this.riseGeometry.setIndex(new BufferAttribute(QUAD_INDEX, 1));
    this.riseGeometry.setAttribute("position", new BufferAttribute(UPRIGHT_POSITION, 3));
    this.riseGeometry.setAttribute("aRect", this.glowRect);
    this.riseGeometry.setAttribute("aLight", this.glowLight);
    this.riseGeometry.instanceCount = 0;
    this.rayLine = attribute(this.rayGeometry, "aRay", TRAIL_GLOWS_MAX, 4);
    this.rayLook = attribute(this.rayGeometry, "aRayLook", TRAIL_GLOWS_MAX, 3);
    this.printRect = attribute(this.printGeometry, "aRect", TRAIL_PRINTS_MAX, 4);
    this.printColor = attribute(this.printGeometry, "aColor", TRAIL_PRINTS_MAX, 3);
    this.printColor2 = attribute(this.printGeometry, "aColor2", TRAIL_PRINTS_MAX, 3);
    this.printLook = attribute(this.printGeometry, "aLook", TRAIL_PRINTS_MAX, 4);
    const box = new BoxGeometry(1, 1, 1);
    this.floorGeometry.setIndex(box.index);
    this.floorGeometry.setAttribute("position", box.getAttribute("position"));
    this.floorRect = attribute(this.floorGeometry, "aRect", TRAIL_FLOORS_MAX, 4);
    this.floorSpan = attribute(this.floorGeometry, "aSpan", TRAIL_FLOORS_MAX, 2);
    this.floorColor = attribute(this.floorGeometry, "aColor", TRAIL_FLOORS_MAX, 3);
    this.floorLook = attribute(this.floorGeometry, "aLook", TRAIL_FLOORS_MAX, 2);
    this.floorGeometry.instanceCount = 0;

    const material = (vertexShader: string, fragmentShader: string, uniforms: Record<string, IUniform>, depthWrite = false) => {
      const m = new ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite, side: DoubleSide });
      this.materials.push(m);
      return m;
    };
    // A uniform colour is converted from sRGB by `Color`; the fragment converts back for the screen.
    const light = { uColor: { value: new Color(TRAIL_GLOW_COLOR) }, uCore: { value: new Color(TRAIL_GLOW_CORE) }, uBeam: { value: new Color(TRAIL_GLOW_BEAM) }, uDusk: dusk, uViewportH: viewportH };
    const glow = new Mesh(this.glowGeometry, material(GLOW_VERTEX, GLOW_FRAGMENT, light));
    glow.renderOrder = -8;
    const ray = new Mesh(this.rayGeometry, material(RAY_VERTEX, RAY_FRAGMENT, light));
    ray.renderOrder = -7.6;
    const rise = new Mesh(this.riseGeometry, material(RISE_VERTEX, RISE_FRAGMENT, light));
    rise.renderOrder = -7;
    const print = new Mesh(this.printGeometry, material(PRINT_VERTEX, PRINT_FRAGMENT, { uPhase: this.phase, uViewportH: viewportH }));
    print.renderOrder = -6;
    const floor = new Mesh(this.floorGeometry, material(FLOOR_VERTEX, FLOOR_FRAGMENT, { uViewportH: viewportH }));
    floor.renderOrder = 2;
    this.meshes = [glow, print, floor, rise, ray];
    for (const m of this.meshes) {
      m.frustumCulled = false;
      m.visible = false;
      this.group.add(m);
    }
  }

  /** Does a fresh footprint pulse? */
  get pulsing(): boolean {
    return this.fresh;
  }

  /** The moment of the pulse (milliseconds), or null to stand still. */
  setPulse(now: number | null): void {
    this.phase.value = now === null ? -1 : (now % TRAIL_PULSE_MS) / TRAIL_PULSE_MS;
  }

  /** Writes the picture; hidden buildings take their marks along, dimmed ones make them quieter. */
  set(picture: TrailPicture | null, states: Uint8Array | null): void {
    const { city } = this.index;
    const lot = city.lot;
    const hidden = (n: number) => states !== null && (states[n]! & NodeState.Hidden) !== 0;
    const quiet = (n: number) => (states !== null && (states[n]! & NodeState.Dimmed) !== 0 ? 0.45 : 1);
    const rect = (target: InstancedBufferAttribute, k: number, n: number) => {
      const o = n * 4;
      target.setXYZW(k, lot[o]! + lot[o + 2]! / 2, lot[o + 1]! + lot[o + 3]! / 2, lot[o + 2]!, lot[o + 3]!);
    };
    const color = new Color();
    const rgbOf = (target: InstancedBufferAttribute, k: number, hex: string) => {
      color.set(hex);
      target.setXYZ(k, color.r, color.g, color.b);
    };
    const valid = (n: number) => Number.isInteger(n) && n > 0 && n < city.nodeCount && !hidden(n);

    let glows = 0;
    let rays = 0;
    let rising = 0;
    this.glowNodes = [];
    this.floorNodes = [];
    this.floorFull = [];
    for (const g of picture?.glows ?? []) {
      if (glows >= TRAIL_GLOWS_MAX || !valid(g.node)) continue;
      this.glowNodes.push(g.node);
      rect(this.glowRect, glows, g.node);
      this.glowLight.setXYZW(glows, TRAIL_GLOW_STRENGTH[g.distance] * quiet(g.node), TRAIL_GLOW_REACH[g.distance], TRAIL_GLOW_RISE[g.distance], city.height[g.node] ?? 0);
      if (TRAIL_GLOW_RISE[g.distance] > 0) rising++;
      glows++;
      // A ray from what was read to this building, while both stand.
      const from = g.from;
      if (from === undefined || from === g.node || !valid(from) || g.distance === 0) continue;
      const a = from * 4;
      const b = g.node * 4;
      this.rayLine.setXYZW(rays, lot[a]! + lot[a + 2]! / 2, lot[a + 1]! + lot[a + 3]! / 2, lot[b]! + lot[b + 2]! / 2, lot[b + 1]! + lot[b + 3]! / 2);
      this.rayLook.setXYZ(rays, TRAIL_RAY_STRENGTH[g.distance] * quiet(g.node) * quiet(from), Math.max(2, 0.5 * Math.min(lot[a + 2]!, lot[a + 3]!)), 0.8 * Math.max(lot[b + 2]!, lot[b + 3]!) + 2);
      rays++;
    }
    let prints = 0;
    for (const p of picture?.prints ?? []) {
      if (prints >= TRAIL_PRINTS_MAX || !valid(p.node)) continue;
      rect(this.printRect, prints, p.node);
      rgbOf(this.printColor, prints, trailColor(p.color, p.stale));
      rgbOf(this.printColor2, prints, trailColor(p.color2 ?? p.color, p.stale));
      this.printLook.setXYZW(prints, trailAlpha(p.age) * quiet(p.node), p.age === "fresh" && !p.stale ? 1 : 0, p.stale ? 1 : 0, 0);
      prints++;
    }
    let floors = 0;
    for (const f of picture?.floors ?? []) {
      if (floors >= TRAIL_FLOORS_MAX || !valid(f.node)) continue;
      const body = bodyHeightOf(city, f.node);
      if (!(body > 0)) continue;
      rect(this.floorRect, floors, f.node);
      this.floorSpan.setXY(floors, body * (1 - Math.min(1, f.to)), body * (1 - Math.max(0, f.from)));
      this.floorNodes.push(f.node);
      this.floorFull.push(this.floorSpan.getX(floors), this.floorSpan.getY(floors));
      rgbOf(this.floorColor, floors, trailColor(f.color, f.stale));
      this.floorLook.setXY(floors, trailAlpha(f.age) * 0.9 * quiet(f.node), f.stale ? 1 : 0);
      floors++;
    }

    // Many rays: each a little fainter.
    const fade = trailRayFade(rays);
    if (fade < 1) for (let k = 0; k < rays; k++) this.rayLook.setX(k, this.rayLook.getX(k) * fade);
    this.glows = glows;
    this.rays = rays;
    this.prints = prints;
    this.floors = floors;
    this.fresh = trailPulses(picture) && prints > 0;
    this.writeGrowth();
    // The glow that rises is drawn over all buildings of the cone and collapses where nothing rises.
    const counts = [glows, prints, floors, rising > 0 ? glows : 0, rays];
    for (const [k, geometry] of [this.glowGeometry, this.printGeometry, this.floorGeometry, this.riseGeometry, this.rayGeometry].entries()) {
      geometry.instanceCount = counts[k]!;
      for (const a of Object.values(geometry.attributes)) if (a instanceof InstancedBufferAttribute) a.needsUpdate = true;
      this.meshes[k]!.visible = counts[k]! > 0;
    }
  }

  /**
   * A build-up runs (`share`: the share of its height every building has now) or is over (null): the light at a
   * building reaches as high as the building is, and a band on its facade is at most as high as its walls are.
   * Footprints and rays lie on the ground. Called with every frame of a build-up; uploads only if a height changed.
   */
  setGrowth(share: GrowthShare | null): void {
    this.share = share;
    const [light, span] = this.writeGrowth();
    if (light) this.glowLight.needsUpdate = true;
    if (span) this.floorSpan.needsUpdate = true;
  }

  /** The heights from those of the buildings and the build-up; whether one of the glows changed, and one of the bands. */
  private writeGrowth(): [boolean, boolean] {
    const { city } = this.index;
    const share = this.share;
    let light = false;
    this.glowNodes.forEach((node, k) => {
      const full = city.height[node] ?? 0;
      const top = Math.fround(share ? full * share(node) : full);
      if (this.glowLight.getW(k) === top) return;
      this.glowLight.setW(k, top);
      light = true;
    });
    let span = false;
    this.floorNodes.forEach((node, k) => {
      const s = share ? share(node) : 1;
      const body = bodyHeightOf(city, node);
      const from = s < 1 ? Math.fround(grownHeight(this.floorFull[k * 2]!, body, s)) : this.floorFull[k * 2]!;
      const to = s < 1 ? Math.fround(grownHeight(this.floorFull[k * 2 + 1]!, body, s)) : this.floorFull[k * 2 + 1]!;
      if (this.floorSpan.getX(k) === from && this.floorSpan.getY(k) === to) return;
      this.floorSpan.setXY(k, from, to);
      span = true;
    });
    return [light, span];
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    this.glowGeometry.dispose();
    this.riseGeometry.dispose();
    this.rayGeometry.dispose();
    this.printGeometry.dispose();
    this.floorGeometry.dispose();
  }
}
