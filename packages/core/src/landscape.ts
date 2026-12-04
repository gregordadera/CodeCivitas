/**
 * The landscape between the cities: what lies on the borders and where the ways cross them.
 *
 * Every kind of landscape says something about the border it lies on, so it reads like a map:
 *
 * - **Forest** around every city that lies in a region (or directly in the land): separate projects. The less a city
 *   has to do with its neighbours, the wider its forest.
 * - **Water** around every region (solution folder): a river where two regions meet.
 * - **Mountains** on three sides of the land: here ends what the solution builds; behind them is abroad.
 * - **Coast** on the fourth side, the south: the way in for foreign code (the harbour). South is where the
 *   cities everything rests on stand, and foreign packages are what they rest on in turn.
 *
 * Crossings, one per main connection between two cities, at the border between the two sides it connects:
 *
 * - **Road** through the forest between two cities of the same region.
 * - **Bridge** over the water where a connection leaves a solution folder.
 * - **Ferry** instead of a bridge where the only connection between two sides is weak.
 * - **Footbridge** with a gate: `InternalsVisibleTo`, a back door into the internals of a project.
 *
 * A crossing can run **against the flow**: cities are ordered south to north by dependency rank, so dependencies
 * normally point south. One that points north is a violation of the layering and is marked.
 *
 * No bridge between two regions is a statement too: the layout gives every pair of sides that depend on each other at
 * least one crossing as soon as one of them is a region, so two regions without a bridge really are independent.
 *
 * The data lives in three optional columns of the city package (`areas`, `crossings`, `crossingPath`), written by the
 * layout. This module reads them and holds the words for the legend, the map and `look`.
 */

import { NodeKind, type CityPackage } from "./city.js";
import { LAYOUT } from "./layout/params.js";
import type { Model } from "./model.js";

/** Kind of a landscape area (`areas`, first number of each record). */
export const Landscape = { Forest: 1, Water: 2, Mountains: 3, Coast: 4 } as const;
export type Landscape = (typeof Landscape)[keyof typeof Landscape];

/** Kind of a crossing (`crossings`, first number of each record). */
export const Crossing = { Road: 1, Bridge: 2, Ferry: 3, Footbridge: 4 } as const;
export type Crossing = (typeof Crossing)[keyof typeof Crossing];

/** Bits of a crossing (`crossings`, second number of each record). */
export const CrossingFlag = {
  /** The dependency points north, from a lower to a higher rank: against the layering. */
  Against: 1 << 0,
  /** The two projects depend on each other in a genuine cycle. */
  Cycle: 1 << 1,
  /**
   * Not one of the main connections (`links`): added so that every two sides that depend on each other have a
   * crossing as soon as one of them is a region.
   */
  Minor: 1 << 2,
} as const;

/** Numbers per landscape area: kind, node, x, z, width, depth. */
export const AREA_STRIDE = 6;
/**
 * Numbers per crossing: kind, flags, from (node of the dependent city), to (node of the city it depends on), code
 * locations, width in metres, the two sides it connects (nodes: the side of `from`, the side of `to`), first point
 * in `crossingPath`, number of points.
 */
export const CROSSING_STRIDE = 10;

export interface LandscapeArea {
  kind: Landscape;
  /** The node the area borders: the city or region it surrounds, the land for mountains and coast. */
  node: number;
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface CityCrossing {
  kind: Crossing;
  flags: number;
  /** Node of the city that depends. */
  from: number;
  /** Node of the city it depends on. */
  to: number;
  /** Code locations over all kinds of relations (for a footbridge: 0). */
  locations: number;
  /** Width of the deck or road in metres. */
  width: number;
  /**
   * The two sides it connects: the children of the lowest group that holds both cities, the one with `from` first.
   * Two cities of one region are their own sides; a bridge connects two regions (or a region and a city).
   */
  sides: [number, number];
  /** Centre line from the edge of the first side to the edge of the second, axis-parallel segments, at least two points. */
  path: [number, number][];
}

/** `true` if the package carries a landscape (a newer layout). */
export function hasLandscape(city: CityPackage | null | undefined): city is CityPackage & { areas: Float32Array } {
  return !!city?.areas;
}

export function landscapeAreas(city: CityPackage): LandscapeArea[] {
  const a = city.areas;
  const out: LandscapeArea[] = [];
  if (!a) return out;
  for (let k = 0; k + AREA_STRIDE <= a.length; k += AREA_STRIDE) {
    out.push({ kind: a[k]! as Landscape, node: a[k + 1]!, x: a[k + 2]!, z: a[k + 3]!, w: a[k + 4]!, d: a[k + 5]! });
  }
  return out;
}

export function cityCrossings(city: CityPackage): CityCrossing[] {
  const c = city.crossings;
  const p = city.crossingPath;
  const out: CityCrossing[] = [];
  if (!c || !p) return out;
  for (let k = 0; k + CROSSING_STRIDE <= c.length; k += CROSSING_STRIDE) {
    const path: [number, number][] = [];
    for (let i = c[k + 8]!, end = i + c[k + 9]!; i < end; i++) path.push([p[i * 2]!, p[i * 2 + 1]!]);
    out.push({ kind: c[k]! as Crossing, flags: c[k + 1]!, from: c[k + 2]!, to: c[k + 3]!, locations: c[k + 4]!, width: c[k + 5]!, sides: [c[k + 6]!, c[k + 7]!], path });
  }
  return out;
}

/** Width of a road or bridge by the code locations of its connection (`LAYOUT.crossingWidth`): 4 m, 2 m more per factor of ten, at most 10 m. */
export function crossingWidth(locations: number): number {
  let w = LAYOUT.crossingWidth;
  for (let n = locations; n >= 10 && w < LAYOUT.crossingWidthMax; n /= 10) w += 2;
  return w;
}

// ---------------------------------------------------------------------------------------------
// Words. The same for the legend, the map and `look`, so they always say the same.

export const LANDSCAPE_TEXT: Record<Landscape, { word: string; legend: string }> = {
  [Landscape.Forest]: { word: "forest", legend: "forest: separate projects; the wider, the less they share" },
  [Landscape.Water]: { word: "water", legend: "water: the border of a solution folder" },
  [Landscape.Mountains]: { word: "mountains", legend: "mountains: the border of the solution; behind them is abroad" },
  [Landscape.Coast]: { word: "coast", legend: "coast: the way in for foreign code" },
};

export const CROSSING_TEXT: Record<Crossing, { word: string; many: string; legend: string }> = {
  [Crossing.Road]: { word: "road", many: "roads", legend: "road through the forest: a dependency between two projects" },
  [Crossing.Bridge]: { word: "bridge", many: "bridges", legend: "bridge: a dependency between two folders; the wider, the stronger" },
  [Crossing.Ferry]: { word: "ferry", many: "ferries", legend: "ferry: the only, weak dependency between two folders" },
  [Crossing.Footbridge]: { word: "footbridge", many: "footbridges", legend: "footbridge with a gate: InternalsVisibleTo, a back door into the internals" },
};

export const AGAINST_FLOW_TEXT = "against the flow: depends on a project further north, a higher layer";
export const NO_BRIDGE_TEXT = "no bridge: the two folders do not depend on each other";

// ---------------------------------------------------------------------------------------------
// Summary, for `look` and a legend that counts.

export interface LandscapeSummary {
  /** Cities with a forest around them. */
  forests: number;
  /** Regions with water around them. */
  waters: number;
  mountains: boolean;
  /** Side of the land the coast lies on, or `null`. */
  coast: "north" | "south" | "west" | "east" | null;
  roads: number;
  bridges: number;
  ferries: number;
  footbridges: number;
  /** Crossings whose dependency runs against the flow. */
  against: number;
  /** Crossings inside a genuine cycle. */
  cycles: number;
  /**
   * Pairs of neighbouring sides (same parent, at least one a region) without any crossing: they do not depend on each
   * other. Only filled when the crossings are complete (`crossingsComplete`), otherwise a missing bridge says nothing.
   */
  unbridged: [number, number][];
  /** Regions without a crossing to any of their neighbours; only when the crossings are complete. */
  islands: number[];
  /** `false` if some dependency between two sides with a region found no crossing (too many, or no way). */
  complete: boolean;
}

export function summarizeLandscape(city: CityPackage): LandscapeSummary {
  const areas = landscapeAreas(city);
  const crossings = cityCrossings(city);
  const forests = new Set<number>();
  const waters = new Set<number>();
  let mountains = false;
  let coast: LandscapeSummary["coast"] = null;
  const land = city.nodeCount > 0 ? { x: city.lot[0]!, z: city.lot[1]!, w: city.lot[2]!, d: city.lot[3]! } : null;
  for (const a of areas) {
    if (a.kind === Landscape.Forest) forests.add(a.node);
    else if (a.kind === Landscape.Water) waters.add(a.node);
    else if (a.kind === Landscape.Mountains) mountains = true;
    else if (a.kind === Landscape.Coast && land) {
      if (a.z + a.d >= land.z + land.d && a.w >= a.d) coast = "south";
      else if (a.z <= land.z && a.w >= a.d) coast = "north";
      else if (a.x <= land.x) coast = "west";
      else coast = "east";
    }
  }
  const counts = { roads: 0, bridges: 0, ferries: 0, footbridges: 0, against: 0, cycles: 0 };
  const bridged = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  for (const c of crossings) {
    if (c.kind === Crossing.Road) counts.roads++;
    else if (c.kind === Crossing.Bridge) counts.bridges++;
    else if (c.kind === Crossing.Ferry) counts.ferries++;
    else counts.footbridges++;
    if (c.flags & CrossingFlag.Against) counts.against++;
    if (c.flags & CrossingFlag.Cycle) counts.cycles++;
    if (c.kind !== Crossing.Footbridge) bridged.add(key(c.sides[0], c.sides[1]));
  }

  // Neighbouring sides: the children of the land and of every region. Only pairs with a region are claimed, because
  // only for them the layout makes sure that every dependency has a crossing.
  const unbridged: [number, number][] = [];
  const islands: number[] = [];
  const complete = !!city.crossings && city.crossingsComplete === true;
  if (complete) {
    for (let p = 0; p < city.nodeCount; p++) {
      if (city.kind[p] !== NodeKind.Land && city.kind[p] !== NodeKind.Region) continue;
      const children: number[] = [];
      for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) children.push(c);
      for (let i = 0; i < children.length; i++) {
        const a = children[i]!;
        let any = false;
        for (let j = 0; j < children.length; j++) {
          const b = children[j]!;
          if (i === j) continue;
          const crossed = bridged.has(key(a, b));
          if (crossed) any = true;
          if (j > i && !crossed && (city.kind[a] === NodeKind.Region || city.kind[b] === NodeKind.Region)) unbridged.push([a, b]);
        }
        if (!any && children.length > 1 && city.kind[a] === NodeKind.Region) islands.push(a);
      }
    }
  }
  return { forests: forests.size, waters: waters.size, mountains, coast, ...counts, unbridged, islands, complete };
}

/**
 * The back doors of a model by project ID: `from` may see the internals of `to`, because `to` names it in
 * `InternalsVisibleTo` (`Project.friends`). Friends are assembly names; a project matches by its name (exact, else
 * ignoring case), which is right whenever the assembly is called like its project. Names without a project in the
 * solution are left out.
 */
export function friendLinks(model: Pick<Model, "projects">): { from: string; to: string }[] {
  const exact = new Map<string, string>();
  const loose = new Map<string, string>();
  // By ID, so that the row order of the model does not decide between two projects whose names differ only in case.
  const byId = [...model.projects].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const p of byId) {
    if (!exact.has(p.name)) exact.set(p.name, p.id);
    if (!loose.has(p.name.toLowerCase())) loose.set(p.name.toLowerCase(), p.id);
  }
  const out: { from: string; to: string }[] = [];
  for (const p of byId) {
    for (const name of p.friends ?? []) {
      const from = exact.get(name) ?? loose.get(name.toLowerCase());
      if (from !== undefined && from !== p.id) out.push({ from, to: p.id });
    }
  }
  return out;
}
