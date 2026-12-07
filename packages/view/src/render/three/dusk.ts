/**
 * Times of day. Day is the view for orientation; as soon as a lens asks a question the city turns
 * dark and only the data glows. In dark mode the same pair is night and deep dusk (`../daylight.ts`).
 *
 * Dusk is one number, `uDusk` (0 = looking, 1 = a lens asks), shared by all materials. The GLSL below is included
 * by the shaders of buildings, plates and labels in `shaders.ts`, each of which calls one function at its end. So
 * a change of the lens rewrites no geometry and no attributes; the soft transition animates the one uniform.
 *
 * The night is a second number (0 = light mode, 1 = dark mode). It reaches the shaders as colours, not as a branch:
 *   - every colour of the theme is a uniform that `ThemeColors` moves from its day value to its night value;
 *   - colours that come from the model (project colours, people, cars) are graded with one multiply-add,
 *     `uTone` and `uToneAdd`, which is the identity by day;
 *   - `uWindowGlow` lights the windows of referenced buildings, `uDuskDepth` makes the dusk of dark mode deeper.
 * A frame therefore costs the same at every time of day: no draw call and no pass is added.
 *
 * What a node shows at dusk follows from its state bits:
 *   selected      bright, with the outline of the day view
 *   highlighted   glows in its colour (the lens sets it with `setColors`)
 *   neither       a dark silhouette; `dimmed` darker still
 * Plates work the same way: dark ground, a little lighter where the lens keeps a district in play, glowing in
 * their colour when highlighted.
 */

import { Color, SRGBColorSpace, Vector3, type IUniform, type WebGLRenderer } from "three";
import { daylightAxes, daylightOf, DEEP_DUSK, windowGlow } from "../daylight.js";
import { NIGHT_TONE } from "../town-colors.js";
import type { Daylight } from "../types.js";
import { DEFAULT_SCENERY, type Scenery } from "@codecivitas/core";
import { DUSK, DUSK_LAND, themePair } from "../theme-data.js";
import { hexToBytes, type ThemeColors } from "./theme.js";

export { DUSK, DUSK_LAND } from "../theme-data.js";

const vec3 = (c: readonly number[]): string => `vec3(${c.map((v) => v.toFixed(4)).join(", ")})`;

/**
 * The night as a grade, for every shader that shows colours of the model. By day `uTone` is 1 and `uToneAdd` 0,
 * so the function returns what it was given.
 */
export const NIGHT_TONE_GLSL = /* glsl */ `
uniform vec3 uTone;
uniform vec3 uToneAdd;

vec3 nightTone(vec3 color) {
  return color * uTone + uToneAdd;
}
`;

/** Needs `STATE_*` from the bit constants of `shaders.ts`. For vertex shaders. */
export const DUSK_VERTEX = /* glsl */ `
uniform float uDusk;
uniform float uDuskDepth; // 1; less in dark mode, where the dusk has to be darker than the night before it

// 'raw' is the colour from the palette, 'day' the colour the view shows without a lens.
vec3 duskBuilding(vec3 raw, vec3 day, int state) {
  if (uDusk <= 0.0) return day;
  vec3 dark;
  if ((state & STATE_SELECTED) != 0) dark = vec3(1.0, 0.96, 0.88);
  else if ((state & STATE_HIGHLIGHTED) != 0) dark = raw;
  else if ((state & STATE_DIMMED) != 0) dark = mix(vec3(0.085, 0.105, 0.14), raw, 0.04) * uDuskDepth;
  else dark = mix(vec3(0.15, 0.185, 0.24), raw, 0.14) * uDuskDepth;
  if ((state & STATE_HOVERED) != 0) dark = mix(dark, vec3(1.0), 0.25);
  return mix(day, dark, uDusk);
}

// 'tint' is the colour from the palette, 'kind' the node kind (0 land, 1 region, 2 city, 3 district).
vec3 duskPlate(vec3 tint, vec3 day, int kind, float depth, int state) {
  if (uDusk <= 0.0) return day;
  // 1 in light mode (the blue hour), 0 in dark mode (deep dusk).
  float hour = clamp((uDuskDepth - ${DEEP_DUSK.toFixed(4)}) / ${(1 - DEEP_DUSK).toFixed(4)}, 0.0, 1.0);
  vec3 land = mix(${vec3(DUSK_LAND.deep)}, ${vec3(DUSK_LAND.hour)}, hour);
  vec3 dark = land;
  if (kind == 1) dark = land * 1.1;
  else if (kind == 2) dark = mix(vec3(0.088, 0.108, 0.142), tint, 0.06);
  else if (kind >= 3) dark = mix(vec3(0.128, 0.152, 0.192), tint, 0.08) * (1.0 - 0.05 * clamp(depth - 3.0, 0.0, 4.0));
  if ((state & STATE_DIMMED) != 0) dark = mix(dark, land, 0.62);
  dark *= uDuskDepth;
  if ((state & STATE_HIGHLIGHTED) != 0) dark = mix(dark, tint, 0.2);
  if ((state & STATE_HOVERED) != 0) dark = mix(dark, vec3(1.0), 0.07);
  return mix(day, dark, uDusk);
}
`;

/** For fragment shaders. */
export const DUSK_FRAGMENT = /* glsl */ `
uniform float uDusk;

// Lit colour of a building: what glows is hardly shaded, the dark rest keeps a little shape.
vec3 duskLit(vec3 color, float light, int state) {
  float glow = (state & (STATE_HIGHLIGHTED | STATE_SELECTED)) != 0 ? 1.0 : 0.0;
  float dark = mix(0.6 + 0.4 * light, 0.74 + 0.26 * light, glow);
  return color * mix(light, dark, uDusk);
}

// Outline of a highlighted plate: a lit rim reads as "this district takes part" without flooding the ground.
vec3 duskPlateRim(vec3 color, float edge, float metresPerPixel, int state) {
  if (uDusk <= 0.0 || (state & STATE_HIGHLIGHTED) == 0) return color;
  float rim = 1.0 - smoothstep(0.0, max(1.6, 3.0 * metresPerPixel), edge);
  return color * (1.0 + 2.0 * rim * uDusk);
}
`;

/**
 * For the label shader: dark ink becomes light, the halo dark; ink that is already light keeps its colour. At
 * night the labels come with light ink and a dark halo of their own (`THEME_NIGHT`), which this leaves alone.
 */
export const DUSK_LABEL = /* glsl */ `
uniform float uDusk;

vec3 duskLabel(vec3 halo, vec3 ink, float fill) {
  vec3 day = mix(halo, ink, fill);
  if (uDusk <= 0.0) return day;
  float lightInk = step(0.45, dot(ink, vec3(0.299, 0.587, 0.114)));
  vec3 dark = mix(vec3(0.03, 0.045, 0.065), mix(vec3(0.8, 0.85, 0.92), ink, lightInk), fill);
  return mix(day, dark, uDusk);
}
`;

/** The uniforms of the time of day, shared by all materials (`SharedUniforms` of the renderer). */
export function daylightUniforms(): Record<string, IUniform> {
  return {
    uDusk: { value: 0 },
    uNight: { value: 0 },
    uDuskDepth: { value: 1 },
    uWindowGlow: { value: 0 },
    uTone: { value: new Vector3(1, 1, 1) },
    uToneAdd: { value: new Vector3(0, 0, 0) },
  };
}

/**
 * Holds the current time of day and animates the change. `update` is called once per frame by the renderer and
 * says whether another frame is needed.
 */
export class DaylightState {
  private target = { night: 0, dusk: 0 };
  private from = { night: 0, dusk: 0 };
  private start = -1;
  /** Night value the colours were written for the last time. */
  private graded = -1;
  private readonly clear = new Color();
  private sky = skyBytes(DEFAULT_SCENERY);
  private readonly duskUniform: IUniform<number>;
  private readonly nightUniform: IUniform<number>;

  /**
   * `shared` holds `daylightUniforms()` and `uFogColor`, the fog colour that follows the sky; `colors` are the
   * colours of the theme the materials use.
   */
  constructor(
    private readonly shared: Record<string, IUniform>,
    private readonly colors: ThemeColors,
  ) {
    this.duskUniform = shared["uDusk"]!;
    this.nightUniform = shared["uNight"]!;
  }

  get mode(): Daylight {
    return daylightOf(this.target);
  }

  /** A lens asks a question: dusk, or deep dusk. */
  get asking(): boolean {
    return this.target.dusk > 0.5;
  }

  /** `uDusk`, for layers that only need to know how far the lens has darkened the city. */
  get dusk(): IUniform<number> {
    return this.duskUniform;
  }

  /** `uNight`: 0 in light mode, 1 in dark mode. */
  get night(): IUniform<number> {
    return this.nightUniform;
  }

  /** The sky at the horizon, and with it the fog, is that of the scenery; the next `update` writes it. */
  setScenery(scenery: Scenery): void {
    this.sky = skyBytes(scenery);
  }

  /** Returns true if something changed. `animate: false` jumps (hidden page, reduced motion, first frame). */
  set(mode: Daylight, animate: boolean): boolean {
    const target = daylightAxes(mode);
    const same = target.night === this.target.night && target.dusk === this.target.dusk;
    if (same && (animate || this.start < 0)) return false;
    this.target = target;
    if (animate) {
      this.from = { night: this.nightUniform.value, dusk: this.duskUniform.value };
      this.start = 0; // the clock starts with the next frame
    } else {
      this.nightUniform.value = target.night;
      this.duskUniform.value = target.dusk;
      this.start = -1;
    }
    return true;
  }

  /** Advances the transition and writes sky, fog and the colours of the night. Returns true while it runs. */
  update(now: number, gl: WebGLRenderer): boolean {
    let running = false;
    if (this.start >= 0) {
      if (this.start === 0) this.start = now;
      const p = Math.min(1, (now - this.start) / DUSK.transitionMs);
      // The first frame already shows a clear step, the rest eases out.
      const eased = 1 - (1 - p) * (1 - p);
      const k = Math.max(eased, Math.min(1, p + 0.18));
      this.nightUniform.value = this.from.night + (this.target.night - this.from.night) * k;
      this.duskUniform.value = this.from.dusk + (this.target.dusk - this.from.dusk) * k;
      if (p >= 1) {
        this.nightUniform.value = this.target.night;
        this.duskUniform.value = this.target.dusk;
        this.start = -1;
      } else running = true;
    }
    const night = this.nightUniform.value;
    const dusk = this.duskUniform.value;
    if (night !== this.graded) {
      this.graded = night;
      this.colors.apply(night);
      (this.shared["uTone"]!.value as Vector3).set(mixTo(NIGHT_TONE.mul[0], night), mixTo(NIGHT_TONE.mul[1], night), mixTo(NIGHT_TONE.mul[2], night));
      (this.shared["uToneAdd"]!.value as Vector3).set(NIGHT_TONE.add[0] * night, NIGHT_TONE.add[1] * night, NIGHT_TONE.add[2] * night);
      this.shared["uDuskDepth"]!.value = mixTo(DEEP_DUSK, night);
    }
    this.shared["uWindowGlow"]!.value = windowGlow(night, dusk);
    // The sky at the horizon: day or night, and under a lens the blue hour, or in dark mode the deep dusk.
    const channel = (c: 0 | 1 | 2) => {
      const looking = this.sky.day[c] + (this.sky.night[c] - this.sky.day[c]) * night;
      const asking = this.sky.dusk[c] + (this.sky.deep[c] - this.sky.dusk[c]) * night;
      return (looking + (asking - looking) * dusk) / 255;
    };
    const [r, g, b] = [channel(0), channel(1), channel(2)];
    (this.shared["uFogColor"]!.value as Vector3).set(r, g, b);
    gl.setClearColor(this.clear.setRGB(r, g, b, SRGBColorSpace));
    return running;
  }
}

/** The sky at the horizon in a scenery by day and at night, and under a lens (the same in every scenery). */
function skyBytes(scenery: Scenery) {
  const sky = themePair("sky", scenery);
  return { day: hexToBytes(sky.day), night: hexToBytes(sky.night), dusk: hexToBytes(DUSK.sky), deep: hexToBytes(DUSK.deepSky) };
}

/** 1 by day, `value` at night. */
function mixTo(value: number, night: number): number {
  return 1 + (value - 1) * night;
}
