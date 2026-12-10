/**
 * What the 2D map paints, as lists of rectangles in world metres grouped by colour, in the order they are
 * painted. `flat-renderer/world.ts` turns each group into one path and fills it, so a frame costs a few hundred
 * fills however many buildings there are. Pure numbers on the city package, no DOM, no three.js; tested in Node.
 *
 * - **Ground** (`groundPicture`): the landscape (forest, water, mountains, coast, ways, the land abroad) or, for an
 *   older package without one, water along the regions; then the plates of cities and districts in the colours of the
 *   mini map (`ui/minimap.ts`), then their green. Rebuilt when the lens, the states of the plates, the time of day or
 *   the scale (in steps of two) changes: what is too small to see is left out, as on the mini map.
 * - **Buildings** (`tilePicture`): per tile of the city index (`city-index.ts`), one group per colour, and the
 *   buildings that carry a pattern (hatching, dots), and the buildings a lens lights, which keep a least size on
 *   screen (`litRects`). A change of the states (hover, selection) rebuilds only the tiles whose buildings changed.
 */

import { Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { spireFoot, spireRank } from "../building-shape.js";
import type { CityIndex } from "../city-index.js";
import type { Spire } from "../labels-layout.js";
import { tileInstances, tileOfInstance } from "../city-index.js";
import { Ground } from "../landscape.js";
import type { LandScene } from "../land-scene.js";
import { NodeState } from "../types.js";
import { LIT_FEW } from "../lit-marks.js";
import { townRgb, type Rgb } from "../town-colors.js";
import { drawGreens, drawPlates, drawWater, toMap, type MinimapFrame, type MinimapPaint } from "../../ui/minimap.js";
import { drawSpecialPlaces } from "../special-marks.js";
import { buildingColor, heightShade, hexOf, isDashedGround, surfaceColor, type FlatLight } from "./flat-paint.js";

/** Rectangles of one colour: x, z, width, depth in world metres, four numbers each. */
export interface RectGroup {
  color: string;
  rects: number[];
}

/** A dashed line on the ground (a ferry): x, z pairs in world metres. */
export interface GroundLine {
  color: string;
  points: number[];
  /** Width in metres. */
  width: number;
}

export interface GroundPicture {
  groups: RectGroup[];
  lines: GroundLine[];
  /** The scale the picture was made for (pixels per metre, a power of two). */
  scale: number;
}

/** The scale a ground picture is made at: the power of two at or below `scale`. */
export function groundScale(scale: number): number {
  return 2 ** Math.floor(Math.log2(Math.max(1e-6, scale)));
}

/**
 * Collects rectangles in painting order and groups them by colour where that cannot change what shows: within a run
 * of the same layer. A new layer starts a new run, so what lies on top stays on top.
 */
export class GroupCollector {
  private readonly groups: RectGroup[] = [];
  private run = new Map<string, RectGroup>();
  private layer: number | string | null = null;

  add(layer: number | string, color: string, x: number, z: number, w: number, d: number): void {
    if (!(w > 0) || !(d > 0)) return;
    if (layer !== this.layer) {
      this.layer = layer;
      this.run = new Map();
    }
    let g = this.run.get(color);
    if (!g) {
      g = { color, rects: [] };
      this.run.set(color, g);
      this.groups.push(g);
    }
    g.rects.push(x, z, w, d);
  }

  finish(): RectGroup[] {
    return this.groups;
  }
}

/**
 * States for the plates of the mini map functions: those of cities, districts and regions as they are, those of
 * buildings left out. The map draws its buildings itself, so a district does not glow because a building in it does
 * (the building glows), as it must on the mini map, which shows no buildings.
 */
export function plateStates(city: CityPackage, states: Uint8Array | null): Uint8Array | null {
  if (!states || states.length !== city.nodeCount) return null;
  const out = new Uint8Array(states);
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) out[i] = 0;
  return out;
}

/** Which nodes a surface of the landscape follows: hidden if one of them is hidden, dimmed if all of them are. */
function ownerState(states: Uint8Array | null, a: number, b: number): { hidden: boolean; dimmed: boolean } {
  if (!states) return { hidden: false, dimmed: false };
  const sa = a >= 0 && a < states.length ? states[a]! : -1;
  const sb = b >= 0 && b < states.length ? states[b]! : -1;
  const hidden = (sa >= 0 && (sa & NodeState.Hidden) !== 0) || (sb >= 0 && (sb & NodeState.Hidden) !== 0);
  const owners = [sa, sb].filter((s) => s >= 0);
  const dimmed = owners.length > 0 && owners.every((s) => (s & NodeState.Dimmed) !== 0);
  return { hidden, dimmed };
}

export interface GroundInput {
  city: CityPackage;
  land: LandScene | null;
  /** Lens colours per node (palette index), or null for the base colours. */
  colors: Uint16Array | null;
  palette: readonly string[] | null;
  states: Uint8Array | null;
  light: FlatLight;
  /** The lens orders its palette by strength (see `MinimapPaint.strongest`). */
  strongest?: boolean;
  /** Pixels per metre the picture is made for; `groundScale` of the camera's scale. */
  scale: number;
}

/** The ground of the map at one scale: landscape or water, plates, green. */
export function groundPicture(input: GroundInput): GroundPicture {
  const { city, land, light, scale } = input;
  const out = new GroupCollector();
  const lines: GroundLine[] = [];
  const frame: MinimapFrame = { width: 0, height: 0, scale, x0: 0, z0: 0, offsetX: 0, offsetY: 0 };
  const states = input.states && input.states.length === city.nodeCount ? input.states : null;
  if (land) {
    const s = land.surfaces;
    let run = -1;
    let previous = -1;
    for (let i = 0; i < s.count; i++) {
      const kind = s.meta[i * 4]!;
      const flags = s.meta[i * 4 + 2]!;
      const { hidden, dimmed } = ownerState(states, s.ownerA[i]!, s.ownerB[i]!);
      if (hidden) continue;
      const x = s.rect[i * 4]!;
      const z = s.rect[i * 4 + 1]!;
      const w = s.rect[i * 4 + 2]!;
      const d = s.rect[i * 4 + 3]!;
      if (isDashedGround(kind)) {
        const color = surfaceColor(kind, flags, light, dimmed);
        if (!color) continue;
        // A ferry: its route along the long side of the surface.
        const alongX = s.meta[i * 4 + 1]! % 2 === 0;
        lines.push({ color: hexOf(color), width: Math.max(0.3, Math.min(w, d) * 0.18), points: alongX ? [x, z + d / 2, x + w, z + d / 2] : [x + w / 2, z, x + w / 2, z + d] });
        continue;
      }
      // A package lot carries its colour in 0..1 for the shader (`abroad-view.ts`); the map paints in 0..255.
      const extra: Rgb | undefined = kind === Ground.Lot ? [s.extra[i * 4]! * 255, s.extra[i * 4 + 1]! * 255, s.extra[i * 4 + 2]! * 255] : undefined;
      const color = surfaceColor(kind, flags, light, dimmed, extra);
      if (!color) continue;
      if (kind !== previous) {
        run++;
        previous = kind;
      }
      out.add(`s${run}`, hexOf(color), x, z, w, d);
    }
  } else {
    // An older package: the water along the borders of the regions, in order (nested regions lie on top).
    let k = 0;
    drawWater(city, paintOf(input), frame, (x, y, w, h, color) => out.add(`w${k++}`, color, x / scale, y / scale, w / scale, h / scale));
  }
  const paint = { ...paintOf(input), states: plateStates(city, states) };
  // Plates of one depth never overlap; a deeper one lies on top. Sorted by depth afterwards, so the order holds.
  const plates: { depth: number; color: string; x: number; z: number; w: number; d: number }[] = [];
  const depth = (node: number) => {
    let n = 0;
    for (let p = node; p > 0; p = city.parent[p]!) n++;
    return n;
  };
  const depths = new Map<number, number>();
  drawPlates(city, paint, frame, (x, y, w, h, color, node) => {
    let dp = depths.get(node);
    if (dp === undefined) depths.set(node, (dp = depth(node)));
    plates.push({ depth: dp, color, x: x / scale, z: y / scale, w: w / scale, d: h / scale });
  });
  plates.sort((a, b) => a.depth - b.depth);
  for (const p of plates) out.add(`p${p.depth}`, p.color, p.x, p.z, p.w, p.d);
  drawGreens(city, paint, frame, (x, y, w, h, color) => out.add("g", color, x / scale, y / scale, w / scale, h / scale));
  // The special places as small signs on the green; a layer per rectangle, so they keep their order.
  let sign = 0;
  drawSpecialPlaces(city, paint, { scale: frame.scale, toMap: (x, z) => toMap(frame, x, z) }, (x, y, w, h, color) => out.add(`x${sign++}`, color, x / scale, y / scale, w / scale, h / scale));
  return { groups: out.finish(), lines, scale };
}

function paintOf(input: GroundInput): MinimapPaint {
  return {
    dusk: input.light.dusk,
    night: input.light.night,
    colors: input.colors,
    palette: input.palette,
    states: input.states,
    ...(input.light.scenery ? { scenery: input.light.scenery } : {}),
    ...(input.strongest ? { strongest: true } : {}),
  };
}

// --- buildings ---------------------------------------------------------------------------------------------------

export interface TilePicture {
  groups: RectGroup[];
  /** Buildings with hatching (a doubt, `NodeState.Hatched`) and with dots (`NodeState.Dotted`): x, z, w, d each. */
  hatched: number[];
  dotted: number[];
  /**
   * Buildings a lens lights (`NodeState.Highlighted`, not dimmed), by colour: x and z of the middle and the narrower
   * side, three numbers each. Where they are smaller than `LIT_MIN_PX` on screen, `litRects` keeps them that size.
   */
  lit: { color: string; marks: number[] }[];
}

/**
 * The smallest size, CSS pixels, of a building a lens lights. In the overview of a large city a building is less than
 * a pixel wide; its colour then mixes with the dark plate and the lens says nothing, while the city in 3D keeps it in
 * the colour of its block. Lit buildings keep this size, so what the lens points at is seen from afar.
 */
export const LIT_MIN_PX = 1.5;

/** Up to `LIT_FEW` lit buildings in the city a lens points at single places, which keep `LIT_FEW_MIN_PX`. */
export { LIT_FEW } from "../lit-marks.js";
export const LIT_FEW_MIN_PX = 3.5;

/**
 * The least size of a lit building for these states. Many lit buildings must not grow into each other (`LIT_MIN_PX`);
 * a few (the routes of a solution, the open entrances) are what a person looks for and keep a size the eye finds
 * among the dark ones, hatched or not.
 */
export function litMinPx(states: Uint8Array | null, kind: ArrayLike<number>): number {
  if (!states) return LIT_MIN_PX;
  let lit = 0;
  for (let i = 0; i < states.length; i++) {
    if ((states[i]! & (NodeState.Highlighted | NodeState.Dimmed | NodeState.Hidden)) !== NodeState.Highlighted) continue;
    if (kind[i] === NodeKind.Building && ++lit > LIT_FEW) return LIT_MIN_PX;
  }
  // The city in 3D marks the same few buildings instead, as a building there must not look larger (`lit-marks.ts`).
  return LIT_FEW_MIN_PX;
}

/**
 * Squares of `LIT_MIN_PX` on screen, centred on the lit buildings (`TilePicture.lit`) that are smaller at `scale`
 * pixels per metre; x, z, w, d in world metres. Larger ones are drawn as they are and left out here.
 */
export function litRects(marks: readonly number[], scale: number, minPx = LIT_MIN_PX): number[] {
  const out: number[] = [];
  if (!(scale > 0) || !(minPx > 0)) return out;
  const side = minPx / scale;
  for (let k = 0; k + 2 < marks.length; k += 3) {
    if (marks[k + 2]! >= side) continue;
    out.push(marks[k]! - side / 2, marks[k + 1]! - side / 2, side, side);
  }
  return out;
}

export interface BuildingPaint {
  colors: Uint16Array | null;
  palette: readonly string[] | null;
  /** States as drawn (buildings a preview moves elsewhere hidden). */
  states: Uint8Array | null;
  light: FlatLight;
}

/** Parsed palettes, so a tile of a thousand buildings parses each colour once. */
export class PaletteCache {
  private readonly parsed = new Map<string, Rgb>();
  private readonly hexes = new Map<string, string>();

  rgb(hex: string | undefined): Rgb {
    const key = hex ?? "";
    let c = this.parsed.get(key);
    if (!c) this.parsed.set(key, (c = townRgb(key)));
    return c;
  }

  /** "#rrggbb" of a colour quantised to what a screen shows apart, cached by its channels. */
  hex(c: readonly number[]): string {
    const key = `${Math.round(c[0]!)},${Math.round(c[1]!)},${Math.round(c[2]!)}`;
    let h = this.hexes.get(key);
    if (!h) this.hexes.set(key, (h = hexOf([c[0]!, c[1]!, c[2]!])));
    return h;
  }
}

/** The buildings of one tile, one group per colour. Hidden buildings are left out. */
export function tilePicture(index: CityIndex, tile: number, paint: BuildingPaint, cache: PaletteCache = new PaletteCache()): TilePicture {
  const { city } = index;
  const { lot, flags, color, height } = city;
  const colors = paint.colors && paint.colors.length === city.nodeCount ? paint.colors : null;
  const palette = colors && paint.palette ? paint.palette : city.palette;
  const states = paint.states && paint.states.length === city.nodeCount ? paint.states : null;
  const tallest = Math.max(1e-3, city.bounds.maxHeight || index.subtreeHeight[0] || 1);
  const groups = new Map<string, RectGroup>();
  const hatched: number[] = [];
  const dotted: number[] = [];
  const lit = new Map<string, { color: string; marks: number[] }>();
  const [start, end] = tileInstances(index, tile);
  for (let j = start; j < end; j++) {
    const i = index.order[j]!;
    const state = states ? states[i]! : 0;
    if (state & NodeState.Hidden) continue;
    const raw = cache.rgb(palette[colors ? colors[i]! : color[i]!]);
    const c = cache.hex(buildingColor(raw, flags[i]!, state, paint.light, heightShade(height[i]!, tallest)));
    let g = groups.get(c);
    if (!g) groups.set(c, (g = { color: c, rects: [] }));
    const o = i * 4;
    g.rects.push(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!);
    // A pattern is a sign of its own besides the colour: stripes win over dots, as in the city.
    if (state & NodeState.Hatched) hatched.push(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!);
    else if (state & NodeState.Dotted) dotted.push(lot[o]!, lot[o + 1]!, lot[o + 2]!, lot[o + 3]!);
    if ((state & (NodeState.Highlighted | NodeState.Dimmed)) === NodeState.Highlighted) {
      let m = lit.get(c);
      if (!m) lit.set(c, (m = { color: c, marks: [] }));
      m.marks.push(lot[o]! + lot[o + 2]! / 2, lot[o + 1]! + lot[o + 3]! / 2, Math.min(lot[o + 2]!, lot[o + 3]!));
    }
  }
  return { groups: [...groups.values()], hatched, dotted, lit: [...lit.values()] };
}

/** Tiles whose buildings look different between two state arrays (any bit of a building of the tile). */
export function changedTiles(index: CityIndex, before: Uint8Array | null, after: Uint8Array | null): Set<number> {
  const out = new Set<number>();
  if (!before || !after || before.length !== after.length) {
    for (let t = 0; t < index.tileCount; t++) out.add(t);
    return out;
  }
  const { kind } = index.city;
  for (let i = 0; i < after.length; i++) {
    if (before[i] === after[i] || kind[i] !== NodeKind.Building) continue;
    const j = index.instanceOf[i]!;
    if (j >= 0) out.add(tileOfInstance(index, j));
  }
  return out;
}

/** True if the plates would look different: a state of a city, district or region changed. */
export function platesChanged(city: CityPackage, before: Uint8Array | null, after: Uint8Array | null): boolean {
  if (!before || !after || before.length !== after.length) return before !== after;
  for (let i = 0; i < after.length; i++) {
    if (before[i] === after[i] || city.kind[i] === NodeKind.Building) continue;
    // Hover and selection of a plate are drawn as frames on top, not in its colour.
    if (((before[i]! ^ after[i]!) & ~(NodeState.Hovered | NodeState.Selected)) !== 0) return true;
  }
  return false;
}

/** Tiles whose buildings lie (partly) inside a box of the ground, world metres. */
export function tilesInView(index: CityIndex, minX: number, minZ: number, maxX: number, maxZ: number, out: Uint8Array): number {
  let n = 0;
  for (let t = 0; t < index.tileCount; t++) {
    const o = t * 5;
    const inside = index.tileBox[o + 2]! >= minX && index.tileBox[o]! <= maxX && index.tileBox[o + 3]! >= minZ && index.tileBox[o + 1]! <= maxZ;
    out[t] = inside ? 1 : 0;
    if (inside) n++;
  }
  return n;
}

/** A capped building shows its spire from this size of its roof on screen (CSS pixels of the narrower side). */
export const SPIRE_ROOF_MIN_PX = 4;
/** Half the width of the smallest spire drawn, CSS pixels: a spire the map shows at all is seen. */
export const SPIRE_MIN_PX = 1.5;

/**
 * Where the spire of a capped building stands on the map, in metres: the middle of its roof and half the width of its
 * foot (`spireFoot`, as the city draws it), at least `SPIRE_MIN_PX` on screen and at most 45 % of the narrower side
 * of the roof. Null while the roof is smaller than `SPIRE_ROOF_MIN_PX` on screen, or for a building without a spire.
 * `scale` is pixels per metre.
 */
export function spireMark(x: number, z: number, w: number, d: number, spire: number, scale: number, height?: number): { x: number; z: number; r: number; shadow: number } | null {
  if (!(spire > 0) || !(scale > 0)) return null;
  // From afar the shadow of a tall spire stays long on screen: the map has no height, so the
  // shadow is how the greatest outliers stand out from the many just above the cap, as their needles do in the city.
  // The greatest outliers (rank from one half) show even where their roof is smaller than `SPIRE_ROOF_MIN_PX`.
  const rank = height !== undefined ? spireRank(spire, height) : 0;
  const roofPx = Math.min(w, d) * scale;
  if (roofPx < SPIRE_ROOF_MIN_PX && rank < 0.5) return null;
  const r = roofPx < SPIRE_ROOF_MIN_PX ? SPIRE_MIN_PX / scale : Math.min(Math.min(w, d) * 0.45, Math.max(spireFoot(w, d, spire), spire * SPIRE_MARK_SHARE, SPIRE_MIN_PX / scale));
  const shadow = Math.max(spire * SPIRE_SHADOW_SHARE, (SPIRE_SHADOW_GROW_PX * rank * rank) / scale);
  return { x: x + w / 2, z: z + d / 2, r, shadow };
}

/**
 * The spires on the map as the names keep clear of them: the tallest of the city
 * (`tallSpires`, the same as in the city), each as drawn now (`spireMark`): the pyramid and its shadow towards the
 * south-east. The map has no height, so foot and tip of a `Spire` are two ends on the ground: one segment from the
 * north-west corner of the pyramid to the end of its shadow, one across from north-east to south-west. Together they
 * cover the mark for `placeLabels`, which tests segments. A spire not drawn at this scale, or of a hidden building,
 * keeps nothing free.
 */
export function flatSpireKeepOut(tall: readonly Spire[], city: Pick<CityPackage, "lot" | "height">, scale: number, states?: Uint8Array | null): Spire[] {
  const out: Spire[] = [];
  for (const s of tall) {
    if (states && states[s.node]! & NodeState.Hidden) continue;
    const o = s.node * 4;
    const spire = s.spire ?? s.tip[1] - s.foot[1];
    const mark = spireMark(city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!, spire, scale, city.height[s.node]!);
    if (!mark) continue;
    const { x, z, r, shadow } = mark;
    const reach = Math.max(r, shadow * Math.SQRT1_2);
    out.push({ node: s.node, foot: [x - r, 0, z - r], tip: [x + reach, 0, z + reach] });
    out.push({ node: s.node, foot: [x + r, 0, z - r], tip: [x - r, 0, z + r] });
  }
  return out;
}

/** What the shadow of the tallest spire is long on the map at least, CSS pixels (`spireRank` squared below it). */
export const SPIRE_SHADOW_GROW_PX = 22;

/** Half the foot of the spire on the map, as a share of its height: wider than in the city, where its height shows. */
export const SPIRE_MARK_SHARE = 0.08;
/** Length of the shadow of a spire on the map, as a share of its height (towards the south-east, away from the light). */
export const SPIRE_SHADOW_SHARE = 0.5;

/** A landmark carries a small mark of gold on its roof, as the band of a landmark in the city. */
export function isLandmark(city: CityPackage, node: number): boolean {
  return (city.flags[node]! & Flag.Landmark) !== 0;
}
