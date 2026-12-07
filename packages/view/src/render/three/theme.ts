/**
 * The colours of the theme (`../theme-data.ts`) as uniforms that follow the appearance, and the small textures the
 * shaders read (noise, palettes). The shaders use the colours as they are, in display space.
 */

import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
  Vector3,
  type IUniform,
} from "three";
import { DEFAULT_SCENERY, type Scenery } from "@codecivitas/core";
import { SCENERY_LOOKS } from "../scenery.js";
import { deepDusk, hexToBytes, themePair, type ThemeColor } from "../theme-data.js";
import { landPair, type LAND_COLORS } from "../town-colors.js";

export { deepDusk, hexToBytes, THEME, THEME_NIGHT, type ThemeColor } from "../theme-data.js";

/**
 * Colour uniforms that follow the appearance. A material asks for a colour by its name in the theme; the uniform
 * it gets holds the day colour by day and the night colour at night, and `apply` moves all of them at once while
 * the appearance changes. So the shaders need no second set of colours and no branch: a frame at night costs
 * what a frame by day costs.
 *
 * Uniforms are shared by everything that asks for the same pair of colours, also across a rebuild of the scene.
 *
 * The open land, the water, the sky and the grounds of the landscape are those of the scenery (`scenery`). A material
 * holds the uniform of the pair it asked for, so after a change of the scenery the scene is built anew.
 */
export class ThemeColors {
  private readonly entries = new Map<string, { uniform: IUniform<Vector3>; day: Vector3; night: Vector3 }>();
  private night = 0;
  /** The scenery the colours are asked for. */
  scenery: Scenery = DEFAULT_SCENERY;

  /** The colour of the theme with this name. */
  of(key: ThemeColor): IUniform<Vector3> {
    const { day, night } = themePair(key, this.scenery);
    return this.pair(day, night);
  }

  /** A colour of the landscape (`LAND_COLORS`) in the scenery. */
  land(key: keyof typeof LAND_COLORS): IUniform<Vector3> {
    const { day, night } = landPair(key, this.scenery);
    return this.pair(day, night);
  }

  /** What water mirrors at a flat angle in the scenery. */
  sheen(): IUniform<Vector3> {
    const { day, night } = SCENERY_LOOKS[this.scenery].sheen;
    return this.pair(day, night);
  }

  /** A colour of the dusk: in dark mode the dusk is deeper and nearly without hue (`deepDusk`). */
  dusk(hex: string): IUniform<Vector3> {
    return this.pair(hex, deepDusk(hex));
  }

  pair(day: string, night: string): IUniform<Vector3> {
    const key = `${day}|${night}`;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { uniform: { value: new Vector3() }, day: rgb(day), night: rgb(night) };
      entry.uniform.value.lerpVectors(entry.day, entry.night, this.night);
      this.entries.set(key, entry);
    }
    return entry.uniform;
  }

  /** `night` 0 = day .. 1 = night. */
  apply(night: number): void {
    if (night === this.night) return;
    this.night = night;
    for (const entry of this.entries.values()) entry.uniform.value.lerpVectors(entry.day, entry.night, night);
  }
}

/** Colour as a shader uniform value in display space (bypasses three's colour management on purpose). */
export function rgb(hex: string): Vector3 {
  const [r, g, b] = hexToBytes(hex);
  return new Vector3(r / 255, g / 255, b / 255);
}

export const PALETTE_WIDTH = 256;

/**
 * Smooth noise that tiles, as a small texture with mip levels: the quiet texture of meadows, parks and gravel.
 * A lookup is far cheaper than noise computed per pixel, and the mip levels let it fade out with the distance.
 * The values come from a fixed seed, so the ground looks the same every time. The caller disposes it.
 */
export function noiseTexture(size = 64, lattice = 8): DataTexture {
  let seed = 0x2f6e2b1;
  const random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const knots = new Float32Array(lattice * lattice);
  for (let i = 0; i < knots.length; i++) knots[i] = random();
  const data = new Uint8Array(size * size);
  const step = size / lattice;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = Math.floor(x / step);
      const gy = Math.floor(y / step);
      let fx = x / step - gx;
      let fy = y / step - gy;
      fx = fx * fx * (3 - 2 * fx);
      fy = fy * fy * (3 - 2 * fy);
      const at = (ix: number, iy: number) => knots[(iy % lattice) * lattice + (ix % lattice)]!;
      const top = at(gx, gy) + (at(gx + 1, gy) - at(gx, gy)) * fx;
      const bottom = at(gx, gy + 1) + (at(gx + 1, gy + 1) - at(gx, gy + 1)) * fx;
      data[y * size + x] = Math.round((top + (bottom - top) * fy) * 255);
    }
  }
  const texture = new DataTexture(data, size, size, RedFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** Texture with one texel per entry, 256 texels per row; read with `texelFetch`. */
export function createIndexTexture(entries: number): DataTexture {
  const rows = Math.max(1, Math.ceil(entries / PALETTE_WIDTH));
  const texture = new DataTexture(new Uint8Array(PALETTE_WIDTH * rows * 4), PALETTE_WIDTH, rows, RGBAFormat, UnsignedByteType);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function paletteTexture(palette: readonly string[]): DataTexture {
  const texture = createIndexTexture(palette.length);
  const data = texture.image.data as Uint8Array;
  palette.forEach((hex, i) => {
    const [r, g, b] = hexToBytes(hex);
    data.set([r, g, b, 255], i * 4);
  });
  return texture;
}
