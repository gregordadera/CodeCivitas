/**
 * The ways of the landscape: roads through the forest, bridges over the water, the ferry, the footbridge of a back
 * door, and the roads to the border crossings. Pure geometry on the city package, no DOM and no three.js.
 *
 * The layout gives every way as a centre line of axis-parallel segments (`crossingPath`, `abroad.roads`,
 * `abroad.gates[].outer`). This module turns each into **pieces**: straight parts that are either dry (a road) or
 * wet (a bridge deck, the line of a ferry), by the water they cross. So one crossing between a region and a city is
 * a road through the forest of the city and a bridge over the water of the region, as one would build it.
 *
 * - **Approach.** A crossing ends at the border of its side. Where that side is a region and the city it leads to
 *   stands straight ahead, the way is drawn on to the edge of the city, so no road ends in a meadow.
 * - **Order.** Ways are listed in the order they are painted: the line of a ferry first, then the roads to the
 *   border, then crossings from the weakest to the strongest, footbridges last. Where ways share a stretch, the
 *   strongest lies on top.
 * - **What stands on a way** (`wayProps`): lamps at the heads of a bridge and low walls along it, a warning board
 *   at both ends of a way against the flow or inside a cycle, the boat and the landing stages of a ferry, the gate
 *   of a footbridge. Nothing of it moves.
 * - **Traffic** (`wayCars`): cars drive on roads and bridges towards the city that is used, in small groups with
 *   long gaps, the more the stronger the dependency. On a way against the flow or inside a cycle, and before a
 *   closed border crossing, nothing drives: the cars stand in a queue before its end (a traffic jam says that
 *   something is wrong with this dependency, and it says so without motion).
 */

import {
  cityCrossings,
  Crossing,
  CrossingFlag,
  hasAbroad,
  Landscape,
  landscapeAreas,
  NodeKind,
  type CityCrossing,
  type CityPackage,
} from "@codecivitas/core";
import type { MeshBuild } from "./land-mesh.js";
import { BoxIndex, boxOf, insideIntervals, subtractIntervals, type Box, type Interval } from "./land-rects.js";
import type { WayBands } from "./way-bands.js";
import { flowPattern, rightLane, wayFlow, type FlowInstance, type LaneStretch } from "./life-motion.js";
import { hashText } from "./scatter.js";
import { LAND_COLORS, type Rgb, townRgb } from "./town-colors.js";

export const WayKind = { Road: 0, Bridge: 1, Ferry: 2, Footbridge: 3, BorderRoad: 4, Outer: 5 } as const;
export type WayKind = (typeof WayKind)[keyof typeof WayKind];

/** Bits of a way. The first two are `CrossingFlag.Against` and `CrossingFlag.Cycle`. */
export const WayFlag = { Against: 1, Cycle: 2, Closed: 4 } as const;

/** A straight part of a way: dry or over water. */
export interface WayPiece {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  wet: boolean;
  /** The piece ends in a corner of the way there: its surface reaches half the width further, so the corner is filled. */
  capA: boolean;
  capB: boolean;
}

export interface Way {
  kind: WayKind;
  flags: number;
  /** Metres. */
  width: number;
  /** Nodes of the two cities, or -1 where an end is not a city (the far end of a road to the border). */
  from: number;
  to: number;
  /** Index into `cityCrossings`, `abroad.roads` or `abroad.gates`, by the kind. */
  ref: number;
  /** Centre line as drawn, with the approaches. */
  path: [number, number][];
  pieces: WayPiece[];
}

/** Shorter stretches of water or land than this are not worth a change of the surface. */
const MIN_STRETCH = 1.5;
/** How far a crossing is drawn on beyond the border of a region to reach its city. */
const APPROACH_MAX = 96;

function lotBox(city: CityPackage, i: number): Box {
  return boxOf(city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!);
}

/** The water of the package as boxes in a grid. */
export function waterIndex(city: CityPackage): BoxIndex<Box> {
  const index = new BoxIndex<Box>([], 96);
  for (const a of landscapeAreas(city)) if (a.kind === Landscape.Water) index.add(boxOf(a.x, a.z, a.w, a.d));
  return index;
}

/** Splits a centre line into dry and wet pieces. */
function piecesOf(path: readonly [number, number][], water: BoxIndex<Box>): WayPiece[] {
  const out: WayPiece[] = [];
  for (let s = 0; s + 1 < path.length; s++) {
    const [ax, az] = path[s]!;
    const [bx, bz] = path[s + 1]!;
    const length = Math.abs(bx - ax) + Math.abs(bz - az);
    if (length <= 0) continue;
    const wetParts = insideIntervals(ax, az, bx, bz, water.query({ x0: Math.min(ax, bx), z0: Math.min(az, bz), x1: Math.max(ax, bx), z1: Math.max(az, bz) }));
    // Cut points along the segment; stretches too short to matter join their neighbour.
    let parts: { from: number; to: number; wet: boolean }[] = [];
    let at = 0;
    for (const [a, b] of wetParts) {
      if (a > at) parts.push({ from: at, to: a, wet: false });
      parts.push({ from: a, to: b, wet: true });
      at = b;
    }
    if (at < length) parts.push({ from: at, to: length, wet: false });
    if (parts.length > 1) {
      const merged: typeof parts = [];
      for (const p of parts) {
        const last = merged[merged.length - 1];
        if (last && (p.to - p.from < MIN_STRETCH || last.wet === p.wet)) last.to = p.to;
        else merged.push({ ...p });
      }
      // A first stretch that is too short takes the kind of the one after it.
      if (merged.length > 1 && merged[0]!.to - merged[0]!.from < MIN_STRETCH) {
        merged[1]!.from = merged[0]!.from;
        merged.shift();
      }
      parts = merged;
    }
    const ux = Math.sign(bx - ax);
    const uz = Math.sign(bz - az);
    parts.forEach((p, k) => {
      out.push({
        ax: ax + ux * p.from,
        az: az + uz * p.from,
        bx: ax + ux * p.to,
        bz: az + uz * p.to,
        wet: p.wet,
        capA: k === 0 && s > 0,
        capB: k === parts.length - 1 && s + 2 < path.length,
      });
    });
  }
  return out;
}

/**
 * The point where a crossing that ends at `end` (coming from `before`) reaches the lot of `target` if it runs on
 * straight, or null: the city does not stand straight ahead, it is too far, or another city stands in between.
 */
function approach(city: CityPackage, end: [number, number], before: [number, number], target: number, width: number, cities: BoxIndex<Box & { node: number }>): [number, number] | null {
  const t = lotBox(city, target);
  const ux = Math.sign(end[0] - before[0]);
  const uz = Math.sign(end[1] - before[1]);
  const hw = width / 2;
  let reach: number;
  if (ux !== 0) {
    if (end[1] - hw < t.z0 || end[1] + hw > t.z1) return null;
    reach = ux > 0 ? t.x0 - end[0] : end[0] - t.x1;
  } else if (uz !== 0) {
    if (end[0] - hw < t.x0 || end[0] + hw > t.x1) return null;
    reach = uz > 0 ? t.z0 - end[1] : end[1] - t.z1;
  } else return null;
  if (!(reach > 0.5) || reach > APPROACH_MAX) return null;
  const point: [number, number] = [end[0] + ux * reach, end[1] + uz * reach];
  const swept: Box = { x0: Math.min(end[0], point[0]) - hw, z0: Math.min(end[1], point[1]) - hw, x1: Math.max(end[0], point[0]) + hw, z1: Math.max(end[1], point[1]) + hw };
  for (const other of cities.query(swept)) {
    if (other.node === target) continue;
    // Touching the border of a neighbour is no collision.
    if (other.x0 < swept.x1 && swept.x0 < other.x1 && other.z0 < swept.z1 && swept.z0 < other.z1) return null;
  }
  return point;
}

const CROSSING_KIND: Record<number, WayKind> = { [Crossing.Road]: WayKind.Road, [Crossing.Bridge]: WayKind.Bridge, [Crossing.Ferry]: WayKind.Ferry, [Crossing.Footbridge]: WayKind.Footbridge };

/** All ways of the package, in the order they are painted. */
export function cityWays(city: CityPackage): Way[] {
  const water = waterIndex(city);
  const cities = new BoxIndex<Box & { node: number }>([], 128);
  for (let i = 1; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City) cities.add({ ...lotBox(city, i), node: i });

  const crossings: Way[] = [];
  cityCrossings(city).forEach((c: CityCrossing, ref) => {
    if (c.path.length < 2) return;
    const path = c.path.map((p) => [p[0], p[1]] as [number, number]);
    // On to the two cities, where they stand straight ahead behind the border of their region.
    if (c.sides[1] !== c.to && c.to < city.nodeCount) {
      const p = approach(city, path[path.length - 1]!, path[path.length - 2]!, c.to, c.width, cities);
      if (p) path.push(p);
    }
    if (c.sides[0] !== c.from && c.from < city.nodeCount) {
      const p = approach(city, path[0]!, path[1]!, c.from, c.width, cities);
      if (p) path.unshift(p);
    }
    crossings.push({ kind: CROSSING_KIND[c.kind] ?? WayKind.Bridge, flags: c.flags & (CrossingFlag.Against | CrossingFlag.Cycle), width: c.width, from: c.from, to: c.to, ref, path: tidy(path), pieces: [] });
  });

  const border: Way[] = [];
  if (hasAbroad(city)) {
    city.abroad.roads.forEach((r, ref) => {
      if (r.path.length < 2) return;
      const gate = city.abroad.gates[r.gate];
      border.push({ kind: WayKind.BorderRoad, flags: gate?.closed ? WayFlag.Closed : 0, width: r.width, from: r.from, to: -1, ref, path: tidy(r.path.map((p) => [p[0], p[1]] as [number, number])), pieces: [] });
    });
    city.abroad.gates.forEach((g, ref) => {
      if (g.outer.length < 2) return;
      const path = g.outer.map((p) => [p[0], p[1]] as [number, number]);
      // On through the border of the country to the plot of the city in fog.
      if (g.plot) {
        const end = path[path.length - 1]!;
        const before = path[path.length - 2]!;
        const ux = Math.sign(end[0] - before[0]);
        const uz = Math.sign(end[1] - before[1]);
        const reach = ux > 0 ? g.plot.x - end[0] : ux < 0 ? end[0] - (g.plot.x + g.plot.w) : uz > 0 ? g.plot.z - end[1] : end[1] - (g.plot.z + g.plot.d);
        if (reach > 0 && reach <= APPROACH_MAX) path.push([end[0] + ux * reach, end[1] + uz * reach]);
      }
      border.push({ kind: WayKind.Outer, flags: g.closed ? WayFlag.Closed : 0, width: ABROAD_ROAD_WIDTH, from: -1, to: -1, ref, path: tidy(path), pieces: [] });
    });
  }

  const rank = (w: Way): number => (w.kind === WayKind.Ferry ? 0 : w.kind === WayKind.BorderRoad || w.kind === WayKind.Outer ? 1 : w.kind === WayKind.Footbridge ? 3 : 2);
  const strength = (w: Way): number => (w.kind === WayKind.Road || w.kind === WayKind.Bridge ? cityCrossingStrength(city, w.ref) : 0);
  const ways = [...border, ...crossings];
  const order = ways.map((_, k) => k).sort((a, b) => rank(ways[a]!) - rank(ways[b]!) || strength(ways[a]!) - strength(ways[b]!) || a - b);
  const out = order.map((k) => ways[k]!);
  for (const w of out) w.pieces = piecesOf(w.path, water);
  return out;
}

/** Width of the way beyond a pass (`ABROAD.roadWidth`; the layout gives no width for it). */
const ABROAD_ROAD_WIDTH = 4;

function cityCrossingStrength(city: CityPackage, ref: number): number {
  return city.crossings?.[ref * 10 + 4] ?? 0;
}

/** Drops points that repeat and points in the middle of a straight line. */
function tidy(path: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of path) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    const before = out[out.length - 2];
    if (last && before && ((before[0] === last[0] && last[0] === p[0]) || (before[1] === last[1] && last[1] === p[1]))) {
      // Straight on (not back): the middle point says nothing.
      const forward = Math.sign(last[0] - before[0]) === Math.sign(p[0] - last[0]) && Math.sign(last[1] - before[1]) === Math.sign(p[1] - last[1]);
      if (forward) {
        out[out.length - 1] = p;
        continue;
      }
    }
    out.push(p);
  }
  return out;
}

/** The ground a piece covers: half the width to both sides, and beyond an end that is a corner of the way. */
export function pieceBox(p: WayPiece, width: number): Box {
  const hw = width / 2;
  const alongX = p.az === p.bz;
  const forward = alongX ? p.bx >= p.ax : p.bz >= p.az;
  const lo = (forward ? p.capA : p.capB) ? hw : 0;
  const hi = (forward ? p.capB : p.capA) ? hw : 0;
  if (alongX) return { x0: Math.min(p.ax, p.bx) - lo, z0: p.az - hw, x1: Math.max(p.ax, p.bx) + hi, z1: p.az + hw };
  return { x0: p.ax - hw, z0: Math.min(p.az, p.bz) - lo, x1: p.ax + hw, z1: Math.max(p.az, p.bz) + hi };
}

export function pieceLength(p: WayPiece): number {
  return Math.abs(p.bx - p.ax) + Math.abs(p.bz - p.az);
}

/**
 * A piece of a way as a box, with the way it belongs to: for "what lies here" and "is this spot free". The fill of a
 * band (`wayBands`) counts as part of the way beside it: `piece` is -1 there.
 */
export interface WayBox extends Box {
  way: number;
  piece: number;
}

export function wayBoxes(ways: readonly Way[], bands?: WayBands): BoxIndex<WayBox> {
  const index = new BoxIndex<WayBox>([], 64);
  ways.forEach((w, way) => w.pieces.forEach((p, piece) => index.add({ ...pieceBox(p, w.width), way, piece })));
  for (const f of bands?.fills ?? []) index.add({ ...f.box, way: f.way, piece: -1 });
  return index;
}

/** The way that lies on top at a ground point (the one painted last), or -1. A ferry is a line: half a lane to each side counts. */
export function wayAt(index: BoxIndex<WayBox>, x: number, z: number): number {
  let best = -1;
  for (const b of index.at(x, z)) if (b.way > best) best = b.way;
  return best;
}

// ---------------------------------------------------------------------------------------------------------
// What stands on a way.

const rgb = (hex: string): Rgb => townRgb(hex);

/** Sizes of what stands on a way, in metres. */
export const WAY_PROPS = {
  /** Lamp at the head of a bridge: half its width, its height, the size of its light. */
  lampHalf: 0.22,
  lampHeight: 3.1,
  lampHead: 0.42,
  /** Low wall along a bridge. */
  wallHalf: 0.14,
  wallHeight: 0.95,
  /** A wall shorter than this is left out. */
  wallMin: 2,
  /** Warning board at the ends of a way against the flow or inside a cycle. */
  boardHeight: 3.4,
  boardSize: 1.5,
  /** Ferry. */
  boatLength: 9,
  boatBeam: 3.2,
  stage: 5,
} as const;

/** Where the boat of each ferry lies and how it points, for `wayProps` and for picking. */
export interface FerryBoat {
  way: number;
  x: number;
  z: number;
  /** Unit vector along the route. */
  dx: number;
  dz: number;
}

/**
 * The boat of a ferry: on the longest stretch of water of its route, as near to the middle as a spot is free of
 * other ways (a boat under a bridge would say nothing).
 */
export function ferryBoat(ways: readonly Way[], way: number, boxes: BoxIndex<WayBox>): FerryBoat | null {
  const w = ways[way]!;
  let best: WayPiece | null = null;
  for (const p of w.pieces) if (p.wet && (!best || pieceLength(p) > pieceLength(best))) best = p;
  if (!best) return null;
  const length = pieceLength(best);
  const dx = Math.sign(best.bx - best.ax);
  const dz = Math.sign(best.bz - best.az);
  const free = (t: number): boolean => {
    const x = best!.ax + dx * t;
    const z = best!.az + dz * t;
    const r = WAY_PROPS.boatLength / 2;
    return boxes.query({ x0: x - r, z0: z - r, x1: x + r, z1: z + r }).every((b) => b.way === way);
  };
  // From the middle outwards, in steps of a boat length.
  const steps = Math.floor(length / 2 / WAY_PROPS.boatLength);
  for (let k = 0; k <= steps; k++) {
    for (const t of k === 0 ? [length / 2] : [length / 2 - k * WAY_PROPS.boatLength, length / 2 + k * WAY_PROPS.boatLength]) {
      if (t > WAY_PROPS.boatLength && t < length - WAY_PROPS.boatLength && free(t)) return { way, x: best.ax + dx * t, z: best.az + dz * t, dx, dz };
    }
  }
  return { way, x: best.ax + (dx * length) / 2, z: best.az + (dz * length) / 2, dx, dz };
}

/**
 * Adds what stands on the ways to the mesh. `boxes` is `wayBoxes(ways)`: a lamp or a wall never stands on the lane
 * of another way, so where ways meet their walls open into each other. With `bands`, no wall and no lamp stands on
 * a side that lies inside a wide street.
 */
export function wayProps(ways: readonly Way[], boxes: BoxIndex<WayBox>, mesh: MeshBuild, bands?: WayBands): FerryBoat[] {
  const P = WAY_PROPS;
  const metal = rgb(LAND_COLORS.metal.day);
  const lampOn = rgb(LAND_COLORS.lamp.day);
  const wall = rgb(LAND_COLORS.deckWall.day);
  const wood = rgb(LAND_COLORS.wood.day);
  const boats: FerryBoat[] = [];
  /** True if the spot lies on the lane of a way other than `way` (a hand's width inside its border). */
  const taken = (way: number, x: number, z: number): boolean => {
    for (const b of boxes.at(x, z)) if (b.way !== way && x > b.x0 + 0.3 && x < b.x1 - 0.3 && z > b.z0 + 0.3 && z < b.z1 - 0.3) return true;
    return false;
  };

  ways.forEach((w, way) => {
    const hw = w.width / 2;
    const deck = w.kind === WayKind.Bridge || w.kind === WayKind.BorderRoad || w.kind === WayKind.Road;

    if (deck) {
      w.pieces.forEach((p, piece) => {
        if (!p.wet) return;
        const alongX = p.az === p.bz;
        const length = pieceLength(p);
        const dx = Math.sign(p.bx - p.ax);
        const dz = Math.sign(p.bz - p.az);
        // The sides inside a band, as distances from the start of the piece.
        const open = bands?.open[way]?.[piece];
        const start = alongX ? p.ax : p.az;
        const dir = alongX ? dx : dz;
        const openAt = (side: number): Interval[] => (open ? (side < 0 ? open.low : open.high) : []).map(([a, b]) => [Math.min((a - start) * dir, (b - start) * dir), Math.max((a - start) * dir, (b - start) * dir)]);
        const isOpen = (side: number, t: number): boolean => openAt(side).some(([a, b]) => t > a - 0.5 && t < b + 0.5);
        // Low walls along both sides, open where another way lies on them.
        for (const side of [-1, 1]) {
          const off = side * (hw - P.wallHalf);
          const lx = alongX ? p.ax : p.ax + off;
          const lz = alongX ? p.az + off : p.az;
          const others = boxes.query({ x0: Math.min(lx, lx + dx * length), z0: Math.min(lz, lz + dz * length), x1: Math.max(lx, lx + dx * length), z1: Math.max(lz, lz + dz * length) }).filter((b) => b.way !== way);
          const holes: Interval[] = [...insideIntervals(lx, lz, lx + dx * length, lz + dz * length, others).map(([a, b]): Interval => [a - 0.2, b + 0.2]), ...openAt(side)];
          for (const [a, b] of subtractIntervals(0, length, holes)) {
            if (b - a < P.wallMin) continue;
            mesh.beam(lx + dx * a, lz + dz * a, lx + dx * b, lz + dz * b, P.wallHalf, 0, P.wallHeight, wall);
          }
        }
        // A lamp at each corner of the stretch over water: the heads of the bridge.
        if (w.kind === WayKind.Bridge && length >= 6) {
          for (const t of [0.4, length - 0.4]) {
            for (const side of [-1, 1]) {
              const off = side * (hw - P.lampHalf);
              const x = p.ax + dx * t + (alongX ? 0 : off);
              const z = p.az + dz * t + (alongX ? off : 0);
              if (taken(way, x, z) || isOpen(side, t)) continue;
              mesh.post(x, z, P.lampHalf, P.lampHalf, 0, P.lampHeight, metal);
              mesh.post(x, z, P.lampHead, P.lampHead, P.lampHeight, P.lampHeight + 0.6, lampOn, { glow: 1 });
            }
          }
        }
      });
    }

    // Against the flow, or inside a cycle: a board at both ends, across the way. A triangle warns, a diamond says cycle.
    if ((w.flags & (WayFlag.Against | WayFlag.Cycle)) !== 0 && w.kind !== WayKind.Ferry && w.path.length >= 2) {
      const cycle = (w.flags & WayFlag.Cycle) !== 0;
      const color = rgb(cycle ? LAND_COLORS.warnCycle.day : LAND_COLORS.warn.day);
      const ends: [[number, number], [number, number]][] = [
        [w.path[0]!, w.path[1]!],
        [w.path[w.path.length - 1]!, w.path[w.path.length - 2]!],
      ];
      for (const [end, next] of ends) {
        const ux = Math.sign(next[0] - end[0]);
        const uz = Math.sign(next[1] - end[1]);
        // Beside the lane, a little way in from the end.
        const x = end[0] + ux * 2.5 + -uz * (hw + 0.5);
        const z = end[1] + uz * 2.5 + ux * (hw + 0.5);
        const s = P.boardSize;
        const y0 = P.boardHeight - s;
        mesh.post(x, z, 0.12, 0.12, 0, y0 + (cycle ? 0 : 0.1), metal);
        // The board faces along the way: thin along it, wide across.
        const ax = -uz;
        const az = ux;
        const at = (across: number, y: number, along: number): [number, number, number] => [x + ax * across + ux * along, y, z + az * across + uz * along];
        if (cycle) {
          // A diamond standing on its tip: four corners in the plane across the way.
          const p = (across: number, y: number): [number, number, number][] => [at(across, y, -0.08), at(across, y, 0.08)];
          const [l0, l1] = p(-s * 0.72, y0 + s / 2);
          const [r0, r1] = p(s * 0.72, y0 + s / 2);
          const [t0, t1] = p(0, y0 + s * 1.22);
          const [b0, b1] = p(0, y0 - s * 0.22);
          mesh.face([l0!, b0!, r0!, t0!], color, { warn: 1 });
          mesh.face([r1!, b1!, l1!, t1!], color, { warn: 1 });
        } else {
          // A triangle with its tip up.
          const l0 = at(-s * 0.75, y0, -0.08);
          const r0 = at(s * 0.75, y0, -0.08);
          const t0 = at(0, y0 + s * 1.25, -0.08);
          const l1 = at(-s * 0.75, y0, 0.08);
          const r1 = at(s * 0.75, y0, 0.08);
          const t1 = at(0, y0 + s * 1.25, 0.08);
          mesh.face([l0, r0, t0], color, { warn: 1 });
          mesh.face([r1, l1, t1], color, { warn: 1 });
        }
      }
    }

    if (w.kind === WayKind.Ferry) {
      const boat = ferryBoat(ways, way, boxes);
      if (boat) {
        boats.push(boat);
        const hull = rgb(LAND_COLORS.boat.day);
        const cabin = rgb(LAND_COLORS.boatCabin.day);
        const half = P.boatLength / 2;
        const { x, z, dx, dz } = boat;
        // Hull, a lower bow and stern, the cabin.
        mesh.beam(x - dx * half * 0.7, z - dz * half * 0.7, x + dx * half * 0.7, z + dz * half * 0.7, P.boatBeam / 2, 0, 1.1, hull);
        mesh.beam(x + dx * half * 0.7, z + dz * half * 0.7, x + dx * half, z + dz * half, P.boatBeam / 2 - 0.5, 0, 0.8, hull);
        mesh.beam(x - dx * half, z - dz * half, x - dx * half * 0.7, z - dz * half * 0.7, P.boatBeam / 2 - 0.5, 0, 0.8, hull);
        mesh.beam(x - dx * 1.6, z - dz * 1.6, x + dx * 0.4, z + dz * 0.4, P.boatBeam / 2 - 0.5, 1.1, 2.7, cabin);
        mesh.post(x - dx * 0.6, z - dz * 0.6, 0.18, 0.18, 2.7, 3.3, lampOn, { glow: 1 });
      }
      // A landing stage at both ends of every stretch of water.
      for (const p of w.pieces) {
        if (!p.wet || pieceLength(p) < 2 * P.stage + 2) continue;
        const dx = Math.sign(p.bx - p.ax);
        const dz = Math.sign(p.bz - p.az);
        for (const [x, z, s] of [[p.ax, p.az, 1], [p.bx, p.bz, -1]] as const) {
          for (const side of [-1, 1]) mesh.post(x + dx * s * P.stage - dz * side * 1.3, z + dz * s * P.stage + dx * side * 1.3, 0.16, 0.16, 0, 1.5, wood);
        }
      }
    }

    // The gate of a back door: at the end that leads into the internals (the city that named the friend).
    if (w.kind === WayKind.Footbridge && w.path.length >= 2) {
      const end = w.path[w.path.length - 1]!;
      const before = w.path[w.path.length - 2]!;
      const ux = Math.sign(end[0] - before[0]);
      const uz = Math.sign(end[1] - before[1]);
      const x = end[0] - ux * 1.2;
      const z = end[1] - uz * 1.2;
      const ax = -uz;
      const az = ux;
      const post = hw + 0.25;
      for (const side of [-1, 1]) mesh.post(x + ax * side * post, z + az * side * post, 0.2, 0.2, 0, 2.7, wood);
      mesh.beam(x - ax * (post + 0.3), z - az * (post + 0.3), x + ax * (post + 0.3), z + az * (post + 0.3), 0.2, 2.7, 3.05, wood);
      // The leaf of the gate, shut.
      mesh.beam(x - ax * post, z - az * post, x + ax * post, z + az * post, 0.07, 0.25, 2.2, rgb(LAND_COLORS.gateLeaf.day));
    }
  });
  return boats;
}

// ---------------------------------------------------------------------------------------------------------
// Cars on the ways.

/** Cars on the roads between cities drive this fast, in metres per second. */
export const ROAD_SPEED = 7;
/** Distance between two cars of a road that follow each other closely: the places of its traffic (`flowPattern`). */
export const ROAD_PITCH = 11;
/** Places in the row of a road that repeats: `ROAD_SLOTS` · `ROAD_PITCH` metres of traffic. */
export const ROAD_SLOTS = 32;
/** Cars on that row: on the weakest crossing, and on the strongest. */
export const ROAD_CARS: readonly [number, number] = [1, 5];
/**
 * A queue: the distance of two cars that stand behind each other, how far the first stands from the end of the way,
 * the fewest and the most cars of one, the cars before a closed border crossing, and how far back from the end of the
 * way a car of it may stand.
 */
export const QUEUE = { pitch: 5.7, head: 6.5, min: 3, max: 7, border: 4, reach: 120 } as const;

/** Cars in the queue of a crossing where the traffic stands, by its code locations: `QUEUE.min` to `QUEUE.max`. */
export function queueLength(locations: number, strongest: number): number {
  if (!(locations > 0) || !(strongest > 0)) return 0;
  return QUEUE.min + Math.round((QUEUE.max - QUEUE.min) * Math.sqrt(Math.min(1, locations / strongest)));
}

/** Cars on `ROAD_SLOTS` places of one crossing by its code locations, where the strongest crossing has `strongest`; 0: none. */
export function wayCarCount(locations: number, strongest: number): number {
  if (!(locations > 0) || !(strongest > 0)) return 0;
  return ROAD_CARS[0] + Math.round((ROAD_CARS[1] - ROAD_CARS[0]) * Math.sqrt(Math.min(1, locations / strongest)));
}

export interface WayCar extends FlowInstance {
  /** The city whose state the car follows: the dependent one. */
  owner: number;
  /** Seed of the colours of the cars of its way (`FlowFlag`, `carHash`). */
  seed: number;
  /** A car of a queue: its place in it, from the front. It stands (its motion is all 0); absent for a car that drives. */
  queued?: number;
}

/** True where the traffic of a way stands: against the flow, inside a cycle, or before a closed border crossing. */
export function wayJammed(w: Way): boolean {
  if (w.kind === WayKind.Road || w.kind === WayKind.Bridge) return (w.flags & (WayFlag.Against | WayFlag.Cycle)) !== 0;
  return w.kind === WayKind.BorderRoad && (w.flags & WayFlag.Closed) !== 0;
}

/**
 * The queue of `count` cars at the end of a lane: bumper to bumper from `QUEUE.head` metres before its end backwards.
 * A car stands only where `visible` allows it, with all its length: where another way lies on top the queue leaves
 * the room free, as cars do at a junction, and goes on behind it. No car stands further back than `QUEUE.reach`, so a
 * way that is short, or covered near its end, holds fewer cars or none.
 */
function queueOf(stretches: readonly LaneStretch[], count: number, visible: (x: number, z: number) => boolean): { x: number; z: number; heading: number; place: number }[] {
  const out: { x: number; z: number; heading: number; place: number }[] = [];
  let back: number = QUEUE.head;
  let behind = 0;
  for (let k = stretches.length - 1; k >= 0 && out.length < count; k--) {
    const st = stretches[k]!;
    const length = Math.hypot(st.bx - st.ax, st.bz - st.az);
    const ux = (st.bx - st.ax) / length;
    const uz = (st.bz - st.az) / length;
    // Not into the corner at the start of the stretch, where the car would stand across the stretch before; and not
    // onto the first metres of the way, where its other board stands.
    for (; back <= length - (k > 0 ? QUEUE.pitch / 2 : QUEUE.head) && out.length < count; back += QUEUE.pitch) {
      if (behind + back > QUEUE.reach) return out;
      const x = st.bx - ux * back;
      const z = st.bz - uz * back;
      const half = QUEUE.pitch / 2;
      if (visible(x, z) && visible(x + ux * half, z + uz * half) && visible(x - ux * half, z - uz * half)) out.push({ x, z, heading: Math.atan2(ux, uz), place: out.length });
    }
    behind += length;
    back = Math.max(QUEUE.pitch / 2, back - length);
  }
  return out;
}

/**
 * The cars of the ways. On roads and bridges a flow on the right-hand lane from the dependent city to the city that
 * is used (`wayFlow`), in groups with gaps (`flowPattern`), the more cars the more code locations cross. Not on
 * ferries and footbridges. Where another way lies on top a car is not seen; it shrinks away before and grows in after.
 * Where the traffic stands (`wayJammed`) nothing drives; a queue waits before the end of the way instead, the longer
 * the stronger the crossing. A queue is the only thing on a way that stands close behind each other, also where
 * nothing moves at all: the cars of a flow then stand far apart (`still`, `stillSpread`), a queue as it is.
 */
export function wayCars(city: CityPackage, ways: readonly Way[], boxes: BoxIndex<WayBox>): WayCar[] {
  let strongest = 0;
  for (const w of ways) if (w.kind === WayKind.Road || w.kind === WayKind.Bridge) strongest = Math.max(strongest, cityCrossingStrength(city, w.ref));
  const out: WayCar[] = [];
  ways.forEach((w, way) => {
    const crossing = w.kind === WayKind.Road || w.kind === WayKind.Bridge;
    if ((!crossing && w.kind !== WayKind.BorderRoad) || w.width < 4) return;
    const jammed = wayJammed(w);
    if (!crossing && !jammed) return;
    const strength = crossing ? cityCrossingStrength(city, w.ref) : 0;
    const cars = !crossing ? QUEUE.border : jammed ? queueLength(strength, strongest) : wayCarCount(strength, strongest);
    if (!(cars > 0)) return;
    const seed = hashText(crossing ? `way${w.from}>${w.to}` : `way${w.from}>border${w.ref}`) & 0xfffff;
    // Right-hand traffic: the right side of the direction of travel.
    const lane = rightLane(w.path, Math.min(w.width / 4, 1.9));
    const onTop = (x: number, z: number): boolean => wayAt(boxes, x, z) === way;
    if (jammed) {
      for (const q of queueOf(lane, cars, onTop)) out.push({ x: q.x, z: q.z, heading: q.heading, motion: [0, 0, 0, 0, 0, 0, 0, 0], still: 0, box: [q.x, q.z, q.x, q.z], owner: w.from, seed, queued: q.place });
      return;
    }
    for (const car of wayFlow(lane, ROAD_PITCH, ROAD_SPEED, seed, onTop, flowPattern(cars, ROAD_SLOTS, seed))) out.push({ ...car, owner: w.from, seed });
  });
  return out;
}
