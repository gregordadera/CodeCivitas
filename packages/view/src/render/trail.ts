/**
 * What the renderers draw of the agent's trail, without DOM and without GPU (`app/trail.ts` makes it):
 *
 *   prints   a ring at the foot of a building the agent read: in the agent's colour (a second colour where two read
 *            it), full and pulsing while fresh, full while recent, pale when earlier; dashed and greyed when it was an
 *            earlier state of the code
 *   floors   a lit band on the building at the height of a member that was read
 *   glows    the light cone of what was read last: a soft warm light under buildings, strongest where read (0), then
 *            one and two steps away. Nothing else is dimmed.
 *
 * Not nodes: picking, hover, selection and frames never meet them. A hidden building takes its marks along. The mini
 * map shows the footprints as dots (`ui/minimap.ts`).
 */

export interface TrailPrint {
  node: number;
  /** "#rrggbb" of the agent. */
  color: string;
  /** The second agent that read it, if two did. */
  color2?: string;
  age: "fresh" | "recent" | "earlier";
  /** Every footprint is of an earlier state of the code. */
  stale: boolean;
}

export interface TrailFloorMark {
  node: number;
  /** Shares of the building's height, from the top (0) to the ground (1). */
  from: number;
  to: number;
  color: string;
  age: "fresh" | "recent" | "earlier";
  stale: boolean;
}

export interface TrailGlow {
  node: number;
  distance: 0 | 1 | 2;
  /** The building that was read and whose light reaches this one (distance 1 and 2), if known. */
  from?: number;
}

export interface TrailPicture {
  prints: TrailPrint[];
  floors: TrailFloorMark[];
  glows: TrailGlow[];
}

/** At most this many of each are drawn (the server sends at most 400 buildings and 200 lit ones). */
export const TRAIL_PRINTS_MAX = 400;
export const TRAIL_FLOORS_MAX = 600;
export const TRAIL_GLOWS_MAX = 200;

/** The light of the cone. */
export const TRAIL_GLOW_COLOR = "#ffb52e";
/** The light where it is strongest, at the walls of what was read: lighter, as the middle of a lamp's light is. */
export const TRAIL_GLOW_CORE = "#ffe7a8";
/** The beam over what was read, by day: light does not show as brightness on a bright city, so it is a deeper colour. */
export const TRAIL_GLOW_BEAM = "#f08a00";
/** Strength of the light per distance from what was read. */
export const TRAIL_GLOW_STRENGTH: readonly [number, number, number] = [1, 0.62, 0.36];
/** How far the pool of light reaches on the ground per distance, as a share of the usual reach. */
export const TRAIL_GLOW_REACH: readonly [number, number, number] = [1.5, 1, 0.75];
/**
 * How high the light rises above the roof per distance, as a share (3D): what was read glows up into the air, one step
 * away a little, two steps away not at all. Three strengths, told apart by form as well as by brightness.
 */
export const TRAIL_GLOW_RISE: readonly [number, number, number] = [1, 0.3, 0];
/** Strength of the ray on the ground from what was read to a building at this distance (none at 0). */
export const TRAIL_RAY_STRENGTH: readonly [number, number, number] = [0, 1, 0.5];

/** Up to this many rays each has its full strength. */
export const TRAIL_RAYS_FULL = 40;

/**
 * How strong each of `rays` rays is drawn (a factor, 1 down to a half): a cone of 200 buildings has five times the
 * rays of a small one, and together they must stay a hint on the ground and not become a net over the city.
 */
export function trailRayFade(rays: number): number {
  return rays <= TRAIL_RAYS_FULL ? 1 : Math.max(0.5, Math.sqrt(TRAIL_RAYS_FULL / rays));
}
/** Grey a footprint of an earlier state of the code is mixed with. */
export const TRAIL_STALE_GREY = "#8f969e";
/** How long one pulse of a fresh footprint takes. */
export const TRAIL_PULSE_MS = 1600;

/** Is anything fresh: does the picture pulse? */
export function trailPulses(picture: TrailPicture | null): boolean {
  return picture !== null && picture.prints.some((p) => p.age === "fresh" && !p.stale);
}

/** "#rrggbb" mixed towards another by `t` (0..1). */
export function mixHex(a: string, b: string, t: number): string {
  const p = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const x = p(a);
  const y = p(b);
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** The colour of a mark as drawn: greyed for an earlier state. */
export function trailColor(color: string, stale: boolean): string {
  return stale ? mixHex(color, TRAIL_STALE_GREY, 0.65) : color;
}

/** How strong a footprint of an age shows (0..1). */
export function trailAlpha(age: TrailPrint["age"]): number {
  return age === "earlier" ? 0.45 : age === "recent" ? 0.85 : 1;
}
