/**
 * What stands along the streets: lamps, benches, bins and bicycle stands at the edge of the pavements,
 * bushes and clipped hedges at the foot of buildings, flower boxes at the windows of houses. Pure placement on typed
 * arrays, no GPU; `street-models.ts` holds the models, `three/street-furniture.ts` draws them.
 *
 * All of it is **decoration** and means nothing (flower boxes are no sign of anything). It is fixed by
 * the IDs of the nodes and by the layout, never by a clock or a random source, so the same city always looks the same.
 *
 * Where things stand:
 *
 * - **At the edge of a district**, just inside it: a row of lamps, and between two lamps sometimes a bench (with a
 *   bin beside it), a bicycle stand or a bin. The edge of a district is the edge of a street: the ring road for a
 *   district of the city, the street between two districts inside a district. A side that lies along the same side of
 *   its parent district has no row of its own; the parent's row stands there.
 * - **At the foot of a building**, along its sides and its back: bushes, clipped hedges for offices and halls. Never
 *   before the front, where the entrance is, where people stand and walk (`scatter.ts`) and where a building has what
 *   belongs to its form (`frontAnnexes`). Buildings of the public services and landmarks stay bare: their own signs
 *   and the square of a landmark are to be seen.
 * - **At the windows of a house** (`BuildingForm.House`): flower boxes under the windows of the ground floor, on a
 *   taller house also of the floor above. The windows are where the shader draws them (`HOUSE_FACADE`).
 *
 * - **On a car park** (`car-parks.ts`): a lamp at each end of every line of bays, and the blue sign with the P beside
 *   the mouth of the first aisle, facing the road.
 *
 * Nothing else stands on a park, a meadow, a square, a brownfield or a car park (`greens.ts`; a special place lies on
 * a meadow), in the room before a front, or on the lot of a building.
 */

import { BuildingForm, Flag, NodeKind, type CityPackage } from "@codecivitas/core";
import { bodyHeight, doorsAt, drawnForm, formOf, rowPitch, storeyOf, windowRows } from "./building-shape.js";
import { CAR_PARK, CAR_PARK_COLORS, CAR_PARK_MODULE, lotPoint, type CarParkSite } from "./car-parks.js";
import { greensOf, type Greens } from "./greens.js";
import { BoxIndex, type Box } from "./land-rects.js";
import { hashText, seeded, WALK_BEYOND, WALK_LANES } from "./scatter.js";
import { STREET_MODEL, StreetPlant, StreetPost } from "./street-models.js";
import type { Rgb } from "./town-colors.js";

/** Instances sorted into the cells of a square grid and, inside a cell, by a rank, like `Scatter`. */
export interface StreetThings {
  count: number;
  /** 4 floats per instance: x, z, heading in radians (0 looks south, towards +z; π/2 east), size factor. */
  place: Float32Array;
  /** Metres above the ground per instance (a flower box hangs at a window). */
  lift: Float32Array;
  /** 4 bytes per instance: red, green, blue, model. */
  look: Uint8Array;
  /** Node whose state the instance follows (a district, a building). */
  owner: Uint32Array;
  /** Instances of cell c are [cellStart[c], cellStart[c + 1]). */
  cellStart: Uint32Array;
  /** 4 floats per cell: min x, min z, max x, max z over the middles of its instances. */
  cellBox: Float32Array;
}

export interface StreetFurniture {
  posts: StreetThings;
  plants: StreetThings;
  /** Per lamp: x, z and the height of its light, for what it throws on the ground at night (in no order that matters). */
  lights: Float32Array;
  /** Node whose state each light follows. */
  lightOwner: Uint32Array;
}

/** Distance between two lamps along the edge of a district, and how far the first keeps from a corner. */
export const LAMP_STEP = 24;
const EDGE_CORNER = 3.5;
/** An edge shorter than this has no row. */
const EDGE_MIN = 9;
/** A side of a district counts as lying along the same side of its parent up to this distance (the pad of a district). */
const SAME_SIDE = 3;
/** Distance of the middle of a piece from the edge of its district. */
const INSET = { lamp: 0.6, bench: 0.85, bin: 0.7, rack: 0.9 } as const;
/** Between two lamps: the shares of a bench, a bicycle stand and a bin; the rest stays empty. */
const SLOT = { bench: 0.24, rack: 0.14, bin: 0.1, binAtBench: 0.6 } as const;

/** The room before the front of a building that stays free: past its corners, and out from the wall. */
const FRONT_SIDE = WALK_BEYOND + 1.1;
const FRONT_DEPTH = WALK_LANES[WALK_LANES.length - 1]! + 0.6;

/** Share of the buildings that have bushes at all, of their free walls, and of the places along a wall. */
const BUSH = { buildings: 0.62, walls: 0.75, places: 0.8, fromWall: 0.5, corner: 0.8, step: [1.5, 2.7] } as const;
/** Share of the houses with flower boxes, of their side walls, of their windows, and of the houses with a second row. */
const BOX = { houses: 0.72, sides: 0.5, windows: 0.88, upper: 0.6 } as const;

/**
 * The facade of a house as the building shader draws it (`FACADE[5]` in `three/building-shaders.ts`; keep both in
 * step): width of a bay, share of the bay that is glass, sill of the window as a share of the storey, and how far the
 * sill of its frame reaches below the pane.
 */
export const HOUSE_FACADE = { bay: 2.6, glass: 0.36, sill: 0.34, frame: 0.17 } as const;

/** Quiet greens of bushes and hedges, a little darker than the crowns of the trees. */
export const BUSH_COLORS: readonly Rgb[] = [
  [86, 134, 84],
  [100, 146, 90],
  [80, 126, 92],
  [112, 150, 94],
];
/** Flowers in a box: one colour per house, muted. */
export const BOX_COLORS: readonly Rgb[] = [
  [198, 88, 80],
  [216, 132, 152],
  [228, 192, 88],
  [238, 234, 222],
  [152, 120, 178],
];
const BENCH_COLORS: readonly Rgb[] = [
  [150, 112, 78],
  [128, 96, 68],
  [168, 132, 92],
];
const BIN_COLORS: readonly Rgb[] = [
  [74, 102, 86],
  [98, 106, 114],
];
const METAL: Rgb = [89, 97, 107];

/** Forms whose buildings get bushes: the ordinary ones. Public services, kiosks and frameworks stay bare. */
const BUSH_FORMS: ReadonlySet<number> = new Set([BuildingForm.Office, BuildingForm.Hall, BuildingForm.Station, BuildingForm.Warehouse, BuildingForm.Factory, BuildingForm.House, BuildingForm.Shop, BuildingForm.School, BuildingForm.Shed]);
/** Forms with clipped hedges instead of loose bushes. */
const HEDGE_FORMS: ReadonlySet<number> = new Set([BuildingForm.Office, BuildingForm.Hall, BuildingForm.School]);

interface Item {
  x: number;
  z: number;
  heading: number;
  size: number;
  lift: number;
  color: Rgb;
  model: number;
  owner: number;
  rank: number;
}

function sortIntoCells(city: CityPackage, items: readonly Item[], cellSize: number): StreetThings {
  const n = items.length;
  const x0 = city.lot[0] ?? 0;
  const z0 = city.lot[1] ?? 0;
  const size = Math.max(1, cellSize);
  const nx = Math.max(1, Math.ceil(Math.max(1, city.lot[2] ?? 1) / size));
  const nz = Math.max(1, Math.ceil(Math.max(1, city.lot[3] ?? 1) / size));
  const cell = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const cx = Math.min(nx - 1, Math.max(0, Math.floor((items[i]!.x - x0) / size)));
    const cz = Math.min(nz - 1, Math.max(0, Math.floor((items[i]!.z - z0) / size)));
    cell[i] = cz * nx + cx;
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => cell[a]! - cell[b]! || items[a]!.rank - items[b]!.rank || a - b);
  const out: StreetThings = { count: n, place: new Float32Array(n * 4), lift: new Float32Array(n), look: new Uint8Array(n * 4), owner: new Uint32Array(n), cellStart: new Uint32Array(1), cellBox: new Float32Array(0) };
  const starts: number[] = [];
  const boxes: number[] = [];
  for (let j = 0; j < n; j++) {
    const i = order[j]!;
    const item = items[i]!;
    out.place.set([item.x, item.z, item.heading, item.size], j * 4);
    out.lift[j] = item.lift;
    out.look.set([item.color[0], item.color[1], item.color[2], item.model], j * 4);
    out.owner[j] = item.owner;
    if (j === 0 || cell[order[j - 1]!] !== cell[i]) {
      starts.push(j);
      boxes.push(Infinity, Infinity, -Infinity, -Infinity);
    }
    const b = boxes.length - 4;
    boxes[b] = Math.min(boxes[b]!, item.x);
    boxes[b + 1] = Math.min(boxes[b + 1]!, item.z);
    boxes[b + 2] = Math.max(boxes[b + 2]!, item.x);
    boxes[b + 3] = Math.max(boxes[b + 3]!, item.z);
  }
  starts.push(n);
  out.cellStart = new Uint32Array(starts);
  out.cellBox = new Float32Array(boxes);
  return out;
}

function idOf(city: CityPackage, node: number): string {
  return city.strings[city.idRef[node]!] ?? String(node);
}

const grown = (b: Box, by: number): Box => ({ x0: b.x0 - by, z0: b.z0 - by, x1: b.x1 + by, z1: b.z1 + by });
const around = (x: number, z: number, hx: number, hz: number): Box => ({ x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz });

/** What must stay free: the lots of the buildings, the room before their fronts, and the green. */
interface Obstacles {
  lots: BoxIndex<Box & { node: number }>;
  fronts: BoxIndex<Box>;
  greens: BoxIndex<Box>;
}

function obstaclesOf(city: CityPackage, greens: Greens): Obstacles {
  const lots = new BoxIndex<Box & { node: number }>([], 32);
  const fronts = new BoxIndex<Box>([], 32);
  for (let i = 1; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const x = city.lot[i * 4]!;
    const z = city.lot[i * 4 + 1]!;
    const w = city.lot[i * 4 + 2]!;
    const d = city.lot[i * 4 + 3]!;
    lots.add({ x0: x, z0: z, x1: x + w, z1: z + d, node: i });
    fronts.add({ x0: x - FRONT_SIDE, z0: z + d - 0.2, x1: x + w + FRONT_SIDE, z1: z + d + FRONT_DEPTH });
  }
  const green = new BoxIndex<Box>([], 32);
  for (let r = 0; r < greens.count; r++) {
    const w = greens.rect[r * 4 + 2]!;
    const d = greens.rect[r * 4 + 3]!;
    if (w > 0 && d > 0) green.add({ x0: greens.rect[r * 4]!, z0: greens.rect[r * 4 + 1]!, x1: greens.rect[r * 4]! + w, z1: greens.rect[r * 4 + 1]! + d });
  }
  return { lots, fronts, greens: green };
}

/** Outward direction of side 0 north, 1 east, 2 south, 3 west, and the heading of a piece that looks that way. */
const SIDES: readonly { nx: number; nz: number; heading: number }[] = [
  { nx: 0, nz: -1, heading: Math.PI },
  { nx: 1, nz: 0, heading: Math.PI / 2 },
  { nx: 0, nz: 1, heading: 0 },
  { nx: -1, nz: 0, heading: -Math.PI / 2 },
];

/** The rows at the edges of the districts: lamps, and between them benches, bins and bicycle stands. */
function edgeRows(city: CityPackage, o: Obstacles, posts: Item[], lights: { x: number; z: number; owner: number }[]): void {
  const { kind, lot, parent, flags } = city;
  for (let g = 1; g < city.nodeCount; g++) {
    if (kind[g] !== NodeKind.District || flags[g]! & Flag.NotAnalyzed) continue;
    const p = parent[g]!;
    if (p < 0 || flags[p]! & Flag.NotAnalyzed) continue;
    const x0 = lot[g * 4]!;
    const z0 = lot[g * 4 + 1]!;
    const w = lot[g * 4 + 2]!;
    const d = lot[g * 4 + 3]!;
    const nested = kind[p] === NodeKind.District;
    const px0 = lot[p * 4]!;
    const pz0 = lot[p * 4 + 1]!;
    const px1 = px0 + lot[p * 4 + 2]!;
    const pz1 = pz0 + lot[p * 4 + 3]!;
    const id = idOf(city, g);
    for (let side = 0; side < 4; side++) {
      // A side along the same side of the parent district: the row of the parent stands there.
      const gap = side === 0 ? z0 - pz0 : side === 1 ? px1 - (x0 + w) : side === 2 ? pz1 - (z0 + d) : x0 - px0;
      if (nested && gap <= SAME_SIDE) continue;
      const alongX = side === 0 || side === 2;
      const length = alongX ? w : d;
      if (length < EDGE_MIN || (alongX ? d : w) < 4) continue;
      const { nx, nz, heading } = SIDES[side]!;
      // A point `s` metres along the side and `inset` metres inside it.
      const at = (s: number, inset: number): [number, number] =>
        alongX ? [x0 + s, (side === 0 ? z0 : z0 + d) - nz * inset] : [(side === 3 ? x0 : x0 + w) - nx * inset, z0 + s];
      const free = (x: number, z: number, halfAlong: number, halfAcross: number, keepFromGreen: number): boolean => {
        const box = alongX ? around(x, z, halfAlong, halfAcross) : around(x, z, halfAcross, halfAlong);
        return o.lots.query(grown(box, 0.3)).length === 0 && o.fronts.query(grown(box, 0.2)).length === 0 && o.greens.query(grown(box, keepFromGreen)).length === 0;
      };
      const rnd = seeded(hashText(`${id}#street${side}`));
      const usable = length - 2 * EDGE_CORNER;
      const n = Math.max(1, Math.round(usable / LAMP_STEP));
      for (let k = 0; k < n; k++) {
        const s = EDGE_CORNER + (usable * (k + 0.5)) / n;
        const jitter = rnd();
        const [x, z] = at(s, INSET.lamp);
        if (free(x, z, STREET_MODEL.half.lamp[0], STREET_MODEL.half.lamp[1], 0.1)) {
          posts.push({ x, z, heading, size: 1, lift: 0, color: METAL, model: StreetPost.Lamp, owner: g, rank: jitter * 0.2 });
          lights.push({ x, z, owner: g });
        }
        if (k + 1 >= n) break;
        // Between this lamp and the next: a bench, a bicycle stand, a bin, or nothing.
        const slot = EDGE_CORNER + (usable * (k + 1)) / n;
        const what = rnd();
        const color = rnd();
        const withBin = rnd();
        const rank = rnd();
        if (what < SLOT.bench) {
          const [bx, bz] = at(slot, INSET.bench);
          // A bench looks at the houses, its back to the street; none where a park has its own.
          if (!free(bx, bz, STREET_MODEL.half.bench[0], STREET_MODEL.half.bench[1], 1.6)) continue;
          posts.push({ x: bx, z: bz, heading: heading + Math.PI, size: 1, lift: 0, color: BENCH_COLORS[Math.floor(color * BENCH_COLORS.length)]!, model: StreetPost.Bench, owner: g, rank: 0.3 + rank * 0.2 });
          if (withBin < SLOT.binAtBench) {
            const [cx, cz] = at(slot + STREET_MODEL.half.bench[0] + 0.55, INSET.bin);
            if (free(cx, cz, STREET_MODEL.half.bin[0], STREET_MODEL.half.bin[1], 0.1)) posts.push({ x: cx, z: cz, heading, size: 1, lift: 0, color: BIN_COLORS[Math.floor(color * 7) % BIN_COLORS.length]!, model: StreetPost.Bin, owner: g, rank: 0.6 + rank * 0.2 });
          }
        } else if (what < SLOT.bench + SLOT.rack) {
          const [bx, bz] = at(slot, INSET.rack);
          if (free(bx, bz, STREET_MODEL.half.rack[0], STREET_MODEL.half.rack[1], 0.6)) posts.push({ x: bx, z: bz, heading, size: 1, lift: 0, color: METAL, model: StreetPost.Rack, owner: g, rank: 0.5 + rank * 0.2 });
        } else if (what < SLOT.bench + SLOT.rack + SLOT.bin) {
          const [bx, bz] = at(slot, INSET.bin);
          if (free(bx, bz, STREET_MODEL.half.bin[0], STREET_MODEL.half.bin[1], 0.1)) posts.push({ x: bx, z: bz, heading, size: 1, lift: 0, color: BIN_COLORS[Math.floor(color * 7) % BIN_COLORS.length]!, model: StreetPost.Bin, owner: g, rank: 0.6 + rank * 0.2 });
        }
      }
    }
  }
}

/** The windows of one wall of a house in the row `row`: the middle of each pane along the wall (from its middle), its width, the height of its sill. */
export function houseWindows(faceWidth: number, bodyH: number, storey: number, row: number): { at: number[]; width: number; sill: number } {
  const pitch = rowPitch(bodyH, storey);
  if (!(faceWidth > 0) || !(pitch > 0) || row >= windowRows(bodyH, storey)) return { at: [], width: 0, sill: 0 };
  const bays = Math.max(1, Math.floor(faceWidth / HOUSE_FACADE.bay + 0.5));
  const bay = faceWidth / bays;
  return {
    at: Array.from({ length: bays }, (_, j) => (j + 0.5) * bay - faceWidth / 2),
    width: HOUSE_FACADE.glass * bay,
    sill: row * pitch + HOUSE_FACADE.sill * pitch - HOUSE_FACADE.frame,
  };
}

/** The doors in the front of a building as the shader draws them: their middles along the front and their width. */
export function frontDoors(faceWidth: number, doors: number): { at: number[]; width: number } {
  if (!(doors > 0)) return { at: [], width: 0 };
  const width = Math.min(1.15, (faceWidth * 0.45) / doors);
  const spacing = Math.min(width * 2.2, faceWidth / doors);
  return { at: Array.from({ length: doors }, (_, k) => (k - (doors - 1) / 2) * spacing), width };
}

/** Bushes at the foot of the buildings and flower boxes at the windows of the houses. */
function atBuildings(city: CityPackage, o: Obstacles, plants: Item[]): void {
  const { kind, lot, parent, flags } = city;
  const storey = storeyOf(city.metresPerLine).metres;
  for (let i = 1; i < city.nodeCount; i++) {
    if (kind[i] !== NodeKind.Building || flags[i]! & (Flag.NotAnalyzed | Flag.Landmark)) continue;
    const form = drawnForm(formOf(city, i));
    const house = form === BuildingForm.House;
    if (!BUSH_FORMS.has(form)) continue;
    const x0 = lot[i * 4]!;
    const z0 = lot[i * 4 + 1]!;
    const w = lot[i * 4 + 2]!;
    const d = lot[i * 4 + 3]!;
    if (w < 3 || d < 3) continue;
    const p = Math.max(0, parent[i]!);
    const inside: Box = { x0: lot[p * 4]! + 0.2, z0: lot[p * 4 + 1]! + 0.2, x1: lot[p * 4]! + lot[p * 4 + 2]! - 0.2, z1: lot[p * 4 + 1]! + lot[p * 4 + 3]! - 0.2 };
    const rnd = seeded(hashText(`${idOf(city, i)}#street`));
    const doors = doorsAt(city, i);

    if (rnd() < BUSH.buildings) {
      const hedges = HEDGE_FORMS.has(form);
      const color = BUSH_COLORS[Math.floor(rnd() * BUSH_COLORS.length)]!;
      // West, east and north wall; the front stays free.
      for (const wall of [3, 1, 0] as const) {
        const takes = rnd() < BUSH.walls;
        // The clock tower of a school stands at the west end of its front.
        if (!takes || (form === BuildingForm.School && wall === 3)) continue;
        const alongX = wall === 0;
        const length = alongX ? w : d;
        for (let s = BUSH.corner + rnd() * 0.8; s <= length - BUSH.corner; s += BUSH.step[0] + rnd() * (BUSH.step[1] - BUSH.step[0])) {
          const stands = rnd() < BUSH.places;
          const size = 0.8 + rnd() * 0.45;
          const turn = rnd();
          const shade = rnd();
          const rank = rnd();
          if (!stands) continue;
          // A building that is not public has a small door in the middle of its back.
          if (alongX && doors === 0 && Math.abs(s - w / 2) < 1.1) continue;
          const reach = hedges ? STREET_MODEL.half.hedge[1] : STREET_MODEL.half.bush[1] * size;
          const out = BUSH.fromWall * (hedges ? 0.75 : size);
          const x = alongX ? x0 + s : wall === 3 ? x0 - out : x0 + w + out;
          const z = alongX ? z0 - out : z0 + s;
          const half = hedges ? STREET_MODEL.half.hedge[0] : reach;
          const box = alongX ? around(x, z, half, reach) : around(x, z, reach, half);
          if (box.x0 < inside.x0 || box.z0 < inside.z0 || box.x1 > inside.x1 || box.z1 > inside.z1) continue;
          if (o.fronts.query(box).length > 0 || o.greens.query(box).length > 0 || o.lots.query(box).some((b) => b.node !== i)) continue;
          // Every other bush a shade darker, so a row does not read as one block.
          const tint: Rgb = shade < 0.5 ? color : [Math.round(color[0] * 0.9), Math.round(color[1] * 0.92), Math.round(color[2] * 0.9)];
          if (hedges) plants.push({ x, z, heading: alongX ? 0 : Math.PI / 2, size: 1, lift: 0, color: tint, model: StreetPlant.Hedge, owner: i, rank });
          else plants.push({ x, z, heading: turn * Math.PI * 2, size, lift: 0, color: tint, model: StreetPlant.Bush, owner: i, rank });
        }
      }
    }

    if (house && rnd() < BOX.houses) {
      const color = BOX_COLORS[Math.floor(rnd() * BOX_COLORS.length)]!;
      const bodyH = bodyHeight(city.roof[i]!, flags[i]!, w, d, city.height[i]!);
      const east = rnd() < BOX.sides;
      const west = rnd() < BOX.sides;
      const upper = rnd() < BOX.upper;
      const doorways = frontDoors(w, doors);
      for (const wall of [2, 1, 3] as const) {
        if ((wall === 1 && !east) || (wall === 3 && !west)) continue;
        const alongX = wall === 2;
        const face = alongX ? w : d;
        for (let row = 0; row < (alongX && upper ? 2 : 1); row++) {
          const windows = houseWindows(face, bodyH, storey, row);
          const size = Math.min(1.5, Math.max(0.7, (windows.width + 0.16) / STREET_MODEL.box.width));
          for (const u of windows.at) {
            const hangs = rnd() < BOX.windows;
            const rank = rnd();
            if (!hangs) continue;
            // No box where a door is: the box would hang in the doorway.
            if (alongX && row === 0 && doorways.at.some((c) => Math.abs(u - c) < doorways.width / 2 + (size * STREET_MODEL.box.width) / 2 + 0.1)) continue;
            // The top of the trough ends under the sill; a window near the ground gets a trough that stands on it.
            const lift = windows.sill - STREET_MODEL.box.trough * size;
            const x = alongX ? x0 + w / 2 + u : wall === 1 ? x0 + w : x0;
            const z = alongX ? z0 + d : z0 + d / 2 + u;
            plants.push({ x, z, heading: SIDES[wall]!.heading, size, lift: lift < 0.08 ? 0 : lift, color, model: StreetPlant.FlowerBox, owner: i, rank: 1 + rank });
          }
        }
      }
    }
  }
}

/** The lamps and the sign of the car parks. Every piece keeps clear of the bays, so no car stands in one. */
function onCarParks(city: CityPackage, parks: readonly CarParkSite[], posts: Item[], lights: { x: number; z: number; owner: number }[]): void {
  const sign = hexRgb(CAR_PARK_COLORS.sign.day);
  for (const park of parks) {
    const jitter = seeded(hashText(`${idOf(city, park.node)}#carpark-lamps`));
    const inward = CAR_PARK.apron + park.perRow * CAR_PARK.bay + CAR_PARK.end;
    // A lamp at the head of every line of bays at the road, and at the far edge too where the rows are long enough
    // for a second one (two lamps of a row keep the distance the lamps of a street keep at least).
    const near = CAR_PARK.apron / 2;
    const far = inward - CAR_PARK.end / 2;
    for (let m = 0; m <= park.modules; m++) {
      const s = m === 0 ? CAR_PARK.margin / 2 : m === park.modules ? CAR_PARK.margin * 1.5 + m * CAR_PARK_MODULE : CAR_PARK.margin + m * CAR_PARK_MODULE;
      for (const t of far - near >= LAMP_STEP / 2 ? [near, far] : [near]) {
        const [x, z] = lotPoint(park, s, t);
        posts.push({ x, z, heading: SIDES[park.side]!.heading, size: 1, lift: 0, color: METAL, model: StreetPost.Lamp, owner: park.node, rank: jitter() * 0.2 });
        lights.push({ x, z, owner: park.node });
      }
    }
    // The sign: on the apron, at the corner of the first row and its aisle.
    const [x, z] = lotPoint(park, CAR_PARK.margin + CAR_PARK.depth - 0.35, CAR_PARK.apron / 2);
    posts.push({ x, z, heading: SIDES[park.side]!.heading, size: 1, lift: 0, color: sign, model: StreetPost.Sign, owner: park.node, rank: 0 });
  }
}

function hexRgb(hex: string): Rgb {
  const v = Number.parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/**
 * Everything that stands along the streets of a city package, sorted into cells: the posts into cells of
 * `postCell` metres, the plants into cells of `plantCell` metres.
 */
export function streetFurniture(city: CityPackage, greens: Greens = greensOf(city), postCell = 240, plantCell = 120): StreetFurniture {
  const posts: Item[] = [];
  const plants: Item[] = [];
  const lamps: { x: number; z: number; owner: number }[] = [];
  if (city.stage === "full") {
    const obstacles = obstaclesOf(city, greens);
    edgeRows(city, obstacles, posts, lamps);
    atBuildings(city, obstacles, plants);
    onCarParks(city, greens.carParks ?? [], posts, lamps);
  }
  const lights = new Float32Array(lamps.length * 3);
  const lightOwner = new Uint32Array(lamps.length);
  lamps.forEach((l, k) => {
    lights.set([l.x, l.z, STREET_MODEL.lampHeight], k * 3);
    lightOwner[k] = l.owner;
  });
  return { posts: sortIntoCells(city, posts, postCell), plants: sortIntoCells(city, plants, plantCell), lights, lightOwner };
}
