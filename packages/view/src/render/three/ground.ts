/**
 * What lies around and under the buildings: the sky, and the rectangles on the ground that carry a meaning
 * (parks and meadows on free building land, plazas around landmarks, brownfields; see `render/greens.ts`), parks
 * with the ground of their kind (`render/park-kinds.ts`). One draw call each.
 */

import {
  BufferAttribute,
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
} from "three";
import type { CityIndex } from "../city-index.js";
import { CAR_PARK_COLORS } from "../car-parks.js";
import { greensOf, type Greens } from "../greens.js";
import { PARK_COLORS } from "../park-kinds.js";
import { TOWN_DUSK } from "../town-colors.js";
import type { SharedUniforms } from "./buildings.js";
import { GROUND_DEPTH, GROUND_ORDER } from "./ground-order.js";
import { noiseTexture, type ThemeColors } from "./theme.js";
import { DECOR_FRAGMENT, DECOR_VERTEX, SKY_FRAGMENT, SKY_VERTEX } from "./town-shaders.js";

/** The sky: a soft gradient from the haze at the horizon to blue overhead. */
export class SkyLayer {
  readonly mesh: Mesh;
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;

  constructor(shared: SharedUniforms, colors: ThemeColors) {
    // One triangle that covers the view.
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.material = new ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms: {
        uFogColor: shared["uFogColor"]!,
        uDusk: shared["uDusk"]!,
        uSkyTop: colors.of("skyTop"),
        uSkyTopDusk: colors.pair(TOWN_DUSK.skyTop, TOWN_DUSK.skyTopDeep),
      },
      // At the far plane, after everything that stands and before the ground (`ground-order.ts`): never shaded
      // behind a building.
      depthTest: true,
      depthWrite: false,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = GROUND_ORDER.sky;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Parks, meadows, plazas and brownfields: flat rectangles, painted over the plates. */
export class DecorLayer {
  readonly mesh: Mesh;
  readonly greens: Greens;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly noise = noiseTexture();
  private readonly meta: Uint8Array;
  private readonly metaAttribute: InstancedBufferAttribute;

  constructor(index: CityIndex, shared: SharedUniforms, colors: ThemeColors) {
    const greens = (this.greens = greensOf(index.city));
    const n = greens.count;
    // Four bytes per rectangle: kind, state, park style (render/park-kinds.ts), and for a car park the side its
    // aisles open to (render/car-parks.ts).
    this.meta = new Uint8Array(n * 4);
    for (let k = 0; k < n; k++) {
      this.meta[k * 4] = greens.kind[k]!;
      this.meta[k * 4 + 2] = greens.style[k]!;
    }
    for (const park of greens.carParks ?? []) this.meta[park.rect * 4 + 3] = park.side;
    this.geometry.setIndex(new BufferAttribute(new Uint16Array([0, 2, 3, 0, 3, 1]), 1));
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]), 3));
    this.geometry.setAttribute("dLot", new InstancedBufferAttribute(greens.rect, 4));
    this.metaAttribute = new InstancedBufferAttribute(this.meta, 4);
    this.geometry.setAttribute("dMeta", this.metaAttribute);
    this.geometry.instanceCount = n;
    this.material = new ShaderMaterial({
      vertexShader: DECOR_VERTEX,
      fragmentShader: DECOR_FRAGMENT,
      uniforms: {
        ...shared,
        uPark: colors.of("park"),
        uCityGreen: colors.of("cityGreen"),
        uPlaza: colors.of("plaza"),
        uGravel: colors.of("gravel"),
        uPath: colors.of("path"),
        uMuted: colors.of("land"),
        uGreenDusk: colors.dusk(TOWN_DUSK.green),
        uStoneDusk: colors.dusk(TOWN_DUSK.stone),
        uNoise: { value: this.noise },
        uPkSand: colors.pair(PARK_COLORS.sand.day, PARK_COLORS.sand.night),
        uPkCourt: colors.pair(PARK_COLORS.court.day, PARK_COLORS.court.night),
        uPkLine: colors.pair(PARK_COLORS.line.day, PARK_COLORS.line.night),
        uPkSoil: colors.pair(PARK_COLORS.soil.day, PARK_COLORS.soil.night),
        uPkWater: colors.of("water"),
        uPkRose: colors.pair(PARK_COLORS.rose.day, PARK_COLORS.rose.night),
        uPkDry: colors.pair(PARK_COLORS.dry.day, PARK_COLORS.dry.night),
        uPkPaving: colors.pair(PARK_COLORS.paving.day, PARK_COLORS.paving.night),
        uLot: colors.pair(CAR_PARK_COLORS.asphalt.day, CAR_PARK_COLORS.asphalt.night),
        uLotLine: colors.pair(CAR_PARK_COLORS.line.day, CAR_PARK_COLORS.line.night),
        uLotSign: colors.pair(CAR_PARK_COLORS.sign.day, CAR_PARK_COLORS.sign.night),
      },
      ...GROUND_DEPTH,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = GROUND_ORDER.green;
    this.mesh.visible = n > 0;
  }

  /** A rectangle follows the state of the node it belongs to: dimmed with its district, gone with it. */
  setStates(states: Uint8Array | null): void {
    const { greens, meta } = this;
    let changed = false;
    for (let k = 0; k < greens.count; k++) {
      const s = states ? states[greens.owner[k]!]! : 0;
      if (meta[k * 4 + 1] !== s) {
        meta[k * 4 + 1] = s;
        changed = true;
      }
    }
    if (changed) this.metaAttribute.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.noise.dispose();
  }
}
