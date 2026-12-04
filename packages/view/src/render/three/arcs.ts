/**
 * Arcs: curved, tapered ribbons for all relations in one draw call.
 *
 * The shape comes from `render/arc-geometry.ts` (bundling along the hierarchy, height by distance), the look
 * from `render/arc-style.ts` (colour by kind, width by count). This class turns both into one indexed mesh and
 * owns the two short animations of the layer: the light pulse, a brightening that runs from the source to the
 * target of every arc after the arcs changed, and the fade-in of arcs that appear without a pulse. When both are
 * over, nothing asks for frames any more.
 *
 * The arcs are drawn twice from the same buffers: in full where nothing stands in front of them, and faintly
 * where a building hides them (`ghost`). Seen from street level most of an arc is behind roofs; without the
 * second pass its visible part would begin somewhere in the sky.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  GreaterDepth,
  Mesh,
  ShaderMaterial,
  Vector2,
  type IUniform,
} from "three";
import { ARC_SEGMENTS, buildArcMesh, type ArcStroke } from "../arc-geometry.js";
import { arcKindColor, arcKindOrder, arcOpacity, arcWidth } from "../arc-style.js";
import type { CityIndex } from "../city-index.js";
import type { RenderArc } from "../types.js";
import { ARC_FRAGMENT, ARC_VERTEX } from "./arc-shaders.js";
import { hexToBytes } from "./theme.js";

/** Arcs more than one hop from the focus are drawn slimmer, so the direct relations lead. */
const FAR_WIDTH = 0.7;

/** The pulse runs this many times along the arcs … */
const PULSE_RUNS = 2;
/** … and one run takes this long. */
const PULSE_RUN_MS = 1100;
/** Arcs that appear without a pulse fade in over this time. */
const FADE_MS = 450;
/** Share of their strength that arcs keep where a building is in front of them. */
const HIDDEN_STRENGTH = 0.2;

/** Arcs as the mesh builder wants them: style resolved, colour as bytes. */
export function arcStrokes(arcs: ReadonlyArray<RenderArc>): ArcStroke[] {
  return arcs.map((a) => ({
    from: a.from,
    to: a.to,
    width: a.width ?? arcWidth(a.arc.count) * (a.arc.distance > 1 ? FAR_WIDTH : 1),
    dashed: a.arc.uncertain,
    ...(a.pattern === "dotted" ? { dotted: true } : {}),
    ...(a.even ? { even: true } : {}),
    color: hexToBytes(a.color ?? arcKindColor(a.arc.kind)),
    opacity: a.opacity ?? arcOpacity(a.arc.distance),
    lane: arcKindOrder(a.arc.kind),
    ...(a.fromHeight !== undefined ? { fromHeight: a.fromHeight } : {}),
    ...(a.toHeight !== undefined ? { toHeight: a.toHeight } : {}),
  }));
}

export class ArcLayer {
  readonly mesh: Mesh;
  /** Number of arcs drawn. */
  count = 0;

  private geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly ghostMaterial: ShaderMaterial;
  private readonly ghost: Mesh;
  /** While the city grows the arcs wait: an arc to a building that is not there yet would end in the air. */
  private held = false;
  private readonly pulse = new Vector2(0, 0);
  private pulseStart = -1;
  private readonly fade = { value: 1 };
  private fadeStart = -1;
  /** Graphics level: straight pieces per arc. `shown` are the arcs on screen, kept to draw them anew. */
  private segments = ARC_SEGMENTS;
  private shown: ReadonlyArray<RenderArc> = [];

  constructor(
    private readonly index: CityIndex,
    viewport: Vector2,
    dusk: IUniform<number>,
  ) {
    const material = (strength: number) =>
      new ShaderMaterial({
        vertexShader: ARC_VERTEX,
        fragmentShader: ARC_FRAGMENT,
        uniforms: { uViewport: { value: viewport }, uDusk: dusk, uPulse: { value: this.pulse }, uFade: this.fade, uStrength: { value: strength } },
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        side: DoubleSide,
      });
    this.material = material(1);
    this.ghostMaterial = material(HIDDEN_STRENGTH);
    this.ghostMaterial.depthFunc = GreaterDepth;
    this.mesh = new Mesh(this.geometry, this.material);
    this.ghost = new Mesh(this.geometry, this.ghostMaterial);
    for (const mesh of [this.mesh, this.ghost]) {
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
    }
    this.mesh.renderOrder = 50;
    this.ghost.renderOrder = 49;
    this.mesh.add(this.ghost);
    this.mesh.visible = false;
  }

  /** Keeps the arcs out of the picture (while the city grows), or lets them in again, softly. */
  hold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    this.mesh.visible = this.count > 0 && !on;
    if (!on && this.count > 0) {
      this.fadeStart = 0;
      this.fade.value = 0;
    }
  }

  /**
   * Graphics level: straight pieces per arc. The arcs on screen are drawn anew with it; a pulse or a fade that is
   * running goes on.
   */
  setSegments(segments: number): void {
    const next = Math.max(2, Math.floor(segments));
    if (next === this.segments) return;
    this.segments = next;
    if (this.shown.length > 0) this.build(this.shown);
  }

  /** Replaces all arcs. `pulse` starts the light pulse for the new set, `fadeIn` lets it appear softly. */
  set(arcs: ReadonlyArray<RenderArc>, pulse = false, fadeIn = false): void {
    const count = this.build(arcs);
    this.pulseStart = pulse && count > 0 ? 0 : -1;
    this.pulse.set(0, 0);
    this.fadeStart = fadeIn && count > 0 ? 0 : -1;
    this.fade.value = this.fadeStart === 0 ? 0 : 1;
  }

  /** Builds the mesh of the arcs. Returns how many are drawn. */
  private build(arcs: ReadonlyArray<RenderArc>): number {
    this.shown = arcs;
    const data = buildArcMesh(this.index, arcStrokes(arcs), { segments: this.segments });
    // Buffer sizes change with the number of arcs, so the geometry is replaced rather than updated.
    this.geometry.dispose();
    const geometry = new BufferGeometry();
    geometry.setIndex(new BufferAttribute(data.index, 1));
    geometry.setAttribute("position", new BufferAttribute(data.position, 3));
    geometry.setAttribute("aTangent", new BufferAttribute(data.tangent, 3));
    geometry.setAttribute("aParams", new BufferAttribute(data.params, 4));
    geometry.setAttribute("aStyle", new BufferAttribute(data.style, 2));
    geometry.setAttribute("aColor", new BufferAttribute(data.color, 4, true));
    this.geometry = geometry;
    this.mesh.geometry = geometry;
    this.ghost.geometry = geometry;
    this.count = data.arcCount;
    this.mesh.visible = data.arcCount > 0 && !this.held;
    return data.arcCount;
  }

  /** Advances pulse and fade. Returns true while one of them runs, so the renderer keeps drawing only that long. */
  update(now: number): boolean {
    const fading = this.updateFade(now);
    return this.updatePulse(now) || fading;
  }

  private updateFade(now: number): boolean {
    if (this.fadeStart < 0) return false;
    if (this.fadeStart === 0) this.fadeStart = now;
    const t = (now - this.fadeStart) / FADE_MS;
    if (t >= 1) {
      this.fadeStart = -1;
      this.fade.value = 1;
      return false;
    }
    this.fade.value = t * t * (3 - 2 * t);
    return true;
  }

  private updatePulse(now: number): boolean {
    if (this.pulseStart < 0) return false;
    if (this.pulseStart === 0) this.pulseStart = now;
    const run = (now - this.pulseStart) / PULSE_RUN_MS;
    if (run >= PULSE_RUNS) {
      this.pulseStart = -1;
      this.pulse.set(0, 0);
      return false;
    }
    // Each run starts before the source and ends behind the target, so the light enters and leaves softly.
    const position = (run % 1) * 1.3 - 0.15;
    const strength = Math.min(1, (PULSE_RUNS - run) * 1.5);
    this.pulse.set(position, strength);
    return true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.ghostMaterial.dispose();
  }
}
