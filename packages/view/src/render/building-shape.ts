/**
 * Measures of a building that more than one part of the renderer needs: how tall a storey is, how many rows of
 * windows a facade has, how high a building reaches with what stands on its roof. Pure numbers, no GPU.
 *
 * The vertex and fragment shaders of the buildings (`three/shaders.ts`) compute the same values; keep both in
 * step. `test/building-shape.test.ts` pins the numbers down.
 *
 * - **Storey.** A building is as tall as its lines of code, so a storey of fixed height stands for a
 *   fixed number of lines. The storey is chosen so that this number is a round one ("15 lines") and the height
 *   stays close to that of a real storey. One row of windows per storey makes heights countable.
 * - **Roof top.** A landmark carries a lantern on its roof, a building whose height was capped a spire (on the
 *   lantern if it has both), a customs gate battlements. Arcs and labels attach at the very top, so nothing of
 *   them hides inside. The spire grows with the logarithm of how far the lines exceed the cap (`spireHeight`); the
 *   renderer gets its height per building as an attribute, so this module is the only place of the rule.
 */

import { BuildingForm, doorsOf, Flag, NodeKind, Roof, Trait, type CityPackage } from "@codecivitas/core";

/** Height a storey should be close to, in metres. */
export const STOREY_TARGET = 3.2;
/** Storey height when the package does not say how tall a line is. */
export const STOREY_DEFAULT = 3;
/** Numbers of lines a storey may stand for. */
const ROUND_LINES = [1, 2, 3, 5, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000];

export interface Storey {
  /** Height of one storey in metres. */
  metres: number;
  /** Lines of code one storey stands for; null if the package does not carry the scale. */
  lines: number | null;
}

/** The storey of a city: a round number of lines that comes closest to `STOREY_TARGET`. */
export function storeyOf(metresPerLine: number | undefined): Storey {
  if (metresPerLine === undefined || !(metresPerLine > 0) || !Number.isFinite(metresPerLine)) return { metres: STOREY_DEFAULT, lines: null };
  let best = ROUND_LINES[0]!;
  for (const lines of ROUND_LINES) {
    if (Math.abs(lines * metresPerLine - STOREY_TARGET) < Math.abs(best * metresPerLine - STOREY_TARGET)) best = lines;
  }
  // Beyond the table (a solution of tiny or of huge types) the storey keeps its target height.
  const metres = best * metresPerLine;
  if (metres < STOREY_TARGET / 2 || metres > STOREY_TARGET * 2) return { metres: STOREY_TARGET, lines: Math.max(1, Math.round(STOREY_TARGET / metresPerLine)) };
  return { metres, lines: best };
}

/**
 * Rows of windows on a body of the given height. A body lower than a storey still has one row (a building
 * without windows reads as a ruin); above that a row counts once most of its storey is there.
 */
export function windowRows(bodyHeight: number, storey: number): number {
  if (!(bodyHeight > 0) || !(storey > 0)) return 0;
  return Math.max(1, Math.floor(bodyHeight / storey + 0.12));
}

/** Height of the rows: a storey, or the whole body if it is lower than one. */
export function rowPitch(bodyHeight: number, storey: number): number {
  return Math.min(storey, bodyHeight);
}

/**
 * Height of the body of a building, without its roof. The slabs of an opened building end where the roof
 * begins (`cutaway.ts`), and the facade is drawn on the body.
 */
export function bodyHeight(roof: number, flags: number, width: number, depth: number, height: number): number {
  if (flags & Flag.NotAnalyzed) return height;
  const m = Math.min(width, depth);
  let roofHeight = 0;
  if (roof === Roof.Truss) roofHeight = Math.min(3, height * 0.4);
  else if (roof === Roof.Gable) roofHeight = Math.min(m * 0.35, height * 0.3);
  else if (roof === Roof.Kiosk) roofHeight = Math.min(m * 0.45, height * 0.5);
  else if (roof === Roof.Other) roofHeight = Math.min(m * 0.3, height * 0.3);
  return height - roofHeight;
}

/** Height of the lantern a landmark carries on its roof; 0 for other buildings. */
export function lanternHeight(flags: number, width: number, depth: number): number {
  if (!(flags & Flag.Landmark) || flags & Flag.NotAnalyzed) return 0;
  return Math.min(4.5, Math.max(1.4, Math.min(width, depth) * 0.3));
}

/** Share of its capped height the spire of a building just above the cap takes. */
export const SPIRE_SHARE = 0.22;
/** Share of the capped height the spire grows by each time the lines double beyond the cap. */
export const SPIRE_SHARE_PER_DOUBLING = 0.2;
/** Most the spire takes of the capped height: reached at about 30 times the lines of the cap. */
export const SPIRE_MAX_SHARE = 1.2;
/** Lowest spire in metres, so that a low capped building of a tiny city still carries one that shows. */
export const SPIRE_MIN = 6;

/**
 * How many times the lines of a capped building exceed the cap: its lines over the lines its height stands for
 * (`lines × metresPerLine / height`). 1 where the package does not say (no `lines`, no `metresPerLine`), for a
 * building that is not capped, and never below 1.
 */
export function spireRatio(city: CityPackage, node: number): number {
  const flags = city.flags[node]!;
  if (!(flags & Flag.Spire) || flags & Flag.NotAnalyzed) return 1;
  const lines = city.lines?.[node];
  const perLine = city.metresPerLine;
  const height = city.height[node]!;
  if (lines === undefined || perLine === undefined || !(perLine > 0) || !(height > 0)) return 1;
  const ratio = (lines * perLine) / height;
  return Number.isFinite(ratio) ? Math.max(1, ratio) : 1;
}

/**
 * Height of the spire of a building whose height was capped; 0 for other buildings. The body stays linear up to the
 * cap; what lies beyond it the spire shows on a logarithmic scale: a fifth of the capped height more for
 * each doubling of the lines (`ratio`, see `spireRatio`), so a type with twenty times the lines of the cap stands out
 * from one just above it, and the rest of the city keeps its scale.
 */
export function spireHeight(flags: number, height: number, ratio = 1): number {
  if (!(flags & Flag.Spire) || flags & Flag.NotAnalyzed) return 0;
  const doublings = ratio > 1 && Number.isFinite(ratio) ? Math.log2(ratio) : 0;
  return Math.max(SPIRE_MIN, height * Math.min(SPIRE_MAX_SHARE, SPIRE_SHARE + SPIRE_SHARE_PER_DOUBLING * doublings));
}

/** The spire of a node of a package (`spireHeight` with its `spireRatio`). */
export function spireOf(city: CityPackage, node: number): number {
  return spireHeight(city.flags[node]!, city.height[node]!, spireRatio(city, node));
}

/**
 * Half the width of the foot of a spire: a tenth of the narrower side of the building, wider for a tall spire, so a
 * spire keeps a slender form however tall it grows and shows from above as well. The shader does the same.
 */
export function spireFoot(width: number, depth: number, spire: number): number {
  return Math.max(0.5, Math.min(width, depth) * 0.1, spire * 0.045);
}

/** Narrowest foot of a spire on screen, CSS pixels: that of a building just above the cap. */
export const SPIRE_FOOT_PX = 2;
/** What the narrowest foot gains up to the tallest spire (`SPIRE_MAX_SHARE`), CSS pixels. */
export const SPIRE_FOOT_GROW_PX = 2.5;

/**
 * The narrowest foot of a spire on screen: from afar every spire is a
 * needle of a few pixels, so the tallest outlier (a spire as tall as its building) would look like any other. Its
 * foot grows with its share of the building's height, from `SPIRE_FOOT_PX` just above the cap to `SPIRE_FOOT_PX +
 * SPIRE_FOOT_GROW_PX` at `SPIRE_MAX_SHARE`. Only from afar: close up the foot in metres (`spireFoot`) is wider. The
 * shader does the same.
 */
export function spireFootPx(spire: number, height: number): number {
  if (!(spire > 0)) return 0;
  return SPIRE_FOOT_PX + SPIRE_FOOT_GROW_PX * spireRank(spire, height);
}

/**
 * Where a spire stands among all spires, 0 for one just above the cap to 1 for the tallest (`SPIRE_MAX_SHARE`): its
 * share of the building's height. A low building carries at least `SPIRE_MIN`: its share counts against the height
 * where that is the usual share. The shader does the same.
 */
export function spireRank(spire: number, height: number): number {
  if (!(spire > 0)) return 0;
  const share = spire / Math.max(height, SPIRE_MIN / SPIRE_SHARE);
  return Math.min(1, Math.max(0, (share - SPIRE_SHARE) / (SPIRE_MAX_SHARE - SPIRE_SHARE)));
}

/** Shortest a spire is on screen from afar, CSS pixels: that of a building just above the cap. */
export const SPIRE_LENGTH_PX = 4;
/** What the shortest length gains up to the tallest spire (`SPIRE_MAX_SHARE`), CSS pixels. */
export const SPIRE_LENGTH_GROW_PX = 26;
/** A spire drawn from afar is at most this many times as long as it is. */
export const SPIRE_STRETCH_MAX = 4;

/**
 * Length a spire is drawn with, in metres. In the overview of a
 * large solution a capped building is a few pixels tall, and its spire, even one as tall as the building, a few pixels
 * more: the greatest outliers did not stand out from the rest. From afar a spire is therefore at least
 * `SPIRE_LENGTH_PX + SPIRE_LENGTH_GROW_PX × spireRank²` pixels long on screen (squared: the few greatest outliers
 * stand out from the many just above the cap), at most `SPIRE_STRETCH_MAX` times its length. `pxPerMetre` is how many
 * pixels a metre upwards at its foot covers on screen (0 or less: as it is). Close up a spire is longer than that and
 * stays as it is. The shader does the same; labels keep clear of the drawn spire (`placeLabels`).
 */
export function spireDrawnLength(spire: number, height: number, pxPerMetre: number): number {
  if (!(spire > 0)) return 0;
  if (!(pxPerMetre > 0) || !Number.isFinite(pxPerMetre)) return spire;
  const rank = spireRank(spire, height);
  const px = SPIRE_LENGTH_PX + SPIRE_LENGTH_GROW_PX * rank * rank;
  return Math.max(spire, Math.min(px / pxPerMetre, spire * SPIRE_STRETCH_MAX));
}

/** How far a building reaches above its `height`: lantern and spire. */
export function crownHeight(flags: number, width: number, depth: number, height: number, ratio = 1): number {
  return lanternHeight(flags, width, depth) + spireHeight(flags, height, ratio);
}

/** Height of the battlements of a customs gate: a slab with a notched rim that covers its roof. */
export const BATTLEMENTS = 0.9;

/**
 * Height of what a public service lays over the middle of its roof, where arcs and signs attach: the battlements
 * of a customs gate, which has them on a level roof and gives them up for the lantern of a landmark. What the
 * other forms put on a roof stands beside its middle or is flat (`serviceAnnex` in `three/building-shaders.ts`).
 */
export function serviceCrown(form: number, roof: number, flags: number): number {
  if (form !== BuildingForm.Customs || roof !== Roof.Flat || flags & (Flag.Landmark | Flag.NotAnalyzed)) return 0;
  return BATTLEMENTS;
}

/**
 * Building form of a node (`BuildingForm`). A package without the column (an older layout, a hand-made city) falls
 * back to what the roof says: framework, kiosk, house, and an office for everything else.
 */
export function formOf(city: CityPackage, node: number): number {
  if (city.form) return city.form[node]!;
  const roof = city.roof[node];
  return roof === Roof.Truss ? BuildingForm.Frame : roof === Roof.Kiosk ? BuildingForm.Kiosk : roof === Roof.Gable ? BuildingForm.House : BuildingForm.Office;
}

/**
 * Forms the renderer has no building for yet, and the form it draws instead. Empty today: every form of core has
 * its own building, the public services (police station to customs gate, 11 to 16). A form that core
 * adds later gets an entry here until the shaders draw it; the legend then says "drawn as … for now" by itself.
 */
export const STAND_IN_FORMS: Readonly<Partial<Record<number, number>>> = {};

/** Highest form the shaders know (`FORMS` in `three/building-shaders.ts`). */
const DRAWN_FORMS_MAX = BuildingForm.Customs;

/**
 * The form the renderer draws for a building form: the form itself, its stand-in while it has no model, and an
 * office for a value no table knows (a newer layout).
 */
export function drawnForm(form: number): number {
  const standIn = STAND_IN_FORMS[form];
  if (standIn !== undefined) return standIn;
  return Number.isInteger(form) && form >= 0 && form <= DRAWN_FORMS_MAX ? form : BuildingForm.Office;
}

/** Entrance doors of a building, 0 to 3 (`doorsFor` in core); one door if the package does not say. */
export function doorsAt(city: CityPackage, node: number): number {
  return city.traits ? doorsOf(city.traits[node]!) : 1;
}

/** True if the building form is a guess from the name or the project, not a fact of the model. */
export function isGuessed(city: CityPackage, node: number): boolean {
  return city.traits ? (city.traits[node]! & Trait.Guessed) !== 0 : false;
}

/**
 * True if another type refers to this one: its fan-in, the number the people in front of a building follow, is
 * above zero. At night the windows of such a building are lit and all others stay dark. On or off,
 * nothing in between: it is a fact of the model, not a rating. A package without the column lights nothing.
 */
export function isReferenced(city: CityPackage, node: number): boolean {
  return city.fanIn !== undefined && city.kind[node] === NodeKind.Building && city.fanIn[node]! > 0;
}

/** True if this city can show lit windows at night: it has buildings and knows who refers to them. */
export function hasNightWindows(city: CityPackage | null): boolean {
  return city !== null && city.stage === "full" && city.fanIn !== undefined;
}

/** The highest point of a building of a city package, in metres above the ground; 0 for other nodes. */
export function roofTop(city: CityPackage, node: number): number {
  if (city.kind[node] !== NodeKind.Building) return 0;
  const h = city.height[node]!;
  const flags = city.flags[node]!;
  return h + crownHeight(flags, city.lot[node * 4 + 2]!, city.lot[node * 4 + 3]!, h, spireRatio(city, node)) + serviceCrown(drawnForm(formOf(city, node)), city.roof[node]!, flags);
}

/** A box on the ground in front of a building: x from the middle of its front, z outwards from the front wall. */
export interface FrontBox {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Something to be seen from the street (a car, a letter box): nobody stands before it either. */
  seen?: boolean;
}

const clampTo = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * What stands on the ground before the front (south side) of a building of a form, as the shaders draw it
 * (`annex`/`serviceAnnex` in `three/building-shaders.ts`; keep both in step): the patrol car, the letter box, the
 * van and the ramp of a post office, the transformer cabinet, booth and barrier of a customs gate, the portico of a
 * hall, the ramp of a warehouse, the counter of a kiosk. Roofs and canopies stand high enough to walk under. `w` is
 * the width of the front, `open` says the type is public (it has an entrance).
 */
export function frontAnnexes(form: number, w: number, open: boolean): FrontBox[] {
  const around = (cx: number, width: number, z0: number, z1: number): FrontBox => ({ x0: cx - width / 2, x1: cx + width / 2, z0, z1 });
  const seen = (b: FrontBox): FrontBox => ({ ...b, seen: true });
  switch (drawnForm(form)) {
    case BuildingForm.Hall:
      return [around(0, w * 0.72, 0, 1.3)];
    case BuildingForm.Warehouse:
      return [around(0, w * 0.8, 0, 1.3)];
    case BuildingForm.Kiosk:
      return [around(0, w * 0.8, 0, 0.45)];
    case BuildingForm.Police: {
      const len = clampTo(w * 0.42, 2.3, 4.2);
      return [seen(around(w / 2 - len / 2 - 0.1, len, 0.45, 0.45 + clampTo(len * 0.42, 1.1, 1.8)))];
    }
    case BuildingForm.Post: {
      const len = clampTo(w * 0.4, 2.2, 4.4);
      const out = [seen(around(-w / 2 + Math.max(0.6, w * 0.16), 0.55, 0.475, 0.925)), seen(around(w / 2 - 0.1 - len / 2, len, 0.3, 0.3 + clampTo(len * 0.44, 1.1, 1.9)))];
      const rw = Math.min(clampTo(w * 0.16, 0.8, 2.6), w / 2 - 0.1 - len - 0.65);
      if (rw > 0.3) out.push(around(w / 2 - 0.1 - len - rw / 2, rw, 0, 1.3));
      return out;
    }
    case BuildingForm.Power: {
      const bw = Math.min(1.5, w * 0.28);
      return [seen(around(-w / 2 + bw / 2 + 0.3, bw, 0.3, 0.3 + bw * 0.6))];
    }
    case BuildingForm.Customs: {
      const len = clampTo(w * 0.55, 2.2, 6.0);
      const bw = clampTo(w * 0.2, 1.0, 1.7);
      const booth = Math.max(-len / 2 - 0.5 - bw / 2, -w / 2 + bw / 2);
      const pivot = Math.max(-len / 2, booth + bw / 2 + 0.35);
      // The bar is down at knee height when the type is not public; up, only its post stands in the way.
      const bar = open ? around(pivot, 0.16, 0.82, 0.98) : { x0: pivot, x1: pivot + len, z0: 0.82, z1: 0.98 };
      return [seen(around(booth, bw, 0.25, 0.25 + bw)), around(pivot - 0.12, 0.4, 0.7, 1.1), bar];
    }
    default:
      return [];
  }
}
