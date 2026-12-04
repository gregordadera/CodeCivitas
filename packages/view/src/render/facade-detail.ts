/**
 * Details of a building that only show from close by: pure rules, no DOM and no three.js. The building
 * shaders (`three/building-shaders.ts`) take their tables and thresholds from here; keep both in step.
 *
 * - **Wall material** repeats the building form at eye level, where the roof cannot be seen: brick for a house,
 *   a raster of glass for an office, sheet metal for a warehouse and a factory, stone for a town hall and a customs
 *   gate, light tiles for a hospital, boards for a shed, fair-faced concrete for a power plant, a riveted steel
 *   frame for a station, bands under the windows for a school, pilasters between the windows for a post office,
 *   plaster for the rest. It means something, so it is there at every graphics level; a lower level shows it later. The colour of
 *   the project stays the colour of the wall: a material only changes brightness and structure.
 * - **Ornament** means nothing: plinth and ground floor, details on the roof (vents, a hatch, an antenna, the coping,
 *   the courses of a pitched roof), window frames and glazing bars, curtains. The lowest graphics level leaves it out.
 * - **Curtains** take one of a few quiet fabric tones and a style from the ID of the type, so a building is known
 *   again by its windows. They are drawn behind the glass by day only: at night the glass of a referenced building is
 *   lit, and nothing must change how much of a window is light.
 * - Everything fades in by the size on screen (metres per pixel), and every pattern also fades once its period gets
 *   smaller than a few pixels, so nothing flickers from afar.
 */

import { DETAIL, DETAIL_LEVELS, type DetailLevel, type DetailSettings } from "./detail.js";
import { messages } from "../i18n/i18n.js";

const m = messages("facadeDetail", {
  wallWord: { en: "wall material", de: "Wandmaterial" },
  wallMeaning: {
    en: "from close by it repeats the kind of building: brick a house, glass raster an office, sheet metal a warehouse or factory, stone a town hall or customs gate, tiles a hospital, boards a shed, concrete a power plant, riveted steel frame a station, bands under the windows a school, pilasters between the windows a post office",
    de: "aus der Nähe wiederholt es die Gebäudeart: Ziegel Wohnhaus, Glasraster Bürohaus, Wellblech Lager oder Fabrik, Naturstein Rathaus oder Zolltor, Fliesen Krankenhaus, Bretter Schuppen, Beton Kraftwerk, genietetes Stahlfachwerk Bahnhof, Bänder unter den Fenstern Schule, Lisenen zwischen den Fenstern Post",
  },
});

/** The material of a wall; the numbers are the constants of the shader. */
export const WallMaterial = {
  Plaster: 0,
  Brick: 1,
  Glass: 2,
  Metal: 3,
  Stone: 4,
  Tile: 5,
  Boards: 6,
  Concrete: 7,
  Steel: 8,
  Bands: 9,
  Pilasters: 10,
} as const;
export type WallMaterial = (typeof WallMaterial)[keyof typeof WallMaterial];

const W = WallMaterial;

/**
 * Wall material per building form, in the order of `BuildingForm` (core/townscape.ts): office, town hall, station,
 * warehouse, factory, house, shop, school, shed, kiosk, framework, police station, fire station, hospital, post
 * office, power plant, customs gate. A form without a material of its own is plaster, the neutral wall.
 */
export const WALL_MATERIAL_OF_FORM: readonly WallMaterial[] = [
  W.Glass, // office: raster of glass
  W.Stone, // town hall
  W.Steel, // station: a riveted steel frame, as of a station hall
  W.Metal, // warehouse: sheet metal
  W.Metal, // factory: sheet metal
  W.Brick, // house
  W.Plaster, // shop: the shop window says it
  W.Bands, // school: a dark band under the windows of every storey
  W.Boards, // shed
  W.Plaster, // kiosk: a counter under a roof
  W.Plaster, // framework: no walls to speak of
  W.Plaster, // police station: the chequered band says it
  W.Plaster, // fire station: the red gates say it
  W.Tile, // hospital: light tiles on its white walls
  W.Pilasters, // post office: light pilasters between the windows and at the corners
  W.Concrete, // power plant
  W.Stone, // customs gate: like the town hall, a building of the state
];

/** Material of the wall of a building form; plaster for a value outside the table. */
export function wallMaterialOf(form: number): WallMaterial {
  return WALL_MATERIAL_OF_FORM[form] ?? W.Plaster;
}

/** The wall material shows from about this many metres per pixel (times the reach of the graphics level). */
export const MATERIAL_AT = 0.12;
/** Plinth, ground floor and the details on the roof show from about this many metres per pixel. */
export const ORNAMENT_AT = 0.25;
/** Window frames, glazing bars and curtains show from about this many metres per pixel. */
export const TRIM_AT = 0.12;

/**
 * How much of a detail shows at a size on screen: 1 once a pixel is less than three quarters of `at` (times
 * `reach`), 0 above five quarters of it, smooth in between. The shader computes the same (`fadeIn`).
 */
export function fadeIn(metresPerPixel: number, at: number, reach = 1): number {
  return 1 - smoothstep(at * reach * 0.75, at * reach * 1.25, metresPerPixel);
}

/**
 * How much of a pattern with the given period shows: all of it while a period spans six pixels or more, none once
 * it spans three or fewer. This is what keeps bricks and ribs from flickering from afar (`patternSeen`).
 */
export function patternSeen(period: number, metresPerPixel: number): number {
  return 1 - smoothstep(period / 6, period / 3, metresPerPixel);
}

/**
 * How a material is drawn. Every material is one pattern of blocks in courses, so the shader runs one short path for
 * all of them, and the table lives in the vertex shader:
 *
 * - `course`: height of a course in metres; 0 for none (boards), -1 for half a storey (the transoms of a glass raster).
 * - `length`: length of a block along the wall, or the distance between two mullions, ribs or boards.
 * - `shift`: how far every other course is shifted, in blocks (0.5 for bricks); -1 for a shift of its own per course
 *   from the ID (stone).
 * - `tone`: how much the brightness of single blocks differs.
 * - `across`, `along`: brightness of the joints between courses and between blocks; above 1 is a light joint
 *   (mortar), 1 no joint.
 * - `rib`: depth of the ribs of sheet metal, as brightness, with the period `length`.
 * - `base`: brightness of the material as a whole.
 *
 * Three figures follow the windows instead of a fixed grid: they sit on the storeys and on the window bays of the
 * facade, so they line up with the windows of every building form. The shader draws them where it lays out the
 * windows anyway, only for a material that has one; a material with a figure has no blocks and skips the path of the
 * blocks. Each figure is a brightness, 1 for none:
 *
 * - `band`: a band from the floor of every storey up to just under its windows (the bands of a school).
 * - `pilaster`: a pilaster, a flat vertical strip, at every joint of two window bays and at the corners (post office).
 * - `steel`: a steel frame: a post at every joint of two window bays, a beam at every floor, a brace across the
 *   lower part of every bay, rivets along posts and beams (station).
 *
 * Only brightness changes: the colour of the wall stays the colour of the project. Bricks, ribs and boards are drawn
 * larger than real ones, so they can be read at a few pixels.
 */
export interface MaterialLook {
  course: number;
  length: number;
  shift: number;
  tone: number;
  across: number;
  along: number;
  rib: number;
  base: number;
  band: number;
  pilaster: number;
  steel: number;
}

/** Half the width of a pilaster, in metres. */
export const PILASTER_HALF = 0.26;
/** Half the width of a post, a beam and a brace of a steel frame, in metres. */
export const STEEL_HALF = 0.09;
/** Distance between two rivets along a post or a beam, in metres. */
export const RIVET_PITCH = 0.3;

const NO_FIGURE = { band: 1, pilaster: 1, steel: 1 };
const PLAIN: MaterialLook = { course: 0, length: 1, shift: 0, tone: 0, across: 1, along: 1, rib: 0, base: 1, ...NO_FIGURE };

export const MATERIAL_LOOK: Readonly<Record<WallMaterial, MaterialLook>> = {
  [W.Plaster]: PLAIN,
  [W.Brick]: { course: 0.3, length: 0.75, shift: 0.5, tone: 0.16, across: 1.3, along: 1.3, rib: 0, base: 0.92, ...NO_FIGURE },
  [W.Glass]: { course: -1, length: 0.75, shift: 0, tone: 0, across: 0.55, along: 0.55, rib: 0, base: 0.86, ...NO_FIGURE },
  [W.Metal]: { course: 2.4, length: 0.5, shift: 0, tone: 0, across: 0.86, along: 1, rib: 0.09, base: 0.97, ...NO_FIGURE },
  [W.Stone]: { course: 0.6, length: 1.1, shift: -1, tone: 0.16, across: 0.78, along: 0.78, rib: 0, base: 1.04, ...NO_FIGURE },
  [W.Tile]: { course: 0.45, length: 0.45, shift: 0, tone: 0.06, across: 0.87, along: 0.87, rib: 0, base: 1, ...NO_FIGURE },
  [W.Boards]: { course: 0, length: 0.35, shift: 0, tone: 0.14, across: 1, along: 0.8, rib: 0, base: 0.96, ...NO_FIGURE },
  // Large panels of formwork: their joints and their tones are as strong as those of stone, or the few lines of a
  // wall of concrete are lost from across a street.
  [W.Concrete]: { course: 1.2, length: 2.4, shift: 0, tone: 0.16, across: 0.76, along: 0.76, rib: 0, base: 0.98, ...NO_FIGURE },
  // The three below have no blocks (`base` 1): the shader draws them with the windows, not as blocks. A dark steel
  // frame on the plain wall.
  [W.Steel]: { ...PLAIN, steel: 0.62 },
  // Dark bands under the windows, plaster between them.
  [W.Bands]: { ...PLAIN, band: 0.78 },
  // Light pilasters with a thin shadow at their edges.
  [W.Pilasters]: { ...PLAIN, pilaster: 1.34 },
};

/**
 * Whether a material draws a figure that follows the windows. Only such a material takes the path of the figures in
 * the shader (a branch that is the same for a whole building), so the other materials do not pay for them.
 */
export function hasFigure(look: MaterialLook): boolean {
  return look.band !== 1 || look.pilaster !== 1 || look.steel !== 1;
}

/** The smallest period of a material's pattern, in metres (for `patternSeen`); half a storey counts as 1.5 m. */
export function finestPeriod(look: MaterialLook): number {
  const course = look.course < 0 ? 1.5 : look.course;
  return course > 0 ? Math.min(course, look.length) : look.length;
}

/**
 * Quiet fabric tones of curtains, light and of low saturation, so they never compete with the colour of the
 * project on the wall. Linear-ish sRGB values 0..1 as the shader takes them.
 */
export const CURTAIN_TONES: readonly (readonly [number, number, number])[] = [
  [0.93, 0.92, 0.88], // white linen
  [0.86, 0.82, 0.74], // sand
  [0.78, 0.8, 0.82], // grey
  [0.84, 0.76, 0.72], // old rose
  [0.76, 0.8, 0.74], // sage
  [0.74, 0.78, 0.84], // dove blue
  [0.88, 0.84, 0.7], // straw
  [0.8, 0.74, 0.8], // lilac grey
];

/** How curtains hang: drawn to both sides, to one side, a blind from above, a net over the whole pane. */
export const CurtainStyle = { Sides: 0, OneSide: 1, Blind: 2, Net: 3 } as const;
export type CurtainStyle = (typeof CurtainStyle)[keyof typeof CurtainStyle];

/**
 * The trim of a building from the ID of its type, 0..31: bits 0 to 2 the curtain tone, bits 3 and 4 the curtain
 * style. Fixed by the ID, so the same type has the same curtains in every session.
 */
export function trimOf(id: string): number {
  const h = hashText(id);
  // Mix the high bits in: FNV-1a has its best bits at the top.
  return ((h >>> 27) ^ (h >>> 11) ^ h) & 31;
}

export function curtainTone(trim: number): number {
  return trim & 7;
}

export function curtainStyle(trim: number): CurtainStyle {
  return ((trim >> 3) & 3) as CurtainStyle;
}

/**
 * The third component of the per-instance form attribute: bit 0 says that the form is a guess, the bits above
 * carry the trim. Fits a byte.
 */
export function packGuessAndTrim(guessed: boolean, trim: number): number {
  return (guessed ? 1 : 0) + 2 * (trim & 31);
}

export function unpackGuessAndTrim(value: number): { guessed: boolean; trim: number } {
  return { guessed: (value & 1) === 1, trim: (value >> 1) & 31 };
}

/** The graphics level of a set of settings (the renderer passes an entry of `DETAIL`); 3 if it is none of them. */
export function levelOfSettings(detail: DetailSettings): DetailLevel {
  for (const level of DETAIL_LEVELS) if (DETAIL[level] === detail) return level;
  for (const level of DETAIL_LEVELS) if (DETAIL[level].windowReach === detail.windowReach) return level;
  return 3;
}

/**
 * What a graphics level shows of the details from close by: the wall material always (it means something), from as
 * far as `materialReach` times the usual distance; ornament not on the lowest level.
 */
export function facadeDetailAt(level: DetailLevel): { materialReach: number; ornament: boolean } {
  return { materialReach: DETAIL[level].windowReach, ornament: level > 1 };
}

/** The line of the city key for the wall material. */
export function wallMaterialKey(): { word: string; meaning: string } {
  return { word: m("wallWord"), meaning: m("wallMeaning") };
}

/** FNV-1a over a text, as `hashText` in `scatter.ts` (kept here so the facade does not depend on the ground). */
function hashText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}
