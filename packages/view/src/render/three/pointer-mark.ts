/**
 * The mark of the node another part of the window points at (`CityRenderer.setPointer`, `render/pointer-mark.ts`):
 * a beacon over the roof (a beam, an arrowhead, a ring of a least size, a ping) and, for an area, a thick outline of
 * its plate. Two meshes of one quad each; everything they need is in uniforms, so a change of the target writes a few
 * numbers and no buffer at all. Neither reads nor writes the depth buffer: the mark shows through what stands in front
 * of its building. Not nodes: nothing is picked.
 *
 * The tint of the building and of the plate is drawn by their own shaders from the shared uniforms `uPointer`,
 * `uPointerPlate` and `uPointColor` (`building-shaders.ts`, `shaders.ts`); this layer only sets them.
 */

import { BufferAttribute, BufferGeometry, Group, Mesh, ShaderMaterial, Vector4, type IUniform } from "three";
import type { GrowthShare } from "../growth.js";
import { AREA_BEACON, POINTER, type PointerTarget } from "../pointer-mark.js";
import { rgb } from "./theme.js";
import type { SharedUniforms } from "./buildings.js";

const f = (n: number): string => n.toFixed(2);

/** Largest ring around a building that is large on screen: by then its tint speaks for itself. */
const RING_MAX_PX = 90;

const BEACON_VERTEX = /* glsl */ `
uniform vec2 uViewport;   // CSS pixels of the canvas
uniform vec4 uAnchor;     // where the beacon stands (x, height, z) and the size of the target in metres
uniform float uArea;      // 1: an area, whose beacon fades as it grows on screen
uniform float uOn;
varying vec2 vPx;         // CSS pixels from the anchor, y up
flat varying float vRing; // radius of the ring in CSS pixels
flat varying float vShow;
void main() {
  vec4 clip = projectionMatrix * viewMatrix * vec4(uAnchor.xyz, 1.0);
  float wpp = abs(clip.w) * 2.0 / (max(uViewport.y, 1.0) * projectionMatrix[1][1]);
  float sizePx = uAnchor.w / max(wpp, 1e-5);
  float show = uArea > 0.5 ? 1.0 - smoothstep(${f(AREA_BEACON.from)}, ${f(AREA_BEACON.to)}, sizePx) : 1.0;
  if (uOn < 0.5 || show <= 0.004 || clip.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float ring = uArea > 0.5 ? ${f(POINTER.ringMinPx)} : clamp(sizePx * 0.62 + 4.0, ${f(POINTER.ringMinPx)}, ${f(RING_MAX_PX)});
  float reach = max(ring * ${f(POINTER.pingGrow)}, ${f(POINTER.headWidthPx)}) + 4.0;
  float top = ring + ${f(POINTER.gapPx + POINTER.headHeightPx + POINTER.beamPx)} + 4.0;
  vec2 px = vec2(position.x * reach, position.y < 0.0 ? -reach : top);
  // Over everything: the depth of the middle of the clip space, whatever the distance.
  gl_Position = vec4(clip.xy + px * 2.0 / uViewport * clip.w, 0.0, clip.w);
  vPx = px;
  vRing = ring;
  vShow = show;
}
`;

const BEACON_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uRim;
uniform float uPing;      // phase of the ping 0..1, or -1 where it stands still
varying vec2 vPx;
flat varying float vRing;
flat varying float vShow;
// Distance to an arrowhead with its tip at the origin, opening upwards: negative inside.
float head(vec2 p) {
  vec2 q = vec2(abs(p.x), p.y);
  vec2 n = normalize(vec2(${f(POINTER.headHeightPx)}, ${f(-POINTER.headWidthPx / 2)}));
  return max(q.y - ${f(POINTER.headHeightPx)}, dot(q, n));
}
void main() {
  float r = vRing;
  float dRing = abs(length(vPx) - r) - ${f(POINTER.ringWidthPx / 2)};
  float tip = r + ${f(POINTER.gapPx)};
  float dHead = head(vPx - vec2(0.0, tip));
  vec2 b = vPx - vec2(0.0, tip + ${f(POINTER.headHeightPx * 0.7)});
  float dBeam = max(abs(b.x) - ${f(POINTER.beamWidthPx / 2)}, max(-b.y, b.y - ${f(POINTER.beamPx)}));
  // The beam fades towards its top, so it reads as light and not as a pole.
  float fade = 1.0 - 0.8 * smoothstep(0.0, ${f(POINTER.beamPx)}, b.y);
  float d = min(dRing, dHead);
  float solid = 1.0 - smoothstep(-0.5, 0.5, d);
  float beam = (1.0 - smoothstep(-0.5, 0.5, dBeam)) * fade;
  float inside = max(solid, beam);
  // A dark rim around every shape: it reads on meadow, roof and night alike.
  float rim = (1.0 - smoothstep(1.0, 2.6, min(d, dBeam))) * mix(1.0, fade, step(dBeam, d));
  // A soft glow around the beam and the ring.
  float glow = exp(-max(min(d, dBeam), 0.0) / 5.0) * 0.3;
  vec3 color = mix(uRim, uColor, inside);
  float a = max(inside, rim * 0.75);
  if (a < 0.5 * glow) {
    color = uColor;
    a = glow * mix(1.0, fade, step(dBeam, d));
  }
  if (uPing >= 0.0) {
    float pr = r * mix(1.0, ${f(POINTER.pingGrow)}, uPing);
    float dp = abs(length(vPx) - pr) - 1.25;
    float pa = (1.0 - smoothstep(-0.5, 0.8, dp)) * (1.0 - uPing) * 0.9;
    if (pa > a) {
      color = uColor;
      a = pa;
    }
  }
  a *= vShow;
  if (a < 0.01) discard;
  gl_FragColor = vec4(color, a);
}
`;

const OUTLINE_VERTEX = /* glsl */ `
uniform vec4 uRect;   // corner (x, z) and size of the plate in metres
uniform float uOn;
varying vec2 vLocal;  // metres from the corner
flat varying vec2 vSize;
void main() {
  if (uOn < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 q = position.xz;
  vLocal = q * uRect.zw;
  vSize = uRect.zw;
  vec4 clip = projectionMatrix * viewMatrix * vec4(uRect.x + vLocal.x, 0.05, uRect.y + vLocal.y, 1.0);
  gl_Position = clip;
}
`;

const OUTLINE_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uRim;
uniform float uPing;
varying vec2 vLocal;
flat varying vec2 vSize;
void main() {
  vec2 perPixel = fwidth(vLocal);
  float mpp = max(max(perPixel.x, perPixel.y), 1e-5);
  float edge = min(min(vLocal.x, vSize.x - vLocal.x), min(vLocal.y, vSize.y - vLocal.y)) / mpp;
  // From the edge inwards: a dark rim, the band in the pointer colour, a dark rim.
  float band = smoothstep(1.0, 2.0, edge) * (1.0 - smoothstep(${f(1.5 + POINTER.outlinePx)}, ${f(2.5 + POINTER.outlinePx)}, edge));
  float rim = 1.0 - smoothstep(${f(2.5 + POINTER.outlinePx)}, ${f(4.0 + POINTER.outlinePx)}, edge);
  // A faint wash inside, so the area reads as one even where its plate is covered.
  float wash = 0.1 * (1.0 - smoothstep(${f(4.0 + POINTER.outlinePx)}, ${f(30.0 + POINTER.outlinePx)}, edge));
  float a = max(max(band, rim * 0.8), wash);
  if (a < 0.01) discard;
  vec3 color = mix(uRim, uColor, max(band, step(rim, 0.01)));
  // The ping breathes in the outline as well.
  if (uPing >= 0.0) a *= 1.0 - 0.3 * sin(uPing * 3.14159);
  gl_FragColor = vec4(color, a);
}
`;

/**
 * The uniforms the shaders of buildings and plates read for the tint: part of the renderer's shared set from the start,
 * so every material has them. `uPointer`: middle of the lot of the pointed building (x, z) and 1 while there is one;
 * `uPointerPlate`: corner and size of the plate of a pointed area, a negative size while there is none.
 */
export function pointerUniforms(): Record<string, IUniform> {
  return {
    uPointer: { value: new Vector4(0, 0, 0, 0) },
    uPointerPlate: { value: new Vector4(0, 0, -1, -1) },
    uPointColor: { value: rgb(POINTER.color) },
  };
}

export class PointerLayer {
  readonly group = new Group();
  /** The target as drawn, or null. */
  target: PointerTarget | null = null;

  private readonly beaconGeometry: BufferGeometry;
  private readonly outlineGeometry: BufferGeometry;
  private readonly beacon: ShaderMaterial;
  private readonly outline: ShaderMaterial;
  private readonly anchor = new Vector4();
  private readonly rect = new Vector4();
  private readonly ping: IUniform<number> = { value: -1 };
  /** The share of its height every building has while a build-up runs (`setGrowth`); null: everything stands. */
  private share: GrowthShare | null = null;

  constructor(
    private readonly shared: SharedUniforms,
    viewport: IUniform,
  ) {
    const quad = (positions: number[]) => {
      const g = new BufferGeometry();
      g.setIndex(new BufferAttribute(new Uint16Array([0, 1, 3, 0, 3, 2]), 1));
      g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
      return g;
    };
    this.beaconGeometry = quad([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]);
    this.outlineGeometry = quad([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]);
    const color = { value: rgb(POINTER.color) };
    const rim = { value: rgb(POINTER.rim) };
    const on = { value: 0 };
    this.beacon = new ShaderMaterial({
      vertexShader: BEACON_VERTEX,
      fragmentShader: BEACON_FRAGMENT,
      uniforms: { uViewport: viewport, uAnchor: { value: this.anchor }, uArea: { value: 0 }, uOn: on, uColor: color, uRim: rim, uPing: this.ping },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.outline = new ShaderMaterial({
      vertexShader: OUTLINE_VERTEX,
      fragmentShader: OUTLINE_FRAGMENT,
      uniforms: { uRect: { value: this.rect }, uOn: { value: 0 }, uColor: color, uRim: rim, uPing: this.ping },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const outline = new Mesh(this.outlineGeometry, this.outline);
    const beacon = new Mesh(this.beaconGeometry, this.beacon);
    for (const mesh of [outline, beacon]) mesh.frustumCulled = false;
    // Over the city, its arcs and its names: it is what the user is looking for just now.
    outline.renderOrder = 90;
    beacon.renderOrder = 91;
    this.group.add(outline, beacon);
    // A scene built anew (another city, a restored context) starts without a mark, also in the shared uniforms.
    this.set(null);
  }

  /** Shows the mark on a target, or takes it away. Writes uniforms only. */
  set(target: PointerTarget | null): void {
    this.target = target;
    const pointer = this.shared["uPointer"]!.value as Vector4;
    const plate = this.shared["uPointerPlate"]!.value as Vector4;
    const on = target ? 1 : 0;
    this.beacon.uniforms["uOn"]!.value = on;
    this.outline.uniforms["uOn"]!.value = target?.kind === "area" ? 1 : 0;
    this.group.visible = target !== null;
    if (!target) {
      pointer.set(0, 0, 0, 0);
      plate.set(0, 0, -1, -1);
      return;
    }
    const [x, z, w, d] = target.rect;
    this.place();
    this.beacon.uniforms["uArea"]!.value = target.kind === "area" ? 1 : 0;
    this.rect.set(x, z, w, d);
    if (target.kind === "building") {
      // The building shader knows a building by the middle of its lot (`iLot.xy`).
      pointer.set(x + w / 2, z + d / 2, 1, 0);
      plate.set(0, 0, -1, -1);
    } else {
      pointer.set(0, 0, 0, 0);
      plate.set(x, z, w, d);
    }
  }

  /**
   * A build-up runs (`share`: the share of its height every building has now) or is over (null): the beacon stands on
   * the roof of its building as high as that is. Writes a uniform only.
   */
  setGrowth(share: GrowthShare | null): void {
    this.share = share;
    this.place();
  }

  /** Where the beacon stands: at the anchor of its target, on a building that rises as high as the building is. */
  private place(): void {
    const target = this.target;
    if (!target) return;
    const share = this.share && target.kind === "building" ? this.share(target.node) : 1;
    this.anchor.set(target.anchor[0], target.anchor[1] * share, target.anchor[2], target.size);
  }

  /** Phase of the ping (0..1), or null where it stands still. */
  setPing(phase: number | null): void {
    this.ping.value = phase ?? -1;
  }

  dispose(): void {
    this.beaconGeometry.dispose();
    this.outlineGeometry.dispose();
    this.beacon.dispose();
    this.outline.dispose();
  }
}
