/**
 * Times of day as plain logic, without GPU and without DOM.
 *
 * Two things decide how the city looks, and they do not depend on each other:
 *
 * - the **appearance**, light or dark: a setting of the person at the screen (`app/appearance.ts`);
 * - what the **lens** does: `day` while one looks, `dusk` while a lens asks a question.
 *
 * Together they give the time of day the renderer shows (`Daylight`):
 *
 * |        | looking | asking      |
 * |--------|---------|-------------|
 * | light  | `day`   | `dusk`      |
 * | dark   | `night` | `deep-dusk` |
 *
 * The night is dark but readable: forms, districts, streets and names, and nothing glows. Dusk in dark mode is
 * deeper than dusk in light mode (`DEEP_DUSK`): from the bright day any dusk is a clear step, from the night it
 * has to be darker still, or "looking" and "asking" would look alike.
 */

import type { Daylight } from "./types.js";

export type Appearance = "light" | "dark";

/** What a lens asks for: `day` while one looks at the city, `dusk` while the lens asks a question. */
export type LensLight = "day" | "dusk";

/** The table above. */
export function timeOfDay(appearance: Appearance, lens: LensLight): Daylight {
  if (appearance === "dark") return lens === "dusk" ? "deep-dusk" : "night";
  return lens;
}

/**
 * A time of day as two numbers the shaders mix with: `night` is 1 in dark mode, `dusk` is 1 while a lens asks.
 * A change of the appearance moves only the first, a change of the lens only the second.
 */
export interface DaylightAxes {
  night: 0 | 1;
  dusk: 0 | 1;
}

export function daylightAxes(daylight: Daylight): DaylightAxes {
  return { night: daylight === "night" || daylight === "deep-dusk" ? 1 : 0, dusk: daylight === "dusk" || daylight === "deep-dusk" ? 1 : 0 };
}

export function daylightOf(axes: { night: number; dusk: number }): Daylight {
  return timeOfDay(axes.night > 0.5 ? "dark" : "light", axes.dusk > 0.5 ? "dusk" : "day");
}

/** True for the two times of day of dark mode. */
export function isDark(daylight: Daylight): boolean {
  return daylightAxes(daylight).night === 1;
}

/** True while a lens asks a question: the city steps back and only the data glows. */
export function isAsking(daylight: Daylight): boolean {
  return daylightAxes(daylight).dusk === 1;
}

/** How much darker the dusk of dark mode is than the dusk of light mode: its dark colours times this. */
export const DEEP_DUSK = 0.7;

/**
 * How much the windows of referenced buildings are lit: fully at night, not at all by day, and not while a lens
 * asks (then only the data of the lens may glow).
 */
export function windowGlow(night: number, dusk: number): number {
  return Math.max(0, Math.min(1, night)) * (1 - Math.max(0, Math.min(1, dusk)));
}
