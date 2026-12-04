/**
 * The special places on a map from above: the 2D map and the mini map show each as a small sign at its
 * place, made of a few rectangles in the colours of its model. Pure logic, no DOM and no three.js.
 *
 * - **The same places as in the city:** the sites of `specialSceneOf`, so no map shows a place the city does not.
 * - **A sign, not a drawing:** the ground of the place and what tells it from above (the track around the pitch, the
 *   tent on its sand, the hall at the back of its square, the hall with the dome before its lawn, the tower on its
 *   mole). Where the place is only a few pixels large, one square in its colour.
 * - **It follows its city** like the model: a place of a city a lens dims or hides is not drawn. At night the colours
 *   are graded like the buildings, while a lens asks (dusk) a sign steps back into the dark of the green.
 */

import type { CityPackage, SpecialKind } from "@codecivitas/core";
import { DEEP_DUSK } from "./daylight.js";
import { SPECIAL_COLORS } from "./special-models.js";
import { MOLE, specialSceneOf, type SpecialSite } from "./special-places.js";
import { nightTone, TOWN_DUSK, townRgb, type Rgb } from "./town-colors.js";
import { NodeState } from "./types.js";

/** A rectangle of a sign in world metres. */
export interface SpecialMark {
  /** Index into the sites of the scene. */
  site: number;
  x: number;
  z: number;
  w: number;
  d: number;
  /** Day colour, "#rrggbb". */
  color: string;
}

/** The colour a kind is told by: the square of a place too small for its sign, and the sample in the key. */
export const SPECIAL_SWATCH: Readonly<Record<SpecialKind, string>> = {
  market: SPECIAL_COLORS.vault,
  sportsField: SPECIAL_COLORS.track,
  university: SPECIAL_COLORS.dome,
  circus: SPECIAL_COLORS.tentRed,
  lighthouse: SPECIAL_COLORS.towerRed,
};

type Part = readonly [u0: number, v0: number, u1: number, v1: number, color: string];

const C = SPECIAL_COLORS;

/** The signs in the local frame of the models (`special-models.ts`), metres at scale 1, bottom first. */
const SIGNS: Readonly<Record<SpecialKind, { full: readonly Part[]; small: readonly Part[] }>> = {
  sportsField: {
    full: [
      [-11, -14.2, 11, -10.5, C.concreteDark],
      [-22, -10, 22, 13.2, C.track],
      [-13.2, -4.5, 13.2, 7.7, C.pitch],
    ],
    small: [[-13.4, -8.2, 13.4, 8.2, C.pitch]],
  },
  circus: {
    full: [
      [-14.4, -12.6, 14.4, 12.6, C.sand],
      [-6.5, -6.5, 6.5, 6.5, C.tentRed],
      [-2.2, -2.2, 2.2, 2.2, C.tentCream],
    ],
    small: [
      [-7.3, -7.3, 7.3, 7.3, C.sand],
      [-6, -6, 6, 6, C.tentRed],
      [-2, -2, 2, 2, C.tentCream],
    ],
  },
  market: {
    full: [
      [-21.5, -13.5, 21.5, 13.5, C.paving],
      [10.5, -13, 21, -1.8, C.asphalt],
      [-20.7, -13.1, 8.7, -2.1, C.vault],
    ],
    small: [
      [-12.2, -7.8, 12.2, 7.8, C.paving],
      [-11.2, -6.6, 11.2, 6.6, C.vault],
    ],
  },
  university: {
    full: [
      [-13.2, -3.4, 13.2, 12.6, C.gravel],
      [-11.4, 0.2, 11.4, 10.8, C.lawn],
      [-18.7, -4.3, -14.1, 12.7, C.wingRoof],
      [14.1, -4.3, 18.7, 12.7, C.wingRoof],
      [-8.7, -12.8, 8.7, -3.2, C.sandstone],
      [-3.4, -11.4, 3.4, -4.6, C.dome],
    ],
    small: [
      [-9.3, -6.2, 9.3, 6.4, C.gravel],
      [-8.7, -5.8, 8.7, 3.8, C.sandstone],
      [-3.4, -4.4, 3.4, 2.4, C.dome],
    ],
  },
  lighthouse: {
    full: [
      [-3.5, -3.5, 3.5, 3.5, C.quay],
      [-2.2, -2.2, 2.2, 2.2, C.towerRed],
      [-1.1, -1.1, 1.1, 1.1, C.towerWhite],
    ],
    small: [],
  },
};

/** The rectangles of all signs of a package, bottom first within a site. */
export function specialMarks(city: CityPackage): SpecialMark[] {
  const out: SpecialMark[] = [];
  specialSceneOf(city).sites.forEach((s, site) => {
    if (s.place.kind === "lighthouse") {
      // The mole from the quay to the head the tower stands on.
      const harbour = city.abroad?.harbour;
      const half = (MOLE.width * s.scale) / 2;
      if (harbour) out.push({ site, x: s.cx - half, z: harbour.z + harbour.d - 0.5, w: 2 * half, d: s.cz - (harbour.z + harbour.d - 0.5), color: C.quay });
    }
    const sign = SIGNS[s.place.kind];
    for (const [u0, v0, u1, v1, color] of s.small && sign.small.length > 0 ? sign.small : sign.full) {
      const x0 = (s.axis === 0 ? u0 : v0) * s.scale;
      const z0 = (s.axis === 0 ? v0 : u0) * s.scale;
      const x1 = (s.axis === 0 ? u1 : v1) * s.scale;
      const z1 = (s.axis === 0 ? v1 : u1) * s.scale;
      out.push({ site, x: s.cx + x0, z: s.cz + z0, w: x1 - x0, d: z1 - z0, color });
    }
  });
  return out;
}

/** What a map knows of its light and its lens (the fields of the mini map's paint). */
export interface SpecialMarkPaint {
  dusk: boolean;
  night?: boolean;
  /** State bits per node as the lens sets them, or null. */
  states: Uint8Array | null;
}

/** A sign is drawn in full from this size of its place in pixels (longer side); below it one square. */
export const SPECIAL_SIGN_PX = 9;
/** The square of a place too small for its sign: its edge in pixels. */
export const SPECIAL_DOT_PX = 3;

const css = (c: Rgb): string => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;

/** A day colour as the map shows it now. */
function toned(hex: string, paint: SpecialMarkPaint): string {
  const day = townRgb(hex);
  if (paint.dusk) {
    const depth = paint.night ? DEEP_DUSK : 1;
    const dark = townRgb(TOWN_DUSK.green);
    const base = nightTone(day);
    return css([(dark[0] + (base[0] - dark[0]) * 0.1) * depth, (dark[1] + (base[1] - dark[1]) * 0.1) * depth, (dark[2] + (base[2] - dark[2]) * 0.1) * depth]);
  }
  return css(paint.night ? nightTone(day) : day);
}

/** Whether a lens takes the place of this site away: its city is dimmed or hidden. */
function away(site: SpecialSite, paint: SpecialMarkPaint, nodeCount: number): boolean {
  const states = paint.states && paint.states.length === nodeCount ? paint.states : null;
  return !!states && site.owner >= 0 && (states[site.owner]! & (NodeState.Hidden | NodeState.Dimmed)) !== 0;
}

/**
 * Draws the signs of the special places onto a map from above, after its green. `toMap` gives the pixel of a world
 * point, `scale` the pixels per metre. Returns the number of rectangles.
 */
export function drawSpecialPlaces(
  city: CityPackage,
  paint: SpecialMarkPaint,
  view: { scale: number; toMap: (x: number, z: number) => readonly [number, number] },
  fill: (x: number, y: number, width: number, height: number, color: string) => void,
): number {
  if (city.stage !== "full") return 0;
  const sites = specialSceneOf(city).sites;
  if (sites.length === 0) return 0;
  let drawn = 0;
  /** Sites whose sign is not drawn: taken away by a lens, or too small and drawn as a square. */
  const skip = new Set<number>();
  sites.forEach((s, k) => {
    if (away(s, paint, city.nodeCount)) return void skip.add(k);
    if (Math.max(s.x1 - s.x0, s.z1 - s.z0) * view.scale >= SPECIAL_SIGN_PX) return;
    skip.add(k);
    const [x, y] = view.toMap(s.cx, s.cz);
    const edge = Math.max(SPECIAL_DOT_PX, Math.max(s.x1 - s.x0, s.z1 - s.z0) * view.scale);
    fill(x - edge / 2, y - edge / 2, edge, edge, toned(SPECIAL_SWATCH[s.place.kind], paint));
    drawn++;
  });
  for (const mark of specialMarks(city)) {
    if (skip.has(mark.site)) continue;
    const [x, y] = view.toMap(mark.x, mark.z);
    fill(x, y, Math.max(1, mark.w * view.scale), Math.max(1, mark.d * view.scale), toned(mark.color, paint));
    drawn++;
  }
  return drawn;
}
