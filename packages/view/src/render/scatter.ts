/**
 * Life in the city: where trees, people and cars are, and how they move. Pure placement on typed arrays,
 * no GPU; the paths themselves are in `life-motion.ts`.
 *
 * Everything here has a meaning or keeps quiet:
 * - **People** are in front of buildings that other code uses: the more types depend on a type (fan-in), the more
 *   people at its door. An unused building is still. Some of them stand at the door, the others walk to and fro
 *   along the front, each on a lane of its own, so nobody walks through anybody.
 * - **Cars** drive round the ring road of a city: the stronger a main connection with another city
 *   (`CityPackage.links`), the more cars, half of them in each of the two cities. They start on the side that faces
 *   the other city. All cars of a ring drive at one speed, so none ever catches up with another. A car that drives
 *   arrives somewhere: on the car park of a city stands one car for every project that depends on it
 *   (`car-parks.ts`). Those stand still. Where nothing moves at all (`lifeStands`) the cars of a ring leave their
 *   groups and stand evenly round it (`Scatter.still`), so no group reads as a queue.
 * - **Trees** stand on free building land (parks and meadows, `greens.ts`) and along the ring road of every city.
 *   They mean nothing beyond "this is green". In a park they follow its kind (`park-layout.ts`): a row along the
 *   border, groups in the city park, trees in planters on a fountain square, one large tree on a narrow meadow.
 *
 * Places and paths follow from the IDs of the nodes and from the layout, never from a clock or a random source, so
 * the same city looks the same at the same clock of the life layer.
 *
 * Instances are sorted into the cells of a square grid and, inside a cell, by a rank. A renderer can therefore
 * draw a cell as one range, and a thinned-out cell as the start of that range. The box of a cell holds the whole
 * path of each of its instances.
 */

import { DEFAULT_SCENERY, Flag, NodeKind, type CityPackage, type Scenery } from "@codecivitas/core";
import { doorsAt, formOf, frontAnnexes } from "./building-shape.js";
import { carParkBays, type CarParkSite } from "./car-parks.js";
import { DecorKind, type Greens } from "./greens.js";
import { BoxIndex, type Box } from "./land-rects.js";
import {
  loopLength,
  loopMotion,
  loopPoint,
  MOTION_FLOATS,
  STILL_CLEAR,
  stillSpread,
  walkMotion,
} from "./life-motion.js";
import { ParkStyle } from "./park-kinds.js";
import { furnitureSeed, parkFrame, parkFurniture, parkTrees, toWorld } from "./park-layout.js";
import { SCENERY_LOOKS } from "./scenery.js";
import { CAR_COLORS, PEOPLE_COLORS, TREE_COLORS, type Rgb } from "./town-colors.js";

export interface Scatter {
  count: number;
  /** 4 floats per instance: x, z, heading in radians (0 looks south, towards +z; π/2 east), size factor. */
  place: Float32Array;
  /** 4 bytes per instance: red, green, blue, variant. */
  look: Uint8Array;
  /** `MOTION_FLOATS` floats per instance: how it moves (`life-motion.ts`); all 0 for what stands still. */
  motion: Float32Array;
  /**
   * One float per instance: the metres a car stands further along its path while nothing moves (`stillSpread` in
   * `life-motion.ts`). Absent where no instance has such a place.
   */
  still?: Float32Array;
  /** Node whose state the instance follows (a building, a district, a city). */
  owner: Uint32Array;
  /** Instances of cell c are [cellStart[c], cellStart[c + 1]). */
  cellStart: Uint32Array;
  /** 4 floats per cell: min x, min z, max x, max z over its instances and their paths. */
  cellBox: Float32Array;
  /** Per cell: 1 if one of its instances moves. */
  cellMoves: Uint8Array;
}

/** Tree variants: round crown, pointed crown. */
export const TreeVariant = { Round: 0, Pointed: 1 } as const;
/** Car variants: car, van. */
export const CarVariant = { Car: 0, Van: 1 } as const;

/** Most people in front of one building. */
export const PEOPLE_MAX = 16;
/** Most cars on the ring roads for one main connection. */
export const CARS_MAX = 3;

/**
 * People in front of a building that `fanIn` other types depend on. Grows with the logarithm, so a type used by
 * 280 others is crowded but not buried; a type used by one other has one person, an unused one nobody.
 */
export function peopleFor(fanIn: number): number {
  if (!(fanIn > 0)) return 0;
  return Math.min(PEOPLE_MAX, Math.max(1, Math.round(1.8 * Math.log2(1 + fanIn) - 0.6)));
}

/**
 * Cars on the ring roads for a main connection with `weight` places in the code, where the strongest one has
 * `strongest`: one on the ring of either city, and a second one in the dependent city from a quarter of the strongest
 * on. Few, as in a town: how many projects depend on a city is counted on its car park, not on its ring.
 */
export function carsFor(weight: number, strongest: number): number {
  if (!(weight > 0) || !(strongest > 0)) return 0;
  return Math.min(CARS_MAX, 2 + Math.round((CARS_MAX - 2) * Math.sqrt(Math.min(1, weight / strongest))));
}

/** FNV-1a over a text: the seed for everything that is placed "by ID". */
export function hashText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small deterministic generator (mulberry32): numbers in [0, 1). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function idOf(city: CityPackage, node: number): string {
  return city.strings[city.idRef[node]!] ?? String(node);
}

// --- collecting and sorting into cells ------------------------------------------------------------------------

/** How an instance moves: its `MOTION_FLOATS` numbers, and the box its path stays in (min x, min z, max x, max z). */
export interface Moving {
  motion: ArrayLike<number>;
  box: readonly [number, number, number, number];
  /** Metres it stands further along its path while nothing moves (`Scatter.still`). May be set until `finish`. */
  still?: number;
}

/** Gathers instances and sorts them into cells (`Scatter`). Also used for the trees of the forests (`landscape.ts`). */
export class Collector {
  readonly place: number[] = [];
  readonly look: number[] = [];
  readonly owner: number[] = [];
  readonly rank: number[] = [];
  /** Index into `moving` per instance, -1 for one that stands still. */
  private readonly moves: number[] = [];
  private readonly moving: Moving[] = [];

  add(x: number, z: number, heading: number, size: number, color: Rgb, variant: number, owner: number, rank: number, moving?: Moving): void {
    this.place.push(x, z, heading, size);
    this.look.push(color[0], color[1], color[2], variant);
    this.owner.push(owner);
    this.rank.push(rank);
    this.moves.push(moving ? this.moving.push(moving) - 1 : -1);
  }

  finish(city: CityPackage, cellSize: number): Scatter {
    const n = this.owner.length;
    const x0 = city.lot[0] ?? 0;
    const z0 = city.lot[1] ?? 0;
    const size = Math.max(1, cellSize);
    const nx = Math.max(1, Math.ceil(Math.max(1, city.lot[2] ?? 1) / size));
    const nz = Math.max(1, Math.ceil(Math.max(1, city.lot[3] ?? 1) / size));
    const cell = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const cx = Math.min(nx - 1, Math.max(0, Math.floor((this.place[i * 4]! - x0) / size)));
      const cz = Math.min(nz - 1, Math.max(0, Math.floor((this.place[i * 4 + 1]! - z0) / size)));
      cell[i] = cz * nx + cx;
    }
    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((a, b) => cell[a]! - cell[b]! || this.rank[a]! - this.rank[b]! || a - b);

    const out: Scatter = {
      count: n,
      place: new Float32Array(n * 4),
      look: new Uint8Array(n * 4),
      motion: new Float32Array(n * MOTION_FLOATS),
      owner: new Uint32Array(n),
      cellStart: new Uint32Array(1),
      cellBox: new Float32Array(0),
      cellMoves: new Uint8Array(0),
    };
    if (this.moving.some((m) => (m.still ?? 0) !== 0)) out.still = new Float32Array(n);
    const starts: number[] = [];
    const boxes: number[] = [];
    const moves: number[] = [];
    for (let j = 0; j < n; j++) {
      const i = order[j]!;
      for (let k = 0; k < 4; k++) {
        out.place[j * 4 + k] = this.place[i * 4 + k]!;
        out.look[j * 4 + k] = this.look[i * 4 + k]!;
      }
      out.owner[j] = this.owner[i]!;
      if (j === 0 || cell[order[j - 1]!] !== cell[i]) {
        starts.push(j);
        boxes.push(Infinity, Infinity, -Infinity, -Infinity);
        moves.push(0);
      }
      const b = boxes.length - 4;
      const x = this.place[i * 4]!;
      const z = this.place[i * 4 + 1]!;
      const m = this.moves[i]!;
      const moving = m >= 0 ? this.moving[m]! : null;
      const [ax, az, bx, bz] = moving ? [Math.min(x, moving.box[0]), Math.min(z, moving.box[1]), Math.max(x, moving.box[2]), Math.max(z, moving.box[3])] : [x, z, x, z];
      if (ax < boxes[b]!) boxes[b] = ax;
      if (az < boxes[b + 1]!) boxes[b + 1] = az;
      if (bx > boxes[b + 2]!) boxes[b + 2] = bx;
      if (bz > boxes[b + 3]!) boxes[b + 3] = bz;
      if (moving) {
        for (let k = 0; k < MOTION_FLOATS; k++) out.motion[j * MOTION_FLOATS + k] = moving.motion[k] ?? 0;
        if (out.still) out.still[j] = moving.still ?? 0;
        moves[moves.length - 1] = 1;
      }
    }
    starts.push(n);
    out.cellStart = new Uint32Array(starts);
    out.cellBox = new Float32Array(boxes);
    out.cellMoves = new Uint8Array(moves);
    return out;
  }
}

// --- trees -----------------------------------------------------------------------------------------------------

/** Distance of the trees of a park from its border, and between two of them along it. */
const PARK_INSET = 1.3;
const PARK_STEP = 8.5;
/** One more tree inside a park per this many square metres; meadows are sparser. */
const PARK_AREA_PER_TREE = 220;
const MEADOW_AREA_PER_TREE = 340;
/** Trees along the ring road of a city: distance from the border of the city, and between two trees. */
export const AVENUE_INSET = 1.3;
const AVENUE_STEP = 11;

/**
 * Trees on free building land and along the ring roads. `cellSize` is the edge of a grid cell in metres. The scenery
 * colours their crowns (`SceneryLook.cityTrees`); every tree stands where it stands in the default scenery.
 */
export function scatterTrees(city: CityPackage, greens: Greens, cellSize = 120, scenery: Scenery = DEFAULT_SCENERY): Scatter {
  const out = new Collector();
  if (city.stage !== "full") return out.finish(city, cellSize);
  const crowns = SCENERY_LOOKS[scenery].cityTrees ?? TREE_COLORS;
  const tree = (x: number, z: number, owner: number, rnd: () => number) => {
    const variant = rnd() < 0.28 ? TreeVariant.Pointed : TreeVariant.Round;
    out.add(x, z, rnd() * Math.PI * 2, 0.62 + rnd() * 0.4, crowns[Math.floor(rnd() * crowns.length)]!, variant, owner, rnd());
  };

  const perOwner = new Map<number, number>();
  for (let r = 0; r < greens.count; r++) {
    const kind = greens.kind[r];
    if (kind !== DecorKind.Park && kind !== DecorKind.Meadow) continue;
    const owner = greens.owner[r]!;
    const nth = perOwner.get(owner) ?? 0;
    perOwner.set(owner, nth + 1);
    const rnd = seeded(hashText(`${idOf(city, owner)}#green${nth}`));
    const x = greens.rect[r * 4]!;
    const z = greens.rect[r * 4 + 1]!;
    const w = greens.rect[r * 4 + 2]!;
    const d = greens.rect[r * 4 + 3]!;
    const style = greens.style?.[r] ?? ParkStyle.Plain;
    if (style !== ParkStyle.Plain) {
      // A kind of park (park-kinds.ts): its trees where its ground and its furniture leave room (park-layout.ts).
      const frame = parkFrame(x, z, w, d);
      const hl = frame.hl;
      const hs = frame.hs;
      const furniture = parkFurniture(style, hl, hs, seeded(hashText(furnitureSeed(idOf(city, owner), nth))));
      for (const t of parkTrees(style, hl, hs, rnd, furniture)) {
        const [tx, tz] = toWorld(frame, t.u, t.v);
        if (t.size > 0) {
          out.add(tx, tz, rnd() * Math.PI * 2, t.size, crowns[Math.floor(rnd() * crowns.length)]!, TreeVariant.Round, owner, rnd());
        } else tree(tx, tz, owner, rnd);
      }
      continue;
    }
    if (kind === DecorKind.Park) {
      // A row of trees along the border, starting in the corners.
      const iw = w - 2 * PARK_INSET;
      const id = d - 2 * PARK_INSET;
      if (iw >= 0 && id >= 0) {
        const alongX = Math.max(1, Math.round(iw / PARK_STEP));
        const alongZ = Math.max(1, Math.round(id / PARK_STEP));
        for (let k = 0; k <= alongX; k++) {
          const tx = x + PARK_INSET + (iw * k) / alongX + (rnd() - 0.5) * 0.8;
          tree(tx, z + PARK_INSET, owner, rnd);
          if (id > 2) tree(tx, z + d - PARK_INSET, owner, rnd);
        }
        for (let k = 1; k < alongZ; k++) {
          const tz = z + PARK_INSET + (id * k) / alongZ + (rnd() - 0.5) * 0.8;
          tree(x + PARK_INSET, tz, owner, rnd);
          if (iw > 2) tree(x + w - PARK_INSET, tz, owner, rnd);
        }
      }
    }
    // Loose trees inside, away from the border and from the paths through the middle.
    const inset = kind === DecorKind.Park ? 4 : 3;
    const inner = Math.floor(((w - 2 * inset) * (d - 2 * inset)) / (kind === DecorKind.Park ? PARK_AREA_PER_TREE : MEADOW_AREA_PER_TREE));
    for (let k = 0; k < inner; k++) {
      const tx = x + inset + rnd() * (w - 2 * inset);
      const tz = z + inset + rnd() * (d - 2 * inset);
      if (kind === DecorKind.Park && (Math.abs(tx - (x + w / 2)) < 1.6 || Math.abs(tz - (z + d / 2)) < 1.6)) continue;
      tree(tx, tz, owner, rnd);
    }
  }

  // Avenues: a row of trees on the outer side of the ring road of every city.
  for (let c = 1; c < city.nodeCount; c++) {
    if (city.kind[c] !== NodeKind.City || city.flags[c]! & Flag.NotAnalyzed) continue;
    const x = city.lot[c * 4]!;
    const z = city.lot[c * 4 + 1]!;
    const w = city.lot[c * 4 + 2]!;
    const d = city.lot[c * 4 + 3]!;
    const iw = w - 2 * AVENUE_INSET;
    const id = d - 2 * AVENUE_INSET;
    if (iw < AVENUE_STEP || id < AVENUE_STEP) continue;
    const rnd = seeded(hashText(`${idOf(city, c)}#avenue`));
    const alongX = Math.max(1, Math.round(iw / AVENUE_STEP));
    const alongZ = Math.max(1, Math.round(id / AVENUE_STEP));
    for (let k = 0; k <= alongX; k++) {
      const tx = x + AVENUE_INSET + (iw * k) / alongX;
      tree(tx, z + AVENUE_INSET, c, rnd);
      tree(tx, z + d - AVENUE_INSET, c, rnd);
    }
    for (let k = 1; k < alongZ; k++) {
      const tz = z + AVENUE_INSET + (id * k) / alongZ;
      tree(x + AVENUE_INSET, tz, c, rnd);
      tree(x + w - AVENUE_INSET, tz, c, rnd);
    }
  }
  return out.finish(city, cellSize);
}

// --- people ----------------------------------------------------------------------------------------------------

/** People stand in a strip in front of the south side: distance of the first row from the wall, pitch of the grid. */
const PEOPLE_FRONT = 0.9;
const PEOPLE_PITCH = 0.75;
const PEOPLE_ROWS = 2;
/** How far the middle of a person keeps from what stands before the front (a car, a letter box). */
const PEOPLE_CLEARANCE = 0.35;
/** Places beyond each corner of the front a crowd may take where something stands before the front. */
const PEOPLE_SPREAD = 3;
/**
 * The lanes of the people who walk, as distances from the front wall: beyond the people at the door and beyond
 * everything that stands before a front (the farthest, a patrol car, ends 2.25 m out). One walker per lane.
 */
export const WALK_LANES = [2.65, 3.2, 3.75] as const;
/** Walkers go this far past each corner of the front, where nothing else stands there. */
export const WALK_BEYOND = 1.6;
/** Room a walker keeps from the lot of any other building. */
export const WALK_CLEAR = 0.45;
/** Walking speed in metres per second, and the rest at each end in seconds: calm, a stroll. */
const WALK_SPEED: [number, number] = [0.85, 1.3];
const WALK_PAUSE: [number, number] = [1.2, 4];

/** The lots of all buildings, for the room in front of one. */
function buildingLots(city: CityPackage): BoxIndex<Box & { node: number }> {
  const index = new BoxIndex<Box & { node: number }>([], 32);
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const x = city.lot[i * 4]!;
    const z = city.lot[i * 4 + 1]!;
    index.add({ x0: x, z0: z, x1: x + city.lot[i * 4 + 2]!, z1: z + city.lot[i * 4 + 3]!, node: i });
  }
  return index;
}

/**
 * The walking lanes in front of building `i`: per lane its distance from the front and the stretch along x where a
 * walker may go, past the corners where there is room. A lane that would touch another building (a narrow street)
 * is left out, and so is every lane beyond it.
 */
export function walkLanes(city: CityPackage, i: number, lots: BoxIndex<Box & { node: number }> = buildingLots(city)): { z: number; x0: number; x1: number }[] {
  const x = city.lot[i * 4]!;
  const w = city.lot[i * 4 + 2]!;
  const south = city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]!;
  const free = (x0: number, x1: number, z: number): boolean =>
    lots.query({ x0: x0 - WALK_CLEAR, z0: z - WALK_CLEAR, x1: x1 + WALK_CLEAR, z1: z + WALK_CLEAR }).every((b) => b.node === i);
  const out: { z: number; x0: number; x1: number }[] = [];
  for (const lane of WALK_LANES) {
    const z = south + lane;
    if (free(x - WALK_BEYOND, x + w + WALK_BEYOND, z)) out.push({ z, x0: x - WALK_BEYOND, x1: x + w + WALK_BEYOND });
    else if (free(x, x + w, z)) out.push({ z, x0: x, x1: x + w });
    else break;
  }
  return out;
}

/**
 * People in front of the buildings, by fan-in. Without `CityPackage.fanIn` nobody is anywhere. Up to half of them
 * (one per free lane, `walkLanes`) walk to and fro along the front; the others stand at the door. Nobody stands in
 * what stands before the front (`frontAnnexes`: the patrol car, the letter box and the van of a post office, a ramp,
 * a booth), nor before a car, a letter box or a booth, which are to be seen from the street: such a slot is skipped and
 * the next free one taken. The walkers pass beyond all of it.
 */
export function scatterPeople(city: CityPackage, cellSize = 120): Scatter {
  const out = new Collector();
  const fanIn = city.fanIn;
  if (city.stage !== "full" || !fanIn) return out.finish(city, cellSize);
  let lots: BoxIndex<Box & { node: number }> | null = null;
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building || city.flags[i]! & Flag.NotAnalyzed) continue;
    const n = peopleFor(fanIn[i]!);
    if (n === 0) continue;
    const rnd = seeded(hashText(idOf(city, i)));
    const w = city.lot[i * 4 + 2]!;
    const cx = city.lot[i * 4]! + w / 2;
    const south = city.lot[i * 4 + 1]! + city.lot[i * 4 + 3]!;
    // Slots of a small grid before the wall; the ones nearest to the door (the middle) fill first.
    const cols = Math.max(2, Math.floor((w + 1.2) / PEOPLE_PITCH));
    const slots: { col: number; row: number; order: number }[] = [];
    for (let row = 0; row < PEOPLE_ROWS; row++) {
      for (let col = 0; col < cols; col++) slots.push({ col, row, order: Math.abs(col - (cols - 1) / 2) + row * 0.7 + rnd() * 1.6 });
    }
    slots.sort((a, b) => a.order - b.order);
    const annexes = frontAnnexes(formOf(city, i), w, doorsAt(city, i) > 0);
    // Where a car or a letter box takes room, the crowd may spread past the corners of the front, the outer places last.
    if (annexes.length > 0) {
      for (let row = 0; row < PEOPLE_ROWS; row++) for (let extra = 1; extra <= PEOPLE_SPREAD; extra++) for (const col of [-extra, cols - 1 + extra]) slots.push({ col, row, order: 100 + extra + row * 0.7 + rnd() });
      slots.sort((a, b) => a.order - b.order);
    }
    const blocked = (x: number, z: number): boolean => annexes.some((b) => x > b.x0 - PEOPLE_CLEARANCE && x < b.x1 + PEOPLE_CLEARANCE && z > b.z0 - PEOPLE_CLEARANCE && (b.seen || z < b.z1 + PEOPLE_CLEARANCE));
    const lanes = walkLanes(city, i, (lots ??= buildingLots(city)));
    const walkers = Math.min(lanes.length, Math.ceil(n / 2));
    let k = 0;
    for (const slot of slots) {
      if (k >= n - walkers) break;
      const lx = (slot.col - (cols - 1) / 2) * PEOPLE_PITCH + (rnd() - 0.5) * 0.25;
      const lz = PEOPLE_FRONT + slot.row * PEOPLE_PITCH + (rnd() - 0.5) * 0.25;
      if (blocked(lx, lz)) continue;
      // Most look at the building, some at each other.
      const heading = Math.PI + (rnd() - 0.5) * (rnd() < 0.3 ? 3.2 : 1.1);
      out.add(cx + lx, south + lz, heading, 0.9 + rnd() * 0.2, PEOPLE_COLORS[Math.floor(rnd() * PEOPLE_COLORS.length)]!, 0, i, k + rnd() * 0.9);
      k++;
    }
    for (let l = 0; l < walkers; l++) {
      const lane = lanes[l]!;
      const span = lane.x1 - lane.x0;
      const speed = WALK_SPEED[0] + rnd() * (WALK_SPEED[1] - WALK_SPEED[0]);
      const pause = WALK_PAUSE[0] + rnd() * (WALK_PAUSE[1] - WALK_PAUSE[0]);
      // Where in its walk each one is at the start of the clock: spread over the whole cycle.
      const phase = rnd() * 2 * (span / speed + pause);
      out.add(lane.x0, lane.z, Math.PI / 2, 0.9 + rnd() * 0.2, PEOPLE_COLORS[Math.floor(rnd() * PEOPLE_COLORS.length)]!, 0, i, l + rnd() * 0.9, {
        motion: walkMotion(span, speed, phase, pause),
        box: [lane.x0, lane.z, lane.x1, lane.z],
      });
    }
  }
  return out.finish(city, cellSize);
}

// --- cars ------------------------------------------------------------------------------------------------------

/** Cars drive in the middle of the ring road, this far inside the border of their city. */
export const CAR_INSET = 3.1;
/** Radius of the corners of the ring road a car drives round. */
export const RING_RADIUS = 3;
/**
 * Distance between two places on a ring, from front to front: 4.2 m of car and about 5 m of road, as two cars follow
 * each other in a town. No two cars of a ring are closer.
 */
export const CAR_GAP = 9;
/**
 * A ring carries at most one car per this many metres of its length (and two at least): a ring road is no motorway.
 * The strongest connections come first; what is beyond it shows on the roads between the cities and on the car park.
 */
export const RING_REST = 60;
/** How far the cars of a connection may start from where its way leaves the ring, as a share of the ring to either side. */
const RING_DRIFT = 0.07;

/** Most cars on the ring road of a city with a ring of `length` metres. */
export function ringCars(length: number): number {
  return Math.max(2, Math.round(length / RING_REST));
}
/** Metres per second on the ring roads: calm, a car in a model town. */
export const RING_SPEED = 5;

/**
 * The loop of the ring road of city `c` (the line its cars drive on), or null where the city is too small for one.
 */
export function ringOf(city: CityPackage, c: number): { x0: number; z0: number; x1: number; z1: number; length: number } | null {
  const x = city.lot[c * 4]!;
  const z = city.lot[c * 4 + 1]!;
  const w = city.lot[c * 4 + 2]!;
  const d = city.lot[c * 4 + 3]!;
  if (w < 4 * CAR_INSET + 2 * RING_RADIUS || d < 4 * CAR_INSET + 2 * RING_RADIUS) return null;
  const ring = { x0: x + CAR_INSET, z0: z + CAR_INSET, x1: x + w - CAR_INSET, z1: z + d - CAR_INSET };
  return { ...ring, length: loopLength(ring.x0, ring.z0, ring.x1, ring.z1, RING_RADIUS) };
}

/**
 * Where along a ring (as `loopPoint` counts it) a point on or near it lies: the nearest point of the straight sides.
 */
export function ringParam(ring: { x0: number; z0: number; x1: number; z1: number }, px: number, pz: number): number {
  const r = RING_RADIUS;
  const a = ring.x1 - ring.x0 - 2 * r;
  const b = ring.z1 - ring.z0 - 2 * r;
  const arc = (Math.PI * r) / 2;
  const cx = Math.min(ring.x1 - r, Math.max(ring.x0 + r, px));
  const cz = Math.min(ring.z1 - r, Math.max(ring.z0 + r, pz));
  const sides = [
    { d: Math.abs(pz - ring.z0), s: cx - (ring.x0 + r) },
    { d: Math.abs(px - ring.x1), s: a + arc + (cz - (ring.z0 + r)) },
    { d: Math.abs(pz - ring.z1), s: 2 * a + b + 2 * arc - (cx - (ring.x0 + r)) },
    { d: Math.abs(px - ring.x0), s: 2 * a + 2 * b + 3 * arc - (cz - (ring.z0 + r)) },
  ];
  let best = sides[0]!;
  for (const side of sides) if (side.d < best.d) best = side;
  return best.s;
}

/**
 * Cars for the main connections between cities (`CityPackage.links`, `carsFor`): one or two in the dependent city,
 * one in the city depended on, each group starting near the side of the ring road that faces the other city, a
 * little way off by chance of its ID and close behind each other. So the traffic of a ring comes in groups, with
 * long empty stretches between them, and a ring never carries more than `ringCars`. All cars of a ring drive round
 * it against the clock of the map (traffic keeps right, as at a roundabout), at one speed and at least `CAR_GAP`
 * apart. And the cars that stand on the car parks (`parks`, as `greens.ts` places them): one for every
 * project that depends on the city, on bays chosen by the ID of the city, most of them nose in.
 *
 * Every car of a ring also knows where it stands while nothing moves (`Scatter.still`): evenly round the ring with
 * the others, `STILL_CLEAR` times `CAR_GAP` apart at least where the ring is long enough.
 */
export function scatterCars(city: CityPackage, cellSize = 120, parks: readonly CarParkSite[] = []): Scatter {
  const out = new Collector();
  const links = city.links;
  if (city.stage !== "full") return out.finish(city, cellSize);
  for (const park of parks) {
    const rnd = seeded(hashText(`${idOf(city, park.node)}#carpark`));
    // Which bays are taken: all of them in a random but fixed order, the first `cars`.
    const bays = carParkBays(park).map((bay) => ({ bay, order: rnd() }));
    bays.sort((a, b) => a.order - b.order);
    for (const { bay } of bays.slice(0, park.cars)) {
      const variant = rnd() < 0.25 ? CarVariant.Van : CarVariant.Car;
      // Not quite in line, as people park; one in four was backed in.
      const heading = bay.heading + (rnd() < 0.25 ? Math.PI : 0) + (rnd() - 0.5) * 0.07;
      out.add(bay.x + (rnd() - 0.5) * 0.24, bay.z + (rnd() - 0.5) * 0.24, heading, 1, CAR_COLORS[Math.floor(rnd() * CAR_COLORS.length)]!, variant, park.node, rnd());
    }
  }
  if (!links || links.length < 3) return out.finish(city, cellSize);
  let strongest = 0;
  for (let l = 0; l + 2 < links.length; l += 3) strongest = Math.max(strongest, links[l + 2]!);
  /** Taken places per city. */
  const taken = new Map<number, Set<number>>();
  /** The cars of each ring: where each starts along it, and its motion. */
  const onRing = new Map<number, { s: number; moving: Moving }[]>();

  const centre = (c: number): [number, number] => [city.lot[c * 4]! + city.lot[c * 4 + 2]! / 2, city.lot[c * 4 + 1]! + city.lot[c * 4 + 3]! / 2];
  const park = (c: number, other: number, count: number, rnd: () => number) => {
    const ring = ringOf(city, c);
    if (!ring || count <= 0) return;
    const places = Math.floor(ring.length / CAR_GAP);
    if (places < 1) return;
    const pitch = ring.length / places;
    const [cx, cz] = centre(c);
    const [ox, oz] = centre(other);
    let dx = ox - cx;
    let dz = oz - cz;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) return;
    dx /= length;
    dz /= length;
    // Where the way to the other city leaves the ring.
    const hw = (ring.x1 - ring.x0) / 2;
    const hd = (ring.z1 - ring.z0) / 2;
    const reach = Math.min(Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity, Math.abs(dz) > 1e-9 ? hd / Math.abs(dz) : Infinity);
    // Near where the way to the other city leaves the ring, not exactly there: groups of several connections that
    // leave on one side do not line up into one column.
    const wanted = Math.round(ringParam(ring, cx + dx * reach, cz + dz * reach) / pitch + (rnd() - 0.5) * 2 * RING_DRIFT * places);
    let used = taken.get(c);
    if (!used) taken.set(c, (used = new Set()));
    const most = ringCars(ring.length);
    for (let k = 0; k < count; k++) {
      if (used.size >= most) return;
      // Nearest free place to the wanted one, the cars of the group close behind each other.
      const target = wanted + k;
      let slot = -1;
      for (let step = 0; step < places && slot < 0; step++) {
        for (const candidate of [target + step, target - step]) {
          const s = glslModInt(candidate, places);
          if (!used.has(s)) {
            slot = s;
            break;
          }
        }
      }
      if (slot < 0) return;
      used.add(slot);
      const s = slot * pitch;
      const [px, pz, h] = loopPoint(ring.x0, ring.z0, ring.x1, ring.z1, RING_RADIUS, s);
      const variant = rnd() < 0.3 ? CarVariant.Van : CarVariant.Car;
      const moving: Moving = { motion: loopMotion(ring.x0, ring.z0, ring.x1, ring.z1, s, -RING_SPEED, RING_RADIUS), box: [ring.x0, ring.z0, ring.x1, ring.z1] };
      out.add(px, pz, h + Math.PI, 1, CAR_COLORS[Math.floor(rnd() * CAR_COLORS.length)]!, variant, c, rnd(), moving);
      let cars = onRing.get(c);
      if (!cars) onRing.set(c, (cars = []));
      cars.push({ s, moving });
    }
  };

  for (let l = 0; l + 2 < links.length; l += 3) {
    const from = links[l]!;
    const to = links[l + 1]!;
    if (from >= city.nodeCount || to >= city.nodeCount || from === to) continue;
    const cars = carsFor(links[l + 2]!, strongest);
    const rnd = seeded(hashText(`${idOf(city, from)}>${idOf(city, to)}`));
    const leaving = Math.ceil(cars / 2);
    park(from, to, leaving, rnd);
    park(to, from, cars - leaving, rnd);
  }
  // Where nothing moves: the cars of a ring stand evenly round it, not in their groups.
  for (const [c, cars] of onRing) {
    const ring = ringOf(city, c)!;
    const shifts = stillSpread(cars.map((car) => car.s), ring.length, STILL_CLEAR * CAR_GAP, hashText(`${idOf(city, c)}#still`));
    cars.forEach((car, k) => (car.moving.still = shifts[k]!));
  }
  return out.finish(city, cellSize);
}

function glslModInt(x: number, y: number): number {
  return ((x % y) + y) % y;
}
