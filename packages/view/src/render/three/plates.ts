/**
 * Ground plates for land, regions, cities and districts in two instanced draw calls.
 *
 * Plates are flat quads drawn in pre-order (parents first) and write no depth, so nested plates simply paint over
 * their parents and nothing can flicker at a distance. Streets are the gaps in between. They are painted after
 * everything that stands and test their depth against it (`ground-order.ts`): a pixel of the ground behind a
 * building is never shaded.
 *
 * The plates come in two groups, each with its own variant of the shader: first the open ground (land, regions and
 * the land beyond the land), then what is built on it (cities and districts). Open ground fills most of the
 * screen and must not pay for what only cities need. Regions never lie inside a city, so drawing all open ground
 * first keeps the painter's order.
 *
 * The first four plates are not nodes: they are the land beyond the land (kind 7), a meadow that runs on to the
 * horizon, so the city does not stand on a tray. They are four strips around the land, so nothing of them lies
 * under the land and is painted for nothing.
 *
 * With a landscape in the package (`areas`, `three/landscape.ts`) the water around a region is drawn there, as wide
 * as the layout made it: the canal this shader draws inside the border of a region is then off, and the strip in
 * the south is left out, because the sea lies there.
 */

import {
  BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  type DataTexture,
} from "three";
import { hasLandscape, NodeKind } from "@codecivitas/core";
import type { CityIndex } from "../city-index.js";
import { STREET_COLORS } from "../street-detail.js";
import { TOWN_DUSK } from "../town-colors.js";
import type { SharedUniforms } from "./buildings.js";
import { GROUND_DEPTH, GROUND_ORDER } from "./ground-order.js";
import { PLATE_FRAGMENT, PLATE_VERTEX } from "./shaders.js";
import { noiseTexture, paletteTexture, rgb, THEME, type ThemeColors } from "./theme.js";

/** Plate kind of the land beyond the land (the node kinds end at 4). */
const OUTLAND = 7;
const OUTLANDS = 4;

export class PlateLayer {
  /** The open ground; the plates of cities and districts are its child and drawn right after it. */
  readonly mesh: Mesh;
  private readonly built: Mesh;
  private readonly geometries: InstancedBufferGeometry[] = [];
  private readonly materials: ShaderMaterial[] = [];
  private palette: DataTexture;
  private readonly noise = noiseTexture();
  /** Position of each plate of `index.plates` in the instance arrays. */
  private readonly slot: Uint32Array;
  /** Number of instances of open ground; the built plates follow. */
  private readonly groundCount: number;
  private readonly meta: Uint8Array;
  private readonly color: Float32Array;
  private readonly metaAttributes: InstancedBufferAttribute[] = [];
  private readonly colorAttributes: InstancedBufferAttribute[] = [];

  constructor(
    private readonly index: CityIndex,
    shared: SharedUniforms,
    theme: ThemeColors,
  ) {
    const { city, plates } = index;
    const n = plates.length + OUTLANDS;
    const lot = new Float32Array(n * 4);
    const color = (this.color = new Float32Array(n));
    this.meta = new Uint8Array(n * 4);
    this.slot = new Uint32Array(plates.length);
    const [x, z, w, d] = [city.lot[0] ?? 0, city.lot[1] ?? 0, city.lot[2] ?? 0, city.lot[3] ?? 0];
    const reach = 12 * Math.max(100, w, d);
    const landscape = hasLandscape(city);
    // North and south over the full width, west and east in between. With a landscape the sea lies in the south.
    lot.set([x - reach, z - reach, w + 2 * reach, reach, x - reach, z + d, w + 2 * reach, landscape ? 0 : reach, x - reach, z, reach, d, x + w, z, reach, d], 0);
    for (let k = 0; k < OUTLANDS; k++) this.meta[k * 4] = OUTLAND;
    // Open ground first, then cities and districts; both keep the pre-order of the package.
    let next = OUTLANDS;
    const isGround = (i: number) => city.kind[i] === NodeKind.Land || city.kind[i] === NodeKind.Region;
    for (let k = 0; k < plates.length; k++) if (isGround(plates[k]!)) this.slot[k] = next++;
    this.groundCount = next;
    for (let k = 0; k < plates.length; k++) if (!isGround(plates[k]!)) this.slot[k] = next++;
    for (let k = 0; k < plates.length; k++) {
      const i = plates[k]!;
      const s = this.slot[k]!;
      lot.set(city.lot.subarray(i * 4, i * 4 + 4), s * 4);
      color[s] = city.color[i]!;
      this.meta[s * 4] = city.kind[i]!;
      // Bit 128 is free in the flags of a plate: a district whose parent is a city lies at its street level, so its
      // edge is a kerb (`PLATE_STREET` in the plate shader).
      const street = city.kind[i] === NodeKind.District && city.kind[city.parent[i]!] === NodeKind.City;
      this.meta[s * 4 + 1] = (city.flags[i]! & 127) | (street ? 128 : 0);
      this.meta[s * 4 + 3] = index.depth[i]!;
    }

    this.palette = paletteTexture(city.palette);
    const quad = {
      index: new BufferAttribute(new Uint16Array([0, 2, 3, 0, 3, 1]), 1),
      position: new BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]), 3),
    };
    const make = (start: number, end: number, ground: boolean): Mesh => {
      const geometry = new InstancedBufferGeometry();
      geometry.setIndex(quad.index);
      geometry.setAttribute("position", quad.position);
      geometry.setAttribute("pLot", new InstancedBufferAttribute(lot.subarray(start * 4, end * 4), 4));
      const meta = new InstancedBufferAttribute(this.meta.subarray(start * 4, end * 4), 4);
      const colors = new InstancedBufferAttribute(color.subarray(start, end), 1);
      geometry.setAttribute("pMeta", meta);
      geometry.setAttribute("pColor", colors);
      geometry.instanceCount = end - start;
      const material = new ShaderMaterial({
        vertexShader: PLATE_VERTEX,
        fragmentShader: PLATE_FRAGMENT,
        uniforms: {
          ...shared,
          uPalette: { value: this.palette },
          uLand: theme.of("meadow"),
          uMuted: theme.of("land"),
          uStreet: theme.of("street"),
          uPaving: theme.of("paving"),
          uWater: theme.of("water"),
          uWaterDusk: theme.dusk(TOWN_DUSK.water),
          uNoise: { value: this.noise },
          uCanal: { value: landscape ? 0 : 1 },
          uHighlight: { value: rgb(THEME.highlight) },
          uSelect: { value: rgb(THEME.select) },
          uOutline: theme.of("outline"),
          uKerb: theme.pair(STREET_COLORS.kerb.day, STREET_COLORS.kerb.night),
        },
        ...(ground ? { defines: { GROUND: "" } } : {}),
        ...GROUND_DEPTH,
      });
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.visible = end > start;
      this.geometries.push(geometry);
      this.materials.push(material);
      this.metaAttributes.push(meta);
      this.colorAttributes.push(colors);
      return mesh;
    };
    this.mesh = make(0, this.groundCount, true);
    this.built = make(this.groundCount, n, false);
    this.mesh.renderOrder = GROUND_ORDER.land;
    this.built.renderOrder = GROUND_ORDER.built;
    this.mesh.add(this.built);
  }

  /** Marks the buffer of the group a slot belongs to for upload. */
  private touch(attributes: InstancedBufferAttribute[], slot: number): void {
    attributes[slot < this.groundCount ? 0 : 1]!.needsUpdate = true;
  }

  setStates(states: Uint8Array | null): void {
    const { plates } = this.index;
    for (let k = 0; k < plates.length; k++) {
      const s = states ? states[plates[k]!]! : 0;
      const slot = this.slot[k]!;
      if (this.meta[slot * 4 + 2] !== s) {
        this.meta[slot * 4 + 2] = s;
        this.touch(this.metaAttributes, slot);
      }
    }
  }

  /** Colour index per node and the palette it refers to; null restores the base colours of the package. */
  setColors(colors: Uint16Array | null, palette: readonly string[]): void {
    const { plates, city } = this.index;
    for (let k = 0; k < plates.length; k++) {
      const c = colors ? colors[plates[k]!]! : city.color[plates[k]!]!;
      const slot = this.slot[k]!;
      if (this.color[slot] !== c) {
        this.color[slot] = c;
        this.touch(this.colorAttributes, slot);
      }
    }
    const old = this.palette;
    this.palette = paletteTexture(palette);
    for (const material of this.materials) material.uniforms["uPalette"]!.value = this.palette;
    old.dispose();
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.palette.dispose();
    this.noise.dispose();
  }
}
