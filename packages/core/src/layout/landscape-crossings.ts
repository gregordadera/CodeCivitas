/**
 * The crossings between the sides of a group (`layCrossings`, `landscape.ts`): the ways of the plan that still hold
 * first, then the others laid anew (`route`, `straighten`, `shortcut`), then the ferries; and the bits of a crossing
 * from the flow of its dependency.
 */

import { NodeKind, type CityPackage } from "../city.js";
import { Crossing, CROSSING_STRIDE, CrossingFlag, crossingWidth } from "../landscape.js";
import { boundsOf, waterBelts } from "./landscape-belts.js";
import { addTracks, busyMetres, emptyTracks, intersects, pathCost, rectOf, segmentRect, wetMetres, type Rect, type Tracks } from "./landscape-common.js";
import { plannedWidths, repairWay, wayHolds, type PlannedCrossing, type PlannedWay } from "./landscape-kept.js";
import { shortcut, straighten } from "./landscape-refine.js";
import { route } from "./landscape-route.js";
import { LAYOUT } from "./params.js";

export interface CrossingRequest {
  /** Node of the dependent city. */
  from: number;
  /** Node of the city it depends on. */
  to: number;
  locations: number;
  flags: number;
  /** `Crossing.Footbridge` for a back door; otherwise the kind follows from the sides (road or bridge). */
  footbridge?: boolean;
  /** Lay it only if the two sides have no crossing yet (the guarantee that every two dependent sides have one). */
  ifUncovered?: boolean;
}

export interface Crossings {
  crossings: Uint32Array;
  path: Float32Array;
  /** Requests for which no way was found, not even a narrow one; they are left out. */
  unrouted: number;
  /** Pairs of sides (`a:b`, smaller node first) that got at least one road, bridge or ferry. */
  laid: Set<string>;
  /** Per crossing of `crossings`, in their order: the way as the plan keeps it (`CityPlan.ways`). */
  ways: PlannedWay[];
  /** Crossings that kept the way of the plan (`planned`), point for point. */
  kept: number;
  /** Crossings that kept the way of the plan mended at its ends (`repairWay`), every other point as it was. */
  repaired: number;
}

/**
 * How far beyond the two sides a way first looks; only if nothing is found there, or only a way along the water, it
 * looks at the whole group (the dry way may lie further out, at the foot of the mountains).
 */
const NEAR = 120;

/**
 * Lays out the crossings for the requests, in their order. Requests within one city, or whose cities are missing,
 * are skipped, and so are requests `ifUncovered` whose two sides already have a crossing. After all are placed, a bridge that is the only crossing between its two sides and weak becomes a
 * ferry.
 *
 * `planned`: per request, the way the plan keeps for it (`CityPlan.ways`), or nothing. A planned way that still holds
 * on the lots as they are (`wayHolds`) is kept point for point, however ways are found today; the others are laid
 * anew, after all kept ones, so they share the tracks of the kept ways and spread out from the crossings kept between
 * the same two sides. A request `ifUncovered` keeps or gets its way only at its turn, when its two sides still have
 * no crossing. Without `planned` the crossings are exactly those of a fresh layout.
 */
export function layCrossings(city: CityPackage, requests: readonly CrossingRequest[], planned: readonly (PlannedCrossing | null | undefined)[] = []): Crossings {
  const n = city.nodeCount;
  const depth = new Int32Array(n);
  for (let i = 1; i < n; i++) depth[i] = depth[city.parent[i]!]! + 1;
  const children = new Map<number, number[]>();
  const childrenOf = (p: number): number[] => {
    let list = children.get(p);
    if (!list) {
      list = [];
      for (let c = p + 1; c < city.subtreeEnd[p]!; c = city.subtreeEnd[c]!) list.push(c);
      children.set(p, list);
    }
    return list;
  };
  const water = waterBelts(city);
  /** Segments of the crossings laid so far, per pair of sides: crossings of the same two sides spread out. */
  const busyIn = new Map<string, Rect[]>();
  /** Centre lines of the ways laid so far, per group: a later way runs along the water on them (`Tracks`). */
  const tracksIn = new Map<number, Tracks>();
  const centre = (i: number): [number, number] => {
    const r = rectOf(city, i);
    return [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
  };
  let unrouted = 0;
  let kept = 0;
  let repaired = 0;
  const laid = new Set<string>();
  /** First and last point of the crossing laid for a pair of sides, either direction, to put a footbridge next to it. */
  const firstOf = new Map<string, [number, number, number, number]>();
  /** Per request: the crossing record, its points and the way for the plan, once laid or kept. */
  const done: ({ record: number[]; points: number[]; way: PlannedWay } | undefined)[] = new Array(requests.length);

  /** What a request needs to be laid: its sides, the group they lie in and what lies there; null to skip it. */
  interface Setting {
    sa: number;
    sb: number;
    common: number;
    pairKey: string;
    footbridge: boolean;
    kind: Crossing;
    bounds: Rect;
    obstacles: Rect[];
    ra: Rect;
    rb: Rect;
    wet: Rect[];
    ownWet: (Rect | undefined)[];
    wetFloor: number;
  }
  const settingOf = (request: CrossingRequest): Setting | null => {
    let a = request.from;
    let b = request.to;
    if (a === b || a <= 0 || b <= 0 || a >= n || b >= n) return null;
    while (depth[a]! > depth[b]!) a = city.parent[a]!;
    while (depth[b]! > depth[a]!) b = city.parent[b]!;
    // The sides are the ancestors just below the common parent.
    let sa = request.from;
    let sb = request.to;
    while (a !== b) {
      a = city.parent[a]!;
      b = city.parent[b]!;
    }
    const common = a;
    if (common === request.from || common === request.to) return null;
    while (city.parent[sa] !== common) sa = city.parent[sa]!;
    while (city.parent[sb] !== common) sb = city.parent[sb]!;
    const pairKey = sa < sb ? `${sa}:${sb}` : `${sb}:${sa}`;
    const footbridge = request.footbridge === true;
    const kind = footbridge ? Crossing.Footbridge : city.kind[sa] === NodeKind.City && city.kind[sb] === NodeKind.City ? Crossing.Road : Crossing.Bridge;
    const bounds = boundsOf(city, common);
    const obstacles: Rect[] = [];
    for (const c of childrenOf(common)) if (c !== sa && c !== sb) obstacles.push(rectOf(city, c));
    // The water of the group, the belts of the two sides included: a way crosses it and does not run along it. What
    // it cannot avoid is the belt of each side once, straight across.
    const wet: Rect[] = [];
    const ownWet: (Rect | undefined)[] = [water.get(sa)?.box, water.get(sb)?.box];
    let wetFloor = 0;
    for (const c of childrenOf(common)) {
      const belt = water.get(c);
      if (!belt) continue;
      wet.push(belt.box);
      if (c === sa || c === sb) wetFloor += belt.width;
    }
    return { sa, sb, common, pairKey, footbridge, kind, bounds, obstacles, ra: rectOf(city, sa), rb: rectOf(city, sb), wet, ownWet, wetFloor };
  };
  const settings: (Setting | null | undefined)[] = new Array(requests.length);
  const setting = (k: number): Setting | null => {
    let s = settings[k];
    if (s === undefined) settings[k] = s = settingOf(requests[k]!);
    return s;
  };
  const busyOf = (s: Setting): Rect[] => {
    let busy = busyIn.get(s.pairKey);
    if (!busy) busyIn.set(s.pairKey, (busy = []));
    return busy;
  };
  const tracksOf = (s: Setting): Tracks => {
    let tracks = tracksIn.get(s.common);
    if (!tracks) tracksIn.set(s.common, (tracks = emptyTracks()));
    return tracks;
  };
  const foreign = (s: Setting): Rect[] => s.wet.filter((w) => w !== s.ownWet[0] && w !== s.ownWet[1]);

  /** The way of the plan for request k in world metres, with the width it keeps, where it still holds; else null. */
  const keptWay = (k: number, s: Setting): { points: number[]; width: number; repaired?: true } | null => {
    const p = planned[k];
    if (!p || p.group !== city.strings[city.idRef[s.common]!]) return null;
    const ox = city.lot[s.common * 4]!;
    const oz = city.lot[s.common * 4 + 1]!;
    const points = p.points.map((v, i) => v + (i % 2 === 0 ? ox : oz));
    // Where the content of the group moved from its corner, first where the children took it (`PlannedCrossing.shift`).
    const tries = p.shift ? [points.map((v, i) => v + p.shift![i % 2]!), points] : [points];
    const wanted = s.footbridge ? LAYOUT.footbridgeWidth : crossingWidth(requests[k]!.locations);
    const narrowest = s.footbridge ? LAYOUT.footbridgeWidth : LAYOUT.crossingWidth;
    const fet = foreign(s);
    const widths = plannedWidths(p, wanted, narrowest);
    for (const at of tries) for (const width of widths) if (wayHolds(at, s.ra, s.rb, s.obstacles, s.bounds, width / 2, fet, p.wet)) return { points: at, width };
    // A side grew over its end, or its edge moved off it: mended at the ends, the rest point for point (`repairWay`).
    for (const at of tries) {
      for (const width of widths) {
        const mended = repairWay(at, s.ra, s.rb, width / 2);
        if (mended && wayHolds(mended, s.ra, s.rb, s.obstacles, s.bounds, width / 2, fet, p.wet)) return { points: mended, width, repaired: true };
      }
    }
    return null;
  };

  /** Takes the way of request k: the record, the busy stretches of its two sides and the tracks of its group. */
  const take = (k: number, s: Setting, points: number[], width: number, narrowed: boolean): void => {
    const request = requests[k]!;
    const { pairKey, footbridge, wet } = s;
    const busy = busyOf(s);
    if (!footbridge) {
      laid.add(pairKey);
      addTracks(tracksOf(s), points);
    }
    for (let j = 0; j + 3 < points.length; j += 2) {
      const [ax, az, bx, bz] = [points[j]!, points[j + 1]!, points[j + 2]!, points[j + 3]!];
      if (wet.length === 0) {
        busy.push(segmentRect(ax, az, bx, bz, width / 2));
        continue;
      }
      // Where the group has water, only the stretches over it are taken: crossings of the same two sides keep their
      // bridges apart, but may share a road on the shore.
      for (const w of wet) {
        if (ax === bx ? !(ax > w.x0 && ax < w.x1) : !(az > w.z0 && az < w.z1)) continue;
        const lo = ax === bx ? Math.max(Math.min(az, bz), w.z0) : Math.max(Math.min(ax, bx), w.x0);
        const hi = ax === bx ? Math.min(Math.max(az, bz), w.z1) : Math.min(Math.max(ax, bx), w.x1);
        // The stretch itself, not reaching beyond its ends: a road on the shore next to where a bridge lands is free.
        const hw = width / 2;
        if (hi > lo) busy.push(ax === bx ? { x0: ax - hw, z0: lo, x1: ax + hw, z1: hi } : { x0: lo, z0: az - hw, x1: hi, z1: az + hw });
      }
    }
    if (!footbridge && !firstOf.has(pairKey)) {
      const last = points.length - 2;
      firstOf.set(pairKey, s.sa < s.sb ? [points[0]!, points[1]!, points[last]!, points[last + 1]!] : [points[last]!, points[last + 1]!, points[0]!, points[1]!]);
    }
    const ox = city.lot[s.common * 4]!;
    const oz = city.lot[s.common * 4 + 1]!;
    const way: PlannedWay = { points: points.map((v, i) => v - (i % 2 === 0 ? ox : oz)), width, narrowed, wet: wetMetres(points, foreign(s), width / 2) };
    done[k] = { record: [s.kind, request.flags, request.from, request.to, Math.min(0xffffffff, Math.max(0, Math.round(request.locations))), width, s.sa, s.sb], points, way };
  };

  // First the ways of the plan that still hold, so the ways laid anew find them.
  for (let k = 0; k < requests.length; k++) {
    if (!planned[k] || requests[k]!.ifUncovered) continue;
    const s = setting(k);
    if (!s) continue;
    const way = keptWay(k, s);
    if (!way) continue;
    take(k, s, way.points, way.width, way.width < (s.footbridge ? LAYOUT.footbridgeWidth : crossingWidth(requests[k]!.locations)));
    if (way.repaired) repaired++;
    else kept++;
  }

  for (let k = 0; k < requests.length; k++) {
    if (done[k]) continue;
    const request = requests[k]!;
    const s = setting(k);
    if (!s) continue;
    const { pairKey, footbridge, bounds, obstacles, ra, rb, wet, ownWet, wetFloor } = s;
    if (request.ifUncovered && laid.has(pairKey)) continue;
    if (request.ifUncovered && planned[k]) {
      const way = keptWay(k, s);
      if (way) {
        take(k, s, way.points, way.width, way.width < crossingWidth(request.locations));
        if (way.repaired) repaired++;
        else kept++;
        continue;
      }
    }
    let anchorA = centre(request.from);
    let anchorB = centre(request.to);
    const beside = footbridge ? firstOf.get(pairKey) : undefined;
    if (beside) {
      // Next to the bridge of the same two sides; `firstOf` stores the ends as seen from the smaller side.
      const [x0, z0, x1, z1] = beside;
      const forward = s.sa < s.sb;
      anchorA = forward ? [x0, z0] : [x1, z1];
      anchorB = forward ? [x1, z1] : [x0, z0];
    }
    const busy = busyOf(s);
    const tracks = tracksOf(s);
    // Full width first; where the way is too tight (a strip between a lot and the border of its group), narrower,
    // down to the narrowest road. Each width looks near the two sides first, then in the whole group.
    const near: Rect = {
      x0: Math.max(bounds.x0, Math.min(ra.x0, rb.x0) - NEAR),
      z0: Math.max(bounds.z0, Math.min(ra.z0, rb.z0) - NEAR),
      x1: Math.min(bounds.x1, Math.max(ra.x1, rb.x1) + NEAR),
      z1: Math.min(bounds.z1, Math.max(ra.z1, rb.z1) + NEAR),
    };
    const nearObstacles = obstacles.filter((o) => intersects(o, near, 0));
    const nearWet = wet.filter((w) => intersects(w, near, 0));
    const wanted = footbridge ? LAYOUT.footbridgeWidth : crossingWidth(request.locations);
    const narrowest = footbridge ? LAYOUT.footbridgeWidth : LAYOUT.crossingWidth;
    let points: number[] | null = null;
    let width = wanted;
    const restricted = nearObstacles.length < obstacles.length || near.x0 > bounds.x0 || near.z0 > bounds.z0 || near.x1 < bounds.x1 || near.z1 < bounds.z1;
    for (; width >= narrowest && !points; width -= 2) {
      points = route(ra, rb, nearObstacles, near, width, anchorA, anchorB, busy, nearWet, wetFloor, tracks);
      if (!points && restricted) points = route(ra, rb, obstacles, bounds, width, anchorA, anchorB, busy, wet, wetFloor, tracks);
      else if (points && restricted && wet.length > 0 && wetMetres(points, wet, width / 2) > wetFloor) {
        // Near the two sides the way found runs along water. The dry way may lie further out (at the foot of the
        // mountains, along the border of the group): the whole group competes, by the same measure.
        const wide = route(ra, rb, obstacles, bounds, width, anchorA, anchorB, busy, wet, wetFloor, tracks);
        const hw = width / 2;
        if (wide && pathCost(wide, anchorA, anchorB, wet, tracks, hw) + busyMetres(wide, hw, busy) < pathCost(points, anchorA, anchorB, wet, tracks, hw) + busyMetres(points, hw, busy)) points = wide;
      }
      if (points) break;
    }
    if (!points) {
      unrouted++;
      continue;
    }
    if (wet.length > 0) {
      const hw = width / 2;
      // A way that runs in the river of a third region (the corner of it, beside a shore): the grid search weighs the
      // distance to the goal above its cost (`GRID_GREED`) and may have settled for it while a dry way costs less. Then
      // the search without that weight, in the whole group and past the shapes with two corners, competes by the same
      // measure; it never lies more on the earlier crossings of the same two sides. Only a few ways in a city ask.
      if (wetMetres(points, wet.filter((w) => w !== ownWet[0] && w !== ownWet[1]), hw) > 0) {
        const exact = route(ra, rb, obstacles, bounds, width, anchorA, anchorB, busy, wet, 0, tracks, 1);
        const onBusy = busyMetres(points, hw, busy);
        const exactBusy = exact ? busyMetres(exact, hw, busy) : 0;
        if (exact && exactBusy <= onBusy && pathCost(exact, anchorA, anchorB, wet, tracks, hw) + exactBusy < pathCost(points, anchorA, anchorB, wet, tracks, hw) + onBusy) points = exact;
      }
      // A jog of a few metres or a stretch that dips into a river beside a dry line of the same length (`straighten`).
      points = straighten(points, ra, rb, obstacles, bounds, hw, anchorA, anchorB, busy, wet, tracks);
    } else points = straighten(points, ra, rb, obstacles, bounds, width / 2, anchorA, anchorB, busy, wet, tracks);
    // Corners the way does not need, where it becomes no longer (`shortcut`).
    points = shortcut(points, ra, rb, obstacles, bounds, width / 2, anchorA, anchorB, busy, wet, tracks);
    take(k, s, points, width, width < wanted);
  }

  const records: number[] = [];
  const path: number[] = [];
  const ways: PlannedWay[] = [];
  for (const d of done) {
    if (!d) continue;
    records.push(...d.record, path.length / 2, d.points.length / 2);
    path.push(...d.points);
    ways.push(d.way);
  }

  // A ferry: the only crossing over the water between two sides, and a weak one.
  const perPair = new Map<string, number>();
  for (let k = 0; k < records.length; k += CROSSING_STRIDE) {
    if (records[k] === Crossing.Footbridge) continue;
    const sa = records[k + 6]!;
    const sb = records[k + 7]!;
    const key = sa < sb ? `${sa}:${sb}` : `${sb}:${sa}`;
    perPair.set(key, (perPair.get(key) ?? 0) + 1);
  }
  for (let k = 0; k < records.length; k += CROSSING_STRIDE) {
    if (records[k] !== Crossing.Bridge || records[k + 4]! >= LAYOUT.ferryBelow) continue;
    const sa = records[k + 6]!;
    const sb = records[k + 7]!;
    if (perPair.get(sa < sb ? `${sa}:${sb}` : `${sb}:${sa}`) === 1) records[k] = Crossing.Ferry;
  }
  return { crossings: Uint32Array.from(records), path: Float32Array.from(path), unrouted, laid, ways, kept, repaired };
}

/** Bits of a crossing from the flow of its dependency (`ProjectEdge.flow`). */
export function flowFlags(flow: "down" | "against" | "cycle" | undefined): number {
  return flow === "against" ? CrossingFlag.Against : flow === "cycle" ? CrossingFlag.Cycle : 0;
}
