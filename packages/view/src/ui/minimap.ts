/**
 * Mini map: the whole land in a corner of the window, with the field of view, the selection and the
 * marks. This module is the logic without DOM: where the land sits in the panel, which areas are drawn in which
 * colour, where the points go, what a press and a drag mean and when there is room for the panel at all.
 * `minimap-panel.ts` draws it.
 *
 * North is up, as on the map from above: x runs to the right, z down.
 */

import { Flag, hasLandscape, Landscape, landscapeAreas, NodeKind, type CityPackage, type Scenery } from "@codecivitas/core";
import { CageStyle, PITS_MAX, PropKind, type ConstructionSites, type SitePicture } from "../render/construction.js";
import { CAR_PARK_COLORS } from "../render/car-parks.js";
import { DecorKind, greensOf } from "../render/greens.js";
import { insideOutline } from "../render/ground-view.js";
import { DEEP_DUSK } from "../render/daylight.js";
import { familyOf, ParkFamily, ParkStyle, parkMapColor } from "../render/park-kinds.js";
import { pondOf } from "../render/park-layout.js";
import { hatchSegments, type HatchSegment } from "../render/hatch.js";
import { activeScenery } from "../render/scenery.js";
import { landPair, nightTone, TOWN, TOWN_DUSK, townColor, townRgb } from "../render/town-colors.js";
import { NodeState } from "../render/types.js";

// --- where the land sits in the panel ---------------------------------------------------------------------------

/** The land inside a panel of `width` × `height` CSS pixels: world = (pixel - offset) / scale + origin. */
export interface MinimapFrame {
  width: number;
  height: number;
  /** Pixels per metre. */
  scale: number;
  /** World position of the land's north-west corner and its pixel position. */
  x0: number;
  z0: number;
  offsetX: number;
  offsetY: number;
}

export interface MinimapBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

const PAD = 5;
const MIN_SIDE = 64;

/** The bounds of the land of a city package. */
export function landBounds(city: CityPackage): MinimapBounds {
  const [x, z, w, d] = [city.lot[0] ?? 0, city.lot[1] ?? 0, city.lot[2] ?? 1, city.lot[3] ?? 1];
  return { minX: x, minZ: z, maxX: x + Math.max(1, w), maxZ: z + Math.max(1, d) };
}

/**
 * Fits the land into a panel of at most `maxWidth` × `maxHeight` pixels. The panel takes the shape of the land,
 * so a wide land gives a low panel; it is never narrower than a thumb.
 */
export function minimapFrame(bounds: MinimapBounds, maxWidth: number, maxHeight: number): MinimapFrame {
  const w = Math.max(1e-6, bounds.maxX - bounds.minX);
  const d = Math.max(1e-6, bounds.maxZ - bounds.minZ);
  const scale = Math.min((maxWidth - 2 * PAD) / w, (maxHeight - 2 * PAD) / d);
  const width = Math.min(maxWidth, Math.max(MIN_SIDE, Math.ceil(w * scale + 2 * PAD)));
  const height = Math.min(maxHeight, Math.max(MIN_SIDE, Math.ceil(d * scale + 2 * PAD)));
  return { width, height, scale, x0: bounds.minX, z0: bounds.minZ, offsetX: (width - w * scale) / 2, offsetY: (height - d * scale) / 2 };
}

export function toMap(frame: MinimapFrame, x: number, z: number): [number, number] {
  return [frame.offsetX + (x - frame.x0) * frame.scale, frame.offsetY + (z - frame.z0) * frame.scale];
}

export function toWorld(frame: MinimapFrame, px: number, py: number): [number, number] {
  return [frame.x0 + (px - frame.offsetX) / frame.scale, frame.z0 + (py - frame.offsetY) / frame.scale];
}

// --- areas: cities and districts in the colours of the lens -------------------------------------------------------

/** What the lens shows, as the view app hands it to the renderer. */
export interface MinimapPaint {
  /** The relations lens darkens the city; what it highlights glows. */
  dusk: boolean;
  /** Dark mode: without a lens the map shows the night of the city, under a lens the deeper dusk. */
  night?: boolean;
  /** The scenery the land, the water and the forest are painted in; absent: the one of the window. */
  scenery?: Scenery;
  /** Colour per node as index into `palette`, or null for the base colours of the package. */
  colors: Uint16Array | null;
  palette: readonly string[] | null;
  /** State bits per node as the lens sets them (`NodeState`), or null. */
  states: Uint8Array | null;
  /**
   * The lens orders its palette by strength, the later entry the stronger (a tiered lens such as Complexity): a
   * district then glows in the colour of its strongest highlighted building instead of its first one.
   */
  strongest?: boolean;
}

type Rgb = [number, number, number];

// The ground has the colours of the city itself (`town-colors.ts`); the tones for mixing are the map's own. The open
// land, the water and the plain green of a city are those of the scenery (`landOf`, `waterOf`, `greenOf`).
const DAY = {
  gravel: townRgb(TOWN.gravel) as Rgb,
  street: [125, 134, 144] as Rgb,
  paper: [255, 255, 255] as Rgb,
  idle: [195, 202, 209] as Rgb,
};
const DUSK = {
  land: [15, 19, 26] as Rgb,
  water: townRgb(TOWN_DUSK.water) as Rgb,
  green: townRgb(TOWN_DUSK.green) as Rgb,
  city: [24, 29, 38] as Rgb,
  district: [36, 42, 53] as Rgb,
};
/** The dusk of dark mode: the same colours, deeper, as in the city. */
const deep = (c: Rgb): Rgb => [c[0] * DEEP_DUSK, c[1] * DEEP_DUSK, c[2] * DEEP_DUSK];
const DEEP = { land: deep(DUSK.land), water: deep(DUSK.water), green: deep(DUSK.green), city: deep(DUSK.city), district: deep(DUSK.district) };
/** The night: the ground of the city at night; project colours are graded like its buildings. */
const NIGHT = {
  gravel: townRgb(townColor("gravel", true)) as Rgb,
  street: townRgb(townColor("street", true)) as Rgb,
  paving: townRgb(townColor("paving", true)) as Rgb,
  idle: [44, 50, 59] as Rgb,
};
const duskOf = (paint: MinimapPaint) => (paint.night ? DEEP : DUSK);
type Lit = Pick<MinimapPaint, "night" | "scenery">;
/** The open land and the water by day or at night, in the scenery of the paint. */
const landOf = (paint: Lit): Rgb => townRgb(townColor("meadow", paint.night === true, paint.scenery ?? activeScenery())) as Rgb;
const waterOf = (paint: Lit): Rgb => townRgb(townColor("water", paint.night === true, paint.scenery ?? activeScenery())) as Rgb;
/** The plain green of a park, or the meadow of a city, by day or at night, in the scenery of the paint. */
const greenOf = (paint: Lit, key: "park" | "cityGreen"): Rgb => townRgb(townColor(key, paint.night === true, paint.scenery ?? activeScenery())) as Rgb;
/** Width of the water along the border of a region in metres, as in the city; on the map at least a pixel. */
const WATER_WIDTH = 4;
/** A region smaller than this many pixels gets no water: it would be all water. */
const WATER_MIN_PX = 8;
/** A park shows from this size in pixels (longer side). */
const GREEN_MIN_PX = 1.5;
/** A district carries its hatching from this size in pixels (shorter side); below that the lighter colour speaks alone. */
const HATCH_MIN_PX = 4;
/** Distance between two lines of the hatching in pixels, across the lines. */
const HATCH_SPACING_PX = 3.5;

function parse(hex: string | undefined): Rgb {
  const m = hex ? /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim()) : null;
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [128, 128, 128];
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function css(c: Rgb, shade = 1): string {
  const v = (x: number) => Math.max(0, Math.min(255, Math.round(x * shade)));
  return `rgb(${v(c[0])},${v(c[1])},${v(c[2])})`;
}

/** Background of the panel: the land, by day and at night that of the scenery. */
export function minimapBackground(dusk: boolean, night = false, scenery: Scenery = activeScenery()): string {
  return css(dusk ? duskOf({ dusk, night, colors: null, palette: null, states: null }).land : landOf({ night, scenery }));
}

/**
 * Calls `fill` for every city and district that is large enough to see, parents first, with its rectangle in
 * panel pixels and its colour. Returns the number of rectangles.
 *
 * - Day: a city is the darker street level in its colour, its districts the lighter blocks, so the colour of the
 *   city is what one reads. Test projects are greyed, as in the city.
 * - Night (dark mode): the same picture on dark ground, the colours of the projects graded like the buildings.
 * - Dusk (relations lens): dark ground. A district glows in the colour of the role if the lens highlights it or a
 *   building in it; what the lens dims is darker still, what it hides is left out. Deeper in dark mode.
 * - Hatching (`NodeState.Hatched`): a district that glows because of its buildings is hatched if all its
 *   highlighted buildings are, as a far-view block is (`BlockStates`); so is a highlighted district that carries the
 *   bit itself. With a highlighted building without hatching the district takes that colour and stays plain.
 *   `hatch` gets the lines for it (`hatchSegments`) and their colour, after the `fill` of the same district.
 *
 * `fill` also learns the node of the rectangle: the 2D map (`render/flat/`) keeps nested districts in their order
 * when it paints the rectangles grouped by colour.
 */
export function drawPlates(
  city: CityPackage,
  paint: MinimapPaint,
  frame: MinimapFrame,
  fill: (x: number, y: number, width: number, height: number, color: string, node: number) => void,
  hatch?: (lines: readonly HatchSegment[], color: string) => void,
): number {
  const { kind, parent, lot, flags, color, nodeCount } = city;
  const states = paint.states && paint.states.length === nodeCount ? paint.states : null;
  const colors = paint.colors && paint.colors.length === nodeCount ? paint.colors : null;
  const palette = colors && paint.palette ? paint.palette : city.palette;
  const tints = new Map<number, Rgb>();
  const tint = (i: number): Rgb => {
    const k = colors ? colors[i]! : color[i]!;
    let t = tints.get(k);
    if (!t) tints.set(k, (t = parse(palette[k])));
    return t;
  };

  // Districts that hold a highlighted building glow in its colour: in that of the first one without hatching, or,
  // if all of them are hatched, in that of the first one, and hatched.
  let lit: Int32Array | null = null;
  let doubt: Uint8Array | null = null;
  if (states) {
    for (let i = 1; i < nodeCount; i++) {
      if (kind[i] !== NodeKind.Building || !(states[i]! & NodeState.Highlighted) || states[i]! & NodeState.Hidden) continue;
      lit ??= new Int32Array(nodeCount).fill(-1);
      const p = parent[i]!;
      if (p <= 0) continue;
      if (states[i]! & NodeState.Hatched) {
        doubt ??= new Uint8Array(nodeCount);
        if (lit[p]! < 0) {
          lit[p] = i;
          doubt[p] = 1;
        }
      } else if (lit[p]! < 0 || (doubt && doubt[p]) || (paint.strongest && colors !== null && colors[i]! > colors[lit[p]!]!)) {
        lit[p] = i;
        if (doubt) doubt[p] = 0;
      }
    }
  }

  let drawn = 0;
  let depth = 0;
  const depths = new Uint8Array(nodeCount);
  for (let i = 1; i < nodeCount; i++) {
    depth = depths[i] = Math.min(255, depths[parent[i]!]! + 1);
    const k = kind[i]!;
    if (k !== NodeKind.City && k !== NodeKind.District) continue;
    const state = states ? states[i]! : 0;
    if (state & NodeState.Hidden) continue;
    const glow = lit ? lit[i]! : -1;
    const o = i * 4;
    let w = lot[o + 2]! * frame.scale;
    let h = lot[o + 3]! * frame.scale;
    const marked = glow >= 0 || (state & NodeState.Highlighted) !== 0;
    // A district smaller than a pixel only adds noise, unless the lens points at it.
    if (!marked && k === NodeKind.District && Math.max(w, h) < 0.75) continue;
    const min = marked ? 2 : 1;
    const [cx, cy] = toMap(frame, lot[o]! + lot[o + 2]! / 2, lot[o + 1]! + lot[o + 3]! / 2);
    w = Math.max(min, w);
    h = Math.max(min, h);

    let base = tint(i);
    if (flags[i]! & Flag.Test) {
      const grey = base[0] * 0.299 + base[1] * 0.587 + base[2] * 0.114;
      base = mix(base, [grey, grey, grey], 0.75);
    }
    let c: Rgb;
    if (paint.dusk) {
      const dark = duskOf(paint);
      c = k === NodeKind.City ? mix(dark.city, base, 0.06) : mix(dark.district, base, 0.08);
      if (state & NodeState.Dimmed) c = mix(c, dark.land, 0.62);
      if (state & NodeState.Highlighted) c = mix(c, base, 0.6);
      if (glow >= 0) c = mix(c, tint(glow), 0.7);
    } else if (paint.night) {
      const toned = nightTone(base);
      if (flags[i]! & Flag.NotAnalyzed) c = NIGHT.idle;
      else c = k === NodeKind.City ? mix(toned, NIGHT.street, 0.55) : mix(toned, NIGHT.paving, 0.25);
      if (state & NodeState.Dimmed) c = mix(c, landOf(paint), 0.65);
      if (state & NodeState.Highlighted) c = mix(c, base, 0.5);
      if (glow >= 0) c = mix(c, tint(glow), 0.6);
    } else {
      if (flags[i]! & Flag.NotAnalyzed) c = DAY.idle;
      else c = k === NodeKind.City ? mix(base, DAY.street, 0.5) : mix(base, DAY.paper, 0.28);
      if (state & NodeState.Dimmed) c = mix(c, landOf(paint), 0.65);
      if (state & NodeState.Highlighted) c = mix(c, base, 0.5);
      if (glow >= 0) c = mix(c, tint(glow), 0.6);
    }
    // Districts inside districts get a little darker per level, so the structure stays readable.
    const shade = k === NodeKind.District ? 1 - 0.045 * Math.min(4, Math.max(0, depth - 3)) : 1;
    fill(cx - w / 2, cy - h / 2, w, h, css(c, shade), i);
    drawn++;
    const hatched = (doubt !== null && doubt[i] === 1) || (state & (NodeState.Highlighted | NodeState.Hatched)) === (NodeState.Highlighted | NodeState.Hatched);
    if (hatch && hatched && Math.min(w, h) >= HATCH_MIN_PX) {
      // Lines in the colour of the ground, as the stripes of a hatched building are dark on its colour.
      const ground = paint.dusk ? duskOf(paint).land : paint.night ? landOf(paint) : DAY.street;
      hatch(hatchSegments(cx - w / 2, cy - h / 2, w, h, HATCH_SPACING_PX), css(mix(c, ground, 0.8), shade));
    }
  }
  return drawn;
}

/**
 * Water: the border of every region (solution folder), as in the city. Calls `fill` twice per region, first the
 * water, then the land inside it; regions inside regions come later and lie on top. Drawn before the plates.
 * Returns the number of regions drawn.
 */
export function drawWater(
  city: CityPackage,
  paint: MinimapPaint,
  frame: MinimapFrame,
  fill: (x: number, y: number, width: number, height: number, color: string) => void,
): number {
  const { kind, lot, nodeCount } = city;
  const states = paint.states && paint.states.length === nodeCount ? paint.states : null;
  const water = css(paint.dusk ? duskOf(paint).water : waterOf(paint));
  const land = minimapBackground(paint.dusk, paint.night, paint.scenery ?? activeScenery());
  const rim = Math.max(1, WATER_WIDTH * frame.scale);
  let drawn = 0;
  for (let i = 1; i < nodeCount; i++) {
    if (kind[i] !== NodeKind.Region || (states && states[i]! & NodeState.Hidden)) continue;
    const o = i * 4;
    const w = lot[o + 2]! * frame.scale;
    const h = lot[o + 3]! * frame.scale;
    if (Math.min(w, h) < WATER_MIN_PX) continue;
    const [x, y] = toMap(frame, lot[o]!, lot[o + 1]!);
    fill(x, y, w, h, water);
    fill(x + rim, y + rim, w - 2 * rim, h - 2 * rim, land);
    drawn++;
  }
  return drawn;
}

/**
 * The landscape of the package, as a hint: the forest between the cities and the water around the regions,
 * as wide as the layout made them. Mountains, coast and the land abroad are not on the mini map: it stays with the
 * land. Drawn instead of `drawWater` when the package carries a landscape, before the plates; forest first, so the
 * water lies on top. An area thinner than a pixel is widened to one for water and left out for forest. Returns
 * the number of rectangles; 0 for a package without landscape.
 */
export function drawLandscape(
  city: CityPackage,
  paint: MinimapPaint,
  frame: MinimapFrame,
  fill: (x: number, y: number, width: number, height: number, color: string) => void,
): number {
  if (!hasLandscape(city)) return 0;
  const states = paint.states && paint.states.length === city.nodeCount ? paint.states : null;
  const land = paint.dusk ? duskOf(paint).land : landOf(paint);
  const forest = paint.dusk ? mix(land, duskOf(paint).green, 0.6) : mix(land, townRgb(landPair("forest", paint.scenery ?? activeScenery())[paint.night ? "night" : "day"]) as Rgb, 0.85);
  const water = paint.dusk ? duskOf(paint).water : waterOf(paint);
  let drawn = 0;
  const areas = landscapeAreas(city);
  for (const wanted of [Landscape.Forest, Landscape.Water]) {
    for (const a of areas) {
      if (a.kind !== wanted) continue;
      const state = states && a.node > 0 && a.node < city.nodeCount ? states[a.node]! : 0;
      if (state & NodeState.Hidden) continue;
      let w = a.w * frame.scale;
      let h = a.d * frame.scale;
      if (wanted === Landscape.Forest && Math.min(w, h) < 0.75) continue;
      const [x, y] = toMap(frame, a.x, a.z);
      w = Math.max(1, w);
      h = Math.max(1, h);
      let c = wanted === Landscape.Forest ? forest : water;
      if (state & NodeState.Dimmed) c = mix(c, land, 0.5);
      fill(x, y, w, h, css(c));
      drawn++;
    }
  }
  return drawn;
}

/**
 * A park whose kind says something about its district (not the city park, not a park without a meaning) is at least
 * this many pixels wide either way: smaller, its tone would not be told from the green around it. In the overview of
 * the sample city a playground is one or two pixels wide.
 */
export const PARK_KIND_MIN_PX = 3;
/** A car park shows its blue sign as a dot in its middle from this size in pixels (shorter side). */
export const CAR_PARK_SIGN_MIN_PX = 4;
/** The pond of a city park shows from this size of the park in pixels (shorter side) … */
export const POND_PARK_MIN_PX = 5;
/** … at least this many pixels wide. */
const POND_MIN_PX = 2;

/**
 * Green: free building land, as parks in the districts and meadows in the cities, and gravel where a type was
 * removed (`render/greens.ts`, the same areas as in the city). Drawn after the plates. What is too small to see is
 * left out, as is the green of a place the lens hides; at dusk the green is as dark as in the city.
 *
 * Every park shows its kind (`render/park-kinds.ts`) as the city does: a quiet tone of its family by day and at
 * night (`parkMapColor`), the plain green for a park without a meaning, and the city park its pond in the middle,
 * where it is large enough. While a lens asks (dusk) the kinds step back into one dark green, as the lens wants the
 * eye on its colours; the pond stays, in the water of the dusk. Returns the number of rectangles.
 */
export function drawGreens(
  city: CityPackage,
  paint: MinimapPaint,
  frame: MinimapFrame,
  fill: (x: number, y: number, width: number, height: number, color: string) => void,
): number {
  if (city.stage !== "full") return 0;
  const greens = greensOf(city);
  const states = paint.states && paint.states.length === city.nodeCount ? paint.states : null;
  const tints = new Map<ParkFamily, Rgb>();
  const tint = (family: ParkFamily): Rgb => {
    let t = tints.get(family);
    if (!t) tints.set(family, (t = townRgb(parkMapColor(family, paint.night === true, paint.scenery ?? activeScenery())) as Rgb));
    return t;
  };
  const ponds: [x: number, y: number, side: number, color: string][] = [];
  const kinds: [x: number, y: number, w: number, h: number, color: string][] = [];
  const signs: [x: number, y: number, side: number, color: string][] = [];
  let drawn = 0;
  for (let g = 0; g < greens.count; g++) {
    const k = greens.kind[g]!;
    // The square around a landmark is paving like the district it lies in.
    if (k === DecorKind.Plaza) continue;
    const w = greens.rect[g * 4 + 2]! * frame.scale;
    const h = greens.rect[g * 4 + 3]! * frame.scale;
    const style = greens.style[g] ?? 0;
    const family = k === DecorKind.Park && style ? familyOf(style) : null;
    // A park whose kind says something about its district keeps a least size, so its tone can be seen.
    const telling = !paint.dusk && family !== null && family !== ParkFamily.Neutral && family !== ParkFamily.CityPark;
    if (!telling && Math.max(w, h) < GREEN_MIN_PX) continue;
    const state = states ? states[greens.owner[g]!]! : 0;
    if (state & NodeState.Hidden) continue;
    let c: Rgb;
    // A car park is asphalt: the street of its city by a lens, its own grey else, and a blue sign where it is large enough.
    if (paint.dusk) c = k === DecorKind.Brownfield ? mix(duskOf(paint).green, duskOf(paint).district, 0.6) : k === DecorKind.CarPark ? duskOf(paint).district : duskOf(paint).green;
    else {
      const ground = paint.night ? NIGHT : DAY;
      c = k === DecorKind.CarPark ? (townRgb(CAR_PARK_COLORS.asphalt[paint.night ? "night" : "day"]) as Rgb) : k === DecorKind.Brownfield ? ground.gravel : k === DecorKind.Meadow ? greenOf(paint, "cityGreen") : family !== null ? tint(family) : greenOf(paint, "park");
      if (state & NodeState.Dimmed) c = mix(c, landOf(paint), 0.65);
    }
    const [x, y] = toMap(frame, greens.rect[g * 4]!, greens.rect[g * 4 + 1]!);
    if (k === DecorKind.CarPark && !paint.dusk && Math.min(w, h) >= CAR_PARK_SIGN_MIN_PX) {
      const side = Math.max(2, Math.min(w, h) * 0.4);
      let sign = townRgb(CAR_PARK_COLORS.sign[paint.night ? "night" : "day"]) as Rgb;
      if (state & NodeState.Dimmed) sign = mix(sign, landOf(paint), 0.65);
      signs.push([x + w / 2 - side / 2, y + h / 2 - side / 2, side, css(sign)]);
    }
    if (telling) {
      const sw = Math.max(PARK_KIND_MIN_PX, w);
      const sh = Math.max(PARK_KIND_MIN_PX, h);
      kinds.push([x + w / 2 - sw / 2, y + h / 2 - sh / 2, sw, sh, css(c)]);
      continue;
    }
    fill(x, y, Math.max(1, w), Math.max(1, h), css(c));
    drawn++;
    if (style === ParkStyle.CityPark && Math.min(w, h) >= POND_PARK_MIN_PX) {
      // The pond in the middle, as large as in the city (`pondOf`), at least a dot.
      const hl = Math.max(greens.rect[g * 4 + 2]!, greens.rect[g * 4 + 3]!) / 2;
      const hs = Math.min(greens.rect[g * 4 + 2]!, greens.rect[g * 4 + 3]!) / 2;
      const side = Math.max(POND_MIN_PX, pondOf(hl, hs)[0] * 2 * frame.scale);
      let water: Rgb = paint.dusk ? duskOf(paint).water : waterOf(paint);
      if (!paint.dusk && state & NodeState.Dimmed) water = mix(water, landOf(paint), 0.65);
      ponds.push([x + w / 2 - side / 2, y + h / 2 - side / 2, side, css(water)]);
    }
  }
  // The telling parks after the plain green, as they may be larger than they are; the ponds last. The 2D map groups
  // the rectangles of a layer by colour (`GroupCollector`), so what lies on top must come after all it could cover.
  for (const [x, y, w, h, color] of kinds) fill(x, y, w, h, color);
  for (const [x, y, side, color] of ponds) fill(x, y, side, side, color);
  for (const [x, y, side, color] of signs) fill(x, y, side, side, color);
  return drawn + kinds.length + ponds.length + signs.length;
}

// --- points: the selection and the marks ---------------------------------------------------------------------------

export interface MinimapPoint {
  x: number;
  y: number;
  kind: "selection" | "mark";
  /** Size of the node in panel pixels, for an outline around a selected district or city. */
  width: number;
  height: number;
}

/** Centres of the selected and the marked nodes in panel pixels, kept inside the panel. Marks come last (on top). */
export function minimapPoints(city: CityPackage, frame: MinimapFrame, selection: readonly number[], marks: readonly number[]): MinimapPoint[] {
  const out: MinimapPoint[] = [];
  const add = (i: number, kind: MinimapPoint["kind"]) => {
    if (!Number.isInteger(i) || i <= 0 || i >= city.nodeCount) return;
    const o = i * 4;
    const [x, y] = toMap(frame, city.lot[o]! + city.lot[o + 2]! / 2, city.lot[o + 1]! + city.lot[o + 3]! / 2);
    const building = city.kind[i] === NodeKind.Building;
    out.push({
      x: Math.max(3, Math.min(frame.width - 3, x)),
      y: Math.max(3, Math.min(frame.height - 3, y)),
      kind,
      width: building ? 0 : city.lot[o + 2]! * frame.scale,
      height: building ? 0 : city.lot[o + 3]! * frame.scale,
    });
  };
  for (const i of selection) add(i, "selection");
  for (const i of marks) add(i, "mark");
  return out;
}

// --- lots: the brownfields a lens points at -------------------------------------------------------------------------

/** A lot a lens points at (lens Changes: a brownfield this analysis left): its middle in world metres and its side. */
export interface MinimapLot {
  x: number;
  z: number;
  /** Side of the lot in metres. */
  size: number;
  /** "#rrggbb" */
  color: string;
}

/** A lot on the map is a hollow square at least this many pixels wide: a brownfield itself is smaller than a pixel. */
export const MINIMAP_LOT_PX = 5;
/** More squares than this would only be a carpet; the list of the lens names them all. */
export const MINIMAP_LOTS_MAX = 400;

export interface MinimapSquare {
  x: number;
  y: number;
  side: number;
  color: string;
}

/**
 * The squares for the lots a lens points at, in panel pixels, kept inside the panel: hollow squares, so they differ
 * from the selection (a filled circle) and from a mark (a diamond) by shape as well as by colour.
 */
export function minimapLots(frame: MinimapFrame, lots: readonly MinimapLot[]): MinimapSquare[] {
  const out: MinimapSquare[] = [];
  for (const l of lots) {
    if (out.length >= MINIMAP_LOTS_MAX) break;
    if (![l.x, l.z, l.size].every(Number.isFinite)) continue;
    const [x, y] = toMap(frame, l.x, l.z);
    const side = Math.max(MINIMAP_LOT_PX, l.size * frame.scale);
    out.push({ x: Math.max(side / 2, Math.min(frame.width - side / 2, x)), y: Math.max(side / 2, Math.min(frame.height - side / 2, y)), side, color: l.color });
  }
  return out;
}

// --- buildings under construction -----------------------------------------------------------------------------------

/**
 * A building site on the mini map: a scaffold (a changed or a new type), a demolition (a deleted type), the pit
 * of new files not analysed yet, or a district whose many sites the city sums up on one sign.
 */
export type MinimapSiteKind = "scaffold" | "demolition" | "pit" | "summary";

export interface MinimapSite {
  x: number;
  y: number;
  kind: MinimapSiteKind;
}

/** Sites closer than this many pixels share one mark: the weightiest of them. */
export const MINIMAP_SITE_CELL = 6;
/** More marks than this would be a carpet; the list in Places names them all. */
export const MINIMAP_SITES_MAX = 300;
/** Half the side of a mark in pixels; a summed-up district a little larger. */
export const MINIMAP_SITE_HALF = 3;
export const MINIMAP_SUMMARY_HALF = 4;

const SITE_RANK: Readonly<Record<MinimapSiteKind, number>> = { demolition: 0, scaffold: 1, summary: 1, pit: 2 };

/**
 * The building sites as small marks in panel pixels, kept inside the panel, from the same picture the city draws
 * (`sitePicture`): a mark per building with a scaffold or a barrier, as the city shows it from afar. A district the
 * city sums up on a sign is one mark (its scaffolds show only from close by); the pit of new files lies where the city
 * digs it, or in the middle of its district where the city has no room for it and puts up a sign. What the lens hides
 * is left out, as in the city. One mark per cell of the panel: a demolition before a scaffold before a pit.
 */
export function minimapSites(city: CityPackage, frame: MinimapFrame, picture: SitePicture | null, sites: ConstructionSites | null, states: Uint8Array | null = null): MinimapSite[] {
  if (!picture || !sites || city.stage !== "full") return [];
  const shown = states && states.length === city.nodeCount ? states : null;
  const hidden = (node: number) => shown !== null && node > 0 && node < shown.length && (shown[node]! & NodeState.Hidden) !== 0;
  const found: { x: number; z: number; kind: MinimapSiteKind }[] = [];
  for (const c of picture.cages) {
    // Summed-up districts wait in a slot; the barrier around a pit belongs to its district, not to a building.
    if (c.slot > 0 || city.kind[c.node] !== NodeKind.Building || hidden(c.node)) continue;
    found.push({ x: c.x + c.w / 2, z: c.z + c.d / 2, kind: c.style === CageStyle.Fence ? "demolition" : "scaffold" });
  }
  for (const s of picture.summaries) if (!hidden(s.node)) found.push({ x: s.x + s.w / 2, z: s.z + s.d / 2, kind: "summary" });
  const pits = new Map<number, { x: number; z: number }>();
  for (const p of picture.props) if (p.kind === PropKind.Pit) pits.set(p.node, { x: p.x, z: p.z });
  let dug = 0;
  for (const d of sites.districts) {
    if (!(d.newFiles > 0) || !Number.isInteger(d.node) || d.node <= 0 || d.node >= city.nodeCount || city.kind[d.node] !== NodeKind.District) continue;
    // As many pits as the city digs, no more.
    if (++dug > PITS_MAX) break;
    if (hidden(d.node)) continue;
    const o = d.node * 4;
    const at = pits.get(d.node) ?? { x: city.lot[o]! + city.lot[o + 2]! / 2, z: city.lot[o + 1]! + city.lot[o + 3]! / 2 };
    found.push({ ...at, kind: "pit" });
  }
  found.sort((a, b) => SITE_RANK[a.kind] - SITE_RANK[b.kind]);
  const cells = new Map<string, MinimapSite>();
  for (const f of found) {
    if (cells.size >= MINIMAP_SITES_MAX) break;
    if (![f.x, f.z].every(Number.isFinite)) continue;
    const [x, y] = toMap(frame, f.x, f.z);
    const cell = `${Math.round(x / MINIMAP_SITE_CELL)},${Math.round(y / MINIMAP_SITE_CELL)}`;
    if (cells.has(cell)) continue;
    const half = f.kind === "summary" ? MINIMAP_SUMMARY_HALF : MINIMAP_SITE_HALF;
    cells.set(cell, { x: Math.max(half, Math.min(frame.width - half, x)), y: Math.max(half, Math.min(frame.height - half, y)), kind: f.kind });
  }
  // The weightiest last, so it lies on top where two marks of neighbouring cells touch.
  return [...cells.values()].reverse();
}

// --- footprints of agents -------------------------------------------------------------------------------------------

/** A footprint as the renderers draw it, as much of it as the mini map shows (`render/trail.ts`). */
export interface MinimapPrint {
  node: number;
  /** "#rrggbb" of the agent. */
  color: string;
  age: "fresh" | "recent" | "earlier";
  stale: boolean;
}

export interface MinimapDot {
  x: number;
  y: number;
  radius: number;
  color: string;
  age: MinimapPrint["age"];
  stale: boolean;
}

/** Footprints closer than this share one dot: the freshest of them. */
export const MINIMAP_PRINT_CELL = 4;

/**
 * Where agents have read, as dots in panel pixels, kept inside the panel. One dot per cell of the panel, the freshest
 * footprint in it; drawn from the oldest to the freshest, so what is read now lies on top. A dot that is fresh is
 * larger: the colour alone would not say it.
 */
export function minimapFootprints(city: CityPackage, frame: MinimapFrame, prints: readonly MinimapPrint[]): MinimapDot[] {
  const rank = (p: MinimapPrint) => (p.age === "fresh" ? 0 : p.age === "recent" ? 1 : 2) + (p.stale ? 0.5 : 0);
  const cells = new Map<string, MinimapDot>();
  for (const p of [...prints].sort((a, b) => rank(a) - rank(b))) {
    if (!Number.isInteger(p.node) || p.node <= 0 || p.node >= city.nodeCount) continue;
    const o = p.node * 4;
    const [x, y] = toMap(frame, city.lot[o]! + city.lot[o + 2]! / 2, city.lot[o + 1]! + city.lot[o + 3]! / 2);
    const cell = `${Math.round(x / MINIMAP_PRINT_CELL)},${Math.round(y / MINIMAP_PRINT_CELL)}`;
    if (cells.has(cell)) continue;
    const radius = p.age === "fresh" ? 3 : p.age === "recent" ? 2.5 : 2;
    cells.set(cell, { x: Math.max(radius, Math.min(frame.width - radius, x)), y: Math.max(radius, Math.min(frame.height - radius, y)), radius, color: p.color, age: p.age, stale: p.stale });
  }
  return [...cells.values()].reverse();
}

// --- pointer: click flies there, dragging the field of view moves the view ------------------------------------------

/** What the view should do: fly so that the ground point is in the centre, or move there at once (while dragging). */
export interface MinimapMove {
  type: "fly" | "move";
  x: number;
  z: number;
}

/** Pixels a press may move and still be a click. */
export const MINIMAP_CLICK_PX = 3;

/**
 * One press on the mini map, from pointer down to pointer up.
 *
 * - A press outside the field of view flies there at once; dragging on from there moves the view with the pointer.
 * - A press inside the field of view does nothing by itself: dragging moves the view by as much as the pointer
 *   moves on the land, and a click without dragging flies to the point.
 */
export class MinimapGesture {
  private readonly startX: number;
  private readonly startY: number;
  private readonly grabbed: [number, number];
  /** Centre of the view when the press began (or where it flew to). */
  private readonly centre: [number, number];
  private readonly inside: boolean;
  private dragging = false;

  constructor(
    private readonly frame: MinimapFrame,
    outline: ArrayLike<number>,
    centre: readonly [number, number],
    px: number,
    py: number,
  ) {
    this.startX = px;
    this.startY = py;
    this.grabbed = toWorld(frame, px, py);
    this.inside = insideOutline(outline, this.grabbed[0], this.grabbed[1]);
    this.centre = this.inside ? [centre[0], centre[1]] : [this.grabbed[0], this.grabbed[1]];
  }

  /** What the press itself does. */
  press(): MinimapMove | null {
    return this.inside ? null : { type: "fly", x: this.grabbed[0], z: this.grabbed[1] };
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  drag(px: number, py: number): MinimapMove | null {
    if (!this.dragging && Math.hypot(px - this.startX, py - this.startY) < MINIMAP_CLICK_PX) return null;
    this.dragging = true;
    const [x, z] = toWorld(this.frame, px, py);
    return { type: "move", x: this.centre[0] + x - this.grabbed[0], z: this.centre[1] + z - this.grabbed[1] };
  }

  release(): MinimapMove | null {
    return this.inside && !this.dragging ? { type: "fly", x: this.grabbed[0], z: this.grabbed[1] } : null;
  }
}

// --- room: when the panel is shown, and how large ---------------------------------------------------------------------

export interface MinimapRoom {
  /** The user has the mini map switched on. */
  wanted: boolean;
  /** A city with buildings is loaded (not only building land). */
  city: boolean;
  /** The map from above is on: it is its own overview. */
  mapView: boolean;
  /** Size of the free rectangle of the cockpit in CSS pixels: what panels, code and bars leave the city. */
  width: number;
  height: number;
  /** A caption of the first flight or the card after it is showing (bottom centre). */
  captionOpen: boolean;
}

/**
 * Whether the free rectangle of the cockpit has room for the panel at all. Where it has none (a phone, a small
 * window with a panel open), the button of the mini map would switch nothing, so the window leaves it out.
 */
export function minimapFits(width: number, height: number): boolean {
  return width >= 600 && height >= 340;
}

/**
 * Largest size of the panel in CSS pixels, or null if it has to stay out of the way. The panel lives bottom left
 * in the free rectangle of the cockpit, above the legend; panels and code already took their room from it. It gives
 * way where the city is small, and to the captions at the bottom centre.
 */
export function minimapSize(room: MinimapRoom): { width: number; height: number } | null {
  if (!room.wanted || !room.city || room.mapView) return null;
  if (!minimapFits(room.width, room.height)) return null;
  if (room.captionOpen && room.width <= 1100) return null;
  return room.width <= 1000 || room.height <= 600 ? { width: 148, height: 112 } : { width: 208, height: 156 };
}
