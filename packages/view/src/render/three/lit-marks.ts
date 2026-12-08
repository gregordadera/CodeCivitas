/**
 * The marks over the few buildings a lens lights (`render/lit-marks.ts`): one instanced mesh, one material. Every mark
 * is a quad in screen space above the roof of its building, a few pixels whatever the distance; the vertex shader takes
 * it away as the building itself grows on screen, so a frame costs one draw call and nothing is computed per frame on
 * the CPU. Not nodes: nothing is picked, and the depth buffer is neither read nor written (a mark is found over a
 * building that stands in front, as a name is).
 */

import {
  BufferAttribute,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  type IUniform,
} from "three";
import type { CityIndex } from "../city-index.js";
import type { GrowthShare } from "../growth.js";
import { LIT_FEW, LIT_MARK, litMarks } from "../lit-marks.js";
import { THEME } from "./theme.js";
import type { SharedUniforms } from "./buildings.js";

const f = (n: number): string => n.toFixed(2);

const MARK_VERTEX = /* glsl */ `
uniform vec2 uViewport;    // CSS pixels of the canvas
attribute vec4 aAt;        // middle of the roof (x, height, z) and the size of the silhouette in metres
attribute vec4 aColor;     // colour the building glows in; w: 1 = hollow (its state carries a doubt)
attribute float aRoom;     // metres to the nearest mark that comes before this one
varying vec2 vPx;          // pixels from the tip: x across, y up
flat varying vec4 vColor;
flat varying float vShow;
void main() {
  vec4 clip = projectionMatrix * viewMatrix * vec4(aAt.xyz, 1.0);
  // Metres per pixel at the roof; holds for the perspective of the city and for the map from above.
  float wpp = abs(clip.w) * 2.0 / (max(uViewport.y, 1.0) * projectionMatrix[1][1]);
  float size = aAt.w / max(wpp, 1e-5);
  // Gone as the building grows on screen, and while a mark that comes first stands closer than a mark is wide.
  float show = (1.0 - smoothstep(${f(LIT_MARK.from)}, ${f(LIT_MARK.to)}, size)) * smoothstep(${f(LIT_MARK.room * 0.75)}, ${f(LIT_MARK.room)}, aRoom / max(wpp, 1e-5));
  if (show <= 0.004 || clip.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Two pixels of room around the shape for its edge.
  vec2 px = vec2(position.x * ${f(LIT_MARK.width + 4)}, ${f(LIT_MARK.gap - 2)} + position.y * ${f(LIT_MARK.height + 4)});
  gl_Position = vec4(clip.xy + px * 2.0 / uViewport * clip.w, clip.z, clip.w);
  vPx = vec2(px.x, px.y - ${f(LIT_MARK.gap)});
  vColor = aColor;
  vShow = show;
}
`;

const MARK_FRAGMENT = /* glsl */ `
uniform vec3 uHighlight;
uniform float uDusk;
varying vec2 vPx;
flat varying vec4 vColor;
flat varying float vShow;
// Distance to an arrowhead with its tip at the origin, pointing down: negative inside.
float arrow(vec2 p) {
  const float r = 1.2;
  vec2 q = vec2(abs(p.x), p.y - r * 1.6);
  vec2 n = normalize(vec2(${f(LIT_MARK.height)}, ${f(-LIT_MARK.width / 2)}));
  return max(q.y - (${f(LIT_MARK.height)} - r * 2.6), dot(q, n)) - r;
}
void main() {
  float d = arrow(vPx);
  // By day a lit building is mixed with the highlight, at dusk it glows in its own colour: so does its mark.
  vec3 color = mix(mix(vColor.rgb, uHighlight, 0.55), vColor.rgb, uDusk);
  float inside = 1.0 - smoothstep(-0.5, 0.5, d);
  // A dark edge around the shape: it reads on bright ground and on a glowing roof alike.
  float rim = 1.0 - smoothstep(0.6, 1.7, d);
  // A doubt: only the outline, with a dark middle that never reads as filled.
  float hollow = vColor.a > 0.5 ? 1.0 - smoothstep(-2.6, -1.6, d) : 0.0;
  vec3 dark = vec3(0.03, 0.045, 0.07);
  vec3 rgb = mix(dark, color, inside * (1.0 - hollow));
  float a = max(inside * mix(1.0, 0.55, hollow), rim * 0.6) * vShow;
  if (a < 0.01) discard;
  gl_FragColor = vec4(rgb, a);
  #include <colorspace_fragment>
}
`;

export class LitMarkLayer {
  readonly mesh: Mesh;
  /** Marks handed to the graphics card; how many of them show depends on the camera. */
  count = 0;

  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly at: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private readonly room: InstancedBufferAttribute;
  /** The share of its height every building has while a build-up runs (`setGrowth`); null: everything stands. */
  private share: GrowthShare | null = null;
  /** The building of each mark as written. */
  private nodes: number[] = [];

  constructor(
    private readonly index: CityIndex,
    shared: SharedUniforms,
    viewport: IUniform,
  ) {
    this.geometry.setIndex(new BufferAttribute(new Uint16Array([0, 1, 3, 0, 3, 2]), 1));
    // x across (-0.5 to 0.5), y from the tip (0) up (1).
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
    const attribute = (name: string) => {
      const a = new InstancedBufferAttribute(new Float32Array(LIT_FEW * 4), 4);
      a.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, a);
      return a;
    };
    this.at = attribute("aAt");
    this.color = attribute("aColor");
    this.room = new InstancedBufferAttribute(new Float32Array(LIT_FEW), 1);
    this.room.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aRoom", this.room);
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({
      vertexShader: MARK_VERTEX,
      fragmentShader: MARK_FRAGMENT,
      uniforms: { uViewport: viewport, uDusk: shared["uDusk"]!, uHighlight: { value: new Color(THEME.highlight) } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // Over the city and its arcs, under the names.
    this.mesh.renderOrder = 60;
  }

  /** Writes the marks for these states; `colorOf` is the colour a building has now ("#rrggbb"). */
  set(states: Uint8Array | null, colorOf: (node: number) => string): void {
    const { city } = this.index;
    const { lot, height } = city;
    const marks = litMarks(states, city.kind, lot, height, this.index.buildingCount);
    const color = new Color();
    let n = 0;
    this.nodes = [];
    for (const m of marks) {
      const o = m.node * 4;
      this.nodes.push(m.node);
      this.at.setXYZW(n, lot[o]! + lot[o + 2]! / 2, height[m.node] ?? 0, lot[o + 1]! + lot[o + 3]! / 2, m.size);
      color.set(colorOf(m.node));
      this.color.setXYZW(n, color.r, color.g, color.b, m.hollow ? 1 : 0);
      this.room.setX(n, m.room);
      n++;
    }
    this.count = n;
    this.geometry.instanceCount = n;
    this.writeGrowth();
    this.at.needsUpdate = true;
    this.color.needsUpdate = true;
    this.room.needsUpdate = true;
    this.mesh.visible = n > 0;
  }

  /**
   * A build-up runs (`share`: the share of its height every building has now) or is over (null): a mark stands on the
   * roof of its building as high as that is. Called with every frame of a build-up; uploads only if a height changed.
   */
  setGrowth(share: GrowthShare | null): void {
    this.share = share;
    if (this.writeGrowth()) this.at.needsUpdate = true;
  }

  /** The heights of the marks from those of their buildings and the build-up; true if one changed. */
  private writeGrowth(): boolean {
    const { height } = this.index.city;
    let changed = false;
    this.nodes.forEach((node, k) => {
      const full = height[node] ?? 0;
      const y = Math.fround(this.share ? full * this.share(node) : full);
      if (this.at.getY(k) === y) return;
      this.at.setY(k, y);
      changed = true;
    });
    return changed;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
