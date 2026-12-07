/**
 * Landscape and abroad of one city package, put together for the renderer: the surfaces in the order they are
 * painted, the mesh of everything that stands, the fog, the trees of the forests, the cars on the ways, the names,
 * and what the pointer can meet. Pure logic, no DOM and no three.js.
 *
 * A package without `areas` and without `abroad` (an older layout, or building land before the model is there)
 * gives null: the renderer then draws the ground as it did before.
 */

import { abroadBounds, DEFAULT_SCENERY, hasAbroad, hasLandscape, Landscape, landscapeAreas, type CityPackage, type Scenery } from "@codecivitas/core";
import {
  abroadProps,
  abroadSurfaces,
  abroadTags,
  abroadTargets,
  fogBanks,
  type FogBank,
  type LandFeature,
  type LandTag,
  type LandTarget,
} from "./abroad-view.js";
import {
  Ground,
  groundSurfaces,
  mountainMesh,
  passBoxes,
  scatterForest,
  SurfaceFlag,
  SurfaceList,
  type LandSurfaces,
} from "./landscape.js";
import { MeshBuild, meshBounds, type LandMesh } from "./land-mesh.js";
import { BoxIndex, boxOf, type Box, type Interval } from "./land-rects.js";
import { rayBox, type GroundBox, type Ray } from "./math.js";
import { Collector, seeded, CarVariant, type Scatter } from "./scatter.js";
import { SCENERY_LOOKS, type BeltTrees } from "./scenery.js";
import { carHash, carLook } from "./life-motion.js";
import { CAR_COLORS } from "./town-colors.js";
import { wayBands, type WayBands } from "./way-bands.js";
import {
  cityWays,
  pieceBox,
  pieceLength,
  wayAt,
  wayBoxes,
  wayCars,
  WayFlag,
  WayKind,
  wayProps,
  WAY_PROPS,
  type FerryBoat,
  type Way,
  type WayBox,
} from "./ways.js";

export type { LandFeature } from "./abroad-view.js";

export interface LandScene {
  surfaces: LandSurfaces;
  mesh: LandMesh;
  /** What the mesh covers, for the frustum test. */
  meshBox: GroundBox;
  fog: FogBank[];
  /** Trees of the forests, and cars on roads and bridges, as instances like the life of the city. */
  forest: Scatter;
  /** What the trees of the forests are in the scenery the scene was built for: the shapes of their crowns. */
  trees: BeltTrees;
  cars: Scatter;
  tags: LandTag[];
  ways: Way[];
  /** Ground beside the land that the camera may go to: the harbour, the neighbour countries. Null without abroad. */
  reach: { minX: number; minZ: number; maxX: number; maxZ: number } | null;
  /** For picking. */
  wayIndex: BoxIndex<WayBox>;
  targets: LandTarget[];
  boats: FerryBoat[];
}

/** Trees keep this far from the edge of a way. */
const WAY_CLEARANCE = 1.3;

/** The surface a piece of a way is painted as. */
function pieceGround(kind: WayKind, wet: boolean): Ground {
  if (kind === WayKind.Ferry) return wet ? Ground.FerryLine : Ground.Road;
  if (kind === WayKind.Footbridge) return Ground.Planks;
  if (kind === WayKind.Outer) return Ground.Pass;
  return wet ? Ground.Deck : Ground.Road;
}

/**
 * The parts of a piece between the points where a side of it goes into or out of a band, each with the sides that lie
 * inside the street. One part (the whole piece) where it has no open side.
 */
export function pieceParts(box: Box, alongX: boolean, open: { low: readonly Interval[]; high: readonly Interval[] } | undefined): { s0: number; s1: number; flags: number }[] {
  const s0 = alongX ? box.x0 : box.z0;
  const s1 = alongX ? box.x1 : box.z1;
  if (!open || (open.low.length === 0 && open.high.length === 0)) return [{ s0, s1, flags: 0 }];
  const cuts = new Set<number>([s0, s1]);
  for (const [a, b] of [...open.low, ...open.high]) {
    if (a > s0 && a < s1) cuts.add(a);
    if (b > s0 && b < s1) cuts.add(b);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const inside = (list: readonly Interval[], a: number, b: number) => list.some(([u, v]) => u <= a + 1e-6 && v >= b - 1e-6);
  const out: { s0: number; s1: number; flags: number }[] = [];
  for (let k = 0; k + 1 < sorted.length; k++) {
    const a = sorted[k]!;
    const b = sorted[k + 1]!;
    const flags = (inside(open.low, a, b) ? SurfaceFlag.OpenLow : 0) | (inside(open.high, a, b) ? SurfaceFlag.OpenHigh : 0);
    const last = out[out.length - 1];
    if (last && last.flags === flags) last.s1 = b;
    else out.push({ s0: a, s1: b, flags });
  }
  return out;
}

function waySurfaces(ways: readonly Way[], bands: WayBands, list: SurfaceList): void {
  const fillsOf = new Map<number, WayBands["fills"]>();
  for (const f of bands.fills) {
    const l = fillsOf.get(f.way);
    if (l) l.push(f);
    else fillsOf.set(f.way, [f]);
  }
  ways.forEach((w, way) => {
    const narrow = w.width < 6 ? SurfaceFlag.Narrow : 0;
    w.pieces.forEach((p, piece) => {
      const alongX = p.az === p.bz;
      const forward = alongX ? p.bx >= p.ax : p.bz >= p.az;
      const flags = (w.flags & (WayFlag.Against | WayFlag.Cycle | WayFlag.Closed)) | narrow;
      const box = pieceBox(p, w.width);
      // Inside a band a piece is painted in parts: a side inside the street has no line. The markings run on.
      for (const part of pieceParts(box, alongX, bands.open[way]?.[piece])) {
        const b = alongX ? { ...box, x0: part.s0, x1: part.s1 } : { ...box, z0: part.s0, z1: part.s1 };
        const start = forward ? part.s0 - (alongX ? box.x0 : box.z0) : (alongX ? box.x1 : box.z1) - part.s1;
        list.add(pieceGround(w.kind, p.wet), b, { axis: alongX ? 0 : 1, flip: !forward, flags: flags | part.flags, a: w.from, b: w.to, param: -1, extra: [start, 0, 0, 0] });
      }
      // A ferry lands at a stage of planks at both ends of the water.
      if (w.kind === WayKind.Ferry && p.wet && pieceLength(p) >= 2 * WAY_PROPS.stage + 2) {
        const dx = Math.sign(p.bx - p.ax);
        const dz = Math.sign(p.bz - p.az);
        for (const [x, z, s] of [[p.ax, p.az, 1], [p.bx, p.bz, -1]] as const) {
          const ex = x + dx * s * WAY_PROPS.stage;
          const ez = z + dz * s * WAY_PROPS.stage;
          list.add(Ground.Planks, { x0: Math.min(x, ex) - (alongX ? 0 : 1.3), z0: Math.min(z, ez) - (alongX ? 1.3 : 0), x1: Math.max(x, ex) + (alongX ? 0 : 1.3), z1: Math.max(z, ez) + (alongX ? 1.3 : 0) }, { axis: alongX ? 0 : 1, a: w.from, b: w.to });
        }
      }
    });
    // The fills of its bands: paved, no centre line, no line on the side of the way, a line towards the other way.
    for (const f of fillsOf.get(way) ?? []) {
      const open = f.towards === "low" ? SurfaceFlag.OpenLow : SurfaceFlag.OpenHigh;
      list.add(f.wet ? Ground.Deck : Ground.Road, f.box, { axis: f.axis, flags: SurfaceFlag.Narrow | open, a: w.from, b: w.to, param: -1 });
    }
  });
}

/**
 * The cars of the roads as instances of the life layer. The colour and the variant written here are those of the
 * car that is on the stretch at the start of the clock; the shader picks them from the same hash for every car that
 * follows (`carLook`), so a car keeps its colour from one stretch to the next.
 */
function carScatter(city: CityPackage, ways: readonly Way[], index: BoxIndex<WayBox>, cellSize: number): Scatter {
  const out = new Collector();
  if (city.stage !== "full") return out.finish(city, cellSize);
  for (const car of wayCars(city, ways, index)) {
    // A car of a queue stands: no motion, and its look by its place in the queue.
    const id = car.queued ?? car.motion[7]!;
    const look = carLook(id, car.seed);
    const rank = seeded(carHash(id, car.seed))();
    const variant = look.van ? CarVariant.Van : CarVariant.Car;
    if (car.queued !== undefined) out.add(car.x, car.z, car.heading, 1, CAR_COLORS[look.color]!, variant, car.owner, rank);
    else out.add(car.x, car.z, car.heading, 1, CAR_COLORS[look.color]!, variant, car.owner, rank, { motion: car.motion, box: car.box, still: car.still });
  }
  return out.finish(city, cellSize);
}

/**
 * Everything of the landscape and of abroad for a package, or null if it carries neither. `cellSize` is the edge of
 * the cells the trees are sorted into (the tiles of the buildings, or a multiple). The scenery colours the mountains
 * and decides what the trees are; surfaces, ways and everything the pointer can meet are the same in every scenery.
 */
export function buildLandScene(city: CityPackage, cellSize = 240, scenery: Scenery = DEFAULT_SCENERY): LandScene | null {
  if (!hasLandscape(city) && !hasAbroad(city)) return null;
  const ways = cityWays(city);
  const list = new SurfaceList();
  groundSurfaces(city, list);
  abroadSurfaces(city, list);
  const bands = wayBands(ways);
  const wayIndex = wayBoxes(ways, bands);
  waySurfaces(ways, bands, list);

  const mesh = new MeshBuild();
  mountainMesh(city, mesh, scenery);
  const boats = wayProps(ways, wayIndex, mesh, bands);
  abroadProps(city, mesh);
  const built = mesh.finish();

  // No tree on a way, in the water, under the mountains or on the beach.
  const blocked = new BoxIndex<Box>([], 64);
  for (const b of wayIndex.items) blocked.add({ x0: b.x0 - WAY_CLEARANCE, z0: b.z0 - WAY_CLEARANCE, x1: b.x1 + WAY_CLEARANCE, z1: b.z1 + WAY_CLEARANCE });
  for (const a of landscapeAreas(city)) if (a.kind !== Landscape.Forest) blocked.add(boxOf(a.x, a.z, a.w, a.d));
  for (const p of passBoxes(city)) blocked.add(p);

  const reach = hasAbroad(city) ? abroadBounds(city) : null;
  return {
    surfaces: list.finish(),
    mesh: built,
    meshBox: meshBounds(built),
    fog: fogBanks(city),
    forest: scatterForest(city, (x, z) => blocked.has(x, z), cellSize, scenery),
    trees: SCENERY_LOOKS[scenery].trees,
    cars: carScatter(city, ways, wayIndex, cellSize),
    tags: abroadTags(city),
    ways,
    reach,
    wayIndex,
    targets: abroadTargets(city),
    boats,
  };
}

/** The feature a way stands for. */
export function wayFeature(way: Way): LandFeature {
  if (way.kind === WayKind.BorderRoad) return { kind: "borderRoad", index: way.ref };
  if (way.kind === WayKind.Outer) return { kind: "gate", index: way.ref };
  return { kind: "crossing", index: way.ref };
}

/**
 * What a ray meets first in the landscape and abroad: a warehouse, a border post, a city in fog, the boat of a
 * ferry, or on the ground a package lot, a crossing, a way, a country, the harbour. Null over everything else.
 * `t` is the distance along the ray, so the caller can tell whether a building stands in front.
 */
export function pickFeature(scene: LandScene, ray: Ray): { feature: LandFeature; t: number } | null {
  let found: LandFeature | null = null;
  let nearest = Infinity;
  const take = (feature: LandFeature, t: number): void => {
    if (t >= 0 && t < nearest) {
      found = feature;
      nearest = t;
    }
  };
  for (const target of scene.targets) {
    if (target.height <= 0) continue;
    take(target.feature, rayBox(ray, target.x0, 0, target.z0, target.x1, target.height, target.z1));
  }
  for (const boat of scene.boats) {
    const r = WAY_PROPS.boatLength / 2;
    take(wayFeature(scene.ways[boat.way]!), rayBox(ray, boat.x - r, 0, boat.z - r, boat.x + r, 3, boat.z + r));
  }
  if (ray.dy < -1e-9 && ray.oy > 0) {
    const t = -ray.oy / ray.dy;
    if (t < nearest) {
      const ground = groundFeature(scene, ray.ox + ray.dx * t, ray.oz + ray.dz * t);
      if (ground) take(ground, t);
    }
  }
  const feature = found as LandFeature | null;
  return feature ? { feature, t: nearest } : null;
}

/** The feature at a point on the ground: what is painted last there wins, the wide grounds (country, harbour) last. */
export function groundFeature(scene: LandScene, x: number, z: number): LandFeature | null {
  let wide: LandFeature | null = null;
  for (const target of scene.targets) {
    if (x < target.x0 || x > target.x1 || z < target.z0 || z > target.z1) continue;
    if (target.feature.kind === "package" || target.feature.kind === "gate") return target.feature;
    wide ??= target.feature;
  }
  const way = wayAt(scene.wayIndex, x, z);
  if (way >= 0) return wayFeature(scene.ways[way]!);
  return wide;
}
