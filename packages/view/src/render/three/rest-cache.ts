/**
 * The kept picture of a city at rest (`render/rest-frame.ts`): everything that stands still, as colour and depth in a
 * render target, and a frame at rest drawn from it.
 *
 * A frame at rest has three steps:
 *
 * 1. Only when the picture is not kept yet: the scene without what `drawnAtRest` names, into the render target, with as
 *    many samples as the canvas has, so its edges are as smooth as in a full frame.
 * 2. One triangle over the canvas that copies the kept picture.
 * 3. The moving figures and everything blended, drawn over it as in a full frame.
 *
 * Step 3 needs the depth of the city, so that a figure behind a building is not drawn. Writing the kept depth into
 * the depth buffer of the canvas costs more than everything else in such a frame. So where only the figures need it,
 * the copy leaves it out and the figures look it up themselves (`rest-shaders.ts`: one read of the kept depth per
 * pixel of a figure; the fog at the border and the beam of the lighthouse do the same). Only where something else
 * blended that is tested against depth is on screen (an arc, the trail of the agent, the cage of a building site) is
 * the depth copied as well.
 *
 * The scene is not changed for it: a camera sees the layers it is told to, and every mesh carries, besides layer 0 of
 * the full frame, either the layer of the kept picture or the layer of what is drawn anew. The layers are assigned
 * anew whenever the picture is kept, because meshes come and go with the scene.
 *
 * The shaders of the city write the colours of the screen themselves, so the colours of the render target are those
 * of the canvas, value for value. The two layers that use the colour space of three.js (the trail of the agent, the
 * lit marks) are always drawn anew, to the canvas.
 */

import {
  AlwaysDepth,
  BufferAttribute,
  BufferGeometry,
  DepthTexture,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  UnsignedIntType,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type Material,
  type Object3D,
  type WebGLRenderer,
} from "three";
import { drawnAtRest } from "../rest-frame.js";
import type { RestUniforms } from "./rest-shaders.js";

/** Layer of everything a frame at rest draws anew, and of everything that is part of the kept picture. */
const LAYER_ANEW = 1;
const LAYER_KEPT = 2;

const COPY_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const copyFragment = (depth: boolean): string => /* glsl */ `
uniform sampler2D uColor;
uniform highp sampler2D uDepth;

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  gl_FragColor = vec4(texelFetch(uColor, at, 0).rgb, 1.0);
  ${depth ? "gl_FragDepth = texelFetch(uDepth, at, 0).r;" : ""}
}
`;

/** Marks a mesh that moves with the clock of the figures: a frame at rest draws it anew. Its shader calls `restDepth`. */
export function markMoving(object: Object3D): void {
  object.userData["moves"] = true;
  object.userData["restDepth"] = true;
}

/**
 * Marks a mesh whose shader calls `restDepth` (`rest-shaders.ts`): where it is blended and drawn anew, the kept depth
 * need not be copied into the buffer for it.
 */
export function markRestDepth(object: Object3D): void {
  object.userData["restDepth"] = true;
}

/** Draw calls and triangles of a frame, summed over its steps. */
export interface RestCount {
  calls: number;
  triangles: number;
}

export class RestCache {
  private target: WebGLRenderTarget | null = null;
  /** Something blended and tested against depth is drawn anew: the kept depth must be in the buffer for it. */
  private depthNeeded = false;
  private readonly size = new Vector2();
  private readonly copyScene = new Scene();
  private readonly copyCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geometry = new BufferGeometry();
  private readonly copyUniforms = { uColor: { value: null as unknown }, uDepth: { value: null as unknown } };
  private readonly colour: ShaderMaterial;
  private readonly colourAndDepth: ShaderMaterial;
  private readonly mesh: Mesh;

  /** `uniforms` are those of `restUniforms()` that the materials of the moving figures share. */
  constructor(private readonly uniforms: RestUniforms) {
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.colour = new ShaderMaterial({ vertexShader: COPY_VERTEX, fragmentShader: copyFragment(false), uniforms: this.copyUniforms, depthTest: false, depthWrite: false });
    this.colourAndDepth = new ShaderMaterial({ vertexShader: COPY_VERTEX, fragmentShader: copyFragment(true), uniforms: this.copyUniforms, depthTest: true, depthFunc: AlwaysDepth, depthWrite: true });
    this.mesh = new Mesh(this.geometry, this.colour);
    this.mesh.frustumCulled = false;
    this.copyScene.add(this.mesh);
  }

  /**
   * Draws a frame at rest. `keep`: the picture is drawn into the render target first. `live` are the groups whose
   * meshes change with the clock without moving. Returns what the frame drew.
   */
  render(gl: WebGLRenderer, scene: Scene, camera: Camera, keep: boolean, live: readonly (Object3D | null | undefined)[]): RestCount {
    const count: RestCount = { calls: 0, triangles: 0 };
    const add = (): void => {
      count.calls += gl.info.render.calls;
      count.triangles += gl.info.render.triangles;
    };
    gl.getDrawingBufferSize(this.size);
    const before = this.target;
    const target = (this.target = this.targetFor(gl, this.size.x, this.size.y));
    const layers = camera.layers.mask;
    this.uniforms.uRest.value = 0;
    if (keep || target !== before) {
      this.depthNeeded = assignLayers(scene, live);
      // No shader may hold the depth it is drawn into (the trees share the shader of the figures).
      this.uniforms.uRestDepth.value = null;
      camera.layers.set(LAYER_KEPT);
      gl.setRenderTarget(target);
      gl.render(scene, camera);
      gl.setRenderTarget(null);
      add();
    }
    this.copyUniforms.uColor.value = target.texture;
    this.copyUniforms.uDepth.value = target.depthTexture;
    this.mesh.material = this.depthNeeded ? this.colourAndDepth : this.colour;
    gl.render(this.copyScene, this.copyCamera);
    add();
    // Without the kept depth in the buffer the figures look it up themselves.
    this.uniforms.uRestDepth.value = target.depthTexture;
    this.uniforms.uRest.value = this.depthNeeded ? 0 : 1;
    const autoClear = gl.autoClear;
    gl.autoClear = false;
    camera.layers.set(LAYER_ANEW);
    gl.render(scene, camera);
    add();
    gl.autoClear = autoClear;
    camera.layers.mask = layers;
    this.uniforms.uRest.value = 0;
    return count;
  }

  /** The render target of the size of the drawing buffer; a new one when the size changed. */
  private targetFor(gl: WebGLRenderer, width: number, height: number): WebGLRenderTarget {
    if (this.target && this.target.width === width && this.target.height === height) return this.target;
    this.release();
    const context = gl.getContext();
    const depthTexture = new DepthTexture(width, height, UnsignedIntType);
    depthTexture.minFilter = depthTexture.magFilter = NearestFilter;
    return new WebGLRenderTarget(width, height, {
      samples: context.getParameter(context.SAMPLES) as number,
      depthTexture,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
    });
  }

  /** Frees the kept picture: after a lost context, and when the scene is built anew. */
  release(): void {
    this.uniforms.uRest.value = 0;
    this.uniforms.uRestDepth.value = null;
    this.copyUniforms.uColor.value = null;
    this.copyUniforms.uDepth.value = null;
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.target = null;
  }

  dispose(): void {
    this.release();
    this.geometry.dispose();
    this.colour.dispose();
    this.colourAndDepth.dispose();
  }
}

/**
 * Every mesh of the scene gets, besides the layer of the full frame, the layer of its part in a frame at rest. Returns
 * true if something that is drawn anew and shows now is tested against depth and does not read the kept depth itself.
 */
function assignLayers(scene: Scene, live: readonly (Object3D | null | undefined)[]): boolean {
  let depthNeeded = false;
  const walk = (object: Object3D, inLive: boolean, shown: boolean): void => {
    const liveHere = inLive || live.includes(object);
    const shownHere = shown && object.visible;
    const material = (object as { material?: Material | Material[] }).material;
    if (material) {
      const m = Array.isArray(material) ? material[0] : material;
      const moves = object.userData["moves"] === true;
      const transparent = m?.transparent ?? false;
      const depthTest = m?.depthTest ?? true;
      const anew = drawnAtRest({ moves, live: liveHere, transparent, depthTest, renderOrder: object.renderOrder });
      object.layers.mask = 1 | (1 << (anew ? LAYER_ANEW : LAYER_KEPT));
      if (anew && shownHere && depthTest && object.userData["restDepth"] !== true) depthNeeded = true;
    }
    for (const child of object.children) walk(child, liveHere, shownHere);
  };
  walk(scene, false, true);
  return depthNeeded;
}
