import { describe, expect, it } from "vitest";
import {
  Crossing,
  CrossingFlag,
  cityCrossings,
  hasAbroad,
  Landscape,
  landscapeAreas,
  NodeKind,
  type CityPackage,
} from "@codecivitas/core";
import { MeshBuild, meshBounds } from "../src/render/land-mesh.js";
import { BoxIndex, boxOf, inBox, type Box } from "../src/render/land-rects.js";
import { buildLandScene, groundFeature, pickFeature, wayFeature } from "../src/render/land-scene.js";
import {
  BANK_WIDTH,
  FOREST_PITCH,
  forestPitch,
  frameParts,
  Ground,
  groundSurfaces,
  grownStrip,
  MOUNTAINS,
  mountainMesh,
  notAnalysedCities,
  passBoxes,
  scatterForest,
  SCRUB_WIDTH,
  SurfaceFlag,
  SurfaceList,
} from "../src/render/landscape.js";
import { motionAt, STILL_CLEAR } from "../src/render/life-motion.js";
import {
  cityWays,
  ferryBoat,
  pieceBox,
  pieceLength,
  QUEUE,
  queueLength,
  ROAD_CARS,
  ROAD_PITCH,
  ROAD_SLOTS,
  wayAt,
  wayBoxes,
  wayCarCount,
  wayCars,
  WayFlag,
  wayJammed,
  WayKind,
  wayProps,
  waterIndex,
  WAY_PROPS,
} from "../src/render/ways.js";
import { gridCity, sampleCity } from "./helpers.js";

/**
 * The hand-made city with a landscape of known coordinates: a strip of forest east of the first city (x 100..106),
 * a river in front of the second one (x 108..116), mountains in the north, the coast in the south, and four
 * crossings over the gap between the two cities (x 100..120).
 */
function handLand(): { city: CityPackage; a: number; b: number } {
  const { city, cities } = gridCity();
  const [a, b] = cities as [number, number];
  city.areas = new Float32Array([
    Landscape.Forest, a, 100, 10, 6, 90,
    Landscape.Water, b, 108, 0, 8, 110,
    Landscape.Mountains, 0, 0, 0, 220, 8,
    Landscape.Coast, 0, 0, 104, 220, 6,
  ]);
  const paths: [number, number][][] = [
    [[100, 50], [120, 50]],
    [[120, 30], [100, 30]],
    [[100, 70], [120, 70]],
    [[100, 90], [104, 90], [104, 96], [120, 96]],
  ];
  const records = [
    [Crossing.Bridge, CrossingFlag.Against, a, b, 40, 6],
    [Crossing.Bridge, 0, b, a, 4, 4],
    [Crossing.Ferry, 0, a, b, 1, 4],
    [Crossing.Footbridge, 0, a, b, 0, 2],
  ];
  const crossings: number[] = [];
  const points: number[] = [];
  records.forEach((r, k) => {
    crossings.push(...r, r[2]!, r[3]!, points.length / 2, paths[k]!.length);
    for (const p of paths[k]!) points.push(p[0], p[1]);
  });
  city.crossings = new Uint32Array(crossings);
  city.crossingPath = new Float32Array(points);
  city.crossingsComplete = true;
  return { city, a, b };
}

const S = sampleCity("S");
const sceneS = buildLandScene(S)!;

describe("ways: roads, bridges, ferries and footbridges from the crossings", () => {
  const { city, a, b } = handLand();
  const ways = cityWays(city);

  it("makes one way per crossing and paints the ferry first, bridges by strength, the footbridge last", () => {
    expect(cityCrossings(city)).toHaveLength(4);
    expect(ways.map((w) => w.kind)).toEqual([WayKind.Ferry, WayKind.Bridge, WayKind.Bridge, WayKind.Footbridge]);
    // The weak bridge (4 places in the code) lies under the strong one (40).
    expect(ways.map((w) => w.ref)).toEqual([2, 1, 0, 3]);
    expect(ways[2]).toMatchObject({ from: a, to: b, width: 6, flags: WayFlag.Against });
  });

  it("cuts a way into dry and wet pieces where it meets the water", () => {
    const strong = ways[2]!;
    expect(strong.pieces.map((p) => [p.ax, p.bx, p.wet])).toEqual([
      [100, 108, false],
      [108, 116, true],
      [116, 120, false],
    ]);
    for (const p of strong.pieces) expect(p.az).toBe(50);
    // Walked the other way the cuts are the same places.
    expect(ways[1]!.pieces.map((p) => [p.ax, p.bx, p.wet])).toEqual([
      [120, 116, false],
      [116, 108, true],
      [108, 100, false],
    ]);
    const total = strong.pieces.reduce((sum, p) => sum + pieceLength(p), 0);
    expect(total).toBe(20);
  });

  it("covers half the width to both sides, and fills the corners of a way", () => {
    const strong = ways[2]!;
    expect(pieceBox(strong.pieces[1]!, strong.width)).toEqual({ x0: 108, z0: 47, x1: 116, z1: 53 });
    const foot = ways[3]!;
    // Three segments; the middle one reaches half the width beyond both of its corners.
    const middle = foot.pieces.find((p) => p.ax === p.bx)!;
    expect(middle.capA && middle.capB).toBe(true);
    expect(pieceBox(middle, foot.width)).toEqual({ x0: 103, z0: 89, x1: 105, z1: 97 });
    const first = foot.pieces[0]!;
    expect(first.capA).toBe(false);
    expect(first.capB).toBe(true);
  });

  it("says which way lies on top at a point", () => {
    const boxes = wayBoxes(ways);
    expect(wayAt(boxes, 110, 50)).toBe(2);
    expect(wayAt(boxes, 110, 30)).toBe(1);
    expect(wayAt(boxes, 110, 70)).toBe(0);
    expect(wayAt(boxes, 110, 60)).toBe(-1);
    expect(waterIndex(city).has(110, 5)).toBe(true);
    expect(waterIndex(city).has(102, 5)).toBe(false);
  });

  it("puts a boat on the ferry, walls and lamps on the bridges, boards on the way against the flow", () => {
    const boxes = wayBoxes(ways);
    const mesh = new MeshBuild();
    const boats = wayProps(ways, boxes, mesh);
    expect(boats).toHaveLength(1);
    expect(boats[0]).toMatchObject({ way: 0, z: 70, dx: 1, dz: 0 });
    // On the water of its route.
    expect(boats[0]!.x).toBeGreaterThan(108);
    expect(boats[0]!.x).toBeLessThan(116);
    expect(ferryBoat(ways, 0, boxes)).toEqual(boats[0]);
    expect(ferryBoat(ways, 2, boxes)).not.toBeNull();
    const built = mesh.finish();
    expect(built.index.length).toBeGreaterThan(0);
    expect(built.position.length / 3).toBe(built.color.length / 3);
    expect(built.position.length / 3).toBe(built.look.length / 4);
    const box = meshBounds(built);
    // Nothing stands outside the gap the ways cross, and nothing is higher than a lamp or a board.
    expect(box.minX).toBeGreaterThanOrEqual(96);
    expect(box.maxX).toBeLessThanOrEqual(124);
    expect(box.height).toBeLessThanOrEqual(Math.max(WAY_PROPS.boardHeight + WAY_PROPS.boardSize, WAY_PROPS.lampHeight + WAY_PROPS.lampHead) + 0.01);
    // The same package gives the same mesh: nothing is rolled anew.
    const again = new MeshBuild();
    wayProps(ways, boxes, again);
    expect(Array.from(again.finish().position)).toEqual(Array.from(built.position));
    // Without the way against the flow there is less to draw: its boards are gone.
    const plain = new MeshBuild();
    wayProps(ways.map((w) => ({ ...w, flags: 0 })), boxes, plain);
    expect(plain.finish().index.length).toBeLessThan(built.index.length);
  });

  it("lets cars drive on roads and bridges only, on the right-hand lane, towards the city that is used", () => {
    expect(wayCarCount(0, 40)).toBe(0);
    expect(wayCarCount(40, 40)).toBe(ROAD_CARS[1]);
    expect(wayCarCount(1, 400)).toBeGreaterThanOrEqual(ROAD_CARS[0]);
    expect(wayCarCount(1, 400)).toBeLessThan(ROAD_CARS[1]);
    for (let l = 2; l <= 40; l++) expect(wayCarCount(l, 40)).toBeGreaterThanOrEqual(wayCarCount(l - 1, 40));
    // Traffic, no conveyor belt: even the strongest way leaves three places in four empty.
    expect(ROAD_CARS[1]).toBeLessThanOrEqual(ROAD_SLOTS / 4);
    const boxes = wayBoxes(ways);
    const cars = wayCars(city, ways, boxes);
    expect(cars.length).toBeGreaterThan(0);
    // Wherever the clock stands, every car that is seen is on a road or a bridge, and follows the dependent city.
    let seen = 0;
    for (const t of [0, 3.3, 17, 61.5]) {
      for (const car of cars) {
        const s = motionAt(car.x, car.z, car.heading, car.motion, t);
        if (s.scale < 1) continue;
        seen++;
        const way = wayAt(boxes, s.x, s.z);
        expect(way).toBeGreaterThanOrEqual(0);
        expect([WayKind.Road, WayKind.Bridge]).toContain(ways[way]!.kind);
        expect(car.owner).toBe(ways[way]!.from);
      }
    }
    expect(seen).toBeGreaterThan(0);
    // The strong bridge runs east (from a to b): its cars face +x and keep to the southern lane.
    const east = cars.filter((c) => Math.abs(c.z - 50) < 3);
    expect(east.length).toBeGreaterThan(0);
    for (const car of east) {
      expect(car.heading).toBeCloseTo(Math.PI / 2);
      expect(car.z).toBeGreaterThan(50);
    }
    expect(wayCars(city, ways, boxes)).toEqual(cars);
  });

  it("lets the traffic stand where a way runs against the flow: a queue before its end, and nothing drives", () => {
    const boxes = wayBoxes(ways);
    const cars = wayCars(city, ways, boxes);
    expect(ways.map(wayJammed)).toEqual([false, false, true, false]);
    // A queue is a few cars at least, so it reads as one, and longer on a stronger crossing.
    expect(queueLength(0, 40)).toBe(0);
    expect(queueLength(1, 4000)).toBe(QUEUE.min);
    expect(queueLength(40, 40)).toBe(QUEUE.max);
    for (let l = 2; l <= 40; l++) expect(queueLength(l, 40)).toBeGreaterThanOrEqual(queueLength(l - 1, 40));
    // The strong bridge runs against the flow, from x 100 to x 120 at z 50: its cars stand, the first before its end,
    // the next behind it, all on the right-hand lane and looking where they would go.
    const strong = cars.filter((c) => c.owner === a && Math.abs(c.z - 50) < 3);
    expect(strong.length).toBe(2);
    strong.forEach((c, k) => {
      expect(c.queued).toBe(k);
      expect(c.motion.every((v) => v === 0)).toBe(true);
      expect(c.x).toBeCloseTo(120 - QUEUE.head - k * QUEUE.pitch, 6);
      expect(c.heading).toBeCloseTo(Math.PI / 2);
      expect(wayAt(boxes, c.x, c.z)).toBe(2);
    });
    // The weak bridge is in order: its cars drive, none is queued.
    const weak = cars.filter((c) => c.owner === b);
    expect(weak.length).toBeGreaterThan(0);
    for (const c of weak) expect(c.queued).toBeUndefined();
    // The same bridge without the flag carries driving cars again.
    const free = wayCars(city, ways.map((w) => ({ ...w, flags: 0 })), boxes);
    expect(free.some((c) => c.owner === a && c.queued === undefined)).toBe(true);
    expect(free.every((c) => c.queued === undefined)).toBe(true);
  });

  it("gives the roads of the sample city traffic in groups: no two cars closer than a place, long gaps between", () => {
    const boxes = wayBoxes(sceneS.ways);
    const cars = wayCars(S, sceneS.ways, boxes);
    expect(cars.length).toBeGreaterThan(0);
    // A queue is at most `QUEUE.max` cars long, on a way where the traffic stands, and such a way has no car that drives.
    const queued = new Map<number, number>();
    for (const c of cars) {
      const way = wayAt(boxes, c.x, c.z);
      if (c.queued === undefined) continue;
      expect(wayJammed(sceneS.ways[way]!)).toBe(true);
      queued.set(way, (queued.get(way) ?? 0) + 1);
    }
    for (const n of queued.values()) expect(n).toBeLessThanOrEqual(QUEUE.max);
    for (const t of [0, 9.5, 44]) {
      // What is seen of every way at this clock, along the way.
      const seen = new Map<number, { x: number; z: number }[]>();
      for (const c of cars) {
        if (c.queued !== undefined) continue;
        const s = motionAt(c.x, c.z, c.heading, c.motion, t);
        if (s.scale < 1) continue;
        const way = wayAt(boxes, s.x, s.z);
        expect(wayJammed(sceneS.ways[way]!)).toBe(false);
        seen.set(way, [...(seen.get(way) ?? []), { x: s.x, z: s.z }]);
      }
      for (const list of seen.values()) {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          // Two cars of one way are never closer than a place of its traffic (round a corner: its chord).
          expect(Math.hypot(list[i]!.x - list[j]!.x, list[i]!.z - list[j]!.z)).toBeGreaterThan(ROAD_PITCH * 0.7);
        }
      }
    }
  });

  it("leaves the queue the only cars that stand close where nothing moves: the cars of a flow stand far apart", () => {
    const boxes = wayBoxes(sceneS.ways);
    const cars = wayCars(S, sceneS.ways, boxes);
    // A queue is as it was: it does not drive, so there is nothing to spread, and its cars are bumper to bumper.
    const queues = new Map<number, { x: number; z: number }[]>();
    for (const c of cars) {
      if (c.queued === undefined) continue;
      expect(c.still).toBe(0);
      expect(c.motion.every((v) => v === 0)).toBe(true);
      expect(motionAt(c.x, c.z, c.heading, c.motion, 44, c.still)).toMatchObject({ x: c.x, z: c.z, scale: 1 });
      const way = wayAt(boxes, c.x, c.z);
      queues.set(way, [...(queues.get(way) ?? []), { x: c.x, z: c.z }]);
    }
    expect(queues.size).toBeGreaterThan(0);
    for (const list of queues.values()) {
      if (list.length < 2) continue;
      const nearest = Math.min(...list.slice(1).map((p, k) => Math.hypot(p.x - list[k]!.x, p.z - list[k]!.z)));
      expect(nearest).toBeLessThan(QUEUE.pitch + 0.01);
    }
    let driven = 0;
    let stood = 0;
    let close = 0;
    for (const t of [0, 9.5, 44, 311.7]) {
      const seen = new Map<number, { x: number; z: number }[]>();
      for (const c of cars) {
        if (c.queued !== undefined) continue;
        const moving = motionAt(c.x, c.z, c.heading, c.motion, t);
        if (moving.scale >= 1) driven++;
        const s = motionAt(c.x, c.z, c.heading, c.motion, t, c.still);
        // Standing, a car is there or not.
        expect([0, 1]).toContain(s.scale);
        if (s.scale < 1) continue;
        stood++;
        const way = wayAt(boxes, s.x, s.z);
        expect(wayJammed(sceneS.ways[way]!)).toBe(false);
        const list = seen.get(way) ?? [];
        // At a joint two stretches may both show a car, at the same point.
        if (!list.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 1e-3)) list.push({ x: s.x, z: s.z });
        seen.set(way, list);
      }
      for (const list of seen.values()) {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          // Three places of the traffic apart along the way; round a corner its chord.
          const d = Math.hypot(list[i]!.x - list[j]!.x, list[i]!.z - list[j]!.z);
          expect(d).toBeGreaterThan((STILL_CLEAR * ROAD_PITCH) / Math.SQRT2 - 3);
          if (d < 2 * ROAD_PITCH) close++;
        }
      }
    }
    expect(close).toBe(0);
    // As many cars as drive, by and large: the traffic of a way still shows how strong its crossing is.
    expect(stood).toBeGreaterThan(driven * 0.8);
    expect(stood).toBeLessThan(driven * 1.2);
    // And the scene hands the places on to the renderer, one per car; a queue car stands at 0.
    expect(sceneS.cars.still).toBeDefined();
    expect(sceneS.cars.still!.length).toBe(sceneS.cars.count);
    expect(Array.from(sceneS.cars.still!).filter((v) => v !== 0).length).toBeGreaterThan(sceneS.cars.count / 2);
  });

  it("draws a crossing on to its city behind the border of a region, in the sample city", () => {
    const sample = sceneS.ways;
    const crossings = cityCrossings(S);
    expect(sample.filter((w) => w.kind <= WayKind.Footbridge)).toHaveLength(crossings.length);
    expect(sample.filter((w) => w.kind === WayKind.BorderRoad)).toHaveLength(S.abroad!.roads.length);
    let longer = 0;
    for (const w of sample) {
      for (const p of w.pieces) {
        expect(p.ax === p.bx || p.az === p.bz).toBe(true);
        expect(pieceLength(p)).toBeGreaterThan(0);
      }
      if (w.kind > WayKind.Footbridge) continue;
      const c = crossings[w.ref]!;
      const length = (path: readonly [number, number][]) => path.slice(1).reduce((sum, p, k) => sum + Math.abs(p[0] - path[k]![0]) + Math.abs(p[1] - path[k]![1]), 0);
      expect(length(w.path)).toBeGreaterThanOrEqual(length(c.path) - 1e-6);
      if (length(w.path) > length(c.path) + 0.5) longer++;
      // The pieces follow the path without a gap.
      expect(w.pieces.reduce((sum, p) => sum + pieceLength(p), 0)).toBeCloseTo(length(w.path), 3);
    }
    expect(longer).toBeGreaterThan(0);
    // Ferries lie at the bottom, footbridges on top.
    const kinds = sample.map((w) => w.kind);
    expect(kinds.lastIndexOf(WayKind.Ferry)).toBeLessThan(kinds.indexOf(WayKind.Bridge));
    expect(kinds.indexOf(WayKind.Footbridge)).toBeGreaterThan(kinds.lastIndexOf(WayKind.Bridge));
  });
});

describe("ground of the landscape", () => {
  const { city, a, b } = handLand();

  it("grows a strip away from the lot it surrounds", () => {
    const lot = boxOf(120, 10, 90, 90);
    // West of the lot: grows west only; the lot side stays where the layout put it.
    expect(grownStrip({ x: 108, z: 10, w: 12, d: 90 }, lot, 2)).toEqual({ x0: 106, z0: 10, x1: 120, z1: 100 });
    expect(grownStrip({ x: 210, z: 10, w: 12, d: 90 }, lot, 2)).toEqual({ x0: 210, z0: 10, x1: 224, z1: 100 });
    // North and south run over the full width of the belt: they grow to three sides.
    expect(grownStrip({ x: 108, z: 0, w: 114, d: 10 }, lot, 2)).toEqual({ x0: 106, z0: -2, x1: 224, z1: 10 });
    expect(grownStrip({ x: 108, z: 100, w: 114, d: 10 }, lot, 2)).toEqual({ x0: 106, z0: 100, x1: 224, z1: 112 });
  });

  it("paints the rim of a belt as a frame: the grown strip without the belt, nothing twice", () => {
    const outer = { x0: 106, z0: -2, x1: 224, z1: 10 };
    const inner = boxOf(108, 0, 114, 10);
    const parts = frameParts(outer, inner);
    const area = (b: Box) => (b.x1 - b.x0) * (b.z1 - b.z0);
    expect(parts.reduce((s, p) => s + area(p), 0)).toBeCloseTo(area(outer) - area(inner));
    for (const p of parts) expect(p.x1 <= inner.x0 || p.x0 >= inner.x1 || p.z1 <= inner.z0 || p.z0 >= inner.z1).toBe(true);
    expect(frameParts(inner, inner)).toEqual([]);
    // In S every rim keeps off its own belt, and rim and belt cover the grown strip.
    const S = sampleCity("S");
    const list = new SurfaceList();
    groundSurfaces(S, list);
    const s = list.finish();
    let rim = 0;
    for (let k = 0; k < s.count; k++) if (s.meta[k * 4] === Ground.Scrub || s.meta[k * 4] === Ground.Bank) rim += s.rect[k * 4 + 2]! * s.rect[k * 4 + 3]!;
    let grown = 0;
    for (const a of landscapeAreas(S)) {
      if (a.kind !== Landscape.Forest && a.kind !== Landscape.Water) continue;
      const lot = boxOf(S.lot[a.node * 4]!, S.lot[a.node * 4 + 1]!, S.lot[a.node * 4 + 2]!, S.lot[a.node * 4 + 3]!);
      grown += area(grownStrip(a, lot, a.kind === Landscape.Forest ? SCRUB_WIDTH : BANK_WIDTH)) - a.w * a.d;
    }
    expect(rim).toBeCloseTo(grown, 0);
  });

  it("paints edge before fill, forest before water, the sea first and the beach last", () => {
    const list = new SurfaceList();
    groundSurfaces(city, list);
    const s = list.finish();
    const kinds = Array.from({ length: s.count }, (_, k) => s.meta[k * 4]!);
    expect(kinds).toEqual([Ground.Sea, Ground.Beach, Ground.Beach, Ground.Scrub, Ground.Forest, Ground.Bank, Ground.Water, Ground.Rock, Ground.Beach]);
    const rect = (k: number) => Array.from(s.rect.subarray(k * 4, k * 4 + 4));
    // The scrub reaches beyond the forest, away from the city; the bank beyond the water. Only the rim is painted, not
    // the whole grown strip under the belt (fewer pixels, the same image).
    expect(rect(4)).toEqual([100, 10, 6, 90]);
    expect(rect(3)[0]).toBe(106);
    expect(rect(3)[2]).toBeCloseTo(SCRUB_WIDTH);
    expect(rect(6)).toEqual([108, 0, 8, 110]);
    expect(rect(5)[0]).toBeCloseTo(108 - BANK_WIDTH);
    expect(rect(5)[2]).toBeCloseTo(BANK_WIDTH);
    // A belt follows the state of the node it surrounds, and knows its lot (for the shore inside).
    expect(s.ownerA[4]).toBe(a);
    expect(s.ownerA[6]).toBe(b);
    expect(Array.from(s.extra.subarray(6 * 4, 6 * 4 + 4))).toEqual([120, 10, 90, 90]);
    // The sea starts where the coast ends and runs far out.
    expect(rect(0)[1]).toBe(110);
    expect(rect(0)[3]).toBeGreaterThan(1000);
    // A surface without area is not kept.
    const empty = new SurfaceList();
    empty.add(Ground.Road, { x0: 0, z0: 0, x1: 0, z1: 5 });
    expect(empty.count).toBe(0);
    empty.add(Ground.Pass, { x0: 0, z0: 0, x1: 8, z1: 5 }, { axis: 1, flip: true, flags: SurfaceFlag.Closed, param: 3 });
    expect(Array.from(empty.finish().meta)).toEqual([Ground.Pass, 3, SurfaceFlag.Closed, 3]);
  });

  it("draws nothing for a package without landscape", () => {
    const plain = gridCity().city;
    const list = new SurfaceList();
    groundSurfaces(plain, list);
    expect(list.count).toBe(0);
    expect(buildLandScene(plain)).toBeNull();
    expect(cityWays(plain)).toEqual([]);
  });
});

describe("forest", () => {
  const forests = landscapeAreas(S).filter((a) => a.kind === Landscape.Forest);

  it("stands on a lattice fixed in the world: the same trees every time, and the same tree where forests overlap", () => {
    const one = scatterForest(S, () => false);
    const two = scatterForest(S, () => false);
    expect(one.count).toBeGreaterThan(1000);
    expect(Array.from(two.place)).toEqual(Array.from(one.place));
    expect(Array.from(two.look)).toEqual(Array.from(one.look));
    // No two trees share a knot: none closer than a small share of the pitch.
    const seen = new Set<string>();
    for (let k = 0; k < one.count; k++) seen.add(`${Math.floor(one.place[k * 4]! / FOREST_PITCH)}:${Math.floor(one.place[k * 4 + 1]! / FOREST_PITCH)}`);
    expect(seen.size).toBe(one.count);
  });

  it("keeps every tree inside a forest, low, and away from what is blocked", () => {
    const index = new BoxIndex<Box>(forests.map((a) => boxOf(a.x, a.z, a.w, a.d)));
    const all = scatterForest(S, () => false);
    for (let k = 0; k < all.count; k++) {
      expect(index.has(all.place[k * 4]!, all.place[k * 4 + 1]!)).toBe(true);
      const size = all.place[k * 4 + 3]!;
      expect(size).toBeGreaterThanOrEqual(0.5199);
      expect(size).toBeLessThanOrEqual(0.7801);
      expect(S.kind[all.owner[k]!]).toBe(NodeKind.City);
    }
    const half = scatterForest(S, (x) => x < 700);
    expect(half.count).toBeLessThan(all.count);
    for (let k = 0; k < half.count; k++) expect(half.place[k * 4]!).toBeGreaterThanOrEqual(700);
    // In the scene no tree stands on a way or in the water.
    const water = waterIndex(S);
    const f = sceneS.forest;
    expect(f.count).toBeGreaterThan(1000);
    expect(f.count).toBeLessThan(all.count);
    for (let k = 0; k < f.count; k++) {
      expect(water.has(f.place[k * 4]!, f.place[k * 4 + 1]!)).toBe(false);
      expect(wayAt(sceneS.wayIndex, f.place[k * 4]!, f.place[k * 4 + 1]!)).toBe(-1);
    }
  });

  it("thins the lattice for a very large forest and plants nothing on building land", () => {
    expect(forestPitch(S)).toBe(FOREST_PITCH);
    const huge = { ...S, areas: new Float32Array([Landscape.Forest, 1, 0, 0, 4000, 4000]) };
    expect(forestPitch(huge)).toBeGreaterThan(FOREST_PITCH);
    expect(forestPitch(huge)).toBeLessThanOrEqual(9);
    expect(scatterForest({ ...S, stage: "site" }, () => false).count).toBe(0);
  });
});

describe("mountains", () => {
  it("stand inside their strips, leave the passes free and never exceed the share of the width", () => {
    const strips = landscapeAreas(S).filter((a) => a.kind === Landscape.Mountains);
    expect(strips).toHaveLength(3);
    const mesh = new MeshBuild();
    mountainMesh(S, mesh);
    const built = mesh.finish();
    expect(built.index.length).toBeGreaterThan(300);
    const width = Math.min(...strips.map((a) => Math.min(a.w, a.d)));
    const box = meshBounds(built);
    expect(box.height).toBeLessThanOrEqual(width * MOUNTAINS.high + 1e-3);
    expect(box.height).toBeGreaterThan(width * MOUNTAINS.low);
    const land = boxOf(S.lot[0]!, S.lot[1]!, S.lot[2]!, S.lot[3]!);
    // At the ends of a chain a foot may stand a fifth of a step beyond the strip, on the ground.
    const slack = width * MOUNTAINS.step * 0.2 + 1e-3;
    expect(box.minX).toBeGreaterThanOrEqual(land.x0 - slack);
    expect(box.maxX).toBeLessThanOrEqual(land.x1 + slack);
    expect(box.minZ).toBeGreaterThanOrEqual(land.z0 - slack);
    // No rock above the ground inside a pass.
    const passes = passBoxes(S);
    expect(passes.length).toBe(S.abroad!.gates.length);
    for (let v = 0; v < built.position.length; v += 3) {
      if (built.position[v + 1]! < 0.05) continue;
      for (const p of passes) expect(inBox({ x0: p.x0 + 0.01, z0: p.z0 + 0.01, x1: p.x1 - 0.01, z1: p.z1 - 0.01 }, built.position[v]!, built.position[v + 2]!)).toBe(false);
    }
    const again = new MeshBuild();
    mountainMesh(S, again);
    expect(Array.from(again.finish().position)).toEqual(Array.from(built.position));
  });

  it("are left out without mountains in the package", () => {
    const mesh = new MeshBuild();
    mountainMesh(gridCity().city, mesh);
    expect(mesh.finish().index.length).toBe(0);
  });
});

describe("the scene of landscape and abroad", () => {
  it("holds surfaces, solids, fog, trees, cars and names for the sample city", () => {
    expect(hasAbroad(S)).toBe(true);
    expect(sceneS.surfaces.count).toBeGreaterThan(500);
    expect(sceneS.mesh.index.length % 3).toBe(0);
    expect(sceneS.cars.count).toBeGreaterThan(0);
    expect(sceneS.tags.length).toBe(S.abroad!.countries.length + S.abroad!.gates.length);
    expect(sceneS.fog.length).toBeGreaterThanOrEqual(S.abroad!.countries.length + notAnalysedCities(S).length);
    // The camera may go where the harbour and the countries lie.
    const land = boxOf(S.lot[0]!, S.lot[1]!, S.lot[2]!, S.lot[3]!);
    expect(sceneS.reach!.maxZ).toBeGreaterThan(land.z1);
    expect(sceneS.reach!.minX).toBeLessThan(land.x0);
    // Built twice, the scene is the same.
    const again = buildLandScene(S)!;
    expect(Array.from(again.surfaces.rect)).toEqual(Array.from(sceneS.surfaces.rect));
    expect(Array.from(again.mesh.position)).toEqual(Array.from(sceneS.mesh.position));
  });

  it("finds what the pointer meets: a warehouse before the harbour, a way on the ground, nothing on a meadow", () => {
    const a = S.abroad!;
    const p = a.packages[0]!;
    const down = (x: number, z: number, from = 200) => pickFeature(sceneS, { ox: x, oy: from, oz: z, dx: 0, dy: -1, dz: 0 });
    const hit = down(p.x + p.w / 2, p.z + p.d / 2)!;
    expect(hit.feature).toEqual({ kind: "package", index: 0 });
    // The roof is met before the ground.
    expect(hit.t).toBeLessThan(200);
    // Between the lots: the quay is the harbour.
    expect(groundFeature(sceneS, a.harbour!.x + 0.5, a.harbour!.z + 0.5)).toEqual({ kind: "harbour" });
    const gate = a.gates.findIndex((g) => g.closed);
    const pass = a.gates[gate]!.pass;
    expect(down(pass.x + pass.w / 2, pass.z + pass.d / 2)!.feature).toEqual({ kind: "gate", index: gate });
    // A bridge, in the middle of one of its pieces over water.
    const way = sceneS.ways.findIndex((w) => w.kind === WayKind.Bridge && w.pieces.some((q) => q.wet && pieceLength(q) > 6));
    const piece = sceneS.ways[way]!.pieces.find((q) => q.wet && pieceLength(q) > 6)!;
    const mx = (piece.ax + piece.bx) / 2;
    const mz = (piece.az + piece.bz) / 2;
    const top = wayAt(sceneS.wayIndex, mx, mz);
    expect(down(mx, mz)!.feature).toEqual(wayFeature(sceneS.ways[top]!));
    expect(wayFeature(sceneS.ways[top]!).kind).toBe("crossing");
    // Far out on the meadow there is nothing, and a ray that looks up meets nothing either.
    expect(down(-5000, -5000)).toBeNull();
    expect(pickFeature(sceneS, { ox: p.x, oy: 50, oz: p.z + 300, dx: 0, dy: 1, dz: 0 })).toBeNull();
    // From the side the nearer warehouse wins.
    const level = pickFeature(sceneS, { ox: p.x + p.w / 2, oy: 1.5, oz: p.z - 30, dx: 0, dy: 0, dz: 1 })!;
    expect(level.feature).toEqual({ kind: "package", index: 0 });
    expect(level.t).toBeGreaterThan(29);
    expect(level.t).toBeLessThan(40);
  });
});
